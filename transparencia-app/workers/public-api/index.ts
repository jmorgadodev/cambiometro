import type { D1Database, R2Bucket } from "@cloudflare/workers-types";

import { POLITICOS_SEED } from "../../lib/politicos-source";
import { readR2EvidenceRecords } from "../../lib/r2-records";
import { isPublicExpensePeriod, PUBLIC_EXPENSE_EXCLUDED_PERIODS } from "../../lib/expense-publication-policy.mjs";
import { readR2EntityIndex } from "../../lib/r2-entities";
import { staticRecordCandidatePaths, staticRecordRows } from "../../lib/r2-public-record-paths";
import { matchesFuncionarioQuality, normalizeFuncionarioRecord, type FuncionarioQualityFilter } from "../../lib/funcionarios-normalization";
import { publicLegalRutValue } from "../../lib/public-legal-rut";
import { summarizePayrollAmounts } from "../../lib/funcionarios-quality";
import { intersectSortedPositions, subtractSortedPositions, positionsWithoutExcluded } from "./search-postings";

interface EmailSender {
  send(message: {
    to: string;
    from: string | { email: string; name: string };
    replyTo?: string;
    subject: string;
    text?: string;
    html?: string;
  }): Promise<unknown>;
}

export interface Env {
  DB?: D1Database;
  TRANSFERS_DB?: D1Database;
  PUBLIC_DATA?: R2Bucket;
  /**
   * Emergency-only switch for validating the dedicated D1 projection. The
   * public path remains R2-first so normal traffic does not consume the D1
   * free-tier rows_read quota.
   */
  PREFER_TRANSFER_D1?: string;
  /**
   * Explicit emergency switch for legacy public D1 reads. It is intentionally
   * disabled in production: R2 releases are the canonical public source and
   * a D1 fallback can consume the shared account rows_read quota.
   */
  ALLOW_PUBLIC_D1_READS?: string;
  /** Sirve slices /data/* (cruces, 38bis, transferencias, remuneraciones-unified) desde el release-manifest de R2 (fallback a Pages si falta). */
  STATIC_DATA_FROM_R2?: string;
  EMAIL?: EmailSender;
  TURNSTILE_SECRET_KEY?: string;
  READ_ONLY_PREVIEW?: string;
  HEALTH_CHECK_D1?: string;
  EXPENSIVE_API_RATE_LIMITER?: { limit(input: { key: string }): Promise<{ success: boolean }> };
}

const PRIVACY_REQUEST_RECIPIENT = "Jorge.morgado.b@gmail.com";
const PRIVACY_REQUEST_SENDER = "solicitudes@impulsacv.cl";

type JsonRecord = Record<string, unknown>;

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "public, max-age=30, s-maxage=300, stale-while-revalidate=600",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-Cambiometro-Uptime-Token",
  "Access-Control-Max-Age": "600",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(JSON_HEADERS);
  new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  return new Response(JSON.stringify(data), { ...init, headers });
}

function success(data: unknown, meta: JsonRecord = {}, links: JsonRecord = {}, status = 200) {
  return json({ data, meta, links }, { status });
}

function failure(code: string, message: string, status: number, details?: unknown) {
  return json({ error: { code, message, ...(details === undefined ? {} : { details }) } }, { status });
}

function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

async function rateLimit(request: Request, env: Env, scope: string) {
  const address = request.headers.get("cf-connecting-ip");
  if (!address || !env.EXPENSIVE_API_RATE_LIMITER) return null;
  const result = await env.EXPENSIVE_API_RATE_LIMITER.limit({ key: `${scope}:${address}` });
  if (result.success) return null;
  return failure("RATE_LIMITED", "Demasiadas solicitudes. Intente nuevamente en un minuto.", 429, undefined);
}

function dbUnavailable() {
  return failure("DATABASE_UNAVAILABLE", "D1 no esta disponible.", 503, undefined);
}

const sourceComponentDefinitions: Record<string, Record<string, { sourceId: string; label: string; includedInRecordCount: boolean; variant?: string }>> = {
  camara: {
    asistencia: { sourceId: "camara", variant: "asistencia_camara", label: "Asistencia", includedInRecordCount: true },
    votaciones: { sourceId: "camara", variant: "votaciones_camara", label: "Votaciones", includedInRecordCount: true },
    autoridades: { sourceId: "camara", variant: "congreso_opendata", label: "Autoridades vigentes", includedInRecordCount: true },
    gastos: { sourceId: "gastos_camara", label: "Gastos operacionales", includedInRecordCount: false },
  },
  senado: {
    votaciones: { sourceId: "votaciones_senado", label: "Votaciones", includedInRecordCount: false },
    gastos: { sourceId: "gastos_senado", label: "Gastos operacionales", includedInRecordCount: false },
  },
};

function publicSourceComponents(sourceId: string, state: JsonRecord, lakePartitionsBySource: Map<string, JsonRecord[]>) {
  const definitions = sourceComponentDefinitions[sourceId];
  const rawComponents = state.components;
  if (!definitions || !rawComponents || typeof rawComponents !== "object" || Array.isArray(rawComponents)) return undefined;
  const components = rawComponents as JsonRecord;
  return Object.entries(definitions).map(([id, definition]) => {
    const publishedPartitions = lakePartitionsBySource.get(definition.sourceId) ?? [];
    const matchingPartitions = definition.variant
      ? publishedPartitions.filter((partition) => String(partition.variant ?? "") === definition.variant)
      : publishedPartitions;
    const publishedCount = matchingPartitions.length > 0
      ? matchingPartitions.reduce((total, partition) => total + Number(partition.recordCount ?? 0), 0)
      : null;
    const count = publishedCount ?? Number(components[id] ?? 0);
    return {
      id,
      sourceId: definition.sourceId,
      label: definition.label,
      recordCount: Number.isFinite(count) && count >= 0 ? count : 0,
      includedInRecordCount: definition.includedInRecordCount,
    };
  });
}

function publicD1ReadsEnabled(env: Env) {
  return env.ALLOW_PUBLIC_D1_READS === "1";
}

/**
 * The municipal catalogue uses entity ids for reconciliation, while the
 * public municipal module uses semantic commune slugs. Keep search results
 * on the user-facing module instead of opening the generic entity shell,
 * which has no municipal indicators attached to it.
 */
function municipalitySlug(name: string) {
  const commune = name
    .replace(/^\s*(?:i\.?\s+|ilustre\s+)?municipalidad\s+de\s+/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("es-CL")
    .replace(/[^a-z0-9\s-]/g, " ")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
  return commune || null;
}

function publicEntityPath(item: { id: unknown; kind: unknown; name: unknown }) {
  const id = String(item.id ?? "");
  const kind = String(item.kind ?? "");
  const name = String(item.name ?? "");
  if (kind === "municipality") {
    const slug = municipalitySlug(name);
    if (slug) return `/municipalidades/${slug}`;
  }
  return `/entidades/${id}`;
}

function recordsScopeRequired(requestUrl: URL) {
  return failure(
    "RECORD_SCOPE_REQUIRED",
    "Indique una fuente, tipo, entidad, texto o rango de fechas para consultar registros paginados.",
    400,
    {
      requiredAnyOf: ["source", "kind", "q", "query", "entity_id", "from", "to"],
      reason: "unbounded-record-scan-disabled",
    },
  );
}

function relationsScopeRequired() {
  return failure(
    "RELATION_SCOPE_REQUIRED",
    "Indique una entidad para consultar relaciones y cruces paginados.",
    400,
    {
      requiredAnyOf: ["entity_id", "from_id"],
      reason: "unbounded-relation-scan-disabled",
    },
  );
}

function hasRecordScope(requestUrl: URL) {
  return ["source", "kind", "q", "query", "entity_id", "from", "to"]
    .some((key) => Boolean(requestUrl.searchParams.get(key)?.trim()));
}

async function databaseSafe(query: Promise<Response>) {
  try {
    return await query;
  } catch {
    // Ningún error de un binding debe propagarse como 1101 al navegador. El
    // cliente recibe una respuesta uniforme y puede mostrar su estado de
    // reintento mientras la fuente alternativa o el siguiente reset están
    // disponibles.
    return dbUnavailable();
  }
}

export function cacheControlForStorage(value: string | null) {
  const directives = String(value ?? "")
    .split(",")
    .map((directive) => directive.trim())
    .filter(Boolean)
    .filter((directive) => !/^stale-(?:while-revalidate|if-error)\b/i.test(directive));
  return directives.length > 0 ? directives.join(", ") : "public, max-age=30, s-maxage=300";
}

async function cachedPublicGet(request: Request, producer: () => Promise<Response>) {
  // Las consultas públicas son inmutables por URL durante el ciclo de
  // publicación. Cachearlas en el edge evita repetir COUNT/SELECT costosos en
  // cada visita y protege el cupo gratuito de rows_read de D1. Si Cache API no
  // está disponible en un test o entorno local, se conserva el comportamiento
  // normal sin alterar el contrato.
  let cache: Cache;
  const marked = (response: Response, status: string) => {
    const copy = new Response(response.body, response);
    copy.headers.set("X-Cambiometro-Cache", status);
    return copy;
  };
  try {
    cache = (caches as CacheStorage & { default: Cache }).default;
  } catch {
    return marked(await producer(), "BYPASS");
  }
  // Cache API entries survive Worker deployments. Bump this key namespace when
  // the response contract changes so a rollout cannot keep serving metadata
  // generated by an older Worker until its TTL expires.
  const cacheKeyUrl = new URL(request.url);
  cacheKeyUrl.searchParams.set("__cm_cache_version", "2");
  const cacheKey = new Request(cacheKeyUrl, { method: "GET" });
  try {
    const cached = await cache.match(cacheKey);
    if (cached) return marked(cached, "HIT");
  } catch {
    return marked(await producer(), "BYPASS");
  }
  const response = await producer();
  if (response.ok) {
    try {
      const stored = response.clone();
      // Cache API does not support stale-while-revalidate/stale-if-error.
      // Preserve the endpoint's supported public TTL so expensive D1-backed
      // responses are not forced to expire after five minutes.
      stored.headers.set("Cache-Control", cacheControlForStorage(stored.headers.get("Cache-Control")));
      await cache.put(cacheKey, stored);
    } catch {
      return marked(response, "BYPASS");
    }
  }
  return marked(response, "MISS");
}

interface TransferApiPage {
  page: number;
  count: number;
  key: string;
}

interface TransferApiManifest {
  schemaVersion: number;
  dataset: string;
  generatedAt: string;
  totalRows: number;
  sourceRows?: number | null;
  duplicateExactRows?: number | null;
  duplicateConflictingRows?: number | null;
  excludedAfterCutoff?: number | null;
  pageSize: number;
  totalPages: number;
  pages: TransferApiPage[];
  searchIndex: { key: string; count: number };
  checksumSha256: string;
  expected?: { totalMontoClp?: number; totalReceptores?: number; totalEmisores?: number };
}

interface TransferSearchEntry {
  i: number;
  p: number;
  y: string | null;
  d: string | null;
  e: string | null;
  er?: string | null;
  r: string | null;
  rr?: string | null;
  t: string | null;
  m: number;
}

function isCompleteTransferManifest(value: TransferApiManifest | null): value is TransferApiManifest {
  if (!value || value.schemaVersion !== 1 || !value.dataset || !value.checksumSha256) return false;
  if (!Number.isInteger(value.totalRows) || value.totalRows < 1) return false;
  if (!Number.isInteger(value.pageSize) || value.pageSize < 1) return false;
  if (!Number.isInteger(value.totalPages) || value.totalPages < 1 || !Array.isArray(value.pages) || value.pages.length !== value.totalPages) return false;
  if (!value.pages.every((page, index) => page.page === index + 1 && page.count >= 0 && Boolean(page.key))) return false;
  return Boolean(value.searchIndex?.key && Number.isInteger(value.searchIndex.count) && value.searchIndex.count === value.totalRows);
}

interface CpltManifest {
  generatedAt: string;
  version: string;
  assets: Array<{ key: string }>;
  coverage?: Array<{ communeId: string; administrationId: string; status: string }>;
  searchIndex?: { key: string };
}

interface StaticSiteManifest {
  files: Array<{ path: string; key: string; sourceId?: string; period?: string; recordCount?: number }>;
}

interface ExpensePeriodIndex {
  schemaVersion: 1;
  dataset: "gastos-operacionales-por-periodo";
  generatedAt?: string;
  sources: Array<{
    sourceId: "gastos_camara" | "gastos_senado";
    periods: Array<{ period: string; path: string; recordCount: number }>;
  }>;
}

interface ExpenseSubset {
  schemaVersion: number;
  sourceId: "gastos_camara" | "gastos_senado";
  period?: string;
  generatedAt?: string;
  recordCount: number;
  checksumSha256?: string;
  records: Array<{
    id: string;
    diputado_id?: string;
    nombre?: string;
    fecha: string;
    periodo: string;
    item: string;
    monto_clp: number;
    url: string;
    fuente: string;
  }>;
}

interface OfficialsSearchIndex {
  schemaVersion: number;
  totalRows: number;
  pageSize: number;
  pages: Array<{ page: number; key: string; count: number }>;
  shards: Record<string, string | string[]>;
  filters?: Record<string, { key: string; count: number }>;
  publicationExclusions?: { key: string; count: number };
  quality?: OfficialsQualitySummary;
}

interface OfficialsQualitySummary {
  recordsWithIssues: number;
  correctedRows: number;
  observedRows: number;
  byIssue: Record<string, number>;
}

interface CompactOfficialRow {
  id: string;
  n?: string;
  c?: string;
  o?: string;
  ot?: string;
  t?: string;
  e?: string;
  b?: number;
  l?: number;
  lo?: number;
  h?: number;
  x?: number;
  g?: string;
  fi?: string;
  p?: string;
  u?: string;
  oid?: string;
  q?: string[];
}

interface Remuneration38BisRelease {
  mes?: string | null;
  checksum_sha256?: string | null;
  registros?: Array<{
    nombre?: string | null;
    organismo?: string | null;
    cargo?: string | null;
    bruto_mensual?: number | null;
  }>;
}

type CompactOfficialTokenEntry = [token: string, positions: number[]];

async function r2Json<T>(bucket: R2Bucket | undefined, key: string): Promise<T | null> {
  if (!bucket) return null;
  let object;
  try {
    object = await bucket.get(key);
  } catch {
    // R2 debe comportarse como una fuente degradable: un fallo temporal del
    // binding no puede convertirse en un 1101 de Cloudflare para el cliente.
    return null;
  }
  if (!object) return null;
  try {
    if (key.endsWith(".json.gz")) {
      const stream = new Blob([await object.arrayBuffer()]).stream()
        .pipeThrough(new DecompressionStream("gzip"));
      return await new Response(stream).json() as T;
    }
    return await object.json<T>();
  } catch {
    return null;
  }
}

async function transferManifest(env: Env) {
  const manifest = await r2Json<TransferApiManifest>(env.PUBLIC_DATA, "projections/transferencias-v1/manifest.json");
  return isCompleteTransferManifest(manifest) ? manifest : null;
}

async function health(env: Env) {
  const manifest = await transferManifest(env);
  const d1 = Boolean(env.DB);
  const transferDb = env.TRANSFERS_DB ?? env.DB;
  const transferD1 = Boolean(transferDb);
  const r2 = Boolean(manifest);
  const checkD1 = env.HEALTH_CHECK_D1 === "1";
  let d1CheckStatus: "not-requested" | "consistent" | "inconsistent" | "unavailable" = "not-requested";
  let d1TransferRows: number | null = null;
  let d1ReleaseChecksum: string | null = null;
  if (checkD1) {
    if (!transferD1 || !manifest) {
      d1CheckStatus = "unavailable";
    } else {
      try {
        // Never count the transfer table from a health probe. COUNT(*) scans the
        // full D1 projection and can consume the free rows_read quota every time
        // uptime smoke calls this endpoint. The release pointer is the cheap,
        // canonical consistency check; a physical-table audit is a separate
        // operator action, not a public health request.
        const release = await transferDb?.prepare("SELECT checksum_sha256,total_rows FROM transferencias_19862_release WHERE singleton = 1").first<{ checksum_sha256: string; total_rows: number }>();
        if (!release) {
          d1CheckStatus = "unavailable";
        } else {
          d1TransferRows = Number(release.total_rows);
          d1ReleaseChecksum = release.checksum_sha256;
          d1CheckStatus = d1TransferRows === manifest.totalRows && d1ReleaseChecksum === manifest.checksumSha256
            ? "consistent"
            : "inconsistent";
        }
      } catch {
        d1CheckStatus = "unavailable";
      }
    }
  }
  // The dedicated transfer projection is preferred when available. R2 remains
  // the canonical fallback so a partial refresh never takes the public API
  // offline. A disabled or unavailable optional check is unknown, not a proven
  // mismatch; callers can use d1CheckStatus to distinguish both cases.
  const d1Consistent = d1CheckStatus === "consistent" ? true : d1CheckStatus === "inconsistent" ? false : null;
  const ok = Boolean(r2);
  return json({
    data: {
    ok,
    service: "cambiometro-public-api",
    d1,
    r2,
    d1CheckStatus,
    d1TransferRows,
    d1Consistent,
    transferD1,
    d1ReleaseChecksum,
    // Public datasets are served from versioned R2 assets. D1 remains an
    // optional operator projection and is never implied by the presence of
    // the binding in production.
    publicDataBackend: "r2",
    publicD1Reads: publicD1ReadsEnabled(env),
    transferSource: d1Consistent && env.PREFER_TRANSFER_D1 === "1" ? "d1" : "r2",
    transferRows: manifest?.totalRows ?? 0,
    generatedAt: manifest?.generatedAt ?? null,
    },
    meta: {},
    links: {},
  }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}

function transferApiRow(row: JsonRecord) {
  return {
    id: row.id,
    fecha: row.fecha ?? null,
    period: row.period ?? row.periodo ?? null,
    title: row.title ?? row.materia ?? null,
    description: row.description ?? null,
    classification: row.classification ?? row.clasificacion ?? null,
    emitter_name: row.emitter_name ?? row.emisor_nombre ?? null,
    emitter_rut: row.emitter_rut ?? row.emisor_rut ?? null,
    receiver_name: row.receiver_name ?? row.receptor_nombre ?? null,
    receiver_rut: row.receiver_rut ?? row.receptor_rut ?? null,
    monto_clp: Number(row.monto_clp ?? 0),
    url: row.url ?? row.url_registro ?? null,
    municipality: row.municipality ?? row.comuna ?? null,
  };
}

async function listTransferenciasFromR2(requestUrl: URL, env: Env) {
  const manifest = await r2Json<TransferApiManifest>(env.PUBLIC_DATA, "projections/transferencias-v1/manifest.json");
  if (!isCompleteTransferManifest(manifest)) {
    return failure("DATASET_UNAVAILABLE", "El release completo de transferencias no está publicado.", 503);
  }
  const rawPage = Number(requestUrl.searchParams.get("page") ?? 1);
  const rawLimit = Number(requestUrl.searchParams.get("limit") ?? 10);
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 100)) : 10;
  const requestedPage = Number.isInteger(rawPage) ? Math.max(1, rawPage) : 1;
  const search = (requestUrl.searchParams.get("q") ?? requestUrl.searchParams.get("search") ?? "").trim().toLocaleLowerCase();
  const year = (requestUrl.searchParams.get("year") ?? "").trim();
  const emisor = (requestUrl.searchParams.get("emisor") ?? "").trim().toLocaleLowerCase();
  const sort = requestUrl.searchParams.get("sort") === "fecha" ? "fecha" : "monto";

  if (!search && (!year || year === "Todos") && (!emisor || emisor === "Todos") && sort === "monto") {
    const totalPages = Math.max(1, Math.ceil(manifest.totalRows / limit));
    const page = Math.min(requestedPage, totalPages);
    const startIndex = (page - 1) * limit;
    const endIndex = Math.min(startIndex + limit, manifest.totalRows);
    const firstPhysicalPage = Math.floor(startIndex / manifest.pageSize) + 1;
    const lastPhysicalPage = Math.floor((endIndex - 1) / manifest.pageSize) + 1;
    const physicalPages = await Promise.all(
      manifest.pages.slice(firstPhysicalPage - 1, lastPhysicalPage).map(async (pageInfo) => {
        const rows = await r2Json<JsonRecord[]>(env.PUBLIC_DATA, pageInfo.key);
        if (!rows) throw new Error(`R2_TRANSFER_PAGE_MISSING:${pageInfo.page}`);
        return rows;
      }),
    ).catch(() => null);
    if (!physicalPages) return failure("DATASET_UNAVAILABLE", "El chunk de transferencias no está disponible.", 503);
    const offsetInPhysicalRows = startIndex - (firstPhysicalPage - 1) * manifest.pageSize;
    const data = physicalPages.flat().slice(offsetInPhysicalRows, offsetInPhysicalRows + limit).map(transferApiRow);
    return json({
      data,
      total: manifest.totalRows,
      page,
      limit,
      totalPages,
      kpis: {
        total_monto_clp: manifest.expected?.totalMontoClp ?? 0,
        total_transfers: manifest.totalRows,
        total_receptores: manifest.expected?.totalReceptores ?? 0,
        total_emisores: manifest.expected?.totalEmisores ?? 0,
      },
      by_year: {},
      sourceStatus: "complete",
      checksumSha256: manifest.checksumSha256,
    }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
  }

  const index = await r2Json<TransferSearchEntry[]>(env.PUBLIC_DATA, manifest.searchIndex.key);
  if (!index) return failure("DATASET_UNAVAILABLE", "El índice de transferencias no está disponible.", 503);
  const selected = index.filter((entry) => {
    const haystack = [entry.e, entry.er, entry.r, entry.rr, entry.t, entry.y].filter(Boolean).join(" ").toLocaleLowerCase();
    return (!search || haystack.includes(search))
      && (!year || year === "Todos" || entry.y === year)
      && (!emisor || emisor === "Todos" || String(entry.e ?? "").toLocaleLowerCase() === emisor);
  });
  selected.sort((left, right) => sort === "fecha"
    ? String(right.d ?? "").localeCompare(String(left.d ?? "")) || right.m - left.m
    : right.m - left.m || String(right.d ?? "").localeCompare(String(left.d ?? "")));
  const total = selected.length;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / limit)));
  const selectedPage = selected.slice((page - 1) * limit, page * limit);
  const pageNumbers = [...new Set(selectedPage.map((entry) => entry.p))];
  const chunks = await Promise.all(pageNumbers.map(async (pageNumber) => {
    const pageInfo = manifest.pages[pageNumber - 1];
    const rows = await r2Json<JsonRecord[]>(env.PUBLIC_DATA, pageInfo.key);
    if (!rows) throw new Error(`R2_TRANSFER_PAGE_MISSING:${pageNumber}`);
    return [pageNumber, rows] as const;
  }));
  const rowsByIndex = new Map<number, JsonRecord>();
  for (const [pageNumber, rows] of chunks) rows.forEach((row, rowIndex) => rowsByIndex.set((pageNumber - 1) * manifest.pageSize + rowIndex, row));
  return json({
    data: selectedPage.map((entry) => rowsByIndex.get(entry.i)).filter((row): row is JsonRecord => Boolean(row)).map(transferApiRow),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    kpis: {
      total_monto_clp: manifest.expected?.totalMontoClp ?? 0,
      total_transfers: manifest.totalRows,
      total_receptores: manifest.expected?.totalReceptores ?? 0,
      total_emisores: manifest.expected?.totalEmisores ?? 0,
    },
    by_year: {},
    sourceStatus: "complete",
    checksumSha256: manifest.checksumSha256,
  }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
}

function normalized(value: unknown) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-CL").trim();
}

const OFFICIAL_SEARCH_STOPWORDS = new Set(["a", "al", "con", "de", "del", "el", "en", "la", "las", "los", "por", "sin", "y"]);

function politicoSlug(value: unknown) {
  return normalized(value).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function compactNormalized(value: unknown) {
  return normalized(value).replace(/[^a-z0-9]/g, "");
}

function canonicalContract(value: unknown) {
  return compactNormalized(value).replace("codigodeltrabajo", "codigotrabajo");
}

function canonicalOrgType(value: unknown) {
  return compactNormalized(value).replace("gobiernoregional", "gore");
}

function isPublicCpltPeriod(period: unknown, generatedAt: unknown) {
  const value = String(period ?? "").trim();
  if (!value || value === "Todos") return true;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const releasePeriod = String(generatedAt ?? "").slice(0, 7);
  return year >= 2024 && year <= 2100
    && /^\d{4}-(0[1-9]|1[0-2])$/.test(releasePeriod)
    && value <= releasePeriod;
}

function officialSalary(row: JsonRecord) {
  const value = Number(row.remuneracion_bruta_mensual ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function officialsResponse(rows: JsonRecord[], requestUrl: URL, generatedAt: string, sourceStatus: string, coverage: string) {
  const normalizedRows = rows.map((row) => normalizeFuncionarioRecord(row));
  const query = normalized(requestUrl.searchParams.get("query"));
  const contract = requestUrl.searchParams.get("contrato") ?? "Todos";
  const estamento = normalized(requestUrl.searchParams.get("estamento") ?? "Todos");
  const sortBy = requestUrl.searchParams.get("sortBy") ?? "sueldo_desc";
  const includeZero = requestUrl.searchParams.get("include_zero") !== "false";
  const onlyAnomalies = requestUrl.searchParams.get("anomalias") === "true";
  const soloHorasExtras = requestUrl.searchParams.get("horas_extras") === "true" || requestUrl.searchParams.get("soloHorasExtras") === "true";
  const minSalary = requestUrl.searchParams.get("min_sueldo") ? Number(requestUrl.searchParams.get("min_sueldo")) : undefined;
  const maxSalary = requestUrl.searchParams.get("max_sueldo") ? Number(requestUrl.searchParams.get("max_sueldo")) : undefined;
  const period = requestUrl.searchParams.get("periodo") ?? requestUrl.searchParams.get("fuente_periodo") ?? "Todos";
  const type = normalized(requestUrl.searchParams.get("tipo") ?? "Todos");
  const position = normalized(requestUrl.searchParams.get("cargo") ?? "Todos");
  const requestedQuality = requestUrl.searchParams.get("calidad") ?? "Todos";
  const qualityFilter: FuncionarioQualityFilter = requestedQuality === "corregidos" || requestedQuality === "observados" ? requestedQuality : "Todos";
  const allRecords = period !== "Todos" ? normalizedRows.filter((row) => String(row.fuente_periodo ?? row.periodo ?? "") === period) : normalizedRows;
  const withoutPayment = allRecords.filter((row) => officialSalary(row) <= 0);
  const microAmount = allRecords.filter((row) => officialSalary(row) > 0 && officialSalary(row) < 50_000);
  const completeSalary = allRecords.filter((row) => officialSalary(row) >= 50_000);
  let filtered = includeZero ? [...allRecords] : onlyAnomalies ? [...microAmount] : allRecords.filter((row) => officialSalary(row) > 0);
  if (qualityFilter !== "Todos") filtered = allRecords.filter((row) => matchesFuncionarioQuality(row, qualityFilter));
  if (query) filtered = filtered.filter((row) => normalized(`${row.nombre_completo ?? ""} ${row.cargo ?? ""} ${row.organo_nombre ?? ""} ${row.formacion ?? ""}`).includes(query));
  if (type && type !== "todos") filtered = filtered.filter((row) => canonicalOrgType(row.organo_tipo).includes(canonicalOrgType(type)));
  if (position && position !== "todos") {
    filtered = filtered.filter((row) => position === "alcalde"
      ? /^(alcalde|alcaldesa)(\s|$)/.test(normalized(row.cargo))
      : normalized(row.cargo).includes(position));
  }
  if (contract !== "Todos") {
    const contractKey = canonicalContract(contract);
    filtered = filtered.filter((row) => canonicalContract(row.tipo_contrato).includes(contractKey));
  }
  if (estamento && estamento !== "todos") filtered = filtered.filter((row) => normalized(row.estamento).includes(estamento));
  if (soloHorasExtras) filtered = filtered.filter((row) => Number(row.horas_extras_mes_anterior ?? 0) > 0);
  if (Number.isFinite(minSalary)) filtered = filtered.filter((row) => officialSalary(row) >= Number(minSalary));
  if (Number.isFinite(maxSalary)) filtered = filtered.filter((row) => officialSalary(row) <= Number(maxSalary));
  filtered.sort((left, right) => {
    if (sortBy === "sueldo_asc") return officialSalary(left) - officialSalary(right);
    if (sortBy === "horas_extras_desc") return Number(right.horas_extras_mes_anterior ?? 0) - Number(left.horas_extras_mes_anterior ?? 0);
    if (sortBy === "nombre_asc") return String(left.nombre_completo ?? "").localeCompare(String(right.nombre_completo ?? ""), "es-CL");
    if (sortBy === "nombre_desc") return String(right.nombre_completo ?? "").localeCompare(String(left.nombre_completo ?? ""), "es-CL");
    return officialSalary(right) - officialSalary(left);
  });
  const pageValue = Number(requestUrl.searchParams.get("page") ?? 1);
  const limitValue = Number(requestUrl.searchParams.get("limit") ?? 20);
  const page = Number.isInteger(pageValue) ? Math.max(1, Math.min(pageValue, 100_000)) : 1;
  const limit = Number.isInteger(limitValue) ? Math.max(1, Math.min(limitValue, 100)) : 20;
  const amounts = summarizePayrollAmounts(filtered.map(row => ({ remuneracion_bruta_mensual: row.remuneracion_bruta_mensual })));
  const total = filtered.length;
  const data = filtered.slice((page - 1) * limit, page * limit);
  const qualityCounts = allRecords.reduce<Record<string, number>>((counts, row) => {
    for (const issue of row.calidad_datos.incidencias) counts[issue] = (counts[issue] ?? 0) + 1;
    return counts;
  }, {});
  const qualityRows = allRecords.filter((row) => row.calidad_datos.incidencias.length > 0).length;
  return json({
    data,
    meta: {
      total,
      totalHeadcount: allRecords.length,
      sinPagoCount: withoutPayment.length,
      microMontoCount: microAmount.length,
      sueldoCompletoCount: null,
      countUnit: "records",
      completeMonthlyPayroll: false,
      amountCounts: amounts.amountCounts,
      observadosCount: withoutPayment.length + microAmount.length,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      limit,
      updatedAt: generatedAt,
      communeId: coverage,
      sourceStatus,
      calidad: qualityFilter,
      calidadDatos: {
        alcance: "nomina_consultada",
        registrosConIncidencias: qualityRows,
        porIncidencia: qualityCounts,
        metodologia: "Se corrigen sólo espacios y prefijos aislados inequívocos para lectura. Se conserva el valor original y no se infieren nombres ni remuneraciones.",
      },
      stats: {
        scope: "filtered_records",
        rows: filtered.length,
        totalMuni: allRecords.length,
        totalValidos: amounts.informedCount,
        promedioSueldo: amounts.meanAmount,
        conHorasExtras: completeSalary.filter((row) => Number(row.horas_extras_mes_anterior ?? 0) > 0).length,
        observadosCount: withoutPayment.length + microAmount.length,
        sinPagoCount: withoutPayment.length,
        microMontoCount: microAmount.length,
      },
    },
    links: { self: requestUrl.toString() },
  }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
}

function compactOfficialRow(row: CompactOfficialRow): JsonRecord {
  return {
    id: row.id,
    nombre_completo: row.n ?? "",
    cargo: row.c ?? "",
    organo_nombre: row.o ?? row.oid ?? "",
    organo_id: row.oid ?? "",
    organo_tipo: row.ot ?? "",
    tipo_contrato: row.t ?? "",
    estamento: row.e ?? "",
    remuneracion_bruta_mensual: row.b == null ? null : Number(row.b),
    remuneracion_liquida_mensual: row.l == null ? null : Number(row.l),
    remuneracion_liquida_mensual_original: row.lo == null ? undefined : Number(row.lo),
    horas_extras_mes_anterior: Number(row.h ?? 0),
    monto_horas_extras_clp: Number(row.x ?? 0),
    grado_eus: row.g ?? null,
    fecha_ingreso: row.fi ?? null,
    fuente_periodo: row.p ?? null,
    periodo: row.p ?? null,
    url: row.u ?? null,
    calidad_datos: {
      estado: row.q?.length ? "normalizado" : "original",
      incidencias: row.q ?? [],
      detalle: "La clasificación conserva las incidencias de calidad registradas por la fuente y el ETL.",
    },
  };
}

function compactOfficialRows(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map((row) => compactOfficialRow(row as CompactOfficialRow));
}

function officialFilterKeys(requestUrl: URL, datasetRoot = "funcionarios-v1", availableFilters?: Record<string, unknown>) {
  const keys: string[] = [];
  const values = [
    ["contrato", requestUrl.searchParams.get("contrato") ?? "Todos"],
    ["estamento", requestUrl.searchParams.get("estamento") ?? "Todos"],
    ["tipo", requestUrl.searchParams.get("tipo") ?? "Todos"],
    ["cargo", requestUrl.searchParams.get("cargo") ?? "Todos"],
    ["periodo", requestUrl.searchParams.get("periodo") ?? requestUrl.searchParams.get("fuente_periodo") ?? "Todos"],
    ["calidad", requestUrl.searchParams.get("calidad") ?? "Todos"],
  ];
  for (const [name, value] of values) {
    const normalizedValue = name === "contrato" ? canonicalContract(value) : normalized(value);
    if (normalizedValue && normalizedValue !== "todos") keys.push(`${name}:${normalizedValue}`);
  }
  if (requestUrl.searchParams.get("horas_extras") === "true" || requestUrl.searchParams.get("soloHorasExtras") === "true") {
    keys.push("horas_extras:true");
  }
  // Defensa de lectura mientras exista un release central anterior que pudo
  // contener filas municipales. El publicador también aplica esta frontera,
  // pero el Worker debe respetarla aun antes de sustituir ese release.
  if (datasetRoot === "funcionarios-central-v1"
    && availableFilters?.["tipo:servicio"]
    && !keys.includes("tipo:servicio")) {
    keys.push("tipo:servicio");
  }
  return keys;
}

async function officialsAtPositions(index: OfficialsSearchIndex, positions: number[], env: Env) {
  if (positions.length === 0) return [];
  const physicalPages = [...new Set(positions.map((position) => Math.floor(position / index.pageSize) + 1))];
  const loaded = await Promise.all(physicalPages.map(async (pageNumber) => {
    const page = index.pages.find((item) => item.page === pageNumber);
    if (!page) return null;
    const rows = await r2Json<CompactOfficialRow[]>(env.PUBLIC_DATA, page.key);
    return rows ? [pageNumber, rows] as const : null;
  }));
  if (loaded.some((entry) => entry === null)) return null;
  const byPage = new Map(loaded.filter((entry): entry is readonly [number, CompactOfficialRow[]] => entry !== null));
  return compactOfficialRows(positions.map((position) => byPage.get(Math.floor(position / index.pageSize) + 1)?.[position % index.pageSize]).filter(Boolean));
}

async function listFuncionariosFromD1(requestUrl: URL, env: Env): Promise<Response | null> {
  if (!env.DB || !publicD1ReadsEnabled(env)) return null;
  const limit = limitFrom(requestUrl);
  const pageRaw = Number(requestUrl.searchParams.get("page") ?? 1);
  const page = Number.isInteger(pageRaw) ? Math.max(1, Math.min(pageRaw, 100_000)) : 1;
  const offset = (page - 1) * limit;
  const query = normalized(requestUrl.searchParams.get("query") ?? requestUrl.searchParams.get("q"));
  const organism = requestUrl.searchParams.get("muni") ?? requestUrl.searchParams.get("organismo") ?? "Todos";
  const contract = requestUrl.searchParams.get("contrato") ?? "Todos";
  const estamento = requestUrl.searchParams.get("estamento") ?? "Todos";
  const type = requestUrl.searchParams.get("tipo") ?? "Todos";
  const position = normalized(requestUrl.searchParams.get("cargo") ?? "Todos");
  const clauses: string[] = [];
  const bindings: (string | number)[] = [];
  if (organism !== "Todos") { clauses.push("organo_id = ?"); bindings.push(organism); }
  if (query) { const pattern = `%${query.replace(/[%_]/g, "")}%`; clauses.push("(nombre_completo LIKE ? COLLATE NOCASE OR cargo LIKE ? COLLATE NOCASE OR organo_id LIKE ? COLLATE NOCASE)"); bindings.push(pattern, pattern, pattern); }
  if (contract !== "Todos") { clauses.push("tipo_contrato = ?"); bindings.push(contract); }
  if (estamento !== "Todos") { clauses.push("estamento LIKE ? COLLATE NOCASE"); bindings.push(`%${estamento.replace(/[%_]/g, "")}%`); }
  if (type !== "Todos") { clauses.push("organo_tipo LIKE ? COLLATE NOCASE"); bindings.push(`%${type.replace(/[%_]/g, "")}%`); }
  if (position && position !== "todos") {
    if (position === "alcalde") clauses.push("(LOWER(cargo) = 'alcalde' OR LOWER(cargo) = 'alcaldesa' OR LOWER(cargo) LIKE 'alcalde %' OR LOWER(cargo) LIKE 'alcaldesa %')");
    else { clauses.push("cargo LIKE ? COLLATE NOCASE"); bindings.push(`%${position.replace(/[%_]/g, "")}%`); }
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const order = requestUrl.searchParams.get("sortBy") === "nombre_asc" ? "nombre_completo ASC, id ASC" : requestUrl.searchParams.get("sortBy") === "nombre_desc" ? "nombre_completo DESC, id DESC" : "remuneracion_bruta_mensual DESC, id ASC";
  try {
    const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM funcionarios_publicos ${where}`).bind(...bindings).first<{ total: number }>();
    const rows = await env.DB.prepare(`SELECT id, nombre_completo, cargo, organo_id, organo_tipo, estamento, tipo_contrato, remuneracion_bruta_mensual, fecha_ingreso FROM funcionarios_publicos ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<JsonRecord>();
    const total = Number(totalRow?.total ?? 0);
    // Una tabla histórica puede existir en D1 pero estar vacía mientras el
    // release completo vive en R2. En ese caso dejamos que continúe el
    // fallback de R2 en lugar de presentar un directorio falsamente vacío.
    if (total === 0) return null;
    const data = (rows.results ?? []).map((row) => normalizeFuncionarioRecord({
      ...row,
      organo_nombre: row.organo_id,
      remuneracion_liquida_mensual: null,
      horas_extras_mes_anterior: 0,
      monto_horas_extras_clp: 0,
      fuente: "Transparencia Activa CPLT",
    }));
    return json({ data, meta: { total, totalHeadcount: total, page, totalPages: Math.max(1, Math.ceil(total / limit)), limit, updatedAt: null, sourceStatus: "d1", stats: { totalMuni: total, totalValidos: data.filter((row) => officialSalary(row) >= 50_000).length, promedioSueldo: 0, conHorasExtras: 0, observadosCount: 0, sinPagoCount: 0, microMontoCount: 0 } }, links: { self: requestUrl.toString() } });
  } catch {
    // Cualquier fallo del binding D1 (incluido el 1101 que Cloudflare emite
    // al agotar rows_read) debe activar la fuente canónica paginada en R2.
    // El mensaje del binding no es estable entre ejecuciones, por lo que no
    // se puede depender de reconocer una cadena concreta.
    return null;
  }
}

async function listFuncionariosFromR2(requestUrl: URL, env: Env, datasetRoot = "funcionarios-v1") {
  const organism = requestUrl.searchParams.get("muni") ?? requestUrl.searchParams.get("organismo") ?? "Todos";
  const projectionRoot = `projections/${datasetRoot}`;
  const manifest = await r2Json<CpltManifest>(env.PUBLIC_DATA, `${projectionRoot}/manifest.json`);
  if (!manifest?.version || !Array.isArray(manifest.assets)) return failure("DATASET_UNAVAILABLE", "La nómina oficial no está publicada.", 503);

  const requestedPeriod = requestUrl.searchParams.get("periodo") ?? requestUrl.searchParams.get("fuente_periodo");
  if (requestedPeriod && !isPublicCpltPeriod(requestedPeriod, manifest.generatedAt)) {
    return officialsResponse(
      [],
      requestUrl,
      manifest.generatedAt,
      datasetRoot === "funcionarios-v1" ? "r2-search" : "r2-search-central",
      organism,
    );
  }

  const indexKey = manifest.searchIndex?.key ?? `${projectionRoot}/versions/${manifest.version}/search_index.json`;
  const index = await r2Json<OfficialsSearchIndex | CompactOfficialRow[]>(env.PUBLIC_DATA, indexKey);
  const organismFilter = `organismo:${normalized(organism)}`;
  const indexedOrganism = organism && organism !== "Todos" && !Array.isArray(index) && index?.filters?.[organismFilter];
  if (!organism || organism === "Todos" || indexedOrganism) {
    if (Array.isArray(index)) {
      return officialsResponse(compactOfficialRows(index), requestUrl, manifest.generatedAt, "r2-search-legacy", "Todos");
    }
    if (!index?.pages?.length || !Number.isInteger(index.totalRows)) return failure("DATASET_UNAVAILABLE", "La búsqueda nacional no está publicada temporalmente.", 503);
    const query = normalized(requestUrl.searchParams.get("query") ?? requestUrl.searchParams.get("q"));
    const requestedPage = Number(requestUrl.searchParams.get("page") ?? 1);
    const requestedLimit = Number(requestUrl.searchParams.get("limit") ?? 20);
    const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 20;
    const filterKeys = officialFilterKeys(requestUrl, datasetRoot, index.filters);
    if (indexedOrganism) filterKeys.push(organismFilter);
    const centralService = index.filters?.["tipo:servicio"];
    const centralMunicipal = index.filters?.["tipo:municipalidad"];
    // The production legacy release contains only these two disjoint types.
    // Use its verified small complement, not a 2-million-position filter.
    const centralExclusion = datasetRoot === "funcionarios-central-v1"
      && centralService && centralMunicipal
      && centralService.count + centralMunicipal.count === index.totalRows
      && centralMunicipal.count < centralService.count ? centralMunicipal : null;
    let excludedPositions: number[] = [];
    if (centralExclusion) {
      const values = await r2Json<number[]>(env.PUBLIC_DATA, centralExclusion.key);
      if (!Array.isArray(values) || values.length !== centralExclusion.count) {
        return failure("DATASET_UNAVAILABLE", "El alcance de la nómina central no está disponible.", 503);
      }
      excludedPositions = values;
      const serviceFilter = filterKeys.indexOf("tipo:servicio");
      if (serviceFilter >= 0) filterKeys.splice(serviceFilter, 1);
    }
    if (index.publicationExclusions) {
      const values = await r2Json<number[]>(env.PUBLIC_DATA, index.publicationExclusions.key);
      if (!Array.isArray(values) || values.length !== index.publicationExclusions.count
        || values.some((value, offset) => !Number.isSafeInteger(value) || value < 0 || value >= index.totalRows || (offset > 0 && values[offset - 1] >= value))) {
        return failure("DATASET_UNAVAILABLE", "La nómina consultable no está disponible temporalmente.", 503);
      }
      excludedPositions = [...new Set([...excludedPositions, ...values])].sort((left, right) => left - right);
    }
    const scopeHeadcount = excludedPositions.length ? index.totalRows - excludedPositions.length : datasetRoot === "funcionarios-central-v1"
      ? Number(index.filters?.["tipo:servicio"]?.count ?? index.totalRows)
      : index.totalRows;
    let resultTotal = index.totalRows;
    let totalPages = Math.max(1, Math.ceil(resultTotal / limit));
    let page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, totalPages)) : 1;
    let rows: JsonRecord[] = [];
    if (query) {
      const queryTokens = [...new Set(query.split(/\s+/)
        .map((value) => value.replace(/[^a-z0-9]/gi, ""))
        .filter((value) => value.length >= 2 && !OFFICIAL_SEARCH_STOPWORDS.has(value)))];
      if (queryTokens.length === 0) return failure("INVALID_QUERY", "Ingresa un nombre, cargo u organismo más específico.", 400);
      const tokenPositionLists = await Promise.all(queryTokens.map(async (token) => {
        const prefix = token.slice(0, 2);
        const shardValue = index.shards?.[prefix];
        const shardKeys = Array.isArray(shardValue) ? shardValue : shardValue ? [shardValue] : [];
        const shardParts = await Promise.all(shardKeys.map((key) => r2Json<CompactOfficialTokenEntry[]>(env.PUBLIC_DATA, key)));
        if (shardParts.some((entries) => !Array.isArray(entries))) return null;
        const matches = shardParts
          .flatMap((entries) => entries ?? [])
          .filter((entry) => Array.isArray(entry) && typeof entry[0] === "string" && entry[0].startsWith(token) && Array.isArray(entry[1]));
        if (matches.length === 1) return matches[0][1];
        return [...new Set(matches
          .flatMap((entry) => entry[1])
          .filter(Number.isInteger))].sort((left, right) => left - right);
      }));
      if (queryTokens.length === 0 || tokenPositionLists.some((positions) => positions === null)) {
        return failure("DATASET_UNAVAILABLE", "Un índice nacional de búsqueda no está disponible.", 503);
      }
      let positions = intersectSortedPositions(tokenPositionLists as number[][]);
      if (excludedPositions.length) positions = subtractSortedPositions(positions, excludedPositions);
      if (filterKeys.length > 0) {
        const filterDescriptors = filterKeys.map((key) => index.filters?.[key]);
        if (filterDescriptors.some((descriptor) => !descriptor)) {
          return failure("DATASET_UNAVAILABLE", "Los índices nacionales de filtros aún no están publicados.", 503, { filters: filterKeys });
        }
        const filterPositions = await Promise.all(filterDescriptors.map((descriptor) => r2Json<number[]>(env.PUBLIC_DATA, descriptor!.key)));
        if (filterPositions.some((values) => !Array.isArray(values))) {
          return failure("DATASET_UNAVAILABLE", "Un índice nacional de filtros no está disponible.", 503, { filters: filterKeys });
        }
        positions = intersectSortedPositions([positions, ...(filterPositions as number[][])]);
      }
      resultTotal = positions.length;
      totalPages = Math.max(1, Math.ceil(resultTotal / limit));
      page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, totalPages)) : 1;
      const selectedRows = await officialsAtPositions(index, positions.slice((page - 1) * limit, page * limit), env);
      if (selectedRows === null) return failure("DATASET_UNAVAILABLE", "Una página del directorio nacional no está disponible.", 503);
      rows = selectedRows;
    } else if (filterKeys.length > 0) {
      const filterDescriptors = filterKeys.map((key) => index.filters?.[key]);
      if (filterDescriptors.some((descriptor) => !descriptor)) {
        return failure("DATASET_UNAVAILABLE", "Los índices nacionales de filtros aún no están publicados.", 503, { filters: filterKeys });
      }
      const positionLists = await Promise.all(filterDescriptors.map((descriptor) => r2Json<number[]>(env.PUBLIC_DATA, descriptor!.key)));
      if (positionLists.some((positions) => !Array.isArray(positions))) {
        return failure("DATASET_UNAVAILABLE", "Un índice nacional de filtros no está disponible.", 503, { filters: filterKeys });
      }
      let positions = intersectSortedPositions(positionLists as number[][]);
      if (excludedPositions.length) positions = subtractSortedPositions(positions, excludedPositions);
      resultTotal = positions.length;
      totalPages = Math.max(1, Math.ceil(resultTotal / limit));
      page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, totalPages)) : 1;
      const selected = positions.slice((page - 1) * limit, page * limit);
      const selectedRows = await officialsAtPositions(index, selected, env);
      if (selectedRows === null) return failure("DATASET_UNAVAILABLE", "Una página del directorio nacional no está disponible.", 503);
      rows = selectedRows;
    } else if (excludedPositions.length) {
      resultTotal = scopeHeadcount;
      totalPages = Math.max(1, Math.ceil(resultTotal / limit));
      page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, totalPages)) : 1;
      const selected = positionsWithoutExcluded(index.totalRows, excludedPositions, (page - 1) * limit, limit);
      const selectedRows = await officialsAtPositions(index, selected, env);
      if (selectedRows === null) return failure("DATASET_UNAVAILABLE", "Una página de la nómina central no está disponible.", 503);
      rows = selectedRows;
    } else {
      // Las páginas físicas de R2 contienen hasta 10.000 filas, mientras que
      // la API expone páginas pequeñas. Traducimos el offset público al rango
      // físico correspondiente para no saltar miles de registros entre una
      // página y la siguiente.
      const start = (page - 1) * limit;
      const end = Math.min(start + limit, index.totalRows);
      const firstPhysicalPage = Math.floor(start / index.pageSize) + 1;
      const lastPhysicalPage = Math.floor(Math.max(start, end - 1) / index.pageSize) + 1;
      const physicalPages = index.pages.filter((item) => item.page >= firstPhysicalPage && item.page <= lastPhysicalPage);
      const physicalRows = await Promise.all(physicalPages.map((item) => r2Json<CompactOfficialRow[]>(env.PUBLIC_DATA, item.key)));
      if (physicalRows.some((value) => !Array.isArray(value))) {
        return failure("DATASET_UNAVAILABLE", "Una página del directorio no está disponible temporalmente.", 503);
      }
      const baseOffset = (firstPhysicalPage - 1) * index.pageSize;
      rows = compactOfficialRows(physicalRows.flatMap((value) => value ?? [])).slice(start - baseOffset, end - baseOffset);
    }
    const responseUrl = new URL(requestUrl);
    responseUrl.searchParams.set("page", "1");
    if (query) {
      responseUrl.searchParams.delete("query");
      responseUrl.searchParams.delete("q");
    } else {
      responseUrl.searchParams.set("sortBy", "nombre_asc");
    }
    const response = officialsResponse(rows, responseUrl, manifest.generatedAt, datasetRoot === "funcionarios-v1" ? "r2-search" : "r2-search-central", indexedOrganism ? organism : "Todos");
    if (!query) {
      const payload = await response.json() as JsonRecord;
      const meta = (payload.meta as JsonRecord) ?? {};
      meta.total = resultTotal;
      meta.stats = { ...(meta.stats as JsonRecord), scope: "page", rows: rows.length };
      meta.amountCountScope = "page";
      meta.totalHeadcount = scopeHeadcount;
      meta.page = page;
      meta.totalPages = totalPages;
      meta.limit = limit;
      if (index.quality) {
        meta.calidadDatos = {
          ...(meta.calidadDatos as JsonRecord ?? {}),
          alcance: "universo_publicado",
          registrosConIncidencias: index.quality.recordsWithIssues,
          porIncidencia: index.quality.byIssue,
        };
      }
      payload.meta = meta;
      return json(payload, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
    }
    const payload = await response.json() as JsonRecord;
    const meta = (payload.meta as JsonRecord) ?? {};
    meta.total = resultTotal;
    meta.stats = { ...(meta.stats as JsonRecord), scope: "page", rows: rows.length };
    meta.amountCountScope = "page";
    meta.totalHeadcount = scopeHeadcount;
    meta.page = page;
    meta.totalPages = totalPages;
    meta.limit = limit;
    if (index.quality) {
      meta.calidadDatos = {
        ...(meta.calidadDatos as JsonRecord ?? {}),
        alcance: "universo_publicado",
        registrosConIncidencias: index.quality.recordsWithIssues,
        porIncidencia: index.quality.byIssue,
      };
    }
    payload.meta = meta;
    return json(payload, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
  }
  const projectionKey = `${projectionRoot}/versions/${manifest.version}/${organism}.json`;
  const key = manifest.assets.find((asset) => asset.key === projectionKey || asset.key === `${projectionKey}.gz`)?.key;
  if (!key) return failure("DATASET_UNAVAILABLE", "No existe una nómina publicada para este organismo.", 404, { organism });
  const rows = await r2Json<JsonRecord[]>(env.PUBLIC_DATA, key);
  if (!rows) return failure("DATASET_UNAVAILABLE", "La nómina oficial no está disponible temporalmente.", 503);
  return officialsResponse(rows, requestUrl, manifest.generatedAt, datasetRoot === "funcionarios-v1" ? "r2" : "r2-central", organism);
}

async function listAllFuncionariosFromR2(requestUrl: URL, env: Env) {
  const requestedLimit = Number(requestUrl.searchParams.get("limit") ?? 20);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 20;
  const requestedPageRaw = Number(requestUrl.searchParams.get("page") ?? 1);
  const requestedPage = Number.isInteger(requestedPageRaw) ? Math.max(1, requestedPageRaw) : 1;
  const headUrl = new URL(requestUrl);
  headUrl.searchParams.set("page", "1");
  headUrl.searchParams.set("limit", "1");
  const initialUrl = requestedPage === 1 ? requestUrl : headUrl;
  // Las dos nóminas tienen índices grandes. Consultarlas secuencialmente
  // evita duplicar la descompresión y las lecturas R2 dentro del Worker. El
  // encabezado de cada fuente permite paginar el universo combinado sin
  // devolver varias veces el límite solicitado ni perder filas entre páginas.
  const sourceResponses = [
    { name: "municipal", root: "funcionarios-v1", response: await listFuncionariosFromR2(initialUrl, env, "funcionarios-v1") },
    { name: "central", root: "funcionarios-central-v1", response: await listFuncionariosFromR2(initialUrl, env, "funcionarios-central-v1") },
  ];
  const usable = sourceResponses.filter(({ response }) => response.status < 500);
  if (usable.length === 0) return sourceResponses[0].response;

  const payloads = await Promise.all(usable.map(async ({ response }) => await response.clone().json() as JsonRecord));
  const sourceTotals = new Map(usable.map(({ name }, index) => [name, Number((payloads[index].meta as JsonRecord | undefined)?.total ?? 0)]));
  const total = [...sourceTotals.values()].reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * limit;
  const end = Math.min(start + limit, total);
  const rows: JsonRecord[] = [];

  async function appendSourceSegment(source: { name: string; root: string }, sourceStart: number, sourceEnd: number) {
    if (sourceStart >= sourceEnd) return;
    for (let cursor = sourceStart; cursor < sourceEnd;) {
      const sourceUrl = new URL(requestUrl);
      sourceUrl.searchParams.set("page", String(Math.floor(cursor / limit) + 1));
      sourceUrl.searchParams.set("limit", String(limit));
      const response = await listFuncionariosFromR2(sourceUrl, env, source.root);
      if (response.status >= 500) return;
      const payload = await response.json() as JsonRecord;
      const sourceRows = Array.isArray(payload.data) ? payload.data as JsonRecord[] : [];
      const localOffset = cursor % limit;
      const count = Math.min(sourceEnd - cursor, limit - localOffset);
      rows.push(...sourceRows.slice(localOffset, localOffset + count).map((row) => ({ ...row, sourceScope: source.name })));
      cursor += count;
    }
  }

  // El contrato combinado es determinista: primero municipal y luego central.
  // Así cada registro pertenece exactamente a una página y no se descarta la
  // mitad de una fuente al mezclar dos páginas independientes.
  const municipalTotal = sourceTotals.get("municipal") ?? 0;
  const municipalSource = usable.find((source) => source.name === "municipal");
  const centralSource = usable.find((source) => source.name === "central");
  if (requestedPage === 1) {
    // La primera consulta ya trae la página solicitada de cada proyección.
    // Reutilizarla evita repetir manifiesto, índice, shard y página física,
    // que era la principal fuente de latencia/CPU en `scope=all`.
    const appendInitialRows = (sourceName: string, payload: JsonRecord, count: number) => {
      if (count <= 0) return;
      const sourceRows = Array.isArray(payload.data) ? payload.data as JsonRecord[] : [];
      rows.push(...sourceRows.slice(0, count).map((row) => ({ ...row, sourceScope: sourceName })));
    };
    const municipalPayload = usable.find(({ name }) => name === "municipal");
    const centralPayload = usable.find(({ name }) => name === "central");
    const municipalData = municipalPayload ? payloads[usable.indexOf(municipalPayload)] : null;
    const centralData = centralPayload ? payloads[usable.indexOf(centralPayload)] : null;
    appendInitialRows("municipal", municipalData ?? {}, Math.min(limit, municipalTotal));
    appendInitialRows("central", centralData ?? {}, Math.max(0, limit - rows.length));
  } else {
    if (municipalSource) {
      const municipalStart = Math.min(start, municipalTotal);
      const municipalEnd = Math.min(end, municipalTotal);
      await appendSourceSegment(municipalSource, municipalStart, municipalEnd);
    }
    if (centralSource) {
      const centralStart = Math.max(0, start - municipalTotal);
      const centralEnd = Math.max(0, end - municipalTotal);
      await appendSourceSegment(centralSource, centralStart, centralEnd);
    }
  }

  const unique = new Map<string, JsonRecord>();
  for (const row of rows) {
    const id = String(row.id ?? "");
    if (id && !unique.has(id)) unique.set(id, row);
  }
  const combinedRows = [...unique.values()];
  const combinedQuality = payloads.reduce<JsonRecord>((quality, payload) => {
    const sourceQuality = (payload.meta as JsonRecord | undefined)?.calidadDatos as JsonRecord | undefined;
    if (!sourceQuality) return quality;
    const sourceIssues = sourceQuality.porIncidencia as Record<string, unknown> | undefined;
    const byIssue = (quality.porIncidencia as Record<string, number> | undefined) ?? {};
    for (const [issue, value] of Object.entries(sourceIssues ?? {})) {
      const count = Number(value);
      if (Number.isFinite(count)) byIssue[issue] = (byIssue[issue] ?? 0) + count;
    }
    quality.porIncidencia = byIssue;
    const recordsWithIssues = Number(sourceQuality.registrosConIncidencias ?? 0);
    if (Number.isFinite(recordsWithIssues)) {
      quality.registrosConIncidencias = Number(quality.registrosConIncidencias ?? 0) + recordsWithIssues;
    }
    if (!quality.metodologia && typeof sourceQuality.metodologia === "string") quality.metodologia = sourceQuality.metodologia;
    return quality;
  }, { porIncidencia: {} });
  combinedQuality.alcance = usable.length === sourceResponses.length ? "universo_publicado" : "universo_publicado_parcial";
  const withoutPayment = combinedRows.filter((row) => officialSalary(row) <= 0);
  const microAmount = combinedRows.filter((row) => officialSalary(row) > 0 && officialSalary(row) < 50_000);
  const amounts = summarizePayrollAmounts(combinedRows.map(row => ({ remuneracion_bruta_mensual: row.remuneracion_bruta_mensual })));
  const combinedStats = {
    scope: "page",
    rows: combinedRows.length,
    totalMuni: combinedRows.length,
    totalValidos: amounts.informedCount,
    promedioSueldo: amounts.meanAmount,
    conHorasExtras: combinedRows.filter((row) => Number(row.horas_extras_mes_anterior ?? 0) > 0).length,
    observadosCount: withoutPayment.length + microAmount.length,
    sinPagoCount: withoutPayment.length,
    microMontoCount: microAmount.length,
  };
  const firstMeta = (payloads[0].meta as JsonRecord | undefined) ?? {};
  return json({
    data: combinedRows,
    meta: {
      ...firstMeta,
      calidadDatos: combinedQuality,
      stats: combinedStats,
      amountCounts: amounts.amountCounts,
      amountCountScope: "page",
      sueldoCompletoCount: null,
      countUnit: "records",
      completeMonthlyPayroll: false,
      total,
      totalHeadcount: total,
      page,
      limit,
      totalPages,
      sourceStatus: usable.length === sourceResponses.length ? "r2-search-combined" : "r2-search-partial",
      sources: usable.map(({ name }) => name),
    },
    links: { self: requestUrl.toString() },
  }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
}

function limitFrom(url: URL) {
  const raw = Number(url.searchParams.get("limit") ?? 25);
  return Number.isInteger(raw) ? Math.min(Math.max(raw, 1), 100) : 25;
}

function offsetFrom(url: URL) {
  const cursor = url.searchParams.get("cursor");
  if (cursor) {
    const match = /^v1_([0-9a-z]+)$/.exec(cursor);
    return match ? Number.parseInt(match[1], 36) : 0;
  }
  const explicitOffset = Number(url.searchParams.get("offset"));
  if (Number.isInteger(explicitOffset) && explicitOffset > 0) return explicitOffset;
  const page = Number(url.searchParams.get("page"));
  if (Number.isInteger(page) && page > 1) return (page - 1) * limitFrom(url);
  return 0;
}

function pageLinks(url: URL, offset: number, limit: number, total: number) {
  const links: JsonRecord = { self: url.toString() };
  if (offset + limit < total) {
    const next = new URL(url);
    next.searchParams.set("cursor", `v1_${(offset + limit).toString(36)}`);
    links.next = next.toString();
  }
  return links;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string" || value.length === 0) return value;
  try { return JSON.parse(value); } catch { return value; }
}

function entity(row: JsonRecord) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    identifiers: parseJson(row.identifiers_json) ?? [],
    attributes: parseJson(row.attributes_json) ?? {},
    sourceIds: parseJson(row.source_ids_json) ?? [],
    updatedAt: row.updated_at ?? null,
  };
}

async function canonicalEntitiesFromR2(env: Env) {
  const manifest = await r2Json<StaticSiteManifest>(env.PUBLIC_DATA, "projections/static-site-v1/manifest.json");
  const entry = manifest?.files?.find((file) => file.path === "data/catalog/entities-routes.json");
  const keys = [entry?.key, "projections/entities-v1/entities-routes.json"].filter((key): key is string => Boolean(key));
  for (const key of keys) {
    const rows = await r2Json<JsonRecord[]>(env.PUBLIC_DATA, key);
    if (Array.isArray(rows)) return rows;
  }
  return null;
}

async function listEntitiesFromR2(requestUrl: URL, env: Env) {
  const rows = await canonicalEntitiesFromR2(env);
  if (!rows) return null;
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const kind = requestUrl.searchParams.get("kind");
  const query = requestUrl.searchParams.get("q")?.trim().slice(0, 80) ?? "";
  const normalizeEntitySearch = (value: unknown) => String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-CL");
  const normalizedQuery = normalizeEntitySearch(query);
  const filtered = rows
    .filter((row) => !kind || row.kind === kind)
    .filter((row) => !normalizedQuery || normalizeEntitySearch(row.name).includes(normalizedQuery))
    .sort((left, right) => String(left.name ?? "").localeCompare(String(right.name ?? ""), "es-CL") || String(left.id ?? "").localeCompare(String(right.id ?? "")));
  const total = filtered.length;
  return success(filtered.slice(offset, offset + limit).map(entity), { total, limit }, pageLinks(requestUrl, offset, limit, total));
}

function politico(row: JsonRecord) {
  return {
    id: row.id,
    kind: "politico",
    name: row.nombre_completo,
    nombre_completo: row.nombre_completo,
    cargo: row.cargo ?? null,
    partido: row.partido_id ? { id: row.partido_id, sigla: String(row.partido_id).toUpperCase() } : null,
    distrito_region: row.distrito_region ?? null,
    evidencia: [],
    url_ficha: `/politico/${row.id}`,
    identifiers: [],
    attributes: {
      cargo: row.cargo ?? null,
      partidoId: row.partido_id ?? null,
      distritoRegion: row.distrito_region ?? null,
      twitterHandle: row.twitter_handle ?? null,
    },
    sourceIds: [],
    updatedAt: null,
  };
}

function record(row: JsonRecord) {
  return {
    id: row.id,
    kind: row.kind,
    sourceId: row.source_id,
    title: row.title,
    description: row.description,
    occurredAt: row.occurred_at,
    period: parseJson(row.period_json) ?? {},
    subjectEntityIds: parseJson(row.subject_entity_ids_json) ?? [],
    objectEntityIds: parseJson(row.object_entity_ids_json) ?? [],
    amount: parseJson(row.amount_json),
    evidence: parseJson(row.evidence_json) ?? {},
    data: parseJson(row.data_json) ?? {},
  };
}

function expenseRecord(row: ExpenseSubset["records"][number], sourceId: ExpenseSubset["sourceId"]): JsonRecord {
  const subjectEntityIds = sourceId === "gastos_camara" && row.diputado_id
    ? [`person-camara-${row.diputado_id}`]
    : [];
  return {
    id: row.id,
    kind: "expense",
    sourceId,
    title: row.item,
    description: row.nombre ?? null,
    occurredAt: row.fecha,
    period: { periodo: row.periodo },
    subjectEntityIds,
    objectEntityIds: [],
    amount: { amountClp: row.monto_clp, currency: "CLP" },
    evidence: { url: row.url, fuente: row.fuente },
    data: row,
  };
}

async function listExpenseMonthlyShardsFromR2(
  requestUrl: URL,
  env: Env,
  manifest: StaticSiteManifest,
  sourceIds: ExpenseSubset["sourceId"][],
  query: string,
  period: string,
  from: string,
  to: string,
  entityId: string,
): Promise<Response | null> {
  const indexEntry = manifest.files.find((file) => file.path === "data/lake-subsets/expense-periods/manifest.json");
  if (!indexEntry) return null;
  const index = await r2Json<ExpensePeriodIndex>(env.PUBLIC_DATA, indexEntry.key);
  if (!index || index.schemaVersion !== 1 || index.dataset !== "gastos-operacionales-por-periodo" || !Array.isArray(index.sources)) {
    return failure("EXPENSE_PERIOD_INDEX_INVALID", "Los cortes mensuales de gastos no están disponibles temporalmente.", 503);
  }

  const allPeriods = new Map<string, Array<{ sourceId: ExpenseSubset["sourceId"]; key: string; recordCount: number }>>();
  const indexedSources = new Set(index.sources.map((source) => source.sourceId));
  for (const sourceId of sourceIds) {
    if (!indexedSources.has(sourceId)) return failure("EXPENSE_PERIOD_INDEX_SOURCE_MISSING", "Falta un índice de gastos para una fuente publicada.", 503, { source: sourceId });
  }
  for (const source of index.sources) {
    if (!sourceIds.includes(source.sourceId) || !Array.isArray(source.periods)) continue;
    for (const item of source.periods) {
      const expectedPath = `data/lake-subsets/expense-periods/${source.sourceId}/${item.period}.json`;
      const validPeriod = /^\d{4}-(?:0[1-9]|1[0-2])$/.test(item.period);
      const asset = manifest.files.find((file) => file.path === item.path);
      if (!validPeriod || item.path !== expectedPath || !Number.isSafeInteger(item.recordCount) || item.recordCount < 1
        || !asset || asset.sourceId !== source.sourceId || asset.period !== item.period || asset.recordCount !== item.recordCount) {
        return failure("EXPENSE_PERIOD_INDEX_ENTRY_INVALID", "Un corte mensual de gastos necesita revisión.", 503, { source: source.sourceId, period: item.period });
      }
      const rows = allPeriods.get(item.period) ?? [];
      rows.push({ sourceId: source.sourceId, key: asset.key, recordCount: item.recordCount });
      allPeriods.set(item.period, rows);
    }
  }

  const selectedPeriods = [...allPeriods.keys()]
    .filter((value) => (!period || value.startsWith(period))
      && (!from || value >= from.slice(0, 7))
      && (!to || value <= to.slice(0, 7)))
    .sort((left, right) => right.localeCompare(left));
  const needsFullCount = Boolean(query || entityId || from || to);
  if (needsFullCount && selectedPeriods.length > 12) {
    return failure("QUERY_SCOPE_REQUIRED", "Para revisar gastos en un rango amplio, selecciona un año o un período mensual.", 422, {
      source: sourceIds.length === 1 ? sourceIds[0] : "gastos_operacionales",
      availablePeriods: selectedPeriods.length,
      maximumSearchPeriods: 12,
    });
  }
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const rows: Array<{ row: ExpenseSubset["records"][number]; sourceId: ExpenseSubset["sourceId"] }> = [];
  let matched = 0;
  const totalFromIndex = selectedPeriods.reduce((total, current) => total + (allPeriods.get(current) ?? []).reduce((sum, asset) => sum + asset.recordCount, 0), 0);
  for (const current of selectedPeriods) {
    const assets = allPeriods.get(current) ?? [];
    const loaded = await Promise.all(assets.map(async (asset) => ({ asset, subset: await r2Json<ExpenseSubset>(env.PUBLIC_DATA, asset.key) })));
    for (const { asset, subset } of loaded) {
      if (!subset || subset.sourceId !== asset.sourceId || subset.period !== current || subset.recordCount !== asset.recordCount
        || !Array.isArray(subset.records) || subset.records.length !== asset.recordCount
        || subset.records.some((row) => row.periodo !== current)) {
        return failure("EXPENSE_MONTH_SHARD_INVALID", "El corte mensual de gastos no pasó la verificación.", 503, { source: asset.sourceId, period: current });
      }
      // Indexed shards are the published release. Keep the legacy exclusion in
      // the raw fallback, and reject a withdrawn all-zero month in the index.
      if (!isPublicExpensePeriod(asset.sourceId, current)
        && !subset.records.some((row) => Number.isSafeInteger(row.monto_clp) && Number(row.monto_clp) > 0)) {
        return failure("EXPENSE_MONTH_SHARD_INVALID", "El corte mensual de gastos no pasó la verificación.", 503, { source: asset.sourceId, period: current });
      }
      const filtered = subset.records
        .filter((row) => !query || normalized(`${row.id} ${row.nombre} ${row.item} ${row.fuente}`).includes(query))
        .filter((row) => !from || row.fecha >= from)
        .filter((row) => !to || row.fecha <= to)
        .filter((row) => !entityId || normalized(`${row.diputado_id ?? ""} ${row.nombre ?? ""}`).includes(entityId));
      matched += filtered.length;
      rows.push(...filtered.map((row) => ({ row, sourceId: asset.sourceId })));
    }
    if (!needsFullCount && rows.length >= offset + limit) break;
  }
  rows.sort((left, right) => right.row.fecha.localeCompare(left.row.fecha) || right.row.id.localeCompare(left.row.id));
  const total = needsFullCount ? matched : totalFromIndex;
  const data = rows.slice(offset, offset + limit).map(({ row, sourceId }) => expenseRecord(row, sourceId));
  return success(data, {
    total,
    limit,
    page: Math.floor(offset / limit) + 1,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    source: sourceIds.length === 1 ? sourceIds[0] : "gastos_operacionales",
    updatedAt: index.generatedAt ?? null,
    sourceBackend: "r2-months",
  }, pageLinks(requestUrl, offset, limit, total));
}

async function listExpensesFromR2(requestUrl: URL, env: Env): Promise<Response | null> {
  const requestedSource = requestUrl.searchParams.get("source")?.trim();
  const requestedKind = requestUrl.searchParams.get("kind")?.trim();
  const expenseSources: ExpenseSubset["sourceId"][] = ["gastos_camara", "gastos_senado"];
  if (requestedSource && !expenseSources.includes(requestedSource as ExpenseSubset["sourceId"])) return null;
  if (requestedKind && requestedKind !== "expense") return null;

  const manifest = await r2Json<StaticSiteManifest>(env.PUBLIC_DATA, "projections/static-site-v1/manifest.json");
  if (!manifest?.files?.length) return null;
  const query = normalized(requestUrl.searchParams.get("q") ?? requestUrl.searchParams.get("query"));
  const period = requestUrl.searchParams.get("period")?.trim() ?? requestUrl.searchParams.get("periodo")?.trim() ?? "";
  const from = requestUrl.searchParams.get("from")?.trim() ?? "";
  const to = requestUrl.searchParams.get("to")?.trim() ?? "";
  const entityId = normalized(requestUrl.searchParams.get("entity_id"));
  if ((period && !/^\d{4}(?:-\d{2})?$/.test(period)) || query.length > 80 || from.length > 32 || to.length > 32 || entityId.length > 160) {
    return failure("INVALID_QUERY", "Parámetros de consulta inválidos.", 400);
  }
  const sourceIds = requestedSource ? [requestedSource as ExpenseSubset["sourceId"]] : expenseSources;
  const monthlyResponse = await listExpenseMonthlyShardsFromR2(requestUrl, env, manifest, sourceIds, query, period, from, to, entityId);
  if (monthlyResponse) return monthlyResponse;
  const subsets = await Promise.all(sourceIds.map(async (sourceId) => {
    const monthlyRoot = `data/lake-subsets/expense-periods/${sourceId}/`;
    const monthlyAssetsExist = manifest.files.some((file) => file.path.startsWith(monthlyRoot));
    const selectedPeriods = period.length === 4
      ? manifest.files.map((file) => file.path.slice(monthlyRoot.length, -5)).filter((value) => /^\d{4}-\d{2}$/.test(value) && value.startsWith(period))
      : period.length === 7
        ? [period]
        : [];
    const exactDateRange = !period && (from || to);
    const rangedPeriods = exactDateRange
      ? manifest.files.map((file) => file.path.slice(monthlyRoot.length, -5)).filter((value) => /^\d{4}-\d{2}$/.test(value)
        && (!from || value >= from.slice(0, 7)) && (!to || value <= to.slice(0, 7)))
      : [];
    const periodsToLoad = selectedPeriods.length > 0 ? selectedPeriods : rangedPeriods;
    const canUseMonthlyArtifacts = monthlyAssetsExist && (period.length === 4 || period.length === 7 || exactDateRange);
    if (canUseMonthlyArtifacts) {
      const monthFiles = periodsToLoad.map((value) => manifest.files.find((file) => file.path === `${monthlyRoot}${value}.json`)).filter((file): file is StaticSiteManifest["files"][number] => Boolean(file));
      if (selectedPeriods.length === 1 && monthFiles.length === 0) return { schemaVersion: 1, sourceId, generatedAt: undefined, recordCount: 0, records: [] };
      const monthly = await Promise.all(monthFiles.map((file) => r2Json<ExpenseSubset>(env.PUBLIC_DATA, file.key)));
      if (monthly.some((subset) => !subset || subset.sourceId !== sourceId || !Array.isArray(subset.records)
        || subset.recordCount !== subset.records.length
        || subset.records.some((row) => row.periodo !== subset.period))) {
        return null;
      }
      return {
        sourceId,
        generatedAt: monthly.map((subset) => subset!.generatedAt ?? "").sort().at(-1),
        records: monthly.flatMap((subset) => subset!.records),
      } as ExpenseSubset;
    }
    const path = `data/lake-subsets/${sourceId.replace("gastos_", "gastos-")}.subset.json`;
    const entry = manifest.files.find((file) => file.path === path);
    if (!entry) return null;
    return await r2Json<ExpenseSubset>(env.PUBLIC_DATA, entry.key);
  }));
  const validSubsets = subsets.filter((subset): subset is ExpenseSubset => Boolean(subset)
    && Array.isArray((subset as ExpenseSubset).records));
  if (validSubsets.length !== subsets.length) return null;

  const normalize = (value: unknown) => normalized(value);
  const rows = validSubsets.flatMap((subset) => subset.records.map((row) => ({ row, sourceId: subset.sourceId })));
  const filtered = rows
    .filter(({ sourceId, row }) => isPublicExpensePeriod(sourceId, row.periodo))
    .filter(({ row }) => !query || normalize(`${row.id} ${row.nombre} ${row.item} ${row.fuente}`).includes(query))
    .filter(({ row }) => !period || row.periodo === period)
    .filter(({ row }) => !from || row.fecha >= from)
    .filter(({ row }) => !to || row.fecha <= to)
    .filter(({ row }) => !entityId || normalize(`${row.diputado_id ?? ""} ${row.nombre ?? ""}`).includes(entityId))
    .sort((left, right) => right.row.fecha.localeCompare(left.row.fecha) || right.row.id.localeCompare(left.row.id));

  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const total = filtered.length;
  const data = filtered.slice(offset, offset + limit).map(({ row, sourceId }) => expenseRecord(row, sourceId));
  return success(data, {
    total,
    limit,
    page: Math.floor(offset / limit) + 1,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    source: requestedSource ?? "gastos_operacionales",
    updatedAt: validSubsets.reduce((latest, subset) => String(subset.generatedAt ?? "") > latest ? String(subset.generatedAt ?? "") : latest, ""),
    sourceBackend: "r2",
  }, pageLinks(requestUrl, offset, limit, total));
}

function r2Record(row: JsonRecord, source: string): JsonRecord {
  if (typeof row.sourceId === "string" && typeof row.title === "string" && (row.data !== undefined || row.evidence !== undefined)) {
    return {
      id: row.id,
      kind: row.kind ?? null,
      sourceId: row.sourceId,
      title: row.title,
      description: row.description ?? null,
      occurredAt: row.occurredAt ?? row.fecha ?? null,
      period: row.period ?? {},
      subjectEntityIds: row.subjectEntityIds ?? [],
      objectEntityIds: row.objectEntityIds ?? [],
      amount: row.amount ?? null,
      evidence: row.evidence ?? {},
      data: row.data ?? {},
    };
  }
  if (source === "infoprobidad") {
    const organizations = Array.isArray(row.organizations) ? row.organizations : [];
    return {
      id: row.id,
      kind: "declaration",
      sourceId: source,
      title: row.title ?? `Declaración de intereses y patrimonio de ${row.nombre ?? "persona declarante"}`,
      description: null,
      occurredAt: row.fecha ?? null,
      period: { label: row.fecha ?? null },
      subjectEntityIds: organizations.map((item) => (item as JsonRecord)?.entity_id).filter((value): value is string => typeof value === "string"),
      objectEntityIds: [],
      amount: null,
      evidence: { sourceUrl: row.url ?? null },
      data: row,
    };
  }
  if (source === "infolobby") {
    return {
      id: row.id,
      kind: "lobby",
      sourceId: source,
      title: row.materia ?? row.title ?? row.id,
      description: row.materia ?? null,
      occurredAt: row.fecha ?? null,
      period: { label: row.fecha ?? null },
      subjectEntityIds: row.sujeto_pasivo_id ? [row.sujeto_pasivo_id] : [],
      objectEntityIds: row.organismo_id ? [row.organismo_id] : [],
      amount: null,
      evidence: { sourceUrl: row.url ?? null, fuente: row.fuente ?? null },
      data: row,
    };
  }
  return {
    id: row.id,
    kind: row.kind ?? "record",
    sourceId: source,
    title: row.title ?? row.id,
    description: row.description ?? null,
    occurredAt: row.occurredAt ?? row.fecha ?? null,
    period: row.period ?? {},
    subjectEntityIds: row.subjectEntityIds ?? [],
    objectEntityIds: row.objectEntityIds ?? [],
    amount: row.amount ?? null,
    evidence: row.evidence ?? { sourceUrl: row.url ?? null },
    data: row.data ?? row,
  };
}

export async function listRecordsFromR2(requestUrl: URL, env: Env): Promise<Response | null> {
  const requestedSource = requestUrl.searchParams.get("source")?.trim();
  if (!requestedSource) return null;
  const source = requestedSource === "votaciones_camara" ? "camara" : requestedSource;
  // DIPRES publica presupuesto y ejecución agregados por partida, capítulo y
  // programa. No es una nómina individual y no debe degradarse a una lista
  // vacía cuando sus particiones históricas no están disponibles.
  if (source === "dipres") {
    return failure(
      "AGGREGATE_SOURCE",
      "DIPRES publica datos agregados de presupuesto y ejecución; no es un buscador de personas.",
      422,
      {
        source: requestedSource,
        sourceBackend: "r2-aggregate",
        sourceStatus: "aggregate-only",
        queryable: false,
      },
    );
  }
  // Ley 19.862 se publica como release paginado propio. Sus manifiestos
  // históricos del catálogo no están disponibles y consultar la ruta genérica
  // devolvería cero filas, aunque el release vigente sí es consultable.
  if (source === "ley-19862") {
    return failure(
      "SOURCE_HAS_DEDICATED_ROUTE",
      "Las transferencias publicadas se consultan en la ruta especializada.",
      422,
      { source, queryRoute: "/api/v1/transferencias" },
    );
  }
  const requestedKind = requestUrl.searchParams.get("kind")?.trim();
  const isCamaraVoteAlias = requestedSource === "votaciones_camara";
  if (isCamaraVoteAlias && requestedKind && requestedKind !== "vote") {
    return failure("INVALID_QUERY", "La fuente de votaciones de Cámara sólo admite registros de tipo vote.", 400);
  }
  const effectiveKind = requestedKind ?? (isCamaraVoteAlias ? "vote" : undefined);
  const requestedPeriod = requestUrl.searchParams.get("period")?.trim() ?? requestUrl.searchParams.get("periodo")?.trim() ?? "";
  if (requestedPeriod && !/^\d{4}(?:-\d{2})?$/.test(requestedPeriod)) {
    return failure("INVALID_QUERY", "El período debe tener formato AAAA o AAAA-MM.", 400);
  }
  let rawRows: unknown[] = [];
  let completeStaticRelease = false;
  const usesAuthoritativeMovementRelease = requestedSource === "movimientos";

  // The static-site projection is intentionally compact and is not the full
  // source record set. When D1 is unavailable, use the versioned lake
  // partition for sources whose complete records are published in R2. The
  // helper applies filters and pagination before returning the response, so
  // the dataset is never embedded in the Worker bundle or sent to the client
  // in one response.
  if (env.PUBLIC_DATA && !usesAuthoritativeMovementRelease) {
    try {
      const offset = offsetFrom(requestUrl);
      const limit = limitFrom(requestUrl);
      const lake = await readR2EvidenceRecords(env.PUBLIC_DATA, {
        source,
        variant: isCamaraVoteAlias ? "votaciones_camara" : undefined,
        query: requestUrl.searchParams.get("q")?.trim() ?? requestUrl.searchParams.get("query")?.trim() ?? undefined,
        entityId: requestUrl.searchParams.get("entity_id")?.trim() || undefined,
        kind: effectiveKind as never,
        period: requestedPeriod || undefined,
        from: requestUrl.searchParams.get("from")?.trim() || undefined,
        to: requestUrl.searchParams.get("to")?.trim() || undefined,
        excludePeriods: requestedSource === "gastos_camara" ? PUBLIC_EXPENSE_EXCLUDED_PERIODS.gastos_camara : undefined,
        limit,
        cursor: offset > 0 ? `v1_${offset.toString(36)}` : undefined,
      });
      if (lake) {
        if ("scanLimited" in lake && lake.scanLimited) {
          return failure(
            "QUERY_SCOPE_REQUIRED",
            "Esta fuente requiere acotar el período o consultar un índice específico para evitar un escaneo histórico masivo.",
            422,
            { source: requestedSource, expectedTotal: lake.expectedTotal, sourceBackend: "r2-lake" },
          );
        }
        return success(lake.data, {
          total: lake.total,
          totalScope: lake.totalScope,
          limit,
          page: Math.floor(offset / limit) + 1,
          totalPages: Math.max(1, Math.ceil(lake.total / limit)),
          sourceBackend: "r2-lake",
          requestedSource,
          sourceStatus: lake.complete ? "complete" : "partial",
          // `total` is the number of rows available in this query scope;
          // `loadedRows` is only the number decompressed while serving a
          // partition-backed page and must not be presented as dataset size.
          publishedRows: lake.total,
          rowsRead: lake.totalScope === "published-available" || lake.totalScope === "matched-available"
            ? lake.loadedRows
            : undefined,
          expectedRows: lake.expectedTotal,
          missingPartitions: lake.missingPartitions,
          missingArtifacts: lake.missingArtifacts,
          periodCoverage: "periodCoverage" in lake ? lake.periodCoverage : undefined,
          nextCursor: lake.nextCursor,
        }, pageLinks(requestUrl, offset, limit, lake.total));
      }
    } catch {
      // Fall through to the compact projection/degraded response below.
    }
  }

  // Only load the legacy static projection after the indexed lake path has
  // declined the request. Loading a full static subset before the paginated
  // R2 index needlessly transfers and parses a large object on every request;
  // for 25-50 row pages this can exceed the Worker CPU limit and surface as
  // Cloudflare 1102 even though the requested page is small.
  const manifest = await r2Json<StaticSiteManifest>(env.PUBLIC_DATA, "projections/static-site-v1/manifest.json");
  if (!manifest?.files?.length) return null;
  const candidatePaths = staticRecordCandidatePaths(requestedSource);
  for (const path of candidatePaths) {
    const entry = manifest.files.find((file) => file.path === path);
    if (!entry) continue;
    const payload = await r2Json<JsonRecord>(env.PUBLIC_DATA, entry.key);
    const candidateRows = staticRecordRows(payload);
    if (candidateRows.length > 0) {
      rawRows = candidateRows;
      if (source === "movimientos" && payload) {
        const declaredRows = Number((payload.stats as JsonRecord | undefined)?.total_movimientos);
        completeStaticRelease = typeof payload.release_id === "string"
          && typeof payload.checksum_sha256 === "string"
          && Number.isInteger(declaredRows)
          && declaredRows === candidateRows.length;
      }
      break;
    }
  }

  if (rawRows.length === 0) return null;

  const query = normalized(requestUrl.searchParams.get("q") ?? requestUrl.searchParams.get("query"));
  const from = requestUrl.searchParams.get("from")?.trim() ?? "";
  const to = requestUrl.searchParams.get("to")?.trim() ?? "";
  const entityId = normalized(requestUrl.searchParams.get("entity_id"));
  const kind = effectiveKind;
  const validKinds = new Set(["authority", "purchase", "contract", "expense", "budget_execution", "transfer", "audit", "declaration", "lobby", "vote", "attendance", "remuneration"]);
  if (query.length > 80 || from.length > 32 || to.length > 32 || entityId.length > 160 || (kind && !validKinds.has(kind))) {
    return failure("INVALID_QUERY", "Parámetros de consulta inválidos.", 400);
  }
  const rows = rawRows.map((row) => r2Record(row as JsonRecord, source));
  const searchable = (row: JsonRecord) => normalized(JSON.stringify({ id: row.id, title: row.title, description: row.description, data: row.data }));
  const filtered = rows
    .filter((row) => !kind || row.kind === kind)
    .filter((row) => row.kind !== "expense"
      || isPublicExpensePeriod(row.sourceId as "gastos_camara" | "gastos_senado", String(row.occurredAt ?? (row.data as JsonRecord)?.periodo ?? "").slice(0, 7)))
    .filter((row) => !query || searchable(row).includes(query))
    .filter((row) => !requestedPeriod || String(row.occurredAt ?? (row.data as JsonRecord)?.periodo ?? (row.data as JsonRecord)?.period ?? "").startsWith(requestedPeriod))
    .filter((row) => !from || String(row.occurredAt ?? "") >= from)
    .filter((row) => !to || String(row.occurredAt ?? "") <= to)
    .filter((row) => !entityId || normalized(JSON.stringify({ subjectEntityIds: row.subjectEntityIds, objectEntityIds: row.objectEntityIds, data: row.data })).includes(entityId))
    .sort((left, right) => String(right.occurredAt ?? "").localeCompare(String(left.occurredAt ?? "")) || String(right.id ?? "").localeCompare(String(left.id ?? "")));
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const total = filtered.length;
  return success(filtered.slice(offset, offset + limit), {
    total,
    limit,
    page: Math.floor(offset / limit) + 1,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    sourceBackend: "r2",
    sourceStatus: completeStaticRelease || source === "infoprobidad" ? "complete" : "partial",
    publishedRows: total,
  }, pageLinks(requestUrl, offset, limit, total));
}

function recordsUnavailable(requestUrl: URL, reason: string) {
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const source = requestUrl.searchParams.get("source")?.trim() ?? null;
  return success([], {
    total: 0,
    limit,
    page: Math.floor(offset / limit) + 1,
    totalPages: 1,
    sourceBackend: "none",
    sourceStatus: "temporarily-unavailable",
    availability: "summary-only-or-d1-quota",
    requestedSource: source,
    // Do not surface cached literals as if they were the current source
    // universe. If R2 is unavailable, there is no authoritative count here.
    expectedTotal: null,
    reason,
  }, pageLinks(requestUrl, offset, limit, 0));
}

function relation(row: JsonRecord) {
  const evidenceRecordIds = parseJson(row.evidence_record_ids_json);
  return {
    id: row.id,
    fromId: row.from_id,
    predicate: row.predicate,
    toId: row.to_id,
    evidenceRecordIds: Array.isArray(evidenceRecordIds) ? evidenceRecordIds.filter((id): id is string => typeof id === "string") : [],
    period: parseJson(row.period_json) ?? {},
    reconciliation: parseJson(row.reconciliation_json) ?? {},
    disclaimer: row.disclaimer ?? "Una relación documental no implica irregularidad ni responsabilidad.",
  };
}

async function listEntities(requestUrl: URL, env: Env) {
  // El catálogo R2 es la proyección publicada y paginable del directorio.
  // Debe ser la fuente pública principal: listar entidades desde D1 requiere
  // COUNT(*) y ORDER BY sobre todo el universo en cada acceso frío.
  const published = await listEntitiesFromR2(requestUrl, env);
  if (published) return published;
  if (!env.DB || !publicD1ReadsEnabled(env)) return failure("DATASET_UNAVAILABLE", "El directorio no está disponible temporalmente.", 503);
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const kind = requestUrl.searchParams.get("kind");
  const query = requestUrl.searchParams.get("q")?.trim();
  const clauses: string[] = [];
  const bindings: string[] = [];
  if (kind) { clauses.push("kind = ?"); bindings.push(kind); }
  if (query) { clauses.push("name LIKE ?"); bindings.push(`%${query.slice(0, 80)}%`); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  try {
    const total = await env.DB.prepare(`SELECT count(*) AS total FROM entities ${where}`).bind(...bindings).first<{ total: number }>();
    const rows = await env.DB.prepare(`SELECT * FROM entities ${where} ORDER BY name, id LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<JsonRecord>();
    const totalCount = Number(total?.total ?? 0);
    return success((rows.results ?? []).map(entity), { total: totalCount, limit }, pageLinks(requestUrl, offset, limit, totalCount));
  } catch {
    // El plan gratuito de D1 puede agotar rows_read antes del siguiente reset.
    // El catálogo canónico R2 mantiene el directorio consultable sin cargarlo
    // completo en el navegador y evita exponer el error 1101 al público.
    return await listEntitiesFromR2(requestUrl, env) ?? failure("DATABASE_UNAVAILABLE", "La base de datos no está disponible temporalmente.", 503);
  }
}

async function listRecords(requestUrl: URL, env: Env) {
  // The unfiltered endpoint used to execute COUNT(*) + SELECT over the full
  // records table. It is not needed by the public UI (Cruces always sends a
  // source) and can exhaust D1 rows_read when crawlers request it repeatedly.
  // Keep scoped queries and all R2-backed releases available, but fail before
  // touching D1 when no bounded scope was supplied.
  if (env.DB && !hasRecordScope(requestUrl)) return recordsScopeRequired(requestUrl);
  if (!publicD1ReadsEnabled(env)) {
    return await listRecordsFromR2(requestUrl, env)
      ?? (requestUrl.searchParams.has("source") || requestUrl.searchParams.has("entity_id")
        ? recordsUnavailable(requestUrl, "r2-unavailable")
        : dbUnavailable());
  }
  if (env.DB && !hasRecordScope(requestUrl)) return recordsScopeRequired(requestUrl);
  if (!env.DB) return await listRecordsFromR2(requestUrl, env) ?? (requestUrl.searchParams.has("source") || requestUrl.searchParams.has("entity_id") ? recordsUnavailable(requestUrl, "d1-unavailable") : dbUnavailable());
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const source = requestUrl.searchParams.get("source")?.trim() ?? "";
  const kind = requestUrl.searchParams.get("kind");
  const query = requestUrl.searchParams.get("q")?.trim() ?? requestUrl.searchParams.get("query")?.trim() ?? "";
  const from = requestUrl.searchParams.get("from")?.trim() ?? "";
  const to = requestUrl.searchParams.get("to")?.trim() ?? "";
  const entityId = requestUrl.searchParams.get("entity_id")?.trim() ?? "";
  const validKinds = new Set(["authority", "purchase", "contract", "expense", "budget_execution", "transfer", "audit", "declaration", "lobby", "vote", "attendance", "remuneration"]);
  if (kind && !validKinds.has(kind)) return failure("INVALID_QUERY", "Parámetros de consulta inválidos.", 400, { kind: `Valor no permitido: ${kind}` });
  if (query.length > 80 || from.length > 32 || to.length > 32 || entityId.length > 160) return failure("INVALID_QUERY", "Parámetros de consulta inválidos.", 400);
  const clauses: string[] = [];
  const bindings: string[] = [];
  if (source) { clauses.push("source_id = ?"); bindings.push(source); }
  if (kind) { clauses.push("kind = ?"); bindings.push(kind); }
  if (query) {
    const pattern = `%${query.replace(/[%_]/g, "")}%`;
    clauses.push("(title LIKE ? COLLATE NOCASE OR description LIKE ? COLLATE NOCASE OR data_json LIKE ? COLLATE NOCASE)");
    bindings.push(pattern, pattern, pattern);
  }
  if (from) { clauses.push("occurred_at >= ?"); bindings.push(from); }
  if (to) { clauses.push("occurred_at <= ?"); bindings.push(to); }
  if (entityId) {
    // The JSON columns are retained for compatibility, but filtering them
    // with a leading-wildcard LIKE forces a scan of the whole records table.
    // The materializer already normalizes both sides into indexed tables.
    // Fetch the matching record IDs from the normalized, indexed tables first.
    // An OR-correlated EXISTS still made SQLite scan `records` in production;
    // the IN/UNION shape lets D1 use the entity-leading indexes for both the
    // count and the paged result.
    clauses.push("records.id IN (SELECT record_id FROM record_subjects WHERE entity_id = ? UNION SELECT record_id FROM record_objects WHERE entity_id = ?)");
    bindings.push(entityId, entityId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  try {
    // Para el caso más común (una fuente y paginación), el ETL ya publicó
    // el conteo validado en source_state. Repetir COUNT(*) sobre records
    // consume una fila leída por cada registro de la fuente en cada caché
    // fría, aunque el resultado no haya cambiado. Los filtros adicionales
    // conservan el COUNT exacto porque el contador publicado no los puede
    // representar.
    const sourceOnly = Boolean(source && !kind && !query && !from && !to && !entityId);
    const total = sourceOnly
      ? await env.DB.prepare("SELECT record_count AS total FROM source_state WHERE source_id = ?").bind(source).first<{ total: number }>()
      : await env.DB.prepare(`SELECT count(*) AS total FROM records ${where}`).bind(...bindings).first<{ total: number }>();
    const rows = await env.DB.prepare(`SELECT * FROM records ${where} ORDER BY occurred_at DESC, id LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<JsonRecord>();
    const totalCount = Number(total?.total ?? 0);
    return success((rows.results ?? []).map(record), { total: totalCount, limit, page: Math.floor(offset / limit) + 1, totalPages: Math.max(1, Math.ceil(totalCount / limit)) }, pageLinks(requestUrl, offset, limit, totalCount));
  } catch {
    // R2 contiene las proyecciones publicadas que pueden consultarse sin
    // volver a consumir rows_read. Si una fuente sólo tiene resumen, la
    // respuesta 200 degradada lo declara explícitamente y no inventa filas.
    return await listRecordsFromR2(requestUrl, env) ?? (requestUrl.searchParams.has("source") || requestUrl.searchParams.has("entity_id") ? recordsUnavailable(requestUrl, "d1-quota-or-binding") : dbUnavailable());
  }
}

async function listRelations(requestUrl: URL, env: Env, crosses = false) {
  // Las fichas consultan una entidad concreta. Sus relaciones ya viven en
  // los índices JSONL de R2; leerlas primero evita COUNT(*) + SELECT sobre
  // toda la tabla de D1 en cada visita. D1 queda como respaldo para consultas
  // globales o releases antiguos.
  // Un listado global no tiene una respuesta útil para la interfaz pública y
  // fuerza COUNT(*) + ORDER BY sobre la tabla completa. Rechazarlo antes de
  // tocar D1 evita que crawlers o clientes mal configurados consuman el cupo
  // diario; las fichas siguen usando entity_id/from_id y el índice R2.
  const anchor = requestUrl.searchParams.get("entity_id") ?? requestUrl.searchParams.get("from_id");
  if (!anchor?.trim()) return relationsScopeRequired();
  const published = await listRelationsFromR2(requestUrl, env, crosses);
  if (published) return published;
  if (!env.DB || !publicD1ReadsEnabled(env)) return dbUnavailable();
  const limit = limitFrom(requestUrl);
  const offset = offsetFrom(requestUrl);
  const predicate = requestUrl.searchParams.get("predicate");
  const clauses: string[] = [];
  const bindings: string[] = [];
  if (anchor) { clauses.push("(from_id = ? OR to_id = ?)"); bindings.push(anchor, anchor); }
  if (predicate) { clauses.push("predicate = ?"); bindings.push(predicate); }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const total = await env.DB.prepare(`SELECT count(*) AS total FROM relations ${where}`).bind(...bindings).first<{ total: number }>();
  const rows = await env.DB.prepare(`SELECT * FROM relations ${where} ORDER BY id LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<JsonRecord>();
  const totalCount = Number(total?.total ?? 0);
  const data = (rows.results ?? []).map((row) => {
    const value = relation(row);
    return crosses ? { relation: value, evidence: value.evidenceRecordIds.map((id) => ({ id })) } : value;
  });
  return success(data, { total: totalCount, limit }, pageLinks(requestUrl, offset, limit, totalCount));
}

async function listRelationsFromR2(requestUrl: URL, env: Env, crosses: boolean): Promise<Response | null> {
  const anchor = requestUrl.searchParams.get("entity_id") ?? requestUrl.searchParams.get("from_id");
  if (!anchor || !env.PUBLIC_DATA) return null;
  try {
    const index = await readR2EntityIndex(env.PUBLIC_DATA, anchor);
    if (!index) return null;
    const predicate = requestUrl.searchParams.get("predicate");
    const filtered = index.relations
      .filter((value) => !predicate || value.predicate === predicate)
      .sort((left, right) => left.id.localeCompare(right.id));
    const limit = limitFrom(requestUrl);
    const offset = offsetFrom(requestUrl);
    const data = filtered.slice(offset, offset + limit).map((value) => crosses
      ? { relation: value, evidence: value.evidenceRecordIds.map((id: string) => ({ id })) }
      : value);
    return success(data, {
      total: filtered.length,
      limit,
      page: Math.floor(offset / limit) + 1,
      sourceBackend: "r2-entity-index",
      sourceStatus: "complete",
    }, pageLinks(requestUrl, offset, limit, filtered.length));
  } catch {
    // Un índice R2 ausente o ilegible no rompe el contrato: se usa el respaldo
    // D1 existente para conservar compatibilidad durante una transición.
    return null;
  }
}

async function search(requestUrl: URL, env: Env) {
  const raw = requestUrl.searchParams.get("q")?.trim() ?? "";
  if (raw.length < 2 || raw.length > 80) return failure("INVALID_QUERY", "La búsqueda debe tener entre 2 y 80 caracteres.", 400);
  if (!env.DB || !publicD1ReadsEnabled(env)) return dbUnavailable();
  const pattern = `%${raw.replace(/[%_]/g, "")}%`;
  const rows = await env.DB.prepare("SELECT id, kind, name, attributes_json FROM entities WHERE name LIKE ? COLLATE NOCASE ORDER BY name, id LIMIT 75").bind(pattern).all<JsonRecord>();
  const data = (rows.results ?? []).map((row) => {
    const item = entity(row);
    const type = item.kind === "person" ? "persona" : item.kind === "municipality" ? "municipalidad" : item.kind === "supplier" ? "proveedor" : "organismo";
    return { id: item.id, type, nombre: item.name, url: publicEntityPath(item), ...(item.attributes as JsonRecord) };
  });
  return success({ autoridades: data.filter((item) => item.type === "persona").slice(0, 25), municipalidades: data.filter((item) => item.type === "municipalidad").slice(0, 25), funcionarios: [], entidades: data.slice(0, 25) }, { query: raw });
}

/**
 * Home search adapter for the national officials release.
 *
 * The officials dataset is too large to load into the Worker or browser. The
 * paginated R2 index resolves the query to positions and reads only the
 * physical pages containing those positions. This keeps the home search
 * useful while preserving the R2-first, zero-D1-scan contract.
 */
async function searchFuncionariosFromR2(raw: string, env: Env) {
  const requestUrl = new URL("https://internal.example/api/v1/funcionarios");
  requestUrl.searchParams.set("q", raw);
  requestUrl.searchParams.set("scope", "all");
  requestUrl.searchParams.set("limit", "8");
  requestUrl.searchParams.set("include_zero", "true");
  try {
    // La búsqueda de la Home debe consultar las dos nóminas publicadas. Para
    // que una nómina municipal extensa no oculte una coincidencia central en
    // la vista previa, se intercalan resultados de ambos índices y sólo se
    // leen las primeras filas coincidentes de cada uno.
    const [municipal, central] = await Promise.all([
      listFuncionariosFromR2(requestUrl, env, "funcionarios-v1"),
      listFuncionariosFromR2(requestUrl, env, "funcionarios-central-v1"),
    ]);
    const payloads = [municipal, central]
      .filter((response) => response.status < 400)
      .map(async (response) => await response.json() as JsonRecord);
    const sourceRows = await Promise.all(payloads);
    const rows: JsonRecord[] = [];
    const rowLists = sourceRows.map((payload) => Array.isArray(payload.data) ? payload.data as JsonRecord[] : []);
    for (let index = 0; rows.length < 8 && index < 8; index += 1) {
      for (const list of rowLists) {
        if (list[index]) rows.push(list[index]);
        if (rows.length >= 8) break;
      }
    }
    return rows.slice(0, 8).map((row) => ({
      id: String(row.id ?? ""),
      type: "funcionario" as const,
      nombre: String(row.nombre_completo ?? ""),
      url: `/personas?search=${encodeURIComponent(String(row.nombre_completo ?? raw))}`,
      cargo: row.cargo,
      organo: row.organo_nombre ?? row.organo_id,
      region: row.region,
    })).filter((row) => row.id && row.nombre);
  } catch {
    return [];
  }
}

/**
 * Search the current 38 bis payment release without D1. A payment row is
 * evidence from a source, not automatically a canonical person entity, so it
 * remains in its own result group. Historical rows stay in the Pages unified
 * remuneration explorer.
 */
async function searchRemuneraciones38BisFromR2(raw: string, env: Env) {
  const release = await r2Json<Remuneration38BisRelease>(
    env.PUBLIC_DATA,
    "projections/remuneraciones-38bis-v1/current.json",
  );
  if (!Array.isArray(release?.registros)) return [];
  const queryTokens = normalized(raw)
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2);
  if (queryTokens.length === 0) return [];

  const seen = new Set<string>();
  const matches: Array<JsonRecord> = [];
  for (const row of release.registros) {
    const nombre = String(row.nombre ?? "").trim();
    if (!nombre) continue;
    const organismo = String(row.organismo ?? "").trim();
    const cargo = String(row.cargo ?? "").trim();
    const haystack = normalized(`${nombre} ${organismo} ${cargo}`);
    if (!queryTokens.every((token) => haystack.includes(token))) continue;
    const identity = normalized(`${nombre}|${organismo}|${cargo}`);
    if (seen.has(identity)) continue;
    seen.add(identity);
    matches.push({
      id: `remuneracion-38bis-${identity.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
      type: "remuneracion",
      nombre,
      url: `/remuneraciones-publicas/?q=${encodeURIComponent(nombre)}`,
      cargo: cargo || undefined,
      organo: organismo || undefined,
      periodo: release.mes ?? null,
      monto: row.bruto_mensual !== null && Number.isFinite(Number(row.bruto_mensual)) ? Number(row.bruto_mensual) : null,
      fuente: "Registro 38 bis",
    });
    if (matches.length >= 25) break;
  }
  return matches;
}

async function searchFromR2(requestUrl: URL, env: Env) {
  const raw = requestUrl.searchParams.get("q")?.trim() ?? "";
  if (raw.length < 2 || raw.length > 80) return failure("INVALID_QUERY", "La búsqueda debe tener entre 2 y 80 caracteres.", 400);
  const normalize = (value: unknown) => String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-CL");
  const needle = normalize(raw);
  const compactRutQuery = raw.replace(/[^0-9k]/gi, "").toUpperCase();
  const isRutQuery = /^[0-9.kK-]+$/.test(raw) && compactRutQuery.length >= 8 && compactRutQuery.length <= 10;
  const matchesPublicRut = (row: JsonRecord) => isRutQuery && Array.isArray(row.identifiers) && row.identifiers.some((identifier) => {
    if (!identifier || typeof identifier !== "object") return false;
    const candidate = identifier as JsonRecord;
    if (typeof candidate.scheme !== "string" || typeof candidate.value !== "string") return false;
    const legalRut = publicLegalRutValue({ scheme: candidate.scheme, value: candidate.value, isPublic: candidate.isPublic === true, kind: typeof row.kind === "string" ? row.kind : null });
    return legalRut === compactRutQuery;
  });
  // Parlamentarios no viven en la tabla nacional de funcionarios CPLT. Se
  // mantienen en el catálogo pequeño y versionado del Worker, por lo que la
  // búsqueda del home sigue encontrando diputados y senadores aunque D1 esté
  // temporalmente sin cuota de lectura.
  const politicians = POLITICOS_SEED
    .filter((politico) => normalize(`${politico.nombre_completo} ${politico.cargo} ${politico.partido_electoral ?? ""} ${politico.distrito_region ?? ""}`).includes(needle))
    .slice(0, 75)
    .map((politico) => ({
      id: politico.id,
      type: "persona",
      nombre: politico.nombre_completo,
      url: `/politico/${politicoSlug(politico.nombre_completo)}`,
      cargo: politico.cargo,
      partido: politico.partido_electoral ?? politico.partido_id,
      region: politico.distrito_region,
    }));
  const [rows, funcionarios, remuneraciones] = await Promise.all([
    canonicalEntitiesFromR2(env),
    searchFuncionariosFromR2(raw, env),
    searchRemuneraciones38BisFromR2(raw, env),
  ]);
  const entities = (rows ?? [])
    .filter((row) => isRutQuery ? matchesPublicRut(row) : normalize(row.name).includes(needle))
    .slice(0, 75)
    .map((row) => {
      const item = entity(row);
      const type = item.kind === "person" ? "persona" : item.kind === "municipality" ? "municipalidad" : item.kind === "supplier" ? "proveedor" : "organismo";
      return { id: item.id, type, nombre: item.name, url: publicEntityPath(item), ...(item.attributes as JsonRecord) };
    });
  // Merge the two catalogs by normalized name. The canonical catalog may have
  // the same person under an entity id while the parliamentary catalog has the
  // richer /politico route; keep only one visible result in that case.
  const merged = new Map<string, (typeof entities)[number]>();
  for (const item of entities) merged.set(normalize(item.nombre), item);
  for (const item of politicians) {
    const key = normalize(item.nombre);
    const current = merged.get(key);
    if (!current || current.url.startsWith("/entidades/")) merged.set(key, item);
  }
  const data = [...merged.values()].slice(0, 75);
  if (data.length === 0 && funcionarios.length === 0 && remuneraciones.length === 0 && !rows) return dbUnavailable();
  return success({ autoridades: data.filter((item) => item.type === "persona").slice(0, 25), municipalidades: data.filter((item) => item.type === "municipalidad").slice(0, 25), funcionarios, remuneraciones, entidades: data.slice(0, 25) }, { query: raw, sourceStatus: "r2-catalog" });
}

async function listTransferencias(requestUrl: URL, env: Env) {
  const rawPage = Number(requestUrl.searchParams.get("page") ?? 1);
  const rawLimit = Number(requestUrl.searchParams.get("limit") ?? 10);
  const page = Number.isInteger(rawPage) ? Math.max(1, Math.min(rawPage, 10_000)) : 1;
  const limit = Number.isInteger(rawLimit) ? Math.max(1, Math.min(rawLimit, 100)) : 10;
  const search = (requestUrl.searchParams.get("q") ?? requestUrl.searchParams.get("search") ?? "").trim();
  const year = (requestUrl.searchParams.get("year") ?? "").trim();
  const emisor = (requestUrl.searchParams.get("emisor") ?? "").trim();
  if (search.length > 80 || year.length > 20 || emisor.length > 160) return failure("INVALID_QUERY", "Parámetros de consulta inválidos.", 400);

  // R2 is the published, checksummed release and is the cost-safe default.
  // The former D1-first path performed an unfiltered COUNT plus a filtered
  // COUNT for every uncached query, which could exhaust the free-tier
  // rows_read quota even when the complete release was already in R2. D1 is
  // retained for an explicit operational validation/contingency only.
  if (env.PREFER_TRANSFER_D1 !== "1" || !publicD1ReadsEnabled(env)) return listTransferenciasFromR2(requestUrl, env);

  const sort = requestUrl.searchParams.get("sort") === "fecha" ? "fecha" : "monto_clp";
  const order = requestUrl.searchParams.get("order") === "asc" ? "ASC" : "DESC";
  const transferDb = env.TRANSFERS_DB ?? env.DB;
  if (!transferDb) return listTransferenciasFromR2(requestUrl, env);
  const manifest = await transferManifest(env);
  if (!manifest) return listTransferenciasFromR2(requestUrl, env);
  const clauses: string[] = [];
  const bindings: (string | number)[] = [];
  if (year && year !== "Todos") { clauses.push("periodo = ?"); bindings.push(year); }
  if (emisor && emisor !== "Todos") { clauses.push("emisor_nombre = ?"); bindings.push(emisor); }
  if (search) {
    const term = `%${search.replace(/[%_]/g, "")}%`;
    clauses.push("(emisor_nombre LIKE ? OR receptor_nombre LIKE ? OR materia LIKE ? OR emisor_rut LIKE ? OR receptor_rut LIKE ? OR comuna LIKE ?)");
    bindings.push(term, term, term, term, term, term);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  try {
    const universe = await transferDb.prepare("SELECT COUNT(*) AS total FROM transferencias_19862").first<{ total: number }>();
    const release = await transferDb.prepare("SELECT checksum_sha256 FROM transferencias_19862_release WHERE singleton = 1").first<{ checksum_sha256: string }>();
    if (Number(universe?.total ?? 0) !== manifest.totalRows || release?.checksum_sha256 !== manifest.checksumSha256) return listTransferenciasFromR2(requestUrl, env);
    const count = await transferDb.prepare(`SELECT COUNT(*) AS total FROM transferencias_19862 ${where}`).bind(...bindings).first<{ total: number }>();
    const total = Number(count?.total ?? 0);
    const offset = (page - 1) * limit;
    const rows = await transferDb.prepare(`SELECT id, fecha, periodo, emisor_nombre, emisor_rut, receptor_nombre, receptor_rut, materia, monto_clp, url_registro, clasificacion, comuna FROM transferencias_19862 ${where} ORDER BY ${sort} ${order} LIMIT ? OFFSET ?`).bind(...bindings, limit, offset).all<JsonRecord>();
    const data = (rows.results ?? []).map((row) => ({
      id: row.id,
      fecha: row.fecha ?? null,
      period: row.periodo ?? null,
      title: row.materia ?? null,
      description: null,
      classification: row.clasificacion ?? null,
      emitter_name: row.emisor_nombre ?? null,
      emitter_rut: row.emisor_rut ?? null,
      receiver_name: row.receptor_nombre ?? null,
      receiver_rut: row.receptor_rut ?? null,
      monto_clp: Number(row.monto_clp ?? 0),
      url: row.url_registro ?? null,
      municipality: row.comuna ?? null,
    }));
    if (total > 0 || data.length > 0) {
      const kpis = manifest.expected
        ? { total_monto_clp: manifest.expected.totalMontoClp ?? 0, total_transfers: manifest.totalRows, total_receptores: manifest.expected.totalReceptores ?? 0, total_emisores: manifest.expected.totalEmisores ?? 0 }
        : { total_monto_clp: 0, total_transfers: total, total_receptores: 0, total_emisores: 0 };
      return json({ data, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)), kpis, by_year: {}, sourceStatus: "d1" }, { headers: { "Cache-Control": "public, max-age=30, s-maxage=3600, stale-while-revalidate=86400" } });
    }
    return listTransferenciasFromR2(requestUrl, env);
  } catch {
    return listTransferenciasFromR2(requestUrl, env);
  }
}

function exportEntityRow(row: JsonRecord) {
  const attributes = (parseJson(row.attributes_json ?? row.attributes) as JsonRecord | null) ?? {};
  const sourceIds = parseJson(row.source_ids_json ?? row.sourceIds);
  return {
    id: row.id,
    nombre_completo: row.name,
    cargo: attributes.cargo ?? attributes.position ?? attributes.office ?? "",
    partido_sigla: attributes.partido_sigla ?? attributes.party ?? "IND",
    distrito_region: attributes.distrito_region ?? attributes.region ?? "",
    fuente: attributes.fuente ?? null,
    evidencia_etl: Array.isArray(sourceIds) ? sourceIds.length : 0,
  };
}

function exportEntityResponse(data: JsonRecord[], format: "csv" | "json", snapshot: string) {
  const meta = { version: "v1", snapshot_etl: snapshot };
  if (format === "json") {
    return json({ data, meta }, { headers: { "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=43200", "Content-Disposition": "attachment; filename=transparencia_chile.json" } });
  }
  const header = "id,nombre_completo,cargo,partido_sigla,distrito_region,fuente,evidencia_etl";
  const body = data.map((row) => [row.id, row.nombre_completo, row.cargo, row.partido_sigla, row.distrito_region, row.fuente, row.evidencia_etl].map(csvCell).join(",")).join("\n");
  return new Response(`${header}\n${body}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "public, max-age=86400, s-maxage=86400, stale-while-revalidate=43200", "Content-Disposition": "attachment; filename=transparencia_chile.csv", "X-Content-Type-Options": "nosniff" } });
}

async function exportEntitiesFromR2(requestUrl: URL, env: Env, format: "csv" | "json") {
  const rows = await canonicalEntitiesFromR2(env);
  if (!rows) return null;
  const requestedLimit = Number(requestUrl.searchParams.get("limit") ?? 205);
  const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 205) : 205;
  const cargo = (requestUrl.searchParams.get("cargo") ?? "").trim().toLowerCase();
  const data = rows
    .filter((row) => row.kind === "person")
    .map(exportEntityRow)
    .filter((row) => !cargo || String(row.cargo).toLowerCase().includes(cargo))
    .sort((left, right) => String(left.nombre_completo ?? "").localeCompare(String(right.nombre_completo ?? ""), "es-CL") || String(left.id ?? "").localeCompare(String(right.id ?? "")))
    .slice(0, limit);
  return exportEntityResponse(data, format, "r2-catalog");
}

async function exportData(requestUrl: URL, env: Env) {
  const format = requestUrl.searchParams.get("format");
  if (format !== "csv" && format !== "json") return failure("MISSING_PARAMETERS", "Filtros obligatorios: format=csv o format=json.", 400);
  if (requestUrl.searchParams.get("dataset") === "funcionarios") return exportFuncionarios(requestUrl, env, format);
  if (!env.DB || !publicD1ReadsEnabled(env)) return await exportEntitiesFromR2(requestUrl, env, format) ?? dbUnavailable();
  const requestedLimit = Number(requestUrl.searchParams.get("limit") ?? 205);
  const limit = Number.isInteger(requestedLimit) ? Math.min(Math.max(requestedLimit, 1), 205) : 205;
  const cargo = (requestUrl.searchParams.get("cargo") ?? "").trim().toLowerCase();
  try {
    const rows = await env.DB.prepare("SELECT id, name, kind, attributes_json, source_ids_json FROM entities WHERE kind = ? ORDER BY name, id LIMIT ?").bind("person", 205).all<JsonRecord>();
    const data = (rows.results ?? []).map(exportEntityRow)
      .filter((row) => !cargo || String(row.cargo).toLowerCase().includes(cargo))
      .slice(0, limit);
    if (data.length > 0) return exportEntityResponse(data, format, "worker-d1");
  } catch {
    // El catálogo R2 es el release público validado y evita que el agotamiento
    // de rows_read convierta una exportación de lectura en un 503.
  }
  return await exportEntitiesFromR2(requestUrl, env, format) ?? dbUnavailable();
}

async function exportFuncionarios(requestUrl: URL, env: Env, format: "csv" | "json") {
  const limitValue = Number(requestUrl.searchParams.get("limit") ?? 100);
  const limit = Number.isInteger(limitValue) ? Math.min(Math.max(limitValue, 1), 500) : 100;
  const pageValue = Number(requestUrl.searchParams.get("page") ?? 1);
  const page = Number.isInteger(pageValue) ? Math.max(1, Math.min(pageValue, 100_000)) : 1;
  const sourceUrl = new URL(requestUrl);
  sourceUrl.searchParams.set("page", String(page));
  sourceUrl.searchParams.set("limit", String(limit));
  // The complete national directory is published as a paginated R2 index.
  // Keep D1 only as a rescue path for an unavailable R2 release; exporting a
  // block must never start with COUNT/SELECT over the 1.2M-row table.
  const r2Response = await listFuncionariosFromR2(sourceUrl, env);
  const response = r2Response.status < 500
    ? r2Response
    : await listFuncionariosFromD1(sourceUrl, env) ?? r2Response;
  if (!response.ok) return response;
  const payload = await response.json() as JsonRecord;
  const data = Array.isArray(payload.data) ? payload.data as JsonRecord[] : [];
  const filename = `funcionarios-bloque-${String(page).padStart(5, "0")}`;
  if (format === "json") {
    return json({ data, meta: { ...(payload.meta as JsonRecord ?? {}), export: "segmentada", block: page } }, {
      headers: { "Cache-Control": "public, max-age=300, s-maxage=3600", "Content-Disposition": `attachment; filename=${filename}.json` },
    });
  }
  const columns = ["id", "nombre_completo", "cargo", "organo_nombre", "tipo_contrato", "estamento", "remuneracion_bruta_mensual", "fecha_ingreso"];
  const body = data.map((row) => columns.map((column) => csvCell(row[column])).join(",")).join("\n");
  return new Response(`${columns.join(",")}\n${body}\n`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "public, max-age=300, s-maxage=3600", "Content-Disposition": `attachment; filename=${filename}.csv`, "X-Content-Type-Options": "nosniff" } });
}

async function listSources(requestUrl: URL, env: Env) {
  // El inventario y el estado de publicación ya se generan en R2. Usarlos
  // primero evita repetir una consulta al catálogo D1 en cada expiración de
  // caché y mantiene la página de fuentes disponible durante un agotamiento
  // de rows_read.
  const published = await listSourcesFromR2(requestUrl, env);
  if (published) return published;
  // Operational monitoring must never fall back to D1: an absent R2 catalog
  // is an unavailable release, not permission to read a second data store.
  if (requestUrl.searchParams.get("r2Only") === "1") return dbUnavailable();
  if (!env.DB || !publicD1ReadsEnabled(env)) return dbUnavailable();
  try {
    const rows = await env.DB.prepare(`
      SELECT
        sources.*,
        source_state.status AS state_status,
        source_state.record_count AS state_record_count,
        source_state.checksum_sha256 AS state_checksum_sha256,
        source_state.generated_at AS state_generated_at,
        source_state.last_success_at AS state_last_success_at,
        source_state.published_version AS state_published_version
      FROM sources
      LEFT JOIN source_state ON source_state.source_id = sources.id
      ORDER BY sources.id
    `).all<JsonRecord>();
    const data = (rows.results ?? []).map((row) => {
      const stateCount = Number(row.state_record_count ?? 0);
      const stateStatus = String(row.state_status ?? "");
      const archiveOnly = stateStatus === "archive_only";
      // source_state es el contador de publicación validado por el ETL. No
      // volver a contar records aquí: el histórico puede superar el millón
      // de filas y ese COUNT(*) por fuente agota rápidamente el cupo diario
      // gratuito de D1 cuando el catálogo se consulta repetidamente.
      const recordCount = stateCount;
      const status = archiveOnly ? "partial" : recordCount > 0 ? "connected" : "unavailable";
      return {
        ...row,
        state_status: undefined,
        state_record_count: undefined,
        state_checksum_sha256: undefined,
        state_generated_at: undefined,
        state_last_success_at: undefined,
        state_published_version: undefined,
        recordCount,
        status,
        checksumSha256: row.state_checksum_sha256 ?? null,
        lastUpdated: row.state_last_success_at ?? row.state_generated_at ?? null,
        lastUpdatedKind: row.state_last_success_at ? "source-success" : row.state_generated_at ? "release" : "unknown",
        publishedVersion: row.state_published_version ?? null,
        statusDetail: archiveOnly
          ? "Histórico íntegro en R2; se consulta bajo demanda para preservar capacidad en D1."
          : recordCount > 0 ? "Datos cargados desde D1" : "Sin datos publicados.",
      };
    });
    return success(data, { total: data.length }, { self: requestUrl.toString() });
  } catch {
    // El catálogo R2 mantiene el estado de las fuentes disponible aunque el
    // límite diario de D1 esté temporalmente agotado. No repetir otra consulta
    // a D1 en este camino, porque sólo aumentaría rows_read sin recuperar el
    // servicio.
    return await listSourcesFromR2(requestUrl, env) ?? dbUnavailable();
  }
}

async function listSourcesFromR2(requestUrl: URL, env: Env) {
  const [inventory, health, transferRelease, lakeCatalog] = await Promise.all([
    r2Json<{ sources?: JsonRecord[] }>(env.PUBLIC_DATA, "projections/sources-v1/source-inventory.json"),
    r2Json<{ sources?: Record<string, JsonRecord> }>(env.PUBLIC_DATA, "projections/sources-v1/source-health.json"),
    r2Json<TransferApiManifest>(env.PUBLIC_DATA, "projections/transferencias-v1/manifest.json"),
    r2Json<{ sources?: JsonRecord[]; partitions?: JsonRecord[] }>(env.PUBLIC_DATA, "catalog/v1/manifest.json"),
  ]);
  if (!inventory?.sources?.length && !health?.sources) return null;
  // El inventario histórico conserva dos identificadores que ya no deben
  // aparecer como fuentes separadas: `ley19862` es el alias antiguo de
  // `ley-19862`, y `transparencia-activa` es un catálogo legado del portal
  // que no tiene un release publicado en el lake. Si se dejan pasar ambos,
  // la landing muestra 13 fuentes y dos estados "sin conexión" aunque el
  // universo publicado sea el de 12 fuentes con datos.
  const canonicalSourceId = (value: string) => {
    if (value === "ley19862") return "ley-19862";
    return value;
  };
  const legacyInventoryIds = new Set(["transparencia-activa"]);
  const inventoryById = new Map<string, JsonRecord>();
  for (const source of inventory?.sources ?? []) {
    const rawId = String(source.id ?? "");
    if (!rawId || legacyInventoryIds.has(rawId)) continue;
    const id = canonicalSourceId(rawId);
    inventoryById.set(id, { ...(inventoryById.get(id) ?? {}), ...source, id });
  }
  const healthById = new Map<string, JsonRecord>();
  for (const [rawId, state] of Object.entries(health?.sources ?? {})) {
    if (legacyInventoryIds.has(rawId)) continue;
    const id = canonicalSourceId(rawId);
    healthById.set(id, { ...(healthById.get(id) ?? {}), ...state });
  }
  const lakePartitionsBySource = new Map<string, JsonRecord[]>();
  for (const partition of lakeCatalog?.partitions ?? []) {
    const sourceId = String(partition.sourceId ?? "");
    if (!sourceId) continue;
    const partitions = lakePartitionsBySource.get(sourceId) ?? [];
    partitions.push(partition);
    lakePartitionsBySource.set(sourceId, partitions);
  }
  const lakeSourcesById = new Map<string, JsonRecord>();
  for (const source of lakeCatalog?.sources ?? []) {
    const sourceId = String(source.id ?? "");
    if (sourceId) lakeSourcesById.set(sourceId, source);
  }
  const ids = [...new Set([...inventoryById.keys(), ...healthById.keys()])].sort();
  const labels: Record<string, string> = {
    camara: "Cámara", chilecompra: "ChileCompra OCDS", cplt: "Transparencia Activa CPLT",
    contraloria: "Contraloría General", dipres: "DIPRES", ine: "INE Censo 2024",
    infolobby: "InfoLobby", infoprobidad: "InfoProbidad", "ley-19862": "Ley 19.862",
    senado: "Senado", servel: "SERVEL", sinim: "SINIM",
  };
  // Ley 19.862 mantiene un catálogo histórico separado del release paginado
  // que sirve /api/v1/transferencias. El catálogo de salud puede quedar
  // atrasado después de una publicación incremental; el manifest completo es
  // la autoridad para total, checksum y fecha pública, y además evita D1.
  const currentTransferRelease = isCompleteTransferManifest(transferRelease) ? transferRelease : null;
  const data = ids.map((id) => {
    const source = inventoryById.get(id) ?? {};
    const state = healthById.get(id) ?? {};
    const isTransferSource = id === "ley-19862";
    const lakePartitions = lakePartitionsBySource.get(id) ?? [];
    const lakeSource = lakeSourcesById.get(id) ?? {};
    const hasPublishedLake = lakePartitions.length > 0;
    const aggregateOnly = id === "dipres";
    const recordCount = isTransferSource && currentTransferRelease
      ? currentTransferRelease.totalRows
      : hasPublishedLake
        ? lakePartitions.reduce((total, partition) => total + Number(partition.recordCount ?? 0), 0)
      : Number(state.recordCount ?? source.recordCount ?? 0);
    const stateStatus = hasPublishedLake
      ? String(lakeSource.status ?? "partial")
      : String(state.status ?? source.status ?? "unavailable");
    const components = publicSourceComponents(id, state, lakePartitionsBySource);
    const lastSuccessAt = state.lastSuccessAt ?? state.last_success_at ?? null;
    const releaseGeneratedAt = state.updatedAtKind === "release" ? state.generatedAt ?? null : null;
    const lastUpdated = isTransferSource && currentTransferRelease
      ? currentTransferRelease.generatedAt
      : lastSuccessAt ?? releaseGeneratedAt;
    const lastUpdatedKind = isTransferSource && currentTransferRelease
      ? "release"
      : lastSuccessAt
        ? "source-success"
        : releaseGeneratedAt
          ? "release"
          : "unknown";
    return {
      ...source,
      id,
      label: source.label ?? labels[id] ?? id,
      recordCount,
      status: stateStatus === "archive_only" || stateStatus === "partial" ? "partial" : recordCount > 0 ? "connected" : "unavailable",
      checksumSha256: isTransferSource && currentTransferRelease
        ? currentTransferRelease.checksumSha256
        : state.checksumSha256 ?? source.indexChecksumSha256 ?? null,
      lastUpdated,
      lastUpdatedKind,
      dataScope: aggregateOnly ? "aggregate" : "individual-or-event",
      queryable: !aggregateOnly,
      queryableCount: aggregateOnly ? 0 : recordCount,
      ...(isTransferSource ? { queryRoute: "/api/v1/transferencias" } : {}),
      statusDetail: aggregateOnly
        ? "Datos agregados de presupuesto y ejecución; no corresponde a un buscador de personas."
        : isTransferSource && currentTransferRelease
          ? `El explorador de Transferencias consulta el release publicado de ${recordCount.toLocaleString("es-CL")} registros; la cobertura frente al catálogo general aún no está conciliada.`
        : stateStatus === "archive_only"
        ? "Histórico íntegro en R2; se consulta bajo demanda."
        : hasPublishedLake && stateStatus === "partial"
          ? `El catálogo declara ${recordCount} registros, pero el release es parcial. La consulta sólo entrega particiones verificadas.`
          : recordCount > 0 ? "Datos publicados en el lake." : "Sin datos publicados.",
      ...(components ? { components } : {}),
    };
  });
  return success(data, { total: data.length }, { self: requestUrl.toString() });
}

function svgResponse(title: string) {
  const safe = title.replace(/[<&>\"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[char] ?? char);
  const body = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#0d1929"/><text x="80" y="250" fill="#63c5da" font-family="Arial,sans-serif" font-size="34" font-weight="700">EL CAMBIÓMETRO</text><text x="80" y="330" fill="#f8fafc" font-family="Arial,sans-serif" font-size="46" font-weight="700">${safe}</text></svg>`;
  return new Response(body, { headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=3600, s-maxage=86400", "X-Content-Type-Options": "nosniff" } });
}

function validateOfficials(url: URL) {
  const query = (url.searchParams.get("query") ?? "").trim();
  const contrato = url.searchParams.get("contrato") ?? "Todos";
  const sortBy = url.searchParams.get("sortBy") ?? "sueldo_desc";
  if (query.length > 80 || (query.length > 0 && query.length < 2)) return "La busqueda debe tener entre 2 y 80 caracteres.";
  if (!/^(?:Todos|[a-z0-9][a-z0-9_-]{0,159})$/.test(url.searchParams.get("muni") ?? url.searchParams.get("organismo") ?? "Todos")) return "Organismo invalido.";
  if (!["Todos", "Planta", "Contrata", "Honorarios", "CodigoTrabajo", "Codigo del Trabajo", "Código del Trabajo"].includes(contrato)) return "Tipo de contrato invalido.";
  if (!["sueldo_desc", "sueldo_asc", "horas_extras_desc", "nombre_asc", "nombre_desc"].includes(sortBy)) return "Orden invalido.";
  return null;
}

async function requestSubmission(request: Request, env: Env) {
  if (env.READ_ONLY_PREVIEW === "1") return failure("READ_ONLY_PREVIEW", "El preview remoto sólo permite lecturas.", 503);
  if (!env.DB) return dbUnavailable();
  let body: JsonRecord;
  try { body = await request.json() as JsonRecord; } catch { return failure("INVALID_BODY", "El cuerpo debe ser JSON válido.", 400); }
  const tipo = typeof body.tipo === "string" ? body.tipo : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const descripcion = typeof body.descripcion === "string" ? body.descripcion.trim() : "";
  const nombre = typeof body.nombre === "string" ? body.nombre.trim().slice(0, 120) : "";
  const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";
  if (!new Set(["rectificacion", "cancelacion", "oposicion", "acceso", "informacion", "otro"]).has(tipo)) return failure("INVALID_TYPE", "Tipo de solicitud no válido.", 400);
  if (!/^[^@\s]{1,120}@[^@\s]{1,120}\.[A-Za-z]{2,}$/.test(email)) return failure("INVALID_EMAIL", "Correo electrónico no válido.", 400);
  if (descripcion.length < 10 || descripcion.length > 4000) return failure("INVALID_DESCRIPTION", "La descripción debe tener entre 10 y 4000 caracteres.", 400);
  if (body.website) return failure("SPAM_DETECTED", "Solicitud rechazada.", 400);
  if (!turnstileToken) return failure("TURNSTILE_REQUIRED", "Completa el desafío de verificación para enviar la solicitud.", 400);
  if (turnstileToken.length > 2048) return failure("TURNSTILE_INVALID", "El desafío de verificación no es válido.", 400);
  if (!env.TURNSTILE_SECRET_KEY) return failure("TURNSTILE_NOT_CONFIGURED", "La verificación anti-bots no está configurada. Intenta más tarde.", 503);

  const remoteIp = request.headers.get("CF-Connecting-IP") ?? "";
  const turnstileBody = new FormData();
  turnstileBody.set("secret", env.TURNSTILE_SECRET_KEY);
  turnstileBody.set("response", turnstileToken);
  if (remoteIp) turnstileBody.set("remoteip", remoteIp);
  let turnstileResult: { success?: boolean };
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: turnstileBody,
    });
    turnstileResult = await response.json() as { success?: boolean };
  } catch {
    return failure("TURNSTILE_UNAVAILABLE", "No fue posible validar el desafío. Intenta nuevamente.", 503);
  }
  if (!turnstileResult.success) return failure("TURNSTILE_FAILED", "El desafío de verificación expiró o no fue válido. Complétalo nuevamente.", 400);
  if (!env.EMAIL) return failure("EMAIL_NOT_CONFIGURED", "El canal de correo no está configurado. Intenta más tarde.", 503);

  const ipDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${env.TURNSTILE_SECRET_KEY}:${remoteIp || "unknown"}`));
  const ipHash = Array.from(new Uint8Array(ipDigest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const result = await env.DB.prepare("INSERT INTO data_requests (tipo, nombre, email, descripcion, ip_hash, estado) VALUES (?, ?, ?, ?, ?, 'recibida')").bind(tipo, nombre, email, descripcion, ipHash).run();
  const id = result.meta?.last_row_id ?? null;
  const escapeHtml = (value: string) => value.replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char] ?? char);
  try {
    await env.EMAIL.send({
      to: PRIVACY_REQUEST_RECIPIENT,
      from: { email: PRIVACY_REQUEST_SENDER, name: "El Cambiómetro" },
      replyTo: email,
      subject: `Solicitud de privacidad #${id ?? "nueva"} · ${tipo}`,
      text: `Tipo: ${tipo}\nNombre: ${nombre || "No informado"}\nCorreo: ${email}\n\n${descripcion}`,
      html: `<h2>Nueva solicitud de privacidad</h2><p><strong>Tipo:</strong> ${escapeHtml(tipo)}</p><p><strong>Nombre:</strong> ${escapeHtml(nombre || "No informado")}</p><p><strong>Correo:</strong> ${escapeHtml(email)}</p><p><strong>Descripción:</strong></p><p>${escapeHtml(descripcion).replace(/\n/g, "<br>")}</p>`,
    });
  } catch {
    return json({ data: { id, estado: "recibida", notificacion: "pendiente" } }, { status: 202, headers: { "Cache-Control": "no-store" } });
  }
  return json({ data: { id, estado: "recibida", notificacion: "enviada" } }, { status: 201, headers: { "Cache-Control": "no-store" } });
}

const STATIC_SLICE_PREFIXES = ["/data/cruces/", "/data/remuneraciones-38bis/", "/data/transferencias/", "/data/remuneraciones-unified/"] as const;
const STATIC_SLICE_MANIFEST_KEY = "projections/static-site-v1/manifest.json";
const sliceManifestCache = new WeakMap<object, { at: number; entries: Map<string, string> }>();

async function loadSliceManifest(env: Env): Promise<Map<string, string> | null> {
  if (!env.PUBLIC_DATA) return null;
  const cached = sliceManifestCache.get(env.PUBLIC_DATA);
  if (cached && Date.now() - cached.at < 60_000) return cached.entries;
  const object = await env.PUBLIC_DATA.get(STATIC_SLICE_MANIFEST_KEY).catch(() => null);
  if (!object) return null;
  const manifest = await object.json().catch(() => null) as { files?: Array<{ path?: string; key?: string }> } | null;
  if (!manifest?.files?.length) return null;
  const entries = new Map<string, string>();
  for (const file of manifest.files) {
    if (typeof file?.path === "string" && typeof file?.key === "string") entries.set(file.path, file.key);
  }
  sliceManifestCache.set(env.PUBLIC_DATA, { at: Date.now(), entries });
  return entries;
}

/**
 * Slices estáticos publicados en el release-manifest de R2. Si el flag está
 * apagado o el archivo no está en el manifiesto, se delega al asset de Pages
 * (fetch al origen), así la migración es reversible por configuración.
 */
async function serveStaticDataSlice(path: string, env: Env): Promise<Response | null> {
  if (env.STATIC_DATA_FROM_R2 !== "1") return null;
  if (!STATIC_SLICE_PREFIXES.some((prefix) => path.startsWith(prefix))) return null;
  const entries = await loadSliceManifest(env);
  const key = entries?.get(`public${path}`);
  if (!key || !env.PUBLIC_DATA) return null;
  const object = await env.PUBLIC_DATA.get(key).catch(() => null);
  if (!object) return null;
  const body = await object.arrayBuffer();
  return new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: JSON_HEADERS });
    if (request.method === "GET" && STATIC_SLICE_PREFIXES.some((prefix) => path.startsWith(prefix))) {
      const served = await serveStaticDataSlice(path, env).catch(() => null);
      if (served) return served;
      // Sin flag o sin entrada en el manifiesto, responde el asset de Pages:
      // la ruta nunca debe degradar a un 404 del Worker.
      return fetch(request);
    }
    if (path === "/api/push") return request.method === "GET" ? json({ enabled: false }) : failure("METHOD_NOT_ALLOWED", "Método no permitido.", 405);
    if (path === "/api/og/site") return svgResponse("Transparencia pública de Chile");
    if (path.startsWith("/api/og/")) return svgResponse("Ficha pública");
    if (path === "/api/csp-report") return request.method === "POST" ? json({ ok: true }, { status: 202, headers: { "Cache-Control": "no-store" } }) : failure("METHOD_NOT_ALLOWED", "Método no permitido.", 405);
    if (path === "/api/v1/requests") return request.method === "POST" ? requestSubmission(request, env) : failure("METHOD_NOT_ALLOWED", "Método no permitido.", 405);
    if (request.method !== "GET") return failure("METHOD_NOT_ALLOWED", "Método no permitido.", 405);
    if (path === "/api/v1/search") {
      const limited = await rateLimit(request, env, "search");
      return limited ?? cachedPublicGet(request, async () => {
        const r2 = await searchFromR2(url, env);
        return r2.status < 500 ? r2 : databaseSafe(search(url, env));
      });
    }
    if (path === "/api/v1/transferencias") {
      const limited = await rateLimit(request, env, "transferencias");
      return limited ?? listTransferencias(url, env);
    }
    if (path === "/api/directorio" || path === "/api/v1/entities") {
      const limited = await rateLimit(request, env, "entities");
      return limited ?? cachedPublicGet(request, () => listEntities(url, env));
    }
    if (path === "/api/v1/records") {
      const limited = await rateLimit(request, env, "records");
      return limited ?? cachedPublicGet(request, async () => {
        // Los releases de gastos son completos, versionados y ya están en R2.
        // Consultarlos primero evita consumir rows_read de D1 y mantiene el
        // contrato público disponible cuando la cuota gratuita se agota.
        const expenseSource = url.searchParams.get("source")?.startsWith("gastos_");
        const expenseKind = url.searchParams.get("kind") === "expense";
        if (expenseSource || expenseKind) {
          // Prefer bounded month shards whenever their index is published.
          // The canonical lake path can otherwise turn one monthly request
          // into a wide historical scan and hit the Worker CPU limit.
          const r2 = await listExpensesFromR2(url, env);
          const r2Payload = r2 ? await r2.clone().json().catch(() => null) as { meta?: JsonRecord } | null : null;
          if (r2 && r2Payload?.meta?.sourceBackend === "r2-months") return r2;

          // El lake es la proyección canónica y puede contener más histórico
          // que el subconjunto estático usado como respaldo de compatibilidad.
          // Sólo usamos el subconjunto si el lake no tiene filas publicadas;
          // de lo contrario, una consulta podía mostrar 2.500 gastos aunque
          // el catálogo R2 declarara 6.517.
          if (expenseSource) {
            const lake = await listRecordsFromR2(url, env);
            const lakePayload = lake ? await lake.clone().json().catch(() => null) as { meta?: JsonRecord } | null : null;
            if (lake && lakePayload?.meta?.sourceBackend === "r2-lake" && Number(lakePayload.meta.publishedRows ?? 0) > 0) return lake;
          }
          if (r2) return r2;
        }
        // Any source with a published R2 snapshot must be served from that
        // versioned release before considering D1. This keeps normal browse
        // and search traffic off the free D1 rows_read budget while retaining
        // D1 as a compatibility fallback for sources without a usable R2
        // projection.
        if (url.searchParams.get("source")?.trim()) {
          const r2 = await listRecordsFromR2(url, env);
          if (r2 && r2.status < 500) return r2;
        }
        return databaseSafe(listRecords(url, env));
      });
    }
    if (path === "/api/v1/relations") {
      const limited = await rateLimit(request, env, "relations");
      return limited ?? cachedPublicGet(request, () => databaseSafe(listRelations(url, env)));
    }
    if (path === "/api/v1/crosses") {
      const limited = await rateLimit(request, env, "crosses");
      return limited ?? cachedPublicGet(request, () => databaseSafe(listRelations(url, env, true)));
    }
    if (path === "/api/v1/alertas") return success([]);
    if (path === "/api/v1/commercial/keys") return failure("COMMERCIAL_API_UNAVAILABLE", "La API comercial no está disponible.", 503);
    if (path === "/api/v1/health") return health(env);
    if (path === "/api/v1/health/data") {
      return health(env);
    }
    if (path === "/api/v1/sources") {
      const limited = await rateLimit(request, env, "sources");
      return limited ?? cachedPublicGet(request, () => databaseSafe(listSources(url, env)));
    }
    if (path === "/api/v1/export") {
        const limited = await rateLimit(request, env, "export");
        return limited ?? cachedPublicGet(request, () => databaseSafe(exportData(url, env)));
      }
    if (path === "/api/funcionarios" || path === "/api/v1/funcionarios") {
      const invalid = validateOfficials(url);
      if (invalid) return failure("INVALID_QUERY", invalid, 400);
      const limited = await rateLimit(request, env, "funcionarios");
      if (limited) return limited;
      // El universo nacional vive en el índice paginado de R2. Consultar D1
      // primero obliga a contar/leer hasta 1,2M filas y puede agotar el cupo
      // gratuito de rows_read antes de llegar al release canónico. R2 es la
      // fuente pública; D1 sólo se habilita mediante ALLOW_PUBLIC_D1_READS=1.
      const requestedScope = normalized(url.searchParams.get("scope") ?? "");
      if (requestedScope === "all" && !url.searchParams.get("muni") && !url.searchParams.get("organismo")) {
        // `scope=all` must include both published R2 projections even when the
        // caller is listing without a text query. Returning the municipal
        // projection alone makes the API silently lose the central universe.
        const combined = await listAllFuncionariosFromR2(url, env);
        if (combined.status < 500) return combined;
      }
      const datasetRoot = requestedScope === "central" ? "funcionarios-central-v1" : "funcionarios-v1";
      const r2 = await listFuncionariosFromR2(url, env, datasetRoot);
      if (r2.status < 500) {
        // Mantiene la proyección municipal como contrato principal. Cuando
        // una búsqueda nominal no encuentra nada allí, consulta la proyección
        // central separada, sin mezclar ambos universos ni tocar D1.
        if (datasetRoot === "funcionarios-v1" && requestedScope === "" && !url.searchParams.get("muni") && !url.searchParams.get("organismo")
          && (url.searchParams.get("query") ?? url.searchParams.get("q"))?.trim()) {
          try {
            const payload = await r2.clone().json() as { meta?: { total?: number } };
            if (Number(payload.meta?.total ?? 0) === 0) {
              const central = await listFuncionariosFromR2(url, env, "funcionarios-central-v1");
              if (central.status < 500) return central;
            }
          } catch {
            // Se conserva la respuesta municipal si el cuerpo no es JSON.
          }
        }
        return r2;
      }
      const d1 = await listFuncionariosFromD1(url, env);
      return d1 ?? r2;
    }
    if (path.startsWith("/api/v1/politico/")) {
      return cachedPublicGet(request, async () => {
        const id = decodeURIComponent(path.split("/").at(-1) ?? "");
        let row: JsonRecord | null = null;
        if (env.DB && publicD1ReadsEnabled(env)) {
          try {
            row = await env.DB.prepare("SELECT * FROM politicos WHERE id = ? LIMIT 1").bind(id).first<JsonRecord>();
          } catch {
            // A partially migrated or briefly locked legacy table must not turn
            // the public roster endpoint into a 500 when the compact seed can
            // still serve the canonical politician identity.
            row = null;
          }
        }
        // The current ETL publishes canonical people in `entities`; the legacy
        // `politicos` table may be empty while migrations are being rolled out.
        // Keep the public legacy contract available from the compact roster,
        // while records/evidence continue to come from D1/R2 endpoints.
        if (!row) {
          const seed = POLITICOS_SEED.find((candidate) => candidate.id === id);
          if (seed) {
            row = {
              id: seed.id,
              nombre_completo: seed.nombre_completo,
              cargo: seed.cargo,
              partido_id: seed.partido_id,
              distrito_region: seed.distrito_region,
              numero_distrito: seed.numero_distrito ?? null,
            };
          }
        }
        return row
          ? success(politico(row), { id, snapshot_etl: { generatedAtChile: row.updated_at ?? "Agosto 2026" } }, { self: url.toString() })
          : failure("NOT_FOUND", "Político no encontrado.", 404, { id });
      });
    }
    if (path.startsWith("/api/v1/entities/")) {
      return cachedPublicGet(request, async () => {
        const id = decodeURIComponent(path.split("/").at(-1) ?? "");
        let row: JsonRecord | null = null;
        const d1Enabled = Boolean(env.DB && publicD1ReadsEnabled(env));
        if (d1Enabled) {
          row = await env.DB!.prepare("SELECT * FROM entities WHERE id = ? LIMIT 1").bind(id).first<JsonRecord>();
        } else {
          const rows = await canonicalEntitiesFromR2(env);
          row = rows?.find((candidate) => String(candidate.id ?? "") === id) ?? null;
        }
        return row
          ? success(entity(row), { id }, { self: url.toString() })
          : failure(d1Enabled || env.PUBLIC_DATA ? "NOT_FOUND" : "DATABASE_UNAVAILABLE", d1Enabled || env.PUBLIC_DATA ? "Entidad no encontrada." : "La entidad no está disponible temporalmente.", d1Enabled || env.PUBLIC_DATA ? 404 : 503, { id });
      });
    }
    return failure("NOT_FOUND", "Ruta no encontrada.", 404);
  },
};
