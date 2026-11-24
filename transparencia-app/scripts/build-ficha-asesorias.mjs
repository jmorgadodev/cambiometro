/**
 * Construye data/ficha-asesorias.json con profesionales, contratos/períodos y
 * documentos de asesoría externa de Cámara y Senado.
 *
 * El snapshot local de Cámara es la fuente prioritaria. Cuando una fuente
 * externa bloquea (403/429 o desafío Cloudflare) se registra `estado:
 * 'no_disponible'` y su motivo técnico, sin texto de "fuente bloqueada" en el
 * panel; nunca se inventan profesionales ni se convierten documentos en
 * contratos nuevos.
 *
 * El contenido de contratos/formularios se intenta leer del documento real
 * (limitado por ASESORIAS_MAX_CONTENIDO). Sin capa de texto se guarda
 * `contenidoEstado: 'no_disponible'`; no se infiere materia del nombre.
 *
 * Uso: node scripts/build-ficha-asesorias.mjs
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CAMARA_ASESORIAS_URL,
  enriquecerContenidoCamara,
  esBloqueoCamaraAsesorias,
  fetchAsesoriasCamara,
  registrosDesdeSnapshotLocal,
} from "./etl/connectors/camara-asesorias.mjs";
import {
  SENADO_ASESORIAS_PORTAL_URL,
  SENADO_CONTRATOS_URL,
  SENADO_INFORMES_URL,
  enriquecerContenidoSenado,
  esBloqueoSenado,
  esUrlFuentes,
  fetchContratosSenado,
  fetchInformesSenado,
  normalizarMatchNombre,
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
const MAX_CONTENIDO = Math.max(0, Number(process.env.ASESORIAS_MAX_CONTENIDO ?? 60));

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
  const detalle = String(error?.message ?? error)
    .replace(/^(?:SENADO|CAMARA)_ASESORIAS_SOURCE_BLOCKED:?/i, "")
    .trim();
  return `Sin acceso a la fuente${detalle ? ` (${detalle})` : ""}`;
}

function fuenteNoDisponible(config, error, descripcion) {
  return {
    fuente: config.fuente,
    url: config.url,
    estado: "no_disponible",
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

function urlSinFuentes(url) {
  return url && !esUrlFuentes(url) ? url : null;
}

/** Última guarda: ningún enlace del snapshot apunta a `/fuentes/`. */
function sanitizarRegistros(records) {
  return records.map((registro) => ({
    ...registro,
    camara: registro.camara ?? (String(registro.fuente ?? "").startsWith("camara") ? "camara" : "senado"),
    registroTipo: registro.registroTipo ?? (registro.fechaInicio || registro.fechaTermino ? "contrato" : "periodo"),
    contratoUrl: urlSinFuentes(registro.contratoUrl),
    formularioUrl: urlSinFuentes(registro.formularioUrl),
    informeUrl: urlSinFuentes(registro.informeUrl),
    enlaceOrigen: urlSinFuentes(registro.enlaceOrigen),
    documentos: Object.fromEntries(Object.entries(registro.documentos ?? {}).map(([tipo, documento]) => {
      if (!documento) return [tipo, documento];
      return [tipo, documento.url && !esUrlFuentes(documento.url)
        ? documento
        : {
          ...documento,
          url: null,
          estadoPublicacion: documento.estado === "reservado" ? "reservado" : "no_publicado",
        }];
    })),
  }));
}

/** Cuatro colecciones conceptuales: profesionales, contratos, formularios e informes. */
function construirEstructura(records) {
  const profesionales = new Map();
  const contratos = [];
  const formularios = [];
  const informes = [];
  for (const registro of records) {
    const clave = `${normalizarMatchNombre(registro.asesorNombre)}|${registro.tipoPersona}`;
    if (!profesionales.has(clave)) {
      profesionales.set(clave, {
        identificacion: registro.asesorNombre,
        tipoPersona: registro.tipoPersona,
        camara: registro.camara,
        contratos: 0,
        periodos: 0,
      });
    }
    const profesional = profesionales.get(clave);
    if (registro.registroTipo === "contrato") {
      profesional.contratos += 1;
      contratos.push({
        registroId: registro.id,
        fechaInicio: registro.fechaInicio ?? null,
        fechaTermino: registro.fechaTermino ?? null,
        montoTipo: registro.montoTipo,
      });
    } else {
      profesional.periodos += 1;
    }
    for (const [tipo, coleccion] of [["formulario", formularios], ["informe", informes]]) {
      const documento = registro.documentos?.[tipo];
      if (!documento) continue;
      coleccion.push({
        registroId: registro.id,
        periodo: registro.periodo ?? null,
        estado: documento.estadoPublicacion ?? documento.estado,
        url: urlSinFuentes(documento.url),
        causal: documento.causal ?? null,
      });
    }
  }
  return { profesionales: [...profesionales.values()], contratos, formularios, informes };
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
    fuentes.push(fuenteNoDisponible(config, resultado.reason));
    console.warn(`[ficha-asesorias] ${config.fuente} sin acceso: ${motivo(resultado.reason)}. 0 registros.`);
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
    fuentes.push(fuenteNoDisponible(config, resultado.reason));
    console.warn(`[ficha-asesorias] ${config.fuente} sin acceso: ${motivo(resultado.reason)}. 0 registros.`);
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
    estadoWeb = "no_disponible";
    motivoWeb = motivo(error);
    console.warn(`[ficha-asesorias] Cámara web sin acceso: ${motivoWeb}. 0 registros; se conserva el snapshot local.`);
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

  const base = ordenar([
    ...(usarWeb ? registrosCamaraWeb : registrosLocales),
    ...vinculadas.registros,
  ]);
  const [senadoEnriquecido, camaraEnriquecida] = await Promise.all([
    enriquecerContenidoSenado(base.filter((registro) => registro.camara === "senado"), { maxDocumentos: MAX_CONTENIDO }),
    enriquecerContenidoCamara(base.filter((registro) => registro.camara === "camara"), { maxDocumentos: MAX_CONTENIDO }),
  ]);
  console.log(`[ficha-asesorias] contenido consultado: ${senadoEnriquecido.consultados + camaraEnriquecida.consultados} documentos, ${senadoEnriquecido.disponibles + camaraEnriquecida.disponibles} con texto.`);
  const porId = new Map([...senadoEnriquecido.registros, ...camaraEnriquecida.registros].map((registro) => [registro.id, registro]));
  const registros = sanitizarRegistros(base.map((registro) => porId.get(registro.id) ?? registro));
  const payload = {
    generatedAt: new Date().toISOString(),
    sources: fuentes,
    registrosSinContratoSenado: vinculadas.documentosSinContrato,
    estructura: construirEstructura(registros),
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
