import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TOOL_LIMITS,
  stableStringify,
  stateFingerprint,
  compareAndSet,
  stripSecrets,
  buildBackup,
  validateBackup,
  backupPreview,
  sortRows,
  filterRows,
  paginateRows,
  toggleSelection,
  toggleVisibleSelection,
  resolveColumns,
  rowsToTable,
  pushUndo,
  takeUndo,
  evaluateConfirmation,
} from '../src/admin-tools.js';

const COLUMNS = [
  { key: 'nombre', label: 'Nombre', required: true, get: (row) => row.nombre },
  { key: 'precio', label: 'Precio', type: 'number', get: (row) => row.precio },
  { key: 'fecha', label: 'Fecha', type: 'date', get: (row) => row.fecha },
];

const ROWS = [
  { id: 'a', nombre: 'Ápple', precio: 10, fecha: '2026-11-28' },
  { id: 'b', nombre: 'banana', precio: 2, fecha: '2026-11-29' },
  { id: 'c', nombre: 'Café', precio: 30, fecha: '2026-11-01' },
];

test('serialización estable e huella son deterministas y sensibles al orden', () => {
  assert.equal(stableStringify({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.equal(stateFingerprint({ a: 1 }), stateFingerprint({ a: 1 }));
  assert.notEqual(stateFingerprint({ a: 1 }), stateFingerprint({ a: 2 }));
});

test('compare-and-set aplica el mutador y rechaza revisiones obsoletas', () => {
  const state = { cart: [] };
  const revision = stateFingerprint(state);
  const applied = compareAndSet(state, revision, (draft) => {
    draft.cart.push({ productId: 'p1' });
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.state.cart.length, 1);
  assert.notEqual(applied.revision, revision);
  assert.deepEqual(state.cart, []);
  const stale = compareAndSet(state, '00000000', () => {});
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, 'conflict');
  const aborted = compareAndSet(state, revision, () => false);
  assert.equal(aborted.reason, 'aborted');
});

test('stripSecrets elimina llaves sensibles en cualquier profundidad', () => {
  const clean = stripSecrets({
    email: 'demo@ejemplo.cl',
    passwordHash: { salt: 's', hash: 'h' },
    users: [{ token: 'abc', name: 'Demo' }],
  });
  assert.equal('passwordHash' in clean, false);
  assert.equal('token' in clean.users[0], false);
  assert.equal(clean.users[0].name, 'Demo');
});

test('buildBackup y validateBackup conservan datos demo sin secretos', () => {
  const state = {
    orders: [{ id: 'o1', isDemo: true }],
    users: [{ id: 'u1', passwordHash: { salt: 's' } }],
    session: { token: 'secreto' },
    flags: { lista: false },
    settings: { staleDays: 7 },
  };
  const backup = buildBackup(state, { now: Date.parse('2026-11-29T00:00:00Z') });
  assert.equal(backup.meta.kind, 'demo-backup');
  assert.equal(backup.meta.demo, true);
  assert.equal('session' in backup.data, false);
  assert.equal('users' in backup.data, false);
  const result = validateBackup(JSON.stringify(backup));
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.data.flags.lista, false);
  assert.equal(result.counts.orders, 1);
});

test('validateBackup rechaza secretos, versión incorrecta, JSON roto y desconocidas', () => {
  const secret = validateBackup(
    '{"meta":{"kind":"demo-backup","version":2},"data":{"session":{"token":"x"}}}'
  );
  assert.equal(secret.ok, false);
  assert.match(secret.errors.join(' '), /secretos/);
  const bad = validateBackup('{no json');
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /JSON válido/);
  const base = buildBackup({ orders: [] });
  base.meta.version = 99;
  base.data.extraKey = 1;
  const versioned = validateBackup(base);
  assert.equal(versioned.ok, false);
  assert.match(versioned.errors.join(' '), /Versión incompatible/);
  assert.match(versioned.warnings.join(' '), /extraKey/);
  const huge = validateBackup('x'.repeat(TOOL_LIMITS.maxBackupBytes + 1));
  assert.equal(huge.ok, false);
});

test('backupPreview muestra sólo claves cambiadas con conteos', () => {
  const current = { orders: [1, 2], flags: { a: true } };
  const incoming = { orders: [1], flags: { a: true } };
  const rows = backupPreview(current, incoming);
  assert.deepEqual(
    rows.map((row) => row.key),
    ['orders']
  );
  assert.equal(rows[0].before, 2);
  assert.equal(rows[0].after, 1);
});

test('la tabla ordena por texto sin tildes, número y fecha de forma estable', () => {
  assert.deepEqual(
    sortRows(ROWS, { key: 'nombre', dir: 'asc' }, COLUMNS).map((row) => row.id),
    ['a', 'b', 'c']
  );
  assert.deepEqual(
    sortRows(ROWS, { key: 'precio', dir: 'desc' }, COLUMNS).map((row) => row.id),
    ['c', 'a', 'b']
  );
  assert.deepEqual(
    sortRows(ROWS, { key: 'fecha', dir: 'asc' }, COLUMNS).map((row) => row.id),
    ['c', 'a', 'b']
  );
  assert.equal(sortRows(ROWS, { key: 'desconocida' }, COLUMNS)[0].id, 'a');
});

test('la búsqueda por tokens respeta todas las palabras y la paginación acota la página', () => {
  assert.deepEqual(
    filterRows(ROWS, 'cafe', COLUMNS).map((row) => row.id),
    ['c']
  );
  assert.deepEqual(
    filterRows(ROWS, 'cafe 30', COLUMNS).map((row) => row.id),
    ['c']
  );
  assert.deepEqual(filterRows(ROWS, 'cafe 999', COLUMNS), []);
  const page = paginateRows(ROWS, { page: 9, pageSize: 2 });
  assert.equal(page.page, 2);
  assert.equal(page.pages, 2);
  assert.deepEqual(
    page.rows.map((row) => row.id),
    ['c']
  );
  assert.equal(page.hasNext, false);
  assert.equal(page.hasPrev, true);
});

test('selección múltiple alterna filas y selecciona toda la página visible', () => {
  assert.deepEqual(toggleSelection(['a'], 'b', { additive: true }), ['a', 'b']);
  assert.deepEqual(toggleSelection(['a', 'b'], 'a', { additive: true }), ['b']);
  assert.deepEqual(toggleSelection(['a'], 'b'), ['b']);
  assert.deepEqual(toggleSelection(['a'], 'a'), []);
  assert.deepEqual(toggleVisibleSelection(['a'], ['b', 'c']).sort(), ['a', 'b', 'c']);
  assert.deepEqual(toggleVisibleSelection(['a', 'b', 'c'], ['b', 'c']), ['a']);
});

test('columnas configurables mantienen obligatorias y descartan claves falsas', () => {
  const columns = resolveColumns(COLUMNS, ['precio', 'inexistente']);
  assert.deepEqual(
    columns.map((column) => column.key),
    ['nombre', 'precio']
  );
  assert.deepEqual(
    resolveColumns(COLUMNS, ['inexistente']).map((column) => column.key),
    ['nombre']
  );
});

test('rowsToTable prepara encabezados y filas para CSV seguro', () => {
  const table = rowsToTable(ROWS.slice(0, 1), COLUMNS.slice(0, 2));
  assert.deepEqual(table.headers, ['Nombre', 'Precio']);
  assert.deepEqual(table.rows, [['Ápple', 10]]);
});

test('la pila de deshacer conserva un límite y retira una entrada por id', () => {
  let stack = [];
  for (let i = 0; i < 15; i += 1) {
    stack = pushUndo(stack, { id: `u${i}` }, { limit: 3 });
  }
  assert.deepEqual(
    stack.map((entry) => entry.id),
    ['u12', 'u13', 'u14']
  );
  const taken = takeUndo(stack, 'u13');
  assert.equal(taken.entry.id, 'u13');
  assert.deepEqual(
    taken.stack.map((entry) => entry.id),
    ['u12', 'u14']
  );
  assert.equal(takeUndo(stack, 'no-existe').entry, null);
});

test('la confirmación por nombre escrito exige doble paso y texto exacto', () => {
  assert.equal(evaluateConfirmation('RESTAURAR', 'RESTAURAR', false).ok, false);
  assert.equal(evaluateConfirmation('RESTAURAR', 'restaurar', true).ok, true);
  assert.equal(evaluateConfirmation('RESTAURAR', 'RESTAURA', true).ok, false);
  assert.match(evaluateConfirmation('RESTAURAR', '', false).errors[0], /Primero abre/);
});
