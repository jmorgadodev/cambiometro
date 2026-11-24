/**
 * Misiones al extranjero y pasajes aéreos nacionales publicados por el Senado.
 *
 * Fuentes oficiales (Strapi, web-back.senado.cl):
 * - foreign-missions   → 1.591 misiones. `monto` es entero o "-" en registros antiguos.
 * - domestic-air-tickets → 26.703 pasajes. NO publica monto. NO publicar `ip`/`usuario`.
 *
 * Reglas semánticas (revocación de la exclusión del 24-11-2026):
 * - El monto de una misión jamás se usa como valor de un pasaje, ni al revés.
 * - Un monto "-"/ausente/no entero se conserva como `null` con `montoEstado: 'no_publicado'`.
 * - Las misiones no traen ID oficial de persona: su atribución es nominal sin vínculo (confidence 0).
 * - Los pasajes sí traen `unidad_ejecutora` oficial: atribución por ejecutor (confidence 0.99).
 */

const API_BASE = "https://web-back.senado.cl";
export const SENADO_MISIONES_URL = `${API_BASE}/api/transparency/foreign-missions`;
export const SENADO_PASAJES_URL = `${API_BASE}/api/transparency/domestic-air-tickets`;

const USER_AGENT = "Cambiometro-ETL/1.0 (+https://cambiometro.impulsacv.cl)";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PAGES = 200;

/** NFD, sin diacriticos, minusculas y espacios colapsados. */
export function normalizarMatchNombre(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function nombreDesdeSenado({ nombre, appaterno, apmaterno } = {}) {
  return [nombre, appaterno, apmaterno]
    .map((parte) => String(parte ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Acepta YYYY-MM-DD y DD/MM/YYYY (formato chileno de la Cámara). */
export function normalizarFecha(value) {
  const texto = String(value ?? "").trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const chilena = texto.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (chilena) return `${chilena[3]}-${chilena[2].padStart(2, "0")}-${chilena[1].padStart(2, "0")}`;
  return "";
}

export function periodoDesde({ fecha = "", ano, mes } = {}) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha.slice(0, 7);
  const anno = Number(ano);
  const mess = Number(mes);
  if (Number.isSafeInteger(anno) && anno >= 1900 && Number.isSafeInteger(mess) && mess >= 1 && mess <= 12) {
    return `${anno}-${String(mess).padStart(2, "0")}`;
  }
  return null;
}

/**
 * Sólo un entero no negativo es monto publicado. "-" (registros antiguos),
 * decimales, negativos y texto libre quedan como no publicado, nunca como cero.
 */
export function parseMontoSenado(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0
      ? { montoClp: value, montoEstado: "publicado" }
      : { montoClp: null, montoEstado: "no_publicado" };
  }
  const texto = String(value ?? "").trim();
  if (/^\d+$/.test(texto) || /^\d{1,3}(?:\.\d{3})+$/.test(texto)) {
    const monto = Number(texto.replace(/\./g, ""));
    if (Number.isSafeInteger(monto)) return { montoClp: monto, montoEstado: "publicado" };
  }
  return { montoClp: null, montoEstado: "no_publicado" };
}

function attributesOf(entry) {
  if (entry && typeof entry === "object" && entry.attributes && typeof entry.attributes === "object") {
    return { id: entry.id, ...entry.attributes };
  }
  return entry && typeof entry === "object" ? entry : {};
}

async function fetchJson(url, fetchImpl) {
  let lastError;
  for (let intento = 1; intento <= 3; intento += 1) {
    try {
      const response = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 403 || response.status === 429) throw new Error(`SENADO_VIAJES_BLOCKED:${response.status}`);
      if (!response.ok) throw new Error(`SENADO_VIAJES_HTTP:${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (/^SENADO_VIAJES_(BLOCKED|HTTP)/.test(String(error?.message ?? ""))) throw error;
      if (intento < 3) await new Promise((resolve) => setTimeout(resolve, 250 * intento));
    }
  }
  throw lastError;
}

/**
 * Recorre todas las páginas del endpoint. Falla explícitamente si el total
 * declarado por la fuente no coincide con las filas descargadas: nunca se
 * entregan resultados parciales como si fueran el universo completo.
 */
export async function fetchPaginatedSenado({ endpointUrl, pageSize = 500, fetchImpl = fetch } = {}) {
  if (!endpointUrl) throw new Error("SENADO_VIAJES_URL_REQUIRED");
  if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new Error("SENADO_VIAJES_PAGE_SIZE_INVALID");
  const filas = [];
  let pageCount = null;
  let page = 1;

  while (page <= MAX_PAGES) {
    const url = new URL(endpointUrl);
    url.searchParams.set("pagination[pageSize]", String(pageSize));
    url.searchParams.set("pagination[page]", String(page));
    const payload = await fetchJson(url.toString(), fetchImpl);
    const bloque = payload?.data;
    if (!Array.isArray(bloque?.data) || !bloque?.meta?.pagination) throw new Error("SENADO_VIAJES_SCHEMA");
    const pagination = bloque.meta.pagination;
    const total = Number(pagination.total);
    const paginas = Number(pagination.pageCount);
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(paginas) || paginas < 1) {
      throw new Error("SENADO_VIAJES_PAGINATION_INVALID");
    }
    if (pageCount === null) pageCount = paginas;
    else if (paginas !== pageCount) throw new Error("SENADO_VIAJES_PAGINATION_CHANGED");

    filas.push(...bloque.data);
    if (page >= pageCount) {
      if (filas.length !== total) throw new Error(`SENADO_VIAJES_PAGINATION_INCOMPLETE:${filas.length}/${total}`);
      break;
    }
    if (bloque.data.length !== pageSize) throw new Error(`SENADO_VIAJES_SHORT_PAGE:${page}:${bloque.data.length}`);
    page += 1;
  }
  if (page > MAX_PAGES) throw new Error("SENADO_VIAJES_PAGE_LIMIT");
  return filas;
}

export function normalizarMisionSenado(entry, { url = SENADO_MISIONES_URL } = {}) {
  const a = attributesOf(entry);
  const id = Number(entry?.id);
  if (!Number.isSafeInteger(id)) throw new Error("SENADO_MISION_ID_INVALID");
  const nombre = nombreDesdeSenado(a);
  const fecha = normalizarFecha(a.fecha_ida ?? a.fecha_regreso);
  const { montoClp, montoEstado } = parseMontoSenado(a.monto);
  return {
    id: `senado-misiones-${id}`,
    fuente: "senado_misiones",
    matchNombre: normalizarMatchNombre(nombre),
    nombre,
    fecha,
    destino: String(a.destino ?? "").trim() || null,
    objeto: String(a.objeto ?? "").trim() || null,
    tipo: "Misión al extranjero",
    financiadoPor: null,
    montoClp,
    montoEstado,
    periodo: periodoDesde({ fecha, ano: a.ano, mes: a.mes }),
    url,
    // La fuente no publica un identificador oficial de persona.
    atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
  };
}

export function normalizarPasajeSenado(entry, { url = SENADO_PASAJES_URL } = {}) {
  const a = attributesOf(entry);
  const id = Number(entry?.id);
  if (!Number.isSafeInteger(id)) throw new Error("SENADO_PASAJE_ID_INVALID");
  const nombre = nombreDesdeSenado(a);
  const fecha = normalizarFecha(a.fecha);
  const unidadEjecutora = Number.isSafeInteger(Number(a.unidad_ejecutora)) && a.unidad_ejecutora !== null && a.unidad_ejecutora !== ""
    ? Number(a.unidad_ejecutora)
    : null;
  return {
    id: `senado-pasajes-${id}`,
    fuente: "senado_pasajes",
    matchNombre: normalizarMatchNombre(nombre),
    nombre,
    fecha,
    destino: String(a.origendestino ?? "").trim() || null,
    objeto: null,
    tipo: "Pasaje aéreo nacional",
    financiadoPor: null,
    unidadEjecutora,
    // La fuente no publica monto: jamás se infiere desde una misión.
    montoClp: null,
    montoEstado: "no_publicado",
    periodo: periodoDesde({ fecha, ano: a.ano, mes: a.mes }),
    url,
    atribucion: { method: "official_senate_executor_id", confidence: 0.99 },
  };
}

export async function fetchMisionesSenado({ endpointUrl = SENADO_MISIONES_URL, pageSize = 500, fetchImpl = fetch } = {}) {
  const filas = await fetchPaginatedSenado({ endpointUrl, pageSize, fetchImpl });
  return filas.map((fila) => normalizarMisionSenado(fila, { url: endpointUrl }));
}

export async function fetchPasajesSenado({ endpointUrl = SENADO_PASAJES_URL, pageSize = 500, fetchImpl = fetch } = {}) {
  const filas = await fetchPaginatedSenado({ endpointUrl, pageSize, fetchImpl });
  return filas.map((fila) => normalizarPasajeSenado(fila, { url: endpointUrl }));
}
