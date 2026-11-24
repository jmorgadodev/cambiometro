/**
 * Construye `data/ficha-probidad.json` desde el grafo InfoProbidad del CPLT.
 *
 * Alcance: historial 2022-2026 de las personas con declaración 2026 de
 * DIPUTADO/DA o SENADOR(A). Se consulta el grafo
 * <http://datos.cplt.cl/datos/infoprobidad/> con la ontología
 * <http://datos.cplt.cl/ontologias/infoprobidad/> y la propiedad
 * `prob:jsonCargado`; cada declaración conserva su `Id_Declaracion`.
 *
 * Reglas de publicación:
 *  - se conserva TODA la declaración de la persona, no sólo la última;
 *  - se proyectan TODAS las categorías patrimoniales presentes en el JSON
 *    oficial, incluidas las del cónyuge, sin mezclar titulares;
 *  - RUN, domicilio, placa patente, números de inscripción, nombres de
 *    familiares/cónyuge, tutelas y notas libres NO se publican;
 *  - `Otros_Antecedentes` se publica sólo como texto saneado: RUT, roles,
 *    patentes, direcciones y nombres de familiares se reemplazan por marcas
 *    explícitas y se marca `requiereRevision` cuando hay dato sensible;
 *  - RESERVADO/- se convierten en `null` con estado `reservado`/
 *    `no_publicado`; la ausencia nunca se convierte en cero;
 *  - todo monto declara su `tipoMonto`; no se calcula patrimonio neto.
 *
 * Uso: node scripts/build-ficha-probidad.mjs [--years 2022-2026]
 *                                       [--output data/ficha-probidad.json]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ENDPOINT = "https://datos.cplt.cl/sparql";
const GRAPH = "<http://datos.cplt.cl/datos/infoprobidad/>";
const ONTOLOGY = "http://datos.cplt.cl/ontologias/infoprobidad/";
const CARGO_URIS = [
  "<http://datos.cplt.cl/datos/infoprobidad/cargo_4134>", // DIPUTADO/DA
  "<http://datos.cplt.cl/datos/infoprobidad/cargo_4133>", // SENADOR(A)
];
const CARGOS_PUBLICADOS = new Set(["DIPUTADO/DA", "SENADOR(A)"]);
const YEARS = [2022, 2023, 2024, 2025, 2026];
const SEED_YEAR = String(YEARS[YEARS.length - 1]);

/** Claves del JSON oficial que nunca deben llegar al dataset público. */
const BANNED_KEYS = new Set([
  "run", "rut", "rut_persona", "domicilio", "direccion", "direccion_particular",
  "placa_patente", "numero_inscripcion", "numero_matricula", "rol_avaluo", "fojas",
  "cuenta_bancaria", "numero_cuenta", "firma", "datos_parientes", "datos_del_conyuge",
  "datos_personas_tutela_curatela", "patrimonio_tutela_curatela", "otros_antecedentes",
  "fecha_nacimiento", "observaciones", "notaria_consulado",
]);

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function normalizeName(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

function label(value) {
  if (Array.isArray(value)) {
    const nombres = value.map((item) => label(item)).filter(Boolean);
    return nombres.length ? nombres.join(", ") : null;
  }
  if (value && typeof value === "object") {
    return value.nombre ?? value.name ?? null;
  }
  return value ?? null;
}

function cleanText(value) {
  const raw = label(value);
  if (raw === null || raw === undefined) return null;
  const text = String(raw).replace(/\s+/g, " ").trim();
  return text || null;
}

/** Estado declarado de un campo ausente. Nunca se devuelve 0 por ausencia. */
function estadoAusencia(valor) {
  if (valor === null || valor === undefined) return "sin_informacion_declarada";
  const text = String(valor).replace(/\s+/g, " ").trim();
  if (/^RESERVADO$/i.test(text)) return "reservado";
  if (text === "-" || /^NO\s*INFORMADO$/i.test(text)) return "no_publicado";
  return null;
}

/** Campo de texto con estado explícito: `{ valor, estado }`. */
function campo(value, stats, { missing = "sin_informacion_declarada", allow = null } = {}) {
  const text = cleanText(value);
  if (text === null) return { valor: null, estado: missing };
  // Ningún texto público puede conservar un RUT, venga de la categoría que venga.
  const saneado = text.replace(new RegExp(RUT_PATTERN.source, "g"), "[RUT RESERVADO]");
  if (saneado !== text) stats.reservadoFieldsCount += 1;
  const textoSanitizado = saneado || text;
  const estado = estadoAusencia(textoSanitizado);
  if (estado === "reservado") stats.reservadoFieldsCount += 1;
  if (estado !== null) return { valor: null, estado };
  if (allow && !allow.test(textoSanitizado)) return { valor: null, estado: "no_disponible" };
  return { valor: textoSanitizado, estado: null };
}

const INSTITUCIONAL = /\b(S\.?A\.?|LTDA|SPA|EIRL|E\.I\.R\.L|UNIVERSIDAD|INSTITUTO|COLEGIO|SENADO|CAMARA|CÁMARA|MUNICIPALIDAD|GOBIERNO|MINISTERIO|SERVICIO|SERVICIOS|CONSEJO|FUNDACION|FUNDACIÓN|ASOCIACION|ASOCIACIÓN|BANCO|EMPRESA|CORPORACION|CORPORACIÓN|SOCIEDAD|CLUB|PARTIDO|DIRECCION|DIRECCIÓN|OFICINA|HOSPITAL|CLINICA|CLÍNICA|ESCUELA|ACADEMIA|COMITE|COMITÉ|CONSORCIO|COOPERATIVA|COOPEUCH|FINTUAL|FORUM|NOTARIA|NOTARÍA)\b/i;

/**
 * Los nombres de personas naturales declarados como "razón social" se omiten:
 * pueden corresponder al cónyuge o a familiares. No se infiere su identidad.
 */
function esNombrePersona(texto) {
  const palabras = String(texto ?? "").trim().split(/\s+/).filter(Boolean);
  if (palabras.length < 2 || palabras.length > 4) return false;
  if (INSTITUCIONAL.test(texto)) return false;
  return palabras.every((palabra) => /^[A-ZÁÉÍÓÚÑ][A-Za-zÁÉÍÓÚÑáéíóúñ'-]*$/.test(palabra));
}

function publicarEntidad(campoEntidad, stats) {
  if (campoEntidad.valor !== null && esNombrePersona(campoEntidad.valor)) {
    stats.reservadoFieldsCount += 1;
    return { valor: null, estado: "reservado" };
  }
  return campoEntidad;
}

/** Identificadores personales que nunca deben llegar al texto publicado. */
const RUT_PATTERN = /\b\d{1,3}(?:\.\d{3}){2}-[\dkK]\b|\b\d{7,8}-[\dkK]\b/g;
const ROL_PATTERN = /\bROL\b[\s:]*(?:N[°ºo]\s*)?\d[\d.\-\s]{2,20}\b/gi;
const PATENTE_PATTERN = /\b[A-Z]{2,3}[- ]?\d{3,4}\b|\b[A-Z]{2,4}[- ]\d{2,4}\b/g;
const DIRECCION_PATTERN = /\b(?:AVENIDA|AV\.?|CALLE|PASEAJE|PJE\.?|ALAMEDA|BOULEVARD|BLVD\.?|DIAGONAL|CAMINO|CARRETERA|V[IÍ]A)\s+[^,.;\n]{2,60}/gi;
const NUMERO_DOMICILIO_PATTERN = /\bN[°ºo]\s*\.?\s*\d{1,5}\b/gi;
const LUGAR_RESIDENCIAL_PATTERN = /\b(?:LO|LOS|LAS|LA)\s+[A-ZÁÉÍÓÚÑ][\wÁÉÍÓÚÑ'-]*\b/g;
const RESIDENCIAL_PATTERN = /\b(?:INMUEBLE|DOMICILIO|DIRECCI[ÓO]N|CASA|DEPARTAMENTO|RESIDENCIA|PROPIEDAD)\b/i;
const DATO_SENSIBLE_PATTERN = /\b(?:RUT|C[ÉE]DULA|INVALIDEZ|AUTISTA|ENFERMEDAD|DIAGN[ÓO]STICO|SALUD|HIJ[OA]S?|C[ÓO]NYUGE|PARIENTES?|CU[ÑN]AD[OA]|DOMICILIO|DIRECCI[ÓO]N|AVENIDA|CALLE|ROL|PPU|PATENTE|INSCRIPCION|INSCRIPCI[ÓO]N|NACIMIENTO|EDAD)\b/i;

function regexNombre(nombre, flags) {
  const escapado = String(nombre).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escapado}\\b`, flags);
}

/** Nombres del declarante vinculados que pueden aparecer en notas libres. */
function nombresReservados(raw) {
  const nombres = new Set();
  const agregar = (persona) => {
    if (!persona || typeof persona !== "object") return;
    for (const clave of ["nombre", "Apellido_Paterno", "Apellido_Materno"]) {
      const valor = cleanText(persona[clave]);
      if (valor && !/^RESERVADO$/i.test(valor) && valor.length >= 3) nombres.add(valor);
    }
  };
  agregar(raw.Datos_del_Declarante);
  agregar(raw.Datos_del_Conyuge);
  for (const pariente of asArray(raw.Datos_Parientes)) agregar(pariente);
  for (const persona of asArray(raw.Datos_Personas_Tutela_Curatela)) agregar(persona);
  return [...nombres].sort((a, b) => b.length - a.length);
}

/**
 * Publica una nota libre sin RUT, direcciones residenciales, roles, patentes
 * ni nombres de familiares. La ausencia se conserva con estado explícito.
 */
function projectOtrosAntecedentes(raw, stats) {
  const items = asArray(raw.Otros_Antecedentes);
  if (items.length === 0) return [{ descripcion: null, estado: "sin_informacion_declarada", requiereRevision: false }];
  const nombres = nombresReservados(raw);
  return items.map((item) => {
    const original = cleanText(item.Descripcion ?? item);
    const base = campo(item.Descripcion ?? item, stats);
    if (base.valor === null) return { descripcion: null, estado: base.estado, requiereRevision: false };
    const sensible = DATO_SENSIBLE_PATTERN.test(original ?? "")
      || nombres.some((nombre) => regexNombre(nombre, "i").test(original ?? ""));
    let texto = original
      .replace(RUT_PATTERN, "[RUT RESERVADO]")
      .replace(ROL_PATTERN, "[ROL RESERVADO]")
      .replace(PATENTE_PATTERN, "[PATENTE RESERVADA]")
      .replace(DIRECCION_PATTERN, "[DIRECCION RESERVADA]")
      .replace(/\bDOMICILIO\b/gi, "[DIRECCION RESERVADA]");
    if (RESIDENCIAL_PATTERN.test(original)) {
      texto = texto
        .replace(LUGAR_RESIDENCIAL_PATTERN, "[DIRECCION RESERVADA]")
        .replace(NUMERO_DOMICILIO_PATTERN, "[NUMERO RESERVADO]");
    }
    for (const nombre of nombres) {
      texto = texto.replace(regexNombre(nombre, "gi"), "[NOMBRE RESERVADO]");
    }
    texto = cleanText(texto);
    if (texto === null) return { descripcion: null, estado: "reservado", requiereRevision: true };
    const redactado = texto !== original;
    if (redactado) stats.reservadoFieldsCount += 1;
    return {
      descripcion: texto,
      estado: redactado ? "reservado" : null,
      requiereRevision: sensible || redactado,
    };
  });
}

function parseNumber(text) {
  if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return null;
  const value = Number(text.replace(",", "."));
  return Number.isFinite(value) ? value : null;
}

function campoNumero(value, stats, missing = "sin_informacion_declarada") {
  const base = campo(value, stats, { missing });
  if (base.valor === null) return { valor: null, estado: base.estado };
  const numero = parseNumber(base.valor);
  return numero === null
    ? { valor: null, estado: "no_disponible" }
    : { valor: numero, estado: null };
}

/**
 * Todo monto lleva tipoMonto. Un monto ausente tiene valor null,
 * tipoMonto `no_informado` y un estado que explica la ausencia.
 */
function monto(value, stats, tipoMonto, { moneda = null, missing = "sin_informacion_declarada" } = {}) {
  const numero = campoNumero(value, stats, missing);
  return {
    valor: numero.valor,
    tipoMonto: numero.valor === null ? "no_informado" : tipoMonto,
    estado: numero.estado,
    moneda: campo(moneda, stats, { missing: "no_aplica" }),
  };
}

function isoDate(value, stats, missing = "sin_informacion_declarada") {
  const base = campo(value, stats, { missing });
  if (base.valor === null) return base;
  const match = /^(\d{4})[\/-](\d{2})[\/-](\d{2})/.exec(base.valor);
  if (!match) return { valor: null, estado: "no_disponible" };
  return { valor: `${match[1]}-${match[2]}-${match[3]}`, estado: null };
}

/** Huella estable del item para comparar declaraciones sin inferir operaciones. */
function clave(categoria, ...partes) {
  const texto = [categoria, ...partes.map((parte) => cleanText(parte) ?? "")]
    .map((parte) => parte.toLowerCase().replace(/\s+/g, " ").trim()).join("|");
  let hash = 2166136261;
  for (let index = 0; index < texto.length; index += 1) {
    hash ^= texto.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${categoria}-${(hash >>> 0).toString(36)}`;
}

function asArray(value) {
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === "object");
  return value && typeof value === "object" ? [value] : [];
}

function uniqueBy(items, keyOf) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sparqlQuery({ years, personas = [], limit, offset }) {
  const yearFilter = years.length === 1
    ? `FILTER(SUBSTR(STR(?fecha), 1, 4) = "${years[0]}")`
    : `FILTER(SUBSTR(STR(?fecha), 1, 4) >= "${years[0]}" && SUBSTR(STR(?fecha), 1, 4) <= "${years[years.length - 1]}")`;
  const personaFilter = personas.length
    ? `VALUES ?persona { ${personas.map((uri) => `<${uri}>`).join(" ")} }`
    : `VALUES ?cargo { ${CARGO_URIS.join(" ")} } ?d prob:poseeCargo ?cargo .`;
  return `PREFIX prob: <${ONTOLOGY}>
 SELECT DISTINCT ?d ?persona ?fecha ?json WHERE {
   GRAPH ${GRAPH} {
     ${personaFilter}
     ?d a prob:Declaracion ;
        prob:declaracionDe ?persona ;
        prob:fechaDeclaracion ?fecha ;
        prob:jsonCargado ?json .
     ${yearFilter}
   }
 } ORDER BY ?fecha ?d LIMIT ${limit} OFFSET ${offset}`;
}

async function sparqlRows(endpoint, query) {
  const target = `${endpoint}?format=json&query=${encodeURIComponent(query)}`;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(target, {
        headers: { Accept: "application/sparql-results+json", "User-Agent": "ElCambioMetro-FichaProbidad/1.0" },
        signal: AbortSignal.timeout(240_000),
      });
      if (!response.ok) throw new Error(`SPARQL_HTTP_${response.status}`);
      const payload = JSON.parse(await response.text());
      const rows = payload?.results?.bindings;
      if (!Array.isArray(rows)) throw new Error("INVALID_SPARQL_SCHEMA");
      return rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value?.value])));
    } catch (error) {
      lastError = error;
      if (attempt < 2) await new Promise((done) => setTimeout(done, 1000 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function fetchDeclarations(endpoint, { years, personas = [], pageSize = 200 }) {
  const all = [];
  const scope = personas.length ? `personas ${personas.length}` : `cargos ${CARGO_URIS.length}`;
  // El endpoint rechaza VALUES muy largos: se consulta en bloques de 40 URIs.
  const bloques = personas.length ? chunk(personas, 40) : [[]];
  for (const bloque of bloques) {
    for (let offset = 0; ; offset += pageSize) {
      const rows = await sparqlRows(endpoint, sparqlQuery({ years, personas: bloque, limit: pageSize, offset }));
      all.push(...rows);
      process.stderr.write(`InfoProbidad ${years[0]}-${years[years.length - 1]} (${scope}): ${all.length} declaraciones descargadas\n`);
      if (rows.length < pageSize) break;
    }
  }
  return all;
}

function chunk(items, size) {
  const bloques = [];
  for (let index = 0; index < items.length; index += size) bloques.push(items.slice(index, index + size));
  return bloques;
}

function parseDeclaracion(row) {
  try {
    return JSON.parse(row.json);
  } catch {
    throw new Error(`INVALID_PROBIDAD_JSON: ${row.d}`);
  }
}

function projectInmuebles(items, titular, stats, extranjero) {
  const categoria = extranjero ? "bienes_inmuebles_extranjero" : "bienes_inmuebles_chile";
  return asArray(items).map((item) => {
    const region = campo(item.Region, stats, { missing: extranjero ? "no_aplica" : "sin_informacion_declarada" });
    const comuna = campo(item.Comuna, stats, { missing: extranjero ? "no_aplica" : "sin_informacion_declarada" });
    const avaluo = extranjero ? item.Valor_Corriente_En_Plaza : item.Avaluo_Fiscal;
    return {
      clave: clave(categoria, cleanText(region.valor), cleanText(comuna.valor), cleanText(item.Ciudad), cleanText(avaluo), cleanText(item.Annio)),
      titular,
      categoria,
      region,
      comuna,
      pais: campo(item.Pais, stats, { missing: extranjero ? "sin_informacion_declarada" : "no_aplica" }),
      ciudad: campo(item.Ciudad, stats, { missing: extranjero ? "sin_informacion_declarada" : "no_aplica" }),
      avaluoFiscal: monto(avaluo, stats, extranjero ? "valor_declarado" : "avaluo_fiscal", {
        moneda: extranjero ? item.Tipo_Moneda : null,
      }),
      fechaAdquisicion: isoDate(item.Fecha_Adquisicion, stats),
      porcentaje: campoNumero(item.Porcentaje, stats),
      anio: campoNumero(item.Annio, stats),
      formaPropiedad: campo(item.Forma_Propiedad, stats),
      gravamenes: campo(asArray(item.Gravamenes).map((g) => cleanText(g.Tipo_Gravamen)).filter(Boolean).join(", ") || null, stats, { missing: "no_aplica" }),
    };
  });
}

function projectVehiculos(items, titular, stats) {
  const categoria = "vehiculos_motorizados";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Marca), cleanText(item.Modelo), cleanText(item.Annio_Fabricacion), cleanText(item.Avaluo_Fiscal)),
    titular,
    categoria,
    tipo: campo(item.Tipo_Vehiculo, stats),
    marca: campo(item.Marca, stats),
    modelo: campo(item.Modelo, stats),
    anio: campoNumero(item.Annio_Fabricacion, stats),
    avaluoFiscal: monto(item.Avaluo_Fiscal, stats, "avaluo_fiscal"),
    fechaAdquisicion: isoDate(item.Fecha_Adquisicion, stats),
    porcentaje: campoNumero(item.Porcentaje, stats),
    gravamenes: campo(item.Gravamenes, stats, { missing: "no_aplica" }),
  }));
}

function projectNaves(items, titular, stats) {
  const categoria = "naves_artefactos_navales";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Tipo_Nave), cleanText(item.Nombre_Embarcacion), cleanText(item.Annio_Fabricacion)),
    titular,
    categoria,
    tipo: campo(item.Tipo_Nave, stats),
    nombre: campo(item.Nombre_Embarcacion, stats),
    anio: campoNumero(item.Annio_Fabricacion, stats),
    tasacion: monto(item.Tasacion, stats, "valor_mercado"),
    tonelaje: campoNumero(item.Tonelaje, stats),
    porcentaje: campoNumero(item.Porcentaje, stats),
  }));
}

function projectAcciones(items, titular, stats, extranjero) {
  const categoria = extranjero ? "derechos_acciones_extranjero" : "derechos_acciones_chile";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Nombre_Razon_Social), cleanText(item.Titulo_Derecho_Accion), cleanText(item.Cantidad_Porcentaje), cleanText(item.Pais)),
    titular,
    categoria,
    titulo: campo(item.Titulo_Derecho_Accion, stats),
    razonSocial: campo(item.Nombre_Razon_Social, stats),
    giro: campo(item.Giro_Registrado_SII, stats),
    porcentaje: campoNumero(item.Cantidad_Porcentaje, stats),
    valor: monto(item.Valor_Corriente_Plazo_Valor_Libro, stats, "valor_declarado"),
    pais: campo(item.Pais, stats, { missing: extranjero ? "sin_informacion_declarada" : "no_aplica" }),
    fechaAdquisicion: isoDate(item.Fecha_Adquisicion, stats),
    controlador: campo(item.Tiene_Calidad_Controlador, stats, { missing: "no_aplica" }),
    gravamenes: campo(item.Gravamenes, stats, { missing: "no_aplica" }),
  }));
}

function categoriaInstrumento(titulo) {
  const texto = normalizeName(titulo);
  if (!texto) return "valores_transables";
  if (/apv|ahorro previsional|pensiones/.test(texto)) return "ahorro_previsional_voluntario";
  if (/cuenta|saldos en cuentas/.test(texto)) return "cuentas_ahorro";
  if (/deposito|depósitos/.test(texto)) return "depositos_plazo";
  if (/seguro/.test(texto)) return "seguros";
  if (/contrato|administracion|administración|mandato/.test(texto)) return "contratos_administracion_valores";
  return "valores_transables";
}

function projectValores(items, titular, stats, extranjero) {
  const categoria = extranjero ? "valores_transables_extranjero" : "valores_transables_chile";
  return asArray(items).map((item) => {
    const titulo = campo(item.Titulo_Documento, stats);
    const otroTitulo = campo(item.Otro_Titulo_Documento, stats, { missing: "no_aplica" });
    const tituloEfectivo = titulo.valor && /^OTR[OA]$/i.test(titulo.valor) && otroTitulo.valor
      ? otroTitulo.valor : titulo.valor;
    return {
      clave: clave(categoria, tituloEfectivo, cleanText(item.Nombre_Razon_SocialEmisor), cleanText(item.Cantidad_Representa), cleanText(item.Valor_Corriente_Plaza)),
      titular,
      categoria,
      subcategoria: categoriaInstrumento(tituloEfectivo),
      tipo: { valor: tituloEfectivo, estado: tituloEfectivo === null ? titulo.estado : null },
      emisor: campo(item.Nombre_Razon_SocialEmisor, stats),
      cantidad: campoNumero(item.Cantidad_Representa, stats),
      valor: monto(item.Valor_Corriente_Plaza, stats, "valor_declarado", { moneda: item.Tipo_Moneda }),
      pais: campo(item.Pais_Emision_Valores, stats, { missing: extranjero ? "sin_informacion_declarada" : "no_aplica" }),
      moneda: campo(item.Tipo_Moneda, stats, { missing: "no_aplica" }),
      fechaAdquisicion: isoDate(item.Fecha_Adquisicion, stats),
      gravamenes: campo(item.Gravamenes, stats, { missing: "no_aplica" }),
    };
  });
}

function projectOtrosBienes(items, titular, stats) {
  const categoria = "otros_bienes_muebles_no_registrables";
  return asArray(items).map((item) => {
    const tipo = campo(item.Tipo_Bien, stats);
    return {
      clave: clave(categoria, cleanText(tipo.valor), cleanText(item.Descripcion), cleanText(item.Monto)),
      titular,
      categoria,
      subcategoria: categoriaInstrumento(tipo.valor),
      tipo,
      descripcion: campo(item.Descripcion, stats),
      monto: monto(item.Monto, stats, "valor_declarado"),
    };
  });
}

function projectOtrosBienesRegistrables(items, titular, stats) {
  const categoria = "otros_bienes_muebles_registrables";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Descripcion_Del_Bien), cleanText(item.Valor_Comercial_Estimado), cleanText(item.Annio_Inscripcion)),
    titular,
    categoria,
    descripcion: campo(item.Descripcion_Del_Bien, stats),
    registro: campo(item.Tipo_Nombre_Del_Registro, stats, { missing: "no_aplica" }),
    anio: campoNumero(item.Annio_Inscripcion, stats),
    valorComercialEstimado: monto(item.Valor_Comercial_Estimado, stats, "valor_mercado"),
    porcentaje: campoNumero(item.Porcentaje, stats),
  }));
}

function projectDerechosAgua(items, titular, stats) {
  const categoria = "derechos_aprovechamiento_aguas";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Numero_Resolucion), cleanText(item.Annio_Resolucion), cleanText(item.Tipo_Derecho), cleanText(item.Naturaleza_Agua)),
    titular,
    categoria,
    tipo: campo(item.Tipo_Derecho, stats),
    naturaleza: campo(item.Naturaleza_Agua, stats),
    region: campo(item.Region, stats),
    numeroResolucion: campo(item.Numero_Resolucion, stats),
    anioResolucion: campoNumero(item.Annio_Resolucion, stats),
    entidadEmisora: campo(item.Entidad_Emisora, stats),
  }));
}

function projectConcesiones(items, titular, stats) {
  const categoria = "concesiones";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Tipo_Concesion), cleanText(item.Numero), cleanText(item.Annio)),
    titular,
    categoria,
    tipo: campo(item.Tipo_Concesion, stats),
    numero: campo(item.Numero, stats),
    anio: campoNumero(item.Annio, stats),
    acto: campo(item.Acto_Que_Otorga, stats),
    servicioEmisor: campo(item.Servicio_Emisor, stats),
  }));
}

function projectMandatos(items, titular, stats) {
  const categoria = "contratos_administracion_valores";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Razon_Social_Mandatario), cleanText(item.Fecha_Celebracion), cleanText(item.Valor_Comercial_Global_Cartera_Activos)),
    titular,
    categoria,
    mandatario: publicarEntidad(campo(item.Razon_Social_Mandatario, stats), stats),
    fecha: isoDate(item.Fecha_Celebracion, stats),
    valor: monto(item.Valor_Comercial_Global_Cartera_Activos, stats, "valor_declarado"),
  }));
}

function projectFuentes(items, titular, stats) {
  const categoria = "otras_fuentes_conflicto_intereses";
  return asArray(items).map((item) => ({
    clave: clave(categoria, cleanText(item.Fuente_Conflicto)),
    titular,
    categoria,
    fuente: campo(item.Fuente_Conflicto, stats),
  }));
}

function projectActividades(items, titular, stats, fuente) {
  return uniqueBy(asArray(items).map((item) => {
    const rubro = campo(item.Rubro, stats);
    const otroRubro = campo(item.Otro_Rubro, stats, { missing: "no_aplica" });
    const rubroEfectivo = rubro.valor && /^OTR[OA]$/i.test(rubro.valor) && otroRubro.valor
      ? otroRubro.valor : rubro.valor;
    return {
      clave: clave("actividad", titular, cleanText(item.Tipo_Actividad), rubroEfectivo, cleanText(item.Nombre_Razon_Social), cleanText(item.Fecha_Inicio), fuente),
      titular,
      fuente,
      tipo: campo(item.Tipo_Actividad, stats),
      rubro: { valor: rubroEfectivo, estado: rubroEfectivo === null ? rubro.estado : null },
      entidad: publicarEntidad(campo(item.Nombre_Razon_Social, stats, { missing: "sin_informacion_declarada" }), stats),
      fechaInicio: isoDate(item.Fecha_Inicio, stats),
      fechaTermino: isoDate(item.Fecha_Termino, stats, "sin_informacion_declarada"),
      clasificacion: campo(item.Clasificacion, stats, { missing: "sin_informacion_declarada" }),
      naturalezaVinculo: campo(item.Naturaleza_Vinculo, stats, { missing: "no_aplica" }),
      objeto: campo(item.Objeto_Entidad, stats, { missing: "no_aplica" }),
    };
  }), (item) => item.clave);
}

function emptyAssets() {
  return {
    bienesInmueblesChile: [],
    bienesInmueblesExtranjero: [],
    otrosBienesMueblesRegistrables: [],
    otrosBienesMueblesNoRegistrables: [],
    vehiculosMotorizados: [],
    navesArtefactosNavales: [],
    derechosAccionesChile: [],
    derechosAccionesExtranjero: [],
    valoresTransablesChile: [],
    valoresTransablesExtranjero: [],
    cuentasAhorro: [],
    ahorroPrevisionalVoluntario: [],
    depositosPlazo: [],
    seguros: [],
    contratosAdministracionValores: [],
    derechosAprovechamientoAguas: [],
    concesiones: [],
    mandatos: [],
    otrasFuentesConflictoIntereses: [],
  };
}

const BUCKETS = {
  cuentas_ahorro: "cuentasAhorro",
  ahorro_previsional_voluntario: "ahorroPrevisionalVoluntario",
  depositos_plazo: "depositosPlazo",
  seguros: "seguros",
  contratos_administracion_valores: "contratosAdministracionValores",
};

function addAssets(activos, raw, titular, stats) {
  activos.bienesInmueblesChile.push(...projectInmuebles(raw.Bienes_Inmuebles_Situados_En_Chile, titular, stats, false));
  activos.bienesInmueblesExtranjero.push(...projectInmuebles(raw.Bienes_Inmuebles_Situados_En_Extranjero, titular, stats, true));
  activos.otrosBienesMueblesRegistrables.push(...projectOtrosBienesRegistrables(raw.Otros_Bienes_Muebles, titular, stats));
  const otrosBienes = projectOtrosBienes(raw.Otros_Bienes, titular, stats);
  activos.otrosBienesMueblesNoRegistrables.push(...otrosBienes);
  activos.vehiculosMotorizados.push(...projectVehiculos(raw.Vehiculos_Motorizados, titular, stats));
  activos.navesArtefactosNavales.push(...projectNaves(raw.Naves_Artefactos_Navales, titular, stats));

  const accionesChile = projectAcciones(raw.Derechos_Acciones_Chile, titular, stats, false);
  const accionesExtranjero = projectAcciones(raw.Derechos_Acciones_Extranjero, titular, stats, true);
  activos.derechosAccionesChile.push(...accionesChile);
  activos.derechosAccionesExtranjero.push(...accionesExtranjero);
  activos.concesiones.push(...projectConcesiones(asArray(raw.Concesiones), titular, stats));

  const valores = [
    ...projectValores(raw.Instrumentos_Valor_TransableChile, titular, stats, false),
    ...projectValores(raw.Instrumentos_Valor_TransableExtranjero, titular, stats, true),
  ];
  activos.valoresTransablesChile.push(...valores.filter((item) => item.categoria === "valores_transables_chile"));
  activos.valoresTransablesExtranjero.push(...valores.filter((item) => item.categoria === "valores_transables_extranjero"));

  for (const item of [...valores, ...otrosBienes]) {
    const bucket = BUCKETS[item.subcategoria];
    if (bucket) activos[bucket].push(item);
  }

  activos.derechosAprovechamientoAguas.push(...projectDerechosAgua(
    [...asArray(raw.Derecho_Aprovechamiento_De_Aguas), ...asArray(raw.Derechos_Aprovechamiento_De_Aguas)], titular, stats,
  ));
  const mandatos = projectMandatos(raw.Contratos, titular, stats);
  activos.mandatos.push(...mandatos);
  // `Contratos` es la categoría oficial de administración de valores; se
  // publica también bajo ese nombre sin cambiar la titularidad ni el monto.
  activos.contratosAdministracionValores.push(...mandatos.map((item) => ({
    ...item,
    categoria: "contratos_administracion_valores",
  })));
  activos.otrasFuentesConflictoIntereses.push(...projectFuentes(raw.Otras_Fuentes, titular, stats));
}

function addNestedAcciones(activos, raw, titular, stats) {
  for (const item of asArray(raw.Derechos_Acciones_Chile)) {
    activos.concesiones.push(...projectConcesiones(item.Concesiones, titular, stats));
    activos.bienesInmueblesChile.push(...projectInmuebles(item.Bienes_Inmuebles_Situados_En_Chile, titular, stats, false));
    activos.derechosAccionesChile.push(...projectAcciones(item.Derechos_Acciones_Chile, titular, stats, false));
  }
}

function projectDeudas(pasivos, titular, stats) {
  return asArray(pasivos?.Individualiza_Deudas).map((debt) => ({
    clave: clave("deuda", titular, cleanText(debt.Tipo_Obligacion_Deuda), cleanText(debt.Nombre_Razon_Social_Acreedor), cleanText(debt.Monto_Adeudado_Pesos)),
    titular,
    tipo: campo(debt.Tipo_Obligacion_Deuda, stats),
    acreedor: publicarEntidad(campo(debt.Nombre_Razon_Social_Acreedor, stats), stats),
    monto: monto(debt.Monto_Adeudado_Pesos, stats, "monto_adeudado"),
  }));
}

/** Deudas por pensión de alimentos: campo público separado de `Individualiza_Deudas`. */
function projectDeudasPensionAlimentos(pasivos, titular, stats) {
  return asArray(pasivos?.Deudas_Pension_Alimentos).map((deuda) => ({
    clave: clave("deuda_pension_alimentos", titular, cleanText(deuda.Monto_Total_Adeudado_Pesos), cleanText(deuda.Ins_Reg_Deudores)),
    titular,
    categoria: "deudas_pension_alimentos",
    montoTotal: monto(deuda.Monto_Total_Adeudado_Pesos, stats, "monto_adeudado"),
    inscritoRegistroDeudores: campo(deuda.Ins_Reg_Deudores, stats, { missing: "no_aplica" }),
  }));
}

function projectParientes(raw) {
  const parientes = asArray(raw.Datos_Parientes);
  const porParentesco = {};
  for (const pariente of parientes) {
    const parentesco = cleanText(pariente.Parentesco) ?? "NO_ESPECIFICADO";
    const estado = estadoAusencia(parentesco);
    const categoria = estado === null ? parentesco : "NO_ESPECIFICADO";
    porParentesco[categoria] = (porParentesco[categoria] ?? 0) + 1;
  }
  return { total: parientes.length, porParentesco };
}

function projectRecord(row, stats) {
  const raw = parseDeclaracion(row);
  const declarant = raw.Datos_del_Declarante ?? {};
  const nombreCompleto = [declarant.nombre, declarant.Apellido_Paterno, declarant.Apellido_Materno]
    .map(cleanText).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!nombreCompleto) throw new Error(`INVALID_DECLARANT_NAME: ${row.d}`);
  if (!Number.isInteger(raw.Id_Declaracion)) throw new Error(`INVALID_ID_DECLARACION: ${row.d}`);

  const entity = raw.Datos_Entidad_Por_La_Que_Declara ?? {};
  const pasivos = raw.Pasivos ?? {};
  const fechaDeclaracion = isoDate(row.fecha, stats);
  if (fechaDeclaracion.valor === null) throw new Error(`INVALID_DECLARATION_DATE: ${row.d}`);

  const activos = emptyAssets();
  addAssets(activos, raw, "declarante", stats);
  // Concesiones y bienes inmuebles anidados dentro de Derechos_Acciones_Chile.
  addNestedAcciones(activos, raw, "declarante", stats);
  const patrimonioConyuge = raw.Patrimonio_Conyuge ?? {};
  if (patrimonioConyuge && Object.keys(patrimonioConyuge).length > 0) {
    addAssets(activos, patrimonioConyuge, "conyuge", stats);
    addNestedAcciones(activos, patrimonioConyuge, "conyuge", stats);
  }

  const actividades = [
    ...projectActividades(raw.Actividades_Profesionales_A_La_Fecha, "declarante", stats, "a_la_fecha"),
    ...projectActividades(raw.Actividades_Profesionales_Ultimos_12_Meses, "declarante", stats, "ultimos_12_meses"),
    ...projectActividades(raw.Actividades_Profesionales_Conyuge, "conyuge", stats, "conyuge"),
  ];

  const deudas = [
    ...projectDeudas(pasivos, "declarante", stats),
    ...projectDeudas(patrimonioConyuge.Pasivos, "conyuge", stats),
  ];

  const declaraBienesConyuge = cleanText(raw.Declara_Bienes_Conyuge);
  const conyugeDeclarado = Boolean(raw.Datos_del_Conyuge) || /^true$/i.test(declaraBienesConyuge ?? "");

  return {
    id: String(raw.Id_Declaracion),
    idDeclaracion: raw.Id_Declaracion,
    uri: row.d,
    urlOficial: row.d,
    matchNombre: normalizeName(nombreCompleto),
    nombreCompleto,
    fecha: fechaDeclaracion.valor,
    fechaEstado: fechaDeclaracion.estado,
    anio: Number(fechaDeclaracion.valor.slice(0, 4)),
    periodo: campoNumero(raw.Periodo, stats, "no_aplica"),
    tipoDeclaracion: campo(raw.Tipo_Declaracion, stats),
    fechaAsuncion: isoDate(entity.Fecha_Asuncion_Cargo ?? entity.Fecha_Asuncion, stats, "no_aplica"),
    cargo: campo(entity.Cargo_Funcion, stats),
    organismo: campo(entity.Servicio_Entidad, stats),
    profesion: campo(declarant.Profesion_Oficio, stats),
    // `jsonCargado` no publica formación académica; se marca como no disponible.
    formacion: { valor: null, estado: "no_disponible" },
    estadoCivil: campo(declarant.Estado_Civil, stats),
    regimenPatrimonial: campo(declarant.Regimen_Patrimonial, stats),
    activos,
    pasivos: {
      montoGlobal: monto(pasivos.Monto_Global_Pesos, stats, "monto_global_pasivos", { missing: "no_publicado" }),
      montoGlobalConyuge: monto(patrimonioConyuge.Pasivos?.Monto_Global_Pesos, stats, "monto_global_pasivos", {
        missing: "no_aplica",
      }),
      deudas,
      deudasPensionAlimentos: [
        ...projectDeudasPensionAlimentos(pasivos, "declarante", stats),
        ...projectDeudasPensionAlimentos(patrimonioConyuge.Pasivos, "conyuge", stats),
      ],
    },
    actividades,
    conyuge: {
      declarado: conyugeDeclarado,
      estado: conyugeDeclarado ? null : "no_aplica",
      bienesDeclarados: /^true$/i.test(declaraBienesConyuge ?? ""),
      bienesEstado: declaraBienesConyuge === null ? "sin_informacion_declarada" : null,
    },
    otrosAntecedentes: projectOtrosAntecedentes(raw, stats),
    parientes: projectParientes(raw),
    reservadoFieldsCount: stats.reservadoFieldsCount,
  };
}

/** Rechaza cualquier campo personal: nombres de familiares, RUN, direcciones, etc. */
function assertNoPersonalData(value, path = "") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoPersonalData(item, `${path}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (BANNED_KEYS.has(key.toLowerCase())) throw new Error(`PERSONAL_FIELD_IN_PUBLIC_DATASET: ${path}.${key}`);
      assertNoPersonalData(item, `${path}.${key}`);
    }
  }
}

function sortRecords(records) {
  return records.sort((a, b) =>
    a.matchNombre.localeCompare(b.matchNombre, "es-CL")
    || a.fecha.localeCompare(b.fecha)
    || a.id.localeCompare(b.id),
  );
}

const yearsArg = argument("--years", YEARS.join(","));
const years = yearsArg.split(",").map((year) => year.trim());
if (years.some((year) => !/^\d{4}$/.test(year))) throw new Error("INVALID_YEARS");
const endpoint = argument("--endpoint", DEFAULT_ENDPOINT);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(argument("--output", join(root, "data", "ficha-probidad.json")));
if (!output.startsWith(`${root}\\`) && !output.startsWith(`${root}/`)) throw new Error("INVALID_OUTPUT_PATH");

// 1. Semilla: declaraciones 2026 con cargo parlamentario; de ahí salen las
//    personas URIs cuyo historial completo se publicará.
const seedRows = await fetchDeclarations(endpoint, { years: [SEED_YEAR] });
if (seedRows.length === 0) throw new Error(`INFOPROBIDAD_EMPTY_YEAR: ${SEED_YEAR}`);
const personas = new Set();
for (const row of seedRows) {
  const raw = parseDeclaracion(row);
  const cargo = cleanText(raw.Datos_Entidad_Por_La_Que_Declara?.Cargo_Funcion);
  if (CARGOS_PUBLICADOS.has(cargo)) personas.add(row.persona);
}
if (personas.size === 0) throw new Error("INFOPROBIDAD_NO_PARLAMENTARIANS");

// 2. Historial completo 2022-2026 de esas personas.
const allRows = await fetchDeclarations(endpoint, { years, personas: [...personas] });
const uniqueRows = new Map(allRows.map((row) => [row.d, row]));

const records = [];
for (const row of uniqueRows.values()) {
  if (!row.d || !row.persona || !row.json) throw new Error("INVALID_SPARQL_ROW");
  const stats = { reservadoFieldsCount: 0 };
  records.push(projectRecord(row, stats));
}
sortRecords(records);
assertNoPersonalData(records);

const ids = new Set(records.map((record) => record.id));
if (ids.size !== records.length) throw new Error("DUPLICATE_ID_DECLARACION");
const uris = new Set(records.map((record) => record.uri));
if (uris.size !== records.length) throw new Error("DUPLICATE_URI_DECLARACION");

const serialized = `${JSON.stringify(records, null, 2)}\n`;
const rutFugado = new RegExp(RUT_PATTERN.source, "g").exec(serialized);
if (rutFugado) throw new Error(`RUT_IN_PUBLIC_DATASET: ${JSON.stringify(serialized.slice(Math.max(0, rutFugado.index - 180), rutFugado.index + 180))}`);
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, serialized, "utf8");

const porAnio = {};
for (const record of records) porAnio[record.anio] = (porAnio[record.anio] ?? 0) + 1;
console.log(JSON.stringify({
  years,
  seedDeclarations: seedRows.length,
  personas: personas.size,
  declarationsDownloaded: allRows.length,
  published: records.length,
  porAnio,
  reservadoFields: records.reduce((total, record) => total + record.reservadoFieldsCount, 0),
  bytes: Buffer.byteLength(serialized, "utf8"),
  output,
  sample: records.find((record) => record.id === "1728443") ?? records[0],
}, null, 2));
