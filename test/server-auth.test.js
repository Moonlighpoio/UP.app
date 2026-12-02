import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const PORT = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const selected = probe.address().port;
    probe.close(() => resolve(selected));
  });
});
const BASE = `http://127.0.0.1:${PORT}`;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'up-auth-srv-'));
let child;

async function waitForServer() {
  const start = Date.now();
  while (Date.now() - start < 10000) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server no arrancó');
}

before(async () => {
  child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve('.'),
    env: { ...process.env, PORT: String(PORT), UP_AUTH_DIR: dir, ADMIN_TOKEN: 'test-admin-token' },
    stdio: 'ignore',
  });
  await waitForServer();
});

after(async () => {
  child?.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(dir, { recursive: true, force: true });
});

function cookieFrom(res) {
  const set = res.headers.get('set-cookie') || '';
  return set.split(';')[0];
}

test('auth backend: register, me, logout y login', async () => {
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({
      name: 'Tester',
      email: 'tester@ejemplo.cl',
      password: 'ClaveSegura123!',
    }),
  });
  assert.equal(reg.status, 201);
  const rawCookie = reg.headers.get('set-cookie') || '';
  assert.match(rawCookie, /up_session=/);
  assert.match(rawCookie, /HttpOnly/);
  assert.match(rawCookie, /SameSite=Lax/);
  const cookie = cookieFrom(reg);

  const me = await fetch(`${BASE}/api/auth/me`, { headers: { cookie } });
  const meBody = await me.json();
  assert.equal(meBody.authenticated, true);
  assert.equal(meBody.user.email, 'tester@ejemplo.cl');

  const logout = await fetch(`${BASE}/api/auth/logout`, {
    method: 'POST',
    headers: { cookie, origin: BASE },
  });
  assert.equal(logout.status, 200);

  const me2 = await fetch(`${BASE}/api/auth/me`, {
    headers: { cookie: cookieFrom(logout) || cookie },
  });
  assert.equal((await me2.json()).authenticated, false);

  const malformed = await fetch(`${BASE}/api/auth/me`, {
    headers: { cookie: 'up_session=%E0%A4%A' },
  });
  assert.equal(malformed.status, 200);
  assert.equal((await malformed.json()).authenticated, false);

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'tester@ejemplo.cl', password: 'ClaveSegura123!' }),
  });
  assert.equal(login.status, 200);
  const loginBody = await login.json();
  assert.equal(loginBody.user.role, 'viewer');
});

test('admin acepta sesión admin o ADMIN_TOKEN y expone audit', async () => {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  assert.equal(login.status, 200);
  const cookie = cookieFrom(login);

  const bySession = await fetch(`${BASE}/api/admin/status`, { headers: { cookie } });
  assert.equal(bySession.status, 200);

  const audit = await fetch(`${BASE}/api/admin/audit`, { headers: { cookie } });
  assert.equal(audit.status, 200);
  const auditBody = await audit.json();
  assert.equal(auditBody.ok, true);
  assert.ok(Array.isArray(auditBody.entries));

  const byToken = await fetch(`${BASE}/api/admin/status`, {
    headers: { authorization: 'Bearer test-admin-token' },
  });
  assert.equal(byToken.status, 200);

  const viewerLogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'viewer-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  const viewerCookie = cookieFrom(viewerLogin);
  const viewerDenied = await fetch(`${BASE}/api/admin/status`, {
    headers: { cookie: viewerCookie },
  });
  assert.equal(viewerDenied.status, 401);

  const denied = await fetch(`${BASE}/api/admin/status`);
  assert.equal(denied.status, 401);
});

test('un registro público no puede autoasignarse admin', async () => {
  const publicReg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({
      name: 'Intruso',
      email: 'intruso@ejemplo.cl',
      password: 'ClaveSegura123!',
      role: 'admin',
    }),
  });
  assert.equal(publicReg.status, 201);
  assert.equal((await publicReg.json()).user.role, 'viewer');

  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  const adminCookie = cookieFrom(login);
  const adminReg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, cookie: adminCookie },
    body: JSON.stringify({
      name: 'Segundo admin',
      email: 'segundo-admin@ejemplo.cl',
      password: 'ClaveSegura123!',
      role: 'admin',
    }),
  });
  assert.equal(adminReg.status, 201);
  assert.equal(adminReg.headers.get('set-cookie'), null);
  assert.equal((await adminReg.json()).user.role, 'admin');

  // La sesión del admin que creó la cuenta sigue vigente.
  const stillAdmin = await fetch(`${BASE}/api/auth/me`, { headers: { cookie: adminCookie } });
  assert.equal((await stillAdmin.json()).user.role, 'admin');
});

test('rechaza origen cruzado en mutaciones auth', async () => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  assert.equal(res.status, 403);
});
