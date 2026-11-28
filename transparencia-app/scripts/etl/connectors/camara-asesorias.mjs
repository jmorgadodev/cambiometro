/**
 * Profesionales y períodos de prestación de la Cámara de Diputados.
 *
 * Fuente local prioritaria: data/personal-apoyo.json →
 * diputados[id].transparencia_camara.asesorias_externas (ya integrado).
 * Fuente web: https://www.camara.cl/transparencia/asesoriasexternasgral.aspx
 *
 * Cada fila publicada es un período mensual (`registroTipo: 'periodo'`):
 * `Monto` es el pago informado del mes (`pagos_mensuales`), nunca un valor
 * contractual acumulado. Los informes/formularios son documentos de ese
 * período, no asesorías ni períodos nuevos. El contenido de los documentos
 * accesibles se intenta leer del archivo real; si no hay texto legible se
 * deja `contenidoEstado: 'no_disponible'` sin deducir materia ni especialidad.
 * Ningún enlace publicado apunta a `/fuentes/`.
 * El portal puede responder 403/desafío Cloudflare: se reporta bloqueo sin
 * fabricar filas; el snapshot local conserva lo ya verificado.
 */

import { createHash } from "node:crypto";
import { externalText } from "../safe-text.mjs";
import { linkCamaraExternalAdvisories } from "../camara-external-advisories.mjs";
import {
  contenidoDesdeBytes,
  esUrlFuentes,
  sinContenidoParaDocumento,
} from "./senado-asesorias.mjs";

export { esUrlFuentes } from "./senado-asesorias.mjs";

export const CAMARA_ASESORIAS_URL = "https://www.camara.cl/transparencia/asesoriasexternasgral.aspx";

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TIMEOUT_MS = 30_000;
const MESES = {
  enero: "01", febrero: "02", marzo: "03", abril: "04", mayo: "05", junio: "06",
  julio: "07", agosto: "08", septiembre: "09", octubre: "10", noviembre: "11", diciembre: "12",
};
const JURIDICA = /\b(spa|s\.?a\.?|srl|ltda|limitada|eirl|sociedad|fundacion|fundación|empresa|consultores|consultoría|asociacion|asociación|corporacion|corporación)\b/i;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
export function normalizarMatchNombre(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** "febrero 2026" → "2026-02"; null si la etiqueta no es un mes publicado. */
export function periodoDesdeEtiqueta(value) {
  const texto = normalizarMatchNombre(value);
  const mes = Object.entries(MESES).find(([nombre]) => texto.includes(nombre))?.[1];
  const anio = texto.match(/\b(20\d{2})\b/)?.[1];
  if (!mes || !anio) return null;
  return `${anio}-${mes}`;
}

export function tipoPersonaDesdeNombre(value) {
  return JURIDICA.test(normalizarMatchNombre(value)) ? "juridica" : "natural";
}

/** "Bobadilla M., Sergio" → "Sergio Bobadilla M." cuando no hay catálogo oficial. */
export function nombreDesdeCamara(value) {
  const texto = externalText(value);
  const coma = texto.indexOf(",");
  if (coma < 0) return texto;
  const apellidos = texto.slice(0, coma).trim();
  const nombres = texto.slice(coma + 1).trim();
  if (!apellidos || !nombres) return texto;
  return `${nombres} ${apellidos}`.replace(/\s+/g, " ").trim();
}

/** Monto mensual publicado. "-" o texto libre no se convierte en cero. */
export function parseMontoCamara(value) {
  const texto = String(value ?? "").trim();
  if (!texto) return null;
  const limpio = texto.replace(/^\$\s*/, "").replace(/\s+/g, "");
  if (!/^\d+$/.test(limpio) && !/^\d{1,3}(?:\.\d{3})+$/.test(limpio)) return null;
  const monto = Number(limpio.replaceAll(".", ""));
  return Number.isSafeInteger(monto) ? monto : null;
}

export function estadoReservaCamara(value) {
  const texto = externalText(value);
  if (!texto) return { estado: "no_disponible", causal: null };
  if (/sin\s*reserva/i.test(texto)) return { estado: "publico", causal: null };
  if (/reservad/i.test(texto)) {
    const causal = texto.match(/reservado\s*(?:por)?\s*:?\s*([\s\S]+)/i)?.[1]?.trim() ?? null;
    return { estado: "reservado", causal: causal || null };
  }
  return { estado: "no_disponible", causal: null };
}

function documentoVacio() {
  return {
    estado: "no_disponible",
    estadoPublicacion: "no_publicado",
    url: null,
    causal: null,
    ...sinContenidoParaDocumento(),
  };
}

function documentoDesdeUrl(url) {
  return url && !esUrlFuentes(url)
    ? { estado: "publico", estadoPublicacion: "publico", url, causal: null, ...sinContenidoParaDocumento() }
    : documentoVacio();
}

function hashId(partes) {
  return createHash("sha256").update(partes.join("|")).digest("hex").slice(0, 16);
}

function urlAbsoluta(href, base) {
  if (!href) return null;
  try {
    const destino = new URL(href, base);
    if (!/^https?:$/.test(destino.protocol) || esUrlFuentes(destino.toString())) return null;
    return destino.toString();
  } catch {
    return null;
  }
}

/**
 * Normaliza una fila del snapshot local o de la tabla web a un registro de
 * asesoría. `periodo` es el mes publicado; no se inventan fechas de inicio.
 */
export function normalizarFilaCamara({ values = {}, sourceLinks = [] } = {}, {
  diputadoId = null,
  nombreOficial = null,
  periodo = null,
  url = CAMARA_ASESORIAS_URL,
} = {}) {
  const asesor = externalText(values.Asesor ?? "");
  const diputado = externalText(values.Diputado ?? "");
  if (!asesor) throw new Error("CAMARA_ASESORIAS_ASESOR_REQUERIDO");
  const nombre = nombreOficial || nombreDesdeCamara(diputado);
  const monto = parseMontoCamara(values.Monto ?? "");
  const { estado, causal } = estadoReservaCamara(values["Reserva de Confidencialidad"] ?? "");
  const enlaces = (sourceLinks ?? []).map((href) => urlAbsoluta(href, url)).filter(Boolean);
  const contratoUrl = enlaces.find((href) => /docto|contrato/i.test(href)) ?? enlaces[0] ?? null;
  const formularioUrl = enlaces.find((href) => /formulario/i.test(href)) ?? null;
  const documentos = {
    contrato: documentoDesdeUrl(contratoUrl),
    formulario: documentoDesdeUrl(formularioUrl),
    informe: estado === "reservado"
      ? { estado: "reservado", estadoPublicacion: "reservado", url: null, causal, ...sinContenidoParaDocumento() }
      : documentoVacio(),
  };
  const estadoReserva = estado === "reservado" || documentos.informe.estado === "reservado"
    ? "reservado"
    : estado === "publico" || contratoUrl || formularioUrl ? "publico" : "no_disponible";
  const folio = externalText(values.Folio ?? "");
  const hash = hashId([diputadoId, periodo, folio, asesor, values.Monto]);
  return {
    id: `camara-asesorias-${folio ? `${folio}-` : ""}${hash}`,
    fuente: "camara_asesorias",
    camara: "camara",
    registroTipo: "periodo",
    politicoMatchNombre: nombre ? normalizarMatchNombre(nombre) : null,
    asesorNombre: asesor,
    tipoPersona: tipoPersonaDesdeNombre(asesor),
    materia: null,
    fechaInicio: null,
    fechaTermino: null,
    periodo,
    montoPublicado: monto,
    montoTipo: monto === null ? "no_informado" : "pagos_mensuales",
    contratoUrl,
    formularioUrl,
    informeUrl: null,
    estadoReserva,
    causalReserva: estado === "reservado" ? causal : null,
    ambito: "individual",
    enlaceOrigen: url,
    folio: folio || null,
    descripcionActividad: null,
    documentos,
  };
}

/**
 * Convierte el snapshot ya integrado en registros. Usa el ID oficial del
 * diputado como clave: el catálogo verificado resuelve el nombre publicado.
 * Las `rows` del nivel superior se omiten cuando existen `periods` porque
 * repiten el último mes.
 */
export function registrosDesdeSnapshotLocal(dataset, { profiles = {}, url = CAMARA_ASESORIAS_URL } = {}) {
  const registros = [];
  for (const [id, diputado] of Object.entries(dataset?.diputados ?? {})) {
    const seccion = diputado?.transparencia_camara?.asesorias_externas;
    if (!seccion) continue;
    const periodos = seccion.periods?.length
      ? seccion.periods
      : seccion.period ? [{ period: seccion.period, rows: seccion.rows ?? [] }] : [];
    for (const periodo of periodos) {
      if (periodo.status && periodo.status !== "available") continue;
      const etiqueta = periodoDesdeEtiqueta(periodo.period);
      for (const fila of periodo.rows ?? []) {
        const nombreOficial = profiles[id]?.name ?? profiles[id]?.nombre ?? null;
        registros.push(normalizarFilaCamara(fila, {
          diputadoId: id,
          nombreOficial,
          periodo: etiqueta,
          url: seccion.source_url || url,
        }));
      }
    }
  }
  return registros;
}

function textoCelda(raw) {
  return externalText(raw);
}

function celdasDeFila(html) {
  return [...String(html ?? "").matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => ({ texto: textoCelda(match[2]), html: match[2] }));
}

function claveColumna(valor) {
  return normalizarMatchNombre(valor).replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

/** Parsea la tabla global publicada por la Cámara (cuando no está bloqueada). */
export function parseTablaAsesoriasCamara(html, { url = CAMARA_ASESORIAS_URL, profiles = {} } = {}) {
  const tablas = [...String(html ?? "").matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map((match) => match[1]);
  for (const tabla of tablas) {
    const filas = [...tabla.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((match) => celdasDeFila(match[1]))
      .filter((celdas) => celdas.length);
    const indice = filas.findIndex((celdas) => {
      const claves = celdas.map((celda) => claveColumna(celda.texto));
      return ["folio", "asesor", "monto", "diputado"].every((campo) => claves.includes(campo));
    });
    if (indice < 0) continue;
    const cabeceras = filas[indice];
    const posicion = (campo) => cabeceras.findIndex((celda) => claveColumna(celda.texto) === campo);
    const indices = {
      folio: posicion("folio"), asesor: posicion("asesor"), monto: posicion("monto"),
      diputado: posicion("diputado"), reserva: cabeceras.findIndex((celda) => /reserva/i.test(celda.texto)),
    };
    const filasNormales = [];
    const sinAsignar = [];
    for (const celdas of filas.slice(indice + 1)) {
      const values = Object.fromEntries(cabeceras.map((cabecera, position) => [cabecera.texto, celdas[position]?.texto ?? ""]));
      if (!values[cabeceras[indices.asesor]?.texto] || !values[cabeceras[indices.diputado]?.texto]) continue;
      const sourceLinks = [...celdas[indices.folio]?.html?.matchAll(/href\s*=\s*["']([^"']+)["']/gi) ?? []]
        .map((match) => urlAbsoluta(match[1], url)).filter(Boolean);
      for (const celda of celdas) {
        for (const enlace of celda.html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
          const absoluta = urlAbsoluta(enlace[1], url);
          if (absoluta && !sourceLinks.includes(absoluta)) sourceLinks.push(absoluta);
        }
      }
      filasNormales.push({ values, sourceLinks });
    }
    const nombresOficiales = Object.fromEntries(Object.entries(profiles ?? {})
      .map(([id, perfil]) => [id, perfil?.name ?? perfil?.nombre ?? ""]));
    const vinculadas = linkCamaraExternalAdvisories(filasNormales, nombresOficiales);
    const asignadas = new Set(Object.values(vinculadas.byDeputy).flat().map((fila) => fila.values));
    const registros = [];
    for (const [id, filasDiputado] of Object.entries(vinculadas.byDeputy)) {
      for (const fila of filasDiputado) {
        registros.push(normalizarFilaCamara(fila, {
          diputadoId: id,
          nombreOficial: profiles[id]?.name ?? profiles[id]?.nombre ?? null,
          periodo: null,
          url,
        }));
      }
    }
    for (const fila of filasNormales) {
      if (asignadas.has(fila.values)) continue;
      sinAsignar.push(fila);
    }
    return { registros, sinAsignar, columnasOriginales: cabeceras.map((celda) => celda.texto) };
  }
  throw new Error("CAMARA_ASESORIAS_TABLA_NO_ENCONTRADA");
}

export function esBloqueoCamaraAsesorias(error) {
  return error?.code === "CAMARA_ASESORIAS_SOURCE_BLOCKED"
    || /^CAMARA_ASESORIAS_SOURCE_BLOCKED/.test(String(error?.message ?? ""));
}

function errorBloqueo(detalle) {
  const error = new Error(`CAMARA_ASESORIAS_SOURCE_BLOCKED:${detalle}`);
  error.code = "CAMARA_ASESORIAS_SOURCE_BLOCKED";
  return error;
}

export async function fetchAsesoriasCamara({ url = CAMARA_ASESORIAS_URL, fetchImpl = fetch, profiles = {} } = {}) {
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "es-CL,es;q=0.9",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 403 || response.status === 429) throw errorBloqueo(String(response.status));
  if (!response.ok) throw new Error(`CAMARA_ASESORIAS_HTTP:${response.status}`);
  const html = await response.text();
  if (/Attention Required!|cf-error-details|cf-challenge|Just a moment|Access Denied/i.test(html)) throw errorBloqueo("challenge");
  return parseTablaAsesoriasCamara(html, { url, profiles });
}

/** Intenta leer el contrato/formulario real; sin texto legible no se deduce nada. */
export async function fetchContenidoDocumentoCamara(url, { fetchImpl = fetch } = {}) {
  if (!url || esUrlFuentes(url)) return sinContenidoParaDocumento();
  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/pdf,text/html;q=0.9,*/*;q=0.5", "Accept-Language": "es-CL,es;q=0.9" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return sinContenidoParaDocumento();
    const anunciado = Number(response.headers?.get?.("content-length") ?? 0);
    if (anunciado > 25 * 1024 * 1024) return sinContenidoParaDocumento();
    return contenidoDesdeBytes(new Uint8Array(await response.arrayBuffer()), response.headers?.get?.("content-type") ?? "");
  } catch {
    return sinContenidoParaDocumento();
  }
}

/** Enriquece contratos y formularios de la Cámara con el texto del documento. */
export async function enriquecerContenidoCamara(registros, { fetchImpl = fetch, maxDocumentos = 60 } = {}) {
  const contenidos = new Map();
  for (const registro of registros ?? []) {
    for (const tipo of ["contrato", "formulario"]) {
      const documento = registro?.documentos?.[tipo];
      if (documento?.estado === "publico" && documento.url && !esUrlFuentes(documento.url) && !contenidos.has(documento.url)) {
        contenidos.set(documento.url, sinContenidoParaDocumento());
      }
    }
  }
  const urls = [...contenidos.keys()].slice(0, Math.max(0, maxDocumentos));
  let disponibles = 0;
  for (const url of urls) {
    const contenido = await fetchContenidoDocumentoCamara(url, { fetchImpl });
    contenidos.set(url, contenido);
    if (contenido.contenidoEstado === "disponible") disponibles += 1;
  }
  const enriquecidos = (registros ?? []).map((registro) => ({
    ...registro,
    documentos: Object.fromEntries(Object.entries(registro?.documentos ?? {}).map(([tipo, documento]) => [
      tipo,
      documento && ["contrato", "formulario"].includes(tipo) && documento.url && contenidos.has(documento.url)
        ? { ...documento, ...contenidos.get(documento.url) }
        : documento,
    ])),
  }));
  return { registros: enriquecidos, consultados: urls.length, disponibles };
}
