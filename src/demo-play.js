/**
 * UP · «Probar como usuario» (FASE P3).
 * Sesión local reversible con cuentas públicas de demostración. No es un
 * control de acceso: cualquier dato de esta sesión vive en este navegador.
 */
import { DEMO_ACCOUNTS, createSession, sessionUser } from './auth.js';

export function demoAccountFor(state, role) {
  const wanted = role === 'admin' ? 'admin' : 'viewer';
  const account = DEMO_ACCOUNTS.find((item) => item.role === wanted);
  if (!account) return null;
  const user = (state?.users || []).find(
    (item) => item.email === account.email && item.active !== false
  );
  return user || null;
}

/** Cambia a una cuenta de prueba y recuerda el rol previo para poder volver. */
export function startDemoPlay(state, { now = Date.now(), role = 'viewer' } = {}) {
  const user = demoAccountFor(state, role);
  if (!user) return { ok: false, error: 'Primero siembra las cuentas de demostración.' };
  const previousRole = sessionUser(state)?.role === 'admin' ? 'admin' : 'viewer';
  state.demoPlay = {
    active: true,
    startedAt: new Date(now).toISOString(),
    previousRole,
    playedRole: role === 'admin' ? 'admin' : 'viewer',
  };
  state.session = createSession(user.id, { now });
  state.profile = { name: user.name, email: user.email };
  return { ok: true, user };
}

/** Restaura la sesión previa y apaga la barra de «Modo prueba». */
export function stopDemoPlay(state, { now = Date.now() } = {}) {
  if (state?.demoPlay?.active !== true) {
    return { ok: false, error: 'No hay una sesión de prueba activa.' };
  }
  const previousRole = state.demoPlay.previousRole === 'admin' ? 'admin' : 'viewer';
  const user =
    demoAccountFor(state, previousRole) ||
    demoAccountFor(state, 'viewer') ||
    demoAccountFor(state, 'admin');
  state.session = user ? createSession(user.id, { now }) : null;
  state.demoPlay = null;
  return { ok: true, user };
}

export function isDemoPlay(state) {
  return state?.demoPlay?.active === true && !!sessionUser(state);
}
