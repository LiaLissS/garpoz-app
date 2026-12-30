import { getDesktopApi } from '../data/desktop'
import type { PrinterSettings, Sale } from '../types'
import { renderTicketHtml, sampleTicketData, ticketDataFromSale, type TicketData } from './tickets'

export type PrintVia = 'desktop-printer' | 'desktop-dialog' | 'browser-dialog' | 'failed'

export type PrintOutcome = {
  ok: boolean
  via: PrintVia
  usedPrinter?: string
  usedFallback?: boolean
  code?: string
  error?: string
}

export type PrintMessage = { kind: 'success' | 'error' | 'warning' | 'info'; text: string }

const logoCache = new Map<string, string>()

/** Convierte el logo (ruta relativa, app:// o URL) en data URL para que el ticket impreso sea autocontenido. */
export async function toEmbeddedDataUrl(src: string): Promise<string> {
  if (!src) return ''
  if (/^data:/i.test(src)) return src
  const cached = logoCache.get(src)
  if (cached) return cached
  try {
    const absolute = new URL(src, window.location.href).href
    const response = await fetch(absolute)
    if (!response.ok) return src
    const blob = await response.blob()
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error)
      reader.readAsDataURL(blob)
    })
    if (dataUrl.startsWith('data:')) logoCache.set(src, dataUrl)
    return dataUrl
  } catch {
    return src
  }
}

/** Refuerza el estilo de impresión (márgenes del navegador y colores fieles). */
export function injectPrintBaseStyle(html: string, pageMargin = '0'): string {
  const style = `<style data-garpoz-print="1">@page{margin:${pageMargin};} html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact;}</style>`
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${style}\n</head>`)
  return `${style}\n${html}`
}

export async function buildRenderedTicketHtml(template: string, data: TicketData, printer: PrinterSettings): Promise<string> {
  const logo = await toEmbeddedDataUrl(printer.logo)
  return injectPrintBaseStyle(renderTicketHtml(template, data, { ...printer, logo }))
}

export async function buildSaleTicketHtml(sale: Sale, printer: PrinterSettings): Promise<string> {
  return buildRenderedTicketHtml(printer.template, ticketDataFromSale(sale, printer.ivaRate), printer)
}

export async function buildSampleTicketHtml(printer: PrinterSettings): Promise<string> {
  return buildRenderedTicketHtml(printer.template, sampleTicketData(printer.ivaRate), printer)
}

/** Impresión desde navegador (web/PWA): usa un iframe oculto para que el diálogo del navegador elija cualquier impresora. */
export function printInBrowser(html: string): Promise<PrintOutcome> {
  return new Promise((resolve) => {
    let settled = false
    const done = (outcome: PrintOutcome) => {
      if (settled) return
      settled = true
      resolve(outcome)
    }
    try {
      const iframe = document.createElement('iframe')
      iframe.setAttribute('aria-hidden', 'true')
      iframe.setAttribute('title', 'Impresión de ticket GarPoz')
      iframe.style.position = 'fixed'
      iframe.style.right = '0'
      iframe.style.bottom = '0'
      iframe.style.width = '240px'
      iframe.style.height = '640px'
      iframe.style.border = '0'
      iframe.style.opacity = '0'
      iframe.style.pointerEvents = 'none'
      let removed = false
      const cleanup = () => {
        if (removed) return
        removed = true
        window.setTimeout(() => iframe.remove(), 1500)
      }
      iframe.onload = () => {
        try {
          const win = iframe.contentWindow
          const doc = iframe.contentDocument
          if (!win || !doc) { iframe.remove(); done({ ok: false, via: 'failed', code: 'BROWSER_PRINT_FAILED', error: 'El navegador no permitió preparar la impresión.' }); return }
          const waitFonts = doc.fonts && doc.fonts.ready ? doc.fonts.ready.catch(() => undefined) : Promise.resolve()
          void waitFonts.then(() => {
            try {
              win.addEventListener('afterprint', cleanup, { once: true })
              win.focus()
              win.print()
              window.setTimeout(cleanup, 60000)
              done({ ok: true, via: 'browser-dialog' })
            } catch (error) {
              iframe.remove()
              done({ ok: false, via: 'failed', code: 'BROWSER_PRINT_FAILED', error: error instanceof Error ? error.message : 'No se pudo abrir el diálogo de impresión.' })
            }
          })
        } catch {
          iframe.remove()
          done({ ok: false, via: 'failed', code: 'BROWSER_PRINT_FAILED', error: 'No se pudo abrir el diálogo de impresión.' })
        }
      }
      iframe.srcdoc = html
      document.body.appendChild(iframe)
      window.setTimeout(() => { if (!settled) { iframe.remove(); done({ ok: false, via: 'failed', code: 'BROWSER_PRINT_TIMEOUT', error: 'La impresión tardó demasiado.' }) } }, 15000)
    } catch (error) {
      done({ ok: false, via: 'failed', code: 'BROWSER_PRINT_FAILED', error: error instanceof Error ? error.message : 'No se pudo abrir el diálogo de impresión.' })
    }
  })
}

/** Imprime un ticket ya renderizado (HTML autocontenido) en la app de Windows o en el navegador. */
export async function printTicketHtml(html: string, printer: PrinterSettings, opts: { forceDialog?: boolean } = {}): Promise<PrintOutcome> {
  const desktop = getDesktopApi()
  if (!desktop) return printInBrowser(html)
  try {
    const result = await desktop.printTicket({
      html,
      deviceName: printer.deviceName || '',
      printerName: printer.name || '',
      copies: printer.copies,
      width: printer.width,
      forceDialog: Boolean(opts.forceDialog),
    })
    if (result.ok) {
      return {
        ok: true,
        via: result.viaDialog ? 'desktop-dialog' : 'desktop-printer',
        usedPrinter: result.usedPrinter,
        usedFallback: result.usedFallback,
        code: result.code,
      }
    }
    return {
      ok: false,
      via: 'failed',
      code: result.code || 'PRINT_FAILED',
      error: result.error || 'No se pudo imprimir el ticket.',
      usedPrinter: result.usedPrinter,
    }
  } catch (error) {
    return {
      ok: false,
      via: 'failed',
      code: 'PRINT_EXCEPTION',
      error: error instanceof Error ? error.message : 'No se pudo imprimir el ticket.',
    }
  }
}

export function printOutcomeMessage(outcome: PrintOutcome, printer: PrinterSettings, folio: string): PrintMessage {
  const copies = Math.min(5, Math.max(1, Math.round(Number(printer.copies) || 1)))
  const alias = printer.name?.trim() || 'impresora configurada'
  if (outcome.ok) {
    if (outcome.via === 'desktop-printer') {
      const used = outcome.usedPrinter || alias
      if (outcome.usedFallback) {
        return { kind: 'warning', text: `La impresora configurada no está disponible. Ticket ${folio} impreso en "${used}" (${copies} copia(s)).` }
      }
      return { kind: 'success', text: `Ticket ${folio} enviado a "${used}" (${copies} copia(s)).` }
    }
    if (outcome.via === 'desktop-dialog') {
      return { kind: 'info', text: `Ticket ${folio}: se abrió el diálogo de impresión${outcome.usedPrinter ? ` (${outcome.usedPrinter})` : ''}.` }
    }
    return { kind: 'info', text: `Ticket ${folio}: elige la impresora en el diálogo de impresión del navegador.` }
  }
  if (outcome.code === 'DIALOG_CANCELLED') return { kind: 'info', text: `Impresión del ticket ${folio} cancelada.` }
  if (outcome.code === 'NO_PRINTERS') {
    return { kind: 'error', text: `No se pudo imprimir el ticket ${folio}: no hay impresoras instaladas en Windows. Instala o configura una impresora y reimprímelo desde Ventas.` }
  }
  if (outcome.code === 'PRINTER_NOT_FOUND') {
    return { kind: 'warning', text: `No se encontró la impresora "${printer.deviceName || alias}". El ticket ${folio} no se imprimió; reimprímelo desde Ventas o elige otra impresora en Configuración.` }
  }
  return { kind: 'error', text: `No se pudo imprimir el ticket ${folio}: ${outcome.error || 'error desconocido'}. Puedes reimprimirlo desde Ventas.` }
}
