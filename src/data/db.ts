import type {
  ActivityItem,
  CashCut,
  Combo,
  Person,
  PrinterSettings,
  Product,
  Purchase,
  Sale,
  Supplier,
  TicketTemplate,
} from '../types'

/**
 * Base de datos de producción de GarPoz (IndexedDB).
 *
 * REGLAS PARA FUTURAS ACTUALIZACIONES (no romper):
 * 1. Nunca cambiar DB_NAME: si cambia, el navegador crea una base nueva y "desaparecen" los datos.
 * 2. Nunca borrar ni limpiar almacenes dentro de onupgradeneeded. Solo crear almacenes/índices
 *    faltantes y migrar datos existentes.
 * 3. Para cambiar el esquema: subir DB_VERSION y SCHEMA_VERSION y agregar la migración aquí.
 * 4. Los datos de producción inician vacíos (sin productos, ventas, compras ni cortes de prueba).
 */
export const DB_NAME = 'garpoz_production'
export const DB_VERSION = 1
export const SCHEMA_VERSION = 1
export const BACKUP_FORMAT = 'garpoz-backup-v1'

const COLLECTION_STORES = [
  'products',
  'sales',
  'purchases',
  'cuts',
  'activity',
  'persons',
  'combos',
  'suppliers',
  'categories',
] as const

type CollectionStore = (typeof COLLECTION_STORES)[number]
type StoreName = CollectionStore | 'meta'

const STORE_KEY_PATHS: Record<StoreName, string> = {
  products: 'id',
  sales: 'id',
  purchases: 'id',
  cuts: 'id',
  activity: 'id',
  persons: 'id',
  combos: 'id',
  suppliers: 'id',
  categories: 'name',
  meta: 'key',
}

const ALL_STORES: StoreName[] = [...COLLECTION_STORES, 'meta']

export type CollectionMap = {
  products: Product[]
  sales: Sale[]
  purchases: Purchase[]
  cuts: CashCut[]
  activity: ActivityItem[]
  persons: Person[]
  combos: Combo[]
  suppliers: Supplier[]
  categories: string[]
}

export type DatabaseSnapshot = CollectionMap & {
  meta: {
    printer: PrinterSettings | null
    ticketTemplates: TicketTemplate[]
    initializedAt: string | null
  }
}

export type GarpozBackup = {
  format: typeof BACKUP_FORMAT
  schemaVersion: number
  exportedAt: string
  data: CollectionMap
  meta: {
    printer: PrinterSettings | null
    ticketTemplates: TicketTemplate[]
  }
}

// Claves del almacenamiento anterior (solo se leen una vez para migrar datos propios reales).
const LEGACY_KEYS = {
  settings: 'garpoz.printer.v1',
  categories: 'garpoz.categories.v1',
  suppliers: 'garpoz.suppliers.v1',
  products: 'garpoz.products.v1',
  combos: 'garpoz.combos.v1',
  ticketTemplates: 'garpoz.ticketTemplates.v1',
} as const

// Semilla de prueba de versiones anteriores: se excluye al migrar para que la base de
// producción inicie limpia, conservando solo lo que el usuario haya creado de verdad.
const MOCK_PRODUCT_IDS = new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'])
const MOCK_CATEGORIES = new Set(['Bebidas', 'Lácteos', 'Botanas', 'Panadería', 'Abarrotes', 'Dulces', 'Enlatados', 'Limpieza'])
const MOCK_SUPPLIER_IDS = new Set(['sup-1', 'sup-2', 'sup-3', 'sup-4', 'sup-5', 'sup-6', 'sup-7', 'sup-8'])
const MOCK_SUPPLIER_NAMES = new Set(['Coca-Cola FEMSA', 'Grupo Lala', 'Sabritas / PepsiCo', 'Bimbo', 'Peñafiel', 'Granja local', 'Gamesa', 'Dolores'])
const MOCK_COMBO_IDS = new Set(['combo-1', 'combo-2', 'combo-3'])

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

let dbPromise: Promise<IDBDatabase> | null = null

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Este navegador no tiene IndexedDB disponible para guardar los datos.'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      // IMPORTANTE: aquí solo se crean almacenes que falten. Nunca limpiar datos existentes.
      for (const storeName of ALL_STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: STORE_KEY_PATHS[storeName] })
        }
      }
      // Migraciones futuras de datos: agregar aquí cuando DB_VERSION > 1.
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => {
        // Otra pestaña abrió una versión nueva: cerramos esta conexión sin tocar datos.
        db.close()
        dbPromise = null
      }
      resolve(db)
    }
    request.onerror = () => {
      dbPromise = null
      reject(request.error || new Error('No se pudo abrir la base de datos de producción.'))
    }
    request.onblocked = () => {
      dbPromise = null
      reject(new Error('La base de datos está abierta en otra pestaña. Cierra las otras pestañas de GarPoz e intenta de nuevo.'))
    }
  })
  return dbPromise
}

function readLegacy<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

function migratingProducts(value: unknown): Product[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Product => {
    if (!isRecord(item)) return false
    if (typeof item.id !== 'string' || typeof item.name !== 'string') return false
    return !MOCK_PRODUCT_IDS.has(item.id)
  })
}

function migratingSuppliers(value: unknown): Supplier[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Supplier => {
    if (!isRecord(item)) return false
    if (typeof item.id !== 'string' || typeof item.name !== 'string') return false
    return !MOCK_SUPPLIER_IDS.has(item.id) && !MOCK_SUPPLIER_NAMES.has(item.name)
  })
}

function migratingCombos(value: unknown): Combo[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is Combo => {
    if (!isRecord(item)) return false
    if (typeof item.id !== 'string' || typeof item.name !== 'string') return false
    return !MOCK_COMBO_IDS.has(item.id)
  }).map((combo) => ({
    ...combo,
    products: Array.isArray(combo.products) ? combo.products.filter((name): name is string => typeof name === 'string') : [],
    status: combo.status === 'inactivo' ? 'inactivo' : 'activo',
  }))
}

function migratingTemplates(value: unknown): TicketTemplate[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is TicketTemplate => (
    isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.html === 'string'
  ))
}

// Migración única desde localStorage (versiones anteriores). Solo conserva registros creados
// por el usuario y descarta los datos de demostración. No borra las claves antiguas.
async function migrateLegacyLocalStorage(db: IDBDatabase): Promise<void> {
  const legacyProducts = migratingProducts(readLegacy<unknown>(LEGACY_KEYS.products))
  const legacyCombos = migratingCombos(readLegacy<unknown>(LEGACY_KEYS.combos))
  const rawCategories = readLegacy<unknown>(LEGACY_KEYS.categories)
  const legacyCategories = Array.isArray(rawCategories)
    ? rawCategories.filter((c): c is string => typeof c === 'string' && c.trim() !== '' && !MOCK_CATEGORIES.has(c))
    : []
  const legacySuppliers = migratingSuppliers(readLegacy<unknown>(LEGACY_KEYS.suppliers))
  const legacyPrinter = readLegacy<Partial<PrinterSettings>>(LEGACY_KEYS.settings)
  const legacyTemplates = migratingTemplates(readLegacy<unknown>(LEGACY_KEYS.ticketTemplates))

  // Categorías y proveedores usados por productos propios que sí se conservan.
  const categories = Array.from(new Set([
    ...legacyCategories,
    ...legacyProducts.map((p) => p.category).filter((c): c is string => typeof c === 'string' && c.trim() !== ''),
  ]))
  const suppliersByName = new Map<string, Supplier>()
  for (const supplier of legacySuppliers) {
    if (!suppliersByName.has(supplier.name.toLowerCase())) suppliersByName.set(supplier.name.toLowerCase(), supplier)
  }
  for (const product of legacyProducts) {
    const name = typeof product.supplier === 'string' ? product.supplier.trim() : ''
    if (name && !suppliersByName.has(name.toLowerCase())) {
      suppliersByName.set(name.toLowerCase(), { id: `sup-legacy-${suppliersByName.size + 1}`, name })
    }
  }
  const suppliers = Array.from(suppliersByName.values())

  if (
    legacyProducts.length === 0 && legacyCombos.length === 0 && categories.length === 0 &&
    suppliers.length === 0 && !isRecord(legacyPrinter) && legacyTemplates.length === 0
  ) return

  await new Promise<void>((resolve) => {
    const tx = db.transaction(ALL_STORES, 'readwrite')
    const put = (storeName: StoreName, value: unknown) => tx.objectStore(storeName).put(value)
    for (const product of legacyProducts) put('products', product)
    for (const combo of legacyCombos) put('combos', combo)
    for (const category of categories) put('categories', { name: category })
    for (const supplier of suppliers) put('suppliers', supplier)
    if (isRecord(legacyPrinter)) put('meta', { key: 'printer', value: legacyPrinter })
    if (legacyTemplates.length > 0) put('meta', { key: 'ticketTemplates', value: legacyTemplates })
    put('meta', { key: 'legacyMigratedAt', value: new Date().toISOString() })
    tx.oncomplete = () => {
      // La migración terminó: limpiamos las claves antiguas (incluidos restos de la base de prueba).
      try { for (const key of Object.values(LEGACY_KEYS)) window.localStorage.removeItem(key) } catch { /* almacenamiento no disponible */ }
      resolve()
    }
    tx.onerror = () => resolve() // si falla la migración no bloqueamos la app; los datos siguen en localStorage
    tx.onabort = () => resolve()
  })
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const invalidBackupItem = (collection: string, index: number): never => {
  throw new Error(`El respaldo tiene un registro inválido en "${collection}" (posición ${index + 1}).`)
}
const PAYMENT_METHODS = new Set(['efectivo', 'tarjeta', 'transferencia', 'por_pagar'])
const SALE_METHODS = new Set([...PAYMENT_METHODS, 'mixto'])
const SALE_STATUSES = new Set(['activa', 'cancelada', 'con_cambio'])
const PURCHASE_STATUSES = new Set(['recibida', 'borrador', 'cancelada'])

function getAllFromStore<T>(db: IDBDatabase, storeName: StoreName): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly')
    const request = tx.objectStore(storeName).getAll()
    request.onsuccess = () => resolve((request.result || []) as T[])
    request.onerror = () => reject(request.error || new Error(`No se pudo leer ${storeName}.`))
  })
}

export function getMetaValue<T>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly')
    const request = tx.objectStore('meta').get(key)
    request.onsuccess = () => {
      const row = request.result as { value?: T } | undefined
      resolve(row && row.value !== undefined ? row.value : null)
    }
    request.onerror = () => reject(request.error || new Error('No se pudo leer la configuración.'))
  })
}

export function saveMetaValue(key: string, value: unknown): Promise<void> {
  return openDatabase().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').put({ key, value })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar la configuración.'))
    tx.onabort = () => reject(tx.error || new Error('No se pudo guardar la configuración.'))
  }))
}

export async function loadDatabase(): Promise<DatabaseSnapshot> {
  const db = await openDatabase()
  let initializedAt = await getMetaValue<string>(db, 'initializedAt')
  if (!initializedAt) {
    await migrateLegacyLocalStorage(db)
    initializedAt = new Date().toISOString()
    await saveMetaValue('initializedAt', initializedAt)
    await saveMetaValue('schemaVersion', SCHEMA_VERSION)
  }
  const [products, sales, purchases, cuts, activity, persons, combos, suppliers, categoryRows, printer, ticketTemplates] = await Promise.all([
    getAllFromStore<Product>(db, 'products'),
    getAllFromStore<Sale>(db, 'sales'),
    getAllFromStore<Purchase>(db, 'purchases'),
    getAllFromStore<CashCut>(db, 'cuts'),
    getAllFromStore<ActivityItem>(db, 'activity'),
    getAllFromStore<Person>(db, 'persons'),
    getAllFromStore<Combo>(db, 'combos'),
    getAllFromStore<Supplier>(db, 'suppliers'),
    getAllFromStore<{ name: string }>(db, 'categories'),
    getMetaValue<PrinterSettings>(db, 'printer'),
    getMetaValue<TicketTemplate[]>(db, 'ticketTemplates'),
  ])
  return {
    products,
    sales,
    purchases,
    cuts,
    activity,
    persons,
    combos,
    suppliers,
    categories: categoryRows.map((row) => row?.name).filter((name): name is string => typeof name === 'string' && name !== ''),
    meta: {
      printer: isRecord(printer) ? (printer as PrinterSettings) : null,
      ticketTemplates: migratingTemplates(ticketTemplates),
      initializedAt,
    },
  }
}

// Guarda una colección completa en una transacción atómica: si algo falla, los datos
// anteriores quedan intactos. Nunca se usa para vaciar datos sin reemplazo completo.
export function saveCollection<K extends CollectionStore>(storeName: K, items: CollectionMap[K]): Promise<void> {
  return openDatabase().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite')
    const store = tx.objectStore(storeName)
    store.clear()
    if (storeName === 'categories') {
      for (const item of items as string[]) store.put({ name: item })
    } else {
      for (const item of items as unknown[]) store.put(item)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error(`No se pudo guardar ${storeName}.`))
    tx.onabort = () => reject(tx.error || new Error(`No se pudo guardar ${storeName}.`))
  }))
}

export function buildBackup(
  data: CollectionMap,
  meta: { printer: PrinterSettings; ticketTemplates: TicketTemplate[] },
): GarpozBackup {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      products: data.products,
      sales: data.sales,
      purchases: data.purchases,
      cuts: data.cuts,
      activity: data.activity,
      persons: data.persons,
      combos: data.combos,
      suppliers: data.suppliers,
      categories: data.categories,
    },
    meta: {
      printer: meta.printer,
      ticketTemplates: meta.ticketTemplates,
    },
  }
}

export function parseBackup(input: unknown): GarpozBackup {
  if (!isRecord(input) || input.format !== BACKUP_FORMAT) {
    throw new Error('El archivo no es un respaldo válido de GarPoz.')
  }
  if (typeof input.schemaVersion === 'number' && input.schemaVersion > SCHEMA_VERSION) {
    throw new Error('El respaldo pertenece a una versión más nueva de GarPoz. Actualiza la app antes de restaurarlo.')
  }
  if (!isRecord(input.data)) throw new Error('El respaldo no contiene datos.')
  const data = input.data
  const list = <T>(key: keyof CollectionMap): T[] => {
    const value = data[key]
    if (value !== undefined && !Array.isArray(value)) {
      throw new Error(`El campo "${String(key)}" del respaldo tiene un formato inválido.`)
    }
    return Array.isArray(value) ? (value as T[]) : []
  }
  const metaIn = isRecord(input.meta) ? input.meta : {}
  const printerRaw = metaIn.printer
  const templatesRaw = metaIn.ticketTemplates

  const categories = list<unknown>('categories').map((item, i) => {
    if (!isNonEmptyString(item)) invalidBackupItem('categories', i)
    return (item as string).trim()
  })
  const products = list<unknown>('products').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name) ||
      typeof item.barcode !== 'string' || typeof item.category !== 'string' || typeof item.supplier !== 'string' ||
      !isFiniteNumber(item.salePrice) || !isFiniteNumber(item.cost) || !isFiniteNumber(item.stock) ||
      !isFiniteNumber(item.minStock) || typeof item.unit !== 'string' || typeof item.active !== 'boolean'
    ) invalidBackupItem('products', i)
    return item as unknown as Product
  })
  const suppliers = list<unknown>('suppliers').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name) ||
      (item.visitDays !== undefined && typeof item.visitDays !== 'string')
    ) invalidBackupItem('suppliers', i)
    return item as unknown as Supplier
  })
  const persons = list<unknown>('persons').map((item, i) => {
    if (!isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name)) invalidBackupItem('persons', i)
    return item as unknown as Person
  })
  const combos = list<unknown>('combos').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.name) ||
      !Array.isArray(item.products) || !item.products.every((name) => typeof name === 'string') ||
      !isFiniteNumber(item.price) || (item.status !== 'activo' && item.status !== 'inactivo')
    ) invalidBackupItem('combos', i)
    return item as unknown as Combo
  })
  const isPayment = (item: unknown) => {
    if (!isRecord(item) || typeof item.method !== 'string' || !PAYMENT_METHODS.has(item.method) || !isFiniteNumber(item.amount)) return false
    return item.reference === undefined || typeof item.reference === 'string'
  }
  const isSaleLine = (item: unknown) => {
    if (
      !isRecord(item) || typeof item.productId !== 'string' || typeof item.name !== 'string' ||
      typeof item.barcode !== 'string' || !isFiniteNumber(item.quantity) || !isFiniteNumber(item.price) ||
      !isFiniteNumber(item.discount) || !isFiniteNumber(item.total)
    ) return false
    if (item.comboItems === undefined) return true
    return Array.isArray(item.comboItems) && item.comboItems.every((ci) => (
      isRecord(ci) && typeof ci.productId === 'string' && typeof ci.name === 'string' && isFiniteNumber(ci.quantity)
    ))
  }
  const sales = list<unknown>('sales').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.folio) ||
      !isNonEmptyString(item.date) || typeof item.time !== 'string' || !isNonEmptyString(item.cashier) ||
      !isFiniteNumber(item.items) || !isFiniteNumber(item.total) ||
      typeof item.paymentMethod !== 'string' || !SALE_METHODS.has(item.paymentMethod) ||
      typeof item.status !== 'string' || !SALE_STATUSES.has(item.status) ||
      !Array.isArray(item.payments) || !item.payments.every(isPayment) ||
      (item.lines !== undefined && (!Array.isArray(item.lines) || !item.lines.every(isSaleLine))) ||
      (item.paid !== undefined && typeof item.paid !== 'boolean') ||
      (item.paidAmount !== undefined && !isFiniteNumber(item.paidAmount))
    ) invalidBackupItem('sales', i)
    return item as unknown as Sale
  })
  const isPurchaseLine = (item: unknown) => (
    isRecord(item) && typeof item.productId === 'string' && typeof item.productName === 'string' &&
    typeof item.barcode === 'string' && isFiniteNumber(item.quantity) && isFiniteNumber(item.unitCost)
  )
  const purchases = list<unknown>('purchases').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.folio) ||
      !isNonEmptyString(item.supplier) || !isNonEmptyString(item.date) ||
      typeof item.status !== 'string' || !PURCHASE_STATUSES.has(item.status) ||
      !isFiniteNumber(item.total) || !Array.isArray(item.lines) || !item.lines.every(isPurchaseLine)
    ) invalidBackupItem('purchases', i)
    return item as unknown as Purchase
  })
  const cuts = list<unknown>('cuts').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || !isNonEmptyString(item.folio) ||
      !isNonEmptyString(item.date) || typeof item.time !== 'string' ||
      typeof item.openedAt !== 'string' || typeof item.closedAt !== 'string' || item.status !== 'cerrado' ||
      !isFiniteNumber(item.totalSales) || !isFiniteNumber(item.tickets) || !isFiniteNumber(item.cash) ||
      !isFiniteNumber(item.card) || !isFiniteNumber(item.transfer) || !isFiniteNumber(item.pending) ||
      !isFiniteNumber(item.cancelled) || !isFiniteNumber(item.expectedCash)
    ) invalidBackupItem('cuts', i)
    return item as unknown as CashCut
  })
  const activity = list<unknown>('activity').map((item, i) => {
    if (
      !isRecord(item) || !isNonEmptyString(item.id) || typeof item.date !== 'string' ||
      typeof item.time !== 'string' || (item.type !== 'registro' && item.type !== 'corte') ||
      typeof item.detail !== 'string' || typeof item.ref !== 'string' || typeof item.text !== 'string' ||
      (item.amount !== undefined && !isFiniteNumber(item.amount))
    ) invalidBackupItem('activity', i)
    return item as unknown as ActivityItem
  })

  return {
    format: BACKUP_FORMAT,
    schemaVersion: typeof input.schemaVersion === 'number' ? input.schemaVersion : SCHEMA_VERSION,
    exportedAt: typeof input.exportedAt === 'string' ? input.exportedAt : new Date().toISOString(),
    data: { products, sales, purchases, cuts, activity, persons, combos, suppliers, categories },
    meta: {
      printer: isRecord(printerRaw) ? (printerRaw as unknown as PrinterSettings) : null,
      ticketTemplates: migratingTemplates(templatesRaw),
    },
  }
}

// Restaura un respaldo elegido explícitamente por el usuario en una sola transacción.
export async function restoreDatabase(backup: GarpozBackup): Promise<void> {
  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ALL_STORES, 'readwrite')
    const putCollection = (storeName: CollectionStore, items: unknown[]) => {
      const store = tx.objectStore(storeName)
      store.clear()
      if (storeName === 'categories') {
        for (const name of items as string[]) store.put({ name })
      } else {
        for (const item of items) store.put(item)
      }
    }
    putCollection('products', backup.data.products)
    putCollection('sales', backup.data.sales)
    putCollection('purchases', backup.data.purchases)
    putCollection('cuts', backup.data.cuts)
    putCollection('activity', backup.data.activity)
    putCollection('persons', backup.data.persons)
    putCollection('combos', backup.data.combos)
    putCollection('suppliers', backup.data.suppliers)
    putCollection('categories', backup.data.categories)
    const metaStore = tx.objectStore('meta')
    metaStore.put({ key: 'printer', value: backup.meta.printer })
    metaStore.put({ key: 'ticketTemplates', value: backup.meta.ticketTemplates })
    metaStore.put({ key: 'schemaVersion', value: SCHEMA_VERSION })
    metaStore.put({ key: 'restoredAt', value: new Date().toISOString() })
    metaStore.put({ key: 'initializedAt', value: new Date().toISOString() })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error || new Error('No se pudo restaurar el respaldo.'))
    tx.onabort = () => reject(tx.error || new Error('No se pudo restaurar el respaldo.'))
  })
}
