import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_ACCOUNTS, sessionUser } from '../src/auth.js';
import { startDemoPlay, stopDemoPlay, isDemoPlay, demoAccountFor } from '../src/demo-play.js';
import { loadState, saveState, STORAGE_KEY } from '../src/storage.js';

function state() {
  return {
    users: DEMO_ACCOUNTS.map((account, i) => ({
      id: `u${i}`,
      name: account.name,
      email: account.email,
      role: account.role,
      active: true,
    })),
    session: null,
    demoPlay: null,
    profile: null,
  };
}

test('encontrar cuenta demo respeta el rol y la cuenta activa', () => {
  const demo = state();
  assert.equal(demoAccountFor(demo, 'admin').role, 'admin');
  assert.equal(demoAccountFor(demo, 'viewer').role, 'viewer');
  demo.users[1].active = false;
  assert.equal(demoAccountFor(demo, 'viewer'), null);
});

test('probar como usuario crea una sesión local reversible sin secretos nuevos', () => {
  const demo = state();
  demo.session = {
    token: 'previo',
    userId: 'u0',
    expiresAt: new Date(Date.now() + 1000).toISOString(),
  };
  const started = startDemoPlay(demo, { now: Date.parse('2026-11-29T12:00:00Z') });
  assert.equal(started.ok, true);
  assert.equal(started.user.role, 'viewer');
  assert.equal(isDemoPlay(demo), true);
  assert.equal(sessionUser(demo).role, 'viewer');
  assert.equal(demo.demoPlay.previousRole, 'admin');
  assert.equal(JSON.stringify(demo.demoPlay).includes('token'), false);
  const stopped = stopDemoPlay(demo, { now: Date.parse('2026-11-29T12:05:00Z') });
  assert.equal(stopped.ok, true);
  assert.equal(isDemoPlay(demo), false);
  assert.equal(sessionUser(demo).role, 'admin');
  assert.equal(demo.demoPlay, null);
});

test('los valores por defecto usan la hora actual sin lanzar RangeError', () => {
  const demo = state();
  assert.equal(startDemoPlay(demo).ok, true);
  assert.equal(stopDemoPlay(demo).ok, true);
});

test('detener sin sesión de prueba falla de forma clara', () => {
  const result = stopDemoPlay(state());
  assert.equal(result.ok, false);
  assert.match(result.error, /sesión de prueba activa/);
});

test('el saneado del estado conserva el marcador sin tokens', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  try {
    const saved = loadState();
    saved.demoPlay = {
      active: true,
      startedAt: '2026-11-29T12:00:00Z',
      previousRole: 'admin',
      playedRole: 'viewer',
      token: 'x',
    };
    assert.equal(saveState(saved), true);
    assert.equal(store.has(STORAGE_KEY), true);
    const clean = loadState();
    assert.equal(clean.demoPlay.previousRole, 'admin');
    assert.equal(clean.demoPlay.playedRole, 'viewer');
    assert.equal('token' in clean.demoPlay, false);
  } finally {
    delete globalThis.localStorage;
  }
});
