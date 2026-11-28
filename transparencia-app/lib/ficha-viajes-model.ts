/**
 * Contrato de viajes para la ficha parlamentaria.
 *
 * El servidor lee data/ficha-viajes.json y entrega sólo el historial solicitado para que
 * el build lo consuma sin volver a consultar fuentes externas. Reglas:
 * - tipos separados: misión, viaje de transparencia, pasaje y otro desplazamiento;
 * - un pasaje nunca cuenta como misión y los duplicados se agrupan en una fila;
 * - la naturaleza del monto es homogénea (viático ≠ costo total ≠ pasaje);
 * - ausencia de monto nunca equivale a cero;
 * - `url` apunta al registro específico o es null: nunca a "/fuentes/".
 *
 * No se calcula un total mezclado: `resumenViajes` devuelve indicadores por
 * grupo visual, montos por naturaleza, recuentos por tipo/año/financiador y
 * los registros sin monto.
 */

export type TipoViaje =
  | "mision_internacional"
  | "viaje_transparencia_lobby"
  | "pasaje_aereo_nacional"
  | "otro_desplazamiento";

/** Agrupación visual derivada de tipo + naturaleza del monto. */
export type GrupoVisualViaje =
  | "mision_internacional"
  | "viaje_nacional"
  | "pasaje_aereo"
  | "viatico"
  | "registro_lobby"
  | "otro";

/** Texto que debe mostrar la interfaz cuando la fuente no publica enlace directo. */
export const SIN_ENLACE_DIRECTO = "Registro sin enlace directo";

export type NaturalezaMonto =
  | "viatico"
  | "costo_total"
  | "pasaje"
  | "alojamiento"
  | "otro"
  | "no_informado";

export type EstadoMontoViaje =
  | "informado_cero"
  | "no_publicado"
  | "no_disponible"
  | "reservado"
  | "informado";

export type PrecisionDestino = "pais" | "ciudad" | "ruta" | "texto" | "no_informado";

export interface AtribucionViaje {
  method: string;
  confidence: number;
}

export interface ProcedenciaViaje {
  fuente: string;
  idFuente: string;
  /** Enlace directo al registro de esa procedencia; null si la fuente no lo publica. */
  url: string | null;
  duplicadoDe?: string | null;
}

export interface MontoPorFuente {
  fuente: string;
  naturalezaMonto: NaturalezaMonto;
  montoClp: number | null;
  montoEstado: EstadoMontoViaje;
}

export interface ViajeRecord {
  id: string;
  fuente: string;
  /** Todas las procedencias del hecho, incluso cuando se deduplicó. */
  fuentes: ProcedenciaViaje[];
  /** Ids de registros fuente absorbidos por este registro canónico. */
  duplicadoDe: string[];
  matchNombre: string;
  clavePersona: string;
  nombre: string;
  /** Fecha original publicada por la fuente: no se reescribe aunque sea inválida. */
  fecha: string;
  /** Rango válido (días calendario cubiertos, inclusivo); null si falta alguna fecha. */
  fechaSalida: string | null;
  fechaRegreso: string | null;
  duracionDias: number | null;
  destinoOriginal: string | null;
  destinoNormalizado: string | null;
  precisionDestino: PrecisionDestino;
  motivoOriginal: string | null;
  motivoExplicado: string | null;
  tipo: TipoViaje;
  grupoVisual: GrupoVisualViaje;
  naturalezaMonto: NaturalezaMonto;
  montoClp: number | null;
  montoEstado: EstadoMontoViaje;
  montosPorFuente: MontoPorFuente[];
  financiador: string | null;
  financiadorTipo: "fiscal" | "externo" | "no_informado";
  gestionInvitacion: string | null;
  periodo: string | null;
  /** Registro/documento específico; null cuando la fuente no publica enlace directo. */
  url: string | null;
  atribucion: AtribucionViaje;
  unidadEjecutora?: number | null;
  /** Alias de compatibilidad con el panel publicado; espejo de destinoOriginal. */
  destino?: string | null;
  /** Alias de compatibilidad con el panel publicado; espejo de motivoOriginal. */
  objeto?: string | null;
  /** Alias de compatibilidad con el panel publicado; espejo de financiador. */
  financiadoPor?: string | null;
}

export interface FuenteViajes {
  fuente: string;
  url: string;
  estado: string;
  registros: number;
  descripcion: string;
  columnasOriginales?: string[];
  motivo?: string;
  anios?: number[];
  registrosPorAnio?: Record<string, number>;
  aniosNoDisponibles?: number[];
  motivoAniosNoDisponibles?: string;
}

export interface FichaViajesSnapshot {
  generatedAt: string;
  sources: FuenteViajes[];
  deduplicacion?: {
    criterio: string;
    registrosFuente: number;
    registrosUnicos: number;
    duplicadosAbsorbidos: number;
  };
  records: ViajeRecord[];
}

export interface MontoPorNaturaleza {
  /** Suma homogénea de esa naturaleza; null cuando ningún registro informó monto. */
  total: number | null;
  registrosConMonto: number;
}

export interface ResumenViajes {
  count: number;
  /** Indicadores no comparables entre sí: cuentan hechos distintos, no un total común. */
  /** Misiones por grupo visual (un hecho deduplicado se cuenta una vez). */
  misionesInternacionales: number;
  /** Desplazamientos nacionales por grupo visual. */
  viajesNacionales: number;
  /** Montos de viático informados, incluso en misiones deduplicadas. */
  viaticosInformados: number;
  /** Pasajes registrados por la fuente, que no publica su valor. */
  pasajesInformados: number;
  registrosSinMontos: number;
  porTipo: Record<TipoViaje, number>;
  montosPorNaturaleza: Partial<Record<NaturalezaMonto, MontoPorNaturaleza>>;
  /** Alias singular de compatibilidad con el panel ya publicado. */
  registrosSinMonto: number;
  porAnio: Record<string, number>;
  porFinanciador: Record<string, number>;
  /** @deprecated Sólo compatibilidad no enumerable con el panel antiguo; siempre null. */
  readonly totalPublicado: number | null;
  /** @deprecated Sólo compatibilidad no enumerable con el panel antiguo; siempre false. */
  readonly montosCompletos: boolean;
  /** @deprecated Sólo compatibilidad no enumerable; use `porFinanciador` o `porTipo`. */
  readonly porFuente: Record<string, number>;
}

const TIPOS: TipoViaje[] = [
  "mision_internacional",
  "viaje_transparencia_lobby",
  "pasaje_aereo_nacional",
  "otro_desplazamiento",
];
const NATURALEZAS: NaturalezaMonto[] = [
  "viatico", "costo_total", "pasaje", "alojamiento", "otro", "no_informado",
];
const GRUPOS_VISUALES: GrupoVisualViaje[] = [
  "mision_internacional", "viaje_nacional", "pasaje_aereo", "viatico", "registro_lobby", "otro",
];

/** Consulta pura limitada a los registros entregados; no importa snapshots completos. */
export function crearConsultaViajes(input: FichaViajesSnapshot) {
const snapshot = input;

const fichaViajesGeneradaEn = snapshot.generatedAt;
const fuentesViajes = snapshot.sources;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
function normalizarMatchNombre(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Coincidencia exacta por nombre normalizado; sin coincidencia devuelve []. */
function viajesParaPolitico(nombreCompleto: string): ViajeRecord[] {
  const clave = normalizarMatchNombre(nombreCompleto);
  if (!clave) return [];
  return snapshot.records.filter((record) => record.matchNombre === clave);
}

/** Grupo visual del registro; si falta, se deriva de tipo + naturaleza del monto. */
function grupoVisualDe(record: ViajeRecord): GrupoVisualViaje {
  if (GRUPOS_VISUALES.includes(record?.grupoVisual)) return record.grupoVisual;
  if (record?.tipo === "pasaje_aereo_nacional") return "pasaje_aereo";
  if (record?.tipo === "mision_internacional") return "mision_internacional";
  if (record?.tipo === "viaje_transparencia_lobby") {
    return ["viatico", "no_informado"].includes(record?.naturalezaMonto) ? "viatico" : "registro_lobby";
  }
  if (record?.tipo === "otro_desplazamiento") return "viaje_nacional";
  return "otro";
}

/**
 * Resumen sin total mezclado. Cada naturaleza se suma por separado y se
 * reporta cuántas filas aportaron monto; el resto se cuenta en
 * `registrosSinMontos`. Los indicadores por grupo visual son recuentos de
 * hechos distintos (misiones, viajes nacionales, viáticos informados y
 * pasajes informados), no sumas comparables entre sí. Los campos heredados
 * `totalPublicado`, `montosCompletos` y `porFuente` son accesores no
 * enumerables para no romper el panel ya publicado.
 */
function resumenViajes(records: ViajeRecord[]): ResumenViajes {
  const filas = Array.isArray(records) ? records : [];
  const porTipo = Object.fromEntries(TIPOS.map((tipo) => [tipo, 0])) as Record<TipoViaje, number>;
  const montosPorNaturaleza: Partial<Record<NaturalezaMonto, MontoPorNaturaleza>> = {};
  const porAnio: Record<string, number> = {};
  const porFinanciador: Record<string, number> = {};
  const porFuente: Record<string, number> = {};
  let registrosSinMonto = 0;
  let misionesInternacionales = 0;
  let viajesNacionales = 0;
  let viaticosInformados = 0;
  let pasajesInformados = 0;

  for (const record of filas) {
    const tipo = TIPOS.includes(record?.tipo) ? record.tipo : "otro_desplazamiento";
    porTipo[tipo] += 1;
    const fuente = String(record?.fuente ?? "desconocida");
    porFuente[fuente] = (porFuente[fuente] ?? 0) + 1;

    const conMonto = typeof record?.montoClp === "number" && Number.isFinite(record.montoClp);
    const grupoVisual = grupoVisualDe(record);
    if (grupoVisual === "mision_internacional") misionesInternacionales += 1;
    if (grupoVisual === "viaje_nacional") viajesNacionales += 1;
    if (grupoVisual === "pasaje_aereo") pasajesInformados += 1;

    const naturaleza = NATURALEZAS.includes(record?.naturalezaMonto) ? record.naturalezaMonto : "no_informado";
    // Un hecho deduplicado puede ser misión y viático a la vez: aquí se cuenta
    // cada monto de viático informado, no sólo el grupo visual predominante.
    if (naturaleza === "viatico" && conMonto) viaticosInformados += 1;
    const grupo = montosPorNaturaleza[naturaleza] ?? { total: null, registrosConMonto: 0 };
    if (conMonto) {
      grupo.total = (grupo.total ?? 0) + (record.montoClp as number);
      grupo.registrosConMonto += 1;
    } else {
      registrosSinMonto += 1;
    }
    montosPorNaturaleza[naturaleza] = grupo;

    const anio = String(record?.periodo ?? record?.fecha ?? "").slice(0, 4);
    if (/^\d{4}$/.test(anio)) porAnio[anio] = (porAnio[anio] ?? 0) + 1;

    const financiador = String(record?.financiador ?? record?.financiadoPor ?? "").trim() || "no_informado";
    porFinanciador[financiador] = (porFinanciador[financiador] ?? 0) + 1;
  }

  const base = {
    count: filas.length,
    misionesInternacionales,
    viajesNacionales,
    viaticosInformados,
    pasajesInformados,
    registrosSinMontos: registrosSinMonto,
    porTipo,
    montosPorNaturaleza,
    registrosSinMonto,
    porAnio,
    porFinanciador,
  };
  return Object.defineProperties(base, {
    totalPublicado: { get: () => null, enumerable: false },
    montosCompletos: { get: () => false, enumerable: false },
    porFuente: { get: () => porFuente, enumerable: false },
  }) as ResumenViajes;
}

return { fichaViajesGeneradaEn, fuentesViajes, normalizarMatchNombre, viajesParaPolitico, resumenViajes };
}

export const { fichaViajesGeneradaEn, fuentesViajes, normalizarMatchNombre, viajesParaPolitico, resumenViajes } = crearConsultaViajes({generatedAt:"",sources:[],records:[]});
