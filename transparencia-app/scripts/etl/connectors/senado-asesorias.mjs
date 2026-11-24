/**
 * Asesorías externas del Senado (contratos e informes de actividades).
 *
 * Fuentes oficiales:
 * - Portal informativo: senado.cl/transparencia/transparencia-activa/asesorias-externas
 * - Contratos: tramitacion.senado.cl ... ac=contratosGRP&mo=transparencia&tipo=1
 * - Informes:  tramitacion.senado.cl ... ac=informeAsesoria&mo=transparencia&tipo=1&tipo_contratante=1
 *
 * Reglas:
 * - Los informes y formularios son documentos del contrato, NO asesorías nuevas.
 * - La tabla de contratos no publica montos: `montoPublicado` queda null y
 *   `montoTipo` es 'no_informado'. Nunca se toma un pago mensual del PDF como
 *   valor del contrato ni se suman ambos.
 * - Los registros de comités se conservan con `ambito: 'comite'` y sin nombre
 *   de político individual.
 * - Un documento reservado se conserva con su causal publicada; no se intenta
 *   descargar. Un formulario público se mantiene aunque el respaldo esté reservado.
 * - 403/429 o desafío Cloudflare fallan con un código explícito de bloqueo.
 */

import { createHash } from "node:crypto";
import { externalText } from "../safe-text.mjs";

export const SENADO_ASESORIAS_PORTAL_URL = "https://www.senado.cl/transparencia/transparencia-activa/asesorias-externas";
export const SENADO_CONTRATOS_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=contratosGRP&mo=transparencia&tipo=1";
export const SENADO_INFORMES_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=informeAsesoria&mo=transparencia&tipo=1&tipo_contratante=1";

const TRAMITACION_ORIGIN = "https://tramitacion.senado.cl";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TIMEOUT_MS = 30_000;
const JURIDICA = /\b(spa|s\.?a\.?|srl|ltda|limitada|eirl|sociedad|fundacion|fundación|empresa|consultores|consultoría|asociacion|asociación|corporacion|corporación|serviciosprofesionales)\b/i;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
export function normalizarMatchNombre(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const claveColumna = (value) => normalizarMatchNombre(value).replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

/** "Vodanovic Rojas, Paulina" → "Paulina Vodanovic Rojas". */
export function nombreDesdeSenado(value) {
  const texto = externalText(value);
  const coma = texto.indexOf(",");
  if (coma < 0) return texto;
  const apellidos = texto.slice(0, coma).trim();
  const nombres = texto.slice(coma + 1).trim();
  if (!apellidos || !nombres) return texto;
  return `${nombres} ${apellidos}`.replace(/\s+/g, " ").trim();
}

export function fechaDesdeSenado(value) {
  const texto = String(value ?? "").trim();
  const iso = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const chilena = texto.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!chilena) return "";
  const dia = chilena[1].padStart(2, "0");
  const mes = chilena[2].padStart(2, "0");
  return `${chilena[3]}-${mes}-${dia}`;
}

export function tipoPersonaDesdeNombre(value) {
  return JURIDICA.test(normalizarMatchNombre(value)) ? "juridica" : "natural";
}

/** Extrae el estado y la causal publicada del texto de una celda de documento. */
export function estadoReservaDesde(texto, titulo = "") {
  const contenido = externalText(texto);
  const tituloLimpio = externalText(titulo);
  const esReservado = /reservad/i.test(contenido) || /reservad/i.test(tituloLimpio);
  if (!esReservado) {
    return { estado: contenido || tituloLimpio ? "publico" : "no_disponible", causal: null };
  }
  const causaTexto = contenido.match(/reservado\s*por\s*:?\s*([\s\S]+)/i)?.[1] ?? tituloLimpio;
  const causal = externalText(causaTexto)
    .replace(/^Reservado\s*/i, "")
    .replace(/^por\s*:\s*/i, "")
    .trim();
  return { estado: "reservado", causal: causal || null };
}

function urlAbsoluta(href, base = TRAMITACION_ORIGIN) {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    if (!/^https?:$/.test(url.protocol)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function primerEnlace(html) {
  const texto = String(html ?? "");
  const enlace = texto.match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
  if (!enlace) return null;
  const href = enlace[1].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  const title = enlace[1].match(/\btitle\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
  return { href, title, texto: externalText(enlace[2]) };
}

function celdasDeFila(html) {
  return [...String(html ?? "").matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi)].map((match) => ({
    texto: externalText(match[3]),
    html: match[3],
    oculta: /display\s*:\s*none|hidden/i.test(match[2]),
  }));
}

function filasDeTabla(html, requeridos) {
  for (const tabla of String(html ?? "").matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)) {
    const filas = [...tabla[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
      .map((match) => celdasDeFila(match[1]))
      .filter((celdas) => celdas.length);
    const indice = filas.findIndex((celdas) => {
      const llaves = celdas.map((celda) => claveColumna(celda.texto));
      return requeridos.every((campo) => llaves.includes(campo));
    });
    if (indice >= 0) {
      return { cabeceras: filas[indice], filas: filas.slice(indice + 1) };
    }
  }
  throw new Error("SENADO_ASESORIAS_TABLA_NO_ENCONTRADA");
}

function indiceColumna(cabeceras, campo) {
  return cabeceras.findIndex((celda) => claveColumna(celda.texto) === campo);
}

function resumenDocumentos(documentos) {
  const estados = Object.values(documentos ?? {}).map((documento) => documento?.estado);
  const causales = [...new Set(Object.values(documentos ?? {})
    .map((documento) => documento?.causal)
    .filter(Boolean))];
  if (estados.includes("reservado")) return { estadoReserva: "reservado", causalReserva: causales.join(" | ") || null };
  if (estados.includes("publico")) return { estadoReserva: "publico", causalReserva: null };
  return { estadoReserva: "no_disponible", causalReserva: null };
}

function documentoVacio() {
  return { estado: "no_disponible", url: null, causal: null, cantidad: 0, ultimaFecha: null };
}

function documentoPublico(url) {
  return { estado: "publico", url, causal: null, cantidad: 1, ultimaFecha: null };
}

/** Convierte un documento enlazado en la estructura canónica del registro. */
function documentoDesdeEnlace(url, titulo = "") {
  if (!url) {
    const { estado, causal } = estadoReservaDesde(titulo, titulo);
    return { ...documentoVacio(), estado, causal, cantidad: 1 };
  }
  return documentoPublico(url);
}

function hashId(partes) {
  return createHash("sha256").update(partes.join("|")).digest("hex").slice(0, 16);
}

/** Parsea la tabla de contratos. Cada fila es UNA asesoría, no un documento. */
export function parseContratosSenado(html, { url = SENADO_CONTRATOS_URL, ambito = "individual" } = {}) {
  if (!["individual", "comite"].includes(ambito)) throw new Error("SENADO_ASESORIAS_AMBITO_INVALIDO");
  const { cabeceras, filas } = filasDeTabla(html, ["senador", "razon social", "inicio", "termino", "docto"]);
  const columnas = {
    politico: indiceColumna(cabeceras, "senador"),
    asesor: indiceColumna(cabeceras, "razon social"),
    inicio: indiceColumna(cabeceras, "inicio"),
    termino: indiceColumna(cabeceras, "termino"),
    docto: indiceColumna(cabeceras, "docto"),
    anexo: indiceColumna(cabeceras, "anexo"),
  };
  const registros = [];
  for (const celdas of filas) {
    const politico = celdas[columnas.politico]?.texto ?? "";
    const asesor = celdas[columnas.asesor]?.texto ?? "";
    if (!politico || !asesor) continue;
    const fechaInicio = fechaDesdeSenado(celdas[columnas.inicio]?.texto ?? "");
    const fechaTermino = fechaDesdeSenado(celdas[columnas.termino]?.texto ?? "");
    const docto = primerEnlace(celdas[columnas.docto]?.html ?? "");
    const anexo = columnas.anexo >= 0 ? primerEnlace(celdas[columnas.anexo]?.html ?? "") : null;
    const contratoUrl = urlAbsoluta(docto?.href);
    const idContrato = contratoUrl?.match(/[?&]id=(\d+)/)?.[1]
      ?? hashId([ambito, politico, asesor, fechaInicio, fechaTermino]);
    const documentos = {
      contrato: contratoUrl ? documentoPublico(contratoUrl) : documentoVacio(),
      formulario: documentoVacio(),
      informe: documentoVacio(),
    };
    if (anexo && !contratoUrl) documentos.contrato = documentoDesdeEnlace(urlAbsoluta(anexo.href), anexo.title);
    registros.push({
      id: `senado-asesorias-${ambito}-${idContrato}`,
      fuente: "senado_contratos",
      politicoMatchNombre: ambito === "comite" ? null : normalizarMatchNombre(nombreDesdeSenado(politico)),
      asesorNombre: asesor,
      tipoPersona: tipoPersonaDesdeNombre(asesor),
      materia: null,
      fechaInicio: fechaInicio || null,
      fechaTermino: fechaTermino || null,
      periodo: fechaInicio ? fechaInicio.slice(0, 7) : null,
      montoPublicado: null,
      montoTipo: "no_informado",
      contratoUrl,
      formularioUrl: null,
      informeUrl: null,
      ...resumenDocumentos(documentos),
      ambito,
      enlaceOrigen: url,
      comiteNombre: ambito === "comite" ? politico : null,
      documentos,
    });
  }
  return registros;
}

/**
 * Parsea informes/formularios como documentos sueltos. No son asesorías: se
 * vinculan después al contrato correspondiente.
 */
export function parseInformesSenado(html, { url = SENADO_INFORMES_URL, ambito = "individual" } = {}) {
  void url;
  if (!["individual", "comite"].includes(ambito)) throw new Error("SENADO_ASESORIAS_AMBITO_INVALIDO");
  const { cabeceras, filas } = filasDeTabla(html, ["fecha", "glosa", "documento"]);
  const columnas = {
    fecha: indiceColumna(cabeceras, "fecha"),
    politico: Math.max(indiceColumna(cabeceras, "senador"), indiceColumna(cabeceras, "comite")),
    asesor: cabeceras.findIndex((celda) => /nombre|razon social|contrato/i.test(celda.texto) && !/fecha/i.test(celda.texto)),
    glosa: indiceColumna(cabeceras, "glosa"),
    documento: indiceColumna(cabeceras, "documento"),
  };
  const documentos = [];
  const vistos = new Set();
  for (const celdas of filas) {
    const fecha = fechaDesdeSenado(celdas[columnas.fecha]?.texto ?? "");
    const politico = celdas[columnas.politico]?.texto ?? "";
    const asesor = celdas[columnas.asesor]?.texto ?? "";
    const glosa = celdas[columnas.glosa]?.texto ?? "";
    if (!asesor || !glosa) continue;
    const enlace = primerEnlace(celdas[columnas.documento]?.html ?? "");
    const { estado, causal } = estadoReservaDesde(celdas[columnas.documento]?.texto ?? "", enlace?.title ?? "");
    const documentoUrl = estado === "reservado" ? null : urlAbsoluta(enlace?.href);
    const tipo = /formulario/i.test(glosa) ? "formulario" : "informe";
    const id = documentoUrl?.match(/[?&]id=(\d+)/)?.[1]
      ?? hashId([ambito, politico, asesor, fecha, glosa, documentoUrl ?? estado]);
    if (vistos.has(id)) continue;
    vistos.add(id);
    documentos.push({
      id: `senado-documento-${id}`,
      ambito,
      politicoMatchNombre: ambito === "comite" ? null : normalizarMatchNombre(nombreDesdeSenado(politico)),
      asesorNombre: asesor,
      fecha: fecha || null,
      tipo,
      glosa,
      url: documentoUrl,
      estado,
      causal,
    });
  }
  return documentos;
}

function claveContrato(registro) {
  return [registro.ambito, registro.politicoMatchNombre ?? "", normalizarMatchNombre(registro.asesorNombre)].join("|");
}

function claveDocumento(documento) {
  return [documento.ambito, documento.politicoMatchNombre ?? "", normalizarMatchNombre(documento.asesorNombre)].join("|");
}

function correspondePeriodo(registro, documento) {
  if (!documento.fecha) return false;
  const inicio = registro.fechaInicio ?? "";
  const termino = registro.fechaTermino ?? "9999-12-31";
  return documento.fecha >= inicio && documento.fecha <= termino;
}

function asignarDocumento(documentos, documento) {
  const anterior = documentos[documento.tipo] ?? documentoVacio();
  const fecha = documento.fecha ?? "";
  const conservarUrl = anterior.url && (documento.estado === "reservado" || !documento.url)
    ? anterior.url
    : documento.url ?? anterior.url;
  documentos[documento.tipo] = {
    estado: anterior.estado === "reservado" || documento.estado === "reservado" ? "reservado" : "publico",
    url: conservarUrl ?? null,
    causal: [...new Set([anterior.causal, documento.causal].filter(Boolean))].join(" | ") || null,
    cantidad: (anterior.cantidad ?? 0) + 1,
    ultimaFecha: fecha > (anterior.ultimaFecha ?? "") ? fecha : anterior.ultimaFecha,
  };
}

/** Adjunta documentos al contrato que les corresponde; nunca crea asesorías nuevas. */
export function vincularDocumentosSenado(contratos, documentos) {
  const porContrato = new Map();
  for (const contrato of contratos ?? []) {
    const clave = claveContrato(contrato);
    if (!porContrato.has(clave)) porContrato.set(clave, []);
    porContrato.get(clave).push(contrato);
  }
  let documentosSinContrato = 0;
  for (const documento of documentos ?? []) {
    const candidatos = porContrato.get(claveDocumento(documento)) ?? [];
    if (!candidatos.length) {
      documentosSinContrato += 1;
      continue;
    }
    const objetivo = candidatos.find((contrato) => correspondePeriodo(contrato, documento))
      ?? candidatos.filter((contrato) => contrato.fechaInicio && contrato.fechaInicio <= (documento.fecha ?? ""))
        .sort((a, b) => String(b.fechaInicio).localeCompare(String(a.fechaInicio)))[0]
      ?? candidatos[0];
    asignarDocumento(objetivo.documentos, documento);
  }
  const registros = (contratos ?? []).map((contrato) => {
    const documentosFinales = contrato.documentos;
    const enlaces = {
      contratoUrl: documentosFinales.contrato.url ?? null,
      formularioUrl: documentosFinales.formulario.url ?? null,
      informeUrl: documentosFinales.informe.url ?? null,
    };
    return { ...contrato, ...enlaces, ...resumenDocumentos(documentosFinales) };
  });
  return { registros, documentosSinContrato };
}

export function esBloqueoSenado(error) {
  return error?.code === "SENADO_ASESORIAS_SOURCE_BLOCKED"
    || /^SENADO_ASESORIAS_SOURCE_BLOCKED/.test(String(error?.message ?? ""));
}

function errorBloqueo(detalle) {
  const error = new Error(`SENADO_ASESORIAS_SOURCE_BLOCKED:${detalle}`);
  error.code = "SENADO_ASESORIAS_SOURCE_BLOCKED";
  return error;
}

export function urlConAmbito(url, ambito) {
  if (!["individual", "comite"].includes(ambito)) throw new Error("SENADO_ASESORIAS_AMBITO_INVALIDO");
  const destino = new URL(url);
  destino.searchParams.set("tipo_contratante", ambito === "comite" ? "2" : "1");
  return destino.toString();
}

/** En informes el selector de comité es `tipo=2`; `tipo_contratante` se ignora. */
export function urlInformesPorAmbito(url, ambito) {
  if (!["individual", "comite"].includes(ambito)) throw new Error("SENADO_ASESORIAS_AMBITO_INVALIDO");
  const destino = new URL(url);
  destino.searchParams.set("tipo", ambito === "comite" ? "2" : "1");
  destino.searchParams.set("tipo_contratante", ambito === "comite" ? "2" : "1");
  return destino.toString();
}

async function fetchHtml(url, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": "es-CL,es;q=0.9" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status === 403 || response.status === 429) throw errorBloqueo(String(response.status));
  if (!response.ok) throw new Error(`SENADO_ASESORIAS_HTTP:${response.status}`);
  const html = await response.text();
  if (/Attention Required!|cf-error-details|cf-challenge|Just a moment|Access Denied/i.test(html)) throw errorBloqueo("challenge");
  return html;
}

export async function fetchContratosSenado({ url = SENADO_CONTRATOS_URL, ambito = "individual", fetchImpl = fetch } = {}) {
  const html = await fetchHtml(url, fetchImpl);
  return { registros: parseContratosSenado(html, { url, ambito }), url, ambito };
}

export async function fetchInformesSenado({ url = SENADO_INFORMES_URL, ambito = "individual", fetchImpl = fetch } = {}) {
  const html = await fetchHtml(url, fetchImpl);
  return { documentos: parseInformesSenado(html, { url, ambito }), url, ambito };
}

/** Consulta contratos e informes de un ámbito y devuelve registros vinculados. */
export async function fetchAsesoriasSenado({ contratosUrl = SENADO_CONTRATOS_URL, informesUrl = SENADO_INFORMES_URL, ambito = "individual", fetchImpl = fetch } = {}) {
  const [contratos, informes] = await Promise.all([
    fetchContratosSenado({ url: contratosUrl, ambito, fetchImpl }),
    fetchInformesSenado({ url: informesUrl, ambito, fetchImpl }),
  ]);
  const vinculadas = vincularDocumentosSenado(contratos.registros, informes.documentos);
  return { ...vinculadas, contratosUrl, informesUrl, ambito };
}
