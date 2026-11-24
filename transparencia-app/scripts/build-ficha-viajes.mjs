/**
 * Construye data/ficha-viajes.json con las cuatro procedencias públicas:
 * misiones y pasajes del Senado (API), detalle de viáticos del portal de
 * transparencia del Senado (tipo=200) y viajes de la Cámara de Diputados.
 *
 * Si la Cámara bloquea (403/429 o desafío Cloudflare), se reporta en `sources`
 * con cero registros: nunca se inventan viajes. Si bloquea el portal de
 * transparencia del Senado, la construcción falla: no se publica un snapshot
 * parcial como si fuera el universo completo.
 *
 * Los registros se agrupan por persona+fecha+destino+objeto. Un viaje presente
 * en varias fuentes se cuenta UNA vez y conserva todas sus procedencias en
 * `fuentes[]`; los pasajes nunca se mezclan con misiones.
 *
 * Uso: node scripts/build-ficha-viajes.mjs
 */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SENADO_MISIONES_URL,
  SENADO_PASAJES_URL,
  SENADO_VIATICOS_URL,
  SENADO_VIATICOS_ANIOS_NO_DISPONIBLES,
  assertSinCamposInternos,
  deduplicarRegistros,
  fetchMisionesSenado,
  fetchPasajesSenado,
  fetchViaticosSenado,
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

function sinCamposCrudos(registro) {
  const limpio = { ...registro };
  delete limpio.values;
  return limpio;
}

function verificarPrivacidad(payload) {
  const texto = JSON.stringify(payload);
  if (/"(?:ip|usuario)":/.test(texto)) throw new Error("FICHA_VIAJES_CAMPO_INTERNO_FILTRADO");
  assertSinCamposInternos(payload.records);
  return true;
}

async function main() {
  const [misiones, pasajes, viaticos] = await Promise.all([
    fetchMisionesSenado(),
    fetchPasajesSenado(),
    fetchViaticosSenado(),
  ]);
  console.log(`[ficha-viajes] Senado API: ${misiones.length} misiones, ${pasajes.length} pasajes`);
  console.log(`[ficha-viajes] Senado transparencia tipo=200: ${viaticos.registros.length} viáticos en ${viaticos.anios.length} años`);

  let camara = [];
  let columnasOriginales = [];
  let estadoCamara = "publicado";
  let motivoCamara = null;
  try {
    const respuesta = await fetchViajesCamara();
    camara = respuesta.registros;
    columnasOriginales = respuesta.columnasOriginales ?? [];
    console.log(`[ficha-viajes] Cámara: ${camara.length} viajes`);
  } catch (error) {
    if (!esBloqueoCamara(error)) throw error;
    estadoCamara = "bloqueado";
    motivoCamara = `Fuente no accesible (${String(error.message)})`;
    console.warn(`[ficha-viajes] Cámara bloqueada: ${motivoCamara}. 0 registros; no se fabrican datos.`);
  }

  const crudos = [...misiones, ...pasajes, ...viaticos.registros, ...camara];
  const deduplicados = deduplicarRegistros(crudos);
  const records = ordenar(deduplicados.registros.map(sinCamposCrudos));
  const payload = {
    generatedAt: new Date().toISOString(),
    sources: [
      {
        fuente: "senado_misiones",
        url: SENADO_MISIONES_URL,
        estado: "publicado",
        registros: misiones.length,
        descripcion: "Misiones internacionales del Senado. El monto publicado es el costo de la misión informado por la fuente, nunca el valor de un pasaje.",
      },
      {
        fuente: "senado_pasajes",
        url: SENADO_PASAJES_URL,
        estado: "publicado",
        registros: pasajes.length,
        descripcion: "Pasajes aéreos nacionales del Senado. La fuente no publica monto (estado 'no_disponible'); cada pasaje cuenta como pasaje, no como misión.",
      },
      {
        fuente: "senado_viaticos",
        url: SENADO_VIATICOS_URL,
        estado: "publicado",
        registros: viaticos.registros.length,
        descripcion: "Detalle de viáticos del portal de transparencia del Senado (tipo=200). Los montos son viáticos, nunca costo total ni valor de pasaje.",
        anios: viaticos.anios,
        registrosPorAnio: viaticos.porAnio,
        aniosNoDisponibles: SENADO_VIATICOS_ANIOS_NO_DISPONIBLES,
        motivoAniosNoDisponibles: "2006-2017 publican otro formato sin la tabla 'Detalle de viáticos' con monto en $; no se infieren registros ni montos.",
        columnasOriginales: ["Pasajero", "Destino", "Fecha Ida", "Fecha Regreso", "Objeto del viaje", "Monto en $"],
      },
      {
        fuente: "camara_viajes",
        url: CAMARA_VIAJES_URL,
        estado: estadoCamara,
        registros: camara.length,
        descripcion: "Tabla global de viajes de la Cámara de Diputados. Conserva 'costo_total' y financiador informados por la fuente.",
        ...(columnasOriginales.length ? { columnasOriginales } : {}),
        ...(motivoCamara ? { motivo: motivoCamara } : {}),
      },
    ],
    deduplicacion: {
      criterio: "persona+fecha+destinoNormalizado+objeto; los pasajes nunca se agrupan con misiones",
      ...deduplicados.estadisticas,
    },
    records,
  };

  verificarPrivacidad(payload);
  mkdirSync(dirname(SALIDA), { recursive: true });
  const temporal = `${SALIDA}.next`;
  const contenido = `${JSON.stringify(payload, null, 0)}\n`;
  writeFileSync(temporal, contenido, "utf8");
  renameSync(temporal, SALIDA);
  console.log(`[ficha-viajes] ${records.length} registros únicos (${deduplicados.estadisticas.duplicadosAbsorbidos} duplicados absorbidos) → ${SALIDA}`);
  console.log(`[ficha-viajes] verificación: sin campos 'ip' ni 'usuario'; ${(Buffer.byteLength(contenido, "utf8") / 1024 / 1024).toFixed(2)} MiB`);
}

main().catch((error) => {
  console.error(`[ficha-viajes] fallo: ${String(error?.message ?? error)}`);
  process.exitCode = 1;
});
