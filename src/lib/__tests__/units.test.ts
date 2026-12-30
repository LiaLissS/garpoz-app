import { describe, expect, it } from 'vitest'
import { PRODUCT_UNITS, normalizeProductUnit } from '../units'

describe('unidades de producto', () => {
  it('ofrece g y ml como unidades seleccionables', () => {
    expect(PRODUCT_UNITS).toContain('g')
    expect(PRODUCT_UNITS).toContain('ml')
    expect(PRODUCT_UNITS).toEqual(expect.arrayContaining(['pieza', 'kg', 'litro', 'paquete', 'caja']))
    expect(PRODUCT_UNITS).not.toContain('grm')
    expect(PRODUCT_UNITS).not.toContain('mil')
  })

  it('interpreta grm como gramos y mil como mililitros sin distinguir mayúsculas', () => {
    expect(normalizeProductUnit('grm')).toBe('g')
    expect(normalizeProductUnit('GRM')).toBe('g')
    expect(normalizeProductUnit('mil')).toBe('ml')
    expect(normalizeProductUnit(' Mil ')).toBe('ml')
    expect(normalizeProductUnit('g')).toBe('g')
    expect(normalizeProductUnit('ml')).toBe('ml')
    expect(normalizeProductUnit('kg')).toBe('kg')
    expect(normalizeProductUnit('pieza')).toBe('pieza')
    expect(normalizeProductUnit('')).toBe('pieza')
    expect(normalizeProductUnit(undefined)).toBe('pieza')
  })
})
