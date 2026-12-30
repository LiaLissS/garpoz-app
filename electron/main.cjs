// Proceso principal de GarPoz para Windows (Electron).
// - Ventana propia con el icono de GarPoz y la app empaquetada (funciona aunque falle el host).
// - Autoactualización con electron-updater desde GitHub Releases: descarga sola y pregunta
//   "Instalar ahora" o instala al cerrar; también se puede buscar desde el menú GarPoz.
const { app, BrowserWindow, Menu, dialog, shell, protocol, session, ipcMain } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { execFile } = require('node:child_process')
const { autoUpdater } = require('electron-updater')
const {
  BACKUP_FILE_RE,
  backupFileName,
  clampCopies,
  parseBackupJson,
  pruneBackupNames,
  requiresPrintDialog,
  selectPrinter,
} = require('./print-utils.cjs')

const APP_NAME = 'GarPoz'
const APP_ID = 'com.garpoz.pos'
const APP_SCHEME = 'app'
const APP_HOST = 'garpoz'
const MAX_AUTO_BACKUPS = 30
const MAX_BACKUP_BYTES = 80 * 1024 * 1024
const PRINT_TIMEOUT_MS = 45000
const PRINT_DIALOG_TIMEOUT_MS = 5 * 60 * 1000

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

let mainWindow = null
let updateTimer = null
let updateCheckBusy = false
let manualUpdateCheck = false
let updatePromptOpen = false
let updaterReady = false
let printJobSeq = 0
let defaultPrinterCache = { name: '', at: 0 }
const activePrintWindows = new Set()
let backupWriteChain = Promise.resolve()

// Serializa las escrituras de respaldos: dos respaldos simultáneos (automático + seguridad antes
// de restaurar) no deben competir por el mismo nombre de archivo temporal.
function enqueueBackupWrite(task) {
  const run = backupWriteChain.then(task, task)
  backupWriteChain = run.then(() => undefined, () => undefined)
  return run
}

// Debe registrarse antes de app.whenReady().
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

function iconPath() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'garpoz.ico')
    : path.join(__dirname, '..', 'scripts', 'garpoz.ico')
}

function updateLogPath() {
  return path.join(app.getPath('userData'), 'updater.log')
}

function formatLogArgs(args) {
  return args
    .map((value) => {
      if (value instanceof Error) return value.stack || value.message
      return typeof value === 'string' ? value : JSON.stringify(value)
    })
    .join(' ')
}

function logUpdate(level, ...args) {
  try {
    fs.appendFileSync(updateLogPath(), `[${new Date().toISOString()}] ${level} ${formatLogArgs(args)}\n`, 'utf8')
  } catch {
    /* el registro de actualizaciones no debe afectar la app */
  }
}

function logEvent(level, ...args) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'garpoz.log'), `[${new Date().toISOString()}] ${level} ${formatLogArgs(args)}\n`, 'utf8')
  } catch {
    /* el registro de la app no debe afectar la operación */
  }
}

function errorText(error, fallback = 'Error desconocido.') {
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message) return error.message
  return typeof error === 'string' && error ? error : fallback
}

function isTrustedSender(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event && event.sender === mainWindow.webContents)
}

function registerAppProtocol() {
  const distDir = path.join(app.getAppPath(), 'dist')
  const distPrefix = distDir.endsWith(path.sep) ? distDir : `${distDir}${path.sep}`
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.hostname !== APP_HOST) return new Response('No encontrado', { status: 404 })
      let relative = decodeURIComponent(url.pathname)
      if (relative === '' || relative === '/') relative = '/index.html'
      const filePath = path.normalize(path.join(distDir, relative))
      if (!filePath.startsWith(distPrefix)) return new Response('No encontrado', { status: 404 })
      const data = await fs.promises.readFile(filePath)
      const mime = MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': mime,
          'cache-control': 'no-cache',
        },
      })
    } catch {
      return new Response('No encontrado', { status: 404 })
    }
  })
}

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

function isInternalUrl(url) {
  return typeof url === 'string' && url.startsWith(`${APP_SCHEME}://${APP_HOST}/`)
}

/* ------------------------------ Impresión de tickets ------------------------------ */

function detectWindowsDefaultPrinter(maxAgeMs = 60000) {
  if (process.platform !== 'win32') return Promise.resolve('')
  if (Date.now() - defaultPrinterCache.at < maxAgeMs) return Promise.resolve(defaultPrinterCache.name)
  return new Promise((resolve) => {
    const script = "Get-CimInstance -ClassName Win32_Printer -Filter \"Default='TRUE'\" | Select-Object -First 1 -ExpandProperty Name"
    try {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 6000, windowsHide: true }, (error, stdout) => {
        const name = !error && typeof stdout === 'string'
          ? stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || ''
          : ''
        defaultPrinterCache = { name, at: Date.now() }
        resolve(name)
      })
    } catch {
      defaultPrinterCache = { name: '', at: Date.now() }
      resolve('')
    }
  })
}

async function listPrinters(forceDefault = false) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  if (!win) return []
  const raw = await win.webContents.getPrintersAsync()
  const defaultName = (await detectWindowsDefaultPrinter(forceDefault ? 0 : 60000)).toLowerCase()
  return (Array.isArray(raw) ? raw : [])
    .filter((printer) => printer && typeof printer.name === 'string' && printer.name.trim() !== '')
    .map((printer) => ({
      name: printer.name,
      displayName: printer.displayName || printer.name,
      description: printer.description || '',
      ...(typeof printer.status === 'number' ? { status: printer.status } : {}),
      isDefault: Boolean(defaultName) && printer.name.toLowerCase() === defaultName,
    }))
}

async function runPrintJob(payload) {
  const data = payload && typeof payload === 'object' ? payload : {}
  if (typeof data.html !== 'string' || data.html.trim() === '') {
    return { ok: false, code: 'EMPTY_TICKET', error: 'El ticket está vacío.' }
  }
  if (data.html.length > 6 * 1024 * 1024) {
    return { ok: false, code: 'TICKET_TOO_LARGE', error: 'El ticket es demasiado grande para imprimir.' }
  }

  let printers = []
  try {
    printers = await listPrinters(false)
  } catch (error) {
    logEvent('WARN', 'getPrintersAsync', error)
  }
  if (printers.length === 0) {
    return { ok: false, code: 'NO_PRINTERS', error: 'No hay impresoras instaladas en Windows.', printers }
  }

  const selection = selectPrinter(printers, data.deviceName, data.printerName)
  const selected = selection.printer
  // PDF/XPS/Fax no pueden imprimir en silencio (piden archivo o número): se usa el diálogo visible.
  const dialogMode = data.forceDialog === true || !selected || requiresPrintDialog(selected.name)
  const copies = clampCopies(data.copies)
  const printOptions = {
    silent: !dialogMode,
    printBackground: true,
    margins: { marginType: 'none' },
    copies,
    usePrinterDefaultPageSize: true,
  }
  if (selected) printOptions.deviceName = selected.name

  printJobSeq += 1
  const tmpFile = path.join(app.getPath('temp'), `garpoz-ticket-${process.pid}-${Date.now()}-${printJobSeq}.html`)
  await fs.promises.writeFile(tmpFile, data.html, 'utf8')
  const printWin = new BrowserWindow({
    // En modo diálogo la ventana debe ser visible para que el diálogo nativo de Windows quede al frente.
    show: false,
    width: 420,
    height: 720,
    title: dialogMode ? 'Imprimir ticket — GarPoz' : 'GarPoz',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    skipTaskbar: !dialogMode,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  })
  activePrintWindows.add(printWin)

  const cleanup = async () => {
    activePrintWindows.delete(printWin)
    if (!printWin.isDestroyed()) printWin.destroy()
    try {
      await fs.promises.unlink(tmpFile)
    } catch {
      /* archivo temporal ya eliminado */
    }
  }

  let result
  try {
    result = await new Promise((resolve) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(value)
      }
      const timer = setTimeout(() => {
        finish({
          ok: false,
          code: 'PRINT_TIMEOUT',
          error: dialogMode ? 'El diálogo de impresión quedó abierto demasiado tiempo.' : 'La impresora no respondió a tiempo.',
          usedPrinter: selected ? selected.name : undefined,
          usedFallback: Boolean(selection.usedFallback),
        })
      }, dialogMode ? PRINT_DIALOG_TIMEOUT_MS : PRINT_TIMEOUT_MS)

      printWin.once('closed', () => {
        finish({ ok: false, code: 'WINDOW_CLOSED', error: 'La ventana de impresión se cerró antes de terminar.' })
      })
      printWin.webContents.once('did-fail-load', (_event, code, description) => {
        finish({ ok: false, code: 'LOAD_FAILED', error: `No se pudo preparar el ticket (${description || code}).` })
      })

      printWin.loadFile(tmpFile).then(async () => {
        if (settled || printWin.isDestroyed()) return
        try {
          await printWin.webContents.executeJavaScript(
            "(async () => { try { if (document.fonts && document.fonts.ready) await document.fonts.ready } catch (e) {} " +
            "await Promise.all(Array.from(document.images || []).map((img) => img.complete ? null : new Promise((resolve) => { img.onload = resolve; img.onerror = resolve }))); " +
            "await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))); return true })()",
            true,
          )
        } catch {
          /* si no se puede esperar, se imprime de todos modos */
        }
        await new Promise((resolve) => setTimeout(resolve, 80))
        if (settled || printWin.isDestroyed()) return
        if (dialogMode) {
          printWin.show()
          printWin.focus()
          await new Promise((resolve) => setTimeout(resolve, 150))
          if (settled || printWin.isDestroyed()) return
        }
        try {
          printWin.webContents.print(printOptions, (success, failureReason) => {
            if (success) {
              finish({
                ok: true,
                usedPrinter: selected ? selected.name : undefined,
                usedFallback: Boolean(selection.usedFallback),
                viaDialog: dialogMode,
              })
              return
            }
            const reason = typeof failureReason === 'string' ? failureReason : ''
            const cancelled = /cancel/i.test(reason)
            finish({
              ok: false,
              code: cancelled ? 'DIALOG_CANCELLED' : 'PRINT_FAILED',
              error: cancelled ? 'Impresión cancelada.' : reason || 'La impresora rechazó el trabajo.',
              usedPrinter: selected ? selected.name : undefined,
            })
          })
        } catch (error) {
          finish({ ok: false, code: 'PRINT_FAILED', error: errorText(error, 'No se pudo iniciar la impresión.') })
        }
      }).catch((error) => {
        finish({ ok: false, code: 'LOAD_FAILED', error: errorText(error, 'No se pudo preparar el ticket.') })
      })
    })
  } finally {
    await cleanup()
  }

  logEvent(
    result.ok ? 'INFO' : 'WARN',
    `print ${result.ok ? 'ok' : 'failed'} code=${result.code || ''} printer=${result.usedPrinter || (selected && selected.name) || ''} fallback=${Boolean(result.usedFallback)} dialog=${Boolean(result.viaDialog)} copies=${copies}`,
  )
  return { ...result, printers }
}

/* ------------------------------ Respaldos automáticos ------------------------------ */

function backupFolder() {
  return path.join(app.getPath('userData'), 'respaldos')
}

async function ensureBackupFolder() {
  const folder = backupFolder()
  await fs.promises.mkdir(folder, { recursive: true })
  return folder
}

async function listAutoBackups() {
  const folder = await ensureBackupFolder()
  const entries = await fs.promises.readdir(folder, { withFileTypes: true })
  const names = entries
    .filter((entry) => entry.isFile() && BACKUP_FILE_RE.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse()
  const files = []
  for (const name of names) {
    try {
      const stat = await fs.promises.stat(path.join(folder, name))
      files.push({ name, savedAt: stat.mtime.toISOString(), size: stat.size })
    } catch {
      /* archivo eliminado mientras se listaba */
    }
  }
  return { folder, files }
}

async function backupInfo() {
  const { folder, files } = await listAutoBackups()
  return {
    ok: true,
    folder,
    count: files.length,
    lastBackupAt: files[0]?.savedAt || null,
    files: files.slice(0, MAX_AUTO_BACKUPS),
  }
}

async function writeAutoBackup(json) {
  if (typeof json !== 'string' || json.length === 0) return { ok: false, error: 'El respaldo está vacío.' }
  if (json.length > MAX_BACKUP_BYTES) return { ok: false, error: 'El respaldo es demasiado grande (máx. 80 MB).' }
  const parsed = parseBackupJson(json)
  if (!parsed.ok) return { ok: false, error: parsed.error }

  const folder = await ensureBackupFolder()
  let when = new Date()
  let fileName = backupFileName(when)
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      await fs.promises.access(path.join(folder, fileName))
      when = new Date(when.getTime() + 1)
      fileName = backupFileName(when)
    } catch {
      break
    }
  }
  const finalPath = path.join(folder, fileName)
  const tmpPath = path.join(folder, `.${fileName}.${process.pid}.tmp`)
  try {
    await fs.promises.writeFile(tmpPath, json, { encoding: 'utf8', flag: 'wx' })
    await fs.promises.rename(tmpPath, finalPath)
  } catch (error) {
    try {
      await fs.promises.unlink(tmpPath)
    } catch {
      /* sin temporal que limpiar */
    }
    throw error
  }

  let count = 1
  try {
    const entries = await fs.promises.readdir(folder)
    const plan = pruneBackupNames(entries, MAX_AUTO_BACKUPS)
    await Promise.all(plan.remove.map((name) => fs.promises.unlink(path.join(folder, name)).catch(() => undefined)))
    count = plan.keep.length
  } catch {
    /* la limpieza de respaldos viejos no debe impedir guardar el nuevo */
  }
  const stat = await fs.promises.stat(finalPath).catch(() => null)
  return {
    ok: true,
    path: finalPath,
    folder,
    savedAt: stat ? stat.mtime.toISOString() : new Date().toISOString(),
    count,
    fileName,
  }
}

async function readAutoBackup(fileName) {
  if (typeof fileName !== 'string' || !BACKUP_FILE_RE.test(fileName)) {
    return { ok: false, error: 'Nombre de respaldo no válido.' }
  }
  const filePath = path.join(backupFolder(), fileName)
  const stat = await fs.promises.stat(filePath)
  if (!stat.isFile() || stat.size > MAX_BACKUP_BYTES) {
    return { ok: false, error: 'El respaldo no es válido o es demasiado grande.' }
  }
  const json = await fs.promises.readFile(filePath, 'utf8')
  const parsed = parseBackupJson(json)
  if (!parsed.ok) return { ok: false, error: parsed.error }
  return { ok: true, fileName, json, savedAt: stat.mtime.toISOString() }
}

function registerDesktopIpc() {
  ipcMain.handle('garpoz:get-printers', async (event) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Origen no autorizado.' }
    try {
      return { ok: true, printers: await listPrinters(true) }
    } catch (error) {
      logEvent('ERROR', 'get-printers', error)
      return { ok: false, error: errorText(error, 'No se pudo consultar la lista de impresoras.') }
    }
  })

  ipcMain.handle('garpoz:print-ticket', async (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false, code: 'UNAUTHORIZED', error: 'Origen no autorizado.' }
    try {
      return await runPrintJob(payload)
    } catch (error) {
      logEvent('ERROR', 'print-ticket', error)
      return { ok: false, code: 'PRINT_FAILED', error: errorText(error, 'No se pudo imprimir el ticket.') }
    }
  })

  ipcMain.handle('garpoz:auto-backup', async (event, json) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Origen no autorizado.' }
    try {
      return await enqueueBackupWrite(() => writeAutoBackup(json))
    } catch (error) {
      logEvent('ERROR', 'auto-backup', error)
      return { ok: false, error: errorText(error, 'No se pudo guardar el respaldo automático.') }
    }
  })

  ipcMain.handle('garpoz:backup-info', async (event) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Origen no autorizado.' }
    try {
      return await backupInfo()
    } catch (error) {
      logEvent('ERROR', 'backup-info', error)
      return { ok: false, error: errorText(error, 'No se pudo consultar la carpeta de respaldos.') }
    }
  })

  ipcMain.handle('garpoz:read-backup', async (event, fileName) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Origen no autorizado.' }
    try {
      return await readAutoBackup(fileName)
    } catch (error) {
      return { ok: false, error: errorText(error, 'No se pudo leer el respaldo automático.') }
    }
  })

  ipcMain.handle('garpoz:open-backup-folder', async (event) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Origen no autorizado.' }
    try {
      const folder = await ensureBackupFolder()
      const error = await shell.openPath(folder)
      return error ? { ok: false, error } : { ok: true }
    } catch (error) {
      return { ok: false, error: errorText(error, 'No se pudo abrir la carpeta de respaldos.') }
    }
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: APP_NAME,
    icon: iconPath(),
    backgroundColor: '#F9F9FE',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  mainWindow.once('ready-to-show', () => {
    if (mainWindow) mainWindow.show()
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isInternalUrl(url)) return
    event.preventDefault()
    openExternal(url)
  })

  // --cloud-off / GARPOZ_CLOUD_OFF=1 permite abrir la app sin conectarse a la base compartida
  // (diagnóstico o pruebas aisladas).
  const cloudOff = process.argv.includes('--cloud-off') || process.env.GARPOZ_CLOUD_OFF === '1'
  void mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html${cloudOff ? '?cloud=off' : ''}`)
}

function buildMenu() {
  const template = [
    {
      label: 'GarPoz',
      submenu: [
        {
          label: 'Buscar actualizaciones…',
          click: () => { void checkForUpdates(true) },
        },
        { type: 'separator' },
        { role: 'quit', label: 'Salir de GarPoz' },
      ],
    },
    {
      label: 'Edición',
      submenu: [
        { role: 'undo', label: 'Deshacer' },
        { role: 'redo', label: 'Rehacer' },
        { type: 'separator' },
        { role: 'cut', label: 'Cortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { type: 'separator' },
        { role: 'resetZoom', label: 'Tamaño normal' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        ...(app.isPackaged ? [] : [{ type: 'separator' }, { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }]),
      ],
    },
    {
      label: 'Ayuda',
      submenu: [
        {
          label: 'Abrir carpeta de respaldos',
          click: () => {
            void ensureBackupFolder()
              .then((folder) => shell.openPath(folder))
              .catch(() => undefined)
          },
        },
        { type: 'separator' },
        {
          label: 'Acerca de GarPoz',
          click: () => {
            void dialog.showMessageBox(mainWindow, {
              type: 'info',
              title: 'Acerca de GarPoz',
              message: `GarPoz ${app.getVersion()}`,
              detail: `Punto de venta e inventario.\nRespaldo automático: ${backupFolder()}`,
              buttons: ['Aceptar'],
              noLink: true,
            })
          },
        },
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

async function promptInstallUpdate(info) {
  if (updatePromptOpen) return
  updatePromptOpen = true
  logUpdate('INFO', `update-downloaded ${info?.version || ''}`)
  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      buttons: ['Instalar ahora', 'Más tarde'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      title: 'Actualización de GarPoz',
      message: `GarPoz ${info?.version || ''} ya está listo para instalarse`,
      detail: 'Puedes actualizar en este momento (GarPoz se reiniciará automáticamente) o esperar: la actualización se instalará al cerrar la aplicación.',
    })
    if (result.response === 0) {
      logUpdate('INFO', 'Instalando actualización ahora (quitAndInstall)')
      setImmediate(() => {
        autoUpdater.quitAndInstall(false, true)
      })
    } else {
      logUpdate('INFO', 'Actualización pospuesta; se instalará al cerrar')
    }
  } finally {
    updatePromptOpen = false
  }
}

function setupUpdater() {
  if (!app.isPackaged) return
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false
  autoUpdater.logger = {
    info: (...args) => logUpdate('INFO', ...args),
    warn: (...args) => logUpdate('WARN', ...args),
    error: (...args) => logUpdate('ERROR', ...args),
    debug: (...args) => logUpdate('DEBUG', ...args),
  }

  autoUpdater.on('checking-for-update', () => logUpdate('INFO', 'checking-for-update'))
  autoUpdater.on('update-available', (info) => logUpdate('INFO', `update-available ${info?.version || ''}`))
  autoUpdater.on('update-not-available', (info) => {
    logUpdate('INFO', `update-not-available (actual ${info?.version || app.getVersion()})`)
    if (manualUpdateCheck) {
      manualUpdateCheck = false
      void dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'GarPoz actualizado',
        message: `Tienes la última versión de GarPoz (${app.getVersion()}).`,
        buttons: ['Aceptar'],
        noLink: true,
      })
    }
  })
  autoUpdater.on('update-downloaded', (info) => {
    manualUpdateCheck = false
    void promptInstallUpdate(info)
  })
  autoUpdater.on('error', (error) => {
    logUpdate('ERROR', 'updater error', error)
    if (manualUpdateCheck) {
      manualUpdateCheck = false
      void dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'No se pudo actualizar',
        message: 'No se pudo comprobar si hay una actualización de GarPoz.',
        detail: 'Revisa tu conexión a internet e inténtalo de nuevo desde el menú GarPoz → Buscar actualizaciones. La aplicación sigue funcionando normalmente.',
        buttons: ['Aceptar'],
        noLink: true,
      })
    }
  })

  updaterReady = true
  // Revisa al abrir y luego cada 30 minutos mientras la app esté abierta.
  setTimeout(() => { void checkForUpdates(false) }, 3500)
  updateTimer = setInterval(() => { void checkForUpdates(false) }, 30 * 60 * 1000)
}

async function checkForUpdates(manual) {
  if (!app.isPackaged || !updaterReady) {
    if (manual) {
      await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Actualizaciones',
        message: 'Las actualizaciones automáticas están disponibles en la versión instalada de GarPoz.',
        buttons: ['Aceptar'],
        noLink: true,
      })
    }
    return
  }
  if (manual) manualUpdateCheck = true
  if (updateCheckBusy) return
  updateCheckBusy = true
  try {
    logUpdate('INFO', `checkForUpdates manual=${manual} version=${app.getVersion()}`)
    const result = await autoUpdater.checkForUpdates()
    if (!result && !manualUpdateCheck) {
      // El evento update-not-available se encarga del aviso manual.
    }
  } catch (error) {
    logUpdate('ERROR', 'checkForUpdates failed', error)
    if (manualUpdateCheck) {
      manualUpdateCheck = false
      await dialog.showMessageBox(mainWindow, {
        type: 'warning',
        title: 'No se pudo actualizar',
        message: 'No se pudo comprobar si hay una actualización de GarPoz.',
        detail: 'Revisa tu conexión a internet e inténtalo de nuevo desde el menú GarPoz → Buscar actualizaciones.',
        buttons: ['Aceptar'],
        noLink: true,
      })
    }
  } finally {
    updateCheckBusy = false
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID)
    registerAppProtocol()
    try {
      session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        callback(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read')
      })
    } catch {
      /* sin permisos especiales */
    }
    registerDesktopIpc()
    buildMenu()
    createWindow()
    setupUpdater()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on('before-quit', () => {
    if (updateTimer) clearInterval(updateTimer)
    updateTimer = null
    for (const win of activePrintWindows) {
      if (!win.isDestroyed()) win.destroy()
    }
    activePrintWindows.clear()
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
