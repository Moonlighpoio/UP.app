import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adminKpis,
  chainCoverage,
  attentionItems,
  featureInventory,
  disabledRoutes,
  dataQuality,
  analyticsSummary,
  orderMetrics,
  systemHealth,
  safeUsers,
  auditFilters,
  csvCell,
  toCsv,
  promoAlerts,
  benefitAlerts,
} from '../src/admin-data.js';

const NOW = Date.parse('2026-11-29T12:00:00.000Z');

function product(id, overrides = {}) {
  return {
    id,
    name: `Producto ${id}`,
    prices: { lider: 1000, jumbo: 1200 },
    skus: {
      lider: {
        status: 'verified',
        verifiedAt: '2026-11-28T12:00:00.000Z',
        url: 'https://ejemplo.cl/a',
      },
      jumbo: { status: 'pending', verifiedAt: '2026-10-01T12:00:00.000Z', url: null },
    },
    ...overrides,
  };
}

function emptyState(extra = {}) {
  return {
    version: 2,
    users: [],
    orders: [],
    reports: [],
    alerts: [],
    jobs: [],
    analytics: [],
    audit: [],
    settings: {},
    flags: {},
    ...extra,
  };
}

test('KPI cuenta productos, ofertas, frescura, reportes y pedidos', () => {
  const state = emptyState({
    reports: [{ status: 'abierto' }, { status: 'aceptado' }],
    alerts: [{ active: true }, { active: false }],
    orders: [{ id: 'o1' }],
    users: [{ id: 'u1' }],
  });
  const kpi = adminKpis(state, [product('p1')], { now: NOW, staleDays: 7 });
  assert.equal(kpi.products, 1);
  assert.equal(kpi.offers, 2);
  assert.equal(kpi.verifiedPct, 50);
  assert.equal(kpi.stalePrices, 1);
  assert.equal(kpi.openReports, 1);
  assert.equal(kpi.activeAlerts, 1);
  assert.equal(kpi.testOrders, 1);
  assert.equal(kpi.users, 1);
});

test('cobertura por cadena y avisos de atención enlazan rutas del panel', () => {
  const coverage = chainCoverage(emptyState(), [product('p1')], { now: NOW, staleDays: 7 });
  const lider = coverage.find((item) => item.id === 'lider');
  assert.equal(lider.withPrice, 1);
  assert.equal(lider.verifiedFresh, 1);
  assert.equal(lider.pct, 100);
  const items = attentionItems(emptyState({ reports: [{ status: 'abierto' }] }), [product('p1')], {
    now: NOW,
  });
  assert.ok(items.some((item) => item.route === '#/admin/reportes'));
  assert.ok(items.some((item) => item.route === '#/admin/datos'));
});

test('inventario de funciones usa las 18 flags y refleja desactivaciones', () => {
  const inventory = featureInventory({ lista: false });
  assert.equal(inventory.length, 18);
  const lista = inventory.find((item) => item.id === 'lista');
  assert.equal(lista.status, 'desactivada');
  assert.equal(lista.enabled, false);
  assert.ok(lista.description);
  assert.ok(disabledRoutes({ lista: false }).includes('#/lista'));
});

test('calidad de datos marca estados, cola sin URL y precios atípicos', () => {
  const odd = product('p3', {
    prices: { lider: 1000, jumbo: 3000 },
    skus: {
      lider: { status: 'verified', verifiedAt: '2026-11-28T12:00:00.000Z', url: 'u' },
      jumbo: { status: 'broken', url: 'broken' },
    },
  });
  const quality = dataQuality(emptyState({ settings: { outlierPct: 40 } }), [odd], {
    now: NOW,
    staleDays: 7,
  });
  assert.equal(quality.matrix.length, 1);
  assert.equal(quality.matrix[0].chains.jumbo.tone, 'broken');
  assert.equal(quality.brokenLinks.length, 1);
  assert.equal(quality.outliers.length, 2);
  assert.equal(Math.max(...quality.outliers.map((item) => item.deviationPct)), 50);
});

test('analítica respeta rango de fechas y construye embudo y rankings', () => {
  const events = [
    { event: 'view_product', at: '2026-11-28T10:00:00.000Z', props: { productId: 'p1' } },
    { event: 'add_to_cart', at: '2026-11-28T11:00:00.000Z', props: { productId: 'p1' } },
    { event: 'search', at: '2026-11-28T11:30:00.000Z', props: { query: 'leche' } },
    { event: 'view_product', at: '2026-11-01T10:00:00.000Z', props: { productId: 'p2' } },
  ];
  const summary = analyticsSummary(events, { from: '2026-11-28', to: '2026-11-28' });
  assert.equal(summary.total, 3);
  assert.deepEqual(summary.searches, [{ label: 'leche', value: 1 }]);
  assert.equal(summary.funnel[0].value, 1);
  assert.equal(summary.funnel[1].value, 1);
});

test('métricas de pedidos y diagnóstico no exponen datos personales', () => {
  const orders = [
    { createdAt: '2026-11-28T10:00:00Z', grandTotal: 10000, estimatedSavings: 1000 },
    { createdAt: '2026-11-28T12:00:00Z', grandTotal: 20000, estimatedSavings: 2000 },
  ];
  const metrics = orderMetrics(orders);
  assert.equal(metrics.count, 2);
  assert.equal(metrics.averageTicket, 15000);
  assert.equal(metrics.averageSavings, 1500);
  assert.deepEqual(metrics.byDay, [{ day: '2026-11-28', value: 2 }]);
  const state = emptyState({
    users: [{ id: 'u1', email: 'x@ejemplo.cl', passwordHash: { salt: 's', hash: 'h' } }],
  });
  const health = systemHealth(state, [product('p1')], { health: { ok: true } });
  assert.equal(health.apiHealth.ok, true);
  assert.equal(health.schemaVersion, 2);
  assert.equal(JSON.stringify(health).includes('passwordHash'), false);
  assert.deepEqual(safeUsers(state.users)[0], {
    id: 'u1',
    name: '',
    email: 'x@ejemplo.cl',
    role: 'viewer',
    active: true,
  });
});

test('auditoría filtra por usuario, acción y fecha', () => {
  const entries = [
    { who: 'Ana', action: 'flag_changed', at: '2026-11-28T10:00:00Z' },
    { who: 'Beto', action: 'role_changed', at: '2026-11-20T10:00:00Z' },
  ];
  assert.equal(auditFilters(entries, { who: 'ana' }).length, 1);
  assert.equal(auditFilters(entries, { action: 'role' }).length, 1);
  assert.equal(auditFilters(entries, { from: '2026-11-25' }).length, 1);
});

test('CSV neutraliza fórmulas y escapa comillas', () => {
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(toCsv(['x', 'y'], [['1', 'a"b']]), 'x,y\n1,"a""b"');
});

test('avisos de ofertas y beneficios sin verificar', () => {
  const promos = [{ id: 'a', period: '2026-11-29 al 2026-12-01' }];
  const benefits = [
    { id: 'b', verifiedAt: '2026-10-01T00:00:00Z' },
    { id: 'c', verifiedAt: '2026-11-28T00:00:00Z' },
  ];
  assert.equal(promoAlerts(promos, { now: NOW }).length, 1);
  assert.deepEqual(
    benefitAlerts(benefits, { now: NOW }).map((item) => item.id),
    ['b']
  );
});
