/**
 * Dataset local de patrimonio declarado (InfoProbidad / CPLT, ejercicio 2026).
 *
 * El archivo se genera con `node scripts/build-ficha-probidad.mjs` y contiene
 * sólo campos patrimoniales públicos: sin RUN, domicilio, patente, datos de
 * familiares ni notas libres. El cruce con las 205 fichas parlamentarias es
 * EXACTO sobre el nombre completo normalizado (NFD, sin tildes, minúsculas):
 * no hay búsqueda difusa ni coincidencia por apellidos compartidos.
 */
import dataset from "@/data/ficha-probidad.json";

export interface InmuebleDeclarado {
  region: string | null;
  comuna: string | null;
  avaluoFiscal: number | null;
  porcentaje: number | null;
  gravamenes: string | null;
  anio: number | null;
}

export interface VehiculoDeclarado {
  tipo: string | null;
  marca: string | null;
  modelo: string | null;
  anio: number | null;
  avaluoFiscal: number | null;
  porcentaje: number | null;
}

export interface AccionDeclarada {
  razonSocial: string | null;
  rutJuridico: string | null;
  porcentaje: number | null;
  valor: number | null;
  pais: string | null;
}

export interface ValorDeclarado {
  tipo: string | null;
  emisor: string | null;
  cantidad: number | null;
  valor: number | null;
  pais: string | null;
  moneda: string | null;
}

export interface DerechoAguaDeclarado {
  tipo: string | null;
  naturaleza: string | null;
  region: string | null;
  numeroResolucion: string | null;
  anioResolucion: number | null;
  entidadEmisora: string | null;
}

export interface ConcesionDeclarada {
  tipo: string | null;
  numero: string | null;
  anio: number | null;
  acto: string | null;
  servicioEmisor: string | null;
}

export interface MandatoDeclarado {
  mandatario: string | null;
  fecha: string | null;
  valor: number | null;
}

export interface DeudaDeclarada {
  tipo: string | null;
  acreedor: string | null;
  monto: number | null;
}

export interface InteresDeclarado {
  tipo: string | null;
  rubro: string | null;
}

export interface RegistroProbidad {
  id: string;
  matchNombre: string;
  nombreCompleto: string;
  cargo: string | null;
  fecha: string;
  tipoDeclaracion: string | null;
  urlOficial: string;
  profesion: string | null;
  formacion: string | null;
  estadoCivil: string | null;
  regimenPatrimonial: string | null;
  activos: {
    inmuebles: InmuebleDeclarado[];
    vehiculos: VehiculoDeclarado[];
    acciones: AccionDeclarada[];
    valores: ValorDeclarado[];
    derechosAgua: DerechoAguaDeclarado[];
    concesiones: ConcesionDeclarada[];
    mandatos: MandatoDeclarado[];
  };
  pasivos: { montoGlobal: number | null; deudas: DeudaDeclarada[] };
  intereses: InteresDeclarado[];
  familiaresCount: number;
  reservadoFieldsCount: number;
}

export interface ResumenProbidad {
  totalActivosDeclarados: number | null;
  totalPasivosDeclarados: number | null;
  /** Null cuando falta algún total: nunca se inventa un saldo a partir de ausencias. */
  netoDerivado: number | null;
  /** Cálculo propio sobre los montos declarados; no es una cifra oficial. */
  esCalculoPropio: true;
  montosNoDeclarados: number;
  /** Montos en moneda extranjera: se excluyen del total, nunca se convierten. */
  montosEnOtraMoneda: number;
}

export const REGISTROS_PROBIDAD = dataset as RegistroProbidad[];

export function normalizarNombreProbidad(nombreCompleto: string): string {
  return String(nombreCompleto ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

const porNombre = new Map(REGISTROS_PROBIDAD.map((registro) => [registro.matchNombre, registro]));

/** Coincidencia exacta del nombre normalizado; `null` si no existe o es ambiguo. */
export function probidadParaPolitico(nombreCompleto: string): RegistroProbidad | null {
  if (typeof nombreCompleto !== "string" || !nombreCompleto.trim()) return null;
  return porNombre.get(normalizarNombreProbidad(nombreCompleto)) ?? null;
}

function sumaMontos(montos: Array<number | null>): { total: number | null; ausentes: number } {
  const validos = montos.filter((monto): monto is number => typeof monto === "number" && Number.isFinite(monto));
  return {
    total: validos.length ? validos.reduce((suma, monto) => suma + monto, 0) : null,
    ausentes: montos.length - validos.length,
  };
}

/** Totales calculados sólo con montos efectivamente declarados en CLP. */
export function resumenProbidad(registro: RegistroProbidad | null): ResumenProbidad | null {
  if (!registro) return null;
  const valoresClp = registro.activos.valores.filter((item) => !item.moneda || item.moneda === "CLP");
  const montosEnOtraMoneda = registro.activos.valores.length - valoresClp.length;
  const activos = sumaMontos([
    ...registro.activos.inmuebles.map((item) => item.avaluoFiscal),
    ...registro.activos.vehiculos.map((item) => item.avaluoFiscal),
    ...registro.activos.acciones.map((item) => item.valor),
    ...valoresClp.map((item) => item.valor),
  ]);
  // `Monto_Global_Pesos` ya incluye las deudas individualizadas: sumarlas
  // duplicaría el pasivo. Sólo se usan las deudas cuando falta el monto global.
  const deudas = sumaMontos(registro.pasivos.deudas.map((deuda) => deuda.monto));
  const totalPasivosDeclarados = registro.pasivos.montoGlobal ?? deudas.total;
  return {
    totalActivosDeclarados: activos.total,
    totalPasivosDeclarados,
    netoDerivado: activos.total !== null && totalPasivosDeclarados !== null
      ? activos.total - totalPasivosDeclarados
      : null,
    esCalculoPropio: true,
    montosNoDeclarados: activos.ausentes + (registro.pasivos.montoGlobal === null ? deudas.ausentes : 0),
    montosEnOtraMoneda,
  };
}
