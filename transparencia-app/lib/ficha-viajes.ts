/**
 * Contrato de viajes para la ficha parlamentaria.
 *
 * El snapshot se importa estáticamente desde data/ficha-viajes.json para que
 * el build lo consuma sin volver a consultar fuentes externas. Reglas:
 * - tipos separados: misión, viaje de transparencia, pasaje y otro desplazamiento;
 * - un pasaje nunca cuenta como misión y los duplicados se agrupan en una fila;
 * - la naturaleza del monto es homogénea (viático ≠ costo total ≠ pasaje);
 * - ausencia de monto nunca equivale a cero.
 *
 * No se calcula un total mezclado: `resumenViajes` devuelve montos por
 * naturaleza, recuentos por tipo/año/financiador y los registros sin monto.
 */
import fichaViajesSnapshot from "../data/ficha-viajes.json";

export type TipoViaje =
  | "mision_internacional"
  | "viaje_transparencia_lobby"
  | "pasaje_aereo_nacional"
  | "otro_desplazamiento";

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
  url: string;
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
  fecha: string;
  fechaRegreso: string | null;
  destinoOriginal: string | null;
  destinoNormalizado: string | null;
  precisionDestino: PrecisionDestino;
  motivoOriginal: string | null;
  motivoExplicado: string | null;
  tipo: TipoViaje;
  naturalezaMonto: NaturalezaMonto;
  montoClp: number | null;
  montoEstado: EstadoMontoViaje;
  montosPorFuente: MontoPorFuente[];
  financiador: string | null;
  financiadorTipo: "fiscal" | "externo" | "no_informado";
  gestionInvitacion: string | null;
  periodo: string | null;
  url: string;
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
  porTipo: Record<TipoViaje, number>;
  montosPorNaturaleza: Partial<Record<NaturalezaMonto, MontoPorNaturaleza>>;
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

const snapshot = fichaViajesSnapshot as unknown as FichaViajesSnapshot;

export const fichaViajesGeneradaEn = snapshot.generatedAt;
export const fuentesViajes = snapshot.sources;

/** NFD, sin tildes, minúsculas y espacios colapsados. */
export function normalizarMatchNombre(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/** Coincidencia exacta por nombre normalizado; sin coincidencia devuelve []. */
export function viajesParaPolitico(nombreCompleto: string): ViajeRecord[] {
  const clave = normalizarMatchNombre(nombreCompleto);
  if (!clave) return [];
  return snapshot.records.filter((record) => record.matchNombre === clave);
}

/**
 * Resumen sin total mezclado. Cada naturaleza se suma por separado y se
 * reporta cuántas filas aportaron monto; el resto se cuenta en
 * `registrosSinMonto`. Los campos heredados `totalPublicado`,
 * `montosCompletos` y `porFuente` son accesores no enumerables para no romper
 * el panel ya publicado: no representan una suma ni aparecen en la
 * serialización.
 */
export function resumenViajes(records: ViajeRecord[]): ResumenViajes {
  const filas = Array.isArray(records) ? records : [];
  const porTipo = Object.fromEntries(TIPOS.map((tipo) => [tipo, 0])) as Record<TipoViaje, number>;
  const montosPorNaturaleza: Partial<Record<NaturalezaMonto, MontoPorNaturaleza>> = {};
  const porAnio: Record<string, number> = {};
  const porFinanciador: Record<string, number> = {};
  const porFuente: Record<string, number> = {};
  let registrosSinMonto = 0;

  for (const record of filas) {
    const tipo = TIPOS.includes(record?.tipo) ? record.tipo : "otro_desplazamiento";
    porTipo[tipo] += 1;
    const fuente = String(record?.fuente ?? "desconocida");
    porFuente[fuente] = (porFuente[fuente] ?? 0) + 1;

    const naturaleza = NATURALEZAS.includes(record?.naturalezaMonto) ? record.naturalezaMonto : "no_informado";
    const grupo = montosPorNaturaleza[naturaleza] ?? { total: null, registrosConMonto: 0 };
    if (typeof record?.montoClp === "number" && Number.isFinite(record.montoClp)) {
      grupo.total = (grupo.total ?? 0) + record.montoClp;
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
