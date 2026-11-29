/** Tabla reutilizable del panel (FASE P3): accesible, ordenable y paginada. */
import { esc } from '../utils.js';
import { getCell } from '../admin-tools.js';

const arrow = (dir) => (dir === 'desc' ? '↓' : '↑');

export function toolColumnPicker(columns, enabled) {
  return `<fieldset class="up-tool-columns">
    <legend>Columnas visibles</legend>
    <div class="up-tool-columns-list">${columns
      .map(
        (column) => `<label><input type="checkbox" data-tool-column="${esc(column.key)}"
          ${column.required || enabled.includes(column.key) ? 'checked' : ''}
          ${column.required ? 'disabled' : ''}> ${esc(column.label)}${
            column.required ? ' (obligatoria)' : ''
          }</label>`
      )
      .join('')}</div>
  </fieldset>`;
}

export function toolTable({
  id = 'up-tool-table',
  caption,
  columns,
  rows,
  sort = { key: '', dir: 'asc' },
  selected = [],
  selectable = true,
  readOnly = false,
  idOf = (row) => row?.id,
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const selectedIds = selected.map(String);
  const head = columns
    .map((column) => {
      const active = sort.key === column.key;
      const dir = active && sort.dir === 'desc' ? 'descending' : active ? 'ascending' : 'none';
      return `<th scope="col" aria-sort="${dir}" data-tool-header="${esc(column.key)}">
        <button type="button" class="up-tool-sort" data-tool-sort="${esc(column.key)}"
          aria-label="Ordenar por ${esc(column.label)}" ${column.sortable === false ? 'disabled' : ''}>
          ${esc(column.label)} <span aria-hidden="true">${active ? arrow(sort.dir) : '↕'}</span>
        </button>
      </th>`;
    })
    .join('');
  const body = list.length
    ? list
        .map((row) => {
          const rowId = String(idOf(row) ?? '');
          const checked = selectedIds.includes(rowId) ? 'checked' : '';
          return `<tr data-tool-row="${esc(rowId)}">
            ${
              selectable && !readOnly
                ? `<td><input type="checkbox" data-tool-select="${esc(rowId)}" ${checked}
                    aria-label="Seleccionar ${esc(String(getCell(row, columns[0]) || rowId))}"></td>`
                : ''
            }
            ${columns
              .map((column) => `<td data-label="${esc(column.label)}">${getCell(row, column)}</td>`)
              .join('')}
          </tr>`;
        })
        .join('')
    : `<tr><td colspan="${columns.length + (selectable && !readOnly ? 1 : 0)}">
        Sin filas para este filtro.
      </td></tr>`;
  const allChecked =
    list.length > 0 && list.every((row) => selectedIds.includes(String(idOf(row) ?? '')));
  return `<div class="up-table-wrap">
    <table class="up-data-table up-tool-table" id="${esc(id)}">
      <caption>${esc(caption || 'Datos de demostración')}</caption>
      <thead><tr>
        ${
          selectable && !readOnly
            ? `<th scope="col"><input type="checkbox" data-tool-select-all="1" ${allChecked ? 'checked' : ''}
                aria-label="Seleccionar todas las filas de esta página"></th>`
            : ''
        }
        ${head}
      </tr></thead>
      <tbody>${body}</tbody>
    </table>
  </div>`;
}

export function toolPagination({ page, pages, start, end, total }) {
  return `<nav class="up-tool-pagination" aria-label="Paginación de resultados">
    <p role="status" aria-live="polite">${start}–${end} de ${total}</p>
    <div class="up-tool-pagination-actions">
      <button type="button" class="up-btn-secondary" data-tool-page="prev" ${
        page <= 1 ? 'disabled' : ''
      }>Anterior</button>
      <span>Página ${page} de ${pages}</span>
      <button type="button" class="up-btn-secondary" data-tool-page="next" ${
        page >= pages ? 'disabled' : ''
      }>Siguiente</button>
    </div>
  </nav>`;
}

export function toolSelectionBar(count, { readOnly = false } = {}) {
  if (readOnly || !count) return '';
  return `<div class="up-tool-selection" role="status" aria-live="polite">
    <strong>${count} fila(s) seleccionada(s)</strong>
    <button type="button" class="up-btn-secondary" data-tool-action="export-selected">Exportar selección CSV</button>
    <button type="button" class="up-btn-secondary" data-tool-action="delete-selected">Borrar selección…</button>
    <button type="button" class="up-btn-secondary" data-tool-action="clear-selection">Limpiar selección</button>
  </div>`;
}
