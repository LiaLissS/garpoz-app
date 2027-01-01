import type { Product } from '../types'

/** Clave para comparar marcas sin distinguir mayúsculas/minúsculas ni espacios sobrantes. */
export function brandKey(raw: string): string {
  return raw.trim().toLocaleLowerCase('es')
}

/**
 * Unifica el catálogo de marcas y las marcas de los productos:
 * - Elimina repetidas aunque cambien mayúsculas/minúsculas ("Ruffles" / "ruffles").
 * - Conserva la primera grafía encontrada (primero el catálogo, luego los productos).
 * - Deja los productos apuntando a la grafía canónica.
 */
export function normalizeBrandCatalog(products: Product[], brandNames: string[]): { products: Product[]; brands: string[] } {
  const canonical = new Map<string, string>()
  const add = (raw: unknown) => {
    if (typeof raw !== 'string') return
    const value = raw.trim()
    if (!value) return
    const key = brandKey(value)
    if (!canonical.has(key)) canonical.set(key, value)
  }
  for (const name of brandNames) add(name)
  for (const product of products) add(product.brand)

  const nextProducts = products.map((product) => {
    const raw = typeof product.brand === 'string' ? product.brand.trim() : ''
    if (!raw) {
      if (product.brand === undefined) return product
      const { brand: _unused, ...rest } = product
      return rest
    }
    const canonicalBrand = canonical.get(brandKey(raw)) || raw
    if (product.brand === canonicalBrand) return product
    return { ...product, brand: canonicalBrand }
  })
  const brands = [...canonical.values()].sort((a, b) => a.localeCompare(b, 'es'))
  return { products: nextProducts, brands }
}

/** Nombre visible de un producto: marca y nombre juntos cuando hay marca. */
export function productTitle(product: { brand?: string; name: string }): string {
  const brand = (product.brand || '').trim()
  return brand ? `${brand} · ${product.name}` : product.name
}

/** Valida una fecha de caducidad en formato YYYY-MM-DD (vacía = sin caducidad). */
export function isValidDateOnly(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return false
  const [y, m, d] = value.split('-').map(Number)
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d
}
