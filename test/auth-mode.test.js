import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_MODE_BACKEND,
  AUTH_MODE_KEY,
  AUTH_MODE_LOCAL,
  authModeHref,
  canUseBackend,
  isStaticContext,
  readAuthMode,
  stripAuthParam,
} from '../src/auth-mode.js';

function memoryStore(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    has: (key) => map.has(key),
  };
}

const localhost = (search = '') => ({ search, protocol: 'http:', hostname: '127.0.0.1' });

test('la demo estática ignora ?auth=backend y fuerza modo local', () => {
  const store = memoryStore({ [AUTH_MODE_KEY]: AUTH_MODE_BACKEND });
  for (const info of [
    { search: '?auth=backend', protocol: 'file:', hostname: '' },
    { search: '?auth=backend', protocol: 'https:', hostname: 'moonlighpoio.github.io' },
  ]) {
    assert.equal(readAuthMode({ info, store }), AUTH_MODE_LOCAL);
    assert.equal(store.getItem(AUTH_MODE_KEY), AUTH_MODE_LOCAL);
  }
});

test('el modo local es el valor por defecto en localhost', () => {
  const store = memoryStore();
  assert.equal(readAuthMode({ info: localhost(), store }), AUTH_MODE_LOCAL);
  assert.equal(readAuthMode({ info: localhost('?x=1'), store }), AUTH_MODE_LOCAL);
  assert.equal(canUseBackend(localhost()), true);
  assert.equal(canUseBackend({ protocol: 'file:', hostname: '' }), false);
});

test('?auth=backend activa y persiste el backend opt-in', () => {
  const store = memoryStore();
  assert.equal(readAuthMode({ info: localhost('?auth=backend'), store }), AUTH_MODE_BACKEND);
  assert.equal(store.getItem(AUTH_MODE_KEY), AUTH_MODE_BACKEND);
  assert.equal(readAuthMode({ info: localhost(), store }), AUTH_MODE_BACKEND);
  assert.equal(readAuthMode({ info: localhost('?auth=local'), store }), AUTH_MODE_LOCAL);
  assert.equal(store.getItem(AUTH_MODE_KEY), AUTH_MODE_LOCAL);
});

test('un valor de auth desconocido no cambia el modo guardado', () => {
  const store = memoryStore({ [AUTH_MODE_KEY]: AUTH_MODE_BACKEND });
  assert.equal(readAuthMode({ info: localhost('?auth=otro'), store }), AUTH_MODE_BACKEND);
  assert.equal(store.getItem(AUTH_MODE_KEY), AUTH_MODE_BACKEND);
});

test('stripAuthParam quita sólo auth y conserva query y hash', () => {
  const calls = [];
  const location = {
    pathname: '/index.html',
    search: '?auth=backend&utm=x',
    hash: '#/cuenta?next=%23%2F',
  };
  const history = {
    state: { marker: 1 },
    replaceState: (state, _title, url) => calls.push({ state, url }),
  };
  assert.equal(stripAuthParam({ location, history }), true);
  assert.deepEqual(calls, [{ state: { marker: 1 }, url: '/index.html?utm=x#/cuenta?next=%23%2F' }]);

  const untouched = {
    pathname: '/',
    search: '?utm=x',
    hash: '#/',
  };
  assert.equal(stripAuthParam({ location: untouched, history }), false);
  assert.equal(calls.length, 1);
});

test('isStaticContext reconoce file:// y GitHub Pages', () => {
  assert.equal(isStaticContext({ protocol: 'file:', hostname: '' }), true);
  assert.equal(isStaticContext({ protocol: 'https:', hostname: 'moonlighpoio.github.io' }), true);
  assert.equal(isStaticContext({ protocol: 'https:', hostname: 'github.io.example.com' }), false);
  assert.equal(isStaticContext({ protocol: 'http:', hostname: 'localhost' }), false);
});

test('authModeHref conserva la ruta actual', () => {
  assert.equal(
    authModeHref(AUTH_MODE_BACKEND, { pathname: '/index.html', hash: '#/login' }),
    '/index.html?auth=backend#/login'
  );
  assert.equal(authModeHref('otro', { pathname: '/', hash: '' }), '');
});
