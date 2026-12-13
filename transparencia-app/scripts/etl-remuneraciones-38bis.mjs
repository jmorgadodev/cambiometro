import fs from "node:fs";
import path from "node:path";
import { buildHistory, checksumRows, compareRows, dedupeExactRows, extractPeriod, latestCsvPeriod, parseCsvRows, parseRows, SOURCE_CSV_URL, SOURCE_URL, validate38BisSnapshot, validate38BisHistory } from "./etl/remuneraciones-38bis-parser.mjs";

import { buildParliamentarySalaryView } from "./etl/remuneraciones-38bis-parliamentary.mjs";

const root = process.cwd();
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const argument = process.argv[index];
  if (!argument.startsWith("--")) continue;
  args.set(argument, process.argv[index + 1]?.startsWith("--") ? true : process.argv[++index] ?? true);
}

const outputPath = String(args.get("--output") || path.join("data", "remuneraciones-38bis-publico.json"));
const auditPath = String(args.get("--audit-output") || path.join("data", "remuneraciones-38bis-publico-audit.json"));
const historyPath = String(args.get("--history-output") || path.join("data", "remuneraciones-38bis-publico-historico.json"));
const previousPath = args.get("--previous");
const previousHistoryPath = args.get("--previous-history");

async function fetchWithRetry(url, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "user-agent": "transparencia-impulsacv (ETL sueldos 38 bis)" },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, 1_500 * attempt));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error(`No fue posible consultar ${url} tras ${attempts} intentos: ${lastError?.message ?? lastError}`, { cause: lastError });
}

function readJson(filePath, fallback = null) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

const previous = readJson(previousPath);
const previousHistory = args.has("--require-published-baseline")
  ? readJson(previousHistoryPath) : readJson(previousHistoryPath, readJson(historyPath, { schema_version: 1, source_id: "remuneraciones-38bis", periodos: [] }));
if (args.has("--require-published-baseline") && (!previous || !previousHistory)) throw new Error("38BIS_PUBLISHED_BASELINE_REQUIRED");
if (previous) validate38BisSnapshot(previous);
validate38BisHistory(previousHistory);

let response;
let registros;
let mes;
let sourceCsvRows = [];
try {
  response = await fetchWithRetry(SOURCE_CSV_URL);
  const csv = new TextDecoder("utf-8").decode(new Uint8Array(await response.arrayBuffer()));
  const csvRows = parseCsvRows(csv);
  const latestPeriod = latestCsvPeriod(csvRows);
  if (!csvRows.length || !latestPeriod) throw new Error("CSV 38 bis sin filas válidas o período reconocible");
  sourceCsvRows = csvRows;
  registros = csvRows.filter((row) => row.periodo === latestPeriod).map(({ periodo: _periodo, ...row }) => row);
  mes = latestPeriod;
} catch (error) {
  console.warn(`CSV 38 bis no disponible; se intenta la página HTML: ${error.message}`);
  response = await fetchWithRetry(SOURCE_URL);
  const html = new TextDecoder("utf-8").decode(new Uint8Array(await response.arrayBuffer()));
  registros = parseRows(html);
  mes = extractPeriod(html);
}
const rowsBeforeDedupe = registros.length;
registros = dedupeExactRows(registros);
const exactDuplicateRowsRemoved = rowsBeforeDedupe - registros.length;
if (exactDuplicateRowsRemoved) console.warn(`38 bis: ${exactDuplicateRowsRemoved} fila(s) exacta(s) duplicada(s) en la fuente del período ${mes}; el snapshot conserva una sola copia`);
if (registros.length < 500) throw new Error(`Se parsearon ${registros.length} filas; se requieren al menos 500 para publicar.`);

const extraidoEn = new Date().toISOString();
const checksum = checksumRows(registros);
const current = {
  schema_version: 2,
  fuente: "Comisión para la Fijación de Remuneraciones (art. 38 bis) · registro público",
  url: SOURCE_URL,
  mes,
  extraido_en: extraidoEn,
  filas: registros.length,
  checksum_sha256: checksum,
  registros,
};
const candidate = validate38BisSnapshot(current, { previous });
const delta = compareRows(previous?.registros, registros, previous?.mes ?? null);
const reconcilePeriods = String(args.get("--reconcile-history-periods") || "").split(",").map((period) => period.trim()).filter(Boolean);
const history = buildHistory(previous, previousHistory, current, { csvRows: sourceCsvRows, reconcilePeriods });
const historyChecksum = checksumRows(history.periodos);
const historyOnlyChange = candidate.status === "unchanged" && historyChecksum !== checksumRows(previousHistory?.periodos ?? []);
const publicationStatus = historyOnlyChange ? "history_reconciled" : candidate.status;
const audit = {
  schema_version: 1,
  source_id: "remuneraciones-38bis",
  mes,
  extraido_en: extraidoEn,
  checksum_sha256: checksum,
  history_checksum_sha256: historyChecksum,
  filas: registros.length,
  exact_duplicate_rows_removed: exactDuplicateRowsRemoved,
  history_reconciled_periods: reconcilePeriods,
  filas_congreso: registros.filter((row) => row.partida === "Congreso Nacional").length,
  filas_fuera_congreso: registros.filter((row) => row.partida !== "Congreso Nacional").length,
  delta,
  d1_rows_read: 0,
  d1_rows_written: 0,
  storage: "r2",
  publication_status: publicationStatus,
  notas: [
    "Entrada y salida describen presencia o ausencia entre snapshots; no prueban por sí solas un nombramiento o término jurídico.",
    "La fuente publica el período de remuneración y la institución es responsable de la información reportada.",
    "Los montos no incluyen jornada, fecha de contratación, descuentos ni motivo de diferencias; se conserva el valor informado sin imputarlo.",
  ],
};

const parliamentary = args.has("--output") ? null : buildParliamentarySalaryView(current, history);

for (const [filePath, value] of [[outputPath, current], [auditPath, audit], [historyPath, history]]) {
  fs.mkdirSync(path.dirname(path.resolve(root, filePath)), { recursive: true });
  fs.writeFileSync(path.resolve(root, filePath), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

// Mantiene la salida histórica del conector para consumidores antiguos que aún la importan.
if (!args.has("--output")) {
  fs.writeFileSync(path.join(root, "data", "remuneraciones-38bis.json"), `${JSON.stringify(parliamentary, null, 2)}\n`, "utf8");
}

console.log(JSON.stringify({ status: "ok", rows: current.filas, month: current.mes, checksum, delta, d1: { rowsRead: 0, rowsWritten: 0 } }, null, 2));
