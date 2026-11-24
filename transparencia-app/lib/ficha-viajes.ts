/**
 * Contrato de viajes para la ficha parlamentaria.
 *
 * El snapshot se importa estáticamente desde data/ficha-viajes.json para que
 * el build lo consuma sin volver a consultar fuentes externas. Ausencia de
 * monto nunca equivale a cero: `montoClp` es null cuando `montoEstado` es
 * 'no_publicado' y el resumen lo declara con `montosCompletos: false`.
 */
import fichaViajesSnapshot from "../data/ficha-viajes.json";

export type MontoEstadoViaje = "publicado" | "no_publicado";

export interface AtribucionViaje {
  method: string;
  confidence: number;
}

export interface ViajeRecord {
  id: string;
  fuente: string;
  matchNombre: string;
  nombre: string;
  fecha: string;
  destino: string | null;
  objeto: string | null;
  tipo: string | null;
  financiadoPor: string | null;
  montoClp: number | null;
  montoEstado: MontoEstadoViaje;
  periodo: string | null;
  url: string;
  atribucion: AtribucionViaje;
  unidadEjecutora?: number | null;
}

export interface FuenteViajes {
  fuente: string;
  url: string;
  estado: string;
  registros: number;
  descripcion: string;
  columnasOriginales?: string[];
  motivo?: string;
}

export interface FichaViajesSnapshot {
  generatedAt: string;
  sources: FuenteViajes[];
  records: ViajeRecord[];
}

export interface ResumenViajes {
  count: number;
  /** null cuando ningún registro tiene monto publicado; nunca 0 por ausencia. */
  totalPublicado: number | null;
  porFuente: Record<string, number>;
  montosCompletos: boolean;
}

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

export function resumenViajes(records: ViajeRecord[]): ResumenViajes {
  const filas = Array.isArray(records) ? records : [];
  const porFuente: Record<string, number> = {};
  let totalPublicado = 0;
  let conMontoPublicado = 0;
  for (const record of filas) {
    const fuente = String(record?.fuente ?? "desconocida");
    porFuente[fuente] = (porFuente[fuente] ?? 0) + 1;
    if (record?.montoEstado === "publicado"
      && typeof record.montoClp === "number"
      && Number.isFinite(record.montoClp)) {
      totalPublicado += record.montoClp;
      conMontoPublicado += 1;
    }
  }
  const count = filas.length;
  return {
    count,
    totalPublicado: conMontoPublicado > 0 ? totalPublicado : null,
    porFuente,
    montosCompletos: count > 0 && conMontoPublicado === count,
  };
}
