/** Acciones del panel P2. Toda escritura usa updateState + recordWrite. */
import { esc } from '../utils.js';
import { updateState, loadState } from '../storage.js';
import { createDemoOrders } from '../demo-orders.js';
import { FEATURES, setFlag } from '../flags.js';
import { recordWrite, setUserRole } from '../admin.js';
import { moderateReport } from '../reports.js';
import { state as appState } from '../state.js';
import { systemHealth, toCsv, analyticsSummary } from '../admin-data.js';

function notice(container, message) {
  const status = container.querySelector('.up-admin-form-status, #admin-audit-status');
  if (status) status.textContent = message;
  else {
    let live = container.querySelector('#admin-action-status');
    if (!live) {
      live = document.createElement('p');
      live.id = 'admin-action-status';
      live.className = 'up-text-muted';
      live.setAttribute('role', 'status');
      live.setAttribute('aria-live', 'polite');
      container.querySelector('.up-admin-content')?.prepend(live);
    }
    live.textContent = message;
  }
}

function rerender(ctx) {
  ctx.navigate(`#${ctx.path}${ctx.query.toString() ? `?${ctx.query}` : ''}`);
}

function write(ctx, container, mutator, message) {
  if (ctx.readOnly) {
    notice(container, 'Solo lectura: tu rol viewer no puede escribir.');
    return;
  }
  updateState(mutator);
  notice(container, message);
  rerender(ctx);
}

function formValues(form) {
  return Object.fromEntries(new globalThis.FormData(form).entries());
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

function setQuery(ctx, key, value) {
  const query = new URLSearchParams(ctx.query);
  if (value) query.set(key, value);
  else query.delete(key);
  ctx.navigate(`#${ctx.path}${query.toString() ? `?${query}` : ''}`);
}

function updateSku(productId, chainId, patch, action) {
  const product = appState.products.find((item) => item.id === productId);
  if (!product?.skus?.[chainId]) return false;
  const before = { ...product.skus[chainId] };
  Object.assign(product.skus[chainId], patch);
  updateState((state) =>
    recordWrite(state, {
      action,
      entity: 'offer',
      entityId: `${productId}_${chainId}`,
      before: { status: before.status },
      after: { status: product.skus[chainId].status },
    })
  );
  return true;
}

const boundContainers = new WeakMap();

/**
 * El contenedor `#view-dynamic` se reutiliza entre secciones. Los listeners se
 * instalan una sola vez, pero `ctx` se resuelve en cada evento para apuntar
 * siempre a la sección activa (antes quedaba anclado a la primera vista).
 */
export function bindAdminSection(container, initialCtx) {
  const existing = boundContainers.get(container);
  if (existing) {
    existing.ctx = initialCtx;
    return;
  }
  const ref = { ctx: initialCtx };
  boundContainers.set(container, ref);
  const ctx = new Proxy({}, { get: (_, key) => ref.ctx?.[key] });
  container.addEventListener('submit', (event) => {
    const form = event.target.closest('form');
    if (!form) return;
    const values = formValues(form);

    if (form.matches('[data-catalog-filter]')) {
      event.preventDefault();
      setQuery(ctx, 'q', values.q || '');
      setQuery(ctx, 'category', values.category || '');
      return;
    }
    if (form.matches('[data-report-filter]')) {
      event.preventDefault();
      setQuery(ctx, 'status', values.status || '');
      return;
    }
    if (form.matches('[data-report-history-form]')) {
      event.preventDefault();
      setQuery(ctx, 'productId', values.productId || '');
      return;
    }
    if (form.matches('[data-analytics-filter]')) {
      event.preventDefault();
      setQuery(ctx, 'from', values.from || '');
      setQuery(ctx, 'to', values.to || '');
      return;
    }
    if (form.matches('[data-audit-filter]')) {
      event.preventDefault();
      for (const key of ['who', 'action', 'from', 'to']) setQuery(ctx, key, values[key] || '');
      return;
    }
    if (ctx.readOnly) {
      event.preventDefault();
      notice(container, 'Solo lectura: tu rol viewer no puede escribir.');
      return;
    }
    if (form.matches('[data-config-form]')) {
      event.preventDefault();
      const before = { ...loadState().settings };
      write(
        ctx,
        container,
        (state) => {
          state.settings = {
            ...state.settings,
            ...Object.fromEntries(
              Object.entries(values).map(([key, value]) => [key, Number(value)])
            ),
          };
          recordWrite(state, {
            action: 'config_cambio',
            entity: 'settings',
            before,
            after: state.settings,
          });
        },
        'Umbrales guardados y registrados en auditoría.'
      );
      return;
    }
    if (form.matches('[data-admin-create]')) {
      event.preventDefault();
      const kind = form.dataset.adminCreate;
      const id = `${kind}-${Date.now().toString(36)}`;
      if (kind === 'promotion') {
        if (values.end < values.start)
          return notice(container, 'La vigencia termina antes de empezar.');
      }
      if (kind === 'store') {
        const lat = Number(values.lat);
        const lng = Number(values.lng);
        if (
          !Number.isFinite(lat) ||
          Math.abs(lat) > 90 ||
          !Number.isFinite(lng) ||
          Math.abs(lng) > 180
        )
          return notice(container, 'Coordenadas fuera de rango.');
      }
      const item = {
        ...values,
        id,
        isDemo: true,
        status: 'demo',
        source: values.source || 'UP · texto propio (demo)',
        verifiedAt: null,
        period: kind === 'promotion' ? `${values.start} al ${values.end}` : values.period || '',
      };
      if (kind === 'store') {
        item.name = item.title;
        item.lat = Number(values.lat);
        item.lng = Number(values.lng);
      }
      write(
        ctx,
        container,
        (state) => {
          const key = {
            promotion: 'adminPromotions',
            benefit: 'adminBenefits',
            store: 'adminStores',
          }[kind];
          state[key] = [...(state[key] || []), item];
          recordWrite(state, {
            action: `${kind}_creado`,
            entity: kind,
            entityId: id,
            after: { title: item.title || item.name },
          });
        },
        'Guardado como ejemplo en este navegador.'
      );
    }
  });

  container.addEventListener('change', (event) => {
    const target = event.target;
    const flagId = target.dataset.flagToggle;
    if (flagId) {
      if (ctx.readOnly) {
        target.checked = !target.checked;
        return notice(container, 'Solo lectura: no puedes cambiar flags.');
      }
      updateState((state) => setFlag(state, flagId, target.checked));
      return rerender(ctx);
    }
    if (target.dataset.qaPass || target.dataset.qaDate) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes guardar QA.');
      const id = target.dataset.qaPass || target.dataset.qaDate;
      const isPass = target.dataset.qaPass ? target.checked : !!loadState().adminQa?.[id]?.passed;
      write(
        ctx,
        container,
        (state) => {
          const previous = state.adminQa?.[id] || {};
          state.adminQa = {
            ...(state.adminQa || {}),
            [id]: {
              passed: isPass,
              at: target.dataset.qaDate
                ? new Date(`${target.value}T12:00:00Z`).toISOString()
                : new Date().toISOString(),
              notes: previous.notes || '',
            },
          };
          recordWrite(state, {
            action: 'qa_actualizado',
            entity: 'feature',
            entityId: id,
            before: { passed: previous.passed || false, at: previous.at || null },
            after: { passed: isPass, at: state.adminQa[id].at },
          });
        },
        'Checklist de QA guardado.'
      );
      return;
    }
    const orderId = target.dataset.orderStatus;
    if (orderId) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes cambiar pedidos.');
      return write(
        ctx,
        container,
        (state) => {
          const order = state.orders.find((item) => item.id === orderId);
          if (!order) return;
          const before = { status: order.status };
          order.status = target.value;
          recordWrite(state, {
            action: 'order_status',
            entity: 'order',
            entityId: orderId,
            before,
            after: { status: order.status },
          });
        },
        'Estado del pedido actualizado.'
      );
    }
  });

  container.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    const detail = button.dataset.productDetail;
    if (detail) {
      const row = container.querySelector(`[data-product-row="${globalThis.CSS.escape(detail)}"]`);
      if (row) {
        row.hidden = !row.hidden;
        button.setAttribute('aria-expanded', String(!row.hidden));
      }
      return;
    }
    const open = button.dataset.openFeature;
    if (open) {
      const feature = FEATURES.find((item) => item.id === open);
      if (feature) ctx.navigate(feature.route);
      return;
    }
    const offer = button.dataset.verifyOffer || button.dataset.breakOffer;
    if (offer) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes editar ofertas.');
      const [productId, chainId] = offer.split('|');
      const verified = !!button.dataset.verifyOffer;
      const ok = updateSku(
        productId,
        chainId,
        {
          status: verified ? 'verified' : 'broken',
          verifiedAt: verified ? new Date().toISOString() : undefined,
        },
        verified ? 'offer_verificada' : 'offer_marcada_rota'
      );
      notice(
        container,
        ok
          ? verified
            ? 'Oferta verificada localmente.'
            : 'Oferta marcada como rota.'
          : 'No se encontró la oferta.'
      );
      return rerender(ctx);
    }
    const report = button.dataset.reportAction;
    if (report) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes moderar.');
      const [action, id] = report.split('|');
      const reason = action === 'rechazar' ? globalThis.prompt('Motivo del rechazo:') : '';
      if (action === 'rechazar' && !reason)
        return notice(container, 'El rechazo necesita un motivo.');
      return write(
        ctx,
        container,
        (state) => {
          const result = moderateReport(state, id, {
            action,
            reason,
            resolvedBy: 'admin-demo',
            role: 'admin',
          });
          if (!result.ok) notice(container, result.error);
        },
        'Reporte actualizado.'
      );
    }
    const createKind = button.dataset.adminCreate;
    if (createKind) {
      container
        .querySelector(`[data-admin-create="${createKind}"]`)
        ?.scrollIntoView({ block: 'center' });
      return;
    }
    const del = button.dataset.adminDelete;
    if (del) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes borrar.');
      const [kind, id] = del.split('|');
      if (!globalThis.confirm(`¿Borrar el ejemplo ${id}? Esta acción no se puede deshacer.`))
        return;
      const key = { promotion: 'adminPromotions', benefit: 'adminBenefits', store: 'adminStores' }[
        kind
      ];
      // Los registros de ejemplo originales no se borran: sólo los creados en el panel.
      return write(
        ctx,
        container,
        (state) => {
          state[key] = (state[key] || []).filter((item) => item.id !== id);
          recordWrite(state, { action: `${kind}_baja`, entity: kind, entityId: id });
        },
        'Registro eliminado si era propio del panel.'
      );
    }
    const demo = button.dataset.demoAction;
    if (demo) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes ejecutar acciones.');
      return write(
        ctx,
        container,
        (state) => {
          if (demo === 'reiniciar-pedidos') {
            state.orders = createDemoOrders();
            state.tracking = {};
            recordWrite(state, { action: 'pedidos_reiniciados', entity: 'order' });
          } else {
            state.jobs = [
              ...(state.jobs || []),
              {
                id: `job-${Date.now().toString(36)}`,
                action: demo,
                at: new Date().toISOString(),
                isDemo: true,
              },
            ];
            recordWrite(state, { action: demo, entity: 'job', entityId: state.jobs.at(-1).id });
          }
        },
        'Acción simulada registrada. No se contactó a ninguna cadena.'
      );
    }
    if (button.dataset.storePreview) {
      const store = [
        ...(globalThis.window?.UP_DEMO_DATA?.stores || []),
        ...loadState().adminStores,
      ].find((item) => item.id === button.dataset.storePreview);
      const preview = container.querySelector('#admin-store-preview');
      if (preview && store) {
        const lat = Number(store.lat);
        const lng = Number(store.lng);
        preview.innerHTML = `<p><strong>${esc(store.name)}</strong> · ${esc(store.comuna || '—')}</p>
          ${
            Number.isFinite(lat) && Number.isFinite(lng)
              ? `<p>Coordenadas: ${esc(lat)}, ${esc(lng)}. Origen: ${esc(store.source || 'ejemplo')}.</p>`
              : '<p>Sin coordenadas verificadas: no se muestra ubicación precisa.</p>'
          }`;
      }
      return;
    }
    if (button.dataset.orderDetail) {
      const order = loadState().orders.find((item) => item.id === button.dataset.orderDetail);
      const target = container.querySelector('#admin-order-detail');
      if (target && order) {
        target.innerHTML = `<h3>Subpedidos de ${esc(order.id)}</h3><ul class="up-admin-kv">${(
          order.storeGroups || []
        )
          .map(
            (group) =>
              `<li>${esc(group.storeName)}: ${(group.items || [])
                .map((item) => `${esc(item.name)} ×${item.qty}`)
                .join(', ')} · ${esc(String(group.status || 'simulado'))}</li>`
          )
          .join('')}</ul>`;
      }
      return;
    }
    if (button.dataset.userRole) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes cambiar roles.');
      const [id, role] = button.dataset.userRole.split('|');
      return write(
        ctx,
        container,
        (state) => {
          setUserRole(state, id, role);
        },
        'Rol actualizado en la sesión local.'
      );
    }
    if (button.dataset.userActive || button.dataset.userReset || button.dataset.userDelete) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes modificar cuentas.');
      const activeId = button.dataset.userActive?.split('|')[0];
      const resetId = button.dataset.userReset;
      const deleteId = button.dataset.userDelete;
      return write(
        ctx,
        container,
        (state) => {
          const user = state.users.find((item) => item.id === (activeId || resetId || deleteId));
          if (!user) return;
          if (activeId) {
            const before = { active: user.active };
            user.active = !user.active;
            recordWrite(state, {
              action: 'user_activo',
              entity: 'user',
              entityId: user.id,
              before,
              after: { active: user.active },
            });
          } else if (resetId) {
            state.session = null;
            recordWrite(state, { action: 'session_reset', entity: 'user', entityId: resetId });
          } else {
            const before = { name: user.name, email: user.email, role: user.role };
            state.users = state.users.filter((item) => item.id !== deleteId);
            state.session = state.session?.userId === deleteId ? null : state.session;
            state.reports = (state.reports || []).map((item) =>
              item.userId === deleteId ? { ...item, userId: null } : item
            );
            recordWrite(state, {
              action: 'user_borrado',
              entity: 'user',
              entityId: deleteId,
              before,
            });
          }
        },
        'Cuenta actualizada sin mostrar contraseñas.'
      );
    }
    if (button.dataset.alertToggle) {
      if (ctx.readOnly) return notice(container, 'Solo lectura: no puedes cambiar alertas.');
      const id = button.dataset.alertToggle;
      return write(
        ctx,
        container,
        (state) => {
          const alert = state.alerts.find((item) => item.id === id);
          if (!alert) return;
          alert.active = alert.active === false;
          recordWrite(state, {
            action: 'alert_toggle',
            entity: 'alert',
            entityId: id,
            after: { active: alert.active },
          });
        },
        'Alerta actualizada.'
      );
    }
    if (button.dataset.analyticsExport) {
      const summary = analyticsSummary(loadState().analytics, {
        from: ctx.query.get('from') || null,
        to: ctx.query.get('to') || null,
      });
      const rows = [
        ...summary.searches.map((item) => ['busqueda', item.label, item.value]),
        ...summary.noResults.map((item) => ['sin_resultado', item.label, item.value]),
        ...summary.productsViewed.map((item) => ['vista_producto', item.label, item.value]),
        ...summary.productsAdded.map((item) => ['agregar_carrito', item.label, item.value]),
        ...summary.funnel.map((item) => ['embudo', item.label, item.value]),
      ];
      const csv = toCsv(['tipo', 'etiqueta', 'valor'], rows);
      notice(
        container,
        download('up-analitica-demo.csv', csv, 'text/csv')
          ? 'CSV preparado para descargar.'
          : 'Descarga bloqueada: usa la vista de datos.'
      );
      return;
    }
    if (button.dataset.auditExport) {
      const state = loadState();
      const json = JSON.stringify(
        { exportedAt: new Date().toISOString(), demo: true, entries: state.audit },
        null,
        2
      );
      const preview = container.querySelector('.up-admin-json pre');
      if (preview) preview.textContent = json;
      notice(
        container,
        download('up-auditoria-demo.json', json, 'application/json')
          ? 'Archivo de auditoría preparado.'
          : 'Descarga bloqueada: usa «Ver JSON exportable».'
      );
      return;
    }
    if (button.dataset.diagnosticDownload) {
      const state = loadState();
      const diag = systemHealth(state, appState.products, { health: null });
      notice(
        container,
        download('up-diagnostico-demo.json', JSON.stringify(diag, null, 2), 'application/json')
          ? 'Diagnóstico preparado sin datos personales.'
          : 'Descarga bloqueada: usa «Ver JSON del diagnóstico».'
      );
    }
  });
}
