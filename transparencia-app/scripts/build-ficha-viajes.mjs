/**
 * Construye data/ficha-viajes.json con misiones/pasajes del Senado y viajes
 * de la Cámara. Si Cámara bloquea (403/429 o desafío Cloudflare), se reporta
 * el bloqueo en `sources` con cero registros: nunca se inventan viajes.
 *
 * Uso: node scripts/build-ficha-viajes.mjs
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SENADO_MISIONES_URL,
  SENADO_PASAJES_URL,
  fetchMisionesSenado,
  fetchPasajesSenado,
} from "./etl/connectors/senado-viajes.mjs";
import {
  CAMARA_VIAJES_URL,
  esBloqueoCamara,
  fetchViajesCamara,
} from "./etl/connectors/camara-viajes.mjs";

const proyecto = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SALIDA = join(proyecto, "data", "ficha-viajes.json");

function ordenar(records) {
  return records.sort((a, b) =>
    String(b.fecha ?? "").localeCompare(String(a.fecha ?? ""))
    || a.fuente.localeCompare(b.fuente)
    || a.id.localeCompare(b.id));
}

async function main() {
  const [misiones, pasajes] = await Promise.all([fetchMisionesSenado(), fetchPasajesSenado()]);
  console.log(`[ficha-viajes] Senado: ${misiones.length} misiones, ${pasajes.length} pasajes`);

  let camara = [];
  let columnasOriginales = [];
  let estadoCamara = "publicado";
  let motivoCamara = null;
  try {
    const respuesta = await fetchViajesCamara();
    camara = respuesta.registros.map((record) => {
      const limpio = { ...record };
      delete limpio.values;
      return limpio;
    });
    columnasOriginales = respuesta.columnasOriginales ?? [];
    console.log(`[ficha-viajes] Cámara: ${camara.length} viajes`);
  } catch (error) {
    if (!esBloqueoCamara(error)) throw error;
    estadoCamara = "bloqueado";
    motivoCamara = `Fuente no accesible (${String(error.message)})`;
    console.warn(`[ficha-viajes] Cámara bloqueada: ${motivoCamara}. 0 registros; no se fabrican datos.`);
  }

  const records = ordenar([...misiones, ...pasajes, ...camara]);
  const payload = {
    generatedAt: new Date().toISOString(),
    sources: [
      {
        fuente: "senado_misiones",
        url: SENADO_MISIONES_URL,
        estado: "publicado",
        registros: misiones.length,
        descripcion: "Misiones al extranjero del Senado; monto publicado sólo si es entero no negativo.",
      },
      {
        fuente: "senado_pasajes",
        url: SENADO_PASAJES_URL,
        estado: "publicado",
        registros: pasajes.length,
        descripcion: "Pasajes aéreos nacionales del Senado; la fuente no publica monto.",
      },
      {
        fuente: "camara_viajes",
        url: CAMARA_VIAJES_URL,
        estado: estadoCamara,
        registros: camara.length,
        descripcion: "Tabla global de viajes de la Cámara de Diputados.",
        ...(columnasOriginales.length ? { columnasOriginales } : {}),
        ...(motivoCamara ? { motivo: motivoCamara } : {}),
      },
    ],
    records,
  };

  mkdirSync(dirname(SALIDA), { recursive: true });
  const temporal = `${SALIDA}.next`;
  writeFileSync(temporal, `${JSON.stringify(payload, null, 0)}\n`, "utf8");
  renameSync(temporal, SALIDA);
  console.log(`[ficha-viajes] ${records.length} registros → ${SALIDA}`);
}

main().catch((error) => {
  console.error(`[ficha-viajes] fallo: ${String(error?.message ?? error)}`);
  process.exitCode = 1;
});
