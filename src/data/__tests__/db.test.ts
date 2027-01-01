import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CashCut, Person, PrinterSettings, Product, Purchase, Sale } from '../../types'
import { DEFAULT_PRINTER } from '../../lib/tickets'
import {
  buildBackup,
  closeDatabase,
  DB_NAME,
  loadDatabase,
  loadInternalAutoBackup,
  loadLocalPrinterDeviceName,
  loadPosDraft,
  parseBackup,
  parsePosDraft,
  restoreDatabase,
  saveCollection,
  saveCollectionsAtomic,
  saveInternalAutoBackup,
  saveLocalPrinterDeviceName,
  saveMetaValue,
  savePosDraft,
} from '../db'
import { loadCloudState, saveCloudBase, saveCloudConfig } from '../cloud'
import { DEFAULT_CLOUD_CONFIG } from '../cloudDefaults'

async function resetDatabase() {
  await closeDatabase()
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    req.onblocked = () => resolve()
  })
  try { window.localStorage.clear() } catch { /* sin almacenamiento */ }
}

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', category: 'Bebidas',
  supplier: 'Coca-Cola FEMSA', salePrice: 20, cost: 14, stock: 10, minStock: 3, unit: 'pieza', active: true,
  ...overrides,
})

const sale = (overrides: Partial<Sale> = {}): Sale => ({
  id: 's-test-1', folio: 'V-00001', date: '2026-12-27', time: '10:15', cashier: 'Admin', items: 1, total: 20,
  paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 20 }], status: 'activa', paid: true, paidAmount: 20,
  lines: [{ productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 1, price: 20, discount: 0, total: 20 }],
  ...overrides,
})

const person = (id: string, name: string): Person => ({ id, name })

const purchase = (overrides: Partial<Purchase> = {}): Purchase => ({
  id: 'comp-1', folio: 'COMP-00001', supplier: 'Proveedor', date: '2026-12-27 09:00', status: 'recibida', total: 140,
  lines: [{ productId: 'p-test-1', productName: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 10, unitCost: 14 }],
  ...overrides,
})

const cut = (overrides: Partial<CashCut> = {}): CashCut => ({
  id: 'k-1', folio: 'CORTE-00001', date: '2026-12-27', time: '20:00', openedAt: '08:00', closedAt: '20:00',
  totalSales: 20, tickets: 1, cash: 20, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 20, status: 'cerrado',
  ...overrides,
})

beforeEach(resetDatabase)
afterEach(resetDatabase)

describe('base de datos de producción', () => {
  it('inicia vacía (sin productos, ventas ni datos de prueba)', async () => {
    const snapshot = await loadDatabase()
    expect(snapshot.products).toEqual([])
    expect(snapshot.sales).toEqual([])
    expect(snapshot.purchases).toEqual([])
    expect(snapshot.cuts).toEqual([])
    expect(snapshot.activity).toEqual([])
    expect(snapshot.persons).toEqual([])
    expect(snapshot.combos).toEqual([])
    expect(snapshot.suppliers).toEqual([])
    expect(snapshot.categories).toEqual([])
    expect(snapshot.meta.initializedAt).toBeTruthy()
    expect(snapshot.meta.posDraft).toBeNull()
  })

  it('guarda venta, existencias, actividad y limpieza del borrador en una sola transacción', async () => {
    await saveCollection('products', [product()])
    await savePosDraft({
      cart: [{ key: 'p-test-1', productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', price: 20, quantity: 1, discount: 0, stock: 10 }],
      payMethod: 'efectivo', cashReceived: '50', payRef: '', selectedPersonId: '', mixedPays: [], savedAt: '2026-12-27T10:00:00.000Z',
    })
    const nextProducts = [product({ stock: 9 })]
    const nextSales = [sale()]
    const nextActivity = [{
      id: 'ac-1', date: '2026-12-27', time: '10:15', type: 'registro' as const, detail: 'Registro: nueva venta',
      ref: 'V-00001', amount: 20, text: 'Venta V-00001 (Efectivo) — $20.00',
    }]
    await saveCollectionsAtomic({ sales: nextSales, products: nextProducts, activity: nextActivity }, { posDraft: null })

    const snapshot = await loadDatabase()
    expect(snapshot.sales).toEqual(nextSales)
    expect(snapshot.products).toEqual(nextProducts)
    expect(snapshot.activity).toEqual(nextActivity)
    expect(snapshot.meta.posDraft).toBeNull()
    expect(await loadPosDraft()).toBeNull()
  })

  it('no confirma ningún almacén si un registro de la transacción es inválido', async () => {
    await saveCollection('products', [product()])
    await saveCollection('sales', [sale({ id: 's-previo', folio: 'V-00001' })])
    await saveMetaValue('posDraft', {
      cart: [{ key: 'p-test-1', productId: 'p-test-1', name: 'Coca-Cola', barcode: '1', price: 20, quantity: 1, discount: 0, stock: 10 }],
      payMethod: 'efectivo', cashReceived: '20', payRef: '', selectedPersonId: '', mixedPays: [], savedAt: '2026-12-27T10:00:00.000Z',
    })
    // Un producto sin id (keyPath) hace fallar la transacción completa.
    await expect(saveCollectionsAtomic({
      sales: [sale({ id: 's-nueva', folio: 'V-00002' })],
      products: [product({ id: undefined as unknown as string })],
      activity: [],
    }, { posDraft: null })).rejects.toThrow()

    const snapshot = await loadDatabase()
    expect(snapshot.sales.map((s) => s.id)).toEqual(['s-previo'])
    expect(snapshot.products).toEqual([product()])
    expect(snapshot.meta.posDraft?.cart).toHaveLength(1)
  })

  it('guarda y recupera el borrador de la venta en curso', async () => {
    const draft = {
      cart: [{ key: 'p-test-1', productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', price: 20, quantity: 2, discount: 0, stock: 10 }],
      payMethod: 'tarjeta', cashReceived: '', payRef: 'AUT-1', selectedPersonId: '', mixedPays: [], savedAt: '2026-12-27T11:30:00.000Z',
    }
    await savePosDraft(draft)
    expect(await loadPosDraft()).toMatchObject(draft)
    await savePosDraft(null)
    expect(await loadPosDraft()).toBeNull()
  })

  it('preferencia local de impresora sobrevive y es independiente de la configuración sincronizada', async () => {
    expect(await loadLocalPrinterDeviceName()).toBe('')
    await saveLocalPrinterDeviceName('POS-58')
    expect(await loadLocalPrinterDeviceName()).toBe('POS-58')
    await saveLocalPrinterDeviceName('')
    expect(await loadLocalPrinterDeviceName()).toBe('')
  })

  it('respaldo interno en navegador se guarda y se lee aunque haya datos corruptos', async () => {
    expect(await loadInternalAutoBackup()).toEqual({ savedAt: null, backup: null })
    const backup = buildBackup(
      { products: [product()], sales: [sale()], purchases: [purchase()], cuts: [cut()], activity: [], persons: [person('per-1', 'Ana')], combos: [], suppliers: [], categories: ['Bebidas'], brands: [] },
      { printer: DEFAULT_PRINTER, ticketTemplates: [] },
    )
    const savedAt = await saveInternalAutoBackup(backup)
    expect(savedAt).toBe(backup.exportedAt)
    const loaded = await loadInternalAutoBackup()
    expect(loaded.savedAt).toBe(backup.exportedAt)
    expect(loaded.backup?.data.sales).toHaveLength(1)
    expect(loaded.backup?.data.products[0].name).toBe('Coca-Cola 600 ml')

    await saveMetaValue('autoBackup', { formato: 'roto' })
    const corrupt = await loadInternalAutoBackup()
    expect(corrupt.backup).toBeNull()
    expect(corrupt.savedAt).toBe(backup.exportedAt)
  })

  it('restaura un respaldo completo, limpia el borrador y conserva la impresora física local', async () => {
    await saveCollection('products', [product({ id: 'p-viejo', name: 'Viejo', stock: 99 })])
    await savePosDraft({
      cart: [{ key: 'p-viejo', productId: 'p-viejo', name: 'Viejo', barcode: '1', price: 5, quantity: 1, discount: 0, stock: 99 }],
      payMethod: 'efectivo', cashReceived: '5', payRef: '', selectedPersonId: '', mixedPays: [], savedAt: '2026-12-27T10:00:00.000Z',
    })
    await saveLocalPrinterDeviceName('POS-58')

    const backup = parseBackup(buildBackup(
      { products: [product()], sales: [sale()], purchases: [purchase()], cuts: [cut()], activity: [], persons: [person('per-1', 'Ana')], combos: [], suppliers: [], categories: ['Bebidas', 'Botanas'], brands: [] },
      { printer: { ...DEFAULT_PRINTER, copies: 2 } as PrinterSettings, ticketTemplates: [{ id: 't1', name: 'Plantilla', html: '<html>{{folio}}</html>' }] },
    ))
    await restoreDatabase(backup)

    const snapshot = await loadDatabase()
    expect(snapshot.products.map((p) => p.id)).toEqual(['p-test-1'])
    expect(snapshot.sales.map((s) => s.id)).toEqual(['s-test-1'])
    expect(snapshot.categories.sort()).toEqual(['Bebidas', 'Botanas'])
    expect(snapshot.meta.posDraft).toBeNull()
    expect(snapshot.meta.printer?.copies).toBe(2)
    expect(snapshot.meta.ticketTemplates[0].id).toBe('t1')
    expect(await loadLocalPrinterDeviceName()).toBe('POS-58')
  })
})

describe('marcas, prioridad y caducidad en la base de datos', () => {
  it('une marcas repetidas al cargar y las guarda como catálogo único', async () => {
    await saveCollection('products', [
      product({ id: 'p-1', name: 'Papas', brand: ' ruffles ' }),
      product({ id: 'p-2', name: 'Chips', brand: 'Ruffles' }),
    ])
    await saveCollection('brands', ['Ruffles', 'ruffles', 'Bimbo'])
    const snapshot = await loadDatabase()
    expect(snapshot.brands).toEqual(['Bimbo', 'Ruffles'])
    expect(snapshot.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles'])

    // La unificación quedó guardada en IndexedDB (no solo normalizada en memoria).
    await closeDatabase()
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const readStore = <T,>(name: string) => new Promise<T[]>((resolve, reject) => {
      const req = raw.transaction(name, 'readonly').objectStore(name).getAll()
      req.onsuccess = () => resolve(req.result as T[])
      req.onerror = () => reject(req.error)
    })
    const rawBrands = await readStore<{ name: string }>('brands')
    const rawProducts = await readStore<Product>('products')
    raw.close()
    expect(rawBrands.map((b) => b.name)).toEqual(['Bimbo', 'Ruffles'])
    expect(rawProducts.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles'])
  })

  it('migra una base v1 a v2 uniendo marcas repetidas y lo persiste en IndexedDB', async () => {
    await closeDatabase()
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('products', { keyPath: 'id' })
        db.createObjectStore('sales', { keyPath: 'id' })
        db.createObjectStore('purchases', { keyPath: 'id' })
        db.createObjectStore('cuts', { keyPath: 'id' })
        db.createObjectStore('activity', { keyPath: 'id' })
        db.createObjectStore('persons', { keyPath: 'id' })
        db.createObjectStore('combos', { keyPath: 'id' })
        db.createObjectStore('suppliers', { keyPath: 'id' })
        db.createObjectStore('categories', { keyPath: 'name' })
        db.createObjectStore('meta', { keyPath: 'key' })
      }
      req.onerror = () => reject(req.error)
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction(['products', 'meta'], 'readwrite')
        tx.objectStore('products').put(product({ id: 'p-1', name: 'Papas', brand: 'Ruffles' }))
        tx.objectStore('products').put(product({ id: 'p-2', name: 'Chips', brand: 'ruffles' }))
        tx.objectStore('products').put(product({ id: 'p-3', name: 'Galletas', brand: 'Gamesa' }))
        tx.objectStore('meta').put({ key: 'initializedAt', value: '2026-01-01T00:00:00.000Z' })
        tx.oncomplete = () => { db.close(); resolve() }
        tx.onerror = () => { db.close(); reject(tx.error) }
        tx.onabort = () => { db.close(); reject(tx.error) }
      }
    })

    const snapshot = await loadDatabase()
    expect(snapshot.brands).toEqual(['Gamesa', 'Ruffles'])
    expect(snapshot.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles', 'Gamesa'])

    // La migración quedó persistida, no solo normalizada en memoria.
    await closeDatabase()
    const raw = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const readStore = <T,>(name: string) => new Promise<T[]>((resolve, reject) => {
      const req = raw.transaction(name, 'readonly').objectStore(name).getAll()
      req.onsuccess = () => resolve(req.result as T[])
      req.onerror = () => reject(req.error)
    })
    const rawBrands = await readStore<{ name: string }>('brands')
    const rawProducts = await readStore<Product>('products')
    raw.close()
    expect(rawBrands.map((b) => b.name)).toEqual(['Gamesa', 'Ruffles'])
    expect(rawProducts.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles', 'Gamesa'])
  })

  it('respaldo y restauración conservan marcas, prioridad, creación y caducidad', async () => {
    const data = {
      products: [
        product({ id: 'p-1', name: 'Papas', brand: 'Ruffles', priority: 2, createdAt: '2026-12-01T10:00:00.000Z' }),
        product({ id: 'p-2', name: 'Chips', brand: 'ruffles' }),
      ],
      sales: [sale()],
      purchases: [purchase({ lines: [{ productId: 'p-test-1', productName: 'Papas', barcode: '1', quantity: 3, unitCost: 10, expiryDate: '2027-01-15' }] })],
      cuts: [cut()],
      activity: [],
      persons: [person('per-1', 'Ana')],
      combos: [],
      suppliers: [],
      categories: ['Botanas'],
      brands: ['Ruffles', 'ruffles', 'Bimbo'],
    }
    const backup = parseBackup(buildBackup(data, { printer: DEFAULT_PRINTER, ticketTemplates: [], adminPassword: '2468' }))
    expect(backup.meta.adminPassword).toBe('2468')
    expect(backup.data.brands).toEqual(['Bimbo', 'Ruffles'])
    expect(backup.data.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles'])
    expect(backup.data.products[0]).toMatchObject({ priority: 2, createdAt: '2026-12-01T10:00:00.000Z' })
    expect(backup.data.purchases[0].lines[0].expiryDate).toBe('2027-01-15')

    await restoreDatabase(backup)
    const snapshot = await loadDatabase()
    expect(snapshot.meta.adminPassword).toBe('2468')
    expect(snapshot.brands).toEqual(['Bimbo', 'Ruffles'])
    expect(snapshot.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles'])
    expect(snapshot.purchases[0].lines[0].expiryDate).toBe('2027-01-15')
  })

  it('acepta respaldos anteriores sin catálogo de marcas y deriva las marcas de los productos', async () => {
    const backup = buildBackup(
      {
        products: [product({ id: 'p-1', brand: 'Ruffles' }), product({ id: 'p-2', brand: 'ruffles' }), product({ id: 'p-3', brand: 'Gamesa' })],
        sales: [], purchases: [], cuts: [], activity: [], persons: [], combos: [], suppliers: [], categories: [], brands: [],
      },
      { printer: DEFAULT_PRINTER, ticketTemplates: [] },
    )
    const legacy = JSON.parse(JSON.stringify(backup)) as { schemaVersion: number; data: Record<string, unknown> }
    legacy.schemaVersion = 1
    delete legacy.data.brands

    const parsed = parseBackup(legacy)
    expect(parsed.data.brands).toEqual(['Gamesa', 'Ruffles'])
    expect(parsed.data.products.map((p) => p.brand)).toEqual(['Ruffles', 'Ruffles', 'Gamesa'])
  })

  it('rechaza una fecha de caducidad inválida en la compra de un respaldo', () => {
    const backup = buildBackup(
      {
        products: [product()], sales: [], cuts: [], activity: [], persons: [], combos: [], suppliers: [], categories: [], brands: [],
        purchases: [purchase({ lines: [{ productId: 'p-test-1', productName: 'Coca-Cola 600 ml', barcode: '1', quantity: 1, unitCost: 10, expiryDate: '2026-02-30' }] })],
      },
      { printer: DEFAULT_PRINTER, ticketTemplates: [] },
    )
    expect(() => parseBackup(backup)).toThrow(/purchases/)
  })
})

describe('parsePosDraft', () => {
  it('descarta renglones inválidos y sanea métodos y montos', () => {
    const parsed = parsePosDraft({
      cart: [
        { key: 'ok', productId: 'p1', name: 'Bien', barcode: '1', price: 10, quantity: 2, discount: 1, stock: 5, comboItems: [{ productId: 'p1', name: 'Bien', quantity: 2 }, { productId: '', name: '', quantity: -1 }] },
        { key: 'mal-qty', productId: 'p2', name: 'Cero', barcode: '2', price: 10, quantity: 0, discount: 0 },
        { key: 'mal-price', productId: 'p3', name: 'Negativo', barcode: '3', price: -1, quantity: 1, discount: 0 },
        { key: 'incompleto', productId: 'p4' },
      ],
      payMethod: 'cripto',
      cashReceived: 100,
      mixedPays: [
        { method: 'tarjeta', amount: 50, reference: 'AUT' },
        { method: 'por_pagar', amount: 50, reference: '' },
        { method: 'efectivo', amount: 'x', reference: '' },
      ],
      savedAt: 123,
    })
    expect(parsed).not.toBeNull()
    expect(parsed!.cart).toHaveLength(1)
    expect(parsed!.cart[0]).toMatchObject({ key: 'ok', quantity: 2, stock: 5 })
    expect(parsed!.cart[0].comboItems).toEqual([{ productId: 'p1', name: 'Bien', quantity: 2 }])
    expect(parsed!.payMethod).toBe('efectivo')
    expect(parsed!.cashReceived).toBe('')
    expect(parsed!.mixedPays).toEqual([{ method: 'tarjeta', amount: 50, reference: 'AUT' }])
    expect(typeof parsed!.savedAt).toBe('string')
  })

  it('devuelve null si la estructura no sirve', () => {
    expect(parsePosDraft(null)).toBeNull()
    expect(parsePosDraft('texto')).toBeNull()
    expect(parsePosDraft({ cart: 'no' })).toBeNull()
  })
})

describe('parseBackup', () => {
  const validData = {
    products: [product()], sales: [sale()], purchases: [purchase()], cuts: [cut()], activity: [],
    persons: [person('per-1', 'Ana')], combos: [], suppliers: [{ id: 'sup-1', name: 'Proveedor', visitDays: 'Lunes' }], categories: ['Bebidas'],
  }
  const wrap = (data: unknown = validData, extra: Record<string, unknown> = {}) => ({
    format: 'garpoz-backup-v1', schemaVersion: 1, exportedAt: '2026-12-27T12:00:00.000Z',
    data, meta: { printer: null, ticketTemplates: [] }, ...extra,
  })

  it('acepta un respaldo válido y normaliza campos ausentes', () => {
    const parsed = parseBackup(wrap())
    expect(parsed.data.products).toHaveLength(1)
    expect(parsed.data.sales[0].folio).toBe('V-00001')
    // Respaldos anteriores sin contraseña usan la contraseña inicial.
    expect(parsed.meta.adminPassword).toBe('1234')
    const withPassword = parseBackup(wrap(validData, { meta: { printer: null, ticketTemplates: [], adminPassword: ' 9876 ' } }))
    expect(withPassword.meta.adminPassword).toBe('9876')
    const minimal = parseBackup(wrap({ products: [], categories: ['  Bebidas  ', 'Bebidas'] }))
    expect(minimal.data.categories).toEqual(['Bebidas', 'Bebidas'])
  })

  it('normaliza unidades heredadas grm/mil a g/ml al importar respaldos', () => {
    const parsed = parseBackup(wrap({
      ...validData,
      products: [
        product({ id: 'p-g', unit: 'grm' }),
        product({ id: 'p-mil', unit: 'mil' }),
        product({ id: 'p-kg', unit: 'kg' }),
      ],
    }))
    expect(parsed.data.products.map((p) => p.unit)).toEqual(['g', 'ml', 'kg'])
  })

  it('rechaza formato incorrecto y versiones más nuevas', () => {
    expect(() => parseBackup(null)).toThrow(/no es un respaldo válido/)
    expect(() => parseBackup({ ...wrap(), format: 'otro' })).toThrow(/no es un respaldo válido/)
    expect(() => parseBackup(wrap(validData, { schemaVersion: 99 }))).toThrow(/versión más nueva/)
    expect(() => parseBackup(wrap({ products: 'no' }))).toThrow(/formato inválido/)
  })

  it('señala el registro inválido con su colección y posición', () => {
    expect(() => parseBackup(wrap({ products: [product(), { ...product({ id: 'p2' }), salePrice: 'gratis' }] })))
      .toThrow(/products.*posición 2/)
    expect(() => parseBackup(wrap({ sales: [sale({ paymentMethod: 'cripto' as Sale['paymentMethod'] })] })))
      .toThrow(/sales.*posición 1/)
    expect(() => parseBackup(wrap({ sales: [sale({ payments: [{ method: 'efectivo', amount: Number.NaN }] })] })))
      .toThrow(/sales.*posición 1/)
    expect(() => parseBackup(wrap({ purchases: [purchase({ status: 'raro' as Purchase['status'] })] })))
      .toThrow(/purchases.*posición 1/)
    expect(() => parseBackup(wrap({ cuts: [cut({ status: 'abierto' as CashCut['status'] })] })))
      .toThrow(/cuts.*posición 1/)
    expect(() => parseBackup(wrap({ categories: [''] }))).toThrow(/categories.*posición 1/)
    expect(() => parseBackup(wrap({ persons: [{ id: '', name: 'X' }] }))).toThrow(/persons.*posición 1/)
  })

  it('valida líneas, combos y actividad', () => {
    expect(() => parseBackup(wrap({ sales: [sale({ lines: [{ ...sale().lines![0], total: 'x' as unknown as number }] })] }))).toThrow(/sales/)
    expect(parseBackup(wrap({
      combos: [{ id: 'c1', name: 'Combo', products: ['Coca'], price: 20, status: 'activo' }],
    })).data.combos).toHaveLength(1)
    expect(() => parseBackup(wrap({
      combos: [{ id: 'c1', name: 'Combo', products: [1], price: 20, status: 'activo' }],
    }))).toThrow(/combos/)
    expect(() => parseBackup(wrap({ activity: [{ id: 'a1', date: '2026-12-27', time: '10:00', type: 'otro', detail: '', ref: '', text: '' }] }))).toThrow(/activity/)
  })
})

describe('estado de conexión en IndexedDB', () => {
  it('un dispositivo nuevo usa la configuración preconfigurada', async () => {
    const state = await loadCloudState()
    expect(state.config).toEqual(DEFAULT_CLOUD_CONFIG)
    expect(state.config?.roomId).toBe('gp-_5WtawG9m67x')
    expect(state.base).toBeNull()
    expect(state.revision).toBe(0)
  })

  it('?cloud=off desactiva la conexión automática', async () => {
    window.history.replaceState({}, '', '/?cloud=off')
    try {
      const state = await loadCloudState()
      expect(state.config).toBeNull()
    } finally {
      window.history.replaceState({}, '', '/')
    }
  })

  it('desconectar guarda optOut y un dispositivo nuevo ya no se reconecta solo', async () => {
    await saveCloudConfig(null)
    const state = await loadCloudState()
    expect(state.config).toBeNull()
    await saveCloudConfig(DEFAULT_CLOUD_CONFIG)
    const reconnected = await loadCloudState()
    expect(reconnected.config).toEqual(DEFAULT_CLOUD_CONFIG)
  })

  it('guarda y recupera la base y revisión de la nube', async () => {
    const payload = buildBackup(
      { products: [product()], sales: [sale()], purchases: [], cuts: [], activity: [], persons: [], combos: [], suppliers: [], categories: ['Bebidas'], brands: [] },
      { printer: DEFAULT_PRINTER, ticketTemplates: [] },
    )
    await saveCloudBase({ schemaVersion: 1, data: payload.data, meta: payload.meta }, 7)
    const state = await loadCloudState()
    expect(state.revision).toBe(7)
    expect(state.base?.data.products).toHaveLength(1)
    expect(state.base?.data.categories).toEqual(['Bebidas'])
    await saveCloudBase(null, 9)
    const cleared = await loadCloudState()
    expect(cleared.base).toBeNull()
    expect(cleared.revision).toBe(0)
  })
})
