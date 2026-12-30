import { describe, expect, it } from 'vitest'
import type { Sale } from '../../types'
import {
  AUTO_DEFAULT_PRINTER_NAME,
  buildTicketHtml,
  computeIvaBreakdown,
  DEFAULT_PRINTER,
  DEFAULT_TICKET_TEMPLATE,
  escapeHtml,
  extractTicketTemplate,
  formatTicketDate,
  formatTicketFolio,
  formatTicketTime,
  IVA_TYPES,
  normalizePrinterSettings,
  paymentMethodLabel,
  printerSettingsKey,
  renderTicketHtml,
  round2,
  sampleTicketData,
  ticketDataFromSale,
  withoutPrinterDevice,
} from '../tickets'

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 's-1',
    folio: 'V-00007',
    date: '2026-12-27',
    time: '16:42',
    cashier: 'Admin',
    items: 3,
    total: 100,
    paymentMethod: 'efectivo',
    payments: [{ method: 'efectivo', amount: 100 }],
    status: 'activa',
    paid: true,
    paidAmount: 100,
    lines: [
      { productId: 'p1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 2, price: 30, discount: 0, total: 60 },
      { productId: 'p2', name: 'Sabritas <Original> & "Sal"', barcode: '7501011100001', quantity: 1, price: 40, discount: 0, total: 40 },
    ],
    ...overrides,
  }
}

describe('utilidades de ticket', () => {
  it('redondea a dos decimales y escapa HTML', () => {
    expect(round2(10.005)).toBe(10.01)
    expect(round2(1.005)).toBe(1.01)
    expect(escapeHtml('<b>"A" & B</b>')).toBe('&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;')
  })

  it('calcula el IVA incluido en el total', () => {
    expect(computeIvaBreakdown(116, 16)).toEqual({ subtotal: 100, iva: 16, rate: 16 })
    expect(computeIvaBreakdown(100, 0)).toEqual({ subtotal: 100, iva: 0, rate: 0 })
    expect(computeIvaBreakdown(116, Number.NaN)).toEqual({ subtotal: 100, iva: 16, rate: 16 })
    expect(computeIvaBreakdown(116, 500).rate).toBe(100)
  })

  it('formatea folio, fecha, hora y método de pago', () => {
    expect(formatTicketFolio('V-00007')).toBe('#00007')
    expect(formatTicketFolio('CORTE-00003')).toBe('#00003')
    expect(formatTicketFolio('ABC')).toBe('#ABC')
    expect(formatTicketDate('2026-12-27')).toBe('27/12/2026')
    expect(formatTicketDate('otra')).toBe('otra')
    expect(formatTicketTime('00:05')).toBe('12:05 AM')
    expect(formatTicketTime('12:00')).toBe('12:00 PM')
    expect(formatTicketTime('16:42')).toBe('04:42 PM')
    expect(formatTicketTime('9:07')).toBe('09:07 AM')
    expect(paymentMethodLabel('efectivo')).toBe('Efectivo')
    expect(paymentMethodLabel('por_pagar', 'Ana')).toBe('Por pagar (Ana)')
    expect(paymentMethodLabel('transferencia')).toBe('Transferencia')
    expect(paymentMethodLabel('mixto')).toBe('Mixto')
  })
})

describe('normalización de impresora', () => {
  it('convierte el nombre genérico antiguo a impresora predeterminada', () => {
    const settings = normalizePrinterSettings({ name: 'POS-58 (Windows)' })
    expect(settings.name).toBe(AUTO_DEFAULT_PRINTER_NAME)
    expect(settings.width).toBe('58')
    expect(settings.copies).toBe(1)
    expect(settings.autoPrint).toBe(true)
    expect(settings.ivaRate).toBe(16)
    expect(settings.template).toBe(DEFAULT_TICKET_TEMPLATE)
  })

  it('conserva una impresora real y limites válidos', () => {
    const settings = normalizePrinterSettings({
      name: 'POS-58 (Windows)', deviceName: '  POS-58  ', width: '80', copies: 99, ivaRate: -5,
      template: '<html><body>{{folio}}</body></html>', logo: '', autoPrint: false,
    })
    expect(settings.deviceName).toBe('POS-58')
    expect(settings.name).toBe('POS-58 (Windows)')
    expect(settings.width).toBe('80')
    expect(settings.copies).toBe(5)
    expect(settings.ivaRate).toBe(0)
    expect(settings.autoPrint).toBe(false)
    expect(settings.logo).toBe(DEFAULT_PRINTER.logo)
  })

  it('descarta plantillas que no son HTML y topa copias/IVA', () => {
    const settings = normalizePrinterSettings({ template: 'solo texto', copies: 0, ivaRate: 999, season: '' })
    expect(settings.template).toBe(DEFAULT_TICKET_TEMPLATE)
    expect(settings.copies).toBe(1)
    expect(settings.ivaRate).toBe(100)
    expect(settings.season).toBe('clasico')
  })

  it('withoutPrinterDevice quita el nombre interno sin mutar la configuración', () => {
    const original = normalizePrinterSettings({ ...DEFAULT_PRINTER, deviceName: 'EPSON TM-T20' })
    const synced = withoutPrinterDevice(original)
    expect('deviceName' in synced).toBe(false)
    expect(original.deviceName).toBe('EPSON TM-T20')
  })

  it('printerSettingsKey detecta cambios reales', () => {
    const a = normalizePrinterSettings({ ...DEFAULT_PRINTER, copies: 1 })
    const b = normalizePrinterSettings({ ...DEFAULT_PRINTER, copies: 2 })
    expect(printerSettingsKey(a)).toBe(printerSettingsKey(normalizePrinterSettings({ ...DEFAULT_PRINTER })))
    expect(printerSettingsKey(a)).not.toBe(printerSettingsKey(b))
  })
})

describe('datos del ticket', () => {
  it('arma el ticket de una venta en efectivo con cambio', () => {
    const sale = makeSale({ payments: [{ method: 'efectivo', amount: 150 }] })
    const data = ticketDataFromSale(sale, 16)
    expect(data.folio).toBe('V-00007')
    expect(data.customer).toBe('Público general')
    expect(data.method).toBe('Efectivo')
    expect(data.received).toBe(150)
    expect(data.change).toBe(50)
    expect(data.subtotal).toBe(86.21)
    expect(data.iva).toBe(13.79)
    expect(data.total).toBe(100)
    expect(data.lines).toHaveLength(2)
    expect(data.lines[1].name).toContain('Sabritas')
  })

  it('no marca cambio cuando el pago es mixto o por pagar', () => {
    const mixto = ticketDataFromSale(makeSale({
      paymentMethod: 'mixto',
      payments: [{ method: 'efectivo', amount: 40 }, { method: 'tarjeta', amount: 60 }],
    }))
    expect(mixto.method).toBe('Mixto')
    expect(mixto.received).toBe(40)
    expect(mixto.change).toBe(0)

    const fiado = ticketDataFromSale(makeSale({
      paymentMethod: 'por_pagar',
      customerId: 'per-1',
      customerName: 'Ana',
      payments: [{ method: 'por_pagar', amount: 100 }],
      paid: false,
      paidAmount: 0,
    }))
    expect(fiado.customer).toBe('Ana')
    expect(fiado.method).toBe('Por pagar (Ana)')
    expect(fiado.received).toBe(100)
    expect(fiado.change).toBe(0)
  })

  it('calcula el descuento de combos y productos', () => {
    const sale = makeSale({
      total: 94,
      items: 4,
      lines: [
        { productId: 'p1', name: 'Coca', barcode: '1', quantity: 1, price: 18, discount: 0, total: 18 },
        {
          productId: 'combo-1', name: 'Combo', barcode: 'COMBO', quantity: 2, price: 38, discount: 4, total: 68,
          isCombo: true, comboId: 'combo-1', regularPrice: 38,
          comboItems: [{ productId: 'p1', name: 'Coca', quantity: 1 }, { productId: 'p2', name: 'Sabritas', quantity: 1 }],
        },
      ],
    })
    const data = ticketDataFromSale(sale, 16)
    expect(data.discount).toBe(8)
    expect(data.lines[1]).toMatchObject({ isCombo: true, regularPrice: 38, comboPrice: 34, discount: 4 })
    expect(data.lines[1].comboItems).toHaveLength(2)
  })

  it('usa una línea genérica si la venta antigua no tiene renglones', () => {
    const data = ticketDataFromSale(makeSale({ lines: undefined, items: 2, total: 58 }), 16)
    expect(data.lines).toHaveLength(1)
    expect(data.lines[0].name).toBe('Artículos (2)')
    expect(data.lines[0].total).toBe(58)
  })
})

describe('renderTicketHtml', () => {
  it('reemplaza variables, escapa datos y respeta variables desconocidas', () => {
    const sale = makeSale({ customerName: 'Cliente <VIP>', payments: [{ method: 'efectivo', amount: 120 }] })
    const html = renderTicketHtml(DEFAULT_TICKET_TEMPLATE, ticketDataFromSale(sale, 16), DEFAULT_PRINTER)
    expect(html).toContain('#00007')
    expect(html).toContain('27/12/2026')
    expect(html).toContain('04:42 PM')
    expect(html).toContain('Cliente &lt;VIP&gt;')
    expect(html).toContain('Sabritas &lt;Original&gt; &amp; &quot;Sal&quot;')
    expect(html).toContain('width: 58mm')
    expect(html).toContain('IVA (16%)')
    expect(html).toContain('$100.00')
    expect(html).toContain('$120.00')
    expect(html).toContain('$20.00')
    expect(html).not.toContain('DESCUENTO:')
    expect(html).toContain('GRACIAS POR SU COMPRA')
    const custom = renderTicketHtml('<p>{{folio}} {{desconocida}}</p>', ticketDataFromSale(sale, 16), { ...DEFAULT_PRINTER, width: '80' })
    expect(custom).toBe('<p>#00007 {{desconocida}}</p>')
  })

  it('soporta los tipos de IVA de 16% y 8% en el cálculo y en el ticket', () => {
    expect(IVA_TYPES.map((t) => t.rate)).toEqual([16, 8, 0])
    expect(computeIvaBreakdown(108, 8)).toEqual({ subtotal: 100, iva: 8, rate: 8 })
    const html = renderTicketHtml(
      DEFAULT_TICKET_TEMPLATE,
      ticketDataFromSale(makeSale({ total: 108, payments: [{ method: 'efectivo', amount: 108 }] }), 8),
      { ...DEFAULT_PRINTER, ivaRate: 8 },
    )
    expect(html).toContain('IVA (8%)')
    expect(html).toContain('$100.00')
    expect(html).toContain('$8.00')
    expect(html).not.toContain('IVA (16%)')
  })

  it('muestra el bloque de descuento y el detalle de combos', () => {
    const data = sampleTicketData(16)
    const html = renderTicketHtml(DEFAULT_TICKET_TEMPLATE, data, { ...DEFAULT_PRINTER, width: '80', logo: 'data:image/png;base64,AAA' })
    expect(html).toContain('width: 80mm')
    expect(html).toContain('data:image/png;base64,AAA')
    expect(html).toContain('DESCUENTO:')
    expect(html).toContain('COMBO')
    expect(html).toContain('Precio normal $38.00 c/u')
    expect(html).toContain('Precio combo $34.00 c/u')
    expect(html).toContain('Incluye: 1× Coca-Cola 600 ml + 1× Sabritas originales 45 g')
    expect(html).not.toMatch(/\{\{[a-zA-Z]+\}\}/)
  })

  it('buildTicketHtml inserta nota de temporada solo si existe', () => {
    const conNota = buildTicketHtml({ accent: '#f00', band: '#fee', note: 'NAVIDAD', footer: ['Gracias'] })
    expect(conNota).toContain('class="season-note">NAVIDAD</div>')
    const sinNota = buildTicketHtml({ accent: '#000', band: '#fff', footer: ['Gracias'] })
    expect(sinNota).not.toContain('season-note">')
    expect(sinNota).toContain('Gracias')
  })
})

describe('extractTicketTemplate', () => {
  it('convierte texto plano en plantilla HTML con variables', () => {
    const result = extractTicketTemplate('TICKET {folio}\nTotal: {total} <3 & más')
    expect(result).toContain('<!DOCTYPE html>')
    expect(result).toContain('{{folio}}')
    expect(result).toContain('{{total}}')
    expect(result).toContain('&lt;3 &amp; más')
    expect(extractTicketTemplate('   ')).toBe('')
  })

  it('conserva HTML que ya usa variables', () => {
    const input = '<html><body><p>{{folio}} {{items}}</p></body></html>'
    expect(extractTicketTemplate(input)).toBe(input)
  })

  it('detecta variables en un HTML escrito a mano', () => {
    const input = `<html><head><style>body { width: 58mm; }</style></head><body>
      <img src="logo.png"><div>TICKET DE VENTA #00012</div>
      <div>Fecha: 27/12/2026 Hora: 16:42</div>
      <div>MÉTODO DE PAGO: EFECTIVO</div>
      <table><thead><tr><th>Prod</th></tr></thead><tbody><tr><td>Coca</td></tr></tbody></table>
      <div><span>SUBTOTAL</span><span>$100.00</span></div>
      <div><span>IVA (16%)</span><span>$13.79</span></div>
      <div><span>TOTAL MXN</span><span>$100.00</span></div>
      <div><span>PAGÓ CON</span><span>$120.00</span></div>
      <div><span>CAMBIO</span><span>$20.00</span></div>
      <div>Artículos: 3</div>
    </body></html>`
    const result = extractTicketTemplate(input)
    expect(result).toContain('width: {{ancho}}mm')
    expect(result).toContain('src="{{logo}}"')
    expect(result).toContain('TICKET DE VENTA {{folio}}')
    expect(result).toContain('{{fecha}}')
    expect(result).toContain('{{hora}}')
    expect(result).toContain('MÉTODO DE PAGO: {{metodo}}')
    expect(result).toContain('<tbody>{{items}}</tbody>')
    expect(result).toContain('<span>SUBTOTAL</span><span>{{subtotal}}</span>')
    expect(result).toContain('{{ivaPct}}')
    expect(result).toContain('<span>TOTAL MXN</span><span>{{total}}</span>')
    expect(result).toContain('<span>PAGÓ CON</span><span>{{recibido}}</span>')
    expect(result).toContain('<span>CAMBIO</span><span>{{cambio}}</span>')
    expect(result).toContain('Artículos: {{articulos}}')
    expect(result).toContain('{{descuentoBloque}}')
  })
})
