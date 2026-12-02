import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAuthStore } = require('../lib/auth-store.js');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'up-auth-'));
}

test('ensureDemoUsers siembra cuentas públicas sin duplicarlas', () => {
  const dir = tmpDir();
  const store = createAuthStore({ dir, now: () => Date.parse('2026-12-01T00:00:00Z') });
  const first = store.ensureDemoUsers();
  const second = store.ensureDemoUsers();
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  const users = JSON.parse(fs.readFileSync(store.files.usersFile, 'utf8')).users;
  assert.equal(users.length, 2);
  assert.ok(users.every((u) => u.password?.algorithm === 'scrypt'));
  assert.ok(users.every((u) => !('passwordHash' in u)));
});

test('register, login, session y logout funcionan con hash scrypt', () => {
  const dir = tmpDir();
  const t = Date.parse('2026-12-01T00:00:00Z');
  const store = createAuthStore({ dir, now: () => t });
  const reg = store.register({
    name: 'Tester',
    email: 'tester@ejemplo.cl',
    password: 'ClaveSegura123!',
  });
  assert.equal(reg.ok, true);
  assert.equal(reg.user.email, 'tester@ejemplo.cl');
  assert.equal('password' in reg.user, false);

  const bad = store.login({ email: 'tester@ejemplo.cl', password: 'mala' });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 401);

  const ok = store.login({ email: 'tester@ejemplo.cl', password: 'ClaveSegura123!' });
  assert.equal(ok.ok, true);
  assert.ok(ok.session.token);
  const current = store.getSession(ok.session.token);
  assert.equal(current.user.email, 'tester@ejemplo.cl');

  store.logout(ok.session.token);
  assert.equal(store.getSession(ok.session.token), null);
});

test('sesiones expiradas se rechazan y el audit es append-only', () => {
  const dir = tmpDir();
  let t = Date.parse('2026-12-01T00:00:00Z');
  const store = createAuthStore({ dir, now: () => t, sessionTtlMs: 1000 });
  store.register({ name: 'Ana', email: 'a@ejemplo.cl', password: 'ClaveSegura123!' });
  const login = store.login({ email: 'a@ejemplo.cl', password: 'ClaveSegura123!' });
  assert.ok(store.getSession(login.session.token));
  t += 2000;
  assert.equal(store.getSession(login.session.token), null);

  const audit = store.listAudit();
  assert.ok(audit.some((e) => e.action === 'auth_register'));
  assert.ok(audit.some((e) => e.action === 'auth_login'));
  const lines = fs.readFileSync(store.files.auditFile, 'utf8').trim().split('\n');
  assert.ok(lines.length >= 2);
});

test('no persiste contraseñas en texto plano', () => {
  const dir = tmpDir();
  const store = createAuthStore({ dir, now: () => Date.parse('2026-12-01T00:00:00Z') });
  store.register({ name: 'Ana', email: 'a@ejemplo.cl', password: 'ClaveSegura123!' });
  const raw = fs.readFileSync(store.files.usersFile, 'utf8');
  assert.equal(raw.includes('ClaveSegura123!'), false);
});

test('sólo persiste el hash del token de sesión y archivos con permisos privados', () => {
  const dir = tmpDir();
  const store = createAuthStore({ dir, now: () => Date.parse('2026-12-01T00:00:00Z') });
  store.register({ name: 'Ana', email: 'a@ejemplo.cl', password: 'ClaveSegura123!' });
  const login = store.login({ email: 'a@ejemplo.cl', password: 'ClaveSegura123!' });
  assert.ok(login.session.token);

  const raw = fs.readFileSync(store.files.sessionsFile, 'utf8');
  assert.equal(raw.includes(login.session.token), false);
  const stored = JSON.parse(raw).sessions;
  assert.equal(stored.length, 1);
  assert.equal('token' in stored[0], false);
  assert.match(stored[0].tokenHash, /^[a-f0-9]{64}$/);

  for (const file of [store.files.usersFile, store.files.sessionsFile, store.files.auditFile]) {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600, file);
  }
});

test('no sobrescribe un archivo de usuarios corrupto', () => {
  const dir = tmpDir();
  const store = createAuthStore({ dir, now: () => Date.parse('2026-12-01T00:00:00Z') });
  fs.mkdirSync(path.dirname(store.files.usersFile), { recursive: true });
  fs.writeFileSync(store.files.usersFile, '{ esto no es json', 'utf8');
  assert.throws(() => store.ensureDemoUsers(), /JSON/);
  assert.equal(fs.readFileSync(store.files.usersFile, 'utf8'), '{ esto no es json');
});

test('la auditoría rota a .1 por tamaño y pagina sin perder el archivo rotado', () => {
  const dir = tmpDir();
  const store = createAuthStore({
    dir,
    now: () => Date.parse('2026-12-01T00:00:00Z'),
    maxAuditBytes: 700,
  });
  for (const n of [1, 2, 3]) {
    store.audit({ action: `evento_${n}`, detail: 'x'.repeat(200) });
  }
  assert.equal(fs.existsSync(store.files.auditArchiveFile), true);
  assert.equal(fs.statSync(store.files.auditArchiveFile).mode & 0o777, 0o600);

  const chronological = store.readAuditEntries();
  assert.deepEqual(
    chronological.map((entry) => entry.action),
    ['evento_1', 'evento_2', 'evento_3']
  );

  const first = store.auditPage({ limit: 2, offset: 0 });
  assert.equal(first.total, 3);
  assert.equal(first.limit, 2);
  assert.equal(first.offset, 0);
  assert.equal(first.hasMore, true);
  assert.deepEqual(
    first.entries.map((entry) => entry.action),
    ['evento_3', 'evento_2']
  );

  const second = store.auditPage({ limit: 2, offset: 2 });
  assert.equal(second.hasMore, false);
  assert.deepEqual(
    second.entries.map((entry) => entry.action),
    ['evento_1']
  );

  assert.deepEqual(
    store.listAudit({ limit: 2 }).map((entry) => entry.action),
    ['evento_3', 'evento_2']
  );
  assert.equal(store.auditPage({ limit: 0 }).limit, 1);
  assert.equal(store.auditPage({ limit: 9999 }).limit, 200);
});

test('rechaza registros fuera de límites sin tocar disco', () => {
  const dir = tmpDir();
  const store = createAuthStore({ dir, now: () => Date.parse('2026-12-01T00:00:00Z') });
  const tooLong = store.register({
    name: 'A'.repeat(81),
    email: 'a@ejemplo.cl',
    password: 'ClaveSegura123!',
  });
  assert.equal(tooLong.ok, false);
  assert.deepEqual(tooLong.fields, ['name']);

  const shortPassword = store.register({
    name: 'Ana',
    email: 'a@ejemplo.cl',
    password: 'corta',
  });
  assert.equal(shortPassword.ok, false);
  assert.deepEqual(shortPassword.fields, ['password']);
  assert.equal(fs.existsSync(store.files.usersFile), false);
});
