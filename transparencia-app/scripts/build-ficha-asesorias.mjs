/**
 * Construye data/ficha-asesorias.json con asesorías externas de Cámara y Senado.
 *
 * El snapshot local de Cámara es la fuente prioritaria. Cuando una fuente
 * externa bloquea (403/429 o desafío Cloudflare) se registra `estado:
 * 'bloqueado'`, motivo y cero registros de esa fuente; nunca se inventan
 * asesorías ni se convierten informes/formularios en registros nuevos.
 *
 * Uso: node scripts/build-ficha-asesorias.mjs
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAMARA_ASESORIAS_URL,
  esBloqueoCamaraAsesorias,
  fetchAsesoriasCamara,
  registrosDesdeSnapshotLocal,
} from "./etl/connectors/camara-asesorias.mjs";
import {
  SENADO_ASESORIAS_PORTAL_URL,
  SENADO_CONTRATOS_URL,
  SENADO_INFORMES_URL,
  esBloqueoSenado,
  fetchContratosSenado,
  fetchInformesSenado,
  urlConAmbito,
  urlInformesPorAmbito,
  vincularDocumentosSenado,
} from "./etl/connectors/senado-asesorias.mjs";

const proyecto = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SALIDA = join(proyecto, "data", "ficha-asesorias.json");
const SNAPSHOTS_LOCALES = [
  { path: join(proyecto, "data", "personal-apoyo.json"), etiqueta: "snapshot versionado" },
  { path: join(proyecto, "artifacts", "fichas", "published-inputs", "personal-apoyo.json"), etiqueta: "snapshot publicado local" },
];
const PERFILES = join(proyecto, "data", "camara-perfiles-oficiales-verificados.json");

const CONFIG_CONTRATOS = [
  {
    fuente: "senado_contratos_individual",
    ambito: "individual",
    url: `${urlConAmbito(SENADO_CONTRATOS_URL, "individual")}&ano=999999&vigente=1`,
    descripcion: "Contratos vigentes de asesoría individual del Senado, todos los años de inicio.",
  },
  {
    fuente: "senado_contratos_individual_anteriores",
    ambito: "individual",
    url: `${urlConAmbito(SENADO_CONTRATOS_URL, "individual")}&ano=999999&vigente=0`,
    descripcion: "Contratos individuales de senadores anteriores publicados por el Senado.",
  },
  {
    fuente: "senado_contratos_comite",
    ambito: "comite",
    url: `${urlConAmbito(SENADO_CONTRATOS_URL, "comite")}&ano=999999`,
    descripcion: "Contratos de asesoría para comités parlamentarios, separados de los individuales. El origen no distingue vigencia para comités.",
  },
];

const CONFIG_INFORMES = [
  {
    fuente: "senado_informes_individual",
    ambito: "individual",
    url: urlInformesPorAmbito(SENADO_INFORMES_URL, "individual"),
    descripcion: "Formularios y respaldos del año en curso; documentos del contrato, no asesorías nuevas.",
  },
  {
    fuente: "senado_informes_comite",
    ambito: "comite",
    url: urlInformesPorAmbito(SENADO_INFORMES_URL, "comite"),
    descripcion: "Formularios y respaldos de comités del año en curso; documentos del contrato.",
  },
];

function motivo(error) {
  return `Fuente no accesible (${String(error?.message ?? error)})`;
}

function fuenteBloqueada(config, error, descripcion) {
  return {
    fuente: config.fuente,
    url: config.url,
    estado: "bloqueado",
    registros: 0,
    descripcion: descripcion ?? config.descripcion,
    motivo: motivo(error),
  };
}

function cargarSnapshotLocal() {
  for (const candidato of SNAPSHOTS_LOCALES) {
    if (!existsSync(candidato.path)) continue;
    const contenido = JSON.parse(readFileSync(candidato.path, "utf8"));
    const conSeccion = Object.values(contenido?.diputados ?? {})
      .filter((diputado) => diputado?.transparencia_camara?.asesorias_externas).length;
    if (!conSeccion) continue;
    return {
      dataset: contenido,
      path: candidato.path,
      etiqueta: candidato.etiqueta,
      generadoEn: contenido.generado_en ?? null,
      diputadosConSeccion: conSeccion,
    };
  }
  return null;
}

function ordenar(records) {
  return records.sort((a, b) =>
    String(b.periodo ?? "").localeCompare(String(a.periodo ?? ""))
    || a.fuente.localeCompare(b.fuente)
    || a.id.localeCompare(b.id));
}

async function main() {
  const perfiles = existsSync(PERFILES)
    ? JSON.parse(readFileSync(PERFILES, "utf8"))?.profiles ?? {}
    : {};
  const local = cargarSnapshotLocal();
  const registrosLocales = local ? registrosDesdeSnapshotLocal(local.dataset, { profiles: perfiles }) : [];
  console.log(`[ficha-asesorias] Cámara local: ${registrosLocales.length} registros (${local?.etiqueta ?? "sin snapshot"})`);

  const fuentes = [{
    fuente: "camara_asesorias_local",
    url: CAMARA_ASESORIAS_URL,
    estado: local ? "publicado" : "no_disponible",
    registros: registrosLocales.length,
    descripcion: "transparencia_camara.asesorias_externas ya integrado; montos mensuales informados por diputado y mes.",
    ...(local?.path ? { archivoLocal: local.path } : {}),
    ...(local?.generadoEn ? { generadoEn: local.generadoEn, diputadosConSeccion: local.diputadosConSeccion } : {}),
  }, {
    fuente: "senado_portal",
    url: SENADO_ASESORIAS_PORTAL_URL,
    estado: "publicado",
    registros: 0,
    descripcion: "Portal informativo de asesorías externas. La tabla de contratos no publica montos: los honorarios mensuales de los PDF no se suman al contrato.",
  }];

  const resultadosContratos = await Promise.allSettled(CONFIG_CONTRATOS.map(async (config) => {
    const respuesta = await fetchContratosSenado({ url: config.url, ambito: config.ambito });
    return { config, respuesta };
  }));

  const contratos = [];
  for (const [indice, resultado] of resultadosContratos.entries()) {
    const config = CONFIG_CONTRATOS[indice];
    if (resultado.status === "fulfilled") {
      contratos.push(...resultado.value.respuesta.registros);
      fuentes.push({
        fuente: config.fuente,
        url: config.url,
        estado: "publicado",
        registros: resultado.value.respuesta.registros.length,
        descripcion: config.descripcion,
      });
      console.log(`[ficha-asesorias] ${config.fuente}: ${resultado.value.respuesta.registros.length} contratos`);
      continue;
    }
    if (!esBloqueoSenado(resultado.reason)) throw resultado.reason;
    fuentes.push(fuenteBloqueada(config, resultado.reason));
    console.warn(`[ficha-asesorias] ${config.fuente} bloqueado: ${motivo(resultado.reason)}. 0 registros.`);
  }

  const resultadosInformes = await Promise.allSettled(CONFIG_INFORMES.map(async (config) => {
    const respuesta = await fetchInformesSenado({ url: config.url, ambito: config.ambito });
    return { config, respuesta };
  }));
  const documentos = [];
  for (const [indice, resultado] of resultadosInformes.entries()) {
    const config = CONFIG_INFORMES[indice];
    if (resultado.status === "fulfilled") {
      documentos.push(...resultado.value.respuesta.documentos);
      fuentes.push({
        fuente: config.fuente,
        url: config.url,
        estado: "publicado",
        registros: 0,
        documentos: resultado.value.respuesta.documentos.length,
        descripcion: config.descripcion,
      });
      console.log(`[ficha-asesorias] ${config.fuente}: ${resultado.value.respuesta.documentos.length} documentos`);
      continue;
    }
    if (!esBloqueoSenado(resultado.reason)) throw resultado.reason;
    fuentes.push(fuenteBloqueada(config, resultado.reason));
    console.warn(`[ficha-asesorias] ${config.fuente} bloqueado: ${motivo(resultado.reason)}. 0 registros.`);
  }

  const vinculadas = vincularDocumentosSenado(contratos, documentos);
  for (const config of CONFIG_CONTRATOS) {
    const entrada = fuentes.find((fuente) => fuente.fuente === config.fuente && fuente.estado === "publicado");
    if (entrada) {
      entrada.registros = vinculadas.registros.filter((registro) => registro.enlaceOrigen === config.url).length;
    }
  }

  let registrosCamaraWeb = [];
  let estadoWeb = "publicado";
  let motivoWeb = null;
  try {
    const respuesta = await fetchAsesoriasCamara({ profiles: perfiles });
    registrosCamaraWeb = respuesta.registros;
    console.log(`[ficha-asesorias] Cámara web: ${respuesta.registros.length} registros disponibles`);
  } catch (error) {
    if (!esBloqueoCamaraAsesorias(error)) throw error;
    estadoWeb = "bloqueado";
    motivoWeb = motivo(error);
    console.warn(`[ficha-asesorias] Cámara web bloqueada: ${motivoWeb}. 0 registros; se conserva el snapshot local.`);
  }
  const usarWeb = !registrosLocales.length && registrosCamaraWeb.length > 0;
  fuentes.push({
    fuente: "camara_asesorias_web",
    url: CAMARA_ASESORIAS_URL,
    estado: estadoWeb,
    registros: usarWeb ? registrosCamaraWeb.length : 0,
    descripcion: usarWeb
      ? "Tabla global oficial usada por no existir snapshot local con asesorías."
      : "Tabla global oficial consultada sólo como referencia: el snapshot local es la fuente prioritaria.",
    ...(motivoWeb ? { motivo: motivoWeb } : {}),
  });

  const registros = ordenar([
    ...(usarWeb ? registrosCamaraWeb : registrosLocales),
    ...vinculadas.registros,
  ]);
  const payload = {
    generatedAt: new Date().toISOString(),
    sources: fuentes,
    registrosSinContratoSenado: vinculadas.documentosSinContrato,
    records: registros,
  };

  mkdirSync(dirname(SALIDA), { recursive: true });
  const temporal = `${SALIDA}.next`;
  writeFileSync(temporal, `${JSON.stringify(payload, null, 0)}\n`, "utf8");
  renameSync(temporal, SALIDA);
  console.log(`[ficha-asesorias] ${registros.length} registros → ${SALIDA}`);
}

main().catch((error) => {
  console.error(`[ficha-asesorias] fallo: ${String(error?.message ?? error)}`);
  process.exitCode = 1;
});
