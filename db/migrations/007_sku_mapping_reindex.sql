-- UP · FASE D1: mapeo durable de SKU/ficha y cola de reindexación.
-- ---------------------------------------------------------------------------
-- sku_mapping es la proyección normalizada de identidad de enlace por
-- producto/cadena. No inventa URLs: canonical_url viene de una ficha ya
-- verificada y fallback_url sólo se construye con un patrón de cadena publicado
-- y un identificador exacto (SKU/GTIN/PLU). Si no hay ninguno, status='missing'.
--
-- reindex_queue persiste los 404/410 detectados por la verificación de enlaces.
-- El consumidor (scripts/reindex.js) degrada el mapeo canónico a exacto y
-- encola la revisión humana en match_queue; nunca inventa un reemplazo.

CREATE TABLE sku_mapping (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  chain_id TEXT NOT NULL,
  retailer_sku TEXT,
  gtin TEXT,
  plu TEXT,
  canonical_url TEXT,
  fallback_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('canonical', 'exact', 'missing')),
  source TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0 CHECK (confidence >= 0 AND confidence <= 1),
  checked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (product_id, chain_id),
  CHECK (status <> 'canonical' OR canonical_url IS NOT NULL),
  CHECK (status <> 'exact' OR fallback_url IS NOT NULL),
  CHECK (
    status <> 'missing'
    OR (canonical_url IS NULL AND fallback_url IS NULL)
  )
) STRICT;

CREATE INDEX idx_sku_mapping_chain_status ON sku_mapping (chain_id, status);
CREATE INDEX idx_sku_mapping_gtin ON sku_mapping (gtin);
CREATE INDEX idx_sku_mapping_sku ON sku_mapping (retailer_sku);

CREATE TABLE reindex_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  chain_id TEXT NOT NULL,
  url TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'resolved', 'exhausted')
  ),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (product_id, chain_id, url)
) STRICT;

CREATE INDEX idx_reindex_queue_status ON reindex_queue (status, created_at);
