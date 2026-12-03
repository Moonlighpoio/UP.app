/**
 * UP · FASE D1: mapeo durable de SKU/ficha y cobertura de enlaces.
 * ---------------------------------------------------------------------------
 * Fuente única de la identidad de enlace para scripts y backend. No inventa
 * URLs: la ficha canónica sólo se acepta si pertenece al dominio de la cadena;
 * el fallback sólo se construye con un patrón publicado y un SKU/GTIN/PLU exacto.
 * Nunca se usa el nombre del producto.
 *
 * Este módulo es CommonJS porque lo consumen scripts y server.js. Los patrones
 * se comparan contra src/links.js en test/sku-mapping.test.js para evitar deriva.
 */

const CHAIN_ORDER = Object.freeze(['lider', 'jumbo', 'tottus', 'unimarc', 'santaisabel', 'coope']);

const CHAIN_DOMAINS = Object.freeze({
  lider: Object.freeze(['lider.cl']),
  jumbo: Object.freeze(['jumbo.cl']),
  tottus: Object.freeze(['tottus.cl']),
  unimarc: Object.freeze(['unimarc.cl']),
  santaisabel: Object.freeze(['santaisabel.cl']),
  coope: Object.freeze(['coope.cl']),
});

// Espejo exacto de CHAIN_SEARCH en src/links.js. Coope no tiene patrón
// confirmado y por eso queda fuera: nunca se inventa una URL para esa cadena.
const CHAIN_SEARCH = Object.freeze({
  lider: 'https://www.lider.cl/supermercado/busqueda?ft=',
  jumbo: 'https://www.jumbo.cl/busca?ft=',
  santaisabel: 'https://www.santaisabel.cl/busca?ft=',
  tottus: 'https://www.tottus.cl/tottus/busqueda?ft=',
  unimarc: 'https://www.unimarc.cl/busqueda?ft=',
});

const COVERAGE_TARGET = 0.95;
const MAPPING_STATUSES = Object.freeze(['canonical', 'exact', 'missing']);

function chainDomainAllowed(hostname, chainId) {
  const domains = CHAIN_DOMAINS[chainId];
  if (!domains) return false;
  const host = String(hostname || '')
    .toLowerCase()
    .replace(/^www\./, '');
  return domains.some((domain) => host === domain || host.endsWith('.' + domain));
}

/** Devuelve la URL canónica normalizada o null si no es https de la cadena. */
function allowedChainUrl(raw, chainId) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    if (!chainDomainAllowed(url.hostname, chainId)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Token exacto en orden SKU → GTIN → PLU. No se aceptan vacíos ni objetos. */
function mappingToken(mapping = {}) {
  for (const value of [mapping.sku, mapping.gtin, mapping.plu]) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

function buildSearchUrl(chainId, token) {
  const prefix = CHAIN_SEARCH[chainId];
  if (!prefix || typeof token !== 'string' || !token.trim()) return null;
  return prefix + encodeURIComponent(token.trim());
}

/**
 * Proyecta una oferta SQLite a una fila de sku_mapping.
 * - canonical: ficha de la cadena ya verificada.
 * - exact: búsqueda exacta por SKU/GTIN/PLU con patrón publicado.
 * - missing: no hay ficha ni patrón; requiere revisión humana.
 */
function mappingFromOffer(offer) {
  const chainId = offer.chain_id || offer.chainId;
  const canonical = allowedChainUrl(offer.canonical_url || offer.canonicalUrl, chainId);
  const token = mappingToken({
    sku: offer.sku ?? offer.retailer_sku,
    gtin: offer.gtin,
    plu: offer.plu,
  });
  const fallback = buildSearchUrl(chainId, token);
  const kind = offer.identifier_kind || offer.identifierKind || null;

  if (canonical) {
    return {
      product_id: offer.product_id || offer.productId,
      chain_id: chainId,
      retailer_sku: offer.sku ?? offer.retailer_sku ?? null,
      gtin: offer.gtin ?? null,
      plu: offer.plu ?? null,
      canonical_url: canonical,
      fallback_url: fallback,
      status: 'canonical',
      source: 'offer:canonical',
      confidence: 1,
      checked_at: offer.captured_at || offer.capturedAt || null,
    };
  }
  if (fallback) {
    return {
      product_id: offer.product_id || offer.productId,
      chain_id: chainId,
      retailer_sku: offer.sku ?? offer.retailer_sku ?? null,
      gtin: offer.gtin ?? null,
      plu: offer.plu ?? null,
      canonical_url: null,
      fallback_url: fallback,
      status: 'exact',
      source: kind ? `identifier:${kind}` : 'identifier:unknown',
      confidence: 0.8,
      checked_at: offer.captured_at || offer.capturedAt || null,
    };
  }
  return {
    product_id: offer.product_id || offer.productId,
    chain_id: chainId,
    retailer_sku: offer.sku ?? offer.retailer_sku ?? null,
    gtin: offer.gtin ?? null,
    plu: offer.plu ?? null,
    canonical_url: null,
    fallback_url: null,
    status: 'missing',
    source: 'identifier:no-pattern',
    confidence: 0,
    checked_at: offer.captured_at || offer.capturedAt || null,
  };
}

function rate(count, total) {
  return total > 0 ? Math.round((count / total) * 10000) / 10000 : 0;
}

/**
 * Cobertura honesta: `canonicalRate` mide fichas canónicas y `linkableRate`
 * incluye el fallback exacto. El objetivo de producción es 95 % para ambas.
 */
function coverageReport(rows) {
  const byChain = {};
  for (const chainId of CHAIN_ORDER) {
    byChain[chainId] = { total: 0, canonical: 0, exact: 0, missing: 0 };
  }
  let total = 0;
  let canonical = 0;
  let exact = 0;
  let missing = 0;
  for (const row of rows) {
    const bucket = byChain[row.chain_id];
    if (!bucket) continue;
    total += 1;
    bucket.total += 1;
    if (row.status === 'canonical') {
      canonical += 1;
      bucket.canonical += 1;
    } else if (row.status === 'exact') {
      exact += 1;
      bucket.exact += 1;
    } else {
      missing += 1;
      bucket.missing += 1;
    }
  }
  for (const bucket of Object.values(byChain)) {
    bucket.canonicalRate = rate(bucket.canonical, bucket.total);
    bucket.linkableRate = rate(bucket.canonical + bucket.exact, bucket.total);
  }
  return {
    target: COVERAGE_TARGET,
    total,
    canonical,
    exact,
    missing,
    linkable: canonical + exact,
    canonicalRate: rate(canonical, total),
    linkableRate: rate(canonical + exact, total),
    meetsCanonical: total > 0 && canonical / total >= COVERAGE_TARGET,
    meetsLinkable: total > 0 && (canonical + exact) / total >= COVERAGE_TARGET,
    byChain,
  };
}

/**
 * Un 404/410 no pausado es reindexable. Los 403/429 pausan el conector y no
 * deben confundirse con un enlace roto. 304 tampoco reindexa.
 */
function reindexReason(result) {
  if (!result || result.ok || result.paused || result.notModified) return null;
  const status = Number(result.status);
  if (status === 404 || status === 410) return `http_${status}`;
  return null;
}

function percent(value) {
  return `${(value * 100).toFixed(1)} %`;
}

module.exports = {
  CHAIN_ORDER,
  CHAIN_DOMAINS,
  CHAIN_SEARCH,
  COVERAGE_TARGET,
  MAPPING_STATUSES,
  allowedChainUrl,
  buildSearchUrl,
  mappingToken,
  mappingFromOffer,
  coverageReport,
  reindexReason,
  percent,
};
