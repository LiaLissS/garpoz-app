# GarPoz — Punto de venta e inventario

Aplicación web de punto de venta, inventario, compras, combos, cuentas por cobrar, cortes y reportes para **GARPOZ** (abarrotes y artículos para el hogar). Hecha con **React + TypeScript + Vite + Tailwind CSS v4**.

## Usar en línea

- **Aplicación:** https://lialisss.github.io/garpoz-app/
- **Página de descarga e instalación:** https://lialisss.github.io/garpoz-app/descargar.html
- **Repositorio:** https://github.com/LiaLissS/garpoz-app

La app funciona en computadora, tablet y teléfono. En el teléfono se puede instalar como app (PWA) desde el menú del navegador (“Instalar aplicación” o “Agregar a pantalla de inicio”).

## Descargar el proyecto

Desde GitHub:

- **ZIP (rama main):** https://github.com/LiaLissS/garpoz-app/archive/refs/heads/main.zip
- **Clonar con Git:**

```bash
git clone https://github.com/LiaLissS/garpoz-app.git
cd garpoz-app
npm install
npm run dev
```

Luego abre `http://localhost:5173/`.

## Scripts

| Comando | Descripción |
| --- | --- |
| `npm run dev` | Servidor de desarrollo con recarga en caliente |
| `npm run build` | Compila TypeScript y genera la versión de producción en `dist/` |
| `npm run preview` | Sirve la compilación de producción localmente |
| `npm run lint` | Revisión estática con Oxlint |

## Módulos

- **Página principal:** KPIs, ventas por día (con navegación por semana y fecha), métodos de pago y actividad reciente.
- **Registro (POS):** lector de código de barras (modo teclado SICAR), carrito con teclado, combos, descuentos, pagos en efectivo/tarjeta/transferencia/por pagar/mixto, ticket HTML e impresión.
- **Ventas:** historial, filtros, detalle, reimpresión, cancelación con devolución de stock y registro de cambios.
- **Inventario:** productos, movimientos, proveedores y compras (pestañas en un mismo panel).
- **Combos de salida:** creación dinámica, recomendación con los 5 productos menos vendidos, edición, activación/desactivación y cálculo de precio sugerido a costo de compra.
- **Por cobrar:** saldos pendientes por persona, abonos y liquidaciones.
- **Reportes:** por semana, rango específico e historial completo con gráfica de ventas por año.
- **Cortes:** corte de caja, historial y detalle.
- **Configuración:** datos del negocio, IVA, impresora, formato HTML del ticket, logo, temporadas y vista previa.

## Ticket e impresión

- Los precios de venta incluyen IVA. El subtotal y el IVA se desglosan a partir del total (`subtotal = total / (1 + IVA)`).
- El formato del ticket es HTML editable con marcadores como `{{logo}}`, `{{negocio}}`, `{{folio}}`, `{{fecha}}`, `{{hora}}`, `{{items}}`, `{{descuentoBloque}}`, `{{subtotal}}`, `{{iva}}`, `{{total}}`, `{{recibido}}`, `{{cambio}}` y `{{articulos}}`.
- Se puede cargar un archivo HTML propio: la app detecta logo, datos del negocio, folio, fecha, método de pago, artículos y totales para convertirlos en variables.
- Incluye formatos de temporada (Clásico GARPOZ, Navidad, Día de Muertos, Verano, Regreso a clases) y permite guardar temporadas personalizadas.

## Datos y persistencia

- La base de demostración vive en `src/data/mock.ts` con la fecha de trabajo `TODAY = '2026-12-20'`.
- La configuración de impresora, categorías, proveedores, productos, combos y temporadas de ticket se guardan en `localStorage` del navegador (claves `garpoz.*`).
- Las ventas, compras, cortes, personas y actividad son datos de sesión (mock) mientras se conecta la base de datos real.
- Los datos locales de prueba se pueden limpiar desde la consola del navegador con `Object.keys(localStorage).filter(k => k.startsWith('garpoz.')).forEach(k => localStorage.removeItem(k))`.

## Despliegue

La app se publica en **GitHub Pages** desde la carpeta `docs/` de la rama `main`. Para actualizar la versión publicada después de un cambio:

```bash
npm run build:pages
git add docs
git commit -m "build: actualizar sitio publicado"
git push
```

La configuración de Vite usa `base: './'` para que los recursos funcionen en la subcarpeta de GitHub Pages y en cualquier hosting estático. `public/descargar.html` es la página de descarga e instalación (PWA).
