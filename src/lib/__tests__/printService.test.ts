import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PRINTER, DEFAULT_TICKET_TEMPLATE, sampleTicketData, renderTicketHtml } from '../tickets'
import {
  buildSampleTicketHtml,
  injectPrintBaseStyle,
  printInBrowser,
  printOutcomeMessage,
  printTicketHtml,
  toEmbeddedDataUrl,
} from '../printService'

const basePrinter = { ...DEFAULT_PRINTER, deviceName: 'POS-58', copies: 2 }

afterEach(() => {
  delete window.garpozDesktop
})

describe('printService', () => {
  it('inyecta el estilo de impresión dentro de <head>', () => {
    const html = injectPrintBaseStyle('<html><head><title>x</title></head><body>hola</body></html>')
    expect(html).toContain('data-garpoz-print="1"')
    expect(html.indexOf('data-garpoz-print')).toBeLessThan(html.indexOf('</head>'))
    expect(injectPrintBaseStyle('<p>sin head</p>')).toMatch(/^<style data-garpoz-print/)
    expect(injectPrintBaseStyle('<html><head></head><body></body></html>', '10mm')).toContain('@page{margin:10mm;}')
  })

  it('toEmbeddedDataUrl deja intacto un data URL y tolera rutas fallidas', async () => {
    expect(await toEmbeddedDataUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA')
    expect(await toEmbeddedDataUrl('')).toBe('')
    const fetchMock = vi.fn().mockRejectedValue(new Error('sin red'))
    vi.stubGlobal('fetch', fetchMock)
    expect(await toEmbeddedDataUrl('./logo-inexistente.png')).toBe('./logo-inexistente.png')
    expect(fetchMock).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('buildSampleTicketHtml usa la plantilla, el ancho y el logo embebido', async () => {
    const html = await buildSampleTicketHtml({ ...basePrinter, logo: 'data:image/png;base64,AAAA', width: '80' })
    expect(html).toContain('data-garpoz-print="1"')
    expect(html).toContain('width: 80mm')
    expect(html).toContain('data:image/png;base64,AAAA')
    expect(html).toContain('#00001')
    expect(html).toContain('$122.00')
  })

  it('printTicketHtml envía el ticket al proceso de Windows con la impresora configurada', async () => {
    const printTicket = vi.fn().mockResolvedValue({ ok: true, usedPrinter: 'POS-58', usedFallback: false, viaDialog: false })
    window.garpozDesktop = {
      isDesktop: true,
      platform: 'win32',
      getPrinters: vi.fn(),
      printTicket,
      saveAutoBackup: vi.fn(),
      getBackupInfo: vi.fn(),
      readBackup: vi.fn(),
      openBackupFolder: vi.fn(),
    }
    const outcome = await printTicketHtml('<html><body>ticket</body></html>', basePrinter, { forceDialog: true })
    expect(printTicket).toHaveBeenCalledWith({
      html: '<html><body>ticket</body></html>',
      deviceName: 'POS-58',
      printerName: basePrinter.name,
      copies: 2,
      width: '58',
      forceDialog: true,
    })
    expect(outcome).toEqual({
      ok: true,
      via: 'desktop-printer',
      usedPrinter: 'POS-58',
      usedFallback: false,
      code: undefined,
    })
  })

  it('printTicketHtml distingue diálogo, fallo controlado y excepción', async () => {
    const printTicket = vi.fn()
    window.garpozDesktop = {
      isDesktop: true,
      platform: 'win32',
      getPrinters: vi.fn(),
      printTicket,
      saveAutoBackup: vi.fn(),
      getBackupInfo: vi.fn(),
      readBackup: vi.fn(),
      openBackupFolder: vi.fn(),
    }
    printTicket.mockResolvedValueOnce({ ok: true, viaDialog: true, usedPrinter: 'Default' })
    expect(await printTicketHtml('<p>x</p>', basePrinter)).toMatchObject({ ok: true, via: 'desktop-dialog', usedPrinter: 'Default' })

    printTicket.mockResolvedValueOnce({ ok: false, code: 'NO_PRINTERS', error: 'Sin impresoras' })
    expect(await printTicketHtml('<p>x</p>', basePrinter)).toMatchObject({ ok: false, via: 'failed', code: 'NO_PRINTERS', error: 'Sin impresoras' })

    printTicket.mockResolvedValueOnce({ ok: false })
    expect(await printTicketHtml('<p>x</p>', basePrinter)).toMatchObject({ ok: false, code: 'PRINT_FAILED' })

    printTicket.mockRejectedValueOnce(new Error('IPC caído'))
    expect(await printTicketHtml('<p>x</p>', basePrinter)).toMatchObject({ ok: false, code: 'PRINT_EXCEPTION', error: 'IPC caído' })
  })

  it('printInBrowser devuelve fallo controlado si no puede crear el iframe', async () => {
    const spy = vi.spyOn(document, 'createElement').mockImplementation(() => { throw new Error('sin DOM') })
    const outcome = await printInBrowser('<p>x</p>')
    expect(outcome).toMatchObject({ ok: false, via: 'failed', code: 'BROWSER_PRINT_FAILED', error: 'sin DOM' })
    spy.mockRestore()
  })

  it('printOutcomeMessage explica cada resultado al usuario', () => {
    expect(printOutcomeMessage({ ok: true, via: 'desktop-printer', usedPrinter: 'POS-58' }, basePrinter, 'V-00001'))
      .toEqual({ kind: 'success', text: 'Ticket V-00001 enviado a "POS-58" (2 copia(s)).' })
    expect(printOutcomeMessage({ ok: true, via: 'desktop-printer', usedPrinter: 'Default', usedFallback: true }, basePrinter, 'V-00001'))
      .toMatchObject({ kind: 'warning' })
    expect(printOutcomeMessage({ ok: true, via: 'desktop-dialog' }, basePrinter, 'V-00001').kind).toBe('info')
    expect(printOutcomeMessage({ ok: true, via: 'browser-dialog' }, basePrinter, 'V-00001').kind).toBe('info')
    expect(printOutcomeMessage({ ok: false, via: 'failed', code: 'DIALOG_CANCELLED' }, basePrinter, 'V-00001').kind).toBe('info')
    expect(printOutcomeMessage({ ok: false, via: 'failed', code: 'NO_PRINTERS' }, basePrinter, 'V-00001')).toMatchObject({ kind: 'error' })
    expect(printOutcomeMessage({ ok: false, via: 'failed', code: 'PRINTER_NOT_FOUND' }, basePrinter, 'V-00001')).toMatchObject({ kind: 'warning' })
    expect(printOutcomeMessage({ ok: false, via: 'failed', code: 'PRINT_FAILED', error: 'atasco' }, basePrinter, 'V-00001'))
      .toEqual({ kind: 'error', text: 'No se pudo imprimir el ticket V-00001: atasco. Puedes reimprimirlo desde Ventas.' })
  })

  it('la plantilla de ejemplo conserva el formato completo', () => {
    const html = renderTicketHtml(DEFAULT_TICKET_TEMPLATE, sampleTicketData(16), DEFAULT_PRINTER)
    expect(html).toContain('TICKET DE VENTA')
    expect(html).toContain('$122.00')
    expect(html.length).toBeGreaterThan(1000)
  })
})
