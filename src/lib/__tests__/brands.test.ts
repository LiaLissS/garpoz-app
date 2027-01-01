import { describe, expect, it } from 'vitest'
import type { Product } from '../../types'
import { brandKey, isValidDateOnly, normalizeBrandCatalog, productTitle } from '../brands'

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 'p-1', name: 'Papas', barcode: '1', category: 'Botanas', supplier: 'Proveedor',
  salePrice: 20, cost: 10, stock: 5, minStock: 2, unit: 'pieza', active: true,
  ...overrides,
})

describe('marcas y fechas', () => {
  it('brandKey ignora mayúsculas, espacios sobrantes y comparación en español', () => {
    expect(brandKey('  Ruffles ')).toBe('ruffles')
    expect(brandKey('RUFFLES')).toBe(brandKey('ruffles'))
    expect(brandKey('')).toBe('')
  })

  it('productTitle muestra marca y nombre solo cuando hay marca', () => {
    expect(productTitle({ name: 'Papas' })).toBe('Papas')
    expect(productTitle({ brand: '   ', name: 'Papas' })).toBe('Papas')
    expect(productTitle({ brand: 'Ruffles', name: 'Papas' })).toBe('Ruffles · Papas')
    expect(productTitle({ brand: ' Ruffles ', name: 'Papas' })).toBe('Ruffles · Papas')
  })

  it('normalizeBrandCatalog une repetidas sin distinguir mayúsculas y conserva la primera grafía', () => {
    const products = [
      product({ id: 'p-1', brand: 'ruffles' }),
      product({ id: 'p-2', brand: 'Ruffles' }),
      product({ id: 'p-3', brand: 'BIMBO' }),
      product({ id: 'p-4', brand: '   ' }),
    ]
    const result = normalizeBrandCatalog(products, ['Ruffles', 'ruffles', 'Bimbo', 'BIMBO'])
    expect(result.brands).toEqual(['Bimbo', 'Ruffles'])
    expect(result.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles', 'Bimbo', undefined])
    // El catálogo tiene prioridad para elegir la grafía canónica.
    expect(result.products[1].brand).toBe('Ruffles')
  })

  it('normalizeBrandCatalog deriva las marcas de los productos cuando no hay catálogo', () => {
    const result = normalizeBrandCatalog([
      product({ id: 'p-1', brand: 'Gamesa' }),
      product({ id: 'p-2', brand: 'gamesa' }),
      product({ id: 'p-3' }),
      product({ id: 'p-4', brand: 'Bimbo' }),
    ], [])
    expect(result.brands).toEqual(['Bimbo', 'Gamesa'])
    expect(result.products.map((p) => p.brand)).toEqual(['Gamesa', 'Gamesa', undefined, 'Bimbo'])
  })

  it('isValidDateOnly acepta fechas reales AAAA-MM-DD y rechaza fechas imposibles', () => {
    expect(isValidDateOnly('2026-12-31')).toBe(true)
    expect(isValidDateOnly('2028-02-29')).toBe(true)
    expect(isValidDateOnly('2026-02-29')).toBe(false)
    expect(isValidDateOnly('2026-02-30')).toBe(false)
    expect(isValidDateOnly('2026-13-01')).toBe(false)
    expect(isValidDateOnly('31/12/2026')).toBe(false)
    expect(isValidDateOnly('')).toBe(false)
  })
})
