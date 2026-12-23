import type { ActivityItem, AlertItem, CashCut, Combo, Product, Purchase, Sale, Supplier } from '../types'

export const TODAY = '2026-12-20'

export const initialCombos: Combo[] = [
  { id: 'combo-1', name: 'Combo Coca + Sabritas', description: 'Bebida y botana para la tarde.', products: ['Coca-Cola 600 ml', 'Sabritas originales 45 g'], price: 34, status: 'activo', season: 'General' },
  { id: 'combo-2', name: 'Combo Leche + Pan', description: 'Desayuno completo para la familia.', products: ['Leche entera Lala 1 L', 'Pan blanco Bimbo grande'], price: 74, status: 'activo', season: 'General' },
  { id: 'combo-3', name: 'Combo Agua + Galleta', description: 'Opción ligera para llevar.', products: ['Agua mineral 1 L', 'Galletas surtidas 200 g'], price: 38, status: 'inactivo', season: 'General' },
]

export const initialCategories = ['Bebidas', 'Lácteos', 'Botanas', 'Panadería', 'Abarrotes', 'Dulces', 'Enlatados', 'Limpieza']

export const initialSuppliers: Supplier[] = [
  { id: 'sup-1', name: 'Coca-Cola FEMSA', visitDays: 'Lunes, Jueves' },
  { id: 'sup-2', name: 'Grupo Lala', visitDays: 'Martes, Viernes' },
  { id: 'sup-3', name: 'Sabritas / PepsiCo', visitDays: 'Miércoles' },
  { id: 'sup-4', name: 'Bimbo', visitDays: 'Lunes, Miércoles, Viernes' },
  { id: 'sup-5', name: 'Peñafiel', visitDays: 'Jueves' },
  { id: 'sup-6', name: 'Granja local', visitDays: 'Sábado' },
  { id: 'sup-7', name: 'Gamesa', visitDays: 'Martes' },
  { id: 'sup-8', name: 'Dolores', visitDays: 'Viernes' },
]

export const products: Product[] = [
  { id: 'p1', name: 'Coca-Cola 600 ml', barcode: '7501055300123', category: 'Bebidas', supplier: 'Coca-Cola FEMSA', salePrice: 18, cost: 12.5, stock: 24, minStock: 8, unit: 'pieza', active: true },
  { id: 'p2', name: 'Leche entera Lala 1 L', barcode: '7501020512345', category: 'Lácteos', supplier: 'Grupo Lala', salePrice: 28, cost: 21, stock: 3, minStock: 6, unit: 'pieza', active: true },
  { id: 'p3', name: 'Sabritas originales 45 g', barcode: '7501011110234', category: 'Botanas', supplier: 'Sabritas / PepsiCo', salePrice: 20, cost: 14, stock: 20, minStock: 10, unit: 'pieza', active: true },
  { id: 'p4', name: 'Pan blanco Bimbo grande', barcode: '7501000111111', category: 'Panadería', supplier: 'Bimbo', salePrice: 52, cost: 39, stock: 4, minStock: 10, unit: 'pieza', active: true },
  { id: 'p5', name: 'Agua mineral 1 L', barcode: '7501086801122', category: 'Bebidas', supplier: 'Peñafiel', salePrice: 17, cost: 11, stock: 0, minStock: 6, unit: 'pieza', active: true },
  { id: 'p6', name: 'Huevo blanco 12 pzas', barcode: '7502000000012', category: 'Abarrotes', supplier: 'Granja local', salePrice: 42, cost: 32, stock: 9, minStock: 5, unit: 'paquete', active: true },
  { id: 'p7', name: 'Galletas surtidas 200 g', barcode: '7503000000200', category: 'Dulces', supplier: 'Gamesa', salePrice: 24, cost: 16, stock: 18, minStock: 4, unit: 'pieza', active: true },
  { id: 'p8', name: 'Atún en agua 140 g', barcode: '7504000000140', category: 'Enlatados', supplier: 'Dolores', salePrice: 23, cost: 17, stock: 15, minStock: 6, unit: 'pieza', active: true },
]

export const initialSales: Sale[] = [
  // Hoy (2026-12-20)
  { id: 's20-1', folio: 'V-01034', date: '2026-12-20', time: '15:42', cashier: 'Admin', items: 4, total: 186, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 186 }], status: 'activa' },
  { id: 's20-2', folio: 'V-01033', date: '2026-12-20', time: '14:58', cashier: 'Admin', items: 2, total: 56, paymentMethod: 'tarjeta', payments: [{ method: 'tarjeta', amount: 56 }], status: 'cancelada' },
  { id: 's20-3', folio: 'V-01032', date: '2026-12-20', time: '13:21', cashier: 'Admin', items: 6, total: 324, paymentMethod: 'mixto', payments: [{ method: 'efectivo', amount: 200 }, { method: 'tarjeta', amount: 124 }], status: 'activa' },
  { id: 's20-6', folio: 'V-01035', date: '2026-12-20', time: '13:50', cashier: 'Admin', items: 2, total: 56, paymentMethod: 'por_pagar', payments: [{ method: 'por_pagar', amount: 56 }], status: 'activa', customerId: 'per-2', customerName: 'María López', paid: false, paidAmount: 0,
    lines: [{ productId: 'p2', name: 'Leche entera Lala 1 L', barcode: '7501020512345', quantity: 2, price: 28, discount: 0, total: 56 }] },
  { id: 's20-4', folio: 'V-01031', date: '2026-12-20', time: '12:10', cashier: 'Admin', items: 3, total: 98, paymentMethod: 'transferencia', payments: [{ method: 'transferencia', amount: 98 }], status: 'activa' },
  { id: 's20-7', folio: 'V-01036', date: '2026-12-20', time: '12:35', cashier: 'Admin', items: 3, total: 85, paymentMethod: 'por_pagar', payments: [{ method: 'por_pagar', amount: 85 }], status: 'activa', customerId: 'per-1', customerName: 'Juan Pérez', paid: false, paidAmount: 0,
    lines: [
      { productId: 'p6', name: 'Huevo blanco 12 pzas', barcode: '7502000000012', quantity: 1, price: 42, discount: 0, total: 42 },
      { productId: 'p3', name: 'Sabritas originales 45 g', barcode: '7501011110234', quantity: 1, price: 20, discount: 0, total: 20 },
      { productId: 'p8', name: 'Atún en agua 140 g', barcode: '7504000000140', quantity: 1, price: 23, discount: 0, total: 23 },
    ] },
  { id: 's20-5', folio: 'V-01030', date: '2026-12-20', time: '11:05', cashier: 'Admin', items: 5, total: 210, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 210 }], status: 'activa' },
  // Ayer (2026-12-19)
  { id: 's19-1', folio: 'V-01029', date: '2026-12-19', time: '18:10', cashier: 'Admin', items: 5, total: 420, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 420 }], status: 'activa' },
  { id: 's19-2', folio: 'V-01028', date: '2026-12-19', time: '16:40', cashier: 'Admin', items: 2, total: 140, paymentMethod: 'tarjeta', payments: [{ method: 'tarjeta', amount: 140 }], status: 'activa' },
  { id: 's19-3', folio: 'V-01027', date: '2026-12-19', time: '13:05', cashier: 'Admin', items: 3, total: 260, paymentMethod: 'transferencia', payments: [{ method: 'transferencia', amount: 260 }], status: 'activa' },
  // 7 días / anteriores
  { id: 's18-1', folio: 'V-01026', date: '2026-12-18', time: '17:20', cashier: 'Admin', items: 4, total: 510, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 510 }], status: 'activa' },
  { id: 's18-2', folio: 'V-01025', date: '2026-12-18', time: '12:00', cashier: 'Admin', items: 2, total: 180, paymentMethod: 'tarjeta', payments: [{ method: 'tarjeta', amount: 180 }], status: 'activa' },
  { id: 's17-1', folio: 'V-01024', date: '2026-12-17', time: '15:30', cashier: 'Admin', items: 6, total: 760, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 760 }], status: 'activa' },
  { id: 's17-2', folio: 'V-01023', date: '2026-12-17', time: '11:45', cashier: 'Admin', items: 1, total: 90, paymentMethod: 'transferencia', payments: [{ method: 'transferencia', amount: 90 }], status: 'activa' },
  { id: 's16-1', folio: 'V-01022', date: '2026-12-16', time: '14:10', cashier: 'Admin', items: 3, total: 340, paymentMethod: 'tarjeta', payments: [{ method: 'tarjeta', amount: 340 }], status: 'activa' },
  { id: 's15-1', folio: 'V-01021', date: '2026-12-15', time: '16:50', cashier: 'Admin', items: 4, total: 630, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 630 }], status: 'activa' },
  { id: 's14-1', folio: 'V-01020', date: '2026-12-14', time: '13:30', cashier: 'Admin', items: 2, total: 290, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 290 }], status: 'activa' },
  // 10 días / mes
  { id: 's10-1', folio: 'V-01010', date: '2026-12-10', time: '12:00', cashier: 'Admin', items: 5, total: 980, paymentMethod: 'tarjeta', payments: [{ method: 'tarjeta', amount: 980 }], status: 'activa' },
  { id: 's05-1', folio: 'V-00990', date: '2026-12-05', time: '12:00', cashier: 'Admin', items: 8, total: 1540, paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 1540 }], status: 'activa' },
]

export const initialPurchases: Purchase[] = [
  {
    id: 'c1', folio: 'COMP-00146', supplier: 'Coca-Cola FEMSA', date: '2026-12-20 15:30', status: 'recibida', total: 776,
    lines: [
      { productId: 'p1', productName: 'Coca-Cola 600 ml', barcode: '7501055300123', quantity: 24, unitCost: 12.5 },
      { productId: 'p2', productName: 'Leche entera Lala 1 L', barcode: '7501020512345', quantity: 12, unitCost: 18 },
      { productId: 'p3', productName: 'Sabritas originales 45 g', barcode: '7501011110234', quantity: 20, unitCost: 13 },
    ],
  },
  {
    id: 'c2', folio: 'COMP-00145', supplier: 'Bimbo', date: '2026-12-19 10:15', status: 'recibida', total: 390,
    lines: [{ productId: 'p4', productName: 'Pan blanco Bimbo grande', barcode: '7501000111111', quantity: 10, unitCost: 39 }],
  },
]

export const initialPersons = [
  { id: 'per-1', name: 'Juan Pérez' },
  { id: 'per-2', name: 'María López' },
]

export const initialCuts: CashCut[] = [
  { id: 'k19', folio: 'CORTE-00119', date: '2026-12-19', time: '20:05', openedAt: '08:00', closedAt: '20:05', totalSales: 820, tickets: 3, cash: 420, card: 140, transfer: 260, pending: 0, cancelled: 0, expectedCash: 420, status: 'cerrado' },
  { id: 'k18', folio: 'CORTE-00118', date: '2026-12-18', time: '20:10', openedAt: '08:00', closedAt: '20:10', totalSales: 690, tickets: 2, cash: 510, card: 180, transfer: 0, pending: 0, cancelled: 0, expectedCash: 510, status: 'cerrado' },
  { id: 'k17', folio: 'CORTE-00117', date: '2026-12-17', time: '20:02', openedAt: '08:00', closedAt: '20:02', totalSales: 850, tickets: 2, cash: 760, card: 0, transfer: 90, pending: 0, cancelled: 0, expectedCash: 760, status: 'cerrado' },
  { id: 'k16', folio: 'CORTE-00116', date: '2026-12-16', time: '20:00', openedAt: '08:00', closedAt: '20:00', totalSales: 340, tickets: 1, cash: 0, card: 340, transfer: 0, pending: 0, cancelled: 0, expectedCash: 0, status: 'cerrado' },
  { id: 'k15', folio: 'CORTE-00115', date: '2026-12-15', time: '20:08', openedAt: '08:00', closedAt: '20:08', totalSales: 630, tickets: 1, cash: 630, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 630, status: 'cerrado' },
  { id: 'k14', folio: 'CORTE-00114', date: '2026-12-14', time: '20:03', openedAt: '08:00', closedAt: '20:03', totalSales: 290, tickets: 1, cash: 290, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 290, status: 'cerrado' },
  { id: 'k10', folio: 'CORTE-00110', date: '2026-12-10', time: '20:00', openedAt: '08:00', closedAt: '20:00', totalSales: 980, tickets: 1, cash: 0, card: 980, transfer: 0, pending: 0, cancelled: 0, expectedCash: 0, status: 'cerrado' },
]

export const initialAlerts: AlertItem[] = [
  { id: 'a1', level: 'Agotado', text: 'Agua mineral 1 L — stock 0 (mín. 6)', productId: 'p5' },
  { id: 'a2', level: 'Bajo stock', text: 'Leche entera Lala 1 L — stock 3 / mín. 6', productId: 'p2' },
  { id: 'a3', level: 'Bajo stock', text: 'Pan blanco Bimbo grande — stock 4 / mín. 10', productId: 'p4' },
  { id: 'a4', level: 'Sobrante', text: 'Galletas surtidas 200 g — 90 días sin venta, 18 en stock', productId: 'p7' },
]

export const initialActivity: ActivityItem[] = [
  { id: 'ac1', date: '2026-12-20', time: '15:42', type: 'registro', detail: 'Registro: nueva venta', ref: 'V-01034', amount: 186, text: 'Venta V-01034 cobrada (Efectivo) — $186.00' },
  { id: 'ac2', date: '2026-12-20', time: '15:30', type: 'registro', detail: 'Registro: compra', ref: 'COMP-00146', amount: 776, text: 'Compra COMP-00146 recibida (Coca-Cola FEMSA) — $776.00' },
  { id: 'ac3', date: '2026-12-20', time: '14:58', type: 'registro', detail: 'Registro: cancelación', ref: 'V-01033', amount: 56, text: 'Venta V-01033 cancelada por error de captura — $56.00' },
  { id: 'ac4', date: '2026-12-20', time: '14:20', type: 'registro', detail: 'Registro: ajuste inventario', ref: 'AJ-00012', amount: 0, text: 'Ajuste de stock: Sabritas originales 45g (-2, merma)' },
  { id: 'ac5', date: '2026-12-19', time: '20:05', type: 'corte', detail: 'Corte', ref: 'CORTE-00119', amount: 820, text: 'Corte CORTE-00119 generado — total $820.00' },
  { id: 'ac6', date: '2026-12-19', time: '10:15', type: 'registro', detail: 'Registro: compra', ref: 'COMP-00145', amount: 390, text: 'Compra COMP-00145 recibida (Bimbo) — $390.00' },
]
