/** Render de las secciones operativas del panel (FASE P2). */
import { esc } from '../utils.js';
import { CHAIN_IDS, STORES } from '../config.js';
import { state as appState } from '../state.js';
import { DEMO_PROMOS, DEMO_BANK_BENEFITS } from '../demo-content.js';
import { REPORT_REASONS, REPORT_STATUSES, reportHistoryFor } from '../reports.js';
import { auditMarkup, auditJson } from '../admin.js';
import { renderHerramientas } from './admin-tools-view.js';
import {
  adminKpis,
  chainCoverage,
  attentionItems,
  featureInventory,
  dataQuality,
  analyticsSummary,
  orderMetrics,
  systemHealth,
  safeUsers,
  auditFilters,
  promoAlerts,
  benefitAlerts,
} from '../admin-data.js';

const money = (value) =>
  new Intl.NumberFormat('es-CL', {
    style: 'currency',
    currency: 'CLP',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

const date = (iso) =>
  iso && Number.isFinite(Date.parse(iso))
    ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium' }).format(new Date(iso))
    : '—';

const badge = (label, tone = 'neutral') =>
  `<span class="up-admin-badge" data-tone="${esc(tone)}">${esc(label)}</span>`;

function card(title, eyebrow, body, { id = '', head = '' } = {}) {
  return `<section class="up-admin-card" ${id ? `aria-labelledby="${id}"` : ''}>
    <div class="up-admin-card-head"><div>
      <span class="up-eyebrow">${esc(eyebrow)}</span>
      <h2 ${id ? `id="${id}"` : ''}>${esc(title)}</h2>
    </div>${head}</div>
    ${body}
  </section>`;
}

function table(caption, headers, rows) {
  const body = Array.isArray(rows)
    ? rows
        .map((cells) =>
          typeof cells === 'string'
            ? cells
            : `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`
        )
        .join('')
    : String(rows || '');
  if (!body) return '<p class="up-text-muted">Sin datos para mostrar.</p>';
  return `<div class="up-table-wrap"><table class="up-data-table">
    <caption>${esc(caption)}</caption>
    <thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

function productsOf() {
  return Array.isArray(appState.products) ? appState.products : [];
}

function demoStores() {
  return globalThis.window?.UP_DEMO_DATA?.stores || [];
}

export function renderResumen(state) {
  const products = productsOf();
  const kpi = adminKpis(state, products, { staleDays: state.settings?.staleDays || 7 });
  const cards = [
    ['Productos', kpi.products],
    ['Ofertas verificadas', `${kpi.verifiedPct}%`],
    ['Enlaces rotos', kpi.brokenLinks],
    ['Precios desactualizados', kpi.stalePrices],
    ['Pedidos de prueba', kpi.testOrders],
    ['Usuarios', kpi.users],
    ['Reportes abiertos', kpi.openReports],
    ['Alertas activas', kpi.activeAlerts],
  ];
  const coverage = chainCoverage(state, products);
  const max = Math.max(1, ...coverage.map((item) => item.withPrice));
  const bars = coverage
    .map(
      (item) => `<li class="up-admin-bar-row">
        <span>${esc(item.label)}</span>
        <svg viewBox="0 0 100 12" role="img" aria-label="${esc(item.label)}: ${item.withPrice} productos con precio">
          <rect width="100" height="12" class="up-admin-bar-bg" />
          <rect width="${(item.withPrice / max) * 100}" height="12" class="up-admin-bar-fill" />
        </svg>
        <strong>${item.withPrice}</strong>
      </li>`
    )
    .join('');
  const attention = attentionItems(state, products)
    .map(
      (item) => `<li>${badge(item.level === 'ok' ? 'OK' : 'Revisar', item.level)}
        <a href="${item.route}">${esc(item.label)}</a></li>`
    )
    .join('');
  const recent = (state.audit || []).slice(-5).reverse();
  return `
    <div class="up-admin-kpis">${cards
      .map(
        ([label, value]) => `<div class="up-admin-kpi">
          <span class="up-eyebrow">${esc(label)}</span><strong>${esc(String(value))}</strong>
        </div>`
      )
      .join('')}</div>
    ${card(
      'Cobertura por cadena',
      'CATÁLOGO',
      `<ul class="up-admin-bars">${bars}</ul>
      <p class="up-text-muted">Conteo de productos con precio publicado. Ningún precio «Sin confirmar» se cuenta como verificado.</p>`
    )}
    ${card('Requiere atención', 'PRIORIDAD', `<ul class="up-admin-attention">${attention}</ul>`)}
    ${card('Actividad reciente', 'AUDITORÍA', auditMarkup({ ...state, audit: recent }))}
    ${card('Acceso demo', 'CUENTAS PÚBLICAS', `<p class="up-text-muted">Usa las cuentas de prueba documentadas en el README. Este panel no protege datos reales.</p>`)}
  `;
}

export function renderFunciones(state) {
  const inventory = featureInventory(state.flags, state.adminQa);
  const rows = inventory.map(
    (item) => `<tr>
      <td><strong>${esc(item.label)}</strong><br><small>${esc(item.description)}</small></td>
      <td><code>${esc(item.route)}</code></td>
      <td>${badge(item.status, item.status === 'activa' ? 'ok' : item.status === 'beta' ? 'warning' : 'neutral')}</td>
      <td>${esc(item.dependencies || '—')}</td>
      <td><button type="button" class="up-btn-secondary" data-open-feature="${esc(item.id)}" ${item.enabled ? '' : 'disabled'}>Abrir</button></td>
      <td><label class="up-switch"><input type="checkbox" data-flag-toggle="${esc(item.id)}" ${item.enabled ? 'checked' : ''}><span>Activa</span></label></td>
      <td>
        <label><input type="checkbox" data-qa-pass="${esc(item.id)}" ${item.qaPassed ? 'checked' : ''}> QA OK</label>
        <input type="date" data-qa-date="${esc(item.id)}" value="${esc((item.lastTestedAt || '').slice(0, 10))}" aria-label="Última prueba de ${esc(item.label)}">
      </td>
    </tr>`
  );
  return `${card(
    'Explorador de funcionalidades',
    `${inventory.length} FUNCIONES`,
    `
    <p>Las flags se guardan en este navegador y registran un evento <code>flag_changed</code> y una entrada de auditoría. Desactivar una función la oculta sin errores.</p>
    ${table('Funciones de la web y su estado local', ['Función', 'Ruta', 'Estado', 'Dependencias', 'Abrir', 'Flag', 'QA manual'], rows)}
  `
  )}`;
}

export function renderCatalogo(state) {
  const products = productsOf();
  const q = String(state.adminQuery || '');
  const category = String(state.adminCategory || '');
  const filtered = products.filter((product) => {
    if (q && !`${product.name} ${product.id}`.toLowerCase().includes(q.toLowerCase())) return false;
    if (category && product.category !== category) return false;
    return true;
  });
  const categories = [...new Set(products.map((item) => item.category))].sort((a, b) =>
    a.localeCompare(b, 'es')
  );
  const rows = filtered.slice(0, 30).map(
    (product) => `<tr>
      <td><strong>${esc(product.name)}</strong><br><small>${esc(product.id)}</small></td>
      <td>${esc(product.category)}</td>
      <td>${CHAIN_IDS.filter((id) => product.skus?.[id]).length}</td>
      <td>${badge(product.description ? 'Con descripción' : 'Sin descripción', product.description ? 'ok' : 'warning')}</td>
      <td><button type="button" class="up-btn-secondary" data-product-detail="${esc(product.id)}" aria-expanded="false">Ver ofertas</button></td>
    </tr>
    <tr hidden data-product-row="${esc(product.id)}"><td colspan="5">
      <div class="up-admin-offers">${CHAIN_IDS.filter((id) => product.skus?.[id])
        .map((id) => {
          const sku = product.skus[id];
          return `<div class="up-admin-offer"><strong>${esc(STORES[id].name)}</strong>
            <span>${money(product.prices?.[id])}</span>
            <span>SKU ${esc(sku.sku || '—')} · ${esc(sku.status || 'pending')}</span>
            <span>${esc(date(sku.verifiedAt))}</span>
            <button type="button" class="up-btn-secondary" data-verify-offer="${esc(product.id)}|${esc(id)}">Verificar ahora</button>
            <button type="button" class="up-btn-secondary" data-break-offer="${esc(product.id)}|${esc(id)}">Marcar roto</button>
          </div>`;
        })
        .join('')}</div>
    </td></tr>`
  );
  return `${card(
    'Catálogo local',
    `${filtered.length} PRODUCTOS`,
    `
    <form class="up-admin-filters" data-catalog-filter>
      <label>Buscar <input name="q" value="${esc(q)}" placeholder="Nombre o ID"></label>
      <label>Categoría <select name="category"><option value="">Todas</option>${categories
        .map(
          (item) =>
            `<option value="${esc(item)}" ${item === category ? 'selected' : ''}>${esc(item)}</option>`
        )
        .join('')}</select></label>
      <button type="submit" class="up-btn-primary">Filtrar</button>
    </form>
    <p class="up-text-muted">Página 1 de ${Math.max(1, Math.ceil(filtered.length / 30))}. Los datos son de demostración.</p>
    ${table('Productos y ofertas por cadena', ['Producto', 'Categoría', 'Cadenas', 'Descripción', 'Detalle'], rows)}
  `
  )}`;
}

export function renderDatos(state) {
  const quality = dataQuality(state, productsOf(), { staleDays: state.settings?.staleDays || 7 });
  const matrixRows = quality.matrix.slice(0, 30).map(
    (row) =>
      `<tr><th scope="row">${esc(row.name)}</th>${CHAIN_IDS.map(
        (id) => `<td class="up-admin-heat" data-tone="${esc(row.chains[id]?.tone || 'none')}">
        ${esc(row.chains[id]?.tone || '—')}</td>`
      ).join('')}</tr>`
  );
  return `
    ${card(
      'Matriz de mapeo',
      'PRODUCTO × CADENA',
      table(
        'Estados: verified, pending, stale y broken.',
        ['Producto', ...CHAIN_IDS.map((id) => STORES[id].name)],
        matrixRows
      ) +
        `<ul class="up-admin-legend">${['verified', 'pending', 'stale', 'broken']
          .map((tone) => `<li>${badge(tone, tone)}</li>`)
          .join('')}</ul>`
    )}
    ${card(
      'Coincidencias pendientes',
      `${quality.matchQueue.length} EN COLA`,
      table(
        'Productos sin URL de ficha detectados en el catálogo local.',
        ['Producto', 'Cadena', 'GTIN', 'Motivo'],
        quality.matchQueue
          .slice(0, 12)
          .map((item) => [
            esc(item.productName),
            esc(STORES[item.chain]?.name || item.chain),
            esc(item.gtin || '—'),
            esc(item.reason),
          ])
      ) +
        `<button type="button" class="up-btn-secondary" data-demo-action="reverificar">Reverificar enlaces</button>
      <button type="button" class="up-btn-secondary" data-demo-action="sincronizar">Sincronizar cadena (límite ${esc(state.settings?.syncLimit || 50)})</button>`
    )}
    ${card(
      'Precios atípicos',
      `${quality.outliers.length} DESVÍOS`,
      table(
        `Desvío mayor al ${esc(state.settings?.outlierPct || 40)}% de la mediana.`,
        ['Producto', 'Cadena', 'Precio', 'Mediana', 'Desvío'],
        quality.outliers
          .slice(0, 12)
          .map((item) => [
            esc(item.productName),
            esc(STORES[item.chain]?.name || item.chain),
            money(item.price),
            money(item.median),
            `${item.deviationPct}%`,
          ])
      )
    )}
    ${card(
      'Enlaces rotos y sincronización',
      `${quality.brokenLinks.length} ENLACES`,
      table(
        'Enlaces marcados como rotos en el catálogo local.',
        ['Producto', 'Cadena'],
        quality.brokenLinks.slice(0, 12).map((item) => [esc(item.productName), esc(item.chain)])
      ) +
        `<p class="up-text-muted">Trabajos registrados: ${quality.jobs.length}. La importación CSV se valida antes de aplicar cambios.</p>`
    )}
  `;
}

export function renderReportes(state) {
  const filter = String(state.adminReportStatus || 'abierto');
  const filtered = (state.reports || []).filter(
    (report) => filter === 'todos' || report.status === filter
  );
  const rows = filtered.map(
    (report) => `<tr>
      <td>${esc(report.id)}</td>
      <td>${esc(report.productId)}</td>
      <td>${esc(report.chain)}</td>
      <td>${esc(REPORT_REASONS.find((item) => item.value === report.reason)?.label || report.reason)}</td>
      <td>${badge(report.status, report.status === 'aceptado' ? 'ok' : report.status === 'rechazado' ? 'neutral' : 'warning')}</td>
      <td>${esc(date(report.createdAt))}</td>
      <td>${
        report.status === 'abierto'
          ? `<button type="button" class="up-btn-primary" data-report-action="aceptar|${esc(report.id)}">Aceptar</button>
           <button type="button" class="up-btn-secondary" data-report-action="rechazar|${esc(report.id)}">Rechazar</button>`
          : '—'
      }</td>
    </tr>`
  );
  const history = (
    state.adminReportProduct ? reportHistoryFor(state, state.adminReportProduct) : []
  )
    .map(
      (item) => `<li>${esc(item.status)} · ${esc(item.reason)} · ${esc(date(item.createdAt))}</li>`
    )
    .join('');
  return `${card(
    'Cola de moderación',
    `${filtered.length} REPORTES`,
    `
    <form class="up-admin-filters" data-report-filter>
      <label>Estado <select name="status">${[
        'abierto',
        ...REPORT_STATUSES.filter((s) => s !== 'abierto'),
        'todos',
      ]
        .map(
          (item) =>
            `<option value="${esc(item)}" ${item === filter ? 'selected' : ''}>${esc(item)}</option>`
        )
        .join('')}</select></label>
      <button type="submit" class="up-btn-primary">Filtrar</button>
    </form>
    <p class="up-text-muted">Aceptar marca la oferta como <code>pending</code> y dispara una reverificación local. Rechazar exige motivo.</p>
    ${table('Reportes de precio incorrecto', ['ID', 'Producto', 'Cadena', 'Motivo', 'Estado', 'Fecha', 'Acciones'], rows)}
    <form data-report-history-form class="up-admin-filters">
      <label>Producto <input name="productId" value="${esc(state.adminReportProduct || '')}" placeholder="ID del producto"></label>
      <button type="submit" class="up-btn-secondary">Ver historial</button>
    </form>
    ${history ? `<ul class="up-admin-kv">${history}</ul>` : ''}
  `
  )}`;
}

function allPromotions(state) {
  const custom = Array.isArray(state.adminPromotions) ? state.adminPromotions : [];
  return [...DEMO_PROMOS, ...custom];
}

export function renderOfertas(state) {
  const items = allPromotions(state);
  const expiring = promoAlerts(items);
  const rows = items.map(
    (item) => `<tr>
      <td>${esc(item.title)} ${item.isDemo ? badge('Ejemplo', 'warning') : ''}</td>
      <td>${esc(item.chain)}</td><td>${esc(item.type)}</td><td>${esc(item.period || '—')}</td>
      <td>${esc(item.status || 'demo')}</td>
      <td>${expiring.some((x) => x.id === item.id) ? badge('Vence en 48 h', 'warning') : '—'}</td>
      <td><button type="button" class="up-btn-secondary" data-admin-edit="promotion|${esc(item.id)}">Editar</button>
          <button type="button" class="up-btn-secondary" data-admin-delete="promotion|${esc(item.id)}">Baja</button></td>
    </tr>`
  );
  return `${card(
    'Ofertas y eventos',
    `${items.length} REGISTROS`,
    `
    <p>Los registros de ejemplo son ficticios y llevan etiqueta «Ejemplo». No constituyen ofertas comerciales.</p>
    ${table('Calendario editorial de demostración', ['Título', 'Cadena', 'Tipo', 'Vigencia', 'Estado', 'Aviso', 'Acciones'], rows)}
    <form data-admin-create="promotion" class="up-admin-form">
      <h3>Nueva promoción de prueba</h3>
      <label>Título <input name="title" required maxlength="160"></label>
      <label>Cadena <select name="chain">${CHAIN_IDS.map((id) => `<option value="${esc(id)}">${esc(STORES[id].name)}</option>`).join('')}</select></label>
      <label>Tipo <select name="type"><option>oferta</option><option>evento</option></select></label>
      <label>Vigencia (YYYY-MM-DD) <input name="start" type="date" required><input name="end" type="date" required></label>
      <label>Regla de precio / condiciones <textarea name="conditions" maxlength="500"></textarea></label>
      <label>Fuente <input name="source" maxlength="160"></label>
      <button type="submit" class="up-btn-primary">Guardar como ejemplo</button>
      <p class="up-admin-form-status" role="status" aria-live="polite"></p>
    </form>
  `
  )}`;
}

function allBenefits(state) {
  const custom = Array.isArray(state.adminBenefits) ? state.adminBenefits : [];
  return [...DEMO_BANK_BENEFITS, ...custom];
}

export function renderTarjetas(state) {
  const items = allBenefits(state);
  const stale = benefitAlerts(items);
  const rows = items.map(
    (item) => `<tr>
      <td>${esc(item.bank || 'Banco ejemplo')}</td>
      <td>${esc(item.title)} ${item.isDemo ? badge('Ejemplo', 'warning') : ''}</td>
      <td>${esc(item.chain || 'Varias cadenas')}</td>
      <td>${esc(item.status || 'demo')}</td>
      <td>${esc(date(item.verifiedAt))}</td>
      <td>${stale.some((x) => x.id === item.id) ? badge('Sin verificar 30 d', 'warning') : '—'}</td>
      <td><button type="button" class="up-btn-secondary" data-admin-delete="benefit|${esc(item.id)}">Baja</button></td>
    </tr>`
  );
  return `${card(
    'Beneficios bancarios',
    `${items.length} REGISTROS`,
    `
    <p class="up-test-notice"><strong>SOLO INFORMACIÓN</strong><span>UP nunca pide número de tarjeta, vencimiento ni CVV. Los beneficios son ilustrativos.</span></p>
    ${table('Beneficios de demostración', ['Banco', 'Beneficio', 'Cadena', 'Estado', 'Verificado', 'Aviso', 'Acciones'], rows)}
    <form data-admin-create="benefit" class="up-admin-form">
      <h3>Nuevo beneficio de prueba</h3>
      <label>Banco <input name="bank" required maxlength="120"></label>
      <label>Título <input name="title" required maxlength="160"></label>
      <label>Cadena <input name="chain" maxlength="80"></label>
      <label>Porcentaje / tope y días <input name="conditions" maxlength="300"></label>
      <label>Vigencia <input name="period" maxlength="120"></label>
      <button type="submit" class="up-btn-primary">Guardar como ejemplo</button>
      <p class="up-admin-form-status" role="status" aria-live="polite"></p>
    </form>
  `
  )}`;
}

export function renderTiendas(state) {
  const items = [...demoStores(), ...(Array.isArray(state.adminStores) ? state.adminStores : [])];
  const rows = items.slice(0, 40).map(
    (item) => `<tr>
      <td>${esc(item.name)}</td><td>${esc(STORES[item.chain]?.name || item.chain || '—')}</td>
      <td>${esc(item.comuna || '—')}</td>
      <td>${esc(item.type || '—')}</td>
      <td>${esc(item.source || 'Ejemplo')}</td>
      <td><button type="button" class="up-btn-secondary" data-store-preview="${esc(item.id)}">Ver en mapa</button></td>
    </tr>`
  );
  return `${card(
    'Sucursales',
    `${items.length} REGISTROS`,
    `
    <p>Las coordenadas se validan antes de guardar. El origen «ejemplo» se muestra siempre etiquetado.</p>
    ${table('Sucursales de demostración', ['Nombre', 'Cadena', 'Comuna', 'Tipo', 'Origen', 'Mapa'], rows)}
    <div id="admin-store-preview" class="up-admin-map-preview" aria-live="polite"></div>
    <form data-admin-create="store" class="up-admin-form">
      <h3>Nueva sucursal de prueba</h3>
      <label>Nombre <input name="title" required maxlength="160"></label>
      <label>Cadena <select name="chain">${CHAIN_IDS.map((id) => `<option value="${esc(id)}">${esc(STORES[id].name)}</option>`).join('')}</select></label>
      <label>Comuna <input name="comuna" maxlength="80"></label>
      <label>Latitud <input name="lat" type="number" step="any" min="-90" max="90"></label>
      <label>Longitud <input name="lng" type="number" step="any" min="-180" max="180"></label>
      <label>Origen <select name="source"><option>ejemplo</option><option>oficial</option><option>OpenStreetMap</option></select></label>
      <button type="submit" class="up-btn-primary">Guardar como ejemplo</button>
      <p class="up-admin-form-status" role="status" aria-live="polite"></p>
    </form>
  `
  )}`;
}

export function renderPedidos(state) {
  const metrics = orderMetrics(state.orders);
  const rows = (state.orders || []).map(
    (order) => `<tr>
      <td>${esc(order.id)} ${order.isDemo ? badge('Ejemplo', 'warning') : ''}</td>
      <td>${esc(date(order.createdAt))}</td>
      <td>${esc(order.status)}</td>
      <td>${order.storeGroups?.length || 0}</td>
      <td>${money(order.grandTotal)}</td>
      <td>
        <select data-order-status="${esc(order.id)}" aria-label="Estado simulado de ${esc(order.id)}">
          ${['confirmado', 'preparando', 'en camino', 'entregado']
            .map((item) => `<option ${order.status === item ? 'selected' : ''}>${item}</option>`)
            .join('')}
        </select>
        <button type="button" class="up-btn-secondary" data-order-detail="${esc(order.id)}">Detalle</button>
      </td>
    </tr>`
  );
  const days = metrics.byDay
    .map((item) => `<li>${esc(item.day)}: ${item.value} pedido(s)</li>`)
    .join('');
  return `${card(
    'Pedidos de prueba',
    `${metrics.count} PEDIDOS`,
    `
    <div class="up-admin-kpis">
      <div class="up-admin-kpi"><span class="up-eyebrow">Ticket promedio</span><strong>${money(metrics.averageTicket)}</strong></div>
      <div class="up-admin-kpi"><span class="up-eyebrow">Ahorro promedio</span><strong>${money(metrics.averageSavings)}</strong></div>
    </div>
    <ul class="up-admin-kv">${days || '<li>Sin pedidos registrados.</li>'}</ul>
    ${table('Pedidos y estados simulados', ['ID', 'Fecha', 'Estado', 'Subpedidos', 'Total', 'Acciones'], rows)}
    <button type="button" class="up-btn-secondary" data-demo-action="reiniciar-pedidos">Reiniciar demostración</button>
    <div id="admin-order-detail" aria-live="polite"></div>
  `
  )}`;
}

export function renderUsuarios(state) {
  const rows = safeUsers(state.users).map(
    (user) => `<tr>
      <td>${esc(user.name || '—')}</td><td>${esc(user.email)}</td>
      <td>${badge(user.role, user.role === 'admin' ? 'ok' : 'neutral')}</td>
      <td>${user.active ? 'Activa' : 'Desactivada'}</td>
      <td>
        <button type="button" class="up-btn-secondary" data-user-role="${esc(user.id)}|${user.role === 'admin' ? 'viewer' : 'admin'}">Cambiar rol</button>
        <button type="button" class="up-btn-secondary" data-user-active="${esc(user.id)}|${user.active}">${user.active ? 'Desactivar' : 'Activar'}</button>
        <button type="button" class="up-btn-secondary" data-user-reset="${esc(user.id)}">Restablecer sesión</button>
        <button type="button" class="up-btn-secondary" data-user-delete="${esc(user.id)}">Borrar datos</button>
      </td>
    </tr>`
  );
  return `${card(
    'Cuentas de prueba',
    `${rows.length} USUARIOS`,
    `
    <p class="up-test-notice"><strong>NUNCA SE MUESTRAN CONTRASEÑAS NI HASHES</strong><span>Borrar datos elimina la información personal local y conserva los pedidos etiquetados «Ejemplo».</span></p>
    ${table('Cuentas locales', ['Nombre', 'Correo', 'Rol', 'Estado', 'Acciones'], rows)}
  `
  )}`;
}

export function renderAnalitica(state, { from = '', to = '' } = {}) {
  const summary = analyticsSummary(state.analytics, { from, to });
  const rank = (items) =>
    items.length
      ? `<ul class="up-admin-kv">${items
          .slice(0, 8)
          .map((item) => `<li>${esc(item.label)} · ${item.value}</li>`)
          .join('')}</ul>`
      : '<p class="up-text-muted">Sin eventos en el rango.</p>';
  const max = Math.max(1, ...summary.funnel.map((item) => item.value));
  const funnel = summary.funnel
    .map(
      (item) => `<li>${esc(item.label)} <strong>${item.value}</strong>
        <svg viewBox="0 0 100 8" role="img" aria-label="${esc(item.label)}: ${item.value}">
          <rect width="${(item.value / max) * 100}" height="8" class="up-admin-bar-fill" />
        </svg></li>`
    )
    .join('');
  return `${card(
    'Eventos locales',
    `${summary.total} EVENTOS`,
    `
    <p>Sin correos, nombres ni identificadores personales. Exporta CSV para revisar los eventos agregados.</p>
    <form class="up-admin-filters" data-analytics-filter>
      <label>Desde <input type="date" name="from" value="${esc(from)}"></label>
      <label>Hasta <input type="date" name="to" value="${esc(to)}"></label>
      <button type="submit" class="up-btn-primary">Aplicar rango</button>
      <button type="button" class="up-btn-secondary" data-analytics-export>Exportar CSV</button>
    </form>
    <div class="up-admin-columns">
      <div><h3>Búsquedas frecuentes</h3>${rank(summary.searches)}</div>
      <div><h3>Sin resultado</h3>${rank(summary.noResults)}</div>
      <div><h3>Productos vistos</h3>${rank(summary.productsViewed)}</div>
      <div><h3>Agregados al carrito</h3>${rank(summary.productsAdded)}</div>
      <div><h3>Clics en tienda</h3>${rank(summary.storeClicks)}</div>
      <div><h3>Uso de filtros y listas</h3>${rank([...summary.filters, ...summary.lists])}</div>
    </div>
    <h3>Embudo</h3><ul class="up-admin-bars">${funnel}</ul>
  `
  )}`;
}

export function renderAlertas(state) {
  const rows = (state.alerts || []).map(
    (item) => `<tr>
      <td>${esc(item.productId)}</td><td>${esc(item.chain)}</td>
      <td>${money(item.targetPrice)}</td>
      <td>${badge(item.active === false ? 'pausada' : 'activa', item.active === false ? 'neutral' : 'ok')}</td>
      <td><button type="button" class="up-btn-secondary" data-alert-toggle="${esc(item.id)}">${item.active === false ? 'Activar' : 'Pausar'}</button></td>
    </tr>`
  );
  const notifications = (state.notifications || [])
    .map((item) => `<li>${esc(item.message || 'Aviso de precio')} · ${esc(date(item.at))}</li>`)
    .join('');
  return `${card(
    'Alertas de precio',
    `${rows.length} ALERTAS`,
    `
    ${table('Alertas locales', ['Producto', 'Cadena', 'Objetivo', 'Estado', 'Acción'], rows)}
    <h3>Notificaciones</h3><ul class="up-admin-kv">${notifications || '<li>Sin notificaciones.</li>'}</ul>
  `
  )}`;
}

export function renderConfig(state) {
  const s = state.settings || {};
  const fields = [
    ['staleDays', 'Días para considerar precio desactualizado', 1, 365],
    ['outlierPct', 'Desvío considerado atípico (%)', 5, 95],
    ['maxReportsPerHour', 'Máximo de reportes por hora', 1, 20],
    ['syncLimit', 'Límite de sincronización', 1, 500],
    ['noticeVersion', 'Versión del aviso de «Modo prueba»', 1, 999],
  ];
  return `${card(
    'Umbrales del prototipo',
    'CONFIGURACIÓN LOCAL',
    `
    <form data-config-form class="up-admin-form">
      ${fields
        .map(
          ([key, label, min, max]) => `<label>${esc(label)}
            <input name="${esc(key)}" type="number" min="${min}" max="${max}" value="${esc(s[key] ?? '')}" required></label>`
        )
        .join('')}
      <button type="submit" class="up-btn-primary">Guardar cambios</button>
      <p class="up-admin-form-status" role="status" aria-live="polite"></p>
    </form>
    ${card('Fee UP', 'SOLO LECTURA', '<p><strong>1%</strong> sobre el subtotal de productos. No se edita desde el panel.</p>')}
    <p class="up-text-muted">Cada cambio pide confirmación y queda en la auditoría.</p>
  `
  )}`;
}

export function renderSalud(state, { health = null } = {}) {
  const diag = systemHealth(state, productsOf(), { health });
  return `${card(
    'Salud del sistema',
    'DIAGNÓSTICO LOCAL',
    `
    <ul class="up-admin-kv">
      <li><strong>/api/health</strong>: ${esc(health ? 'disponible' : 'no disponible en demo estática')}</li>
      <li><strong>Esquema</strong>: v${esc(String(diag.schemaVersion))}</li>
      <li><strong>Tamaño local</strong>: ${diag.localBytes} bytes</li>
      <li><strong>Contraste</strong>: ${esc(diag.lastContrast || 'Pendiente de ejecutar en CI')}</li>
      <li><strong>Pruebas</strong>: ${esc(diag.lastTests || 'Pendiente de ejecutar en CI')}</li>
    </ul>
    <h3>Errores recientes capturados</h3>
    <ul class="up-admin-kv">${
      diag.errors.length
        ? diag.errors
            .map((item) => `<li>${esc(item.message)} · ${esc(date(item.at))}</li>`)
            .join('')
        : '<li>Sin errores capturados en este navegador.</li>'
    }</ul>
    <button type="button" class="up-btn-primary" data-diagnostic-download>Descargar diagnóstico</button>
    <details class="up-admin-json"><summary>Ver JSON del diagnóstico</summary><pre>${esc(JSON.stringify(diag, null, 2))}</pre></details>
  `
  )}`;
}

export function renderAuditoria(state, filters = {}) {
  const entries = auditFilters([...(state.audit || [])].reverse(), filters);
  const rows = entries.map(
    (item) => `<tr>
      <td>${esc(date(item.at))}</td><td>${esc(item.who)}</td><td>${esc(item.role)}</td>
      <td>${esc(item.action)}</td><td>${esc(item.entity)}</td>
      <td><code>${esc(JSON.stringify(item.before))} → ${esc(JSON.stringify(item.after))}</code></td>
    </tr>`
  );
  return `${card(
    'Registro de auditoría',
    `${entries.length} ENTRADAS`,
    `
    <form class="up-admin-filters" data-audit-filter>
      <label>Usuario <input name="who" value="${esc(filters.who || '')}"></label>
      <label>Acción <input name="action" value="${esc(filters.action || '')}"></label>
      <label>Desde <input type="date" name="from" value="${esc(filters.from || '')}"></label>
      <label>Hasta <input type="date" name="to" value="${esc(filters.to || '')}"></label>
      <button type="submit" class="up-btn-primary">Filtrar</button>
      <button type="button" class="up-btn-secondary" data-audit-export>Exportar JSON</button>
    </form>
    ${table('Escrituras locales', ['Fecha', 'Quién', 'Rol', 'Acción', 'Entidad', 'Antes → después'], rows)}
    <details class="up-admin-json"><summary>Ver JSON exportable</summary><pre>${esc(auditJson(state))}</pre></details>
    <p id="admin-audit-status" role="status" aria-live="polite"></p>
  `
  )}`;
}

export function adminSectionHtml(sectionId, state, options = {}) {
  switch (sectionId) {
    case 'resumen':
      return renderResumen(state);
    case 'funciones':
      return renderFunciones(state);
    case 'catalogo':
      return renderCatalogo(state);
    case 'datos':
      return renderDatos(state);
    case 'reportes':
      return renderReportes(state);
    case 'ofertas':
      return renderOfertas(state);
    case 'tarjetas':
      return renderTarjetas(state);
    case 'tiendas':
      return renderTiendas(state);
    case 'pedidos':
      return renderPedidos(state);
    case 'usuarios':
      return renderUsuarios(state);
    case 'analitica':
      return renderAnalitica(state, options);
    case 'alertas':
      return renderAlertas(state);
    case 'config':
      return renderConfig(state);
    case 'salud':
      return renderSalud(state, options);
    case 'auditoria':
      return renderAuditoria(state, options);
    case 'herramientas':
      return renderHerramientas(state, options);
    default:
      return renderResumen(state);
  }
}
