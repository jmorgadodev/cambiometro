/**
 * Contrato público de asesorías externas para la ficha parlamentaria.
 *
 * El servidor lee data/ficha-asesorias.json y entrega sólo el historial solicitado para
 * que el build no consulte fuentes externas. La sección describe profesionales
 * (personas o entidades), sus contratos/períodos de prestación y sus
 * documentos. Un formulario o informe es un documento, nunca una asesoría ni
 * un período mensual nuevo. Un importe ausente jamás se convierte en cero y
 * los tipos de monto no se mezclan en un mismo total.
 *
 * Filtro por corporación: `asesoriasParaPolitico` resuelve el cargo con
 * `lib/politicos-source.ts` y excluye los registros de la cámara contraria.
 * Se puede forzar con `{ camara: 'senado' | 'camara' }` o desactivar con
 * `{ camara: null }` (por ejemplo si el nombre no está en el catálogo).
 * `opciones.registros` permite consultar otro corte sin tocar el snapshot.
 */
import { POLITICOS_SEED } from "./politicos-source";

export type TipoPersonaAsesoria = "natural" | "juridica";
export type MontoTipoAsesoria = "contractual" | "honorarios_informados" | "pagos_mensuales" | "no_informado";
export type EstadoReservaAsesoria = "publico" | "reservado" | "no_disponible";
export type EstadoDocumentoAsesoria = "publico" | "reservado" | "no_disponible" | "no_publicado";
export type EstadoContenidoAsesoria = "disponible" | "no_disponible";
export type AmbitoAsesoria = "individual" | "comite";
export type CamaraAsesoria = "senado" | "camara";
export type TipoRegistroAsesoria = "contrato" | "periodo";
export type TipoDocumentoAsesoria = "contrato" | "formulario" | "informe";

export const MATERIA_NO_ESPECIFICADA = "Materia no especificada en el registro publicado";
export const SERVICIOS_NO_ESPECIFICADOS = "Servicios no especificados en el registro publicado";
export const ACTIVIDAD_NO_DETALLADA = "Actividad no detallada en el registro publicado";
export const DOCUMENTO_NO_DISPONIBLE = "Documento no disponible en el registro consultado";

export interface ContenidoDocumentoAsesoria {
  contenidoEstado: EstadoContenidoAsesoria;
  contenidoResumen: string | null;
  textoOriginal: string | null;
}

export interface DocumentoAsesoria extends Partial<ContenidoDocumentoAsesoria> {
  /** Estado de reserva heredado; `estadoPublicacion` distingue no publicado de no disponible. */
  estado: EstadoReservaAsesoria;
  estadoPublicacion?: EstadoDocumentoAsesoria;
  url: string | null;
  causal: string | null;
  cantidad?: number;
  ultimaFecha?: string | null;
}

export interface AsesoriaRecord {
  id: string;
  fuente: string;
  camara: CamaraAsesoria;
  registroTipo?: TipoRegistroAsesoria;
  politicoMatchNombre: string | null;
  asesorNombre: string;
  tipoPersona: TipoPersonaAsesoria;
  materia: string | null;
  fechaInicio: string | null;
  fechaTermino: string | null;
  periodo: string | null;
  montoPublicado: number | null;
  montoTipo: MontoTipoAsesoria;
  contratoUrl: string | null;
  formularioUrl: string | null;
  informeUrl: string | null;
  estadoReserva: EstadoReservaAsesoria;
  causalReserva: string | null;
  ambito: AmbitoAsesoria;
  enlaceOrigen: string;
  documentos?: Partial<Record<TipoDocumentoAsesoria, DocumentoAsesoria>>;
  comiteNombre?: string | null;
  folio?: string | null;
  /** Glosa publicada por la fuente; nunca redactada a partir del nombre del asesor. */
  descripcionActividad?: string | null;
}

export interface FuenteAsesorias {
  fuente: string;
  url: string;
  estado: string;
  registros: number;
  descripcion: string;
  documentos?: number;
  /** Motivo técnico de no disponibilidad; el panel no muestra texto de bloqueo. */
  motivo?: string;
  generadoEn?: string;
  diputadosConSeccion?: number;
  archivoLocal?: string;
}

export interface ProfesionalAsesoriaSnapshot {
  identificacion: string;
  tipoPersona: TipoPersonaAsesoria;
  camara: CamaraAsesoria;
  contratos: number;
  periodos: number;
}

export interface ContratoAsesoriaSnapshot {
  registroId: string;
  fechaInicio: string | null;
  fechaTermino: string | null;
  montoTipo: MontoTipoAsesoria;
}

export interface DocumentoAsesoriaSnapshot {
  registroId: string;
  periodo: string | null;
  estado: EstadoDocumentoAsesoria;
  url: string | null;
  causal: string | null;
}

export interface EstructuraAsesorias {
  profesionales: ProfesionalAsesoriaSnapshot[];
  contratos: ContratoAsesoriaSnapshot[];
  formularios: DocumentoAsesoriaSnapshot[];
  informes: DocumentoAsesoriaSnapshot[];
}

export interface FichaAsesoriasSnapshot {
  generatedAt: string;
  sources: FuenteAsesorias[];
  registrosSinContratoSenado?: number;
  estructura?: EstructuraAsesorias;
  records: AsesoriaRecord[];
}

export interface ResumenAsesorias {
  /** Compatible con la publicación anterior: proveedores distintos. */
  asesoresÚnicos: number;
  profesionalesIdentificados: number;
  /** Compatible con la publicación anterior: registros (contratos o períodos), nunca documentos. */
  asesoriasRegistradas: number;
  contratosRegistrados: number;
  periodosPrestacion: number;
  /** Claves `${periodo}|${montoTipo}`; nunca se suman tipos distintos. */
  montoPorPeriodo: Record<string, number>;
  /** Totales por tipo de monto, sin mezclar contractuales con pagos mensuales. */
  montosPorTipo: Record<MontoTipoAsesoria, number>;
  periodoSeleccionado: string | null;
  formulariosDisponibles: number;
  informesDisponibles: number;
  informesReservados: number;
  registrosSinDocumentos: number;
  porAnio: Record<string, number>;
  porTipoProveedor: Record<TipoPersonaAsesoria, number>;
  porAmbito: Record<AmbitoAsesoria, number>;
}

export interface ContratoProveedorAsesoria {
  fechaInicio: string | null;
  fechaTermino: string | null;
  servicios: string;
  montoContractual: number | null;
  estado: EstadoDocumentoAsesoria;
}

export interface ActividadProveedorAsesoria {
  periodo: string | null;
  descripcion: string;
  monto: number | null;
  documentoUrl: string | null;
}

export interface DocumentoProveedorAsesoria {
  tipo: TipoDocumentoAsesoria;
  etiqueta: string;
  url: string | null;
  estado: EstadoDocumentoAsesoria;
  causal: string | null;
}

export interface ProveedorAsesoria {
  identificacion: string;
  tipoPersona: TipoPersonaAsesoria;
  camara: CamaraAsesoria;
  organismoContratante: string;
  materia: string;
  contratos: ContratoProveedorAsesoria[];
  actividades: ActividadProveedorAsesoria[];
  documentos: DocumentoProveedorAsesoria[];
}

export interface OpcionesAsesoriasPolitico {
  camara?: CamaraAsesoria | null;
  registros?: AsesoriaRecord[];
}

/** Consulta pura limitada a los registros entregados; no importa snapshots completos. */
export function crearConsultaAsesorias(input: FichaAsesoriasSnapshot) {
const snapshot = input;
const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

const fichaAsesoriasGeneradaEn = snapshot.generatedAt;
const fuentesAsesorias = snapshot.sources;
const registrosAsesorias = snapshot.records;
const estructuraAsesorias = (snapshot.estructura ?? {
  profesionales: [],
  contratos: [],
  formularios: [],
  informes: [],
}) satisfies EstructuraAsesorias;
const asesoriasSinContratoSenado = snapshot.registrosSinContratoSenado ?? 0;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
function normalizarMatchNombre(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Cargo del catálogo oficial; `null` si el nombre no está en él. */
function camaraParaPolitico(nombreCompleto: string): CamaraAsesoria | null {
  const clave = normalizarMatchNombre(nombreCompleto);
  if (!clave) return null;
  const politico = POLITICOS_SEED.find((candidato) => normalizarMatchNombre(candidato.nombre_completo) === clave);
  if (!politico) return null;
  if (/^senador/i.test(politico.cargo)) return "senado";
  if (/^diputad/i.test(politico.cargo)) return "camara";
  return null;
}

/**
 * Coincidencia exacta del nombre normalizado. Por defecto excluye la cámara
 * contraria al cargo del parlamentario; `opciones.camara` fuerza o desactiva
 * ese filtro y `opciones.registros` sustituye el snapshot (útil en pruebas).
 */
function asesoriasParaPolitico(
  nombreCompleto: string,
  opciones: OpcionesAsesoriasPolitico = {},
): AsesoriaRecord[] {
  const clave = normalizarMatchNombre(nombreCompleto);
  if (!clave) return [];
  const filas = opciones.registros ?? registrosAsesorias;
  const camara = opciones.camara === undefined ? camaraParaPolitico(nombreCompleto) : opciones.camara;
  return filas.filter((registro) =>
    registro.politicoMatchNombre === clave && (camara == null || registro.camara === camara));
}

/** Ningún enlace editorial `/fuentes/` se publica como documento. */
function urlPublicable(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const destino = new URL(url);
    if (!/^https?:$/.test(destino.protocol) || /\/fuentes\//i.test(destino.pathname)) return null;
    return destino.toString();
  } catch {
    return null;
  }
}

function montoInformado(valor: number | null | undefined): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function esMontoInformado(registro: AsesoriaRecord): boolean {
  return registro?.montoTipo !== "no_informado" && montoInformado(registro?.montoPublicado) !== null;
}

function anioDelRegistro(registro: AsesoriaRecord): string | null {
  const periodo = String(registro?.periodo ?? "");
  if (/^\d{4}-\d{2}$/.test(periodo)) return periodo.slice(0, 4);
  const fecha = String(registro?.fechaInicio ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha.slice(0, 4);
  return null;
}

function esContrato(registro: AsesoriaRecord): boolean {
  return registro?.registroTipo === "contrato" || !!registro?.fechaInicio || !!registro?.fechaTermino;
}

/** Estado documental completo, distinguiendo no publicado de no disponible. */
function estadoDocumento(documento: DocumentoAsesoria | undefined, urlDirecta?: string | null): EstadoDocumentoAsesoria {
  if (urlPublicable(documento?.url ?? urlDirecta)) return "publico";
  const estado = documento?.estadoPublicacion ?? documento?.estado;
  if (estado === "reservado") return "reservado";
  if (estado === "no_publicado") return "no_publicado";
  return "no_disponible";
}

/**
 * Resumen del conjunto entregado. Si no se indica periodo, se usa el más
 * reciente presente en los registros; `null` fuerza un resumen sin periodo.
 * Los contratos y los períodos mensuales se cuentan por separado, al igual
 * que los formularios y los informes.
 */
function resumenAsesorias(records: AsesoriaRecord[], periodo?: string | null): ResumenAsesorias {
  const filas = Array.isArray(records) ? records : [];
  const periodos = filas.map((registro) => registro?.periodo)
    .filter((valor): valor is string => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(valor ?? ""))).sort();
  const seleccionado = periodo === null ? null : periodo && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)
    ? periodo
    : periodos.at(-1) ?? null;

  const proveedores = new Set<string>();
  const contratos = new Set<string>();
  const prestaciones = new Set<string>();
  const montoPorPeriodo: Record<string, number> = {};
  const montosPorTipo: Record<MontoTipoAsesoria, number> = {
    contractual: 0,
    honorarios_informados: 0,
    pagos_mensuales: 0,
    no_informado: 0,
  };
  const porAnio: Record<string, number> = {};
  const porTipoProveedor: Record<TipoPersonaAsesoria, number> = { natural: 0, juridica: 0 };
  const porAmbito: Record<AmbitoAsesoria, number> = { individual: 0, comite: 0 };
  let formulariosDisponibles = 0;
  let informesDisponibles = 0;
  let informesReservados = 0;
  let registrosSinDocumentos = 0;

  for (const registro of filas) {
    const nombre = normalizarMatchNombre(registro?.asesorNombre ?? "");
    if (nombre) proveedores.add(`${nombre}|${registro.tipoPersona}|${registro.camara}`);

    const claveRegistro = registro?.id ?? `${nombre}|${registro?.periodo ?? ""}`;
    if (esContrato(registro)) contratos.add(claveRegistro);
    else if (registro?.periodo) prestaciones.add(`${claveRegistro}|${registro.periodo}`);

    const anio = anioDelRegistro(registro);
    if (anio) porAnio[anio] = (porAnio[anio] ?? 0) + 1;
    if (registro?.tipoPersona === "natural" || registro?.tipoPersona === "juridica") {
      porTipoProveedor[registro.tipoPersona] += 1;
    }
    if (registro?.ambito === "individual" || registro?.ambito === "comite") {
      porAmbito[registro.ambito] += 1;
    }

    const formulario = registro?.documentos?.formulario;
    if (formulario?.estado === "publico" && urlPublicable(formulario.url ?? registro?.formularioUrl)) {
      formulariosDisponibles += 1;
    }
    const informe = registro?.documentos?.informe;
    if (informe?.estado === "publico" && urlPublicable(informe.url ?? registro?.informeUrl)) informesDisponibles += 1;
    if (informe?.estado === "reservado" || (registro?.estadoReserva === "reservado" && !!registro?.causalReserva)) {
      informesReservados += 1;
    }

    const conDocumento = [registro?.contratoUrl, registro?.formularioUrl, registro?.informeUrl].some((url) => !!urlPublicable(url))
      || Object.values(registro?.documentos ?? {}).some((documento) =>
        !!documento && (estadoDocumento(documento) === "publico" || estadoDocumento(documento) === "reservado"));
    if (!conDocumento) registrosSinDocumentos += 1;

    if (esMontoInformado(registro)) {
      const monto = montoInformado(registro.montoPublicado) as number;
      montosPorTipo[registro.montoTipo] += monto;
      if (seleccionado && registro?.periodo === seleccionado) {
        const clave = `${seleccionado}|${registro.montoTipo}`;
        montoPorPeriodo[clave] = (montoPorPeriodo[clave] ?? 0) + monto;
      }
    }
  }

  return {
    asesoresÚnicos: new Set(filas.map((registro) => normalizarMatchNombre(registro?.asesorNombre ?? "")).filter(Boolean)).size,
    profesionalesIdentificados: proveedores.size,
    asesoriasRegistradas: filas.length,
    contratosRegistrados: contratos.size,
    periodosPrestacion: prestaciones.size,
    montoPorPeriodo,
    montosPorTipo,
    periodoSeleccionado: seleccionado,
    formulariosDisponibles,
    informesDisponibles,
    informesReservados,
    registrosSinDocumentos,
    porAnio,
    porTipoProveedor,
    porAmbito,
  };
}

function organismoContratante(camara: CamaraAsesoria): string {
  return camara === "senado" ? "Senado de Chile" : "Cámara de Diputados de Chile";
}

function etiquetaDocumento(
  tipo: TipoDocumentoAsesoria,
  registro: AsesoriaRecord,
  documento: DocumentoAsesoria | undefined,
): string {
  if (tipo === "contrato") {
    return registro.fechaInicio
      ? `Ver contrato con fecha de inicio ${registro.fechaInicio}`
      : "Ver contrato";
  }
  const periodo = /^(\d{4})-(\d{2})$/.exec(registro.periodo ?? documento?.ultimaFecha?.slice(0, 7) ?? "");
  const mes = periodo ? MESES[Number(periodo[2]) - 1] : null;
  const sufijo = mes ? ` de ${mes} de ${periodo?.[1]}` : "";
  return `Ver ${tipo} de actividades${sufijo}`;
}

/** Un proveedor es una persona/entidad única, aunque tenga muchos registros. */
function proveedoresParaPolitico(
  nombreCompleto: string,
  opciones: OpcionesAsesoriasPolitico = {},
): ProveedorAsesoria[] {
  const grupos = new Map<string, { nombre: string; tipoPersona: TipoPersonaAsesoria; camara: CamaraAsesoria; registros: AsesoriaRecord[] }>();
  for (const registro of asesoriasParaPolitico(nombreCompleto, opciones)) {
    const nombre = registro.asesorNombre?.trim();
    if (!nombre) continue;
    const clave = `${normalizarMatchNombre(nombre)}|${registro.tipoPersona}`;
    const grupo = grupos.get(clave);
    if (grupo) grupo.registros.push(registro);
    else grupos.set(clave, { nombre, tipoPersona: registro.tipoPersona, camara: registro.camara, registros: [registro] });
  }

  return [...grupos.values()].map((grupo) => {
    const registros = [...grupo.registros].sort((a, b) =>
      String(b.periodo ?? b.fechaInicio ?? "").localeCompare(String(a.periodo ?? a.fechaInicio ?? "")));
    const documentos: DocumentoProveedorAsesoria[] = [];
    const vistos = new Set<string>();

    for (const registro of registros) {
      for (const tipo of ["contrato", "formulario", "informe"] as const) {
        const documento = registro.documentos?.[tipo];
        const urlDirecta = tipo === "contrato" ? registro.contratoUrl
          : tipo === "formulario" ? registro.formularioUrl
            : registro.informeUrl;
        const url = urlPublicable(documento?.url ?? urlDirecta);
        const estado = estadoDocumento(documento, urlDirecta);
        const clave = `${tipo}|${url ?? estado}|${registro.periodo ?? ""}`;
        if (vistos.has(clave)) continue;
        vistos.add(clave);
        documentos.push({
          tipo,
          etiqueta: url ? etiquetaDocumento(tipo, registro, documento) : DOCUMENTO_NO_DISPONIBLE,
          url,
          estado,
          causal: documento?.causal ?? (estado === "reservado" ? registro.causalReserva : null) ?? null,
        });
      }
    }

    return {
      identificacion: grupo.nombre,
      tipoPersona: grupo.tipoPersona,
      camara: grupo.camara,
      organismoContratante: organismoContratante(grupo.camara),
      materia: registros.map((registro) => registro.materia?.trim()).find(Boolean) || MATERIA_NO_ESPECIFICADA,
      contratos: registros.filter(esContrato).map((registro) => {
        const contrato = registro.documentos?.contrato;
        return {
          fechaInicio: registro.fechaInicio ?? null,
          fechaTermino: registro.fechaTermino ?? null,
          servicios: contrato?.contenidoEstado === "disponible" && contrato.contenidoResumen
            ? contrato.contenidoResumen
            : SERVICIOS_NO_ESPECIFICADOS,
          montoContractual: registro.montoTipo === "contractual" ? montoInformado(registro.montoPublicado) : null,
          estado: estadoDocumento(contrato, registro.contratoUrl),
        };
      }),
      actividades: registros.map((registro) => {
        const formulario = registro.documentos?.formulario;
        return {
          periodo: registro.periodo ?? null,
          descripcion: registro.descripcionActividad?.trim()
            || (formulario?.contenidoEstado === "disponible" ? formulario.contenidoResumen : null)
            || ACTIVIDAD_NO_DETALLADA,
          monto: registro.montoTipo === "pagos_mensuales" || registro.montoTipo === "honorarios_informados"
            ? montoInformado(registro.montoPublicado)
            : null,
          documentoUrl: urlPublicable(formulario?.url ?? registro.formularioUrl),
        };
      }),
      documentos,
    };
  });
}

return { fichaAsesoriasGeneradaEn, fuentesAsesorias, registrosAsesorias, estructuraAsesorias, asesoriasSinContratoSenado, normalizarMatchNombre, camaraParaPolitico, asesoriasParaPolitico, resumenAsesorias, proveedoresParaPolitico };
}

export const { fichaAsesoriasGeneradaEn, fuentesAsesorias, registrosAsesorias, estructuraAsesorias, asesoriasSinContratoSenado, normalizarMatchNombre, camaraParaPolitico, asesoriasParaPolitico, resumenAsesorias, proveedoresParaPolitico } = crearConsultaAsesorias({generatedAt:"",sources:[],records:[]});
