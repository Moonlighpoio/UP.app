/**
 * UP · Derivadores puros del panel (FASE P2).
 * Reciben estado + catálogo y devuelven datos listos para renderizar.
 * Sin DOM, sin localStorage, sin secretos y sin inventar datos reales.
 */
import { CHAIN_IDS, STORES } from './config.js';
import { effectiveSkuStatus, REPORT_STATUSES } from './reports.js';
import { freshnessFor, isVerifiedFresh } from './freshness.js';
import { FEATURES, normalizeFlags, isFeatureEnabled } from './flags.js';
import { FEATURE_DETAILS } from './feature-details.js';

const DAY_MS = 24 * 60 * 60 * 1000;

const finiteNumber = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const labelForChain = (id) => STORES[id]?.name || id;
const isDemoItem = (item) => item?.isDemo === true || item?.status === 'demo';

/** Convierte un valor a CSV con comillas cuando hace falta; evita inyección de fórmulas. */
export function csvCell(value) {
  if (value == null) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(headers, rows) {
  return [headers.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))].join(
    '\n'
  );
}

/** Normaliza la fecha de verificación de una oferta del catálogo. */
function skuAt(product, chainId) {
  const sku = product?.skus?.[chainId];
  return sku?.priceCapturedAt || sku?.verifiedAt || null;
}

function skuStatus(state, product, chainId) {
  const status = product?.skus?.[chainId]?.status || 'pending';
  return effectiveSkuStatus(state, product?.id, chainId, status);
}

function isBrokenSku(sku) {
  if (!sku) return false;
  const status = String(sku.status || '').toLowerCase();
  return status === 'broken' || status === 'roto' || sku.broken === true || sku.url === 'broken';
}

/**
 * KPI del resumen. Los conteos de ofertas se calculan sobre las 180 ofertas
 * del catálogo cargado; ningún dato de ejemplo se presenta como verificado.
 */
export function adminKpis(state, products, { now = Date.now(), staleDays = 7 } = {}) {
  const list = Array.isArray(products) ? products : [];
  let offers = 0;
  let verified = 0;
  let broken = 0;
  let stale = 0;
  const chainCounts = Object.fromEntries(CHAIN_IDS.map((id) => [id, 0]));

  for (const product of list) {
    for (const chainId of CHAIN_IDS) {
      if (product?.skus?.[chainId] == null) continue;
      offers += 1;
      const sku = product.skus[chainId];
      const status = skuStatus(state, product, chainId);
      if (status === 'verified') verified += 1;
      if (isBrokenSku(sku)) broken += 1;
      const fresh = freshnessFor(sku, { now, staleMs: staleDays * DAY_MS });
      if (fresh.stale) stale += 1;
      if (Number.isFinite(Number(product?.prices?.[chainId]))) chainCounts[chainId] += 1;
    }
  }

  const orders = Array.isArray(state?.orders) ? state.orders : [];
  const reports = Array.isArray(state?.reports) ? state.reports : [];
  const alerts = Array.isArray(state?.alerts) ? state.alerts : [];

  return {
    products: list.length,
    offers,
    verifiedPct: offers ? Math.round((verified / offers) * 100) : 0,
    brokenLinks: broken,
    stalePrices: stale,
    testOrders: orders.length,
    users: Array.isArray(state?.users) ? state.users.length : 0,
    openReports: reports.filter((item) => item.status === 'abierto').length,
    activeAlerts: alerts.filter((item) => item.active !== false).length,
    chainCounts,
  };
}

/** Cobertura por cadena con longitud de barra para un gráfico SVG sin librerías. */
export function chainCoverage(state, products, { staleDays = 7, now = Date.now() } = {}) {
  const list = Array.isArray(products) ? products : [];
  const max = list.length || 1;
  return CHAIN_IDS.map((id) => {
    let withPrice = 0;
    let verifiedFresh = 0;
    for (const product of list) {
      if (!Number.isFinite(Number(product?.prices?.[id]))) continue;
      withPrice += 1;
      const sku = product?.skus?.[id];
      if (isVerifiedFresh(sku, { now, staleMs: staleDays * DAY_MS })) verifiedFresh += 1;
    }
    return {
      id,
      label: labelForChain(id),
      withPrice,
      verifiedFresh,
      pct: Math.round((withPrice / max) * 100),
      verifiedPct: withPrice ? Math.round((verifiedFresh / withPrice) * 100) : 0,
    };
  });
}

/** Lista de "Requiere atención" con enlaces directos al panel. */
export function attentionItems(state, products, { now = Date.now(), staleDays = 7 } = {}) {
  const kpi = adminKpis(state, products, { now, staleDays });
  const items = [];
  if (kpi.stalePrices)
    items.push({
      id: 'stale',
      label: `${kpi.stalePrices} precios sin fecha o desactualizados`,
      route: '#/admin/datos',
      level: 'warning',
    });
  if (kpi.brokenLinks)
    items.push({
      id: 'broken',
      label: `${kpi.brokenLinks} enlaces marcados como rotos`,
      route: '#/admin/datos',
      level: 'warning',
    });
  if (kpi.openReports)
    items.push({
      id: 'reports',
      label: `${kpi.openReports} reportes abiertos`,
      route: '#/admin/reportes',
      level: 'warning',
    });
  const staleBenefits = (state?.benefits || []).filter((item) => benefitStale(item, now)).length;
  if (staleBenefits)
    items.push({
      id: 'benefits',
      label: `${staleBenefits} beneficios sin verificar en 30 días`,
      route: '#/admin/tarjetas',
      level: 'warning',
    });
  const expiring = (state?.promotions || []).filter((item) => expiresSoon(item, now)).length;
  if (expiring)
    items.push({
      id: 'promotions',
      label: `${expiring} promociones vencen en 48 h`,
      route: '#/admin/ofertas',
      level: 'warning',
    });
  if (!items.length)
    items.push({
      id: 'ok',
      label: 'Sin avisos: los datos locales están al día',
      route: '#/admin/datos',
      level: 'ok',
    });
  return items;
}

/** Inventario de funciones con estado derivado de las flags guardadas. */
export function featureInventory(flags, qa = {}) {
  const clean = normalizeFlags(flags);
  return FEATURES.map((feature) => {
    const tested = qa?.[feature.id];
    const detail = FEATURE_DETAILS[feature.id] || {};
    return {
      ...feature,
      beta: detail.beta === true,
      description: detail.description || '',
      dependencies: detail.dependencies || '',
      enabled: isFeatureEnabled(clean, feature.id),
      status: !isFeatureEnabled(clean, feature.id)
        ? 'desactivada'
        : detail.beta
          ? 'beta'
          : 'activa',
      lastTestedAt: tested?.at || null,
      qaPassed: tested?.passed === true,
      qaNotes: tested?.notes || '',
    };
  });
}

/** Devuelve las rutas públicas que deben desaparecer cuando su flag está off. */
export function disabledRoutes(flags) {
  const clean = normalizeFlags(flags);
  return FEATURES.filter((feature) => !clean[feature.id]).map((feature) => feature.route);
}

/** Matriz producto × cadena y cola de coincidencias para la sección «Datos». */
export function dataQuality(state, products, { now = Date.now(), staleDays = 7 } = {}) {
  const matrix = [];
  const outliers = [];
  const brokenLinks = [];
  const matchQueue = [];
  const staleMs = staleDays * DAY_MS;

  for (const product of products || []) {
    const row = { id: product.id, name: product.name, chains: {} };
    const prices = CHAIN_IDS.map((id) => Number(product?.prices?.[id]))
      .filter((price) => Number.isFinite(price) && price > 0)
      .sort((a, b) => a - b);
    const median = prices.length
      ? prices.length % 2
        ? prices[(prices.length - 1) / 2]
        : (prices[prices.length / 2 - 1] + prices[prices.length / 2]) / 2
      : null;
    const limitPct = finiteNumber(state?.settings?.outlierPct) || 40;

    for (const chainId of CHAIN_IDS) {
      const sku = product?.skus?.[chainId];
      if (!sku) continue;
      const status = skuStatus(state, product, chainId);
      const fresh = freshnessFor(sku, { now, staleMs });
      const tone = isBrokenSku(sku)
        ? 'broken'
        : status === 'verified' && !fresh.stale
          ? 'verified'
          : fresh.stale
            ? 'stale'
            : 'pending';
      row.chains[chainId] = {
        status,
        tone,
        sku: sku.sku || null,
        gtin: sku.gtin || null,
        url: sku.url || null,
        capturedAt: skuAt(product, chainId),
        label: fresh.shortLabel,
      };
      if (!sku.url && status !== 'broken')
        matchQueue.push({
          productId: product.id,
          productName: product.name,
          chain: chainId,
          gtin: sku.gtin || null,
          reason: 'Sin URL de ficha',
        });
      if (isBrokenSku(sku))
        brokenLinks.push({ productId: product.id, productName: product.name, chain: chainId });
      const price = Number(product?.prices?.[chainId]);
      if (
        median &&
        Number.isFinite(price) &&
        price > 0 &&
        Math.abs(price - median) / median > limitPct / 100
      )
        outliers.push({
          productId: product.id,
          productName: product.name,
          chain: chainId,
          price,
          median: Math.round(median),
          deviationPct: Math.round((Math.abs(price - median) / median) * 100),
        });
    }
    matrix.push(row);
  }

  return {
    matrix,
    matchQueue: matchQueue.slice(0, 50),
    outliers: outliers.slice(0, 50),
    brokenLinks: brokenLinks.slice(0, 50),
    jobs: Array.isArray(state?.jobs) ? state.jobs : [],
  };
}

const parseDay = (value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};

function benefitStale(benefit, now) {
  const at = parseDay(benefit?.verifiedAt);
  return !at || now - at > 30 * DAY_MS;
}

function expiresSoon(item, now) {
  const end = String(item?.period || item?.validUntil || '');
  const match = end.match(/(\d{4}-\d{2}-\d{2})/g);
  const until = parseDay(match?.[1] || end);
  if (until == null) return false;
  const delta = until - now;
  return delta >= 0 && delta <= 2 * DAY_MS;
}

export function promoAlerts(promotions, { now = Date.now() } = {}) {
  return (Array.isArray(promotions) ? promotions : []).filter((item) => expiresSoon(item, now));
}

export function benefitAlerts(benefits, { now = Date.now() } = {}) {
  return (Array.isArray(benefits) ? benefits : []).filter((item) => benefitStale(item, now));
}

/** Agrega eventos de analítica sin datos personales para la sección «Analítica». */
export function analyticsSummary(events, { from = null, to = null } = {}) {
  const fromMs = parseDay(from);
  const toMs = parseDay(to);
  const filtered = (Array.isArray(events) ? events : []).filter((item) => {
    const at = parseDay(item?.at);
    if (at == null) return false;
    if (fromMs != null && at < fromMs) return false;
    if (toMs != null && at > toMs + DAY_MS - 1) return false;
    return true;
  });
  const count = (event, prop) => {
    const map = new Map();
    for (const item of filtered) {
      if (item.event !== event) continue;
      const key = prop ? item.props?.[prop] : event;
      if (key == null) continue;
      map.set(String(key), (map.get(String(key)) || 0) + 1);
    }
    return [...map.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'es'));
  };
  const byEvent = new Map();
  for (const item of filtered) byEvent.set(item.event, (byEvent.get(item.event) || 0) + 1);
  const funnel = ['view_product', 'add_to_cart', 'checkout_start', 'checkout_complete'].map(
    (event, index) => ({
      step: event,
      label: ['Vistas', 'Agregados al carrito', 'Inicio de pago', 'Pedidos'][index],
      value: byEvent.get(event) || 0,
    })
  );
  return {
    total: filtered.length,
    searches: count('search', 'query'),
    noResults: count('search_no_results', 'query'),
    productsViewed: count('view_product', 'productId'),
    productsAdded: count('add_to_cart', 'productId'),
    storeClicks: count('click_store_link', 'storeId'),
    filters: count('filter_used', 'name'),
    lists: count('list_created', 'name'),
    funnel,
  };
}

/** Métricas de pedidos de prueba. Los totales son los guardados en el estado. */
export function orderMetrics(orders) {
  const list = (Array.isArray(orders) ? orders : []).filter(Boolean);
  const byDay = new Map();
  let total = 0;
  let savings = 0;
  for (const order of list) {
    const day = String(order.createdAt || '').slice(0, 10);
    if (day) byDay.set(day, (byDay.get(day) || 0) + 1);
    total += finiteNumber(order.grandTotal);
    savings += finiteNumber(order.estimatedSavings);
  }
  const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return {
    count: list.length,
    byDay: days.map(([day, value]) => ({ day, value })),
    averageTicket: list.length ? Math.round(total / list.length) : 0,
    averageSavings: list.length ? Math.round(savings / list.length) : 0,
  };
}

/** Diagnóstico local sin correos, nombres ni hashes. */
export function systemHealth(
  state,
  products,
  { health = null, contrast = null, tests = null } = {}
) {
  const serialized = JSON.stringify({ state, products });
  const kpi = adminKpis(state, products);
  return {
    demo: true,
    generatedAt: new Date().toISOString(),
    apiHealth: health,
    schemaVersion: state?.version ?? null,
    localBytes: serialized.length,
    auditEntries: Array.isArray(state?.audit) ? state.audit.length : 0,
    lastTests: tests,
    lastContrast: contrast,
    errors: Array.isArray(state?.errors) ? state.errors.slice(-20) : [],
    kpis: {
      products: kpi.products,
      verifiedPct: kpi.verifiedPct,
      stalePrices: kpi.stalePrices,
    },
    note: 'Diagnóstico del prototipo UP. Sin datos personales ni credenciales.',
  };
}

/** Lista segura de usuarios: nunca expone passwordHash, salt ni token. */
export function safeUsers(users) {
  return (Array.isArray(users) ? users : []).map((user) => ({
    id: String(user.id || ''),
    name: String(user.name || ''),
    email: String(user.email || ''),
    role: user.role === 'admin' ? 'admin' : 'viewer',
    active: user.active !== false,
  }));
}

export function auditFilters(entries, { who = '', action = '', from = '', to = '' } = {}) {
  const fromMs = parseDay(from);
  const toMs = parseDay(to);
  return (Array.isArray(entries) ? entries : []).filter((entry) => {
    if (
      who &&
      !String(entry.who || '')
        .toLowerCase()
        .includes(who.toLowerCase())
    )
      return false;
    if (
      action &&
      !String(entry.action || '')
        .toLowerCase()
        .includes(action.toLowerCase())
    )
      return false;
    const at = parseDay(entry.at);
    if (fromMs != null && (at == null || at < fromMs)) return false;
    if (toMs != null && (at == null || at > toMs + DAY_MS - 1)) return false;
    return true;
  });
}

export function isOpenReport(report) {
  return report?.status === REPORT_STATUSES[0];
}

export { isDemoItem, labelForChain };
