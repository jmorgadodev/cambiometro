/**
 * Viajes del Senado: misiones al extranjero, pasajes aéreos nacionales y el
 * detalle de viáticos publicado por el portal de transparencia (tipo=200).
 *
 * Fuentes oficiales:
 * - foreign-missions    → misión internacional. `monto` es entero o "-" en filas antiguas.
 * - domestic-air-tickets → pasaje aéreo nacional. NO publica monto.
 * - tramitación tipo=200 → "Detalle de viáticos". El monto es VIÁTICO, nunca costo total.
 *
 * Reglas semánticas:
 * - Un pasaje jamás se cuenta como misión; los grupos "pasaje" y "viaje" nunca se deduplican entre sí.
 * - `-`/ausente/no entero nunca es cero. El cero real sólo se informa si la fuente lo escribe.
 * - `destinoNormalizado` no inventa ciudad: país sensible → precision 'pais'.
 * - `motivoExplicado` no inventa objetivos: normaliza mayúsculas y expande siglas conocidas.
 * - Nunca se publican `ip` ni `usuario`: los registros se construyen campo por campo.
 *
 * Los catálogos y la deduplicación viven aquí para que el conector de la Cámara
 * y el script de construcción usen exactamente las mismas reglas.
 */

import { createHash } from "node:crypto";

const API_BASE = "https://web-back.senado.cl";
export const SENADO_MISIONES_URL = `${API_BASE}/api/transparency/foreign-missions`;
export const SENADO_PASAJES_URL = `${API_BASE}/api/transparency/domestic-air-tickets`;
export const SENADO_VIATICOS_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=informeTransparencia&mo=transparencia&tipo=200";
/** 2018-2026 publican la tabla "Detalle de viáticos" con monto en $; 2006-2017 usan otro formato. */
export const SENADO_VIATICOS_ANIOS = Object.freeze(
  Array.from({ length: 9 }, (_, indice) => 2018 + indice),
);
export const SENADO_VIATICOS_ANIOS_NO_DISPONIBLES = Object.freeze(
  Array.from({ length: 12 }, (_, indice) => 2006 + indice),
);
/** tipo=201 del mismo portal: pasajes nacionales; se documenta, no se incorpora al snapshot. */
export const SENADO_PASAJES_NACIONALES_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=informeTransparencia&mo=transparencia&tipo=201";

export const TIPO_VIAJE = Object.freeze({
  MISION_INTERNACIONAL: "mision_internacional",
  VIAJE_TRANSPARENCIA_LOBBY: "viaje_transparencia_lobby",
  PASAJE_AEREO_NACIONAL: "pasaje_aereo_nacional",
  OTRO_DESPLAZAMIENTO: "otro_desplazamiento",
});
export const NATURALEZA_MONTO = Object.freeze({
  VIATICO: "viatico",
  COSTO_TOTAL: "costo_total",
  PASAJE: "pasaje",
  ALOJAMIENTO: "alojamiento",
  OTRO: "otro",
  NO_INFORMADO: "no_informado",
});
export const ESTADO_MONTO = Object.freeze({
  INFORMADO_CERO: "informado_cero",
  NO_PUBLICADO: "no_publicado",
  NO_DISPONIBLE: "no_disponible",
  RESERVADO: "reservado",
  INFORMADO: "informado",
});
/** Agrupación visual del panel: nunca mezcla un pasaje con un viaje ni un viático con un costo total. */
export const GRUPO_VISUAL = Object.freeze({
  MISION_INTERNACIONAL: "mision_internacional",
  VIAJE_NACIONAL: "viaje_nacional",
  PASAJE_AEREO: "pasaje_aereo",
  VIATICO: "viatico",
  REGISTRO_LOBBY: "registro_lobby",
  OTRO: "otro",
});

const USER_AGENT = "Cambiometro-ETL/1.0 (+https://cambiometro.impulsacv.cl)";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PAGES = 200;

/* ------------------------------------------------------------------ texto */

const DIACRITICOS = /[\u0300-\u036f]/g;

export function normalizarMatchNombre(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(DIACRITICOS, "")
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

/** El portal de tramitación escribe "APELLIDOS, NOMBRE"; la API, "NOMBRE APELLIDOS". */
export function clavePersona(value) {
  return normalizarMatchNombre(value)
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(" ");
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

/** Sólo una fecha calendario completa y plausible se considera válida. */
export function fechaCompletaValida(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ""))) return null;
  const [anno, mes, dia] = String(value).split("-").map(Number);
  if (anno < 1900 || anno > new Date().getUTCFullYear() + 1) return null;
  const fechaUTC = new Date(Date.UTC(anno, mes - 1, dia));
  if (fechaUTC.getUTCFullYear() !== anno || fechaUTC.getUTCMonth() !== mes - 1 || fechaUTC.getUTCDate() !== dia) return null;
  return String(value);
}

/**
 * Campos cronológicos derivados. La duración es inclusiva (días calendario
 * cubiertos) y sólo existe si ambas fechas son válidas y salida <= regreso.
 * `fecha` se conserva intacta: los valores inválidos de la fuente no se
 * reescriben, simplemente no generan rango.
 */
export function datosCronologicos({ fecha, fechaRegreso } = {}) {
  const fechaSalida = fechaCompletaValida(fecha);
  const regreso = fechaCompletaValida(fechaRegreso);
  if (!fechaSalida || !regreso || fechaSalida > regreso) {
    return { fechaSalida: null, fechaRegreso: null, duracionDias: null };
  }
  const duracionDias = Math.round((Date.parse(regreso) - Date.parse(fechaSalida)) / 86_400_000) + 1;
  return { fechaSalida, fechaRegreso: regreso, duracionDias };
}

/** Derivado de tipo + naturaleza del monto, sin cruzar categorías. */
export function grupoVisualViaje({ tipo, naturalezaMonto } = {}) {
  if (tipo === TIPO_VIAJE.PASAJE_AEREO_NACIONAL) return GRUPO_VISUAL.PASAJE_AEREO;
  if (tipo === TIPO_VIAJE.MISION_INTERNACIONAL) return GRUPO_VISUAL.MISION_INTERNACIONAL;
  if (tipo === TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY) {
    // Los viáticos del Senado llegan sin monto ('-') pero siguen siendo viáticos;
    // un registro de lobby con costo total informado es otra categoría.
    return [NATURALEZA_MONTO.VIATICO, NATURALEZA_MONTO.NO_INFORMADO].includes(naturalezaMonto)
      ? GRUPO_VISUAL.VIATICO
      : GRUPO_VISUAL.REGISTRO_LOBBY;
  }
  if (tipo === TIPO_VIAJE.OTRO_DESPLAZAMIENTO) {
    return naturalezaMonto === NATURALEZA_MONTO.VIATICO ? GRUPO_VISUAL.VIATICO : GRUPO_VISUAL.VIAJE_NACIONAL;
  }
  return GRUPO_VISUAL.OTRO;
}

/** Ficha pública del API: el filtro por id devuelve exclusivamente ese registro. */
export function urlFichaApiSenado(endpointUrl, id) {
  if (!endpointUrl) return null;
  const url = new URL(endpointUrl);
  url.searchParams.set("filters[id][$eq]", String(id));
  return url.toString();
}

/**
 * El portal de tramitación (tipo=200) publica la tabla por año pero NO un
 * enlace por fila ni un parámetro de registro verificable. No se fabrica una
 * URL con un hash interno: cuando no hay enlace oficial la ficha queda sin url.
 */
export function urlFichaTramitacionSenado() {
  return null;
}

/** Documento por año que realmente contiene la fila; es procedencia, no enlace de registro. */
export function urlDocumentoViaticos(url = SENADO_VIATICOS_URL, anno = null) {
  const objetivo = new URL(url);
  if (anno !== null && anno !== undefined && anno !== "") {
    objetivo.searchParams.set("anno", String(anno));
    objetivo.searchParams.set("mesid", "0");
  }
  return objetivo.toString();
}

/* ------------------------------------------------------------- destinos */

/** Clave de catálogo: sin tildes ni puntuación, en mayúsculas. */
export function claveCatalogo(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(DIACRITICOS, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

/** Países verificables tal como los escribe el Senado (incluye alias históricos). */
const PAISES = [
  ["ALEMANIA", "Alemania"], ["ARGENTINA", "Argentina"], ["BELGICA", "Bélgica"],
  ["BRASIL", "Brasil"], ["CANADA", "Canadá"], ["CHILE", "Chile"], ["CHINA", "China"],
  ["CHINA,REP.POPULARHONGKONG", "China / Hong Kong"], ["COLOMBIA", "Colombia"],
  ["COREA DEL SUR", "Corea del Sur"], ["COSTA RICA", "Costa Rica"], ["CUBA", "Cuba"],
  ["DINAMARCA", "Dinamarca"], ["ECUADOR", "Ecuador"], ["EGIPTO", "Egipto"],
  ["EE.UU.", "Estados Unidos"], ["ESTADOS UNIDOS", "Estados Unidos"], ["ESPANA", "España"],
  ["FINLANDIA", "Finlandia"], ["FRANCIA", "Francia"], ["GRAN BRETAÑA", "Reino Unido"],
  ["HONG KONG", "Hong Kong"], ["INDIA", "India"], ["INDONESIA", "Indonesia"],
  ["IRLANDA", "Irlanda"], ["ISRAEL", "Israel"], ["ITALIA", "Italia"], ["JAPON", "Japón"],
  ["MARRUECOS", "Marruecos"], ["MEXICO", "México"], ["NORUEGA", "Noruega"],
  ["NUEVA ZELANDIA", "Nueva Zelanda"], ["PAISES BAJOS", "Países Bajos"], ["PANAMA", "Panamá"],
  ["PARAGUAY", "Paraguay"], ["PERU", "Perú"], ["POLONIA", "Polonia"], ["PORTUGAL", "Portugal"],
  ["REINO UNIDO", "Reino Unido"], ["SINGAPUR", "Singapur"], ["SUECIA", "Suecia"],
  ["SUIZA", "Suiza"], ["TAILANDIA", "Tailandia"], ["TAIWAN", "Taiwán"], ["TURQUIA", "Turquía"],
  ["URUGUAY", "Uruguay"], ["VENEZUELA", "Venezuela"], ["VIETNAM", "Vietnam"],
];
/** Códigos IATA chilenos verificables (aeropuertos de la ruta doméstica publicada). */
const IATA = {
  ARI: "Arica", BBA: "Balmaceda", CPO: "Copiapó", CCP: "Concepción",
  IQQ: "Iquique", LSC: "La Serena", PMC: "Puerto Montt", PUQ: "Punta Arenas",
  SCL: "Santiago", ZAL: "Valdivia", ZCO: "Temuco", ZOS: "Osorno",
};
const CIUDADES = [
  ["ARICA", "Arica"], ["BUENOS AIRES", "Buenos Aires"], ["CONCEPCION", "Concepción"],
  ["COPIAPO", "Copiapó"], ["CIUDAD DE MEXICO", "Ciudad de México"], ["GINEBRA", "Ginebra"],
  ["IQUIQUE", "Iquique"], ["LA SERENA", "La Serena"], ["LONDRES", "Londres"],
  ["MADRID", "Madrid"], ["NUEVA YORK", "Nueva York"], ["OSORNO", "Osorno"],
  ["PARIS", "París"], ["PUERTO MONTT", "Puerto Montt"], ["PUNTA ARENAS", "Punta Arenas"],
  ["SANTIAGO", "Santiago"], ["TEMUCO", "Temuco"], ["VALDIVIA", "Valdivia"],
  ["WASHINGTON", "Washington"],
];
const PAISES_POR_CLAVE = new Map(PAISES.map(([clave, valor]) => [claveCatalogo(clave), valor]));
const CIUDADES_POR_CLAVE = new Map(CIUDADES.map(([clave, valor]) => [claveCatalogo(clave), valor]));

export function normalizarDestino(value) {
  const destinoOriginal = String(value ?? "").trim() || null;
  if (!destinoOriginal) {
    return { destinoOriginal: null, destinoNormalizado: null, precisionDestino: "no_informado" };
  }
  const partes = destinoOriginal.split(/[\/:]+/).map((parte) => parte.trim()).filter(Boolean);
  const ciudadesDeRuta = partes.map((parte) => {
    const clave = claveCatalogo(parte);
    return IATA[clave] ?? CIUDADES_POR_CLAVE.get(clave) ?? null;
  });
  if (partes.length > 1 && ciudadesDeRuta.every(Boolean)) {
    return {
      destinoOriginal,
      destinoNormalizado: ciudadesDeRuta.join(" → "),
      precisionDestino: "ruta",
    };
  }
  if (partes.length === 1) {
    const clave = claveCatalogo(partes[0]);
    if (IATA[clave] || CIUDADES_POR_CLAVE.has(clave)) {
      return { destinoOriginal, destinoNormalizado: IATA[clave] ?? CIUDADES_POR_CLAVE.get(clave), precisionDestino: "ciudad" };
    }
    if (PAISES_POR_CLAVE.has(clave)) {
      return { destinoOriginal, destinoNormalizado: PAISES_POR_CLAVE.get(clave), precisionDestino: "pais" };
    }
  }
  // Texto libre: se conserva sin inferir una ciudad que la fuente no dio.
  return { destinoOriginal, destinoNormalizado: destinoOriginal, precisionDestino: "texto" };
}

/* -------------------------------------------------------------- motivos */

export function claveMotivo(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(DIACRITICOS, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

const EXPLICACIONES = new Map([
  ["EXAMEN PERIODICO UNIVERSAL DE CHILE ANTE EL CONSEJO DE DD HH",
    "Participación en la evaluación periódica de derechos humanos de Chile ante el Consejo de Derechos Humanos"],
  ["CONFERENCIA INTERNACIONAL DEL TRABAJO OIT",
    "Conferencia Internacional del Trabajo de la Organización Internacional del Trabajo"],
]);

const SIGLAS = [
  [/\bDD\.?\s*H\.?H\.?\b/gi, "Derechos Humanos"],
  [/\bOIT\b/gi, "Organización Internacional del Trabajo"],
  [/\bONU\b/gi, "Naciones Unidas"],
  [/\bOEA\b/gi, "Organización de los Estados Americanos"],
  [/\bUNICEF\b/gi, "Fondo de las Naciones Unidas para la Infancia"],
  [/\bUNESCO\b/gi, "Organización de las Naciones Unidas para la Educación, la Ciencia y la Cultura"],
  [/\bCEPAL\b/gi, "Comisión Económica para América Latina y el Caribe"],
];

const NOMBRES_PROPIOS = [
  ...PAISES.map(([, valor]) => valor),
  ...CIUDADES.map(([, valor]) => valor),
  "Chile", "Consejo de Derechos Humanos", "Derechos Humanos", "Naciones Unidas",
  "Organización de los Estados Americanos", "Organización Internacional del Trabajo",
].sort((a, b) => b.length - a.length);

const CORRECCIONES = [
  [/\bInvitacion\b/gi, "Invitación"], [/\bReunion\b/gi, "Reunión"],
  [/\bInformacion\b/gi, "Información"], [/\bCooperacion\b/gi, "Cooperación"],
  [/\bOrganizacion\b/gi, "Organización"], [/\bPeriodico\b/gi, "Periódico"],
  [/\bAmerica\b/gi, "América"], [/\bMexico\b/gi, "México"],
];

function esMayusculas(texto) {
  const letras = String(texto).match(/[\p{L}]/gu) ?? [];
  if (!letras.length) return false;
  return letras.filter((letra) => letra === letra.toUpperCase()).length / letras.length > 0.8;
}

function capitalizarFrases(texto) {
  return texto.replace(/(^|[.!?;:]\s+)(\p{L})/gu, (_, separador, letra) => separador + letra.toUpperCase());
}

function capitalizarNombresPropios(texto) {
  let resultado = texto;
  for (const nombre of NOMBRES_PROPIOS) {
    const patron = new RegExp(`\\b${nombre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi");
    resultado = resultado.replace(patron, nombre);
  }
  for (const [patron, reemplazo] of CORRECCIONES) resultado = resultado.replace(patron, reemplazo);
  return resultado;
}

export function gestionInvitacionDesdeMotivo(motivo) {
  const coincidencia = String(motivo ?? "").match(/(INVITACI[OÓ]N|INVITADO|CONVITE)[^.;]{0,120}/i);
  return coincidencia ? coincidencia[0].trim() : null;
}

export function normalizarMotivo(value) {
  const motivoOriginal = String(value ?? "").trim() || null;
  if (!motivoOriginal) return { motivoOriginal: null, motivoExplicado: null };
  const clave = claveMotivo(motivoOriginal);
  if (EXPLICACIONES.has(clave)) {
    return { motivoOriginal, motivoExplicado: EXPLICACIONES.get(clave) };
  }
  let explicado = motivoOriginal;
  for (const [patron, expansion] of SIGLAS) explicado = explicado.replace(patron, expansion);
  if (esMayusculas(motivoOriginal)) {
    explicado = capitalizarNombresPropios(capitalizarFrases(explicado.toLowerCase()));
  }
  return { motivoOriginal, motivoExplicado: explicado.trim() };
}

/* --------------------------------------------------------------- montos */

/**
 * Sólo un entero no negativo es monto informado. "-" (filas antiguas),
 * decimales, negativos y texto libre quedan sin monto, nunca como cero.
 */
export function parseMontoSenado(value, { naturaleza = NATURALEZA_MONTO.COSTO_TOTAL, ausente = ESTADO_MONTO.NO_PUBLICADO } = {}) {
  if (typeof value === "number") {
    if (Number.isSafeInteger(value) && value >= 0) {
      return {
        montoClp: value,
        montoEstado: value === 0 ? ESTADO_MONTO.INFORMADO_CERO : ESTADO_MONTO.INFORMADO,
        naturalezaMonto: naturaleza,
      };
    }
    return { montoClp: null, montoEstado: ausente, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
  }
  const texto = String(value ?? "").trim();
  if (/^(reservado|informe reservado)$/i.test(texto)) {
    return { montoClp: null, montoEstado: ESTADO_MONTO.RESERVADO, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
  }
  if (/^\d+$/.test(texto) || /^\d{1,3}(?:\.\d{3})+$/.test(texto)) {
    const monto = Number(texto.replace(/\./g, ""));
    if (Number.isSafeInteger(monto)) {
      return {
        montoClp: monto,
        montoEstado: monto === 0 ? ESTADO_MONTO.INFORMADO_CERO : ESTADO_MONTO.INFORMADO,
        naturalezaMonto: naturaleza,
      };
    }
  }
  return { montoClp: null, montoEstado: ausente, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
}

/* ------------------------------------------------------------ transito */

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
 * Recorre todas las páginas del endpoint y falla si el total declarado no
 * coincide con las filas descargadas: nunca entrega resultados parciales.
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

function procedencia(fuente, idFuente, url) {
  return [{ fuente, idFuente: String(idFuente), url, duplicadoDe: null }];
}

function montoPorFuente(fuente, monto) {
  return [{
    fuente,
    naturalezaMonto: monto.naturalezaMonto,
    montoClp: monto.montoClp,
    montoEstado: monto.montoEstado,
  }];
}

export function normalizarMisionSenado(entry, { url = SENADO_MISIONES_URL } = {}) {
  const a = attributesOf(entry);
  const id = Number(entry?.id);
  if (!Number.isSafeInteger(id)) throw new Error("SENADO_MISION_ID_INVALID");
  const nombre = nombreDesdeSenado(a);
  const fecha = normalizarFecha(a.fecha_ida ?? a.fecha_regreso);
  const monto = parseMontoSenado(a.monto, { naturaleza: NATURALEZA_MONTO.COSTO_TOTAL, ausente: ESTADO_MONTO.NO_PUBLICADO });
  const destino = normalizarDestino(a.destino);
  const motivo = normalizarMotivo(a.objeto);
  const fichaUrl = urlFichaApiSenado(url, id);
  return {
    id: `senado-misiones-${id}`,
    fuente: "senado_misiones",
    fuentes: procedencia("senado_misiones", id, fichaUrl),
    duplicadoDe: [],
    matchNombre: normalizarMatchNombre(nombre),
    clavePersona: clavePersona(nombre),
    nombre,
    fecha,
    ...datosCronologicos({ fecha, fechaRegreso: normalizarFecha(a.fecha_regreso) }),
    ...destino,
    ...motivo,
    // Alias de compatibilidad con el panel ya publicado.
    destino: destino.destinoOriginal,
    objeto: motivo.motivoOriginal,
    tipo: TIPO_VIAJE.MISION_INTERNACIONAL,
    grupoVisual: GRUPO_VISUAL.MISION_INTERNACIONAL,
    naturalezaMonto: monto.naturalezaMonto,
    montoClp: monto.montoClp,
    montoEstado: monto.montoEstado,
    montosPorFuente: montoPorFuente("senado_misiones", monto),
    financiador: null,
    financiadorTipo: "no_informado",
    gestionInvitacion: gestionInvitacionDesdeMotivo(motivo.motivoOriginal),
    periodo: periodoDesde({ fecha, ano: a.ano, mes: a.mes }),
    url: fichaUrl,
    // La fuente no publica identificador oficial de persona.
    atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
  };
}

export function normalizarPasajeSenado(entry, { url = SENADO_PASAJES_URL } = {}) {
  const a = attributesOf(entry);
  const id = Number(entry?.id);
  if (!Number.isSafeInteger(id)) throw new Error("SENADO_PASAJE_ID_INVALID");
  const nombre = nombreDesdeSenado(a);
  const fecha = normalizarFecha(a.fecha);
  const destino = normalizarDestino(a.origendestino);
  const unidadEjecutora = Number.isSafeInteger(Number(a.unidad_ejecutora)) && a.unidad_ejecutora !== null && a.unidad_ejecutora !== ""
    ? Number(a.unidad_ejecutora)
    : null;
  // La fuente no publica monto: el dato es 'no_disponible', nunca un cero ni un monto de misión.
  const monto = {
    montoClp: null,
    montoEstado: ESTADO_MONTO.NO_DISPONIBLE,
    naturalezaMonto: NATURALEZA_MONTO.PASAJE,
  };
  const fichaUrl = urlFichaApiSenado(url, id);
  return {
    id: `senado-pasajes-${id}`,
    fuente: "senado_pasajes",
    fuentes: procedencia("senado_pasajes", id, fichaUrl),
    duplicadoDe: [],
    matchNombre: normalizarMatchNombre(nombre),
    clavePersona: clavePersona(nombre),
    nombre,
    fecha,
    ...datosCronologicos({ fecha, fechaRegreso: null }),
    ...destino,
    destino: destino.destinoOriginal,
    motivoOriginal: null,
    motivoExplicado: null,
    objeto: null,
    tipo: TIPO_VIAJE.PASAJE_AEREO_NACIONAL,
    grupoVisual: GRUPO_VISUAL.PASAJE_AEREO,
    naturalezaMonto: monto.naturalezaMonto,
    montoClp: null,
    montoEstado: monto.montoEstado,
    montosPorFuente: montoPorFuente("senado_pasajes", monto),
    financiador: null,
    financiadorTipo: "no_informado",
    gestionInvitacion: null,
    unidadEjecutora,
    periodo: periodoDesde({ fecha, ano: a.ano, mes: a.mes }),
    url: fichaUrl,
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

/* --------------------------------------------------------- viáticos HTML */

const ENTIDADES = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  ntilde: "ñ", uuml: "ü", deg: "°",
};

function textoCelda(raw) {
  return String(raw ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entidad) => {
      if (entidad.startsWith("#")) {
        const codigo = entidad[1].toLowerCase() === "x" ? parseInt(entidad.slice(2), 16) : Number(entidad.slice(1));
        return Number.isSafeInteger(codigo) && codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : match;
      }
      return ENTIDADES[entidad.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * La tabla del portal tiene filas de pasajero (`<td colspan="6">`) seguidas de
 * una fila de detalle con la primera celda vacía. El HTML está mal cerrado, por
 * eso se agrupa por cada `<tr>` capturado hasta el primer `</tr>`.
 */
export function parseTablaViaticosSenado(html, { anno = null, url = SENADO_VIATICOS_URL } = {}) {
  const documentoUrl = urlDocumentoViaticos(url, anno);
  const texto = String(html ?? "").replace(/<!--[\s\S]*?-->/g, " ");
  const tablas = [...texto.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map((match) => match[1]);
  const tabla = tablas.find((candidata) => /Pasajero/i.test(candidata) && /Monto en \$/i.test(candidata));
  if (!tabla) throw new Error("SENADO_VIATICOS_TABLE_NOT_FOUND");

  const filas = [...tabla.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((match) => match[1]);
  const columnasOriginales = ["Pasajero", "Destino", "Fecha Ida", "Fecha Regreso", "Objeto del viaje", "Monto en $"];
  const registros = [];
  let pasajeroActual = null;

  for (const fila of filas) {
    const celdas = [...fila.matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)]
      .map((match) => ({ atributos: match[1], texto: textoCelda(match[2]) }));
    if (celdas.some((celda) => /Pasajero/i.test(celda.texto))) continue;
    const indicePasajero = celdas.findIndex((celda) => /colspan\s*=\s*["']?6/i.test(celda.atributos));
    if (indicePasajero >= 0 && celdas[indicePasajero].texto) pasajeroActual = celdas[indicePasajero].texto;
    const datos = celdas.filter((_, indice) => indice !== indicePasajero).map((celda) => celda.texto);
    if (datos.length < 6) continue;
    const [pasajeroCelda, destinoOriginal, fechaIda, fechaRegreso, motivo, montoOriginal] = datos;
    const nombre = (pasajeroActual && !pasajeroCelda ? pasajeroActual : pasajeroCelda || pasajeroActual || "");
    const fecha = normalizarFecha(fechaIda);
    if (!nombre || !destinoOriginal || !fecha) continue;

    const monto = parseMontoSenado(montoOriginal, { naturaleza: NATURALEZA_MONTO.VIATICO, ausente: ESTADO_MONTO.NO_PUBLICADO });
    const destino = normalizarDestino(destinoOriginal);
    const motivoNormalizado = normalizarMotivo(motivo);
    const hash = createHash("sha256")
      .update([nombre, destinoOriginal, fecha, motivo].join("|"))
      .digest("hex")
      .slice(0, 16);
    registros.push({
      id: `senado-viaticos-${hash}`,
      fuente: "senado_viaticos",
      fuentes: procedencia("senado_viaticos", `${anno ?? "s"}-${hash}`, documentoUrl),
      duplicadoDe: [],
      matchNombre: normalizarMatchNombre(nombre),
      clavePersona: clavePersona(nombre),
      nombre,
      fecha,
      ...datosCronologicos({ fecha, fechaRegreso: normalizarFecha(fechaRegreso) }),
      ...destino,
      destino: destino.destinoOriginal,
      ...motivoNormalizado,
      objeto: motivoNormalizado.motivoOriginal,
      tipo: TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY,
      grupoVisual: GRUPO_VISUAL.VIATICO,
      naturalezaMonto: monto.naturalezaMonto,
      montoClp: monto.montoClp,
      montoEstado: monto.montoEstado,
      montosPorFuente: montoPorFuente("senado_viaticos", monto),
      financiador: null,
      financiadorTipo: "no_informado",
      gestionInvitacion: gestionInvitacionDesdeMotivo(motivoNormalizado.motivoOriginal),
      periodo: periodoDesde({ fecha }),
      // La tabla por año es la procedencia; no hay enlace oficial por fila.
      url: urlFichaTramitacionSenado(),
      atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
      values: {
        Pasajero: nombre,
        Destino: destinoOriginal,
        "Fecha Ida": fechaIda,
        "Fecha Regreso": fechaRegreso,
        "Objeto del viaje": motivo,
        "Monto en $": montoOriginal,
      },
    });
  }
  return { registros, columnasOriginales, url: documentoUrl, anno };
}

export async function fetchViaticosSenado({
  anios = SENADO_VIATICOS_ANIOS,
  url = SENADO_VIATICOS_URL,
  fetchImpl = fetch,
} = {}) {
  const registros = [];
  const porAnio = {};
  for (const anno of anios) {
    const objetivo = new URL(url);
    objetivo.searchParams.set("anno", String(anno));
    objetivo.searchParams.set("mesid", "0");
    const respuesta = await fetchImpl(objetivo.toString(), {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (respuesta.status === 403 || respuesta.status === 429) throw new Error(`SENADO_VIATICOS_BLOCKED:${respuesta.status}`);
    if (!respuesta.ok) throw new Error(`SENADO_VIATICOS_HTTP:${respuesta.status}`);
    const html = await respuesta.text();
    if (/Attention Required!|cf-challenge|cf-error-details/i.test(html)) throw new Error("SENADO_VIATICOS_BLOCKED:challenge");
    const pagina = parseTablaViaticosSenado(html, { anno, url: objetivo.toString() });
    registros.push(...pagina.registros);
    porAnio[anno] = pagina.registros.length;
  }
  return { registros, porAnio, anios: [...anios] };
}

/* ------------------------------------------------------------ dedupe */

export function claveDeduplicacion(record) {
  const persona = record.clavePersona || clavePersona(record.nombre);
  const destino = claveCatalogo(record.destinoNormalizado ?? record.destinoOriginal ?? "");
  const motivo = claveMotivo(record.motivoOriginal ?? record.objeto ?? "");
  const grupo = record.tipo === TIPO_VIAJE.PASAJE_AEREO_NACIONAL ? "pasaje" : "viaje";
  return [grupo, persona, String(record.fecha ?? ""), destino, motivo].join("|");
}

const PRIORIDAD_FUENTE = {
  senado_misiones: 0,
  camara_viajes: 1,
  senado_pasajes: 2,
  senado_viaticos: 3,
};
const PRIORIDAD_TIPO = [
  TIPO_VIAJE.MISION_INTERNACIONAL,
  TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY,
  TIPO_VIAJE.OTRO_DESPLAZAMIENTO,
  TIPO_VIAJE.PASAJE_AEREO_NACIONAL,
];
const PRIORIDAD_NATURALEZA = [
  NATURALEZA_MONTO.VIATICO,
  NATURALEZA_MONTO.COSTO_TOTAL,
  NATURALEZA_MONTO.PASAJE,
  NATURALEZA_MONTO.ALOJAMIENTO,
  NATURALEZA_MONTO.OTRO,
  NATURALEZA_MONTO.NO_INFORMADO,
];

function montosDe(record) {
  if (Array.isArray(record.montosPorFuente) && record.montosPorFuente.length) return record.montosPorFuente;
  return [{
    fuente: record.fuente,
    naturalezaMonto: record.naturalezaMonto ?? NATURALEZA_MONTO.NO_INFORMADO,
    montoClp: record.montoClp ?? null,
    montoEstado: record.montoEstado ?? ESTADO_MONTO.NO_PUBLICADO,
  }];
}

/**
 * Un registro por clave persona+fecha+destino+objeto. Se conservan todas las
 * procedencias; los registros absorbidos se listan en `duplicadoDe` y sus
 * fuentes quedan marcadas con el id del registro canónico.
 */
export function deduplicarRegistros(records) {
  const entrada = Array.isArray(records) ? records : [];
  const ordenados = [...entrada].sort((a, b) =>
    (PRIORIDAD_FUENTE[a.fuente] ?? 99) - (PRIORIDAD_FUENTE[b.fuente] ?? 99)
    || String(a.id).localeCompare(String(b.id)));
  const grupos = new Map();
  for (const record of ordenados) {
    const clave = claveDeduplicacion(record);
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(record);
  }

  const unicos = [];
  for (const grupo of grupos.values()) {
    const canon = { ...grupo[0] };
    const absorbidos = grupo.slice(1);
    canon.fuentes = grupo.flatMap((record, indice) => {
      const procedencias = record.fuentes?.length
        ? record.fuentes
        : [{ fuente: record.fuente, idFuente: record.id, url: record.url }];
      // La procedencia original conserva duplicadoDe: null; las absorbidas
      // apuntan al id del registro canónico que las representa.
      return procedencias.map((procedencia) => ({
        ...procedencia,
        duplicadoDe: indice === 0 ? null : canon.id,
      }));
    });
    canon.duplicadoDe = absorbidos.map((record) => record.id);
    canon.montosPorFuente = grupo.flatMap(montosDe);
    // El enlace del hecho es el del registro canónico; si esa procedencia no
    // publica enlace directo, se usa el de otra procedencia del mismo hecho.
    canon.url = grupo.map((record) => record.url ?? null).find(Boolean) ?? null;

    const tipos = new Set(grupo.map((record) => record.tipo));
    canon.tipo = PRIORIDAD_TIPO.find((tipo) => tipos.has(tipo)) ?? TIPO_VIAJE.OTRO_DESPLAZAMIENTO;
    const naturalezas = new Set(canon.montosPorFuente.map((monto) => monto.naturalezaMonto));
    canon.naturalezaMonto = PRIORIDAD_NATURALEZA.find((naturaleza) => naturalezas.has(naturaleza))
      ?? NATURALEZA_MONTO.NO_INFORMADO;
    const principal = canon.montosPorFuente.find((monto) =>
      monto.naturalezaMonto === canon.naturalezaMonto && typeof monto.montoClp === "number");
    canon.montoClp = principal?.montoClp ?? null;
    canon.montoEstado = principal?.montoEstado
      ?? (canon.tipo === TIPO_VIAJE.PASAJE_AEREO_NACIONAL ? ESTADO_MONTO.NO_DISPONIBLE : ESTADO_MONTO.NO_PUBLICADO);
    canon.grupoVisual = grupoVisualViaje(canon);
    const conRango = grupo.find((record) =>
      record.fechaSalida && record.fechaRegreso && typeof record.duracionDias === "number");
    if (conRango && !(canon.fechaSalida && canon.fechaRegreso)) {
      canon.fechaSalida = conRango.fechaSalida;
      canon.fechaRegreso = conRango.fechaRegreso;
      canon.duracionDias = conRango.duracionDias;
    }

    canon.financiador = grupo.map((record) => record.financiador).find(Boolean) ?? null;
    canon.financiadoPor = canon.financiador;
    canon.financiadorTipo = canon.financiador
      ? (/c[aá]mara de diputados|senado/i.test(canon.financiador) ? "fiscal" : "externo")
      : "no_informado";
    canon.gestionInvitacion = grupo.map((record) => record.gestionInvitacion).find(Boolean) ?? null;
    canon.destino = canon.destinoOriginal ?? canon.destino ?? null;
    canon.objeto = canon.motivoOriginal ?? canon.objeto ?? null;
    unicos.push(canon);
  }
  return {
    registros: unicos,
    estadisticas: {
      registrosFuente: entrada.length,
      registrosUnicos: unicos.length,
      duplicadosAbsorbidos: entrada.length - unicos.length,
    },
  };
}

/** Verificación explícita: ningún campo interno de la fuente llega al snapshot. */
export function assertSinCamposInternos(registros) {
  const prohibidos = new Set(["ip", "usuario"]);
  for (const registro of registros) {
    for (const campo of Object.keys(registro)) {
      if (prohibidos.has(campo)) throw new Error(`SENADO_VIAJES_CAMPO_INTERNO:${campo}`);
    }
  }
  return true;
}
