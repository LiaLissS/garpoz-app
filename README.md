# GarPoz — Punto de venta e inventario

Aplicación web de punto de venta, inventario, compras, combos, cuentas por cobrar, cortes y reportes para **GARPOZ** (abarrotes y artículos para el hogar). Hecha con **React + TypeScript + Vite + Tailwind CSS v4**.

## Usar en línea

- **Aplicación:** https://lialisss.github.io/garpoz-app/
- **Página de descarga e instalación:** https://lialisss.github.io/garpoz-app/descargar.html
- **Repositorio:** https://github.com/LiaLissS/garpoz-app

La app funciona en computadora, tablet y teléfono. En el teléfono se puede instalar como app (PWA) desde el menú del navegador (“Instalar aplicación” o “Agregar a pantalla de inicio”).

## Instalar en Windows (instalador .exe con actualización automática)

- **Descarga:** botón “Descargar GarPoz-Setup.exe” en https://lialisss.github.io/garpoz-app/descargar.html (descarga directa: https://github.com/LiaLissS/garpoz-app/releases/latest/download/GarPoz-Setup.exe). Es un instalador NSIS real, no un ZIP: instala la app completa con el icono de GarPoz, acceso directo en el escritorio y en el menú de inicio.
- **Actualización automática:** la app revisa si hay una versión nueva al abrir y cada 30 minutos (también desde el menú **GarPoz → Buscar actualizaciones…**). La descarga en segundo plano con `electron-updater` desde GitHub Releases y muestra un aviso: **“Instalar ahora”** (se reinicia y actualiza al momento) o **“Más tarde”** (se instala automáticamente al cerrar).
- **App web instalable (PWA):** en Microsoft Edge o Chrome también se puede elegir **Instalar aplicación**; en Android/iOS se agrega a la pantalla de inicio. La app web se actualiza sola al abrirla con internet.
- **SmartScreen:** el ejecutable no tiene firma comercial, así que Windows puede avisar; elige “Más información” → “Ejecutar de todas formas”.
- **Con o sin internet:** el instalador incluye dentro la app web, las fuentes y los iconos (`public/fonts`), así que GarPoz abre y permite vender sin conexión usando la copia local; al volver internet sincroniza automáticamente con Supabase. La app web/PWA también guarda en caché esos recursos después de la primera carga.
- **Código:** `electron/main.cjs` (ventana propia con protocolo `app://`, icono, menú y actualizador). Icono: `scripts/garpoz.ico`.

### Compilar y publicar una versión nueva

```powershell
# 1. Sube la versión en package.json (por ejemplo 1.0.4) y compila el instalador
npm run build:exe
# Genera en release/: GarPoz-Setup.exe, GarPoz-Setup.exe.blockmap y latest.yml

# 2. Publica los archivos como Release de GitHub (el actualizador los consulta)
gh release create v1.0.4 release/GarPoz-Setup.exe release/GarPoz-Setup.exe.blockmap release/latest.yml --title "GarPoz 1.0.4" --notes "Novedades..."
```

El nombre de artefacto es fijo (`GarPoz-Setup.exe`), por lo que el enlace `/releases/latest/download/GarPoz-Setup.exe` siempre entrega la última versión y `latest.yml` le indica al actualizador qué versión, tamaño y SHA-512 descargar.

## Base de datos compartida (Supabase, ya configurada)

La sincronización entre dispositivos usa **Supabase** (PostgreSQL + RPC) y ya viene configurada de fábrica en `src/data/cloudDefaults.ts` (proyecto `jpbrjsgwbhmvnhmolutn`, región `us-west-1`). La app publicada y el instalador de Windows se conectan solos a la misma base compartida: no hay que crear proyectos, ejecutar SQL ni pegar claves en cada dispositivo.

- En un dispositivo nuevo (sin configuración guardada), `loadCloudState()` en `src/data/cloud.ts` usa la configuración por defecto y la app empieza a sincronizar automáticamente. Si el usuario desconecta el dispositivo a propósito, se guarda la marca `cloudOptOut` y se respeta la copia local; desde Configuración puede volver a conectarse con “Reconectar base compartida”.
- Si el dispositivo ya tenía datos locales, al conectarse por primera vez se combinan con los de la nube sin borrar nada.
- El SQL de instalación sigue disponible en `CLOUD_SQL` (`src/data/cloud.ts`) y en Configuración → Opciones avanzadas, por si se quiere crear otro proyecto de Supabase. Crea `garpoz_private.rooms` (una fila por espacio), activa RLS, revoca el acceso directo a la tabla y publica `garpoz_pull` y `garpoz_push` (SECURITY DEFINER, validan la clave del espacio con SHA-256 y usan bloqueo optimista por revisión).
- También se puede conectar otro espacio con un enlace o código `.../#nube=...` (Configuración → Opciones avanzadas). Si el dispositivo ya tenía datos propios, se elige **“Combinar ambos”** o **“Usar solo la nube”**.
- **Privacidad:** la clave del espacio (`roomKey`) viaja dentro de la app publicada; la protección evita escrituras accidentales o de terceros que no conozcan el espacio, pero no sustituye autenticación por usuario. Comparte el enlace/código solo con personas de confianza.

Funcionamiento:

- Cada dispositivo mantiene su copia local en IndexedDB (`garpoz_production`) y sincroniza automáticamente al abrir, cada ~8 segundos mientras la pestaña está visible, al enfocar la ventana, al recuperar internet y ~0.9 segundos después de cada cambio local.
- La combinación es por identificador y por campo (3-way merge contra la última versión sincronizada). Las existencias se suman de forma aditiva cuando dos dispositivos venden o compran a la vez, y si dos dispositivos sin conexión generan el mismo folio, los duplicados se renumeran de forma determinista.
- Si otro dispositivo guardó antes, el bloqueo optimista devuelve conflicto, se vuelve a combinar y se reintenta. Si no hay internet, los cambios permanecen en la copia local y se reintentan solos; el icono de nube en la barra superior (junto a Alertas) indica el estado.
- Si el espacio se borrara en la nube, el siguiente dispositivo conectado lo vuelve a crear con sus datos locales.
- Notas: el plan gratuito de Supabase pausa proyectos inactivos (~1 semana sin uso); los datos se conservan y se reanudan desde el panel. Restaurar un respaldo en un dispositivo conectado también reemplaza los datos de la nube (la app lo advierte antes de confirmar).

## Clonar el proyecto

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
| `npm run build:pages` | Compila y copia el sitio a `docs/` para GitHub Pages |
| `npm run build:exe` | Compila la web y genera el instalador Windows en `release/` |
| `npm run electron:dev` | Abre la app de escritorio con Electron usando `dist/` |
| `npm run preview` | Sirve la compilación de producción localmente |
| `npm run lint` | Revisión estática con Oxlint |
| `npm test` | Pruebas automáticas (Vitest + Testing Library) |

## Módulos

- **Página principal:** KPIs, ventas por día (con navegación por semana y fecha), métodos de pago y actividad reciente.
- **Registro (POS):** lector de código de barras (modo teclado SICAR), carrito con teclado, combos, descuentos, pagos en efectivo/tarjeta/transferencia/por pagar/mixto, ticket HTML e impresión.
- **Ventas:** historial, filtros, detalle, reimpresión, cancelación con devolución de stock y registro de cambios.
- **Inventario:** productos, movimientos, proveedores y compras (pestañas en un mismo panel).
  - Los productos se muestran como **Marca · Nombre** en inventario, registro de ventas, compras, combos, alertas, cuentas por cobrar y reportes.
  - Al capturar un producto se avisa al instante si el código de barras ya existe; las marcas se sugieren con una lista que crece con el catálogo y los productos registrados, y una marca nueva queda guardada para seleccionarla después.
  - La unidad se elige de una lista (`pieza`, `kg`, `g`, `litro`, `ml`, `paquete`, `caja`); los datos heredados con `grm` o `mil` se interpretan como `g` y `ml`.
  - Cada producto tiene **prioridad de compra** (1 urgente a 5 mínima) y fecha de registro.
  - El botón **Acciones** de cada producto permite corregir precio/costo al momento o editar su información (nombre, categoría, marca, precios, unidad, prioridad, fechas) conservando proveedor, existencias e identificador.
  - **Eliminar producto:** desde **Acciones → Eliminar producto**. Primero pide la contraseña de administrador y, si es correcta, muestra una confirmación final antes de borrarlo. El producto se quita del inventario, de los combos y del carrito; las ventas, compras y cortes ya registrados se conservan.
  - **Existencias protegidas:** **Ajustar stock** y **Registrar entrada** piden la contraseña de administrador antes de permitir aumentar, disminuir o hacer un conteo físico.
  - **Proveedores:** se rechazan los nombres que incluyen un código de barras numérico pegado (por ejemplo, `CHEDRAUI7501073845305`), un error típico cuando el escáner escribe en el campo de proveedor; la app avisa y pide escribir solo el nombre.
  - **Productos a comprar:** lista de reabasto que se separa por proveedor, se filtra por proveedor (incluido “Sin proveedor”) y se ordena por prioridad, nombre o creación; puede mostrar todos los productos activos y el botón **Comprar** precarga proveedor, producto, cantidad sugerida y costo en una compra nueva.
  - **Nueva compra:** formulario rediseñado con encabezado fijo, tarjetas por producto, subtotales, estado recibida/borrador y **fecha de caducidad opcional** por producto. Al recibir la compra se suman existencias, se actualiza el costo y se guarda la caducidad más próxima del producto (también al recibir un borrador). El buscador muestra “Marca · Nombre” y acepta marca, nombre o código de barras.
  - Las compras se pueden eliminar con confirmación: si están recibidas revierte las existencias (y bloquea la eliminación si alguna ya se vendió); los borradores y canceladas se eliminan sin tocar existencias. Las compras canceladas y los borradores quedan registrados en actividad.
- **Combos de salida:** creación dinámica, recomendación con los 5 productos menos vendidos, edición, activación/desactivación y cálculo de precio sugerido a costo de compra.
- **Por cobrar:** saldos pendientes por persona, abonos y liquidaciones.
- **Reportes:** por semana, rango específico e historial completo con gráfica de ventas por año y botón **Imprimir reporte** (periodo, IVA, totales, métodos de pago, top 5 productos y hasta 150 ventas).
- **Cortes:** corte de caja, historial y detalle; un corte se puede eliminar con confirmación sin modificar las ventas (el corte del día vuelve a estar disponible).
- **Alertas (barra superior):** aviso de productos caducados y por caducar (14 días antes y al llegar la fecha si aún hay existencias), agotados y con bajo stock. Al pulsar una alerta se abre su detalle con producto, proveedor, existencias, prioridad y fecha, y acciones directas: **Ver en Inventario** (con el producto filtrado), **Registrar compra** y **Usar en combo de salida**. La insignia roja solo aparece cuando hay alertas; no se generan alertas de sobrantes.
- **Configuración:** IVA (16 % tasa general, 8 % región frontera, 0 % exento u otro porcentaje), **Seguridad** (cambiar la contraseña de administrador; inicial `1234`, mínimo 4 caracteres, se sincroniza entre dispositivos y se incluye en los respaldos), catálogos de **categorías**, **marcas** y proveedores (agregar, renombrar y eliminar; al renombrar se actualizan los productos y no se permite eliminar una marca o categoría en uso), impresora, formato HTML del ticket, logo, temporadas, vista previa compacta, base de datos compartida (Supabase) y respaldos.

## Ticket e impresión

- Los precios de venta incluyen IVA. El subtotal y el IVA se desglosan a partir del total (`subtotal = total / (1 + IVA)`).
- El formato del ticket es HTML editable con marcadores como `{{logo}}`, `{{negocio}}`, `{{folio}}`, `{{fecha}}`, `{{hora}}`, `{{items}}`, `{{descuentoBloque}}`, `{{subtotal}}`, `{{iva}}`, `{{total}}`, `{{recibido}}`, `{{cambio}}` y `{{articulos}}`.
- Se puede cargar un archivo HTML propio: la app detecta logo, datos del negocio, folio, fecha, método de pago, artículos y totales para convertirlos en variables.
- Incluye formatos de temporada (Clásico GARPOZ, Navidad, Día de Muertos, Verano, Regreso a clases) y permite guardar temporadas personalizadas.
- **Impresión:** en la app de escritorio (`.exe`) se imprime en silencio por la impresora elegida en Configuración con el motor nativo de Windows (`webContents.print`); las impresoras PDF/XPS/Fax abren el diálogo visible, y si la impresora no está disponible se usa la predeterminada de Windows. En el navegador se usa el diálogo de impresión. Un fallo de impresión nunca bloquea ni deshace la venta.
- El ticket y el reporte muestran el IVA según el tipo configurado (16 %, 8 %, 0 % u otro).

## Datos y persistencia

- La app usa una base de datos de producción local en el navegador con **IndexedDB** (`src/data/db.ts`, base `garpoz_production`, esquema v2). No incluye productos, ventas, compras, cortes ni movimientos de prueba: la primera vez arranca vacía y todo lo que registres se guarda automáticamente.
- Se guardan productos, ventas, compras (con caducidad por línea), cortes, actividad, personas, combos, proveedores, categorías, marcas, impresora, formatos de ticket, temporadas y la contraseña de administrador.
- **Marcas únicas:** al abrir la base, migrar desde v1, restaurar un respaldo o sincronizar con la nube, las marcas repetidas (sin distinguir mayúsculas/minúsculas ni espacios sobrantes) se unifican en una sola dentro del catálogo y en todos los productos; la migración v1 → v2 guarda el resultado en IndexedDB.
- **Actualizaciones seguras:** las migraciones de esquema solo crean almacenes/índices faltantes y nunca borran datos. Para cambiar el esquema se sube `DB_VERSION`/`SCHEMA_VERSION` en `src/data/db.ts` y se agrega la migración correspondiente sin limpiar almacenes.
- **Respaldo:** en Configuración → “Base de datos de producción y respaldo” puedes descargar un archivo `.json` con todos los datos y restaurarlo en el mismo u otro navegador/equipo. Restaurar reemplaza los datos actuales (y los de la base compartida si el dispositivo está conectado; la app lo advierte antes de confirmar). Antes de restaurar se guarda automáticamente un respaldo de seguridad.
- **Respaldos automáticos:** el `.exe` guarda una copia JSON de seguridad al día (y antes de operaciones importantes) en `%APPDATA%\garpoz-web\respaldos`, conservando las últimas 30. La app web guarda su respaldo interno en IndexedDB. Si la app se cierra a mitad de una venta, el borrador del carrito se recupera al volver a abrirla.
- **Multidispositivo:** los datos viven en la copia local de cada dispositivo y, al conectar la base compartida de Supabase, se sincronizan automáticamente entre todos los equipos conectados al mismo espacio (ver sección anterior).
- La fecha de trabajo se toma del día real del dispositivo (`src/data/clock.ts`). Los folios inician en `V-00001`, `COMP-00001` y `CORTE-00001`.

## Despliegue

La app web se publica en **GitHub Pages** desde la carpeta `docs/` de la rama `main`. Para actualizar la versión publicada después de un cambio de la web:

```bash
npm run build:pages
git add docs
git commit -m "build: actualizar sitio publicado"
git push
```

El instalador de Windows se publica aparte como Release de GitHub (`npm run build:exe` y `gh release create ...`, ver arriba); el código de `docs/` no contiene el instalador para no exceder los límites de GitHub Pages. La configuración de Vite usa `base: './'` para que los recursos funcionen en la subcarpeta de GitHub Pages, en Electron (`app://`) y en cualquier hosting estático. `public/descargar.html` es la página de descarga e instalación.
