import { escapeHtml, round2, ticketMoney } from './tickets'

export type ReportPaymentRow = { label: string; amount: number }
export type ReportProductRow = { name: string; units: number; revenue: number }
export type ReportSaleRow = { folio: string; date: string; time: string; method: string; items: number; total: number }

export type ReportPrintData = {
  businessName: string
  slogan?: string
  address?: string
  phone?: string
  logo?: string
  periodLabel: string
  ivaRate: number
  generatedAt: string
  totals: { sales: number; tickets: number; average: number; items: number; pending: number }
  payments: ReportPaymentRow[]
  topProducts: ReportProductRow[]
  sales: ReportSaleRow[]
  truncatedSales?: boolean
}

export function reportIvaLabel(ivaRate: number): string {
  const rate = round2(Number.isFinite(ivaRate) ? ivaRate : 0)
  return `${Number.isInteger(rate) ? rate : rate.toFixed(2)}%`
}

function methodLabel(method: string): string {
  if (method === 'por_pagar') return 'Por pagar'
  if (method === 'transferencia') return 'Transferencia'
  if (method === 'mixto') return 'Mixto'
  if (method === 'tarjeta') return 'Tarjeta'
  if (method === 'efectivo') return 'Efectivo'
  return method
}

/** HTML autocontenido del reporte de ventas para imprimir en impresora térmica o de hoja. */
export function buildReportHtml(data: ReportPrintData): string {
  const logo = data.logo ? `<img src="${escapeHtml(data.logo)}" alt="Logo" class="logo">` : ''
  const payRows = data.payments
    .map((p) => `<tr><td>${escapeHtml(p.label)}</td><td class="right">${escapeHtml(ticketMoney(p.amount))}</td></tr>`)
    .join('')
  const productRows = data.topProducts.length > 0
    ? data.topProducts
      .map((p, i) => `<tr><td class="num">${i + 1}</td><td>${escapeHtml(p.name)}</td><td class="right">${p.units}</td><td class="right">${escapeHtml(ticketMoney(p.revenue))}</td></tr>`)
      .join('')
    : '<tr><td colspan="4" class="center muted">Sin productos vendidos en el periodo.</td></tr>'
  const saleRows = data.sales.length > 0
    ? data.sales
      .map((s) => `<tr><td class="mono">${escapeHtml(s.folio)}</td><td class="mono">${escapeHtml(s.date)} ${escapeHtml(s.time)}</td><td>${escapeHtml(methodLabel(s.method))}</td><td class="right">${s.items}</td><td class="right strong">${escapeHtml(ticketMoney(s.total))}</td></tr>`)
      .join('')
    : '<tr><td colspan="5" class="center muted">Sin ventas en el periodo.</td></tr>'

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Reporte de ventas — ${escapeHtml(data.businessName || 'GarPoz')}</title>
  <style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, Helvetica, sans-serif; color: #111; margin: 0; padding: 8mm; font-size: 11px; line-height: 1.35; }
    .center { text-align: center; }
    .right { text-align: right; }
    .strong { font-weight: 700; }
    .muted { color: #666; }
    .mono { font-family: 'Courier New', Courier, monospace; font-size: 10px; }
    .header { display: flex; align-items: center; gap: 10px; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 10px; }
    .logo { max-height: 52px; max-width: 110px; object-fit: contain; }
    .business { flex: 1; min-width: 0; }
    .business h1 { font-size: 16px; margin: 0 0 2px; letter-spacing: 0.3px; }
    .business p { margin: 0; font-size: 10px; color: #333; }
    .report-title { display: flex; justify-content: space-between; align-items: flex-end; gap: 8px; margin-bottom: 6px; }
    .report-title h2 { font-size: 14px; margin: 0; }
    .report-title .meta { font-size: 10px; color: #444; text-align: right; }
    .period { font-weight: 700; font-size: 12px; margin-bottom: 8px; }
    .kpis { display: flex; flex-wrap: wrap; border: 1px solid #bbb; border-radius: 4px; margin-bottom: 10px; }
    .kpi { flex: 1 1 33%; min-width: 110px; padding: 6px 8px; border-right: 1px solid #ddd; border-bottom: 1px solid #ddd; }
    .kpi .label { font-size: 9px; text-transform: uppercase; color: #555; }
    .kpi .value { font-size: 14px; font-weight: 700; margin-top: 1px; }
    h3 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; margin: 10px 0 4px; padding-bottom: 2px; border-bottom: 1px solid #999; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { padding: 3px 4px; border-bottom: 1px solid #ddd; text-align: left; vertical-align: top; word-break: break-word; }
    th { background: #f2f2f2; font-size: 9px; text-transform: uppercase; color: #333; }
    .footer { margin-top: 12px; padding-top: 6px; border-top: 1px dashed #999; font-size: 9px; color: #555; text-align: center; }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
  </style>
</head>
<body>
  <div class="header">
    ${logo}
    <div class="business">
      <h1>${escapeHtml(data.businessName || 'GarPoz')}</h1>
      ${data.slogan ? `<p>${escapeHtml(data.slogan)}</p>` : ''}
      ${data.address ? `<p>${escapeHtml(data.address)}</p>` : ''}
      ${data.phone ? `<p>${escapeHtml(data.phone)}</p>` : ''}
    </div>
  </div>

  <div class="report-title">
    <h2>Reporte de ventas</h2>
    <div class="meta">Generado: ${escapeHtml(data.generatedAt)}<br>IVA aplicado: ${escapeHtml(reportIvaLabel(data.ivaRate))}</div>
  </div>
  <div class="period">Periodo: ${escapeHtml(data.periodLabel)}</div>

  <div class="kpis">
    <div class="kpi"><div class="label">Ventas del periodo</div><div class="value">${escapeHtml(ticketMoney(data.totals.sales))}</div></div>
    <div class="kpi"><div class="label">Tickets</div><div class="value">${data.totals.tickets}</div></div>
    <div class="kpi"><div class="label">Ticket promedio</div><div class="value">${escapeHtml(ticketMoney(data.totals.average))}</div></div>
    <div class="kpi"><div class="label">Artículos vendidos</div><div class="value">${data.totals.items}</div></div>
    <div class="kpi"><div class="label">Por pagar pendiente</div><div class="value">${escapeHtml(ticketMoney(data.totals.pending))}</div></div>
    <div class="kpi"><div class="label">Tasa de IVA</div><div class="value">${escapeHtml(reportIvaLabel(data.ivaRate))}</div></div>
  </div>

  <h3>Métodos de pago</h3>
  <table>
    <thead><tr><th>Método</th><th class="right">Importe</th></tr></thead>
    <tbody>${payRows}</tbody>
  </table>

  <h3>Productos más vendidos</h3>
  <table>
    <thead><tr><th style="width:8%">#</th><th>Producto</th><th class="right" style="width:18%">Piezas</th><th class="right" style="width:25%">Ingresos</th></tr></thead>
    <tbody>${productRows}</tbody>
  </table>

  <h3>Ventas del periodo${data.truncatedSales ? ' (últimas 150)' : ''}</h3>
  <table>
    <thead><tr><th style="width:16%">Folio</th><th style="width:30%">Fecha / hora</th><th>Pago</th><th class="right" style="width:12%">Art.</th><th class="right" style="width:22%">Total</th></tr></thead>
    <tbody>${saleRows}</tbody>
  </table>

  <div class="footer">Reporte generado por GarPoz · ${escapeHtml(data.generatedAt)}</div>
</body>
</html>`
}
