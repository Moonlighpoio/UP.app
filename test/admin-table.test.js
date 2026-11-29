import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toolTable,
  toolPagination,
  toolSelectionBar,
  toolColumnPicker,
} from '../src/views/admin-table.js';
import { renderHerramientas, DATASETS } from '../src/views/admin-tools-view.js';
import { setToolUi } from '../src/admin-tools-session.js';

const COLUMNS = [
  { key: 'nombre', label: 'Nombre', required: true, get: (row) => row.nombre },
  { key: 'precio', label: 'Precio', type: 'number', get: (row) => row.precio },
];

const ROWS = [{ id: 'a', nombre: 'Leche', precio: 1000 }];

test('la tabla expone aria-sort, encabezados por botón y selección accesible', () => {
  const html = toolTable({
    caption: 'Datos de ejemplo',
    columns: COLUMNS,
    rows: ROWS,
    sort: { key: 'nombre', dir: 'asc' },
    selected: ['a'],
  });
  assert.match(html, /<table class="up-data-table up-tool-table"/);
  assert.match(html, /aria-sort="ascending"/);
  assert.match(html, /data-tool-sort="nombre"/);
  assert.match(html, /aria-label="Seleccionar Leche"/);
  assert.match(html, /data-tool-select-all="1" checked/);
  assert.match(html, /<caption>Datos de ejemplo<\/caption>/);
});

test('la tabla sin filas muestra un estado claro y el colspan correcto', () => {
  const html = toolTable({ columns: COLUMNS, rows: [], selectable: true });
  assert.match(html, /Sin filas para este filtro/);
  assert.match(html, /colspan="3"/);
});

test('paginación y barra de selección announce su estado', () => {
  const html = toolPagination({ page: 1, pages: 3, start: 1, end: 25, total: 75 });
  assert.match(html, /1–25 de 75/);
  assert.match(html, /Página 1 de 3/);
  assert.match(html, /data-tool-page="prev" disabled/);
  const bar = toolSelectionBar(2);
  assert.match(bar, /2 fila\(s\) seleccionada\(s\)/);
  assert.match(bar, /data-tool-action="delete-selected"/);
  assert.equal(toolSelectionBar(2, { readOnly: true }), '');
});

test('el selector de columnas respeta las obligatorias', () => {
  const html = toolColumnPicker(COLUMNS, ['precio']);
  assert.match(html, /data-tool-column="nombre"[\s\S]*checked[\s\S]*disabled/);
  assert.match(html, /\(obligatoria\)/);
});

test('Herramientas renderiza cinco conjuntos, confirmaciones y sin secretos', () => {
  setToolUi({ armed: { type: 'reset' }, preview: null, selected: [] });
  const state = { audit: [], adminPromotions: [], adminBenefits: [], adminStores: [], flags: {} };
  const html = renderHerramientas(state, {
    readOnly: false,
    query: new URLSearchParams('dataset=promociones'),
  });
  assert.equal(DATASETS.length, 5);
  assert.match(html, /Explorador de datos/);
  assert.match(html, /Restablecer datos de ejemplo/);
  assert.match(html, /Escribe <strong>RESTAURAR<\/strong>/);
  assert.match(html, /Respaldo e importación/);
  assert.match(html, /Selecciona un archivo JSON para verificarlo/);
  assert.doesNotMatch(html, /passwordHash|CVV|"token":/);
});
