/** Unidades de inventario disponibles y normalización de abreviaturas heredadas. */
export const PRODUCT_UNITS = ['pieza', 'kg', 'g', 'litro', 'ml', 'paquete', 'caja'] as const

const UNIT_ALIASES: Record<string, string> = {
  grm: 'g',
  gr: 'g',
  grs: 'g',
  gramo: 'g',
  gramos: 'g',
  mil: 'ml',
  mililitro: 'ml',
  mililitros: 'ml',
  lts: 'litro',
  lt: 'litro',
  l: 'litro',
  pza: 'pieza',
  pzas: 'pieza',
}

/**
 * Convierte abreviaturas como "grm" o "mil" a las unidades canónicas "g" y "ml".
 * Cualquier otro valor no vacío se conserva tal cual (recortado).
 */
export function normalizeProductUnit(raw: string | null | undefined): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) return 'pieza'
  const key = value.toLowerCase()
  return UNIT_ALIASES[key] || value
}
