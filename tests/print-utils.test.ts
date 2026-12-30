// @vitest-environment node
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const utils = require('../electron/print-utils.cjs') as {
  AUTO_DEFAULT_NAME: string
  BACKUP_FORMAT: string
  BACKUP_FILE_RE: RegExp
  selectPrinter: (printers: unknown, desired?: string, fallback?: string) => {
    printer: { name: string } | null
    matchedBy: string | null
    usedFallback: boolean
    reason: string
  }
  requiresPrintDialog: (printerName: unknown) => boolean
  clampCopies: (value: unknown) => number
  formatBackupStamp: (date: Date) => string
  backupFileName: (date: Date) => string
  pruneBackupNames: (names: unknown, keep?: number) => { keep: string[]; remove: string[] }
  parseBackupJson: (text: unknown) => { ok: boolean; backup?: unknown; error?: string }
}

const printers = [
  { name: 'OneNote (Desktop)', displayName: 'OneNote' },
  { name: 'POS-58', displayName: 'POS-58 Receipt', isDefault: false },
  { name: 'Microsoft Print to PDF', displayName: 'PDF', isDefault: true },
]

describe('selectPrinter', () => {
  it('usa la impresora configurada por su nombre interno', () => {
    const result = utils.selectPrinter(printers, 'pos-58', 'Ticket')
    expect(result.printer?.name).toBe('POS-58')
    expect(result).toMatchObject({ matchedBy: 'device', usedFallback: false, reason: '' })
  })

  it('cae a la predeterminada de Windows si la configurada no existe', () => {
    const result = utils.selectPrinter(printers, 'EPSON TM-T20', 'Ticket')
    expect(result.printer?.name).toBe('Microsoft Print to PDF')
    expect(result).toMatchObject({ matchedBy: 'default', usedFallback: true, reason: 'PRINTER_NOT_FOUND' })
  })

  it('sin impresora configurada usa la predeterminada real', () => {
    const result = utils.selectPrinter(printers, '', utils.AUTO_DEFAULT_NAME)
    expect(result.printer?.name).toBe('Microsoft Print to PDF')
    expect(result).toMatchObject({ matchedBy: 'default', usedFallback: false, reason: '' })
  })

  it('sin predeterminada real y una sola impresora instalada la usa', () => {
    const result = utils.selectPrinter([{ name: 'POS-80' }], '', utils.AUTO_DEFAULT_NAME)
    expect(result.printer?.name).toBe('POS-80')
    expect(result.usedFallback).toBe(false)
  })

  it('sin predeterminada real y varias impresoras pide el diálogo', () => {
    const result = utils.selectPrinter([{ name: 'A' }, { name: 'B' }], '', utils.AUTO_DEFAULT_NAME)
    expect(result.printer).toBeNull()
    expect(result.reason).toBe('NO_DEFAULT_PRINTER')
  })

  it('sin impresoras instaladas devuelve NO_PRINTERS', () => {
    expect(utils.selectPrinter([], '', utils.AUTO_DEFAULT_NAME)).toMatchObject({ printer: null, reason: 'NO_PRINTERS' })
    expect(utils.selectPrinter(null, 'POS-58', 'Ticket').reason).toBe('PRINTER_NOT_FOUND')
    expect(utils.selectPrinter(null, '', utils.AUTO_DEFAULT_NAME).reason).toBe('NO_PRINTERS')
  })

  it('sin deviceName busca por alias visible y avisa si ya no existe', () => {
    expect(utils.selectPrinter(printers, '', 'pos-58 receipt')).toMatchObject({
      printer: { name: 'POS-58' }, matchedBy: 'name', usedFallback: false,
    })
    expect(utils.selectPrinter(printers, '', 'Impresora vieja')).toMatchObject({
      printer: { name: 'Microsoft Print to PDF' }, matchedBy: 'default', usedFallback: true, reason: 'ALIAS_NOT_FOUND',
    })
  })

  it('ignora entradas inválidas en la lista de impresoras', () => {
    const result = utils.selectPrinter([null, { name: '   ' }, { name: 'Única', isDefault: true }] as unknown[], '', '')
    expect(result.printer?.name).toBe('Única')
  })
})

describe('requiresPrintDialog', () => {
  it('detecta impresoras virtuales que piden archivo o número', () => {
    expect(utils.requiresPrintDialog('Microsoft Print to PDF')).toBe(true)
    expect(utils.requiresPrintDialog('Microsoft XPS Document Writer')).toBe(true)
    expect(utils.requiresPrintDialog('Fax')).toBe(true)
    expect(utils.requiresPrintDialog('Fax (Windows)')).toBe(true)
  })

  it('no obliga a diálogo con impresoras térmicas ni OneNote', () => {
    expect(utils.requiresPrintDialog('OneNote (Desktop)')).toBe(false)
    expect(utils.requiresPrintDialog('POS-58')).toBe(false)
    expect(utils.requiresPrintDialog('EPSON TM-T20III Receipt')).toBe(false)
    expect(utils.requiresPrintDialog('Faxinal')).toBe(false)
    expect(utils.requiresPrintDialog('')).toBe(false)
    expect(utils.requiresPrintDialog(null)).toBe(false)
  })
})

describe('clampCopies', () => {
  it('limita las copias entre 1 y 5 y corrige valores inválidos', () => {
    expect(utils.clampCopies(0)).toBe(1)
    expect(utils.clampCopies(-9)).toBe(1)
    expect(utils.clampCopies(2.4)).toBe(2)
    expect(utils.clampCopies(99)).toBe(5)
    expect(utils.clampCopies('3')).toBe(3)
    expect(utils.clampCopies('muchas')).toBe(1)
    expect(utils.clampCopies(undefined)).toBe(1)
    expect(utils.clampCopies(Number.POSITIVE_INFINITY)).toBe(1)
  })
})

describe('nombres y poda de respaldos automáticos', () => {
  it('genera marcas de tiempo locales con milisegundos', () => {
    const date = new Date(2026, 0, 2, 3, 4, 5, 6)
    expect(utils.formatBackupStamp(date)).toBe('20260102-030405-006')
    expect(utils.backupFileName(date)).toBe('garpoz-auto-20260102-030405-006.json')
    expect(utils.BACKUP_FILE_RE.test(utils.backupFileName(date))).toBe(true)
  })

  it('conserva los N más recientes y no toca archivos ajenos', () => {
    const names = [
      'garpoz-auto-20260101-100000-000.json',
      'nota.txt',
      'garpoz-auto-20260103-100000-000.json',
      'garpoz-manual-20260104.json',
      'garpoz-auto-20260102-100000-000.json',
    ]
    const result = utils.pruneBackupNames(names, 2)
    expect(result.keep).toEqual([
      'garpoz-auto-20260102-100000-000.json',
      'garpoz-auto-20260103-100000-000.json',
    ])
    expect(result.remove).toEqual(['garpoz-auto-20260101-100000-000.json'])
  })

  it('no elimina nada si hay menos archivos que el límite', () => {
    const names = ['garpoz-auto-20260101-100000-000.json']
    expect(utils.pruneBackupNames(names, 30)).toEqual({ keep: names, remove: [] })
    expect(utils.pruneBackupNames(names, 0)).toEqual({ keep: [], remove: names })
    expect(utils.pruneBackupNames('no-es-arreglo', 5)).toEqual({ keep: [], remove: [] })
  })
})

describe('parseBackupJson', () => {
  const valid = JSON.stringify({ format: utils.BACKUP_FORMAT, schemaVersion: 1, data: {}, meta: {} })

  it('acepta un respaldo GarPoz válido', () => {
    const result = utils.parseBackupJson(valid)
    expect(result.ok).toBe(true)
    expect((result.backup as { format: string }).format).toBe(utils.BACKUP_FORMAT)
  })

  it('rechaza texto vacío, JSON roto y formatos ajenos', () => {
    expect(utils.parseBackupJson('')).toMatchObject({ ok: false, error: 'El respaldo está vacío.' })
    expect(utils.parseBackupJson('{roto')).toMatchObject({ ok: false, error: 'El respaldo no es un JSON válido.' })
    expect(utils.parseBackupJson('[]')).toMatchObject({ ok: false })
    expect(utils.parseBackupJson(JSON.stringify({ format: 'otro', data: {}, meta: {} })).ok).toBe(false)
    expect(utils.parseBackupJson(JSON.stringify({ format: utils.BACKUP_FORMAT, data: [], meta: {} })).ok).toBe(false)
    expect(utils.parseBackupJson(JSON.stringify({ format: utils.BACKUP_FORMAT, data: { a: 1 }, meta: null })).ok).toBe(false)
    expect(utils.parseBackupJson(123).ok).toBe(false)
  })
})
