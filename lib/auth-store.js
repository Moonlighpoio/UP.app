/**
 * UP · Almacén de autenticación de demo para backend local (FASE P4).
 * ---------------------------------------------------------------------------
 * No es un IAM de producción. Implementa los cimientos verificables en este
 * repo: hashing con scrypt, sesiones opacas con TTL (sólo se persiste el hash
 * SHA-256 del token), roles y auditoría append-only en JSONL.
 *
 * Producción real requiere además: DB administrada, HTTPS, rate-limit
 * distribuido, rotación de secretos, 2FA, políticas de contraseña/lockout,
 * observabilidad y respaldo cifrado.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

const DEMO_USERS = Object.freeze([
  { role: 'admin', name: 'Administrador demo', email: 'admin-demo@ejemplo.cl' },
  { role: 'viewer', name: 'Observador demo', email: 'viewer-demo@ejemplo.cl' },
]);
// Misma credencial pública documentada en el prototipo local.
const DEMO_PASSWORD = 'ClaveDePrueba123!';
// Hash de relleno: el login siempre ejecuta scrypt, exista o no el correo,
// para no filtrar la existencia de cuentas por tiempos de respuesta.
const DUMMY_PASSWORD = hashPassword('up-dummy-password-no-usada');

function nowIso(now = Date.now) {
  return new Date(now()).toISOString();
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

/** El token de sesión es un bearer: en disco sólo guardamos su hash. */
function hashToken(token) {
  return crypto
    .createHash('sha256')
    .update(String(token || ''))
    .digest('hex');
}

function sessionTokenMatches(session, token) {
  if (!session || typeof token !== 'string' || !token) return false;
  if (typeof session.tokenHash === 'string') return safeEqual(session.tokenHash, hashToken(token));
  // Compatibilidad con archivos de sesión anteriores a P4 (token en claro).
  return typeof session.token === 'string' && safeEqual(session.token, token);
}

function cleanText(value, max) {
  return String(value || '')
    .trim()
    .slice(0, max);
}

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return {
    algorithm: 'scrypt',
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt,
    hash: hash.toString('hex'),
  };
}

function verifyPassword(password, record) {
  if (!record || record.algorithm !== 'scrypt' || !record.salt || !record.hash) return false;
  const actual = crypto.scryptSync(String(password), record.salt, KEY_LEN, {
    N: record.N || SCRYPT_N,
    r: record.r || SCRYPT_R,
    p: record.p || SCRYPT_P,
  });
  const expected = Buffer.from(record.hash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    active: user.active !== false,
    createdAt: user.createdAt,
  };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    // Un archivo ausente es normal; uno ilegible o corrupto no debe
    // interpretarse como "no hay usuarios" y sobrescribirse en silencio.
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function appendJsonl(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, `${JSON.stringify(value)}\n`, { encoding: 'utf8', mode: 0o600 });
}

function createAuthStore({ dir, now = Date.now, sessionTtlMs = SESSION_TTL_MS } = {}) {
  const root = dir || path.join(process.cwd(), 'data');
  const usersFile = path.join(root, 'auth.local.json');
  const sessionsFile = path.join(root, 'sessions.local.json');
  const auditFile = path.join(root, 'audit.local.jsonl');

  function loadUsers() {
    const data = readJson(usersFile, { version: 1, users: [] });
    return Array.isArray(data.users) ? data.users : [];
  }
  function saveUsers(users) {
    writeJsonAtomic(usersFile, { version: 1, users });
  }
  function loadSessions() {
    const data = readJson(sessionsFile, { version: 1, sessions: [] });
    return Array.isArray(data.sessions) ? data.sessions : [];
  }
  function saveSessions(sessions) {
    writeJsonAtomic(sessionsFile, { version: 1, sessions });
  }

  function audit(entry) {
    const record = {
      id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
      at: nowIso(now),
      ...entry,
    };
    appendJsonl(auditFile, record);
    return record;
  }

  function ensureDemoUsers() {
    const users = loadUsers();
    let changed = false;
    for (const demo of DEMO_USERS) {
      if (users.some((u) => normalizeEmail(u.email) === normalizeEmail(demo.email))) continue;
      users.push({
        id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
        name: demo.name,
        email: normalizeEmail(demo.email),
        role: demo.role,
        active: true,
        createdAt: nowIso(now),
        password: hashPassword(DEMO_PASSWORD),
      });
      changed = true;
    }
    if (changed) saveUsers(users);
    return users
      .filter((u) =>
        DEMO_USERS.some((demo) => normalizeEmail(demo.email) === normalizeEmail(u.email))
      )
      .map(publicUser);
  }

  function register({ name, email, password, role = 'viewer' } = {}) {
    const errors = [];
    const rawName = String(name || '').trim();
    const rawEmail = String(email || '').trim();
    const cleanName = cleanText(rawName, 80);
    const cleanEmail = normalizeEmail(cleanText(rawEmail, 254));
    const rawPassword = String(password || '');
    if (rawName.length < 2 || rawName.length > 80) errors.push('name');
    if (rawEmail.length > 254 || !validateEmail(cleanEmail)) errors.push('email');
    if (rawPassword.length < 8 || rawPassword.length > 200) errors.push('password');
    if (!['admin', 'viewer'].includes(role)) errors.push('role');
    if (errors.length) return { ok: false, status: 400, error: 'Datos inválidos', fields: errors };

    const users = loadUsers();
    if (users.some((u) => normalizeEmail(u.email) === cleanEmail)) {
      audit({ action: 'auth_register_duplicate', role: 'viewer', email: cleanEmail });
      return { ok: false, status: 409, error: 'Ya existe una cuenta con ese correo.' };
    }
    const user = {
      id: crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString('hex'),
      name: cleanName,
      email: cleanEmail,
      role,
      active: true,
      createdAt: nowIso(now),
      password: hashPassword(password),
    };
    users.push(user);
    saveUsers(users);
    audit({ action: 'auth_register', role: user.role, userId: user.id, email: user.email });
    return { ok: true, user: publicUser(user) };
  }

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const t = now();
    const createdAt = new Date(t).toISOString();
    const expiresAt = new Date(t + sessionTtlMs).toISOString();
    const sessions = loadSessions().filter((s) => Date.parse(s.expiresAt) > t);
    sessions.push({ tokenHash: hashToken(token), userId, createdAt, expiresAt });
    saveSessions(sessions);
    // El token en claro sólo viaja en la cookie; nunca se persiste.
    return { token, userId, createdAt, expiresAt };
  }

  function login({ email, password } = {}) {
    const cleanEmail = normalizeEmail(email);
    const users = loadUsers();
    const user = users.find((u) => normalizeEmail(u.email) === cleanEmail);
    const passwordOk = verifyPassword(password, user?.password || DUMMY_PASSWORD);
    if (!user || user.active === false || !passwordOk) {
      audit({ action: 'auth_login_failed', role: 'viewer', email: cleanEmail });
      return { ok: false, status: 401, error: 'Correo o contraseña incorrectos.' };
    }
    const session = createSession(user.id);
    audit({ action: 'auth_login', role: user.role, userId: user.id, email: user.email });
    return { ok: true, user: publicUser(user), session };
  }

  function getSession(token) {
    if (typeof token !== 'string' || !token) return null;
    const sessions = loadSessions();
    const session = sessions.find((s) => sessionTokenMatches(s, token));
    if (!session) return null;
    if (Date.parse(session.expiresAt) <= now()) {
      saveSessions(sessions.filter((s) => !sessionTokenMatches(s, token)));
      return null;
    }
    const user = loadUsers().find((u) => u.id === session.userId);
    if (!user || user.active === false) return null;
    return { session, user: publicUser(user) };
  }

  function logout(token) {
    const current = getSession(token);
    const sessions = loadSessions().filter((s) => !sessionTokenMatches(s, token));
    saveSessions(sessions);
    if (current) audit({ action: 'auth_logout', role: current.user.role, userId: current.user.id });
    return { ok: true };
  }

  function listAudit({ limit = 100 } = {}) {
    try {
      const raw = fs.readFileSync(auditFile, 'utf8').trim();
      if (!raw) return [];
      return raw
        .split('\n')
        .filter(Boolean)
        .slice(-Math.max(1, Math.min(500, limit)))
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean)
        .reverse();
    } catch {
      return [];
    }
  }

  return {
    DEMO_PASSWORD,
    DEMO_USERS,
    files: { usersFile, sessionsFile, auditFile },
    ensureDemoUsers,
    register,
    login,
    logout,
    createSession,
    getSession,
    audit,
    listAudit,
    _internal: { hashPassword, verifyPassword, normalizeEmail },
  };
}

module.exports = {
  createAuthStore,
  DEMO_PASSWORD,
  DEMO_USERS,
  SESSION_TTL_MS,
};
