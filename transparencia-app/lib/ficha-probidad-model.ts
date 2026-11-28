/**
 * Contrato de "Patrimonio e intereses" a partir del grafo InfoProbidad del CPLT.
 *
 * El snapshot se genera con `node scripts/build-ficha-probidad.mjs` y contiene
 * el historial completo (2022-2026) de las personas con declaración 2026 de
 * diputado/a o senador/a. Sólo se publican campos patrimoniales públicos:
 * sin RUN, domicilio, placa patente, números de inscripción ni nombres de
 * familiares o del cónyuge. El cruce con las fichas parlamentarias es EXACTO
 * sobre el nombre completo normalizado (NFD, sin tildes, minúsculas).
 *
 * Ningún monto ausente se convierte en cero. Los montos llevan `tipoMonto` y
 * todo campo ausente lleva `estado`. No se publica patrimonio neto ni se
 * infieren transacciones a partir de diferencias entre declaraciones.
 */

/** Motivo por el que un campo no tiene valor publicado. */
export type EstadoCampo =
  | "sin_informacion_declarada"
  | "no_publicado"
  | "reservado"
  | "no_disponible"
  | "no_aplica";

/** Naturaleza del monto declarado; nunca un cálculo propio. */
export type TipoMonto =
  | "avaluo_fiscal"
  | "valor_declarado"
  | "valor_mercado"
  | "monto_adeudado"
  | "monto_global_pasivos"
  | "no_informado";

export type Titular = "declarante" | "conyuge";

/** Campo con valor explícitamente ausente y estado que explica la ausencia. */
export interface CampoDeclarado<T> {
  valor: T | null;
  estado: EstadoCampo | null;
}

export interface MontoDeclarado extends CampoDeclarado<number> {
  tipoMonto: TipoMonto;
  moneda: CampoDeclarado<string>;
}

export interface ItemDeclarado {
  clave: string;
  titular: Titular;
  categoria: string;
}

export interface InmuebleDeclarado extends ItemDeclarado {
  region: CampoDeclarado<string>;
  comuna: CampoDeclarado<string>;
  pais: CampoDeclarado<string>;
  ciudad: CampoDeclarado<string>;
  avaluoFiscal: MontoDeclarado;
  fechaAdquisicion: CampoDeclarado<string>;
  porcentaje: CampoDeclarado<number>;
  anio: CampoDeclarado<number>;
  formaPropiedad: CampoDeclarado<string>;
  gravamenes: CampoDeclarado<string>;
}

export interface VehiculoDeclarado extends ItemDeclarado {
  tipo: CampoDeclarado<string>;
  marca: CampoDeclarado<string>;
  modelo: CampoDeclarado<string>;
  anio: CampoDeclarado<number>;
  avaluoFiscal: MontoDeclarado;
  fechaAdquisicion: CampoDeclarado<string>;
  porcentaje: CampoDeclarado<number>;
  gravamenes: CampoDeclarado<string>;
}

export interface NaveDeclarada extends ItemDeclarado {
  tipo: CampoDeclarado<string>;
  nombre: CampoDeclarado<string>;
  anio: CampoDeclarado<number>;
  tasacion: MontoDeclarado;
  tonelaje: CampoDeclarado<number>;
  porcentaje: CampoDeclarado<number>;
}

export interface AccionDeclarada extends ItemDeclarado {
  titulo: CampoDeclarado<string>;
  razonSocial: CampoDeclarado<string>;
  giro: CampoDeclarado<string>;
  porcentaje: CampoDeclarado<number>;
  valor: MontoDeclarado;
  pais: CampoDeclarado<string>;
  fechaAdquisicion: CampoDeclarado<string>;
  controlador: CampoDeclarado<string>;
  gravamenes: CampoDeclarado<string>;
}

export interface ValorDeclarado extends ItemDeclarado {
  subcategoria: string;
  tipo: CampoDeclarado<string>;
  emisor: CampoDeclarado<string>;
  cantidad: CampoDeclarado<number>;
  valor: MontoDeclarado;
  pais: CampoDeclarado<string>;
  moneda: CampoDeclarado<string>;
  fechaAdquisicion: CampoDeclarado<string>;
  gravamenes: CampoDeclarado<string>;
}

export interface OtroBienDeclarado extends ItemDeclarado {
  subcategoria: string;
  tipo: CampoDeclarado<string>;
  descripcion: CampoDeclarado<string>;
  monto: MontoDeclarado;
}

export interface OtroBienRegistrableDeclarado extends ItemDeclarado {
  descripcion: CampoDeclarado<string>;
  registro: CampoDeclarado<string>;
  anio: CampoDeclarado<number>;
  valorComercialEstimado: MontoDeclarado;
  porcentaje: CampoDeclarado<number>;
}

export interface DerechoAguaDeclarado extends ItemDeclarado {
  tipo: CampoDeclarado<string>;
  naturaleza: CampoDeclarado<string>;
  region: CampoDeclarado<string>;
  numeroResolucion: CampoDeclarado<string>;
  anioResolucion: CampoDeclarado<number>;
  entidadEmisora: CampoDeclarado<string>;
}

export interface ConcesionDeclarada extends ItemDeclarado {
  tipo: CampoDeclarado<string>;
  numero: CampoDeclarado<string>;
  anio: CampoDeclarado<number>;
  acto: CampoDeclarado<string>;
  servicioEmisor: CampoDeclarado<string>;
}

export interface MandatoDeclarado extends ItemDeclarado {
  mandatario: CampoDeclarado<string>;
  fecha: CampoDeclarado<string>;
  valor: MontoDeclarado;
}

export interface FuenteConflictoDeclarada extends ItemDeclarado {
  fuente: CampoDeclarado<string>;
}

export interface DeudaDeclarada extends ItemDeclarado {
  tipo: CampoDeclarado<string>;
  acreedor: CampoDeclarado<string>;
  monto: MontoDeclarado;
}

/** Deuda por pensión de alimentos, publicada en su propia categoría oficial. */
export interface DeudaPensionAlimentosDeclarada extends ItemDeclarado {
  montoTotal: MontoDeclarado;
  inscritoRegistroDeudores: CampoDeclarado<string>;
}

/** Nota libre saneada: nunca conserva RUT, direcciones ni nombres de familiares. */
export interface AntecedenteDeclarado {
  descripcion: string | null;
  estado: EstadoCampo | null;
  requiereRevision: boolean;
}

export interface ActividadDeclarada {
  clave: string;
  titular: Titular;
  fuente: "a_la_fecha" | "ultimos_12_meses" | "conyuge";
  tipo: CampoDeclarado<string>;
  rubro: CampoDeclarado<string>;
  entidad: CampoDeclarado<string>;
  fechaInicio: CampoDeclarado<string>;
  fechaTermino: CampoDeclarado<string>;
  clasificacion: CampoDeclarado<string>;
  naturalezaVinculo: CampoDeclarado<string>;
  objeto: CampoDeclarado<string>;
}

export interface ActivosDeclarados {
  bienesInmueblesChile: InmuebleDeclarado[];
  bienesInmueblesExtranjero: InmuebleDeclarado[];
  otrosBienesMueblesRegistrables: OtroBienRegistrableDeclarado[];
  otrosBienesMueblesNoRegistrables: OtroBienDeclarado[];
  vehiculosMotorizados: VehiculoDeclarado[];
  navesArtefactosNavales: NaveDeclarada[];
  derechosAccionesChile: AccionDeclarada[];
  derechosAccionesExtranjero: AccionDeclarada[];
  valoresTransablesChile: ValorDeclarado[];
  valoresTransablesExtranjero: ValorDeclarado[];
  cuentasAhorro: Array<ValorDeclarado | OtroBienDeclarado>;
  ahorroPrevisionalVoluntario: Array<ValorDeclarado | OtroBienDeclarado>;
  depositosPlazo: Array<ValorDeclarado | OtroBienDeclarado>;
  seguros: Array<ValorDeclarado | OtroBienDeclarado>;
  contratosAdministracionValores: Array<ValorDeclarado | OtroBienDeclarado | MandatoDeclarado>;
  derechosAprovechamientoAguas: DerechoAguaDeclarado[];
  concesiones: ConcesionDeclarada[];
  mandatos: MandatoDeclarado[];
  otrasFuentesConflictoIntereses: FuenteConflictoDeclarada[];
}

export interface PasivosDeclarados {
  /** Global del declarante: nunca se deriva de la suma de deudas. */
  montoGlobal: MontoDeclarado;
  /** Global declarado para los bienes del cónyuge, si existe. */
  montoGlobalConyuge: MontoDeclarado;
  deudas: DeudaDeclarada[];
  deudasPensionAlimentos: DeudaPensionAlimentosDeclarada[];
}

export interface DeclaracionProbidad {
  /** `Id_Declaracion` de la fuente, como texto estable. */
  id: string;
  idDeclaracion: number;
  uri: string;
  urlOficial: string;
  matchNombre: string;
  nombreCompleto: string;
  fecha: string;
  fechaEstado: EstadoCampo | null;
  anio: number;
  periodo: CampoDeclarado<number>;
  tipoDeclaracion: CampoDeclarado<string>;
  /** `Fecha_Asuncion_Cargo` de `Datos_Entidad_Por_La_Que_Declara`. */
  fechaAsuncion: CampoDeclarado<string>;
  cargo: CampoDeclarado<string>;
  organismo: CampoDeclarado<string>;
  profesion: CampoDeclarado<string>;
  formacion: CampoDeclarado<string>;
  estadoCivil: CampoDeclarado<string>;
  regimenPatrimonial: CampoDeclarado<string>;
  activos: ActivosDeclarados;
  pasivos: PasivosDeclarados;
  actividades: ActividadDeclarada[];
  conyuge: {
    declarado: boolean;
    estado: EstadoCampo | null;
    bienesDeclarados: boolean;
    bienesEstado: EstadoCampo | null;
  };
  /** Notas libres saneadas; la categoría existe aunque no haya antecedentes. */
  otrosAntecedentes: AntecedenteDeclarado[];
  /** Sólo conteos por parentesco: nunca nombres ni RUN. */
  parientes: { total: number; porParentesco: Record<string, number> };
  reservadoFieldsCount: number;
}

/** Alias histórico del tipo de registro público. */
export type RegistroProbidad = DeclaracionProbidad;

/** Conteos de registros por categoría declarada, sin mezclar titulares. */
export interface ConteosCategoria {
  inmuebles: number;
  inmueblesChile: number;
  inmueblesExtranjero: number;
  otrosBienesMueblesRegistrables: number;
  otrosBienesMueblesNoRegistrables: number;
  vehiculos: number;
  naves: number;
  sociedades: number;
  sociedadesChile: number;
  sociedadesExtranjero: number;
  valoresTransablesChile: number;
  valoresTransablesExtranjero: number;
  cuentasAhorro: number;
  ahorroPrevisionalVoluntario: number;
  depositosPlazo: number;
  seguros: number;
  contratosAdministracionValores: number;
  derechosAgua: number;
  concesiones: number;
  mandatos: number;
  otrasFuentesConflictoIntereses: number;
  actividades: number;
  deudas: number;
}

export interface ObligacionPorTipo {
  tipo: string;
  cantidad: number;
  montoTotal: number | null;
  porTitular: Record<Titular, number | null>;
}

export interface ResumenPorTitular {
  titular: Titular;
  conteos: ConteosCategoria;
  sumaAvaluosFiscal: number | null;
  sumaPasivosGlobales: number | null;
  obligacionesPorTipo: ObligacionPorTipo[];
}

export interface ResumenDeclaracion {
  id: string;
  fecha: string;
  anio: number;
  conteos: ConteosCategoria;
  /** Sólo avalúos fiscales; excluye valores declarados y tasaciones. */
  sumaAvaluosFiscal: number | null;
  /** Sólo `Monto_Global_Pesos` publicado; nunca derivado de deudas. */
  sumaPasivosGlobales: number | null;
  obligacionesPorTipo: ObligacionPorTipo[];
  porTitular: Record<Titular, ResumenPorTitular>;
  montosNoInformados: number;
  camposReservados: number;
}

export interface CambioRegistro {
  categoria: string;
  clave: string;
  titular: Titular;
}

export interface VariacionMonto {
  categoria: string;
  clave: string;
  titular: Titular;
  tipoMonto: TipoMonto;
  anterior: number | null;
  actual: number | null;
  diferencia: number | null;
}

export interface ComparacionDeclaraciones {
  idA: string;
  idB: string;
  fechaA: string;
  fechaB: string;
  masReciente: string;
  porCategoria: Array<{
    categoria: string;
    altas: number;
    bajas: number;
    variacionesMonto: number;
  }>;
  altas: CambioRegistro[];
  bajas: CambioRegistro[];
  variacionesMonto: VariacionMonto[];
  noInferirTransacciones: true;
  nota: string;
}

/** Consulta pura limitada a los registros entregados; no importa snapshots completos. */
export function crearConsultaProbidad(input: DeclaracionProbidad[]) {
const REGISTROS_PROBIDAD = input;

function normalizarNombreProbidad(nombreCompleto: string): string {
  return String(nombreCompleto ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "")
    .toLowerCase().replace(/\s+/g, " ").trim();
}

function masRecientePrimero(a: DeclaracionProbidad, b: DeclaracionProbidad): number {
  return b.fecha.localeCompare(a.fecha) || b.idDeclaracion - a.idDeclaracion;
}

const porNombre = new Map<string, DeclaracionProbidad[]>();
const porId = new Map<string, DeclaracionProbidad>();
for (const registro of REGISTROS_PROBIDAD) {
  const lista = porNombre.get(registro.matchNombre);
  if (lista) lista.push(registro);
  else porNombre.set(registro.matchNombre, [registro]);
  porId.set(registro.id, registro);
  porId.set(registro.uri, registro);
}
for (const lista of porNombre.values()) lista.sort(masRecientePrimero);

/** Historial completo de la persona, de la declaración más reciente a la más antigua. */
function declaracionesParaPolitico(nombreCompleto: string): DeclaracionProbidad[] {
  if (typeof nombreCompleto !== "string" || !nombreCompleto.trim()) return [];
  return [...(porNombre.get(normalizarNombreProbidad(nombreCompleto)) ?? [])];
}

/** Declaración más reciente de la persona (la que se muestra por defecto). */
function probidadParaPolitico(nombreCompleto: string): DeclaracionProbidad | null {
  return declaracionesParaPolitico(nombreCompleto)[0] ?? null;
}

/** Busca por `Id_Declaracion` (o por URI oficial). */
function declaracionPorId(id: string | number): DeclaracionProbidad | null {
  if (id === null || id === undefined || String(id).trim() === "") return null;
  return porId.get(String(id).trim()) ?? null;
}

function esMonto(value: unknown): value is MontoDeclarado {
  return Boolean(value && typeof value === "object"
    && "tipoMonto" in value && "valor" in value && "estado" in value);
}

function sumaMontos(montos: MontoDeclarado[]): number | null {
  const valores = montos
    .filter((monto) => typeof monto?.valor === "number" && Number.isFinite(monto.valor))
    .map((monto) => monto.valor as number);
  return valores.length ? valores.reduce((total, valor) => total + valor, 0) : null;
}

function conteosVacio(): ConteosCategoria {
  return {
    inmuebles: 0,
    inmueblesChile: 0,
    inmueblesExtranjero: 0,
    otrosBienesMueblesRegistrables: 0,
    otrosBienesMueblesNoRegistrables: 0,
    vehiculos: 0,
    naves: 0,
    sociedades: 0,
    sociedadesChile: 0,
    sociedadesExtranjero: 0,
    valoresTransablesChile: 0,
    valoresTransablesExtranjero: 0,
    cuentasAhorro: 0,
    ahorroPrevisionalVoluntario: 0,
    depositosPlazo: 0,
    seguros: 0,
    contratosAdministracionValores: 0,
    derechosAgua: 0,
    concesiones: 0,
    mandatos: 0,
    otrasFuentesConflictoIntereses: 0,
    actividades: 0,
    deudas: 0,
  };
}

function contarTitular(registro: DeclaracionProbidad, titular: Titular | null): ConteosCategoria {
  const activos = registro.activos;
  const filtrar = <T extends ItemDeclarado>(items: T[]): T[] =>
    titular === null ? items : items.filter((item) => item?.titular === titular);
  const conteos = conteosVacio();
  const inmueblesChile = filtrar(activos.bienesInmueblesChile).length;
  const inmueblesExtranjero = filtrar(activos.bienesInmueblesExtranjero).length;
  const sociedadesChile = filtrar(activos.derechosAccionesChile).length;
  const sociedadesExtranjero = filtrar(activos.derechosAccionesExtranjero).length;
  conteos.inmueblesChile = inmueblesChile;
  conteos.inmueblesExtranjero = inmueblesExtranjero;
  conteos.inmuebles = inmueblesChile + inmueblesExtranjero;
  conteos.otrosBienesMueblesRegistrables = filtrar(activos.otrosBienesMueblesRegistrables).length;
  conteos.otrosBienesMueblesNoRegistrables = filtrar(activos.otrosBienesMueblesNoRegistrables).length;
  conteos.vehiculos = filtrar(activos.vehiculosMotorizados).length;
  conteos.naves = filtrar(activos.navesArtefactosNavales).length;
  conteos.sociedadesChile = sociedadesChile;
  conteos.sociedadesExtranjero = sociedadesExtranjero;
  conteos.sociedades = sociedadesChile + sociedadesExtranjero;
  conteos.valoresTransablesChile = filtrar(activos.valoresTransablesChile).length;
  conteos.valoresTransablesExtranjero = filtrar(activos.valoresTransablesExtranjero).length;
  conteos.cuentasAhorro = filtrar(activos.cuentasAhorro).length;
  conteos.ahorroPrevisionalVoluntario = filtrar(activos.ahorroPrevisionalVoluntario).length;
  conteos.depositosPlazo = filtrar(activos.depositosPlazo).length;
  conteos.seguros = filtrar(activos.seguros).length;
  conteos.contratosAdministracionValores = filtrar(activos.contratosAdministracionValores).length;
  conteos.derechosAgua = filtrar(activos.derechosAprovechamientoAguas).length;
  conteos.concesiones = filtrar(activos.concesiones).length;
  conteos.mandatos = filtrar(activos.mandatos).length;
  conteos.otrasFuentesConflictoIntereses = filtrar(activos.otrasFuentesConflictoIntereses).length;
  conteos.actividades = titular === null
    ? registro.actividades.length
    : registro.actividades.filter((item) => item?.titular === titular).length;
  conteos.deudas = filtrar(registro.pasivos.deudas).length;
  return conteos;
}

function avaluosFiscales(registro: DeclaracionProbidad, titular: Titular | null): MontoDeclarado[] {
  const activos = registro.activos;
  const inmuebles = titular === null
    ? [...activos.bienesInmueblesChile]
    : activos.bienesInmueblesChile.filter((item) => item.titular === titular);
  const vehiculos = titular === null
    ? [...activos.vehiculosMotorizados]
    : activos.vehiculosMotorizados.filter((item) => item.titular === titular);
  return [...inmuebles, ...vehiculos]
    .map((item) => item.avaluoFiscal)
    .filter((monto) => esMonto(monto) && monto.tipoMonto === "avaluo_fiscal");
}

function obligacionesDe(registro: DeclaracionProbidad, titular: Titular | null): ObligacionPorTipo[] {
  const deudas = titular === null
    ? registro.pasivos.deudas
    : registro.pasivos.deudas.filter((deuda) => deuda.titular === titular);
  const porTipo = new Map<string, DeudaDeclarada[]>();
  for (const deuda of deudas) {
    const tipo = deuda.tipo?.valor ?? "SIN TIPO DECLARADO";
    const lista = porTipo.get(tipo);
    if (lista) lista.push(deuda);
    else porTipo.set(tipo, [deuda]);
  }
  return [...porTipo.entries()].map(([tipo, lista]) => ({
    tipo,
    cantidad: lista.length,
    montoTotal: sumaMontos(lista.map((deuda) => deuda.monto)),
    porTitular: {
      declarante: sumaMontos(lista.filter((deuda) => deuda.titular === "declarante").map((deuda) => deuda.monto)),
      conyuge: sumaMontos(lista.filter((deuda) => deuda.titular === "conyuge").map((deuda) => deuda.monto)),
    },
  })).sort((a, b) => a.tipo.localeCompare(b.tipo, "es-CL"));
}

function contarMontosNoInformados(registro: DeclaracionProbidad): number {
  let total = 0;
  const visitar = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visitar);
      return;
    }
    if (value && typeof value === "object") {
      if (esMonto(value) && (value.valor === null || value.estado !== null)) total += 1;
      Object.values(value).forEach(visitar);
    }
  };
  visitar(registro.activos);
  visitar(registro.pasivos);
  return total;
}

function resumenTitular(registro: DeclaracionProbidad, titular: Titular): ResumenPorTitular {
  return {
    titular,
    conteos: contarTitular(registro, titular),
    sumaAvaluosFiscal: sumaMontos(avaluosFiscales(registro, titular)),
    sumaPasivosGlobales: titular === "declarante"
      ? registro.pasivos.montoGlobal?.valor ?? null
      : registro.pasivos.montoGlobalConyuge?.valor ?? null,
    obligacionesPorTipo: obligacionesDe(registro, titular),
  };
}

/**
 * Resumen de una declaración: conteos por categoría, avalúos fiscales, pasivos
 * globales y obligaciones por tipo. Nunca calcula patrimonio neto.
 */
function resumenDeclaracion(registro: DeclaracionProbidad | null): ResumenDeclaracion | null {
  if (!registro) return null;
  return {
    id: registro.id,
    fecha: registro.fecha,
    anio: registro.anio,
    conteos: contarTitular(registro, null),
    sumaAvaluosFiscal: sumaMontos(avaluosFiscales(registro, null)),
    sumaPasivosGlobales: registro.pasivos.montoGlobal?.valor ?? null,
    obligacionesPorTipo: obligacionesDe(registro, null),
    porTitular: {
      declarante: resumenTitular(registro, "declarante"),
      conyuge: resumenTitular(registro, "conyuge"),
    },
    montosNoInformados: contarMontosNoInformados(registro),
    camposReservados: registro.reservadoFieldsCount ?? 0,
  };
}

interface ItemComparable {
  clave: string;
  titular: Titular;
}

interface CategoriaComparable {
  categoria: string;
  items: (registro: DeclaracionProbidad) => ItemComparable[];
}

const CATEGORIAS_COMPARABLES: CategoriaComparable[] = [
  { categoria: "bienesInmueblesChile", items: (registro) => registro.activos.bienesInmueblesChile },
  { categoria: "bienesInmueblesExtranjero", items: (registro) => registro.activos.bienesInmueblesExtranjero },
  { categoria: "otrosBienesMueblesRegistrables", items: (registro) => registro.activos.otrosBienesMueblesRegistrables },
  { categoria: "otrosBienesMueblesNoRegistrables", items: (registro) => registro.activos.otrosBienesMueblesNoRegistrables },
  { categoria: "vehiculosMotorizados", items: (registro) => registro.activos.vehiculosMotorizados },
  { categoria: "navesArtefactosNavales", items: (registro) => registro.activos.navesArtefactosNavales },
  { categoria: "derechosAccionesChile", items: (registro) => registro.activos.derechosAccionesChile },
  { categoria: "derechosAccionesExtranjero", items: (registro) => registro.activos.derechosAccionesExtranjero },
  { categoria: "valoresTransablesChile", items: (registro) => registro.activos.valoresTransablesChile },
  { categoria: "valoresTransablesExtranjero", items: (registro) => registro.activos.valoresTransablesExtranjero },
  { categoria: "cuentasAhorro", items: (registro) => registro.activos.cuentasAhorro },
  { categoria: "ahorroPrevisionalVoluntario", items: (registro) => registro.activos.ahorroPrevisionalVoluntario },
  { categoria: "depositosPlazo", items: (registro) => registro.activos.depositosPlazo },
  { categoria: "seguros", items: (registro) => registro.activos.seguros },
  { categoria: "contratosAdministracionValores", items: (registro) => registro.activos.contratosAdministracionValores },
  { categoria: "derechosAprovechamientoAguas", items: (registro) => registro.activos.derechosAprovechamientoAguas },
  { categoria: "concesiones", items: (registro) => registro.activos.concesiones },
  { categoria: "mandatos", items: (registro) => registro.activos.mandatos },
  { categoria: "otrasFuentesConflictoIntereses", items: (registro) => registro.activos.otrasFuentesConflictoIntereses },
  { categoria: "deudas", items: (registro) => registro.pasivos.deudas },
  { categoria: "actividades", items: (registro) => registro.actividades },
  {
    categoria: "pasivosGlobales",
    items: (registro) => [
      { clave: "montoGlobal", titular: "declarante" as Titular, monto: registro.pasivos.montoGlobal },
      { clave: "montoGlobalConyuge", titular: "conyuge" as Titular, monto: registro.pasivos.montoGlobalConyuge },
    ],
  },
];

function montosDe(item: ItemComparable): Map<string, MontoDeclarado> {
  const montos = new Map<string, MontoDeclarado>();
  for (const [campo, valor] of Object.entries(item)) {
    if (esMonto(valor)) montos.set(campo, valor);
  }
  return montos;
}

function resolverDeclaraciones(
  idA: string | number | undefined,
  idB: string | number | undefined,
): [DeclaracionProbidad | null, DeclaracionProbidad | null] {
  if (idA === undefined && idB === undefined) {
    const reciente = [...REGISTROS_PROBIDAD].sort(masRecientePrimero)[0];
    if (!reciente) return [null, null];
    const historial = declaracionesParaPolitico(reciente.matchNombre);
    return [historial[1] ?? historial[0], historial[0]];
  }
  if (idA === undefined) {
    const b = declaracionPorId(idB as string | number);
    if (!b) return [null, null];
    const historial = declaracionesParaPolitico(b.matchNombre);
    return [historial.find((registro) => registro.id !== b.id) ?? b, b];
  }
  if (idB === undefined) {
    const a = declaracionPorId(idA);
    if (!a) return [null, null];
    const historial = declaracionesParaPolitico(a.matchNombre);
    const masReciente = historial[0];
    return masReciente.id === a.id ? [a, a] : [a, masReciente];
  }
  return [declaracionPorId(idA), declaracionPorId(idB)];
}

/**
 * Compara dos declaraciones del mismo historial. Las diferencias describen
 * sólo lo publicado en cada fecha: no se infieren operaciones sobre los bienes.
 * Por defecto se usa la declaración más reciente como término B.
 */
function compararDeclaraciones(
  idA?: string | number,
  idB?: string | number,
): ComparacionDeclaraciones | null {
  const [declaracionA, declaracionB] = resolverDeclaraciones(idA, idB);
  if (!declaracionA || !declaracionB) return null;

  const altas: CambioRegistro[] = [];
  const bajas: CambioRegistro[] = [];
  const variacionesMonto: VariacionMonto[] = [];
  const porCategoria: ComparacionDeclaraciones["porCategoria"] = [];

  for (const { categoria, items } of CATEGORIAS_COMPARABLES) {
    const mapaA = new Map(items(declaracionA).map((item) => [item.clave, item]));
    const mapaB = new Map(items(declaracionB).map((item) => [item.clave, item]));
    let altasCategoria = 0;
    let bajasCategoria = 0;
    let variacionesCategoria = 0;

    for (const [clave, item] of mapaB) {
      if (!mapaA.has(clave)) {
        altas.push({ categoria, clave, titular: item.titular });
        altasCategoria += 1;
      }
    }
    for (const [clave, item] of mapaA) {
      if (!mapaB.has(clave)) {
        bajas.push({ categoria, clave, titular: item.titular });
        bajasCategoria += 1;
      }
    }
    for (const [clave, itemB] of mapaB) {
      const itemA = mapaA.get(clave);
      if (!itemA) continue;
      const montosA = montosDe(itemA);
      const montosB = montosDe(itemB);
      for (const [campo, montoB] of montosB) {
        const montoA = montosA.get(campo);
        if (!montoA || montoA.valor === montoB.valor) continue;
        const anterior = typeof montoA.valor === "number" ? montoA.valor : null;
        const actual = typeof montoB.valor === "number" ? montoB.valor : null;
        variacionesMonto.push({
          categoria,
          clave,
          titular: itemB.titular,
          tipoMonto: montoB.tipoMonto === "no_informado" ? montoA.tipoMonto : montoB.tipoMonto,
          anterior,
          actual,
          diferencia: anterior !== null && actual !== null ? actual - anterior : null,
        });
        variacionesCategoria += 1;
      }
    }
    porCategoria.push({
      categoria,
      altas: altasCategoria,
      bajas: bajasCategoria,
      variacionesMonto: variacionesCategoria,
    });
  }

  const masReciente = masRecientePrimero(declaracionA, declaracionB) <= 0
    ? declaracionA.id
    : declaracionB.id;

  return {
    idA: declaracionA.id,
    idB: declaracionB.id,
    fechaA: declaracionA.fecha,
    fechaB: declaracionB.fecha,
    masReciente,
    porCategoria,
    altas,
    bajas,
    variacionesMonto,
    noInferirTransacciones: true,
    nota: "Sólo se describen diferencias entre lo declarado en cada fecha; no se infieren operaciones sobre los bienes.",
  };
}

/** Categorías publicadas, en orden estable, para detectar las que están vacías. */
const CATEGORIAS_INFORMACION = [
  "bienesInmueblesChile",
  "bienesInmueblesExtranjero",
  "otrosBienesMueblesRegistrables",
  "otrosBienesMueblesNoRegistrables",
  "vehiculosMotorizados",
  "navesArtefactosNavales",
  "derechosAccionesChile",
  "derechosAccionesExtranjero",
  "valoresTransablesChile",
  "valoresTransablesExtranjero",
  "cuentasAhorro",
  "ahorroPrevisionalVoluntario",
  "depositosPlazo",
  "seguros",
  "contratosAdministracionValores",
  "derechosAprovechamientoAguas",
  "concesiones",
  "mandatos",
  "otrasFuentesConflictoIntereses",
  "deudas",
  "deudasPensionAlimentos",
  "actividades",
  "otrosAntecedentes",
] as const;

/**
 * Categorías sin registros publicados. Una categoría vacía se marca con
 * estado en el dataset; nunca se elimina ni se completa por suposición.
 * El `titular` opcional permite el mismo análisis por declarante o cónyuge.
 */
function categoriasSinInformacion(
  declaracion: DeclaracionProbidad | null,
  titular: Titular | null = null,
): string[] {
  if (!declaracion) return [...CATEGORIAS_INFORMACION];
  const activos = declaracion.activos ?? ({} as ActivosDeclarados);
  const porCategoria: Record<string, Array<{ titular?: Titular }>> = {
    bienesInmueblesChile: activos.bienesInmueblesChile ?? [],
    bienesInmueblesExtranjero: activos.bienesInmueblesExtranjero ?? [],
    otrosBienesMueblesRegistrables: activos.otrosBienesMueblesRegistrables ?? [],
    otrosBienesMueblesNoRegistrables: activos.otrosBienesMueblesNoRegistrables ?? [],
    vehiculosMotorizados: activos.vehiculosMotorizados ?? [],
    navesArtefactosNavales: activos.navesArtefactosNavales ?? [],
    derechosAccionesChile: activos.derechosAccionesChile ?? [],
    derechosAccionesExtranjero: activos.derechosAccionesExtranjero ?? [],
    valoresTransablesChile: activos.valoresTransablesChile ?? [],
    valoresTransablesExtranjero: activos.valoresTransablesExtranjero ?? [],
    cuentasAhorro: activos.cuentasAhorro ?? [],
    ahorroPrevisionalVoluntario: activos.ahorroPrevisionalVoluntario ?? [],
    depositosPlazo: activos.depositosPlazo ?? [],
    seguros: activos.seguros ?? [],
    contratosAdministracionValores: activos.contratosAdministracionValores ?? [],
    derechosAprovechamientoAguas: activos.derechosAprovechamientoAguas ?? [],
    concesiones: activos.concesiones ?? [],
    mandatos: activos.mandatos ?? [],
    otrasFuentesConflictoIntereses: activos.otrasFuentesConflictoIntereses ?? [],
    deudas: declaracion.pasivos?.deudas ?? [],
    deudasPensionAlimentos: declaracion.pasivos?.deudasPensionAlimentos ?? [],
    actividades: declaracion.actividades ?? [],
    otrosAntecedentes: [],
  };
  const antecedentes = (declaracion.otrosAntecedentes ?? []).filter((item) => item.descripcion !== null);
  return CATEGORIAS_INFORMACION.filter((categoria) => {
    if (categoria === "otrosAntecedentes") return antecedentes.length === 0;
    const items = porCategoria[categoria] ?? [];
    return titular === null
      ? items.length === 0
      : items.every((item) => item.titular !== titular);
  });
}

/** Correspondencia de rutas del dataset con los nombres de campos oficiales. */
const CAMPO_ORIGINAL: Record<string, string> = {
  activos: "",
  pasivos: "",
  inmueblesChile: "Bienes_Inmuebles_Situados_En_Chile",
  inmueblesExtranjero: "Bienes_Inmuebles_Situados_En_Extranjero",
  vehiculos: "Vehiculos_Motorizados",
  naves: "Naves_Artefactos_Navales",
  sociedadesChile: "Derechos_Acciones_Chile",
  sociedadesExtranjero: "Derechos_Acciones_Extranjero",
  derechosAgua: "Derecho_Aprovechamiento_De_Aguas",
  bienesInmueblesChile: "Bienes_Inmuebles_Situados_En_Chile",
  bienesInmueblesExtranjero: "Bienes_Inmuebles_Situados_En_Extranjero",
  otrosBienesMueblesRegistrables: "Otros_Bienes_Muebles",
  otrosBienesMueblesNoRegistrables: "Otros_Bienes",
  vehiculosMotorizados: "Vehiculos_Motorizados",
  navesArtefactosNavales: "Naves_Artefactos_Navales",
  derechosAccionesChile: "Derechos_Acciones_Chile",
  derechosAccionesExtranjero: "Derechos_Acciones_Extranjero",
  valoresTransablesChile: "Instrumentos_Valor_TransableChile",
  valoresTransablesExtranjero: "Instrumentos_Valor_TransableExtranjero",
  cuentasAhorro: "Instrumentos_Valor_TransableChile[].Titulo_Documento",
  ahorroPrevisionalVoluntario: "Instrumentos_Valor_TransableChile[].Titulo_Documento",
  depositosPlazo: "Instrumentos_Valor_TransableChile[].Titulo_Documento",
  seguros: "Instrumentos_Valor_TransableChile[].Titulo_Documento",
  contratosAdministracionValores: "Contratos",
  derechosAprovechamientoAguas: "Derecho_Aprovechamiento_De_Aguas",
  concesiones: "Concesiones",
  mandatos: "Contratos",
  otrasFuentesConflictoIntereses: "Otras_Fuentes",
  actividades: "Actividades_Profesionales",
  deudas: "Individualiza_Deudas",
  deudasPensionAlimentos: "Deudas_Pension_Alimentos",
  otrosAntecedentes: "Otros_Antecedentes",
  montoGlobal: "Monto_Global_Pesos",
  montoGlobalConyuge: "Monto_Global_Pesos",
  avaluoFiscal: "Avaluo_Fiscal",
  fechaAdquisicion: "Fecha_Adquisicion",
  fechaAsuncion: "Datos_Entidad_Por_La_Que_Declara.Fecha_Asuncion_Cargo",
  fechaInicio: "Fecha_Inicio",
  fechaTermino: "Fecha_Termino",
  tipo: "Tipo",
  rubro: "Rubro",
  entidad: "Nombre_Razon_Social",
  categoria: "",
  titular: "",
  clave: "",
  estado: "",
  valor: "",
  descripcion: "Descripcion",
};

/**
 * Traduce una ruta del dataset a la ruta del JSON oficial (`jsonCargado`)
 * correspondiente, para que cada frase de la lectura pueda citar su fuente.
 */
function campoOriginal(ruta: string): string {
  const partes = String(ruta ?? "").split(".").filter(Boolean);
  const resultado: string[] = [];
  let anterior = "";
  for (const parte of partes) {
    const base = parte.replace(/\[\d+\]$/, "");
    const indice = parte.slice(base.length);
    const contextual: Record<string, string> = /deudas|deudasPensionAlimentos/.test(anterior)
      ? { tipo: "Tipo_Obligacion_Deuda", monto: "Monto_Adeudado_Pesos", acreedor: "Nombre_Razon_Social_Acreedor" }
      : /actividades/.test(anterior)
        ? { tipo: "Tipo_Actividad", entidad: "Nombre_Razon_Social", fechaInicio: "Fecha_Inicio", fechaTermino: "Fecha_Termino" }
        : {};
    const nombre = contextual[base] ?? CAMPO_ORIGINAL[base] ?? base;
    if (nombre) resultado.push(`${nombre}${indice}`);
    anterior = base;
  }
  return resultado.join(".");
}

return { REGISTROS_PROBIDAD, normalizarNombreProbidad, declaracionesParaPolitico, probidadParaPolitico, declaracionPorId, resumenDeclaracion, compararDeclaraciones, categoriasSinInformacion, campoOriginal };
}

export const { REGISTROS_PROBIDAD, normalizarNombreProbidad, declaracionesParaPolitico, probidadParaPolitico, declaracionPorId, resumenDeclaracion, compararDeclaraciones, categoriasSinInformacion, campoOriginal } = crearConsultaProbidad([]);
