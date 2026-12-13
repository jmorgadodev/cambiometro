/**
 * Contrato de Movimientos para la interfaz estática.
 *
 * El contenido se importa desde data/movimientos.json para que el build de
 * Pages consuma el snapshot que el ETL acaba de hidratar desde R2. El archivo
 * no contiene un catálogo duplicado ni datos generados manualmente.
 */
import { movementCommentaryExclusionReason, isDepartureMovementType, isBackedMovementSignal, isComparableAuthorityDeparture } from "./movement-signal-policy.mjs";
export { isDepartureMovementType } from "./movement-signal-policy.mjs";

import movimientosData from "../data/movimientos.json";
import movimientosScopePolicy from "../data/movimientos-scope-policy.json";

export type MovimientoTipo =
  | "renuncia" | "cese" | "remocion" | "cambio" | "cambio-puesto"
  | "enroque" | "cambio-mando" | "reasuncion" | "nombramiento"
  | "designacion" | "confirmacion" | "creacion" | "fallido" | "nombramiento-fallido";

export type MovimientoNivelFuente = "oficial" | "semioficial" | "prensa" | "senal_tercero";
export type MovimientoEstado = "verificado" | "verificado_oficial" | "corroborado" | "detectado" | "en_confirmacion";
export type MovimientoMotivoCategoria =
  | "No informado" | "Renuncia pedida por el Gobierno" | "Remoción"
  | "Contraloría/irregularidad" | "Conflictos internos" | "Conductas indebidas"
  | "Cambio dentro del gobierno" | "Cuestionamiento de gestión" | "Fin de período";

export interface MovimientoFuente {
  nivel: MovimientoNivelFuente;
  medio: string;
  url: string;
  fecha: string;
  titulo: string;
}

export interface MovimientoCgrInforme { numero: string; titulo: string; url: string; }

export interface MovimientoSaliente {
  nombre: string;
  fecha: string;
  fecha_inicio?: string;
  dias_en_cargo?: number | null;
  dias_en_cargo_origen?: "oficial" | "estimado";
  motivo_categoria: MovimientoMotivoCategoria;
  motivo_texto: string;
}

export interface MovimientoEntrante { nombre: string; fecha: string; }

export interface Movimiento {
  id: string;
  tipo_evento: MovimientoTipo;
  cargo: string;
  organismo: string;
  ministerio: string;
  region: string;
  salio?: MovimientoSaliente;
  entro?: MovimientoEntrante;
  cgr_informe?: MovimientoCgrInforme;
  dias_en_cargo?: number | null;
  dias_en_cargo_origen?: "oficial" | "estimado";
  decreto_url?: string;
  id_norma?: string;
  decreto_numero?: string;
  detectado_por?: string;
  documento_pendiente?: boolean;
  fuentes: MovimientoFuente[];
  estado: MovimientoEstado;
  fecha_deteccion: string;
  fecha_verificacion: string | null;
  fecha: string;
  fechaExacta: boolean;
  tipo: MovimientoTipo;
  organo: string;
  saliente?: string;
  entrante?: string;
  motivo: string;
  fuente?: string;
  verificado: boolean;
  review_note?: string;
  reemplazo_fecha_acreditada?: boolean;
  reemplazo_estado?: "fuente_oficial" | "fuente_publica" | "no_informado_en_fuentes_consultadas";
}

export const esMovimientoRespaldado = (movement: Pick<Movimiento, "estado">) =>
  ["verificado", "verificado_oficial", "corroborado"].includes(movement.estado);

/** Disponibilidad de una referencia, no una certificación del contenido del documento. */
export function movimientoOfficialEvidence(movement: Pick<Movimiento, "estado" | "fuentes" | "fecha_verificacion" | "decreto_url">) {
  const legalUrl = movement.decreto_url;
  const source = legalUrl ? movement.fuentes.find((item) => item.nivel === "oficial" && item.url === legalUrl) : undefined;
  const reviewedAt = Date.parse(movement.fecha_verificacion ?? "");
  const publishedAt = Date.parse(source?.fecha ?? "");
  let individualized = false;
  try {
    const url = new URL(legalUrl ?? "");
    individualized = url.protocol === "https:" && (
      ((url.hostname === "www.bcn.cl" || url.hostname === "bcn.cl") && url.pathname.startsWith("/leychile/") && /^\d+$/.test(url.searchParams.get("idNorma") ?? ""))
      || (url.hostname === "www.diariooficial.interior.gob.cl" && /^\/publicaciones\/.+\.pdf$/i.test(url.pathname))
    );
  } catch { /* Una URL ausente o genérica no acredita un acto individualizado. */ }
  const referenceAvailable = ["verificado", "verificado_oficial"].includes(movement.estado)
    && individualized && Number.isFinite(reviewedAt) && Number.isFinite(publishedAt) && reviewedAt >= publishedAt;
  return { referenceAvailable, verificationDate: referenceAvailable ? movement.fecha_verificacion : null };
}

export interface MovimientoSignal {
  signal_id: string;
  source_id: string;
  source_label: string;
  source_tier: "official" | "press" | "provisional";
  title: string;
  url: string | null;
  date: string | null;
  effective_date?: string | null;
  summary: string;
  detected_at: string;
  fase: "anunciado";
  status: "en_confirmacion" | "corroborado" | "verificado" | "verificado_oficial";
  alias_ids?: string[];
  reviewed_at?: string;
  review_note?: string;
  tipo: MovimientoTipo;
  person_name?: string;
  role?: string;
  ministry?: string;
  region?: string;
  related_sources?: Array<{
    source_id?: string;
    source_label?: string;
    source_tier?: string;
    label?: string;
    title?: string;
    url: string;
    date?: string | null;
  }>;
  verification?: {
    source_id: "ley-chile" | "diario-oficial";
    source_label?: string;
    url: string | null;
    date: string | null;
    title: string;
    reviewed_at?: string;
    effective_date?: string | null;
  };
  last_seen_at?: string;
}

/** Opinión sobre un posible ajuste de gabinete no equivale a una salida anunciada. */
export function isGenericCabinetCommentarySignal(
  signal: Partial<Pick<MovimientoSignal, "title" | "person_name">>,
): boolean {
  if (signal.person_name?.trim()) return false;
  const title = String(signal.title ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /\bcambio de gabinete\b/.test(title)
    && /\b(?:divide|insisten|insiste|necesidad|reajuste|descarto|negativa|cuestionamientos|llamados|portazo|proyecta|proyectan|respalda|respaldo|postergar|posterga|debate|pide|piden|exige|exigen)\b/.test(title);
}

export function isPublicMovementSignal(signal: Partial<Pick<MovimientoSignal, "title" | "person_name">>): boolean {
  return !movementCommentaryExclusionReason(signal) && !isGenericCabinetCommentarySignal(signal);
}

export function summarizeMovementPublicationCounts(
  movements: readonly Pick<Movimiento, "estado">[],
  signals: readonly (Pick<MovimientoSignal, "status"> & Partial<Pick<MovimientoSignal, "title" | "person_name">>)[],
) {
  const publicSignals = signals.filter(isPublicMovementSignal);
  return {
    backed: movements.filter(esMovimientoRespaldado).length
      + publicSignals.filter(isBackedMovementSignal).length,
    pending: movements.filter((movement) => movement.estado === "en_confirmacion").length
      + publicSignals.filter((signal) => signal.status === "en_confirmacion").length,
  };
}

export interface MovimientosPayload {
  version: string;
  pipeline: "etl_movimientos_autoridades";
  last_run: string;
  last_attempt_at?: string;
  last_success_at?: string;
  last_event_date?: string | null;
  frecuencia: string;
  stats: Record<string, number>;
  source_health?: Array<Record<string, unknown>>;
  signals?: MovimientoSignal[];
  movimientos: Movimiento[];
  checksum_sha256?: string;
  [key: string]: unknown;
}

export type MovimientoFreshnessState = "operativo" | "advertencia" | "sin_fuentes";

export interface MovimientoConnectorFreshness {
  id: string;
  label: string;
  tier: string;
  ok: boolean;
  status: number | null;
  checkedAt: string | null;
  error: string | null;
  checkedDaysAgo: number | null;
}

export interface MovimientoFreshnessSummary {
  state: MovimientoFreshnessState;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastEventDate: string | null;
  attemptDaysAgo: number | null;
  successDaysAgo: number | null;
  eventDaysAgo: number | null;
  connectors: MovimientoConnectorFreshness[];
  unavailableOfficial: MovimientoConnectorFreshness[];
}

function parseTimestamp(value: unknown): number | null {
  const timestamp = Date.parse(String(value ?? ""));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function daysSinceTimestamp(value: unknown, nowMs: number): number | null {
  const timestamp = parseTimestamp(value);
  if (timestamp === null) return null;
  return Math.max(0, Math.floor((nowMs - timestamp) / 86_400_000));
}

function daysSinceDate(value: unknown, nowMs: number): number | null {
  const date = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return daysSinceTimestamp(`${date}T12:00:00Z`, nowMs);
}

/**
 * Resume la frescura operacional sin mezclarla con la fecha efectiva del
 * movimiento. `fetchedAt` es la última consulta al conector; `lastEventDate`
 * es el último evento publicado por el dataset y puede ser anterior aunque el
 * proceso se haya ejecutado correctamente.
 */
export function summarizeMovementFreshness(
  input: Pick<MovimientosPayload, "last_attempt_at" | "last_success_at" | "last_event_date" | "source_health">,
  nowMs = Date.now(),
): MovimientoFreshnessSummary {
  const connectors = (input.source_health ?? []).map((source) => {
    const checkedAt = typeof source.fetchedAt === "string" ? source.fetchedAt : null;
    const statusValue = Number(source.status);
    return {
      id: String(source.id ?? "fuente"),
      label: String(source.label ?? source.id ?? "Fuente"),
      tier: String(source.tier ?? "unknown"),
      ok: source.ok === true,
      status: Number.isInteger(statusValue) ? statusValue : null,
      checkedAt,
      error: source.ok === true ? null : String(source.error ?? "No respondió"),
      checkedDaysAgo: daysSinceTimestamp(checkedAt, nowMs),
    } satisfies MovimientoConnectorFreshness;
  });
  const official = connectors.filter((source) => source.tier === "official");
  const unavailableOfficial = official.filter((source) => !source.ok);
  const state: MovimientoFreshnessState = official.length === 0
    ? "sin_fuentes"
    : unavailableOfficial.length === 0
      ? "operativo"
      : "advertencia";

  return {
    state,
    lastAttemptAt: input.last_attempt_at ?? null,
    lastSuccessAt: input.last_success_at ?? null,
    lastEventDate: input.last_event_date ?? null,
    attemptDaysAgo: daysSinceTimestamp(input.last_attempt_at, nowMs),
    successDaysAgo: daysSinceTimestamp(input.last_success_at, nowMs),
    eventDaysAgo: daysSinceDate(input.last_event_date, nowMs),
    connectors,
    unavailableOfficial,
  };
}

/**
 * Returns the most recent publication date carried by an evidence source or
 * announcement signal. This is intentionally separate from `last_event_date`:
 * a source can publish the confirmation after the effective date of the
 * movement. Keeping both dates avoids presenting a fresh source as a stale
 * event, or an announcement as an official appointment.
 */
export function latestMovementPublicationDate(
  movimientos: Array<Pick<Movimiento, "fuentes">>,
  signals: Array<Pick<MovimientoSignal, "date"> & Partial<Pick<MovimientoSignal, "title" | "person_name">>> = [],
): string | null {
  const dates = [
    ...movimientos.flatMap((movement) => movement.fuentes.map((source) => source.fecha)),
    ...signals.filter(isPublicMovementSignal).map((signal) => signal.date),
  ].filter((date): date is string => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date ?? ""))) return false;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
  });
  return dates.sort().at(-1) ?? null;
}

export const MOTIVOS_CATEGORIAS: MovimientoMotivoCategoria[] = [
  "No informado", "Renuncia pedida por el Gobierno", "Remoción", "Contraloría/irregularidad",
  "Conflictos internos", "Conductas indebidas", "Cambio dentro del gobierno",
  "Cuestionamiento de gestión", "Fin de período",
];

export const MOVIMIENTOS_TIPO_LABEL: Record<MovimientoTipo, string> = {
  renuncia: "Renuncia", cese: "Cese", remocion: "Remoción", cambio: "Cambio de puesto",
  "cambio-puesto": "Cambio de puesto", enroque: "Enroque", "cambio-mando": "Cambio de mando",
  reasuncion: "Reasunción", nombramiento: "Nombramiento", designacion: "Designación",
  confirmacion: "Confirmación", creacion: "Creación", fallido: "Nombramiento fallido",
  "nombramiento-fallido": "Nombramiento fallido",
};

export const MOVIMIENTOS_TIPO_COLOR: Record<MovimientoTipo, string> = {
  renuncia: "var(--alert)", cese: "var(--alert)", remocion: "var(--alert)",
  cambio: "var(--info)", "cambio-puesto": "var(--info)", enroque: "var(--info)",
  "cambio-mando": "var(--info)", reasuncion: "var(--info)", nombramiento: "var(--ok)",
  designacion: "var(--ok)", confirmacion: "var(--ok)", creacion: "var(--ok)",
  fallido: "var(--text-muted)", "nombramiento-fallido": "var(--text-muted)",
};

export const MOVIMIENTOS_TIPO_EMOJI: Record<MovimientoTipo, string> = {
  renuncia: "🚪", cese: "🚫", remocion: "🚫", cambio: "🔀", "cambio-puesto": "🔀",
  designacion: "✅", nombramiento: "✅", reasuncion: "🔄", confirmacion: "🔒",
  "cambio-mando": "🏛️", creacion: "🆕", enroque: "🔀", fallido: "⚠️",
  "nombramiento-fallido": "⚠️",
};

const payload = movimientosData as unknown as MovimientosPayload;
export const MOVIMIENTOS: Movimiento[] = payload.movimientos;
export const MOVIMIENTOS_PIPELINE_METADATA = {
  last_run: payload.last_run,
  last_attempt_at: payload.last_attempt_at,
  last_success_at: payload.last_success_at,
  last_event_date: payload.last_event_date,
  frecuencia: payload.frecuencia,
  stats: payload.stats,
  source_health: payload.source_health ?? [],
  signals: payload.signals ?? [],
};
export const MOVIMIENTOS_PUBLICATION_BLOCKED = !["validated", "validated_reference", "validated_reconciled"].includes(movimientosScopePolicy.status);

export const MOVIMIENTO_DOCUMENTO_PENDIENTE_DIAS = 30;

/**
 * A provisional announcement can be pending an official act for any length
 * of time. The >30d warning is only valid after thirty calendar days from
 * the event date; recent announcements must not be presented as overdue.
 */
export function isMovimientoDocumentoPendienteMayor30(
  movimiento: Pick<Movimiento, "documento_pendiente" | "fecha">,
  nowMs = Date.now(),
): boolean {
  if (!movimiento.documento_pendiente) return false;
  const eventMs = Date.parse(`${movimiento.fecha.slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(eventMs)
    && nowMs - eventMs >= MOVIMIENTO_DOCUMENTO_PENDIENTE_DIAS * 86_400_000;
}

/**
 * Resumen editorial de la Home, calculado desde el mismo snapshot que usa
 * /movimientos. La fecha de inicio del gobierno es parte del corte
 * metodológico; los conteos nunca se escriben a mano en la página.
 */
export const MOVIMIENTOS_GOBIERNO_DESDE = "2026-03-11";

const movimientosGobierno = MOVIMIENTOS.filter((movement) => movement.fecha >= MOVIMIENTOS_GOBIERNO_DESDE);
const esVerificado = (movement: Movimiento) => ["verificado", "verificado_oficial", "corroborado"].includes(movement.estado);
const esRenuncia = (movement: Movimiento) => movement.tipo_evento === "renuncia" || movement.tipo === "renuncia";
const fechaComoDiaUtc = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`);
const ultimoEvento = [
  ...movimientosGobierno.map((movement) => movement.fecha),
  ...(payload.signals ?? []).filter(isPublicMovementSignal).map((signal) => signal.effective_date ?? signal.date ?? ""),
].filter(Boolean).reduce((latest, date) => date > latest ? date : latest, "");
const ultimoCambioEfectivo = movimientosGobierno
  .filter(esVerificado)
  .reduce((latest, movement) => movement.fecha > latest ? movement.fecha : latest, "");
const ultimoCorte = payload.last_run?.slice(0, 10) ?? ultimoEvento;
const diasSinCambios = Number.isFinite(fechaComoDiaUtc(ultimoCorte)) && Number.isFinite(fechaComoDiaUtc(ultimoEvento))
  ? Math.max(0, Math.round((fechaComoDiaUtc(ultimoCorte) - fechaComoDiaUtc(ultimoEvento)) / 86_400_000))
  : 0;

export const MOVIMIENTOS_HOME_SUMMARY = {
  desde: MOVIMIENTOS_GOBIERNO_DESDE,
  total: movimientosGobierno.length + (payload.signals ?? []).filter(isPublicMovementSignal).length,
  salidas: movimientosGobierno.filter(movement => isComparableAuthorityDeparture({type:movement.tipo_evento ?? movement.tipo,role:movement.cargo})).length + (payload.signals ?? []).filter(signal => isPublicMovementSignal(signal) && isComparableAuthorityDeparture({type:signal.tipo,role:signal.role})).length,
  renuncias: movimientosGobierno.filter(esRenuncia).length + (payload.signals ?? []).filter((signal) => isPublicMovementSignal(signal) && signal.tipo === "renuncia").length,
  verificados: movimientosGobierno.filter(esVerificado).length + (payload.signals ?? []).filter((signal) => isPublicMovementSignal(signal) && isBackedMovementSignal(signal)).length,
  enConfirmacion: movimientosGobierno.filter((movement) => movement.estado === "en_confirmacion").length + (payload.signals ?? []).filter((signal) => isPublicMovementSignal(signal) && signal.status === "en_confirmacion").length,
  ultimoEvento,
  ultimoCambioEfectivo,
  ultimoCorte,
  diasSinCambios,
} as const;
