export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia' | 'por_pagar'

export interface SalePayment {
  method: PaymentMethod
  amount: number
  reference?: string
}

export interface Person {
  id: string
  name: string
}

export interface Supplier {
  id: string
  name: string
  visitDays?: string
}

export interface Product {
  id: string
  name: string
  barcode: string
  category: string
  brand?: string
  supplier: string
  salePrice: number
  cost: number
  stock: number
  minStock: number
  unit: string
  active: boolean
  purchaseDate?: string
  expiryDate?: string
  /** Prioridad de compra (1 = urgente, 5 = mínima). Ausente = sin prioridad. */
  priority?: number
  /** Fecha ISO en que se registró el producto (para ordenar la lista de compras). */
  createdAt?: string
}

export interface SaleLine {
  productId: string
  name: string
  barcode: string
  quantity: number
  price: number
  discount: number
  total: number
  isCombo?: boolean
  comboId?: string
  regularPrice?: number
  comboItems?: { productId: string; name: string; quantity: number }[]
}

export interface Combo {
  id: string
  name: string
  description?: string
  products: string[]
  price: number
  status: 'activo' | 'inactivo'
  season?: string
}

export interface Sale {
  id: string
  folio: string
  date: string // YYYY-MM-DD
  time: string
  cashier: string
  items: number
  total: number
  paymentMethod: 'efectivo' | 'tarjeta' | 'transferencia' | 'por_pagar' | 'mixto'
  payments: SalePayment[]
  status: 'activa' | 'cancelada' | 'con_cambio'
  customerId?: string
  customerName?: string
  paid?: boolean // para por_pagar: false = pendiente
  paidAmount?: number // monto abonado en ventas por pagar
  lines?: SaleLine[]
  cancelReason?: string
  cancelNote?: string
  changedFrom?: string
}

export interface PurchaseLine {
  productId: string
  productName: string
  barcode: string
  quantity: number
  unitCost: number
  /** Fecha de caducidad del lote comprado (YYYY-MM-DD). */
  expiryDate?: string
}

export interface Purchase {
  id: string
  folio: string
  supplier: string
  date: string // YYYY-MM-DD HH:mm
  status: 'recibida' | 'borrador' | 'cancelada'
  lines: PurchaseLine[]
  total: number
}

export interface CashCut {
  id: string
  folio: string
  date: string // YYYY-MM-DD
  time: string
  openedAt: string
  closedAt: string
  totalSales: number
  tickets: number
  cash: number
  card: number
  transfer: number
  pending: number
  cancelled: number
  expectedCash: number
  status: 'cerrado'
}

export type AlertLevel = 'Agotado' | 'Bajo stock' | 'Caducado' | 'Por caducar' | 'Cancelación'

export interface AlertItem {
  id: string
  level: AlertLevel
  text: string
  productId?: string
  detail?: string
  /** Fecha de caducidad relacionada con la alerta (YYYY-MM-DD). */
  date?: string
  /** Días restantes antes de caducar (0 = caduca hoy, negativo = vencido). */
  daysLeft?: number
}

export interface ActivityItem {
  id: string
  date: string
  time: string
  type: 'registro' | 'corte'
  detail: string
  ref: string
  amount?: number
  text: string
}

export type PrinterSettings = {
  name: string
  /** Nombre interno de la impresora en Windows (solo se guarda en este dispositivo, no se sincroniza). */
  deviceName?: string
  width: '58' | '80'
  copies: number
  autoPrint: boolean
  template: string
  logo: string
  businessName: string
  slogan: string
  address: string
  phone: string
  ivaRate: number
  season: string
}

export type TicketTemplate = {
  id: string
  name: string
  html: string
}
