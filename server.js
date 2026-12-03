/**
 * UP · Servidor del prototipo (Node.js, sin dependencias)
 * ---------------------------------------------------------------------------
 *   npm start
 *   → http://localhost:3100
 *
 * Endpoints:
 *   GET /api/prices?q=coca                    → JSON con { meta, chains, stores, products }
 *   GET /api/verify-link?url=https://...      → verifica que la ficha externa siga vigente
 *
 * Orden de prioridad para /api/prices:
 *   1) UP_RETAILER_API=https://tu-api-de-supermercados/precios
 *   2) data/live-prices.json (si existe)
 *   3) data/catalog.sqlite (modo demostración; Fase 2)
 *
 * Fase 2: la fuente de verdad es SQLite. data/catalog.json y data/demo.js son
 * artefactos derivados: Pages sigue funcionando sin servidor ni SQLite.
 * Fase 9: feeds autorizados únicamente. Normalización con SKU/GTIN + URL
 * canónica + precio + timestamp, caché con TTL y circuit breakers. Un 403/429
 * PAUSA el conector; nunca se interpreta como "producto no existe" ni se evade.
 *
 * Seguridad: sirve solo archivos dentro de esta carpeta (sin path traversal),
 * valida cada salto de redirección, limita peticiones por IP y envía headers
 * de seguridad en TODAS las respuestas.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const {
  readCatalogPayload,
  openCatalogDb,
  recordLinkVerification,
  readSkuMappingCoverage,
  processReindexQueue,
} = require('./scripts/catalog-db.js');
const {
  CHAIN_IDS,
  PAUSE_STATUSES,
  classifyStatus,
  parseRetryAfterMs,
  createCircuitBreaker,
  createFeedCache,
  normalizeFeed,
} = require('./lib/feed.js');
const {
  createRobotsGuard,
  createDomainThrottle,
  conditionalHeaders,
  originOf,
  backoffWithJitter,
} = require('./lib/link-policy.js');
const { createAuthStore, SESSION_TTL_MS } = require('./lib/auth-store.js');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3100);
const DEMO_SOURCE = 'data/catalog.sqlite';

// Verificación de enlaces: solo dominios de supermercados permitidos (evita SSRF).
// El mismo mapa permite Derivar la cadena de un host para el circuit breaker.
const LINK_DOMAINS = {
  lider: ['lider.cl'],
  jumbo: ['jumbo.cl'],
  santaisabel: ['santaisabel.cl'],
  tottus: ['tottus.cl'],
  unimarc: ['unimarc.cl'],
  coope: ['coope.cl'],
};
const LINK_ALLOWLIST = Object.values(LINK_DOMAINS).flat();
const LINK_CACHE_MS = 5 * 60 * 1000;
const linkCache = new Map();
const UA = 'UP-Prototype/1.0 (feed autorizado; +info: README)';
const linkRobots = createRobotsGuard();
const linkThrottle = createDomainThrottle();

// Integración de datos: TTL y pausa configurable por entorno, sin dependencias nuevas.
const FEED_SCHEMA_VERSION = '2026-11-24';
const FEED_TTL_MS = positiveInt(process.env.UP_FEED_TTL_MS, 15 * 60 * 1000);
const FEED_BREAKER_THRESHOLD = positiveInt(process.env.UP_FEED_BREAKER_THRESHOLD, 3);
const FEED_BREAKER_COOLDOWN_MS = positiveInt(process.env.UP_FEED_BREAKER_COOLDOWN_MS, 60_000);
const UPSTREAM_KEY = 'upstream';
const DATA_POLICY =
  'Solo feeds/APIs autorizados. URL canónica o búsqueda exacta por SKU/GTIN; nunca por nombre. ' +
  '403/429 pausa el conector y requiere renegociar acceso.';

function positiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function chainForUrl(raw) {
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    const entry = Object.entries(LINK_DOMAINS).find(([, domains]) =>
      domains.some((domain) => host === domain || host.endsWith('.' + domain))
    );
    return entry ? entry[0] : null;
  } catch {
    return null;
  }
}

const upstreamBreaker = createCircuitBreaker({
  threshold: FEED_BREAKER_THRESHOLD,
  cooldownMs: FEED_BREAKER_COOLDOWN_MS,
});
const linkBreaker = createCircuitBreaker({
  threshold: FEED_BREAKER_THRESHOLD,
  cooldownMs: FEED_BREAKER_COOLDOWN_MS,
});
const feedCache = createFeedCache({ ttlMs: FEED_TTL_MS });

// Un solo timeout para TODAS las salidas de red (feed externo + verificación).
const NETWORK_TIMEOUT_MS = 8000;
// Nunca seguir redirecciones automáticamente: se valida cada salto contra la whitelist.
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HEAD_RETRY_STATUSES = new Set([403, 405, 501]);

// Rate limiting en memoria por IP. No se confía en X-Forwarded-For (spoofable).
const VERIFY_RATE = { limit: 10, windowMs: 60_000 };
const PRICES_RATE = { limit: 60, windowMs: 60_000 };
const ADMIN_RATE = { limit: 20, windowMs: 60_000 };

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "manifest-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
  ].join('; '),
};

/**
 * Nunca se sirven dotfiles (`.git`, `.env`) ni los archivos locales de auth.
 * El resto de `data/` sigue público porque la demo estática lo necesita.
 */
function isPrivateStaticPath(relPath) {
  const segments = String(relPath).split('/').filter(Boolean);
  if (!segments.length) return false;
  if (segments.some((segment) => segment.startsWith('.'))) return true;
  const base = segments[segments.length - 1];
  return /\.local\.(json|jsonl)(\.\d+)?$/i.test(base);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

function readDemo() {
  // Mantiene el contrato histórico de data/demo.js, pero leyendo la BD canónica.
  // data/demo.js queda como artefacto estático para GitHub Pages.
  return readCatalogPayload();
}

function buildMeta(data, ctx, deps) {
  const now = (deps.now || Date.now)();
  const generatedAt = data.meta && data.meta.generatedAt ? data.meta.generatedAt : null;
  const capturedAt = ctx.report ? ctx.report.newestCapturedAt : null;
  const ageOf = (iso) => {
    const time = Date.parse(iso || '');
    return Number.isFinite(time) ? Math.max(0, now - time) : null;
  };
  const ages = [ageOf(generatedAt), ageOf(capturedAt)].filter((value) => value != null);
  const ageMs = ages.length ? Math.max(...ages) : null;
  const stampMissing = ctx.report ? ctx.report.timestampMissing > 0 : false;
  const stale =
    ctx.mode === 'live' &&
    (ctx.stale || stampMissing || (ageMs != null && ageMs > (deps.cache || feedCache).ttlMs));

  return Object.assign({}, data, {
    meta: Object.assign({}, data.meta, {
      mode: ctx.mode,
      source: ctx.source,
      generatedAt: generatedAt || null,
      capturedAt: capturedAt || null,
      ageSeconds: ctx.mode !== 'live' || ageMs == null ? null : Math.round(ageMs / 1000),
      stale,
      query: ctx.query || null,
      feedVersion: FEED_SCHEMA_VERSION,
      dataPolicy: DATA_POLICY,
      integration: {
        ttlMs: (deps.cache || feedCache).ttlMs,
        policy: DATA_POLICY,
        warnings: ctx.warnings || [],
        fallbackReason: ctx.fallbackReason || null,
        report: ctx.report || null,
        cache: (deps.cache || feedCache).snapshot(),
        breakers: {
          upstream: (deps.breaker || upstreamBreaker).snapshot(),
          links: (deps.linkBreaker || linkBreaker).snapshot(),
        },
      },
    }),
  });
}

function cachedResult(cached, source, reason, warnings) {
  warnings.push(reason);
  return {
    data: cached.data,
    report: cached.report,
    mode: 'live',
    source,
    stale: true,
    fallbackReason: reason,
  };
}

async function loadUpstream(source, query, ctx, deps) {
  const cache = deps.cache || feedCache;
  const breaker = deps.breaker || upstreamBreaker;
  const now = deps.now || Date.now;
  const doFetch = deps.fetch || fetch;
  const key = 'upstream:' + source;
  const cached = cache.get(key);

  if (cached && !cached.stale) {
    return { data: cached.data, report: cached.report, mode: 'live', source, stale: false };
  }
  if (!breaker.allow(UPSTREAM_KEY)) {
    if (cached)
      return cachedResult(
        cached,
        source,
        'API externa en pausa (circuit breaker): se sirve caché',
        ctx.warnings
      );
    ctx.warnings.push('API externa en pausa (circuit breaker): se usa el siguiente origen');
    return null;
  }

  const url = source + (source.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(query || '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    const res = await doFetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': UA },
    });
    const status = Number(res && res.status) || 0;
    if (classifyStatus(status) === 'pause') {
      const header =
        res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('retry-after')
          : null;
      breaker.recordFailure(UPSTREAM_KEY, parseRetryAfterMs(header, now));
      const reason = `API externa pausada por HTTP ${status}: se reanuda tras el enfriamiento`;
      console.warn('[UP]', reason);
      if (cached) return cachedResult(cached, source, reason, ctx.warnings);
      ctx.warnings.push(reason);
      return null;
    }
    // La ausencia de bloqueo es éxito para el breaker: disponibilidad es otra señal.
    breaker.recordSuccess(UPSTREAM_KEY);
    if (!res.ok) throw new Error('Upstream HTTP ' + status);
    const normalized = normalizeFeed(await res.json(), {
      now,
      source,
      validateUrl: allowedLink,
    });
    cache.set(key, normalized.data, normalized.report);
    return {
      data: normalized.data,
      report: normalized.report,
      mode: 'live',
      source,
      stale: false,
    };
  } catch (err) {
    ctx.warnings.push('API externa no disponible: ' + err.message);
    if (cached)
      return cachedResult(
        cached,
        source,
        'No se pudo refrescar la API externa: se sirve caché',
        ctx.warnings
      );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function loadLocalFeed(ctx, deps) {
  const cache = deps.cache || feedCache;
  const now = deps.now || Date.now;
  const exists = deps.existsSync || fs.existsSync;
  const read = deps.readFileSync || fs.readFileSync;
  const file = path.join(ROOT, 'data', 'live-prices.json');
  const source = 'data/live-prices.json';
  const key = 'file:' + source;
  const cached = cache.get(key);
  if (cached && !cached.stale) {
    return { data: cached.data, report: cached.report, mode: 'live', source, stale: false };
  }
  if (!exists(file)) {
    if (cached)
      return cachedResult(cached, source, 'Feed local ya no existe: se sirve caché', ctx.warnings);
    return null;
  }
  try {
    const normalized = normalizeFeed(JSON.parse(read(file, 'utf8')), {
      now,
      source,
      validateUrl: allowedLink,
    });
    cache.set(key, normalized.data, normalized.report);
    return {
      data: normalized.data,
      report: normalized.report,
      mode: 'live',
      source,
      stale: false,
    };
  } catch (err) {
    ctx.warnings.push('Feed local inválido: ' + err.message);
    if (cached)
      return cachedResult(cached, source, 'Feed local inválido: se sirve caché', ctx.warnings);
    return null;
  }
}

async function getPrices(query, deps = {}) {
  const ctx = { warnings: [] };
  const env = deps.env || process.env;
  const upstream = deps.upstream !== undefined ? deps.upstream : env.UP_RETAILER_API;
  const fromApi = upstream ? await loadUpstream(upstream, query, ctx, deps) : null;
  const live = fromApi || loadLocalFeed(ctx, deps);
  if (live) return buildMeta(live.data, Object.assign({}, ctx, live, { query }), deps);

  const demo = deps.readDemo ? deps.readDemo() : readDemo();
  demo.meta = Object.assign({}, demo.meta, {
    mode: 'demo',
    source: DEMO_SOURCE,
    query: query || null,
  });
  return buildMeta(
    demo,
    {
      mode: 'demo',
      source: DEMO_SOURCE,
      query,
      stale: false,
      warnings: ctx.warnings,
      fallbackReason: ctx.warnings.length
        ? 'Fuentes EN VIVO no disponibles'
        : 'Sin feed configurado (data/live-prices.json ni UP_RETAILER_API)',
    },
    deps
  );
}

function allowedLink(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  const ok = LINK_ALLOWLIST.some((domain) => host === domain || host.endsWith('.' + domain));
  return ok ? parsed.toString() : null;
}

/** Colas de espera/control de acceso: se pausa antes de contactar el destino. */
function isAccessQueueRedirect(url) {
  try {
    const parsed = new URL(url);
    return /queue/i.test(parsed.hostname + parsed.pathname);
  } catch {
    return false;
  }
}

function createRateLimiter({ limit, windowMs, now = Date.now } = {}) {
  const hits = new Map();
  const check = (key) => {
    const t = now();
    let entry = hits.get(key);
    if (!entry || t - entry.start >= windowMs) {
      entry = { start: t, count: 0 };
      hits.set(key, entry);
    }
    entry.count += 1;
    return {
      allowed: entry.count <= limit,
      remaining: Math.max(0, limit - entry.count),
      retryAfter: Math.max(1, Math.ceil((entry.start + windowMs - t) / 1000)),
    };
  };
  check.reset = () => hits.clear();
  return check;
}

const AUTH_RATE = {
  limit: positiveInt(process.env.UP_AUTH_RATE_LIMIT, 20),
  windowMs: 60_000,
};
const checkVerifyRate = createRateLimiter(VERIFY_RATE);
const checkPricesRate = createRateLimiter(PRICES_RATE);
const checkAdminRate = createRateLimiter(ADMIN_RATE);
const checkAuthRate = createRateLimiter(AUTH_RATE);

const authStore = createAuthStore({
  dir: process.env.UP_AUTH_DIR || path.join(ROOT, 'data'),
  maxAuditBytes: positiveInt(process.env.UP_AUDIT_MAX_BYTES, 1_000_000),
});

// Solo para tests: deja el limitador en estado inicial entre suites.
function resetRateLimits() {
  checkVerifyRate.reset();
  checkPricesRate.reset();
  resetAdminRate();
  resetAuthRate();
}

// Solo para tests: reinicia únicamente el bucket de /api/admin.
function resetAdminRate() {
  checkAdminRate.reset();
}

function resetAuthRate() {
  checkAuthRate.reset();
}

// Solo para tests: deja caché y circuit breakers en estado inicial.
function resetIntegrationState() {
  feedCache.reset();
  upstreamBreaker.reset();
  linkBreaker.reset();
  linkRobots.reset();
  linkThrottle.reset();
}

function clientIp(req) {
  // X-Forwarded-For es spoofable si el servidor está expuesto directamente.
  return req.socket.remoteAddress || 'unknown';
}

function adminTokenFromRequest(req) {
  const direct = req.headers['x-admin-token'];
  if (typeof direct === 'string') return direct;
  if (Array.isArray(direct)) return direct[0];
  const auth = req.headers.authorization;
  const value = Array.isArray(auth) ? auth[0] : auth;
  if (typeof value !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match ? match[1].trim() : null;
}

function adminAuthorized(req) {
  // Se lee en cada petición: nunca se cachea al cargar el módulo.
  const expected = process.env.ADMIN_TOKEN;
  if (typeof expected !== 'string' || expected.length === 0) return false;
  const provided = adminTokenFromRequest(req);
  if (provided == null) return false;
  const digest = (value) => crypto.createHash('sha256').update(value, 'utf8').digest();
  return crypto.timingSafeEqual(digest(expected), digest(provided));
}

function rateLimited(res, check, req) {
  const result = check(clientIp(req));
  if (result.allowed) return false;
  res.setHeader('Retry-After', String(result.retryAfter));
  send(
    res,
    429,
    JSON.stringify({
      ok: false,
      paused: true,
      error: 'Demasiadas solicitudes',
      retryAfter: result.retryAfter,
    })
  );
  return true;
}

function responseHeader(res, name) {
  return res?.headers && typeof res.headers.get === 'function' ? res.headers.get(name) : null;
}

/** Retry-After si viene; si no, backoff exponencial con jitter según fallos previos. */
function pauseRetryMs(breaker, chain, headerValue, now) {
  const parsed = parseRetryAfterMs(headerValue, now);
  if (Number.isFinite(parsed)) return parsed;
  let failures = 0;
  if (chain && typeof breaker.snapshot === 'function') {
    failures = breaker.snapshot()[chain]?.failures || 0;
  }
  return backoffWithJitter(failures);
}

function redirectLocation(res, currentUrl) {
  const location = responseHeader(res, 'location');
  if (!location) return null;
  try {
    return new URL(location, currentUrl).toString();
  } catch {
    return null;
  }
}

async function fetchRedirectSafe(doFetch, url, signal, extraHeaders = {}) {
  const options = {
    method: 'HEAD',
    redirect: 'manual',
    signal,
    headers: { 'User-Agent': UA, ...extraHeaders },
  };
  let res = await doFetch(url, options);
  // Algunos sites responden 403/405/501 al HEAD; se reintenta con GET.
  if (HEAD_RETRY_STATUSES.has(res.status)) {
    res = await doFetch(url, Object.assign({}, options, { method: 'GET' }));
  }
  return res;
}

async function verifyLink(raw, deps = {}) {
  const doFetch = deps.fetch || fetch;
  const now = deps.now || Date.now;
  const cache = deps.cache || linkCache;
  const breaker = deps.breaker || linkBreaker;
  const cacheKey = allowedLink(raw);
  if (!cacheKey) {
    return {
      ok: false,
      status: 0,
      error: 'Dominio no permitido',
      checkedAt: new Date(now()).toISOString(),
    };
  }
  const chain = deps.chain || chainForUrl(cacheKey);

  const cached = cache.get(cacheKey);
  if (cached && now() - cached.at < LINK_CACHE_MS) {
    return Object.assign({}, cached.payload, { cached: true });
  }

  if (chain && !breaker.allow(chain)) {
    const state = breaker.snapshot()[chain] || {};
    const seconds = Math.ceil((state.nextRetryInMs || 0) / 1000);
    return {
      ok: false,
      status: 0,
      chain,
      paused: true,
      error: `Verificación pausada para ${chain} por 403/429 previos. Reintento en ${seconds} s`,
      checkedAt: new Date(now()).toISOString(),
    };
  }

  // Toda petición de red (robots, HEAD, GET y cada salto) pasa por el mismo
  // espaciador por dominio: máximo una cada 1–2 s, con Crawl-delay si aplica.
  const throttle = deps.throttle || linkThrottle;
  let crawlDelayMs = 0;
  const pacedFetch = async (url, options) => {
    await throttle.wait(originOf(url), crawlDelayMs);
    return doFetch(url, options);
  };

  // robots.txt se consulta ANTES de la ficha. 403/429 o una regla Disallow
  // pausan la verificación: nunca se interpreta como enlace roto ni se evade.
  const robotsGuard = deps.robotsGuard || linkRobots;
  const robots = deps.robots || (await robotsGuard.check(cacheKey, { fetch: pacedFetch, now }));
  const robotsMeta = {
    robotsStatus: robots.allowed ? 'allowed' : 'paused',
    robotsUrl: robots.robotsUrl || null,
    robotsCheckedAt: robots.checkedAt || null,
  };
  if (!robots.allowed) {
    let path = '';
    try {
      path = new URL(cacheKey).pathname;
    } catch {
      path = cacheKey;
    }
    return {
      ok: false,
      status: robots.status || 0,
      chain,
      paused: true,
      robotsPaused: true,
      error: robots.error || `robots.txt desautoriza ${path}; verificación omitida`,
      checkedAt: new Date(now()).toISOString(),
      ...robotsMeta,
      retryAfterMs: robots.retryAfterMs || null,
    };
  }

  crawlDelayMs = robots.crawlDelayMs || 0;
  const conditional = deps.conditional || conditionalHeaders(deps.etag, deps.lastModified);

  let currentUrl = cacheKey;
  let hops = 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
  try {
    while (true) {
      const res = await fetchRedirectSafe(pacedFetch, currentUrl, controller.signal, conditional);
      if (res.status === 304) {
        if (chain) breaker.recordSuccess(chain);
        const payload = {
          ok: true,
          status: 304,
          notModified: true,
          finalUrl: currentUrl,
          hops,
          etag: responseHeader(res, 'etag') || deps.etag || null,
          lastModified: responseHeader(res, 'last-modified') || deps.lastModified || null,
          checkedAt: new Date(now()).toISOString(),
          ...robotsMeta,
        };
        cache.set(cacheKey, { payload, at: now() });
        return payload;
      }
      if (PAUSE_STATUSES.has(res.status)) {
        const header = responseHeader(res, 'retry-after');
        const retryMs = pauseRetryMs(breaker, chain, header, now);
        if (chain) breaker.recordFailure(chain, retryMs);
        return {
          ok: false,
          status: res.status,
          chain,
          paused: true,
          error: `Acceso pausado por ${chain || 'la cadena'} (HTTP ${res.status}); no se marca enlace roto`,
          finalUrl: currentUrl,
          checkedAt: new Date(now()).toISOString(),
          retryAfterMs: retryMs,
        };
      }
      if (REDIRECT_STATUSES.has(res.status)) {
        const next = redirectLocation(res, currentUrl);
        if (!next) {
          return {
            ok: false,
            status: res.status,
            error: 'Redirección sin destino válido',
            finalUrl: currentUrl,
            checkedAt: new Date(now()).toISOString(),
          };
        }
        if (isAccessQueueRedirect(next)) {
          return {
            ok: false,
            status: res.status,
            chain,
            paused: true,
            error:
              'Redirección a cola de espera/control de acceso; verificación pausada, sin evasión',
            finalUrl: next,
            checkedAt: new Date(now()).toISOString(),
          };
        }
        const validated = allowedLink(next);
        // Se rechaza ANTES de contactar al destino: `redirect: 'manual'` evita
        // que fetch siga la redirección por detrás de esta validación.
        if (!validated) {
          return {
            ok: false,
            status: 0,
            chain,
            paused: true,
            error: 'Redirección a host no permitido',
            finalUrl: next,
            checkedAt: new Date(now()).toISOString(),
          };
        }
        hops += 1;
        if (hops > MAX_REDIRECTS) {
          return {
            ok: false,
            status: res.status,
            error: 'Demasiadas redirecciones',
            finalUrl: validated,
            checkedAt: new Date(now()).toISOString(),
          };
        }
        currentUrl = validated;
        continue;
      }

      const finalUrl = res.url || currentUrl;
      if (!allowedLink(finalUrl)) {
        return {
          ok: false,
          status: 0,
          chain,
          paused: true,
          error: 'Redirección a host no permitido',
          finalUrl,
          checkedAt: new Date(now()).toISOString(),
        };
      }
      if (chain) breaker.recordSuccess(chain);
      const payload = {
        ok: res.ok,
        status: res.status,
        finalUrl,
        hops,
        etag: responseHeader(res, 'etag'),
        lastModified: responseHeader(res, 'last-modified'),
        checkedAt: new Date(now()).toISOString(),
        ...robotsMeta,
      };
      cache.set(cacheKey, { payload, at: now() });
      return payload;
    }
  } catch (err) {
    return { ok: false, status: 0, error: err.message, checkedAt: new Date(now()).toISOString() };
  } finally {
    clearTimeout(timer);
  }
}

function send(res, status, body, type) {
  // Todas las respuestas (API, estáticos y errores) salen con los mismos headers.
  res.writeHead(
    status,
    Object.assign(
      {
        'Content-Type': type || 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
      SECURITY_HEADERS
    )
  );
  res.end(body);
}

/** Estáticos comprimibles: gzip reduce el critical path sin cambiar el contenido. */
function sendStatic(req, res, status, body, type) {
  const compressible = /^(text\/|application\/(javascript|json|xml)|image\/svg\+xml)/.test(type);
  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  if (!compressible || !acceptsGzip || body.length < 1024) {
    return send(res, status, body, type);
  }
  const zipped = zlib.gzipSync(body);
  res.writeHead(
    status,
    Object.assign(
      {
        'Content-Type': type,
        'Content-Encoding': 'gzip',
        Vary: 'Accept-Encoding',
        'Cache-Control': 'no-store',
      },
      SECURITY_HEADERS
    )
  );
  res.end(zipped);
}

const AUTH_COOKIE = 'up_session';
const CSRF_COOKIE = 'up_csrf';
const CSRF_HEADER = 'x-csrf-token';
const AUTH_BODY_LIMIT = 8192;
const AUTH_COOKIE_MAX_AGE = Math.max(0, Math.floor(SESSION_TTL_MS / 1000));

function appendSetCookie(res, cookie) {
  const current = res.getHeader('Set-Cookie');
  if (current == null) res.setHeader('Set-Cookie', [cookie]);
  else if (Array.isArray(current)) res.setHeader('Set-Cookie', [...current, cookie]);
  else res.setHeader('Set-Cookie', [current, cookie]);
}

function cookieValue(req, name) {
  const header = req.headers.cookie;
  if (typeof header !== 'string') return null;
  for (const part of header.split(';')) {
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

function requestSession(req) {
  try {
    return authStore.getSession(cookieValue(req, AUTH_COOKIE));
  } catch (error) {
    // Un archivo de sesiones corrupto no debe tumbar el servidor ni conceder
    // acceso: se trata como "sin sesión" y se registra para diagnóstico.
    console.error('[auth] no se pudo leer la sesión:', error.message);
    return null;
  }
}

function cookieSecure(req) {
  return req.socket.encrypted || process.env.UP_COOKIE_SECURE === '1';
}

function setSessionCookie(res, session, req) {
  appendSetCookie(
    res,
    `${AUTH_COOKIE}=${encodeURIComponent(session.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${AUTH_COOKIE_MAX_AGE}${cookieSecure(req) ? '; Secure' : ''}`
  );
}

function clearSessionCookie(res, req) {
  appendSetCookie(
    res,
    `${AUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${cookieSecure(req) ? '; Secure' : ''}`
  );
}

function newCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

/** Doble cookie: `up_csrf` debe ser legible por JS, por eso no lleva HttpOnly. */
function setCsrfCookie(res, token, req) {
  appendSetCookie(
    res,
    `${CSRF_COOKIE}=${encodeURIComponent(token)}; SameSite=Lax; Path=/; Max-Age=${AUTH_COOKIE_MAX_AGE}${cookieSecure(req) ? '; Secure' : ''}`
  );
}

function ensureCsrf(req, res) {
  const existing = cookieValue(req, CSRF_COOKIE);
  if (typeof existing === 'string' && /^[a-f0-9]{64}$/.test(existing)) return existing;
  const token = newCsrfToken();
  setCsrfCookie(res, token, req);
  return token;
}

function csrfValid(req) {
  const cookie = cookieValue(req, CSRF_COOKIE);
  const header = req.headers[CSRF_HEADER];
  const provided = Array.isArray(header) ? header[0] : header;
  if (typeof cookie !== 'string' || !cookie || typeof provided !== 'string' || !provided) {
    return false;
  }
  const expected = Buffer.from(cookie);
  const actual = Buffer.from(provided);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // Cliente no navegador (curl/tests); SameSite=Lax sigue activo.
  try {
    return new URL(origin).host.toLowerCase() === String(req.headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > AUTH_BODY_LIMIT) return { ok: false, status: 413 };
    chunks.push(chunk);
  }
  try {
    const text = Buffer.concat(chunks).toString('utf8');
    if (!text) return { ok: true, value: {} };
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return { ok: false, status: 400 };
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400 };
  }
}

function json(res, status, body) {
  return send(res, status, JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    return send(res, 400, 'Bad request', 'text/plain; charset=utf-8');
  }

  // FASE P4: autenticación de backend opcional. La demo estática sigue igual.
  if (url.pathname.startsWith('/api/auth/')) {
    try {
      if (rateLimited(res, checkAuthRate, req)) return;
      authStore.ensureDemoUsers();
      const current = requestSession(req);

      if (url.pathname === '/api/auth/me' && req.method === 'GET') {
        const csrfToken = ensureCsrf(req, res);
        return json(res, 200, {
          ok: true,
          authenticated: !!current,
          user: current?.user || null,
          expiresAt: current?.session?.expiresAt || null,
          csrfToken,
          mode: 'backend-demo',
        });
      }

      if (req.method === 'POST') {
        if (!sameOrigin(req)) return json(res, 403, { ok: false, error: 'Origen no permitido' });
        // CSRF de doble cookie: un formulario de otro sitio no puede leer
        // `up_csrf` ni replicarlo en el header.
        if (!csrfValid(req)) {
          return json(res, 403, { ok: false, error: 'Token CSRF inválido o ausente' });
        }
        const body = await readJsonBody(req);
        if (!body.ok) return json(res, body.status, { ok: false, error: 'Cuerpo inválido' });

        if (url.pathname === '/api/auth/register') {
          // Un registro público nunca puede autoasignarse admin. Sólo un admin
          // ya autenticado (cookie) o ADMIN_TOKEN puede crear otro admin.
          const isAdmin = current?.user?.role === 'admin' || adminAuthorized(req);
          // Sin rol explícito, incluso un admin crea cuentas viewer por defecto.
          const role = isAdmin && body.value.role ? body.value.role : 'viewer';
          const result = authStore.register({ ...body.value, role });
          if (!result.ok) return json(res, result.status, result);
          // El alta pública inicia sesión; un admin que crea otra cuenta no
          // debe perder su propia sesión en el proceso.
          if (!isAdmin) {
            const session = authStore.createSession(result.user.id);
            setSessionCookie(res, session, req);
            const csrfToken = newCsrfToken();
            setCsrfCookie(res, csrfToken, req);
            return json(res, 201, {
              ok: true,
              user: result.user,
              expiresAt: session.expiresAt,
              csrfToken,
            });
          }
          return json(res, 201, {
            ok: true,
            user: result.user,
            expiresAt: current?.session?.expiresAt || null,
            csrfToken: cookieValue(req, CSRF_COOKIE),
          });
        }
        if (url.pathname === '/api/auth/login') {
          const result = authStore.login(body.value);
          if (!result.ok) return json(res, result.status, result);
          setSessionCookie(res, result.session, req);
          // Se rota el token CSRF al cambiar de sesión.
          const csrfToken = newCsrfToken();
          setCsrfCookie(res, csrfToken, req);
          return json(res, 200, {
            ok: true,
            user: result.user,
            expiresAt: result.session.expiresAt,
            csrfToken,
          });
        }
        if (url.pathname === '/api/auth/logout') {
          authStore.logout(cookieValue(req, AUTH_COOKIE));
          clearSessionCookie(res, req);
          const csrfToken = newCsrfToken();
          setCsrfCookie(res, csrfToken, req);
          return json(res, 200, { ok: true, csrfToken });
        }
      }
      return json(res, 404, { ok: false, error: 'No encontrado' });
    } catch (error) {
      console.error('[auth] error interno:', error.message);
      if (res.headersSent) return res.destroy();
      return json(res, 500, { ok: false, error: 'Error interno' });
    }
  }

  // El acceso admin se decide ANTES de cualquier otra ruta o archivo estático.
  if (url.pathname === '/api/admin' || url.pathname.startsWith('/api/admin/')) {
    if (rateLimited(res, checkAdminRate, req)) return;
    const session = requestSession(req);
    const authorized = adminAuthorized(req) || session?.user?.role === 'admin';
    if (!authorized) {
      return send(res, 401, JSON.stringify({ ok: false, error: 'No autorizado' }));
    }
    if (url.pathname === '/api/admin/status') {
      return send(
        res,
        200,
        JSON.stringify({ ok: true, service: 'UP admin (demo)', authenticated: true })
      );
    }
    if (url.pathname === '/api/admin/health') {
      return send(res, 200, JSON.stringify({ ok: true, status: 'ok' }));
    }
    if (url.pathname === '/api/admin/audit' && req.method === 'GET') {
      const page = authStore.auditPage({
        limit: url.searchParams.get('limit') ?? 50,
        offset: url.searchParams.get('offset') ?? 0,
      });
      return json(res, 200, { ok: true, mode: 'backend-demo', ...page });
    }
    return send(res, 404, JSON.stringify({ ok: false, error: 'No encontrado' }));
  }

  if (url.pathname === '/api/prices') {
    if (rateLimited(res, checkPricesRate, req)) return;
    try {
      const json = await getPrices(url.searchParams.get('q') || '');
      return send(res, 200, JSON.stringify(json));
    } catch (err) {
      return send(res, 500, JSON.stringify({ error: err.message }));
    }
  }

  if (url.pathname === '/api/health') {
    return send(res, 200, JSON.stringify({ ok: true, service: 'UP prototipo' }));
  }

  if (url.pathname === '/api/feed-status') {
    if (rateLimited(res, checkPricesRate, req)) return;
    let coverage = null;
    let reindex = null;
    try {
      const db = openCatalogDb({ readOnly: true });
      try {
        coverage = readSkuMappingCoverage(db);
        reindex = {
          pending: db
            .prepare("SELECT COUNT(*) AS n FROM reindex_queue WHERE status='pending'")
            .get().n,
          resolved: db
            .prepare("SELECT COUNT(*) AS n FROM reindex_queue WHERE status='resolved'")
            .get().n,
          exhausted: db
            .prepare("SELECT COUNT(*) AS n FROM reindex_queue WHERE status='exhausted'")
            .get().n,
        };
      } finally {
        db.close();
      }
    } catch {}
    return send(
      res,
      200,
      JSON.stringify({
        ok: true,
        feedVersion: FEED_SCHEMA_VERSION,
        ttlMs: feedCache.ttlMs,
        dataPolicy: DATA_POLICY,
        coverage,
        reindex,
        cache: feedCache.snapshot(),
        breakers: {
          upstream: upstreamBreaker.snapshot(),
          links: linkBreaker.snapshot(),
        },
      })
    );
  }

  if (url.pathname === '/api/verify-link') {
    if (rateLimited(res, checkVerifyRate, req)) return;
    const rawUrl = url.searchParams.get('url') || '';
    const result = await verifyLink(rawUrl);
    try {
      const db = openCatalogDb();
      try {
        recordLinkVerification(db, { url: rawUrl, result });
        processReindexQueue(db, { limit: 20 });
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn('[UP] verify-link persistencia omitida:', err.message);
    }
    return send(res, 200, JSON.stringify(result));
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, 'Bad request', 'text/plain; charset=utf-8');
  }
  const rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.resolve(ROOT, '.' + rel);
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== path.join(ROOT, 'index.html')) {
    return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  }
  // La BD es fuente interna y los archivos de auth contienen hashes: nunca se sirven.
  if (isPrivateStaticPath(rel) || path.extname(filePath).toLowerCase() === '.sqlite') {
    return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    sendStatic(
      req,
      res,
      200,
      data,
      MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream'
    );
  });
});

if (require.main === module) {
  try {
    authStore.ensureDemoUsers();
  } catch (error) {
    console.warn('  Aviso: no se pudieron sembrar las cuentas demo:', error.message);
  }
  server.listen(PORT, () => {
    console.log(`\n  UP · Prototipo corriendo en http://localhost:${PORT}`);
    console.log(
      '  Modo datos: ' +
        (process.env.UP_RETAILER_API
          ? 'API externa (' + process.env.UP_RETAILER_API + ')'
          : fs.existsSync(path.join(ROOT, 'data', 'live-prices.json'))
            ? 'live-prices.json'
            : 'catalog.sqlite (demo)')
    );
    console.log(
      '  TTL de feed: ' +
        Math.round(FEED_TTL_MS / 1000) +
        ' s · pausa 403/429 tras ' +
        FEED_BREAKER_THRESHOLD +
        ' fallos'
    );
    console.log('  Presiona Ctrl+C para detener.\n');
  });
}

module.exports = {
  server,
  getPrices,
  allowedLink,
  verifyLink,
  createRateLimiter,
  resetRateLimits,
  resetAdminRate,
  resetAuthRate,
  resetIntegrationState,
  chainForUrl,
  authStore,
  FEED_TTL_MS,
  FEED_SCHEMA_VERSION,
  FEED_BREAKER_THRESHOLD,
  FEED_BREAKER_COOLDOWN_MS,
  // Re-exportados para una sola superficie de tests.
  CHAIN_IDS,
  PAUSE_STATUSES,
  classifyStatus,
  parseRetryAfterMs,
  createCircuitBreaker,
  createFeedCache,
  normalizeFeed,
  VERIFY_RATE,
  PRICES_RATE,
  ADMIN_RATE,
  AUTH_RATE,
  NETWORK_TIMEOUT_MS,
  MAX_REDIRECTS,
  SECURITY_HEADERS,
  LINK_ALLOWLIST,
  LINK_CACHE_MS,
};
