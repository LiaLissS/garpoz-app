// Proceso principal de GarPoz para Windows (Electron).
// - Ventana propia con el icono de GarPoz y la app empaquetada (funciona aunque falle el host).
// - Autoactualización con electron-updater desde GitHub Releases: descarga sola y pregunta
//   "Instalar ahora" o instala al cerrar; también se puede buscar desde el menú GarPoz.
const { app, BrowserWindow, Menu, dialog, shell, protocol, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { autoUpdater } = require('electron-updater')

const APP_NAME = 'GarPoz'
const APP_ID = 'com.garpoz.pos'
const APP_SCHEME = 'app'
const APP_HOST = 'garpoz'
const PUBLIC_URL = 'https://lialisss.github.io/garpoz-app/'
const DOWNLOAD_URL = 'https://lialisss.github.io/garpoz-app/descargar.html'
const RELEASES_URL = 'https://github.com/LiaLissS/garpoz-app/releases/latest'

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

function logUpdate(level, ...args) {
  const text = args
    .map((value) => {
      if (value instanceof Error) return value.stack || value.message
      return typeof value === 'string' ? value : JSON.stringify(value)
    })
    .join(' ')
  try {
    fs.appendFileSync(updateLogPath(), `[${new Date().toISOString()}] ${level} ${text}\n`, 'utf8')
  } catch {
    /* el registro de actualizaciones no debe afectar la app */
  }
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

  void mainWindow.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`)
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
          label: 'Página de descarga',
          click: () => openExternal(DOWNLOAD_URL),
        },
        {
          label: 'Abrir GarPoz en el navegador',
          click: () => openExternal(PUBLIC_URL),
        },
        { type: 'separator' },
        {
          label: 'Ver novedades en GitHub',
          click: () => openExternal(RELEASES_URL),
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
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
