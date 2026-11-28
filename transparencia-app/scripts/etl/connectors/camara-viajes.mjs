/**
 * Tabla global de viajes de la Cámara de Diputados (listadodeviajes.aspx).
 *
 * Columnas publicadas: Sujeto Pasivo | Destino | Fecha | Tipo | Objeto |
 * Financiado por | Costo total ($).
 *
 * Cada fila es un viaje con COSTO TOTAL informado por la Cámara: nunca se
 * presenta como viático ni como valor de pasaje. El portal está detrás de
 * Cloudflare; un HTTP 403/429 (o un desafío) falla explícitamente: NO se
 * fabrican filas ni se interpreta un bloqueo como "sin viajes".
 */

import { createHash } from "node:crypto";
import {
  ESTADO_MONTO,
  NATURALEZA_MONTO,
  TIPO_VIAJE,
  clavePersona,
  datosCronologicos,
  gestionInvitacionDesdeMotivo,
  grupoVisualViaje,
  normalizarDestino,
  normalizarMatchNombre,
  normalizarMotivo,
} from "./senado-viajes.mjs";

export const CAMARA_VIAJES_URL = "https://www.camara.cl/transparencia/listadodeviajes.aspx";

const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const REQUEST_TIMEOUT_MS = 30_000;

/** Claves canónicas derivadas de las etiquetas originales de la tabla. */
const COLUMNAS = {
  "sujeto pasivo": "nombre",
  destino: "destino",
  fecha: "fecha",
  tipo: "tipo",
  objeto: "objeto",
  "financiado por": "financiadoPor",
  "costo total": "monto",
};

const ENTIDADES = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  ntilde: "ñ", uuml: "ü", deg: "°",
};

export { normalizarMatchNombre };

function textoCelda(raw) {
  return String(raw ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
      if (entity.startsWith("#")) {
        const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return Number.isSafeInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
      }
      return ENTIDADES[entity.toLowerCase()] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function claveColumna(etiqueta) {
  return normalizarMatchNombre(etiqueta)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Entero no negativo publicado; "-" y texto libre → sin monto, nunca cero. */
export function parseMontoCamara(value) {
  const texto = String(value ?? "").trim();
  if (/^(reservado|informe reservado)$/i.test(texto)) {
    return { montoClp: null, montoEstado: ESTADO_MONTO.RESERVADO, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
  }
  if (!texto || /^(no informado|s\/i|n\/a)$/i.test(texto)) {
    return { montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
  }
  const limpio = texto
    .replace(/^\$\s*/, "")
    .replace(/\s+/g, "")
    .replace(/^\((.*)\)$/, "$1");
  if (/^\d+$/.test(limpio) || /^\d{1,3}(?:\.\d{3})+$/.test(limpio)) {
    const monto = Number(limpio.replace(/\./g, ""));
    if (Number.isSafeInteger(monto)) {
      return {
        montoClp: monto,
        montoEstado: monto === 0 ? ESTADO_MONTO.INFORMADO_CERO : ESTADO_MONTO.INFORMADO,
        naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
      };
    }
  }
  return { montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO };
}

export function normalizarFechaCamara(value) {
  const texto = String(value ?? "").trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const chilena = texto.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (chilena) return `${chilena[3]}-${chilena[2].padStart(2, "0")}-${chilena[1].padStart(2, "0")}`;
  return "";
}

/** La tipología libre de la Cámara se traduce a las cuatro clases canónicas. */
export function clasificarTipoCamara(tipo, destino) {
  const clase = normalizarMatchNombre(tipo);
  if (/pasaje|boleto|tarjeta de embarque/.test(clase)) return TIPO_VIAJE.PASAJE_AEREO_NACIONAL;
  if (/lobby|transparencia/.test(clase)) return TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY;
  if (/misi[oó]n|comisi[oó]n|delegaci[oó]n/.test(clase)) {
    const extranjero = normalizarMatchNombre(destino) && !/^chile$/.test(normalizarMatchNombre(destino));
    return extranjero ? TIPO_VIAJE.MISION_INTERNACIONAL : TIPO_VIAJE.OTRO_DESPLAZAMIENTO;
  }
  return TIPO_VIAJE.OTRO_DESPLAZAMIENTO;
}

function celdasDeFila(filaHtml) {
  return [...filaHtml.matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((match) => textoCelda(match[2]));
}

function indicesDeCeldas(celdas) {
  return celdas.map(claveColumna).map((clave) => COLUMNAS[clave] ?? null);
}

/**
 * La tabla oficial puede incluir un ancla hacia la ficha del viaje. Sólo se
 * acepta un href absoluto o relativo verificable; un `javascript:` o un `#`
 * no es enlace de registro y se deja sin url directa.
 */
export function urlRegistroCamara(filaHtml, urlBase) {
  const coincidencia = String(filaHtml ?? "").match(/<a\b[^>]*?href\s*=\s*(["'])([\s\S]*?)\1/i);
  if (!coincidencia) return null;
  const href = textoCelda(coincidencia[2]);
  if (!href || /^(?:javascript:|#|about:|mailto:)/i.test(href)) return null;
  try {
    const absoluta = new URL(href, urlBase);
    return ["http:", "https:"].includes(absoluta.protocol) ? absoluta.toString() : null;
  } catch {
    return null;
  }
}

function esFilaEncabezado(indices) {
  const claves = indices.filter(Boolean);
  return ["nombre", "destino", "fecha"].every((campo) => claves.includes(campo))
    && claves.length >= 5;
}

/**
 * Parsea la tabla oficial conservando las etiquetas y los valores originales
 * en `values` (p. ej. "Costo total ($)" → "$ 1.234.567"). Los campos canónicos
 * se derivan de esa copia, sin reescribir el texto público.
 */
export function parseTablaViajesCamara(html, { url = CAMARA_VIAJES_URL } = {}) {
  const texto = String(html ?? "");
  const tablas = [...texto.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)].map((match) => match[1]);
  if (!tablas.length) throw new Error("CAMARA_VIAJES_TABLE_NOT_FOUND");

  for (const tabla of tablas) {
    const filas = [...tabla.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((match) => ({ html: match[1], celdas: celdasDeFila(match[1]) }));
    const indice = filas.findIndex((fila) => esFilaEncabezado(indicesDeCeldas(fila.celdas)));
    if (indice === -1) continue;

    const etiquetas = filas[indice].celdas;
    const indices = indicesDeCeldas(etiquetas);
    const registros = [];
    for (const fila of filas.slice(indice + 1)) {
      const celdas = fila.celdas;
      if (!celdas.some((valor) => valor)) continue;
      if (esFilaEncabezado(indicesDeCeldas(celdas))) continue;
      const urlRegistro = urlRegistroCamara(fila.html, url);
      const values = {};
      etiquetas.forEach((etiqueta, position) => {
        if (etiqueta) values[etiqueta] = celdas[position] ?? "";
      });
      const valor = (campo) => {
        const position = indices.indexOf(campo);
        return position === -1 ? "" : String(celdas[position] ?? "");
      };
      const nombre = valor("nombre");
      const fecha = normalizarFechaCamara(valor("fecha"));
      const monto = parseMontoCamara(valor("monto"));
      const destinoOriginal = valor("destino") || null;
      const motivoOriginal = valor("objeto") || null;
      const destino = normalizarDestino(destinoOriginal);
      const motivo = normalizarMotivo(motivoOriginal);
      const financiador = valor("financiadoPor") || null;
      const tipo = clasificarTipoCamara(valor("tipo"), destinoOriginal);
      const id = createHash("sha256")
        .update([nombre, fecha, destinoOriginal, valor("tipo"), motivoOriginal, financiador, valor("monto")].join("|"))
        .digest("hex")
        .slice(0, 16);
      registros.push({
        id: `camara-viajes-${id}`,
        fuente: "camara_viajes",
        fuentes: [{ fuente: "camara_viajes", idFuente: `camara-viajes-${id}`, url: urlRegistro, duplicadoDe: null }],
        duplicadoDe: [],
        matchNombre: normalizarMatchNombre(nombre),
        clavePersona: clavePersona(nombre),
        nombre,
        fecha,
        ...datosCronologicos({ fecha, fechaRegreso: null }),
        ...destino,
        destino: destinoOriginal,
        ...motivo,
        objeto: motivoOriginal,
        tipo,
        grupoVisual: grupoVisualViaje({ tipo, naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL }),
        naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
        montoClp: monto.montoClp,
        montoEstado: monto.montoEstado,
        montosPorFuente: [{
          fuente: "camara_viajes",
          naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
          montoClp: monto.montoClp,
          montoEstado: monto.montoEstado,
        }],
        financiador,
        // Alias de compatibilidad con el panel publicado.
        financiadoPor: financiador,
        financiadorTipo: financiador
          ? (/c[aá]mara de diputados|senado/i.test(financiador) ? "fiscal" : "externo")
          : "no_informado",
        gestionInvitacion: gestionInvitacionDesdeMotivo(motivoOriginal),
        periodo: /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha.slice(0, 7) : null,
        url: urlRegistro,
        atribucion: { method: "name_sequence_match", confidence: 0.9 },
        values,
      });
    }
    return { registros, columnasOriginales: etiquetas, url };
  }
  throw new Error("CAMARA_VIAJES_TABLE_NOT_FOUND");
}

export function esBloqueoCamara(error) {
  return error?.code === "CAMARA_VIAJES_SOURCE_BLOCKED" || /^CAMARA_VIAJES_SOURCE_BLOCKED/.test(String(error?.message ?? ""));
}

function errorBloqueo(detalle) {
  const error = new Error(`CAMARA_VIAJES_SOURCE_BLOCKED:${detalle}`);
  error.code = "CAMARA_VIAJES_SOURCE_BLOCKED";
  error.status = /^\d+$/.test(String(detalle)) ? Number(detalle) : null;
  return error;
}

export async function fetchViajesCamara({ url = CAMARA_VIAJES_URL, fetchImpl = fetch } = {}) {
  const response = await fetchImpl(url, {
    headers: {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "es-CL,es;q=0.9",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 403 || response.status === 429) throw errorBloqueo(String(response.status));
  if (!response.ok) throw new Error(`CAMARA_VIAJES_HTTP:${response.status}`);
  const html = await response.text();
  if (/Attention Required!|cf-error-details|cf-challenge|Just a moment/i.test(html)) throw errorBloqueo("challenge");
  return parseTablaViajesCamara(html, { url });
}
