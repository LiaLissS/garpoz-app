import { useEffect, useMemo, useRef, useState } from 'react'
import { isoDate, todayIso } from './data/clock'
import {
  buildBackup, DB_NAME, loadDatabase, loadInternalAutoBackup, loadLocalPrinterDeviceName, parseBackup,
  restoreDatabase, saveCollection, saveCollectionsAtomic, saveInternalAutoBackup, saveLocalPrinterDeviceName,
  saveMetaValue, savePosDraft, SCHEMA_VERSION, type DatabaseSnapshot, type GarpozBackup, type PosDraft,
} from './data/db'
import {
  buildCloudLink, cloudPull, cloudPush, createCloudPayload, decodeCloudCode, defaultCloudConfig, emptyCloudPayload,
  encodeCloudCode, generateRoomId, generateRoomKey, loadCloudState, mergeCloudPayloads,
  normalizeCloudConfig, payloadHasUserData, payloadsEqual, saveCloudBase, saveCloudConfig,
  sameCloudConfig, CLOUD_SQL, type CloudConfig, type CloudPayload, type CloudPullResult,
} from './data/cloud'
import { getDesktopApi, type DesktopBackupFile, type DesktopPrinter } from './data/desktop'
import {
  AUTO_DEFAULT_PRINTER_NAME, DEFAULT_PRINTER, DEFAULT_TICKET_TEMPLATE, extractTicketTemplate, IVA_TYPES,
  loadLegacyPrinterSettings, normalizePrinterSettings, paymentMethodLabel, printerSettingsKey,
  renderTicketHtml, round2, sampleTicketData, TICKET_PRESETS, TICKET_VARS, ticketDataFromSale, withoutPrinterDevice,
} from './lib/tickets'
import { buildSaleTicketHtml, buildSampleTicketHtml, injectPrintBaseStyle, printOutcomeMessage, printTicketHtml, toEmbeddedDataUrl, type PrintOutcome } from './lib/printService'
import { buildReportHtml, type ReportPrintData } from './lib/report'
import { PRODUCT_UNITS, normalizeProductUnit } from './lib/units'
import { brandKey, isValidDateOnly, productTitle } from './lib/brands'
import {
  DEFAULT_ADMIN_PASSWORD, MIN_ADMIN_PASSWORD_LENGTH, isValidAdminPassword, normalizeAdminPassword,
  supplierNameHasBarcode,
} from './lib/security'
import type { ActivityItem, AlertItem, AlertLevel, CashCut, Combo, Person, PrinterSettings, Product, Purchase, Sale, SaleLine, Supplier, TicketTemplate } from './types'

type NavKey = 'dashboard' | 'pos' | 'ventas' | 'productos' | 'compras' | 'proveedores' | 'combos' | 'por_pagar' | 'reportes' | 'caja' | 'configuracion'
type FilterKey = 'hoy' | 'ayer' | '7dias' | 'mes' | 'rango'
type CartLine = { key: string; productId: string; comboId?: string; isCombo?: boolean; name: string; barcode: string; price: number; quantity: number; discount: number; stock: number; comboItems?: { productId: string; name: string; quantity: number }[] }
type PayMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'por_pagar' | 'mixto'
type ToastKind = 'success' | 'error' | 'warning' | 'info'
type Toast = { id: number; kind: ToastKind; text: string }
type CloudSyncState = 'local' | 'syncing' | 'synced' | 'error'
type CloudSyncStatus = { state: CloudSyncState; message: string; lastSyncedAt: string | null }
type PendingCloudJoin = { config: CloudConfig; pulled: CloudPullResult }
type PasswordAction = { kind: 'stock'; productId: string; mode: 'ajuste' | 'entrada' } | { kind: 'delete'; productId: string }

const LOGO_PATH = `${import.meta.env.BASE_URL}garpoz-logo.png`
const mxn = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })
const iso = isoDate
const addDays = (date: string, days: number) => { const d = new Date(date + 'T00:00:00'); d.setDate(d.getDate() + days); return iso(d) }
/** Días que faltan de `from` a `to` (ambas fechas YYYY-MM-DD). */
const daysUntil = (to: string, from: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
const EXPIRY_ALERT_DAYS = 14
const PRIORITY_LABELS: Record<number, string> = { 1: 'Urgente', 2: 'Alta', 3: 'Media', 4: 'Baja', 5: 'Mínima' }
const priorityLabel = (priority?: number) => (priority && PRIORITY_LABELS[priority] ? `${priority} · ${PRIORITY_LABELS[priority]}` : 'Sin prioridad')
const alertLevelPill = (level: AlertLevel) => (
  level === 'Agotado' || level === 'Caducado'
    ? 'bg-error-container text-on-error-container'
    : level === 'Bajo stock' || level === 'Por caducar'
      ? 'bg-warning-container text-on-warning-container'
      : 'bg-info-container text-on-info-container'
)
const purchaseLineTitle = (line: Purchase['lines'][number], products: Product[]) => {
  const p = products.find((x) => x.id === line.productId || x.barcode === line.barcode)
  return p ? productTitle(p) : line.productName
}
const sameMonth = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7)
const dayNames = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']
const VISIT_DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const weekOf = (date: string) => {
  const d = new Date(date + 'T00:00:00')
  const day = d.getDay() // 0 Sun
  const diffToMon = day === 0 ? -6 : 1 - day
  const mon = new Date(d); mon.setDate(d.getDate() + diffToMon)
  return Array.from({ length: 7 }, (_, i) => { const x = new Date(mon); x.setDate(mon.getDate() + i); return iso(x) })
}
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const dayShort = (date: string) => {
  const d = new Date(date + 'T00:00:00')
  return `${dayNames[(d.getDay() + 6) % 7]} ${d.getDate()}`
}
const mxnShort = (n: number) => {
  if (n <= 0) return '$0'
  if (n >= 1000) return `$${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return `$${Math.round(n)}`
}
const formatLongDate = (date: string) => {
  const d = new Date(date + 'T00:00:00')
  const text = d.toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  return text.charAt(0).toUpperCase() + text.slice(1)
}
const formatDateRange = (start: string, end: string) => {
  if (start === end) return formatLongDate(start)
  const s = new Date(start + 'T00:00:00'), e = new Date(end + 'T00:00:00')
  const sM = MONTHS_SHORT[s.getMonth()], eM = MONTHS_SHORT[e.getMonth()]
  if (s.getFullYear() !== e.getFullYear()) return `${s.getDate()} ${sM} ${s.getFullYear()} – ${e.getDate()} ${eM} ${e.getFullYear()}`
  if (sM !== eM) return `${s.getDate()} ${sM} – ${e.getDate()} ${eM} ${e.getFullYear()}`
  return `${s.getDate()} – ${e.getDate()} ${eM} ${e.getFullYear()}`
}
const salePaidAmount = (sale: Sale) => sale.paidAmount ?? (sale.paid ? sale.total : 0)
const salePending = (sale: Sale) => Math.max(0, Math.round((sale.total - salePaidAmount(sale)) * 100) / 100)
const UNITS: string[] = [...PRODUCT_UNITS]
const storageErrorMessage = (error: unknown) => {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
  }
  return 'No se pudieron guardar los datos en la base de producción.'
}
const TOAST_STYLES: Record<ToastKind, { icon: string; box: string }> = {
  success: { icon: 'check_circle', box: 'bg-success text-on-success' },
  error: { icon: 'error', box: 'bg-error text-on-error' },
  warning: { icon: 'warning', box: 'bg-warning text-on-warning' },
  info: { icon: 'info', box: 'bg-info text-white' },
}
const errorMessage = (error: unknown, fallback: string) => {
  if (error instanceof Error && error.message) return error.message
  if (typeof error === 'string' && error) return error
  return fallback
}
const formatClock = (value: string | null | undefined) => {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
const makeId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
type MixedPay = { method: 'efectivo' | 'tarjeta' | 'transferencia'; amount: number; reference: string }
const defaultMixedPays = (): MixedPay[] => [
  { method: 'efectivo', amount: 0, reference: '' },
  { method: 'tarjeta', amount: 0, reference: '' },
]
const isMixedMethod = (value: string): value is MixedPay['method'] =>
  value === 'efectivo' || value === 'tarjeta' || value === 'transferencia'

function nextFolio(prefix: string, folios: string[]): string {
  let max = 0
  const re = new RegExp(`^${prefix}-(\\d+)$`)
  for (const folio of folios) {
    const m = re.exec(folio)
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}-${String(max + 1).padStart(5, '0')}`
}

const byIdDesc = (a?: string, b?: string) => (b || '').localeCompare(a || '')
const byDateTimeDesc = <T extends { id?: string; date: string; time?: string }>(a: T, b: T) =>
  `${b.date} ${b.time || ''}`.localeCompare(`${a.date} ${a.time || ''}`) || byIdDesc(a.id, b.id)

function comboProductsOf(combo: Combo, productList: Product[]): Product[] {
  return combo.products.map((name) => productList.find((p) => p.name === name)).filter((p): p is Product => Boolean(p))
}
function comboNormalPrice(combo: Combo, productList: Product[]): number {
  return round2(comboProductsOf(combo, productList).reduce((sum, p) => sum + p.salePrice, 0))
}
function comboCost(combo: Combo, productList: Product[]): number {
  return round2(comboProductsOf(combo, productList).reduce((sum, p) => sum + p.cost, 0))
}
function suggestComboPrice(items: Product[]): number {
  const normal = round2(items.reduce((sum, p) => sum + p.salePrice, 0))
  return round2(normal * 0.9)
}
function unitsSoldByProduct(salesList: Sale[], productList: Product[]): Record<string, number> {
  const units: Record<string, number> = {}
  for (const p of productList) units[p.id] = 0
  const byName = new Map(productList.map((p) => [p.name.toLowerCase(), p]))
  salesList.filter((s) => s.status !== 'cancelada').forEach((sale, saleIdx) => {
    if (sale.lines && sale.lines.length > 0) {
      for (const line of sale.lines) {
        if (line.isCombo && line.comboItems && line.comboItems.length > 0) {
          for (const item of line.comboItems) {
            const p = productList.find((x) => x.id === item.productId) || byName.get(item.name.toLowerCase())
            if (p) units[p.id] = (units[p.id] || 0) + item.quantity * line.quantity
          }
        } else {
          const p = productList.find((x) => x.id === line.productId) || byName.get(line.name.toLowerCase())
          if (p) units[p.id] = (units[p.id] || 0) + line.quantity
        }
      }
    } else if (productList.length > 0 && sale.items > 0) {
      let seed = saleIdx * 977 + 131
      for (const ch of sale.folio) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0
      const order = [...productList].sort((a, b) => {
        const la = a.id.charCodeAt(a.id.length - 1), lb = b.id.charCodeAt(b.id.length - 1)
        return ((seed + la * 17) % 29) - ((seed + lb * 17) % 29)
      })
      let remaining = sale.items
      let idx = 0
      while (remaining > 0 && idx < order.length) {
        const p = order[idx]
        const take = Math.max(1, Math.min(remaining, Math.ceil(sale.items / 3)))
        units[p.id] = (units[p.id] || 0) + take
        remaining -= take
        idx += 1
      }
    }
  })
  return units
}
function leastSoldProducts(salesList: Sale[], productList: Product[]): { product: Product; units: number }[] {
  const units = unitsSoldByProduct(salesList, productList)
  return productList
    .filter((p) => p.active)
    .map((p) => ({ product: p, units: units[p.id] || 0 }))
    .sort((a, b) => a.units - b.units || a.product.stock - b.product.stock || a.product.name.localeCompare(b.product.name))
}
function recommendComboProducts(salesList: Sale[], productList: Product[]): Product[] {
  const inStock = leastSoldProducts(salesList, productList).map((x) => x.product).filter((p) => p.stock > 0)
  const pick: Product[] = []
  for (const p of inStock) {
    if (pick.length >= 3) break
    if (!pick.some((x) => x.category === p.category)) pick.push(p)
  }
  for (const p of inStock) {
    if (pick.length >= 3) break
    if (!pick.includes(p)) pick.push(p)
  }
  return pick.slice(0, 3)
}
const emptyComboForm = { id: null as string | null, name: '', description: '', season: 'General', status: 'activo' as 'activo' | 'inactivo', price: '', productIds: [] as string[] }
const emptyProductForm = () => ({ name: '', barcode: '', category: '', brand: '', supplier: '', salePrice: '', cost: '', stock: '', minStock: '', unit: 'pieza', priority: '', purchaseDate: '', expiryDate: '' })
const emptyPurchaseNewProduct = () => ({ name: '', barcode: '', category: '', brand: '', supplier: '', salePrice: '', cost: '', minStock: '', unit: 'pieza' })
type PurchaseFormLine = { productId: string; lookup: string; quantity: number; unitCost: number; expiryDate: string }

export default function App() {
  // Fecha local reactiva: si la app queda abierta pasada la medianoche, las ventas y cortes usan el día nuevo.
  const [TODAY, setTODAY] = useState(todayIso)
  const [active, setActive] = useState<NavKey>('dashboard')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [products, setProducts] = useState<Product[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [cuts, setCuts] = useState<CashCut[]>([])
  const [activity, setActivity] = useState<ActivityItem[]>([])
  const [categories, setCategories] = useState<string[]>([])
  const [brands, setBrands] = useState<string[]>([])
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [persons, setPersons] = useState<Person[]>([])
  const [hydrated, setHydrated] = useState(false)
  const [hydrateError, setHydrateError] = useState('')
  const [hydrateAttempt, setHydrateAttempt] = useState(0)
  const [storageError, setStorageError] = useState('')
  const [persistRetry, setPersistRetry] = useState(0)
  const [pendingRestore, setPendingRestore] = useState<{ backup: GarpozBackup; fileName: string } | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)
  // Base de datos compartida entre dispositivos (Supabase)
  const [cloudConfig, setCloudConfig] = useState<CloudConfig | null>(null)
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>({ state: 'local', message: '', lastSyncedAt: null })
  const [cloudBusy, setCloudBusy] = useState(false)
  const [cloudError, setCloudError] = useState('')
  const [cloudFormUrl, setCloudFormUrl] = useState('')
  const [cloudFormKey, setCloudFormKey] = useState('')
  const [cloudCodeInput, setCloudCodeInput] = useState('')
  const [showCloudHelp, setShowCloudHelp] = useState(false)
  const [confirmCloudDisconnect, setConfirmCloudDisconnect] = useState(false)
  const [pendingCloudJoin, setPendingCloudJoin] = useState<PendingCloudJoin | null>(null)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [selectedAlert, setSelectedAlert] = useState<AlertItem | null>(null)
  const [filter, setFilter] = useState<FilterKey>('hoy')
  const [rangeStart, setRangeStart] = useState(addDays(TODAY, -9))
  const [rangeEnd, setRangeEnd] = useState(TODAY)
  const [showRange, setShowRange] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  const [editingCategory, setEditingCategory] = useState<string | null>(null)
  const [editCategoryValue, setEditCategoryValue] = useState('')
  const [newBrand, setNewBrand] = useState('')
  const [editingBrand, setEditingBrand] = useState<string | null>(null)
  const [editBrandValue, setEditBrandValue] = useState('')
  const [newSupplier, setNewSupplier] = useState({ name: '', visitDays: '' })
  const [showSupplierForm, setShowSupplierForm] = useState(false)
  const [editingSupplierId, setEditingSupplierId] = useState<string | null>(null)
  // Seguridad: contraseña de administrador (se sincroniza y se respalda).
  const [adminPassword, setAdminPassword] = useState(DEFAULT_ADMIN_PASSWORD)
  const [passwordCurrent, setPasswordCurrent] = useState('')
  const [passwordNew, setPasswordNew] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [printer, setPrinter] = useState<PrinterSettings>(DEFAULT_PRINTER)
  const [printerDraft, setPrinterDraft] = useState<PrinterSettings>(DEFAULT_PRINTER)
  const [ivaCustomMode, setIvaCustomMode] = useState(false)
  // Preferencia local del equipo (no se sincroniza con otros dispositivos).
  const [printerDeviceName, setPrinterDeviceName] = useState('')
  const [printers, setPrinters] = useState<DesktopPrinter[]>([])
  const [printersBusy, setPrintersBusy] = useState(false)
  const [printersError, setPrintersError] = useState('')
  const [printingBusy, setPrintingBusy] = useState(false)
  const templateRef = useRef<HTMLTextAreaElement>(null)
  const [ticketPreview, setTicketPreview] = useState<Sale | null>(null)
  const [customTemplates, setCustomTemplates] = useState<TicketTemplate[]>([])
  const [seasonName, setSeasonName] = useState('')
  const [showTicketCode, setShowTicketCode] = useState(false)
  const [previewMeasured, setPreviewMeasured] = useState<{ width: string; height: number }>({ width: '', height: 0 })
  const previewIframeRef = useRef<HTMLIFrameElement>(null)

  // Respaldo automático (carpeta local en la app de Windows o respaldo interno en el navegador)
  const [lastAutoBackupAt, setLastAutoBackupAt] = useState<string | null>(null)
  const [autoBackupFolder, setAutoBackupFolder] = useState('')
  const [autoBackupCount, setAutoBackupCount] = useState(0)
  const [autoBackupFiles, setAutoBackupFiles] = useState<DesktopBackupFile[]>([])
  const [autoBackupError, setAutoBackupError] = useState('')
  const [autoBackupBusy, setAutoBackupBusy] = useState(false)
  const [internalAutoBackupAvailable, setInternalAutoBackupAvailable] = useState(false)
  const [selectedAutoBackup, setSelectedAutoBackup] = useState('')
  const autoBackupTimerRef = useRef<number | null>(null)
  const autoBackupDirtyRef = useRef(false)
  const autoBackupRunningRef = useRef(false)
  const autoBackupAgainRef = useRef(false)
  const autoBackupWaitersRef = useRef<((ok: boolean) => void)[]>([])
  const printerDeviceNameRef = useRef('')
  const printerRef = useRef(printer)
  const printerDraftRef = useRef(printerDraft)
  const printBusyCountRef = useRef(0)
  const forceCloudOverwriteRef = useRef<{ config: CloudConfig; base: CloudPayload } | null>(null)
  const desktopApi = getDesktopApi()

  // POS / Registro
  const [cart, setCart] = useState<CartLine[]>([])
  const [scan, setScan] = useState('')
  const [payMethod, setPayMethod] = useState<PayMethod>('efectivo')
  const [cashReceived, setCashReceived] = useState('')
  const [payRef, setPayRef] = useState('')
  const [mixedPays, setMixedPays] = useState<MixedPay[]>(defaultMixedPays)
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastSeq = useRef(0)
  const [selectedPersonId, setSelectedPersonId] = useState('')
  const [newPersonName, setNewPersonName] = useState('')
  const [draftRecoveredAt, setDraftRecoveredAt] = useState<string | null>(null)
  const [pendingDraft, setPendingDraft] = useState<PosDraft | null>(null)
  const [draftChecked, setDraftChecked] = useState(false)
  const draftSaveTimerRef = useRef<number | null>(null)
  const [finalizingSale, setFinalizingSale] = useState(false)
  const [selectedCartIndex, setSelectedCartIndex] = useState<number | null>(null)
  const scanInputRef = useRef<HTMLInputElement>(null)
  const cashInputRef = useRef<HTMLInputElement>(null)
  const scanBuffer = useRef('')
  const scanTimer = useRef<number | null>(null)
  const addByScanRef = useRef<(v: string) => void>(() => {})
  const finalizeSaleRef = useRef<(printTicket: boolean) => void>(() => {})
  const saleCommitRef = useRef(false)
  const saleCommitWaitersRef = useRef<(() => void)[]>([])
  const restoreLockRef = useRef(false)
  const cloudEpochRef = useRef(0)

  const [productForm, setProductForm] = useState(emptyProductForm)
  const [editingProductId, setEditingProductId] = useState<string | null>(null)
  const [actionProductId, setActionProductId] = useState<string | null>(null)
  const [quickPrice, setQuickPrice] = useState('')
  const [quickCost, setQuickCost] = useState('')
  const [passwordPrompt, setPasswordPrompt] = useState<PasswordAction | null>(null)
  const [passwordPromptValue, setPasswordPromptValue] = useState('')
  const [passwordPromptError, setPasswordPromptError] = useState('')
  const [productToDeleteId, setProductToDeleteId] = useState<string | null>(null)
  const [purchaseToDeleteId, setPurchaseToDeleteId] = useState<string | null>(null)
  const [cutToDeleteId, setCutToDeleteId] = useState<string | null>(null)
  const [purchaseForm, setPurchaseForm] = useState({ supplier: '', date: TODAY, status: 'recibida' as 'recibida' | 'borrador', lines: [{ productId: '', lookup: '', quantity: 1, unitCost: 0, expiryDate: '' }] as PurchaseFormLine[] })
  const [showPurchaseForm, setShowPurchaseForm] = useState(false)
  const [purchaseNewProductOpen, setPurchaseNewProductOpen] = useState(false)
  const [purchaseNewProduct, setPurchaseNewProduct] = useState(emptyPurchaseNewProduct)

  // Ventas module
  const [salesQuery, setSalesQuery] = useState('')
  const [salesDate, setSalesDate] = useState(TODAY)
  const [salesStatus, setSalesStatus] = useState<'todos' | 'activa' | 'con_cambio' | 'cancelada'>('todos')
  const [salesMethod, setSalesMethod] = useState<'todos' | 'efectivo' | 'tarjeta' | 'transferencia' | 'por_pagar' | 'mixto'>('todos')
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelNote, setCancelNote] = useState('')
  const [showCancelFor, setShowCancelFor] = useState<string | null>(null)

  // Inventario module
  const [invTab, setInvTab] = useState<'productos' | 'movimientos' | 'proveedores' | 'compras'>('productos')
  const [invQuery, setInvQuery] = useState('')
  const [invCategory, setInvCategory] = useState('todas')
  const [invStatus, setInvStatus] = useState<'todos' | 'activos' | 'bajo' | 'agotado' | 'inactivos'>('todos')
  // Planificación de compras: lista de productos a comprar.
  const [planShowAll, setPlanShowAll] = useState(false)
  const [planGroupBySupplier, setPlanGroupBySupplier] = useState(true)
  const [planSort, setPlanSort] = useState<'prioridad' | 'nombre' | 'creacion'>('prioridad')
  const [planSupplier, setPlanSupplier] = useState('todos')
  const [showProductForm, setShowProductForm] = useState(false)
  const [adjustProductId, setAdjustProductId] = useState<string | null>(null)
  const [adjustMode, setAdjustMode] = useState<'ajuste' | 'entrada'>('ajuste')
  const [adjustType, setAdjustType] = useState<'aumentar' | 'disminuir' | 'conteo'>('aumentar')
  const [adjustQty, setAdjustQty] = useState('')
  const [adjustReason, setAdjustReason] = useState('')

  // Compras module
  const [purchaseTab, setPurchaseTab] = useState<'listado' | 'borradores'>('listado')
  const [combos, setCombos] = useState<Combo[]>([])
  const [comboForm, setComboForm] = useState(emptyComboForm)
  const [showComboForm, setShowComboForm] = useState(false)
  const [reportRange, setReportRange] = useState<'semana' | 'rango' | 'todo'>('semana')
  const [reportWeekStart, setReportWeekStart] = useState(() => weekOf(TODAY)[0])
  const [reportStart, setReportStart] = useState(`${TODAY.slice(0, 8)}01`)
  const [reportEnd, setReportEnd] = useState(TODAY)
  const [reportYear, setReportYear] = useState(() => Number(TODAY.slice(0, 4)))

  // Gráfica de ventas por día del panel principal y modales de detalle
  const [chartWeekStart, setChartWeekStart] = useState(() => weekOf(TODAY)[0])
  const [showChartPicker, setShowChartPicker] = useState(false)
  const [daySalesDate, setDaySalesDate] = useState<string | null>(null)
  const [debtPersonId, setDebtPersonId] = useState<string | null>(null)
  const [abonoSaleId, setAbonoSaleId] = useState<string | null>(null)
  const [abonoAmount, setAbonoAmount] = useState('')

  // Referencias para la sincronización multidispositivo (siempre leen el estado más reciente).
  const hydratedRef = useRef(false)
  const stateRef = useRef({ products, sales, purchases, cuts, activity, persons, combos, suppliers, categories, brands, printer, customTemplates, adminPassword })
  const cloudRef = useRef<{ config: CloudConfig | null; base: CloudPayload | null; revision: number }>({ config: null, base: null, revision: 0 })
  const syncRunningRef = useRef(false)
  const syncAgainRef = useRef(false)
  const syncWaitersRef = useRef<((ok: boolean) => void)[]>([])
  const cloudActionLockRef = useRef(false)
  hydratedRef.current = hydrated
  stateRef.current = { products, sales, purchases, cuts, activity, persons, combos, suppliers, categories, brands, printer, customTemplates, adminPassword }
  printerRef.current = printer
  printerDraftRef.current = printerDraft

  // Catálogo de marcas: incluye las guardadas en Configuración y las de los productos.
  // Se comparan sin distinguir mayúsculas/minúsculas y nunca se repite una marca.
  const brandOptions = useMemo(() => {
    const unique = new Map<string, string>()
    for (const name of brands) {
      const brand = name.trim()
      if (brand) {
        const key = brandKey(brand)
        if (!unique.has(key)) unique.set(key, brand)
      }
    }
    for (const p of products) {
      const brand = (p.brand || '').trim()
      if (brand) {
        const key = brandKey(brand)
        if (!unique.has(key)) unique.set(key, brand)
      }
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b, 'es'))
  }, [brands, products])

  function findProductByBarcode(raw: string, excludeId?: string | null): Product | null {
    const code = raw.trim().toLowerCase()
    if (!code) return null
    return products.find((p) => p.id !== excludeId && p.barcode.trim().toLowerCase() === code) || null
  }

  const inRange = (date: string) => {
    if (filter === 'hoy') return date === TODAY
    if (filter === 'ayer') return date === addDays(TODAY, -1)
    if (filter === '7dias') return date >= addDays(TODAY, -6) && date <= TODAY
    if (filter === 'mes') return sameMonth(date, TODAY)
    return date >= rangeStart && date <= rangeEnd
  }

  const filteredSales = useMemo(() => sales.filter((s) => inRange(s.date)), [sales, filter, rangeStart, rangeEnd])
  const activeSales = filteredSales.filter((s) => s.status !== 'cancelada')
  const totalSales = activeSales.reduce((s, x) => s + x.total, 0)
  const tickets = activeSales.length
  const lowStock = products.filter((p) => p.active && p.stock > 0 && p.stock <= p.minStock)
  const outOfStock = products.filter((p) => p.active && p.stock === 0)
  const grossProfit = activeSales.reduce((sum, sale) => sum + sale.total * 0.25, 0)
  const monthTotal = sales.filter((s) => s.status !== 'cancelada' && sameMonth(s.date, TODAY)).reduce((s, x) => s + x.total, 0)
  const monthLabel = new Date(`${TODAY}T00:00:00`).toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }).replace('.', '').replace(/^./, (c) => c.toUpperCase())

  const paymentTotals = useMemo(() => {
    const totals = { efectivo: 0, tarjeta: 0, transferencia: 0, por_pagar: 0 }
    for (const sale of activeSales) for (const p of sale.payments) totals[p.method] += p.amount
    return totals
  }, [activeSales])
  const paymentSum = paymentTotals.efectivo + paymentTotals.tarjeta + paymentTotals.transferencia + paymentTotals.por_pagar
  const pct = (n: number) => (paymentSum ? Math.round((n / paymentSum) * 100) : 0)

  const currentWeekStart = weekOf(TODAY)[0]
  const earliestWeekStart = useMemo(() => {
    const dates = [...sales.map((s) => s.date), ...cuts.map((c) => c.date)].sort()
    return weekOf(dates[0] || TODAY)[0]
  }, [sales, cuts])
  const chartWeekDays = useMemo(() => weekOf(chartWeekStart), [chartWeekStart])
  const chartDays = useMemo(() => chartWeekDays.map((date) => {
    const daySales = sales.filter((s) => s.date === date && s.status !== 'cancelada')
    return { date, amount: daySales.reduce((sum, s) => sum + s.total, 0), tickets: daySales.length }
  }), [chartWeekDays, sales])

  const filteredActivity = activity.filter((a) => inRange(a.date)).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
  const cutExistsToday = cuts.some((c) => c.date === TODAY)

  // Avisos inmediatos de duplicados mientras se captura o escanea un producto.
  const duplicateFormBarcode = showProductForm && productForm.barcode.trim()
    ? findProductByBarcode(productForm.barcode, editingProductId)
    : null
  const duplicateFormName = showProductForm && productForm.name.trim()
    ? products.find((p) => p.id !== editingProductId && p.name.trim().toLowerCase() === productForm.name.trim().toLowerCase()) || null
    : null
  const duplicatePurchaseBarcode = purchaseNewProduct.barcode.trim()
    ? findProductByBarcode(purchaseNewProduct.barcode)
    : null
  const purchaseToDelete = purchaseToDeleteId ? purchases.find((pu) => pu.id === purchaseToDeleteId) || null : null
  const productToDelete = productToDeleteId ? products.find((p) => p.id === productToDeleteId) || null : null
  const cutToDelete = cutToDeleteId ? cuts.find((c) => c.id === cutToDeleteId) || null : null

  const cartSubtotal = cart.reduce((s, l) => s + l.price * l.quantity, 0)
  const cartDiscount = cart.reduce((s, l) => s + l.discount * l.quantity, 0)
  const cartTotal = Math.max(0, cartSubtotal - cartDiscount)
  const cartItems = cart.reduce((s, l) => s + (l.isCombo && l.comboItems ? l.quantity * l.comboItems.reduce((a, i) => a + i.quantity, 0) : l.quantity), 0)
  const cashReceivedNum = Number(cashReceived || 0)
  const cashChange = cashReceivedNum - cartTotal
  const mixedTotal = mixedPays.reduce((s, p) => s + Number(p.amount || 0), 0)
  const mixedRemaining = cartTotal - mixedTotal

  function pushActivity(item: ActivityItem) { setActivity((prev) => [item, ...prev]) }

  function notify(kind: ToastKind, text: string, duration?: number) {
    toastSeq.current += 1
    const id = toastSeq.current
    const ms = duration ?? (kind === 'error' ? 6000 : 4200)
    setToasts((prev) => [...prev.slice(-3), { id, kind, text }])
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), ms)
  }

  function dismissToast(id: number) {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }

  /* ------------------------------ Impresión de tickets ------------------------------ */

  function effectivePrinter(settings: PrinterSettings = stateRef.current.printer, deviceName = printerDeviceNameRef.current): PrinterSettings {
    const clean = withoutPrinterDevice(normalizePrinterSettings(settings))
    return deviceName ? { ...clean, deviceName } : clean
  }

  async function refreshPrinters(showResult = false) {
    if (!desktopApi) { setPrinters([]); return }
    setPrintersBusy(true)
    setPrintersError('')
    try {
      const result = await desktopApi.getPrinters()
      if (!result.ok) throw new Error(result.error || 'No se pudo consultar la lista de impresoras.')
      const list = Array.isArray(result.printers) ? result.printers : []
      setPrinters(list)
      if (showResult) notify('info', list.length > 0 ? `Se encontraron ${list.length} impresora(s) instalada(s) en Windows.` : 'Windows no reportó impresoras instaladas.')
    } catch (error) {
      const message = errorMessage(error, 'No se pudo consultar la lista de impresoras.')
      setPrintersError(message)
      if (showResult) notify('error', message)
    } finally {
      setPrintersBusy(false)
    }
  }

  async function printSaleTicket(sale: Sale, opts: { reprint?: boolean; forceDialog?: boolean } = {}, printerOverride?: PrinterSettings): Promise<PrintOutcome> {
    if (printBusyCountRef.current >= 2) {
      notify('warning', 'Ya hay dos impresiones en curso. Espera un momento antes de reimprimir.')
      return { ok: false, via: 'failed', code: 'PRINT_BUSY', error: 'Hay impresiones en curso.' }
    }
    printBusyCountRef.current += 1
    setPrintingBusy(true)
    try {
      const config = printerOverride || effectivePrinter()
      const html = await buildSaleTicketHtml(sale, config)
      const outcome = await printTicketHtml(html, config, { forceDialog: opts.forceDialog })
      const message = printOutcomeMessage(outcome, config, sale.folio)
      notify(message.kind, message.text, message.kind === 'error' ? 7500 : 5000)
      if (opts.reprint && outcome.ok) {
        pushActivity({ id: makeId('ac'), date: todayIso(), time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: reimpresión', ref: sale.folio, amount: sale.total, text: `Ticket ${sale.folio} reenviado a impresión` })
      }
      return outcome
    } catch (error) {
      const detail = errorMessage(error, 'No se pudo preparar el ticket.')
      notify('error', `No se pudo imprimir el ticket ${sale.folio}: ${detail}. La venta quedó guardada; puedes reimprimirlo desde Ventas.`, 7500)
      return { ok: false, via: 'failed', code: 'PRINT_EXCEPTION', error: detail }
    } finally {
      printBusyCountRef.current = Math.max(0, printBusyCountRef.current - 1)
      if (printBusyCountRef.current === 0) setPrintingBusy(false)
    }
  }

  async function printTestTicket(): Promise<void> {
    if (printBusyCountRef.current >= 2) { notify('warning', 'Ya hay dos impresiones en curso. Espera un momento.'); return }
    printBusyCountRef.current += 1
    setPrintingBusy(true)
    try {
      const base = withoutPrinterDevice(normalizePrinterSettings(printerDraft))
      const device = desktopApi ? (printerDraft.deviceName || '') : ''
      const config: PrinterSettings = device ? { ...base, deviceName: device } : base
      const html = await buildSampleTicketHtml(config)
      const outcome = await printTicketHtml(html, config)
      const message = printOutcomeMessage(outcome, config, 'PRUEBA')
      notify(message.kind, message.text, message.kind === 'error' ? 7500 : 5000)
    } catch (error) {
      notify('error', `No se pudo imprimir la prueba: ${errorMessage(error, 'error desconocido')}`, 7000)
    } finally {
      printBusyCountRef.current = Math.max(0, printBusyCountRef.current - 1)
      if (printBusyCountRef.current === 0) setPrintingBusy(false)
    }
  }

  async function printSalesReport(data: ReportPrintData): Promise<void> {
    if (printBusyCountRef.current >= 2) {
      notify('warning', 'Ya hay dos impresiones en curso. Espera un momento antes de imprimir el reporte.')
      return
    }
    printBusyCountRef.current += 1
    setPrintingBusy(true)
    try {
      const config = effectivePrinter()
      const logo = data.logo ? await toEmbeddedDataUrl(data.logo) : ''
      const html = injectPrintBaseStyle(buildReportHtml({ ...data, logo }))
      const outcome = await printTicketHtml(html, config)
      const copies = Math.min(5, Math.max(1, Math.round(Number(config.copies) || 1)))
      if (outcome.ok) {
        if (outcome.via === 'desktop-printer') {
          const used = outcome.usedPrinter || config.name || 'impresora configurada'
          if (outcome.usedFallback) notify('warning', `La impresora configurada no está disponible. Reporte impreso en "${used}" (${copies} copia(s)).`, 5500)
          else notify('success', `Reporte de ventas enviado a "${used}" (${copies} copia(s)).`, 5000)
        } else if (outcome.via === 'desktop-dialog') {
          notify('info', `Reporte de ventas: se abrió el diálogo de impresión${outcome.usedPrinter ? ` (${outcome.usedPrinter})` : ''}.`, 5000)
        } else {
          notify('info', 'Reporte de ventas: elige la impresora en el diálogo de impresión del navegador.', 5000)
        }
      } else if (outcome.code === 'DIALOG_CANCELLED') {
        notify('info', 'Impresión del reporte cancelada.')
      } else if (outcome.code === 'NO_PRINTERS') {
        notify('error', 'No se pudo imprimir el reporte: no hay impresoras instaladas en Windows. Configura una impresora en Configuración.', 7500)
      } else {
        notify('error', `No se pudo imprimir el reporte: ${outcome.error || 'error desconocido'}.`, 7000)
      }
    } catch (error) {
      notify('error', `No se pudo imprimir el reporte: ${errorMessage(error, 'error desconocido')}.`, 7000)
    } finally {
      printBusyCountRef.current = Math.max(0, printBusyCountRef.current - 1)
      if (printBusyCountRef.current === 0) setPrintingBusy(false)
    }
  }

  /* ------------------------------ Respaldo automático ------------------------------ */

  function buildCurrentBackup(): GarpozBackup {
    const s = stateRef.current
    return buildBackup(
      {
        products: s.products,
        sales: s.sales,
        purchases: s.purchases,
        cuts: s.cuts,
        activity: s.activity,
        persons: s.persons,
        combos: s.combos,
        suppliers: s.suppliers,
        categories: s.categories,
        brands: s.brands,
      },
      { printer: withoutPrinterDevice(normalizePrinterSettings(s.printer)), ticketTemplates: s.customTemplates, adminPassword: s.adminPassword },
    )
  }

  async function refreshAutoBackupInfo() {
    if (desktopApi) {
      try {
        const info = await desktopApi.getBackupInfo()
        if (!info.ok) throw new Error(info.error || 'No se pudo consultar la carpeta de respaldos.')
        setAutoBackupFolder(info.folder || '')
        setAutoBackupCount(info.count ?? 0)
        const files = Array.isArray(info.files) ? info.files : []
        setAutoBackupFiles(files)
        setSelectedAutoBackup((prev) => (prev && files.some((f) => f.name === prev) ? prev : files[0]?.name || ''))
        if (info.lastBackupAt) setLastAutoBackupAt(info.lastBackupAt)
        setAutoBackupError('')
      } catch (error) {
        setAutoBackupError(errorMessage(error, 'No se pudo consultar la carpeta de respaldos.'))
      }
      return
    }
    try {
      const internal = await loadInternalAutoBackup()
      setInternalAutoBackupAvailable(Boolean(internal.backup))
      if (internal.savedAt) setLastAutoBackupAt(internal.savedAt)
      setAutoBackupCount(internal.backup ? 1 : 0)
      setAutoBackupError('')
    } catch (error) {
      setAutoBackupError(errorMessage(error, 'No se pudo consultar el respaldo interno.'))
    }
  }

  function scheduleAutoBackup(delay = 700) {
    if (autoBackupTimerRef.current != null) return
    autoBackupTimerRef.current = window.setTimeout(() => {
      autoBackupTimerRef.current = null
      if (!autoBackupDirtyRef.current) return
      void runAutoBackup(false)
    }, delay)
  }

  async function runAutoBackup(fromUser: boolean): Promise<boolean> {
    if (!hydratedRef.current) return false
    if (autoBackupRunningRef.current) {
      autoBackupAgainRef.current = true
      if (fromUser) notify('info', 'Ya hay un respaldo en curso. Se guardará en cuanto termine.')
      // El respaldo en curso ya capturó el estado actual; se espera a que termine.
      return new Promise<boolean>((resolve) => { autoBackupWaitersRef.current.push(resolve) })
    }
    autoBackupRunningRef.current = true
    autoBackupDirtyRef.current = false
    if (fromUser) setAutoBackupBusy(true)
    let ok = false
    try {
      const backup = buildCurrentBackup()
      if (desktopApi) {
        const result = await desktopApi.saveAutoBackup(JSON.stringify(backup))
        if (!result.ok) throw new Error(result.error || 'No se pudo guardar el respaldo automático.')
        setLastAutoBackupAt(result.savedAt || backup.exportedAt)
        setAutoBackupFolder(result.folder || '')
        setAutoBackupCount(result.count ?? 0)
        setAutoBackupError('')
        if (fromUser) notify('success', `Respaldo guardado: ${result.path || 'carpeta de respaldos de GarPoz'}`)
        void refreshAutoBackupInfo()
      } else {
        const savedAt = await saveInternalAutoBackup(backup)
        setLastAutoBackupAt(savedAt)
        setInternalAutoBackupAvailable(true)
        setAutoBackupCount(1)
        setAutoBackupError('')
        if (fromUser) notify('success', 'Respaldo guardado dentro de la base local del navegador.')
      }
      ok = true
      return true
    } catch (error) {
      autoBackupDirtyRef.current = true
      const message = errorMessage(error, 'No se pudo guardar el respaldo automático.')
      setAutoBackupError(message)
      if (fromUser) notify('error', `No se pudo guardar el respaldo: ${message}`)
      return false
    } finally {
      autoBackupRunningRef.current = false
      if (fromUser) setAutoBackupBusy(false)
      const waiters = autoBackupWaitersRef.current.splice(0)
      for (const resolve of waiters) resolve(ok)
      if (autoBackupAgainRef.current || (ok && autoBackupDirtyRef.current)) {
        autoBackupAgainRef.current = false
        scheduleAutoBackup(250)
      }
    }
  }

  async function restoreSelectedAutoBackup() {
    try {
      if (desktopApi) {
        if (!selectedAutoBackup) { notify('warning', 'Selecciona un respaldo automático de la lista.'); return }
        const result = await desktopApi.readBackup(selectedAutoBackup)
        if (!result.ok || !result.json) throw new Error(result.error || 'No se pudo leer el respaldo automático.')
        const backup = parseBackup(JSON.parse(result.json))
        setPendingRestore({ backup, fileName: selectedAutoBackup })
      } else {
        const internal = await loadInternalAutoBackup()
        if (!internal.backup) { notify('warning', 'Todavía no hay un respaldo automático interno.'); return }
        setPendingRestore({ backup: internal.backup, fileName: `Respaldo automático interno (${formatClock(internal.savedAt)})` })
      }
    } catch (error) {
      notify('error', `No se pudo abrir el respaldo automático: ${errorMessage(error, 'archivo inválido')}`)
    }
  }

  async function openAutoBackupFolder() {
    if (!desktopApi) return
    try {
      const result = await desktopApi.openBackupFolder()
      if (!result.ok) throw new Error(result.error || 'No se pudo abrir la carpeta de respaldos.')
    } catch (error) {
      notify('error', errorMessage(error, 'No se pudo abrir la carpeta de respaldos.'))
    }
  }

  /* ------------------------------ Borrador de venta en curso ------------------------------ */

  function draftFromState(): PosDraft | null {
    if (cart.length === 0) return null
    return {
      cart: cart.map((l) => ({
        key: l.key, productId: l.productId, comboId: l.comboId, isCombo: l.isCombo, name: l.name,
        barcode: l.barcode, price: l.price, quantity: l.quantity, discount: l.discount, stock: l.stock,
        comboItems: l.comboItems,
      })),
      payMethod, cashReceived, payRef, selectedPersonId,
      mixedPays: mixedPays.map((p) => ({ method: p.method, amount: Number.isFinite(Number(p.amount)) ? Number(p.amount) : 0, reference: p.reference || '' })),
      savedAt: new Date().toISOString(),
    }
  }

  function recoverPendingDraft() {
    if (!pendingDraft) return
    const restored: CartLine[] = []
    for (const item of pendingDraft.cart) {
      if (item.isCombo) {
        const combo = combos.find((c) => c.id === item.comboId)
        if (!combo || combo.status !== 'activo') continue
        if (combo.products.length === 0 || combo.products.some((name) => !products.some((p) => p.name === name))) continue
        const available = comboAdditionalAvailable(combo, restored)
        if (available < 1) continue
        const qty = Math.min(Math.max(1, Math.floor(item.quantity)), available)
        const normal = comboNormalPrice(combo, products)
        const comboItems = combo.products.map((name) => {
          const p = products.find((x) => x.name === name)!
          return { productId: p.id, name: p.name, quantity: 1 }
        })
        restored.push({
          key: `combo:${combo.id}`, productId: '', comboId: combo.id, isCombo: true, name: combo.name,
          barcode: 'COMBO', price: normal, quantity: qty, discount: round2(Math.max(0, normal - combo.price)),
          stock: available, comboItems,
        })
      } else {
        const p = products.find((x) => x.id === item.productId) || products.find((x) => x.barcode !== '' && x.barcode === item.barcode)
        if (!p || !p.active) continue
        const demand = cartDemand(restored)
        const available = Math.max(0, p.stock - (demand[p.id] || 0))
        if (available < 1) continue
        const existing = restored.find((l) => l.key === p.id)
        const qty = Math.min(Math.max(1, Math.floor(item.quantity)), available)
        if (existing) {
          existing.quantity += qty
        } else {
          restored.push({ key: p.id, productId: p.id, name: p.name, barcode: p.barcode, price: p.salePrice, quantity: qty, discount: 0, stock: p.stock })
        }
      }
    }
    setPendingDraft(null)
    if (restored.length === 0) {
      void savePosDraft(null).catch(reportStorageError)
      notify('warning', 'No se pudo recuperar la venta: los productos ya no existen o no tienen stock.')
      return
    }
    setCart(restored)
    setPayMethod((['efectivo', 'tarjeta', 'transferencia', 'por_pagar', 'mixto'].includes(pendingDraft.payMethod) ? pendingDraft.payMethod : 'efectivo') as PayMethod)
    setCashReceived(pendingDraft.cashReceived || '')
    setPayRef(pendingDraft.payRef || '')
    setSelectedPersonId(persons.some((p) => p.id === pendingDraft.selectedPersonId) ? pendingDraft.selectedPersonId : '')
    const validMixed = pendingDraft.mixedPays.filter((p) => isMixedMethod(p.method))
    setMixedPays(validMixed.length > 0 ? validMixed.map((p) => ({ method: isMixedMethod(p.method) ? p.method : 'efectivo', amount: Number.isFinite(Number(p.amount)) ? Number(p.amount) : 0, reference: p.reference || '' })) : defaultMixedPays())
    setDraftRecoveredAt(new Date().toISOString())
    setActive('pos')
    notify('success', `Venta en curso recuperada: ${restored.reduce((s, l) => s + l.quantity, 0)} artículo(s). Revisa existencias antes de cobrar.`, 5000)
  }

  function discardPendingDraft() {
    setPendingDraft(null)
    void savePosDraft(null).catch(reportStorageError)
    notify('info', 'Borrador de venta descartado.')
  }

  function cartDemand(lines: CartLine[], excludeKey?: string): Record<string, number> {
    const demand: Record<string, number> = {}
    for (const l of lines) {
      if (l.key === excludeKey) continue
      if (l.isCombo && l.comboItems && l.comboItems.length > 0) {
        for (const it of l.comboItems) demand[it.productId] = (demand[it.productId] || 0) + it.quantity * l.quantity
      } else if (l.productId) {
        demand[l.productId] = (demand[l.productId] || 0) + l.quantity
      }
    }
    return demand
  }

  function lineMaxQty(line: CartLine, lines: CartLine[]): number {
    const demand = cartDemand(lines, line.key)
    if (line.isCombo && line.comboItems && line.comboItems.length > 0) {
      const needByProduct: Record<string, number> = {}
      for (const it of line.comboItems) needByProduct[it.productId] = (needByProduct[it.productId] || 0) + it.quantity
      let max = Infinity
      for (const [pid, need] of Object.entries(needByProduct)) {
        const p = products.find((x) => x.id === pid)
        if (!p) return 0
        max = Math.min(max, Math.floor((p.stock - (demand[pid] || 0)) / need))
      }
      return Math.max(0, Number.isFinite(max) ? max : 0)
    }
    const p = products.find((x) => x.id === line.productId)
    return p ? Math.max(0, p.stock - (demand[line.productId] || 0)) : 0
  }

  function comboAdditionalAvailable(combo: Combo, lines: CartLine[]): number {
    const demand = cartDemand(lines)
    const needByProduct: Record<string, number> = {}
    for (const name of combo.products) {
      const p = products.find((x) => x.name === name)
      if (!p) return 0
      needByProduct[p.id] = (needByProduct[p.id] || 0) + 1
    }
    let max = Infinity
    for (const [pid, need] of Object.entries(needByProduct)) {
      const p = products.find((x) => x.id === pid)
      if (!p) return 0
      max = Math.min(max, Math.floor((p.stock - (demand[pid] || 0)) / need))
    }
    return Math.max(0, Number.isFinite(max) ? max : 0)
  }

  function addProductToCart(product: Product) {
    if (product.stock <= 0) { notify('error', `Sin stock: ${product.name}`); return }
    const existing = cart.find((l) => l.key === product.id)
    const already = cartDemand(cart)[product.id] || 0
    if (already + 1 > product.stock) { notify('error', `Stock insuficiente: ${product.name} (disponible ${Math.max(0, product.stock - already)})`); return }
    if (existing) {
      setCart((prev) => prev.map((l) => l.key === product.id ? { ...l, quantity: l.quantity + 1 } : l))
    } else {
      setCart((prev) => [...prev, { key: product.id, productId: product.id, name: product.name, barcode: product.barcode, price: product.salePrice, quantity: 1, discount: 0, stock: product.stock }])
    }
  }

  function addComboToCart(combo: Combo) {
    if (combo.status !== 'activo') { notify('warning', `El combo "${combo.name}" está inactivo.`); return }
    const missing = combo.products.find((name) => !products.some((p) => p.name === name))
    if (missing || combo.products.length === 0) { notify('error', `Combo no disponible: falta el producto "${missing || '—'}".`); return }
    const key = `combo:${combo.id}`
    const existing = cart.find((l) => l.key === key)
    const available = comboAdditionalAvailable(combo, cart)
    if (available < 1) { notify('error', `Stock insuficiente para el combo "${combo.name}".`); return }
    if (existing) {
      setCart((prev) => prev.map((l) => l.key === key ? { ...l, quantity: l.quantity + 1 } : l))
      return
    }
    const normal = comboNormalPrice(combo, products)
    const discount = round2(Math.max(0, normal - combo.price))
    const comboItems = combo.products.map((name) => {
      const p = products.find((x) => x.name === name)!
      return { productId: p.id, name: p.name, quantity: 1 }
    })
    setCart((prev) => [...prev, { key, productId: '', comboId: combo.id, isCombo: true, name: combo.name, barcode: 'COMBO', price: normal, quantity: 1, discount, stock: available, comboItems }])
  }

  function addByScan(value: string) {
    const q = value.trim().toLowerCase()
    if (!q) return
    const product = products.find((p) => p.active && (p.barcode.toLowerCase() === q || p.name.toLowerCase() === q || productTitle(p).toLowerCase() === q))
      || products.find((p) => p.active && (p.name.toLowerCase().includes(q) || productTitle(p).toLowerCase().includes(q) || p.barcode.includes(q)))
    if (!product) { notify('error', `Producto no encontrado: ${value}`); return }
    addProductToCart(product)
    setScan('')
  }

  function updateQty(key: string, delta: number) {
    const line = cart.find((l) => l.key === key)
    if (!line) return
    const next = line.quantity + delta
    if (next <= 0) { setCart((prev) => prev.filter((l) => l.key !== key)); return }
    const max = lineMaxQty(line, cart)
    if (next > max) { notify('error', `Stock insuficiente: ${line.name} (máximo ${max})`); return }
    setCart((prev) => prev.map((l) => l.key === key ? { ...l, quantity: next } : l))
  }

  function setLineQuantity(key: string, qty: number) {
    const line = cart.find((l) => l.key === key)
    if (!line) return
    const q = Math.max(1, Math.floor(qty || 1))
    const max = lineMaxQty(line, cart)
    if (q > max) { notify('error', `Stock insuficiente: ${line.name} (máximo ${max})`); return }
    setCart((prev) => prev.map((l) => l.key === key ? { ...l, quantity: q } : l))
  }

  function removeLine(key: string) { setCart((prev) => prev.filter((l) => l.key !== key)) }

  function finalizeSale(printTicket: boolean) {
    // Bloqueo síncrono contra doble clic / doble Enter / doble Ctrl+P y durante una restauración.
    if (saleCommitRef.current || restoreLockRef.current) return
    if (cart.length === 0) { notify('error', 'Agrega productos al carrito.'); return }
    // Validar stock actual (incluye productos usados dentro de combos) y números finitos.
    const demand = cartDemand(cart)
    for (const [pid, qty] of Object.entries(demand)) {
      const p = products.find((x) => x.id === pid)
      if (!p || !Number.isFinite(qty) || qty <= 0 || p.stock < qty) {
        notify('error', `Stock insuficiente: ${p?.name || 'producto'} (disponible ${p?.stock ?? 0}, requerido ${qty})`)
        return
      }
    }
    if (!Number.isFinite(cartTotal) || cartTotal <= 0) { notify('error', 'El total debe ser un monto válido mayor a 0.'); return }

    let payments: Sale['payments'] = []
    let paymentMethod: Sale['paymentMethod'] = payMethod
    let customerId: string | undefined
    let customerName: string | undefined
    if (payMethod === 'efectivo') {
      if (!Number.isFinite(cashReceivedNum) || cashReceivedNum < cartTotal) {
        notify('error', `El monto recibido (${Number.isFinite(cashReceivedNum) ? mxn(cashReceivedNum) : 'inválido'}) es menor al total (${mxn(cartTotal)}).`)
        return
      }
      payments = [{ method: 'efectivo', amount: cartTotal }]
    } else if (payMethod === 'tarjeta' || payMethod === 'transferencia') {
      payments = [{ method: payMethod, amount: cartTotal, reference: payRef.trim() || undefined }]
    } else if (payMethod === 'por_pagar') {
      const person = persons.find((p) => p.id === selectedPersonId)
      if (!person) { notify('error', 'Selecciona una persona para fiar.'); return }
      customerId = person.id
      customerName = person.name
      payments = [{ method: 'por_pagar', amount: cartTotal }]
    } else {
      const valid = mixedPays.filter((p) => Number(p.amount) > 0)
      if (valid.some((p) => !Number.isFinite(Number(p.amount)) || !isMixedMethod(p.method))) {
        notify('error', 'Revisa los montos del pago mixto: hay un valor inválido.')
        return
      }
      const sum = valid.reduce((s, p) => s + Number(p.amount), 0)
      if (valid.length === 0 || !Number.isFinite(sum) || Math.abs(sum - cartTotal) > 0.01) {
        notify('error', `El pago mixto no coincide con el total (faltante: ${mxn(Number.isFinite(sum) ? cartTotal - sum : cartTotal)}).`)
        return
      }
      payments = valid.map((p) => ({ method: p.method, amount: round2(Number(p.amount)), reference: p.reference?.trim() || undefined }))
      paymentMethod = 'mixto'
    }

    saleCommitRef.current = true
    setFinalizingSale(true)
    const nowDate = new Date()
    const now = nowDate.toTimeString().slice(0, 5)
    const date = todayIso()
    const folio = nextFolio('V', sales.map((s) => s.folio))
    const saleId = makeId('s')
    const activityId = makeId('ac')
    const saleLines: SaleLine[] = cart.map((l) => ({
      productId: l.isCombo ? (l.comboId || l.key) : l.productId,
      name: l.name, barcode: l.barcode, quantity: l.quantity, price: l.price, discount: l.discount,
      total: Math.max(0, round2((l.price - l.discount) * l.quantity)),
      ...(l.isCombo ? { isCombo: true, comboId: l.comboId, regularPrice: l.price, comboItems: l.comboItems } : {}),
    }))
    const sale: Sale = { id: saleId, folio, date, time: now, cashier: 'Admin', items: cartItems, total: round2(cartTotal), paymentMethod, payments, status: 'activa', customerId, customerName, paid: paymentMethod === 'por_pagar' ? false : true, paidAmount: paymentMethod === 'por_pagar' ? 0 : round2(cartTotal), lines: saleLines }
    const nextSales = [sale, ...sales]
    const nextProducts = products.map((p) => {
      if (!demand[p.id]) return p
      const nextStock = Math.max(0, p.stock - demand[p.id])
      // Sin existencias no hay lote que caduque: se limpia la fecha para no arrastrar avisos viejos.
      return nextStock === 0 ? { ...p, stock: 0, expiryDate: undefined } : { ...p, stock: nextStock }
    })
    const methodLabel = paymentMethod === 'mixto' ? 'Mixto' : paymentMethod === 'por_pagar' ? `Por pagar (${customerName})` : paymentMethod.charAt(0).toUpperCase() + paymentMethod.slice(1)
    const activityItem: ActivityItem = { id: activityId, date, time: now, type: 'registro', detail: 'Registro: nueva venta', ref: folio, amount: round2(cartTotal), text: `Venta ${folio} (${methodLabel}) — ${mxn(cartTotal)}` }
    const nextActivity = [activityItem, ...activity]
    // La venta, el stock, el movimiento y el borrador se guardan en UNA sola transacción atómica.
    // Solo cuando IndexedDB confirma la transacción se vacía el carrito y se manda el ticket a la
    // impresora: así un corte de luz no deja una venta cobrada sin registrar ni un ticket impreso
    // de una venta que no se guardó.
    if (draftSaveTimerRef.current != null) {
      window.clearTimeout(draftSaveTimerRef.current)
      draftSaveTimerRef.current = null
    }
    autoBackupDirtyRef.current = true
    const printConfig = effectivePrinter()
    const shouldPrint = printTicket || normalizePrinterSettings(printConfig).autoPrint
    const paidTotal = round2(cartTotal)
    const previousCart = cart
    const previousIndex = selectedCartIndex
    const previousPayMethod = payMethod
    const previousCashReceived = cashReceived
    const previousPayRef = payRef
    const previousPerson = selectedPersonId
    const previousMixedPays = mixedPays
    setSales(nextSales)
    setProducts(nextProducts)
    setActivity(nextActivity)
    setCart([])
    setSelectedCartIndex(null)
    setCashReceived('')
    setPayRef('')
    setSelectedPersonId('')
    setMixedPays(defaultMixedPays())
    setDraftRecoveredAt(null)
    void saveCollectionsAtomic(
      { sales: nextSales, products: nextProducts, activity: nextActivity },
      { posDraft: null },
    ).then(() => {
      setDraftRecoveredAt(null)
      notify('success', `Venta ${folio} registrada por ${mxn(paidTotal)}${shouldPrint ? ' — enviando ticket a impresión…' : '.'}`, 4500)
      if (shouldPrint) void printSaleTicket(sale, {}, printConfig)
      window.setTimeout(() => scanInputRef.current?.focus(), 0)
    }).catch((error) => {
      // La transacción no se confirmó: se restaura el carrito y los datos en pantalla para que
      // el usuario pueda reintentar el cobro sin duplicar la venta.
      setSales(sales)
      setProducts(products)
      setActivity(activity)
      setCart(previousCart)
      setSelectedCartIndex(previousIndex)
      setPayMethod(previousPayMethod)
      setCashReceived(previousCashReceived)
      setPayRef(previousPayRef)
      setSelectedPersonId(previousPerson)
      setMixedPays(previousMixedPays)
      reportStorageError(error)
      notify('error', `No se pudo registrar la venta ${folio}: ${storageErrorMessage(error)}. El carrito se conservó; inténtalo de nuevo.`, 8000)
    }).finally(() => {
      saleCommitRef.current = false
      setFinalizingSale(false)
      for (const resolve of saleCommitWaitersRef.current.splice(0)) resolve()
    })
  }

  /** Espera a que termine una venta que se está guardando (para que la nube o una restauración no la pisen). */
  function waitForSaleCommit(): Promise<void> {
    if (!saleCommitRef.current) return Promise.resolve()
    return new Promise<void>((resolve) => { saleCommitWaitersRef.current.push(resolve) })
  }

  function handleMakeCut() {
    if (cuts.some((c) => c.date === TODAY)) return
    const todayActive = sales.filter((s) => s.date === TODAY && s.status !== 'cancelada')
    const totals = { efectivo: 0, tarjeta: 0, transferencia: 0, por_pagar: 0 }
    for (const s of todayActive) for (const p of s.payments) totals[p.method] += p.amount
    const total = todayActive.reduce((s, x) => s + x.total, 0)
    const folio = nextFolio('CORTE', cuts.map((c) => c.folio))
    const now = new Date().toTimeString().slice(0, 5)
    const cut: CashCut = {
      id: makeId('k'), folio, date: TODAY, time: now,
      openedAt: '08:00', closedAt: now,
      totalSales: total, tickets: todayActive.length, cash: totals.efectivo, card: totals.tarjeta, transfer: totals.transferencia, pending: totals.por_pagar,
      cancelled: sales.filter((s) => s.date === TODAY && s.status === 'cancelada').reduce((s, x) => s + x.total, 0), expectedCash: totals.efectivo, status: 'cerrado',
    }
    setCuts((prev) => [cut, ...prev])
    pushActivity({ id: makeId('ac'), date: TODAY, time: cut.time, type: 'corte', detail: 'Corte', ref: folio, amount: total, text: `Corte ${folio} generado — total ${mxn(total)}` })
    notify('success', `Corte ${folio} generado — total ${mxn(total)}`)
    setActive('caja')
  }

  function requestDeleteCut(id: string) {
    setCutToDeleteId(id)
  }

  function confirmDeleteCut() {
    const cut = cuts.find((c) => c.id === cutToDeleteId)
    if (!cut) { setCutToDeleteId(null); return }
    setCuts((prev) => prev.filter((c) => c.id !== cut.id))
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'corte', detail: 'Corte', ref: cut.folio, amount: cut.totalSales, text: `Corte ${cut.folio} eliminado — total ${mxn(cut.totalSales)}` })
    notify('success', `Corte ${cut.folio} eliminado.`)
    setCutToDeleteId(null)
  }

  function resolveCategory(rawName: string): string | null {
    const name = rawName.trim()
    if (!name) { notify('warning', 'Selecciona o escribe una categoría.'); return null }
    const existing = categories.find((c) => c.toLowerCase() === name.toLowerCase())
    if (existing) return existing
    setCategories((prev) => prev.some((c) => c.toLowerCase() === name.toLowerCase()) ? prev : [...prev, name])
    return name
  }

  function resolveSupplier(rawName: string): string | null {
    const name = rawName.trim()
    if (!name) { notify('warning', 'Selecciona o escribe un proveedor.'); return null }
    if (supplierNameHasBarcode(name)) {
      notify('warning', 'El nombre del proveedor no puede incluir un código de barras. Revisa que el escáner no haya escrito en el campo de proveedor.', 6500)
      return null
    }
    const existing = suppliers.find((s) => s.name.toLowerCase() === name.toLowerCase())
    if (existing) return existing.name
    setSuppliers((prev) => prev.some((s) => s.name.toLowerCase() === name.toLowerCase()) ? prev : [...prev, { id: makeId('sup'), name }])
    return name
  }

  /** Marca opcional: reutiliza la grafía existente y registra la marca nueva en el catálogo. */
  function resolveBrand(rawName: string): string | undefined {
    const name = rawName.trim()
    if (!name) return undefined
    const key = brandKey(name)
    const existing = brandOptions.find((b) => brandKey(b) === key)
    if (existing) return existing
    setBrands((prev) => prev.some((b) => brandKey(b) === key) ? prev : [...prev, name].sort((a, b) => a.localeCompare(b, 'es')))
    return name
  }

  function parseProductPriority(raw: string): number | undefined | null {
    const value = raw.trim()
    if (!value) return undefined
    const num = Number(value)
    if (!Number.isInteger(num) || num < 1 || num > 5) {
      notify('warning', 'La prioridad de compra debe ser un número entero del 1 (urgente) al 5 (mínima).')
      return null
    }
    return num
  }

  function openNewProduct() {
    setEditingProductId(null)
    setProductForm(emptyProductForm())
    setShowProductForm(true)
  }

  function openEditProduct(product: Product) {
    setEditingProductId(product.id)
    setProductForm({
      name: product.name,
      barcode: product.barcode || '',
      category: product.category,
      brand: product.brand || '',
      supplier: product.supplier || '',
      salePrice: String(product.salePrice),
      cost: String(product.cost),
      stock: String(product.stock),
      minStock: String(product.minStock),
      unit: normalizeProductUnit(product.unit),
      priority: product.priority ? String(product.priority) : '',
      purchaseDate: product.purchaseDate || '',
      expiryDate: product.expiryDate || '',
    })
    setActionProductId(null)
    setShowProductForm(true)
  }

  function closeProductForm() {
    setShowProductForm(false)
    setEditingProductId(null)
  }

  /** Avisa en cuanto el código escaneado coincide con un producto ya registrado. */
  function handleProductBarcodeChange(value: string) {
    const before = findProductByBarcode(productForm.barcode, editingProductId)
    const next = findProductByBarcode(value, editingProductId)
    setProductForm((f) => ({ ...f, barcode: value }))
    if (next && next.id !== before?.id) {
      notify('warning', `El código de barras "${value.trim()}" ya está registrado en "${next.name}".`, 5000)
    }
  }

  function handleCreateProduct(e: React.FormEvent): boolean {
    e.preventDefault()
    const name = productForm.name.trim()
    if (!name) { notify('warning', 'Escribe el nombre del producto.'); return false }
    const barcode = productForm.barcode.trim()
    if (products.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) {
      notify('warning', `Ya existe un producto llamado "${name}".`); return false
    }
    const duplicateBarcode = findProductByBarcode(barcode)
    if (duplicateBarcode) {
      notify('warning', `El código de barras "${barcode}" ya está registrado en "${duplicateBarcode.name}".`); return false
    }
    const salePrice = Number(productForm.salePrice)
    if (!Number.isFinite(salePrice) || salePrice < 0) { notify('warning', 'Escribe un precio de venta válido (0 o mayor).'); return false }
    const cost = productForm.cost.trim() === '' ? 0 : Number(productForm.cost)
    if (!Number.isFinite(cost) || cost < 0) { notify('warning', 'El costo debe ser un número válido (0 o mayor).'); return false }
    const stock = productForm.stock.trim() === '' ? 0 : Number(productForm.stock)
    if (!Number.isFinite(stock) || stock < 0) { notify('warning', 'Las existencias deben ser un número válido (0 o mayor).'); return false }
    const minStock = productForm.minStock.trim() === '' ? 0 : Number(productForm.minStock)
    if (!Number.isFinite(minStock) || minStock < 0) { notify('warning', 'El stock mínimo debe ser un número válido (0 o mayor).'); return false }
    const category = resolveCategory(productForm.category)
    if (!category) return false
    const supplier = resolveSupplier(productForm.supplier)
    if (!supplier) return false
    const priority = parseProductPriority(productForm.priority)
    if (priority === null) return false
    const brand = resolveBrand(productForm.brand)
    const id = makeId('p')
    const newProduct: Product = { id, name, barcode, category, brand, supplier, salePrice: round2(salePrice), cost: round2(cost), stock, minStock, unit: normalizeProductUnit(productForm.unit), active: true, priority, createdAt: new Date().toISOString(), purchaseDate: productForm.purchaseDate || undefined, expiryDate: productForm.expiryDate || undefined }
    setProducts((prev) => [newProduct, ...prev])
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: producto', ref: newProduct.barcode || id, amount: 0, text: `Producto registrado: ${productTitle(newProduct)}${newProduct.barcode ? ' (' + newProduct.barcode + ')' : ''}` })
    notify('success', `Producto registrado: ${productTitle(newProduct)}`)
    setProductForm(emptyProductForm())
    return true
  }

  /** Edita información del producto sin tocar proveedor, existencias ni historial. */
  function handleUpdateProduct(e: React.FormEvent): boolean {
    e.preventDefault()
    const prev = editingProductId ? products.find((p) => p.id === editingProductId) : null
    if (!prev) { notify('error', 'No se encontró el producto que intentas editar.'); return false }
    const name = productForm.name.trim()
    if (!name) { notify('warning', 'Escribe el nombre del producto.'); return false }
    if (products.some((p) => p.id !== prev.id && p.name.trim().toLowerCase() === name.toLowerCase())) {
      notify('warning', `Ya existe otro producto llamado "${name}".`); return false
    }
    const barcode = productForm.barcode.trim()
    const duplicateBarcode = findProductByBarcode(barcode, prev.id)
    if (duplicateBarcode) {
      notify('warning', `El código de barras "${barcode}" ya está registrado en "${duplicateBarcode.name}".`); return false
    }
    const salePrice = Number(productForm.salePrice)
    if (!Number.isFinite(salePrice) || salePrice < 0) { notify('warning', 'Escribe un precio de venta válido (0 o mayor).'); return false }
    const cost = productForm.cost.trim() === '' ? 0 : Number(productForm.cost)
    if (!Number.isFinite(cost) || cost < 0) { notify('warning', 'El costo debe ser un número válido (0 o mayor).'); return false }
    const minStock = productForm.minStock.trim() === '' ? 0 : Number(productForm.minStock)
    if (!Number.isFinite(minStock) || minStock < 0) { notify('warning', 'El stock mínimo debe ser un número válido (0 o mayor).'); return false }
    const category = resolveCategory(productForm.category)
    if (!category) return false
    const priority = parseProductPriority(productForm.priority)
    if (priority === null) return false
    const brand = resolveBrand(productForm.brand)
    const updated: Product = {
      ...prev,
      name,
      barcode,
      category,
      brand,
      salePrice: round2(salePrice),
      cost: round2(cost),
      minStock,
      unit: normalizeProductUnit(productForm.unit),
      priority,
      createdAt: prev.createdAt || new Date().toISOString(),
      purchaseDate: productForm.purchaseDate || undefined,
      expiryDate: productForm.expiryDate || undefined,
      // Proveedor, existencias, estado e identificador se conservan intactos.
      supplier: prev.supplier,
      stock: prev.stock,
      active: prev.active,
      id: prev.id,
    }
    setProducts((list) => list.map((p) => p.id === prev.id ? updated : p))
    if (prev.name !== name) {
      setCombos((list) => list.map((c) => c.products.includes(prev.name)
        ? { ...c, products: c.products.map((n) => n === prev.name ? name : n) }
        : c))
    }
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: producto', ref: updated.barcode || updated.id, amount: 0, text: `Producto actualizado: ${prev.name} → ${updated.name}${prev.brand !== updated.brand ? ` · marca ${prev.brand || '—'} → ${updated.brand || '—'}` : ''}${prev.supplier ? ` · proveedor conservado (${prev.supplier})` : ''}` })
    notify('success', `Producto actualizado: ${updated.name}`)
    setShowProductForm(false)
    setEditingProductId(null)
    setProductForm(emptyProductForm())
    return true
  }

  function handleSubmitProduct(e: React.FormEvent): boolean {
    return editingProductId ? handleUpdateProduct(e) : handleCreateProduct(e)
  }

  function openProductActions(p: Product) {
    setActionProductId(p.id)
    setQuickPrice(String(p.salePrice))
    setQuickCost(String(p.cost))
  }

  /** Cambio rápido de precio y costo sin tocar ningún otro campo del producto. */
  function saveQuickPriceCost() {
    const p = products.find((x) => x.id === actionProductId)
    if (!p) return
    const price = Number(quickPrice)
    if (quickPrice.trim() === '' || !Number.isFinite(price) || price < 0) {
      notify('warning', 'Escribe un precio de venta válido (0 o mayor).'); return
    }
    const cost = quickCost.trim() === '' ? 0 : Number(quickCost)
    if (!Number.isFinite(cost) || cost < 0) {
      notify('warning', 'El costo debe ser un número válido (0 o mayor).'); return
    }
    const nextPrice = round2(price)
    const nextCost = round2(cost)
    setProducts((list) => list.map((x) => x.id === p.id ? { ...x, salePrice: nextPrice, cost: nextCost } : x))
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: producto', ref: p.barcode || p.id, amount: 0, text: `Precio/costo actualizado: ${p.name} — precio ${mxn(p.salePrice)} → ${mxn(nextPrice)}, costo ${mxn(p.cost)} → ${mxn(nextCost)}` })
    notify('success', `Precio y costo actualizados: ${p.name}`)
    setActionProductId(null)
  }

  /** Pide la contraseña de administrador antes de ajustar existencias o eliminar un producto. */
  function requestPassword(action: PasswordAction) {
    setPasswordPromptValue('')
    setPasswordPromptError('')
    setPasswordPrompt(action)
  }

  function closePasswordPrompt() {
    setPasswordPrompt(null)
    setPasswordPromptValue('')
    setPasswordPromptError('')
  }

  function confirmPasswordPrompt() {
    const action = passwordPrompt
    if (!action) return
    if (passwordPromptValue.trim() !== normalizeAdminPassword(adminPassword)) {
      setPasswordPromptError('Contraseña incorrecta. Inténtalo de nuevo.')
      setPasswordPromptValue('')
      return
    }
    closePasswordPrompt()
    if (action.kind === 'stock') {
      const product = products.find((x) => x.id === action.productId)
      if (!product) return
      setAdjustProductId(product.id)
      setAdjustMode(action.mode)
      setAdjustQty('')
      setAdjustReason(action.mode === 'entrada' ? 'Compra / entrada de producto' : '')
      setAdjustType('aumentar')
    } else {
      setProductToDeleteId(action.productId)
    }
  }

  function confirmDeleteProduct() {
    const p = products.find((x) => x.id === productToDeleteId)
    if (!p) { setProductToDeleteId(null); return }
    const title = productTitle(p)
    setProducts((prev) => prev.filter((x) => x.id !== p.id))
    // Los combos guardan productos por nombre; se quita el producto eliminado del combo.
    setCombos((prev) => prev.map((c) => c.products.includes(p.name)
      ? { ...c, products: c.products.filter((name) => name !== p.name) }
      : c))
    setCart((prev) => prev.filter((line) => line.productId !== p.id && !(line.isCombo && line.comboItems?.some((item) => item.productId === p.id))))
    setPurchaseForm((f) => ({
      ...f,
      lines: f.lines.map((line) => line.productId === p.id ? { ...line, productId: '', lookup: '' } : line),
    }))
    pushActivity({
      id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro',
      detail: 'Registro: producto', ref: p.barcode || p.id, amount: 0,
      text: `Producto eliminado: ${title}${p.barcode ? ' (' + p.barcode + ')' : ''} · proveedor ${p.supplier || '—'} · stock ${p.stock}`,
    })
    notify('success', `Producto eliminado: ${title}`)
    setProductToDeleteId(null)
  }

  function saveAdminPassword() {
    const current = passwordCurrent.trim()
    if (current !== normalizeAdminPassword(adminPassword)) {
      notify('warning', 'La contraseña actual no es correcta.'); return
    }
    const next = passwordNew.trim()
    if (!isValidAdminPassword(next)) {
      notify('warning', `La nueva contraseña debe tener al menos ${MIN_ADMIN_PASSWORD_LENGTH} caracteres.`); return
    }
    if (next !== passwordConfirm.trim()) {
      notify('warning', 'La confirmación no coincide con la nueva contraseña.'); return
    }
    if (next === normalizeAdminPassword(adminPassword)) {
      notify('info', 'La contraseña no cambió.'); setPasswordCurrent(''); setPasswordNew(''); setPasswordConfirm(''); return
    }
    setAdminPassword(next)
    setPasswordCurrent('')
    setPasswordNew('')
    setPasswordConfirm('')
    notify('success', 'Contraseña de administrador actualizada.')
  }

  function cancelSale(saleId: string) {
    const reason = cancelReason.trim()
    if (!reason) return
    const sale = sales.find((s) => s.id === saleId)
    if (!sale || sale.status === 'cancelada') return
    setSales((prev) => prev.map((s) => s.id === saleId ? { ...s, status: 'cancelada', cancelReason: reason, cancelNote: cancelNote.trim() || undefined } : s))
    // regresar stock por defecto (los combos devuelven sus componentes)
    if (sale.lines && sale.lines.length > 0) {
      const restore: Record<string, number> = {}
      for (const line of sale.lines) {
        if (line.isCombo && line.comboItems && line.comboItems.length > 0) {
          for (const item of line.comboItems) restore[item.productId] = (restore[item.productId] || 0) + item.quantity * line.quantity
        } else if (line.productId) {
          restore[line.productId] = (restore[line.productId] || 0) + line.quantity
        }
      }
      setProducts((prev) => prev.map((p) => restore[p.id] ? { ...p, stock: p.stock + restore[p.id] } : p))
    }
    const now = new Date().toTimeString().slice(0, 5)
    pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: cancelación', ref: sale.folio, amount: sale.total, text: `Venta ${sale.folio} cancelada — ${reason}${cancelNote.trim() ? ` (${cancelNote.trim()})` : ''}` })
    setShowCancelFor(null)
    setCancelReason('')
    setCancelNote('')
    setSelectedSaleId(saleId)
    notify('warning', `Venta ${sale.folio} cancelada — ${reason}`)
  }

  function markSaleChanged(saleId: string, note: string) {
    const sale = sales.find((s) => s.id === saleId)
    if (!sale || sale.status === 'cancelada') return
    setSales((prev) => prev.map((s) => s.id === saleId ? { ...s, status: 'con_cambio', cancelNote: note } : s))
    const now = new Date().toTimeString().slice(0, 5)
    pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: cambio', ref: sale.folio, amount: sale.total, text: `Cambio registrado en ${sale.folio} — ${note}` })
    notify('info', `Cambio registrado en ${sale.folio}`)
  }

  function applyStockAdjust() {
    if (!adjustProductId) return
    const qty = Number(adjustQty)
    if (!Number.isFinite(qty) || (adjustType === 'conteo' ? qty < 0 : qty <= 0)) {
      notify('warning', adjustType === 'conteo' ? 'Escribe una cantidad válida (0 o mayor).' : 'Escribe una cantidad válida mayor a 0.'); return
    }
    const reason = adjustReason.trim()
    if (!reason) { notify('warning', 'Escribe el motivo del ajuste.'); return }
    const p = products.find((x) => x.id === adjustProductId)
    if (!p) return
    let nextStock = p.stock
    if (adjustType === 'aumentar') nextStock = p.stock + qty
    if (adjustType === 'disminuir') nextStock = p.stock - qty
    if (adjustType === 'conteo') nextStock = qty
    if (nextStock < 0) { notify('error', 'No se permite stock negativo.'); return }
    setProducts((prev) => prev.map((x) => x.id === adjustProductId ? { ...x, stock: nextStock, ...(nextStock === 0 ? { expiryDate: undefined } : {}) } : x))
    const now = new Date().toTimeString().slice(0, 5)
    const delta = nextStock - p.stock
    pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: ajuste inventario', ref: `AJ-${p.barcode || p.id}`, amount: 0, text: `Ajuste ${p.name}: ${delta >= 0 ? '+' : ''}${delta} (stock ${p.stock} -> ${nextStock}) - ${reason}` })
    notify('success', `Stock ajustado: ${p.name} (${p.stock} → ${nextStock})`)
    setAdjustProductId(null); setAdjustQty(''); setAdjustReason(''); setAdjustType('aumentar')
  }

  function updatePurchaseProduct(idx: number, lookup: string) {
    const q = lookup.trim().toLowerCase()
    const found = q ? (
      products.find((p) => p.barcode.toLowerCase() === q || p.name.toLowerCase() === q || productTitle(p).toLowerCase() === q)
      || products.find((p) => productTitle(p).toLowerCase().includes(q) || p.name.toLowerCase().includes(q) || p.barcode.toLowerCase().includes(q))
    ) : undefined
    const lines = [...purchaseForm.lines]
    lines[idx] = found ? { ...lines[idx], lookup, productId: found.id, unitCost: found.cost } : { ...lines[idx], lookup, productId: '' }
    setPurchaseForm({ ...purchaseForm, lines })
  }

  function resetPurchaseForm() {
    const first = products[0]
    setPurchaseForm({ supplier: '', date: TODAY, status: 'recibida', lines: [{ productId: first?.id || '', lookup: first ? productTitle(first) : '', quantity: 1, unitCost: first?.cost || 0, expiryDate: '' }] })
    setPurchaseNewProductOpen(false)
    setPurchaseNewProduct(emptyPurchaseNewProduct())
  }

  /** Abre "Nueva compra" con un producto de la lista de planificación ya cargado. */
  function openPurchaseForProduct(p: Product) {
    setActive('productos')
    setInvTab('compras')
    setPurchaseForm({
      supplier: p.supplier || '',
      date: TODAY,
      status: 'recibida',
      lines: [{
        productId: p.id,
        lookup: productTitle(p),
        quantity: Math.max(1, Math.ceil(p.minStock - p.stock)),
        unitCost: p.cost,
        expiryDate: '',
      }],
    })
    setPurchaseNewProductOpen(false)
    setPurchaseNewProduct(emptyPurchaseNewProduct())
    setShowPurchaseForm(true)
  }

  function closePurchaseForm() {
    resetPurchaseForm()
    setShowPurchaseForm(false)
  }

  /** Avisa al instante si el código escaneado al crear un producto desde compras ya existe. */
  function handlePurchaseNewBarcodeChange(value: string) {
    const before = findProductByBarcode(purchaseNewProduct.barcode)
    const next = findProductByBarcode(value)
    setPurchaseNewProduct((prev) => ({ ...prev, barcode: value }))
    if (next && next.id !== before?.id) {
      notify('warning', `El código de barras "${value.trim()}" ya está registrado en "${next.name}".`, 5000)
    }
  }

  function addNewProductToPurchase() {
    const name = purchaseNewProduct.name.trim()
    if (!name) { notify('warning', 'Escribe el nombre del nuevo producto.'); return }
    const rawCategory = purchaseNewProduct.category.trim()
    if (!rawCategory) { notify('warning', 'Selecciona o escribe una categoría para el nuevo producto.'); return }
    const salePrice = Number(purchaseNewProduct.salePrice)
    if (!Number.isFinite(salePrice) || salePrice <= 0) { notify('warning', 'Escribe un precio de venta mayor a 0.'); return }
    const cost = Number(purchaseNewProduct.cost || 0)
    if (!Number.isFinite(cost) || cost < 0) { notify('warning', 'El costo no puede ser negativo.'); return }
    const minStock = purchaseNewProduct.minStock.trim() === '' ? 0 : Number(purchaseNewProduct.minStock)
    if (!Number.isFinite(minStock) || minStock < 0) { notify('warning', 'El stock mínimo debe ser un número válido (0 o mayor).'); return }
    const rawSupplier = (purchaseNewProduct.supplier || purchaseForm.supplier).trim()
    if (!rawSupplier) { notify('warning', 'Selecciona o escribe un proveedor para la compra o para el nuevo producto.'); return }
    if (products.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) { notify('warning', `Ya existe un producto llamado "${name}".`); return }
    const newBarcode = purchaseNewProduct.barcode.trim()
    const duplicateBarcode = findProductByBarcode(newBarcode)
    if (duplicateBarcode) {
      notify('warning', `El código de barras "${newBarcode}" ya está registrado en "${duplicateBarcode.name}".`); return
    }
    const category = resolveCategory(rawCategory)
    if (!category) return
    const supplierName = resolveSupplier(rawSupplier)
    if (!supplierName) return
    const brand = resolveBrand(purchaseNewProduct.brand)
    const id = makeId('p')
    const newProduct: Product = {
      id, name, barcode: newBarcode, category, brand,
      supplier: supplierName, salePrice: round2(salePrice), cost: round2(cost), stock: 0,
      minStock, unit: normalizeProductUnit(purchaseNewProduct.unit), active: true,
      createdAt: new Date().toISOString(),
    }
    setProducts((prev) => [newProduct, ...prev])
    setPurchaseForm((prev) => ({
      ...prev,
      supplier: prev.supplier || supplierName,
      lines: [...prev.lines, { productId: id, lookup: productTitle(newProduct), quantity: 1, unitCost: cost, expiryDate: '' }],
    }))
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: producto', ref: newProduct.barcode || id, amount: 0, text: `Producto registrado desde compra: ${productTitle(newProduct)}${newProduct.barcode ? ` (${newProduct.barcode})` : ''}` })
    setPurchaseNewProduct({ ...emptyPurchaseNewProduct(), supplier: supplierName })
    setPurchaseNewProductOpen(false)
    notify('success', `Producto "${name}" creado y agregado a la lista de compra.`)
  }

  function addReceivedLinesToStock(lines: Purchase['lines'], purchaseDate?: string) {
    // Agrupa por producto: si una compra trae el mismo producto en varias líneas, se suma todo el stock.
    const addQty: Record<string, number> = {}
    const nextCost: Record<string, number> = {}
    const nextExpiry: Record<string, string> = {}
    for (const line of lines) {
      if (!line.productId || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unitCost) || line.unitCost < 0) continue
      addQty[line.productId] = (addQty[line.productId] || 0) + line.quantity
      nextCost[line.productId] = line.unitCost
      const expiry = (line.expiryDate || '').trim()
      if (expiry && isValidDateOnly(expiry)) {
        // Si el mismo producto llega en varios lotes, se vigila la caducidad más próxima.
        nextExpiry[line.productId] = !nextExpiry[line.productId] || expiry < nextExpiry[line.productId] ? expiry : nextExpiry[line.productId]
      }
    }
    if (Object.keys(addQty).length === 0) return
    setProducts((prev) => prev.map((p) => addQty[p.id]
      ? {
        ...p,
        stock: p.stock + addQty[p.id],
        cost: nextCost[p.id] !== undefined ? nextCost[p.id] : p.cost,
        purchaseDate: purchaseDate && isValidDateOnly(purchaseDate) ? purchaseDate : p.purchaseDate,
        // Si no había existencias, la caducidad anterior ya no aplica; se usa la del nuevo lote.
        expiryDate: p.stock <= 0 ? nextExpiry[p.id] : (nextExpiry[p.id] && p.expiryDate ? (nextExpiry[p.id] < p.expiryDate ? nextExpiry[p.id] : p.expiryDate) : nextExpiry[p.id] || p.expiryDate),
      }
      : p))
  }

  function submitPurchase(status: 'recibida' | 'borrador') {
    if (!purchaseForm.supplier.trim()) { notify('warning', 'Selecciona o escribe un proveedor para la compra.'); return }
    if (!isValidDateOnly(purchaseForm.date)) { notify('warning', 'Escribe una fecha de recepción válida.'); return }
    const lines: Purchase['lines'] = []
    for (const l of purchaseForm.lines) {
      if (!l.productId && !l.lookup.trim()) continue
      const pr = products.find((x) => x.id === l.productId)
      if (!pr) { notify('warning', `Selecciona un producto válido en la compra (${l.lookup.trim() || 'línea sin producto'}).`); return }
      const quantity = Number(l.quantity)
      if (!Number.isFinite(quantity) || quantity <= 0) { notify('warning', `Cantidad inválida para ${productTitle(pr)}: debe ser mayor a 0.`); return }
      const unitCost = Number(l.unitCost)
      if (!Number.isFinite(unitCost) || unitCost < 0) { notify('warning', `Costo inválido para ${productTitle(pr)}: no puede ser negativo.`); return }
      const expiryDate = l.expiryDate.trim()
      if (expiryDate && !isValidDateOnly(expiryDate)) { notify('warning', `Fecha de caducidad inválida para ${productTitle(pr)}: usa una fecha válida (AAAA-MM-DD).`); return }
      lines.push({ productId: pr.id, productName: pr.name, barcode: pr.barcode, quantity, unitCost: round2(unitCost), expiryDate: expiryDate || undefined })
    }
    if (lines.length === 0) { notify('warning', 'Agrega al menos un producto a la compra.'); return }
    const supplierName = resolveSupplier(purchaseForm.supplier)
    if (!supplierName) return
    const total = round2(lines.reduce((s2, l) => s2 + l.quantity * l.unitCost, 0))
    const folio = nextFolio('COMP', purchases.map((pu) => pu.folio))
    const now = new Date().toTimeString().slice(0, 5)
    const purchase: Purchase = { id: makeId('c'), folio, supplier: supplierName, date: `${purchaseForm.date} ${now}`, status, lines, total }
    setPurchases((prev) => [purchase, ...prev])
    if (status === 'recibida') {
      addReceivedLinesToStock(lines, purchaseForm.date)
      pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: compra', ref: folio, amount: total, text: `Compra ${folio} recibida (${purchase.supplier}) - ${mxn(total)}` })
    } else {
      pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: compra', ref: folio, amount: total, text: `Compra ${folio} guardada como borrador (${purchase.supplier})` })
    }
    resetPurchaseForm()
    setShowPurchaseForm(false)
    setInvTab('compras')
    setPurchaseTab(status === 'borrador' ? 'borradores' : 'listado')
    notify(status === 'recibida' ? 'success' : 'info', status === 'recibida' ? `Compra ${folio} recibida — ${mxn(total)} (${purchase.supplier})` : `Compra ${folio} guardada como borrador`)
  }

  function receiveDraft(id: string) {
    const pu = purchases.find((x) => x.id === id)
    if (!pu || pu.status !== 'borrador') return
    setPurchases((prev) => prev.map((x) => x.id === id ? { ...x, status: 'recibida' } : x))
    addReceivedLinesToStock(pu.lines, pu.date.slice(0, 10))
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: compra', ref: pu.folio, amount: pu.total, text: `Compra ${pu.folio} recibida (${pu.supplier}) - ${mxn(pu.total)}` })
    notify('success', `Compra ${pu.folio} recibida — ${mxn(pu.total)}`)
  }

  function purchaseDemand(lines: Purchase['lines']): Record<string, number> {
    const demand: Record<string, number> = {}
    for (const line of lines) {
      if (!line.productId || !Number.isFinite(line.quantity) || line.quantity <= 0) continue
      demand[line.productId] = (demand[line.productId] || 0) + line.quantity
    }
    return demand
  }

  /** Compras recibidas cuyo stock ya se vendió no se pueden eliminar (nunca dejar stock negativo). */
  function purchaseDeleteBlockers(purchase: Purchase): string[] {
    if (purchase.status !== 'recibida') return []
    const demand = purchaseDemand(purchase.lines)
    const blockers: string[] = []
    for (const [productId, qty] of Object.entries(demand)) {
      const product = products.find((p) => p.id === productId)
      if (!product) continue
      if (product.stock < qty) blockers.push(`${productTitle(product)} (stock actual ${product.stock}, se necesitan ${qty})`)
    }
    return blockers
  }

  function confirmDeletePurchase() {
    const pu = purchases.find((x) => x.id === purchaseToDeleteId)
    if (!pu) { setPurchaseToDeleteId(null); return }
    let reversedStock = false
    if (pu.status === 'recibida') {
      const blockers = purchaseDeleteBlockers(pu)
      if (blockers.length > 0) {
        notify('error', `No se puede eliminar ${pu.folio}: ${blockers.join('; ')}.`, 7000)
        return
      }
      const demand = purchaseDemand(pu.lines)
      setProducts((prev) => prev.map((p) => {
        if (!demand[p.id]) return p
        const nextStock = Math.max(0, Math.round((p.stock - demand[p.id]) * 1000) / 1000)
        return nextStock === 0 ? { ...p, stock: 0, expiryDate: undefined } : { ...p, stock: nextStock }
      }))
      reversedStock = true
    }
    setPurchases((prev) => prev.filter((x) => x.id !== pu.id))
    pushActivity({
      id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: compra',
      ref: pu.folio, amount: pu.total,
      text: `Compra ${pu.folio} eliminada (${pu.supplier}) — ${mxn(pu.total)}${reversedStock ? ' · existencias revertidas' : ''}`,
    })
    notify('success', `Compra ${pu.folio} eliminada${reversedStock ? ' y existencias revertidas' : ''}.`)
    setPurchaseToDeleteId(null)
  }

  function applySnapshot(snapshot: DatabaseSnapshot, legacyPrinterFallback = false, options?: { keepUnsavedPrinter?: boolean }) {
    setProducts([...snapshot.products].sort((a, b) => a.name.localeCompare(b.name, 'es') || byIdDesc(a.id, b.id)))
    setSales([...snapshot.sales].sort(byDateTimeDesc))
    setPurchases([...snapshot.purchases].sort((a, b) => b.date.localeCompare(a.date) || byIdDesc(a.id, b.id)))
    setCuts([...snapshot.cuts].sort(byDateTimeDesc))
    setActivity([...snapshot.activity].sort(byDateTimeDesc))
    setCategories(snapshot.categories)
    setBrands(snapshot.brands || [])
    setSuppliers([...snapshot.suppliers].sort((a, b) => a.name.localeCompare(b.name, 'es') || byIdDesc(a.id, b.id)).map((s) => ({ id: s.id, name: s.name, visitDays: s.visitDays })))
    setPersons([...snapshot.persons].sort((a, b) => a.name.localeCompare(b.name, 'es') || byIdDesc(a.id, b.id)))
    setCombos(snapshot.combos.map((c) => ({ ...c, products: Array.isArray(c.products) ? c.products : [], status: c.status === 'inactivo' ? 'inactivo' : 'activo' })))
    const storedPrinter = withoutPrinterDevice(normalizePrinterSettings(
      snapshot.meta.printer
        ? snapshot.meta.printer
        : legacyPrinterFallback ? loadLegacyPrinterSettings() : DEFAULT_PRINTER,
    ))
    const device = printerDeviceNameRef.current
    const draft = printerDraftRef.current
    // Si el usuario está editando la configuración de impresión/ticket sin guardar y llega
    // un cambio de otro dispositivo, no se pisan sus ajustes en pantalla.
    const draftDevice = desktopApi ? (draft.deviceName || '') : ''
    const draftDirty = printerSettingsKey(withoutPrinterDevice(draft)) !== printerSettingsKey(printerRef.current)
      || (desktopApi && draftDevice !== device)
    setPrinter(storedPrinter)
    if (options?.keepUnsavedPrinter && draftDirty) {
      setPrinterDraft({ ...draft, ...(desktopApi ? { deviceName: draftDevice } : {}) })
    } else {
      setPrinterDraft({ ...storedPrinter, ...(device ? { deviceName: device } : {}) })
    }
    setIvaCustomMode(false)
    setCustomTemplates(snapshot.meta.ticketTemplates)
    setAdminPassword(normalizeAdminPassword(snapshot.meta.adminPassword))
  }

  // Base de datos de producción (IndexedDB): carga inicial y guardado automático.
  // Los efectos de guardado solo corren después de hidratar para no sobrescribir datos existentes.
  useEffect(() => {
    let cancelled = false
    setHydrateError('')
    Promise.all([loadDatabase(), loadCloudState(), loadLocalPrinterDeviceName()]).then(([snapshot, cloud, localDevice]) => {
      if (cancelled) return
      printerDeviceNameRef.current = localDevice || ''
      setPrinterDeviceName(localDevice || '')
      applySnapshot(snapshot, true)
      cloudRef.current = {
        config: cloud.config,
        base: cloud.config ? cloud.base : null,
        revision: cloud.config ? cloud.revision : 0,
      }
      setCloudConfig(cloud.config)
      setCloudStatus(cloud.config ? { state: 'syncing', message: '', lastSyncedAt: null } : { state: 'local', message: '', lastSyncedAt: null })
      if (snapshot.meta.autoBackupAt) setLastAutoBackupAt(snapshot.meta.autoBackupAt)
      if (snapshot.meta.posDraft && snapshot.meta.posDraft.cart.length > 0) {
        setPendingDraft(snapshot.meta.posDraft)
      }
      setDraftChecked(true)
      setHydrated(true)
      void refreshAutoBackupInfo()
      if (getDesktopApi()) void refreshPrinters(false)
    }).catch((error) => {
      if (!cancelled) setHydrateError(storageErrorMessage(error))
    })
    return () => { cancelled = true }
  }, [hydrateAttempt])

  const reportStorageError = (e: unknown) => setStorageError(storageErrorMessage(e))

  useEffect(() => {
    if (!hydrated) return
    saveCollection('products', products).catch(reportStorageError)
  }, [hydrated, products, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('sales', sales).catch(reportStorageError)
  }, [hydrated, sales, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('purchases', purchases).catch(reportStorageError)
  }, [hydrated, purchases, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('cuts', cuts).catch(reportStorageError)
  }, [hydrated, cuts, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('activity', activity).catch(reportStorageError)
  }, [hydrated, activity, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('persons', persons).catch(reportStorageError)
  }, [hydrated, persons, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('combos', combos).catch(reportStorageError)
  }, [hydrated, combos, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('suppliers', suppliers).catch(reportStorageError)
  }, [hydrated, suppliers, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('categories', categories).catch(reportStorageError)
  }, [hydrated, categories, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveCollection('brands', brands).catch(reportStorageError)
  }, [hydrated, brands, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    // La impresora física concreta es preferencia local del equipo; la nube solo recibe la configuración general.
    saveMetaValue('printer', withoutPrinterDevice(printer)).catch(reportStorageError)
  }, [hydrated, printer, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveMetaValue('ticketTemplates', customTemplates).catch(reportStorageError)
  }, [hydrated, customTemplates, persistRetry])
  useEffect(() => {
    if (!hydrated) return
    saveMetaValue('adminPassword', adminPassword).catch(reportStorageError)
  }, [hydrated, adminPassword, persistRetry])

  // Fecha local reactiva (cambio de día con la app abierta).
  useEffect(() => {
    let lastToday = TODAY
    const refreshToday = () => {
      const next = todayIso()
      if (next === lastToday) return
      const previous = lastToday
      lastToday = next
      setTODAY(next)
      setSalesDate((d) => (d === previous ? next : d))
      setRangeEnd((d) => (d === previous ? next : d))
      setReportEnd((d) => (d === previous ? next : d))
    }
    const timer = window.setInterval(refreshToday, 30000)
    window.addEventListener('focus', refreshToday)
    document.addEventListener('visibilitychange', refreshToday)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshToday)
      document.removeEventListener('visibilitychange', refreshToday)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Respaldo automático: se guarda solo, sin internet, cada vez que cambian los datos.
  useEffect(() => {
    if (!hydrated) return
    autoBackupDirtyRef.current = true
    scheduleAutoBackup(700)
  }, [hydrated, products, sales, purchases, cuts, activity, persons, combos, suppliers, categories, brands, printer, customTemplates, adminPassword])

  // Último intento de respaldo al cerrar la ventana de Windows (si hubo cambios pendientes).
  useEffect(() => {
    if (!desktopApi) return
    const flush = () => {
      if (!autoBackupDirtyRef.current || autoBackupRunningRef.current) return
      autoBackupDirtyRef.current = false
      try {
        void desktopApi.saveAutoBackup(JSON.stringify(buildCurrentBackup())).catch(() => undefined)
      } catch { /* el respaldo periódico ya guardó una versión previa */ }
    }
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('beforeunload', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('beforeunload', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      if (autoBackupTimerRef.current != null) {
        window.clearTimeout(autoBackupTimerRef.current)
        autoBackupTimerRef.current = null
      }
    }
  }, [desktopApi])

  // Borrador de la venta en curso: si se corta la luz, al volver a abrir se ofrece recuperarla.
  useEffect(() => {
    if (!hydrated || !draftChecked || pendingDraft) return
    if (draftSaveTimerRef.current != null) {
      window.clearTimeout(draftSaveTimerRef.current)
      draftSaveTimerRef.current = null
    }
    // Mientras se confirma una venta, la transacción atómica es dueña del borrador:
    // no se borra antes de tiempo para que un corte de luz no pierda el carrito.
    if (saleCommitRef.current) return
    if (cart.length === 0) {
      void savePosDraft(null).catch(reportStorageError)
      return
    }
    const draft = draftFromState()
    if (!draft) return
    draftSaveTimerRef.current = window.setTimeout(() => {
      draftSaveTimerRef.current = null
      if (saleCommitRef.current) return
      void savePosDraft(draft).catch(reportStorageError)
    }, 300)
    return () => {
      if (draftSaveTimerRef.current != null) {
        window.clearTimeout(draftSaveTimerRef.current)
        draftSaveTimerRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, draftChecked, pendingDraft, cart, payMethod, cashReceived, payRef, selectedPersonId, mixedPays])

  // Lista de impresoras instaladas en Windows al entrar a Configuración.
  useEffect(() => {
    if (active !== 'configuracion' || !desktopApi) return
    void refreshPrinters(false)
  }, [active])

  /* ------------------------- Base de datos compartida (multidispositivo) ------------------------- */

  function buildLocalPayload(): CloudPayload {
    const s = stateRef.current
    return createCloudPayload(
      {
        products: s.products,
        sales: s.sales,
        purchases: s.purchases,
        cuts: s.cuts,
        activity: s.activity,
        persons: s.persons,
        combos: s.combos,
        suppliers: s.suppliers,
        categories: s.categories,
        brands: s.brands,
      },
      { printer: withoutPrinterDevice(normalizePrinterSettings(s.printer)), ticketTemplates: s.customTemplates, adminPassword: s.adminPassword },
    )
  }

  function applyCloudPayload(payload: CloudPayload) {
    applySnapshot({
      ...payload.data,
      meta: {
        printer: payload.meta.printer,
        ticketTemplates: payload.meta.ticketTemplates,
        adminPassword: payload.meta.adminPassword,
        initializedAt: null,
      },
    }, false, { keepUnsavedPrinter: true })
  }

  async function persistCloudBase(base: CloudPayload | null, revision: number) {
    try {
      await saveCloudBase(base, revision)
    } catch (error) {
      setStorageError(storageErrorMessage(error))
    }
  }

  async function performCloudSync(): Promise<boolean> {
    const cfg = cloudRef.current.config
    if (!cfg) return true
    const epoch = cloudEpochRef.current
    const isStale = () => cloudEpochRef.current !== epoch || restoreLockRef.current
    if (isStale()) return true
    const pulled = await cloudPull(cfg)
    if (cloudRef.current.config !== cfg || isStale()) return true

    const finishSynced = async (base: CloudPayload | null, revision: number, persist = true) => {
      if (cloudRef.current.config !== cfg || isStale()) return
      cloudRef.current = { config: cfg, base, revision }
      if (base && persist) await persistCloudBase(base, revision)
      if (cloudRef.current.config !== cfg || isStale()) return
      setCloudStatus({ state: 'synced', message: '', lastSyncedAt: new Date().toISOString() })
    }

    // Restauración explícita: la copia restaurada reemplaza la nube (conservando lo capturado después).
    const forced = forceCloudOverwriteRef.current
    if (forced && sameCloudConfig(forced.config, cfg)) {
      let target = mergeCloudPayloads(forced.base, buildLocalPayload(), forced.base)
      let revision = pulled.revision
      let pushed = await cloudPush(cfg, target, revision)
      let attempts = 0
      while (!pushed.ok && attempts < 5) {
        attempts += 1
        revision = pushed.revision
        target = mergeCloudPayloads(forced.base, buildLocalPayload(), forced.base)
        pushed = await cloudPush(cfg, target, revision)
      }
      if (!pushed.ok) throw new Error('No se pudo subir el respaldo restaurado a la nube. Se reintentará automáticamente.')
      if (isStale()) return true
      const latestLocal = buildLocalPayload()
      const nextLocal = mergeCloudPayloads(forced.base, latestLocal, target)
      forceCloudOverwriteRef.current = null
      await finishSynced(target, pushed.revision)
      if (cloudRef.current.config !== cfg || isStale()) return true
      if (!payloadsEqual(latestLocal, nextLocal)) {
        applyCloudPayload(nextLocal)
        syncAgainRef.current = true
      }
      return true
    }
    if (forced) forceCloudOverwriteRef.current = null

    const storedBase = cloudRef.current.base
    const storedRevision = cloudRef.current.revision

    // El espacio desapareció de la nube: se vuelve a crear con los datos locales para no perder nada.
    if (pulled.roomMissing) {
      const local = buildLocalPayload()
      let target = local
      let revision = pulled.revision
      let lastRemote = emptyCloudPayload()
      let pushed = await cloudPush(cfg, target, revision)
      let attempts = 0
      while (!pushed.ok && attempts < 4) {
        attempts += 1
        target = mergeCloudPayloads(lastRemote, target, pushed.payload)
        lastRemote = pushed.payload
        revision = pushed.revision
        pushed = await cloudPush(cfg, target, revision)
      }
      if (!pushed.ok) throw new Error('No se pudo volver a crear el espacio en la nube. Se reintentará automáticamente.')
      if (isStale()) return true
      const localNow = buildLocalPayload()
      const nextLocal = payloadsEqual(local, localNow) ? target : mergeCloudPayloads(local, localNow, target)
      await finishSynced(target, pushed.revision)
      if (cloudRef.current.config !== cfg || isStale()) return true
      if (!payloadsEqual(localNow, nextLocal)) { applyCloudPayload(nextLocal); syncAgainRef.current = true }
      return true
    }

    const remote = pulled.payload
    const revision = pulled.revision
    const local = buildLocalPayload()

    // Sin base local (dispositivo nuevo o conexión recuperada):
    // - Si la nube no tiene datos de negocio, se publica lo local (aunque solo sea configuración).
    // - Si la nube ya tiene datos y este equipo no, la nube manda para conectar el dispositivo.
    // - Si ambos tienen datos distintos, se combinan sin borrar nada.
    if (!storedBase) {
      const localHasData = payloadHasUserData(local)
      const remoteHasData = payloadHasUserData(remote)
      if (!remoteHasData) {
        if (payloadsEqual(local, remote)) {
          await finishSynced(remote, revision)
          return true
        }
        const pushed = await cloudPush(cfg, local, revision)
        if (!pushed.ok) throw new Error('La nube cambió mientras se conectaba. Se reintentará automáticamente.')
        await finishSynced(local, pushed.revision)
        return true
      }
      if (!localHasData || payloadsEqual(local, remote)) {
        if (!payloadsEqual(local, remote)) {
          // Si el usuario registró algo mientras se consultaba la nube, no se pisa: se reintenta.
          if (saleCommitRef.current || !payloadsEqual(buildLocalPayload(), local)) { syncAgainRef.current = true; return true }
          applyCloudPayload(remote)
        }
        await finishSynced(remote, revision)
        return true
      }
      // Hay datos distintos en este dispositivo y en la nube: se combinan sin borrar nada.
      let target = mergeCloudPayloads(emptyCloudPayload(), local, remote)
      let baseRemote = remote
      let baseRevision = revision
      let pushed = await cloudPush(cfg, target, baseRevision)
      let attempts = 0
      while (!pushed.ok && attempts < 5) {
        attempts += 1
        target = mergeCloudPayloads(baseRemote, target, pushed.payload)
        baseRemote = pushed.payload
        baseRevision = pushed.revision
        pushed = await cloudPush(cfg, target, baseRevision)
      }
      if (!pushed.ok) throw new Error('No se pudieron combinar los datos con la nube. Se reintentará automáticamente.')
      const latestLocal = buildLocalPayload()
      const nextLocal = payloadsEqual(local, latestLocal) ? target : mergeCloudPayloads(local, latestLocal, target)
      await finishSynced(target, pushed.revision)
      if (cloudRef.current.config !== cfg || isStale()) return true
      if (!payloadsEqual(latestLocal, nextLocal)) { applyCloudPayload(nextLocal); syncAgainRef.current = true }
      return true
    }

    const localChanged = !payloadsEqual(storedBase, local)
    const remoteChanged = revision !== storedRevision

    if (!localChanged && !remoteChanged) {
      await finishSynced(storedBase, storedRevision, false)
      return true
    }

    if (!localChanged && remoteChanged) {
      if (!payloadsEqual(local, remote)) {
        // Si el usuario registró algo mientras se descargaba la nube, no se pisa: se reintenta.
        if (saleCommitRef.current || !payloadsEqual(buildLocalPayload(), local)) { syncAgainRef.current = true; return true }
        applyCloudPayload(remote)
        notify('info', 'Se recibieron cambios de otro dispositivo.')
      }
      await finishSynced(remote, revision)
      return true
    }

    // Hay cambios locales: se combinan con la nube si también cambió y se suben con bloqueo optimista.
    let target = remoteChanged ? mergeCloudPayloads(storedBase, local, remote) : local
    let baseRemote = remote
    let baseRevision = revision
    let pushed = await cloudPush(cfg, target, baseRevision)
    let attempts = 0
    while (!pushed.ok && attempts < 5) {
      attempts += 1
      target = mergeCloudPayloads(baseRemote, target, pushed.payload)
      baseRemote = pushed.payload
      baseRevision = pushed.revision
      pushed = await cloudPush(cfg, target, baseRevision)
    }
    if (!pushed.ok) throw new Error('Otro dispositivo está guardando al mismo tiempo. Se reintentará automáticamente.')

    // Si el usuario siguió capturando mientras se subía, se conservan esos cambios adicionales.
    const latestLocal = buildLocalPayload()
    const nextLocal = payloadsEqual(local, latestLocal) ? target : mergeCloudPayloads(local, latestLocal, target)
    await finishSynced(target, pushed.revision)
    if (cloudRef.current.config !== cfg || isStale()) return true
    if (!payloadsEqual(latestLocal, nextLocal)) { applyCloudPayload(nextLocal); syncAgainRef.current = true }
    return true
  }

  async function runCloudSync(manual = false): Promise<boolean> {
    if (!hydratedRef.current || !cloudRef.current.config) return true
    if (restoreLockRef.current) return true
    if (syncRunningRef.current) {
      // Ya hay una sincronización en curso: se encola otra pasada y esta llamada espera el resultado.
      syncAgainRef.current = true
      if (manual) setCloudStatus((s) => ({ ...s, state: 'syncing', message: '' }))
      return new Promise<boolean>((resolve) => { syncWaitersRef.current.push(resolve) })
    }
    syncRunningRef.current = true
    if (manual) setCloudStatus((s) => ({ ...s, state: 'syncing', message: '' }))
    let ok = true
    let failedEpoch = cloudEpochRef.current
    try {
      let rounds = 0
      let roundEpoch = cloudEpochRef.current
      do {
        syncAgainRef.current = false
        roundEpoch = cloudEpochRef.current
        failedEpoch = roundEpoch
        // Nunca se descarga ni se aplica la nube a mitad de una venta que aún se está guardando.
        await waitForSaleCommit()
        if (!cloudRef.current.config || restoreLockRef.current) { ok = true; break }
        ok = await performCloudSync()
        rounds += 1
      } while ((syncAgainRef.current || cloudEpochRef.current !== roundEpoch) && rounds < 6 && cloudRef.current.config && !restoreLockRef.current)
    } catch (error) {
      ok = false
      // Si mientras tanto se restauró un respaldo o se cambió de espacio, el error es obsoleto.
      if (cloudRef.current.config && cloudEpochRef.current === failedEpoch) {
        const message = error instanceof Error && error.message ? error.message : 'No se pudo sincronizar con la base compartida.'
        setCloudStatus((s) => ({ ...s, state: 'error', message, lastSyncedAt: s.lastSyncedAt }))
        if (manual) notify('error', message)
      }
    } finally {
      syncRunningRef.current = false
      const waiters = syncWaitersRef.current.splice(0)
      if (waiters.length > 0 && cloudRef.current.config && !restoreLockRef.current) {
        // Quedaron llamadas esperando (p. ej. se alcanzó el límite de pasadas): se ejecuta otra ronda.
        void runCloudSync(false).then((result) => { for (const resolve of waiters) resolve(result) })
      } else {
        for (const resolve of waiters) resolve(ok)
      }
    }
    return ok
  }

  async function withCloudAction(action: () => Promise<void>) {
    if (cloudActionLockRef.current) return
    cloudActionLockRef.current = true
    setCloudBusy(true)
    setCloudError('')
    try {
      await action()
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : 'No se pudo completar la conexión con la nube.'
      setCloudError(message)
      notify('error', message)
    } finally {
      cloudActionLockRef.current = false
      setCloudBusy(false)
    }
  }

  function createSharedSpace() {
    void withCloudAction(async () => {
      const config = normalizeCloudConfig({ url: cloudFormUrl, anonKey: cloudFormKey, roomId: generateRoomId(), roomKey: generateRoomKey() })
      if (!config) throw new Error('Escribe la URL del proyecto y la clave anon public de Supabase.')
      cloudEpochRef.current += 1
      forceCloudOverwriteRef.current = null
      const local = buildLocalPayload()
      const pushed = await cloudPush(config, local, 0)
      if (!pushed.ok) throw new Error('Ese espacio ya existe en la nube. Intenta crear uno nuevo.')
      await Promise.all([saveCloudConfig(config), saveCloudBase(local, pushed.revision)])
      cloudRef.current = { config, base: local, revision: pushed.revision }
      setCloudConfig(config)
      setCloudStatus({ state: 'synced', message: '', lastSyncedAt: new Date().toISOString() })
      setShowCloudHelp(false)
      setCloudFormKey('')
      setCloudError('')
      notify('success', 'Base compartida creada. Este dispositivo ya está sincronizado; comparte el enlace con los demás.')
    })
  }

  async function adoptSharedSpace(config: CloudConfig, pulled: CloudPullResult) {
    cloudEpochRef.current += 1
    forceCloudOverwriteRef.current = null
    await Promise.all([saveCloudConfig(config), saveCloudBase(pulled.payload, pulled.revision)])
    cloudRef.current = { config, base: pulled.payload, revision: pulled.revision }
    setCloudConfig(config)
    if (!payloadsEqual(buildLocalPayload(), pulled.payload)) applyCloudPayload(pulled.payload)
    setCloudStatus({ state: 'synced', message: '', lastSyncedAt: new Date().toISOString() })
    setShowCloudHelp(false)
    setCloudError('')
    setCloudCodeInput('')
    notify('success', 'Este dispositivo quedó conectado a la base compartida.')
  }

  async function prepareJoin(config: CloudConfig) {
    const pulled = await cloudPull(config)
    if (pulled.roomMissing) throw new Error('Ese espacio todavía no existe en la nube. Crea primero el espacio en el dispositivo principal.')
    const local = buildLocalPayload()
    if (!payloadHasUserData(local) || payloadsEqual(local, pulled.payload)) {
      await adoptSharedSpace(config, pulled)
      return
    }
    setPendingCloudJoin({ config, pulled })
  }

  function connectPresetCloud() {
    void withCloudAction(async () => {
      const config = defaultCloudConfig()
      if (!config) throw new Error('No hay una base compartida preconfigurada.')
      await prepareJoin(config)
    })
  }

  function connectWithCode(raw: string) {
    void withCloudAction(async () => {
      const config = decodeCloudCode(raw)
      if (!config) throw new Error('El código o enlace de conexión no es válido o está incompleto.')
      await prepareJoin(config)
    })
  }

  function confirmJoinUseCloud() {
    if (!pendingCloudJoin) return
    const { config, pulled } = pendingCloudJoin
    setPendingCloudJoin(null)
    void withCloudAction(async () => {
      await adoptSharedSpace(config, pulled)
    })
  }

  function confirmJoinMerge() {
    if (!pendingCloudJoin) return
    const { config, pulled } = pendingCloudJoin
    setPendingCloudJoin(null)
    void withCloudAction(async () => {
      cloudEpochRef.current += 1
      forceCloudOverwriteRef.current = null
      const local = buildLocalPayload()
      let target = mergeCloudPayloads(emptyCloudPayload(), local, pulled.payload)
      let baseRemote = pulled.payload
      let revision = pulled.revision
      let pushed = await cloudPush(config, target, revision)
      let attempts = 0
      while (!pushed.ok && attempts < 5) {
        attempts += 1
        target = mergeCloudPayloads(baseRemote, target, pushed.payload)
        baseRemote = pushed.payload
        revision = pushed.revision
        pushed = await cloudPush(config, target, revision)
      }
      if (!pushed.ok) throw new Error('No se pudo combinar con la nube en este momento. Intenta de nuevo.')
      const latestLocal = buildLocalPayload()
      const nextLocal = payloadsEqual(local, latestLocal) ? target : mergeCloudPayloads(local, latestLocal, target)
      await Promise.all([saveCloudConfig(config), saveCloudBase(target, pushed.revision)])
      cloudRef.current = { config, base: target, revision: pushed.revision }
      setCloudConfig(config)
      if (!payloadsEqual(latestLocal, nextLocal)) applyCloudPayload(nextLocal)
      setCloudStatus({ state: 'synced', message: '', lastSyncedAt: new Date().toISOString() })
      setShowCloudHelp(false)
      setCloudError('')
      notify('success', 'Datos combinados y sincronizados con la base compartida.')
    })
  }

  function disconnectCloud() {
    void withCloudAction(async () => {
      cloudEpochRef.current += 1
      forceCloudOverwriteRef.current = null
      await Promise.all([saveCloudConfig(null), saveCloudBase(null, 0)])
      cloudRef.current = { config: null, base: null, revision: 0 }
      setCloudConfig(null)
      setCloudStatus({ state: 'local', message: '', lastSyncedAt: null })
      setConfirmCloudDisconnect(false)
      setCloudError('')
      notify('info', 'Este dispositivo quedó solo con su copia local. La copia en la nube no se borró.')
    })
  }

  async function syncNowManual() {
    if (!cloudRef.current.config) return
    const ok = await runCloudSync(true)
    if (ok) notify('success', 'Datos sincronizados con la base compartida.')
  }

  async function copyToClipboard(text: string, successMessage: string) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text)
        notify('success', successMessage)
        return
      }
    } catch { /* intentar método alternativo */ }
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.position = 'fixed'
      area.style.left = '-9999px'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      if (ok) notify('success', successMessage)
      else notify('error', 'No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.')
    } catch {
      notify('error', 'No se pudo copiar automáticamente. Selecciona el texto y cópialo manualmente.')
    }
  }

  // Sincronización automática: al abrir, cada 8 segundos, al volver a la pestaña o al recuperar internet.
  useEffect(() => {
    if (!hydrated || !cloudConfig) return
    void runCloudSync(false)
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') void runCloudSync(false)
    }, 8000)
    const wake = () => { if (document.visibilityState === 'visible') void runCloudSync(false) }
    const onOnline = () => { void runCloudSync(false) }
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearInterval(poll)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [hydrated, cloudConfig])

  // Sube los cambios locales poco después de cada registro (ventas, compras, productos, etc.).
  useEffect(() => {
    if (!hydrated || !cloudConfig) return
    const timer = window.setTimeout(() => {
      if (!cloudRef.current.config) return
      const base = cloudRef.current.base
      const local = buildLocalPayload()
      if (!base || !payloadsEqual(base, local)) void runCloudSync(false)
    }, 900)
    return () => window.clearTimeout(timer)
  }, [hydrated, cloudConfig, products, sales, purchases, cuts, activity, persons, combos, suppliers, categories, brands, printer, customTemplates, adminPassword])

  // Enlace para otro dispositivo: https://.../#nube=<código> (al abrir o al pegar el enlace en la misma pestaña)
  useEffect(() => {
    if (!hydrated) return
    const handleHash = () => {
      if (!window.location.hash.includes('#nube=')) return
      const rawHash = window.location.hash
      const config = decodeCloudCode(rawHash)
      try { window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`) } catch { /* sin historial */ }
      if (!config) { notify('warning', 'El enlace de conexión no es válido.'); return }
      if (cloudRef.current.config) {
        if (!sameCloudConfig(cloudRef.current.config, config)) {
          notify('info', 'Este dispositivo ya está conectado a otra base compartida. Desconéctalo primero si quieres usar este enlace.')
        }
        return
      }
      connectWithCode(rawHash)
    }
    handleHash()
    window.addEventListener('hashchange', handleHash)
    return () => window.removeEventListener('hashchange', handleHash)
  }, [hydrated])

  function addCategory() {
    const name = newCategory.trim()
    if (!name) { notify('warning', 'Escribe el nombre de la categoría.'); return }
    if (categories.some((c) => c.toLowerCase() === name.toLowerCase())) { notify('warning', `La categoría "${name}" ya existe.`); return }
    setCategories((prev) => [...prev, name])
    setNewCategory('')
    notify('success', `Categoría agregada: ${name}`)
  }

  function startEditCategory(name: string) {
    setEditingCategory(name)
    setEditCategoryValue(name)
  }

  function saveCategoryEdit() {
    const prevName = editingCategory
    if (!prevName) return
    const name = editCategoryValue.trim()
    if (!name) { notify('warning', 'Escribe el nombre de la categoría.'); return }
    if (name === prevName) { setEditingCategory(null); setEditCategoryValue(''); return }
    if (categories.some((c) => c !== prevName && c.toLowerCase() === name.toLowerCase())) { notify('warning', `La categoría "${name}" ya existe.`); return }
    setCategories((prev) => prev.map((c) => c === prevName ? name : c))
    setProducts((prev) => prev.map((p) => p.category === prevName ? { ...p, category: name } : p))
    setInvCategory((prev) => prev === prevName ? name : prev)
    setProductForm((prev) => prev.category === prevName ? { ...prev, category: name } : prev)
    setEditingCategory(null)
    setEditCategoryValue('')
    notify('success', `Categoría actualizada: ${prevName} → ${name}`)
  }

  function deleteCategory(name: string) {
    const inUse = products.filter((p) => p.category === name).length
    if (inUse > 0) { notify('warning', `No se puede eliminar "${name}": ${inUse} producto(s) la usan.`); return }
    setCategories((prev) => prev.filter((c) => c !== name))
    if (invCategory === name) setInvCategory('todas')
    if (productForm.category === name) setProductForm((prev) => ({ ...prev, category: '' }))
    if (editingCategory === name) { setEditingCategory(null); setEditCategoryValue('') }
    notify('success', `Categoría eliminada: ${name}`)
  }

  function addBrand() {
    const name = newBrand.trim()
    if (!name) { notify('warning', 'Escribe el nombre de la marca.'); return }
    if (brands.some((b) => brandKey(b) === brandKey(name)) || products.some((p) => p.brand && brandKey(p.brand) === brandKey(name))) {
      notify('warning', `La marca "${name}" ya existe.`); return
    }
    const canonical = resolveBrand(name) || name
    setNewBrand('')
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: marca', ref: canonical, amount: 0, text: `Marca registrada: ${canonical}` })
    notify('success', `Marca agregada: ${canonical}`)
  }

  function startEditBrand(name: string) {
    setEditingBrand(name)
    setEditBrandValue(name)
  }

  function saveBrandEdit() {
    const prevName = editingBrand
    if (!prevName) return
    const name = editBrandValue.trim()
    if (!name) { notify('warning', 'Escribe el nombre de la marca.'); return }
    if (name === prevName) { setEditingBrand(null); setEditBrandValue(''); return }
    if (brands.some((b) => b !== prevName && brandKey(b) === brandKey(name)) || products.some((p) => p.brand && brandKey(p.brand) === brandKey(name) && brandKey(p.brand) !== brandKey(prevName))) {
      notify('warning', `La marca "${name}" ya existe.`); return
    }
    const prevKey = brandKey(prevName)
    setBrands((prev) => prev.map((b) => b === prevName ? name : b).sort((a, b) => a.localeCompare(b, 'es')))
    setProducts((prev) => prev.map((p) => p.brand && brandKey(p.brand) === prevKey ? { ...p, brand: name } : p))
    setProductForm((prev) => prev.brand && brandKey(prev.brand) === prevKey ? { ...prev, brand: name } : prev)
    setPurchaseNewProduct((prev) => prev.brand && brandKey(prev.brand) === prevKey ? { ...prev, brand: name } : prev)
    const now = new Date().toTimeString().slice(0, 5)
    pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: marca', ref: name, amount: 0, text: `Marca actualizada: ${prevName} → ${name}` })
    setEditingBrand(null)
    setEditBrandValue('')
    notify('success', `Marca actualizada: ${prevName} → ${name}`)
  }

  function deleteBrand(name: string) {
    const inUse = products.filter((p) => p.brand && brandKey(p.brand) === brandKey(name)).length
    if (inUse > 0) { notify('warning', `No se puede eliminar "${name}": ${inUse} producto(s) la usan.`); return }
    const key = brandKey(name)
    setBrands((prev) => prev.filter((b) => b !== name))
    setProductForm((prev) => prev.brand && brandKey(prev.brand) === key ? { ...prev, brand: '' } : prev)
    setPurchaseNewProduct((prev) => prev.brand && brandKey(prev.brand) === key ? { ...prev, brand: '' } : prev)
    if (editingBrand === name) { setEditingBrand(null); setEditBrandValue('') }
    pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: marca', ref: name, amount: 0, text: `Marca eliminada: ${name}` })
    notify('success', `Marca eliminada: ${name}`)
  }

  function openAlertDetail(alert: AlertItem) {
    setAlertsOpen(false)
    setMobileNavOpen(false)
    if (alert.productId) {
      const product = products.find((p) => p.id === alert.productId)
      setActive('productos')
      setInvTab('productos')
      setInvCategory('todas')
      setInvStatus('todos')
      setInvQuery(product ? productTitle(product) : '')
    }
    setSelectedAlert(alert)
  }

  function openComboForAlertProduct(alert: AlertItem) {
    const product = alert.productId ? products.find((p) => p.id === alert.productId) : null
    setSelectedAlert(null)
    if (!product) return
    setAlertsOpen(false)
    setActive('combos')
    setComboForm({ ...emptyComboForm, productIds: [product.id] })
    setShowComboForm(true)
    notify('info', `${productTitle(product)} se agregó al combo de salida. Elige al menos otro producto y define el precio.`)
  }

  function openNewSupplier() {
    setEditingSupplierId(null)
    setNewSupplier({ name: '', visitDays: '' })
    setShowSupplierForm(true)
  }

  function openEditSupplier(sup: Supplier) {
    setEditingSupplierId(sup.id)
    setNewSupplier({ name: sup.name, visitDays: sup.visitDays || '' })
    setShowSupplierForm(true)
  }

  function addSupplier() {
    const name = newSupplier.name.trim()
    if (!name) { notify('warning', 'Escribe el nombre del proveedor.'); return }
    if (supplierNameHasBarcode(name)) {
      notify('warning', 'El nombre del proveedor no puede incluir un código de barras. Escribe solo el nombre, por ejemplo CHEDRAUI.', 6500)
      return
    }
    if (suppliers.some((s) => s.id !== editingSupplierId && s.name.toLowerCase() === name.toLowerCase())) { notify('warning', `El proveedor "${name}" ya existe.`); return }
    const data = {
      name,
      visitDays: newSupplier.visitDays.trim() || undefined,
    }
    if (editingSupplierId) {
      const prevSup = suppliers.find((s) => s.id === editingSupplierId)
      setSuppliers((prev) => prev.map((s) => s.id === editingSupplierId ? { ...s, ...data } : s))
      if (prevSup && prevSup.name !== name) {
        setProducts((prev) => prev.map((p) => p.supplier === prevSup.name ? { ...p, supplier: name } : p))
        setProductForm((f) => f.supplier === prevSup.name ? { ...f, supplier: name } : f)
        setPurchaseForm((f) => f.supplier === prevSup.name ? { ...f, supplier: name } : f)
      }
      pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: proveedor', ref: name, amount: 0, text: `Proveedor actualizado: ${name}` })
      setNewSupplier({ name: '', visitDays: '' })
      setEditingSupplierId(null)
      setShowSupplierForm(false)
      notify('success', `Proveedor actualizado: ${name}`)
    } else {
      setSuppliers((prev) => [...prev, { id: makeId('sup'), ...data }])
      pushActivity({ id: makeId('ac'), date: TODAY, time: new Date().toTimeString().slice(0, 5), type: 'registro', detail: 'Registro: proveedor', ref: name, amount: 0, text: `Proveedor registrado: ${name}` })
      setNewSupplier({ name: '', visitDays: '' })
      setShowSupplierForm(false)
      notify('success', `Proveedor registrado: ${name}`)
    }
  }

  function deleteSupplier(sup: Supplier) {
    const inUse = products.filter((p) => p.supplier === sup.name).length
    if (inUse > 0) { notify('warning', `No se puede eliminar "${sup.name}": ${inUse} producto(s) lo usan.`); return }
    setSuppliers((prev) => prev.filter((s) => s.id !== sup.id))
    setProductForm((f) => f.supplier === sup.name ? { ...f, supplier: '' } : f)
    setPurchaseForm((f) => f.supplier === sup.name ? { ...f, supplier: '' } : f)
    notify('success', `Proveedor eliminado: ${sup.name}`)
  }

  function applyAbono(saleId: string, explicitAmount?: number) {
    const sale = sales.find((s) => s.id === saleId)
    if (!sale) return
    const pending = salePending(sale)
    if (pending <= 0) { notify('info', `La venta ${sale.folio} ya está liquidada.`); return }
    const amount = explicitAmount ?? Number(abonoAmount)
    if (!Number.isFinite(amount) || amount <= 0) { notify('warning', 'Escribe un monto de abono mayor a 0.'); return }
    if (amount > pending + 0.001) { notify('warning', `El abono (${mxn(amount)}) supera el saldo pendiente (${mxn(pending)}).`); return }
    const rounded = Math.round(amount * 100) / 100
    const nextPaid = Math.min(sale.total, Math.round((salePaidAmount(sale) + rounded) * 100) / 100)
    const remaining = Math.max(0, Math.round((sale.total - nextPaid) * 100) / 100)
    const fullyPaid = remaining <= 0
    setSales((prev) => prev.map((s) => s.id === saleId ? { ...s, paidAmount: fullyPaid ? s.total : nextPaid, paid: fullyPaid } : s))
    const now = new Date().toTimeString().slice(0, 5)
    pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: pago fiado', ref: sale.folio, amount: rounded, text: fullyPaid ? `Liquidación de ${sale.customerName || 'cliente'} - ${sale.folio} ${mxn(rounded)}` : `Abono de ${sale.customerName || 'cliente'} - ${sale.folio} ${mxn(rounded)} (restan ${mxn(remaining)})` })
    setAbonoSaleId(null)
    setAbonoAmount('')
    notify('success', fullyPaid ? `Venta ${sale.folio} liquidada — ${mxn(sale.total)}` : `Abono aplicado a ${sale.folio} — ${mxn(rounded)} (restan ${mxn(remaining)})`)
  }

  function settleSale(saleId: string) {
    const sale = sales.find((s) => s.id === saleId)
    if (!sale) return
    const pending = salePending(sale)
    if (pending <= 0) return
    applyAbono(saleId, pending)
  }

  function settlePersonAll(personId: string) {
    const targets = sales.filter((s) => s.customerId === personId && s.paymentMethod === 'por_pagar' && s.status !== 'cancelada' && salePending(s) > 0)
    if (targets.length === 0) return
    const now = new Date().toTimeString().slice(0, 5)
    let totalAmount = 0
    for (const t of targets) {
      const pending = salePending(t)
      totalAmount += pending
      pushActivity({ id: makeId('ac'), date: TODAY, time: now, type: 'registro', detail: 'Registro: pago fiado', ref: t.folio, amount: pending, text: `Liquidación de ${t.customerName || 'cliente'} - ${t.folio} ${mxn(pending)}` })
    }
    setSales((prev) => prev.map((s) => targets.some((t) => t.id === s.id) ? { ...s, paid: true, paidAmount: s.total } : s))
    setAbonoSaleId(null)
    setAbonoAmount('')
    notify('success', `Liquidación total de ${targets[0]?.customerName || 'cliente'} — ${mxn(totalAmount)} (${targets.length} venta(s))`)
  }

  function addPerson(selectAfter = false) {
    const name = newPersonName.trim()
    if (!name) { notify('warning', 'Escribe el nombre de la persona.'); return }
    if (persons.some((p) => p.name.trim().toLowerCase() === name.toLowerCase())) { notify('warning', `La persona "${name}" ya existe.`); return }
    const id = makeId('per')
    setPersons((prev) => [...prev, { id, name }])
    if (selectAfter) setSelectedPersonId(id)
    setNewPersonName('')
    notify('success', `Persona agregada: ${name}`)
  }

  function savePrinterSettings() {
    const name = printerDraft.name.trim() || AUTO_DEFAULT_PRINTER_NAME
    if (!printerDraft.template.trim()) { notify('warning', 'El formato del ticket no puede estar vacío.'); return }
    const copies = Math.min(5, Math.max(1, Math.round(Number(printerDraft.copies) || 1)))
    const ivaRate = Number.isFinite(Number(printerDraft.ivaRate)) ? Math.max(0, Math.min(100, round2(Number(printerDraft.ivaRate)))) : 16
    const candidate = normalizePrinterSettings({ ...printerDraft, name, copies, ivaRate })
    const synced = withoutPrinterDevice(candidate)
    const device = desktopApi ? (printerDraft.deviceName || '') : ''
    const savedSettings: PrinterSettings = device ? { ...synced, deviceName: device } : synced
    setPrinter(synced)
    setPrinterDraft(savedSettings)
    setIvaCustomMode(false)
    setPrinterDeviceName(device)
    printerDeviceNameRef.current = device
    void saveLocalPrinterDeviceName(device).catch(reportStorageError)
    const chosen = device ? (printers.find((p) => p.name === device)?.displayName || device) : (desktopApi ? AUTO_DEFAULT_PRINTER_NAME : name)
    notify('success', `Configuración guardada — impresora "${chosen}", ${savedSettings.width} mm, IVA ${ivaRate}%, ${copies} copia(s).`)
  }

  function resetTicketTemplate() {
    setPrinterDraft((d) => ({ ...d, template: DEFAULT_TICKET_TEMPLATE, season: 'clasico' }))
    notify('info', 'Formato de ticket restablecido al estilo Clásico GARPOZ. Guarda los cambios para aplicarlo.')
  }

  function applyTicketSeason(id: string) {
    const found = TICKET_PRESETS.find((p) => p.id === id) || customTemplates.find((t) => t.id === id)
    if (!found) return
    setPrinterDraft((d) => ({ ...d, template: found.html, season: found.id }))
    notify('info', `Formato aplicado: ${found.name}. Guarda los cambios para usarlo en los tickets.`)
  }

  function saveCustomSeason() {
    const name = seasonName.trim()
    if (!name) { notify('warning', 'Escribe un nombre para la temporada.'); return }
    if (!printerDraft.template.trim()) { notify('warning', 'El formato del ticket está vacío.'); return }
    if (TICKET_PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())) { notify('warning', 'Ese nombre ya existe entre los formatos incluidos.'); return }
    const existing = customTemplates.find((t) => t.name.toLowerCase() === name.toLowerCase())
    const id = existing ? existing.id : makeId('tpl')
    const item: TicketTemplate = { id, name, html: printerDraft.template }
    setCustomTemplates((prev) => existing ? prev.map((t) => t.id === existing.id ? item : t) : [...prev, item])
    setPrinterDraft((d) => ({ ...d, season: id }))
    setSeasonName('')
    notify('success', existing ? `Temporada actualizada: ${name}` : `Temporada guardada: ${name}`)
  }

  function deleteCustomSeason() {
    const found = customTemplates.find((t) => t.id === printerDraft.season)
    if (!found) return
    setCustomTemplates((prev) => prev.filter((t) => t.id !== found.id))
    setPrinterDraft((d) => ({ ...d, template: DEFAULT_TICKET_TEMPLATE, season: 'clasico' }))
    notify('warning', `Temporada eliminada: ${found.name}. Se aplicó el formato Clásico GARPOZ.`)
  }

  function handleTemplateFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!/\.html?$/i.test(file.name) && file.type !== 'text/html') { notify('warning', 'Selecciona un archivo HTML (.html o .htm).'); return }
    if (file.size > 3 * 1024 * 1024) { notify('warning', 'El archivo HTML es demasiado grande (máx. 3 MB).'); return }
    const reader = new FileReader()
    reader.onload = () => {
      const raw = String(reader.result || '')
      const html = extractTicketTemplate(raw)
      if (!html.trim()) { notify('error', 'El archivo está vacío.'); return }
      setPrinterDraft((d) => ({ ...d, template: html, season: 'archivo' }))
      const missing = ['items', 'total', 'folio'].filter((key) => !new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}|\\{${key}\\}`).test(html))
      if (missing.length > 0) notify('info', `Formato importado de "${file.name}". No se detectaron: ${missing.join(', ')}. Puedes ajustarlo en el código HTML.`, 6500)
      else notify('success', `Formato importado de "${file.name}". Revisa la vista previa y guarda los cambios.`)
    }
    reader.onerror = () => notify('error', 'No se pudo leer el archivo.')
    reader.readAsText(file)
  }

  function handleLogoFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) { notify('warning', 'Selecciona una imagen (PNG, JPG o SVG).'); return }
    if (file.size > 1.5 * 1024 * 1024) { notify('warning', 'El logo es demasiado grande (máx. 1.5 MB).'); return }
    const reader = new FileReader()
    reader.onload = () => {
      setPrinterDraft((d) => ({ ...d, logo: String(reader.result || d.logo) }))
      notify('success', 'Logo cargado. Se aplicará al guardar los cambios.')
    }
    reader.onerror = () => notify('error', 'No se pudo leer la imagen del logo.')
    reader.readAsDataURL(file)
  }

  function exportBackup() {
    try {
      const backup = buildCurrentBackup()
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      const stamp = `${TODAY}_${new Date().toTimeString().slice(0, 5).replace(':', '')}`
      link.href = url
      link.download = `garpoz-respaldo-${stamp}.json`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      notify('success', 'Respaldo descargado. Guárdalo en un lugar seguro.')
    } catch (error) {
      notify('error', `No se pudo generar el respaldo: ${storageErrorMessage(error)}`)
    }
  }

  function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 25 * 1024 * 1024) { notify('warning', 'El archivo de respaldo es demasiado grande (máx. 25 MB).'); return }
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const parsed = parseBackup(JSON.parse(String(reader.result || '')))
        setPendingRestore({ backup: parsed, fileName: file.name })
      } catch (error) {
        notify('error', error instanceof Error ? error.message : 'No se pudo leer el archivo de respaldo.')
      }
    }
    reader.onerror = () => notify('error', 'No se pudo leer el archivo de respaldo.')
    reader.readAsText(file)
  }

  async function confirmRestore() {
    if (!pendingRestore || backupBusy) return
    const backup = pendingRestore.backup
    const fileName = pendingRestore.fileName
    setBackupBusy(true)
    restoreLockRef.current = true
    // Invalida cualquier sincronización que ya estuviera en vuelo: sus resultados se descartan
    // para que no sobrescriban el respaldo recién restaurado.
    cloudEpochRef.current += 1
    let handoffToCloud = false
    try {
      // Si hay una venta guardándose, se espera a que termine para incluirla en el respaldo de seguridad.
      await waitForSaleCommit()
      // Respaldo de seguridad silencioso del estado actual antes de reemplazarlo. Se guarda
      // directamente (sin colarse en la cola del respaldo automático) para que siempre refleje
      // el estado justo antes de restaurar, aunque haya otro respaldo en curso.
      if (autoBackupTimerRef.current != null) {
        window.clearTimeout(autoBackupTimerRef.current)
        autoBackupTimerRef.current = null
      }
      try {
        const safetyBackup = buildCurrentBackup()
        if (desktopApi) await desktopApi.saveAutoBackup(JSON.stringify(safetyBackup))
        else await saveInternalAutoBackup(safetyBackup)
      } catch { /* el respaldo manual sigue disponible */ }
      await restoreDatabase(backup)
      const snapshot = await loadDatabase()
      applySnapshot(snapshot)
      if (draftSaveTimerRef.current != null) {
        window.clearTimeout(draftSaveTimerRef.current)
        draftSaveTimerRef.current = null
      }
      setCart([])
      setPendingDraft(null)
      setDraftRecoveredAt(null)
      setCashReceived('')
      setPayRef('')
      setSelectedPersonId('')
      setMixedPays(defaultMixedPays())
      setStorageError('')
      const restoredPrinter = withoutPrinterDevice(normalizePrinterSettings(snapshot.meta.printer ?? DEFAULT_PRINTER))
      const restoredPayload = createCloudPayload(
        {
          products: snapshot.products, sales: snapshot.sales, purchases: snapshot.purchases, cuts: snapshot.cuts,
          activity: snapshot.activity, persons: snapshot.persons, combos: snapshot.combos, suppliers: snapshot.suppliers,
          categories: snapshot.categories, brands: snapshot.brands || [],
        },
        { printer: restoredPrinter, ticketTemplates: snapshot.meta.ticketTemplates, adminPassword: snapshot.meta.adminPassword },
      )
      const cfg = cloudRef.current.config
      if (cfg) {
        forceCloudOverwriteRef.current = { config: cfg, base: restoredPayload }
        setCloudStatus({ state: 'syncing', message: '', lastSyncedAt: null })
        handoffToCloud = true
        window.setTimeout(() => {
          restoreLockRef.current = false
          if (cloudRef.current.config) void runCloudSync(true)
        }, 80)
      } else {
        forceCloudOverwriteRef.current = null
      }
      setPendingRestore(null)
      notify('success', `${fileName} restaurado: ${snapshot.products.length} producto(s), ${snapshot.sales.length} venta(s), ${snapshot.purchases.length} compra(s).${cfg ? ' Se está actualizando la copia en la nube.' : ''}`)
    } catch (error) {
      if (handoffToCloud) forceCloudOverwriteRef.current = null
      notify('error', `No se pudo restaurar el respaldo: ${storageErrorMessage(error)}`)
    } finally {
      if (!handoffToCloud) restoreLockRef.current = false
      setBackupBusy(false)
    }
  }

  function insertTicketVar(token: string) {
    const el = templateRef.current
    const current = printerDraft.template
    const start = el ? el.selectionStart : current.length
    const end = el ? el.selectionEnd : current.length
    const next = current.slice(0, start) + token + current.slice(end)
    setPrinterDraft((d) => ({ ...d, template: next, season: 'personalizado' }))
    window.setTimeout(() => {
      if (el) { el.focus(); el.setSelectionRange(start + token.length, start + token.length) }
    }, 0)
  }

  function reprintSale(sale: Sale) {
    setTicketPreview(sale)
  }

  useEffect(() => {
    if (active === 'pos') {
      const t = window.setTimeout(() => scanInputRef.current?.focus(), 50)
      return () => window.clearTimeout(t)
    }
  }, [active])

  useEffect(() => {
    if (cart.length === 0) setSelectedCartIndex(null)
    else setSelectedCartIndex((i) => (i == null ? cart.length - 1 : Math.min(i, cart.length - 1)))
  }, [cart.length])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (active !== 'pos') return
      // Con un diálogo abierto (respaldo, borrador, ticket, configuración) los atajos del POS no aplican.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      // Atajos de Registro: F2 enfoca el escáner, Ctrl+P cobra e imprime
      if (e.key === 'F2') { e.preventDefault(); scanInputRef.current?.focus(); scanInputRef.current?.select(); return }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') { e.preventDefault(); finalizeSaleRef.current(true); return }
      const target = e.target as HTMLElement | null
      const tag = (target?.tagName || '').toLowerCase()
      const isEditable = tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable
      const inScan = target === scanInputRef.current
      const inCash = target === cashInputRef.current

      // Arrow keys select cart row
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (cart.length === 0) return
        // allow arrows in mixed/select inputs; for scan/cash we intercept
        if (isEditable && !inScan && !inCash) return
        e.preventDefault()
        setSelectedCartIndex((i) => {
          if (i == null) return e.key === 'ArrowDown' ? 0 : cart.length - 1
          const next = e.key === 'ArrowDown' ? i + 1 : i - 1
          return Math.max(0, Math.min(cart.length - 1, next))
        })
        return
      }

      // Delete selected row
      if (e.key === 'Delete') {
        if (isEditable && !inScan) return
        if (inScan && scan.trim() !== '') return // don't delete row while typing
        if (selectedCartIndex != null && cart[selectedCartIndex]) {
          e.preventDefault()
          const key = cart[selectedCartIndex].key
          setCart((prev) => prev.filter((l) => l.key !== key))
        }
        return
      }

      // Enter behavior
      if (e.key === 'Enter') {
        if (inCash) {
          e.preventDefault()
          finalizeSaleRef.current(false)
          return
        }
        if (inScan) {
          scanBuffer.current = ''
          if (scanTimer.current) { window.clearTimeout(scanTimer.current); scanTimer.current = null }
          return // input onKeyDown handles it
        }
        // not in editable: scanner buffer or move to cash
        const code = scanBuffer.current.trim()
        if (code.length >= 3) {
          e.preventDefault()
          addByScanRef.current(code)
          scanBuffer.current = ''
          if (scanTimer.current) { window.clearTimeout(scanTimer.current); scanTimer.current = null }
          return
        }
        scanBuffer.current = ''
        if (scanTimer.current) { window.clearTimeout(scanTimer.current); scanTimer.current = null }
        if (cart.length > 0) { e.preventDefault(); cashInputRef.current?.focus() }
        return
      }

      // scanner char capture when not in another editable field
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (isEditable && !inScan) return
        scanBuffer.current += e.key
        if (scanTimer.current) window.clearTimeout(scanTimer.current)
        scanTimer.current = window.setTimeout(() => { scanBuffer.current = '' }, 120)
        if (!isEditable) scanInputRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [active, cart, selectedCartIndex, scan])

  addByScanRef.current = addByScan
  finalizeSaleRef.current = finalizeSale

  const nav = (key: NavKey, icon: string, label: string, fill = false) => {
    const current = active === key
    return (
      <button key={key} onClick={() => { setActive(key); setAlertsOpen(false); setMobileNavOpen(false) }}
        className={`flex items-center gap-gutter-sm px-gutter-sm py-gutter-sm rounded w-full text-left transition-colors duration-100 ${current ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface'}`}>
        <span className="material-symbols-outlined text-title-lg" style={fill && current ? { fontVariationSettings: "'FILL' 1" } : undefined} aria-hidden="true">{icon}</span>
        <span className="font-label text-label-lg">{label}</span>
      </button>
    )
  }

  const alerts = useMemo<AlertItem[]>(() => {
    const list: AlertItem[] = []
    const rank: Record<AlertLevel, number> = { Caducado: 0, 'Por caducar': 1, Agotado: 2, 'Bajo stock': 3, Cancelación: 4 }
    for (const p of products) {
      if (!p.active) continue
      const title = productTitle(p)
      const supplierNote = p.supplier ? ` Proveedor: ${p.supplier}.` : ''
      if (p.stock > 0 && p.expiryDate && isValidDateOnly(p.expiryDate)) {
        const daysLeft = daysUntil(p.expiryDate, TODAY)
        if (daysLeft <= 0) {
          list.push({
            id: `exp-${p.id}`, level: 'Caducado', productId: p.id, date: p.expiryDate, daysLeft,
            text: `${title} — caducó ${daysLeft === 0 ? 'hoy' : `hace ${Math.abs(daysLeft)} día(s)`}`,
            detail: `La fecha de caducidad (${p.expiryDate}) ya llegó y aún hay ${p.stock} ${p.unit} en existencia. Revisa si el producto se caducó; si no se ha vendido, sepáralo, devuélvelo o úsalo en un combo de salida.${supplierNote}`,
          })
        } else if (daysLeft <= EXPIRY_ALERT_DAYS) {
          list.push({
            id: `expw-${p.id}`, level: 'Por caducar', productId: p.id, date: p.expiryDate, daysLeft,
            text: `${title} — caduca en ${daysLeft} día(s) (${p.expiryDate})`,
            detail: `Faltan ${daysLeft} día(s) para que caduque y aún hay ${p.stock} ${p.unit} en existencia. Revisa si no se ha vendido: considera devolverlo o usarlo en un combo de salida.${supplierNote}`,
          })
        }
      }
      if (p.stock === 0) {
        list.push({
          id: `ag-${p.id}`, level: 'Agotado', productId: p.id,
          text: `${title} — stock 0 (mín. ${p.minStock})`,
          detail: `Sin existencias. Stock mínimo: ${p.minStock} ${p.unit}.${supplierNote}`,
        })
      } else if (p.stock <= p.minStock) {
        list.push({
          id: `bk-${p.id}`, level: 'Bajo stock', productId: p.id,
          text: `${title} — stock ${p.stock} / mín. ${p.minStock}`,
          detail: `Quedan ${p.stock} ${p.unit} y el stock mínimo es ${p.minStock}.${supplierNote}`,
        })
      }
    }
    return list.sort((a, b) => rank[a.level] - rank[b.level] || a.text.localeCompare(b.text, 'es'))
  }, [products, TODAY])

  if (!hydrated) {
    return (
      <div className="min-h-screen bg-surface text-on-surface font-body flex items-center justify-center p-gutter-lg">
        <div className="w-full max-w-md rounded-md border border-outline-variant bg-surface-container-lowest p-gutter-lg flex flex-col items-center gap-gutter-md text-center">
          <img src={LOGO_PATH} alt="GarPoz" className="w-16 h-16 rounded object-cover" />
          {hydrateError ? (
            <>
              <div>
                <h1 className="font-headline text-headline-md text-error">No se pudo abrir la base de datos</h1>
                <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">{hydrateError}</p>
              </div>
              <button type="button" onClick={() => setHydrateAttempt((n) => n + 1)} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">Reintentar</button>
            </>
          ) : (
            <>
              <div>
                <h1 className="font-headline text-headline-md text-primary">GarPoz</h1>
                <p className="font-body text-body-md text-on-surface-variant mt-gutter-xs">Cargando base de datos de producción…</p>
              </div>
              <span className="font-label text-label-sm text-on-surface-variant">IndexedDB · esquema v{SCHEMA_VERSION}</span>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-surface text-on-surface font-body antialiased">
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[1px] lg:hidden" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />
      )}
      <aside className={`fixed top-0 left-0 z-50 w-60 h-screen bg-surface-container-lowest border-r border-outline-variant flex flex-col justify-between overflow-y-auto transition-transform duration-200 lg:translate-x-0 lg:z-20 ${mobileNavOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="p-gutter-md flex flex-col gap-gutter-lg">
          <div className="flex items-center justify-between gap-gutter-sm px-gutter-sm">
            <div className="flex items-center gap-gutter-sm">
              <img src={LOGO_PATH} alt="GarPoz" className="w-10 h-10 rounded object-cover shrink-0" />
              <div className="flex flex-col">
                <span className="font-headline text-headline-md text-primary leading-none">GarPoz</span>
              </div>
            </div>
            <button type="button" onClick={() => setMobileNavOpen(false)} aria-label="Cerrar menú" className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">close</span>
            </button>
          </div>
          <nav aria-label="Navegación principal" className="flex flex-col gap-gutter-xs">
            {nav('dashboard', 'dashboard', 'Página principal', true)}
            {nav('pos', 'shopping_cart_checkout', 'Registro')}
            {nav('ventas', 'receipt_long', 'Ventas')}
            {nav('productos', 'inventory_2', 'Inventario')}
            {nav('combos', 'redeem', 'Combos de salida')}
            {nav('por_pagar', 'account_balance_wallet', 'Por cobrar')}
            {nav('reportes', 'bar_chart', 'Reportes')}
            {nav('caja', 'point_of_sale', 'Cortes')}
          </nav>
        </div>
      </aside>

      <div className="lg:ml-60 flex min-w-0 flex-col min-h-screen">
        <header className="sticky top-0 z-30 bg-surface-container-lowest border-b border-outline-variant px-gutter-md lg:px-gutter-lg py-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm lg:gap-gutter-md">
          <div className="flex items-center gap-gutter-sm lg:gap-gutter-md min-w-0">
            <button type="button" onClick={() => setMobileNavOpen(true)} aria-label="Abrir menú" className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant bg-surface-container-low text-on-surface hover:bg-surface-container shrink-0">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">menu</span>
            </button>
            <h1 className="font-headline text-headline-md text-on-surface truncate">{navItemsLabel(active)}</h1>
          </div>
          <div className="flex items-center gap-gutter-sm relative">
            {cloudConfig && (
              <button
                type="button"
                onClick={() => {
                  setActive('configuracion')
                  setAlertsOpen(false)
                  setMobileNavOpen(false)
                  window.setTimeout(() => document.getElementById('base-compartida')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
                }}
                title={cloudStatus.state === 'error' ? `Base compartida sin conexión: ${cloudStatus.message}` : cloudStatus.state === 'syncing' ? 'Sincronizando con la base compartida' : 'Base compartida sincronizada'}
                aria-label={cloudStatus.state === 'error' ? 'Base compartida sin conexión' : cloudStatus.state === 'syncing' ? 'Sincronizando con la base compartida' : 'Base compartida sincronizada'}
                className="inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant bg-surface-container-low hover:bg-surface-container transition-colors"
              >
                <span className={`material-symbols-outlined text-title-md ${cloudStatus.state === 'error' ? 'text-error' : cloudStatus.state === 'syncing' ? 'text-info' : 'text-success'}`} aria-hidden="true">{cloudStatus.state === 'error' ? 'cloud_off' : cloudStatus.state === 'syncing' ? 'cloud_sync' : 'cloud_done'}</span>
              </button>
            )}
            <div className="relative">
              <button type="button" onClick={() => setAlertsOpen((v) => !v)} aria-label={`Alertas activas: ${alerts.length}`} aria-expanded={alertsOpen} className="inline-flex items-center gap-gutter-sm px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-container-low hover:bg-surface-container transition-colors">
                <span className="material-symbols-outlined text-title-md text-warning" aria-hidden="true">notifications_active</span>
                <span className="font-label text-label-md text-on-surface">Alertas</span>
                {alerts.length > 0 && (
                  <span role="status" className="inline-flex items-center justify-center min-w-5 px-gutter-sm py-gutter-xs rounded-full bg-error text-on-error font-label text-label-sm tabular-nums"><span>{alerts.length}</span></span>
                )}
              </button>
              {alertsOpen && (
                <div className="absolute right-0 mt-2 w-[380px] max-w-[90vw] max-h-96 overflow-y-auto rounded-md border border-outline-variant bg-surface-container-lowest shadow-lg p-gutter-sm z-40">
                  <p className="font-label text-label-md text-on-surface mb-gutter-sm">Alertas{ alerts.length > 0 ? ` (${alerts.length})` : '' }</p>
                  <div className="flex flex-col gap-gutter-sm">
                    {alerts.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => openAlertDetail(a)}
                        aria-label={`Ver alerta: ${a.text}`}
                        className="w-full text-left rounded border border-outline-variant bg-surface-container-low p-gutter-sm hover:border-primary hover:bg-surface-container transition-colors flex items-start justify-between gap-gutter-sm"
                      >
                        <span className="min-w-0 flex flex-col items-start gap-gutter-xs">
                          <span className={`inline-flex px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${alertLevelPill(a.level)}`}>{a.level}</span>
                          <span className="font-body text-body-md text-on-surface">{a.text}</span>
                        </span>
                        <span className="material-symbols-outlined text-title-md text-on-surface-variant shrink-0" aria-hidden="true">chevron_right</span>
                      </button>
                    ))}
                    {alerts.length === 0 && <p className="font-body text-body-sm text-on-surface-variant">Sin alertas por ahora. Todo el inventario está en orden.</p>}
                  </div>
                </div>
              )}
            </div>
            <button onClick={() => { setActive('configuracion'); setAlertsOpen(false); setMobileNavOpen(false) }} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-container-low hover:bg-surface-container transition-colors">
              <span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">settings</span>
              <span className="font-label text-label-md text-on-surface">Configuración</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-lg">
          {storageError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-sm rounded-md border border-error bg-error-container text-on-error-container font-body text-body-md">
              <span>No se pudieron guardar los últimos cambios: {storageError}</span>
              <div className="flex items-center gap-gutter-xs">
                <button type="button" onClick={() => { setStorageError(''); setPersistRetry((n) => n + 1) }} className="px-gutter-sm py-gutter-xs rounded bg-error text-on-error font-label text-label-sm">Reintentar guardado</button>
                <button type="button" onClick={() => setStorageError('')} className="px-gutter-sm py-gutter-xs rounded border border-error font-label text-label-sm">Cerrar</button>
              </div>
            </div>
          )}
          {active === 'dashboard' && (
            <>
              <section aria-label="Filtros y accesos rápidos" className="flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center gap-gutter-xs" role="group" aria-label="Filtro de periodo">
                  {([['hoy', 'Hoy'], ['ayer', 'Ayer'], ['7dias', '7 días'], ['mes', 'Mes actual']] as const).map(([k, label]) => (
                    <button key={k} type="button" onClick={() => { setFilter(k); setShowRange(false) }} className={`px-gutter-md py-gutter-xs rounded font-label text-label-md ${filter === k ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest border border-outline-variant text-on-surface-variant hover:bg-surface-container-low'}`}>{label}</button>
                  ))}
                  <button type="button" onClick={() => { setFilter('rango'); setShowRange((v) => !v) }} className={`px-gutter-md py-gutter-xs rounded font-label text-label-md inline-flex items-center gap-gutter-xs ${filter === 'rango' ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest border border-outline-variant text-on-surface-variant hover:bg-surface-container-low'}`}>
                    <span className="material-symbols-outlined text-label-lg" aria-hidden="true">calendar_today</span>
                    <span>Rango personalizado</span>
                  </button>
                  {showRange && (
                    <div className="flex items-center gap-gutter-sm ml-gutter-sm">
                      <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm" />
                      <span className="text-on-surface-variant">a</span>
                      <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm" />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md">
                  <button type="button" onClick={() => setActive('pos')} className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded-md bg-success text-on-success font-title text-title-lg hover:opacity-90 transition-opacity">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">add_shopping_cart</span><span>Nueva venta</span>
                  </button>
                  <button type="button" onClick={handleMakeCut} disabled={cutExistsToday} className={`inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded-md font-title text-title-lg transition-opacity ${cutExistsToday ? 'bg-surface-container text-on-surface-variant cursor-not-allowed' : 'bg-warning text-on-primary hover:opacity-90'}`}>
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">point_of_sale</span><span>{cutExistsToday ? 'Corte realizado' : 'Hacer corte'}</span>
                  </button>
                  <button type="button" onClick={() => { setActive('productos'); openNewProduct() }} className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded-md bg-primary text-on-primary font-title text-title-lg hover:bg-primary-container transition-colors">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">add_box</span><span>Nuevo producto</span>
                  </button>
                  <button type="button" onClick={() => { setActive('productos'); setInvTab('compras'); setShowPurchaseForm(true) }} className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant text-on-surface font-title text-title-lg hover:bg-surface-container-low transition-colors">
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">local_shipping</span><span>Registrar compra</span>
                  </button>
                </div>
              </section>

              <section aria-label="Indicadores clave" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md items-stretch">
                <Kpi label="Ventas (filtro)" value={mxn(totalSales)} note={`${tickets} tickets activos`} valueClass="text-primary" noteClass="text-success" />
                <Kpi label="Tickets" value={String(tickets)} note={`Prom: ${tickets ? mxn(totalSales / tickets) : mxn(0)}`} valueClass="text-on-surface" />
                <Kpi label="Ganancia bruta est." value={mxn(grossProfit)} note="Margen estimado 25%" valueClass="text-success" />
                <Kpi label="Bajo stock" value={String(lowStock.length)} note="Requieren resurtido" valueClass="text-warning" noteClass="text-warning" />
                <Kpi label="Agotados" value={String(outOfStock.length)} note="Sin existencias" valueClass="text-error" noteClass="text-error" />
                <Kpi label="Ventas del mes" value={mxn(monthTotal)} note={monthLabel} valueClass="text-on-surface" />
              </section>

              <section aria-label="Gráficas de operación" className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
                <article className="lg:col-span-6 p-gutter-lg rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-md overflow-visible">
                  <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <h2 className="font-title text-title-lg text-on-surface">Ventas por día</h2>
                    <div className="flex items-center gap-gutter-xs relative">
                      <button type="button" aria-label="Semana anterior" title="Semana anterior" onClick={() => { setChartWeekStart((w) => addDays(w, -7)); setShowChartPicker(false) }} disabled={chartWeekStart <= earliestWeekStart} className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_left</span>
                      </button>
                      <button type="button" aria-label="Elegir fecha específica" aria-expanded={showChartPicker} onClick={() => setShowChartPicker((v) => !v)} className="inline-flex items-center gap-gutter-xs px-gutter-sm h-8 rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container">
                        <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">calendar_month</span>
                        <span>{chartWeekStart === currentWeekStart ? 'Semana actual' : formatDateRange(chartWeekStart, addDays(chartWeekStart, 6))}</span>
                        <span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">expand_more</span>
                      </button>
                      <button type="button" aria-label="Semana siguiente" title="Semana siguiente" onClick={() => { setChartWeekStart((w) => addDays(w, 7)); setShowChartPicker(false) }} disabled={chartWeekStart >= currentWeekStart} className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_right</span>
                      </button>
                      {showChartPicker && (
                        <>
                          <div className="fixed inset-0 z-30" onClick={() => setShowChartPicker(false)} aria-hidden="true" />
                          <div className="absolute right-0 top-10 z-40 w-72 p-gutter-md rounded-md border border-outline-variant bg-surface-container-lowest shadow-xl flex flex-col gap-gutter-sm" role="dialog" aria-label="Elegir fecha para ventas por día">
                            <p className="font-label text-label-md text-on-surface">Ir a una fecha específica</p>
                            <label className="flex flex-col gap-gutter-xs">
                              <span className="font-label text-label-sm text-on-surface-variant">Elige un día para ver su semana</span>
                              <input type="date" value={chartWeekStart === currentWeekStart ? TODAY : chartWeekStart} max={TODAY} onChange={(e) => { const v = e.target.value; if (!v) return; setChartWeekStart(weekOf(v)[0]); setShowChartPicker(false) }} className="py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                            </label>
                            <div className="flex items-center justify-between gap-gutter-xs">
                              <button type="button" onClick={() => { setChartWeekStart(currentWeekStart); setShowChartPicker(false) }} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Hoy</button>
                              <button type="button" onClick={() => setShowChartPicker(false)} className="px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm">Listo</button>
                            </div>
                          </div>
                        </>
                      )}
                    </div>
                  </header>
                  <SalesBarChart days={chartDays} onSelect={(date) => setDaySalesDate(date)} selectedDate={daySalesDate || undefined} />
                  <p className="font-body text-body-sm text-on-surface-variant">Total de la semana: <span className="font-mono text-on-surface">{mxn(chartDays.reduce((s, d) => s + d.amount, 0))}</span></p>
                </article>

                <article className="lg:col-span-6 p-gutter-lg rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-md">
                  <header><h2 className="font-title text-title-lg text-on-surface">Métodos de pago</h2></header>
                  <div className="flex flex-col gap-gutter-md">
                    <PayBar label="Efectivo" amount={`${mxn(paymentTotals.efectivo)} (${pct(paymentTotals.efectivo)}%)`} color="bg-success" widthPct={pct(paymentTotals.efectivo)} />
                    <PayBar label="Tarjeta" amount={`${mxn(paymentTotals.tarjeta)} (${pct(paymentTotals.tarjeta)}%)`} color="bg-primary" widthPct={pct(paymentTotals.tarjeta)} />
                    <PayBar label="Transferencia" amount={`${mxn(paymentTotals.transferencia)} (${pct(paymentTotals.transferencia)}%)`} color="bg-info" widthPct={pct(paymentTotals.transferencia)} />
                    <PayBar label="Por pagar" amount={`${mxn(paymentTotals.por_pagar)} (${pct(paymentTotals.por_pagar)}%)`} color="bg-warning" widthPct={pct(paymentTotals.por_pagar)} />
                  </div>
                </article>
              </section>

              <section aria-label="Actividad reciente" className="grid grid-cols-1 gap-gutter-lg items-start">
                <div className="flex flex-col gap-gutter-sm">
                  <h2 className="font-title text-title-lg text-on-surface">Actividad reciente</h2>
                  <div className="w-full overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-surface-container-low border-b border-outline-variant">
                        <tr>
                          <th className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">Fecha/Hora</th>
                          <th className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">Detalle</th>
                          <th className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">Referencia</th>
                          <th className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">Descripción</th>
                          <th className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant text-right">Monto</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant">
                        {filteredActivity.map((a) => (
                          <tr key={a.id} className="hover:bg-surface-container-low">
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant tabular-nums">{a.date} {a.time}</td>
                            <td className="px-gutter-md py-gutter-sm"><TypeBadge type={a.detail} /></td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface">{a.ref}</td>
                            <td className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface">{a.text}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-on-surface text-right tabular-nums">{a.amount ? mxn(a.amount) : '—'}</td>
                          </tr>
                        ))}
                        {filteredActivity.length === 0 && (
                          <tr><td colSpan={5} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">Sin actividad registrada en este periodo.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            </>
          )}

          {active === 'pos' && (
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-start">
              {draftRecoveredAt && (
                <div className="lg:col-span-12 flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md border border-outline-variant bg-info-container text-on-info-container font-body text-body-sm">
                  <span className="inline-flex items-center gap-gutter-xs">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">history</span>
                    <span>Se recuperó una venta en curso guardada antes del cierre inesperado ({formatClock(draftRecoveredAt)}). Revisa el carrito y cobra cuando esté listo.</span>
                  </span>
                  <button type="button" onClick={() => setDraftRecoveredAt(null)} className="px-gutter-sm py-gutter-xs rounded border border-current font-label text-label-sm">Entendido</button>
                </div>
              )}
              <div className="lg:col-span-8 flex flex-col gap-gutter-md">
                <div className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                  <div className="flex flex-wrap items-end gap-gutter-sm">
                    <label className="flex-1 min-w-64 flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Escanear código / buscar producto (F2)</span>
                      <div className="relative flex items-center">
                        <span aria-hidden="true" className="material-symbols-outlined text-title-lg text-primary absolute left-3 pointer-events-none">barcode_scanner</span>
                        <input ref={scanInputRef} value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            if (scan.trim()) { addByScan(scan) }
                            else if (cart.length > 0) { cashInputRef.current?.focus() }
                          }
                        }} type="search" placeholder="Escanea código SICAR o busca por marca, nombre o categoría..." className="w-full pl-10 pr-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-primary text-on-surface font-body text-body-md placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-primary" />
                      </div>
                    </label>
                    <button type="button" onClick={() => addByScan(scan)} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg">Agregar</button>
                  </div>
                </div>

                <div className="w-full overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>
                        {['Código', 'Producto', 'Cantidad', 'Precio', 'Desc.', 'Subtotal', 'Quitar'].map((h, i) => (
                          <th key={h} scope="col" className={`px-gutter-sm py-gutter-sm font-label text-label-md text-on-surface-variant ${i === 2 ? 'text-center' : i >= 3 ? 'text-right' : ''} ${i === 6 ? 'text-center' : ''}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {cart.length === 0 ? (
                        <tr><td colSpan={7} className="px-gutter-md py-gutter-lg font-body text-body-md text-on-surface-variant text-center">Escanea o busca un producto para agregarlo al carrito.</td></tr>
                      ) : cart.map((line, idx) => (
                        <tr key={line.key} onClick={() => setSelectedCartIndex(idx)} className={`transition-colors cursor-pointer ${selectedCartIndex === idx ? 'bg-primary-95 ring-1 ring-inset ring-primary' : 'hover:bg-surface-container-low'}`}>
                          <td className="px-gutter-sm py-gutter-sm font-mono text-mono-sm text-on-surface-variant tabular-nums">{line.barcode}</td>
                          <td className="px-gutter-sm py-gutter-sm">
                            <span className="font-title text-title-md text-on-surface">{productTitle({ brand: products.find((p) => p.id === line.productId)?.brand, name: line.name })}</span>
                            {line.isCombo && (
                              <p className="font-body text-body-sm text-on-surface-variant">Combo: {(line.comboItems || []).map((i) => `${i.quantity}× ${i.name}`).join(' + ')} · normal {mxn(line.price)} c/u</p>
                            )}
                          </td>
                          <td className="px-gutter-sm py-gutter-sm">
                            <div className="flex items-center justify-center gap-gutter-xs">
                              <button type="button" aria-label="Disminuir cantidad" onClick={() => updateQty(line.key, -1)} className="inline-flex items-center justify-center w-8 h-8 rounded bg-surface-container border border-outline-variant text-on-surface hover:bg-surface-container-high">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">remove</span>
                              </button>
                              <input type="number" min={1} max={Math.max(1, lineMaxQty(line, cart))} value={line.quantity} onChange={(e) => setLineQuantity(line.key, Number(e.target.value || 1))} className="w-14 text-center py-gutter-xs rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-md tabular-nums" />
                              <button type="button" aria-label="Aumentar cantidad" onClick={() => updateQty(line.key, 1)} className="inline-flex items-center justify-center w-8 h-8 rounded bg-success-container text-on-success-container hover:bg-success hover:text-on-success transition-colors">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
                              </button>
                            </div>
                          </td>
                          <td className="px-gutter-sm py-gutter-sm font-mono text-mono-md text-on-surface text-right tabular-nums">{mxn(line.price)}</td>
                          <td className="px-gutter-sm py-gutter-sm font-mono text-mono-md text-on-surface-variant text-right tabular-nums">{line.discount > 0 ? <span className="text-success">-{mxn(line.discount)}</span> : mxn(0)}</td>
                          <td className="px-gutter-sm py-gutter-sm font-mono text-mono-md text-on-surface font-semibold text-right tabular-nums">{mxn((line.price - line.discount) * line.quantity)}</td>
                          <td className="px-gutter-sm py-gutter-sm text-center">
                            <button type="button" aria-label={`Quitar ${line.name}`} onClick={() => removeLine(line.key)} className="inline-flex items-center justify-center w-9 h-9 rounded bg-error-container text-on-error-container hover:bg-error hover:text-on-error transition-colors">
                              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">delete</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                  <div className="flex items-center justify-between gap-gutter-sm">
                    <div>
                      <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs"><span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">redeem</span><span>Combos disponibles</span></h3>
                      <p className="font-body text-body-sm text-on-surface-variant">Agrega un combo activo al carrito. El ticket muestra el precio normal y el precio de combo.</p>
                    </div>
                    <span className="font-label text-label-sm text-on-surface-variant">{combos.filter((c)=>c.status==='activo').length} activos</span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-sm">
                    {combos.filter((c) => c.status === 'activo').map((combo) => {
                      const normal = comboNormalPrice(combo, products)
                      const saving = round2(Math.max(0, normal - combo.price))
                      const available = comboAdditionalAvailable(combo, cart)
                      return (
                        <article key={combo.id} className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs">
                          <div className="flex items-start justify-between gap-gutter-xs">
                            <div>
                              <p className="font-title text-title-sm text-on-surface">{combo.name}</p>
                              <p className="font-body text-body-sm text-on-surface-variant">{(comboProductsOf(combo, products).map(productTitle).join(' + ')) || combo.products.join(' + ')}</p>
                            </div>
                            {available <= 0 && <span className="shrink-0 px-gutter-xs py-0.5 rounded-full bg-error-container text-on-error-container font-label text-label-sm">Sin stock</span>}
                          </div>
                          <div className="flex items-baseline gap-gutter-xs">
                            {normal > combo.price && <span className="font-mono text-mono-sm text-on-surface-variant line-through tabular-nums">{mxn(normal)}</span>}
                            <span className="font-title text-title-md text-primary tabular-nums">{mxn(combo.price)}</span>
                            {saving > 0 && <span className="font-label text-label-sm text-success">Ahorra {mxn(saving)}</span>}
                          </div>
                          <button type="button" disabled={available <= 0} onClick={() => addComboToCart(combo)} className={`mt-auto inline-flex items-center justify-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded font-label text-label-md ${available > 0 ? 'bg-primary text-on-primary hover:opacity-90' : 'bg-surface-container text-on-surface-variant cursor-not-allowed'}`}>
                            <span className="material-symbols-outlined text-label-lg" aria-hidden="true">add_shopping_cart</span>
                            <span>Agregar combo</span>
                          </button>
                        </article>
                      )
                    })}
                    {combos.filter((c) => c.status === 'activo').length === 0 && <p className="font-body text-body-sm text-on-surface-variant">No hay combos activos. Crea uno en <button type="button" onClick={()=>setActive('combos')} className="underline text-primary">Combos de salida</button>.</p>}
                  </div>
                </div>
              </div>

              <aside aria-label="Panel de cobro" className="lg:col-span-4 flex flex-col gap-gutter-md">
                <article className="p-gutter-lg rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-lg">
                  <div className="flex flex-col gap-gutter-sm">
                    <div className="flex items-center justify-between">
                      <span className="font-body text-body-md text-on-surface-variant">Subtotal ({cartItems} artículos)</span>
                      <span className="font-mono text-mono-md text-on-surface tabular-nums">{mxn(cartSubtotal)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-body text-body-md text-on-surface-variant">Descuentos</span>
                      <span className="font-mono text-mono-md text-success tabular-nums">-{mxn(cartDiscount)}</span>
                    </div>
                  </div>

                  <div className="p-gutter-md rounded bg-surface-container-low border border-outline-variant flex items-baseline justify-between">
                    <span className="font-title text-title-lg text-on-surface">Total a cobrar</span>
                    <span className="font-headline text-display-lg text-primary tabular-nums">{mxn(cartTotal)}</span>
                  </div>

                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-on-surface">Método de pago</span>
                    <div className="flex flex-col gap-gutter-xs" role="tablist" aria-label="Métodos de pago">
                      <div className="grid grid-cols-4 gap-gutter-xs">
                        {([['tarjeta','Tarjeta'],['transferencia','Transfer.'],['por_pagar','Por pagar'],['mixto','Mixto']] as const).map(([m, label]) => (
                          <button key={m} type="button" role="tab" aria-selected={payMethod === m} onClick={() => setPayMethod(m)} className={`py-gutter-sm px-gutter-xs rounded border font-label text-label-md text-center transition-colors ${payMethod === m ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'}`}>{label}</button>
                        ))}
                      </div>
                      <button type="button" role="tab" aria-selected={payMethod === 'efectivo'} onClick={() => setPayMethod('efectivo')} className={`w-full py-gutter-sm px-gutter-xs rounded border font-label text-label-md text-center transition-colors ${payMethod === 'efectivo' ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container-low'}`}>Efectivo</button>
                    </div>
                  </div>

                  {payMethod === 'efectivo' && (
                    <div className="flex flex-col gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-md text-on-surface">Monto recibido (MXN)</span>
                        <input ref={cashInputRef} type="number" step="0.50" value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} className="w-full px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-mono text-headline-md tabular-nums focus:border-primary focus:ring-1 focus:ring-primary" />
                      </label>
                      <div className="px-gutter-md py-gutter-sm rounded bg-success-95 border border-outline-variant flex items-center justify-between">
                        <span className="font-title text-title-md text-on-success-container">Cambio a entregar</span>
                        <span className="font-headline text-headline-md text-success tabular-nums">{mxn(Math.max(0, cashChange))}</span>
                      </div>
                    </div>
                  )}

                  {(payMethod === 'tarjeta' || payMethod === 'transferencia') && (
                    <div className="flex flex-col gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-md text-on-surface">Referencia / Folio de autorización</span>
                        <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Ej. AUT-849201" className="w-full px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-mono text-mono-md focus:border-primary focus:ring-1 focus:ring-primary" />
                      </label>
                    </div>
                  )}

                  {payMethod === 'por_pagar' && (
                    <div className="flex flex-col gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-md text-on-surface">Persona</span>
                        <select value={selectedPersonId} onChange={(e) => setSelectedPersonId(e.target.value)} className="w-full py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md">
                          <option value="">Selecciona persona</option>
                          {persons.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </select>
                      </label>
                      <div className="border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Agregar persona</span>
                        <input value={newPersonName} onChange={(e) => setNewPersonName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPerson(true) } }} placeholder="Nombre" className="w-full py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md" />
                        <button type="button" onClick={() => addPerson(true)} className="self-start px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm">Agregar persona</button>
                      </div>
                    </div>
                  )}

                  {payMethod === 'mixto' && (
                    <div className="flex flex-col gap-gutter-sm">
                      <div className="flex flex-col gap-gutter-xs">
                        {mixedPays.map((p, idx) => (
                          <div key={idx} className="grid grid-cols-12 gap-gutter-xs items-center">
                            <select aria-label={`Método de pago ${idx + 1}`} value={p.method} onChange={(e) => { const next=[...mixedPays]; next[idx]={...next[idx], method: e.target.value as 'efectivo'|'tarjeta'|'transferencia'}; setMixedPays(next) }} className="col-span-4 py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-label text-label-sm">
                              <option value="efectivo">Efectivo</option>
                              <option value="tarjeta">Tarjeta</option>
                              <option value="transferencia">Transferencia</option>
                            </select>
                            <input type="number" value={p.amount || ''} onChange={(e) => { const next=[...mixedPays]; next[idx]={...next[idx], amount: Number(e.target.value)}; setMixedPays(next) }} aria-label={`Monto ${idx + 1}`} className="col-span-4 py-gutter-xs px-gutter-sm rounded border border-outline-variant font-mono text-mono-sm tabular-nums" />
                            <input type="text" value={p.reference || ''} onChange={(e) => { const next=[...mixedPays]; next[idx]={...next[idx], reference: e.target.value}; setMixedPays(next) }} placeholder="Ref." aria-label={`Referencia ${idx + 1}`} className="col-span-3 py-gutter-xs px-gutter-sm rounded border border-outline-variant font-mono text-mono-sm" />
                            <button type="button" aria-label="Quitar fila de pago" onClick={() => setMixedPays((prev) => prev.filter((_, i) => i !== idx))} className="col-span-1 inline-flex items-center justify-center w-8 h-8 rounded bg-error-container text-on-error-container hover:bg-error hover:text-on-error">
                              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">delete</span>
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="flex items-center justify-between pt-gutter-xs">
                        <button type="button" onClick={() => setMixedPays((prev) => [...prev, { method: 'efectivo', amount: 0, reference: '' }])} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-success-container text-on-success-container font-label text-label-sm hover:bg-success hover:text-on-success">
                          <span className="material-symbols-outlined text-label-md" aria-hidden="true">add</span>
                          <span>Agregar pago</span>
                        </button>
                        <span className={`font-mono text-mono-sm tabular-nums ${mixedRemaining === 0 ? 'text-success' : 'text-error'}`}>Pagado: {mxn(mixedTotal)} · Faltante: {mxn(mixedRemaining)}</span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-col gap-gutter-sm pt-gutter-sm border-t border-outline-variant">
                    <button type="button" onClick={() => finalizeSale(false)} disabled={finalizingSale} className={`w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-md rounded bg-success text-on-success font-label text-title-md transition-opacity ${finalizingSale ? 'opacity-60 cursor-wait' : 'hover:opacity-90'}`}>
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">payments</span>
                      <span>{finalizingSale ? 'Registrando…' : 'Cobrar'}</span>
                    </button>
                    <button type="button" onClick={() => finalizeSale(true)} disabled={finalizingSale} className={`w-full inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg transition-colors ${finalizingSale ? 'opacity-60 cursor-wait' : 'hover:bg-primary-container'}`}>
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">print</span>
                      <span>Cobrar e imprimir ticket (Ctrl+P)</span>
                    </button>
                  </div>
                </article>
              </aside>
            </section>
          )}

          {active === 'ventas' && (() => {
            const q = salesQuery.trim().toLowerCase()
            const list = sales.filter((s) => {
              if (salesDate && s.date !== salesDate) return false
              if (salesStatus !== 'todos' && s.status !== salesStatus) return false
              if (salesMethod !== 'todos' && s.paymentMethod !== salesMethod) return false
              if (q) {
                const hay = `${s.folio} ${s.cashier} ${(s.lines||[]).map(l=>l.name+' '+l.barcode).join(' ')}`.toLowerCase()
                if (!hay.includes(q)) return false
              }
              return true
            }).sort((a,b)=> (b.date+b.time).localeCompare(a.date+a.time))
            const selected = sales.find((s)=>s.id===selectedSaleId) || list[0] || null
            const statusLabel = (st: string) => st === 'activa' ? 'Activa' : st === 'con_cambio' ? 'Con cambio' : 'Cancelada'
            const statusCls = (st: string) => st === 'activa' ? 'bg-success-container text-on-success-container' : st === 'con_cambio' ? 'bg-warning-container text-on-warning-container' : 'bg-error-container text-on-error-container'
            const methodLabel = (m: string) => m === 'por_pagar' ? 'Por pagar' : m === 'transferencia' ? 'Transferencia' : m.charAt(0).toUpperCase()+m.slice(1)
            return (
            <section className="flex flex-col gap-gutter-md">
              <section aria-label="Filtros de ventas" className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-wrap items-end justify-between gap-gutter-sm">
                <div className="flex flex-wrap items-end gap-gutter-sm flex-1">
                  <label className="flex flex-col gap-gutter-xs w-44">
                    <span className="font-label text-label-md text-on-surface">Folio / Producto</span>
                    <input type="search" value={salesQuery} onChange={(e)=>setSalesQuery(e.target.value)} placeholder="Ej. V-01034" className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-mono text-mono-sm text-on-surface" />
                  </label>
                  <label className="flex flex-col gap-gutter-xs w-40">
                    <span className="font-label text-label-md text-on-surface">Fecha</span>
                    <input type="date" value={salesDate} onChange={(e)=>setSalesDate(e.target.value)} className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-mono text-mono-sm text-on-surface" />
                  </label>
                  <label className="flex flex-col gap-gutter-xs w-36">
                    <span className="font-label text-label-md text-on-surface">Estado</span>
                    <select value={salesStatus} onChange={(e)=>setSalesStatus(e.target.value as any)} className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-body text-body-md text-on-surface">
                      <option value="todos">Todos</option>
                      <option value="activa">Activa</option>
                      <option value="con_cambio">Con cambio</option>
                      <option value="cancelada">Cancelada</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-gutter-xs w-36">
                    <span className="font-label text-label-md text-on-surface">Método</span>
                    <select value={salesMethod} onChange={(e)=>setSalesMethod(e.target.value as any)} className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-body text-body-md text-on-surface">
                      <option value="todos">Todos</option>
                      <option value="efectivo">Efectivo</option>
                      <option value="tarjeta">Tarjeta</option>
                      <option value="transferencia">Transferencia</option>
                      <option value="por_pagar">Por pagar</option>
                      <option value="mixto">Mixto</option>
                    </select>
                  </label>
                </div>
                <button type="button" onClick={()=>{ setSalesQuery(''); setSalesDate(''); setSalesStatus('todos'); setSalesMethod('todos') }} className="px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-label text-label-md hover:bg-surface-container-low">Limpiar</button>
              </section>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-gutter-md items-start">
                <div className="xl:col-span-8 overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse min-w-[760px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>{['Folio','Fecha / hora','Artículos','Total','Pago','Estado','Acciones'].map((h)=>(<th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>))}</tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {list.map((s) => (
                        <tr key={s.id} onClick={()=>setSelectedSaleId(s.id)} className={`hover:bg-surface-container-low cursor-pointer ${selected?.id===s.id ? 'bg-primary-95' : ''}`}>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{s.folio}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{s.date} {s.time}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm">{s.items}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-md font-medium">{mxn(s.total)}</td>
                          <td className="px-gutter-md py-gutter-sm font-body text-body-md">{methodLabel(s.paymentMethod)}</td>
                          <td className="px-gutter-md py-gutter-sm"><span className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${statusCls(s.status)}`}>{statusLabel(s.status)}</span></td>
                          <td className="px-gutter-md py-gutter-sm">
                            <div className="flex items-center gap-gutter-xs">
                              <button type="button" onClick={(e)=>{e.stopPropagation(); setSelectedSaleId(s.id)}} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Ver</button>
                              <button type="button" onClick={(e)=>{e.stopPropagation(); reprintSale(s)}} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Reimprimir</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {list.length===0 && <tr><td colSpan={7} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">No hay ventas con estos filtros.</td></tr>}
                    </tbody>
                  </table>
                </div>

                <div className="xl:col-span-4 flex flex-col gap-gutter-md">
                  <article className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <h2 className="font-title text-title-lg text-on-surface">Detalle de venta</h2>
                    {selected ? (
                      <>
                        <div className="grid grid-cols-2 gap-gutter-sm">
                          <div><p className="font-label text-label-sm text-on-surface-variant">Folio</p><p className="font-mono text-mono-md text-primary">{selected.folio}</p></div>
                          <div><p className="font-label text-label-sm text-on-surface-variant">Estado</p><span className={`inline-flex px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${statusCls(selected.status)}`}>{statusLabel(selected.status)}</span></div>
                          <div><p className="font-label text-label-sm text-on-surface-variant">Fecha/hora</p><p className="font-mono text-mono-sm">{selected.date} {selected.time}</p></div>
                          <div><p className="font-label text-label-sm text-on-surface-variant">Pago</p><p className="font-body text-body-md">{methodLabel(selected.paymentMethod)}</p></div>
                          <div><p className="font-label text-label-sm text-on-surface-variant">Total</p><p className="font-mono text-mono-md font-medium">{mxn(selected.total)}</p></div>
                        </div>
                        <div className="border-t border-outline-variant pt-gutter-sm">
                          <p className="font-label text-label-md text-on-surface mb-gutter-xs">Artículos</p>
                          {(selected.lines && selected.lines.length>0) ? (
                            <div className="flex flex-col gap-gutter-xs">
                              {selected.lines.map((l,i)=>(
                                <div key={i} className="flex items-start justify-between gap-gutter-sm font-body text-body-sm">
                                  <div className="min-w-0">
                                    <span className="text-on-surface">{l.quantity} x {productTitle({ brand: products.find((p) => p.id === l.productId)?.brand, name: l.name })}</span>
                                    {l.isCombo && <span className="ml-gutter-xs inline-flex px-gutter-xs py-0.5 rounded-full bg-primary-95 text-primary font-label text-label-sm">Combo</span>}
                                    {l.isCombo && <p className="font-body text-body-sm text-on-surface-variant">Normal {mxn((l.regularPrice ?? l.price) * l.quantity)} · Descuento -{mxn(l.discount * l.quantity)}</p>}
                                  </div>
                                  <span className="font-mono text-on-surface-variant shrink-0">{mxn(l.total)}</span>
                                </div>
                              ))}
                            </div>
                          ) : <p className="font-body text-body-md text-on-surface">Artículos: <span className="font-mono">{selected.items}</span></p>}
                        </div>
                        {selected.cancelReason && <div className="p-gutter-sm rounded bg-error-container text-on-error-container font-body text-body-sm">Motivo cancelación: {selected.cancelReason}{selected.cancelNote ? ` — ${selected.cancelNote}` : ''}</div>}
                        <div className="flex flex-wrap gap-gutter-sm pt-gutter-xs">
                          <button type="button" onClick={()=>reprintSale(selected)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Reimprimir</button>
                          {selected.status !== 'cancelada' && <button type="button" onClick={()=>{ setShowCancelFor(selected.id); setCancelReason(''); setCancelNote('') }} className="px-gutter-md py-gutter-sm rounded bg-error text-on-error font-label text-label-md">Cancelar venta</button>}
                          {selected.status === 'activa' && <button type="button" onClick={()=>{ const note = window.prompt('Motivo / detalle del cambio (obligatorio):',''); if(note && note.trim()) markSaleChanged(selected.id, note.trim()) }} className="px-gutter-md py-gutter-sm rounded bg-warning text-on-warning font-label text-label-md">Registrar cambio</button>}
                        </div>
                      </>
                    ) : <p className="font-body text-body-md text-on-surface-variant">Selecciona una venta.</p>}
                  </article>

                  {showCancelFor && (() => { const sv = sales.find(x=>x.id===showCancelFor); if(!sv) return null; return (
                    <article className="p-gutter-md rounded-md bg-surface-container-lowest border border-error flex flex-col gap-gutter-sm">
                      <h3 className="font-title text-title-md text-error">Cancelar {sv.folio}</h3>
                      <p className="font-body text-body-sm text-on-surface-variant">Esta aún no borra la venta. El stock se regresará por defecto.</p>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Motivo* (obligatorio)</span>
                        <input value={cancelReason} onChange={(e)=>setCancelReason(e.target.value)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md" placeholder="Ej. Error de captura" />
                      </label>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Notas</span>
                        <input value={cancelNote} onChange={(e)=>setCancelNote(e.target.value)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md" placeholder="Opcional" />
                      </label>
                      <div className="flex gap-gutter-sm justify-end">
                        <button type="button" onClick={()=>setShowCancelFor(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Volver</button>
                        <button type="button" onClick={()=>cancelSale(sv.id)} disabled={!cancelReason.trim()} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${cancelReason.trim() ? 'bg-error text-on-error' : 'bg-surface-container text-on-surface-variant cursor-not-allowed'}`}>Confirmar cancelación</button>
                      </div>
                    </article>
                  ) })()}
                </div>
              </div>
            </section>
            )
          })()}

          {active === 'productos' && (() => {
            const q = invQuery.trim().toLowerCase()
            const filtered = products.filter((p) => {
              if (invCategory !== 'todas' && p.category !== invCategory) return false
              if (invStatus === 'activos' && !p.active) return false
              if (invStatus === 'inactivos' && p.active) return false
              if (invStatus === 'bajo' && !(p.active && p.stock > 0 && p.stock <= p.minStock)) return false
              if (invStatus === 'agotado' && !(p.active && p.stock === 0)) return false
              if (q) {
                // Incluye "Marca · Nombre" para que las alertas y búsquedas por título encuentren el producto.
                const hay = `${productTitle(p)} ${p.name} ${p.barcode} ${p.category} ${p.brand || ''}`.toLowerCase()
                if (!hay.includes(q)) return false
              }
              return true
            })
            const inventoryValue = products.reduce((sum,p)=> sum + (p.stock * p.cost), 0)
            const low = products.filter((p)=>p.active && p.stock>0 && p.stock<=p.minStock)
            const out = products.filter((p)=>p.active && p.stock===0)
            const statusPill = (p: Product) => p.stock===0 ? <span className="px-gutter-sm py-gutter-xs rounded-full bg-error-container text-on-error-container font-label text-label-sm">Agotado</span>
              : p.stock<=p.minStock ? <span className="px-gutter-sm py-gutter-xs rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">Bajo stock</span>
              : <span className="px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-label text-label-sm">Normal</span>
            const supplierLabel = (p: Product) => p.supplier || 'Sin proveedor'
            const priorityRank = (p: Product) => (p.priority && p.priority >= 1 && p.priority <= 5 ? p.priority : 99)
            const createdTime = (p: Product) => (p.createdAt ? Date.parse(p.createdAt) || 0 : 0)
            const createdDateLabel = (p: Product) => {
              if (!p.createdAt) return 'Sin fecha'
              const date = new Date(p.createdAt)
              return Number.isNaN(date.getTime()) ? 'Sin fecha' : date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' })
            }
            const planSupplierOptions = Array.from(new Set([
              ...suppliers.map((s) => s.name),
              ...products.filter((p) => p.active && p.supplier).map((p) => p.supplier as string),
            ])).filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'))
            const planCandidates = products
              .filter((p) => {
                if (!p.active) return false
                if (!planShowAll && !(p.stock <= p.minStock)) return false
                if (planSupplier === 'todos') return true
                if (planSupplier === '__sin__') return !p.supplier
                return p.supplier === planSupplier
              })
              .sort((a, b) => {
                if (planSort === 'nombre') return productTitle(a).localeCompare(productTitle(b), 'es')
                if (planSort === 'creacion') return createdTime(b) - createdTime(a) || productTitle(a).localeCompare(productTitle(b), 'es')
                const stockOrder = (p: Product) => (p.stock === 0 ? 0 : p.stock <= p.minStock ? 1 : 2)
                return priorityRank(a) - priorityRank(b) || stockOrder(a) - stockOrder(b) || productTitle(a).localeCompare(productTitle(b), 'es')
              })
            const planGroups = new Map<string, Product[]>()
            for (const p of planCandidates) {
              const key = supplierLabel(p)
              const list = planGroups.get(key) || []
              list.push(p)
              planGroups.set(key, list)
            }
            const planGroupKeys = [...planGroups.keys()].sort((a, b) => {
              if (a === 'Sin proveedor') return 1
              if (b === 'Sin proveedor') return -1
              return a.localeCompare(b, 'es')
            })
            const renderPlanProduct = (p: Product) => {
              const suggested = Math.max(0, p.minStock - p.stock)
              const expiryInfo = p.expiryDate && isValidDateOnly(p.expiryDate)
                ? { label: p.expiryDate, daysLeft: daysUntil(p.expiryDate, TODAY) }
                : null
              return (
                <li key={p.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">
                  <div className="min-w-0 flex-1 flex flex-col gap-gutter-xs">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <span className="font-title text-title-md text-on-surface">{productTitle(p)}</span>
                      {p.stock === 0
                        ? <span className="px-gutter-sm py-0.5 rounded-full bg-error-container text-on-error-container font-label text-label-sm">Agotado</span>
                        : p.stock <= p.minStock
                          ? <span className="px-gutter-sm py-0.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">Bajo stock</span>
                          : <span className="px-gutter-sm py-0.5 rounded-full bg-success-container text-on-success-container font-label text-label-sm">Suficiente</span>}
                      <span className={`px-gutter-sm py-0.5 rounded-full font-label text-label-sm ${priorityRank(p) <= 2 ? 'bg-error-container text-on-error-container' : 'bg-surface-container text-on-surface-variant'}`}>{priorityLabel(p.priority)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-gutter-md gap-y-gutter-xs font-label text-label-sm text-on-surface-variant">
                      <span>Proveedor: <span className="text-on-surface">{supplierLabel(p)}</span></span>
                      <span>Stock: <span className={`font-mono ${p.stock === 0 ? 'text-error' : p.stock <= p.minStock ? 'text-warning' : 'text-success'}`}>{p.stock}</span> / mín. <span className="font-mono">{p.minStock}</span></span>
                      <span>Faltante sugerido: <span className="font-mono text-on-surface">{suggested > 0 ? suggested : 0}</span></span>
                      <span>Registrado: {createdDateLabel(p)}</span>
                      {expiryInfo && (
                        <span className={expiryInfo.daysLeft <= EXPIRY_ALERT_DAYS ? expiryInfo.daysLeft <= 0 ? 'text-error' : 'text-warning' : ''}>
                          Caducidad: {expiryInfo.label}{expiryInfo.daysLeft <= EXPIRY_ALERT_DAYS ? expiryInfo.daysLeft <= 0 ? ' (caducado)' : ` (en ${expiryInfo.daysLeft} día(s))` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                  <button type="button" onClick={() => openPurchaseForProduct(p)} aria-label={`Comprar ${productTitle(p)}`} className="shrink-0 inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">add_shopping_cart</span>
                    <span>Comprar</span>
                  </button>
                </li>
              )
            }
            const kardexRows = [
              ...purchases.flatMap((pu)=> pu.lines.map((l)=>({ date: pu.date, type:'Compra', ref: pu.folio, name:l.productName, entry:l.quantity, exit:0, user:'Admin', note: pu.supplier }))),
              ...sales.filter(s=>s.status!=='cancelada').flatMap((sa)=> (sa.lines||[]).map((l)=>({ date: `${sa.date} ${sa.time}`, type:'Venta', ref: sa.folio, name:l.name, entry:0, exit:l.quantity, user: sa.cashier, note:'' }))),
              ...sales.filter(s=>s.status==='cancelada').flatMap((sa)=> (sa.lines||[]).map((l)=>({ date: `${sa.date} ${sa.time}`, type:'Cancelación', ref: sa.folio, name:l.name, entry:l.quantity, exit:0, user: sa.cashier, note: sa.cancelReason||'Cancelación' }))),
              ...activity.filter(a=>a.detail==='Registro: ajuste inventario').map((a)=>({ date:`${a.date} ${a.time}`, type:'Ajuste', ref:a.ref, name:a.text, entry:0, exit:0, user:'Admin', note:a.text })),
            ].sort((a,b)=> b.date.localeCompare(a.date))
            return (
            <section className="flex flex-col gap-gutter-md">
              <div className="flex flex-wrap items-center justify-end gap-gutter-md">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <div className="px-gutter-md py-gutter-xs rounded bg-surface-container-lowest border border-outline-variant flex items-center gap-gutter-sm">
                    <span className="font-label text-label-md text-on-surface-variant">Valor inventario:</span>
                    <span className="font-mono text-title-md text-primary tabular-nums">{mxn(inventoryValue)}</span>
                  </div>
                  <button type="button" onClick={openNewProduct} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-success text-on-success font-label text-label-lg hover:opacity-90">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">add_circle</span>
                    <span>Nuevo producto</span>
                  </button>
                  <button type="button" onClick={() => { setInvTab('compras'); setShowPurchaseForm(true) }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:bg-primary-container">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">local_shipping</span>
                    <span>Nueva compra</span>
                  </button>
                  <button type="button" onClick={() => { setInvTab('proveedores'); openNewSupplier() }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-label text-label-lg hover:bg-surface-container-low">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">storefront</span>
                    <span>Nuevo proveedor</span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col">
                <div className="garpoz-tabs flex items-end gap-1 pl-2 overflow-x-auto" role="tablist" aria-label="Secciones de inventario">
                  {([
                    ['productos', 'inventory_2', 'Productos'],
                    ['movimientos', 'swap_vert', 'Movimientos'],
                    ['proveedores', 'storefront', 'Proveedores'],
                    ['compras', 'shopping_cart', 'Compras'],
                  ] as const).map(([key, icon, label]) => {
                    const selected = invTab === key
                    return (
                      <button key={key} type="button" role="tab" id={`inv-tab-${key}`} aria-selected={selected} aria-controls={`inv-panel-${key}`} onClick={() => setInvTab(key)}
                        className={`relative shrink-0 whitespace-nowrap inline-flex items-center gap-gutter-xs px-gutter-sm lg:px-gutter-md py-gutter-sm rounded-t-md border border-b-0 font-label text-label-lg transition-colors ${selected ? 'z-10 -mb-px border-outline-variant border-t-[3px] border-t-primary bg-surface-container-lowest text-primary' : 'border-outline-variant bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface'}`}>
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">{icon}</span>
                        <span>{label}</span>
                      </button>
                    )
                  })}
                </div>
                <div role="tabpanel" id={`inv-panel-${invTab}`} aria-labelledby={`inv-tab-${invTab}`} className="relative rounded-b-md rounded-tr-md border border-outline-variant bg-surface-container-lowest p-gutter-md flex flex-col gap-gutter-md">
              {invTab === 'productos' && (<>
                <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant flex flex-wrap items-end justify-between gap-gutter-sm">
                  <div className="flex flex-wrap items-end gap-gutter-sm flex-1">
                    <label className="flex-1 min-w-64 flex flex-col gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Buscar producto (SICAR / nombre)</span>
                      <input type="search" value={invQuery} onChange={(e)=>setInvQuery(e.target.value)} placeholder="Nombre, código de barras o categoría..." className="w-full px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-body text-body-md" />
                    </label>
                    <label className="flex flex-col gap-gutter-xs w-40">
                      <span className="font-label text-label-md text-on-surface">Categoría</span>
                      <select value={invCategory} onChange={(e)=>setInvCategory(e.target.value)} className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-body text-body-md text-on-surface">
                        <option value="todas">Todas</option>
                        {categories.map((c)=><option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                    <label className="flex flex-col gap-gutter-xs w-40">
                      <span className="font-label text-label-md text-on-surface">Estado</span>
                      <select value={invStatus} onChange={(e)=>setInvStatus(e.target.value as any)} className="py-gutter-sm px-gutter-sm rounded bg-surface-container-lowest border border-outline-variant font-body text-body-md text-on-surface">
                        <option value="todos">Todos</option>
                        <option value="activos">Activos</option>
                        <option value="bajo">Bajo stock</option>
                        <option value="agotado">Agotados</option>
                        <option value="inactivos">Inactivos</option>
                      </select>
                    </label>
                  </div>
                  <div className="flex items-center gap-gutter-xs">
                    <button type="button" onClick={()=>setInvStatus('todos')} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${invStatus==='todos'?'bg-primary text-on-primary':'bg-surface-container-lowest border border-outline-variant'}`}>Todos</button>
                    <button type="button" onClick={()=>setInvStatus('bajo')} className="px-gutter-md py-gutter-sm rounded bg-warning-container text-on-warning-container font-label text-label-md">Bajo stock ({low.length})</button>
                    <button type="button" onClick={()=>setInvStatus('agotado')} className="px-gutter-md py-gutter-sm rounded bg-error-container text-on-error-container font-label text-label-md">Agotados ({out.length})</button>
                  </div>
                </div>

                <div className="w-full overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse min-w-[980px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>
                        {['Producto','Código de barras','Categoría','Precio / Costo','Stock / Mín.','Valor inv.','Estado','Acciones'].map((h, i)=>(<th key={h} className={`px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant ${i>=3 && i<=5 ? 'text-right' : i===7 ? 'text-center' : 'text-left'}`}>{h}</th>))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {filtered.map((p) => (
                        <tr key={p.id} className="hover:bg-surface-container-low">
                          <td className="px-gutter-md py-gutter-sm align-middle"><div className="flex flex-col"><span className="font-title text-title-md text-on-surface">{productTitle(p)}</span><span className="font-label text-label-sm text-on-surface-variant">{p.category} · {p.supplier || 'Sin proveedor'}</span></div></td>
                          <td className="px-gutter-md py-gutter-sm align-middle font-mono text-mono-sm text-on-surface-variant">{p.barcode || '—'}</td>
                          <td className="px-gutter-md py-gutter-sm align-middle font-body text-body-md">{p.category}</td>
                          <td className="px-gutter-md py-gutter-sm align-middle text-right"><div className="font-mono text-mono-md text-on-surface font-medium">{mxn(p.salePrice)}</div><div className="font-mono text-mono-sm text-on-surface-variant">Costo: {mxn(p.cost)}</div></td>
                          <td className="px-gutter-md py-gutter-sm align-middle text-right font-mono text-mono-md"><span className={p.stock===0?'text-error':p.stock<=p.minStock?'text-warning':'text-on-surface'}>{p.stock}</span> <span className="text-on-surface-variant">/ {p.minStock}</span></td>
                          <td className="px-gutter-md py-gutter-sm align-middle text-right font-mono text-mono-md">{mxn(p.stock * p.cost)}</td>
                          <td className="px-gutter-md py-gutter-sm align-middle">{statusPill(p)}</td>
                          <td className="px-gutter-md py-gutter-sm align-middle">
                            <div className="flex items-center justify-center gap-gutter-xs">
                              <button type="button" title="Acciones del producto" aria-label={`Acciones de ${p.name}`} aria-haspopup="dialog" onClick={()=>openProductActions(p)} className="inline-flex items-center gap-gutter-xs h-9 px-gutter-sm rounded border border-outline-variant text-on-surface font-label text-label-sm hover:bg-surface-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">more_horiz</span>
                                <span>Acciones</span>
                              </button>
                              <button type="button" title="Ajustar stock (pide contraseña)" aria-label={`Ajustar stock de ${p.name}`} onClick={()=>requestPassword({ kind: 'stock', productId: p.id, mode: 'ajuste' })} className="inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant text-on-surface hover:bg-surface-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">tune</span>
                              </button>
                              <button type="button" title="Registrar entrada (pide contraseña)" aria-label={`Registrar entrada de ${p.name}`} onClick={()=>requestPassword({ kind: 'stock', productId: p.id, mode: 'entrada' })} className="inline-flex items-center justify-center w-9 h-9 rounded bg-success text-on-success hover:opacity-90">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {filtered.length===0 && <tr><td colSpan={8} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">No hay productos con estos filtros.</td></tr>}
                    </tbody>
                  </table>
                </div>

                <article className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-md">
                  <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                    <div>
                      <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                        <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">shopping_cart</span>
                        <span>Productos a comprar</span>
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-variant">Lista de reabasto por proveedor. Cambia el orden por nombre, creación o prioridad y registra la compra con un clic.</p>
                    </div>
                    <span className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container-lowest border border-outline-variant font-label text-label-sm text-on-surface-variant">{planCandidates.length} producto(s)</span>
                  </div>
                  <div className="flex flex-wrap items-end gap-gutter-sm">
                    <label className="flex flex-col gap-gutter-xs min-w-44">
                      <span className="font-label text-label-sm text-on-surface-variant">Proveedor</span>
                      <select aria-label="Filtrar por proveedor" value={planSupplier} onChange={(e) => setPlanSupplier(e.target.value)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                        <option value="todos">Todos los proveedores</option>
                        {planSupplierOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                        <option value="__sin__">Sin proveedor</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-gutter-xs min-w-44">
                      <span className="font-label text-label-sm text-on-surface-variant">Ordenar por</span>
                      <select aria-label="Ordenar lista de compras" value={planSort} onChange={(e) => setPlanSort(e.target.value as 'prioridad' | 'nombre' | 'creacion')} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                        <option value="prioridad">Prioridad de compra</option>
                        <option value="nombre">Nombre (A-Z)</option>
                        <option value="creacion">Creación (más reciente)</option>
                      </select>
                    </label>
                    <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface py-gutter-sm cursor-pointer">
                      <input type="checkbox" checked={planGroupBySupplier} onChange={(e) => setPlanGroupBySupplier(e.target.checked)} />
                      <span>Separar por proveedor</span>
                    </label>
                    <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm text-on-surface py-gutter-sm cursor-pointer">
                      <input type="checkbox" checked={planShowAll} onChange={(e) => setPlanShowAll(e.target.checked)} />
                      <span>Mostrar todos los productos activos</span>
                    </label>
                  </div>
                  {planCandidates.length === 0 ? (
                    <p className="font-body text-body-md text-on-surface-variant p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">{planShowAll ? 'No hay productos activos con estos filtros.' : 'Sin faltantes por ahora. Todo el inventario está por encima del stock mínimo.'}</p>
                  ) : planGroupBySupplier ? (
                    <div className="flex flex-col gap-gutter-md">
                      {planGroupKeys.map((supplierName) => {
                        const group = planGroups.get(supplierName) || []
                        return (
                          <section key={supplierName} aria-label={`Productos a comprar de ${supplierName}`} className="flex flex-col gap-gutter-xs">
                            <div className="flex items-center justify-between gap-gutter-sm">
                              <h4 className="font-label text-label-lg text-on-surface flex items-center gap-gutter-xs">
                                <span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">storefront</span>
                                <span>{supplierName}</span>
                              </h4>
                              <span className="font-label text-label-sm text-on-surface-variant">{group.length} producto(s)</span>
                            </div>
                            <ul className="flex flex-col gap-gutter-xs">{group.map(renderPlanProduct)}</ul>
                          </section>
                        )
                      })}
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-gutter-xs">{planCandidates.map(renderPlanProduct)}</ul>
                  )}
                </article>
              </>)}

              {invTab === 'proveedores' && (
                <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-container-low border-b border-outline-variant"><tr>{['Proveedor', 'Días de visita'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-outline-variant">{suppliers.map((sup) => (<tr key={sup.id} className="hover:bg-surface-container-low"><td className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface">{sup.name}</td><td className="px-gutter-md py-gutter-sm font-body text-body-md">{sup.visitDays || '—'}</td></tr>))}</tbody>
                  </table>
                </div>
              )}

              {invTab === 'compras' && (
                <>
                <div className="flex flex-wrap items-center gap-gutter-xs" role="tablist" aria-label="Tipo de movimiento">
                  <button type="button" role="tab" aria-selected={purchaseTab==='listado'} onClick={()=>setPurchaseTab('listado')} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${purchaseTab==='listado'?'bg-primary text-on-primary':'bg-surface-container-lowest border border-outline-variant text-on-surface'}`}>Compras</button>
                  <button type="button" role="tab" aria-selected={purchaseTab==='borradores'} onClick={()=>setPurchaseTab('borradores')} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${purchaseTab==='borradores'?'bg-primary text-on-primary':'bg-surface-container-lowest border border-outline-variant text-on-surface'}`}>Borradores</button>
                </div>
                {purchaseTab === 'listado' ? (
                  <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                    <table className="w-full text-left border-collapse min-w-[760px]">
                      <thead className="bg-surface-container-low border-b border-outline-variant"><tr>{['Folio','Proveedor','Fecha','Líneas','Total','Estado','Acción'].map(h=><th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                      <tbody className="divide-y divide-outline-variant">
                        {purchases.filter(pu=>pu.status!=='borrador').map(pu=>(
                          <tr key={pu.id} className="hover:bg-surface-container-low">
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{pu.folio}</td>
                            <td className="px-gutter-md py-gutter-sm font-body text-body-md">{pu.supplier}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{pu.date}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm" title={pu.lines.map((l) => `${l.quantity}× ${purchaseLineTitle(l, products)}${l.expiryDate ? ` · caduca ${l.expiryDate}` : ''}`).join('\n')}>{pu.lines.length}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-md font-medium">{mxn(pu.total)}</td>
                            <td className="px-gutter-md py-gutter-sm"><span className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${pu.status === 'cancelada' ? 'bg-error-container text-on-error-container' : 'bg-success-container text-on-success-container'}`}>{pu.status}</span></td>
                            <td className="px-gutter-md py-gutter-sm">
                              <button type="button" onClick={()=>setPurchaseToDeleteId(pu.id)} aria-label={`Eliminar compra ${pu.folio}`} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-error text-error font-label text-label-sm hover:bg-error-container">
                                <span className="material-symbols-outlined text-label-lg" aria-hidden="true">delete</span>
                                <span>Eliminar</span>
                              </button>
                            </td>
                          </tr>
                        ))}
                        {purchases.filter(pu=>pu.status!=='borrador').length===0 && <tr><td colSpan={7} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">No hay compras.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                    <table className="w-full text-left border-collapse min-w-[760px]">
                      <thead className="bg-surface-container-low border-b border-outline-variant"><tr>{['Folio','Proveedor','Fecha','Líneas','Total','Estado','Acción'].map(h=><th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                      <tbody className="divide-y divide-outline-variant">
                        {purchases.filter(pu=>pu.status==='borrador').map(pu=>(
                          <tr key={pu.id} className="hover:bg-surface-container-low">
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{pu.folio}</td>
                            <td className="px-gutter-md py-gutter-sm font-body text-body-md">{pu.supplier}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{pu.date}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm" title={pu.lines.map((l) => `${l.quantity}× ${purchaseLineTitle(l, products)}${l.expiryDate ? ` · caduca ${l.expiryDate}` : ''}`).join('\n')}>{pu.lines.length}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-md font-medium">{mxn(pu.total)}</td>
                            <td className="px-gutter-md py-gutter-sm"><span className="px-gutter-sm py-gutter-xs rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">{pu.status}</span></td>
                            <td className="px-gutter-md py-gutter-sm">
                              <div className="flex flex-wrap items-center gap-gutter-xs">
                                <button type="button" onClick={()=>receiveDraft(pu.id)} className="px-gutter-sm py-gutter-xs rounded bg-success text-on-success font-label text-label-sm">Recibir</button>
                                <button type="button" onClick={()=>setPurchaseToDeleteId(pu.id)} aria-label={`Eliminar borrador ${pu.folio}`} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-error text-error font-label text-label-sm hover:bg-error-container">
                                  <span className="material-symbols-outlined text-label-lg" aria-hidden="true">delete</span>
                                  <span>Eliminar</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {purchases.filter(pu=>pu.status==='borrador').length===0 && <tr><td colSpan={7} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">No hay borradores.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                )}
                </>
              )}

              {invTab === 'movimientos' && (
                <>
                  <div>
                    <h3 className="font-title text-title-md text-on-surface">Kardex de movimientos</h3>
                    <p className="font-body text-body-sm text-on-surface-variant">Entradas y salidas de inventario por compras, ventas, cancelaciones y ajustes.</p>
                  </div>
                <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>{['Fecha/hora','Tipo','Referencia','Producto / detalle','Entrada','Salida','Usuario','Nota'].map(h=><th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {kardexRows.map((k, i) => (
                        <tr key={i} className="hover:bg-surface-container-low">
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{k.date}</td>
                          <td className="px-gutter-md py-gutter-sm font-label text-label-sm">{k.type}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{k.ref}</td>
                          <td className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface">{k.name}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-success">{k.entry || '—'}</td>
                          <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-error">{k.exit || '—'}</td>
                          <td className="px-gutter-md py-gutter-sm font-body text-body-md">{k.user}</td>
                          <td className="px-gutter-md py-gutter-sm font-body text-body-sm text-on-surface-variant">{k.note || '—'}</td>
                        </tr>
                      ))}
                      {kardexRows.length===0 && <tr><td colSpan={8} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">Sin movimientos.</td></tr>}
                    </tbody>
                  </table>
                </div>
                </>
              )}

                </div>
              </div>

              {showProductForm && (
                <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={editingProductId ? 'Editar producto' : 'Nuevo producto'} onClick={(e)=>{ if(e.target===e.currentTarget) closeProductForm() }}>
                  <div className="w-full max-w-4xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                    <div className="flex items-center justify-between gap-gutter-md">
                      <div>
                        <h3 className="font-title text-title-lg text-on-surface">{editingProductId ? 'Editar producto' : 'Nuevo producto'}</h3>
                        <p className="font-body text-body-md text-on-surface-variant">{editingProductId ? 'Corrige nombre, categoría, marca, precios, unidad o fechas. El proveedor y las existencias se conservan.' : 'Completa los datos para registrar un producto.'}</p>
                      </div>
                      <button type="button" onClick={closeProductForm} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                      </button>
                    </div>
                    <form onSubmit={(e)=>{ if (handleSubmitProduct(e)) { closeProductForm(); setInvTab('productos') } }} className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                      <div className="flex flex-col gap-gutter-xs">
                        <Input label="Nombre*" value={productForm.name} onChange={(v) => setProductForm({ ...productForm, name: v })} required />
                        {duplicateFormName && <p role="status" className="font-body text-body-sm text-warning">Ya existe un producto llamado «{duplicateFormName.name}».</p>}
                      </div>
                      <div className="flex flex-col gap-gutter-xs">
                        <Input label="Código de barras" value={productForm.barcode} onChange={handleProductBarcodeChange} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleProductBarcodeChange(productForm.barcode) } }} />
                        {duplicateFormBarcode ? (
                          <p role="status" className="font-body text-body-sm text-error">Código ya registrado en «{duplicateFormBarcode.name}» ({duplicateFormBarcode.barcode}). No se puede repetir.</p>
                        ) : (
                          <span className="font-body text-body-sm text-on-surface-variant">Escanea o escribe el código; se avisa al instante si ya existe.</span>
                        )}
                      </div>
                      <SuggestInput label="Categoría*" value={productForm.category} onChange={(v) => setProductForm({ ...productForm, category: v })} options={categories} listId="product-category-options" placeholder="Escribe o elige una categoría" required />
                      <SuggestInput label="Marca" value={productForm.brand} onChange={(v) => setProductForm({ ...productForm, brand: v })} options={brandOptions} listId="product-brand-options" placeholder={brandOptions.length > 0 ? 'Elige una marca o escribe una nueva' : 'Ej. Ruffles, Bimbo, Coca-Cola'} />
                      {editingProductId ? (
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Proveedor (se conserva)</span>
                          <span className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container text-body-md text-on-surface-variant flex items-center gap-gutter-xs min-h-[42px]">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">lock</span>
                            <span>{productForm.supplier || '—'}</span>
                          </span>
                        </label>
                      ) : (
                        <SuggestInput label="Proveedor*" value={productForm.supplier} onChange={(v) => setProductForm({ ...productForm, supplier: v })} options={suppliers.map((s) => s.name)} listId="product-supplier-options" placeholder="Escribe o elige un proveedor" required />
                      )}
                      <Select label="Unidad*" value={productForm.unit} onChange={(v) => setProductForm({ ...productForm, unit: v })} options={UNITS} required />
                      <Input label="Precio venta*" type="number" value={productForm.salePrice} onChange={(v) => setProductForm({ ...productForm, salePrice: v })} required />
                      <Input label="Costo" type="number" value={productForm.cost} onChange={(v) => setProductForm({ ...productForm, cost: v })} />
                      {editingProductId ? (
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Existencias (se conservan)</span>
                          <span className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container font-mono text-mono-md text-on-surface-variant flex items-center min-h-[42px]">{productForm.stock} {productForm.unit === 'g' || productForm.unit === 'kg' ? 'g/kg' : productForm.unit === 'ml' || productForm.unit === 'litro' ? 'ml/L' : ''}</span>
                        </label>
                      ) : (
                        <Input label="Existencias" type="number" value={productForm.stock} onChange={(v) => setProductForm({ ...productForm, stock: v })} />
                      )}
                      <Input label="Stock mínimo*" type="number" value={productForm.minStock} onChange={(v) => setProductForm({ ...productForm, minStock: v })} required />
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Prioridad de compra</span>
                        <select value={productForm.priority} onChange={(e) => setProductForm({ ...productForm, priority: e.target.value })} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                          <option value="">Sin prioridad</option>
                          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={String(n)}>{priorityLabel(n)}</option>)}
                        </select>
                      </label>
                      <Input label="Fecha de compra" type="date" value={productForm.purchaseDate} onChange={(v) => setProductForm({ ...productForm, purchaseDate: v })} />
                      <Input label="Caducidad" type="date" value={productForm.expiryDate} onChange={(v) => setProductForm({ ...productForm, expiryDate: v })} />
                      <p className="md:col-span-3 font-body text-body-sm text-on-surface-variant">{editingProductId ? 'El proveedor, las existencias y el estado del producto no cambian al editar esta información. Para existencias usa Ajustar stock o Registrar entrada.' : 'Si escribes una categoría, proveedor o marca que aún no existe, se registra automáticamente en su catálogo. La prioridad de compra (1 urgente a 5 mínima) ordena la lista de productos a comprar.'}</p>
                      <div className="md:col-span-3 flex justify-end gap-gutter-sm">
                        <button type="button" onClick={closeProductForm} className="px-gutter-lg py-gutter-sm rounded border border-outline-variant font-label text-label-lg">Cancelar</button>
                        <button type="submit" className="px-gutter-lg py-gutter-sm rounded bg-success text-on-success font-label text-label-lg">{editingProductId ? 'Guardar cambios' : 'Guardar producto'}</button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {actionProductId && (() => {
                const p = products.find((x) => x.id === actionProductId)
                if (!p) return null
                return (
                  <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={`Acciones de ${p.name}`} onClick={(e)=>{ if(e.target===e.currentTarget) setActionProductId(null) }}>
                    <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                      <div className="flex items-start justify-between gap-gutter-sm">
                        <div>
                          <h3 className="font-title text-title-lg text-on-surface">Acciones</h3>
                          <p className="font-body text-body-md text-on-surface-variant">{productTitle(p)}</p>
                        </div>
                        <button type="button" onClick={() => setActionProductId(null)} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                        </button>
                      </div>
                      <p className="font-body text-body-sm text-on-surface-variant">Proveedor: <span className="text-on-surface">{p.supplier || '—'}</span> · Existencias: <span className="font-mono text-on-surface">{p.stock}</span>. El proveedor y las existencias no se modifican aquí.</p>
                      <div className="p-gutter-md rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
                        <p className="font-label text-label-md text-on-surface">Cambio rápido de precio y costo</p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                          <Input label="Precio de venta*" type="number" value={quickPrice} onChange={setQuickPrice} />
                          <Input label="Costo" type="number" value={quickCost} onChange={setQuickCost} />
                        </div>
                        <div className="flex justify-end">
                          <button type="button" onClick={saveQuickPriceCost} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90">Guardar precio y costo</button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          <button type="button" onClick={() => openEditProduct(p)} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-primary text-primary font-label text-label-md hover:bg-primary-95">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">edit</span>
                            <span>Editar información del producto</span>
                          </button>
                          <button type="button" onClick={() => { setActionProductId(null); requestPassword({ kind: 'delete', productId: p.id }) }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-error text-error font-label text-label-md hover:bg-error-container">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                            <span>Eliminar producto</span>
                          </button>
                        </div>
                        <button type="button" onClick={() => setActionProductId(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                      </div>
                    </div>
                  </div>
                )
              })()}

              {adjustProductId && (() => { const p = products.find(x=>x.id===adjustProductId); if(!p) return null; const qty = Number(adjustQty||0); const next = adjustType==='aumentar' ? p.stock + qty : adjustType==='disminuir' ? p.stock - qty : qty; return (
                <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={adjustMode === 'entrada' ? 'Registrar entrada' : 'Ajustar stock'}>
                  <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                    <h3 className="font-title text-title-lg text-on-surface">{adjustMode === 'entrada' ? 'Registrar entrada' : 'Ajustar stock'} — {productTitle(p)}</h3>
                    <p className="font-body text-body-md text-on-surface-variant">Stock actual: <span className="font-mono text-on-surface">{p.stock}</span></p>
                    <label className="flex flex-col gap-gutter-xs"><span className="font-label text-label-sm text-on-surface-variant">Tipo</span>
                      <select value={adjustType} onChange={(e)=>setAdjustType(e.target.value as any)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md">
                        <option value="aumentar">Aumentar</option>
                        <option value="disminuir">Disminuir</option>
                        <option value="conteo">Conteo físico (stock final)</option>
                      </select>
                    </label>
                    <Input label={adjustType==='conteo' ? 'Stock final*' : 'Cantidad*'} type="number" value={adjustQty} onChange={setAdjustQty} required />
                    <Input label="Motivo* (obligatorio)" value={adjustReason} onChange={setAdjustReason} required />
                    <p className={`font-body text-body-md ${next < 0 ? 'text-error' : 'text-on-surface'}`}>Vista previa: stock resultante = <span className="font-mono font-medium">{Number.isFinite(next) ? next : p.stock}</span>{next < 0 ? ' (no permitido)' : ''}</p>
                    <div className="flex justify-end gap-gutter-sm">
                      <button type="button" onClick={()=>setAdjustProductId(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                      <button type="button" onClick={applyStockAdjust} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md">{adjustMode === 'entrada' ? 'Registrar entrada' : 'Aplicar ajuste'}</button>
                    </div>
                  </div>
                </div>
              ) })()}
            </section>
            )
          })()}

          {showPurchaseForm && (() => {
            const purchaseTotal = round2(purchaseForm.lines.reduce((sum, l) => sum + Number(l.quantity || 0) * Number(l.unitCost || 0), 0))
            const purchaseUnits = purchaseForm.lines.reduce((sum, l) => sum + (Number(l.quantity) || 0), 0)
            const validLines = purchaseForm.lines.filter((l) => l.productId).length
            const updateLine = (idx: number, patch: Partial<PurchaseFormLine>) => {
              const lines = [...purchaseForm.lines]
              lines[idx] = { ...lines[idx], ...patch }
              setPurchaseForm({ ...purchaseForm, lines })
            }
            return (
              <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-md lg:p-gutter-lg" role="dialog" aria-modal="true" aria-label="Nueva compra" onClick={(e)=>{ if(e.target===e.currentTarget) closePurchaseForm() }}>
                <div className="w-full max-w-5xl max-h-[92dvh] overflow-y-auto rounded-lg bg-surface-container-lowest border border-outline-variant shadow-xl flex flex-col">
                  <div className="sticky top-0 z-10 bg-surface-container-lowest border-b border-outline-variant px-gutter-md lg:px-gutter-lg py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md rounded-t-lg">
                    <div className="flex items-center gap-gutter-sm min-w-0">
                      <span className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-primary text-on-primary shrink-0" aria-hidden="true">
                        <span className="material-symbols-outlined text-title-lg">local_shipping</span>
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-title text-title-lg text-on-surface">Nueva compra</h3>
                        <p className="font-body text-body-sm text-on-surface-variant">Registra la compra de productos a un proveedor. <span className="font-medium text-on-surface">{validLines} producto(s)</span> · <span className="font-mono">{purchaseUnits}</span> unidad(es)</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-gutter-sm">
                      <div className="hidden sm:flex flex-col items-end rounded-md border border-outline-variant bg-surface-container-low px-gutter-md py-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Total</span>
                        <span className="font-mono text-title-lg text-primary font-semibold tabular-nums">{mxn(purchaseTotal)}</span>
                      </div>
                      <button type="button" onClick={closePurchaseForm} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                      </button>
                    </div>
                  </div>

                  <div className="p-gutter-md lg:p-gutter-lg flex flex-col gap-gutter-md">
                    <section className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                      <p className="font-label text-label-md text-on-surface flex items-center gap-gutter-xs">
                        <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">receipt_long</span>
                        <span>Datos de la compra</span>
                      </p>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                        <SuggestInput label="Proveedor*" value={purchaseForm.supplier} onChange={(v) => setPurchaseForm({ ...purchaseForm, supplier: v })} options={suppliers.map((s) => s.name)} listId="purchase-supplier-options" placeholder="Escribe o elige un proveedor" required />
                        <Input label="Fecha de recepción*" type="date" value={purchaseForm.date} onChange={(v) => setPurchaseForm({ ...purchaseForm, date: v })} required />
                        <div className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Estado*</span>
                          <div className="grid grid-cols-2 gap-gutter-xs" role="group" aria-label="Estado de la compra">
                            {([['recibida', 'Recibida', 'inventory_2'], ['borrador', 'Borrador', 'edit_note']] as const).map(([value, label, icon]) => (
                              <button
                                key={value}
                                type="button"
                                aria-pressed={purchaseForm.status === value}
                                onClick={() => setPurchaseForm({ ...purchaseForm, status: value })}
                                className={`inline-flex items-center justify-center gap-gutter-xs py-gutter-sm px-gutter-sm rounded border font-label text-label-md transition-colors ${purchaseForm.status === value ? value === 'recibida' ? 'border-success bg-success-container text-on-success-container' : 'border-warning bg-warning-container text-on-warning-container' : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant hover:bg-surface-container'}`}
                              >
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">{icon}</span>
                                <span>{label}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </section>

                    <section className="flex flex-col gap-gutter-sm">
                      <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                        <div>
                          <p className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                            <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">shopping_basket</span>
                            <span>Productos de la compra</span>
                          </p>
                          <p className="font-body text-body-sm text-on-surface-variant">Busca por marca, nombre o código de barras. La caducidad es opcional por producto: avisamos 14 días antes y al llegar la fecha.</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          <button type="button" onClick={() => setPurchaseForm({ ...purchaseForm, lines: [...purchaseForm.lines, { productId: '', lookup: '', quantity: 1, unitCost: 0, expiryDate: '' }] })} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-label text-label-md hover:bg-surface-container">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
                            <span>Agregar producto</span>
                          </button>
                          <button type="button" onClick={() => { setPurchaseNewProductOpen((v) => !v); setPurchaseNewProduct((p) => ({ ...p, supplier: p.supplier || purchaseForm.supplier })) }} aria-expanded={purchaseNewProductOpen} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-primary text-primary font-label text-label-md hover:bg-primary-95">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">new_label</span>
                            <span>Crear producto nuevo</span>
                          </button>
                        </div>
                      </div>
                      <datalist id="purchase-products">
                        {products.map((p) => <option key={p.id} value={productTitle(p)}>{p.barcode ? `${p.barcode}${p.brand ? ` · ${p.brand}` : ''}` : (p.brand || p.name)}</option>)}
                      </datalist>
                      {purchaseNewProductOpen && (
                        <div className="p-gutter-md rounded-md border-2 border-dashed border-primary/50 bg-primary-95/40 flex flex-col gap-gutter-sm">
                          <div className="flex items-start justify-between gap-gutter-sm">
                            <div>
                              <p className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                                <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">new_label</span>
                                <span>Nuevo producto</span>
                                <span className="px-gutter-xs py-0.5 rounded-full bg-primary text-on-primary font-label text-label-sm">Se agrega a esta compra</span>
                              </p>
                              <p className="font-body text-body-sm text-on-surface-variant">Se registra el producto y se agrega automáticamente a la lista de esta compra. Su existencia inicial es 0 y aumenta al recibir la compra.</p>
                            </div>
                            <button type="button" onClick={() => setPurchaseNewProductOpen(false)} aria-label="Cerrar formulario de nuevo producto" className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                            </button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-gutter-sm">
                            <Input label="Nombre*" value={purchaseNewProduct.name} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, name: v })} required />
                            <div className="flex flex-col gap-gutter-xs">
                              <Input label="Código de barras" value={purchaseNewProduct.barcode} onChange={handlePurchaseNewBarcodeChange} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handlePurchaseNewBarcodeChange(purchaseNewProduct.barcode) } }} />
                              {duplicatePurchaseBarcode && <p role="status" className="font-body text-body-sm text-error">Código ya registrado en «{duplicatePurchaseBarcode.name}». Usa el producto existente o cambia el código.</p>}
                            </div>
                            <SuggestInput label="Categoría*" value={purchaseNewProduct.category} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, category: v })} options={categories} listId="purchase-new-category-options" placeholder="Escribe o elige una categoría" required />
                            <SuggestInput label="Marca" value={purchaseNewProduct.brand} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, brand: v })} options={brandOptions} listId="purchase-new-brand-options" placeholder={brandOptions.length > 0 ? 'Elige una marca o escribe una nueva' : 'Ej. Ruffles, Bimbo'} />
                            <SuggestInput label="Proveedor*" value={purchaseNewProduct.supplier || purchaseForm.supplier} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, supplier: v })} options={suppliers.map((s) => s.name)} listId="purchase-new-supplier-options" placeholder="Escribe o elige un proveedor" required />
                            <Input label="Precio venta*" type="number" value={purchaseNewProduct.salePrice} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, salePrice: v })} required />
                            <Input label="Costo unitario*" type="number" value={purchaseNewProduct.cost} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, cost: v })} required />
                            <Input label="Stock mínimo" type="number" value={purchaseNewProduct.minStock} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, minStock: v })} />
                            <Select label="Unidad" value={purchaseNewProduct.unit} onChange={(v) => setPurchaseNewProduct({ ...purchaseNewProduct, unit: v })} options={UNITS} />
                          </div>
                          <div className="flex flex-wrap justify-end gap-gutter-sm">
                            <button type="button" onClick={() => setPurchaseNewProductOpen(false)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-label text-label-md">Cancelar</button>
                            <button type="button" onClick={addNewProductToPurchase} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-success text-on-success font-label text-label-md hover:opacity-90">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">add_box</span>
                              <span>Crear y agregar a la compra</span>
                            </button>
                          </div>
                        </div>
                      )}
                      {purchaseForm.lines.length === 0 && (
                        <div className="rounded-md border border-dashed border-outline-variant bg-surface-container-low p-gutter-lg text-center font-body text-body-md text-on-surface-variant">
                          Sin productos en la compra. Usa “Agregar producto” o “Crear producto nuevo”.
                        </div>
                      )}
                      {purchaseForm.lines.map((line, idx) => {
                        const prod = products.find((p) => p.id === line.productId)
                        const lineSubtotal = Number(line.quantity || 0) * Number(line.unitCost || 0)
                        return (
                          <article key={idx} className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-sm flex flex-col gap-gutter-sm">
                            <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                              <div className="flex flex-wrap items-center gap-gutter-xs min-w-0">
                                <span className="px-gutter-sm py-0.5 rounded-full bg-surface-container-high text-on-surface-variant font-label text-label-sm">Producto {idx + 1}</span>
                                {prod ? (
                                  <span className="font-label text-label-md text-success inline-flex items-center gap-gutter-xs min-w-0">
                                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">check_circle</span>
                                    <span className="truncate">Seleccionado: {productTitle(prod)}</span>
                                    <span className="font-mono text-label-sm text-on-surface-variant">{prod.barcode || 'sin código'}</span>
                                  </span>
                                ) : line.lookup.trim() !== '' ? (
                                  <span className="font-label text-label-sm text-warning">Sin coincidencia: usa “Crear producto nuevo” para registrarlo.</span>
                                ) : (
                                  <span className="font-label text-label-sm text-on-surface-variant">Elige un producto o escanea su código</span>
                                )}
                              </div>
                              <button type="button" onClick={() => { const lines = purchaseForm.lines.filter((_, i) => i !== idx); setPurchaseForm({ ...purchaseForm, lines }) }} aria-label={`Quitar producto ${idx + 1}`} title="Quitar" className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-error/40 text-error font-label text-label-sm hover:bg-error-container">
                                <span className="material-symbols-outlined text-label-lg" aria-hidden="true">delete</span>
                                <span>Quitar</span>
                              </button>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-gutter-sm items-start">
                              <label className="lg:col-span-4 flex flex-col gap-gutter-xs">
                                <span className="font-label text-label-sm text-on-surface-variant">Producto (marca, nombre o código de barras)*</span>
                                <input list="purchase-products" value={line.lookup} onChange={(e) => updatePurchaseProduct(idx, e.target.value)} placeholder="Escribe marca, nombre o código de barras" className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                              </label>
                              <div className="lg:col-span-2"><Input label="Cantidad*" type="number" value={String(line.quantity)} onChange={(v) => updateLine(idx, { quantity: Number(v) })} required /></div>
                              <div className="lg:col-span-2"><Input label="Costo unitario*" type="number" value={String(line.unitCost)} onChange={(v) => updateLine(idx, { unitCost: Number(v) })} required /></div>
                              <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
                                <span className="font-label text-label-sm text-on-surface-variant">Fecha de caducidad</span>
                                <input type="date" value={line.expiryDate} onChange={(e) => updateLine(idx, { expiryDate: e.target.value })} title="Opcional. Si la indicas, GarPoz avisa 14 días antes y al llegar la fecha." className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                              </label>
                              <div className="lg:col-span-2 flex flex-col gap-gutter-xs">
                                <span className="font-label text-label-sm text-on-surface-variant">Subtotal</span>
                                <span className="py-gutter-sm font-mono text-mono-md font-medium text-on-surface tabular-nums">{mxn(lineSubtotal)}</span>
                              </div>
                            </div>
                          </article>
                        )
                      })}
                    </section>
                  </div>

                  <div className="sticky bottom-0 bg-surface-container-low border-t border-outline-variant px-gutter-md lg:px-gutter-lg py-gutter-md rounded-b-lg flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div>
                      <p className="font-label text-label-sm text-on-surface-variant">Total de la compra</p>
                      <p className="font-title text-title-lg text-on-surface tabular-nums">{mxn(purchaseTotal)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-gutter-sm">
                      <button type="button" onClick={closePurchaseForm} className="px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-label text-label-md">Cancelar</button>
                      <button type="button" onClick={() => submitPurchase('borrador')} className="px-gutter-md py-gutter-sm rounded border border-primary text-primary font-label text-label-md hover:bg-primary-95">Guardar borrador</button>
                      <button type="button" onClick={() => submitPurchase('recibida')} className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-success text-on-success font-label text-label-lg hover:opacity-90">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">inventory_2</span>
                        <span>Recibir compra</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })()}

          {selectedAlert && (() => {
            const product = selectedAlert.productId ? products.find((p) => p.id === selectedAlert.productId) : null
            const isExpiry = selectedAlert.level === 'Caducado' || selectedAlert.level === 'Por caducar'
            const isStock = selectedAlert.level === 'Agotado' || selectedAlert.level === 'Bajo stock'
            const daysLeft = selectedAlert.daysLeft ?? (selectedAlert.date ? daysUntil(selectedAlert.date, TODAY) : null)
            return (
              <div className="fixed inset-0 z-[60] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Detalle de alerta" onClick={(e) => { if (e.target === e.currentTarget) setSelectedAlert(null) }}>
                <div className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                  <div className="flex items-start justify-between gap-gutter-sm">
                    <div className="flex flex-col items-start gap-gutter-xs min-w-0">
                      <span className={`inline-flex px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${alertLevelPill(selectedAlert.level)}`}>{selectedAlert.level}</span>
                      <h3 className="font-title text-title-lg text-on-surface break-words">{product ? productTitle(product) : selectedAlert.text}</h3>
                    </div>
                    <button type="button" onClick={() => setSelectedAlert(null)} className="shrink-0 inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                    </button>
                  </div>
                  <p className="font-body text-body-md text-on-surface-variant">{selectedAlert.detail || selectedAlert.text}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                    {product && (
                      <>
                        <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                          <p className="font-label text-label-sm text-on-surface-variant">Producto</p>
                          <p className="font-body text-body-md text-on-surface">{productTitle(product)}</p>
                        </div>
                        <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                          <p className="font-label text-label-sm text-on-surface-variant">Proveedor</p>
                          <p className="font-body text-body-md text-on-surface">{product.supplier || 'Sin proveedor'}</p>
                        </div>
                        <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                          <p className="font-label text-label-sm text-on-surface-variant">Existencias</p>
                          <p className="font-mono text-mono-md text-on-surface">{product.stock} / mín. {product.minStock} {product.unit}</p>
                        </div>
                        <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                          <p className="font-label text-label-sm text-on-surface-variant">Prioridad de compra</p>
                          <p className="font-body text-body-md text-on-surface">{priorityLabel(product.priority)}</p>
                        </div>
                      </>
                    )}
                    {selectedAlert.date && (
                      <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low sm:col-span-2">
                        <p className="font-label text-label-sm text-on-surface-variant">Fecha de caducidad</p>
                        <p className="font-mono text-mono-md text-on-surface">
                          {selectedAlert.date}
                          {daysLeft !== null && (daysLeft <= 0 ? ` · caducó ${daysLeft === 0 ? 'hoy' : `hace ${Math.abs(daysLeft)} día(s)`}` : ` · faltan ${daysLeft} día(s)`)}
                        </p>
                      </div>
                    )}
                  </div>
                  {isExpiry && (
                    <p className="p-gutter-sm rounded border border-warning bg-warning-container text-on-warning-container font-body text-body-sm">
                      Revisa si el producto se caducó o si no se ha vendido. Puedes devolverlo o usarlo en un combo de salida.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
                    <button type="button" onClick={() => setSelectedAlert(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cerrar</button>
                    <button type="button" onClick={() => { setSelectedAlert(null); setActive('productos'); setInvTab('productos'); setInvCategory('todas'); setInvStatus('todos'); setInvQuery(product ? productTitle(product) : '') }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-primary text-primary font-label text-label-md hover:bg-primary-95">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">inventory_2</span>
                      <span>Ver en Inventario</span>
                    </button>
                    {isStock && product && (
                      <button type="button" onClick={() => { setSelectedAlert(null); openPurchaseForProduct(product) }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">local_shipping</span>
                        <span>Registrar compra</span>
                      </button>
                    )}
                    {isExpiry && product && product.stock > 0 && (
                      <button type="button" onClick={() => openComboForAlertProduct(selectedAlert)} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-success text-on-success font-label text-label-md hover:opacity-90">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">redeem</span>
                        <span>Usar en combo de salida</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })()}

          {showSupplierForm && (
            <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={editingSupplierId ? 'Editar proveedor' : 'Nuevo proveedor'} onClick={(e)=>{ if(e.target===e.currentTarget) { setShowSupplierForm(false); setEditingSupplierId(null) } }}>
              <div className="w-full max-w-2xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between gap-gutter-md">
                  <div>
                    <h3 className="font-title text-title-lg text-on-surface">{editingSupplierId ? 'Editar proveedor' : 'Nuevo proveedor'}</h3>
                    <p className="font-body text-body-md text-on-surface-variant">{editingSupplierId ? 'Actualiza los datos del proveedor.' : 'Registra los datos del proveedor.'}</p>
                  </div>
                  <button type="button" onClick={()=>{ setShowSupplierForm(false); setEditingSupplierId(null) }} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                  <Input label="Nombre*" value={newSupplier.name} onChange={(v) => setNewSupplier({ ...newSupplier, name: v })} required />
                  <Input label="Días de visita" value={newSupplier.visitDays} onChange={(v) => setNewSupplier({ ...newSupplier, visitDays: v })} />
                </div>
                <div className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-sm text-on-surface-variant">Selecciona los días de visita</span>
                  <div className="flex flex-wrap gap-gutter-xs">
                    {VISIT_DAYS.map((day) => {
                      const selected = newSupplier.visitDays.split(',').map((x) => x.trim()).filter(Boolean).includes(day)
                      return <button key={day} type="button" onClick={()=>{ const set = new Set(newSupplier.visitDays.split(',').map((x) => x.trim()).filter(Boolean)); if(set.has(day)) set.delete(day); else set.add(day); setNewSupplier({ ...newSupplier, visitDays: VISIT_DAYS.filter((d) => set.has(d)).join(', ') }) }} className={`px-gutter-sm py-gutter-xs rounded-full border font-label text-label-sm ${selected ? 'bg-primary text-on-primary border-primary' : 'border-outline-variant bg-surface-container-low text-on-surface'}`}>{day}</button>
                    })}
                  </div>
                </div>
                <div className="flex justify-end gap-gutter-sm">
                  <button type="button" onClick={()=>{ setShowSupplierForm(false); setEditingSupplierId(null) }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                  <button type="button" onClick={addSupplier} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md">{editingSupplierId ? 'Guardar cambios' : 'Agregar proveedor'}</button>
                </div>
              </div>
            </div>
          )}

          {ticketPreview && (() => {
            const data = ticketDataFromSale(ticketPreview, printer.ivaRate)
            const html = renderTicketHtml(printer.template, data, printer)
            return (
              <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={`Ticket ${ticketPreview.folio}`} onClick={(e)=>{ if(e.target===e.currentTarget) setTicketPreview(null) }}>
                <div className="w-full max-w-2xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                  <div className="flex items-center justify-between gap-gutter-md">
                    <div>
                      <h3 className="font-title text-title-lg text-on-surface">Ticket {ticketPreview.folio}</h3>
                      <p className="font-body text-body-sm text-on-surface-variant">Impresora: {printerDeviceName || printer.name} · {printer.width} mm · {printer.copies} copia(s) · IVA {printer.ivaRate}%{ticketPreview.status === 'cancelada' ? ' · Venta cancelada' : ''}</p>
                    </div>
                    <button type="button" onClick={()=>setTicketPreview(null)} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                    </button>
                  </div>
                  <div className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-sm flex justify-center overflow-auto">
                    <iframe title={`Vista previa ticket ${ticketPreview.folio}`} srcDoc={html} className="bg-white border border-dashed border-outline-variant rounded" style={{ width: printer.width === '80' ? 320 : 240, height: printer.width === '80' ? 700 : 760, maxWidth: '100%' }} />
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
                    <button type="button" onClick={()=>setTicketPreview(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container">Cerrar</button>
                    {desktopApi && (
                      <button type="button" disabled={printingBusy} onClick={() => { if (ticketPreview) void printSaleTicket(ticketPreview, { reprint: true, forceDialog: true }) }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container disabled:opacity-50">Elegir impresora…</button>
                    )}
                    <button type="button" disabled={printingBusy} onClick={() => { if (ticketPreview) void printSaleTicket(ticketPreview, { reprint: true }) }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container disabled:opacity-50">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">print</span>
                      <span>{printingBusy ? 'Imprimiendo…' : 'Imprimir ticket'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )
          })()}

          {active === 'caja' && (() => {
            const todaySales = sales.filter((x) => x.date === TODAY && x.status !== 'cancelada')
            const todayTotal = todaySales.reduce((sum, x) => sum + x.total, 0)
            const todayPay = { efectivo: 0, tarjeta: 0, transferencia: 0, por_pagar: 0 }
            for (const sale of todaySales) for (const p of sale.payments) todayPay[p.method] += p.amount
            const lastCut = cuts[0] || null
            return (
              <section className="flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center justify-end gap-gutter-md">
                  <button type="button" onClick={handleMakeCut} disabled={cutExistsToday} className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded font-label text-label-lg ${cutExistsToday ? 'bg-surface-container text-on-surface-variant cursor-not-allowed' : 'bg-warning text-on-primary hover:opacity-90'}`}>
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">point_of_sale</span>
                    <span>{cutExistsToday ? 'Corte realizado' : 'Hacer corte'}</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
                  <Kpi label="Ventas de hoy" value={mxn(todayTotal)} note={`${todaySales.length} tickets`} />
                  <Kpi label="Efectivo" value={mxn(todayPay.efectivo)} note="Esperado en caja" />
                  <Kpi label="Tarjeta / Transferencia" value={mxn(todayPay.tarjeta + todayPay.transferencia)} note="Pagos electrónicos" />
                  <Kpi label="Por pagar (hoy)" value={mxn(todayPay.por_pagar)} note="Incluido en corte" valueClass="text-warning" />
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-gutter-md">
                  <article className="lg:col-span-2 p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <div className="flex items-center justify-between gap-gutter-sm">
                      <h3 className="font-title text-title-md text-on-surface">Corte de hoy</h3>
                      <span className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${cutExistsToday ? 'bg-success-container text-on-success-container' : 'bg-warning-container text-on-warning-container'}`}>{cutExistsToday ? 'Realizado' : 'Pendiente'}</span>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-gutter-sm">
                      <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low"><p className="font-label text-label-sm text-on-surface-variant">Total ventas</p><p className="font-mono text-mono-md font-medium">{mxn(todayTotal)}</p></div>
                      <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low"><p className="font-label text-label-sm text-on-surface-variant">Tickets</p><p className="font-mono text-mono-md font-medium">{todaySales.length}</p></div>
                      <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low"><p className="font-label text-label-sm text-on-surface-variant">Efectivo esperado</p><p className="font-mono text-mono-md font-medium">{mxn(todayPay.efectivo)}</p></div>
                      <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low"><p className="font-label text-label-sm text-on-surface-variant">Canceladas</p><p className="font-mono text-mono-md font-medium">{sales.filter((x)=>x.date===TODAY && x.status==='cancelada').length}</p></div>
                    </div>
                    <p className="font-body text-body-sm text-on-surface-variant">Solo se permite un corte manual por día. El corte incluye las ventas por pagar.</p>
                  </article>
                  <article className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <h3 className="font-title text-title-md text-on-surface">Último corte</h3>
                    {lastCut ? (<>
                      <p className="font-mono text-mono-md text-primary">{lastCut.folio}</p>
                      <p className="font-body text-body-sm text-on-surface-variant">{lastCut.date} · {lastCut.time}</p>
                      <div className="border-t border-outline-variant pt-gutter-sm flex items-center justify-between"><span className="font-label text-label-md">Total</span><span className="font-mono text-mono-md font-medium">{mxn(lastCut.totalSales)}</span></div>
                      <div className="flex items-center justify-between"><span className="font-label text-label-md">Tickets</span><span className="font-mono text-mono-sm">{lastCut.tickets}</span></div>
                    </>) : <p className="font-body text-body-sm text-on-surface-variant">Aún no hay cortes.</p>}
                  </article>
                </div>
                <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse min-w-[980px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant"><tr>{['Folio', 'Fecha', 'Tickets', 'Efectivo', 'Tarjeta', 'Transferencia', 'Por pagar', 'Total', 'Acción'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                    <tbody className="divide-y divide-outline-variant">
                      {cuts.map((c) => (<tr key={c.id} className="hover:bg-surface-container-low"><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{c.folio}</td><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{c.date} {c.time}</td><td className="px-gutter-md py-gutter-sm font-mono">{c.tickets}</td><td className="px-gutter-md py-gutter-sm font-mono">{mxn(c.cash)}</td><td className="px-gutter-md py-gutter-sm font-mono">{mxn(c.card)}</td><td className="px-gutter-md py-gutter-sm font-mono">{mxn(c.transfer)}</td><td className="px-gutter-md py-gutter-sm font-mono text-warning">{mxn(c.pending || 0)}</td><td className="px-gutter-md py-gutter-sm font-mono font-medium">{mxn(c.totalSales)}</td><td className="px-gutter-md py-gutter-sm"><button type="button" onClick={() => requestDeleteCut(c.id)} aria-label={`Eliminar corte ${c.folio}`} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-error text-error font-label text-label-sm hover:bg-error-container"><span className="material-symbols-outlined text-label-lg" aria-hidden="true">delete</span><span>Eliminar</span></button></td></tr>))}
                      {cuts.length === 0 && <tr><td colSpan={9} className="px-gutter-md py-gutter-lg text-center font-body text-body-md text-on-surface-variant">Aún no hay cortes registrados.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })()}

          {active === 'por_pagar' && (() => {
            const fiadoSales = sales.filter((x) => x.paymentMethod === 'por_pagar' && x.status !== 'cancelada').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
            const pendingSales = fiadoSales.filter((x) => salePending(x) > 0)
            const totalPending = pendingSales.reduce((sum, x) => sum + salePending(x), 0)
            const personsWithDebt = persons.filter((p) => pendingSales.some((x) => x.customerId === p.id)).length
            const paidSales = fiadoSales.filter((x) => salePending(x) <= 0)
            const debtGroups = persons.map((p) => {
              const pending = pendingSales.filter((x) => x.customerId === p.id)
              return { person: p, pending, owed: pending.reduce((sum, x) => sum + salePending(x), 0) }
            }).filter((g) => g.pending.length > 0)
            const orphanNames = Array.from(new Set(pendingSales.filter((x) => !persons.some((p) => p.id === x.customerId)).map((x) => x.customerName || 'Sin persona')))
            return (
              <section className="flex flex-col gap-gutter-md">
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
                  <Kpi label="Total pendiente" value={mxn(totalPending)} note="Por cobrar" valueClass="text-warning" />
                  <Kpi label="Personas con saldo" value={String(personsWithDebt)} note={`${persons.length} registradas`} />
                  <Kpi label="Ventas a crédito" value={String(fiadoSales.length)} note="Histórico" />
                  <Kpi label="Ventas liquidadas" value={String(paidSales.length)} note="Pagadas por completo" valueClass="text-success" />
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
                  <div className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <p className="font-label text-label-md text-on-surface">Personas</p>
                    <div className="flex flex-wrap gap-gutter-sm">
                      <input value={newPersonName} onChange={(e) => setNewPersonName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addPerson() } }} placeholder="Nombre de la persona" className="flex-1 min-w-32 py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md" />
                      <button type="button" onClick={() => addPerson()} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md">Agregar</button>
                    </div>
                    <div className="flex flex-col gap-gutter-xs">
                      {persons.map((p) => {
                        const pending = pendingSales.filter((x) => x.customerId === p.id)
                        const owed = pending.reduce((sum, x) => sum + salePending(x), 0)
                        return (
                          <div key={p.id} className="flex items-center justify-between gap-gutter-sm p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                            <button type="button" onClick={() => { setDebtPersonId(p.id); setAbonoSaleId(null); setAbonoAmount('') }} className="min-w-0 flex-1 text-left group" title="Ver productos pendientes">
                              <span className="font-body text-body-md text-on-surface group-hover:text-primary group-hover:underline underline-offset-2">{p.name}</span>
                              <span className="block font-label text-label-sm text-on-surface-variant">{pending.length > 0 ? `${pending.length} venta(s) pendiente(s) · ver detalle` : 'Sin saldo pendiente'}</span>
                            </button>
                            <span className={`shrink-0 font-mono text-mono-md ${owed > 0 ? 'text-warning' : 'text-success'}`}>{mxn(owed)}</span>
                          </div>
                        )
                      })}
                      {persons.length === 0 && <p className="font-body text-body-sm text-on-surface-variant">Sin personas registradas.</p>}
                    </div>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <p className="font-label text-label-md text-on-surface">Saldos pendientes</p>
                    <p className="font-body text-body-sm text-on-surface-variant">Haz clic en una persona para ver sus productos y registrar un abono o su liquidación.</p>
                    <div className="flex flex-col gap-gutter-sm">
                      {debtGroups.map(({ person, pending, owed }) => (
                        <button key={person.id} type="button" onClick={() => { setDebtPersonId(person.id); setAbonoSaleId(null); setAbonoAmount('') }} className="flex items-center justify-between gap-gutter-sm p-gutter-sm rounded border border-outline-variant bg-surface-container-low text-left hover:border-primary hover:bg-surface-container transition-colors">
                          <span className="min-w-0">
                            <span className="block font-body text-body-md text-on-surface truncate">{person.name}</span>
                            <span className="block font-label text-label-sm text-on-surface-variant">{pending.length} venta(s) · {pending.map((x) => x.folio).join(', ')}</span>
                          </span>
                          <span className="shrink-0 inline-flex items-center gap-gutter-xs font-mono text-mono-md text-warning">{mxn(owed)}<span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">chevron_right</span></span>
                        </button>
                      ))}
                      {orphanNames.map((name) => {
                        const pending = pendingSales.filter((x) => !persons.some((p) => p.id === x.customerId) && (x.customerName || 'Sin persona') === name)
                        const owed = pending.reduce((sum, x) => sum + salePending(x), 0)
                        return (
                          <div key={name} className="flex items-center justify-between gap-gutter-sm p-gutter-sm rounded border border-outline-variant bg-surface-container-low">
                            <span className="font-body text-body-md text-on-surface">{name}</span>
                            <span className="font-mono text-mono-md text-warning">{mxn(owed)}</span>
                          </div>
                        )
                      })}
                      {debtGroups.length === 0 && orphanNames.length === 0 && <p className="font-body text-body-sm text-on-surface-variant">Sin saldos pendientes.</p>}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface-container-lowest">
                  <table className="w-full text-left border-collapse min-w-[820px]">
                    <thead className="bg-surface-container-low border-b border-outline-variant">
                      <tr>{['Fecha', 'Folio', 'Persona', 'Artículos', 'Total', 'Pagado', 'Pendiente', 'Estado'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr>
                    </thead>
                    <tbody className="divide-y divide-outline-variant">
                      {fiadoSales.map((x) => {
                        const paid = Math.min(x.total, salePaidAmount(x)), pending = salePending(x)
                        return (
                          <tr key={x.id} className="hover:bg-surface-container-low">
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{x.date} {x.time}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{x.folio}</td>
                            <td className="px-gutter-md py-gutter-sm font-body text-body-md text-on-surface">
                              {x.customerId && persons.some((p) => p.id === x.customerId) ? (
                                <button type="button" onClick={() => { setDebtPersonId(x.customerId || null); setAbonoSaleId(null); setAbonoAmount('') }} className="text-left hover:text-primary hover:underline underline-offset-2" title="Ver productos">{x.customerName || '—'}</button>
                              ) : (x.customerName || '—')}
                            </td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm">{x.items}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-on-surface">{mxn(x.total)}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-success">{mxn(paid)}</td>
                            <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-warning">{pending > 0 ? mxn(pending) : '—'}</td>
                            <td className="px-gutter-md py-gutter-sm">
                              {pending > 0 ? (
                                <button type="button" onClick={() => { setDebtPersonId(x.customerId || null); setAbonoSaleId(null); setAbonoAmount('') }} className="px-gutter-sm py-gutter-xs rounded bg-warning-container text-on-warning-container font-label text-label-sm hover:bg-warning hover:text-on-warning">Pendiente · abonar</button>
                              ) : (
                                <span className="px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-label text-label-sm">Pagado</span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                      {fiadoSales.length === 0 && (
                        <tr><td colSpan={8} className="px-gutter-md py-gutter-lg font-body text-body-md text-on-surface-variant text-center">No hay ventas por pagar.</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            )
          })()}

{active === 'configuracion' && (() => {
            const printerDirty = printerSettingsKey(withoutPrinterDevice(printerDraft)) !== printerSettingsKey(printer) || (desktopApi ? (printerDraft.deviceName || '') !== printerDeviceName : false)
            const previewCopies = Math.min(5, Math.max(1, Math.round(Number(printerDraft.copies) || 1)))
            const previewData = sampleTicketData(printerDraft.ivaRate)
            const previewHtml = renderTicketHtml(printerDraft.template, previewData, printerDraft)
            const ivaIsPreset = IVA_TYPES.some((t) => t.rate === Number(printerDraft.ivaRate))
            const ivaSelectValue = !ivaCustomMode && ivaIsPreset ? String(Number(printerDraft.ivaRate)) : 'otro'
            // El iframe usa el ancho real del papel (58 mm ≈ 219 px, 80 mm ≈ 302 px) y se escala
            // para mostrar el ticket completo en un espacio compacto.
            const previewNaturalH = previewMeasured.width === printerDraft.width ? previewMeasured.height : 0
            const previewFrameW = printerDraft.width === '80' ? 303 : 220
            const previewBaseFrameH = printerDraft.width === '80' ? 690 : 730
            const previewFrameH = Math.max(previewBaseFrameH, Math.ceil(previewNaturalH)) + 1
            const previewScale = 0.55
            const previewBoxW = Math.round(previewFrameW * previewScale)
            const previewBoxH = Math.round(previewFrameH * previewScale)
            const selectedSeason = TICKET_PRESETS.find((p) => p.id === printerDraft.season) || customTemplates.find((t) => t.id === printerDraft.season)
            const seasonLabel = selectedSeason?.name || (printerDraft.season === 'archivo' ? 'Archivo importado' : printerDraft.season === 'personalizado' ? 'Personalizado' : 'Formato actual')
            const isCustomSeason = customTemplates.some((t) => t.id === printerDraft.season)
            const cloudCode = cloudConfig ? encodeCloudCode(cloudConfig) : ''
            const cloudLink = cloudConfig ? buildCloudLink(cloudConfig) : ''
            return (
            <section className="flex flex-col gap-gutter-md">
              <article className="rounded-md border border-outline-variant bg-surface-container-lowest p-gutter-md flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div>
                    <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">print</span>
                      <span>Impresora y formato de ticket</span>
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-variant">Formato HTML editable, con logo, IVA y datos del negocio. Puedes cargar un archivo HTML desde tu computadora y guardarlo como formato de temporada.</p>
                  </div>
                  {printerDirty && <span className="px-gutter-sm py-gutter-xs rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">Cambios sin guardar</span>}
                </div>

                <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_auto] gap-gutter-lg items-start">
                  <div className="flex flex-col gap-gutter-md">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                      {desktopApi ? (
                        <div className="sm:col-span-2 flex flex-col gap-gutter-xs">
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Impresora instalada en este equipo (Windows)</span>
                            <select
                              value={printerDraft.deviceName || ''}
                              onChange={(e) => {
                                const device = e.target.value
                                const chosen = printers.find((p) => p.name === device)
                                setPrinterDraft((d) => ({
                                  ...d,
                                  deviceName: device || undefined,
                                  name: chosen ? (chosen.displayName || chosen.name) : AUTO_DEFAULT_PRINTER_NAME,
                                }))
                              }}
                              className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface"
                            >
                              <option value="">{AUTO_DEFAULT_PRINTER_NAME}</option>
                              {printers.map((p) => (
                                <option key={p.name} value={p.name}>{p.displayName || p.name}{p.isDefault ? ' — predeterminada' : ''}</option>
                              ))}
                              {printerDraft.deviceName && !printers.some((p) => p.name === printerDraft.deviceName) && (
                                <option value={printerDraft.deviceName}>{printerDraft.deviceName} (no disponible)</option>
                              )}
                            </select>
                          </label>
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <button type="button" onClick={() => void refreshPrinters(true)} disabled={printersBusy} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-sm hover:bg-surface-container disabled:opacity-50">
                              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">refresh</span>
                              <span>{printersBusy ? 'Buscando…' : 'Actualizar impresoras'}</span>
                            </button>
                            <button type="button" onClick={() => void printTestTicket()} disabled={printingBusy} className="inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded border border-primary text-primary font-label text-label-sm hover:bg-primary-95 disabled:opacity-50">
                              <span className="material-symbols-outlined text-label-lg" aria-hidden="true">print</span>
                              <span>{printingBusy ? 'Imprimiendo…' : 'Imprimir prueba'}</span>
                            </button>
                            <span role="status" className="font-body text-body-sm text-on-surface-variant">
                              {printersError ? <span className="text-error">{printersError}</span> : printers.length > 0 ? `${printers.length} impresora(s) detectada(s).` : 'Sin impresoras detectadas.'}
                            </span>
                          </div>
                          <p className="font-body text-body-sm text-on-surface-variant">Los tickets se envían siempre a esta impresora al cobrar o reimprimir. La elección se guarda solo en este equipo; si se desconecta, GarPoz usa la impresora predeterminada de Windows.</p>
                        </div>
                      ) : (
                        <label className="flex flex-col gap-gutter-xs sm:col-span-2">
                          <span className="font-label text-label-sm text-on-surface-variant">Nombre de la impresora (referencia)</span>
                          <input value={printerDraft.name} onChange={(e) => setPrinterDraft((d) => ({ ...d, name: e.target.value }))} placeholder="Ej. POS-58" className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                          <span className="font-body text-body-sm text-on-surface-variant">En el navegador, cada ticket abre el diálogo de impresión para que elijas la impresora instalada. Para impresión directa sin diálogo usa la app de Windows.</span>
                        </label>
                      )}
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Ancho de papel</span>
                        <select value={printerDraft.width} onChange={(e) => setPrinterDraft((d) => ({ ...d, width: e.target.value as '58' | '80' }))} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                          <option value="58">58 mm</option>
                          <option value="80">80 mm</option>
                        </select>
                      </label>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Copias por ticket</span>
                        <input type="number" min={1} max={5} value={printerDraft.copies} onChange={(e) => setPrinterDraft((d) => ({ ...d, copies: Number(e.target.value) }))} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                      </label>
                      <label className="flex items-center gap-gutter-sm self-end py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-low cursor-pointer sm:col-span-2">
                        <input type="checkbox" checked={printerDraft.autoPrint} onChange={(e) => setPrinterDraft((d) => ({ ...d, autoPrint: e.target.checked }))} />
                        <span className="font-body text-body-md text-on-surface">Imprimir automáticamente al cobrar</span>
                      </label>
                    </div>

                    <div className="p-gutter-md rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
                      <p className="font-label text-label-md text-on-surface">Datos del negocio e impuestos (aparecen en el ticket)</p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                        <Input label="Nombre del negocio" value={printerDraft.businessName} onChange={(v)=>setPrinterDraft((d)=>({ ...d, businessName: v }))} />
                        <Input label="Eslogan / giro" value={printerDraft.slogan} onChange={(v)=>setPrinterDraft((d)=>({ ...d, slogan: v }))} />
                        <Input label="Dirección" value={printerDraft.address} onChange={(v)=>setPrinterDraft((d)=>({ ...d, address: v }))} />
                        <Input label="Teléfono" value={printerDraft.phone} onChange={(v)=>setPrinterDraft((d)=>({ ...d, phone: v }))} />
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Tipo de IVA</span>
                          <select
                            aria-label="Tipo de IVA"
                            value={ivaSelectValue}
                            onChange={(e) => {
                              if (e.target.value === 'otro') { setIvaCustomMode(true); return }
                              setIvaCustomMode(false)
                              setPrinterDraft((d) => ({ ...d, ivaRate: Number(e.target.value) }))
                            }}
                            className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface"
                          >
                            {IVA_TYPES.map((t) => <option key={t.rate} value={String(t.rate)}>{t.label}</option>)}
                            <option value="otro">Otro porcentaje (%)</option>
                          </select>
                        </label>
                        {ivaSelectValue === 'otro' && (
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Porcentaje de IVA (%)</span>
                            <input aria-label="Porcentaje de IVA" type="number" min={0} max={100} step="0.01" value={printerDraft.ivaRate} onChange={(e)=>setPrinterDraft((d)=>({ ...d, ivaRate: Number(e.target.value) }))} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                          </label>
                        )}
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Temporada / formato</span>
                          <select value={printerDraft.season} onChange={(e)=>applyTicketSeason(e.target.value)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                            <optgroup label="Formatos incluidos">
                              {TICKET_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                            </optgroup>
                            {customTemplates.length > 0 && <optgroup label="Mis temporadas">
                              {customTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </optgroup>}
                            {printerDraft.season === 'archivo' && <option value="archivo">Archivo importado</option>}
                            {printerDraft.season === 'personalizado' && <option value="personalizado">Personalizado</option>}
                          </select>
                        </label>
                      </div>
                      <p className="font-body text-body-sm text-on-surface-variant">Formato actual: <span className="font-medium text-on-surface">{seasonLabel}</span>. El IVA se calcula dentro del total (subtotal + IVA = total) y aparece con su porcentaje en el ticket y en los reportes; elige 16% o 8% según tu tipo de IVA.</p>
                    </div>

                    <div className="p-gutter-md rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
                      <p className="font-label text-label-md text-on-surface">Logo del ticket</p>
                      <div className="flex flex-wrap items-center gap-gutter-md">
                        <div className="w-28 h-20 rounded border border-outline-variant bg-white flex items-center justify-center overflow-hidden p-gutter-xs">
                          <img src={printerDraft.logo || LOGO_PATH} alt="Logo del ticket" className="max-w-full max-h-full object-contain" />
                        </div>
                        <div className="flex flex-col gap-gutter-xs">
                          <label className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md cursor-pointer hover:opacity-90 w-fit">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">upload_file</span>
                            <span>Subir logo</span>
                            <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" className="hidden" onChange={handleLogoFile} />
                          </label>
                          <button type="button" onClick={()=>{ setPrinterDraft((d)=>({ ...d, logo: LOGO_PATH })); notify('info', 'Logo restablecido al de GarPoz. Guarda los cambios para aplicarlo.') }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container w-fit">Usar logo GarPoz</button>
                          <p className="font-body text-body-sm text-on-surface-variant">PNG/JPG/SVG. Se guarda en la base de datos de producción del navegador.</p>
                        </div>
                      </div>
                    </div>

                    <div className="p-gutter-md rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
                      <p className="font-label text-label-md text-on-surface">Formato HTML (archivo o temporada)</p>
                      <div className="flex flex-wrap items-center gap-gutter-sm">
                        <label className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md cursor-pointer hover:opacity-90">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">description</span>
                          <span>Cargar archivo HTML</span>
                          <input type="file" accept=".html,.htm,text/html" className="hidden" onChange={handleTemplateFile} />
                        </label>
                        <button type="button" onClick={resetTicketTemplate} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant text-on-surface font-label text-label-md hover:bg-surface-container">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">restart_alt</span>
                          <span>Restablecer formato</span>
                        </button>
                        {isCustomSeason && <button type="button" onClick={deleteCustomSeason} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-error text-error font-label text-label-md hover:bg-error-container">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                          <span>Eliminar temporada</span>
                        </button>}
                      </div>
                      <div className="flex flex-wrap items-end gap-gutter-sm">
                        <label className="flex-1 min-w-56 flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Guardar formato actual como temporada</span>
                          <input value={seasonName} onChange={(e)=>setSeasonName(e.target.value)} placeholder="Ej. Navidad 2026, San Valentín, Día de Muertos..." className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                        </label>
                        <button type="button" onClick={saveCustomSeason} className="px-gutter-md py-gutter-sm rounded bg-surface-container-lowest border border-outline-variant text-on-surface font-label text-label-md hover:bg-surface-container">Guardar temporada</button>
                      </div>
                      <p className="font-body text-body-sm text-on-surface-variant">Consejo: carga tu HTML (como el que enviaste) y el sistema detecta los datos del ticket para convertirlos en variables. Si algo no se detecta, puedes ajustarlo en “Editar código HTML”.</p>
                    </div>

                    <div className="rounded border border-outline-variant bg-surface-container-lowest">
                      <button type="button" onClick={()=>setShowTicketCode((v)=>!v)} className="w-full flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm text-left hover:bg-surface-container-low">
                        <span className="font-label text-label-md text-on-surface">Editar código HTML del ticket (avanzado)</span>
                        <span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">{showTicketCode ? 'expand_less' : 'expand_more'}</span>
                      </button>
                      {showTicketCode && (
                        <div className="px-gutter-md pb-gutter-md flex flex-col gap-gutter-sm border-t border-outline-variant pt-gutter-sm">
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Código HTML del ticket</span>
                            <textarea ref={templateRef} value={printerDraft.template} onChange={(e) => setPrinterDraft((d) => ({ ...d, template: e.target.value, season: 'personalizado' }))} rows={16} spellCheck={false} className="w-full py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface leading-relaxed" />
                          </label>
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Variables:</span>
                            {TICKET_VARS.map((v) => (
                              <button key={v} type="button" onClick={() => insertTicketVar(v)} title={`Insertar ${v}`} className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container border border-outline-variant font-mono text-mono-sm text-primary hover:bg-primary-95">{v}</button>
                            ))}
                          </div>
                          <p className="font-body text-body-sm text-on-surface-variant">Variables útiles: <code className="font-mono">{'{{items}}'}</code> (renglones), <code className="font-mono">{'{{descuentoBloque}}'}</code> (aparece solo si hubo descuento/combo), <code className="font-mono">{'{{ivaPct}}'}</code>, <code className="font-mono">{'{{logo}}'}</code>.</p>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                      <button type="button" onClick={savePrinterSettings} disabled={!printerDirty} className={`inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded font-label text-label-lg ${printerDirty ? 'bg-primary text-on-primary hover:bg-primary-container' : 'bg-surface-container text-on-surface-variant cursor-not-allowed'}`}>
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">save</span>
                        <span>Guardar cambios</span>
                      </button>
                      {printerDirty && (
                        <button type="button" onClick={() => { setPrinterDraft({ ...printer, ...(desktopApi && printerDeviceName ? { deviceName: printerDeviceName } : {}) }); setIvaCustomMode(false) }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant text-on-surface font-label text-label-lg hover:bg-surface-container">Descartar</button>
                      )}
                    </div>
                  </div>

                  <aside className="flex flex-col gap-gutter-sm self-center justify-self-center xl:justify-self-start xl:self-start xl:sticky xl:top-24 w-full max-w-[232px]">
                    <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                      <span className="font-label text-label-md text-on-surface">Vista previa</span>
                      <span className="font-label text-label-sm text-on-surface-variant">{printerDraft.width} mm · IVA {Number(printerDraft.ivaRate || 0)}%</span>
                    </div>
                    <div className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-sm flex justify-center overflow-hidden w-fit max-w-full self-center">
                      <div className="rounded border border-dashed border-outline-variant bg-white overflow-hidden shrink-0" style={{ width: previewBoxW, height: previewBoxH }}>
                        <iframe
                          key={printerDraft.width}
                          ref={previewIframeRef}
                          title="Vista previa del ticket"
                          srcDoc={previewHtml}
                          scrolling="no"
                          onLoad={(e) => {
                            const iframe = e.currentTarget
                            const widthKey = printerDraft.width
                            const measure = () => {
                              const doc = iframe.contentDocument
                              if (!doc?.body) return
                              const previous = iframe.style.height
                              iframe.style.height = '0px'
                              const natural = Math.ceil(Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight))
                              iframe.style.height = previous
                              if (natural > 0) setPreviewMeasured((prev) => (prev.width === widthKey && prev.height === natural ? prev : { width: widthKey, height: natural }))
                            }
                            measure()
                            requestAnimationFrame(measure)
                          }}
                          className="block border-0 bg-white" style={{ width: previewFrameW, height: previewFrameH, transform: `scale(${previewScale})`, transformOrigin: 'top left' }}
                        />
                      </div>
                    </div>
                    <p className="font-body text-body-sm text-on-surface-variant">Ticket completo a escala (ejemplo con combo). Impresora: <span className="font-medium text-on-surface">{desktopApi ? (printers.find((p) => p.name === printerDraft.deviceName)?.displayName || (printerDraft.deviceName ? printerDraft.deviceName : AUTO_DEFAULT_PRINTER_NAME)) : (printerDraft.name.trim() || '—')}</span> · <span className="font-medium text-on-surface">{previewCopies}</span> copia(s).</p>
                  </aside>
                </div>
              </article>

              {/* Seguridad */}
              <article className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                <div>
                  <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                    <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">lock</span>
                    <span>Seguridad</span>
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-variant">La contraseña de administrador se pide para eliminar productos y para modificar existencias (agregar, restar o conteo físico). Se sincroniza con los dispositivos conectados a la base compartida.</p>
                </div>
                <form onSubmit={(e) => { e.preventDefault(); saveAdminPassword() }} className="flex flex-col gap-gutter-sm">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
                    <Input label="Contraseña actual*" type="password" value={passwordCurrent} onChange={setPasswordCurrent} required />
                    <Input label="Nueva contraseña*" type="password" value={passwordNew} onChange={setPasswordNew} required />
                    <Input label="Confirmar nueva contraseña*" type="password" value={passwordConfirm} onChange={setPasswordConfirm} required />
                  </div>
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <button type="submit" className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">save</span>
                      <span>Guardar contraseña</span>
                    </button>
                    <p className="font-body text-body-sm text-on-surface-variant">Contraseña inicial: <span className="font-mono font-medium text-on-surface">{DEFAULT_ADMIN_PASSWORD}</span> · mínimo {MIN_ADMIN_PASSWORD_LENGTH} caracteres. Cámbiala aquí cuando quieras.</p>
                  </div>
                </form>
              </article>

              {/* Catálogos */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-gutter-md">
                <article className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                  <div>
                    <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">category</span>
                      <span>Categorías de producto</span>
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-variant">Agrega, renombra o elimina categorías. Al renombrar, los productos se actualizan.</p>
                  </div>
                  <div className="flex gap-gutter-sm">
                    <input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCategory() } }} placeholder="Nueva categoría" className="flex-1 min-w-0 py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                    <button type="button" onClick={addCategory} className="shrink-0 px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md">Agregar</button>
                  </div>
                  <ul className="flex flex-col divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container-lowest">
                    {categories.map((c) => {
                      const count = products.filter((p) => p.category === c).length
                      const editing = editingCategory === c
                      return (
                        <li key={c} className="flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs">
                          {editing ? (
                            <>
                              <input value={editCategoryValue} onChange={(e) => setEditCategoryValue(e.target.value)} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveCategoryEdit() } else if (e.key === 'Escape') { setEditingCategory(null); setEditCategoryValue('') } }} aria-label={`Nuevo nombre para ${c}`} className="flex-1 min-w-0 py-gutter-xs px-gutter-sm rounded border border-primary bg-surface-container-lowest font-body text-body-md text-on-surface" />
                              <button type="button" onClick={saveCategoryEdit} className="shrink-0 px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm">Guardar</button>
                              <button type="button" onClick={() => { setEditingCategory(null); setEditCategoryValue('') }} className="shrink-0 px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm">Cancelar</button>
                            </>
                          ) : (
                            <>
                              <span className="flex-1 min-w-0 font-body text-body-md text-on-surface truncate">{c}</span>
                              <span className="shrink-0 px-gutter-sm font-label text-label-sm text-on-surface-variant">{count} prod.</span>
                              <button type="button" onClick={() => startEditCategory(c)} aria-label={`Editar categoría ${c}`} title="Renombrar" className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">edit</span>
                              </button>
                              <button type="button" onClick={() => deleteCategory(c)} aria-label={`Eliminar categoría ${c}`} title={count > 0 ? 'No se puede eliminar mientras tenga productos' : 'Eliminar'} className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-error hover:bg-error-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                              </button>
                            </>
                          )}
                        </li>
                      )
                    })}
                    {categories.length === 0 && <li className="px-gutter-sm py-gutter-md text-center font-body text-body-sm text-on-surface-variant">Sin categorías registradas.</li>}
                  </ul>
                </article>

                <article className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                  <div>
                    <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">sell</span>
                      <span>Marcas</span>
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-variant">Agrega, renombra o elimina marcas. Al renombrar, los productos se actualizan. Las marcas repetidas se muestran una sola vez.</p>
                  </div>
                  <div className="flex gap-gutter-sm">
                    <input value={newBrand} onChange={(e) => setNewBrand(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBrand() } }} placeholder="Nueva marca" className="flex-1 min-w-0 py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                    <button type="button" onClick={addBrand} className="shrink-0 px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md">Agregar</button>
                  </div>
                  <ul className="flex flex-col divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container-lowest max-h-80 overflow-y-auto">
                    {brands.map((brand) => {
                      const count = products.filter((p) => p.brand && brandKey(p.brand) === brandKey(brand)).length
                      const editing = editingBrand === brand
                      return (
                        <li key={brand} className="flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs">
                          {editing ? (
                            <>
                              <input value={editBrandValue} onChange={(e) => setEditBrandValue(e.target.value)} autoFocus onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); saveBrandEdit() } else if (e.key === 'Escape') { setEditingBrand(null); setEditBrandValue('') } }} aria-label={`Nuevo nombre para ${brand}`} className="flex-1 min-w-0 py-gutter-xs px-gutter-sm rounded border border-primary bg-surface-container-lowest font-body text-body-md text-on-surface" />
                              <button type="button" onClick={saveBrandEdit} className="shrink-0 px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm">Guardar</button>
                              <button type="button" onClick={() => { setEditingBrand(null); setEditBrandValue('') }} className="shrink-0 px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm">Cancelar</button>
                            </>
                          ) : (
                            <>
                              <span className="flex-1 min-w-0 font-body text-body-md text-on-surface truncate">{brand}</span>
                              <span className="shrink-0 px-gutter-sm font-label text-label-sm text-on-surface-variant">{count} prod.</span>
                              <button type="button" onClick={() => startEditBrand(brand)} aria-label={`Editar marca ${brand}`} title="Renombrar" className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">edit</span>
                              </button>
                              <button type="button" onClick={() => deleteBrand(brand)} aria-label={`Eliminar marca ${brand}`} title={count > 0 ? 'No se puede eliminar mientras tenga productos' : 'Eliminar'} className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-error hover:bg-error-container">
                                <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                              </button>
                            </>
                          )}
                        </li>
                      )
                    })}
                    {brands.length === 0 && <li className="px-gutter-sm py-gutter-md text-center font-body text-body-sm text-on-surface-variant">Sin marcas registradas.</li>}
                  </ul>
                </article>

                <article className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                  <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                    <div>
                      <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                        <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">storefront</span>
                        <span>Proveedores</span>
                      </h3>
                      <p className="font-body text-body-sm text-on-surface-variant">Agrega, edita o elimina proveedores. Al renombrar, los productos se actualizan.</p>
                    </div>
                    <button type="button" onClick={openNewSupplier} className="shrink-0 inline-flex items-center gap-gutter-xs px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm hover:opacity-90">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
                      <span>Nuevo</span>
                    </button>
                  </div>
                  <ul className="flex flex-col divide-y divide-outline-variant rounded border border-outline-variant bg-surface-container-lowest">
                    {suppliers.map((s) => {
                      const count = products.filter((p) => p.supplier === s.name).length
                      const detail = s.visitDays
                      return (
                        <li key={s.id} className="flex items-center gap-gutter-sm px-gutter-sm py-gutter-sm">
                          <div className="flex-1 min-w-0 flex flex-col">
                            <span className="font-body text-body-md text-on-surface truncate">{s.name}</span>
                            <span className="font-label text-label-sm text-on-surface-variant truncate">{detail || 'Sin días de visita'} · {count} prod.</span>
                          </div>
                          <div className="shrink-0 flex items-center gap-gutter-xs">
                            <button type="button" onClick={() => openEditSupplier(s)} aria-label={`Editar proveedor ${s.name}`} title="Editar" className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-on-surface hover:bg-surface-container">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">edit</span>
                            </button>
                            <button type="button" onClick={() => deleteSupplier(s)} aria-label={`Eliminar proveedor ${s.name}`} title={count > 0 ? 'No se puede eliminar mientras tenga productos' : 'Eliminar'} className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant text-error hover:bg-error-container">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                            </button>
                          </div>
                        </li>
                      )
                    })}
                    {suppliers.length === 0 && <li className="px-gutter-sm py-gutter-md text-center font-body text-body-sm text-on-surface-variant">Sin proveedores registrados.</li>}
                  </ul>
                </article>
              </div>

              <article id="base-compartida" className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div className="min-w-0">
                    <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">cloud_sync</span>
                      <span>Base de datos compartida entre dispositivos</span>
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-variant mt-gutter-xs">{cloudConfig ? 'La base compartida de GarPoz ya está configurada: la PC, la tablet y el celular usan la misma base de datos y se sincronizan automáticamente en segundos. Cada dispositivo guarda una copia local: si se corta internet, puede seguir vendiendo y luego sube los cambios. No hace falta registrar los productos dos veces.' : 'Este dispositivo está usando solo su copia local. Vuelve a conectar la base compartida para sincronizar productos, ventas y existencias con la PC, tablet y celular.'}</p>
                  </div>
                  <span className={`shrink-0 px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${!cloudConfig ? 'bg-surface-container text-on-surface-variant' : cloudStatus.state === 'error' ? 'bg-error-container text-on-error-container' : cloudStatus.state === 'syncing' ? 'bg-info-container text-on-info-container' : 'bg-success-container text-on-success-container'}`}>
                    {!cloudConfig ? 'Solo este dispositivo' : cloudStatus.state === 'error' ? 'Sin conexión' : cloudStatus.state === 'syncing' ? 'Sincronizando…' : 'Sincronizado'}
                  </span>
                </div>

                {!cloudConfig ? (
                  <>
                    {defaultCloudConfig() && (
                      <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
                        <div className="min-w-0 flex-1">
                          <p className="font-label text-label-md text-on-surface">Base compartida de GarPoz</p>
                          <p className="font-body text-body-sm text-on-surface-variant">Ya está creada y lista en Supabase. Vuelve a conectar este dispositivo para sincronizar tus productos, ventas y existencias con la PC, tablet y celular.</p>
                        </div>
                        <button type="button" onClick={connectPresetCloud} disabled={cloudBusy} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container disabled:opacity-60">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">cloud_sync</span>
                          <span>{cloudBusy ? 'Conectando…' : 'Reconectar base compartida'}</span>
                        </button>
                      </div>
                    )}
                    <div className="rounded border border-outline-variant bg-surface-container-lowest p-gutter-sm flex flex-col gap-gutter-sm">
                      <button type="button" onClick={() => setShowCloudHelp((v) => !v)} className="flex items-center justify-between gap-gutter-sm text-left" aria-expanded={showCloudHelp}>
                        <span className="font-label text-label-md text-on-surface flex items-center gap-gutter-xs">
                          <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">help</span>
                          <span>Opciones avanzadas: otro proyecto de Supabase</span>
                        </span>
                        <span className="material-symbols-outlined text-title-md text-on-surface-variant" aria-hidden="true">{showCloudHelp ? 'expand_less' : 'expand_more'}</span>
                      </button>
                      {showCloudHelp && (
                        <div className="flex flex-col gap-gutter-sm border-t border-outline-variant pt-gutter-sm">
                          <ol className="list-decimal pl-5 font-body text-body-sm text-on-surface-variant flex flex-col gap-gutter-xs">
                            <li>Crea una cuenta gratis en <a href="https://supabase.com" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">supabase.com</a> y un proyecto nuevo (elige la región más cercana).</li>
                            <li>En el proyecto entra a <span className="font-medium text-on-surface">SQL Editor → New query</span>, pega el SQL con el botón de abajo y presiona <span className="font-medium text-on-surface">Run</span>.</li>
                            <li>En <span className="font-medium text-on-surface">Project Settings → API</span> copia la <span className="font-medium text-on-surface">Project URL</span> y la clave <span className="font-medium text-on-surface">anon public</span> (o <span className="font-medium text-on-surface">publishable</span>) y pégalas abajo.</li>
                          </ol>
                          <div className="flex flex-wrap gap-gutter-sm">
                            <button type="button" onClick={() => { void copyToClipboard(CLOUD_SQL, 'SQL copiado. Pégalo en Supabase → SQL Editor y presiona Run.') }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">content_copy</span>
                              <span>Copiar SQL de instalación</span>
                            </button>
                            <a href="https://supabase.com/dashboard" target="_blank" rel="noreferrer" className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container">
                              <span className="material-symbols-outlined text-title-md" aria-hidden="true">open_in_new</span>
                              <span>Abrir Supabase</span>
                            </a>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">URL del proyecto (Project URL)</span>
                        <input value={cloudFormUrl} onChange={(e) => setCloudFormUrl(e.target.value)} placeholder="https://tuproyecto.supabase.co" autoComplete="off" spellCheck={false} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                      </label>
                      <label className="flex flex-col gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Clave anon public / publishable</span>
                        <input value={cloudFormKey} onChange={(e) => setCloudFormKey(e.target.value)} placeholder="eyJ... o sb_publishable_..." autoComplete="off" spellCheck={false} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                      </label>
                    </div>
                    {cloudError && <p role="alert" className="font-body text-body-sm text-error">{cloudError}</p>}
                    <div className="flex flex-wrap items-center gap-gutter-sm">
                      <button type="button" onClick={createSharedSpace} disabled={cloudBusy} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container disabled:opacity-60">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">cloud_add</span>
                        <span>{cloudBusy ? 'Conectando…' : 'Crear espacio y conectar este dispositivo'}</span>
                      </button>
                      <span className="font-body text-body-sm text-on-surface-variant">Se subirán los datos que ya tienes en este dispositivo.</span>
                    </div>

                    <div className="border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-xs">
                      <p className="font-label text-label-md text-on-surface">¿Ya creaste el espacio en otro dispositivo?</p>
                      <p className="font-body text-body-sm text-on-surface-variant">Abre el enlace de conexión en este dispositivo o pega aquí el código que copiaste del dispositivo principal.</p>
                      <div className="flex flex-wrap gap-gutter-sm">
                        <input value={cloudCodeInput} onChange={(e) => setCloudCodeInput(e.target.value)} placeholder="Pega el enlace o código de conexión" autoComplete="off" spellCheck={false} className="flex-1 min-w-56 py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                        <button type="button" onClick={() => connectWithCode(cloudCodeInput)} disabled={cloudBusy || !cloudCodeInput.trim()} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-primary text-primary font-label text-label-md hover:bg-primary-95 disabled:opacity-50">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">link</span>
                          <span>Conectar con código</span>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className={`rounded border p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm ${cloudStatus.state === 'error' ? 'border-error bg-error-container' : 'border-outline-variant bg-surface-container-lowest'}`}>
                      <div className="flex items-start gap-gutter-sm min-w-0">
                        <span className={`material-symbols-outlined text-title-lg ${cloudStatus.state === 'error' ? 'text-error' : cloudStatus.state === 'syncing' ? 'text-info' : 'text-success'}`} aria-hidden="true">{cloudStatus.state === 'error' ? 'cloud_off' : cloudStatus.state === 'syncing' ? 'cloud_sync' : 'cloud_done'}</span>
                        <div className="min-w-0">
                          <p className="font-label text-label-md text-on-surface">{cloudStatus.state === 'error' ? 'No se pudo sincronizar' : cloudStatus.state === 'syncing' ? 'Sincronizando con la nube…' : 'Todo sincronizado con la nube'}</p>
                          <p className="font-body text-body-sm text-on-surface-variant break-words">
                            {cloudStatus.state === 'error'
                              ? `${cloudStatus.message} Se reintentará automáticamente; tus datos locales están seguros.`
                              : cloudStatus.lastSyncedAt
                                ? `Última sincronización: ${new Date(cloudStatus.lastSyncedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                                : 'Revisando cambios con la base compartida.'}
                          </p>
                        </div>
                      </div>
                      <button type="button" onClick={() => { void syncNowManual() }} disabled={cloudStatus.state === 'syncing'} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container disabled:opacity-60">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">sync</span>
                        <span>{cloudStatus.state === 'syncing' ? 'Sincronizando…' : 'Sincronizar ahora'}</span>
                      </button>
                    </div>
                    <p className="font-body text-body-sm text-on-surface-variant">Los cambios hechos en un dispositivo conectado llegan solos a los demás en pocos segundos. Cualquier dispositivo que abra GarPoz se conecta automáticamente a esta misma base; también puedes compartir el enlace o el código.</p>
                    <div className="flex flex-wrap gap-gutter-sm">
                      <button type="button" onClick={() => { void copyToClipboard(cloudLink, 'Enlace de conexión copiado.') }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">link</span>
                        <span>Copiar enlace para otro dispositivo</span>
                      </button>
                      <button type="button" onClick={() => { void copyToClipboard(cloudCode, 'Código de conexión copiado.') }} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">content_copy</span>
                        <span>Copiar código de conexión</span>
                      </button>
                    </div>
                    <details className="rounded border border-outline-variant bg-surface-container-lowest">
                      <summary className="cursor-pointer px-gutter-sm py-gutter-sm font-label text-label-md text-on-surface">Ver enlace y código de conexión</summary>
                      <div className="px-gutter-sm pb-gutter-sm border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-sm">
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Enlace (abre GarPoz y conecta este dispositivo automáticamente)</span>
                          <textarea readOnly value={cloudLink} rows={3} onFocus={(e) => e.currentTarget.select()} className="w-full py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-low font-mono text-mono-sm text-on-surface" />
                        </label>
                        <label className="flex flex-col gap-gutter-xs">
                          <span className="font-label text-label-sm text-on-surface-variant">Código de conexión</span>
                          <textarea readOnly value={cloudCode} rows={3} onFocus={(e) => e.currentTarget.select()} className="w-full py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-low font-mono text-mono-sm text-on-surface" />
                        </label>
                        <p className="font-body text-body-sm text-on-surface-variant">Comparte estos datos solo con personas de confianza: permiten acceder a la base de tu negocio. El enlace se abre en cualquier navegador y la conexión queda guardada en ese dispositivo.</p>
                      </div>
                    </details>
                    {confirmCloudDisconnect ? (
                      <div className="rounded border border-error bg-error-container p-gutter-sm flex flex-wrap items-center justify-between gap-gutter-sm">
                        <p className="font-body text-body-sm text-on-error-container">¿Desconectar este dispositivo? Tus datos locales se conservan y la copia en la nube no se borra.</p>
                        <div className="flex gap-gutter-xs">
                          <button type="button" onClick={disconnectCloud} disabled={cloudBusy} className="px-gutter-md py-gutter-sm rounded bg-error text-on-error font-label text-label-md disabled:opacity-60">Sí, desconectar</button>
                          <button type="button" onClick={() => setConfirmCloudDisconnect(false)} disabled={cloudBusy} className="px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md">Cancelar</button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex justify-end">
                        <button type="button" onClick={() => setConfirmCloudDisconnect(true)} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-error text-error font-label text-label-md hover:bg-error-container">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">cloud_off</span>
                          <span>Desconectar este dispositivo</span>
                        </button>
                      </div>
                    )}
                  </>
                )}
              </article>

              <article className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-start justify-between gap-gutter-sm">
                  <div>
                    <h3 className="font-title text-title-md text-on-surface flex items-center gap-gutter-xs">
                      <span className="material-symbols-outlined text-title-md text-primary" aria-hidden="true">database</span>
                      <span>Base de datos de producción y respaldo</span>
                    </h3>
                    <p className="font-body text-body-sm text-on-surface-variant">Tus registros se guardan automáticamente en este dispositivo (IndexedDB: <span className="font-mono">{DB_NAME}</span>, esquema v{SCHEMA_VERSION}) y, si hay internet, también en la base compartida. Cada cambio genera un respaldo automático {desktopApi ? 'en una carpeta local de este equipo' : 'dentro de la base local del navegador'}, aunque estés sin conexión.</p>
                  </div>
                  <span className="shrink-0 px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-label text-label-sm">Respaldo automático activo</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-sm">
                  <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">
                    <p className="font-label text-label-sm text-on-surface-variant">Último respaldo automático</p>
                    <p className="font-mono text-mono-sm text-on-surface">{lastAutoBackupAt ? formatClock(lastAutoBackupAt) : 'Pendiente…'}</p>
                  </div>
                  <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">
                    <p className="font-label text-label-sm text-on-surface-variant">Respaldos guardados</p>
                    <p className="font-mono text-mono-sm text-on-surface">{desktopApi ? `${autoBackupCount} archivo(s) (máx. 30)` : internalAutoBackupAvailable ? '1 respaldo interno' : 'Pendiente…'}</p>
                  </div>
                  <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">
                    <p className="font-label text-label-sm text-on-surface-variant">Copia en la nube</p>
                    <p className="font-body text-body-sm text-on-surface">
                      {cloudConfig
                        ? cloudStatus.state === 'synced'
                          ? `Sincronizada${cloudStatus.lastSyncedAt ? ` (${formatClock(cloudStatus.lastSyncedAt)})` : ''}`
                          : cloudStatus.state === 'error'
                            ? 'Sin conexión: se subirá automáticamente al reconectar'
                            : cloudStatus.state === 'syncing' ? 'Sincronizando…' : 'Conectada'
                        : 'Solo copia local (sin base compartida)'}
                    </p>
                  </div>
                  <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest">
                    <p className="font-label text-label-sm text-on-surface-variant">Dónde se guarda</p>
                    <p className="font-mono text-mono-xs text-on-surface break-all" title={desktopApi ? autoBackupFolder : undefined}>{desktopApi ? (autoBackupFolder || 'Carpeta de respaldos de GarPoz') : 'IndexedDB local del navegador'}</p>
                  </div>
                </div>
                {autoBackupError && (
                  <p role="alert" className="rounded border border-error bg-error-container px-gutter-sm py-gutter-xs font-body text-body-sm text-on-error-container">No se pudo guardar el último respaldo automático: {autoBackupError}</p>
                )}
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <button type="button" onClick={() => void runAutoBackup(true)} disabled={autoBackupBusy} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:bg-primary-container disabled:opacity-50">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">backup</span>
                    <span>{autoBackupBusy ? 'Respaldando…' : 'Respaldar ahora'}</span>
                  </button>
                  {desktopApi && (
                    <button type="button" onClick={() => void openAutoBackupFolder()} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container">
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">folder_open</span>
                      <span>Abrir carpeta</span>
                    </button>
                  )}
                  <button type="button" onClick={exportBackup} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md hover:bg-surface-container">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">download</span>
                    <span>Descargar respaldo (.json)</span>
                  </button>
                  <label className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded border border-outline-variant bg-surface-container-lowest text-on-surface font-label text-label-md cursor-pointer hover:bg-surface-container">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">upload</span>
                    <span>Restaurar desde archivo</span>
                    <input type="file" accept=".json,application/json" className="hidden" onChange={handleRestoreFile} />
                  </label>
                </div>
                <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-lowest flex flex-col gap-gutter-xs">
                  <p className="font-label text-label-md text-on-surface">Recuperar un respaldo automático</p>
                  {desktopApi ? (
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <select aria-label="Respaldo automático" value={selectedAutoBackup} onChange={(e) => setSelectedAutoBackup(e.target.value)} disabled={autoBackupFiles.length === 0} className="min-w-64 flex-1 py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface disabled:opacity-50">
                        {autoBackupFiles.length === 0 && <option value="">Sin respaldos automáticos todavía</option>}
                        {autoBackupFiles.map((file) => <option key={file.name} value={file.name}>{formatClock(file.savedAt)} · {Math.max(1, Math.round(file.size / 1024))} KB</option>)}
                      </select>
                      <button type="button" onClick={() => void restoreSelectedAutoBackup()} disabled={autoBackupFiles.length === 0} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container disabled:opacity-50">Restaurar automático</button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <span className="flex-1 font-body text-body-sm text-on-surface-variant">{internalAutoBackupAvailable ? `Respaldo interno disponible${lastAutoBackupAt ? ` de ${formatClock(lastAutoBackupAt)}` : ''}.` : 'El primer respaldo interno se creará en unos segundos.'}</span>
                      <button type="button" onClick={() => void restoreSelectedAutoBackup()} disabled={!internalAutoBackupAvailable} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container disabled:opacity-50">Restaurar automático</button>
                    </div>
                  )}
                  <p className="font-body text-body-sm text-on-surface-variant">Antes de reemplazar los datos se guarda otro respaldo automático del estado actual. Si el equipo está conectado a la base compartida, la restauración también reemplaza la copia en la nube.</p>
                </div>
                <p className="font-body text-body-sm text-on-surface-variant">El respaldo incluye productos, ventas, compras, cortes, movimientos, personas, combos, proveedores, categorías, marcas, impresora y formatos de ticket.</p>
              </article>
            </section>
            )
          })()}

          {active === 'combos' && (() => {
            const activeCombos = combos.filter(c=>c.status==='activo')
            const avgPrice = combos.length ? combos.reduce((sum,c)=>sum+c.price,0)/combos.length : 0
            const totalProducts = combos.reduce((sum,c)=>sum+c.products.length,0)
            const low5 = leastSoldProducts(sales, products).slice(0, 5)
            const recommended = recommendComboProducts(sales, products)
            const selectedProducts = comboForm.productIds.map((id) => products.find((p) => p.id === id)).filter((p): p is Product => Boolean(p))
            const normalPrice = round2(selectedProducts.reduce((sum, p) => sum + p.salePrice, 0))
            const comboCostTotal = round2(selectedProducts.reduce((sum, p) => sum + p.cost, 0))
            const comboPriceNum = Number(comboForm.price || 0)
            const savings = round2(Math.max(0, normalPrice - comboPriceNum))
            const margin = round2(comboPriceNum - comboCostTotal)
            const canSaveCombo = comboForm.name.trim().length > 0 && comboForm.productIds.length >= 2 && comboPriceNum > 0 && comboPriceNum < normalPrice

            function openNewCombo() {
              setComboForm(emptyComboForm)
              setShowComboForm(true)
            }
            function openEditCombo(combo: Combo) {
              const ids = combo.products.map((name) => products.find((p) => p.name === name)?.id).filter((id): id is string => Boolean(id))
              setComboForm({ id: combo.id, name: combo.name, description: combo.description || '', season: combo.season || 'General', status: combo.status, price: String(combo.price), productIds: ids })
              setShowComboForm(true)
            }
            function toggleComboProduct(id: string) {
              const nextIds = comboForm.productIds.includes(id) ? comboForm.productIds.filter((x) => x !== id) : [...comboForm.productIds, id]
              const nextNormal = round2(nextIds.map((pid) => products.find((p) => p.id === pid)?.salePrice || 0).reduce((a, b) => a + b, 0))
              const keepPrice = comboForm.price.trim() !== '' && !(comboForm.id == null && Number(comboForm.price) === 0)
              // auto-sugerir precio solo cuando se está creando y no se ha escrito manualmente
              const shouldSuggest = !comboForm.id && (comboForm.price.trim() === '' || Number(comboForm.price) === round2(round2(comboForm.productIds.map((pid) => products.find((p) => p.id === pid)?.salePrice || 0).reduce((a,b)=>a+b,0)) * 0.9))
              const suggested = round2(nextNormal * 0.9)
              setComboForm((prev) => ({ ...prev, productIds: nextIds, price: shouldSuggest ? (nextNormal > 0 ? String(suggested) : '') : (keepPrice ? prev.price : (nextNormal > 0 ? String(suggested) : '')) }))
            }
            function applyRecommendation() {
              const ids = recommended.map((p) => p.id)
              const nextNormal = round2(recommended.reduce((sum, p) => sum + p.salePrice, 0))
              setComboForm((prev) => ({ ...prev, productIds: ids, price: nextNormal > 0 ? String(round2(nextNormal * 0.9)) : prev.price, name: prev.name || `Combo ${recommended.map((p) => p.name.split(' ')[0]).slice(0, 2).join(' + ')}` }))
              notify('info', 'Recomendación aplicada. Puedes ajustar nombre, precio y productos.')
            }
            function saveCombo() {
              const name = comboForm.name.trim()
              const price = Number(comboForm.price)
              const selected = comboForm.productIds.map((id) => products.find((p) => p.id === id)).filter((p): p is Product => Boolean(p))
              if (!name) { notify('warning', 'Escribe el nombre del combo.'); return }
              if (selected.length < 2) { notify('warning', 'Selecciona al menos 2 productos para el combo.'); return }
              if (!(price > 0)) { notify('warning', 'El precio del combo debe ser mayor a 0.'); return }
              const normal = round2(selected.reduce((sum, p) => sum + p.salePrice, 0))
              if (price >= normal) { notify('warning', `El precio del combo (${mxn(price)}) debe ser menor al precio normal (${mxn(normal)}).`); return }
              const combo: Combo = { id: comboForm.id || makeId('combo'), name, description: comboForm.description.trim() || undefined, season: comboForm.season.trim() || undefined, products: selected.map((p) => p.name), price: round2(price), status: comboForm.status }
              setCombos((prev) => comboForm.id ? prev.map((c) => c.id === comboForm.id ? combo : c) : [combo, ...prev])
              setShowComboForm(false)
              setComboForm(emptyComboForm)
              notify('success', comboForm.id ? `Combo actualizado: ${name}` : `Combo creado: ${name}`)
            }

            return (
              <section className="flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center justify-end gap-gutter-md">
                  <button type="button" onClick={openNewCombo} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:opacity-90">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">add_circle</span>
                    <span>Nuevo combo</span>
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
                  <Kpi label="Combos registrados" value={String(combos.length)} note={`${activeCombos.length} activos`} />
                  <Kpi label="Precio promedio" value={mxn(avgPrice)} note="Por combo" />
                  <Kpi label="Productos en combos" value={String(totalProducts)} note="Participaciones" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-md">
                  {combos.map((c) => {
                    const normal = comboNormalPrice(c, products)
                    const cost = comboCost(c, products)
                    const savingCombo = round2(Math.max(0, normal - c.price))
                    return (
                      <article key={c.id} className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                        <div className="flex items-start justify-between gap-gutter-sm">
                          <div>
                            <p className="font-title text-title-md text-on-surface">{c.name}</p>
                            <p className="font-label text-label-sm text-on-surface-variant">{c.products.length} productos{c.season ? ` · ${c.season}` : ''}</p>
                          </div>
                          <span className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${c.status==='activo'?'bg-success-container text-on-success-container':'bg-surface-container text-on-surface-variant'}`}>{c.status==='activo'?'Activo':'Inactivo'}</span>
                        </div>
                        {c.description && <p className="font-body text-body-sm text-on-surface-variant">{c.description}</p>}
                        <ul className="flex flex-col gap-gutter-xs">
                          {c.products.map((pn) => { const p = products.find((x)=>x.name===pn); return <li key={pn} className="flex items-center justify-between gap-gutter-xs font-body text-body-sm text-on-surface-variant"><span className="flex items-center gap-gutter-xs min-w-0"><span className="material-symbols-outlined text-body-md text-primary" aria-hidden="true">check_circle</span><span className="truncate">{p ? productTitle(p) : pn}</span></span><span className="font-mono text-mono-sm tabular-nums shrink-0">{p ? mxn(p.salePrice) : '—'}</span></li> })}
                        </ul>
                        <div className="border-t border-outline-variant pt-gutter-sm flex flex-col gap-gutter-xs">
                          <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Precio normal</span><span className="font-mono text-mono-sm text-on-surface-variant line-through tabular-nums">{mxn(normal)}</span></div>
                          <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Costo (compra)</span><span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">{mxn(cost)}</span></div>
                          <div className="flex items-center justify-between"><span className="font-title text-title-sm text-on-surface">Precio combo</span><span className="font-title text-title-lg text-primary tabular-nums">{mxn(c.price)}</span></div>
                          <div className="flex items-center justify-between"><span className="font-body text-body-sm text-success">Ahorro cliente</span><span className="font-mono text-mono-sm text-success tabular-nums">{mxn(savingCombo)}</span></div>
                        </div>
                        <div className="flex flex-wrap items-center gap-gutter-xs pt-gutter-xs">
                          <button type="button" onClick={()=>openEditCombo(c)} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Editar</button>
                          <button type="button" onClick={()=>{ setCombos((prev)=>prev.map((x)=>x.id===c.id?{...x,status:x.status==='activo'?'inactivo':'activo'}:x)); notify('info', `Combo "${c.name}" ${c.status==='activo'?'desactivado':'activado'}`) }} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">{c.status==='activo'?'Desactivar':'Activar'}</button>
                          <button type="button" onClick={()=>{ setCombos((prev)=>prev.filter((x)=>x.id!==c.id)); notify('warning', `Combo eliminado: ${c.name}`) }} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant text-error font-label text-label-sm hover:bg-error-container">Eliminar</button>
                        </div>
                      </article>
                    )
                  })}
                </div>
                {combos.length===0 && <p className="font-body text-body-md text-on-surface-variant">No hay combos registrados.</p>}

                {showComboForm && (
                  <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={comboForm.id ? 'Editar combo' : 'Nuevo combo'} onClick={(e)=>{ if(e.target===e.currentTarget) setShowComboForm(false) }}>
                    <div className="w-full max-w-4xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
                      <div className="flex items-center justify-between gap-gutter-md">
                        <div>
                          <h3 className="font-title text-title-lg text-on-surface">{comboForm.id ? 'Editar combo' : 'Nuevo combo'}</h3>
                          <p className="font-body text-body-sm text-on-surface-variant">Selecciona productos, revisa los menos vendidos y define el precio del combo.</p>
                        </div>
                        <button type="button" onClick={()=>setShowComboForm(false)} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                          <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
                        <div className="flex flex-col gap-gutter-sm">
                          <div className="p-gutter-sm rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
                            <div className="flex items-center justify-between gap-gutter-sm">
                              <p className="font-label text-label-md text-on-surface">Recomendación (5 menos vendidos)</p>
                              <button type="button" onClick={applyRecommendation} className="px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm hover:opacity-90">Usar recomendación</button>
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left border-collapse">
                                <thead><tr className="border-b border-outline-variant">{['Producto','Vendidos','Stock','Compra'].map((h)=><th key={h} className="py-gutter-xs pr-gutter-sm font-label text-label-sm text-on-surface-variant">{h}</th>)}</tr></thead>
                                <tbody>
                                  {low5.map(({ product: p, units }) => (
                                    <tr key={p.id} className="border-b border-outline-variant/60 last:border-b-0">
                                      <td className="py-gutter-xs pr-gutter-sm font-body text-body-sm text-on-surface">{productTitle(p)}</td>
                                      <td className="py-gutter-xs pr-gutter-sm font-mono text-mono-sm text-on-surface-variant tabular-nums">{units}</td>
                                      <td className="py-gutter-xs pr-gutter-sm font-mono text-mono-sm text-on-surface-variant tabular-nums">{p.stock}</td>
                                      <td className="py-gutter-xs pr-gutter-sm font-mono text-mono-sm text-on-surface-variant tabular-nums">{mxn(p.cost)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            {recommended.length > 0 && <p className="font-body text-body-sm text-on-surface-variant">Sugerencia: <span className="text-on-surface font-medium">{recommended.map(productTitle).join(' + ')}</span> · precio sugerido {mxn(suggestComboPrice(recommended))}.</p>}
                          </div>

                          <div className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Productos del combo* (selecciona 2 o más)</span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs max-h-72 overflow-auto pr-gutter-xs">
                              {products.filter((p)=>p.active).map((p) => {
                                const checked = comboForm.productIds.includes(p.id)
                                const sold = unitsSoldByProduct(sales, products)[p.id] || 0
                                return (
                                  <label key={p.id} className={`flex items-start gap-gutter-xs p-gutter-xs rounded border cursor-pointer ${checked ? 'border-primary bg-primary-95' : 'border-outline-variant bg-surface-container-low'}`}>
                                    <input type="checkbox" checked={checked} onChange={() => toggleComboProduct(p.id)} className="mt-1" />
                                    <span className="min-w-0">
                                      <span className="block font-body text-body-sm text-on-surface">{productTitle(p)}</span>
                                      <span className="block font-label text-label-sm text-on-surface-variant">Venta {mxn(p.salePrice)} · Compra {mxn(p.cost)} · Vendidos {sold}</span>
                                    </span>
                                  </label>
                                )
                              })}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-col gap-gutter-sm">
                          <Input label="Nombre del combo*" value={comboForm.name} onChange={(v)=>setComboForm({ ...comboForm, name: v })} required />
                          <label className="flex flex-col gap-gutter-xs">
                            <span className="font-label text-label-sm text-on-surface-variant">Descripción</span>
                            <input value={comboForm.description} onChange={(e)=>setComboForm({ ...comboForm, description: e.target.value })} placeholder="Ej. Desayuno rápido, temporada escolar..." className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                            <label className="flex flex-col gap-gutter-xs">
                              <span className="font-label text-label-sm text-on-surface-variant">Temporada / etiqueta</span>
                              <input value={comboForm.season} onChange={(e)=>setComboForm({ ...comboForm, season: e.target.value })} placeholder="General, Navidad..." className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
                            </label>
                            <label className="flex flex-col gap-gutter-xs">
                              <span className="font-label text-label-sm text-on-surface-variant">Estado</span>
                              <select value={comboForm.status} onChange={(e)=>setComboForm({ ...comboForm, status: e.target.value as 'activo'|'inactivo' })} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
                                <option value="activo">Activo</option>
                                <option value="inactivo">Inactivo</option>
                              </select>
                            </label>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm items-end">
                            <Input label="Precio del combo*" type="number" value={comboForm.price} onChange={(v)=>setComboForm({ ...comboForm, price: v })} required />
                            <button type="button" onClick={()=>{ if (normalPrice > 0) setComboForm((prev)=>({ ...prev, price: String(round2(normalPrice * 0.9)) })) }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container">Sugerir precio (-10%)</button>
                          </div>

                          <div className="p-gutter-md rounded border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs">
                            <p className="font-label text-label-md text-on-surface">Resumen del combo</p>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Productos</span><span className="font-mono text-mono-sm text-on-surface">{selectedProducts.length}</span></div>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Precio normal</span><span className="font-mono text-mono-sm text-on-surface tabular-nums">{mxn(normalPrice)}</span></div>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Costo total (compra)</span><span className="font-mono text-mono-sm text-on-surface tabular-nums">{mxn(comboCostTotal)}</span></div>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Precio combo</span><span className="font-mono text-mono-md text-primary font-semibold tabular-nums">{mxn(comboPriceNum || 0)}</span></div>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-success">Ahorro al cliente</span><span className="font-mono text-mono-sm text-success tabular-nums">{mxn(savings)}</span></div>
                            <div className="flex items-center justify-between"><span className="font-body text-body-sm text-on-surface-variant">Margen estimado</span><span className={`font-mono text-mono-sm tabular-nums ${margin >= 0 ? 'text-on-surface' : 'text-error'}`}>{mxn(margin)}</span></div>
                            {normalPrice > 0 && comboPriceNum >= normalPrice && <p className="font-body text-body-sm text-error">El precio del combo debe ser menor al precio normal para que haya descuento.</p>}
                            {selectedProducts.length > 0 && selectedProducts.length < 2 && <p className="font-body text-body-sm text-warning">Selecciona al menos 2 productos.</p>}
                          </div>
                        </div>
                      </div>

                      <div className="flex justify-end gap-gutter-sm">
                        <button type="button" onClick={()=>setShowComboForm(false)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                        <button type="button" onClick={saveCombo} disabled={!canSaveCombo} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${canSaveCombo ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface-variant cursor-not-allowed'}`}>{comboForm.id ? 'Guardar cambios' : 'Crear combo'}</button>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )
          })()}

          {active === 'reportes' && (() => {
            const daysBetween = (start: string, end: string) => { const out: string[] = []; let cur = start; while (cur <= end && out.length < 180) { out.push(cur); cur = addDays(cur, 1) } return out }
            const rangeStartEffective = reportStart <= reportEnd ? reportStart : reportEnd
            const rangeEndEffective = reportStart <= reportEnd ? reportEnd : reportStart
            const weekEnd = addDays(reportWeekStart, 6)
            const repSales = sales.filter((x) => x.status !== 'cancelada').filter((x) => {
              if (reportRange === 'todo') return true
              if (reportRange === 'semana') return x.date >= reportWeekStart && x.date <= weekEnd
              return x.date >= rangeStartEffective && x.date <= rangeEndEffective
            }).sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
            const repTotal = repSales.reduce((sum, x) => sum + x.total, 0)
            const repTickets = repSales.length
            const repAvg = repTickets ? repTotal / repTickets : 0
            const repItems = repSales.reduce((sum, x) => sum + x.items, 0)
            const repPay = { efectivo: 0, tarjeta: 0, transferencia: 0, por_pagar: 0 }
            for (const sale of repSales) for (const p of sale.payments) repPay[p.method] += p.amount
            const unitsByProduct = unitsSoldByProduct(repSales, products)
            const topProducts = products.map((p) => {
              const units = unitsByProduct[p.id] || 0
              return { id: p.id, name: productTitle(p), units, revenue: round2(units * p.salePrice) }
            }).filter((x) => x.units > 0).sort((a, b) => b.revenue - a.revenue || b.units - a.units).slice(0, 5)
            const reportDayDates = (() => {
              if (reportRange === 'semana') return daysBetween(reportWeekStart, weekEnd)
              if (reportRange === 'rango') {
                const span = daysBetween(rangeStartEffective, rangeEndEffective)
                return span.length <= 45 ? span : Array.from(new Set(repSales.map((x) => x.date))).sort()
              }
              const dates = repSales.map((x) => x.date).sort()
              if (dates.length === 0) return []
              const span = daysBetween(dates[0], TODAY)
              return span.length <= 45 ? span : Array.from(new Set(dates)).sort()
            })()
            const reportChartDays = reportDayDates.map((date) => {
              const daySales = repSales.filter((x) => x.date === date)
              return { date, amount: daySales.reduce((sum, x) => sum + x.total, 0), tickets: daySales.length }
            })
            const maxPay = Math.max(1, ...Object.values(repPay))
            const payRows: [string, number, string][] = [['Efectivo', repPay.efectivo, 'bg-primary'], ['Tarjeta', repPay.tarjeta, 'bg-success'], ['Transferencia', repPay.transferencia, 'bg-warning'], ['Por pagar', repPay.por_pagar, 'bg-error']]
            const periodLabel = reportRange === 'semana' ? formatDateRange(reportWeekStart, weekEnd) : reportRange === 'rango' ? formatDateRange(rangeStartEffective, rangeEndEffective) : 'Todo el historial'
            const currentYear = Number(TODAY.slice(0, 4))
            const isHistory = reportRange === 'todo'
            const dataYears = sales.filter((x) => x.status !== 'cancelada').map((x) => Number(x.date.slice(0, 4))).filter((y) => Number.isFinite(y))
            const earliestDataYear = dataYears.length > 0 ? Math.min(...dataYears) : currentYear
            const yearFloor = Math.min(earliestDataYear, currentYear - 1)
            const reportYearSelected = Math.min(currentYear, Math.max(yearFloor, reportYear))
            const reportYearData = Array.from({ length: currentYear - yearFloor + 1 }, (_, i) => yearFloor + i).map((year) => {
              const yearSales = sales.filter((x) => x.status !== 'cancelada' && Number(x.date.slice(0, 4)) === year)
              return { year, amount: yearSales.reduce((sum, x) => sum + x.total, 0), tickets: yearSales.length }
            })
            const selectedYearData = reportYearData.find((d) => d.year === reportYearSelected) || { year: reportYearSelected, amount: 0, tickets: 0 }
            const handlePrintReport = () => {
              const now = new Date()
              const generatedAt = `${formatLongDate(TODAY)} ${now.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}`
              const reportData: ReportPrintData = {
                businessName: printer.businessName || 'GarPoz',
                slogan: printer.slogan,
                address: printer.address,
                phone: printer.phone,
                logo: printer.logo,
                periodLabel,
                ivaRate: printer.ivaRate,
                generatedAt,
                totals: { sales: repTotal, tickets: repTickets, average: repAvg, items: repItems, pending: repPay.por_pagar },
                payments: [
                  { label: 'Efectivo', amount: repPay.efectivo },
                  { label: 'Tarjeta', amount: repPay.tarjeta },
                  { label: 'Transferencia', amount: repPay.transferencia },
                  { label: 'Por pagar', amount: repPay.por_pagar },
                ],
                topProducts: topProducts.map((p) => ({ name: p.name, units: p.units, revenue: p.revenue })),
                sales: repSales.slice(0, 150).map((s) => ({
                  folio: s.folio, date: s.date, time: s.time,
                  method: paymentMethodLabel(s.paymentMethod, s.customerName),
                  items: s.items, total: s.total,
                })),
                truncatedSales: repSales.length > 150,
              }
              void printSalesReport(reportData)
            }
            return (
              <section className="flex flex-col gap-gutter-md">
                <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                  <div>
                    <h2 className="font-headline text-headline-md text-on-surface">Reportes</h2>
                    <p className="font-body text-body-sm text-on-surface-variant">Consulta el periodo y envíalo directo a la impresora configurada.</p>
                  </div>
                  <button type="button" onClick={handlePrintReport} disabled={printingBusy} className="inline-flex items-center gap-gutter-xs px-gutter-lg py-gutter-sm rounded bg-primary text-on-primary font-label text-label-lg hover:bg-primary-container disabled:opacity-50">
                    <span className="material-symbols-outlined text-title-md" aria-hidden="true">print</span>
                    <span>{printingBusy ? 'Preparando impresión…' : 'Imprimir reporte'}</span>
                  </button>
                </div>
                <div className="flex flex-col gap-gutter-sm" role="group" aria-label="Periodo del reporte">
                  <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      {([['semana', 'Por semana'], ['todo', 'Historial completo']] as const).map(([k, label]) => (
                        <button key={k} type="button" onClick={() => setReportRange(k)} aria-pressed={reportRange === k} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${reportRange === k ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container-low'}`}>{label}</button>
                      ))}
                    </div>
                    <button type="button" onClick={() => setReportRange('rango')} aria-pressed={reportRange === 'rango'} className={`px-gutter-md py-gutter-sm rounded font-label text-label-md ${reportRange === 'rango' ? 'bg-primary text-on-primary' : 'bg-surface-container-lowest border border-outline-variant text-on-surface hover:bg-surface-container-low'}`}>Rango específico</button>
                  </div>
                  {reportRange === 'semana' && (
                    <div className="flex flex-wrap items-center gap-gutter-xs">
                      <button type="button" aria-label="Semana anterior" title="Semana anterior" onClick={() => setReportWeekStart((w) => addDays(w, -7))} className="inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_left</span>
                      </button>
                      <span className="px-gutter-sm font-label text-label-md text-on-surface min-w-48 text-center">{formatDateRange(reportWeekStart, weekEnd)}</span>
                      <button type="button" aria-label="Semana siguiente" title="Semana siguiente" onClick={() => setReportWeekStart((w) => addDays(w, 7))} className="inline-flex items-center justify-center w-9 h-9 rounded border border-outline-variant bg-surface-container-lowest hover:bg-surface-container">
                        <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_right</span>
                      </button>
                      {reportWeekStart !== currentWeekStart && (
                        <button type="button" onClick={() => setReportWeekStart(currentWeekStart)} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Semana actual</button>
                      )}
                    </div>
                  )}
                  {reportRange === 'rango' && (
                    <div className="flex flex-wrap items-center justify-end gap-gutter-sm">
                      <label className="flex items-center gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Desde</span>
                        <input type="date" value={reportStart} max={reportEnd} onChange={(e) => setReportStart(e.target.value)} className="py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                      </label>
                      <label className="flex items-center gap-gutter-xs">
                        <span className="font-label text-label-sm text-on-surface-variant">Hasta</span>
                        <input type="date" value={reportEnd} min={reportStart} onChange={(e) => setReportEnd(e.target.value)} className="py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" />
                      </label>
                      <button type="button" onClick={() => { setReportStart(`${TODAY.slice(0, 8)}01`); setReportEnd(TODAY) }} className="px-gutter-sm py-gutter-xs rounded border border-outline-variant font-label text-label-sm hover:bg-surface-container">Mes actual</button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md">
                  <Kpi label="Ventas del periodo" value={mxn(repTotal)} note={`${repTickets} tickets · ${periodLabel}`} />
                  <Kpi label="Ticket promedio" value={mxn(repAvg)} note="Por venta" />
                  <Kpi label="Artículos vendidos" value={String(repItems)} note="Piezas" />
                  <Kpi label="Por pagar pendiente" value={mxn(repPay.por_pagar)} note="Incluido en ventas" valueClass="text-warning" />
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-md items-start">
                  <article className="lg:col-span-7 p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                      <h3 className="font-title text-title-md text-on-surface">{isHistory ? 'Ventas por año' : 'Ventas por día'}</h3>
                      {isHistory ? (
                        <div className="flex items-center gap-gutter-xs" role="group" aria-label="Cambiar año">
                          <button type="button" aria-label="Año anterior" title="Año anterior" onClick={() => setReportYear(Math.max(yearFloor, reportYearSelected - 1))} disabled={reportYearSelected <= yearFloor} className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_left</span>
                          </button>
                          <span className="px-gutter-sm font-label text-label-md text-on-surface min-w-16 text-center tabular-nums" aria-live="polite">{reportYearSelected}</span>
                          <button type="button" aria-label="Año siguiente" title="Año siguiente" onClick={() => setReportYear(Math.min(currentYear, reportYearSelected + 1))} disabled={reportYearSelected >= currentYear} className="inline-flex items-center justify-center w-8 h-8 rounded border border-outline-variant bg-surface-container-lowest text-on-surface hover:bg-surface-container disabled:opacity-40 disabled:cursor-not-allowed">
                            <span className="material-symbols-outlined text-title-md" aria-hidden="true">chevron_right</span>
                          </button>
                        </div>
                      ) : (
                        <span className="font-label text-label-sm text-on-surface-variant">{periodLabel}</span>
                      )}
                    </div>
                    <div className="w-full max-w-xl">
                      {isHistory ? (
                        <>
                          <YearBarChart years={reportYearData} selectedYear={reportYearSelected} onSelect={(year) => setReportYear(year)} />
                          <p className="font-body text-body-sm text-on-surface-variant mt-gutter-sm">Total de <span className="font-medium text-on-surface">{reportYearSelected}</span>: <span className="font-mono text-on-surface tabular-nums">{mxn(selectedYearData.amount)}</span> · {selectedYearData.tickets} ticket(s). Usa las flechas o haz clic en una barra para cambiar de año.</p>
                        </>
                      ) : (
                        <>
                          {reportChartDays.length === 0 ? <p className="font-body text-body-md text-on-surface-variant">Sin ventas en el periodo.</p> : (
                            <SalesBarChart days={reportChartDays} onSelect={(date) => setDaySalesDate(date)} selectedDate={daySalesDate || undefined} />
                          )}
                        </>
                      )}
                    </div>
                  </article>
                  <article className="lg:col-span-5 p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col gap-gutter-sm">
                    <h3 className="font-title text-title-md text-on-surface">Métodos de pago</h3>
                    <div className="flex flex-col gap-gutter-sm">
                      {payRows.map(([label, amount, color]) => (
                        <div key={label} className="flex flex-col gap-gutter-xs">
                          <div className="flex items-center justify-between font-body text-body-sm">
                            <span className="text-on-surface">{label}</span>
                            <span className="font-mono tabular-nums text-on-surface-variant">{mxn(amount)} ({repTotal ? Math.round((amount / repTotal) * 100) : 0}%)</span>
                          </div>
                          <div className="w-full h-2.5 rounded-full bg-surface-container">
                            <div className={`h-2.5 rounded-full ${color}`} style={{ width: `${Math.round((amount / maxPay) * 100)}%` }}></div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                </div>
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-gutter-md">
                  <article className="rounded-md bg-surface-container-lowest border border-outline-variant overflow-hidden">
                    <h3 className="font-title text-title-md text-on-surface p-gutter-md pb-gutter-sm">Productos más vendidos</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-surface-container-low border-y border-outline-variant"><tr>{['Producto', 'Piezas', 'Ingresos'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                        <tbody className="divide-y divide-outline-variant">
                          {topProducts.map((p) => <tr key={p.id} className="hover:bg-surface-container-low"><td className="px-gutter-md py-gutter-sm font-body text-body-md">{p.name}</td><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm">{p.units}</td><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm font-medium">{mxn(p.revenue)}</td></tr>)}
                          {topProducts.length === 0 && <tr><td colSpan={3} className="px-gutter-md py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">Sin datos en el periodo.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </article>
                  <article className="rounded-md bg-surface-container-lowest border border-outline-variant overflow-hidden">
                    <h3 className="font-title text-title-md text-on-surface p-gutter-md pb-gutter-sm">Últimas ventas</h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="bg-surface-container-low border-y border-outline-variant"><tr>{['Folio', 'Fecha', 'Pago', 'Total'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr></thead>
                        <tbody className="divide-y divide-outline-variant">
                          {repSales.slice(0, 6).map((sale) => <tr key={sale.id} className="hover:bg-surface-container-low"><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{sale.folio}</td><td className="px-gutter-md py-gutter-sm font-mono text-mono-xs text-on-surface-variant">{sale.date} {sale.time}</td><td className="px-gutter-md py-gutter-sm font-body text-body-sm">{sale.paymentMethod}</td><td className="px-gutter-md py-gutter-sm font-mono text-mono-sm font-medium">{mxn(sale.total)}</td></tr>)}
                          {repSales.length === 0 && <tr><td colSpan={4} className="px-gutter-md py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">Sin ventas.</td></tr>}
                        </tbody>
                      </table>
                    </div>
                  </article>
                </div>
              </section>
            )
          })()}

        </main>
      </div>

      {purchaseToDelete && (() => {
        const isReceived = purchaseToDelete.status === 'recibida'
        const blockers = purchaseDeleteBlockers(purchaseToDelete)
        return (
          <div className="fixed inset-0 z-[75] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Eliminar compra" onClick={(e) => { if (e.target === e.currentTarget) setPurchaseToDeleteId(null) }}>
            <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <div>
                <h3 className="font-title text-title-lg text-on-surface">Eliminar compra</h3>
                <p className="font-body text-body-sm text-on-surface-variant">Compra <span className="font-mono text-on-surface">{purchaseToDelete.folio}</span> · {purchaseToDelete.supplier} · {mxn(purchaseToDelete.total)}</p>
              </div>
              {isReceived ? (
                blockers.length > 0 ? (
                  <div className="rounded border border-error bg-error-container p-gutter-sm flex flex-col gap-gutter-xs font-body text-body-sm text-on-error-container">
                    <p className="font-medium">No se puede eliminar porque parte de esa mercancía ya se vendió y el stock quedaría negativo:</p>
                    <ul className="list-disc pl-5">
                      {blockers.map((b) => <li key={b}>{b}</li>)}
                    </ul>
                  </div>
                ) : (
                  <p className="rounded border border-warning bg-warning-container p-gutter-sm font-body text-body-sm text-on-warning-container">Esta compra ya se recibió: al eliminarla se restarán las cantidades compradas de las existencias actuales. Esta acción no se puede deshacer.</p>
                )
              ) : (
                <p className="rounded border border-outline-variant bg-surface-container-low p-gutter-sm font-body text-body-sm text-on-surface-variant">{purchaseToDelete.status === 'borrador' ? 'Es un borrador: no afectó existencias ni costos.' : 'La compra está cancelada: no afecta existencias.'} Esta acción no se puede deshacer.</p>
              )}
              <div className="flex flex-wrap justify-end gap-gutter-sm">
                <button type="button" onClick={() => setPurchaseToDeleteId(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                <button type="button" onClick={confirmDeletePurchase} disabled={isReceived && blockers.length > 0} className="px-gutter-md py-gutter-sm rounded bg-error text-on-error font-label text-label-md disabled:opacity-50 disabled:cursor-not-allowed">Eliminar compra</button>
              </div>
            </div>
          </div>
        )
      })()}

      {cutToDelete && (
        <div className="fixed inset-0 z-[75] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Eliminar corte" onClick={(e) => { if (e.target === e.currentTarget) setCutToDeleteId(null) }}>
          <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-lg text-on-surface">Eliminar corte</h3>
              <p className="font-body text-body-sm text-on-surface-variant">Corte <span className="font-mono text-on-surface">{cutToDelete.folio}</span> · {cutToDelete.date} {cutToDelete.time} · {mxn(cutToDelete.totalSales)}</p>
            </div>
            <p className="rounded border border-warning bg-warning-container p-gutter-sm font-body text-body-sm text-on-warning-container">Se eliminará solo el registro del corte; las ventas no se modifican. Si era el corte de hoy, podrás volver a realizarlo. Esta acción no se puede deshacer.</p>
            <div className="flex flex-wrap justify-end gap-gutter-sm">
              <button type="button" onClick={() => setCutToDeleteId(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
              <button type="button" onClick={confirmDeleteCut} className="px-gutter-md py-gutter-sm rounded bg-error text-on-error font-label text-label-md">Eliminar corte</button>
            </div>
          </div>
        </div>
      )}

      {passwordPrompt && (() => {
        const action = passwordPrompt
        const product = products.find((p) => p.id === action.productId)
        if (!product) return null
        const title = productTitle(product)
        const isDelete = action.kind === 'delete'
        return (
          <div className="fixed inset-0 z-[90] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Ingresar contraseña" onClick={(e) => { if (e.target === e.currentTarget) closePasswordPrompt() }}>
            <form onSubmit={(e) => { e.preventDefault(); confirmPasswordPrompt() }} className="w-full max-w-md rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <div className="flex items-start justify-between gap-gutter-sm">
                <div className="flex items-start gap-gutter-sm min-w-0">
                  <span className="inline-flex items-center justify-center w-10 h-10 rounded bg-primary-95 text-primary shrink-0" aria-hidden="true">
                    <span className="material-symbols-outlined text-title-lg">lock</span>
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-title text-title-lg text-on-surface">Ingresar contraseña</h3>
                    <p className="font-body text-body-sm text-on-surface-variant break-words">
                      {isDelete
                        ? `Para eliminar "${title}" escribe la contraseña de administrador.`
                        : `Para ${action.mode === 'entrada' ? 'registrar una entrada de' : 'ajustar las existencias de'} "${title}" escribe la contraseña de administrador.`}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={closePasswordPrompt} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container shrink-0" aria-label="Cerrar">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                </button>
              </div>
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-sm text-on-surface-variant">Contraseña de administrador*</span>
                <input
                  type="password"
                  autoFocus
                  value={passwordPromptValue}
                  onChange={(e) => { setPasswordPromptValue(e.target.value); if (passwordPromptError) setPasswordPromptError('') }}
                  aria-label="Contraseña de administrador"
                  autoComplete="current-password"
                  className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface"
                />
              </label>
              {passwordPromptError && <p role="alert" className="font-body text-body-sm text-error">{passwordPromptError}</p>}
              <div className="flex flex-wrap justify-end gap-gutter-sm">
                <button type="button" onClick={closePasswordPrompt} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
                <button type="submit" className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90">Continuar</button>
              </div>
            </form>
          </div>
        )
      })()}

      {productToDelete && (
        <div className="fixed inset-0 z-[90] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Confirmar eliminación de producto" onClick={(e) => { if (e.target === e.currentTarget) setProductToDeleteId(null) }}>
          <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-lg text-on-surface">Confirmar eliminación</h3>
              <p className="font-body text-body-md text-on-surface">{productTitle(productToDelete)}</p>
              <p className="font-body text-body-sm text-on-surface-variant">
                Código: <span className="font-mono">{productToDelete.barcode || '—'}</span> · Proveedor: {productToDelete.supplier || '—'} · Existencias: <span className="font-mono">{productToDelete.stock}</span>
              </p>
            </div>
            <p className="rounded border border-error bg-error-container p-gutter-sm font-body text-body-sm text-on-error-container">
              Se eliminará permanentemente del inventario, de los combos y del catálogo. Las ventas y compras ya registradas se conservan. Esta acción no se puede deshacer.
            </p>
            <div className="flex flex-wrap justify-end gap-gutter-sm">
              <button type="button" onClick={() => setProductToDeleteId(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md">Cancelar</button>
              <button type="button" onClick={confirmDeleteProduct} className="inline-flex items-center gap-gutter-xs px-gutter-md py-gutter-sm rounded bg-error text-on-error font-label text-label-md hover:opacity-90">
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">delete</span>
                <span>Eliminar producto</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDraft && (
        <div className="fixed inset-0 z-[85] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Recuperar venta en curso">
          <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-lg text-on-surface">Venta en curso sin cobrar</h3>
              <p className="font-body text-body-sm text-on-surface-variant">GarPoz encontró un carrito guardado antes de que la app se cerrara o se cortara la luz ({formatClock(pendingDraft.savedAt)}). No se registró ninguna venta todavía.</p>
            </div>
            <ul className="font-body text-body-sm text-on-surface-variant list-disc pl-5">
              <li>{pendingDraft.cart.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0)} artículo(s) en {pendingDraft.cart.length} línea(s).</li>
              <li>Se revisarán precios y existencias actuales al recuperarlo.</li>
            </ul>
            <p className="font-body text-body-sm text-warning">Si la venta ya se cobró en otro dispositivo, descarta este borrador para no cobrarla dos veces.</p>
            <div className="flex flex-wrap justify-end gap-gutter-sm">
              <button type="button" onClick={discardPendingDraft} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md hover:bg-surface-container">Descartar borrador</button>
              <button type="button" onClick={recoverPendingDraft} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90">Recuperar venta en curso</button>
            </div>
          </div>
        </div>
      )}

      {pendingRestore && (
        <div className="fixed inset-0 z-[80] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Confirmar restauración de respaldo" onClick={(e) => { if (e.target === e.currentTarget && !backupBusy) setPendingRestore(null) }}>
          <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-lg text-on-surface">Restaurar respaldo</h3>
              <p className="font-body text-body-sm text-on-surface-variant">Archivo: <span className="font-mono text-on-surface">{pendingRestore.fileName}</span></p>
            </div>
            <p className="font-body text-body-md text-on-surface">Se reemplazarán los datos actuales por los del respaldo:</p>
            <ul className="font-body text-body-sm text-on-surface-variant list-disc pl-5">
              <li>{pendingRestore.backup.data.products.length} producto(s)</li>
              <li>{pendingRestore.backup.data.sales.length} venta(s)</li>
              <li>{pendingRestore.backup.data.purchases.length} compra(s)</li>
              <li>{pendingRestore.backup.data.cuts.length} corte(s)</li>
              <li>{pendingRestore.backup.data.persons.length} persona(s) y {pendingRestore.backup.data.combos.length} combo(s)</li>
            </ul>
            {cloudConfig && (
              <p className="rounded border border-error bg-error-container p-gutter-sm font-body text-body-sm text-on-error-container">
                Este dispositivo está conectado a la base compartida. Al restaurar, el respaldo también reemplazará los datos de la nube y de los demás dispositivos conectados.
              </p>
            )}
            <p className="font-body text-body-sm text-warning">Esta acción no se puede deshacer. Si tienes datos actuales que quieres conservar, cancela y descarga primero un respaldo.</p>
            <div className="flex justify-end gap-gutter-sm">
              <button type="button" onClick={() => setPendingRestore(null)} disabled={backupBusy} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md disabled:opacity-50">Cancelar</button>
              <button type="button" onClick={confirmRestore} disabled={backupBusy} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md disabled:opacity-50">{backupBusy ? 'Restaurando…' : 'Restaurar respaldo'}</button>
            </div>
          </div>
        </div>
      )}

      {pendingCloudJoin && (
        <div className="fixed inset-0 z-[80] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Conectar con la base compartida" onClick={(e) => { if (e.target === e.currentTarget && !cloudBusy) setPendingCloudJoin(null) }}>
          <div className="w-full max-w-lg rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h3 className="font-title text-title-lg text-on-surface">Conectar con la base compartida</h3>
              <p className="font-body text-body-sm text-on-surface-variant">Este dispositivo ya tiene datos propios y la base compartida también. Elige cómo quieres continuar:</p>
            </div>
            <ul className="font-body text-body-sm text-on-surface-variant list-disc pl-5">
              <li>En este dispositivo: {products.length} producto(s), {sales.length} venta(s), {purchases.length} compra(s).</li>
              <li>En la nube: {pendingCloudJoin.pulled.payload.data.products.length} producto(s), {pendingCloudJoin.pulled.payload.data.sales.length} venta(s), {pendingCloudJoin.pulled.payload.data.purchases.length} compra(s).</li>
            </ul>
            <div className="rounded border border-outline-variant bg-surface-container-low p-gutter-sm flex flex-col gap-gutter-xs font-body text-body-sm text-on-surface-variant">
              <p><span className="font-label text-label-md text-on-surface">Combinar ambos:</span> conserva lo registrado en este dispositivo y lo de la nube; los registros con el mismo identificador se unifican.</p>
              <p><span className="font-label text-label-md text-on-surface">Usar solo la nube:</span> reemplaza los datos de este dispositivo por los de la base compartida.</p>
            </div>
            <p className="font-body text-body-sm text-warning">Si tienes dudas, descarga primero un respaldo de este dispositivo en “Base de datos de producción y respaldo”.</p>
            <div className="flex flex-wrap justify-end gap-gutter-sm">
              <button type="button" onClick={() => setPendingCloudJoin(null)} disabled={cloudBusy} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md disabled:opacity-50">Cancelar</button>
              <button type="button" onClick={confirmJoinUseCloud} disabled={cloudBusy} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md disabled:opacity-50">Usar solo la nube</button>
              <button type="button" onClick={confirmJoinMerge} disabled={cloudBusy} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md disabled:opacity-50">Combinar ambos</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: ventas de un día */}
      {daySalesDate && (() => {
        const daySales = sales.filter((s) => s.date === daySalesDate).sort((a, b) => b.time.localeCompare(a.time))
        const dayActive = daySales.filter((s) => s.status !== 'cancelada')
        const dayTotal = dayActive.reduce((sum, s) => sum + s.total, 0)
        return (
          <div className="fixed inset-0 z-[70] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label="Ventas del día" onClick={(e) => { if (e.target === e.currentTarget) setDaySalesDate(null) }}>
            <div className="w-full max-w-3xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <div className="flex items-start justify-between gap-gutter-md">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">Ventas del día</h3>
                  <p className="font-body text-body-md text-on-surface-variant">{formatLongDate(daySalesDate)}</p>
                </div>
                <button type="button" onClick={() => setDaySalesDate(null)} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                </button>
              </div>
              <div className="rounded-md border border-outline-variant overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[560px]">
                  <thead className="bg-surface-container-low border-b border-outline-variant">
                    <tr>{['Hora', 'Folio', 'Pago', 'Artículos', 'Estado', 'Total'].map((h) => <th key={h} className="px-gutter-md py-gutter-sm font-label text-label-md text-on-surface-variant">{h}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant">
                    {daySales.map((s) => (
                      <tr key={s.id} className="hover:bg-surface-container-low">
                        <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{s.time}</td>
                        <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-primary">{s.folio}</td>
                        <td className="px-gutter-md py-gutter-sm font-body text-body-sm text-on-surface">{paymentMethodLabel(s.paymentMethod, s.customerName)}</td>
                        <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-on-surface-variant">{s.items}</td>
                        <td className="px-gutter-md py-gutter-sm">
                          {s.status === 'cancelada'
                            ? <span className="px-gutter-sm py-gutter-xs rounded-full bg-error-container text-on-error-container font-label text-label-sm">Cancelada</span>
                            : <span className="px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-label text-label-sm">Activa</span>}
                        </td>
                        <td className={`px-gutter-md py-gutter-sm font-mono text-mono-md ${s.status === 'cancelada' ? 'text-on-surface-variant line-through' : 'text-on-surface'}`}>{mxn(s.total)}</td>
                      </tr>
                    ))}
                    {daySales.length === 0 && (
                      <tr><td colSpan={6} className="px-gutter-md py-gutter-lg font-body text-body-md text-on-surface-variant text-center">No hay ventas registradas este día.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <p className="font-label text-label-md text-on-surface">Total del día: <span className="font-mono text-mono-md text-primary">{mxn(dayTotal)}</span> <span className="text-on-surface-variant">({dayActive.length} ticket(s) activos)</span></p>
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  <button type="button" onClick={() => { setDaySalesDate(null); setActive('caja') }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md text-on-surface hover:bg-surface-container">Ver en Cortes</button>
                  <button type="button" onClick={() => { const d = daySalesDate; setDaySalesDate(null); setSalesDate(d); setActive('ventas') }} className="px-gutter-md py-gutter-sm rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90">Ver en Ventas</button>
                  <button type="button" onClick={() => setDaySalesDate(null)} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md text-on-surface hover:bg-surface-container">Cerrar</button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Modal: estado de cuenta y abonos por persona */}
      {debtPersonId && (() => {
        const person = persons.find((p) => p.id === debtPersonId)
        const personSales = sales.filter((s) => s.customerId === debtPersonId && s.paymentMethod === 'por_pagar' && s.status !== 'cancelada').sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time))
        const pendingSales = personSales.filter((s) => salePending(s) > 0)
        const totalPending = pendingSales.reduce((sum, s) => sum + salePending(s), 0)
        const displayName = person?.name || personSales[0]?.customerName || 'Persona'
        return (
          <div className="fixed inset-0 z-[70] bg-black/30 backdrop-blur-sm flex items-center justify-center p-gutter-lg" role="dialog" aria-modal="true" aria-label={`Estado de cuenta de ${displayName}`} onClick={(e) => { if (e.target === e.currentTarget) setDebtPersonId(null) }}>
            <div className="w-full max-w-3xl max-h-[90dvh] overflow-auto rounded-md bg-surface-container-lowest border border-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
              <div className="flex items-start justify-between gap-gutter-md">
                <div>
                  <h3 className="font-title text-title-lg text-on-surface">{displayName}</h3>
                  <p className="font-body text-body-md text-on-surface-variant">Productos comprados, fecha de compra y saldo pendiente.</p>
                </div>
                <button type="button" onClick={() => { setDebtPersonId(null); setAbonoSaleId(null); setAbonoAmount('') }} className="inline-flex items-center justify-center w-10 h-10 rounded border border-outline-variant text-on-surface hover:bg-surface-container" aria-label="Cerrar">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
                </button>
              </div>

              <div className="flex flex-col gap-gutter-sm">
                {personSales.map((s) => {
                  const paid = Math.min(s.total, salePaidAmount(s))
                  const pending = salePending(s)
                  return (
                    <article key={s.id} className="rounded-md border border-outline-variant bg-surface-container-low p-gutter-md flex flex-col gap-gutter-sm">
                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                        <div className="flex flex-wrap items-center gap-gutter-sm">
                          <span className="font-mono text-mono-md text-primary">{s.folio}</span>
                          <span className="font-body text-body-sm text-on-surface-variant">{s.date} · {s.time}</span>
                        </div>
                        {pending > 0
                          ? <span className="px-gutter-sm py-gutter-xs rounded-full bg-warning-container text-on-warning-container font-label text-label-sm">Pendiente</span>
                          : <span className="px-gutter-sm py-gutter-xs rounded-full bg-success-container text-on-success-container font-label text-label-sm">Liquidada</span>}
                      </div>
                      <div className="rounded border border-outline-variant bg-surface-container-lowest overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead className="bg-surface-container-low border-b border-outline-variant">
                            <tr>{['Producto', 'Cantidad', 'Precio', 'Importe'].map((h) => <th key={h} className="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant">{h}</th>)}</tr>
                          </thead>
                          <tbody className="divide-y divide-outline-variant">
                            {s.lines && s.lines.length > 0 ? s.lines.map((l, i) => (
                              <tr key={`${l.productId}-${i}`}>
                                <td className="px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface">{productTitle({ brand: products.find((p) => p.id === l.productId)?.brand, name: l.name })}</td>
                                <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm">{l.quantity}</td>
                                <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm">{mxn(l.price)}</td>
                                <td className="px-gutter-sm py-gutter-xs font-mono text-mono-sm text-on-surface">{mxn(l.total)}</td>
                              </tr>
                            )) : (
                              <tr><td colSpan={4} className="px-gutter-sm py-gutter-xs font-body text-body-sm text-on-surface-variant">Artículos ({s.items}) · Total {mxn(s.total)}</td></tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                        <div className="flex flex-wrap items-center gap-gutter-md font-label text-label-md">
                          <span className="text-on-surface-variant">Total: <span className="font-mono text-on-surface">{mxn(s.total)}</span></span>
                          <span className="text-on-surface-variant">Pagado: <span className="font-mono text-success">{mxn(paid)}</span></span>
                          <span className="text-on-surface-variant">Pendiente: <span className={`font-mono ${pending > 0 ? 'text-warning' : 'text-success'}`}>{mxn(pending)}</span></span>
                        </div>
                        {pending > 0 && (
                          <div className="flex flex-wrap items-center gap-gutter-xs">
                            <button type="button" onClick={() => { setAbonoSaleId(abonoSaleId === s.id ? null : s.id); setAbonoAmount('') }} className={`px-gutter-md py-gutter-xs rounded border font-label text-label-sm ${abonoSaleId === s.id ? 'border-primary bg-primary-95 text-primary' : 'border-outline-variant text-on-surface hover:bg-surface-container'}`}>Abono</button>
                            <button type="button" onClick={() => settleSale(s.id)} className="px-gutter-md py-gutter-xs rounded bg-success text-on-success font-label text-label-sm hover:opacity-90">Liquidación</button>
                          </div>
                        )}
                      </div>
                      {pending > 0 && abonoSaleId === s.id && (
                        <div className="flex flex-wrap items-end gap-gutter-sm border-t border-outline-variant pt-gutter-sm">
                          <label className="flex flex-col gap-gutter-xs flex-1 min-w-40">
                            <span className="font-label text-label-sm text-on-surface-variant">Monto del abono (máx. {mxn(pending)})</span>
                            <input type="number" min="0" step="0.01" value={abonoAmount} onChange={(e) => setAbonoAmount(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyAbono(s.id) } }} placeholder="0.00" className="py-gutter-xs px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-mono text-mono-sm text-on-surface" autoFocus />
                          </label>
                          <button type="button" onClick={() => applyAbono(s.id)} className="px-gutter-md py-gutter-xs rounded bg-primary text-on-primary font-label text-label-sm hover:opacity-90">Aplicar abono</button>
                          <button type="button" onClick={() => { setAbonoSaleId(null); setAbonoAmount('') }} className="px-gutter-md py-gutter-xs rounded border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-container">Cancelar</button>
                        </div>
                      )}
                    </article>
                  )
                })}
                {personSales.length === 0 && <p className="font-body text-body-md text-on-surface-variant">Esta persona no tiene compras por pagar registradas.</p>}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-outline-variant pt-gutter-md">
                <p className="font-label text-label-md text-on-surface">Total pendiente: <span className={`font-mono text-mono-md ${totalPending > 0 ? 'text-warning' : 'text-success'}`}>{mxn(totalPending)}</span></p>
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  {pendingSales.length > 1 && (
                    <button type="button" onClick={() => settlePersonAll(debtPersonId)} className="px-gutter-md py-gutter-sm rounded bg-warning text-on-warning font-label text-label-md hover:opacity-90">Liquidación total</button>
                  )}
                  <button type="button" onClick={() => { setDebtPersonId(null); setAbonoSaleId(null); setAbonoAmount('') }} className="px-gutter-md py-gutter-sm rounded border border-outline-variant font-label text-label-md text-on-surface hover:bg-surface-container">Cerrar</button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Alertas emergentes (toasts) */}
      <div aria-live="polite" aria-relevant="additions" className="fixed top-20 right-4 z-[100] flex flex-col gap-gutter-sm w-[min(22rem,calc(100vw-2rem))] pointer-events-none">
        {toasts.map((t) => {
          const style = TOAST_STYLES[t.kind]
          return (
            <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className={`garpoz-toast pointer-events-auto flex items-start gap-gutter-sm p-gutter-md rounded-md shadow-xl border border-white/20 ${style.box}`}>
              <span className="material-symbols-outlined text-title-lg shrink-0" aria-hidden="true">{style.icon}</span>
              <p className="flex-1 min-w-0 font-body text-body-md font-medium leading-snug break-words">{t.text}</p>
              <button type="button" onClick={() => dismissToast(t.id)} aria-label="Cerrar alerta" className="shrink-0 inline-flex items-center justify-center w-6 h-6 rounded hover:bg-white/20">
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function navItemsLabel(key: NavKey) {
  const map: Record<NavKey, string> = { dashboard: 'Página principal', pos: 'Registro', ventas: 'Ventas', productos: 'Inventario', compras: 'Compras', proveedores: 'Proveedores', combos: 'Combos de salida', por_pagar: 'Por cobrar', reportes: 'Reportes', caja: 'Cortes', configuracion: 'Configuración' }
  return map[key]
}

function Kpi({ label, value, note, valueClass = 'text-on-surface', noteClass = 'text-on-surface-variant' }: { label: string; value: string; note: string; valueClass?: string; noteClass?: string }) {
  return (
    <article className="p-gutter-md rounded-md bg-surface-container-lowest border border-outline-variant flex flex-col justify-between gap-gutter-xs">
      <span className="font-label text-label-md text-on-surface-variant">{label}</span>
      <span className={`font-headline text-headline-md tabular-nums ${valueClass}`}>{value}</span>
      <span className={`font-label text-label-sm ${noteClass}`}>{note}</span>
    </article>
  )
}

function PayBar({ label, amount, color, widthPct }: { label: string; amount: string; color: string; widthPct: number }) {
  return (
    <div className="flex flex-col gap-gutter-xs">
      <div className="flex items-center justify-between gap-gutter-xs whitespace-nowrap">
        <span className="font-label text-label-md text-on-surface">{label}</span>
        <span className="font-mono text-mono-sm text-on-surface tabular-nums">{amount}</span>
      </div>
      <div className="w-full h-2.5 rounded-full bg-surface-container">
        <div className={`h-2.5 rounded-full ${color}`} style={{ width: `${widthPct}%` }}></div>
      </div>
    </div>
  )
}

function TypeBadge({ type }: { type: string }) {
  const styles: Record<string, string> = { 'Registro: nueva venta': 'bg-success-container text-on-success-container', 'Registro: compra': 'bg-info-container text-on-info-container', 'Registro: producto': 'bg-primary-95 text-primary', 'Registro: cancelación': 'bg-error-container text-on-error-container', 'Registro: cambio': 'bg-warning-container text-on-warning-container', 'Registro: ajuste inventario': 'bg-warning-container text-on-warning-container', 'Registro: pago fiado': 'bg-success-container text-on-success-container', 'Corte': 'bg-secondary-container text-on-secondary-container' }
  return <span className={`px-gutter-sm py-gutter-xs rounded-full font-label text-label-sm ${styles[type] ?? 'bg-surface-container text-on-surface-variant'}`}>{type}</span>
}

function Input({ label, value, onChange, type = 'text', required = false, onKeyDown }: { label: string; value: string; onChange: (v: string) => void; type?: string; required?: boolean; onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void }) {
  return (
    <label className="flex flex-col gap-gutter-xs">
      <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
      <input type={type} value={value} required={required} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
    </label>
  )
}

function SuggestInput({ label, value, onChange, options, listId, placeholder, required = false }: { label: string; value: string; onChange: (v: string) => void; options: string[]; listId: string; placeholder?: string; required?: boolean }) {
  return (
    <label className="flex flex-col gap-gutter-xs">
      <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
      <input list={listId} value={value} required={required} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface" />
      <datalist id={listId}>
        {options.map((o) => <option key={o} value={o} />)}
      </datalist>
    </label>
  )
}

function Select({ label, value, onChange, options, placeholder, required = false }: { label: string; value: string; onChange: (v: string) => void; options: string[]; placeholder?: string; required?: boolean }) {
  return (
    <label className="flex flex-col gap-gutter-xs">
      <span className="font-label text-label-sm text-on-surface-variant">{label}</span>
      <select value={value} required={required} onChange={(e) => onChange(e.target.value)} className="py-gutter-sm px-gutter-sm rounded border border-outline-variant bg-surface-container-lowest font-body text-body-md text-on-surface">
        <option value="">{placeholder || 'Seleccionar'}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  )
}

function YearBarChart({ years, selectedYear, onSelect }: { years: { year: number; amount: number; tickets: number }[]; selectedYear: number; onSelect: (year: number) => void }) {
  const maxValue = Math.max(...years.map((d) => d.amount), 0)
  const niceMax = (() => {
    if (maxValue <= 0) return 100
    const pow = Math.pow(10, Math.floor(Math.log10(maxValue)))
    const n = maxValue / pow
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
    return step * pow
  })()
  const currentYear = Number(todayIso().slice(0, 4))
  const BAR_MAX = 88
  return (
    <div className="w-full" role="group" aria-label="Gráfica de ventas por año">
      <div className="flex gap-gutter-xs">
        <div className="relative w-12 h-[136px] shrink-0" aria-hidden="true">
          <span className="absolute right-1 top-0 -translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">{mxnShort(niceMax)}</span>
          <span className="absolute right-1 top-1/2 -translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">{mxnShort(niceMax / 2)}</span>
          <span className="absolute right-1 bottom-0 translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">$0</span>
        </div>
        <div className="relative flex-1 min-w-0 h-[136px] overflow-x-auto overflow-y-hidden">
          <div className="relative h-full min-w-full" style={{ width: years.length > 4 ? `${years.length * 84}px` : undefined }}>
            {[0, 50, 100].map((p) => (
              <div key={p} className="absolute left-0 right-0 border-t border-dashed border-outline-variant" style={{ top: `${p}%` }} aria-hidden="true" />
            ))}
            <div className="relative z-10 h-full flex items-end gap-gutter-xs">
              {years.map((d) => {
                const isSelected = d.year === selectedYear
                const isCurrent = d.year === currentYear
                const height = d.amount > 0 ? Math.max(6, Math.round((d.amount / niceMax) * BAR_MAX)) : 2
                const barColor = d.amount === 0 ? 'bg-outline-variant' : isSelected ? 'bg-primary' : isCurrent ? 'bg-success' : 'bg-primary/75 group-hover:bg-primary'
                return (
                  <button
                    key={d.year}
                    type="button"
                    onClick={() => onSelect(d.year)}
                    title={`${d.year} · ${mxn(d.amount)} · ${d.tickets} ticket(s)`}
                    aria-label={`Seleccionar año ${d.year}: ${mxn(d.amount)}, ${d.tickets} ticket(s)`}
                    aria-pressed={isSelected}
                    className={`group flex-1 min-w-[76px] h-full flex flex-col items-center justify-end gap-0.5 rounded px-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${isSelected ? 'bg-primary-95 ring-1 ring-primary' : 'hover:bg-surface-container-low'}`}
                  >
                    <span className={`font-mono text-mono-xs tabular-nums whitespace-nowrap text-center ${isSelected ? 'text-primary font-semibold' : isCurrent ? 'text-success' : 'text-on-surface-variant'}`}>{mxn(d.amount)}</span>
                    <span className={`w-full max-w-12 rounded-t ${barColor}`} style={{ height: `${height}px` }} />
                    <span className={`font-label text-label-sm w-full text-center tabular-nums ${isSelected ? 'text-primary font-semibold' : isCurrent ? 'text-on-surface font-medium' : 'text-on-surface-variant'}`}>{d.year}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function SalesBarChart({ days, onSelect, selectedDate }: { days: { date: string; amount: number; tickets: number }[]; onSelect: (date: string) => void; selectedDate?: string }) {
  const maxValue = Math.max(...days.map((d) => d.amount), 0)
  const niceMax = (() => {
    if (maxValue <= 0) return 100
    const pow = Math.pow(10, Math.floor(Math.log10(maxValue)))
    const n = maxValue / pow
    const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
    return step * pow
  })()
  const compact = days.length > 10
  const BAR_MAX = 96
  return (
    <div className="w-full" role="group" aria-label="Gráfica de ventas por día">
      <div className="flex gap-gutter-xs">
        <div className="relative w-12 h-[136px] shrink-0" aria-hidden="true">
          <span className="absolute right-1 top-0 -translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">{mxnShort(niceMax)}</span>
          <span className="absolute right-1 top-1/2 -translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">{mxnShort(niceMax / 2)}</span>
          <span className="absolute right-1 bottom-0 translate-y-1/2 font-mono text-mono-xs text-on-surface-variant tabular-nums">$0</span>
        </div>
        <div className="relative flex-1 h-[136px] min-w-0">
          {[0, 50, 100].map((p) => (
            <div key={p} className="absolute left-0 right-0 border-t border-dashed border-outline-variant" style={{ top: `${p}%` }} aria-hidden="true" />
          ))}
          <div className="relative z-10 h-full flex items-end gap-1">
            {days.map((d) => {
              const isToday = d.date === todayIso()
              const isSelected = selectedDate === d.date
              const height = d.amount > 0 ? Math.max(6, Math.round((d.amount / niceMax) * BAR_MAX)) : 2
              const barColor = d.amount === 0 ? 'bg-outline-variant' : isSelected ? 'bg-primary' : isToday ? 'bg-success' : 'bg-primary/75 group-hover:bg-primary'
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => onSelect(d.date)}
                  title={`${formatLongDate(d.date)} · ${mxn(d.amount)} · ${d.tickets} ticket(s)`}
                  aria-label={`Ver ventas del ${formatLongDate(d.date)}: ${mxn(d.amount)}, ${d.tickets} ticket(s)`}
                  className={`group flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-0.5 rounded px-0.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${isSelected ? 'bg-primary-95 ring-1 ring-primary' : 'hover:bg-surface-container-low'}`}
                >
                  <span className={`font-mono text-mono-xs tabular-nums truncate w-full text-center ${isSelected ? 'text-primary font-medium' : isToday ? 'text-success' : 'text-on-surface-variant'}`}>{mxnShort(d.amount)}</span>
                  <span className={`w-full max-w-10 rounded-t ${barColor}`} style={{ height: `${height}px` }} />
                  <span className={`font-label text-label-sm w-full text-center truncate ${isSelected ? 'text-primary font-medium' : isToday ? 'text-on-surface font-medium' : 'text-on-surface-variant'}`}>{compact ? d.date.slice(8) : dayShort(d.date)}</span>
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}





