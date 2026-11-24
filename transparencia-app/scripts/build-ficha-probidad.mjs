/**
 * Construye `data/ficha-probidad.json` desde el grafo InfoProbidad del CPLT.
 *
 * Alcance: declaraciones del año 2026 con cargo DIPUTADO/DA o SENADOR(A).
 * Sólo se lee `prob:jsonCargado` y se proyecta una lista blanca de campos
 * patrimoniales. El RUN del declarante, el domicilio, la placa patente, los
 * datos de parientes/cónyuge/tutela y las notas libres (`Otros_Antecedentes`)
 * quedan fuera: están RESERVADOS en la fuente o protegidos por Ley 20.880 art. 6.
 * Los campos RESERVADOS o "-" se guardan como `null` y se contabilizan;
 * la ausencia nunca se convierte en cero.
 *
 * Uso: node scripts/build-ficha-probidad.mjs [--year 2026] [--output data/ficha-probidad.json]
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
const RESERVED = /^(?:RESERVADO|-)$/i;
const BANNED_KEYS = new Set([
  "run", "rut", "rut_persona", "domicilio", "direccion", "direccion_particular",
  "placa_patente", "numero_inscripcion", "cuenta_bancaria", "numero_cuenta",
  "firma", "datos_parientes", "datos_del_conyuge", "datos_personas_tutela_curatela",
  "otros_antecedentes", "fecha_nacimiento",
]);

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function normalizeName(value) {
  return String(value ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

function reserved(stats) {
  stats.reservadoFieldsCount += 1;
  return null;
}

function label(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value.nombre ?? value.name ?? null;
  }
  return value ?? null;
}

function cleanText(value, stats) {
  const raw = label(value);
  if (raw === null || raw === undefined) return null;
  const text = String(raw).replace(/\s+/g, " ").trim();
  if (RESERVED.test(text)) return reserved(stats);
  return text || null;
}

function cleanAmount(value, stats) {
  const raw = label(value);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const text = String(raw).replace(/\s+/g, "").trim();
  if (RESERVED.test(text)) return reserved(stats);
  if (!text) return null;
  if (!/^-?\d+(?:[.,]\d+)?$/.test(text)) return null;
  const amount = Number(text.replace(",", "."));
  return Number.isFinite(amount) ? amount : null;
}

function cleanYear(value, stats) {
  const amount = cleanAmount(value, stats);
  return amount === null ? null : Math.trunc(amount);
}

function compactRut(value) {
  return String(value ?? "").replace(/[^0-9kK]/g, "").toUpperCase();
}

function legalRut(value, stats) {
  const text = cleanText(value, stats);
  if (!text) return null;
  return /^\d{7,8}[0-9K]$/.test(compactRut(text)) ? text : null;
}

function isoDate(value, stats) {
  const text = cleanText(value, stats);
  if (!text) return null;
  const match = /^(\d{4})[\/-](\d{2})[\/-](\d{2})/.exec(text);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : text.slice(0, 10);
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

function sparqlQuery(year, limit, offset) {
  return `PREFIX prob: <${ONTOLOGY}>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?d ?persona ?fecha ?json WHERE {
  GRAPH ${GRAPH} {
    ?d a prob:Declaracion ;
       prob:declaracionDe ?persona ;
       prob:fechaDeclaracion ?fecha ;
       prob:poseeCargo ?cargo ;
       prob:jsonCargado ?json .
    VALUES ?cargo { ${CARGO_URIS.join(" ")} }
    FILTER(SUBSTR(STR(?fecha), 1, 4) = "${year}")
  }
} ORDER BY ?d LIMIT ${limit} OFFSET ${offset}`;
}

async function sparqlRows(url, query) {
  const target = `${url}?format=json&query=${encodeURIComponent(query)}`;
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(target, {
        headers: { Accept: "application/sparql-results+json", "User-Agent": "ElCambioMetro-FichaProbidad/1.0" },
        signal: AbortSignal.timeout(180_000),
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

async function fetchDeclarations(endpoint, year, pageSize = 500) {
  const all = [];
  for (let offset = 0; ; offset += pageSize) {
    const rows = await sparqlRows(endpoint, sparqlQuery(year, pageSize, offset));
    all.push(...rows);
    process.stderr.write(`InfoProbidad ${year}: ${all.length} declaraciones descargadas\n`);
    if (rows.length < pageSize) return all;
  }
}

function projectInterests(raw, stats) {
  const items = [
    ...asArray(raw.Actividades_Profesionales_A_La_Fecha),
    ...asArray(raw.Actividades_Profesionales_Ultimos_12_Meses),
  ];
  return uniqueBy(items.map((item) => {
    const rubro = cleanText(item.Rubro, stats);
    const otroRubro = cleanText(item.Otro_Rubro, stats);
    return {
      tipo: cleanText(item.Tipo_Actividad, stats),
      rubro: rubro && /^OTR[OA]$/i.test(rubro) && otroRubro ? otroRubro : rubro,
    };
  }), (item) => `${item.tipo ?? ""}|${item.rubro ?? ""}`);
}

function projectAssets(raw, stats) {
  const inmuebles = asArray(raw.Bienes_Inmuebles_Situados_En_Chile).map((item) => ({
    region: cleanText(item.Region, stats),
    comuna: cleanText(item.Comuna, stats),
    avaluoFiscal: cleanAmount(item.Avaluo_Fiscal, stats),
    porcentaje: cleanAmount(item.Porcentaje, stats),
    gravamenes: cleanText(item.Gravamenes, stats),
    anio: cleanYear(item.Annio, stats),
  }));
  const vehiculos = asArray(raw.Vehiculos_Motorizados).map((item) => ({
    tipo: cleanText(item.Tipo_Vehiculo, stats),
    marca: cleanText(item.Marca, stats),
    modelo: cleanText(item.Modelo, stats),
    anio: cleanYear(item.Annio_Fabricacion, stats),
    avaluoFiscal: cleanAmount(item.Avaluo_Fiscal, stats),
    porcentaje: cleanAmount(item.Porcentaje, stats),
  }));
  const shareSources = [
    ...asArray(raw.Derechos_Acciones_Chile),
    ...asArray(raw.Derechos_Acciones_Extranjero),
  ];
  const acciones = shareSources.map((item) => ({
    razonSocial: cleanText(item.Nombre_Razon_Social, stats),
    rutJuridico: legalRut(item.RUT, stats),
    porcentaje: cleanAmount(item.Cantidad_Porcentaje, stats),
    valor: cleanAmount(item.Valor_Corriente_Plazo_Valor_Libro, stats),
    pais: cleanText(item.Pais, stats),
  }));
  const valores = [
    ...asArray(raw.Instrumentos_Valor_TransableChile),
    ...asArray(raw.Instrumentos_Valor_TransableExtranjero),
  ].map((item) => ({
    tipo: cleanText(item.Titulo_Documento, stats),
    emisor: cleanText(item.Nombre_Razon_SocialEmisor, stats),
    cantidad: cleanAmount(item.Cantidad_Representa, stats),
    valor: cleanAmount(item.Valor_Corriente_Plaza, stats),
    pais: cleanText(item.Pais_Emision_Valores, stats),
    moneda: cleanText(item.Tipo_Moneda, stats),
  }));
  const derechosAgua = asArray(raw.Derecho_Aprovechamiento_De_Aguas).map((item) => ({
    tipo: cleanText(item.Tipo_Derecho, stats),
    naturaleza: cleanText(item.Naturaleza_Agua, stats),
    region: cleanText(item.Region, stats),
    numeroResolucion: cleanText(item.Numero_Resolucion, stats),
    anioResolucion: cleanYear(item.Annio_Resolucion, stats),
    entidadEmisora: cleanText(item.Entidad_Emisora, stats),
  }));
  const concesiones = uniqueBy(shareSources.flatMap((item) => asArray(item.Concesiones)).map((item) => ({
    tipo: cleanText(item.Tipo_Concesion, stats),
    numero: cleanText(item.Numero, stats),
    anio: cleanYear(item.Annio, stats),
    acto: cleanText(item.Acto_Que_Otorga, stats),
    servicioEmisor: cleanText(item.Servicio_Emisor, stats),
  })), (item) => JSON.stringify(item));
  const mandatos = asArray(raw.Contratos).map((item) => ({
    mandatario: cleanText(item.Razon_Social_Mandatario, stats),
    fecha: isoDate(item.Fecha_Celebracion, stats),
    valor: cleanAmount(item.Valor_Comercial_Global_Cartera_Activos, stats),
  }));
  return { inmuebles, vehiculos, acciones, valores, derechosAgua, concesiones, mandatos };
}

function projectRecord(row, stats) {
  let raw;
  try {
    raw = JSON.parse(row.json);
  } catch {
    throw new Error(`INVALID_PROBIDAD_JSON: ${row.d}`);
  }
  const declarant = raw.Datos_del_Declarante ?? {};
  const nombreCompleto = [declarant.nombre, declarant.Apellido_Paterno, declarant.Apellido_Materno]
    .map((part) => cleanText(part, stats)).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
  if (!nombreCompleto) throw new Error(`INVALID_DECLARANT_NAME: ${row.d}`);
  const entity = raw.Datos_Entidad_Por_La_Que_Declara ?? {};
  const pasivos = raw.Pasivos ?? {};
  const fechaDeclaracion = isoDate(row.fecha, stats) ?? isoDate(raw.Fecha_de_la_Declaracion, stats);
  if (!fechaDeclaracion) throw new Error(`INVALID_DECLARATION_DATE: ${row.d}`);

  return {
    id: row.d,
    matchNombre: normalizeName(nombreCompleto),
    nombreCompleto,
    cargo: cleanText(entity.Cargo_Funcion, stats),
    fecha: fechaDeclaracion,
    tipoDeclaracion: cleanText(raw.Tipo_Declaracion, stats),
    urlOficial: row.d,
    profesion: cleanText(declarant.Profesion_Oficio, stats),
    // `jsonCargado` no expone un campo de formación académica: se deja null,
    // nunca se infiere de Otros_Antecedentes (puede contener datos personales).
    formacion: null,
    estadoCivil: cleanText(declarant.Estado_Civil, stats),
    regimenPatrimonial: cleanText(declarant.Regimen_Patrimonial, stats),
    activos: projectAssets(raw, stats),
    pasivos: {
      montoGlobal: cleanAmount(pasivos.Monto_Global_Pesos, stats),
      deudas: asArray(pasivos.Individualiza_Deudas).map((debt) => ({
        tipo: cleanText(debt.Tipo_Obligacion_Deuda, stats),
        acreedor: cleanText(debt.Nombre_Razon_Social_Acreedor, stats),
        monto: cleanAmount(debt.Monto_Adeudado_Pesos, stats),
      })),
    },
    intereses: projectInterests(raw, stats),
    familiaresCount: Array.isArray(raw.Datos_Parientes) ? raw.Datos_Parientes.length : 0,
    reservadoFieldsCount: stats.reservadoFieldsCount,
  };
}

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

function keepLatestByPerson(rows) {
  const byPerson = new Map();
  for (const row of rows) {
    if (!row.d || !row.persona || !row.fecha || !row.json) throw new Error("INVALID_SPARQL_ROW");
    const previous = byPerson.get(row.persona);
    const sortKey = `${row.fecha.slice(0, 10)}|${row.d}`;
    if (!previous || sortKey > previous.sortKey) byPerson.set(row.persona, { row, sortKey });
  }
  const candidates = [...byPerson.values()].map(({ row }) => row);
  const byName = new Map();
  let homonyms = 0;
  for (const row of candidates) {
    const stats = { reservadoFieldsCount: 0 };
    const record = projectRecord(row, stats);
    if (record.cargo !== "DIPUTADO/DA" && record.cargo !== "SENADOR(A)") {
      throw new Error(`UNEXPECTED_CARGO: ${record.cargo}`);
    }
    const current = byName.get(record.matchNombre);
    if (!current || `${record.fecha}|${record.id}` > `${current.fecha}|${current.id}`) {
      if (current) homonyms += 1;
      byName.set(record.matchNombre, record);
    } else {
      homonyms += 1;
    }
  }
  return { records: [...byName.values()].sort((a, b) => a.matchNombre.localeCompare(b.matchNombre, "es-CL")), homonyms, people: byPerson.size };
}

const year = argument("--year", "2026");
if (!/^\d{4}$/.test(year)) throw new Error("INVALID_YEAR");
const endpoint = argument("--endpoint", DEFAULT_ENDPOINT);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(argument("--output", join(root, "data", "ficha-probidad.json")));
if (!output.startsWith(`${root}\\`) && !output.startsWith(`${root}/`)) throw new Error("INVALID_OUTPUT_PATH");

const rows = await fetchDeclarations(endpoint, year);
if (rows.length === 0) throw new Error(`INFOPROBIDAD_EMPTY_YEAR: ${year}`);
const { records, homonyms, people } = keepLatestByPerson(rows);
assertNoPersonalData(records);
const matches = new Set(records.map((record) => record.matchNombre));
if (matches.size !== records.length) throw new Error("DUPLICATE_MATCH_NOMBRE");
const serialized = `${JSON.stringify(records, null, 2)}\n`;
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, serialized, "utf8");
process.stderr.write(`Homónimos con el mismo nombre normalizado: ${homonyms}\n`);
console.log(JSON.stringify({
  year,
  declarations: rows.length,
  people,
  published: records.length,
  homonyms,
  reservadoFields: records.reduce((total, record) => total + record.reservadoFieldsCount, 0),
  bytes: Buffer.byteLength(serialized, "utf8"),
  output,
  sample: records[0],
}, null, 2));
