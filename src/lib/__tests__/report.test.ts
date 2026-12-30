import { describe, expect, it } from 'vitest'
import { buildReportHtml, reportIvaLabel, type ReportPrintData } from '../report'

const baseReport = (overrides: Partial<ReportPrintData> = {}): ReportPrintData => ({
  businessName: 'Abarrotes <La Esquina> & Cía',
  slogan: 'Abarrotes y Artículos para el Hogar',
  address: 'Av. Principal #214, Col. Centro',
  phone: 'Tel: 228 123 4567',
  logo: 'data:image/png;base64,AAAA',
  periodLabel: '27 dic 2026 – 30 dic 2026',
  ivaRate: 8,
  generatedAt: '30 de diciembre de 2026 11:45',
  totals: { sales: 108, tickets: 1, average: 108, items: 1, pending: 0 },
  payments: [
    { label: 'Efectivo', amount: 108 },
    { label: 'Tarjeta', amount: 0 },
    { label: 'Transferencia', amount: 0 },
    { label: 'Por pagar', amount: 0 },
  ],
  topProducts: [{ name: 'Coca-Cola <600 ml>', units: 1, revenue: 108 }],
  sales: [{ folio: 'V-00001', date: '2026-12-30', time: '11:40', method: 'Efectivo', items: 1, total: 108 }],
  ...overrides,
})

describe('reporte de ventas imprimible', () => {
  it('formatea la etiqueta de IVA para 16, 8 y valores personalizados', () => {
    expect(reportIvaLabel(16)).toBe('16%')
    expect(reportIvaLabel(8)).toBe('8%')
    expect(reportIvaLabel(8.5)).toBe('8.50%')
    expect(reportIvaLabel(Number.NaN)).toBe('0%')
  })

  it('genera un HTML autocontenido con datos del negocio, IVA, pagos, productos y ventas', () => {
    const html = buildReportHtml(baseReport())
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('Abarrotes &lt;La Esquina&gt; &amp; Cía')
    expect(html).toContain('Reporte de ventas')
    expect(html).toContain('Periodo: 27 dic 2026 – 30 dic 2026')
    expect(html).toContain('IVA aplicado: 8%')
    expect(html).toContain('$108.00')
    expect(html).toContain('Efectivo')
    expect(html).toContain('Coca-Cola &lt;600 ml&gt;')
    expect(html).toContain('V-00001')
    expect(html).toContain('data:image/png;base64,AAAA')
    expect(html).not.toContain('Coca-Cola <600 ml>')
  })

  it('omite el logo si no existe y avisa cuando la lista de ventas se truncó', () => {
    const html = buildReportHtml(baseReport({ logo: '', sales: [], topProducts: [], truncatedSales: true }))
    expect(html).not.toContain('class="logo"')
    expect(html).toContain('Sin ventas en el periodo.')
    expect(html).toContain('Sin productos vendidos en el periodo.')
    expect(html).toContain('Ventas del periodo (últimas 150)')
  })
})
