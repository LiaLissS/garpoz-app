import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Person, PrinterSettings, Product, Sale } from '../../types'
import { DEFAULT_PRINTER } from '../../lib/tickets'
import { closeDatabase, DB_NAME, SCHEMA_VERSION } from '../db'
import {
  buildCloudLink,
  cloudPull,
  cloudPush,
  decodeCloudCode,
  dedupeCloudPayload,
  defaultCloudConfig,
  emptyCloudPayload,
  encodeCloudCode,
  generateRoomId,
  generateRoomKey,
  mergeCloudPayloads,
  normalizeCloudConfig,
  normalizeCloudUrl,
  parseCloudPayload,
  PUBLIC_APP_URL,
  payloadHasUserData,
  payloadsEqual,
  sameCloudConfig,
  type CloudConfig,
  type CloudPayload,
} from '../cloud'
import { DEFAULT_CLOUD_CONFIG } from '../cloudDefaults'

const cfg: CloudConfig = {
  url: 'https://ejemplo.supabase.co',
  anonKey: 'sb_publishable_clave_de_prueba_1234567890',
  roomId: 'gp-sala-prueba',
  roomKey: 'clave-de-sala-de-prueba-1234567890',
}

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 'p1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', category: 'Bebidas',
  supplier: 'Coca-Cola FEMSA', salePrice: 20, cost: 14, stock: 10, minStock: 3, unit: 'pieza', active: true,
  ...overrides,
})

const sale = (id: string, folio: string, overrides: Partial<Sale> = {}): Sale => ({
  id, folio, date: '2026-12-27', time: '10:00', cashier: 'Admin', items: 1, total: 20,
  paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 20 }], status: 'activa',
  ...overrides,
})

function payload(data: Partial<CloudPayload['data']> = {}, meta: Partial<CloudPayload['meta']> = {}): CloudPayload {
  return {
    schemaVersion: SCHEMA_VERSION,
    data: { ...emptyCloudPayload().data, ...data },
    meta: { printer: null, ticketTemplates: [], adminPassword: '1234', ...meta },
  }
}

function mockFetchResponse(status: number, body: unknown) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return { ok: status >= 200 && status < 300, status, text: async () => text } as Response
}

beforeEach(async () => {
  await closeDatabase()
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    req.onblocked = () => resolve()
  })
})

afterEach(async () => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  await closeDatabase()
})

describe('validación y normalización de configuración', () => {
  it('normalizeCloudUrl acepta https y localhost http, quita diagonal final', () => {
    expect(normalizeCloudUrl('  ejemplo.supabase.co/  ')).toBe('https://ejemplo.supabase.co')
    expect(normalizeCloudUrl('https://ejemplo.supabase.co/rest/v1/')).toBe('https://ejemplo.supabase.co/rest/v1')
    expect(normalizeCloudUrl('http://localhost:54321/')).toBe('http://localhost:54321')
    expect(normalizeCloudUrl('http://127.0.0.1:54321')).toBe('http://127.0.0.1:54321')
    expect(normalizeCloudUrl('http://ejemplo.com')).toBe('')
    expect(normalizeCloudUrl('ftp://ejemplo.com')).toBe('')
    expect(normalizeCloudUrl('   ')).toBe('')
    expect(normalizeCloudUrl('no es url')).toBe('')
  })

  it('normalizeCloudConfig exige todos los campos con longitudes mínimas', () => {
    expect(normalizeCloudConfig(cfg)).toEqual(cfg)
    expect(normalizeCloudConfig({ ...cfg, url: 'ftp://x' })).toBeNull()
    expect(normalizeCloudConfig({ ...cfg, anonKey: 'corta' })).toBeNull()
    expect(normalizeCloudConfig({ ...cfg, roomId: 'gp' })).toBeNull()
    expect(normalizeCloudConfig({ ...cfg, roomKey: 'corta' })).toBeNull()
    expect(normalizeCloudConfig(null)).toBeNull()
    expect(normalizeCloudConfig('texto')).toBeNull()
  })

  it('defaultCloudConfig viene preconfigurada y es válida', () => {
    const def = defaultCloudConfig()
    expect(def).not.toBeNull()
    expect(def).toEqual(DEFAULT_CLOUD_CONFIG)
    expect(def?.url).toContain('supabase.co')
    expect(def?.roomId).toBe('gp-_5WtawG9m67x')
  })

  it('sameCloudConfig compara todos los campos', () => {
    expect(sameCloudConfig(cfg, { ...cfg })).toBe(true)
    expect(sameCloudConfig(cfg, { ...cfg, roomKey: `${cfg.roomKey}x` })).toBe(false)
    expect(sameCloudConfig(null, null)).toBe(true)
    expect(sameCloudConfig(cfg, null)).toBe(false)
  })

  it('genera identificadores de sala aleatorios', () => {
    const id = generateRoomId()
    expect(id).toMatch(/^gp-[A-Za-z0-9_-]{9,}$/)
    expect(generateRoomId()).not.toBe(id)
    expect(generateRoomKey().length).toBeGreaterThanOrEqual(24)
    expect(generateRoomKey()).not.toBe(generateRoomKey())
  })
})

describe('código y enlace de conexión', () => {
  it('encodeCloudCode / decodeCloudCode hacen ida y vuelta', () => {
    const code = encodeCloudCode(cfg)
    expect(code).not.toMatch(/[+/=]/)
    expect(decodeCloudCode(code)).toEqual(cfg)
  })

  it('decodeCloudCode acepta enlaces con #nube=, JSON y espacios', () => {
    const code = encodeCloudCode(cfg)
    expect(decodeCloudCode(`https://lialisss.github.io/garpoz-app/#nube=${code}`)).toEqual(cfg)
    expect(decodeCloudCode(`  ${code.slice(0, 5)} ${code.slice(5)}  `)).toEqual(cfg)
    expect(decodeCloudCode(JSON.stringify({ v: 1, u: cfg.url, k: cfg.anonKey, r: cfg.roomId, s: cfg.roomKey }))).toEqual(cfg)
  })

  it('decodeCloudCode rechaza versiones, basura y campos incompletos', () => {
    expect(decodeCloudCode('')).toBeNull()
    expect(decodeCloudCode('no-es-base64-json')).toBeNull()
    expect(decodeCloudCode(btoa(JSON.stringify({ v: 2, u: cfg.url, k: cfg.anonKey, r: cfg.roomId, s: cfg.roomKey })))).toBeNull()
    expect(decodeCloudCode(btoa(JSON.stringify({ v: 1, u: cfg.url })))).toBeNull()
  })

  it('buildCloudLink usa la URL actual en el navegador y solo el código si no hay window', () => {
    expect(buildCloudLink(cfg)).toBe(`${window.location.origin}${window.location.pathname}#nube=${encodeCloudCode(cfg)}`)
    vi.stubGlobal('window', undefined)
    try {
      expect(buildCloudLink(cfg)).toBe(encodeCloudCode(cfg))
      expect(PUBLIC_APP_URL).toBe('https://lialisss.github.io/garpoz-app/')
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('carga útil de la nube', () => {
  it('emptyCloudPayload no tiene datos de usuario', () => {
    const empty = emptyCloudPayload()
    expect(payloadHasUserData(empty)).toBe(false)
    expect(empty.data.products).toEqual([])
    expect(empty.meta).toEqual({ printer: null, ticketTemplates: [], adminPassword: '1234' })
    expect(payloadHasUserData(payload({ categories: ['Bebidas'] }))).toBe(true)
    expect(payloadHasUserData(payload({ persons: [{ id: 'per-1', name: 'Ana' }] }))).toBe(true)
    expect(payloadHasUserData(payload({ brands: ['Bimbo'] }))).toBe(true)
  })

  it('parseCloudPayload acepta null, objetos y texto JSON', () => {
    expect(parseCloudPayload(null)).toEqual(emptyCloudPayload())
    const data = { products: [product()], categories: ['Bebidas'] }
    expect(parseCloudPayload({ data }).data.products).toHaveLength(1)
    expect(parseCloudPayload(JSON.stringify({ data, meta: { printer: DEFAULT_PRINTER } })).meta.printer?.businessName).toBe('GARPOZ')
  })

  it('parseCloudPayload rechaza datos con formato inválido', () => {
    expect(() => parseCloudPayload('{roto')).toThrow(/no se pudieron leer/)
    expect(() => parseCloudPayload(42)).toThrow(/formato inválido/)
    expect(() => parseCloudPayload({ data: { products: [{ id: 'p1' }] } })).toThrow(/products/)
  })
})

describe('mergeCloudPayloads', () => {
  it('conserva ventas registradas en ambos dispositivos sin base', () => {
    const base = payload()
    const local = payload({ sales: [sale('s-local', 'V-00001')], products: [product({ stock: 9 })] })
    const remote = payload({ sales: [sale('s-remota', 'V-00002', { time: '10:05' })] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.data.sales.map((s) => s.id).sort()).toEqual(['s-local', 's-remota'])
    expect(merged.data.products[0].stock).toBe(9)
  })

  it('suma las existencias cuando ambos dispositivos venden sin conexión', () => {
    const base = payload({ products: [product({ stock: 10 })] })
    const local = payload({ products: [product({ stock: 9 })] })
    const remote = payload({ products: [product({ stock: 8 })] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.data.products[0].stock).toBe(7)

    // Aunque ambos lleguen al mismo valor (10 → 9), se cuentan las dos ventas.
    const bothSame = mergeCloudPayloads(base, payload({ products: [product({ stock: 9 })] }), payload({ products: [product({ stock: 9 })] }))
    expect(bothSame.data.products[0].stock).toBe(8)

    // El stock nunca queda negativo.
    const zero = mergeCloudPayloads(base, payload({ products: [product({ stock: 0 })] }), payload({ products: [product({ stock: 0 })] }))
    expect(zero.data.products[0].stock).toBe(0)
  })

  it('no pierde ajustes de stock hechos en un solo lado', () => {
    const base = payload({ products: [product({ stock: 10 })] })
    const local = payload({ products: [product({ stock: 15 })] })
    const merged = mergeCloudPayloads(base, local, payload({ products: [product({ stock: 10 })] }))
    expect(merged.data.products[0].stock).toBe(15)
  })

  it('combina campos distintos del mismo producto y elige de forma determinista si chocan', () => {
    const base = payload({ products: [product({ stock: 10, salePrice: 20 })] })
    const local = payload({ products: [product({ stock: 9, salePrice: 22, name: 'Coca-Cola 600ml' })] })
    const remote = payload({ products: [product({ stock: 8, salePrice: 20, name: 'Coca-Cola 600 ml' })] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.data.products[0]).toMatchObject({ stock: 7, salePrice: 22 })

    const conflictA = payload({ products: [product({ name: 'Nombre A' })] })
    const conflictB = payload({ products: [product({ name: 'Nombre B' })] })
    const first = mergeCloudPayloads(base, conflictA, conflictB)
    const second = mergeCloudPayloads(base, conflictB, conflictA)
    expect(first.data.products[0].name).toBe(second.data.products[0].name)
  })

  it('respeta eliminaciones hechas en un dispositivo', () => {
    const base = payload({ products: [product()], persons: [{ id: 'per-1', name: 'Ana' }] })
    const local = payload({ products: [], persons: [] })
    const merged = mergeCloudPayloads(base, local, base)
    expect(merged.data.products).toEqual([])
    expect(merged.data.persons).toEqual([])
  })

  it('si un lado borró y el otro modificó el mismo registro, prevalece el que modificó', () => {
    const base = payload({ persons: [{ id: 'per-1', name: 'Ana' } as Person] })
    const local = payload({ persons: [] })
    const remote = payload({ persons: [{ id: 'per-1', name: 'Ana María' } as Person] })
    expect(mergeCloudPayloads(base, local, remote).data.persons[0].name).toBe('Ana María')
    expect(mergeCloudPayloads(base, remote, local).data.persons[0].name).toBe('Ana María')
  })

  it('sincroniza la contraseña de administrador y resuelve conflictos de forma determinista', () => {
    const base = payload({}, { adminPassword: '1234' })
    const remoteSame = payload({}, { adminPassword: '1234' })
    expect(mergeCloudPayloads(base, payload({}, { adminPassword: '5678' }), remoteSame).meta.adminPassword).toBe('5678')
    // Un cambio remoto se adopta si el dispositivo local no la cambió.
    expect(mergeCloudPayloads(base, payload({}, { adminPassword: '1234' }), payload({}, { adminPassword: '9876' })).meta.adminPassword).toBe('9876')
    // Si ambos cambiaron a contraseñas distintas, el resultado es el mismo en todos los dispositivos.
    const a = mergeCloudPayloads(base, payload({}, { adminPassword: '1111' }), payload({}, { adminPassword: '2222' })).meta.adminPassword
    const b = mergeCloudPayloads(base, payload({}, { adminPassword: '2222' }), payload({}, { adminPassword: '1111' })).meta.adminPassword
    expect(a).toBe(b)
  })

  it('renumera folios duplicados de ventas, compras y cortes de forma determinista', () => {
    const older = sale('s-a', 'V-00001', { time: '09:00' })
    const newer = sale('s-b', 'V-00001', { time: '10:00' })
    const local = payload({ sales: [newer] })
    const remote = payload({ sales: [older] })
    const mergedA = mergeCloudPayloads(payload(), local, remote)
    const mergedB = mergeCloudPayloads(payload(), remote, local)
    const folioById = (p: CloudPayload) => Object.fromEntries(p.data.sales.map((s) => [s.id, s.folio]))
    expect(folioById(mergedA)).toEqual(folioById(mergedB))
    expect(folioById(mergedA)['s-a']).toBe('V-00001')
    expect(folioById(mergedA)['s-b']).toBe('V-00002')

    const dup = dedupeCloudPayload(payload({
      purchases: [
        { id: 'c1', folio: 'COMP-00003', supplier: 'A', date: '2026-12-27 09:00', status: 'recibida', total: 10, lines: [] },
        { id: 'c2', folio: 'COMP-00003', supplier: 'A', date: '2026-12-27 10:00', status: 'recibida', total: 10, lines: [] },
      ],
      cuts: [
        { id: 'k2', folio: 'CORTE-00001', date: '2026-12-27', time: '10:00', openedAt: '', closedAt: '', totalSales: 0, tickets: 0, cash: 0, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 0, status: 'cerrado' },
        { id: 'k1', folio: 'CORTE-00001', date: '2026-12-27', time: '09:00', openedAt: '', closedAt: '', totalSales: 0, tickets: 0, cash: 0, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 0, status: 'cerrado' },
      ],
    }))
    expect(dup.data.purchases.find((p) => p.id === 'c1')?.folio).toBe('COMP-00003')
    expect(dup.data.purchases.find((p) => p.id === 'c2')?.folio).toBe('COMP-00004')
    expect(dup.data.cuts.find((c) => c.id === 'k1')?.folio).toBe('CORTE-00001')
    expect(dup.data.cuts.find((c) => c.id === 'k2')?.folio).toBe('CORTE-00002')
  })

  it('fusiona categorías como conjuntos y quita las borradas en un lado', () => {
    const base = payload({ categories: ['Bebidas', 'Botanas'] })
    const local = payload({ categories: ['Bebidas', 'Limpieza'] })
    const remote = payload({ categories: ['Botanas', 'Dulces'] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.data.categories).toEqual(['Dulces', 'Limpieza'])
  })

  it('une marcas repetidas entre dispositivos y deja los productos con la grafía canónica', () => {
    const base = payload({})
    const local = payload({ brands: ['Ruffles', 'Bimbo'], products: [product({ id: 'p-1', brand: 'Ruffles' })] })
    const remote = payload({ brands: ['ruffles', 'Gamesa'], products: [product({ id: 'p-2', brand: 'ruffles' })] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.data.brands).toHaveLength(3)
    expect(merged.data.brands.map((b) => b.toLowerCase())).toEqual(['bimbo', 'gamesa', 'ruffles'])
    const canonicalRuffles = merged.data.brands.find((b) => b.toLowerCase() === 'ruffles')
    expect(merged.data.products.find((p) => p.id === 'p-1')?.brand).toBe(canonicalRuffles)
    expect(merged.data.products.find((p) => p.id === 'p-2')?.brand).toBe(canonicalRuffles)

    const deduped = dedupeCloudPayload(payload({
      brands: ['Ruffles', 'RUFFLES', 'Bimbo'],
      products: [product({ id: 'p-1', brand: 'ruffles' }), product({ id: 'p-2', brand: 'Bimbo' })],
    }))
    expect(deduped.data.brands).toEqual(['Bimbo', 'Ruffles'])
    expect(deduped.data.products.map((p) => p.brand)).toEqual(['Ruffles', 'Bimbo'])
  })

  it('fusiona plantillas de ticket e impresora sin dejar que un valor viejo pise al nuevo', () => {
    const t1 = { id: 't1', name: 'Clásica', html: '<html>1</html>' }
    const t2 = { id: 't2', name: 'Navidad', html: '<html>2</html>' }
    const base = payload({}, { printer: DEFAULT_PRINTER, ticketTemplates: [t1] })
    const local = payload({}, { printer: { ...DEFAULT_PRINTER, copies: 2 } as PrinterSettings, ticketTemplates: [t1, t2] })
    const remote = payload({}, { printer: DEFAULT_PRINTER, ticketTemplates: [t1] })
    const merged = mergeCloudPayloads(base, local, remote)
    expect(merged.meta.printer?.copies).toBe(2)
    expect(merged.meta.ticketTemplates.map((t) => t.id)).toEqual(['t1', 't2'])
  })
})

describe('payloadsEqual', () => {
  it('ignora el orden de los arreglos pero detecta cambios reales', () => {
    const a = payload({ sales: [sale('s1', 'V-00001'), sale('s2', 'V-00002')], categories: ['Bebidas', 'Botanas'] })
    const b = payload({ sales: [sale('s2', 'V-00002'), sale('s1', 'V-00001')], categories: ['Botanas', 'Bebidas'] })
    expect(payloadsEqual(a, b)).toBe(true)
    expect(payloadsEqual(a, payload({ sales: [sale('s1', 'V-00001')], categories: ['Bebidas', 'Botanas'] }))).toBe(false)
    expect(payloadsEqual(a, payload({
      sales: [sale('s1', 'V-00001'), sale('s2', 'V-00002')], categories: ['Bebidas', 'Botanas'],
      products: [product()],
    }))).toBe(false)
  })

  it('detecta cambios en metadatos (impresora/plantillas)', () => {
    const a = payload({}, { printer: DEFAULT_PRINTER })
    const b = payload({}, { printer: { ...DEFAULT_PRINTER, width: '80' } })
    expect(payloadsEqual(a, b)).toBe(false)
  })

  it('compara el catálogo de marcas sin importar el orden y detecta cambios reales', () => {
    const a = payload({ brands: ['Ruffles', 'Bimbo'] })
    const b = payload({ brands: ['Bimbo', 'Ruffles'] })
    expect(payloadsEqual(a, b)).toBe(true)
    expect(payloadsEqual(a, payload({ brands: ['Ruffles', 'Gamesa'] }))).toBe(false)
    expect(payloadsEqual(a, payload({ brands: ['Ruffles'] }))).toBe(false)
  })
})

describe('cloudPull / cloudPush', () => {
  it('cloudPull envía la sala y la clave y devuelve datos validados', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockFetchResponse(200, {
      ok: true, revision: 3, updatedAt: '2026-12-27T10:00:00Z',
      data: { schemaVersion: 1, data: { sales: [sale('s1', 'V-00001')] }, meta: { printer: null, ticketTemplates: [] } },
    }))
    vi.stubGlobal('fetch', fetchMock)
    const result = await cloudPull(cfg)
    expect(result).toMatchObject({ revision: 3, roomMissing: false, updatedAt: '2026-12-27T10:00:00Z' })
    expect(result.payload.data.sales).toHaveLength(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ejemplo.supabase.co/rest/v1/rpc/garpoz_pull')
    expect(init.method).toBe('POST')
    expect(init.headers.apikey).toBe(cfg.anonKey)
    expect(init.headers.Authorization).toBeUndefined()
    expect(JSON.parse(init.body)).toEqual({ p_room: cfg.roomId, p_key: cfg.roomKey })
  })

  it('cloudPull agrega Authorization cuando la clave es un JWT clásico', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockFetchResponse(200, { ok: true, revision: 1, data: null }))
    vi.stubGlobal('fetch', fetchMock)
    const jwtCfg = { ...cfg, anonKey: 'aaa.bbb.ccc' }
    await cloudPull(jwtCfg)
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer aaa.bbb.ccc')
  })

  it('cloudPull devuelve roomMissing cuando el espacio no existe', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockFetchResponse(200, { ok: false, error: 'room_not_found' })))
    const result = await cloudPull(cfg)
    expect(result).toMatchObject({ revision: 0, roomMissing: true, payload: emptyCloudPayload() })
  })

  it('cloudPull traduce errores de clave, función faltante y red', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockFetchResponse(200, { ok: false, error: 'invalid_key' })))
    await expect(cloudPull(cfg)).rejects.toThrow(/clave del espacio/)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockFetchResponse(404, { code: 'PGRST202', message: 'Could not find the function' })))
    await expect(cloudPull(cfg)).rejects.toThrow(/No se encontró la función/)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(cloudPull(cfg)).rejects.toThrow(/No se pudo conectar con Supabase/)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockFetchResponse(200, 'no-json')))
    await expect(cloudPull(cfg)).rejects.toThrow(/respuesta inválida/)
  })

  it('cloudPush devuelve revisión nueva o conflicto con los datos del servidor', async () => {
    const data = payload({ sales: [sale('s1', 'V-00001')] })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockFetchResponse(200, { ok: true, revision: 4, updatedAt: '2026-12-27T10:01:00Z' }))
      .mockResolvedValueOnce(mockFetchResponse(200, {
        ok: false, error: 'conflict', revision: 5, data: JSON.stringify({ data: { sales: [sale('s2', 'V-00002')] } }),
      }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await cloudPush(cfg, data, 3)).toEqual({ ok: true, revision: 4, updatedAt: '2026-12-27T10:01:00Z' })
    const conflict = await cloudPush(cfg, data, 4)
    expect(conflict).toMatchObject({ ok: false, conflict: true, revision: 5 })
    if (conflict.ok) throw new Error('debió ser conflicto')
    expect(conflict.payload.data.sales[0].id).toBe('s2')
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body).toMatchObject({ p_room: cfg.roomId, p_key: cfg.roomKey, p_base_revision: 3 })
    expect(body.p_data.data.sales[0].id).toBe('s1')
  })
})
