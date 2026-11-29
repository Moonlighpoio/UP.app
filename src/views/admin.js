/** Vistas del panel `#/admin` (FASE P2): 15 secciones operativas. */
import { loadState, updateState } from '../storage.js';
import { sessionUser } from '../auth.js';
import { adminShell, setTesterRole } from '../admin.js';
import { mountAdminSearch } from '../admin-search.js';
import { adminSectionHtml } from './admin-sections.js';
import { bindAdminSection } from './admin-actions.js';
import { bindAdminTools } from './admin-tools-actions.js';

export function adminView(sectionId) {
  let search = null;
  let bound = false;
  let currentCtx = null;
  const liveCtx = new Proxy({}, { get: (_, key) => currentCtx?.[key] });

  return {
    element: 'view-dynamic',
    render(container, ctx) {
      const state = loadState();
      const user = sessionUser(state);
      const readOnly = user?.role !== 'admin';
      const denied = ctx.query.get('denied') === '1';
      const deniedMarkup = denied
        ? '<aside class="up-test-notice" role="alert"><strong>ACCESO DENEGADO</strong><p>Esa sección requiere el rol admin. Activa «Modo tester» o ingresa con la cuenta admin de prueba.</p></aside>'
        : '';
      const options = {
        from: ctx.query.get('from') || '',
        to: ctx.query.get('to') || '',
        query: ctx.query,
        readOnly,
      };
      const body = `${deniedMarkup}${adminSectionHtml(sectionId, state, options)}`;
      container.innerHTML = adminShell(sectionId, body, { readOnly, user });

      const menuToggle = container.querySelector('#admin-menu-toggle');
      menuToggle?.addEventListener('click', () => {
        const open = menuToggle.getAttribute('aria-expanded') === 'true';
        menuToggle.setAttribute('aria-expanded', String(!open));
        container.querySelector('#admin-menu-list')?.classList.toggle('is-open', !open);
      });

      const tester = container.querySelector('#admin-tester-toggle');
      tester?.addEventListener('change', () => {
        const role = tester.checked ? 'admin' : 'viewer';
        const changed = updateState((saved) => setTesterRole(saved, role));
        if (!changed) {
          tester.checked = !tester.checked;
          return;
        }
        const query = new URLSearchParams(ctx.query);
        query.delete('denied');
        ctx.navigate(`#${ctx.path}${query.toString() ? `?${query}` : ''}`);
      });

      currentCtx = { ...ctx, readOnly };
      if (!bound) {
        bindAdminSection(container, liveCtx);
        bindAdminTools(container, liveCtx);
        bound = true;
      }
      search = mountAdminSearch(ctx);
    },
    destroy() {
      search?.close();
      search = null;
    },
  };
}
