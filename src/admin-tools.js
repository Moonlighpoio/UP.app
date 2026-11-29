/**
 * UP · Herramientas transversales del panel (FASE P3).
 * Funciones puras: sin DOM, sin localStorage y sin inventar datos reales.
 * Todo dato exportable es de demostración y se etiqueta como tal.
 */
import { norm } from './utils.js';
import { STATE_VERSION } from './storage.js';

export const TOOL_LIMITS = Object.freeze({
  pageSize: 25,
  maxPageSize: 100,
  maxRows: 500,
  maxBackupBytes: 2_000_000,
  maxUndoEntries: 10,
  maxTextLength: 500,
});

/** Claves que jamás se exportan, importan ni aparecen en una vista previa. */
export const SENSITIVE_KEYS = Object.freeze([
  'password',
  'passwordHash',
  'token',
  'session',
  'salt',
  'hash',
  'pin',
  'cvv',
  'cardNumber',
  'secret',
]);

/** Claves del estado que puede contener un respaldo de demostración. */
export const BACKUP_KEYS = Object.freeze([
  'cart',
  // `users` se excluye: sus hashes son secretos y sin ellos loadState() no
  // puede reconstruir cuentas ni sesiones. Exportar usuarios sin hash daría
  // como resultado una importación que deja al panel sin acceso.
  'orders',
  'tracking',
  'addresses',
  'favoriteBenefits',
  'profile',
  'reports',
  'analytics',
  'audit',
  'overrides',
  'flags',
  'settings',
  'recentSearches',
  'lists',
  'activeListId',
  'favorites',
  'alerts',
  'notifications',
  'savedCarts',
  'preferences',
  'surveys',
  'privacy',
  'jobs',
  'adminPromotions',
  'adminBenefits',
  'adminStores',
  'adminQa',
  'adminErrors',
  'demoPlay',
]);

const ARRAY_KEYS = new Set([
  'cart',
  'users',
  'orders',
  'addresses',
  'favoriteBenefits',
  'reports',
  'analytics',
  'audit',
  'recentSearches',
  'lists',
  'favorites',
  'alerts',
  'notifications',
  'savedCarts',
  'surveys',
  'jobs',
  'adminPromotions',
  'adminBenefits',
  'adminStores',
  'adminErrors',
]);

const OBJECT_KEYS = new Set([
  'tracking',
  'overrides',
  'flags',
  'settings',
  'preferences',
  'privacy',
  'adminQa',
  'demoPlay',
]);

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const clone = (value) => JSON.parse(JSON.stringify(value ?? null));

/** Serialización determinista para calcular revisiones comparables. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
    .join(',')}}`;
}

/** Huella FNV-1a de 32 bits sobre la serialización estable del estado. */
export function stateFingerprint(value) {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Escritura optimista: aplica el mutador sólo si la revisión sigue siendo la
 * esperada. Evita sobrescribir cambios de otra pestaña.
 */
export function compareAndSet(current, expectedRevision, mutator) {
  const revision = stateFingerprint(current);
  if (revision !== expectedRevision) {
    return { ok: false, reason: 'conflict', state: current, revision };
  }
  const draft = clone(current);
  const result = typeof mutator === 'function' ? mutator(draft) : undefined;
  if (result === false) return { ok: false, reason: 'aborted', state: current, revision };
  const next = result && typeof result === 'object' ? result : draft;
  return { ok: true, reason: 'applied', state: next, revision: stateFingerprint(next) };
}

/** Elimina secretos de forma recursiva, sin mutar el original. */
export function stripSecrets(value, depth = 0) {
  if (depth > 8 || value == null) return null;
  if (Array.isArray(value))
    return value.slice(0, TOOL_LIMITS.maxRows).map((item) => stripSecrets(item, depth + 1));
  if (!isObject(value)) {
    if (typeof value === 'string') return value.slice(0, TOOL_LIMITS.maxTextLength);
    return ['number', 'boolean'].includes(typeof value) ? value : null;
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (SENSITIVE_KEYS.includes(key)) continue;
    out[key] = stripSecrets(item, depth + 1);
  }
  return out;
}

function containsSecrets(value, depth = 0) {
  if (depth > 8 || value == null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => containsSecrets(item, depth + 1));
  return Object.entries(value).some(
    ([key, item]) => SENSITIVE_KEYS.includes(key) || containsSecrets(item, depth + 1)
  );
}

function countBackup(data) {
  const out = {};
  for (const key of ARRAY_KEYS) {
    if (Array.isArray(data[key])) out[key] = data[key].length;
  }
  return out;
}

/** Construye un respaldo de demostración sin secretos ni enlaces externos. */
export function buildBackup(state, { now = Date.now(), source = 'UP · panel de prueba' } = {}) {
  const data = {};
  for (const key of BACKUP_KEYS) {
    if (!(key in (state || {}))) continue;
    const value = state[key];
    if (ARRAY_KEYS.has(key) && !Array.isArray(value)) continue;
    if (OBJECT_KEYS.has(key) && !isObject(value)) continue;
    data[key] = stripSecrets(value);
  }
  return {
    meta: {
      app: 'UP',
      kind: 'demo-backup',
      version: STATE_VERSION,
      exportedAt: new Date(now).toISOString(),
      source,
      demo: true,
      counts: countBackup(data),
    },
    data,
  };
}

/**
 * Valida un respaldo antes de mostrarlo o aplicarlo. Nunca confía en el
 * contenido: descarta claves desconocidas, secretos y tamaños excesivos.
 */
export function validateBackup(
  input,
  { maxBytes = TOOL_LIMITS.maxBackupBytes, now = Date.now() } = {}
) {
  const errors = [];
  const warnings = [];
  let parsed = input;
  if (typeof input === 'string') {
    if (input.length > maxBytes)
      return {
        ok: false,
        errors: ['El archivo supera el tamaño permitido.'],
        warnings,
        data: null,
        counts: {},
      };
    try {
      parsed = JSON.parse(input);
    } catch {
      return {
        ok: false,
        errors: ['El archivo no contiene JSON válido.'],
        warnings,
        data: null,
        counts: {},
      };
    }
  }
  if (!isObject(parsed)) {
    return {
      ok: false,
      errors: ['El respaldo debe ser un objeto JSON.'],
      warnings,
      data: null,
      counts: {},
    };
  }
  if (containsSecrets(parsed)) errors.push('El archivo contiene secretos y no se importará.');
  if (!isObject(parsed.meta) || parsed.meta.kind !== 'demo-backup') {
    errors.push('El archivo no es un respaldo de UP.');
  }
  if (parsed.meta?.version !== STATE_VERSION) {
    errors.push(`Versión incompatible: se espera v${STATE_VERSION}.`);
  }
  const incoming = isObject(parsed.data) ? parsed.data : null;
  if (!incoming) errors.push('Falta la sección «data» del respaldo.');
  for (const key of Object.keys(incoming || {})) {
    if (!BACKUP_KEYS.includes(key)) warnings.push(`Se ignoró la clave desconocida «${key}».`);
  }
  const data = {};
  if (incoming) {
    for (const key of BACKUP_KEYS) {
      if (!(key in incoming)) continue;
      const value = incoming[key];
      if (ARRAY_KEYS.has(key) && !Array.isArray(value)) {
        errors.push(`«${key}» debe ser una lista.`);
        continue;
      }
      if (OBJECT_KEYS.has(key) && !isObject(value)) {
        errors.push(`«${key}» debe ser un objeto.`);
        continue;
      }
      data[key] = stripSecrets(value);
    }
  }
  const size = JSON.stringify(parsed).length;
  if (size > maxBytes) errors.push('El respaldo supera el tamaño permitido.');
  void now;
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    data: errors.length ? null : data,
    counts: countBackup(data),
  };
}

/** Diferencia de claves de primer nivel para la vista previa de importación. */
export function backupPreview(current, incoming) {
  return BACKUP_KEYS.filter((key) => key in (incoming || {}))
    .map((key) => {
      const before = current?.[key];
      const after = incoming[key];
      const beforeCount = Array.isArray(before)
        ? before.length
        : isObject(before)
          ? Object.keys(before).length
          : 0;
      const afterCount = Array.isArray(after)
        ? after.length
        : isObject(after)
          ? Object.keys(after).length
          : 0;
      return {
        key,
        before: beforeCount,
        after: afterCount,
        changed: stateFingerprint(before) !== stateFingerprint(after),
      };
    })
    .filter((row) => row.changed);
}

export function getCell(row, column) {
  if (!row || !column) return '';
  if (typeof column.get === 'function') return column.get(row);
  return row[column.key] ?? '';
}

/**
 * Orden estable y accesible. `sort` = { key, dir } con dir 'asc' | 'desc'.
 * Devuelve una copia; la fila original nunca se muta.
 */
export function sortRows(rows, sort, columns = []) {
  const list = Array.isArray(rows) ? rows : [];
  const column = columns.find((item) => item.key === sort?.key && item.sortable !== false);
  if (!column) return [...list];
  const dir = sort.dir === 'desc' ? -1 : 1;
  const valueOf = (row) => {
    const value = getCell(row, column);
    if (column.type === 'number') return Number(value) || 0;
    if (column.type === 'date') return Date.parse(value) || 0;
    return norm(value);
  };
  return list
    .map((row, index) => ({ row, index, value: valueOf(row) }))
    .sort((a, b) => {
      if (typeof a.value === 'string') {
        const diff = a.value.localeCompare(b.value, 'es');
        return diff ? diff * dir : a.index - b.index;
      }
      const diff = a.value - b.value;
      return diff ? diff * dir : a.index - b.index;
    })
    .map((item) => item.row);
}

/** Búsqueda por tokens: todos deben aparecer en alguna columna de la fila. */
export function filterRows(rows, query, columns = []) {
  const tokens = norm(query).trim().split(/\s+/).filter(Boolean);
  if (!tokens.length || !columns.length) return [...(Array.isArray(rows) ? rows : [])];
  return (Array.isArray(rows) ? rows : []).filter((row) => {
    const haystack = norm(columns.map((column) => getCell(row, column)).join(' '));
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Paginación acotada que devuelve también el estado de controles. */
export function paginateRows(rows, { page = 1, pageSize = TOOL_LIMITS.pageSize } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const size = Math.max(
    1,
    Math.min(TOOL_LIMITS.maxPageSize, Number(pageSize) || TOOL_LIMITS.pageSize)
  );
  const pages = Math.max(1, Math.ceil(list.length / size));
  const current = Math.max(1, Math.min(pages, Number(page) || 1));
  const start = (current - 1) * size;
  const end = Math.min(list.length, start + size);
  return {
    rows: list.slice(0, TOOL_LIMITS.maxRows).slice(start, end),
    page: current,
    pages,
    pageSize: size,
    total: Math.min(list.length, TOOL_LIMITS.maxRows),
    start: list.length ? start + 1 : 0,
    end,
    hasPrev: current > 1,
    hasNext: current < pages,
  };
}

/** Selección múltiple: el modo normal es una sola fila; con additive se alterna. */
export function toggleSelection(selected, id, { additive = false } = {}) {
  const list = Array.isArray(selected) ? selected : [];
  if (id == null) return additive ? list : [];
  if (!additive) return list.length === 1 && list[0] === id ? [] : [id];
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

export function toggleVisibleSelection(selected, visibleIds, { additive = false } = {}) {
  const list = Array.isArray(selected) ? selected : [];
  const ids = (Array.isArray(visibleIds) ? visibleIds : []).map(String);
  if (!additive) {
    const allSelected = ids.length > 0 && ids.every((id) => list.includes(id));
    return allSelected ? list.filter((id) => !ids.includes(id)) : [...new Set([...list, ...ids])];
  }
  return list;
}

/** Columnas visibles: las obligatorias siempre están y se descartan claves falsas. */
export function resolveColumns(columns, enabled = []) {
  const list = Array.isArray(columns) ? columns : [];
  const requested = Array.isArray(enabled) ? enabled : [];
  const resolved = list.filter(
    (column) =>
      column.required === true || (requested.includes(column.key) && column.hidden !== true)
  );
  return resolved.length ? resolved : list.slice(0, 1);
}

/** Prepara filas para CSV usando las columnas visibles. */
export function rowsToTable(rows, columns) {
  const list = Array.isArray(columns) ? columns : [];
  return {
    headers: list.map((column) => column.label),
    rows: (Array.isArray(rows) ? rows : []).map((row) =>
      list.map((column) => getCell(row, column))
    ),
  };
}

/** Pila de deshacer con límite: la entrada más reciente queda al final. */
export function pushUndo(stack, entry, { limit = TOOL_LIMITS.maxUndoEntries } = {}) {
  if (!entry || typeof entry !== 'object') return [...(Array.isArray(stack) ? stack : [])];
  return [...(Array.isArray(stack) ? stack : []), entry].slice(-limit);
}

export function takeUndo(stack, id) {
  const list = Array.isArray(stack) ? stack : [];
  const index = list.findIndex((item) => item?.id === id);
  if (index < 0) return { entry: null, stack: list };
  return { entry: list[index], stack: list.filter((_, i) => i !== index) };
}

/**
 * Confirmación en dos pasos por nombre escrito. `armed` es el primer paso
 * (botón «Eliminar»), `typed` debe coincidir con `expected`.
 */
export function evaluateConfirmation(expected, typed, armed = false) {
  const errors = [];
  if (!armed) errors.push('Primero abre la confirmación.');
  if (norm(typed).trim() !== norm(expected).trim() || !String(expected || '').trim()) {
    errors.push(`Escribe «${expected}» exactamente para confirmar.`);
  }
  return { ok: errors.length === 0, errors };
}
