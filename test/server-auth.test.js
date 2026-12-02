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
    env: {
      ...process.env,
      PORT: String(PORT),
      UP_AUTH_DIR: dir,
      ADMIN_TOKEN: 'test-admin-token',
      UP_AUTH_RATE_LIMIT: '500',
    },
    stdio: 'ignore',
  });
  await waitForServer();
});

after(async () => {
  child?.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 200));
  fs.rmSync(dir, { recursive: true, force: true });
});

function rawCookies(res) {
  return typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie')].filter(Boolean);
}

function setCookies(res) {
  const cookies = {};
  for (const item of rawCookies(res)) {
    const [pair] = item.split(';');
    const index = pair.indexOf('=');
    const key = pair.slice(0, index).trim();
    const value = pair.slice(index + 1);
    if (!key) continue;
    if (/Max-Age=0/i.test(item)) delete cookies[key];
    else cookies[key] = value;
  }
  return cookies;
}

function cookieHeader(cookies) {
  return Object.entries(cookies)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

/** GET /me emite la cookie CSRF que exige el doble submit. */
async function withCsrf(cookies = {}) {
  const res = await fetch(`${BASE}/api/auth/me`, {
    headers: Object.keys(cookies).length ? { cookie: cookieHeader(cookies) } : {},
  });
  assert.equal(res.status, 200);
  return { ...cookies, ...setCookies(res) };
}

async function postJson(pathname, body, { cookies = {}, headers = {} } = {}) {
  const active = cookies.up_csrf ? cookies : { ...cookies, ...(await withCsrf(cookies)) };
  const res = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: BASE,
      cookie: cookieHeader(active),
      'x-csrf-token': decodeURIComponent(active.up_csrf || ''),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return { res, cookies: { ...active, ...setCookies(res) } };
}

async function login(email, password) {
  return postJson('/api/auth/login', { email, password });
}

test('auth backend: register, me, logout y login con CSRF', async () => {
  const reg = await postJson('/api/auth/register', {
    name: 'Tester',
    email: 'tester@ejemplo.cl',
    password: 'ClaveSegura123!',
  });
  assert.equal(reg.res.status, 201);
  const headers = rawCookies(reg.res).join('\n');
  assert.match(headers, /up_session=/);
  assert.match(headers, /up_csrf=/);
  assert.match(headers, /up_session=[^;]+; HttpOnly/);
  assert.match(headers, /SameSite=Lax/);
  assert.equal(reg.cookies.up_session !== undefined, true);
  assert.match(decodeURIComponent(reg.cookies.up_csrf), /^[a-f0-9]{64}$/);

  const regBody = await reg.res.json();
  assert.equal(regBody.ok, true);
  assert.match(regBody.expiresAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(regBody.csrfToken, decodeURIComponent(reg.cookies.up_csrf));

  const me = await fetch(`${BASE}/api/auth/me`, { headers: { cookie: cookieHeader(reg.cookies) } });
  const meBody = await me.json();
  assert.equal(meBody.authenticated, true);
  assert.equal(meBody.user.email, 'tester@ejemplo.cl');
  assert.equal(meBody.expiresAt, regBody.expiresAt);
  assert.match(meBody.csrfToken, /^[a-f0-9]{64}$/);

  const logout = await postJson('/api/auth/logout', {}, { cookies: reg.cookies });
  assert.equal(logout.res.status, 200);

  const me2 = await fetch(`${BASE}/api/auth/me`, {
    headers: { cookie: cookieHeader(logout.cookies) },
  });
  assert.equal((await me2.json()).authenticated, false);

  const malformed = await fetch(`${BASE}/api/auth/me`, {
    headers: { cookie: 'up_session=%E0%A4%A' },
  });
  assert.equal(malformed.status, 200);
  assert.equal((await malformed.json()).authenticated, false);

  const loginRes = await login('tester@ejemplo.cl', 'ClaveSegura123!');
  assert.equal(loginRes.res.status, 200);
  const loginBody = await loginRes.res.json();
  assert.equal(loginBody.user.role, 'viewer');
  assert.match(loginBody.csrfToken, /^[a-f0-9]{64}$/);
});

test('rechaza mutaciones sin CSRF o con token distinto', async () => {
  const missing = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  assert.equal(missing.status, 403);

  const cookies = await withCsrf();
  const wrong = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: BASE,
      cookie: cookieHeader(cookies),
      'x-csrf-token': 'f'.repeat(64),
    },
    body: JSON.stringify({ email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' }),
  });
  assert.equal(wrong.status, 403);

  const crossOrigin = await postJson(
    '/api/auth/login',
    { email: 'admin-demo@ejemplo.cl', password: 'ClaveDePrueba123!' },
    { headers: { origin: 'https://evil.example' } }
  );
  assert.equal(crossOrigin.res.status, 403);
});

test('admin acepta sesión admin o ADMIN_TOKEN y pagina la auditoría', async () => {
  const admin = await login('admin-demo@ejemplo.cl', 'ClaveDePrueba123!');
  assert.equal(admin.res.status, 200);

  const bySession = await fetch(`${BASE}/api/admin/status`, {
    headers: { cookie: cookieHeader(admin.cookies) },
  });
  assert.equal(bySession.status, 200);

  const byToken = await fetch(`${BASE}/api/admin/status`, {
    headers: { authorization: 'Bearer test-admin-token' },
  });
  assert.equal(byToken.status, 200);

  const audit = await fetch(`${BASE}/api/admin/audit?limit=2&offset=0`, {
    headers: { cookie: cookieHeader(admin.cookies) },
  });
  assert.equal(audit.status, 200);
  const auditBody = await audit.json();
  assert.equal(auditBody.ok, true);
  assert.ok(Array.isArray(auditBody.entries));
  assert.equal(auditBody.limit, 2);
  assert.equal(auditBody.offset, 0);
  assert.ok(auditBody.entries.length <= 2);
  assert.ok(auditBody.total >= auditBody.entries.length);
  assert.equal(typeof auditBody.hasMore, 'boolean');

  const next = await fetch(`${BASE}/api/admin/audit?limit=1&offset=1`, {
    headers: { cookie: cookieHeader(admin.cookies) },
  });
  const nextBody = await next.json();
  assert.equal(nextBody.limit, 1);
  assert.equal(nextBody.offset, 1);
  assert.ok(nextBody.entries.length <= 1);
  if (auditBody.total > 1) {
    assert.notEqual(nextBody.entries[0]?.id, auditBody.entries[0]?.id);
  }

  const viewer = await login('viewer-demo@ejemplo.cl', 'ClaveDePrueba123!');
  const viewerDenied = await fetch(`${BASE}/api/admin/status`, {
    headers: { cookie: cookieHeader(viewer.cookies) },
  });
  assert.equal(viewerDenied.status, 401);

  const denied = await fetch(`${BASE}/api/admin/status`);
  assert.equal(denied.status, 401);
});

test('un registro público no puede autoasignarse admin', async () => {
  const publicReg = await postJson('/api/auth/register', {
    name: 'Intruso',
    email: 'intruso@ejemplo.cl',
    password: 'ClaveSegura123!',
    role: 'admin',
  });
  assert.equal(publicReg.res.status, 201);
  assert.equal((await publicReg.res.json()).user.role, 'viewer');

  const admin = await login('admin-demo@ejemplo.cl', 'ClaveDePrueba123!');
  const adminReg = await postJson(
    '/api/auth/register',
    {
      name: 'Segundo admin',
      email: 'segundo-admin@ejemplo.cl',
      password: 'ClaveSegura123!',
      role: 'admin',
    },
    { cookies: admin.cookies }
  );
  assert.equal(adminReg.res.status, 201);
  assert.equal(rawCookies(adminReg.res).join('\n').includes('up_session='), false);
  assert.equal((await adminReg.res.json()).user.role, 'admin');

  // Un admin que usa el formulario público sin rol crea un viewer, no falla.
  const viewerReg = await postJson(
    '/api/auth/register',
    {
      name: 'Visor nuevo',
      email: 'visor-nuevo@ejemplo.cl',
      password: 'ClaveSegura123!',
    },
    { cookies: admin.cookies }
  );
  assert.equal(viewerReg.res.status, 201);
  assert.equal((await viewerReg.res.json()).user.role, 'viewer');

  // La sesión del admin que creó la cuenta sigue vigente.
  const stillAdmin = await fetch(`${BASE}/api/auth/me`, {
    headers: { cookie: cookieHeader(admin.cookies) },
  });
  assert.equal((await stillAdmin.json()).user.role, 'admin');
});
