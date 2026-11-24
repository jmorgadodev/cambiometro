/**
 * Lectura de El Cambiómetro: texto descriptivo generado por reglas a partir de
 * los campos públicos de una declaración InfoProbidad.
 *
 * Reglas: no se calcula patrimonio neto, no se estima tasación comercial, no
 * se infieren operaciones entre declaraciones y no se emite ningún juicio.
 * Toda frase cita campos concretos del JSON oficial en `trazabilidad`.
 */
import {
  campoOriginal,
  categoriasSinInformacion,
  compararDeclaraciones,
  declaracionesParaPolitico,
  resumenDeclaracion,
  type CampoDeclarado,
  type DeclaracionProbidad,
  type MontoDeclarado,
} from "./ficha-probidad";

/** Parte de la lectura, con las fuentes oficiales que la sustentan. */
export interface ParrafoLectura {
  titulo: string;
  texto: string;
  trazabilidad: string[];
}

export interface LecturaDeclaracion {
  parrafos: ParrafoLectura[];
  advertencia: string;
}

export const ADVERTENCIA_LECTURA =
  "Lectura descriptiva de campos públicos. No estima patrimonio neto ni tasación comercial; no afirma irregularidad, riqueza, conflicto de interés, intención ni juicio político.";

const FORMATO_NUMERO = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 0 });

const PALABRAS_NUMERO = [
  "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez",
  "once", "doce", "trece", "catorce", "quince", "dieciséis", "diecisiete", "dieciocho",
  "diecinueve", "veinte",
];

/** Etiquetas neutras: nunca reproducen categorías con nombre sensible. */
const ETIQUETAS_CATEGORIA: Record<string, string> = {
  inmueblesChile: "bienes inmuebles en Chile",
  inmueblesExtranjero: "bienes inmuebles en el extranjero",
  sociedadesChile: "derechos y acciones en Chile",
  sociedadesExtranjero: "derechos y acciones en el extranjero",
  naves: "naves y artefactos navales",
  vehiculos: "vehículos motorizados",
  derechosAgua: "derechos de aprovechamiento de aguas",
  bienesInmueblesChile: "bienes inmuebles en Chile",
  bienesInmueblesExtranjero: "bienes inmuebles en el extranjero",
  otrosBienesMueblesRegistrables: "otros bienes muebles registrables",
  otrosBienesMueblesNoRegistrables: "otros bienes muebles no registrables",
  vehiculosMotorizados: "vehículos motorizados",
  navesArtefactosNavales: "naves y artefactos navales",
  derechosAccionesChile: "derechos y acciones en Chile",
  derechosAccionesExtranjero: "derechos y acciones en el extranjero",
  valoresTransablesChile: "valores transables en Chile",
  valoresTransablesExtranjero: "valores transables en el extranjero",
  cuentasAhorro: "cuentas de ahorro",
  ahorroPrevisionalVoluntario: "ahorro previsional voluntario",
  depositosPlazo: "depósitos a plazo",
  seguros: "seguros",
  contratosAdministracionValores: "contratos de administración de valores",
  derechosAprovechamientoAguas: "derechos de aprovechamiento de aguas",
  concesiones: "concesiones",
  mandatos: "mandatos",
  otrasFuentesConflictoIntereses: "otras fuentes declaradas",
  deudas: "deudas individualizadas",
  deudasPensionAlimentos: "deudas por pensión de alimentos",
  actividades: "actividades profesionales",
  otrosAntecedentes: "otros antecedentes",
};

function pesos(valor: number): string {
  return `$${FORMATO_NUMERO.format(valor)}`;
}

function numeroEnPalabras(valor: number): string {
  if (valor === 1) return "un";
  return PALABRAS_NUMERO[valor] ?? String(valor);
}

function articulo(valor: number, femenino: boolean): string {
  if (valor === 1) return femenino ? "una" : "un";
  return String(valor);
}

function nombreCategoria(categoria: string): string {
  return ETIQUETAS_CATEGORIA[categoria] ?? categoria.replace(/([A-Z])/g, " $1").toLowerCase();
}

function valorCampo(campo: CampoDeclarado<string> | undefined): string | null {
  const valor = campo?.valor;
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function montoPublicado(monto: MontoDeclarado | undefined): number | null {
  return typeof monto?.valor === "number" && Number.isFinite(monto.valor) ? monto.valor : null;
}

function sumaPublicada(montos: Array<MontoDeclarado | undefined>): number | null {
  const valores = montos.map(montoPublicado).filter((valor): valor is number => valor !== null);
  return valores.length ? valores.reduce((total, valor) => total + valor, 0) : null;
}

function lista(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} y ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}

/** Avalúos fiscales de inmuebles chilenos; excluye valores declarados y tasaciones. */
function avaluosInmuebles(declaracion: DeclaracionProbidad): number | null {
  const items = declaracion.activos.bienesInmueblesChile ?? [];
  return sumaPublicada(items
    .filter((item) => item.avaluoFiscal?.tipoMonto === "avaluo_fiscal")
    .map((item) => item.avaluoFiscal));
}

function avaluosVehiculos(declaracion: DeclaracionProbidad): number | null {
  const items = declaracion.activos.vehiculosMotorizados ?? [];
  return sumaPublicada(items
    .filter((item) => item.avaluoFiscal?.tipoMonto === "avaluo_fiscal")
    .map((item) => item.avaluoFiscal));
}

/** Valores declarados, que nunca se mezclan con avalúos fiscales. */
function valoresDeclarados(declaracion: DeclaracionProbidad): number | null {
  const activos = declaracion.activos;
  const montos = [
    ...(activos.derechosAccionesChile ?? []),
    ...(activos.derechosAccionesExtranjero ?? []),
    ...(activos.valoresTransablesChile ?? []),
    ...(activos.valoresTransablesExtranjero ?? []),
  ].filter((item) => item.valor?.tipoMonto === "valor_declarado").map((item) => item.valor);
  return sumaPublicada(montos);
}

function parrafoBienes(declaracion: DeclaracionProbidad): ParrafoLectura | null {
  const resumen = resumenDeclaracion(declaracion);
  if (!resumen) return null;
  const { inmuebles, vehiculos } = resumen.conteos;
  if (inmuebles === 0 && vehiculos === 0) return null;

  const avaluoInmuebles = avaluosInmuebles(declaracion);
  const avaluoVehiculos = avaluosVehiculos(declaracion);
  const valores = valoresDeclarados(declaracion);
  const frases = [
    `La declaración registra ${numeroEnPalabras(inmuebles)} ${inmuebles === 1 ? "inmueble" : "inmuebles"} y ${numeroEnPalabras(vehiculos)} ${vehiculos === 1 ? "vehículo" : "vehículos"}.`,
  ];
  if (avaluoInmuebles !== null && avaluoVehiculos !== null) {
    frases.push(
      `Los avalúos fiscales publicados para los inmuebles suman ${pesos(avaluoInmuebles)}, mientras que ${vehiculos === 1 ? "el vehículo registra un avalúo fiscal de" : "los vehículos registran avalúos fiscales que suman"} ${pesos(avaluoVehiculos)}.`,
    );
  } else if (avaluoInmuebles !== null) {
    frases.push(`Los avalúos fiscales publicados para los inmuebles suman ${pesos(avaluoInmuebles)}.`);
  } else if (avaluoVehiculos !== null) {
    frases.push(`Los avalúos fiscales publicados para los vehículos suman ${pesos(avaluoVehiculos)}.`);
  }
  if (valores !== null) {
    frases.push(`Los valores declarados en otras categorías suman ${pesos(valores)} y se presentan separados de los avalúos fiscales.`);
  }

  const conRegistros = Object.entries(resumen.conteos)
    .filter(([categoria, cantidad]) => cantidad > 0 && categoria !== "inmuebles" && categoria !== "vehiculos")
    .map(([categoria]) => nombreCategoria(categoria));
  if (conRegistros.length) frases.push(`También hay registros en ${lista(conRegistros)}.`);

  const trazabilidad = [
    campoOriginal("activos.bienesInmueblesChile"),
    campoOriginal("activos.vehiculosMotorizados"),
    campoOriginal("activos.bienesInmueblesChile[0].avaluoFiscal.valor"),
    campoOriginal("activos.vehiculosMotorizados[0].avaluoFiscal.valor"),
  ];
  if (valores !== null) trazabilidad.push(campoOriginal("activos.valoresTransablesChile[0].valor.valor"));
  return { titulo: "Resumen de bienes", texto: frases.join(" "), trazabilidad: [...new Set(trazabilidad.filter(Boolean))] };
}

function parrafoObligaciones(declaracion: DeclaracionProbidad): ParrafoLectura | null {
  const resumen = resumenDeclaracion(declaracion);
  if (!resumen) return null;
  const global = resumen.sumaPasivosGlobales;
  const desglose = resumen.obligacionesPorTipo.filter((item) => item.montoTotal !== null);
  const pensiones = declaracion.pasivos.deudasPensionAlimentos ?? [];
  const montoPensiones = sumaPublicada(pensiones.map((item) => item.montoTotal));
  if (global === null && desglose.length === 0 && montoPensiones === null) return null;

  const frases: string[] = [];
  if (global !== null) frases.push(`El pasivo global publicado asciende a ${pesos(global)}.`);
  if (desglose.length) {
    const partes = desglose.map((item) => {
      const cantidad = item.cantidad === 1 ? "una obligación" : `${item.cantidad} obligaciones`;
      return `${cantidad} de ${item.tipo} por ${pesos(item.montoTotal as number)}`;
    });
    frases.push(`El desglose declarado incluye ${lista(partes)}.`);
  }
  if (montoPensiones !== null) {
    frases.push(`Se declaran también obligaciones por pensión de alimentos por ${pesos(montoPensiones)}.`);
  }
  frases.push("El desglose se muestra tal como fue declarado, sin derivar de él el monto global.");

  return {
    titulo: "Obligaciones",
    texto: frases.join(" "),
    trazabilidad: [
      campoOriginal("pasivos.montoGlobal.valor"),
      ...(declaracion.pasivos.deudas ?? []).map((_deuda, indice) => campoOriginal(`pasivos.deudas[${indice}].tipo.valor`)),
      ...(declaracion.pasivos.deudas ?? []).map((_deuda, indice) => campoOriginal(`pasivos.deudas[${indice}].monto.valor`)),
      ...(montoPensiones !== null ? [campoOriginal("pasivos.deudasPensionAlimentos[0].montoTotal.valor")] : []),
    ].filter(Boolean),
  };
}

function parrafoActividades(declaracion: DeclaracionProbidad): ParrafoLectura | null {
  const resumen = resumenDeclaracion(declaracion);
  if (!resumen) return null;
  const porDeclarante = declaracion.actividades.filter((item) => item.titular === "declarante");
  const porConyuge = declaracion.actividades.filter((item) => item.titular === "conyuge");
  if (porDeclarante.length === 0 && porConyuge.length === 0) return null;

  const frases: string[] = [];
  if (porDeclarante.length) {
    const detalle = porDeclarante.map((actividad) => {
      const campos = [
        valorCampo(actividad.tipo),
        valorCampo(actividad.rubro),
        valorCampo(actividad.entidad),
      ].filter((valor): valor is string => valor !== null);
      return campos.length ? ` (${campos.join(", ")})` : "";
    });
    frases.push(`El declarante registra ${articulo(porDeclarante.length, true)} ${porDeclarante.length === 1 ? "actividad profesional" : "actividades profesionales"}${detalle.join("")}.`);
  } else {
    frases.push("El declarante no registra actividades profesionales publicadas en esta declaración.");
  }
  if (porConyuge.length) {
    const detalle = porConyuge.map((actividad) => {
      const campos = [
        valorCampo(actividad.tipo),
        valorCampo(actividad.rubro),
        valorCampo(actividad.entidad),
        valorCampo(actividad.fechaInicio) ? `desde ${valorCampo(actividad.fechaInicio)}` : null,
      ].filter((valor): valor is string => valor !== null);
      return campos.length ? `: ${campos.join(", ")}` : "";
    });
    frases.push(`La declaración registra ${articulo(porConyuge.length, true)} actividad del cónyuge${detalle.join("")}.`);
  } else {
    frases.push("No se registra actividad del cónyuge en esta declaración.");
  }

  const sinInformacion = categoriasSinInformacion(declaracion)
    .filter((categoria) => categoria !== "actividades")
    .slice(0, 8)
    .map(nombreCategoria);
  if (sinInformacion.length) {
    frases.push(`Sin información en esta declaración: ${lista(sinInformacion)}.`);
  }

  return {
    titulo: "Actividades e intereses",
    texto: frases.join(" "),
    trazabilidad: [
      ...porDeclarante.flatMap((_actividad, indice) => [
        campoOriginal(`actividades[${indice}].tipo.valor`),
        campoOriginal(`actividades[${indice}].rubro.valor`),
        campoOriginal(`actividades[${indice}].entidad.valor`),
      ]),
      ...porConyuge.flatMap((_actividad, indice) => [
        campoOriginal(`actividades[${indice}].tipo.valor`),
        campoOriginal(`actividades[${indice}].rubro.valor`),
        campoOriginal(`actividades[${indice}].entidad.valor`),
        campoOriginal(`actividades[${indice}].fechaInicio.valor`),
      ]),
      campoOriginal("conyuge"),
    ].filter(Boolean),
  };
}

function parrafoAspectos(declaracion: DeclaracionProbidad): ParrafoLectura | null {
  const resumen = resumenDeclaracion(declaracion);
  if (!resumen) return null;
  const frases: string[] = [];
  const trazabilidad: string[] = [];

  const categoriasPatrimonio = [
    "inmueblesChile", "inmueblesExtranjero", "otrosBienesMueblesRegistrables",
    "otrosBienesMueblesNoRegistrables", "vehiculos", "naves",
    "sociedadesChile", "sociedadesExtranjero", "valoresTransablesChile",
    "valoresTransablesExtranjero", "cuentasAhorro", "ahorroPrevisionalVoluntario",
    "depositosPlazo", "seguros", "contratosAdministracionValores",
    "derechosAgua", "concesiones", "mandatos",
  ];
  const conteos = Object.entries(resumen.conteos).filter(([categoria, cantidad]) =>
    cantidad > 0 && categoriasPatrimonio.includes(categoria));
  if (conteos.length) {
    const [categoria, cantidad] = conteos.reduce((mayor, actual) => actual[1] > mayor[1] ? actual : mayor);
    const totalRegistros = conteos.reduce((total, [, cantidadItem]) => total + cantidadItem, 0);
    frases.push(`Por número de registros, la categoría con mayor presencia es ${nombreCategoria(categoria)} (${cantidad} de ${totalRegistros}).`);
    trazabilidad.push(campoOriginal(`activos.${categoria}`));
  }

  const historial = declaracionesParaPolitico(declaracion.nombreCompleto);
  if (historial.length > 1) {
    const anterior = historial.find((item) => item.id !== declaracion.id);
    if (anterior) {
      const comparacion = compararDeclaraciones(anterior.id, declaracion.id);
      if (comparacion) {
        const cambios = comparacion.altas.length + comparacion.bajas.length + comparacion.variacionesMonto.length;
        if (cambios > 0) {
          frases.push(
            `Entre las declaraciones del ${anterior.fecha} y del ${declaracion.fecha} se publican ${comparacion.altas.length} altas, ${comparacion.bajas.length} bajas y ${comparacion.variacionesMonto.length} ${comparacion.variacionesMonto.length === 1 ? "variación de monto" : "variaciones de monto"}; no se infieren operaciones sobre los bienes.`,
          );
          trazabilidad.push("Id_Declaracion", "Fecha_de_la_Declaracion");
        }
      }
    }
  }

  if (!frases.length) return null;
  return { titulo: "Aspectos relevantes", texto: frases.join(" "), trazabilidad: [...new Set(trazabilidad.filter(Boolean))] };
}

/**
 * Genera la lectura de una declaración. Los párrafos sin datos suficientes se
 * omiten; la advertencia aclara siempre qué no se afirma.
 */
export function lecturaParaDeclaracion(declaracion: DeclaracionProbidad | null): LecturaDeclaracion {
  if (!declaracion) return { parrafos: [], advertencia: ADVERTENCIA_LECTURA };
  const constructores = [parrafoBienes, parrafoObligaciones, parrafoActividades, parrafoAspectos];
  const parrafos = constructores
    .map((construir) => construir(declaracion))
    .filter((parrafo): parrafo is ParrafoLectura => parrafo !== null);
  return { parrafos, advertencia: ADVERTENCIA_LECTURA };
}
