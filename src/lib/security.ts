/** Contraseña de administrador por defecto para proteger eliminaciones y ajustes de existencias. */
export const DEFAULT_ADMIN_PASSWORD = '1234'
export const MIN_ADMIN_PASSWORD_LENGTH = 4

export function normalizeAdminPassword(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : ''
  return raw || DEFAULT_ADMIN_PASSWORD
}

export function isValidAdminPassword(value: string): boolean {
  return value.trim().length >= MIN_ADMIN_PASSWORD_LENGTH
}

/**
 * Detecta nombres de proveedor que en realidad llevan un código de barras pegado,
 * por ejemplo "CHEDRAUI7501073845305". Ocurre cuando el escáner (teclado) escribe
 * dentro del campo de proveedor.
 */
export function supplierNameHasBarcode(raw: string): boolean {
  return /\d{8,}/.test(raw)
}
