import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ADMIN_PASSWORD,
  MIN_ADMIN_PASSWORD_LENGTH,
  isValidAdminPassword,
  normalizeAdminPassword,
  supplierNameHasBarcode,
} from '../security'

describe('seguridad: contraseña de administrador y proveedores', () => {
  it('normaliza la contraseña con valor por defecto y valida longitud mínima', () => {
    expect(DEFAULT_ADMIN_PASSWORD).toBe('1234')
    expect(normalizeAdminPassword(undefined)).toBe('1234')
    expect(normalizeAdminPassword('')).toBe('1234')
    expect(normalizeAdminPassword('   ')).toBe('1234')
    expect(normalizeAdminPassword(' 5678 ')).toBe('5678')
    expect(MIN_ADMIN_PASSWORD_LENGTH).toBe(4)
    expect(isValidAdminPassword('123')).toBe(false)
    expect(isValidAdminPassword(' 1234 ')).toBe(true)
  })

  it('detecta nombres de proveedor con un código de barras pegado', () => {
    expect(supplierNameHasBarcode('CHEDRAUI7501073845305')).toBe(true)
    expect(supplierNameHasBarcode('CHEDRAUI 7501058611062')).toBe(true)
    expect(supplierNameHasBarcode('CHEDRAUI')).toBe(false)
    expect(supplierNameHasBarcode('Proveedor 2026')).toBe(false)
    expect(supplierNameHasBarcode('Distribuidora 1234567')).toBe(false)
  })
})
