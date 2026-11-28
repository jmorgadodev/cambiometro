/**
 * Lectura editorial de asesorías externas declaradas.
 *
 * Reglas: se cuentan personas o entidades identificadas y sus períodos; los
 * tipos de servicio se mencionan sólo cuando la fuente los describe
 * explícitamente (nunca se deducen del nombre del proveedor); los importes se
 * suman sólo dentro de una misma naturaleza; la disponibilidad documental se
 * reporta sin calificar la asesoría. La metodología vive en `metricas`.
 */
import {
  ACTIVIDAD_NO_DETALLADA,
  MATERIA_NO_ESPECIFICADA,
  SERVICIOS_NO_ESPECIFICADOS,
  type ProveedorAsesoria,
  type ResumenAsesorias,
} from "./ficha-asesorias-model";
import type { MetricaLectura, ParrafoLectura } from "./lectura-cambiometro";

export interface LecturaAsesorias {
  parrafos: ParrafoLectura[];
  metricas: MetricaLectura[];
  advertencia: string;
}

export const ADVERTENCIA_LECTURA_ASESORIAS =
  "Lectura descriptiva de los registros publicados. No evalúa la calidad de la asesoría, no infiere servicios del nombre del proveedor, no mezcla naturalezas de monto y no convierte la ausencia de monto o de documento en un valor cero.";

const FORMATO_NUMERO = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 });
const FORMATO_UN_DECIMAL = new Intl.NumberFormat("es-CL", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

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

function mesAnio(periodo: string): string {
  const coincidencia = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodo);
  if (!coincidencia) return periodo;
  return `${MESES[Number(coincidencia[2]) - 1]} de ${coincidencia[1]}`;
}

function indiceMes(periodo: string): number | null {
  const coincidencia = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodo);
  return coincidencia ? Number(coincidencia[1]) * 12 + Number(coincidencia[2]) : null;
}

function periodosDe(filas: ProveedorAsesoria[]): string[] {
  const periodos = new Set<string>();
  for (const proveedor of filas) {
    for (const actividad of proveedor.actividades) {
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(String(actividad.periodo ?? ""))) periodos.add(actividad.periodo as string);
    }
    for (const contrato of proveedor.contratos) {
      const inicio = String(contrato.fechaInicio ?? "").slice(0, 7);
      if (/^\d{4}-(0[1-9]|1[0-2])$/.test(inicio)) periodos.add(inicio);
    }
  }
  return [...periodos].sort();
}

function consecutivos(periodos: string[]): boolean {
  const indices = periodos.map(indiceMes).filter((valor): valor is number => valor !== null);
  if (indices.length < 2) return false;
  return indices.every((valor, posicion) => posicion === 0 || valor === indices[posicion - 1] + 1);
}

function referencia(proveedor: ProveedorAsesoria, periodo?: string | null): string {
  return periodo ? `${proveedor.identificacion} | ${periodo}` : proveedor.identificacion;
}

interface Importe {
  etiqueta: string;
  total: number;
  cantidad: number;
  numeros: number[];
  registros: string[];
}

function importesDe(filas: ProveedorAsesoria[]): Importe[] {
  const grupos = new Map<string, Importe>();
  const agregar = (etiqueta: string, monto: number | null | undefined, referenciaImporte: string) => {
    if (typeof monto !== "number" || !Number.isFinite(monto)) return;
    const grupo = grupos.get(etiqueta) ?? { etiqueta, total: 0, cantidad: 0, numeros: [], registros: [] };
    grupo.total += monto;
    grupo.cantidad += 1;
    grupo.numeros.push(monto);
    grupo.registros.push(referenciaImporte);
    grupos.set(etiqueta, grupo);
  };
  for (const proveedor of filas) {
    proveedor.contratos.forEach((contrato, indice) =>
      agregar("contratos", contrato.montoContractual, referencia(proveedor, `contrato ${indice + 1}`)));
    proveedor.actividades.forEach((actividad, indice) =>
      agregar("actividades", actividad.monto,
        referencia(proveedor, actividad.periodo ?? `actividad ${indice + 1}`)));
  }
  return [...grupos.values()];
}

function serviciosExplicitos(filas: ProveedorAsesoria[]): string[] {
  const valores = [
    ...filas.map((proveedor) => proveedor.materia),
    ...filas.flatMap((proveedor) => proveedor.contratos.map((contrato) => contrato.servicios)),
    ...filas.flatMap((proveedor) => proveedor.actividades.map((actividad) => actividad.descripcion)),
  ];
  const descartados = [MATERIA_NO_ESPECIFICADA, SERVICIOS_NO_ESPECIFICADOS, ACTIVIDAD_NO_DETALLADA];
  return [...new Set(valores
    .map((valor) => (typeof valor === "string" ? valor.trim() : ""))
    .filter((valor) => valor && !descartados.includes(valor)))];
}

function documentosDe(filas: ProveedorAsesoria[]) {
  return filas.flatMap((proveedor) => proveedor.documentos.map((documento) => ({
    ...documento,
    referencia: referencia(proveedor, documento.etiqueta),
  })));
}

function parrafoProveedores(
  filas: ProveedorAsesoria[],
  periodos: string[],
  resumen: ResumenAsesorias,
): ParrafoLectura {
  const registros = filas.reduce((total, proveedor) =>
    total + proveedor.actividades.length + proveedor.contratos.length, 0);
  const frases = [
    `Los registros identifican ${numero(filas.length)} ${filas.length === 1 ? "proveedor" : "proveedores"}.`,
    `Se contabilizan ${numero(registros)} registros de prestación en ${numero(periodos.length)} ${periodos.length === 1 ? "mes" : "meses"} distintos${periodos.length ? `, de ${mesAnio(periodos[0])} a ${mesAnio(periodos[periodos.length - 1])}` : ""}.`,
  ];
  if (periodos.length > 1) {
    frases.push(consecutivos(periodos)
      ? "Los meses con registro son consecutivos en el período consultado."
      : "Los meses con registro no son consecutivos en el período consultado.");
  }
  const reciente = resumen?.periodoSeleccionado && periodos.includes(resumen.periodoSeleccionado)
    ? resumen.periodoSeleccionado
    : periodos.at(-1);
  if (reciente) frases.push(`El período más reciente con registro es ${mesAnio(reciente)}.`);
  return {
    titulo: "Proveedores y períodos",
    texto: frases.join(" "),
    trazabilidad: filas.map((proveedor) => proveedor.identificacion),
  };
}

function parrafoServicios(filas: ProveedorAsesoria[]): ParrafoLectura {
  const servicios = serviciosExplicitos(filas);
  const texto = servicios.length
    ? `Los servicios descritos explícitamente en los registros son ${lista(servicios)}. No se infieren servicios adicionales del nombre del proveedor.`
    : "La fuente no detalla la materia ni las actividades en los registros consultados; no se infiere un tipo de servicio a partir del nombre del proveedor.";
  return {
    titulo: "Servicios identificados",
    texto,
    trazabilidad: filas.map((proveedor) => proveedor.identificacion),
  };
}

function parrafoMontos(importes: Importe[]): ParrafoLectura {
  const texto = importes.length
    ? `Los importes informados corresponden a ${lista(importes.map((importe) => `${importe.etiqueta} por ${pesos(importe.total)} en ${numero(importe.cantidad)} ${importe.cantidad === 1 ? "registro" : "registros"}`))}. Sólo se suman importes de la misma naturaleza declarada.`
    : "No hay importes informados en los registros consultados; la ausencia de importe no se considera un monto cero.";
  return {
    titulo: "Montos informados",
    texto,
    trazabilidad: importes.flatMap((importe) => importe.registros),
  };
}

function parrafoDocumental(filas: ProveedorAsesoria[]): ParrafoLectura {
  const documentos = documentosDe(filas);
  const publicos = documentos.filter((documento) => !!documento.url && documento.estado === "publico");
  const reservados = documentos.filter((documento) => documento.estado === "reservado");
  const frases = [
    `De los ${numero(documentos.length)} documentos listados en los registros consultados, ${numero(publicos.length)} ${publicos.length === 1 ? "tiene" : "tienen"} enlace público.`,
  ];
  if (reservados.length) {
    frases.push(`${numero(reservados.length)} ${reservados.length === 1 ? "documento figura" : "documentos figuran"} como reservados en la fuente.`);
  }
  if (!publicos.length && !reservados.length) {
    frases.push("Los registros consultados marcan los documentos como no publicados o no disponibles.");
  }
  return {
    titulo: "Disponibilidad documental",
    texto: frases.join(" "),
    trazabilidad: filas.map((proveedor) => proveedor.identificacion),
  };
}

function metricasPara(
  filas: ProveedorAsesoria[],
  periodos: string[],
  importes: Importe[],
): MetricaLectura[] {
  const registros = filas.reduce((total, proveedor) =>
    total + proveedor.actividades.length + proveedor.contratos.length, 0);
  const documentos = documentosDe(filas);
  const publicos = documentos.filter((documento) => !!documento.url && documento.estado === "publico");
  const porcentajeDocumental = porcentajeDe(publicos.length, documentos.length) ?? "";

  return [
    {
      etiqueta: "Proveedores identificados",
      valor: numero(filas.length),
      porcentaje: "",
      base: "",
      formula: `Conteo de personas o entidades distintas en los registros entregados: ${numero(filas.length)}.`,
      registros: filas.map((proveedor) => proveedor.identificacion),
    },
    {
      etiqueta: "Registros de prestación",
      valor: numero(registros),
      porcentaje: "",
      base: `${numero(periodos.length)} ${periodos.length === 1 ? "mes" : "meses"} distintos`,
      formula: periodos.length
        ? `Conteo de contratos y actividades por proveedor; meses distintos: ${periodos.map(mesAnio).join(", ")}.`
        : "Conteo de contratos y actividades por proveedor; sin meses identificados.",
      registros: filas.flatMap((proveedor) => [
        ...proveedor.contratos.map((_contrato, indice) => referencia(proveedor, `contrato ${indice + 1}`)),
        ...proveedor.actividades.map((actividad) => referencia(proveedor, actividad.periodo)),
      ]),
    },
    ...importes.map((importe) => ({
      etiqueta: `Importes informados en ${importe.etiqueta}`,
      valor: pesos(importe.total),
      porcentaje: "",
      base: `${numero(importe.cantidad)} ${importe.cantidad === 1 ? "registro" : "registros"}`,
      formula: `${importe.numeros.map(numero).join(" + ")} = ${numero(importe.total)} (${importe.etiqueta}; no se suman a otras naturalezas).`,
      registros: importe.registros,
    })),
    {
      etiqueta: "Documentos con enlace público",
      valor: numero(publicos.length),
      porcentaje: porcentajeDocumental,
      base: `${numero(documentos.length)} documentos listados`,
      formula: `${numero(publicos.length)} documentos con enlace público ÷ ${numero(documentos.length)} documentos listados × 100 = ${porcentajeDocumental || "no calculable"}.`,
      registros: documentos.map((documento) => documento.referencia),
    },
  ];
}

/**
 * Genera la lectura a partir de los proveedores del mismo corte que el resumen.
 * El resumen se aprovecha sólo para el período reciente cuando coincide con
 * los proveedores; el resto de cifras se reconstruye desde los proveedores.
 */
export function lecturaAsesorias(
  proveedores: ProveedorAsesoria[],
  resumen: ResumenAsesorias,
): LecturaAsesorias {
  const filas = Array.isArray(proveedores) ? proveedores : [];
  if (!filas.length) {
    return { parrafos: [], metricas: [], advertencia: ADVERTENCIA_LECTURA_ASESORIAS };
  }
  const periodos = periodosDe(filas);
  const importes = importesDe(filas);
  const parrafos = [
    parrafoProveedores(filas, periodos, resumen),
    parrafoServicios(filas),
    parrafoMontos(importes),
    parrafoDocumental(filas),
  ];
  return {
    parrafos,
    metricas: metricasPara(filas, periodos, importes),
    advertencia: ADVERTENCIA_LECTURA_ASESORIAS,
  };
}
