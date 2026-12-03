#!/usr/bin/env node
/**
 * UP · Consume la cola de reindexación (FASE D1).
 * Degrada fichas canónicas 404/410 a búsqueda exacta por SKU/GTIN/PLU,
 * encola revisión humana en match_queue y nunca inventa URLs.
 *
 * Uso:
 *   npm run reindex -- --dry-run
 *   npm run reindex -- --limit=20
 */
const {
  applyMigrations,
  exportArtifacts,
  openCatalogDb,
  processReindexQueue,
  readSkuMappingCoverage,
  validateDb,
} = require('./catalog-db');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const limitArg = args.find((a) => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : 100;
if (!Number.isInteger(limit) || limit < 1) {
  console.error('--limit debe ser un entero positivo');
  process.exit(1);
}

const db = openCatalogDb();
try {
  applyMigrations(db);
  const result = processReindexQueue(db, { dryRun, limit });
  const validation = validateDb(db);
  if (validation.errors.length) throw new Error(validation.errors.join('; '));
  if (!dryRun && result.actions.length) exportArtifacts(validation.catalog);

  const cov = readSkuMappingCoverage(db);
  console.log('UP · Reindexación de enlaces');
  console.log('  modo      : ' + (dryRun ? 'dry-run' : 'escritura'));
  console.log(
    `  pendientes: ${result.pending} · resueltas ${result.resolved} · agotadas ${result.exhausted} · degradadas ${result.demoted}`
  );
  console.log(
    `  cobertura : canónica ${(cov.canonicalRate * 100).toFixed(1)}% · enlazable ${(cov.linkableRate * 100).toFixed(1)}%`
  );
  for (const action of result.actions.slice(0, 20)) {
    console.log(
      `  - ${action.productId}/${action.chainId}: ${action.action} (${action.reason})${action.fallbackUrl ? ' -> fallback' : ''}`
    );
  }
} finally {
  db.close();
}
