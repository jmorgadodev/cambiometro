/**
 * Lectura editorial de viajes y misiones declaradas.
 *
 * Reglas: cada cifra se reconstruye desde los registros entregados; los
 * importes se agrupan por naturaleza (un viático nunca se presenta como costo
 * total ni como valor de pasaje); un monto ausente no equivale a cero; no se
 * emiten juicios sobre la necesidad o utilidad de los viajes ni se comparan
 * parlamentarios. La metodología vive en `metricas`, separada de los párrafos.
 */
import {
  resumenViajes,
  type ResumenViajes,
  type ViajeRecord,
} from "./ficha-viajes-model";
import type { MetricaLectura, ParrafoLectura } from "./lectura-cambiometro";

export interface LecturaViajes {
  parrafos: ParrafoLectura[];
  metricas: MetricaLectura[];
  advertencia: string;
}

export const ADVERTENCIA_LECTURA_VIAJES =
  "Lectura descriptiva de registros públicos. No emite juicios sobre los viajes ni compara parlamentarios; un viático no se presenta como costo total ni como valor de pasaje, y la ausencia de monto no equivale a cero.";

const FORMATO_NUMERO = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 });
const FORMATO_UN_DECIMAL = new Intl.NumberFormat("es-CL", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const NATURALEZAS = ["viatico", "costo_total", "pasaje", "alojamiento", "otro", "no_informado"];

const ETIQUETA_GRUPO: Record<string, { singular: string; plural: string }> = {
  mision_internacional: { singular: "misión internacional", plural: "misiones internacionales" },
  viaje_nacional: { singular: "viaje nacional", plural: "viajes nacionales" },
  pasaje_aereo: { singular: "pasaje", plural: "pasajes" },
  viatico: { singular: "registro de viático", plural: "registros de viático" },
  registro_lobby: { singular: "registro de transparencia", plural: "registros de transparencia" },
  otro: { singular: "otro desplazamiento", plural: "otros desplazamientos" },
};

function pesos(valor: number): string {
  return `$${FORMATO_NUMERO.format(valor)}`;
}

function numero(valor: number): string {
  return FORMATO_NUMERO.format(valor);
}

function porcentajeDe(parte: number, total: number): string | null {
  if (!Number.isFinite(parte) || !Number.isFinite(total) || parte < 0 || total <= 0 || parte > total) return null;
  return `${FORMATO_UN_DECIMAL.format(Math.round((parte / total) * 1000) / 10)}%`;
}

function lista(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} y ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

function anioDe(registro: ViajeRecord): string | null {
  const anio = String(registro?.periodo ?? registro?.fecha ?? "").slice(0, 4);
  return /^\d{4}$/.test(anio) ? anio : null;
}

function grupoDe(registro: ViajeRecord): string {
  if (registro?.grupoVisual) return registro.grupoVisual;
  if (registro?.tipo === "pasaje_aereo_nacional") return "pasaje_aereo";
  if (registro?.tipo === "mision_internacional") return "mision_internacional";
  if (registro?.tipo === "viaje_transparencia_lobby") return "viatico";
  if (registro?.tipo === "otro_desplazamiento") return "viaje_nacional";
  return "otro";
}

function esMision(registro: ViajeRecord): boolean {
  return grupoDe(registro) === "mision_internacional";
}

function conMonto(registro: ViajeRecord): boolean {
  return typeof registro?.montoClp === "number" && Number.isFinite(registro.montoClp);
}

function naturalezaDe(registro: ViajeRecord): string {
  return NATURALEZAS.includes(registro?.naturalezaMonto) ? registro.naturalezaMonto : "no_informado";
}

function destinoDe(registro: ViajeRecord): string | null {
  const destino = registro?.destinoNormalizado ?? registro?.destinoOriginal ?? registro?.destino;
  return typeof destino === "string" && destino.trim() ? destino.trim() : null;
}

function idDe(registro: ViajeRecord): string {
  return registro?.id || registro?.fuente || "registro sin identificador";
}

function trazabilidad(registros: ViajeRecord[]): string[] {
  return [...new Set(registros.map(idDe))];
}

function parrafoMisiones(filas: ViajeRecord[]): ParrafoLectura | null {
  const misiones = filas.filter(esMision);
  if (!misiones.length) return null;

  const porAnio: Record<string, number> = {};
  for (const mision of misiones) {
    const anio = anioDe(mision);
    if (anio) porAnio[anio] = (porAnio[anio] ?? 0) + 1;
  }
  const frases = [
    `La fuente registra ${numero(misiones.length)} ${misiones.length === 1 ? "misión internacional" : "misiones internacionales"}.`,
  ];
  const anios = Object.entries(porAnio).sort(([a], [b]) => a.localeCompare(b));
  if (anios.length) {
    frases.push(`Las misiones por año son ${anios.map(([anio, cantidad]) => `${anio}: ${cantidad}`).join("; ")}.`);
  }
  return {
    titulo: "Misiones por año",
    texto: frases.join(" "),
    trazabilidad: trazabilidad(misiones),
  };
}

function parrafoDestinos(filas: ViajeRecord[]): ParrafoLectura | null {
  const destinos = [...new Set(filas.map(destinoDe).filter((valor): valor is string => valor !== null))];
  if (!destinos.length) return null;
  const conDestino = filas.filter((registro) => destinoDe(registro) !== null);
  return {
    titulo: "Destinos registrados",
    texto: `Los destinos registrados en los registros consultados son ${lista(destinos)}.`,
    trazabilidad: trazabilidad(conDestino),
  };
}

function parrafoViaticos(
  filas: ViajeRecord[],
  resumen: ResumenViajes,
): ParrafoLectura | null {
  const viaticos = filas
    .filter((registro) => naturalezaDe(registro) === "viatico" && conMonto(registro))
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!viaticos.length) return null;
  const total = viaticos.reduce((suma, registro) => suma + (registro.montoClp as number), 0);
  const misiones = new Set(viaticos.filter(esMision).map(idDe)).size;
  const destino = misiones > 0
    ? `para ${numero(misiones)} ${misiones === 1 ? "misión" : "misiones"}`
    : `para ${numero(viaticos.length)} ${viaticos.length === 1 ? "registro" : "registros"}`;

  const frases = [
    `Los viáticos informados suman ${pesos(total)} ${destino}; no incluye pasajes.`,
    "Los importes citados son viáticos: no equivalen al costo total de los desplazamientos.",
  ];
  const costoTotal = resumen.montosPorNaturaleza?.costo_total;
  if (costoTotal && typeof costoTotal.total === "number" && Number.isFinite(costoTotal.total)) {
    frases.push(`El costo total informado por separado suma ${pesos(costoTotal.total)} y no se suma a los viáticos.`);
  } else {
    frases.push("En estos registros no se publica un monto de costo total que permita compararlo con el viático.");
  }
  return {
    titulo: "Viáticos informados",
    texto: frases.join(" "),
    trazabilidad: trazabilidad(viaticos),
  };
}

function detalleSinMonto(filas: ViajeRecord[]): string {
  const conteos = new Map<string, number>();
  for (const registro of filas) {
    const grupo = grupoDe(registro);
    conteos.set(grupo, (conteos.get(grupo) ?? 0) + 1);
  }
  return lista([...conteos.entries()].map(([grupo, cantidad]) => {
    const etiqueta = ETIQUETA_GRUPO[grupo] ?? ETIQUETA_GRUPO.otro;
    return cantidad === 1 ? `un ${etiqueta.singular}` : `${numero(cantidad)} ${etiqueta.plural}`;
  }));
}

function parrafoSinMonto(filas: ViajeRecord[]): ParrafoLectura | null {
  const sinMonto = filas.filter((registro) => !conMonto(registro));
  if (!sinMonto.length) return null;
  return {
    titulo: "Registros sin monto",
    texto: `Hay ${numero(sinMonto.length)} ${sinMonto.length === 1 ? "registro" : "registros"} sin monto informado (${detalleSinMonto(sinMonto)}). La ausencia del monto no se interpreta como cero.`,
    trazabilidad: trazabilidad(sinMonto),
  };
}

function metricasPara(filas: ViajeRecord[]): MetricaLectura[] {
  const metricas: MetricaLectura[] = [];
  const misiones = filas.filter(esMision).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (misiones.length) {
    const porAnio: Record<string, number> = {};
    for (const mision of misiones) {
      const anio = anioDe(mision);
      if (anio) porAnio[anio] = (porAnio[anio] ?? 0) + 1;
    }
    const detalle = Object.entries(porAnio).sort(([a], [b]) => a.localeCompare(b))
      .map(([anio, cantidad]) => `${anio}: ${cantidad}`).join("; ");
    metricas.push({
      etiqueta: "Misiones internacionales por año",
      valor: numero(misiones.length),
      porcentaje: "",
      base: "",
      formula: `Conteo de registros de misión internacional agrupados por año de la fecha publicada: ${detalle || "sin año publicado"}.`,
      registros: trazabilidad(misiones),
    });
  }

  const viaticos = filas
    .filter((registro) => naturalezaDe(registro) === "viatico" && conMonto(registro))
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (viaticos.length) {
    const total = viaticos.reduce((suma, registro) => suma + (registro.montoClp as number), 0);
    const misionesDistintas = new Set(viaticos.filter(esMision).map(idDe)).size;
    const base = `${numero(misionesDistintas || viaticos.length)} ${misionesDistintas === 1 ? "misión" : misionesDistintas > 1 ? "misiones" : "registros"}`;
    metricas.push({
      etiqueta: "Viáticos informados",
      valor: pesos(total),
      porcentaje: "",
      base,
      formula: `${viaticos.map((registro) => numero(registro.montoClp as number)).join(" + ")} = ${numero(total)} (viáticos informados ${base}; no incluye pasajes).`,
      registros: trazabilidad(viaticos),
    });
  }

  const sinMonto = filas.filter((registro) => !conMonto(registro));
  if (sinMonto.length) {
    const porcentaje = porcentajeDe(sinMonto.length, filas.length) ?? "";
    metricas.push({
      etiqueta: "Registros sin monto informado",
      valor: numero(sinMonto.length),
      porcentaje,
      base: `${numero(filas.length)} registros`,
      formula: `${numero(sinMonto.length)} registros sin monto ÷ ${numero(filas.length)} registros × 100 = ${porcentaje || "no calculable"}.`,
      registros: trazabilidad(sinMonto),
    });
  }

  const pasajes = filas.filter((registro) => grupoDe(registro) === "pasaje_aereo");
  if (pasajes.length) {
    metricas.push({
      etiqueta: "Pasajes registrados",
      valor: numero(pasajes.length),
      porcentaje: "",
      base: `${numero(filas.length)} registros`,
      formula: `Conteo de registros de pasaje entre los registros consultados; la fuente no publica su valor en estos registros.`,
      registros: trazabilidad(pasajes),
    });
  }
  return metricas;
}

/**
 * Lectura de viajes a partir de los registros y del resumen del mismo corte.
 * El resumen se usa sólo cuando coincide con los registros entregados; si no,
 * se recalcula desde ellos para que toda cifra sea reproducible.
 */
export function lecturaViajes(
  registros: ViajeRecord[],
  resumen: ResumenViajes,
): LecturaViajes {
  const filas = Array.isArray(registros) ? registros : [];
  const datos = resumen && resumen.count === filas.length ? resumen : resumenViajes(filas);
  if (!filas.length) {
    return { parrafos: [], metricas: [], advertencia: ADVERTENCIA_LECTURA_VIAJES };
  }
  const constructores = [
    parrafoMisiones(filas),
    parrafoDestinos(filas),
    parrafoViaticos(filas, datos),
    parrafoSinMonto(filas),
  ];
  return {
    parrafos: constructores.filter((parrafo): parrafo is ParrafoLectura => parrafo !== null),
    metricas: metricasPara(filas),
    advertencia: ADVERTENCIA_LECTURA_VIAJES,
  };
}
