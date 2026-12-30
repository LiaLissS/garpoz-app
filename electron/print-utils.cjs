'use strict'

// Utilidades puras de impresión y respaldos (se prueban con Vitest).
const AUTO_DEFAULT_NAME = 'impresora predeterminada de windows'
const BACKUP_FORMAT = 'garpoz-backup-v1'
const BACKUP_FILE_RE = /^garpoz-auto-\d{8}-\d{6}-\d{3}\.json$/

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Elige la impresora de Windows para un ticket.
 * - Si hay una impresora configurada (deviceName), se usa esa.
 * - Si no está disponible, se usa la predeterminada de Windows como respaldo.
 * - Si no hay deviceName (modo web o equipo nuevo), se intenta coincidir por alias/nombre.
 * - Si no hay ninguna disponible, devuelve printer null para abrir el diálogo de impresión.
 */
function selectPrinter(printers, desiredDeviceName, fallbackName) {
  const list = (Array.isArray(printers) ? printers : []).filter(
    (p) => p && typeof p.name === 'string' && p.name.trim() !== '',
  )
  const desired = normalizeText(desiredDeviceName)
  const fallback = normalizeText(fallbackName)
  const desiredLower = desired.toLowerCase()
  const realDefault = list.find((p) => p.isDefault) || null
  const defaultPrinter = realDefault || (list.length === 1 ? list[0] : null)

  if (desired) {
    const exact = list.find((p) => p.name === desired) || list.find((p) => p.name.toLowerCase() === desiredLower)
    if (exact) return { printer: exact, matchedBy: 'device', usedFallback: false, reason: '' }
    if (defaultPrinter) {
      return { printer: defaultPrinter, matchedBy: 'default', usedFallback: true, reason: 'PRINTER_NOT_FOUND' }
    }
    return { printer: null, matchedBy: null, usedFallback: false, reason: 'PRINTER_NOT_FOUND' }
  }

  if (fallback && fallback.toLowerCase() !== AUTO_DEFAULT_NAME) {
    const fallbackLower = fallback.toLowerCase()
    const match = list.find(
      (p) => p.name.toLowerCase() === fallbackLower || normalizeText(p.displayName).toLowerCase() === fallbackLower,
    )
    if (match) return { printer: match, matchedBy: 'name', usedFallback: false, reason: '' }
    if (defaultPrinter) {
      return { printer: defaultPrinter, matchedBy: 'default', usedFallback: true, reason: 'ALIAS_NOT_FOUND' }
    }
    return { printer: null, matchedBy: null, usedFallback: false, reason: 'ALIAS_NOT_FOUND' }
  }

  if (defaultPrinter) return { printer: defaultPrinter, matchedBy: 'default', usedFallback: false, reason: '' }
  return { printer: null, matchedBy: null, usedFallback: false, reason: list.length === 0 ? 'NO_PRINTERS' : 'NO_DEFAULT_PRINTER' }
}

/**
 * Impresoras virtuales que no pueden imprimir en silencio: "Microsoft Print to PDF" y
 * "Microsoft XPS Document Writer" piden guardar el archivo, y "Fax" pide marcar el número.
 * Con estas se abre el diálogo de impresión en vez de esperar a que el trabajo se cuelgue.
 */
const PROMPT_PRINTER_RE = /(print to pdf|xps document writer|^fax(\s*\(|$))/i

function requiresPrintDialog(printerName) {
  return PROMPT_PRINTER_RE.test(normalizeText(printerName))
}

function clampCopies(value) {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n)) return 1
  return Math.min(5, Math.max(1, n))
}

function pad(value, length) {
  return String(value).padStart(length, '0')
}

/** Marca de tiempo local para nombrar respaldos automáticos: YYYYMMDD-HHMMSS-mmm. */
function formatBackupStamp(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  return `${d.getFullYear()}${pad(d.getMonth() + 1, 2)}${pad(d.getDate(), 2)}-${pad(d.getHours(), 2)}${pad(d.getMinutes(), 2)}${pad(d.getSeconds(), 2)}-${pad(d.getMilliseconds(), 3)}`
}

function backupFileName(date) {
  return `garpoz-auto-${formatBackupStamp(date)}.json`
}

/** Conserva solo los respaldos automáticos más recientes (por nombre con fecha). */
function pruneBackupNames(fileNames, keep = 30) {
  const limit = Math.max(0, Math.floor(Number(keep) || 0))
  const autoFiles = (Array.isArray(fileNames) ? fileNames : [])
    .filter((name) => typeof name === 'string' && BACKUP_FILE_RE.test(name))
    .sort()
  if (autoFiles.length <= limit) return { keep: autoFiles, remove: [] }
  const cut = autoFiles.length - limit
  return { keep: autoFiles.slice(cut), remove: autoFiles.slice(0, cut) }
}

/** Valida que el texto recibido sea un respaldo GarPoz antes de escribirlo a disco. */
function parseBackupJson(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, error: 'El respaldo está vacío.' }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: 'El respaldo no es un JSON válido.' }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'El respaldo no tiene el formato esperado.' }
  if (parsed.format !== BACKUP_FORMAT) return { ok: false, error: 'El archivo no es un respaldo de GarPoz.' }
  if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) return { ok: false, error: 'El respaldo no contiene datos.' }
  if (!parsed.meta || typeof parsed.meta !== 'object' || Array.isArray(parsed.meta)) return { ok: false, error: 'El respaldo no contiene configuración.' }
  return { ok: true, backup: parsed }
}

module.exports = {
  AUTO_DEFAULT_NAME,
  BACKUP_FORMAT,
  BACKUP_FILE_RE,
  selectPrinter,
  requiresPrintDialog,
  clampCopies,
  formatBackupStamp,
  backupFileName,
  pruneBackupNames,
  parseBackupJson,
}
