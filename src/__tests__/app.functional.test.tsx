import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import type { GarpozDesktopApi } from '../data/desktop'
import {
  buildBackup,
  closeDatabase,
  DB_NAME,
  loadDatabase,
  loadInternalAutoBackup,
  loadLocalPrinterDeviceName,
  loadPosDraft,
  saveCollection,
  saveLocalPrinterDeviceName,
  saveMetaValue,
  savePosDraft,
  type PosDraft,
} from '../data/db'
import { DEFAULT_PRINTER } from '../lib/tickets'
import { TODAY } from '../data/clock'
import type { CashCut, Product, Purchase, Sale } from '../types'

const product = (overrides: Partial<Product> = {}): Product => ({
  id: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', category: 'Bebidas',
  supplier: 'Coca-Cola FEMSA', salePrice: 20, cost: 14, stock: 10, minStock: 3, unit: 'pieza', active: true,
  ...overrides,
})

const seededSale = (overrides: Partial<Sale> = {}): Sale => ({
  id: 's-vieja', folio: 'V-00009', date: '2026-12-27', time: '09:00', cashier: 'Admin', items: 1, total: 20,
  paymentMethod: 'efectivo', payments: [{ method: 'efectivo', amount: 20 }], status: 'activa', paid: true, paidAmount: 20,
  lines: [{ productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 1, price: 20, discount: 0, total: 20 }],
  ...overrides,
})

function installDesktop(overrides: Partial<GarpozDesktopApi> = {}) {
  const api: GarpozDesktopApi = {
    isDesktop: true,
    platform: 'win32',
    getPrinters: vi.fn(async () => ({
      ok: true,
      printers: [
        { name: 'POS-58', displayName: 'POS-58', description: 'Térmica' },
        { name: 'Microsoft Print to PDF', displayName: 'Microsoft Print to PDF', description: '', isDefault: true },
      ],
    })),
    printTicket: vi.fn(async () => ({ ok: true, usedPrinter: 'POS-58', usedFallback: false, viaDialog: false })),
    saveAutoBackup: vi.fn(async () => ({
      ok: true, path: 'C:\\GarPoz\\respaldos\\garpoz-auto-20261227-101500-000.json',
      folder: 'C:\\GarPoz\\respaldos', savedAt: new Date().toISOString(), count: 1,
    })),
    getBackupInfo: vi.fn(async () => ({ ok: true, folder: 'C:\\GarPoz\\respaldos', count: 0, files: [], lastBackupAt: null })),
    readBackup: vi.fn(async () => ({ ok: false, error: 'No existe el respaldo.' })),
    openBackupFolder: vi.fn(async () => ({ ok: true })),
    ...overrides,
  }
  window.garpozDesktop = api
  return api
}

async function resetDatabase() {
  await closeDatabase()
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => resolve()
    req.onerror = () => resolve()
    req.onblocked = () => resolve()
  })
  try { window.localStorage.clear() } catch { /* sin almacenamiento */ }
  delete window.garpozDesktop
}

async function renderApp() {
  const view = render(<App />)
  await screen.findByRole('navigation', { name: 'Navegación principal' })
  return view
}

function goTo(label: string) {
  const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
  fireEvent.click(within(nav).getByRole('button', { name: label }))
}

async function scanProduct(code = '7501055363513') {
  const scan = await screen.findByLabelText(/Escanear código/)
  fireEvent.change(scan, { target: { value: code } })
  fireEvent.keyDown(scan, { key: 'Enter' })
  await screen.findByText('Coca-Cola 600 ml')
}

function enterCash(amount: string) {
  const cash = screen.getByLabelText('Monto recibido (MXN)')
  fireEvent.change(cash, { target: { value: amount } })
}

beforeEach(async () => {
  await resetDatabase()
  window.history.replaceState({}, '', '/?cloud=off')
})

afterEach(async () => {
  await resetDatabase()
})

describe('GarPoz — registro de ventas (funcional)', () => {
  it('vende con escáner, registra la venta y el stock, imprime en la impresora configurada y respalda', async () => {
    await saveCollection('products', [product()])
    await saveLocalPrinterDeviceName('POS-58')
    const desktop = installDesktop()
    const { unmount } = await renderApp()

    // La barra lateral ya no debe mostrar los enlaces retirados.
    expect(screen.queryByText(/Descargar app/i)).toBeNull()
    expect(screen.queryByText(/Código en GitHub/i)).toBeNull()

    goTo('Registro')
    await scanProduct()
    enterCash('50')
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))

    await screen.findByText(/Venta V-00001 registrada por \$20\.00/)
    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(1))
    const request = vi.mocked(desktop.printTicket).mock.calls[0][0]
    expect(request).toMatchObject({ deviceName: 'POS-58', copies: 1, width: '58', forceDialog: false })
    expect(request.html).toContain('Coca-Cola 600 ml')
    expect(request.html).toContain('#00001')
    expect(request.html).toContain('$20.00')
    await screen.findByText(/Ticket V-00001 enviado a "POS-58" \(1 copia\(s\)\)\./)

    const snapshot = await loadDatabase()
    expect(snapshot.sales).toHaveLength(1)
    expect(snapshot.sales[0]).toMatchObject({ folio: 'V-00001', total: 20, paymentMethod: 'efectivo' })
    expect(snapshot.products[0].stock).toBe(9)
    expect(snapshot.meta.posDraft).toBeNull()
    expect(screen.getByText('Escanea o busca un producto para agregarlo al carrito.')).toBeTruthy()

    // El respaldo automático se guarda sin internet y no incluye la impresora física local.
    await waitFor(() => expect(desktop.saveAutoBackup).toHaveBeenCalled(), { timeout: 4000 })
    const calls = vi.mocked(desktop.saveAutoBackup).mock.calls
    const backup = JSON.parse(calls[calls.length - 1][0]) as { data: { sales: Sale[] }; meta: { printer: Record<string, unknown> } }
    expect(backup.data.sales).toHaveLength(1)
    expect(backup.meta.printer.deviceName).toBeUndefined()

    unmount()
  })

  it('un doble clic o doble Ctrl+P no duplica la venta', async () => {
    await saveCollection('products', [product()])
    await saveLocalPrinterDeviceName('POS-58')
    const desktop = installDesktop()
    await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('50')
    const button = screen.getByRole('button', { name: /Cobrar e imprimir ticket/ })
    fireEvent.click(button)
    fireEvent.click(button)

    await screen.findByText(/Venta V-00001 registrada/)
    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(1))
    const snapshot = await loadDatabase()
    expect(snapshot.sales).toHaveLength(1)
    expect(snapshot.products[0].stock).toBe(9)
    expect(desktop.printTicket).toHaveBeenCalledTimes(1)
  })

  it('si la impresora falla, la venta queda registrada y se avisa del error', async () => {
    await saveCollection('products', [product()])
    await saveLocalPrinterDeviceName('POS-58')
    const desktop = installDesktop({
      printTicket: vi.fn(async () => ({ ok: false, code: 'PRINT_FAILED', error: 'atasco de papel' })),
    })
    await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('50')
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))

    await screen.findByText(/Venta V-00001 registrada por \$20\.00/)
    await screen.findByText(/No se pudo imprimir el ticket V-00001: atasco de papel\. Puedes reimprimirlo desde Ventas\./)
    const snapshot = await loadDatabase()
    expect(snapshot.sales).toHaveLength(1)
    expect(snapshot.products[0].stock).toBe(9)
    expect(snapshot.meta.posDraft).toBeNull()
    expect(screen.getByText('Escanea o busca un producto para agregarlo al carrito.')).toBeTruthy()
    expect(desktop.printTicket).toHaveBeenCalledTimes(1)
  })

  it('avisa cuando la impresora configurada no está disponible y usa la predeterminada', async () => {
    await saveCollection('products', [product()])
    await saveLocalPrinterDeviceName('POS-58-APAGADA')
    installDesktop({
      printTicket: vi.fn(async () => ({ ok: true, usedPrinter: 'Microsoft Print to PDF', usedFallback: true, viaDialog: false })),
    })
    await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('20')
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))

    await screen.findByText(/La impresora configurada no está disponible\. Ticket V-00001 impreso en "Microsoft Print to PDF"/)
    expect((await loadDatabase()).sales).toHaveLength(1)
  })

  it('rechaza efectivo insuficiente sin registrar la venta y conserva el carrito', async () => {
    await saveCollection('products', [product()])
    const desktop = installDesktop()
    await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('10')
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))

    await screen.findByText(/El monto recibido \(\$10\.00\) es menor al total \(\$20\.00\)\./)
    expect(desktop.printTicket).not.toHaveBeenCalled()
    expect(screen.getByText('Coca-Cola 600 ml')).toBeTruthy()
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect((await loadDatabase()).sales).toHaveLength(0)
  })

  it('registra un pago mixto válido con tarjeta y efectivo', async () => {
    await saveCollection('products', [product()])
    await saveLocalPrinterDeviceName('POS-58')
    const desktop = installDesktop()
    await renderApp()
    goTo('Registro')
    await scanProduct()
    fireEvent.click(screen.getByRole('tab', { name: 'Mixto' }))
    fireEvent.change(screen.getByLabelText('Monto 1'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: /Agregar pago/ }))
    fireEvent.change(screen.getByLabelText('Método de pago 2'), { target: { value: 'tarjeta' } })
    fireEvent.change(screen.getByLabelText('Monto 2'), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText('Referencia 2'), { target: { value: 'AUT-1' } })
    await screen.findByText(/Pagado: \$20\.00 · Faltante: \$0\.00/)

    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))
    await screen.findByText(/Venta V-00001 registrada por \$20\.00/)
    const snapshot = await loadDatabase()
    expect(snapshot.sales[0]).toMatchObject({
      paymentMethod: 'mixto',
      total: 20,
      payments: [
        { method: 'efectivo', amount: 8 },
        { method: 'tarjeta', amount: 12, reference: 'AUT-1' },
      ],
    })
    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(1))
  })

  it('rechaza un pago mixto que no coincide con el total', async () => {
    await saveCollection('products', [product()])
    installDesktop()
    await renderApp()
    goTo('Registro')
    await scanProduct()
    fireEvent.click(screen.getByRole('tab', { name: 'Mixto' }))
    fireEvent.change(screen.getByLabelText('Monto 1'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))
    await screen.findByText(/El pago mixto no coincide con el total \(faltante: \$15\.00\)\./)
    expect((await loadDatabase()).sales).toHaveLength(0)
  })
})

describe('GarPoz — impresora y respaldo en Configuración', () => {
  it('guarda la impresora de Windows localmente, imprime prueba y vende con las copias configuradas', async () => {
    await saveCollection('products', [product()])
    const desktop = installDesktop()
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Configuración' }))
    const printerSelect = await screen.findByLabelText('Impresora instalada en este equipo (Windows)')
    await screen.findByRole('option', { name: 'POS-58' })
    fireEvent.change(printerSelect, { target: { value: 'POS-58' } })
    fireEvent.change(screen.getByLabelText('Copias por ticket'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/ }))
    await screen.findByText(/Configuración guardada — impresora "POS-58", 58 mm, IVA 16%, 2 copia\(s\)\./)

    await waitFor(async () => expect(await loadLocalPrinterDeviceName()).toBe('POS-58'))
    const stored = await loadDatabase()
    expect(stored.meta.printer?.copies).toBe(2)
    expect(stored.meta.printer?.deviceName).toBeUndefined()

    fireEvent.click(screen.getByRole('button', { name: /Imprimir prueba/ }))
    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(1))
    expect(vi.mocked(desktop.printTicket).mock.calls[0][0]).toMatchObject({ deviceName: 'POS-58', copies: 2 })
    await screen.findByText(/Ticket PRUEBA enviado a "POS-58" \(2 copia\(s\)\)\./)

    goTo('Registro')
    await scanProduct()
    enterCash('20')
    fireEvent.click(screen.getByRole('button', { name: /Cobrar e imprimir ticket/ }))
    await screen.findByText(/Venta V-00001 registrada por \$20\.00/)
    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(2))
    expect(vi.mocked(desktop.printTicket).mock.calls[1][0]).toMatchObject({ deviceName: 'POS-58', copies: 2 })
  })

  it('restaura un respaldo automático del equipo reemplazando los datos actuales', async () => {
    const backup = buildBackup(
      {
        products: [product({ stock: 10 })], sales: [], purchases: [], cuts: [], activity: [], persons: [],
        combos: [], suppliers: [], categories: ['Bebidas'],
      },
      { printer: DEFAULT_PRINTER, ticketTemplates: [] },
    )
    const fileName = 'garpoz-auto-20261227-100000-000.json'
    const desktop = installDesktop({
      getBackupInfo: vi.fn(async () => ({
        ok: true, folder: 'C:\\GarPoz\\respaldos', count: 1, lastBackupAt: '2026-12-27T10:00:00.000Z',
        files: [{ name: fileName, savedAt: '2026-12-27T10:00:00.000Z', size: JSON.stringify(backup).length }],
      })),
      readBackup: vi.fn(async (name: string) => (name === fileName
        ? { ok: true, fileName: name, json: JSON.stringify(backup), savedAt: '2026-12-27T10:00:00.000Z' }
        : { ok: false, error: 'No existe el respaldo.' })),
    })
    await saveCollection('products', [product({ stock: 9 })])
    await saveCollection('sales', [seededSale()])
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Configuración' }))
    await screen.findByRole('option', { name: /KB/ })
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar automático' }))

    const dialog = await screen.findByRole('dialog', { name: 'Confirmar restauración de respaldo' })
    expect(within(dialog).getByText(/Archivo:/).textContent).toContain(fileName)
    expect(within(dialog).getByText(/^1 producto\(s\)$/)).toBeTruthy()
    expect(within(dialog).getByText(/^0 venta\(s\)$/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restaurar respaldo' }))

    await screen.findByText(/restaurado: 1 producto\(s\), 0 venta\(s\), 0 compra\(s\)\./)
    expect(desktop.readBackup).toHaveBeenCalledWith(fileName)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.sales).toHaveLength(0)
      expect(snapshot.products[0].stock).toBe(10)
      expect(snapshot.meta.posDraft).toBeNull()
    })
    // Antes de restaurar se guardó un respaldo de seguridad del estado reemplazado.
    await waitFor(() => expect(desktop.saveAutoBackup).toHaveBeenCalled())
    const safety = JSON.parse(vi.mocked(desktop.saveAutoBackup).mock.calls[0][0]) as { data: { sales: Sale[] } }
    expect(safety.data.sales).toHaveLength(1)
  })
})

describe('GarPoz — productos, acciones rápidas y unidades', () => {
  it('avisa al instante de un código duplicado, sugiere marcas conocidas y crea el producto con la marca nueva', async () => {
    await saveCollection('products', [
      product({ id: 'p-1', name: 'Coca-Cola 600 ml', brand: 'Ruffles' }),
      product({ id: 'p-2', name: 'Sabritas Sal', barcode: '7501000111111', brand: 'Bimbo', supplier: 'Sabritas SA' }),
      product({ id: 'p-3', name: 'Papas Limón', barcode: '7501000222222', brand: 'ruffles' }),
    ])
    await renderApp()
    goTo('Inventario')
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }))
    const dialog = await screen.findByRole('dialog', { name: 'Nuevo producto' })

    // La lista de marcas crece con los productos y no repite mayúsculas/minúsculas.
    const brandValues = Array.from(document.querySelectorAll('#product-brand-options option')).map((o) => (o as HTMLOptionElement).value)
    expect(brandValues).toEqual(['Bimbo', 'Ruffles'])

    fireEvent.change(within(dialog).getByLabelText('Nombre*'), { target: { value: 'Galletas Marías' } })
    fireEvent.change(within(dialog).getByLabelText('Código de barras'), { target: { value: '7501055363513' } })
    expect((await within(dialog).findByRole('status')).textContent).toContain('Código ya registrado en «Coca-Cola 600 ml»')
    await screen.findByText(/El código de barras "7501055363513" ya está registrado en "Coca-Cola 600 ml"/)

    fireEvent.change(within(dialog).getByLabelText('Categoría*'), { target: { value: 'Botanas' } })
    fireEvent.change(within(dialog).getByLabelText('Marca'), { target: { value: 'Sabritas' } })
    fireEvent.change(within(dialog).getByLabelText('Proveedor*'), { target: { value: 'Distribuidora Prueba' } })
    fireEvent.change(within(dialog).getByLabelText('Unidad*'), { target: { value: 'g' } })
    fireEvent.change(within(dialog).getByLabelText('Precio venta*'), { target: { value: '18' } })
    fireEvent.change(within(dialog).getByLabelText('Costo'), { target: { value: '10' } })
    fireEvent.change(within(dialog).getByLabelText('Existencias'), { target: { value: '5' } })
    fireEvent.change(within(dialog).getByLabelText('Stock mínimo*'), { target: { value: '2' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar producto' }))
    // El código duplicado bloquea el alta y mantiene el formulario abierto.
    expect(screen.getByRole('dialog', { name: 'Nuevo producto' })).toBeTruthy()

    fireEvent.change(within(dialog).getByLabelText('Código de barras'), { target: { value: '7509999999999' } })
    expect(within(dialog).queryByRole('status')).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar producto' }))

    await screen.findByText(/Producto registrado: Galletas Marías/)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      const created = snapshot.products.find((p) => p.barcode === '7509999999999')
      expect(created).toMatchObject({
        name: 'Galletas Marías', brand: 'Sabritas', category: 'Botanas', supplier: 'Distribuidora Prueba',
        unit: 'g', salePrice: 18, cost: 10, stock: 5, minStock: 2, active: true,
      })
      expect(snapshot.products).toHaveLength(4)
      expect(snapshot.suppliers.some((s) => s.name === 'Distribuidora Prueba')).toBe(true)
    })

    // La marca recién creada ya aparece como sugerencia al capturar otro producto.
    fireEvent.click(screen.getByRole('button', { name: 'Nuevo producto' }))
    const brandValuesAfter = Array.from(document.querySelectorAll('#product-brand-options option')).map((o) => (o as HTMLOptionElement).value)
    expect(brandValuesAfter).toEqual(['Bimbo', 'Ruffles', 'Sabritas'])
  })

  it('interpreta unidades heredadas grm/mil como g/ml y permite seleccionar g y ml', async () => {
    await saveCollection('products', [
      product({ id: 'p-grm', name: 'Jamón', barcode: '7502000000001', unit: 'grm', stock: 250, supplier: 'Carnes SA' }),
      product({ id: 'p-mil', name: 'Leche', barcode: '7502000000002', unit: 'mil', stock: 900, supplier: 'Lácteos SA' }),
    ])
    // Al cargar la base, las abreviaturas se normalizan a las unidades canónicas.
    const loaded = await loadDatabase()
    expect(loaded.products.find((p) => p.id === 'p-grm')?.unit).toBe('g')
    expect(loaded.products.find((p) => p.id === 'p-mil')?.unit).toBe('ml')

    await renderApp()
    goTo('Inventario')

    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Jamón' }))
    fireEvent.click(screen.getByRole('button', { name: /Editar información del producto/ }))
    let dialog = await screen.findByRole('dialog', { name: 'Editar producto' })
    expect((within(dialog).getByLabelText('Unidad*') as HTMLSelectElement).value).toBe('g')
    const unitOptions = Array.from((within(dialog).getByLabelText('Unidad*') as HTMLSelectElement).options).map((o) => o.value)
    expect(unitOptions).toEqual(expect.arrayContaining(['g', 'ml']))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Leche' }))
    fireEvent.click(screen.getByRole('button', { name: /Editar información del producto/ }))
    dialog = await screen.findByRole('dialog', { name: 'Editar producto' })
    expect((within(dialog).getByLabelText('Unidad*') as HTMLSelectElement).value).toBe('ml')
  })

  it('permite cambiar precio/costo y editar información conservando proveedor, existencias e identificador', async () => {
    await saveCollection('products', [product({ brand: 'Coca-Cola' })])
    await renderApp()
    goTo('Inventario')

    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Coca-Cola 600 ml' }))
    let dialog = await screen.findByRole('dialog', { name: 'Acciones de Coca-Cola 600 ml' })
    fireEvent.change(within(dialog).getByLabelText('Precio de venta*'), { target: { value: '25' } })
    fireEvent.change(within(dialog).getByLabelText('Costo'), { target: { value: '16' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar precio y costo' }))
    await screen.findByText(/Precio y costo actualizados: Coca-Cola 600 ml/)
    await waitFor(async () => {
      const stored = (await loadDatabase()).products[0]
      expect(stored).toMatchObject({ id: 'p-test-1', salePrice: 25, cost: 16, supplier: 'Coca-Cola FEMSA', stock: 10 })
    })

    fireEvent.click(screen.getByRole('button', { name: 'Acciones de Coca-Cola 600 ml' }))
    dialog = await screen.findByRole('dialog', { name: 'Acciones de Coca-Cola 600 ml' })
    fireEvent.click(within(dialog).getByRole('button', { name: /Editar información del producto/ }))
    dialog = await screen.findByRole('dialog', { name: 'Editar producto' })
    expect(within(dialog).getByText('Proveedor (se conserva)')).toBeTruthy()
    expect(within(dialog).getByText('Coca-Cola FEMSA')).toBeTruthy()
    expect(within(dialog).queryByLabelText('Proveedor*')).toBeNull()
    expect(within(dialog).queryByLabelText('Existencias')).toBeNull()
    expect(within(dialog).getByText(/Existencias \(se conservan\)/)).toBeTruthy()

    fireEvent.change(within(dialog).getByLabelText('Nombre*'), { target: { value: 'Coca-Cola Original 600 ml' } })
    fireEvent.change(within(dialog).getByLabelText('Marca'), { target: { value: 'Coca-Cola' } })
    fireEvent.change(within(dialog).getByLabelText('Precio venta*'), { target: { value: '26' } })
    fireEvent.change(within(dialog).getByLabelText('Costo'), { target: { value: '17' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }))

    await screen.findByText(/Producto actualizado: Coca-Cola Original 600 ml/)
    await waitFor(async () => {
      const stored = (await loadDatabase()).products[0]
      expect(stored).toMatchObject({
        id: 'p-test-1', name: 'Coca-Cola Original 600 ml', brand: 'Coca-Cola', salePrice: 26, cost: 17,
        category: 'Bebidas', supplier: 'Coca-Cola FEMSA', stock: 10, active: true,
      })
    })
  })
})

describe('GarPoz — eliminar compras, cortes, IVA y reporte imprimible', () => {
  const makePurchase = (overrides: Partial<Purchase> = {}): Purchase => ({
    id: 'comp-1', folio: 'COMP-00001', supplier: 'Proveedor Prueba', date: `${TODAY} 09:00`, status: 'recibida', total: 70,
    lines: [{ productId: 'p-test-1', productName: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 5, unitCost: 14 }],
    ...overrides,
  })

  it('elimina compras recibidas revirtiendo existencias, bloquea si dejaría stock negativo y borra borradores/canceladas', async () => {
    const otro = product({ id: 'p-test-2', name: 'Leche Entera', barcode: '7501000000002', stock: 4, supplier: 'Lácteos SA' })
    await saveCollection('products', [product({ stock: 10 }), otro])
    await saveCollection('purchases', [
      makePurchase(),
      makePurchase({
        id: 'comp-2', folio: 'COMP-00002', total: 126,
        lines: [{ productId: 'p-test-2', productName: 'Leche Entera', barcode: '7501000000002', quantity: 9, unitCost: 14 }],
      }),
      makePurchase({
        id: 'comp-3', folio: 'COMP-00003', status: 'borrador', total: 28,
        lines: [{ productId: 'p-test-1', productName: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 2, unitCost: 14 }],
      }),
      makePurchase({
        id: 'comp-4', folio: 'COMP-00004', status: 'cancelada', total: 1400,
        lines: [{ productId: 'p-test-1', productName: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 100, unitCost: 14 }],
      }),
    ])
    await renderApp()
    goTo('Inventario')
    const invTabs = screen.getByRole('tablist', { name: 'Secciones de inventario' })
    fireEvent.click(within(invTabs).getByRole('tab', { name: 'Compras' }))
    const tipoTabs = screen.getByRole('tablist', { name: 'Tipo de movimiento' })
    expect(within(tipoTabs).getByRole('tab', { name: 'Compras' })).toHaveAttribute('aria-selected', 'true')

    // Compra recibida con existencias suficientes: se revierte el stock.
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar compra COMP-00001' }))
    let dialog = await screen.findByRole('dialog', { name: 'Eliminar compra' })
    expect(within(dialog).getByText(/se restarán las cantidades compradas de las existencias actuales/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar compra' }))
    await screen.findByText(/Compra COMP-00001 eliminada y existencias revertidas\./)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.products.find((p) => p.id === 'p-test-1')?.stock).toBe(5)
      expect(snapshot.purchases.some((p) => p.folio === 'COMP-00001')).toBe(false)
    })

    // Compra recibida cuyo stock ya se vendió: no se permite eliminar.
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar compra COMP-00002' }))
    dialog = await screen.findByRole('dialog', { name: 'Eliminar compra' })
    expect(within(dialog).getByText(/No se puede eliminar porque parte de esa mercancía ya se vendió/)).toBeTruthy()
    expect(within(dialog).getByText(/Leche Entera \(stock actual 4, se necesitan 9\)/)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Eliminar compra' })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }))

    // Compra cancelada: se elimina sin tocar existencias.
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar compra COMP-00004' }))
    dialog = await screen.findByRole('dialog', { name: 'Eliminar compra' })
    expect(within(dialog).getByText(/La compra está cancelada: no afecta existencias/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar compra' }))
    await screen.findByText(/Compra COMP-00004 eliminada\./)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.products.find((p) => p.id === 'p-test-1')?.stock).toBe(5)
      expect(snapshot.purchases.some((p) => p.folio === 'COMP-00004')).toBe(false)
      expect(snapshot.purchases.some((p) => p.folio === 'COMP-00002')).toBe(true)
    })

    // Borrador: se elimina sin revertir existencias.
    fireEvent.click(within(tipoTabs).getByRole('tab', { name: 'Borradores' }))
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar borrador COMP-00003' }))
    dialog = await screen.findByRole('dialog', { name: 'Eliminar compra' })
    expect(within(dialog).getByText(/Es un borrador: no afectó existencias ni costos/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar compra' }))
    await screen.findByText(/Compra COMP-00003 eliminada\./)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.purchases.map((p) => p.folio)).toEqual(['COMP-00002'])
      expect(snapshot.products.find((p) => p.id === 'p-test-1')?.stock).toBe(5)
      expect(snapshot.activity.some((a) => a.text.includes('Compra COMP-00001 eliminada'))).toBe(true)
    })
  })

  it('elimina un corte con confirmación sin tocar las ventas y permite volver a hacer el corte de hoy', async () => {
    const cut: CashCut = {
      id: 'k-hoy', folio: 'CORTE-00001', date: TODAY, time: '20:00', openedAt: `${TODAY} 08:00`, closedAt: `${TODAY} 20:00`,
      totalSales: 20, tickets: 1, cash: 20, card: 0, transfer: 0, pending: 0, cancelled: 0, expectedCash: 20, status: 'cerrado',
    }
    await saveCollection('products', [product({ stock: 9 })])
    await saveCollection('sales', [seededSale({ id: 's-hoy', folio: 'V-00001', date: TODAY, time: '10:00' })])
    await saveCollection('cuts', [cut])
    await renderApp()
    goTo('Cortes')
    expect(screen.getByRole('button', { name: 'Corte realizado' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar corte CORTE-00001' }))
    const dialog = await screen.findByRole('dialog', { name: 'Eliminar corte' })
    expect(within(dialog).getByText(/las ventas no se modifican/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar corte' }))

    await screen.findByText(/Corte CORTE-00001 eliminado\./)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.cuts).toHaveLength(0)
      expect(snapshot.sales).toHaveLength(1)
      expect(snapshot.activity.some((a) => a.text.includes('Corte CORTE-00001 eliminado'))).toBe(true)
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hacer corte' })).toBeEnabled())
    goTo('Página principal')
    expect(screen.getByRole('button', { name: 'Hacer corte' })).toBeEnabled()
  })

  it('configura IVA de 8% o 16% y guarda la preferencia', async () => {
    const desktop = installDesktop()
    await renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Configuración' }))
    const ivaSelect = await screen.findByLabelText('Tipo de IVA')
    expect(ivaSelect).toHaveValue('16')
    expect(within(ivaSelect).getByRole('option', { name: '16% — Tasa general' })).toBeTruthy()
    expect(within(ivaSelect).getByRole('option', { name: '8% — Región frontera' })).toBeTruthy()
    expect(within(ivaSelect).getByRole('option', { name: '0% — Exento' })).toBeTruthy()

    fireEvent.change(ivaSelect, { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await screen.findByText(/Configuración guardada — impresora ".*", 58 mm, IVA 8%, 1 copia\(s\)\./)

    await waitFor(async () => {
      const stored = await loadDatabase()
      expect(stored.meta.printer?.ivaRate).toBe(8)
    })

    fireEvent.change(screen.getByLabelText('Tipo de IVA'), { target: { value: 'otro' } })
    const custom = await screen.findByLabelText('Porcentaje de IVA')
    fireEvent.change(custom, { target: { value: '5.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))
    await screen.findByText(/Configuración guardada — impresora ".*", 58 mm, IVA 5\.5%, 1 copia\(s\)\./)
    await waitFor(async () => expect((await loadDatabase()).meta.printer?.ivaRate).toBe(5.5))
    expect(desktop.getPrinters).toHaveBeenCalled()
  })

  it('imprime el reporte del periodo con los datos del negocio, IVA y ventas', async () => {
    await saveCollection('products', [product()])
    await saveCollection('sales', [seededSale({
      id: 's-hoy', folio: 'V-00001', date: TODAY, time: '10:00', total: 108, items: 1,
      payments: [{ method: 'efectivo', amount: 108 }],
      lines: [{ productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', quantity: 1, price: 108, discount: 0, total: 108 }],
    })])
    await saveMetaValue('printer', {
      ...DEFAULT_PRINTER, autoPrint: false, ivaRate: 8, businessName: 'Abarrotes La Prueba',
      slogan: 'Abarrotes y hogar', address: 'Av. Principal 123', phone: 'Tel. 555 123 4567',
    })
    await saveLocalPrinterDeviceName('POS-58')
    const desktop = installDesktop()
    await renderApp()
    goTo('Reportes')
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir reporte' }))

    await waitFor(() => expect(desktop.printTicket).toHaveBeenCalledTimes(1))
    const request = vi.mocked(desktop.printTicket).mock.calls[0][0]
    expect(request).toMatchObject({ deviceName: 'POS-58', copies: 1 })
    expect(request.html).toContain('<title>Reporte de ventas — Abarrotes La Prueba</title>')
    expect(request.html).toContain('data-garpoz-print="1"')
    expect(request.html).toContain('Abarrotes La Prueba')
    expect(request.html).toContain('Av. Principal 123')
    expect(request.html).toContain('IVA aplicado: 8%')
    expect(request.html).toContain('Periodo:')
    expect(request.html).toContain('Coca-Cola 600 ml')
    expect(request.html).toContain('V-00001')
    expect(request.html).toContain('$108.00')
    expect(request.html).toContain('Efectivo')
    await screen.findByText(/Reporte de ventas enviado a "POS-58" \(1 copia\(s\)\)\./)

    // Si la impresora falla, el error se muestra con toast sin bloquear la app.
    vi.mocked(desktop.printTicket).mockResolvedValueOnce({ ok: false, code: 'PRINT_FAILED', error: 'sin papel' })
    fireEvent.click(screen.getByRole('button', { name: 'Imprimir reporte' }))
    await screen.findByText(/No se pudo imprimir el reporte: sin papel\./)
  })
})

describe('GarPoz — funcionamiento sin internet en el navegador', () => {
  async function prepareWebOffline() {
    await saveCollection('products', [product()])
    await saveMetaValue('printer', { ...DEFAULT_PRINTER, autoPrint: false })
  }

  it('guarda la venta en IndexedDB, la muestra tras recargar y genera respaldo interno sin red', async () => {
    await prepareWebOffline()
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const first = await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('20')
    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }))
    await screen.findByText(/Venta V-00001 registrada por \$20\.00\./)

    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.sales).toHaveLength(1)
      expect(snapshot.products[0].stock).toBe(9)
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    first.unmount()

    // Respaldo interno del navegador creado automáticamente sin conexión.
    await waitFor(async () => {
      const internal = await loadInternalAutoBackup()
      expect(internal.backup?.data.sales).toHaveLength(1)
      expect(internal.backup?.data.products[0].stock).toBe(9)
    }, { timeout: 4000 })

    // "Recarga": una nueva instancia de la app lee la venta desde IndexedDB.
    await renderApp()
    goTo('Ventas')
    expect((await screen.findAllByText('V-00001')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('$20.00').length).toBeGreaterThan(0)
    vi.unstubAllGlobals()
  })

  it('recupera el carrito tras un cierre inesperado y permite cobrarlo', async () => {
    await prepareWebOffline()
    const first = await renderApp()
    goTo('Registro')
    await scanProduct()
    enterCash('50')
    await waitFor(async () => {
      const draft = await loadPosDraft()
      expect(draft?.cart).toHaveLength(1)
      expect(draft?.cart[0].name).toBe('Coca-Cola 600 ml')
      expect(draft?.cashReceived).toBe('50')
    }, { timeout: 3000 })
    first.unmount()

    await renderApp()
    const dialog = await screen.findByRole('dialog', { name: 'Recuperar venta en curso' })
    expect(within(dialog).getByText('Venta en curso sin cobrar')).toBeTruthy()
    expect(within(dialog).getByText(/1 artículo\(s\) en 1 línea\(s\)\./)).toBeTruthy()
    // Mientras el diálogo está abierto, los atajos del POS no deben dispararse.
    fireEvent.keyDown(window, { key: 'F2' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Recuperar venta en curso' }))

    await screen.findByText(/Se recuperó una venta en curso guardada antes del cierre inesperado/)
    expect(screen.getByText('Coca-Cola 600 ml')).toBeTruthy()
    expect((screen.getByLabelText('Monto recibido (MXN)') as HTMLInputElement).value).toBe('50')

    fireEvent.click(screen.getByRole('button', { name: 'Cobrar' }))
    await screen.findByText(/Venta V-00001 registrada por \$20\.00\./)
    await waitFor(async () => {
      const snapshot = await loadDatabase()
      expect(snapshot.sales).toHaveLength(1)
      expect(snapshot.products[0].stock).toBe(9)
      expect(snapshot.meta.posDraft).toBeNull()
    })
  })

  it('permite descartar el borrador guardado sin registrar nada', async () => {
    await prepareWebOffline()
    const draft: PosDraft = {
      cart: [{ key: 'p-test-1', productId: 'p-test-1', name: 'Coca-Cola 600 ml', barcode: '7501055363513', price: 20, quantity: 1, discount: 0, stock: 10 }],
      payMethod: 'efectivo', cashReceived: '20', payRef: '', selectedPersonId: '', mixedPays: [], savedAt: '2026-12-27T10:00:00.000Z',
    }
    await savePosDraft(draft)
    await renderApp()
    const dialog = await screen.findByRole('dialog', { name: 'Recuperar venta en curso' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descartar borrador' }))
    await screen.findByText('Borrador de venta descartado.')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Recuperar venta en curso' })).toBeNull())
    expect(await loadPosDraft()).toBeNull()
    expect((await loadDatabase()).sales).toHaveLength(0)
  })
})
