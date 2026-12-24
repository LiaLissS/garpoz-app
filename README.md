# GarPoz — Punto de venta e inventario

Aplicación web de punto de venta, inventario, compras, combos, cuentas por cobrar, cortes y reportes para **GARPOZ** (abarrotes y artículos para el hogar). Hecha con **React + TypeScript + Vite + Tailwind CSS v4**.

## Usar en línea

- **Aplicación:** https://lialisss.github.io/garpoz-app/
- **Página de descarga e instalación:** https://lialisss.github.io/garpoz-app/descargar.html
- **Repositorio:** https://github.com/LiaLissS/garpoz-app

La app funciona en computadora, tablet y teléfono. En el teléfono se puede instalar como app (PWA) desde el menú del navegador (“Instalar aplicación” o “Agregar a pantalla de inicio”).

## Instalar en la PC definitiva (actualizable)

- **App instalable (PWA):** en Microsoft Edge o Chrome abre la app y elige **Instalar aplicación** (icono de instalar en la barra de direcciones o menú ⋮ → Aplicaciones → Instalar este sitio como aplicación). Queda con acceso directo en Inicio/Escritorio y ventana propia, y se actualiza automáticamente al abrirla con internet.
- **GarPoz.exe:** lanzador de Windows publicado en `docs/GarPoz.exe` y descargable desde `descargar.html`. Abre GarPoz en una ventana independiente usando Microsoft Edge o Google Chrome (si no encuentra ninguno, abre el navegador predeterminado). No guarda una copia vieja del programa: siempre carga la versión publicada en línea, así que se actualiza solo. Al ser un ejecutable sin firma comercial, Windows puede mostrar SmartScreen (“Más información” → “Ejecutar de todas formas”).
  - Código fuente: `scripts/GarPozLauncher.cs`. Para regenerarlo con el compilador de .NET Framework 4:
    ```powershell
    C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe /optimize+ /win32icon:scripts\garpoz.ico /out:public\GarPoz.exe scripts\GarPozLauncher.cs
    ```
    El icono `scripts/garpoz.ico` se generó a partir de `public/icon-512.png`.

## Base de datos compartida (multidispositivo)

La sincronización entre dispositivos usa un proyecto gratuito de **Supabase** (PostgreSQL + RPC) y se configura una sola vez desde la propia app. Cliente y SQL en `src/data/cloud.ts`.

1. Crear un proyecto en https://supabase.com (elige la región más cercana).
2. En GarPoz, ir a **Configuración → “Base de datos compartida entre dispositivos” → “Copiar SQL de instalación”** y ejecutarlo en Supabase → **SQL Editor → New query → Run**. El SQL crea `garpoz_private.rooms` (una fila por espacio de negocio), activa RLS, revoca el acceso directo a la tabla y publica las funciones `garpoz_pull` y `garpoz_push` (SECURITY DEFINER, validan la clave del espacio con SHA-256 y usan bloqueo optimista por revisión).
3. Pegar la **Project URL** y la clave **anon public / publishable** y pulsar **“Crear espacio y conectar este dispositivo”**. Se suben los datos locales y se genera un **enlace/código de conexión** (`.../#nube=...`).
4. En los demás dispositivos abrir ese enlace (o pegar el código en Configuración). Si el dispositivo ya tenía datos propios, se elige **“Combinar ambos”** o **“Usar solo la nube”**. No hace falta volver a capturar productos ni ventas.

Funcionamiento:

- Cada dispositivo mantiene su copia local en IndexedDB (`garpoz_production`) y sincroniza automáticamente al abrir, cada ~8 segundos mientras la pestaña está visible, al enfocar la ventana, al recuperar internet y ~0.9 segundos después de cada cambio local.
- La combinación es por identificador y por campo (3-way merge contra la última versión sincronizada). Las existencias se suman de forma aditiva cuando dos dispositivos venden o compran a la vez, y si dos dispositivos sin conexión generan el mismo folio, los duplicados se renumeran de forma determinista.
- Si otro dispositivo guardó antes, el bloqueo optimista devuelve conflicto, se vuelve a combinar y se reintenta. Si no hay internet, los cambios permanecen en la copia local y se reintentan solos; el icono de nube en la barra superior (junto a Alertas) indica el estado.
- El enlace `#nube=` incluye URL, clave anon, id del espacio y clave del espacio en base64url dentro del fragmento (no se envía al servidor). Debe compartirse solo con personas de confianza.
- Si el espacio se borrara en la nube, el siguiente dispositivo conectado lo vuelve a crear con sus datos locales.
- Notas: el plan gratuito de Supabase pausa proyectos inactivos (~1 semana sin uso); los datos se conservan y se reanudan desde el panel. Restaurar un respaldo en un dispositivo conectado también reemplaza los datos de la nube (la app lo advierte antes de confirmar).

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
| `npm run build:pages` | Compila y copia el sitio a `docs/` para GitHub Pages |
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
- **Configuración:** datos del negocio, IVA, impresora, formato HTML del ticket, logo, temporadas, vista previa, base de datos compartida (Supabase) y respaldos.

## Ticket e impresión

- Los precios de venta incluyen IVA. El subtotal y el IVA se desglosan a partir del total (`subtotal = total / (1 + IVA)`).
- El formato del ticket es HTML editable con marcadores como `{{logo}}`, `{{negocio}}`, `{{folio}}`, `{{fecha}}`, `{{hora}}`, `{{items}}`, `{{descuentoBloque}}`, `{{subtotal}}`, `{{iva}}`, `{{total}}`, `{{recibido}}`, `{{cambio}}` y `{{articulos}}`.
- Se puede cargar un archivo HTML propio: la app detecta logo, datos del negocio, folio, fecha, método de pago, artículos y totales para convertirlos en variables.
- Incluye formatos de temporada (Clásico GARPOZ, Navidad, Día de Muertos, Verano, Regreso a clases) y permite guardar temporadas personalizadas.

## Datos y persistencia

- La app usa una base de datos de producción local en el navegador con **IndexedDB** (`src/data/db.ts`, base `garpoz_production`, esquema v1). No incluye productos, ventas, compras, cortes ni movimientos de prueba: la primera vez arranca vacía y todo lo que registres se guarda automáticamente.
- Se guardan productos, ventas, compras, cortes, actividad, personas, combos, proveedores, categorías, impresora, formatos de ticket y temporadas.
- **Actualizaciones seguras:** las migraciones de esquema solo crean almacenes/índices faltantes y nunca borran datos. Para cambiar el esquema se sube `DB_VERSION`/`SCHEMA_VERSION` en `src/data/db.ts` y se agrega la migración correspondiente sin limpiar almacenes.
- **Respaldo:** en Configuración → “Base de datos de producción y respaldo” puedes descargar un archivo `.json` con todos los datos y restaurarlo en el mismo u otro navegador/equipo. Restaurar reemplaza los datos actuales (y los de la base compartida si el dispositivo está conectado; la app lo advierte antes de confirmar).
- **Multidispositivo:** los datos viven en la copia local de cada dispositivo y, al conectar la base compartida de Supabase, se sincronizan automáticamente entre todos los equipos conectados al mismo espacio (ver sección anterior).
- La fecha de trabajo se toma del día real del dispositivo (`src/data/clock.ts`). Los folios inician en `V-00001`, `COMP-00001` y `CORTE-00001`.

## Despliegue

La app se publica en **GitHub Pages** desde la carpeta `docs/` de la rama `main`. Para actualizar la versión publicada después de un cambio:

```bash
npm run build:pages
git add docs
git commit -m "build: actualizar sitio publicado"
git push
```

La configuración de Vite usa `base: './'` para que los recursos funcionen en la subcarpeta de GitHub Pages y en cualquier hosting estático. `public/descargar.html` es la página de descarga e instalación (PWA).
