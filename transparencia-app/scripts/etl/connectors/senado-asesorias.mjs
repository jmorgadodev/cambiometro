/**
 * Profesionales, contratos y documentos de asesoría externa del Senado.
 *
 * Fuentes oficiales:
 * - Portal informativo: senado.cl/transparencia/transparencia-activa/asesorias-externas
 * - Contratos: tramitacion.senado.cl ... ac=contratosGRP&mo=transparencia&tipo=1
 * - Informes:  tramitacion.senado.cl ... ac=informeAsesoria&mo=transparencia&tipo=1&tipo_contratante=1
 *
 * Reglas:
 * - Cada fila de contrato es un período de prestación (`registroTipo:
 *   'contrato'`) de un profesional, no una "asesoría" ni un documento.
 * - Los informes y formularios son documentos del contrato, NO asesorías nuevas.
 * - La tabla de contratos no publica montos: `montoPublicado` queda null y
 *   `montoTipo` es 'no_informado'. Nunca se toma un pago mensual del PDF como
 *   valor del contrato ni se suman ambos.
 * - Los registros de comités se conservan con `ambito: 'comite'` y sin nombre
 *   de político individual.
 * - Un documento reservado se conserva con su causal publicada; no se intenta
 *   descargar. Un formulario público se mantiene aunque el respaldo esté reservado.
 * - El contenido de contratos/formularios se intenta leer del documento real.
 *   Los PDF escaneados sin capa de texto quedan `contenidoEstado:
 *   'no_disponible'`; nunca se deduce materia o especialidad del nombre.
 * - Ningún enlace publicado apunta a `/fuentes/`.
 * - 403/429 o desafío Cloudflare fallan con un código explícito de bloqueo.
 */

import { createHash } from "node:crypto";
import { inflateSync } from "fflate";
import { externalText } from "../safe-text.mjs";

export const SENADO_ASESORIAS_PORTAL_URL = "https://www.senado.cl/transparencia/transparencia-activa/asesorias-externas";
export const SENADO_CONTRATOS_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=contratosGRP&mo=transparencia&tipo=1";
export const SENADO_INFORMES_URL = "https://tramitacion.senado.cl/appsenado/index.php?ac=informeAsesoria&mo=transparencia&tipo=1&tipo_contratante=1";

const TRAMITACION_ORIGIN = "https://tramitacion.senado.cl";
const USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const TIMEOUT_MS = 30_000;
export const CONTENIDO_RESUMEN_MAX = 420;
export const CONTENIDO_ORIGINAL_MAX = 1200;
const MAX_BYTES_DOCUMENTO = 25 * 1024 * 1024;
const RUTA_FUENTES = /\/fuentes\//i;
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

/** Los enlaces internos `/fuentes/` son referencias editoriales, no documentos públicos. */
export function esUrlFuentes(url) {
  try {
    return RUTA_FUENTES.test(new URL(String(url ?? ""), TRAMITACION_ORIGIN).pathname);
  } catch {
    return RUTA_FUENTES.test(String(url ?? ""));
  }
}

function urlAbsoluta(href, base = TRAMITACION_ORIGIN) {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    if (!/^https?:$/.test(url.protocol) || esUrlFuentes(url.toString())) return null;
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

export function sinContenidoParaDocumento() {
  return { contenidoEstado: "no_disponible", contenidoResumen: null, textoOriginal: null };
}

function documentoVacio() {
  return {
    estado: "no_disponible",
    estadoPublicacion: "no_publicado",
    url: null,
    causal: null,
    cantidad: 0,
    ultimaFecha: null,
    ...sinContenidoParaDocumento(),
  };
}

function documentoPublico(url) {
  return {
    estado: "publico",
    estadoPublicacion: "publico",
    url,
    causal: null,
    cantidad: 1,
    ultimaFecha: null,
    ...sinContenidoParaDocumento(),
  };
}

/** Convierte un documento enlazado en la estructura canónica del registro. */
function documentoDesdeEnlace(url, titulo = "") {
  if (!url) {
    const { estado, causal } = estadoReservaDesde(titulo, titulo);
    return {
      ...documentoVacio(),
      estado,
      estadoPublicacion: estado,
      causal,
      cantidad: 1,
    };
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
      camara: "senado",
      registroTipo: "contrato",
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
      descripcionActividad: null,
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
      camara: "senado",
      ambito,
      politicoMatchNombre: ambito === "comite" ? null : normalizarMatchNombre(nombreDesdeSenado(politico)),
      asesorNombre: asesor,
      fecha: fecha || null,
      tipo,
      glosa,
      descripcion: glosa,
      url: documentoUrl,
      estado,
      estadoPublicacion: estado,
      causal,
      ...sinContenidoParaDocumento(),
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
  const estado = anterior.estado === "reservado" || documento.estado === "reservado" ? "reservado" : "publico";
  documentos[documento.tipo] = {
    ...anterior,
    estado,
    estadoPublicacion: estado === "reservado" ? "reservado" : conservarUrl ? "publico" : "no_publicado",
    url: conservarUrl ?? null,
    causal: [...new Set([anterior.causal, documento.causal].filter(Boolean))].join(" | ") || null,
    cantidad: (anterior.cantidad ?? 0) + 1,
    ultimaFecha: fecha > (anterior.ultimaFecha ?? "") ? fecha : anterior.ultimaFecha,
    contenidoEstado: anterior.contenidoEstado ?? "no_disponible",
    contenidoResumen: anterior.contenidoResumen ?? null,
    textoOriginal: anterior.textoOriginal ?? null,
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
    const descripcionFormulario = (documentos ?? []).find((documento) =>
      documento.tipo === "formulario"
      && claveDocumento(documento) === claveContrato(contrato))?.descripcion ?? null;
    return {
      ...contrato,
      ...enlaces,
      ...resumenDocumentos(documentosFinales),
      descripcionActividad: descripcionFormulario,
    };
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

/* -------------------------------------------------------------------------- */
/* Contenido real de contratos y formularios                                   */
/* -------------------------------------------------------------------------- */

const ENTIDADES_HTML = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  aacute: "á", eacute: "é", iacute: "í", oacute: "ó", uacute: "ú",
  ntilde: "ñ", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ",
};

function decodificarEntidades(texto) {
  return texto.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (todo, entidad) => {
    if (entidad[0] === "#") {
      const valor = /^#x/i.test(entidad)
        ? parseInt(entidad.slice(2), 16)
        : parseInt(entidad.slice(1), 10);
      return Number.isFinite(valor) && valor > 0 && valor <= 0x10ffff ? String.fromCodePoint(valor) : todo;
    }
    return ENTIDADES_HTML[entidad.toLowerCase()] ?? todo;
  });
}

/** Texto legible de un HTML: sin etiquetas ni scripts, nunca contenido inferido. */
export function textoDesdeHtmlDocumento(html) {
  return decodificarEntidades(String(html ?? "")
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

/** Recorte en palabra, con elipsis; no reescribe ni interpreta el texto original. */
export function resumenDesdeTextoDocumento(texto, max = CONTENIDO_RESUMEN_MAX) {
  const limpio = String(texto ?? "").replace(/\s+/g, " ").trim();
  if (limpio.length <= max) return limpio;
  const corte = limpio.slice(0, max);
  const espacio = corte.lastIndexOf(" ");
  return `${(espacio > max * 0.6 ? corte.slice(0, espacio) : corte).trimEnd()}…`;
}

function bytesDesdeLatin1(texto) {
  const bytes = new Uint8Array(texto.length);
  for (let indice = 0; indice < texto.length; indice += 1) {
    bytes[indice] = texto.charCodeAt(indice) & 0xff;
  }
  return bytes;
}

/** Latin-1 byte a carácter sin la transliteración windows-1252 de TextDecoder. */
function latin1DesdeBytes(bytes) {
  let texto = "";
  for (let indice = 0; indice < bytes.length; indice += 0x8000) {
    texto += String.fromCharCode(...bytes.subarray(indice, indice + 0x8000));
  }
  return texto;
}

const OPERADORES_TEXTO_PDF = /\((?:\\.|[^\\()])*\)\s*(?:Tj|'|\")|\[(?:\s*\((?:\\.|[^\\()])*\)[\s\d.+-]*)*\]\s*TJ/g;

function juntarOperadoresPdf(contenido, piezas) {
  for (const operador of contenido.matchAll(OPERADORES_TEXTO_PDF)) {
    for (const cadena of operador[0].matchAll(/\((?:\\.|[^\\()])*\)/g)) {
      piezas.push(decodificarEntidades(cadena[0].slice(1, -1)
        .replace(/\\([nrtbf()\\])/g, (_todo, letra) => ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" }[letra] ?? letra))
        .replace(/\\([0-7]{1,3})/g, (_todo, octal) => String.fromCharCode(parseInt(octal, 8)))));
    }
    piezas.push(" ");
  }
}

/** Muchos PDF chilenos incrustan el texto en UTF-8 dentro de `(...) Tj`. */
function normalizarCodificacionTexto(texto) {
  const utf8 = new TextDecoder("utf-8").decode(bytesDesdeLatin1(texto));
  return utf8.includes("\uFFFD") ? texto : utf8;
}

/** Descarta flujos binarios (tipos de letra/imágenes) que parecen texto. */
function esTextoPlausible(texto) {
  if (!texto) return false;
  const legibles = (texto.match(/[\p{L}\p{N}\s.,;:()/\-–$%'"°º&áéíóúñÁÉÍÓÚÑ]/gu) ?? []).length;
  return legibles / texto.length >= 0.9;
}

/** Sólo capa de texto incrustada; un PDF escaneado devuelve cadena vacía. */
export function textoDesdePdfDocumento(bytes) {
  const crudo = latin1DesdeBytes(bytes);
  if (!crudo.startsWith("%PDF")) return "";
  const piezas = [];
  for (const flujo of crudo.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let descomprimido;
    try {
      descomprimido = inflateSync(bytesDesdeLatin1(flujo[1]));
    } catch {
      continue;
    }
    const contenido = latin1DesdeBytes(descomprimido);
    if (!/\bBT\b/.test(contenido) || !/\bET\b/.test(contenido)) continue;
    const locales = [];
    juntarOperadoresPdf(contenido, locales);
    const texto = normalizarCodificacionTexto(locales.join("").replace(/\s+/g, " ").trim());
    if (texto.length >= 30 && esTextoPlausible(texto)) piezas.push(texto);
  }
  return piezas.join(" ").replace(/\s+/g, " ").trim();
}

/** Extrae un resumen breve del documento real; sin texto legible no hay contenido. */
export function contenidoDesdeBytes(bytes, contentType = "") {
  const tipo = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  const cabecera = latin1DesdeBytes(bytes.subarray(0, 5));
  const esPdf = tipo === "application/pdf" || cabecera.startsWith("%PDF");
  let texto = "";
  if (esPdf) {
    texto = textoDesdePdfDocumento(bytes);
  } else if (!tipo || /^(text\/|application\/(x-)?html|application\/json)/.test(tipo)) {
    const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(String(contentType ?? ""))?.[1] ?? "utf-8";
    try {
      texto = textoDesdeHtmlDocumento(new TextDecoder(charset).decode(bytes));
    } catch {
      texto = textoDesdeHtmlDocumento(new TextDecoder("utf-8").decode(bytes));
    }
  }
  if (texto.length < 30) return sinContenidoParaDocumento();
  return {
    contenidoEstado: "disponible",
    contenidoResumen: resumenDesdeTextoDocumento(texto),
    textoOriginal: texto.slice(0, CONTENIDO_ORIGINAL_MAX)
      + (texto.length > CONTENIDO_ORIGINAL_MAX ? "…" : ""),
  };
}

/** 403, desafío, PDF sin capa de texto o enlace `/fuentes/`: contenido no disponible. */
export async function fetchContenidoDocumentoSenado(url, { fetchImpl = fetch } = {}) {
  if (!url || esUrlFuentes(url)) return sinContenidoParaDocumento();
  try {
    const response = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/pdf,text/html;q=0.9,*/*;q=0.5", "Accept-Language": "es-CL,es;q=0.9" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return sinContenidoParaDocumento();
    const anunciado = Number(response.headers?.get?.("content-length") ?? 0);
    if (anunciado > MAX_BYTES_DOCUMENTO) return sinContenidoParaDocumento();
    const contenido = new Uint8Array(await response.arrayBuffer());
    if (contenido.length > MAX_BYTES_DOCUMENTO) return sinContenidoParaDocumento();
    return contenidoDesdeBytes(contenido, response.headers?.get?.("content-type") ?? "");
  } catch {
    return sinContenidoParaDocumento();
  }
}

/** Enriquece contratos y formularios con texto real. Nunca inventa materia. */
export async function enriquecerContenidoSenado(registros, { fetchImpl = fetch, maxDocumentos = 60 } = {}) {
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
    const contenido = await fetchContenidoDocumentoSenado(url, { fetchImpl });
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
