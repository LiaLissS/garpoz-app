import { TODAY } from '../data/clock'
import type { PaymentMethod, PrinterSettings, Sale, SaleLine, TicketTemplate } from '../types'

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const ticketMoney = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })

const LOGO_PATH = `${import.meta.env.BASE_URL}garpoz-logo.png`

export type TicketLineData = { name: string; quantity: number; price: number; total: number; discount?: number; isCombo?: boolean; regularPrice?: number; comboPrice?: number; comboItems?: { name: string; quantity: number }[] }
export type TicketData = { folio: string; date: string; time: string; cashier: string; customer: string; method: string; lines: TicketLineData[]; subtotal: number; discount: number; iva: number; total: number; received: number; change: number; articulos: number }

export function buildTicketHtml(theme: { accent: string; band: string; note?: string; footer: string[]; logoFilter?: string }): string {
  const footerLines = theme.footer.map((line) => `    <div>${line}</div>`).join('\n')
  const noteBlock = theme.note ? `\n  <div class="season-note">${theme.note}</div>` : ''
  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Ticket GARPOZ</title>
  <style>
    @page { margin: 0; }
    body {
      font-family: 'Courier New', Courier, monospace;
      width: {{ancho}}mm;
      margin: 0 auto;
      padding: 5mm;
      font-size: 12px;
      color: #000;
      background: #fff;
      box-sizing: border-box;
    }
    .center { text-align: center; }
    .logo { max-width: {{logoAncho}}px; height: auto; margin-bottom: 4px; filter: ${theme.logoFilter || 'grayscale(100%) contrast(200%)'}; }
    .line { border-top: 1px dashed ${theme.accent}; margin: 6px 0; }
    .double-line { border-top: 2px dashed ${theme.accent}; margin: 6px 0; }
    .season-note { text-align: center; color: ${theme.accent}; background: ${theme.band}; font-weight: bold; font-size: 11px; padding: 2px 0; margin: 4px 0; border: 1px dashed ${theme.accent}; letter-spacing: 0.5px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 2px 0; font-size: 11px; vertical-align: top; }
    th { color: ${theme.accent}; }
    .right { text-align: right; }
    .bold { font-weight: bold; }
    .flex { display: flex; justify-content: space-between; gap: 6px; }
    .combo-tag { font-size: 9px; border: 1px solid ${theme.accent}; color: ${theme.accent}; padding: 0 3px; margin-left: 3px; vertical-align: middle; white-space: nowrap; }
    .combo-detail { font-size: 9px; color: #000; padding-bottom: 3px !important; }
    .total-row { color: ${theme.accent}; }
  </style>
</head>
<body>

  <div class="center">
    <img src="{{logo}}" alt="{{negocio}}" class="logo">
    <div class="bold">{{negocio}}</div>
    <div>{{eslogan}}</div>
    <div>{{direccion}}</div>
    <div>{{telefono}}</div>
  </div>${noteBlock}

  <div class="line"></div>

  <div class="bold">TICKET DE VENTA &nbsp;&nbsp;{{folio}}</div>
  <div class="flex">
    <span>FECHA: {{fecha}}</span>
    <span>HORA: {{hora}}</span>
  </div>
  <div>MÉTODO DE PAGO: {{metodo}}</div>
  <div class="flex">
    <span>ATENDIÓ: {{cajero}}</span>
    <span>CLIENTE: {{cliente}}</span>
  </div>

  <div class="double-line"></div>

  <table>
    <thead>
      <tr>
        <th style="text-align:left;">CANT</th>
        <th style="text-align:left;">DESCRIPCIÓN</th>
        <th class="right">P.UNIT</th>
        <th class="right">IMPORTE</th>
      </tr>
    </thead>
    <tbody>{{items}}</tbody>
  </table>

  <div class="line"></div>
{{descuentoBloque}}
  <div class="flex"><span>SUBTOTAL:</span><span>{{subtotal}}</span></div>
  <div class="flex"><span>IVA ({{ivaPct}}%):</span><span>{{iva}}</span></div>
  <div class="flex bold total-row"><span>TOTAL MXN:</span><span>{{total}}</span></div>

  <div class="line"></div>

  <div class="flex"><span>PAGÓ CON:</span><span>{{recibido}}</span></div>
  <div class="flex"><span>CAMBIO:</span><span>{{cambio}}</span></div>

  <div class="double-line"></div>

  <div>Artículos: {{articulos}}</div>

  <div class="line"></div>

  <div class="center">
${footerLines}
  </div>

</body>
</html>`
}

export const TICKET_PRESETS: TicketTemplate[] = [
  { id: 'clasico', name: 'Clásico GARPOZ', html: buildTicketHtml({ accent: '#000000', band: '#ffffff', footer: ['¡GRACIAS POR SU COMPRA!', '¡VUELVA PRONTO!'] }) },
  { id: 'navidad', name: 'Navidad', html: buildTicketHtml({ accent: '#b91c1c', band: '#fef2f2', note: '★ ESPECIAL DE NAVIDAD ★', logoFilter: 'none', footer: ['¡FELIZ NAVIDAD!', '¡PRÓSPERO AÑO NUEVO!'] }) },
  { id: 'dia-de-muertos', name: 'Día de Muertos', html: buildTicketHtml({ accent: '#6d28d9', band: '#f5f3ff', note: '✦ DÍA DE MUERTOS ✦', logoFilter: 'none', footer: ['¡FELIZ DÍA DE MUERTOS!', 'RECUERDA A QUIENES AMAS'] }) },
  { id: 'verano', name: 'Verano', html: buildTicketHtml({ accent: '#0e7490', band: '#ecfeff', note: '☀ TEMPORADA DE VERANO ☀', logoFilter: 'none', footer: ['¡DISFRUTA EL VERANO!', '¡VUELVA PRONTO!'] }) },
  { id: 'escolar', name: 'Regreso a clases', html: buildTicketHtml({ accent: '#1d4ed8', band: '#eff6ff', note: '✎ TEMPORADA ESCOLAR ✎', logoFilter: 'none', footer: ['¡FELIZ REGRESO A CLASES!', '¡ÉXITO EN ESTE CICLO!'] }) },
]

export const AUTO_DEFAULT_PRINTER_NAME = 'Impresora predeterminada de Windows'

/** Tipos de IVA que GarPoz muestra en la configuración y en el ticket. */
export const IVA_TYPES = [
  { rate: 16, label: '16% — Tasa general' },
  { rate: 8, label: '8% — Región frontera' },
  { rate: 0, label: '0% — Exento' },
] as const

export const DEFAULT_TICKET_TEMPLATE = TICKET_PRESETS[0].html
export const DEFAULT_PRINTER: PrinterSettings = {
  name: AUTO_DEFAULT_PRINTER_NAME, width: '58', copies: 1, autoPrint: true, template: DEFAULT_TICKET_TEMPLATE,
  logo: LOGO_PATH, businessName: 'GARPOZ', slogan: 'Abarrotes y Artículos para el Hogar',
  address: 'Av. Principal #214, Col. Centro, C.P. 91000', phone: 'Tel: 228 123 4567', ivaRate: 16, season: 'clasico',
}
export const TICKET_VARS = ['{{logo}}', '{{negocio}}', '{{eslogan}}', '{{direccion}}', '{{telefono}}', '{{folio}}', '{{fecha}}', '{{hora}}', '{{cajero}}', '{{cliente}}', '{{metodo}}', '{{items}}', '{{descuentoBloque}}', '{{descuento}}', '{{subtotal}}', '{{ivaPct}}', '{{iva}}', '{{total}}', '{{recibido}}', '{{cambio}}', '{{articulos}}', '{{ancho}}', '{{logoAncho}}']

// Clave del almacenamiento anterior: solo se usa para migrar la configuración de impresora.
export const LEGACY_PRINTER_KEY = 'garpoz.printer.v1'

export function loadLegacyStored<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return (JSON.parse(raw) as T) ?? null
  } catch { return null }
}

export function normalizePrinterSettings(raw: Partial<PrinterSettings> | null | undefined): PrinterSettings {
  const data = raw && typeof raw === 'object' ? raw : {}
  const storedTemplate = typeof data.template === 'string' && /<[a-z][\s\S]*>/i.test(data.template) ? data.template : DEFAULT_TICKET_TEMPLATE
  const storedRate = Number(data.ivaRate)
  const storedLogo = typeof data.logo === 'string' && data.logo && data.logo !== '/garpoz-logo.png' ? data.logo : DEFAULT_PRINTER.logo
  const deviceName = typeof data.deviceName === 'string' && data.deviceName.trim() ? data.deviceName.trim() : undefined
  const rawName = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : AUTO_DEFAULT_PRINTER_NAME
  // El nombre genérico de versiones anteriores no corresponde a una impresora real de Windows:
  // sin impresora elegida se usa la predeterminada del sistema.
  const name = !deviceName && rawName === 'POS-58 (Windows)' ? AUTO_DEFAULT_PRINTER_NAME : rawName
  return {
    name,
    ...(deviceName ? { deviceName } : {}),
    width: data.width === '80' ? '80' : '58',
    copies: Number.isFinite(Number(data.copies)) ? Math.min(5, Math.max(1, Math.round(Number(data.copies)))) : DEFAULT_PRINTER.copies,
    autoPrint: typeof data.autoPrint === 'boolean' ? data.autoPrint : DEFAULT_PRINTER.autoPrint,
    template: storedTemplate,
    logo: storedLogo,
    businessName: typeof data.businessName === 'string' ? data.businessName : DEFAULT_PRINTER.businessName,
    slogan: typeof data.slogan === 'string' ? data.slogan : DEFAULT_PRINTER.slogan,
    address: typeof data.address === 'string' ? data.address : DEFAULT_PRINTER.address,
    phone: typeof data.phone === 'string' ? data.phone : DEFAULT_PRINTER.phone,
    ivaRate: Number.isFinite(storedRate) ? Math.max(0, Math.min(100, storedRate)) : DEFAULT_PRINTER.ivaRate,
    season: typeof data.season === 'string' && data.season ? data.season : DEFAULT_PRINTER.season,
  }
}

/** Configuración sincronizable entre dispositivos: sin el nombre interno de impresora de este equipo. */
export function withoutPrinterDevice(settings: PrinterSettings): PrinterSettings {
  return {
    name: settings.name,
    width: settings.width,
    copies: settings.copies,
    autoPrint: settings.autoPrint,
    template: settings.template,
    logo: settings.logo,
    businessName: settings.businessName,
    slogan: settings.slogan,
    address: settings.address,
    phone: settings.phone,
    ivaRate: settings.ivaRate,
    season: settings.season,
  }
}

/** Huella estable de la configuración para saber si hay cambios sin guardar. */
export function printerSettingsKey(raw: Partial<PrinterSettings> | null | undefined): string {
  return JSON.stringify(normalizePrinterSettings(raw))
}

export function loadLegacyPrinterSettings(): PrinterSettings {
  return normalizePrinterSettings(loadLegacyStored<Partial<PrinterSettings>>(LEGACY_PRINTER_KEY))
}

export function paymentMethodLabel(method: string, customerName?: string): string {
  if (method === 'por_pagar') return `Por pagar${customerName ? ` (${customerName})` : ''}`
  if (method === 'transferencia') return 'Transferencia'
  if (method === 'mixto') return 'Mixto'
  return method.charAt(0).toUpperCase() + method.slice(1)
}

export function formatTicketFolio(folio: string): string {
  const digits = folio.replace(/^[A-Za-z]+-?/, '')
  return `#${digits || folio}`
}
export function formatTicketDate(date: string): string {
  const parts = date.split('-')
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : date
}
export function formatTicketTime(time: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(time)
  if (!m) return time
  const h24 = Number(m[1])
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 || 12
  return `${String(h12).padStart(2, '0')}:${m[2]} ${suffix}`
}
export function computeIvaBreakdown(total: number, ivaRate: number) {
  const rate = Math.max(0, Math.min(100, Number.isFinite(ivaRate) ? ivaRate : 16))
  const subtotal = rate > 0 ? round2(total / (1 + rate / 100)) : round2(total)
  return { subtotal, iva: round2(total - subtotal), rate }
}

export function ticketDataFromSale(sale: Sale, ivaRate = 16): TicketData {
  const rawLines: SaleLine[] = sale.lines && sale.lines.length > 0
    ? sale.lines
    : [{ productId: '', name: `Artículos (${sale.items})`, barcode: '', quantity: 1, price: sale.total, discount: 0, total: sale.total }]
  const lines: TicketLineData[] = rawLines.map((l) => {
    if (l.isCombo) {
      const regular = l.regularPrice ?? l.price
      const comboPrice = round2(Math.max(0, l.price - l.discount))
      return { name: l.name, quantity: l.quantity, price: comboPrice, total: l.total, discount: l.discount, isCombo: true, regularPrice: regular, comboPrice, comboItems: (l.comboItems || []).map((i) => ({ name: i.name, quantity: i.quantity })) }
    }
    return { name: l.name, quantity: l.quantity, price: round2(Math.max(0, l.price - l.discount)), total: l.total }
  })
  const { subtotal, iva } = computeIvaBreakdown(sale.total, ivaRate)
  const discount = round2(rawLines.reduce((sum, l) => sum + l.discount * l.quantity, 0))
  const cashPaid = sale.payments.filter((p) => p.method === 'efectivo').reduce((sum, p) => sum + p.amount, 0)
  return {
    folio: sale.folio, date: sale.date, time: sale.time, cashier: sale.cashier,
    customer: sale.customerName || 'Público general',
    method: paymentMethodLabel(sale.paymentMethod, sale.customerName),
    lines, subtotal, discount, iva, total: sale.total,
    received: cashPaid > 0 ? cashPaid : sale.total,
    change: cashPaid > 0 ? round2(Math.max(0, cashPaid - sale.total)) : 0,
    articulos: sale.items,
  }
}

export function sampleTicketData(ivaRate: number): TicketData {
  const lines: TicketLineData[] = [
    { name: 'Coca-Cola 600 ml', quantity: 2, price: 18, total: 36 },
    { name: 'Combo Coca + Sabritas', quantity: 1, price: 34, total: 34, discount: 4, isCombo: true, regularPrice: 38, comboPrice: 34, comboItems: [{ name: 'Coca-Cola 600 ml', quantity: 1 }, { name: 'Sabritas originales 45 g', quantity: 1 }] },
    { name: 'Pan blanco Bimbo grande', quantity: 1, price: 52, total: 52 },
  ]
  const total = 122
  const { subtotal, iva } = computeIvaBreakdown(total, ivaRate)
  return { folio: 'V-00001', date: TODAY, time: '16:42', cashier: 'Admin', customer: 'Público general', method: 'Efectivo', lines, subtotal, discount: 4, iva, total, received: 150, change: 28, articulos: 5 }
}

export function renderTicketHtml(template: string, data: TicketData, settings: Pick<PrinterSettings, 'width' | 'logo' | 'businessName' | 'slogan' | 'address' | 'phone' | 'ivaRate'>): string {
  const width = settings.width === '80' ? '80' : '58'
  const itemRows: string[] = []
  for (const l of data.lines) {
    const desc = l.isCombo ? `${escapeHtml(l.name)} <span class="combo-tag">COMBO</span>` : escapeHtml(l.name)
    itemRows.push(`<tr><td>${l.quantity}</td><td>${desc}</td><td class="right">${ticketMoney(l.price)}</td><td class="right">${ticketMoney(l.total)}</td></tr>`)
    if (l.isCombo) {
      const regular = l.regularPrice ?? l.price
      const comboPrice = l.comboPrice ?? l.price
      const saving = round2(Math.max(0, (regular - comboPrice) * l.quantity))
      const includes = l.comboItems && l.comboItems.length > 0 ? `<br>Incluye: ${l.comboItems.map((i) => `${i.quantity}× ${escapeHtml(i.name)}`).join(' + ')}` : ''
      itemRows.push(`<tr><td></td><td colspan="3" class="combo-detail">Precio normal ${ticketMoney(regular)} c/u · Precio combo ${ticketMoney(comboPrice)} c/u · Descuento -${ticketMoney(saving)}${includes}</td></tr>`)
    }
  }
  if (itemRows.length === 0) itemRows.push('<tr><td colspan="4">(Sin artículos)</td></tr>')
  const { rate } = computeIvaBreakdown(data.total, settings.ivaRate)
  const ivaPct = Number.isInteger(rate) ? String(rate) : String(round2(rate))
  const descuentoBloque = data.discount > 0 ? `  <div class="flex"><span>DESCUENTO:</span><span>-${ticketMoney(data.discount)}</span></div>` : ''
  const map: Record<string, string> = {
    logo: settings.logo || LOGO_PATH,
    logoancho: width === '80' ? '140' : '110',
    negocio: escapeHtml(settings.businessName || ''),
    eslogan: escapeHtml(settings.slogan || ''),
    direccion: escapeHtml(settings.address || ''),
    telefono: escapeHtml(settings.phone || ''),
    folio: formatTicketFolio(data.folio),
    fecha: formatTicketDate(data.date),
    hora: formatTicketTime(data.time),
    cajero: escapeHtml(data.cashier),
    cliente: escapeHtml(data.customer),
    metodo: escapeHtml(data.method),
    items: itemRows.join(''),
    descuentobloque: descuentoBloque,
    descuento: ticketMoney(data.discount),
    subtotal: ticketMoney(data.subtotal),
    ivapct: ivaPct,
    iva: ticketMoney(data.iva),
    total: ticketMoney(data.total),
    recibido: ticketMoney(data.received),
    cambio: ticketMoney(data.change),
    articulos: String(data.articulos),
    ancho: width,
  }
  return template.replace(/\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g, (match, a?: string, b?: string) => {
    const key = String(a || b || '').toLowerCase()
    return key in map ? map[key] : match
  })
}

export function extractTicketTemplate(input: string): string {
  const raw = input.replace(/^\uFEFF/, '').trim()
  if (!raw) return ''
  if (!/<[a-z][\s\S]*>/i.test(raw)) {
    const escaped = escapeHtml(raw).replace(/\{(\w+)\}/g, (_, key: string) => `{{${key}}}`)
    return `<!DOCTYPE html>\n<html lang="es">\n<head>\n<meta charset="UTF-8">\n<title>Ticket GARPOZ</title>\n<style>\n@page { margin: 0; }\nbody { font-family: 'Courier New', Courier, monospace; width: {{ancho}}mm; margin: 0 auto; padding: 5mm; font-size: 12px; color: #000; background: #fff; box-sizing: border-box; }\npre { white-space: pre-wrap; word-break: break-word; margin: 0; font-family: inherit; font-size: 12px; }\n</style>\n</head>\n<body>\n<pre>${escaped}</pre>\n</body>\n</html>`
  }
  let html = raw
  if (/\{\{\s*\w+\s*\}\}/.test(html)) return html
  html = html.replace(/(width\s*:\s*)\d+(?:\.\d+)?mm/gi, '$1{{ancho}}mm')
  html = html.replace(/<img\b[^>]*>/gi, (tag) => /\bsrc\s*=/i.test(tag) ? tag.replace(/\bsrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, 'src="{{logo}}"') : tag.replace(/<img\b/i, '<img src="{{logo}}"'))
  html = html.replace(/Abarrotes y Art[ií]culos para el Hogar/gi, '{{eslogan}}')
  html = html.replace(/Miscel[aá]nea y Abarrotes/gi, '{{eslogan}}')
  html = html.replace(/Av\.?\s*Principal\s*#?\s*214,?\s*Col\.?\s*Centro,?\s*(?:C\.?\s*P\.?\s*)?91000/gi, '{{direccion}}')
  html = html.replace(/Tel(?:[ée]fono)?\.?\s*:?\s*228\s*123\s*4567/gi, '{{telefono}}')
  html = html.replace(/(TICKET DE VENTA(?:&nbsp;|\s)*)(?:#|N[°ºo]\.?\s*)?\d{3,8}/gi, '$1{{folio}}')
  if (!/\{\{\s*folio\s*\}\}/.test(html)) html = html.replace(/#\d{4,6}\b/g, '{{folio}}')
  html = html.replace(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, '{{fecha}}')
  html = html.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?|AM|PM)?\b/gi, '{{hora}}')
  html = html.replace(/(M[ÉE]TODO DE PAGO:?\s*)(?:EFECTIVO|TARJETA(?:\s+DE\s+CR[ÉE]DITO)?|TRANSFERENCIA|MIXTO|POR PAGAR)/gi, '$1{{metodo}}')
  if (!/\{\{\s*metodo\s*\}\}/.test(html)) html = html.replace(/>\s*(EFECTIVO|TARJETA|TRANSFERENCIA|MIXTO)\s*</gi, '>{{metodo}}<')
  html = html.replace(/IVA\s*\(\s*\d+(?:\.\d+)?\s*%\s*\)/gi, 'IVA ({{ivaPct}}%)')
  if (/<table\b/i.test(html)) {
    if (/<tbody\b/i.test(html)) html = html.replace(/(<tbody\b[^>]*>)[\s\S]*?(<\/tbody>)/i, '$1{{items}}$2')
    else if (/<\/thead>/i.test(html)) html = html.replace(/(<\/thead>)[\s\S]*?(<\/table>)/i, '$1\n<tbody>{{items}}</tbody>\n$2')
    else html = html.replace(/(<table\b[^>]*>)[\s\S]*?(<\/table>)/i, '$1\n<tbody>{{items}}</tbody>\n$2')
  }
  const amount = (label: string, token: string) => {
    const re = new RegExp(`(?<![{A-Za-zÀ-ÿ])(${label}[^<]*<\\/(?:span|td|th|div)>\\s*<(?:span|td|th|div)[^>]*>)[^<]*(<\\/(?:span|td|th|div)>)`, 'i')
    html = html.replace(re, `$1{{${token}}}$2`)
  }
  amount('SUBTOTAL', 'subtotal')
  amount('IVA(?:\\s*\\([^)]*\\))?', 'iva')
  amount('TOTAL(?:\\s*MXN)?', 'total')
  amount('PAG[ÓO]\\s*CON', 'recibido')
  amount('CAMBIO', 'cambio')
  html = html.replace(/(Art[ií]culos:\s*)\d+/gi, '$1{{articulos}}')
  if (!/\{\{\s*descuentoBloque\s*\}\}/.test(html)) {
    const idx = html.search(/SUBTOTAL/i)
    if (idx >= 0) {
      const at = Math.max(html.lastIndexOf('\n', idx), html.lastIndexOf('<div', idx), html.lastIndexOf('<tr', idx))
      if (at >= 0) html = html.slice(0, at) + '{{descuentoBloque}}\n' + html.slice(at)
    }
  }
  return html
}

export type { PaymentMethod }
