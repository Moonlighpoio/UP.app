import test from 'node:test';
import assert from 'node:assert/strict';
import { adminSectionHtml } from '../src/views/admin-sections.js';

const SECTIONS = [
  'resumen',
  'funciones',
  'catalogo',
  'datos',
  'reportes',
  'ofertas',
  'tarjetas',
  'tiendas',
  'pedidos',
  'usuarios',
  'analitica',
  'alertas',
  'config',
  'salud',
  'auditoria',
  'herramientas',
];

function state() {
  return {
    version: 2,
    users: [{ id: 'u1', name: 'Admin demo', email: 'admin@ejemplo.cl', role: 'admin' }],
    orders: [],
    reports: [],
    alerts: [],
    notifications: [],
    analytics: [],
    audit: [],
    jobs: [],
    flags: {},
    settings: { staleDays: 7, outlierPct: 40, syncLimit: 50 },
    adminPromotions: [],
    adminBenefits: [],
    adminStores: [],
    adminQa: {},
  };
}

test('las 16 secciones del panel renderizan HTML sin placeholders ni errores', () => {
  for (const section of SECTIONS) {
    const html = adminSectionHtml(section, state(), {});
    assert.ok(html.length > 200, `${section} produjo HTML demasiado corto`);
    assert.doesNotMatch(html, /FASE P2|SECCIÓN PREPARADA/, `${section} sigue siendo placeholder`);
    assert.match(html, /<section class="up-admin-card"/, `${section} no tiene contenido operativo`);
  }
});

test('el catálogo vacío muestra estado claro sin lanzar errores', () => {
  const html = adminSectionHtml('catalogo', state(), {});
  assert.match(html, /Sin datos para mostrar/);
  assert.match(html, /data-catalog-filter/);
});
