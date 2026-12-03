import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  buildCatalogDb,
  createCatalogDb,
  enqueueReindex,
  processReindexQueue,
  readSkuMappingCoverage,
  recordLinkVerification,
  resolveReindexForUrl,
  seedCatalog,
  validateDb,
} = require('../scripts/catalog-db.js');
const {
  allowedChainUrl,
  coverageReport,
  mappingFromOffer,
  reindexReason,
} = require('../lib/sku-mapping.js');

const NOW = Date.parse('2026-01-01T12:00:00.000Z');
const now = () => NOW;

function seeded() {
  const db = createCatalogDb(':memory:');
  seedCatalog(db);
  return db;
}

function jumboQueueRow(db) {
  return db
    .prepare("SELECT * FROM url_queue WHERE chain_id = 'jumbo' ORDER BY product_id LIMIT 1")
    .get();
}

function liderQueueRow(db) {
  return db
    .prepare("SELECT * FROM url_queue WHERE chain_id = 'lider' ORDER BY product_id LIMIT 1")
    .get();
}

test('coverageReport y mappingFromOffer no inventan URLs fuera de la cadena', () => {
  assert.equal(allowedChainUrl('https://www.jumbo.cl/p/1', 'jumbo'), 'https://www.jumbo.cl/p/1');
  assert.equal(allowedChainUrl('https://jumbo.cl.evil.com/p/1', 'jumbo'), null);
  assert.equal(allowedChainUrl('http://www.jumbo.cl/p/1', 'jumbo'), null);

  const canonical = mappingFromOffer({
    product_id: 'p1',
    chain_id: 'jumbo',
    sku: '123',
    identifier_kind: 'sku',
    canonical_url: 'https://www.jumbo.cl/p/123',
  });
  assert.equal(canonical.status, 'canonical');
  assert.equal(canonical.canonical_url, 'https://www.jumbo.cl/p/123');
  assert.equal(canonical.fallback_url, 'https://www.jumbo.cl/busca?ft=123');

  const foreign = mappingFromOffer({
    product_id: 'p1',
    chain_id: 'jumbo',
    sku: '123',
    identifier_kind: 'sku',
    canonical_url: 'https://otra-cadena.cl/p/123',
  });
  assert.equal(foreign.status, 'exact');
  assert.equal(foreign.canonical_url, null);

  const missing = mappingFromOffer({
    product_id: 'p1',
    chain_id: 'coope',
    gtin: '7801610001622',
    identifier_kind: 'gtin',
  });
  assert.equal(missing.status, 'missing');
  assert.equal(missing.canonical_url, null);
  assert.equal(missing.fallback_url, null);

  const report = coverageReport([
    { chain_id: 'jumbo', status: 'canonical' },
    { chain_id: 'jumbo', status: 'exact' },
    { chain_id: 'coope', status: 'missing' },
  ]);
  assert.equal(report.total, 3);
  assert.equal(report.canonical, 1);
  assert.equal(report.exact, 1);
  assert.equal(report.missing, 1);
  assert.equal(report.canonicalRate, 0.3333);
  assert.equal(report.linkableRate, 0.6667);
  assert.equal(report.meetsCanonical, false);
});

test('reindexReason sólo acepta 404/410 no pausados ni 304', () => {
  assert.equal(reindexReason({ ok: false, status: 404 }), 'http_404');
  assert.equal(reindexReason({ ok: false, status: 410 }), 'http_410');
  assert.equal(reindexReason({ ok: false, status: 404, paused: true }), null);
  assert.equal(reindexReason({ ok: false, status: 403, paused: true }), null);
  assert.equal(reindexReason({ ok: false, status: 429, paused: true }), null);
  assert.equal(reindexReason({ ok: true, notModified: true, status: 304 }), null);
  assert.equal(reindexReason({ ok: true, status: 200 }), null);
  assert.equal(reindexReason(null), null);
});

test('la siembra expone cobertura honesta por cadena', () => {
  const db = seeded();
  try {
    const coverage = readSkuMappingCoverage(db);
    assert.equal(coverage.total, 180);
    assert.equal(coverage.canonical, 30);
    assert.equal(coverage.exact, 120);
    assert.equal(coverage.missing, 30);
    assert.equal(coverage.canonicalRate, 0.1667);
    assert.equal(coverage.linkableRate, 0.8333);
    assert.equal(coverage.meetsCanonical, false);
    assert.equal(coverage.meetsLinkable, false);
    assert.equal(coverage.target, 0.95);
    assert.equal(coverage.byChain.jumbo.canonical, 30);
    assert.equal(coverage.byChain.jumbo.status, undefined);
    assert.equal(coverage.byChain.coope.missing, 30);
    assert.equal(coverage.byChain.coope.canonical, 0);

    const { errors, catalog } = validateDb(db, { now });
    assert.deepEqual(errors, []);
    assert.deepEqual(catalog.meta.coverage, coverage);
  } finally {
    db.close();
  }
});

test('enqueueReindex reabre la fila pendiente y resolveReindexForUrl la cierra', () => {
  const db = seeded();
  try {
    const row = jumboQueueRow(db);
    assert.ok(row);
    const base = { productId: row.product_id, chainId: row.chain_id, url: row.url, now };

    assert.equal(enqueueReindex(db, { ...base, reason: 'http_404' }), 1);
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM reindex_queue WHERE status = 'pending'").get().n,
      1
    );

    // Reencolar el mismo enlace no duplica: reabre la fila existente.
    assert.equal(enqueueReindex(db, { ...base, reason: 'http_410', error: 'Gone' }), 1);
    const pending = db.prepare('SELECT * FROM reindex_queue').all();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].reason, 'http_410');
    assert.equal(pending[0].last_error, 'Gone');
    assert.equal(pending[0].status, 'pending');

    assert.equal(resolveReindexForUrl(db, base), 1);
    assert.equal(db.prepare('SELECT status FROM reindex_queue').get().status, 'resolved');
    // Una fila ya resuelta no vuelve a contarse.
    assert.equal(resolveReindexForUrl(db, base), 0);
  } finally {
    db.close();
  }
});

test('recordLinkVerification persiste url_queue y encola sólo 404/410', () => {
  const db = seeded();
  try {
    const row = jumboQueueRow(db);
    const url = row.url;

    const broken = recordLinkVerification(db, {
      url,
      result: { ok: false, status: 404, error: 'HTTP 404' },
      now,
    });
    assert.deepEqual(broken, { updated: 1, reindexed: 1 });
    const afterBroken = db.prepare('SELECT * FROM url_queue WHERE id = ?').get(row.id);
    assert.equal(afterBroken.status, 'broken');
    assert.equal(afterBroken.http_status, 404);
    assert.equal(afterBroken.last_error, 'HTTP 404');
    assert.equal(
      db.prepare("SELECT reason FROM reindex_queue WHERE status = 'pending'").get().reason,
      'http_404'
    );

    // Un 200 cierra la reindexación pendiente sin degradar la ficha.
    const recovered = recordLinkVerification(db, {
      url,
      result: { ok: true, status: 200, finalUrl: url },
      now,
    });
    assert.deepEqual(recovered, { updated: 1, reindexed: 0 });
    assert.equal(db.prepare('SELECT status FROM reindex_queue').get().status, 'resolved');
    assert.equal(
      db.prepare('SELECT status FROM url_queue WHERE id = ?').get(row.id).status,
      'verified'
    );

    // 403/429 pausan: nunca se interpretan como enlace roto.
    for (const status of [403, 429]) {
      const paused = recordLinkVerification(db, {
        url,
        result: { ok: false, status, paused: true, error: `HTTP ${status}` },
        now,
      });
      assert.equal(paused.reindexed, 0);
      assert.equal(
        db.prepare("SELECT COUNT(*) AS n FROM reindex_queue WHERE status = 'pending'").get().n,
        0
      );
      assert.equal(
        db.prepare('SELECT status FROM url_queue WHERE id = ?').get(row.id).status,
        'paused'
      );
    }

    // 304 también es verificación válida.
    const notModified = recordLinkVerification(db, {
      url,
      result: { ok: false, status: 304, notModified: true },
      now,
    });
    assert.equal(notModified.reindexed, 0);
    assert.equal(
      db.prepare('SELECT status FROM url_queue WHERE id = ?').get(row.id).status,
      'verified'
    );

    // Una URL que no está en url_queue no escribe nada.
    assert.deepEqual(
      recordLinkVerification(db, {
        url: 'https://www.jumbo.cl/inexistente',
        result: { ok: false, status: 404 },
        now,
      }),
      { updated: 0, reindexed: 0 }
    );
  } finally {
    db.close();
  }
});

test('processReindexQueue degrada una ficha canónica 404 a fallback exacto', () => {
  const db = seeded();
  try {
    const row = jumboQueueRow(db);
    const before = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(before.status, 'canonical');

    enqueueReindex(db, {
      productId: row.product_id,
      chainId: row.chain_id,
      url: row.url,
      reason: 'http_404',
      now,
    });

    const result = processReindexQueue(db, { now, limit: 10 });
    assert.equal(result.demoted, 1);
    assert.equal(result.resolved, 1);
    assert.equal(result.exhausted, 0);
    assert.equal(result.actions.length, 1);
    assert.equal(result.actions[0].action, 'demote-canonical');
    assert.equal(result.actions[0].fallbackUrl, before.fallback_url);

    const after = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(after.status, 'exact');
    assert.equal(after.canonical_url, null);
    assert.equal(after.fallback_url, before.fallback_url);
    assert.equal(after.source, 'reindex:http_404');

    const offer = db
      .prepare('SELECT canonical_url, exact FROM offers WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(offer.canonical_url, null);
    assert.equal(offer.exact, 0);

    const queue = db
      .prepare('SELECT * FROM url_queue WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(queue.url, before.fallback_url);
    assert.equal(queue.status, 'pending');

    const reindex = db.prepare('SELECT * FROM reindex_queue').get();
    assert.equal(reindex.status, 'resolved');
    assert.equal(reindex.attempts, 1);

    const match = db
      .prepare('SELECT * FROM match_queue WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.ok(match, 'la degradación deja revisión humana en match_queue');
    assert.match(match.reason, /degradó a búsqueda exacta/);

    assert.deepEqual(validateDb(db, { now }).errors, []);
  } finally {
    db.close();
  }
});

test('processReindexQueue agota un fallback sin inventar una ficha nueva', () => {
  const db = seeded();
  try {
    const row = liderQueueRow(db);
    const before = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(before.status, 'exact');

    enqueueReindex(db, {
      productId: row.product_id,
      chainId: row.chain_id,
      url: row.url,
      reason: 'http_410',
      error: 'Gone',
      now,
    });

    const result = processReindexQueue(db, { now, limit: 10 });
    assert.equal(result.demoted, 0);
    assert.equal(result.exhausted, 1);
    assert.equal(result.resolved, 0);
    assert.equal(result.actions[0].action, 'enqueue-match');
    assert.equal(result.actions[0].fallbackUrl, null);

    const after = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(after.status, 'exact');
    assert.equal(after.canonical_url, null);
    assert.equal(after.fallback_url, before.fallback_url);

    const queue = db
      .prepare('SELECT url FROM url_queue WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(queue.url, row.url, 'no se reemplaza por una URL inventada');

    const reindex = db.prepare('SELECT * FROM reindex_queue').get();
    assert.equal(reindex.status, 'exhausted');
    assert.equal(reindex.attempts, 1);
    assert.match(reindex.last_error, /revisión humana/);

    assert.ok(
      db
        .prepare('SELECT 1 FROM match_queue WHERE product_id = ? AND chain_id = ?')
        .get(row.product_id, row.chain_id)
    );
  } finally {
    db.close();
  }
});

test('processReindexQueue agota un mapeo missing sin patrón verificado', () => {
  const db = seeded();
  try {
    const missing = db
      .prepare("SELECT * FROM sku_mapping WHERE status = 'missing' ORDER BY product_id LIMIT 1")
      .get();
    assert.ok(missing);
    enqueueReindex(db, {
      productId: missing.product_id,
      chainId: missing.chain_id,
      url: 'https://www.coope.cl/busqueda?ft=7801610001622',
      reason: 'http_404',
      now,
    });

    const result = processReindexQueue(db, { now, limit: 10 });
    assert.equal(result.exhausted, 1);
    assert.equal(result.demoted, 0);
    const after = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(missing.product_id, missing.chain_id);
    assert.equal(after.status, 'missing');
    assert.equal(after.canonical_url, null);
    assert.equal(after.fallback_url, null);
    assert.equal(db.prepare('SELECT status FROM reindex_queue').get().status, 'exhausted');
  } finally {
    db.close();
  }
});

test('processReindexQueue en dry-run no escribe nada', () => {
  const db = seeded();
  try {
    const row = jumboQueueRow(db);
    enqueueReindex(db, {
      productId: row.product_id,
      chainId: row.chain_id,
      url: row.url,
      reason: 'http_404',
      now,
    });

    const result = processReindexQueue(db, { now, dryRun: true });
    assert.equal(result.dryRun, true);
    assert.equal(result.demoted, 1);
    assert.equal(result.actions[0].action, 'demote-canonical');

    const mapping = db
      .prepare('SELECT * FROM sku_mapping WHERE product_id = ? AND chain_id = ?')
      .get(row.product_id, row.chain_id);
    assert.equal(mapping.status, 'canonical');
    assert.equal(db.prepare('SELECT status FROM reindex_queue').get().status, 'pending');
    assert.equal(
      db
        .prepare('SELECT url FROM url_queue WHERE product_id = ? AND chain_id = ?')
        .get(row.product_id, row.chain_id).url,
      row.url
    );
  } finally {
    db.close();
  }
});

test('buildCatalogDb reconstruye sku_mapping y la cobertura desde offers', () => {
  const db = buildCatalogDb(':memory:');
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sku_mapping').get().n, 180);
    const coverage = readSkuMappingCoverage(db);
    assert.equal(coverage.canonical, 30);
    assert.equal(coverage.exact, 120);
    assert.equal(coverage.missing, 30);
    assert.deepEqual(validateDb(db, { now }).errors, []);
  } finally {
    db.close();
  }
});
