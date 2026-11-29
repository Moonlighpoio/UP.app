/**
 * Estado efímero de las herramientas del panel (FASE P3).
 * No se persiste: selección, columnas y confirmaciones viven sólo en esta
 * pestaña. El historial de deshacer tampoco se guarda en el estado local.
 */
import { pushUndo } from './admin-tools.js';

function initial() {
  return {
    dataset: 'promociones',
    columns: {},
    selected: [],
    armed: null,
    preview: null,
    undo: [],
    notice: '',
  };
}

export const toolUi = initial();

export function resetToolUi() {
  Object.assign(toolUi, initial());
}

export function setToolUi(patch) {
  Object.assign(toolUi, patch);
}

export function pushToolUndo(entry) {
  toolUi.undo = pushUndo(toolUi.undo, entry);
}
