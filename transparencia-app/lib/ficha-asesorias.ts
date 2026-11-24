/**
 * Contrato de asesorías externas para la ficha parlamentaria.
 *
 * El snapshot se importa estáticamente desde data/ficha-asesorias.json para
 * que el build no consulte fuentes externas. Asesorías es una sección
 * independiente del personal de apoyo. Un informe o formulario es un documento
 * del registro: nunca se cuenta como asesoría nueva. Un importe ausente jamás
 * se convierte en cero y los tipos de monto no se mezclan en un mismo total.
 */
import fichaAsesoriasSnapshot from "../data/ficha-asesorias.json";

export type TipoPersonaAsesoria = "natural" | "juridica";
export type MontoTipoAsesoria = "contractual" | "honorarios_informados" | "pagos_mensuales" | "no_informado";
export type EstadoReservaAsesoria = "publico" | "reservado" | "no_disponible";
export type AmbitoAsesoria = "individual" | "comite";

export interface DocumentoAsesoria {
  estado: EstadoReservaAsesoria;
  url: string | null;
  causal: string | null;
  cantidad?: number;
  ultimaFecha?: string | null;
}

export interface AsesoriaRecord {
  id: string;
  fuente: string;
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
  documentos?: Partial<Record<"contrato" | "formulario" | "informe", DocumentoAsesoria>>;
  comiteNombre?: string | null;
  folio?: string | null;
}

export interface FuenteAsesorias {
  fuente: string;
  url: string;
  estado: string;
  registros: number;
  descripcion: string;
  documentos?: number;
  motivo?: string;
  generadoEn?: string;
  diputadosConSeccion?: number;
  archivoLocal?: string;
}

export interface FichaAsesoriasSnapshot {
  generatedAt: string;
  sources: FuenteAsesorias[];
  registrosSinContratoSenado?: number;
  records: AsesoriaRecord[];
}

export interface ResumenAsesorias {
  asesoresÚnicos: number;
  asesoriasRegistradas: number;
  /** Claves `${periodo}|${montoTipo}`; nunca se suman tipos distintos. */
  montoPorPeriodo: Record<string, number>;
  periodoSeleccionado: string | null;
  informesDisponibles: number;
  informesReservados: number;
  registrosSinDocumentos: number;
  porAnio: Record<string, number>;
  porTipoProveedor: Record<TipoPersonaAsesoria, number>;
  porAmbito: Record<AmbitoAsesoria, number>;
}

const snapshot = fichaAsesoriasSnapshot as unknown as FichaAsesoriasSnapshot;

export const fichaAsesoriasGeneradaEn = snapshot.generatedAt;
export const fuentesAsesorias = snapshot.sources;
export const registrosAsesorias = snapshot.records;
export const asesoriasSinContratoSenado = snapshot.registrosSinContratoSenado ?? 0;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
export function normalizarMatchNombre(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Coincidencia exacta del nombre normalizado; sin coincidencia devuelve []. */
export function asesoriasParaPolitico(nombreCompleto: string): AsesoriaRecord[] {
  const clave = normalizarMatchNombre(nombreCompleto);
  if (!clave) return [];
  return snapshot.records.filter((registro) => registro.politicoMatchNombre === clave);
}

function esMontoInformado(registro: AsesoriaRecord): boolean {
  return registro?.montoTipo !== "no_informado"
    && typeof registro?.montoPublicado === "number"
    && Number.isFinite(registro.montoPublicado);
}

function anioDelRegistro(registro: AsesoriaRecord): string | null {
  const periodo = String(registro?.periodo ?? "");
  if (/^\d{4}-\d{2}$/.test(periodo)) return periodo.slice(0, 4);
  const fecha = String(registro?.fechaInicio ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha.slice(0, 4);
  return null;
}

/**
 * Resumen del conjunto entregado. Si no se indica periodo, se usa el más
 * reciente presente en los registros; `null` fuerza un resumen sin periodo.
 */
export function resumenAsesorias(records: AsesoriaRecord[], periodo?: string | null): ResumenAsesorias {
  const filas = Array.isArray(records) ? records : [];
  const periodos = filas.map((registro) => registro?.periodo).filter((valor): valor is string => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(valor ?? ""))).sort();
  const seleccionado = periodo === null ? null : periodo && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodo)
    ? periodo
    : periodos.at(-1) ?? null;

  const asesores = new Set<string>();
  const montoPorPeriodo: Record<string, number> = {};
  const porAnio: Record<string, number> = {};
  const porTipoProveedor: Record<TipoPersonaAsesoria, number> = { natural: 0, juridica: 0 };
  const porAmbito: Record<AmbitoAsesoria, number> = { individual: 0, comite: 0 };
  let informesDisponibles = 0;
  let informesReservados = 0;
  let registrosSinDocumentos = 0;

  for (const registro of filas) {
    const asesor = normalizarMatchNombre(registro?.asesorNombre ?? "");
    if (asesor) asesores.add(asesor);

    const anio = anioDelRegistro(registro);
    if (anio) porAnio[anio] = (porAnio[anio] ?? 0) + 1;
    if (registro?.tipoPersona === "natural" || registro?.tipoPersona === "juridica") {
      porTipoProveedor[registro.tipoPersona] += 1;
    }
    if (registro?.ambito === "individual" || registro?.ambito === "comite") {
      porAmbito[registro.ambito] += 1;
    }

    const informe = registro?.documentos?.informe;
    if (informe?.estado === "publico" || registro?.informeUrl) informesDisponibles += 1;
    if (informe?.estado === "reservado" || (registro?.estadoReserva === "reservado" && !!registro?.causalReserva)) {
      informesReservados += 1;
    }

    const documentos = Object.values(registro?.documentos ?? {}).filter(Boolean);
    const conDocumento = [registro?.contratoUrl, registro?.formularioUrl, registro?.informeUrl].some(Boolean)
      || documentos.some((documento) => documento?.estado === "publico" || documento?.estado === "reservado" || !!documento?.url);
    if (!conDocumento) registrosSinDocumentos += 1;

    if (seleccionado && registro?.periodo === seleccionado && esMontoInformado(registro)) {
      const clave = `${seleccionado}|${registro.montoTipo}`;
      montoPorPeriodo[clave] = (montoPorPeriodo[clave] ?? 0) + (registro.montoPublicado as number);
    }
  }

  return {
    asesoresÚnicos: asesores.size,
    asesoriasRegistradas: filas.length,
    montoPorPeriodo,
    periodoSeleccionado: seleccionado,
    informesDisponibles,
    informesReservados,
    registrosSinDocumentos,
    porAnio,
    porTipoProveedor,
    porAmbito,
  };
}
