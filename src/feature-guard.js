/**
 * UP · Consumidor real de feature flags (FASE P2).
 * Una función desactivada se sustituye por un estado explanatory accesible:
 * no intenta renderizar su vista y no lanza errores.
 */
import { esc } from './utils.js';
import { loadState } from './storage.js';
import { isFeatureEnabled } from './flags.js';

export function disabledFeatureMarkup(label) {
  return `<section class="up-view-section up-container">
    <span class="up-eyebrow">FUNCIÓN DESACTIVADA</span>
    <h1 data-view-title tabindex="-1">${esc(label)}</h1>
    <p>Esta función fue desactivada desde el panel de administración de este navegador.</p>
    <p class="up-text-muted">Puedes volver a activarla en <a href="#/admin/funciones">Panel · Funciones</a> o regresar al <a href="#/">inicio</a>.</p>
  </section>`;
}

export function guardView(view, featureId, label) {
  return {
    ...view,
    render(container, ctx) {
      const state = loadState();
      if (!isFeatureEnabled(state.flags, featureId)) {
        container.innerHTML = disabledFeatureMarkup(label);
        return;
      }
      return view.render(container, ctx);
    },
  };
}

/** Oculta enlaces marcados con data-feature cuando su flag está apagada. */
export function applyFeatureVisibility() {
  const flags = loadState().flags;
  document.querySelectorAll('[data-feature]').forEach((link) => {
    link.hidden = !isFeatureEnabled(flags, link.dataset.feature);
  });
}
