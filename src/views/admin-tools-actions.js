/** Acciones de las herramientas transversales (FASE P3). */
import { loadState, updateState, saveState } from '../storage.js';
import { recordWrite } from '../admin.js';
import { createDemoOrders } from '../demo-orders.js';
import { showToast } from '../ui.js';
import {
  stateFingerprint,
  buildBackup,
  validateBackup,
  evaluateConfirmation,
  toggleSelection,
  toggleVisibleSelection,
  rowsToTable,
  takeUndo,
} from '../admin-tools.js';
import { toCsv } from '../admin-data.js';
import { toolUi, setToolUi, pushToolUndo } from '../admin-tools-session.js';
import { datasetById } from './admin-tools-view.js';

const bound = new WeakMap();

function go(ctx, patch = {}) {
  const query = new URLSearchParams(ctx.query);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === '' || value === undefined) query.delete(key);
    else query.set(key, String(value));
  }
  ctx.navigate(`#${ctx.path}${query.toString() ? `?${query}` : ''}`);
}

function notice(container, message, id = 'tool-explorer-status') {
  const node =
    container.querySelector(`#${id}`) || container.querySelector('.up-tool-confirm-status');
  if (node) node.textContent = message;
  const general = container.querySelector('#admin-action-status');
  if (general && !node) general.textContent = message;
}

function download(name, content, type) {
  try {
    const url = URL.createObjectURL(new globalThis.Blob([content], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = name;
    anchor.click();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

function currentDataset(ctx) {
  return datasetById(ctx.query.get('dataset') || toolUi.dataset);
}

function confirmValue(container) {
  return container.querySelector('.up-tool-confirm input[data-tool-confirm-input]')?.value || '';
}

/** Escritura optimista dentro de updateState: CAS + auditoría en la misma mutación. */
function casWrite(mutator) {
  const expected = stateFingerprint(loadState());
  let outcome = { ok: false, reason: 'conflict' };
  const saved = updateState((state) => {
    if (stateFingerprint(state) !== expected) return false;
    const result = mutator(state);
    outcome = { ok: result !== false, revision: stateFingerprint(state) };
  });
  return { ...outcome, state: saved };
}

function restore(container, ctx, entry, message) {
  const result = casWrite((draft) => {
    for (const [key, value] of Object.entries(entry.before)) draft[key] = value;
    recordWrite(draft, {
      action: 'tool_undo',
      entity: 'tools',
      entityId: entry.id,
      after: { restored: Object.keys(entry.before) },
    });
  });
  if (!result.ok) {
    notice(container, 'No se pudo deshacer: los datos cambiaron en otra pestaña.');
    return;
  }
  setToolUi({ selected: [], armed: null });
  notice(container, message);
  go(ctx);
}

export function bindAdminTools(container, initialCtx) {
  const existing = bound.get(container);
  if (existing) {
    existing.ctx = initialCtx;
    return;
  }
  const ref = { ctx: initialCtx };
  bound.set(container, ref);
  const ctxRef = new Proxy({}, { get: (_, key) => ref.ctx?.[key] });

  container.addEventListener('submit', (event) => {
    const form = event.target.closest('form');
    if (!form) return;
    if (form.matches('[data-tool-controls]')) {
      event.preventDefault();
      const values = Object.fromEntries(new globalThis.FormData(form).entries());
      toolUi.dataset = values.dataset || 'promociones';
      setToolUi({ selected: [], armed: null, notice: '' });
      go(ctxRef, { dataset: values.dataset, q: values.q || '', page: null });
      return;
    }
    if (form.matches('[data-tool-import-form]')) {
      event.preventDefault();
      if (ctxRef.readOnly)
        return notice(container, 'Solo lectura: no puedes importar.', 'tool-backup-status');
      const file = form.querySelector('[data-tool-file]')?.files?.[0];
      if (!file) return notice(container, 'Selecciona un archivo JSON.', 'tool-backup-status');
      file
        .text()
        .then((text) => {
          const result = validateBackup(text);
          setToolUi({
            preview: { name: file.name, result, incoming: result.data, current: loadState() },
            armed: null,
          });
          notice(
            container,
            result.ok ? 'Respaldo válido. Revisa la vista previa.' : 'El respaldo fue rechazado.',
            'tool-backup-status'
          );
          go(ctxRef);
        })
        .catch(() => notice(container, 'No se pudo leer el archivo.', 'tool-backup-status'));
    }
  });

  container.addEventListener('change', (event) => {
    const target = event.target;
    const dataset = currentDataset(ctxRef);
    if (target.dataset.toolColumn) {
      const key = target.dataset.toolColumn;
      const all = dataset.columns.map((column) => column.key);
      const chosen = target.checked
        ? [...new Set([...(toolUi.columns[dataset.id] || all), key])]
        : (toolUi.columns[dataset.id] || all).filter((item) => item !== key);
      setToolUi({ columns: { ...toolUi.columns, [dataset.id]: chosen } });
      go(ctxRef);
      return;
    }
    if (target.dataset.toolSelect) {
      setToolUi({
        selected: toggleSelection(toolUi.selected, target.dataset.toolSelect, { additive: true }),
      });
      go(ctxRef);
      return;
    }
    if (target.dataset.toolSelectAll) {
      const ids = [...container.querySelectorAll('[data-tool-select]')].map(
        (node) => node.dataset.toolSelect
      );
      setToolUi({ selected: toggleVisibleSelection(toolUi.selected, ids) });
      go(ctxRef);
    }
  });

  container.addEventListener('keydown', (event) => {
    const button = event.target.closest('[data-tool-sort]');
    if (!button || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const buttons = [...container.querySelectorAll('[data-tool-sort]')];
    const index = buttons.indexOf(button);
    const next =
      buttons[(index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    event.preventDefault();
    next?.focus();
  });

  container.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const dataset = currentDataset(ctxRef);

    if (button.dataset.toolSort) {
      const key = button.dataset.toolSort;
      const current = ctxRef.query.get('sort') || dataset.columns[0].key;
      const dir = ctxRef.query.get('dir') === 'desc' ? 'desc' : 'asc';
      go(ctxRef, { sort: key, dir: current === key && dir === 'asc' ? 'desc' : 'asc', page: null });
      return;
    }
    if (button.dataset.toolPage) {
      const query = new URLSearchParams(ctxRef.query);
      const page = Number(query.get('page')) || 1;
      go(ctxRef, { page: Math.max(1, page + (button.dataset.toolPage === 'next' ? 1 : -1)) });
      return;
    }

    const action = button.dataset.toolAction;
    if (action === 'clear-selection') {
      setToolUi({ selected: [], armed: null });
      go(ctxRef);
      return;
    }
    if (action === 'export-selected') {
      const rows = dataset.rows(loadState()).filter((row) => toolUi.selected.includes(row.__id));
      const enabled = toolUi.columns[dataset.id] || dataset.columns.map((column) => column.key);
      const table = rowsToTable(
        rows,
        dataset.columns.filter((column) => enabled.includes(column.key))
      );
      const csv = toCsv(table.headers, table.rows);
      notice(
        container,
        download(`up-${dataset.id}-seleccion.csv`, csv, 'text/csv')
          ? 'Selección exportada sin secretos.'
          : 'Descarga bloqueada; usa la tabla para copiar los datos.'
      );
      return;
    }
    if (action === 'export-json') {
      const backup = buildBackup(loadState());
      notice(
        container,
        download('up-respaldo-demo.json', JSON.stringify(backup, null, 2), 'application/json')
          ? 'Respaldo de demostración preparado sin contraseñas ni tokens.'
          : 'Descarga bloqueada por el navegador.',
        'tool-backup-status'
      );
      return;
    }
    if (action === 'export-audit-csv') {
      const state = loadState();
      const csv = toCsv(
        ['fecha', 'quien', 'rol', 'accion', 'entidad', 'antes', 'despues'],
        (state.audit || []).map((item) => [
          item.at,
          item.who,
          item.role,
          item.action,
          item.entity,
          JSON.stringify(item.before ?? null),
          JSON.stringify(item.after ?? null),
        ])
      );
      notice(
        container,
        download('up-auditoria-demo.csv', csv, 'text/csv')
          ? 'Auditoría exportada.'
          : 'Descarga bloqueada por el navegador.',
        'tool-backup-status'
      );
      return;
    }
    if (action === 'delete-selected') {
      if (ctxRef.readOnly) return notice(container, 'Solo lectura: no puedes borrar.');
      const rows = dataset.rows(loadState()).filter((row) => toolUi.selected.includes(row.__id));
      if (!rows.length) return notice(container, 'Selecciona al menos una fila.');
      if (!dataset.stateKey || !rows.every((row) => row.__deletable)) {
        return notice(
          container,
          'Sólo se pueden borrar registros creados en el panel. Los ejemplos originales se conservan.'
        );
      }
      setToolUi({ armed: { type: 'delete' } });
      go(ctxRef);
      return;
    }
    if (button.dataset.toolDeleteCancel || button.dataset.toolResetCancel) {
      setToolUi({ armed: null });
      go(ctxRef);
      return;
    }
    if (button.dataset.toolDeleteConfirm) return confirmDelete(container, ctxRef, dataset);
    if (button.dataset.toolImportArm) {
      setToolUi({ armed: { type: 'import' } });
      go(ctxRef);
      return;
    }
    if (button.dataset.toolImportConfirm) return confirmImport(container, ctxRef);
    if (button.dataset.toolResetArm) {
      setToolUi({ armed: { type: 'reset' } });
      go(ctxRef);
      return;
    }
    if (button.dataset.toolResetConfirm) return confirmReset(container, ctxRef);
    if (button.dataset.toolUndo) {
      if (ctxRef.readOnly) return notice(container, 'Solo lectura: no puedes deshacer.');
      const entry = toolUi.undo.find((item) => item.id === button.dataset.toolUndo);
      if (!entry) return notice(container, 'Esa acción ya no está disponible.');
      const { stack } = takeUndo(toolUi.undo, entry.id);
      setToolUi({ undo: stack });
      restore(container, ctxRef, entry, 'Acción deshecha con éxito.');
    }
  });
}

function confirmDelete(container, ctx, dataset) {
  const selected = [...toolUi.selected];
  const check = evaluateConfirmation(String(selected.length), confirmValue(container), true);
  if (!check.ok) {
    return notice(container, check.errors.join(' '));
  }
  const expected = stateFingerprint(loadState());
  const before = { [dataset.stateKey]: [...(loadState()[dataset.stateKey] || [])] };
  const result = casWrite((state) => {
    state[dataset.stateKey] = (state[dataset.stateKey] || []).filter(
      (item) => !selected.includes(item.id)
    );
    for (const id of selected) {
      recordWrite(state, { action: 'tool_borrado', entity: dataset.stateKey, entityId: id });
    }
  });
  if (!result.ok)
    return notice(container, 'Los datos cambiaron en otra pestaña; vuelve a intentarlo.');
  const entry = {
    id: `undo-${Date.now().toString(36)}`,
    label: `Borrar ${selected.length} registro(s) de ${dataset.label}`,
    at: new Date().toISOString(),
    revision: expected,
    before,
  };
  pushToolUndo(entry);
  setToolUi({ selected: [], armed: null });
  showToast('Registros borrados del navegador.', {
    actionLabel: 'Deshacer',
    onAction: () => {
      const { stack } = takeUndo(toolUi.undo, entry.id);
      setToolUi({ undo: stack });
      restore(container, ctx, entry, 'Borrado deshecho.');
    },
    timeout: 6000,
  });
  notice(container, 'Borrado registrado en la auditoría.');
  go(ctx);
}

function confirmImport(container, ctx) {
  const preview = toolUi.preview;
  if (!preview?.result.ok || !preview.incoming)
    return notice(container, 'No hay un respaldo válido.', 'tool-backup-status');
  const check = evaluateConfirmation('IMPORTAR', confirmValue(container), true);
  if (!check.ok) return notice(container, check.errors.join(' '), 'tool-backup-status');
  const expected = stateFingerprint(loadState());
  const keys = Object.keys(preview.incoming);
  const before = Object.fromEntries(keys.map((key) => [key, loadState()[key]]));
  const result = casWrite((state) => {
    for (const [key, value] of Object.entries(preview.incoming)) state[key] = value;
    recordWrite(state, {
      action: 'tool_importacion',
      entity: 'backup',
      entityId: preview.name,
      after: { keys },
    });
  });
  if (!result.ok)
    return notice(
      container,
      'Los datos cambiaron en otra pestaña; vuelve a validar.',
      'tool-backup-status'
    );
  // La segunda lectura vuelve a sanear cada clave importada antes de guardarla.
  saveState(loadState());
  const entry = {
    id: `undo-${Date.now().toString(36)}`,
    label: `Importar ${keys.length} clave(s) desde ${preview.name}`,
    at: new Date().toISOString(),
    revision: expected,
    before,
  };
  pushToolUndo(entry);
  setToolUi({ armed: null });
  showToast('Respaldo aplicado en este navegador.', {
    actionLabel: 'Deshacer',
    onAction: () => {
      const { stack } = takeUndo(toolUi.undo, entry.id);
      setToolUi({ undo: stack });
      restore(container, ctx, entry, 'Importación deshecha.');
    },
    timeout: 6000,
  });
  notice(container, 'Importación aplicada y auditada.', 'tool-backup-status');
  go(ctx);
}

function confirmReset(container, ctx) {
  const check = evaluateConfirmation('RESTAURAR', confirmValue(container), true);
  if (!check.ok) return notice(container, check.errors.join(' '), 'tool-reset-status');
  const keys = [
    'orders',
    'tracking',
    'lists',
    'activeListId',
    'alerts',
    'notifications',
    'savedCarts',
    'adminPromotions',
    'adminBenefits',
    'adminStores',
    'adminQa',
  ];
  const expected = stateFingerprint(loadState());
  const before = Object.fromEntries(keys.map((key) => [key, loadState()[key]]));
  const result = casWrite((state) => {
    state.orders = createDemoOrders();
    state.tracking = {};
    state.lists = [];
    state.activeListId = null;
    state.alerts = [];
    state.notifications = [];
    state.savedCarts = [];
    state.adminPromotions = [];
    state.adminBenefits = [];
    state.adminStores = [];
    state.adminQa = {};
    recordWrite(state, { action: 'tool_restablecer', entity: 'demo', after: { keys } });
  });
  if (!result.ok)
    return notice(
      container,
      'Los datos cambiaron en otra pestaña; vuelve a intentarlo.',
      'tool-reset-status'
    );
  const entry = {
    id: `undo-${Date.now().toString(36)}`,
    label: 'Restablecer datos de ejemplo',
    at: new Date().toISOString(),
    revision: expected,
    before,
  };
  pushToolUndo(entry);
  setToolUi({ armed: null });
  showToast('Datos de ejemplo restablecidos.', {
    actionLabel: 'Deshacer',
    onAction: () => {
      const { stack } = takeUndo(toolUi.undo, entry.id);
      setToolUi({ undo: stack });
      restore(container, ctx, entry, 'Restablecimiento deshecho.');
    },
    timeout: 6000,
  });
  notice(container, 'Datos restablecidos y registrados.', 'tool-reset-status');
  go(ctx);
}
