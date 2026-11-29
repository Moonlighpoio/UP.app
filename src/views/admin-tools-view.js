/** Vista de herramientas transversales del panel (FASE P3). */
import { esc } from '../utils.js';
import { state as appState } from '../state.js';
import { DEMO_PROMOS, DEMO_BANK_BENEFITS } from '../demo-content.js';
import {
  filterRows,
  sortRows,
  paginateRows,
  resolveColumns,
  backupPreview,
} from '../admin-tools.js';
import { toolUi } from '../admin-tools-session.js';
import { toolTable, toolPagination, toolSelectionBar, toolColumnPicker } from './admin-table.js';

const fmtDate = (value) =>
  value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium' }).format(new Date(value))
    : '—';

const DELETABLE = new Set(['promociones', 'beneficios', 'tiendas']);

function localRows(state, key) {
  return Array.isArray(state?.[key]) ? state[key] : [];
}

function demoStores() {
  return globalThis.window?.UP_DEMO_DATA?.stores || [];
}

export const DATASETS = Object.freeze([
  {
    id: 'promociones',
    label: 'Promociones y eventos',
    rows: (state) =>
      [...DEMO_PROMOS, ...localRows(state, 'adminPromotions')].map((item, i) => ({
        ...item,
        __id: item.id || `promo-${i}`,
        __deletable: localRows(state, 'adminPromotions').some((own) => own.id === item.id),
      })),
    columns: [
      {
        key: 'titulo',
        label: 'Título',
        required: true,
        get: (row) => esc(row.title || row.name || '—'),
      },
      { key: 'cadena', label: 'Cadena', get: (row) => esc(row.chain || 'Varias cadenas') },
      { key: 'tipo', label: 'Tipo', get: (row) => esc(row.type || '—') },
      { key: 'vigencia', label: 'Vigencia', get: (row) => esc(row.period || '—') },
      { key: 'estado', label: 'Estado', get: (row) => esc(row.status || 'demo') },
      {
        key: 'origen',
        label: 'Origen',
        get: (row) => esc(row.isDemo ? 'Ejemplo' : row.source || '—'),
      },
    ],
    stateKey: 'adminPromotions',
  },
  {
    id: 'beneficios',
    label: 'Beneficios bancarios',
    rows: (state) =>
      [...DEMO_BANK_BENEFITS, ...localRows(state, 'adminBenefits')].map((item, i) => ({
        ...item,
        __id: item.id || `benefit-${i}`,
        __deletable: localRows(state, 'adminBenefits').some((own) => own.id === item.id),
      })),
    columns: [
      {
        key: 'banco',
        label: 'Banco',
        required: true,
        get: (row) => esc(row.bank || 'Banco ejemplo'),
      },
      { key: 'titulo', label: 'Beneficio', get: (row) => esc(row.title || '—') },
      { key: 'cadena', label: 'Cadena', get: (row) => esc(row.chain || 'Varias cadenas') },
      { key: 'estado', label: 'Estado', get: (row) => esc(row.status || 'demo') },
      {
        key: 'verificado',
        label: 'Verificado',
        type: 'date',
        get: (row) => esc(fmtDate(row.verifiedAt)),
      },
    ],
    stateKey: 'adminBenefits',
  },
  {
    id: 'tiendas',
    label: 'Sucursales',
    rows: (state) =>
      [...demoStores(), ...localRows(state, 'adminStores')].map((item, i) => ({
        ...item,
        __id: item.id || `store-${i}`,
        __deletable: localRows(state, 'adminStores').some((own) => own.id === item.id),
      })),
    columns: [
      {
        key: 'nombre',
        label: 'Nombre',
        required: true,
        get: (row) => esc(row.name || row.title || '—'),
      },
      { key: 'cadena', label: 'Cadena', get: (row) => esc(row.chain || '—') },
      { key: 'comuna', label: 'Comuna', get: (row) => esc(row.comuna || '—') },
      { key: 'lat', label: 'Latitud', type: 'number', get: (row) => esc(String(row.lat ?? '—')) },
      { key: 'lng', label: 'Longitud', type: 'number', get: (row) => esc(String(row.lng ?? '—')) },
      { key: 'origen', label: 'Origen', get: (row) => esc(row.source || 'ejemplo') },
    ],
    stateKey: 'adminStores',
  },
  {
    id: 'catalogo',
    label: 'Catálogo local',
    rows: () =>
      (Array.isArray(appState.products) ? appState.products : []).map((item, i) => ({
        ...item,
        __id: item.id || `product-${i}`,
        __deletable: false,
      })),
    columns: [
      { key: 'nombre', label: 'Producto', required: true, get: (row) => esc(row.name || '—') },
      { key: 'categoria', label: 'Categoría', get: (row) => esc(row.category || '—') },
      {
        key: 'cadenas',
        label: 'Cadenas',
        type: 'number',
        get: (row) => String(Object.keys(row.skus || {}).length),
      },
      { key: 'id', label: 'ID', get: (row) => esc(row.id || '—') },
    ],
    stateKey: null,
  },
  {
    id: 'auditoria',
    label: 'Auditoría',
    rows: (state) =>
      localRows(state, 'audit').map((item, i) => ({
        ...item,
        __id: item.id || `audit-${i}`,
        __deletable: false,
      })),
    columns: [
      {
        key: 'fecha',
        label: 'Fecha',
        type: 'date',
        required: true,
        get: (row) => esc(fmtDate(row.at)),
      },
      { key: 'usuario', label: 'Quién', get: (row) => esc(row.who || '—') },
      { key: 'rol', label: 'Rol', get: (row) => esc(row.role || '—') },
      { key: 'accion', label: 'Acción', get: (row) => esc(row.action || '—') },
      { key: 'entidad', label: 'Entidad', get: (row) => esc(row.entity || '—') },
    ],
    stateKey: null,
  },
]);

export function datasetById(id) {
  return DATASETS.find((item) => item.id === id) || DATASETS[0];
}

function card(title, eyebrow, body, id = '') {
  return `<section class="up-admin-card" ${id ? `aria-labelledby="${id}"` : ''}>
    <div class="up-admin-card-head"><div>
      <span class="up-eyebrow">${esc(eyebrow)}</span>
      <h2 ${id ? `id="${id}"` : ''}>${esc(title)}</h2>
    </div></div>
    ${body}
  </section>`;
}

function explorer(state, { readOnly, query }) {
  const wanted = query.get('dataset') || toolUi.dataset;
  const def = datasetById(wanted);
  const allRows = def.rows(state);
  const q = query.get('q') || '';
  const sort = {
    key: query.get('sort') || def.columns[0].key,
    dir: query.get('dir') === 'desc' ? 'desc' : 'asc',
  };
  const enabled = toolUi.columns[def.id] || def.columns.map((column) => column.key);
  const columns = resolveColumns(def.columns, enabled);
  const filtered = filterRows(allRows, q, def.columns);
  const sorted = sortRows(filtered, sort, def.columns);
  const page = paginateRows(sorted, { page: Number(query.get('page')) || 1, pageSize: 25 });
  const selected = toolUi.selected.filter((id) => allRows.some((row) => row.__id === id));
  const searchable = def.columns.map((column) => column.label).join(', ');
  const armed = toolUi.armed?.type === 'delete';
  const expected = selected.length ? `${selected.length}` : '0';

  return card(
    'Explorador de datos',
    'TABLA REUTILIZABLE',
    `
    <p class="up-text-muted">Los cinco conjuntos usan la misma tabla: ordena con los encabezados, usa Tab y Enter (← → para cambiar de columna), desplázate en horizontal en móvil y selecciona filas para exportar o borrar.</p>
    <form class="up-tool-controls" data-tool-controls>
      <label>Conjunto de datos
        <select name="dataset" data-tool-dataset>${DATASETS.map(
          (item) =>
            `<option value="${esc(item.id)}" ${item.id === def.id ? 'selected' : ''}>${esc(item.label)}</option>`
        ).join('')}</select>
      </label>
      <label>Buscar en ${esc(searchable)}
        <input name="q" value="${esc(q)}" placeholder="Término o términos" data-tool-q>
      </label>
      <button type="submit" class="up-btn-primary">Aplicar</button>
    </form>
    ${toolColumnPicker(def.columns, enabled)}
    ${toolSelectionBar(selected.length, { readOnly })}
    ${toolTable({
      id: 'up-tool-table',
      caption: `${def.label} · ${page.total} fila(s) de demostración · orden ${sort.key} ${sort.dir}`,
      columns,
      rows: page.rows,
      sort,
      selected,
      selectable: DELETABLE.has(def.id) || def.id === 'catalogo' || def.id === 'auditoria',
      readOnly,
      idOf: (row) => row.__id,
    })}
    ${toolPagination(page)}
    ${
      armed
        ? `<div class="up-tool-confirm" role="group" aria-labelledby="tool-delete-title">
            <h3 id="tool-delete-title">Confirmación por número escrito</h3>
            <p>Vas a borrar ${selected.length} registro(s) creado(s) en este navegador. Los ejemplos originales no se eliminan.</p>
            <label>Escribe <strong>${expected}</strong> para confirmar
              <input type="text" inputmode="numeric" data-tool-confirm-input autocomplete="off" maxlength="10">
            </label>
            <button type="button" class="up-btn-primary" data-tool-delete-confirm="1" ${readOnly ? 'disabled' : ''}>Borrar definitivamente</button>
            <button type="button" class="up-btn-secondary" data-tool-delete-cancel="1">Cancelar</button>
            <p class="up-tool-confirm-status" role="status" aria-live="polite"></p>
          </div>`
        : ''
    }
    <p id="tool-explorer-status" class="up-text-muted" role="status" aria-live="polite">${esc(toolUi.notice || '')}</p>
  `
  );
}

function backupCard({ readOnly }) {
  const preview = toolUi.preview;
  const rows = preview ? backupPreview(preview.current, preview.incoming) : [];
  const previewMarkup = preview
    ? `<div class="up-tool-preview" role="region" aria-label="Vista previa del respaldo">
        <p><strong>${preview.result.ok ? 'Respaldo válido' : 'Respaldo rechazado'}</strong> · ${esc(preview.name)}</p>
        ${
          preview.result.errors.length
            ? `<ul role="alert">${preview.result.errors.map((error) => `<li>${esc(error)}</li>`).join('')}</ul>`
            : ''
        }
        ${
          preview.result.warnings.length
            ? `<ul class="up-text-muted">${preview.result.warnings.map((warn) => `<li>${esc(warn)}</li>`).join('')}</ul>`
            : ''
        }
        ${
          rows.length
            ? `<div class="up-table-wrap"><table class="up-data-table">
                <caption>Cambios que se aplicarían</caption>
                <thead><tr><th scope="col">Clave</th><th scope="col">Antes</th><th scope="col">Después</th></tr></thead>
                <tbody>${rows
                  .map(
                    (row) =>
                      `<tr><td>${esc(row.key)}</td><td>${row.before}</td><td>${row.after}</td></tr>`
                  )
                  .join('')}</tbody>
              </table></div>`
            : '<p class="up-text-muted">No hay cambios respecto al estado actual.</p>'
        }
      </div>`
    : '<p class="up-text-muted">Selecciona un archivo JSON para verificarlo antes de aplicarlo.</p>';
  const armed = toolUi.armed?.type === 'import';
  return card(
    'Respaldo e importación',
    'TODO EL ESTADO LOCAL',
    `
    <p class="up-test-notice"><strong>SOLO DEMOSTRACIÓN</strong><span>El archivo excluye contraseñas, tokens y sesiones. Ningún dato sale del navegador.</span></p>
    <div class="up-tool-actions">
      <button type="button" class="up-btn-primary" data-tool-action="export-json">Exportar todo (JSON)</button>
      <button type="button" class="up-btn-secondary" data-tool-action="export-audit-csv">Exportar auditoría (CSV)</button>
    </div>
    <form class="up-tool-controls" data-tool-import-form>
      <label>Archivo de respaldo (.json)
        <input type="file" name="backup" accept="application/json,.json" data-tool-file>
      </label>
      <button type="submit" class="up-btn-secondary" ${readOnly ? 'disabled' : ''}>Validar y previsualizar</button>
    </form>
    ${previewMarkup}
    ${
      preview?.result.ok && !readOnly
        ? `<div class="up-tool-confirm">
            <p>Para aplicar el respaldo escribe <strong>IMPORTAR</strong>.</p>
            <label>Confirmación<input type="text" data-tool-confirm-input autocomplete="off" maxlength="20"></label>
            ${
              armed
                ? '<button type="button" class="up-btn-primary" data-tool-import-confirm="1">Aplicar respaldo</button>'
                : '<button type="button" class="up-btn-secondary" data-tool-import-arm="1">Preparar importación…</button>'
            }
            <p class="up-tool-confirm-status" role="status" aria-live="polite"></p>
          </div>`
        : ''
    }
    <p id="tool-backup-status" class="up-text-muted" role="status" aria-live="polite"></p>
  `
  );
}

function resetCard({ readOnly }) {
  const armed = toolUi.armed?.type === 'reset';
  return card(
    'Restablecer datos de ejemplo',
    'DOBLE CONFIRMACIÓN',
    `
    <p>Vuelve a los pedidos, listas, alertas y registros de ejemplo. No borra las cuentas demo ni modifica el catálogo.</p>
    ${
      armed
        ? `<div class="up-tool-confirm" role="group" aria-labelledby="tool-reset-title">
            <h3 id="tool-reset-title">Segunda confirmación</h3>
            <p>Escribe <strong>RESTAURAR</strong> para continuar. Esta acción se registra en la auditoría y se puede deshacer.</p>
            <label>Confirmación<input type="text" data-tool-confirm-input autocomplete="off" maxlength="20"></label>
            <button type="button" class="up-btn-primary" data-tool-reset-confirm="1" ${readOnly ? 'disabled' : ''}>Restablecer</button>
            <button type="button" class="up-btn-secondary" data-tool-reset-cancel="1">Cancelar</button>
            <p class="up-tool-confirm-status" role="status" aria-live="polite"></p>
          </div>`
        : '<button type="button" class="up-btn-secondary" data-tool-reset-arm="1">Restablecer datos de ejemplo…</button>'
    }
    <p id="tool-reset-status" class="up-text-muted" role="status" aria-live="polite"></p>
  `
  );
}

function undoCard({ readOnly }) {
  const entries = toolUi.undo.slice().reverse();
  return card(
    'Deshacer',
    'HISTORIAL DE ESTA PESTAÑA',
    `
    ${
      entries.length
        ? `<ul class="up-admin-kv">${entries
            .map(
              (entry) => `<li>${esc(entry.label)} · ${esc(fmtDate(entry.at))}
                <button type="button" class="up-btn-secondary" data-tool-undo="${esc(entry.id)}" ${
                  readOnly ? 'disabled' : ''
                }>Deshacer</button></li>`
            )
            .join('')}</ul>`
        : '<p class="up-text-muted">Todavía no hay acciones que se puedan deshacer.</p>'
    }
    <p class="up-text-muted">El botón «Deshacer» del aviso temporal también revierte la última acción.</p>
  `
  );
}

export function renderHerramientas(
  state,
  { readOnly = false, query = new URLSearchParams() } = {}
) {
  return `
    ${explorer(state, { readOnly, query })}
    ${backupCard({ readOnly })}
    ${resetCard({ readOnly })}
    ${undoCard({ readOnly })}
  `;
}
