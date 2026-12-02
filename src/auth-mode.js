/**
 * UP · Selección de modo de autenticación (FASE P5).
 * La demo estática (GitHub Pages o file://) usa siempre el modo local.
 * El backend local es opt-in con `?auth=backend` y se recuerda en este
 * navegador; `?auth=local` vuelve al modo de demostración sin backend.
 */

export const AUTH_MODE_KEY = 'up_auth_mode';
export const AUTH_MODE_LOCAL = 'local';
export const AUTH_MODE_BACKEND = 'backend';

const MODES = new Set([AUTH_MODE_LOCAL, AUTH_MODE_BACKEND]);

function safeStorage(store = globalThis.localStorage) {
  try {
    return store ?? null;
  } catch {
    return null;
  }
}

function locationInfo(loc = globalThis.location) {
  return {
    search: loc?.search || '',
    protocol: loc?.protocol || '',
    hostname: loc?.hostname || '',
  };
}

/** Pages y archivos abiertos directamente nunca hablan con el backend. */
export function isStaticContext(info = locationInfo()) {
  if (!info.protocol || info.protocol === 'file:') return true;
  if (!/^https?:$/.test(info.protocol)) return true;
  return /(^|\.)github\.io$/i.test(info.hostname);
}

export function canUseBackend(info = locationInfo()) {
  return !isStaticContext(info);
}

export function authModeFromSearch(search = '') {
  const value = new URLSearchParams(search || '').get('auth');
  return MODES.has(value) ? value : null;
}

export function readStoredAuthMode(store = safeStorage()) {
  try {
    const value = store?.getItem(AUTH_MODE_KEY);
    return MODES.has(value) ? value : null;
  } catch {
    return null;
  }
}

export function setAuthMode(mode, store = safeStorage()) {
  if (!MODES.has(mode)) return null;
  try {
    store?.setItem(AUTH_MODE_KEY, mode);
  } catch {
    // Sin almacenamiento, el modo sigue vigente sólo para esta carga.
  }
  return mode;
}

/**
 * Resuelve el modo: el query manda y persiste; en contextos estáticos el
 * backend se ignora aunque alguien escriba `?auth=backend`.
 */
export function readAuthMode({ info = locationInfo(), store = safeStorage() } = {}) {
  const fromUrl = authModeFromSearch(info.search);
  const staticContext = isStaticContext(info);
  if (fromUrl === AUTH_MODE_BACKEND && staticContext) {
    setAuthMode(AUTH_MODE_LOCAL, store);
    return AUTH_MODE_LOCAL;
  }
  if (fromUrl) {
    setAuthMode(fromUrl, store);
    return fromUrl;
  }
  if (staticContext) return AUTH_MODE_LOCAL;
  return readStoredAuthMode(store) || AUTH_MODE_LOCAL;
}

export function isBackendMode(options) {
  return readAuthMode(options) === AUTH_MODE_BACKEND;
}

/** Quita `auth` del query sin recargar ni perder el hash de la ruta. */
export function stripAuthParam({
  location = globalThis.location,
  history = globalThis.history,
} = {}) {
  if (!location || !history) return false;
  let params;
  try {
    params = new URLSearchParams(location.search || '');
  } catch {
    return false;
  }
  if (!params.has('auth')) return false;
  params.delete('auth');
  const query = params.toString();
  const next = `${location.pathname}${query ? `?${query}` : ''}${location.hash || ''}`;
  try {
    history.replaceState(history.state ?? null, '', next);
    return true;
  } catch {
    return false;
  }
}

/** Enlace de cambio de modo que conserva la ruta actual. */
export function authModeHref(mode, location = globalThis.location) {
  if (!MODES.has(mode)) return '';
  const pathname = location?.pathname || '/';
  const hash = location?.hash || '';
  return `${pathname}?auth=${mode}${hash}`;
}
