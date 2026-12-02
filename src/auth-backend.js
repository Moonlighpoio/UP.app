/**
 * UP · Cliente del backend de autenticación opcional (FASE P5).
 * Sólo se usa cuando el modo backend está activo. El token de sesión viaja en
 * una cookie HttpOnly: este módulo nunca lo lee ni lo guarda. El CSRF usa
 * doble cookie (`up_csrf` legible + header `x-csrf-token`).
 */
import { updateState } from './storage.js';

const API_BASE = '/api/auth';
const CSRF_COOKIE = 'up_csrf';
const CSRF_HEADER = 'x-csrf-token';
const REQUEST_TIMEOUT_MS = 8000;

const FIELD_MESSAGES = {
  name: 'Escribe tu nombre (al menos 2 caracteres).',
  email: 'Escribe un correo válido, por ejemplo prueba@ejemplo.cl.',
  password: 'La contraseña debe tener al menos 8 caracteres.',
  role: 'El rol solicitado no es válido.',
};

function cookieValue(name) {
  const raw = globalThis.document?.cookie || '';
  for (const part of raw.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

export function csrfToken() {
  return cookieValue(CSRF_COOKIE);
}

function timeoutError() {
  const error = new Error('El backend local no respondió a tiempo.');
  error.status = 0;
  return error;
}

async function request(path, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method !== 'GET') {
      const token = csrfToken();
      if (token) headers[CSRF_HEADER] = token;
    }
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (!response.ok || !payload || payload.ok === false) {
      const error = new Error(payload?.error || 'No se pudo completar la operación.');
      error.status = response.status;
      error.payload = payload;
      throw error;
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') throw timeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function publicUser(user) {
  if (!user || typeof user.id !== 'string') return null;
  return {
    id: user.id,
    name: typeof user.name === 'string' ? user.name.slice(0, 80) : '',
    email: typeof user.email === 'string' ? user.email.slice(0, 254) : '',
    role: user.role === 'admin' ? 'admin' : 'viewer',
    active: user.active !== false,
    createdAt: typeof user.createdAt === 'string' ? user.createdAt : null,
  };
}

/** Sólo guarda el usuario público y una sesión sintética; nunca el bearer. */
function backendState(payload) {
  const user = publicUser(payload?.user);
  const expiresAt = Date.parse(payload?.expiresAt || '');
  if (!user || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const iso = new Date(expiresAt).toISOString();
  return {
    active: true,
    user,
    session: {
      token: 'backend-cookie',
      userId: user.id,
      createdAt: new Date().toISOString(),
      expiresAt: iso,
    },
    expiresAt: iso,
    syncedAt: new Date().toISOString(),
  };
}

function commitSession(payload) {
  const next = backendState(payload);
  updateState((state) => {
    state.authBackend = next;
  });
  return next;
}

export function clearBackendSession() {
  updateState((state) => {
    state.authBackend = null;
  });
}

/**
 * Bootstrap: si el servidor reconoce la cookie, refleja el usuario en el
 * estado. Un fallo de red conserva la sesión conocida para no expulsar al
 * usuario por un parpadeo del servidor; una respuesta 200 sin sesión la borra.
 */
export async function syncBackendSession() {
  try {
    const payload = await request('/me');
    if (payload.authenticated) return commitSession(payload);
    clearBackendSession();
    return null;
  } catch (error) {
    if (error?.status === 0) return null;
    clearBackendSession();
    return null;
  }
}

function failure(error) {
  const status = Number(error?.status) || 0;
  const payload = error?.payload || null;
  const fields = Array.isArray(payload?.fields) ? payload.fields : [];
  const errors = fields
    .filter((field) => FIELD_MESSAGES[field])
    .map((field) => ({ field, message: FIELD_MESSAGES[field] }));

  if (status === 409 && !errors.length) {
    errors.push({
      field: 'email',
      message: 'Ese correo ya está registrado en el backend local.',
    });
  }
  if (status === 401 && !errors.length) {
    errors.push({ field: 'password', message: 'Correo o contraseña incorrectos.' });
  }

  let message = payload?.error || error?.message || 'No se pudo completar la operación.';
  if (status === 0) message = 'No se pudo contactar el backend local.';
  if (status === 429) message = 'Demasiados intentos. Espera un minuto y vuelve a probar.';
  if (status === 403 && /csrf/i.test(message)) {
    message = 'El token de seguridad expiró. Recarga la página y vuelve a intentar.';
  }
  return { ok: false, errors, message };
}

export async function backendLogin({ email, password } = {}) {
  try {
    const payload = await request('/login', {
      method: 'POST',
      body: { email, password },
    });
    if (!backendState(payload)) {
      return { ok: false, errors: [], message: 'El servidor no devolvió una sesión válida.' };
    }
    commitSession(payload);
    return { ok: true, user: payload.user };
  } catch (error) {
    return failure(error);
  }
}

export async function backendRegister({ name, email, password } = {}) {
  try {
    const payload = await request('/register', {
      method: 'POST',
      body: { name, email, password },
    });
    if (!backendState(payload)) {
      return { ok: false, errors: [], message: 'El servidor no devolvió una sesión válida.' };
    }
    commitSession(payload);
    return { ok: true, user: payload.user };
  } catch (error) {
    return failure(error);
  }
}

/** Cierra la cookie HttpOnly en el servidor y borra el reflejo local. */
export async function backendLogout() {
  try {
    await request('/logout', { method: 'POST', body: {} });
  } catch {
    // Aunque el servidor no responda, no dejamos una sesión backend visible.
  } finally {
    clearBackendSession();
  }
  return { ok: true };
}
