# UP · Prototipo de comparador de precios de supermercados (Chile)

[![CI](https://github.com/Moonlighpoio/UP.app/actions/workflows/ci.yml/badge.svg)](https://github.com/Moonlighpoio/UP.app/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/website?url=https%3A%2F%2Fmoonlighpoio.github.io%2FUP.app%2F&label=demo&up_message=online&down_message=offline)](https://moonlighpoio.github.io/UP.app/)
[![Licencia](https://img.shields.io/badge/licencia-propietaria-dark)](LICENSE)

Prototipo web de demostración de **UP**: busca entre **30 productos de despensa**, compara precios en **5 cadenas en la interfaz** (el feed de demo incluye 6 cadenas y 10 locales), arma **carritos múltiples visibles** separados por supermercado, muestra umbrales de despacho gratis y simula un **resumen de pago unificado** con **split payment 99% / 1%** (modelo **marketplace**, UP no es vendedor de los productos).

> ⚠️ **Estado de los datos:** precios **referenciales de demostración**, no precios en tiempo real. Ver [¿Por qué no hay conexión real ya?](#4-por-qué-no-hay-conexión-real-ya).
>
> 🌐 **Demo pública (GitHub Pages):** https://moonlighpoio.github.io/UP.app/ · Repo: https://github.com/Moonlighpoio/UP.app. En Pages se activa automáticamente el **modo demo estático**: usa `data/demo.js` (artefacto generado desde `data/catalog.sqlite`), no llama a `/api/prices` ni a `/api/verify-link`, y los badges muestran `Demo · sin verificación` en lugar de marcar enlaces como rotos.
>
> 🔒 **Privacidad y contenidos:** el repo y la demo son públicos para recibir opiniones. Las **fotos referenciales de los 30 productos** fueron restauradas desde la captura original y las descripciones son textos neutrales creados por UP; los SVG propios por categoría se conservan como *fallback*. Las imágenes se usan sólo para demostración: validar derechos antes de cualquier uso comercial. Los nombres, SKU/GTIN y URLs canónicas siguen siendo datos de referencia necesarios para el *deep link*. Ver [Imágenes, textos y origen de los datos](#imágenes-textos-y-origen-de-los-datos). **Esto no es asesoría legal.**

**Índice rápido:** [cómo abrirlo](#1-cómo-abrirlo) · [estructura](#2-estructura) · [catálogo SQLite / Fase 2](#131-catálogo-sqlite-versionado-fase-2) · [procedencia y frescura / Fase 3](#132-procedencia-y-frescura-fase-3) · [verificación de enlaces / Fase 4](#133-verificación-de-enlaces-fase-4) · [ampliación a otras cadenas / Fase 5](#134-ampliación-de-verificación-fase-5) · [precios verificados / Fase 6](#135-precios-verificados-con-pricto-fase-6) · [feeds autorizados](#3-cómo-conectar-supermercados-reales) · [notas legales](#5-notas-legales-chile) · [CI y Pages](#9-calidad-y-ci) · [Fase 9](#13-integración-de-feeds-autorizados-fase-9) · [entrega final](#14-entrega-final-y-checklist).

---

## Características críticas y flujo del usuario

1. **Catálogo amplio y categorías.** 30 productos de nueve categorías chilenas: Bebidas y Licores, Almacén / Despensa, Lácteos y Frescos, Carnes, Frutas y Verduras, Aseo y Limpieza, Cuidado Personal, Mascotas y Congelados. El selector de categoría filtra la búsqueda al instante.
2. **Búsqueda instantánea y órdenes.** Búsqueda por nombre, detalle, categoría y descripción; orden por **destacados**, **menor precio**, **mayor precio** y **mayor ahorro**. Filtro por categoría, con 10 chips (Todos + 9 categorías).
3. **Comparador por producto.** Al hacer clic en un producto se abre un modal con las **5 franquicias estrictamente ordenadas de menor a mayor precio**, con estado de verificación del enlace, `VER EN TIENDA ↗`, cantidad y `AGREGAR A UP` por fila.
4. **Deep linking by SKU con fallback exacto.** Cada oferta usa la **URL canónica** del mapeo `producto UP → SKU/GTIN de la cadena`. Si no hay URL canónica pero hay `sku` o `gtin`, se construye una **búsqueda exacta por ese identificador** (`busqueda?ft=`), **nunca por nombre genérico**. Si no hay identificador, aparece **“Sin SKU mapeado”** y el registro entra a la cola de re-indexación. Un 404 en la verificación marca `productId|chain` para re-indexación inmediata.
5. **Sincronización y refresco.** El botón **ACTUALIZAR PRECIOS** recarga `/api/prices`, actualiza precios y carrito de inmediato, y dispara verificación de enlaces canónicos en segundo plano; los fallos se marcan para re-indexación sin bloquear la interfaz.
6. **Carritos múltiples visibles.** Cada supermercado mantiene su subtotal, su despacho y su barra de progreso hacia el envío gratis, con el monto exacto que falta: *“Agrega $12.500 más en Jumbo para despacho gratis sobre $50.000”*.
7. **Checkout consolidado y comprobante split.** Un solo resumen con subtotales por cadena, despachos, comisión UP del 1% y un cargo final. **Confirmar pago** genera el **comprobante de boleta dividida**: 99% dispersado a supermercados, 1% retenido por UP, dispersión por franquicia y detalle de entrega coordinada.
8. **Avisos breves.** Los eventos usan un toast deslizante que desaparece solo; no hay popups persistentes ni avisos que bloqueen el catálogo.

> Implementado en **módulos ES nativos** bajo `src/` (sin bundler): `api.js`, `links.js`, `cart.js`, `compare.js`, `checkout.js`, `ui.js`, más `state.js` (estado central), `config.js`, `catalog.js`, `utils.js` y `main.js` (entrada). `index.html` solo contiene el marcado; `styles.css` tiene los tokens y estilos propios; `server.js` expone `/api/prices`, `/api/verify-link`, `/api/health` y `/api/feed-status`. En GitHub Pages se detecta el host `github.io` y se usa el catálogo estático sin depender del servidor local.

---

## Arquitectura de sistema (producción)

### Principio

La plataforma no debe depender de un scraper que corre una vez al día. El diseño objetivo es **event-driven**, con microservicios de ingesta especializados por cadena y un **SLA de frescura de 15–30 minutos** entre que el supermercado cambia un precio y UP lo refleja.

### Flujo de datos

```
[ API / feed oficial de cadena ]     [ scraper autorizado y limitado ]
                │                                   │
                └──────────┬────────────────────────┘
                           ▼
             1. Conector por cadena (worker)
                           ▼
             2. Detector de cambios (ETag / Last-Modified / hash / updated_at)
                           ▼
             3. Bus de eventos (Kafka / SQS / PubSub)
                    price.changed · stock.changed · product.updated
                           ▼
             4. Normalizador (GTIN, marca, presentación, unidad, categoría)
                           ▼
             5. Price store (Postgres particionado) + Redis (hot path)
                           ▼
             6. Índice de búsqueda (OpenSearch / Algolia)
                           ▼
             7. API de lectura + servicio de verificación de enlaces
                           ▼
                    Web / App / futuros canales
```

**Detector de cambios:** en vez de descargar el catálogo completo, cada worker pide `If-None-Match` / `If-Modified-Since` o consume un feed delta. Si no hay cambio, la respuesta es `304` y no se escribe nada. Eso reduce el volumen de peticiones en órdenes de magnitud y es la principal defensa contra bloqueos.

### Deep linking: tabla de mapeo SKU → URL canónica

El trabajo principal del equipo de datos es mapear cada producto UP con el **SKU/GTIN de cada supermercado** y persistir su URL directa.

```
products(id, gtin, canonical_name, brand, category, ...)
sku_mapping(product_id, chain_id, retailer_sku, retailer_gtin, canonical_url,
            exact, verified_at, status)
```

**Reglas obligatorias:**

- Se usa **siempre** `sku_mapping.canonical_url` cuando existe; tiene prioridad y se verifica con `/api/verify-link`.
- Si no hay URL canónica pero hay `sku` o `gtin`, se genera una **búsqueda exacta por ese identificador** (`CHAIN_SEARCH` en `src/links.js`; `/busca?ft=` en Jumbo y Santa Isabel, `/busqueda?ft=` en las demás). La UI lo rotula **“Búsqueda SKU exacta”**, muestra el precio como **referencial** y no lo trata como enlace roto aunque la cadena responda con un antibot.
- **Nunca** se genera una URL de búsqueda por nombre de producto.
- Si no hay URL ni SKU/GTIN, se muestra **“Sin SKU mapeado”** y se encola para re-indexación.
- Si `GET /api/verify-link` devuelve 404 u otro estado no OK **sin `paused: true`**, se marca `product_id + chain_id` para **re-indexación inmediata**. La fila se rotula **“⚠ Enlace roto · reindexar”** y el botón *Agregar* se deshabilita para no mostrar un precio engañoso. Un **403/429** o un límite de solicitudes devuelve `paused: true`: la fila dice **“Verificación en pausa”**, no entra en re-indexación y *Agregar* sigue habilitado.
- La URL se actualiza en la tabla, no se reconstruye con `slug + id` a ciegas, porque los slugs cambian cuando la cadena renueva su catálogo.

En el prototipo, los 30 productos tienen `sku`, `gtin`, `url` y `verifiedAt` en `product.skus.jumbo` como **referencia de *deep link***, sin haber copiado el contenido de esas fichas. Las otras 4 cadenas de la UI (Lider, Tottus, Unimarc y Santa Isabel) tienen el **GTIN universal** mapeado en `skus[chain].gtin`: no se inventa un SKU propio de cada retailer, pero las 5 filas del comparador tienen enlace exacto y botón *Agregar* habilitado (con etiqueta **“Precio referencial”** salvo en la ficha canónica de Jumbo). Coope queda mapeado en el feed, sin patrón de búsqueda propio en la UI.

### Carritos múltiples y pago unificado

- Cada cadena tiene su propio carrito lógico con **subtotal, despacho y umbral de despacho gratis**; el usuario decide completar una cadena u otra.
- El checkout genera un **Resumen de Pago Unificado**: una línea por cadena (`n productos · despacho · minutos`), subtotal de productos, despacho total, fee del 1% y un total final.
- **Matemática del fee (decisión vigente):** el 1% se **retiene del subtotal de productos**, no se agrega encima.
  - `platformFee = Σ round(subtotalPorCadena × 0.01)`
  - `payout = subtotalPorCadena − fee` (99% para la cadena)
  - `totalCobrado = subtotalProductos + despachoTotal`

**Ejemplo numérico.** Carrito con $1.250 en Lider y $1.250 en Tottus, ambos con despacho de $3.990 (umbral de $50.000 no alcanzado):

| Concepto | Cálculo | Valor |
|---|---|---|
| Subtotal Lider | — | $1.250 |
| Subtotal Tottus | — | $1.250 |
| Fee Lider | `round(1.250 × 0,01)` = `round(12,5)` | $13 |
| Fee Tottus | `round(1.250 × 0,01)` = `round(12,5)` | $13 |
| **Fee UP total** | `13 + 13` (no `round(2.500 × 0,01) = 25`) | **$26** |
| Payout a tiendas | `2.500 − 26` | $2.474 |
| Despacho total | `3.990 + 3.990` | $7.980 |
| **Total que paga el cliente** | `2.500 + 7.980` (fee **no** se suma) | **$10.480** |

> El redondeo se hace **por cadena**, por eso el fee total ($26) puede diferir de redondear el subtotal agregado ($25). El cliente paga productos + despacho; el 1% se descuenta de la liquidación a las cadenas. Estas funciones puras viven en `src/money.js` y están cubiertas por `npm test`.

- En producción el PSP dispersa automáticamente (Transbank/Kushki/Stripe/Mercado Pago); UP no recibe el valor de los productos para pagar después, porque eso la convertiría en vendedora (*merchant of record*).

### Concurrencia y sistemas antibot

No se proponen técnicas para evadir controles antibot. La estrategia es **reducir y legitimar el tráfico**:

- Priorizar **API oficial, feed de afiliado o convenio comercial** con cada cadena.
- Donde el acceso esté autorizado, usar **polling adaptativo con jitter**, límites por dominio y ventanas de silencio; nunca barridos agresivos.
- **Conditional requests** y caché local: si el recurso no cambió, no se reprocesa.
- **Worker pool con backpressure**, colas idempotentes por `GTIN + cadena + timestamp` y cola de reintentos con **backoff exponencial**.
- **Circuit breaker** por cadena: si el antibot responde 403/429 repetidamente, se pausa el conector y se alerta, en lugar de seguir insistiendo.
- **User-Agent identificable** y respeto estricto de `robots.txt` y términos de uso, igual que en el prototipo.

### Cobertura y volumen de catálogo

El alcance objetivo es la **despensa familiar chilena completa**, ya reflejada en las nueve categorías del prototipo:

| Categoría | Ejemplos en el prototipo |
|---|---|
| Bebidas y Licores | Coca-Cola Original/Zero, Benedictino 6,5 L |
| Almacén / Despensa | Arroz, aceite, café, azúcar, spaghetti, atún |
| Lácteos y Frescos | Leche Colun/Surlat, huevos, mantequilla, yogurt |
| Carnes | Pechuga de pollo, carne molida de vacuno |
| Frutas y Verduras | Palta, limón, tomate, papa, zanahoria, manzana |
| Aseo y Limpieza | Toalla de papel, papel higiénico, bolsas de basura, Cif |
| Cuidado Personal | Sérum Dove Derma Care |
| Mascotas | Dog Chow adulto 8 kg |
| Congelados | Choclo tierno La Crianza |

**Estimación:** 50.000–100.000 SKU por supermercado. Con 6 cadenas eso son ~450.000 productos canónicos y, si se expone por 10 locales por cadena, hasta **~4,5 millones de filas de oferta por local**.

**Estructura recomendada:**

- `products(gtin, canonical_name, brand, category_id, unit, image_url)`
- `stores(id, chain_id, comuna, lat, lng, delivery_minutes)`
- `offers(product_id, store_id, chain_id, price, available, source_url, captured_at)` — particionada por `chain_id` y `captured_at`
- `price_history(product_id, store_id, price, captured_at)` — serie temporal para gráficas y alertas
- Índices compuestos `(product_id, chain_id, captured_at DESC)` y `(chain_id, comuna)`
- Redis para búsquedas frecuentes y sesiones; OpenSearch con analyzer en español, facets, autocomplete y sinónimos ("maravilla" = "girasol")
- CDN para imágenes con redimensionamiento bajo demanda

### UX/UI mobile-first y búsqueda

- Diseñar primero para **320–390 px**: resultados en tarjetas, CTA fijo al bottom, filtros en bottom-sheet y tipografía legible sin zoom.
- Paleta monocromática con **un solo acento amarillo** reservado a estados activos, mejor precio, avisos clave y acción principal de compra. Nada de gradientes infantiles ni rotaciones decorativas.
- Transiciones cortas (150–200 ms), estados de carga skeleton y respuestas inmediatas al filtrar.
- La página de resultados permite ordenar por **precio, ahorro y precio unitario** (ya implementado), y filtrar por **categoría, cadena y despacho gratis alcanzado** (ya implementado). La visión de producción agrega disponibilidad, distancia, tiempo de despacho, ofertas, stock y tiempo máximo de entrega. Ver [§11](#11-filtros-y-orden-avanzado).

---

## Entregables y roadmap

> ℹ️ **Dos numeraciones distintas:** esta tabla (fases **0–5**) es el **roadmap de producto en producción**. Las entregas **ya ejecutadas en este repositorio** se numeran **1–10** y se resumen en [§14](#14-entrega-final-y-checklist). No son la misma secuencia.

| Fase | Entregable | Criterio de aceptación |
|---|---|---|
| **0 · Prototipo local** (hecho) | Web UP con logo, 30 productos, comparador por producto, deep links SKU/GTIN, refresco, carritos, checkout y comprobante split; toast no persistente | Corre en `localhost:3100` sin dependencias; 30 productos · 10 tiendas · 6 cadenas en el feed (5 en la UI); verificación 200/404 funcional |
| **1 · Datos y confianza** | Conectores autorizados, tabla `sku_mapping` + deep linker, `GET /api/verify-link`, frescura 15–30 min | ≥95% de ofertas con URL canónica y SKU válidos; re-indexación automática ante 404; TTL configurado |
| **2 · Catálogo completo** | 50k–100k SKU por cadena, normalización GTIN, OpenSearch, autocomplete | Búsqueda <200 ms p95; cobertura de las 9 categorías; facetas por cadena/comuna/unidad |
| **3 · UX mobile-first** | Web app responsive + diseño industrial-editorial, bottom-sheet de filtros, PWA | Lighthouse Performance ≥90 en móvil; flujo comparar→carrito→pago sin recargas |
| **4 · Checkout y logística** | PSP con split 99/1, emisión de boletas por cadena, factura de fee UP, orquestador de entregas | Un cargo al cliente, dispersión automática, boleta del supermercado + comprobante de fee; reconciliación diaria |
| **5 · Piloto y escalamiento** | Observabilidad, rate limiting por usuario, SLA y compliance SII/Ley 21.713 | Métricas de frescura y enlaces rotos; auditoría de vendedores; zero-downtime deploy |

> La fase 0 ya está implementada en este repositorio. Las fases 1–5 son el roadmap de producción: requieren convenios con las cadenas y no se ejecutan en este prototipo de demostración.

---

## 1. Cómo abrirlo

### Opción A — Demo estática en GitHub Pages (sin servidor)
Visitar **https://moonlighpoio.github.io/UP.app/**. Usa `data/demo.js`, no llama a `/api/*` y los badges muestran `Demo · sin verificación`. Inter y las fotos se sirven como activos locales, sin depender de CDNs.

> ℹ️ **Nota:** al usar módulos ES nativos, abrir `index.html` con doble clic (`file://`) ya no funciona en Chrome/Firefox por las restricciones CORS del navegador. Para probar en local usa la Opción B.

### Opción B — Con servidor local (recomendada)
```bash
npm start
```
Abrir **http://localhost:3100**. El servidor escucha en el puerto `3100` por defecto; puedes cambiarlo con `PORT=4000 npm start`. La cabecera muestra el indicador de sincronización y el botón **ACTUALIZAR PRECIOS**. En macOS también puedes usar `start.command` (doble clic), que equivale a `npm start`.

Comprobar los endpoints:
```bash
curl 'http://localhost:3100/api/prices?q=leche'
curl 'http://localhost:3100/api/health'
curl 'http://localhost:3100/api/feed-status'
curl 'http://localhost:3100/api/verify-link?url=https%3A%2F%2Fwww.jumbo.cl%2Fbusqueda%3Fft%3D391'
```

Respuesta esperada de `/api/prices`: `30 productos · 10 tiendas · 6 cadenas` en modo demo.

---

## 2. Estructura

```
UP.app/
├── index.html                   # Solo marcado UI; estilos en styles.css
├── styles.css                   # Tokens de diseño y estilos propios, cargados por index.html
├── src/
│   ├── package.json             # {"type":"module"}: ESM en src/, CJS en server.js
│   ├── tailwind-config.js       # Config del CDN (script clásico)
│   ├── main.js                  # Entrada: cablea módulos y eventos
│   ├── config.js                # Cadenas, umbrales, fee y detección de modo demo
│   ├── state.js                 # Estado central: catálogo, filtros, carrito, verificación
│   ├── catalog.js               # Normalización, estadísticas y precio unitario
│   ├── api.js                   # /api/prices y refreshPrices; modo estático
│   ├── links.js                 # CHAIN_SEARCH, offerLink, verifyLink
│   ├── cart.js                  # Carrito: resuelve productos y delega en money.js
│   ├── money.js                 # Matemática de dinero pura (fee, payout, totales, CLP)
│   ├── filters.js               # Filtros por cadena/despacho y orden (incluye precio unitario)
│   ├── a11y.js                  # Foco, diálogos con aria-modal y trampa de Tab
│   ├── compare.js               # Modal comparador con precio por unidad por cadena
│   ├── checkout.js              # Checkout simulado y split 99%/1%
│   ├── ui.js                    # Toasts, render y paneles
│   └── utils.js                 # Helpers puros de UI
├── server.js                    # Servidor Node sin dependencias + /api/prices + /api/verify-link
├── package.json                 # Scripts start / test / lint / format; devDependencies ESLint + Prettier
├── package-lock.json            # Lockfile para npm ci reproducible en CI
├── eslint.config.js             # ESLint 9 flat config, sin plugins externos
├── .prettierrc.json             # Reglas de formato (100 columnas, comillas simples)
├── .github/workflows/ci.yml     # CI: npm ci + lint + format:check + test
├── .gitignore                   # Ignora dependencias, entorno y datos reales opcionales
├── .nojekyll                    # Evita el procesamiento Jekyll en GitHub Pages
├── LICENSE                      # Todos los derechos reservados
├── start.command                # Lanzador macOS equivalente a npm start
├── assets/
│   ├── up-logo.jpeg             # Referencia visual del logotipo
│   └── products/                # 9 ilustraciones SVG propias (una por categoría)
├── data/
│   ├── catalog.sqlite           # FUENTE DE VERDAD (Fase 2): products/offers/match_queue/url_queue
│   ├── catalog.json             # Export versionado, derivado de SQLite (schemaVersion 1.1.0)
│   ├── demo.js                  # Artefacto derivado para Pages; no editar a mano
│   ├── live-prices.example.json # Plantilla del contrato offers[] (Fase 9)
│   └── live-prices.json         # (opcional, ignorado por git) activa el modo EN VIVO
├── db/
│   ├── migrations/001_init.sql  # Esquema reproducible + índices gtin / chain+sku / product_url
│   ├── migrations/005_price_source_attribution.sql # Fuente y atribución (Fase 6)
│   └── legacy/demo-2026-11-23.json # Instantánea congelada de los 30 productos originales
├── lib/
│   ├── feed.js                  # Normalización, TTL y circuit breakers (CJS, sin deps)
│   ├── link-policy.js           # robots, ritmo, ETag y backoff con jitter
│   └── pricto.js                # Adapter de precios reales; sandbox prohibida (Fase 6)
├── scripts/
│   ├── catalog-db.js            # Migraciones, semilla, validación y export (node:sqlite)
│   ├── build-catalog.js         # Reconstruye la BD y los artefactos
│   ├── export-catalog.js        # Regenera catalog.json + demo.js desde la BD
│   ├── migrate-catalog.js       # Aplica migraciones pendientes sin reconstruir la historia
│   ├── sync.js                  # Ingesta verificada desde Pricto + regeneración (Fase 6)
│   ├── validate-catalog.js      # Valida esquema, EAN-13, estados y artefactos
│   └── check-contrast.js        # Auditoría WCAG 2.1 sin dependencias (Fase 1)
├── test/
│   ├── money.test.js            # Dinero puro, redondeo y formato CLP
│   ├── links.test.js            # Canónica, SKU/GTIN y nunca por nombre
│   ├── a11y.test.js             # Marcado accesible, CSS de foco y reduced-motion
│   ├── catalog.test.js          # Heurística de unidades y precio unitario
│   ├── filters.test.js          # Cadena, despacho gratis, precios y orden
│   ├── feed.test.js             # Contrato offers[], TTL, circuit breakers y 403/429
│   ├── catalog-db.test.js       # SQLite: esquema, EAN-13, precios, estados y export
│   ├── pricto.test.js           # Adapter: validación estricta, pausa, reintentos y ETag
│   ├── sync.test.js             # CLI: sin key, dry-run, fail-closed y escritura verificada
│   ├── server.test.js           # /api/*, SSRF, caché, HEAD→GET, saltos, rate limit y headers
│   ├── security.test.js         # Saneamiento de URLs y escape HTML
│   └── package.json             # {"type":"module"} para los tests ESM
└── README.md
```

> No quedan archivos legacy ni JS de aplicación inline en `index.html`; `app.js` y la versión anterior de `styles.css` ya no existen.

---

## 3. Cómo conectar supermercados reales

El prototipo ya tiene el **adaptador** listo. Hay tres caminos:

### 3.1 API oficial / convenio (recomendado)
```bash
UP_RETAILER_API=https://api.tucadena.cl/v1/precios npm start
```
El servidor llama `https://api.tucadena.cl/v1/precios?q=<búsqueda>` con `Accept: application/json` y un **User-Agent identificable** (`UP-Prototype/1.0`). No hay evasión de antibots, rotación de IPs ni falsos headers de navegador: si el proveedor responde `403/429`, se pausa y se renegocia el acceso.

Variables opcionales (sin dependencias nuevas):

| Variable | Default | Uso |
|---|---|---|
| `UP_RETAILER_API` | — | URL del feed autorizado. Tiene la prioridad más alta. |
| `UP_FEED_TTL_MS` | `900000` (15 min) | Caché en memoria por fuente. Dentro de la ventana **no se llama al upstream**. |
| `UP_FEED_BREAKER_THRESHOLD` | `3` | Fallos `403/429` antes de abrir el circuit breaker. |
| `UP_FEED_BREAKER_COOLDOWN_MS` | `60000` | Pausa base; un `Retry-After` del upstream la reemplaza (tope 5 min). |

### 3.2 Archivo de precios reales
```bash
cp data/live-prices.example.json data/live-prices.json
```
Editarlo con precios reales (obtenidos con autorización) y recargar. El badge pasará a `EN VIVO`. El archivo está ignorado por git para no versionar datos de terceros.

### 3.2.1 Contrato del feed (Fase 9)

Cada oferta lleva **identificador + URL canónica opcional + precio + timestamp**. El normalizador (`lib/feed.js`) genera los campos `prices`/`skus` que ya consume el front:

```json
{
  "meta": { "feedVersion": "2026-11-24", "generatedAt": "2026-11-24T10:30:00-03:00" },
  "products": [
    {
      "id": "coca-original-15l",
      "name": "Bebida Coca-Cola Original",
      "detail": "Botella desechable 1,5 L",
      "category": "Bebidas y Licores",
      "offers": [
        {
          "chainId": "jumbo",
          "price": 2290,
          "capturedAt": "2026-11-24T10:25:00-03:00",
          "sku": "391",
          "gtin": "7801610001622",
          "url": "https://www.jumbo.cl/bebida-coca-cola-15-l-botella-desechable/p",
          "exact": true
        }
      ]
    }
  ]
}
```

Reglas de aceptación:

- `price`: número CLP finito y positivo; un decimal se redondea y se avisa en `meta.integration.report.warnings`.
- `capturedAt`: ISO 8601. Sin timestamp se usa `meta.generatedAt` y el feed se marca **`stale: true`**: nunca se presenta como fresco.
- `sku`/`gtin`: solo `[A-Za-z0-9._-]` (máx. 40). Si no hay identificador, `exact: false` y la UI muestra *Sin SKU mapeado*; **jamás se busca por nombre**.
- `url`: se valida contra la whitelist de dominios. Si falla, se descarta y se cae al fallback exacto por SKU/GTIN.
- Cadena desconocida u oferta sin precio válido: se rechaza y se reporta. Si no queda ninguna oferta válida, el feed **no se publica como EN VIVO**.
- Se acepta también el formato legado (`prices` + `skus`) para no romper feeds ya generados.
- Límites: 5.000 productos y 20 ofertas por producto.

`GET /api/prices` expone en `meta`: `mode`, `source`, `generatedAt`, `capturedAt`, `ageSeconds`, `stale`, `feedVersion`, `dataPolicy` e `integration` (warnings, report de normalización, caché y breakers). `GET /api/feed-status` expone ese último bloque sin cargar el catálogo.

### 3.3 Integración futura en producción

| Capa | Prototipo | Producción |
|---|---|---|
| Ingesta | `data/demo.js` (30 productos) | Conectores por cadena (API/feed) + normalización GTIN |
| Precios | Array en memoria + variación por local | Price store + historial + TTL 15–30 min |
| Búsqueda | Filtro JS instantáneo | OpenSearch / Algolia |
| Pagos | Modal simulado con comprobante split | PSP con split 99/1 (Mercado Pago 1:N / Webpay Mall) + DTE |
| Logística | Texto fijo por cadena | Order orchestrator + couriers + sustituciones |
| Verificación de enlaces | `GET /api/verify-link` bajo demanda + botón Refrescar | Link resolver + monitor de disponibilidad + alertas |

### 3.4 Deep linking y verificación del precio

El conector de datos debe entregar, **además del precio**, el SKU/GTIN, un `capturedAt` y la URL canónica precisa de la ficha. En el contrato actual se representa así (el normalizador genera `prices`/`skus` para el front):

```json
"offers": [
  {
    "chainId": "lider",
    "price": 2190,
    "capturedAt": "2026-11-24T10:25:00-03:00",
    "sku": "391",
    "gtin": "7801610001622",
    "url": null,
    "exact": true
  },
  {
    "chainId": "jumbo",
    "price": 2290,
    "capturedAt": "2026-11-24T10:25:00-03:00",
    "sku": "391",
    "gtin": "7801610001622",
    "url": "https://www.jumbo.cl/bebida-coca-cola-15-l-botella-desechable/p",
    "exact": true
  }
]
```

> El formato legado (`prices` + `skus` con `verifiedAt`) sigue aceptándose, pero los feeds nuevos deben usar `offers[]` (ver §3.2.1).

- Si hay `url`, se usa la **ficha canónica** (`VER EN TIENDA ↗`) y se verifica.
- Si no hay `url` pero hay `sku`/`gtin`, se genera una **búsqueda exacta** con el patrón de la cadena, p. ej. `https://www.jumbo.cl/busca?ft=391`. La UI la rotula **“Búsqueda SKU exacta”** y muestra el identificador usado. **Está prohibido buscar por nombre.**
- Si no hay ningún identificador, aparece **“Sin SKU mapeado”** y se encola para re-indexación.
- En el prototipo, el botón **Verificar** de cada fila (y el refresco global) llama a `GET /api/verify-link?url=...`. El servidor:
  1. valida que el dominio esté en una lista blanca de supermercados (evita SSRF);
  2. usa `redirect: 'manual'` y valida **cada salto** contra la whitelist (máx. 5) **antes de contactarlo**; una URL relativa se resuelve contra el salto actual;
  3. hace `HEAD` con un timeout único de 8 s y reintenta con `GET` si responde 403/405/501; si el `GET` confirma **403/429**, pausa la cadena con circuit breaker y devuelve `{ ok: false, paused: true, chain, status, error, checkedAt }` en vez de declarar un enlace roto;
  4. guarda el resultado en caché por 5 minutos;
  5. limita a **10 verificaciones/minuto por IP** (HTTP 429 + `Retry-After` y cuerpo `{ ok: false, paused: true }`);
  6. devuelve `{ ok, status, finalUrl, hops, checkedAt, cached }` en el caso normal.
- Si la URL canónica responde **404** u otro estado no OK, la fila se marca, aparece una alerta global, el texto pasa a **“Precio no confirmado”** y el botón *Agregar* se deshabilita. Un **403/429** confirmado no entra en esa categoría: es una pausa que se reanuda tras el enfriamiento o el `Retry-After`. Las búsquedas SKU exactas tampoco se marcan como rotas por respuestas antibot.

---

## 4. ¿Por qué no hay conexión real ya?

Verificado el 23-11-2026:

| Cadena | Resultado |
|---|---|
| **Jumbo** | Fichas y `busqueda?ft=` responden 200, pero su `robots.txt` deshabilita rutas de búsqueda amplias. No se copia contenido de sus fichas; solo se conservan URLs canónicas como referencia de *deep link*. |
| **Santa Isabel** | Mismo motor VTEX: `busqueda?ft=` responde 200. Sin convenio no se usa para precios automáticos. |
| **Lider** | `robots.txt` deshabilita `/search*`, `/catalogo/product*` y `/supermercado/product*`; redirige en bucle a clientes no-browser (fila 302 a queue-it). |
| **Tottus** | Error TLS 526 desde este entorno. Su `robots.txt` permite búsqueda pero bloquea checkout/cuenta. |
| **Unimarc** | Responde **HTTP 403** y no publica `robots.txt` accesible. |
| **Coope** | No responde desde este entorno (000). |

**Conclusión:** no existe una API pública de precios y el scraping automático de esas rutas sería frágil y contractualmente riesgoso. Por eso el prototipo **no hace scraping oculto**: deja el adaptador listo y usa datos referenciales hasta que exista un convenio, feed de afiliado o archivo autorizado.

> Los precios de `data/demo.js` son **ilustrativos y referenciales**, generados para la demo. **No son una oferta comercial ni representan acuerdo con las cadenas.** Los nombres y SKU/GTIN son datos de referencia para el comparador; las marcas pertenecen a sus titulares.

---

## 5. Notas legales (Chile)

- **Modelo tributario del prototipo (vigente):** **marketplace con split payment**. UP actúa como intermediario, no como vendedor de los productos. Cada supermercado emite la boleta electrónica por sus productos y UP emite una **liquidación-factura / factura por el servicio de intermediación** (fee del 1% **retenido del subtotal**, no cobrado adicionalmente). Referencia: art. 73 Reglamento LIVS; Res. Ex. SII N°38/2026 usa códigos F29 817/818 desde julio 2026.
- **Split payment:** la pasarela debe dispersar automáticamente a las cuentas de los supermercados. No se recomienda recibir el 100% en UP y pagar después: eso se acerca al modelo de reventa/*merchant of record* y traslada a UP la responsabilidad de venta, IVA y garantía. El despacho se paga íntegro a logística.
- **Ley 21.713 / Circular SII 38/2025:** si actúas como plataforma de intermediación, debes exigir inicio de actividades y verificar cumplimiento tributario de los vendedores (al inicio y semestralmente).
- **Sin wallet:** no retengas fondos de usuarios; eso puede activar obligaciones de medios de pago (Ley 21.713) y eventualmente Ley Fintech 21.521. Liquida vía PSP.
- **Consumidor:** Ley 19.496 + Ley 21.398 (información previa, retracto, garantía). Publicidad debe ir etiquetada.
- **Datos:** Ley 19.628 hoy; Ley 21.719 con vigencia postergada al 15-10-2027 (boletín 18.623-07, pendiente de publicación en Diario Oficial al cierre de este documento).

Esto no es asesoría legal ni tributaria.

---

## 6. Sistema visual · Nothing — Machines Meet Culture

> ℹ️ Esta sección documenta el **diseño original** previo al rediseño. El sistema visual vigente (tema claro, Inter y tokens actuales) está en [§14.3](#143-decisiones-congeladas).

Galería + manual de ingeniería: fría, precisa y monocromática. El amarillo `#ffc700` está reservado a **estados activos, mejor precio, avisos clave y acción principal de compra**; nunca decora.

### Tokens exactos (`:root` en `styles.css`)

```css
:root {
  --black: #000000;                    /* opening */
  --charcoal: #181818;                 /* capítulos */
  --near: #040404;                     /* cierre */
  --chrome: rgba(89, 90, 90, 0.6);     /* nav y dock, blur(45px) */
  --panel: rgba(60, 60, 60, 0.6);      /* tarjetas y paneles */
  --white: #ffffff;
  --body: #d8d9d9;
  --mute: #9b9d9d;
  --line: #595a5a;                     /* bordes 0.5px */
  --yellow: #ffc700;                   /* único acento */
  --radius-card: 8px;                  /* tarjetas / paneles / modales */
  --radius-control: 6px;               /* inputs, selects, icon buttons */
  --radius-action: 4px;                /* botones de acción */
  --font-serif: "Libre Caslon Text", Georgia, serif;
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, monospace;
  --font-dot: "DotGothic16", "IBM Plex Mono", monospace;
}
```

- **Campo de puntos:** 1px cada 115px al 30% de opacidad (`radial-gradient`), solo en opening y cierre.
- **Vidrio:** `backdrop-filter: blur(45px)` en nav flotante, dock inferior, panel de filtros y modales.
- **Bordes:** `0.5px solid #595a5a` (o su variante translúcida). No existen radios `999px`.
- **Tipografía:** `Libre Caslon Text` en titulares, `Inter` en cuerpo, `IBM Plex Mono` en controles/etiquetas/precios y `DotGothic16` en la marca UP, nombres destacados y números de sección. Fuentes cargadas desde Google Fonts con *fallback* local, sin activos propietarios NType82/Geist/Ndot.
- **Formato de dinero:** CLP con `es-CL`, p. ej. `$1.890`.

### Estructura de la página

| Bloque | Tratamiento |
|---|---|
| **Opening** | Fondo `#000`, campo de puntos y un único objeto-interfaz centrado arriba: métrica de ahorro, buscador y chips populares. Navegación flotante de cromo helado con el logo UP. |
| **Dock inferior** | Barra fija de 56px, mismo vidrio, nombre `UP · PRICE ENGINE` en DotGothic16 y accesos `Overview / Specs / Carrito`. |
| **01 · Overview** | Barra de estado con badge de Demo/EN VIVO, indicador de sincronía, **Refrescar precios** y nota de datos. Filtros a la izquierda, resultados a la derecha, con comparador embebido por tarjeta. |
| **Capítulo 01 · La promesa** | Lienzo `#181818` tras 144px de espacio. Titular serif centrado y medio cinematográfico 16:9 con acción ligera blanca. |
| **Capítulo 02 · Mecánica** | Grilla de 12 columnas con tres bloques escalonados, números `(01)…` en DotGothic16 amarillo y puntos/líneas guía sobre las imágenes. Luego capítulos insertos de dos columnas sobre carritos y pago. |
| **Capítulo 03 · Cobertura** | Interludio 16:9, grilla de las 6 cadenas con umbrales de despacho e ilustraciones SVG propias de material con títulos serif. |
| **Capítulo 04 · Detalles** | Columna central con acordeón mono de 576px; solo un panel abierto a la vez. |
| **Cierre** | Near black `#040404`, familia de productos, botón señal amarillo de 48px y footer-instrumento con enlaces DotGothic16 y controles de 48px. |

El logo `assets/up-logo.jpeg` se invierte y se mezcla con `screen` dentro de la barra cromo para que el fondo claro del JPEG desaparezca sobre el vidrio oscuro.

> Esta sección documenta el diseño original. En el catálogo actual se restauraron las **fotos referenciales por producto** (captura del 23-11-2026); los SVG propios por categoría quedaron como respaldo si falta una foto. Para una versión final se recomienda fotografía propia con iluminación rim-lit y escala humana real.

---

## 7. Avisos, imágenes y catálogo

### Avisos descartables
Los avisos de "MODO DEMO", la nota del footer y la nota legal del checkout tienen una **✕** que los oculta. La preferencia queda guardada en `localStorage` (`up.hiddenNotices`) y **“Mostrar avisos”** en el footer los restaura. La explicación de datos reales vive en el botón **ⓘ** del comparador y en **⟳ Refrescar precios**, sin popups persistentes.

### Catálogo de 30 productos

| Categoría | Productos |
|---|---|
| Bebidas y Licores | Coca-Cola Original 1,5 L · Coca-Cola Zero 1,5 L · Agua Benedictino Sin Gas 6,5 L |
| Almacén / Despensa | Arroz Banquete 1 kg · Aceite de Maravilla Chef 1 L · Café Gold Premier Forte 230 g · Azúcar Iansa 1 kg · Spaghetti Talliani N°5 400 g · Atún Lomitos en Agua 91 g |
| Lácteos y Frescos | Leche Colun Entera 1 L · Huevos Cintazul 12 un. · Mantequilla Colun 250 g · Leche Surlat Descremada Sin Lactosa 1 L · Yogurt Griego Danone Oikos 150 g |
| Carnes | Pechuga Deshuesada de Pollo 850 g · Carne Molida Vacuno 10% 500 g |
| Frutas y Verduras | Palta Hass 2 un. · Limón Malla 1 kg · Tomate Larga Vida Granel · Papa Malla 2 kg · Zanahoria Bolsa 1 kg · Manzana Fuji Granel |
| Aseo y Limpieza | Toalla de Papel Nova 26 m 2 un. · Papel Higiénico Elite 18 rollos · Bolsas de Basura Virutex 10 un. · Limpiador Crema Cif 500 ml |
| Cuidado Personal | Sérum Dove Derma Care Anti-Caída 50 ml |
| Mascotas | Alimento Perro Adulto Dog Chow 8 kg |
| Congelados | Choclo Tierno La Crianza 400 g |

### Imágenes, textos y origen de los datos

Los 30 productos incluyen `image` e `description`. Las **fotos referenciales** se restauraron en `assets/products/` desde la captura original del 23-11-2026; las descripciones siguen siendo texto neutral creado por UP.

| Dato | Origen / tratamiento |
|---|---|
| Nombres y presentaciones | Datos de referencia del prototipo. Las marcas mencionadas pertenecen a sus titulares. |
| Precios | Ilustrativos, generados para la demo. No son oferta comercial. |
| Imágenes | **Fotos referenciales por producto** en `assets/products/*.webp` (30 archivos), restauradas desde la captura original y redimensionadas a 240×240. Los `*.svg` por categoría se conservan como *fallback*. |
| Descripciones | **Texto neutral creado por UP**, sin copiar fichas de supermercados. |
| `sku` / `gtin` / URL canónica | Referencias de *deep link*; no se copia el contenido de las páginas destino. |
| `source` (cadena/fecha de captura) | No se reincorporó al dato: la procedencia de la imagen se documenta aquí, con fecha 23-11-2026. |
| Paleta, íconos y SVG | Creados para este prototipo bajo el sistema visual negro/amarillo `#ffc700`. |

> ⚠️ **Aviso legal:** este proyecto **no constituye asesoría legal**. El uso de marcas, URLs canónicas, precios referenciales y la publicación de la demo debe ser revisado por un abogado antes de cualquier uso comercial o acuerdo con las cadenas. Ver `LICENSE` (todos los derechos reservados).

### Mejoras funcionales del prototipo
- Búsqueda instantánea por nombre, detalle, categoría y descripción.
- Comparador modal por producto con **todas las cadenas ordenadas por precio ascendente** y `AGREGAR AL CARRITO` por fila.
- Refresco global y por comparador: vuelve a consultar el feed, revalida enlaces y actualiza precios del carrito.
- Cada tarjeta muestra imagen, descripción, mejor precio, rango y estado de verificación del enlace.
- Miniaturas en el carrito y barra de envío gratis con monto faltante y umbral.
- Comprobante de split payment imprimible con dispersión por franquicia y entrega coordinada.

---

## 8. Desafíos de la verificación en tiempo real

1. **URLs dinámicas y volátiles.** El slug de una ficha cambia cuando la cadena renueva su catálogo. El conector debe persistir `productId + GTIN + URL` y actualizarla, no reconstruirla a ciegas.
2. **Bloqueos y robots.** Varias cadenas deshabilitan rutas de búsqueda o responden 403 a clientes automatizados. Por eso la verificación es **bajo demanda**, con User-Agent identificable, timeout y caché; nunca se hace scraping oculto masivo.
3. **Falsos 404 y pausas.** Un 403/405 puede significar "bloqueo", no "producto inexistente": se reintenta con `GET`. Si el 403/429 se confirma, el conector se pausa (circuit breaker + `Retry-After`) y **no** se declara enlace roto; solo un 404 u otro estado no OK tras la verificación marca la fila para re-indexación.
4. **Coherencia precio ↔ ficha.** Que el enlace exista no garantiza que el precio siga siendo el mismo. En producción el precio debe venir del mismo feed que entrega la URL, con `capturedAt` y TTL corto; la verificación es una capa adicional de confianza, no un reemplazo del feed.
5. **CORS y latencia.** El navegador no puede consultar directamente jumbo.cl/lider.cl por CORS. La verificación pasa por el backend, con lista blanca de dominios para evitar SSRF.
6. **Sin búsqueda genérica.** El fallback permitido es **solo búsqueda exacta por SKU/GTIN** (`busqueda?ft=`). Si no hay identificador, se muestra “Sin SKU mapeado” y se encola para re-indexación: nunca se arma una URL con el nombre del producto.
7. **Costo y abuso.** Cachear 5 minutos, limitar dominios, validar cada redirección y aplicar rate limiting por IP (10/min en verificaciones, 60/min en precios) evita floods de peticiones. En producción se agregaría además rate limiting por usuario autenticado y métricas de enlaces rotos.
8. **Alta concurrencia con frescura de 15–30 min.** Mantener ~450.000 SKU actualizados exige detectar cambios en vez de descargar todo: conditional requests, feeds delta, workers con backpressure y particionado por cadena. El cuello de botella no es el usuario, sino el volumen de observación del catálogo.
9. **Antibots sin evasión (implementado en Fase 9).** Un 403/429 se interpreta como una señal para pausar y renegociar acceso, nunca como un obstáculo técnico a sortear. El servidor usa User-Agent identificable, circuit breakers por fuente/cadena y `Retry-After`; no hay rotación de IPs ni falsos headers de navegador.
10. **Búsqueda instantánea a escala.** Con millones de ofertas, el filtro en memoria del prototipo no sirve. Se requiere OpenSearch/Algolia con analyzer en español, facetas y autocomplete, más Redis para consultas calientes.

---

## 10. Seguridad y robustez del servidor

| Medida | Implementación | Detalle |
|---|---|---|
| **SSRF** | Whitelist de dominios + `redirect: 'manual'` | Se valida cada salto (máx. 5) **antes** de hacer la petición; se rechazan IPs internas, `file://`, `jumbo.cl.evil.com` y saltos relativos hostiles. |
| **Timeout único** | `NETWORK_TIMEOUT_MS = 8000` | Mismo `AbortController` para `HEAD`, `GET` y el feed externo; evita peticiones colgadas. |
| **Rate limiting** | Por IP de socket | 10 verificaciones y 60 consultas de precios por minuto. Excederlo responde `429` con `Retry-After`. No se confía en `X-Forwarded-For` (spoofable). |
| **Headers de seguridad** | En **todas** las respuestas | `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` y CSP. Se eliminó `Access-Control-Allow-Origin: *`: el consumo es mismo origen. |
| **Saneamiento DOM** | `esc`, `safeHttpUrl`, `safeAssetUrl` | Todo texto se escapa antes de `innerHTML`; los `href` solo aceptan `http/https`; las imágenes solo rutas `assets/...` o `http(s)`. Los SKU se codifican con `encodeURIComponent`. |
| **Feeds autorizados** | `lib/feed.js` + `meta.integration` | Solo `offers[]` con precio + timestamp + SKU/GTIN; URL canónica validada contra la whitelist. TTL de 15 min, circuit breakers y `Retry-After`: un 403/429 pausa el conector, nunca marca un enlace roto ni se evade. Los feeds vencidos se sirven con `stale: true`. |

El CSP del servidor local usa `script-src 'self'` y no depende de CDNs de estilos ni de fuentes. Inter se sirve desde `assets/fonts/inter-latin.woff2` con `font-display: swap` y es la única familia visible; el rediseño eliminó Tailwind, `Libre Caslon Text`, `IBM Plex Mono` y `DotGothic16`. Verificado con Chrome headless: 30 tarjetas claras, 5 filas comparadoras, tipografía Inter y precios con `tabular-nums`.

> ⚠️ **Alcance:** estos headers los envía **`node server.js` / `npm start`**. GitHub Pages es hosting estático y no permite cabeceras personalizadas en este repo, así que la demo pública no los recibe; por eso el front-end mantiene su propio saneamiento y no depende de `/api/*` en Pages.

La suite completa tiene **133 tests** (115 hasta Fase 5 + 3 de TTL por fuente y atribución + 10 del adapter Pricto + 5 de la CLI `sync`). La cobertura de esta sección incluye salto hostil no contactado, límite de redirecciones, 3xx sin `Location`, `429` real por HTTP, buckets independientes y presencia de headers.

---

## 9. Calidad y CI

Dos **devDependencies** (justificadas): `eslint@9` detecta errores y variables sin uso, y `prettier@3` mantiene un formato único. `node:test` y `node:assert` son nativos, por eso los tests no agregan paquetes.

```bash
npm ci             # instala exactamente lo del lockfile (equivale a lo que hace CI)
npm run lint       # node --check + ESLint (sintaxis + reglas)
npm run format:check  # verifica formato sin modificar archivos
npm test           # 133 tests: dinero, deep links, servidor, seguridad, filtros, a11y, feeds, catálogo, política de enlaces, colas, Pricto y sync
npm run format     # aplica Prettier a lib/, src/, test/ y eslint.config.js
```

El workflow `.github/workflows/ci.yml` corre en **cada push y pull request** con Node 24 LTS: `npm ci` → `npm run lint` → `npm run format:check` → `npx prettier --check styles.css` → `npm run check-contrast` → `npm run validate-catalog` → `npm run check-freshness` → `npm test`. El badge de CI está arriba de este README; el badge de Demo consulta la URL pública.

> ℹ️ Se mantiene **ESLint 9** por la decisión aprobada. npm avisa que la rama 9 está deprecated (latest: 10.x); con Node 24 LTS no hay bloqueo. La actualización a 10 queda como decisión futura y no afecta al prototipo ni a la CI.

### Despliegue de la demo (GitHub Pages)

El sitio **ya está publicado** en https://moonlighpoio.github.io/UP.app/ desde el repo público `Moonlighpoio/UP.app`. La fuente de deployment es la rama, no un workflow de Pages; no cambiarla evita interrumpir la demo:

1. En el repo: **Settings → Pages**.
2. En *Build and deployment*: **Source = Deploy from a branch**.
3. **Branch = `main`**, carpeta **`/ (root)`** → **Save**.
4. El archivo `.nojekyll` en la raíz evita que Jekyll ignore carpetas como `src/`.
5. Cada push a `main` dispara un rebuild automático (1–2 min). Para comprobarlo:

```bash
curl -sS -o /dev/null -w '%{http_code}\n' -L https://moonlighpoio.github.io/UP.app/
curl -sS -o /dev/null -w '%{http_code}\n' https://moonlighpoio.github.io/UP.app/src/main.js
gh api repos/Moonlighpoio/UP.app/actions/workflows/ci.yml/runs --jq '.workflow_runs[0] | {status, conclusion, head_sha}'
```

> La API de builds de Pages puede mostrar metadata desfasada justo después de un push. Si el `status`/`commit` parece viejo, valida el **contenido servido** (por ejemplo, que `index.html` apunte a `src/main.js`) en vez de fiarte solo de la API.

En Pages el front-end detecta el host `github.io` y activa el **modo demo estático**: no existen `/api/*`, así que usa `data/demo.js` y no marca enlaces como rotos. El servidor Node (`npm start`, puerto `3100`) es la única forma de ejercitar `/api/prices`, `/api/health`, `/api/verify-link` y `/api/feed-status` en local. Fase 9 es servidor-only: el front-end y la demo pública no cambiaron.

---

## 11. Filtros y orden avanzado

La lógica vive en `src/filters.js`; la UI solo renderiza el resultado y cablea los controles. Todo se aplica al instante, sin recargas ni dependencias nuevas.

| Control | Semántica |
|---|---|
| Popover **Cadena** | `selectedChain` deja pasar solo productos con precio en esa cadena. La tarjeta muestra `PRECIO EN …` en vez de `DESDE`. |
| Popover **Precio** | `minPrice`/`maxPrice` sobre el precio visible. Los límites se redondean a centena y se comparten con el bottom-sheet. |
| **Solo ofertas** | `offersOnly` usa `product.promos` de la cadena visible (o de cualquier cadena si no hay una elegida). |
| **Despacho gratis** | `freeShippingOnly` usa las cadenas cuyo carrito ya superó su umbral. Si ninguna califica, muestra el toast y no se activa; si el carrito baja del umbral, `syncFreeShippingFilter()` lo apaga solo. |
| Popover **Plazo** | `maxDelivery` compara con `deliveryHours` de `src/config.js`, una **estimación de demostración**, no un tiempo real publicado por las cadenas. |
| Popover **Precio verificado** | `availability` distingue precios con URL canónica de ficha (`CONFIRMADO`) de precios solo referenciales (`REFERENCIAL`). |
| `option value="unit-asc"` | Ordena por **precio unitario** calculado sobre el precio visible (el de la cadena elegida o el mejor). |
| Chips + **Limpiar todo** | Cada chip llama a `clearFilter(key)`; `resetAllFilters()` restaura categoría, búsqueda, cadena, precio, ofertas, despacho, plazo, disponibilidad y orden. |
| URL | `cat`, `chain`, `sort`, `q`, `min`, `max`, `offers`, `shipping`, `delivery`, `availability`. Se sincroniza con `replaceState` y se restaura con `popstate`. |

**Heurística de precio unitario** (`unitInfo` en `src/catalog.js`): se extrae la primera cantidad con unidad reconocida del texto del detalle, con prioridad `kg > g > L > ml > m > un`. Gramos y mililitros se expresan **por 100** (`/100 g`, `/100 ml`); kilos, litros, metros y unidades se expresan por 1 (`/kg`, `/L`, `/m`, `/un`). Formatos como `Bidón 6,5 L`, `Bolsa 500 g` o `18 rollos · 50 m c/u` se normalizan; si no hay unidad reconocida, la tarjeta simplemente no muestra línea unitaria y el orden la deja al final.

> ℹ️ En el feed de demo los 30 productos tienen precio en las 5 cadenas visibles: filtrar por cadena no reduce el conteo, pero **sí cambia el precio y la cadena mostrados**. Los tests de `test/filters.test.js` cubren el caso general con un fixture donde sí hay productos sin precio en la cadena elegida.

Verificación headless del rediseño: 30 tarjetas claras, 10 categorías, 5 cadenas, contadores facetados y 3 chips activos con la URL `?cat=Bebidas%20y%20Licores&chain=jumbo&offers=1&sort=price-asc`. El roundtrip de `syncUrlFilters()` → `applyUrlFilters()` restaura categoría, cadena, ofertas y plazo incluso con hash. Sin errores JS.

---

## 12. Accesibilidad y rendimiento

Nuevo módulo `src/a11y.js`, **sin dependencias**: centraliza el foco de los tres diálogos y la trampa de `Tab`. `Escape` sigue cerrando y devuelve el foco al elemento que abrió el diálogo.

| Mejora | Implementación |
|---|---|
| **Saltar al catálogo** | Enlace `.skip-link` oculto hasta recibir foco (`top: -100px → 8px`). |
| **Tarjetas por teclado** | El botón `Comparar precios` tiene `role="button"`, `tabindex="0"` y `aria-label="Comparar …"`; `Enter` y `Espacio` abren el diálogo. La grilla usa `onclick`/`onkeydown` delegados. |
| **Diálogos** | `role="dialog"`, `aria-modal="true"` y `aria-labelledby` en comparador, carrito y comprobante. El foco entra al botón de cierre y `Tab`/`Shift+Tab` cicla dentro. |
| **Foco visible** | `body :focus-visible { outline: 2px solid var(--color-yellow) !important }`. Medido en Chrome: `rgb(255, 199, 0)` en el buscador. |
| **Estados y nombres** | `aria-pressed` en categorías y toggles, `aria-expanded`/`aria-controls` en popovers y acordeón, `aria-current="step"` en el checkout, `role="progressbar"` en despacho gratis, `aria-live` en resultados, cantidades y toast. Todos los SVG decorativos son `aria-hidden="true"`. |
| **Movimiento reducido** | `@media (prefers-reduced-motion: reduce)` anula animaciones, transiciones y scroll suave. |
| **Targets táctiles** | Botones, enlaces, filtros, controles de cantidad y tooltip ⓘ con área mínima de `44×44` px, auditados en DOM de 1440, 390 y 360 px. |
| **Contraste** | Verde `#1E8E3E` para estados y barras; texto verde usa `#137333` (`--color-success-text`) para llegar a 4.5:1 sobre blanco y sobre el fondo claro de badges. |
| **Rendimiento** | Listeners **delegados** en la grilla: 2 por render. Fotos WebP q80 a `240×240` (272 KB en total), `lazy` con `width`/`height` y `decoding="async"`. |

Verificación headless del rediseño: salto visible al enfocarse, foco inicial en `close-compare-modal` al abrir el comparador, 12 focusables con trampa de `Tab` y retorno al primero, `Escape` y click fuera cierran, acordeón con `aria-expanded` y foco amarillo. El checkout abre en `checkout-to-delivery`, recorre Resumen → Entrega → Pago → Confirmación y muestra el recibo con el fee de 1% retenido. Sin errores JS ni violaciones de CSP.

**Lighthouse móvil** (`http://localhost:3100`, Chrome headless): **Performance 93** y **Accesibilidad 100** (FCP 2.2 s, LCP 2.7 s, CLS 0.077), con 0 fallos de `color-contrast` y `label-content-name-mismatch`. En la **demo pública** (`https://moonlighpoio.github.io/UP.app/`): **Performance 99** y **Accesibilidad 100** (FCP 1.1 s, LCP 1.2 s, CLS 0), con las 30 fotos WebP y 0 recursos externos. Objetivo ≥90 / ≥95 cumplido incluso con las fotos referenciales restauradas.

Verificación del comparador con Chrome headless: las **5 filas** tienen enlace, **5/5 botones Agregar** están habilitados, 4 filas muestran *Precio referencial · búsqueda exacta por GTIN* y la ficha canónica de Jumbo muestra *Ficha 391*. Al agregar la primera fila el contador del carrito pasa a 1, sin errores JS. Captura: `up-sku-mapping.png`.

> ℹ️ Se retiró Tailwind y su CDN: el CSS propio en `styles.css` es la única fuente de estilos. Inter se sirve localmente con `font-display: swap`; `test/a11y.test.js` verifica el marcado y las reglas CSS sin agregar paquetes.

---

## 13. Integración de feeds autorizados (Fase 9)

Esta fase ocurre **solo en el servidor**: el front-end, `index.html` y la demo de Pages quedan intactos. No hay dependencias nuevas en runtime.

| Archivo | Cambio |
|---|---|
| `lib/feed.js` | CJS sin dependencias: `normalizeFeed` (`offers[]` + formato legado), `createFeedCache` (TTL), `createCircuitBreaker`, `parseRetryAfterMs` y `classifyStatus`. |
| `server.js` | Prioridad `UP_RETAILER_API` → `data/live-prices.json` → demo; metadata en `/api/prices`; nuevo `/api/feed-status`; pausa por 403/429 también en `verifyLink`; User-Agent `UP-Prototype/1.0`. |
| `data/live-prices.example.json` | Plantilla migrada al contrato `offers[]` con `price`, `capturedAt`, `sku`/`gtin` y `url` canónica opcional (ver §3.2.1). |
| `test/feed.test.js` | 24 tests de normalización, TTL, breakers, caché vencida y semántica de pausa. |

La metadata de integración expone `mode`, `source`, `ageSeconds`, `stale`, `feedVersion`, `dataPolicy` e `integration` con `warnings`, `report`, `cache` y `breakers`. Un feed sin timestamp o vencido se sirve **marcado como stale**, nunca como fresco.

Verificación local:

```bash
npm run lint && npm run format:check && npm test   # 133/133 en verde (tras Fase 6)
npm start                                          # puerto 3100
curl -sS http://localhost:3100/api/health
curl -sS 'http://localhost:3100/api/prices?q=leche' | python3 -m json.tool
curl -sS http://localhost:3100/api/feed-status | python3 -m json.tool
```

QA ejecutado:

- **Demo:** `mode: demo`, `source: data/catalog.sqlite` (antes `data/demo.js`; Fase 2), `ageSeconds: null`, `fallbackReason: "Sin feed configurado (data/live-prices.json ni UP_RETAILER_API)"`, `ttlMs: 900000`.
- **Feed local:** al copiar la plantilla a `data/live-prices.json` (luego borrado), `mode: live`, 24 ofertas válidas, 6 cadenas × 4, `stale: true` por `capturedAt` del 2026-11-23. Comportamiento correcto, no un error.
- **Upstream simulado con `429` + `Retry-After: 2`:** una sola llamada al falso API (`HIT 1 /feed?q=`), `mode: demo`, breaker `open`, `nextRetryInMs ≈ 2000` y warning `API externa pausada por HTTP 429: se reanuda tras el enfriamiento`. La segunda consulta no volvió a contactar al proveedor.

Riesgos y decisiones: la caché y los breakers viven en memoria, por lo que se reinician con el proceso (aceptado en el prototipo); `403/429` significan pausa y renegociación, nunca evasión ni enlace roto; `data/live-prices.json` sigue ignorado por git para no versionar datos de terceros.

---

## 13.1 Catálogo SQLite versionado (Fase 2)

`data/catalog.sqlite` reemplaza a `data/demo.js` como **fuente de verdad**. No se añadió ninguna dependencia: se usa `node:sqlite` (Node 24 LTS; CI actualizado desde Node 20, que ya era forzado a 24 por el runner). Pages sigue idéntico porque `data/demo.js` se regenera como artefacto compatible.

| Elemento | Definición |
|---|---|
| `products` | 30 productos con identificador canónico, `unit_*`, `promos_json` y `sort_index`. |
| `offers` | 180 filas (30 × 6 cadenas): `price` entero CLP > 0, `status`, `source_url`, `captured_at`, `price_captured_at` y `exact`. |
| `match_queue` | 153 pendientes de SKU propio verificado por cadena (150 de fallback universal + 3 PLU). |
| `url_queue` | 150 enlaces: 30 fichas canónicas de Jumbo + 30 búsquedas por cada una de las otras 4 cadenas con patrón; Coope queda sin URL inventada. |
| Índices | `idx_products_gtin`, `idx_offers_gtin`, `idx_offers_chain_sku`, `idx_offers_product_url`, `idx_url_queue_product_url`. |
| Estados | `verified`, `pending`, `unavailable`, `broken`, `stale`, `paused`. `verified` exige `sourceUrl` + `capturedAt` + `priceCapturedAt` (CHECK en SQL). |

**Fallos de datos detectados y corregidos sin inventar información:** tres productos a granel (`palta-hass-jumbo-granel`, `tomate-larga-vida-granel`, `manzana-fuji-granel-2`) tenían un código de **8 dígitos** guardado como «GTIN». No son EAN-13: ahora se almacenan como `plu`, con `gtin = NULL`, y entran a `match_queue`. Los 27 restantes sí son EAN-13 con dígito verificador validado. Ningún precio heredado tiene fuente autorizada: **las 180 ofertas quedan `pending`**, con `priceCapturedAt = NULL`. Las fichas de Jumbo conservan `sku`, `sourceUrl` y `capturedAt: 2026-11-23` del mapeo anterior; el precio de esas fichas **no** se marca verificado.

Comandos (sin red, sin scraping):

```bash
npm run build-catalog      # reconstruye la BD desde db/legacy/ y regenera artefactos
npm run export-catalog     # regenera catalog.json + demo.js desde la BD actual
npm run validate-catalog   # valida esquema, migraciones, índices, EAN-13, estados y artefactos
npm test                   # 133/133 (SQLite, procedencia/frescura, enlaces, Pricto y sync)
```

`server.js` lee la BD en `/api/prices` (`meta.source: data/catalog.sqlite`) y bloquea el acceso estático a `*.sqlite`. El front-end y el carrito/checkout no cambiaron: `src/links.js` sólo añadió `plu` como tercer fallback de búsqueda exacta, para no romper los 5/5 enlaces de esos tres productos a granel. `npm run verify-links` ya existe y se ejecutó en Fase 4 (§13.3); `npm run sync` se implementó en Fase 6 (§13.5) y su corrida real queda pendiente de la key del usuario. No se han creado stubs que simulen éxito.

---

## 13.2 Procedencia y frescura (Fase 3)

> Esta es la **Fase 3 del plan de corrección de contraste/datos**, no la Fase 3 histórica de módulos ES de la tabla de entregas. No introduce precios nuevos, no consulta cadenas y no cambia el comportamiento visible de la demo.

La migración `db/migrations/002_price_provenance.sql` separa la procedencia de la **ficha/identificador** de la procedencia del **precio**:

| Pareja | Columnas | Uso |
|---|---|---|
| Identificador | `source_url` + `captured_at` | De dónde salió el SKU/GTIN/PLU y la URL canónica. |
| Precio | `price_source_url` + `price_captured_at` | De dónde salió el monto; debe venir de un feed autorizado. |

Un registro `verified` exige **las dos parejas**. Dos triggers (`offers_verified_provenance_insert` y `offers_verified_provenance_update`) lo imprimen incluso si alguien escribe directamente en SQLite: no se puede marcar `verified` “porque sí”. Las ofertas heredadas siguen siendo las mismas **180 `pending`** con `priceSourceUrl = null` y `priceCapturedAt = null`: ningún precio referencial se vuelve verificado.

La frescura usa **TTL por fuente** (decisión de Fase 6): 15 min por defecto, alineado con `UP_FEED_TTL_MS`, y **48 h para `pricto`** porque su captura es diaria. `ttlForSource` resuelve el valor; las fuentes desconocidas caen al plazo corto. `freshnessInfo` clasifica `fresh | stale | missing | invalid | future`; `future` se trata como error de datos. `applyFreshness(db)` **sólo degrada** `verified → stale`: nunca rehabilita un precio sin evidencia nueva. `checkFreshness(db)` es de sólo lectura y falla si hay un `verified` vencido, un `pending` con precio capturado o un `stale` sin procedencia.

`validateDb` también audita la coherencia de `match_queue`: una fila por cadena no-Jumbo y una adicional por cada producto PLU en Jumbo (153 en total), sin huérfanos, duplicados ni identificadores contradictorios con la oferta y el producto. El export `data/catalog.json` incorpora `priceSourceUrl`, `priceSource` y `priceAttribution` por oferta, además de `meta.freshness` (`ttlMs`, `sourceTtlMs` y política). El objeto que consume el front-end incorpora esos campos **sólo en ofertas verificadas**, para mostrar la atribución; las 180 ofertas `pending` siguen iguales y `demo.js` mantiene sus datos originales.

Comandos (sin red):

```bash
npm run migrate-catalog   # aplica 002 a 005 a la BD ya versionada y regenera artefactos
npm run check-freshness   # 0 verified vencidos · 180 pending · TTL 15 min / 48 h pricto
npm run validate-catalog  # añade triggers, match_queue y meta.freshness a la validación
npm run build-catalog     # reconstrucción desde cero, determinista (hash estable tras 2 ejecuciones)
npm test                  # 133/133 tras Fase 6
```

Riesgos y decisiones: el archivo SQLite migrado *in situ* y el reconstruido desde `db/legacy/` tienen bytes distintos, pero exportan exactamente el mismo `catalog.json`/`demo.js` y pasan la misma validación; se prefiere la reconstrucción para reproducibilidad. La cadena piloto de Fase 4 ya fue elegida y ejecutada (§13.3); la ingesta de precios se describe en §13.5 y no se inventa una autorización de acceso ni un precio verificable.

---

## 13.3 Verificación de enlaces (Fase 4)

> Piloto elegido por el usuario: **Jumbo**. No se amplió a otra cadena. Verificar una ficha **no verifica un precio**: el precio sigue siendo referencial y las 180 ofertas siguen `pending`.

Se añadió `db/migrations/003_link_verification.sql` (`etag`, `last_modified`, `final_url`, `robots_status`, `robots_checked_at` en `url_queue`) y una política compartida en `lib/link-policy.js`, inyectable en tests. `server.js` y `scripts/verify-links.js` la usan antes de cualquier petición:

| Control | implementación |
|---|---|
| `robots.txt` | Se lee una vez por origen antes de tocar la ficha; se aplica el grupo del UA `UP-Prototype/1.0` (o `*`), regla más específica y `Crawl-delay`. `?` se trata como literal: la regla real `Disallow: *?*?` **no** bloquea las fichas `/p` sin query. |
| Ritmo | Una petición cada **1,5–2 s** por dominio, con jitter; aplica a `robots.txt`, HEAD, GET y cada salto de redirección. |
| Fallo seguro | 403/429 en robots o en la ficha → `paused` + aviso, nunca `broken`; circuit breaker con `Retry-After` y backoff con jitter. No se evita ni se reintenta agresivamente. |
| Condicionales | `If-None-Match` / `If-Modified-Since` cuando hay `etag`/`last_modified`; un `304` cuenta como enlace verificado. |
| Superficie | `npm run verify-links [-- --dry-run] [-- --limit=N] [-- --chain=id \| --all]` escribe **sólo** `url_queue`; jamás cambia `status`, `sourceUrl` ni `priceCapturedAt` de `offers`. |

Comandos ejecutados:

```bash
npm run migrate-catalog                    # aplica 001 + 002 + 003 y regenera artefactos
npm run verify-links -- --dry-run --limit=3
npm run verify-links                       # corrida real del piloto Jumbo
npm run validate-catalog && npm run check-freshness && npm test
npm run build-catalog && shasum -a 256 data/catalog.sqlite data/catalog.json data/demo.js
npm run build-catalog && shasum -a 256 data/catalog.sqlite data/catalog.json data/demo.js
```

Resultado de la corrida real: **30/30 fichas `url_queue.verified`**, `http_status = 200`, `robots_status = allowed`, `final_url` idéntico a la canónica y `robots_checked_at = 2026-11-24T22:43:25.083Z`. Jumbo no devolvió `ETag` ni `Last-Modified` en esas respuestas, por lo que esas dos columnas quedaron `NULL` (no se inventaron). **30/30 ofertas Jumbo siguen `pending` y 0 precios verificados en toda la BD.** Un primer dry-run pausó las 3 fichas por un bug de escapado de `?` en el parser de robots: se corrigió con test de regresión y la corrida definitiva quedó sin pausas, rotas ni no disponibles. CI no ejecuta esta CLI por red; Pages sigue siendo estático e idéntico.

Riesgos y decisiones: robots.txt permitía las rutas `/p` del catálogo, pero eso **no equivale a una validación legal de términos de uso**; el asistente no es asesor legal y cualquier integración comercial requiere revisión y autorización explícitas. El rebuild determinista tras 003 dio hashes estables (`catalog.sqlite` `954fad20…`, `catalog.json` `6a71ad94…`, `demo.js` `82baf5de…`). Reconstruir desde `db/legacy/` reinicia `url_queue` a `pending`: para conservar la evidencia se versiona la BD verificada y, si se reconstruye, hay que repetir la CLI con autorización. La ingesta de precios con `npm run sync` se implementó en Fase 6 (§13.5); no se ejecutó sin key real.

---

## 13.4 Ampliación de verificación (Fase 5)

> Decisión del usuario: extender la verificación a las demás cadenas. **Coope queda fuera** porque no hay patrón de búsqueda confirmado: no se inventa una URL para cubrir el hueco.

La migración `004_extend_url_queue.sql` agrega 120 filas derivadas **sólo** del `identifier_value` (GTIN/PLU) ya presente en `offers` y de los patrones vigentes en `src/links.js`. `scripts/catalog-db.js` exporta `SEARCH_BY_CHAIN` como espejo verificable de `CHAIN_SEARCH`; un test exige que coincidan y `validateDb` rechaza duplicados o URLs que no se deriven del identificador. Total: **150 enlaces** (5 cadenas × 30), con `demo.js` idéntico en bytes.

La CLI acepta `--all` y `--chain=<id>` (además de `--dry-run` y `--limit=N`, que ahora se aplica por cadena; el default sigue siendo Jumbo). Una redirección a `queue-it`/cola de espera, o a un host fuera de la whitelist, se detecta **antes** de contactar el destino y se registra como `paused`, nunca como `unavailable` ni `broken`.

Comandos ejecutados:

```bash
npm run migrate-catalog                         # aplica 004 y regenera artefactos
npm run build-catalog && shasum -a 256 ...      # dos veces, hashes estables
npm run verify-links -- --all --dry-run --limit=1
npm run verify-links -- --all                   # corrida real por cadena
npm run validate-catalog && npm run check-freshness && npm test
```

Resultado de la corrida real:

| Cadena | Enlaces | Estado en `url_queue` | HTTP | Evidencia |
|---|---:|---|---:|---|
| Jumbo | 30 | `verified` | 200 | `robots_status = allowed`, ficha canónica sin cambios. |
| Lider | 30 | `paused` | 302 | Redirección a `walmartcl.queue-it.net`; destino **no contactado**. |
| Unimarc | 30 | `paused` | 302 | `robots.txt` no utilizable; ninguna ficha contactada. |
| Santa Isabel | 30 | `broken` | 404 | El patrón `/busca?ft=` respondió 404 en las 30 URLs. |
| Tottus | 30 | `unavailable` | 526 | Fallo TLS/upstream del dominio; no se interpreta como producto inexistente. |
| Coope | 0 | — | — | Sin patrón verificado: 0 URLs inventadas. |

**180/180 ofertas siguen `pending` y 0 precios verificados.** Revisar un patrón de búsqueda no acredita que el producto exista ni su precio: sólo acredita la respuesta HTTP del enlace que la UI ya usaba. El dry-run previo coincidió exactamente con la corrida real. CI no ejecuta esta CLI por red; Pages no cambió su comportamiento.

Riesgos y decisiones: el 404 de Santa Isabel puede significar patrón retirado o producto no encontrado; como no se parsea HTML, se marca el **enlace** como roto y no se afirma nada sobre el SKU. Lider y Unimarc requieren acceso renegociado; no se evitan colas ni se reintentan agresivamente. Un `robots.txt` permisible no equivale a una validación legal de términos de uso y el asistente no es asesor legal. Rebuild determinista desde `db/legacy/` tras 004: `catalog.sqlite` `8d3bfe88…`, `catalog.json` `bd669b9d…`, `demo.js` `82baf5de…` (idéntico al de Fase 4). La BD **versionada** conserva la evidencia de la corrida real y por eso tiene otro hash (`8fc19e22…`); reconstruirla desde cero reinicia `url_queue` a `pending`. La ingesta de precios se describe en §13.5 y no inventa autorización de acceso ni precio verificable.

---

## 13.5 Precios verificados con Pricto (Fase 6)

> Decisiones del usuario: **SQLite + artefactos**, **atribución visible en la demo pública**, **TTL por fuente de 48 h para Pricto** y **implementar ahora, key después**. No se ejecuta ninguna corrida de precios reales hasta que el usuario exporte su propia key.

**Fuente encontrada y evaluada:** [Pricto](https://pricto.dev), API REST con precios reales de **Jumbo, Santa Isabel y Unimarc** (`cl-jumbo`, `cl-santaisabel`, `cl-unimarc`), con URL de ficha, `observed_at`, `capture_method`, `quality_status` y `match.confidence`. Expone `GET /v1/products?gtin=` y `GET /v1/products/{id}/prices`, y exige una línea de atribución en cada respuesta. **No cubre Lider, Tottus ni Coope**: esas cadenas siguen `pending` por bloqueos, colas o términos, igual que tras Fase 5.

La sandbox pública (`sk_test_sandbox`) responde, pero sus precios, GTIN y URLs son **inventados** y los términos de Pricto prohíben presentarlos como reales. El adapter los rechaza dos veces: exige key `sk_live_…` y descarta cualquier respuesta con warnings `synthetic_data`. La atribución se guarda y se muestra; el asistente no es asesor legal y los términos deben ser aceptados por el usuario.

**Cambios implementados:**

- Migración `005_price_source_attribution.sql`: columnas `price_source` y `price_attribution` en `offers` y dos triggers que impiden un `verified` sin fuente ni atribución. `meta.freshness.sourceTtlMs.pricto = 172800000` (48 h); los feeds en vivo conservan 15 min.
- `lib/pricto.js`: sólo GTIN EAN-13, `match.kind = identical`, `match.method = gtin`, confianza ≥ 0.85, `quality_status = ok` sin flags, `in_stock`, CLP entero, `capture_method` permitido, observación ≤ 48 h y sin futuro, URL HTTPS del dominio de la cadena y atribución obligatoria. Respeta `robots.txt`, espacia peticiones 1,5–2 s por dominio, usa ETag/Last-Modified con 304, reintentos con jitter ante 5xx, circuit breaker y **pausa sin evasión ante 403/429**. La key nunca se registra ni se commitea.
- `scripts/sync.js` + `npm run sync`: `--dry-run` (cotiza la búsqueda con `dry_run=true` y estima los créditos de precios por tarifa documentada; **no pide precios ni escribe**), `--chain=<id>`, `--limit=N` y `--max-credits=N` (default 100). Sin key real falla antes de abrir la BD. Cualquier oferta rechazada queda `pending`: no se enlaza como válida, no muestra precio verificado y no entra en el comparador como verificada.
- Escritura transaccional: **nunca** se usa `build-catalog` tras un sync; se valida la BD y se regeneran `catalog.json`/`demo.js` con `export-catalog`. El comparador muestra `✓ Precio verificado`, la línea `Fuente: Pricto · …` y un enlace a la ficha exacta; el CSS usa `--color-text-muted` (`#5F6368`, ratio 6.05 sobre blanco) y el carrito, el fee del 1%, el split 99%/1% y el checkout simulado quedan intactos.

```bash
export PRICTO_API_KEY=<tu key sk_live_...>   # sólo en tu entorno local; nunca en git
npm run sync -- --dry-run                    # cotiza créditos, sin pedir precios ni escribir
npm run sync -- --chain=jumbo --limit=1      # prueba acotada
npm run sync                                 # corrida completa (≈83 créditos del plan Free)
npm run validate-catalog && npm run check-freshness && npm test
```

**Estado de esta entrega:** el código está implementado y verificado con tests deterministas (133/133), pero **no hay ningún precio real sincronizado todavía**: la BD sigue con **180 ofertas `pending` y 0 `verified`**. El dry-run y la corrida real quedan pendientes de la key del usuario. Un sync completo de 27 GTIN × 3 cadenas cuesta ≈83 de los 100 créditos mensuales del plan Free; Pricto captura una vez al día, por eso el TTL es 48 h y no se falsifica `observed_at`. CI y Pages no ejecutan `sync` por red.

---

## 14. Entrega final y checklist

Última revisión documental: **02-12-2026**. Alcance congelado: prototipo funcional + demo pública. No existe conexión comercial con supermercados ni precios en tiempo real.

Estado de la entrega: **310/310 tests**, gates de calidad en verde, PWA instalable y autenticación de demostración (local por defecto y backend local opt-in). El detalle de la auditoría de cierre está en [§27](#27-cierre-final-del-prototipo).

### 14.1 Entregas ejecutadas en este repositorio

| Entrega | Commit | Resultado |
|---|---|---|
| Fase 1 · Higiene y base | `9fb8b65` | CSS cargado, `package.json`, `.gitignore`, licencia, puerto `3100` |
| Fase 2 · Contenido propio | `75c4f36` | 30 fotos eliminadas, 9 SVG propios, textos neutrales |
| Fase 3 · Módulos ES | `7fdb6a6` | JS inline extraído a 13 módulos, estado central en `src/state.js` |
| Fase 4 · Dinero puro | `e64b00c` | `src/money.js`, tests nativos, redirecciones finales validadas |
| Fase 5 · Calidad | `2ba83c5` | CI, ESLint 9, Prettier 3, badges |
| Fase 6 · Hardening | `8258045` | CSP, rate limiting, saneamiento DOM, 38 tests |
| Fase 7 · Filtros | `3fab230` | Cadena, despacho gratis, precio unitario, 50 tests |
| Fase 8 · A11y y render | `95793f4` | Foco/ARIA, listeners delegados, 58 tests |
| Fase 9 · Feeds autorizados | `d9baca2` | Contrato `offers[]`, TTL, breakers, `/api/feed-status`, 82 tests |
| Fase 10 · Documentación | `9a295ef` | README consolidado, sin cambios de comportamiento |
| Rediseño 1 · Tokens | `a5cbff7` | Tema claro, Inter y tokens en `:root` |
| Rediseño 2 · Shell | `43f5e85` | Header sticky, buscador `/`, categorías, sin Tailwind |
| Rediseño 3 · Filtros | `727983f` | Popovers, contadores, chips, URL y bottom-sheet |
| Rediseño 4 · Tarjeta | `42164c8` | Imagen cuadrada, mini-franja, tooltips y agregar rápido |
| Rediseño 5 · Comparador | `28e1da6` | Tabla clara, mejor precio y filas no confirmadas |
| Rediseño 6 · Carrito | `bb3d96a` | Drawer agrupado, progreso y checkout de 4 pasos |
| Rediseño 7 · Pulido | `690ff5f` | A11y, sin fuentes heredadas, CI con CSS y documentación |
| Restauración de imágenes | `686d7d5` | 30 fotos referenciales en WebP, rutas reactivadas e Inter local para conservar Lighthouse ≥90 |
| Verificación pública | `cb444bb` | Build de Pages en el mismo SHA, 30/30 fotos cargadas y Lighthouse 99/100 en la demo |
| Mapeo de identificadores | este commit | GTIN en las 5 cadenas, patrones VTEX corregidos, 5/5 filas comprables y pausas 403/429 sin bloqueo |
| Corrección Fase 1 · Contraste | `2e442e3` | Tokens exactos, foco visible y toast sin fade; 25/25 pares WCAG |
| Corrección Fase 2 · Catálogo | `92e716f` | SQLite versionado, 30/180/153/30, Node 24 LTS y artefactos derivados |
| Corrección Fase 3 · Procedencia | `cbfe28a` | Migración 002, triggers, TTL 15 min, `match_queue` coherente y 105/105 tests |
| Corrección Fase 4 · Enlaces | `c492284` | Migración 003, robots + ritmo 1,5–2 s, piloto Jumbo 30/30 en `url_queue`, ofertas `pending` y 113/113 tests |
| Corrección Fase 5 · Verificación ampliada | `e5b2662` | Migración 004, 150 enlaces sin URL inventada, `--all`/`--chain`, pausa ante colas, ofertas `pending` y 115/115 tests |
| Corrección Fase 6 · Precios verificados | `0c0f85b` | Migración 005, adapter Pricto, `npm run sync`, TTL por fuente 15 min/48 h, atribución en UI, fail-closed y 133/133 tests; sin key aún no hay precios reales |
| FASE U1 · Confianza en los datos | `8a6c2ce` | Sellos de frescura, reportes de precio y ayuda de datos; estado local borrable |
| FASE U2 · Búsqueda y descubrimiento | `6d5d74d` | Combobox tolerante, búsquedas recientes saneadas y escáner GTIN opcional |
| FASE U3 · Mi lista y optimizador | `4e86ed7` | Listas persistentes, cantidades, notas y comparación «dónde me conviene comprar» |
| FASE U4 · Favoritos y alertas | `884ab92` | Favoritos, comparador de hasta 3 productos, alertas e historial de compra |
| FASE U5 · Carrito y pago simulado | `ff60dfc` | Ahorro estimado, deshacer, entrega/retiro y checkout sin datos de tarjeta |
| FASE U6 · Móvil, PWA y onboarding | `cd77981` | Navegación móvil, service worker, uso sin conexión y encuesta local |
| FASE U7 · Calidad transversal | `4bc764e` + `dd64d04` | Estados uniformes, privacidad local, analítica de UI y carga diferida |
| FASE P1 · Acceso y panel | `6f69844` | Cuentas demo, roles, panel administrador y auditoría |
| FASE P2 · Secciones operativas | `7cf9b0c` | Consumo de feature flags y secciones operativas del panel |
| FASE P3 · Herramientas | `0f1b230` | Búsqueda de comandos, métricas y herramientas transversales |
| FASE P4 · Sesiones y auditoría | `f9ead2e` | Backend local de auth, cookies `HttpOnly`, CSRF y auditoría paginada |
| FASE P5 · Integración opt-in | `70ab99c` | Frontend conectado al backend local sólo con `?auth=backend`; Pages sigue local |
| Cierre final · Auditoría | este commit | Fixes de URL malformada y archivos privados; README al día y 310/310 tests |

### 14.2 Checklist de verificación

```bash
npm ci
npm run lint
npm run format:check
npm run check-contrast            # 36/36 pares WCAG AA
npm test                          # 310/310
npm run validate-catalog
npm run check-freshness           # TTL 15 min / 48 h pricto
# npm run verify-links -- --all --dry-run --limit=1  # manual, todas las cadenas; no se ejecuta en CI
# export PRICTO_API_KEY=<sk_live_...> && npm run sync -- --dry-run  # manual con key; no se ejecuta en CI ni se commitea la key
npx prettier --check styles.css
npm start                         # http://localhost:3100
curl -sS http://localhost:3100/api/health
curl -sS http://localhost:3100/api/feed-status
find assets/products -type f -name '*.webp' | wc -l  # 30 fotos
git status --short --branch       # limpio y alineado con origin/main
```

Además, en cada push a `main` se verifica: CI **success**, demo pública **200** con `src/main.js` servido y build de Pages en el **mismo SHA** que el commit de entrega. No se versiona `data/live-prices.json`.

### 14.3 Decisiones congeladas

- **Dinero:** `platformFee = Σ round(subtotalPorCadena × 0.01)`; `payout = subtotal − fee`; `totalCobrado = subtotalProductos + despachoTotal`. El fee **no** se agrega al cobro.
- **Visual:** tema oscuro con fondo `#0b0b0c`, superficie `#141416`, texto `#f5f5f2`, borde `#2a2a2e` y dorado `#d4af37` como acento único; `--on-gold: #111111` para texto sobre dorado. Se usan **Inter** en la UI y `Libre Caslon Text` sólo en la marca, con `tabular-nums` en precios. No hay Tailwind, vidrio ni blur. Radios 12/10/999 px y dos niveles de sombra. El contraste se valida con `npm run check-contrast` (36/36 pares AA).
- **Datos:** solo feeds/APIs autorizados; URL canónica o fallback exacto por SKU/GTIN. Nunca scraping, evasión de antibots ni búsqueda por nombre.
- **Dependencias:** cero dependencias en runtime; solo `eslint@9` y `prettier@3` como devDependencies. Módulos ES nativos, sin bundler.
- **Deploy:** GitHub Pages desde `main` / raíz con `.nojekyll`; el front detecta `github.io` y activa modo demo estático. No cambiar la fuente de deployment.
- **Legal:** licencia **Propietaria · todos los derechos reservados**; precios referenciales y aviso explícito de que esto no es asesoría legal.

### 14.4 Límites conocidos

- No hay precios reales, PSP real, emisión de DTE ni logística real: el checkout y el comprobante son simulados.
- La autenticación es de demostración. El modo local usa PBKDF2 en el navegador; el backend opt-in guarda usuarios, sesiones y auditoría en JSON locales (`data/*.local.json*`, ignorados por git). No hay base de datos administrada, verificación de correo ni recuperación de contraseña.
- La PWA existe (service worker `up-static-v7`, `manifest.webmanifest` y `offline.html`), pero no incluye push, background sync ni instalación forzada. La caché y los circuit breakers del servidor viven en memoria y se reinician con el proceso.
- Abrir `index.html` por `file://` no funciona por CORS de módulos ES; usar `npm start` o la demo de Pages. En `file://` y en `*.github.io` el modo backend se ignora y se fuerza `local`.
- GitHub Actions avisa que las actions con Node 20 se fuerzan a Node 24 en el runner, y npm avisa que ESLint 9 está deprecated. Ambos son avisos, no fallos; la decisión de permanecer en 9 está registrada en [§9](#9-calidad-y-ci).

### 14.5 Mantenimiento mínimo

- **Nuevo producto:** agregarlo en `data/demo.js`, su SVG en `assets/products/` y cubrir la heurística si cambia el formato del detalle.
- **Feed real:** seguir [§3.1](#31-api-oficial--convenio-recomendado) o [§3.2](#32-archivo-de-precios-reales); nunca commitear `data/live-prices.json`.
- **Identidad visual:** cambiar los tokens en `:root` de `styles.css` y revalidar `npm run check-contrast`; el dorado nunca se usa como texto sobre blanco.
- **Auth backend:** si se toca `lib/auth-store.js` o `src/auth-backend.js`, repetir `test/auth-store.test.js`, `test/server-auth.test.js` y la verificación CDP opt-in; nunca commitear `data/*.local.json*` ni secretos.
- **Deploy:** repetir los comandos de [§9](#9-calidad-y-ci) antes de dar por cerrada cualquier entrega.

## 15. FASE U1 · Confianza en los datos

El tema vigente es **negro + blanco + dorado** con tokens en `:root`; el texto de la sección 14.3 sobre el tema claro quedó obsoleto y no debe aplicarse.

### Sello de frescura y mejor precio

- `src/freshness.js` deriva la fecha de captura de `priceCapturedAt || verifiedAt` sin tocar SQLite ni los artefactos derivados. Nunca inventa una fecha: sin fecha, la oferta se trata como **desactualizada**.
- `STALE_DAYS = 7` en `src/config.js`. `freshnessFor()` produce «Actualizado hace 3 h», «Precio desactualizado» o «Sin confirmar»; `verifiedPriceLabel()` muestra «Precio verificado el DD/MM» en es-CL.
- `getConfirmedProductStats()` y `hasVerifiedFreshPrice()` en `src/catalog.js` son los únicos que pueden reclamar «Mejor precio»: exigen `status === 'verified'` **y** fecha vigente. Las tarjetas, el detalle y el comparador muestran «Menor precio referencial» cuando no hay una oferta verificada y fresca. En la demo actual las 180 ofertas están `pending`, por lo que no se muestra ningún «Mejor precio».

### Reportes de precio

- `src/reports.js` crea reportes con `id, productId, chain, reason, comment, userId|null, createdAt, status (abierto|aceptado|rechazado), resolvedBy, resolvedAt`.
- Motivos: precio distinto, enlace roto, producto no disponible y otro. El modal (`src/report-ui.js`) está en el detalle y en el comparador; enfoca el selector de motivo, permite Escape y se cierra al navegar.
- Límite local: **3 reportes por usuario (o anónimo) por hora** (`MAX_REPORTS_PER_HOUR`, `REPORT_WINDOW_MS`). Al superarlo se muestra un error accesible; `moderateReport()` permite aceptar (marca la oferta como `pending` mediante `overrides`) o rechazar (exige motivo) y escribe en `audit`.
- Todo se guarda en `up_state_v2`: claves `reports`, `analytics`, `audit` y `overrides`. No se envía nada a un servidor ni se guardan datos de tarjeta.

### Página de ayuda y rendimiento

- `#/ayuda/datos` explica fuentes, frecuencia, etiquetas (Verificado, Sin confirmar, Desactualizado, Ejemplo) y que los precios son referenciales. Está enlazada desde el pie y desde el detalle.
- `server.js` comprime con gzip los estáticos texto (HTML/CSS/JS/JSON/SVG) cuando el cliente lo acepta; sin servidor, GitHub Pages ya comprime. Las fuentes usan `font-display: optional` para evitar un repintado tardío del LCP.
- Verificación U1: 160 tests, 36/36 pares AA, 26/26 comprobaciones CDP y Lighthouse móvil aislado **97 Performance / 100 Accesibilidad** en `http://localhost:3100/`.

## 16. FASE U2 · Búsqueda y descubrimiento

### Combobox y búsqueda tolerante

- `src/suggest.js` reúne helpers puros: `editDistance()` acotada, `approximateMatch()`, `suggestionsFor()`, `didYouMean()`, `highlightMatch()`, `isGtin13()` y `productForGtin()`. No hay dependencias ni datos inventados: las sugerencias salen del catálogo o de búsquedas hechas en este navegador.
- El campo principal es `role="combobox"` con `aria-expanded`, `aria-autocomplete="list"` y `aria-controls="search-suggestions"`; la lista es `role="listbox"`. ↑/↓ mueven `aria-activedescendant`, Enter elige la opción y Escape la cierra.
- `src/search.js` guarda hasta **8 búsquedas recientes** (`recentSearches`) y deriva las populares de eventos `search` locales. Un mismo término se registra como máximo cada 1,5 s; `recordSearch()` emite `search` y, si no hay resultados, `search_no_results` sin correos ni IDs.
- `src/ui.js` resalta el término con `<mark>` escapando producto y query. El estado vacío ofrece «¿Quisiste decir…?», categorías relacionadas derivadas de productos cercanos y «Limpiar filtros». Las categorías se derivan de coincidencias aproximadas para que un typo también tenga salida útil.

### Escáner opcional y GTIN manual

- `src/scanner.js` usa `BarcodeDetector` **sólo si existe**. El botón sigue visible para el ingreso manual EAN-13; cuando no hay detector automático se oculta el `<video>` y se explica el fallback. La cámara se detiene al cerrar o navegar y UP no sube ni guarda imágenes.
- El formulario valida los 13 dígitos y el dígito verificador antes de mapear el GTIN con `productForGtin()`. Un GTIN válido sin producto mapeado se busca como texto y se avisa que no hay mapeo, sin afirmar un producto inexistente.
- En móvil se ocultan el icono de búsqueda y el atajo `/` para que el campo mantenga un área táctil suficiente (Lighthouse *target-size*).

### Estado y verificación

- `up_state_v2` incorpora `recentSearches`, saneado a 8 textos de hasta 80 caracteres; `clearPersonalData()` lo elimina junto al resto de datos personales locales.
- Verificación U2: 170 tests, 36/36 pares AA, 22/22 comprobaciones CDP y Lighthouse móvil aislado **94 Performance / 100 Accesibilidad** en `http://localhost:3100/`. Sin peticiones externas ni errores JS en el recorrido.

## 17. FASE U3 · Mi lista y optimizador de compra

### Lista persistente

- `#/lista` es una ruta pública: funciona sin sesión y guarda todo en `up_state_v2` (`lists`, `activeListId`). `src/lists.js` contiene la lógica pura: varias listas nombradas, cantidades 1–99, notas de hasta 160 caracteres, marca de comprado, hasta 100 productos por lista y hasta 12 listas.
- Cada tarjeta tiene el botón «Mi lista», que abre `src/list-ui.js` con foco en la cantidad. El modal crea una lista «Semanal» si aún no existe, permite elegir destino y registra `list_created` en analítica sin datos personales.
- La vista permite crear, renombrar, seleccionar y borrar listas, marcar comprados, editar cantidades y notas, quitar productos y limpiar los comprados. El botón «Ver productos» y las plantillas «Semanal» y «Fiesta» cubren el estado vacío sin inventar productos.
- `clearPersonalData()` elimina `lists` y `activeListId`. El saneado de `storage.js` descarta cantidades y notas inválidas al cargar.

### Optimizador «¿Dónde me conviene comprar?»

- `src/optimizer.js` usa **sólo** ofertas `verified` y frescas (`isVerifiedFresh()`), respeta `overrides` pendientes y calcula despacho/envío gratis con `calculateMoney()` de `money.js`. El fee del 1% se muestra como información, se descuenta de la liquidación y **nunca** se agrega al cobro del cliente.
- Computa tres escenarios: mejor cadena única, mejor reparto entre dos cadenas y cadena más cercana. El tercero usa `UP_DEMO_DATA.stores`, filtra por la comuna guardada y muestra «Ejemplo»; sin comuna o sin sucursales queda explícitamente como «Sin datos».
- Cada escenario explica su cálculo, muestra ahorro en $ y % contra la referencia, desglosa productos/despacho/fee y lista los productos sin precio confirmado en vez de asignarles un precio inventado.
- «Pasar al carrito» usa `addToCart(productId, storeId, qty)` respetando los carritos por cadena; avisa cuántos productos se cargaron y cuántos quedaron sin precio confirmado. En la demo actual las 180 ofertas están `pending`, por lo que los tres escenarios aparecen deshabilitados y no muestran totales. Los cálculos numéricos se cubren con fixtures sintéticos verificados en `test/optimizer.test.js`.

### Verificación

- `npm test`: **177/177**; `npm run lint`, `npm run format:check`, `npm run check-contrast` (**36/36**), `npm run validate-catalog` y `npm run check-freshness` en verde.
- Verificación CDP (`up-verify-u3.mjs`): **16/16** comprobaciones en Chrome real. Cubre entrada desde tarjeta, foco y guardado del modal, analítica, persistencia de cantidades/notas/comprado, múltiples listas, selección, comuna, recarga y ausencia de peticiones externas. Sin errores JS.
- Lighthouse móvil aislado en `http://localhost:3100/`: **100 Performance / 100 Accesibilidad** (FCP 1,1 s, LCP 1,1 s, TBT 20 ms, CLS 0,012). En `#/lista`: **99 Performance / 100 Accesibilidad**.

## 18. FASE U4 · Favoritos, comparación y alertas

### Favoritos y centro de avisos

- `src/favorites.js` guarda hasta 50 IDs en `up_state_v2.favorites` con `addFavorite()`, `removeFavorite()`, `toggleFavorite()` e `isFavorite()`. Cada tarjeta y el detalle tienen un botón `aria-pressed`; `#/cuenta/favoritos` funciona con sesión de prueba y lista los productos todavía presentes en el catálogo.
- `src/alerts.js` crea alertas por producto y cadena con precio objetivo, sin correo ni envío externo. `evaluateAlerts()` dispara **sólo** ofertas `verified` y frescas, respeta `overrides` que marcan la oferta como `pending`, deduplica por `alertId + día` y escribe avisos en `up_state_v2.notifications`.
- La campana del shell muestra el número de no leídos; el panel permite marcar todo como leído y borrar avisos. Todo se elimina con «Borrar mis datos» (`clearPersonalData()`). En la demo las 180 ofertas son `pending`, por lo que no se generan avisos reales: el Centro se verificó con un aviso local etiquetado como prueba y la lógica de disparo se cubre con fixtures sintéticos en `test/alerts.test.js`.

### Comparar hasta 3 productos

- `src/compare-picker.js` mantiene la selección **sólo en memoria** durante la navegación (máximo 3, con aviso accesible al intentar agregar un cuarto). La barra inferior permite ir a `#/comparar` o vaciar la selección.
- `src/compare-products.js` y `#/comparar` construyen una matriz producto × cadena. Los valores sin confirmar se muestran como «Sin confirmar» con la etiqueta «Ejemplo» cuando corresponden al catálogo de demostración; nunca se presenta un precio referencial como Verificado ni se mezcla con «mejor precio».
- `src/recommendations.js` deriva «También te puede interesar» de categoría y coincidencias del catálogo. Sin datos suficientes, muestra productos vecinos de la misma categoría sin afirmar preferencias personales.

### Historial y compra repetida

- `src/price-history.js` genera series deterministas de 30 y 90 días a partir de `product.priceHistory` cuando existe. Si no hay serie real, produce una curva estable etiquetada **«Ejemplo»**; el gráfico es SVG propio, con `role="img"` y título accesible.
- «Comprar de nuevo» aparece en pedidos con `status === 'entregado'` y `isDemo: true`. Agrega los productos al carrito existente con `addToCart()`, por lo que respeta los carritos separados por cadena y el fee del 1% sólo se informa, nunca se cobra.
- `data/product-images.js` es un artefacto derivado de `data/catalog.sqlite` (regenerado por `npm run export-catalog`) con `id → { name, category, image }`. Precarga la foto del detalle desde el `<head>` sin duplicar el catálogo ni inventar rutas. `scripts/catalog-db.js`, `scripts/build-catalog.js`, `scripts/export-catalog.js`, `scripts/migrate-catalog.js`, `scripts/sync.js` y `lint:syntax` lo incluyen como artefacto versionado.
- Los módulos de UI no críticos se inicializan tras el primer paint (`requestIdleCallback`, con fallback) para no retrasar la ficha; el carrito, filtros y enrutamiento siguen disponibles de inmediato.

### Verificación

- `npm test`: **190/190**; `npm run lint`, `npm run format:check`, `npm run check-contrast` (**36/36**), `npm run validate-catalog` y `npm run check-freshness` en verde. No se ejecuta Prettier sobre `index.html`.
- Verificación CDP (`up-verify-u4.mjs`): **26/26** comprobaciones en Chrome real con perfil aislado; cubre favoritos y persistencia, rutas de cuenta con registro local, límite de 3 en el comparador, matriz, historial 30/90, alerta local, campana y avisos, «Comprar de nuevo», carritos por cadena, móvil 390 px sin desbordamiento, botones de 44 px y ausencia de peticiones externas o errores JS.
- Lighthouse móvil aislado: `/` **100 Performance / 96 Accesibilidad**, `#/comparar` **100 / 96**, `#/cuenta/favoritos` **91–100 / 96**. La ruta profunda `#/producto/coca-original-15l` quedó en **84–89 Performance / 97 Accesibilidad**: con LCP simulado de 3,7–6,4 s no alcanza de forma estable el umbral de 90 Performance, aunque acelera el sprite con `preload` y no genera CLS. Queda registrada como excepción medida de esta fase; no se maquilló el resultado ocultando la foto ni quitando contenido.

## 19. FASE U5 · Carrito, entrega y pago simulado

### Ahorro estimado y gestión del carrito

- `src/cart-savings.js` calcula el ahorro **estimado/referencial** contra el precio más alto disponible como referencia, y sólo suma líneas con al menos dos precios comparables. El resumen del carrito dice explícitamente «no es un precio Verificado ni el mejor precio»: no usa ofertas `pending`/`stale` para afirmar un ahorro real.
- Eliminar productos o vaciar el carrito registra una instantánea durante **5 s** (`UNDO_MS`). El toast mantiene `role="status" aria-live="polite"` y agrega un botón «Deshacer»; el carrito también ofrece el botón «Deshacer» mientras la ventana sigue abierta. No se guardaNothing fuera de la memoria de la página.
- `src/saved-carts.js` y `up_state_v2.savedCarts` guardan hasta 10 carritos por producto/cadena con cantidades 1–99. «Guardar para después», «Cargar» y «Borrar» funcionan sin conexión y se eliminan con «Borrar mis datos». Cargar fusiona cantidades por cadena y también se puede deshacer.

### Entrega, retiro y checkout

- `src/delivery.js` contiene helpers puros: comunas de la Región Metropolitana, normalización sin tildes, extracción de comuna desde texto libre, validación clara, franjas deterministas por cadena y sucursal de ejemplo más cercana (`UP_DEMO_DATA.stores`, siempre con etiqueta «Ejemplo»). La dirección se guarda sólo en `localStorage` y se reutiliza como sugerencia local.
- El paso 2 muestra direcciones guardadas, `<datalist>` de comunas, error accesible y una franja por supermercado. El retiro en tienda muestra la sucursal de ejemplo y calcula el total presentado con `withPickupTotals()`; **no altera** `calculateCartTotals()`, los carritos por cadena ni el filtro de envío gratis.
- El pago es `simulado` sin campos de tarjeta, CVV ni contraseñas de pago. Antes de confirmar se desglosan productos, despacho, fee UP (1% retenido, explicado en un tooltip accesible), 99% liquidado a cadenas y total. La confirmación muestra un comprobante imprimible (`@media print`) y persiste una orden de prueba con `isDemo: true`, franjas y sucursal de ejemplo, sin correos ni pagos reales.
- `checkout_start` y `checkout_complete` se registran en analítica interna con importes y cantidad de cadenas, sin datos personales. `finishCheckout()` vacía y persiste el carrito sin generar un aviso de deshacer del pago.

### Límites

- Las franjas, sucursales y direcciones son ilustrativas: no consultan disponibilidad real ni geolocalizan ubicación del usuario. La sucursal «más cercana» es la de menor `distanceKm` del catálogo de ejemplo dentro de la comuna indicada.
- En la demo estática las 180 ofertas siguen `pending`; el ahorro se calcula sobre precios referenciales del catálogo y nunca se presenta como Verificado.
- El fee del 1% se informa y se descuenta de la liquidación de cada cadena; no se agrega al total pagado ni se cobra dos veces.

### Verificación

- `npm test`: **208/208**; `npm run lint`, `npm run format:check`, `npm run check-contrast` (**36/36**), `npm run validate-catalog` y `npm run check-freshness` en verde. No se ejecuta Prettier sobre `index.html`.
- Verificación CDP (`up-verify-u5.mjs`): **21/21** comprobaciones en Chrome real con perfil aislado, previo registro de una cuenta de prueba local. Cubre ahorro referencial, toast y botón de deshacer, carritos guardados, validación de dirección, franjas por cadena, retiro etiquetado como ejemplo, tooltip del fee, comprobante, persistencia de la orden, analítica, móvil 390 px sin desbordamiento, objetivos táctiles de 44 px y ausencia de peticiones externas o errores JS.
- Lighthouse móvil aislado en `http://localhost:3100/`: mejor medición **95 Performance / 96 Accesibilidad** en `/` y **98 / 96** en `#/comparar`. `#/cuenta/pedidos` (redirige a ingreso sin sesión) osciló entre **74 y 96 Performance / 96 Accesibilidad** y `#/producto/coca-original-15l` entre **74 y 77 Performance / 97 Accesibilidad**: la máquina de verificación ejecutaba una VM con ~500% de CPU durante la medición, por lo que LCP simulado subió a 4,2–8,7 s. Queda registrado como excepción ambiental medida, heredera de la excepción de detalle de U4. No se maquilló el resultado ocultando contenido ni imágenes.

## 20. FASE U6 · Móvil, PWA y primeras impresiones

### Navegación y primeras impresiones

- `#bottom-nav` agrega cinco destinos fijos en móvil (Inicio, Buscar, Ofertas, Lista, Cuenta) con iconos SVG propios, `aria-current="page"` sincronizado con el router, objetivos táctiles de 56 px y respeto a `safe-area-inset-bottom`. «Buscar» enfoca el buscador existente; el dock del carrito y la barra de comparación se desplazan para no tapar la navegación.
- `src/onboarding.js` muestra un asistente de primera visita en 3 pasos: comuna de la RM, cadenas preferidas y despacho/retiro. Se puede omitir, se reabre desde «Preferencias de inicio» en Mi cuenta y no vuelve a aparecer después de completarse u omitirse. Todo se guarda en `up_state_v2.preferences`; `src/preferences.js` sanea comuna/cadenas y sólo usa las cadenas como **desempate** cuando no hay orden explícito. La analítica registra cantidad de cadenas y modo de entrega, **nunca la comuna**.
- `#/ayuda` (`src/views/help.js`) contiene 8 preguntas de texto propio con buscador local que tolera tildes, contacto **simulado** y enlace a `#/ayuda/datos`. El correo mostrado es de ejemplo y no se envía nada.

### PWA y uso sin conexión

- `manifest.webmanifest` usa el tema negro/dorado, íconos 192/512 derivados del logo existente y atajos a lista, ofertas y ayuda. `sw.js` es del mismo origen, excluye `/api/*` de cualquier caché y sirve el app shell cacheado ante fallos de navegación; precarga sólo el mínimo y cachea el resto de módulos al navegar. El registro se difiere a `requestIdleCallback` para no competir con el LCP.
- El aviso `#offline-banner` (`role="status"`) explica qué sigue disponible. Lista, favoritos, direcciones y carritos guardados siguen en `localStorage`. El botón «Instalar UP» sólo aparece si el navegador emite `beforeinstallprompt`; nunca se simula ni se piden permisos.
- Tras una orden de demostración, `src/surveys.js` guarda una micro-encuesta de un clic (1–5) por orden en `surveys`, sin correos ni datos de pago. `sanitizeSurveys()` rechaza valores fuera de rango y respuestas duplicadas.

### Límites

- No hay geolocalización, disponibilidad real de sucursales, notificaciones push ni atención humana: el contacto y la instalación dependen del navegador y del modo prueba.
- Para aprovechar el modo sin conexión hace falta que el service worker termine de instalarse y completar una navegación que cachee los módulos de la vista; los precios dinámicos nunca se cachean.
- La micro-encuesta es referencial para el panel local; no se envía a ningún servidor.

### Verificación

- `npm test`: **223/223**; `npm run format`, `npm run lint` (ahora incluye `node --check sw.js`), `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Verificación CDP (`up-verify-u6.mjs`): **14/14** comprobaciones en Chrome real con perfil aislado y móvil 390 px. Cubre onboarding y su no repetición, analítica sin comuna, nav inferior activa, FAQ, service worker con precache local, persistencia offline de lista/favoritos, reapertura de preferencias, encuesta por orden, ausencia de desbordamiento y cero peticiones externas o errores JS.
- Lighthouse móvil aislado: `/` **94 Performance / 96 Accesibilidad**, `#/ayuda` **99 / 96**, `#/lista` **97 / 96**. `#/producto/coca-original-15l` osciló entre **74 y 83 Performance / 97 Accesibilidad**: se mantiene la excepción ambiental documentada en U4/U5 (LCP de imagen bajo carga de VM, hasta 8,9 s simulados). No se ocultó contenido para mejorar las cifras. Al registrar el SW con precache completo, el home bajaba a 84; limitar el precache al app shell devolvió el score a 94 sin quitar soporte offline.

## 21. FASE U7 · Calidad transversal de la experiencia

### Estados, accesibilidad y analítica

- `src/states.js` centraliza skeletons, estados vacíos y estados de error con el mismo lenguaje visual: `role="status"` / `aria-live="polite"` para carga y vacío, `role="alert"` / `aria-live="assertive"` para errores y un botón `Reintentar` siempre enfocable. `src/router.js` usa un boundary que sustituye una vista rota por ese estado; `src/api.js` ofrece reintento ante fallo de actualización de precios sin borrar los últimos valores mostrados.
- Se conservan el foco visible, la navegación completa por teclado, `prefers-reduced-motion` y `lang="es-CL"`. `formatCLP` y las fechas usan `Intl` con locale es-CL; las etapas del seguimiento incluyen `<time datetime>`. Las imágenes WebP de tarjetas y comparador llevan `alt` descriptivo, `loading="lazy"` y `decoding="async"`.
- `src/analytics-ui.js` emite `view_product` (una vez por sesión), `add_to_cart` y `click_store_link` (uno por producto y cadena). Junto a los emisores previos cubre los nueve eventos requeridos: `search`, `search_no_results`, `view_product`, `add_to_cart`, `click_store_link`, `report_price`, `checkout_start`, `checkout_complete` y `alert_created`. Todo se guarda en `up_state_v2.analytics` con fecha y sin correos, nombres, sesión ni datos de tarjeta.
- El aviso de privacidad es una tarjeta flotante local, reabrible desde el pie, con aceptación versionada (`privacy.noticeVersion === 1`). `src/flags.js` inventaría 18 funcionalidades, sanea valores corruptos y registra `flag_changed` para el panel P2.

### Rendimiento y carga diferida

- `src/lazy-view.js` carga `#/ayuda/datos` bajo demanda, muestra skeleton accesible mientras llega el módulo, descarta navegaciones obsoletas y ofrece `Reintentar` si falla. Los artefactos `data/demo.js` y `data/product-images.js` ahora son `defer`, y Leaflet sigue local.
- El aviso de privacidad se muestra como capa fija y compacta para no desplazar el H1 ni competir con el LCP; no hay JavaScript inline (CSP `script-src 'self'`).

### Límites

- La analítica sigue siendo local: no hay backend ni panel remoto. Los flags son inventario local listo para P2; no desactivan rutas por sí solos en esta fase.
- Lighthouse móvil mostró alta varianza por carga de la VM (load 4–6): en corridas aisladas tempranas `/` **93 Performance / 96 Accesibilidad**, `#/ayuda` **91 / 96** y `#/lista` **97 / 96**; en repeticiones bajo carga las mismas rutas oscilaron entre **73 y 89 Performance** con LCP de 2,2 a 7,7 s (última corrida: `/` 83, `#/ayuda` 83, `#/lista` 90), manteniendo Accesibilidad 96. Se documenta la misma excepción ambiental ya aplicada al detalle: `#/producto/coca-original-15l` **74–82 / 97** y `#/ayuda/datos` **71–76 / 97** (carga diferida). No se ocultó contenido ni se desactivó el aviso para mejorar las cifras.

### Verificación

- `npm test`: **234/234**; `npm run format`, `npm run lint` (con `node --check sw.js`), `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Verificación CDP (`up-verify-u7.mjs`): **15/15** comprobaciones en Chrome real con perfil aislado y móvil 390 px. Cubre aviso de privacidad sin datos personales, imágenes diferidas con alt, búsquedas con y sin resultados, atajo `/`, los cinco eventos nuevos sin PII, skeleton de vista diferida, error de red con `Reintentar`, reduced motion, sin desbordamiento y cero peticiones externas o errores JS.

## 22. FASE P1 · Acceso, roles y estructura del panel administrador

### Cuentas demo y roles

- `#/login` publica dos cuentas públicas de prueba, sembradas de forma idempotente en `up_state_v2.users` por `src/demo-accounts.js` con una sola promesa compartida (evita duplicados entre `initApp` y la vista de login): `admin-demo@ejemplo.cl` y `viewer-demo@ejemplo.cl`, ambas con la contraseña pública `ClaveDePrueba123!`.
- Las contraseñas siguen derivándose con PBKDF2-SHA256 de 150 000 iteraciones y sal de 16 bytes; nunca se guarda texto plano. `src/auth.js` expone `isAdminUser`/`canWrite`: `admin` puede escribir y `viewer` sólo lee.
- **Esto NO es seguro**: las credenciales son públicas y viven en el navegador. El interruptor «Modo tester» del panel cambia el rol de la cuenta local y está explícitamente etiquetado como no seguro; cada cambio queda en la auditoría (`role_changed`).
- La cabecera muestra un enlace «Panel» cuando hay sesión. Las rutas `#/admin*` exigen sesión y redirigen a `#/login?next=…`; `#/admin/config` exige rol `admin` y redirige a `#/admin?denied=1` con aviso de sólo lectura.

### Estructura del panel

- `src/admin.js` define nueve secciones (resumen, funciones, catálogo, datos, reportes, alertas, pedidos, configuración y auditoría) con shell propio: logo, usuario, «Salir del panel», migas de pan, navegación lateral fija en escritorio y desplegable con `aria-expanded` en móvil.
- `src/admin-search.js` agrega buscador global con Ctrl/⌘+K: crea el diálogo bajo demanda, usa `role="combobox"`, `aria-expanded` y `aria-activedescendant`, filtra sin acentos y Enter navega a la sección elegida.
- `#/admin/auditoria` muestra entradas de `up_state_v2.audit` con fecha, acción, entidad y autor, y permite exportarlas a JSON. La exportación nunca incluye `passwordHash` ni la contraseña de prueba.
- `src/flags.js` y `src/reports.js` registran sus escrituras en la auditoría; la siembra de cuentas y los cambios de rol también quedan trazados.

### API administrativa del servidor

- `server.js` protege `/api/admin` y `/api/admin/*` con un guard anticipado: exige `ADMIN_TOKEN` del entorno (nunca del HTML/JS estático), lo compara en tiempo constante sobre hashes SHA-256 y acepta `x-admin-token` o `Authorization: Bearer …`. Desde la FASE P4 también acepta una cookie de sesión con rol `admin`; ver §25.
- Sin token configurado o token inválido responde `401` uniforme (`No autorizado`); con token responde `GET /api/admin/status` y `GET /api/admin/health`. Las rutas administrativas desconocidas responden `404` uniforme para no revelar superficie.
- Hay rate limit por IP de 20 peticiones por minuto con `429` y cabecera `Retry-After`. Ni el token ni su hash se devuelven en ninguna respuesta.

### Producción

- Antes de exponer un panel real se requiere autenticación de servidor con sesiones y argon2id, HTTPS, 2FA, autorización por rol en backend y auditoría inmutable. La FASE P4 deja cimientos locales verificables (scrypt, sesiones con hash en disco, roles y auditoría JSONL), pero el modo tester y las cuentas públicas siguen siendo sólo demostración local; ver §25.

### Verificación

- `npm test`: **252/252**; `npm run format`, `npm run lint`, `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Verificación CDP (`up-verify-p1.mjs`): **24/24** comprobaciones en Chrome real con perfil aislado y móvil 390 px. Cubre login admin/viewer, guard de sesión y de rol, denegación de `#/admin/config`, siembra concurrente de cuentas, interruptor «Modo tester» con auditoría, Ctrl/⌘+K, exportación JSON sin secretos, menú móvil, sin desbordamiento, API admin con y sin token (incluido servidor sin `ADMIN_TOKEN`) y cero peticiones externas o errores JS.
- Lighthouse móvil sobre rutas `#/admin`, `#/admin/auditoria`, `#/admin/config` y `#/admin/funciones`: **100 Performance / 96–97 Accesibilidad** en corridas con sesión sembrada y **90–100 / 96** cuando el guard redirigía a `#/login?next=…`. La máxima máquina de verificación estaba bajo carga de VM (load ≈18), por lo que se registran **90 / 96** como peor caso medido, por encima de los umbrales. No se ocultó contenido ni se desactivó el aviso para mejorar las cifras.

## 23. FASE P2 · Secciones operativas del panel

El panel pasa de 9 a **15 secciones**. Las nuevas rutas son `#/admin/ofertas`, `#/admin/tarjetas`, `#/admin/tiendas`, `#/admin/usuarios`, `#/admin/analitica` y `#/admin/salud`; `#/admin/alertas` se conserva de P1. Ninguna sección muestra ya el placeholder «Su contenido operativo se construye en la FASE P2».

### Qué hace cada sección

- **Resumen**: ocho KPI calculados desde el catálogo y el estado local (productos, % de ofertas verificadas, enlaces rotos, precios desactualizados, pedidos, usuarios, reportes abiertos y alertas activas), gráfico SVG de cobertura por cadena, actividad reciente y lista «Requiere atención» con enlaces directos al panel.
- **Funciones**: inventario de las 18 flags reales de `src/flags.js` con descripción, ruta, estado (activa/beta/desactivada), dependencias, botón «Abrir», interruptor y checklist de QA con fecha guardada. `src/feature-guard.js` consume las flags en la app: al desactivar «Lista», `#/lista` muestra un estado accesible «FUNCIÓN DESACTIVADA» y el enlace de la navegación inferior desaparece, sin errores JS.
- **Catálogo**: tabla paginada (30 por página) con búsqueda y filtro por categoría, detalle desplegable de las ofertas por cadena (SKU, precio, estado y verificación) y acciones locales «Verificar ahora» / «Marcar como roto», todas auditadas.
- **Datos**: matriz producto × cadena con tonos verified/pending/stale/broken, cola de coincidencias sin URL, precios con desvío superior al umbral, enlaces rotos y botones de reverificación/sincronización simulados. No contactan cadenas reales.
- **Reportes**: cola filtrable por estado y motivo; aceptar pasa la oferta a `pending` y dispara reverificación local, rechazar exige motivo. Incluye historial por producto.
- **Ofertas y tarjetas**: alta y baja local de promociones/eventos y beneficios con validación de fechas y coordenadas, avisos de vencimiento en 48 h y beneficios sin verificar en 30 días. Todo se guarda como `isDemo: true` y se etiqueta «Ejemplo»; no hay campos de datos de tarjeta.
- **Tiendas**: CRUD local de sucursales con validación de latitud/longitud y origen declarado (ejemplo/oficial/OpenStreetMap) y vista previa en mapa sin ubicación inventada cuando faltan coordenadas.
- **Pedidos y usuarios**: filtros y detalle por subpedido, cambio manual del estado simulado, ticket y ahorro promedio; cuentas de prueba con roles, activación/desactivación, restablecimiento de sesión y borrado de datos personales sin mostrar nunca contraseñas ni hashes.
- **Analítica**: eventos agregados por fecha, rankings de búsquedas (incluidas las sin resultado), productos vistos/agregados, clics en tienda, filtros, listas y embudo vista → carrito → pago → pedido, con exportación CSV que neutraliza fórmulas.
- **Configuración**: umbrales editables (días `stale`, desvío atípico, límite de reportes, límite de sincronización y versión del aviso) con auditoría. El fee del 1 % se muestra sólo lectura.
- **Salud**: estado de `/api/health` (no disponible en demo estática), versión del esquema, tamaño de datos locales, errores capturados y diagnóstico JSON sin datos personales.
- **Auditoría**: filtros por usuario, acción y fecha, comparación antes/después y exportación JSON.

### Datos y seguridad

- `up_state_v2` mantiene `STATE_VERSION = 2` y añade `adminPromotions`, `adminBenefits`, `adminStores`, `adminQa` y `adminErrors`, todos saneados en `src/storage.js`. Las escrituras del panel pasan por `updateState` + `recordWrite`, por lo que aparecen en auditoría con `who, role, action, entity, entityId, before, after, at`.
- Los derivadores puros viven en `src/admin-data.js` y se prueban con `node:test`: KPI, cobertura, inventario de flags, calidad de datos, analítica, pedidos, diagnóstico, filtros de auditoría y CSV seguro.
- `viewer` sigue en modo solo lectura: los formularios y acciones de escritura muestran un aviso `role="status"` y no modifican el estado.

### Verificación

- `npm test`: **263/263**; `npm run format`, `npm run lint`, `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Verificación CDP real en Chrome 158 con perfil aislado y móvil 390 px: **15/15 rutas** renderizan título, tarjetas operativas y 15 enlaces de navegación; sin placeholders, sin desbordamiento horizontal, sin errores JS y sin peticiones HTTP externas. La flag `lista` desactivada oculta la ruta y su enlace.
- Lighthouse móvil con sesión admin sembrada: `#/admin` **100 / 97**, `#/admin/funciones` **100 / 96** y `#/admin/catalogo` **100 / 97** (Performance / Accesibilidad).

## 24. FASE P3 · Herramientas transversales del panel

El panel pasa a **16 secciones** con `#/admin/herramientas`, accessible sólo para `admin`. `viewer` mantiene el acceso de solo lectura al resto del panel y es redirigido si intenta abrir Herramientas.

### Qué incluye

- **Explorador único** para promociones, beneficios bancarios, sucursales, catálogo local y auditoría. Los cinco conjuntos comparten la misma tabla con `aria-sort` en los encabezados, orden por clic/teclado (Tab, Enter y ← →), búsqueda por tokens, columnas configurables (las obligatorias siempre quedan), paginación de 25 filas y scroll horizontal en móvil.
- **Selección múltiple** con «seleccionar toda la página», exportación CSV de la selección, borrado y limpieza. Sólo se pueden borrar registros creados en el panel: los ejemplos originales se conservan y un intento de borrarlos se rechaza con un aviso `role="status"`.
- **Confirmación en dos pasos** por número escrito para borrar y por las palabras `RESTAURAR` e `IMPORTAR` para el resto de acciones destructivas. Sin el texto exacto no se ejecuta nada.
- **Respaldo y restauración**: exportación JSON de todo el estado local, vista previa de cambios antes de importar y aplicación saneada. El archivo excluye `users`, `session`, `passwordHash`, `salt`, `hash`, `token`, contraseñas y secretos; la importación valida esquema, versión (`v2`), tamaño máximo (2 MB) y tipos antes de mostrar la vista previa. Descarta claves desconocidas con aviso y vuelve a sanear cada clave al persistir.
- **Restablecimiento** de pedidos, listas, alertas, notificaciones, carritos guardados y registros creados en el panel a sus valores de ejemplo, sin tocar cuentas ni catálogo.
- **Deshacer** en memoria de la pestaña (máximo 10 entradas) con historial visible. Cada acción destructiva también ofrece «Deshacer» en el toast accesible; usarlo retira la entrada del historial para evitar reiteraciones.
- **Comparación optimista**: revisiones FNV-1a sobre serialización estable (`stableStringify` / `stateFingerprint`) y escritura CAS (`updateState` + huella esperada). Si otra pestaña cambió el estado, la acción se cancela con aviso en lugar de sobrescribir.
- **«Probar como usuario»**: desde la barra superior del panel se entra con una cuenta demo local de rol `viewer`, se recuerda el rol previo y se muestra una barra fija «MODO PRUEBA». «Volver al panel» restaura la sesión `admin`. Es una simulación local, no un control de acceso.
- Toda escritura relevante queda en auditoría con `who, role, action, entity, entityId, before, after, at`. Los datos exportados siguen siendo demostración: `isDemo: true` y etiqueta «Ejemplo»; no se inventan precios verificados ni datos de tarjeta.

### Archivos principales

- `src/admin-tools.js`: helpers puros de tabla, orden, búsqueda, paginación, selección, columnas, CSV, backup, validación, CAS, huellas, deshacer y confirmaciones.
- `src/admin-tools-session.js`: estado efímero de la sección (selección, columnas, armado, vista previa e historial); nunca se persiste.
- `src/views/admin-table.js`, `src/views/admin-tools-view.js`, `src/views/admin-tools-actions.js`: render y acciones de los cinco datasets.
- `src/demo-play.js`, `src/storage.js` (`demoPlay` saneado sin tokens), `src/main.js` (ruta `adminOnly`, barra fija y delegación de eventos) e `index.html`/`styles.css` (shell y estilos con tokens negro/blanco/dorado).
- `src/views/admin-actions.js` y `src/views/admin-tools-actions.js`: los listeners del contenedor reutilizado resuelven el contexto en cada evento, de modo que las acciones de P2 y P3 siempre apuntan a la sección activa.

### Verificación

- `npm test`: **286/286**; `npm run format`, `npm run lint`, `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Verificación CDP real en Chrome con perfil aislado y móvil 390 px (`up-verify-p3.mjs`): **32/32** comprobaciones. Cubre las 16 rutas, orden con `aria-sort`, búsqueda, columnas, selección, exportación CSV/JSON, borrado con confirmación por número, deshacer desde toast e historial, restablecimiento con `RESTAURAR`, importación validada con `IMPORTAR` y confirmación de que cuentas/sesión sobreviven al respaldo, «Probar como usuario» y regreso al panel. Sin errores JS, sin peticiones externas y sin desbordamiento horizontal.
- Lighthouse móvil con sesión admin sembrada: `#/admin/herramientas` **99 / 96**, `#/` **95 / 96**, `#/admin` **100 / 96** y `#/admin/funciones` **100 / 96** (Performance / Accesibilidad).

## 25. FASE P4 · Endurecimiento del backend de sesiones y auditoría

Esta fase añade un **backend local opcional** de autenticación y auditoría sin cambiar el comportamiento de la demo estática: GitHub Pages sigue usando `localStorage` y las mismas cuentas públicas de prueba. Los endpoints nuevos sólo existen cuando se ejecuta `npm start`.

### Endpoints

| Método | Ruta | Qué hace |
| --- | --- | --- |
| `GET` | `/api/auth/me` | Devuelve `{ ok, authenticated, user, expiresAt, csrfToken, mode: 'backend-demo' }`. Con cookie válida incluye el usuario público (sin hash ni token). |
| `POST` | `/api/auth/register` | Valida nombre, correo y contraseña, crea la cuenta con `scrypt`, abre sesión y responde `201`. Un registro público siempre queda como `viewer`; sólo una sesión `admin` o `ADMIN_TOKEN` puede crear otro `admin`. |
| `POST` | `/api/auth/login` | Verifica la contraseña y abre una sesión nueva. Error uniforme `401` para correo inexistente, cuenta inactiva o contraseña incorrecta. |
| `POST` | `/api/auth/logout` | Invalida la sesión del servidor y borra la cookie. |
| `GET` | `/api/admin/audit?limit=&offset=` | Página de auditoría, más reciente primero, con `entries`, `total`, `limit`, `offset` y `hasMore`. Exige sesión `admin` o `ADMIN_TOKEN`. |
| `GET` | `/api/admin/status` · `/api/admin/health` | Ya existían; ahora aceptan **cookie de sesión `admin`** además de `ADMIN_TOKEN`. |

### Decisiones de seguridad

- **Contraseñas:** `scrypt` con `N=16384`, `r=8`, `p=1`, sal aleatoria de 16 bytes y clave de 64 bytes. Se compara en tiempo constante. Nunca se persiste ni se devuelve la contraseña original.
- **Sesiones:** token aleatorio de 32 bytes, TTL de 7 días y expiración comprobada en cada lectura. En `sessions.local.json` sólo se guarda el **hash SHA-256** del token; el valor en claro vive únicamente en la cookie. Se conserva compatibilidad de lectura con archivos anteriores que tuvieran `token`.
- **Cookie:** `up_session` con `HttpOnly`, `SameSite=Lax`, `Path=/` y `Max-Age`; añade `Secure` cuando hay TLS o `UP_COOKIE_SECURE=1` (útil detrás de un proxy que termina TLS).
- **CSRF/origen:** toda mutación `POST` exige que el header `Origin` coincida con el `Host` **y** un token CSRF de doble cookie: `up_csrf` (legible por JS, `SameSite=Lax`, sin `HttpOnly`) debe coincidir con el header `x-csrf-token`. `/api/auth/me` emite la cookie y login/register/logout rotan el token. Los clientes sin `Origin` (curl/tests) siguen permitidos, pero `SameSite=Lax` limita el envío de cookie desde otros sitios.
- **Fuerza bruta:** rate limit de 20 peticiones por minuto por IP en `/api/auth/*`, con `429` y `Retry-After`. El cuerpo JSON se limita a 8 KB y debe ser un objeto. El login ejecuta `scrypt` incluso cuando el correo no existe (hash de relleno) para no filtrar cuentas por tiempos de respuesta.
- **Escalada de privilegios:** el rol enviado por un registro anónimo se descarta y se fuerza `viewer`. La promoción a `admin` exige una sesión `admin` vigente o `ADMIN_TOKEN`.
- **Archivos locales:** `auth.local.json`, `sessions.local.json` y `audit.local.jsonl` se escriben de forma atómica con modo `0600` (directorio `0700`) y están ignorados por git mediante `data/*.local.json*`. La auditoría es append-only en JSONL.
- **Datos:** la auditoría guarda `action`, `role`, `userId`, `email` y fecha para trazabilidad; no guarda contraseñas, hashes de contraseña ni tokens. Para producción hay que definir retención y base legal conforme a la Ley 19.628/21.719.

### Variables de entorno

Se documentan en `.env.example`:

- `PORT` (por defecto `3100`).
- `ADMIN_TOKEN` (opcional; sin él `/api/admin` responde `401` salvo sesión `admin`).
- `UP_AUTH_DIR` (por defecto `./data`).
- `UP_COOKIE_SECURE=1` cuando el TLS termina en un proxy.
- `UP_AUDIT_MAX_BYTES` (por defecto `1000000`) para la rotación de auditoría.
- `UP_AUTH_RATE_LIMIT` (por defecto `20`) sólo para pruebas automatizadas.

### Qué sigue siendo demo

- El **frontend sigue siendo local por defecto**: `src/auth.js` mantiene PBKDF2 local, cuentas demo y sesión en `localStorage`; desde P5 el backend se activa de forma opt-in con `?auth=backend` (ver §26). Así la demo de Pages no depende de un servidor.
- `npm start` siembra una sola vez las cuentas públicas `admin-demo@ejemplo.cl` y `viewer-demo@ejemplo.cl` con la contraseña pública ya documentada. No son credenciales reales.
- No hay verificación de correo, recuperación de contraseña, 2FA, revocación global ni bloqueo por cuenta; tampoco se usa una base de datos administrada.

### Límites conocidos para producción real

- Los archivos JSON y el rate limit en memoria sirven para **una instancia**; producción requiere PostgreSQL/SQLite administrado, rate limit distribuido, sesiones revocables y respaldo cifrado.
- Migrar a `argon2id`, HTTPS obligatorio, verificación de correo, política de contraseñas y bloqueo progresivo.
- Rotar `ADMIN_TOKEN` y secretos, registrar auditoría en almacenamiento inmutable con retención definida y separar la autorización por rol del cliente.
- Añadir pruebas de carga, monitoreo y alertas; la rotación local `.1` no sustituye una retención inmutable ni un archivado firmado.

### Verificación

- `test/auth-store.test.js`: siembra idempotente, registro/login/logout, expiración, auditoría append-only, hash de token en disco, permisos `0600`, rechazo de contraseñas en claro, límites de entrada y archivos corruptos que no se sobrescriben.
- `test/server-auth.test.js`: register/me/logout/login por HTTP real, cookie `HttpOnly`/`SameSite`, cookie malformada sin `500`, acceso admin por cookie o `ADMIN_TOKEN`, denegación a `viewer`, auditoría, bloqueo de autoascenso a `admin` y rechazo de origen cruzado.
- `npm test`: **297/297**; `npm run format:check`, `npm run lint`, `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- Prueba manual: `npm start`, luego `curl -i http://127.0.0.1:3100/api/auth/me` y `curl -i -X POST http://127.0.0.1:3100/api/auth/login -H 'content-type: application/json' -d '{"email":"admin-demo@ejemplo.cl","password":"ClaveDePrueba123!"}'`. El `Set-Cookie` debe incluir `HttpOnly` y `SameSite=Lax`.
- Regresión CDP (`up-verify-p3.mjs`): **32/32** sobre el servidor con P4, sin errores JS, peticiones externas ni desbordamiento.
- Lighthouse móvil con perfil fresco y sesión admin: `#/` **99 / 96**, `#/admin` **100 / 97** y `#/admin/herramientas` **99 / 97** (Performance / Accesibilidad). Una primera corrida de `#/admin` con el perfil reutilizado midió 75 por un LCP de 8,3 s atribuible a contención de la máquina; la repetición limpia dio 100 / 97.

## 26. FASE P5 · Integración opt-in del frontend con el backend local

La demo de GitHub Pages **no cambia**: sigue arrancando en modo local con `localStorage`, PBKDF2 y las cuentas públicas de prueba. El backend P4 se conecta sólo cuando la persona lo pide expresamente en un servidor local.

### Cómo se activa

- `npm start` y abrir `http://127.0.0.1:3100/?auth=backend`. El modo se guarda en `localStorage` (`up_auth_mode`) y se aplica en las siguientes cargas.
- `?auth=local` vuelve al modo de demostración sin backend y también queda guardado.
- El parámetro `auth` se retira de la URL con `history.replaceState` para no ensuciar el enlace; el hash de la ruta se conserva.
- En `file://` o en `*.github.io` el modo backend se ignora y se fuerza `local`, aunque alguien escriba el parámetro. Los enlaces de cambio de modo aparecen en `#/login`, `#/registro` y en el aviso de cuenta.
- Si el servidor no responde, la app no se queda en blanco: el bootstrap falla de forma segura, la sesión local sigue disponible y el formulario muestra un error accionable.

### Integración del frontend

- `src/auth-mode.js`: resuelve y persiste el modo, detecta contextos estáticos, genera enlaces de cambio y limpia el query.
- `src/auth-backend.js`: cliente mínimo de `/api/auth/me|login|register|logout`. Usa `credentials: 'same-origin'`, timeout de 8 s y nunca lee ni guarda el token de sesión: la cookie `up_session` es `HttpOnly`.
- `state.authBackend` guarda sólo el usuario público (`id`, `name`, `email`, `role`, `active`, `createdAt`) y una sesión sintética `{ token: 'backend-cookie', expiresAt }`. `src/storage.js` la sanea, la descarta si expiró y la borra con «Borrar mis datos».
- `sessionUser` mantiene la prioridad acordada: «Probar como usuario» local si está activo, luego la sesión backend, por último la sesión local normal.
- `#/login`, `#/registro` y `#/cuenta` adaptan textos y acciones al modo activo. El cierre de sesión del backend llama a `/api/auth/logout` y limpia el reflejo local aunque la red falle.
- El carrito, pedidos, favoritos, listas y el panel siguen siendo datos de demostración del navegador. El backend sólo autentica y audita.

### CSRF y respuestas

- Doble cookie: `/api/auth/me` emite `up_csrf` (legible por JS, `SameSite=Lax`, sin `HttpOnly`) y cada mutación `POST` debe enviar el mismo valor en `x-csrf-token`. Login, register y logout rotan el token.
- Las respuestas de sesión incluyen `expiresAt` y `csrfToken`; el cliente toma el token de la cookie, no del body, para evitar divergencias.
- Se mantiene la validación de `Origin` contra `Host`, el cuerpo máximo de 8 KB, el rate limit por IP y el error uniforme de credenciales.
- `#/cuenta/perfil` muestra si la sesión viene del backend o de la demostración local.

### Auditoría paginada y rotación

- `authStore.auditPage({ limit, offset })` lee el archivo activo y el rotado, devuelve como máximo 200 entradas, cuenta el total y calcula `hasMore`. `listAudit()` se conserva como compatibilidad.
- `GET /api/admin/audit?limit=&offset=` expone la página; requiere sesión `admin` o `ADMIN_TOKEN`.
- Cuando `audit.local.jsonl` supera `UP_AUDIT_MAX_BYTES` (1 MB por defecto), se renombra a `audit.local.jsonl.1` antes de seguir escribiendo. El archivo rotado mantiene modo `0600` y también queda ignorado por git.
- La rotación conserva una generación anterior, no un historial infinito. Para producción se requiere almacenamiento inmutable, retención y respaldo cifrado.

### Checklist antes de producción real

- [ ] HTTPS obligatorio, HSTS y cookies `Secure`; `SameSite=Lax` o `Strict` revisado con el flujo real.
- [ ] Base de datos administrada (PostgreSQL/SQLite gestionado) en lugar de JSON locales; migraciones y respaldo cifrado.
- [ ] `argon2id` con parámetros revisados, política de contraseñas, verificación de correo, recuperación y bloqueo progresivo.
- [ ] Rate limit distribuido, revocación global de sesiones, rotación de secretos y `ADMIN_TOKEN` fuera del repositorio.
- [ ] CSRF y `Origin` verificados también detrás del proxy real; CSP ajustada al dominio de producción.
- [ ] Autorización por rol en el backend para cada operación, no sólo en la interfaz.
- [ ] Auditoría inmutable con retención, acceso restringido y base legal conforme a la Ley 19.628/21.719.
- [ ] Monitoreo, alertas, pruebas de carga, dependencias auditadas y revisión de accesibilidad/Lighthouse en el dominio final.
- [ ] Datos personales minimizados, consentimiento explícito y borrado verificable; nunca datos de tarjeta.

### Verificación

- `npm test`: **308/308** en P5 y **310/310** tras las regresiones del cierre final ([§27](#27-cierre-final-del-prototipo)); `npm run format:check`, `npm run lint`, `npm run check-contrast` (**36/36**), `npm run validate-catalog`, `npm run check-freshness` y `git diff --check` en verde. No se ejecutó Prettier sobre `index.html`.
- `test/auth-mode.test.js`: modo local por defecto, backend opt-in persistido, `?auth=local`, contextos estáticos, `stripAuthParam` y enlaces de cambio.
- `test/auth-store.test.js`: rotación a `.1`, permisos `0600`, lectura del archivo rotado y paginación con `total`/`hasMore`.
- `test/server-auth.test.js`: CSRF ausente y distinto, `Origin` cruzado, `csrfToken`/`expiresAt` en las respuestas, cookie `HttpOnly` y auditoría paginada real.
- `test/auth.test.js` y `test/storage.test.js`: prioridad de sesiones y saneado de `authBackend` sin tokens ni cookies.
- Verificación en navegador (CDP, móvil 390 px): **31/31** en activación opt-in, login/registro/logout reales, CSRF, perfil, auditoría paginada y vuelta a modo local; regresión P3 **32/32**. Lighthouse móvil: `#/` **99/96**, `#/admin` **100/97**, `#/admin/herramientas` **99/97** (Performance/Accesibilidad).
- El service worker sube a `up-static-v7` para que quienes ya visitaron la demo reciban los módulos nuevos en lugar de una copia cacheada.

## 28. FASE D1 · Datos y confianza (andamiaje)

Andamiaje de la Fase 1 de roadmap sobre el prototipo. No inventa precios ni fichas reales: mide cobertura con honestidad y deja la infraestructura lista para conectores autorizados.

### Esquema y artefactos

- Migración `db/migrations/007_sku_mapping_reindex.sql`: crea `sku_mapping` (identidad durable por producto/cadena: SKU, GTIN/PLU, `canonical_url`, `fallback_url`, `status`, `confidence`, `checked_at`) y `reindex_queue` (404/410 pendientes, resueltos o agotados).
- `lib/sku-mapping.js`: proyección `offer -> sku_mapping`, cobertura por cadena y `reindexReason()`. Nunca construye URLs por nombre; Coope queda `missing` hasta tener patrón o ficha verificada.
- `scripts/catalog-db.js`: `rebuildSkuMapping()`, `enqueueReindex()`, `processReindexQueue()`, `recordLinkVerification()` y cobertura en `meta.coverage`.
- `schemaVersion` del catálogo: **1.1.0**. Los artefactos derivados se regeneran con `npm run build-catalog`.

### Cobertura actual (demo)

| Métrica | Valor | Objetivo roadmap |
|---|---:|---:|
| Ofertas con URL canónica y SKU válido | 16.7% (30/180, Jumbo) | ≥95% |
| Ofertas enlazables por ficha canónica o búsqueda exacta SKU/GTIN/PLU | 83.3% (150/180) | ≥95% |
| Ofertas sin patrón verificable | 16.7% (30/180, Coope) | 0% |

`npm run validate-catalog` falla si la cobertura enlazable cae bajo el mínimo actual medido (83.3%) para evitar regresiones; también avisa mientras la canónica esté bajo 95%.

### Reindexación automática ante 404

- `GET /api/verify-link` persiste el resultado en `url_queue` y, ante 404/410 no pausado, encola `reindex_queue` y ejecuta `processReindexQueue()` de forma acotada.
- `scripts/verify-links.js` hace lo mismo en modo escritura.
- `npm run reindex -- --dry-run` consume la cola: una ficha canónica rota se degrada a fallback exacto por SKU/GTIN/PLU; si no hay fallback, se marca `exhausted` y se deja en `match_queue` para revisión humana. Nunca se inventa una URL.

### Conectores y TTL

- Registro actual: `UP_RETAILER_API` (feed autorizado genérico), `data/live-prices.json` (archivo local) y Pricto (Jumbo/Santa Isabel/Unimarc, 48 h, requiere `PRICTO_API_KEY=sk_live_...`).
- TTL de feed: `UP_FEED_TTL_MS` (15 min por defecto). TTL de catálogo por fuente: 15 min feeds en vivo, 48 h Pricto. El frontend sigue mostrando “referencial/pendiente” para ofertas sin verificación.
- Para cumplir Fase 1 en producción faltan conectores autorizados para Lider, Tottus y Coope, o fichas canónicas verificadas; la cobertura se debe recalcular con `npm run validate-catalog`.

## 27. Cierre final del prototipo

Auditoría de cierre: **02-12-2026**. Alcance: repositorio completo, dependencias, servidor estático, autenticación de demostración, accesibilidad, gates y demo pública. No se añadió funcionalidad nueva; sólo se corrigieron defectos reales y se puso la documentación al día.

### 27.1 Hallazgos corregidos

| Hallazgo | Riesgo | Corrección |
|---|---|---|
| Una URL con porcentaje malformado (`/%E0%A4%A`) lanzaba `URIError: URI malformed` al decodificar el path | Un solo request tumbaba el proceso Node (`server.js`) | `decodeURIComponent` envuelto en `try/catch`; responde **400** y el servidor sigue vivo. Regresión en `test/server.test.js`. |
| El servidor estático podía servir dotfiles y archivos locales de auth | Exposición de `/.git/*`, `/.env*` y de `data/auth.local.json`, `sessions.local.json`, `audit.local.jsonl[.1]` (hashes y sesiones) | `isPrivateStaticPath()` bloquea segmentos que empiezan por `.` y archivos `*.local.json[jsonl]`; responde **403**. `data/demo.js`, `index.html`, `styles.css` y el resto de assets siguen en **200**. Regresión con 8 rutas privadas. |
| README §14 describía un estado anterior | Documentaba 133 tests, tema claro/amarillo y ausencia de auth/backend/PWA | §14 actualizado a 310 tests, tema negro/blanco/dorado, auth de demostración, backend opt-in y PWA. Este §27 consolida la auditoría. |

### 27.2 Revisión de seguridad

- **Dependencias:** `npm audit --omit=dev` → **0 vulnerabilidades**. Sin dependencias de runtime; sólo `eslint@9` y `prettier@3` como devDependencies. El aviso de deprecación de ESLint 9 es conocido y está registrado en [§9](#9-calidad-y-ci).
- **SSRF:** `/api/verify-link` sólo acepta enlaces de la whitelist (`allowedLink`), sigue redirecciones con `redirect: 'manual'`, valida cada salto, respeta `robots.txt`, aplica timeout y limita la cadena. No hay fetch a URLs arbitrarias del usuario.
- **XSS:** sin `eval`, `new Function` ni `document.write`; los `innerHTML` revisados usan `esc()` o plantillas con datos estáticos. CSP activa (`script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`).
- **Secretos:** no hay claves ni tokens reales versionados. `.gitignore` cubre `data/*.local.json*`, `data/live-prices.json` y los archivos de auditoría; `.env.example` sólo contiene marcadores.
- **Servidor estático:** path traversal codificado responde **403**, `.sqlite` nunca se sirve, los archivos privados responden **403** y una URL malformada responde **400** sin caídas.
- **Auth de demostración:** el modo local usa PBKDF2 en el navegador; el backend opt-in usa cookie `HttpOnly`/`SameSite=Lax`, doble cookie CSRF, validación de `Origin`, rate limit, error uniforme de credenciales y auditoría append-only con permisos `0600`. Sigue siendo demo: el checklist de producción real está en [§26](#26-fase-p5--integración-opt-in-del-frontend-con-el-backend-local).

### 27.3 Gates finales

| Gate | Resultado |
|---|---|
| `npm test` | **310/310** |
| `npm run lint` | verde (sintaxis + ESLint) |
| `npm run format:check` | verde |
| `npx prettier --check styles.css` | verde |
| `npm run check-contrast` | **36/36** pares WCAG AA |
| `npm run validate-catalog` | 30 productos · 180 ofertas · 153 `match_queue` · 150 `url_queue` |
| `npm run check-freshness` | 0 verificadas vencidas · 180 `pending` · procedencia completa |
| `git diff --check` | sin errores de whitespace |
| `npm audit --omit=dev` | **0 vulnerabilidades** |

No se ejecutó Prettier sobre `index.html`; `format:check` no cubre `server.js` ni `README.md`.

### 27.4 Verificación manual y en navegador

- Servidor local con `ADMIN_TOKEN` y `UP_AUTH_DIR` temporal: `/%E0%A4%A` → **400**; `/.env`, `/.git/config`, `/.github/workflows/ci.yml`, `data/*.local.json*` → **403**; `/`, `/index.html`, `/src/main.js`, `/data/demo.js`, `/sw.js` → **200**; `/api/health` sigue respondiendo **200** después de los intentos.
- Traversal codificado (`/%2e%2e%2fpackage.json`, `/..%2fpackage.json`) → **403**; `.sqlite` → **403**. Las rutas `/../package.json` que el parser URL normaliza a `/package.json` sirven un archivo público del repo, igual que en GitHub Pages; no escapan del directorio raíz.
- CDP móvil 390 px: P5 **31/31** (opt-in, login/registro/logout, CSRF, perfil, auditoría paginada, vuelta a local) y regresión P3 **32/32**; sin errores JS, sin peticiones externas y sin desbordamiento horizontal.
- Lighthouse móvil con perfil limpio y sesión admin: `#/` **93 / 96**, `#/admin` **100 / 97**, `#/admin/herramientas` **98 / 97** (Performance / Accesibilidad). Una corrida anterior de `#/` había medido 99; la variación es de la VM y ambos resultados superan los umbrales de **≥90 / ≥95**.

### 27.5 Límites y siguiente paso

- El prototipo sigue sin precios reales, PSP, DTE ni logística: el checkout y el comprobante son simulados. La sincronización con Pricto requiere una key `sk_live_` del usuario y no se ejecuta en CI.
- La autenticación es de demostración; el backend local es opt-in y guarda JSON locales ignorados por git. Para producción faltan HTTPS/HSTS, base de datos administrada, `argon2id`, verificación de correo, rate limit distribuido, autorización por rol en backend y auditoría inmutable.
- La demo pública de GitHub Pages se mantiene en modo local con `localStorage`; no depende del backend. El siguiente paso de producto es conseguir datos autorizados y reemplazar la capa demo por feeds reales, sin relajar los gates de este cierre.
