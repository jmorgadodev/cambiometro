"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import { formatCLP } from "@/lib/format";
import { camposPrincipalesBien, formatearMontoProbidad } from "@/lib/ficha-probidad-presentacion";
import {
  categoriasSinInformacion,
  crearConsultaProbidad,
  resumenDeclaracion,
  type ActivosDeclarados,
  type CampoDeclarado,
  type ConteosCategoria,
  type DeclaracionProbidad,
  type EstadoCampo,
  type ItemDeclarado,
  type MontoDeclarado,
  type Titular,
} from "@/lib/ficha-probidad-model";
import { lecturaParaDeclaracion, metricasLectura, type MetricaLectura } from "@/lib/lectura-cambiometro";
import styles from "./AuthorityProbidad.module.css";

interface Props {
  nombreCompleto: string;
  declaraciones: DeclaracionProbidad[];
}

const ESTADOS: Record<EstadoCampo, string> = {
  sin_informacion_declarada: "Sin información declarada",
  no_publicado: "No publicado por la fuente",
  reservado: "Reservado",
  no_disponible: "No disponible en la fuente",
  no_aplica: "No aplica",
};

/** Naturaleza del monto tal como la publica la fuente; nunca un cálculo propio. */
const TIPOS_MONTO: Record<string, string> = {
  avaluo_fiscal: "avalúo fiscal",
  valor_declarado: "valor declarado",
  valor_mercado: "valor de mercado informado",
  monto_adeudado: "monto adeudado",
  monto_global_pasivos: "monto global de pasivos",
  no_informado: "no informado",
};

const CATEGORIAS_COMPARACION: Record<string, string> = {
  bienesInmueblesChile: "Inmuebles en Chile",
  bienesInmueblesExtranjero: "Inmuebles en el extranjero",
  otrosBienesMueblesRegistrables: "Otros bienes muebles registrables",
  otrosBienesMueblesNoRegistrables: "Otros bienes muebles no registrables",
  vehiculosMotorizados: "Vehículos motorizados",
  navesArtefactosNavales: "Naves y artefactos navales",
  derechosAccionesChile: "Participaciones en sociedades de Chile",
  derechosAccionesExtranjero: "Participaciones en sociedades extranjeras",
  valoresTransablesChile: "Valores transables en Chile",
  valoresTransablesExtranjero: "Valores transables en el extranjero",
  cuentasAhorro: "Cuentas de ahorro",
  ahorroPrevisionalVoluntario: "Ahorro previsional voluntario",
  depositosPlazo: "Depósitos a plazo",
  seguros: "Seguros",
  contratosAdministracionValores: "Contratos de administración de valores",
  derechosAprovechamientoAguas: "Derechos de aprovechamiento de aguas",
  concesiones: "Concesiones",
  mandatos: "Mandatos",
  otrasFuentesConflictoIntereses: "Otras fuentes de conflicto de interés",
  deudas: "Deudas",
  deudasPensionAlimentos: "Deudas por pensión de alimentos",
  actividades: "Actividades",
  pasivosGlobales: "Pasivos globales",
  otrosAntecedentes: "Otros antecedentes",
};

const CATEGORIAS_INTERES: Array<{ etiqueta: string; clave: keyof ConteosCategoria }> = [
  { etiqueta: "Participaciones en sociedades", clave: "sociedades" },
  { etiqueta: "Valores transables en Chile", clave: "valoresTransablesChile" },
  { etiqueta: "Valores transables en el extranjero", clave: "valoresTransablesExtranjero" },
  { etiqueta: "Cuentas de ahorro", clave: "cuentasAhorro" },
  { etiqueta: "Ahorro previsional voluntario", clave: "ahorroPrevisionalVoluntario" },
  { etiqueta: "Depósitos a plazo", clave: "depositosPlazo" },
  { etiqueta: "Seguros", clave: "seguros" },
  { etiqueta: "Contratos de administración de valores", clave: "contratosAdministracionValores" },
  { etiqueta: "Derechos de aprovechamiento de aguas", clave: "derechosAgua" },
  { etiqueta: "Concesiones", clave: "concesiones" },
  { etiqueta: "Mandatos", clave: "mandatos" },
  { etiqueta: "Otras fuentes de conflicto de interés", clave: "otrasFuentesConflictoIntereses" },
];

interface CategoriaBienes {
  clave: string;
  etiqueta: string;
  obtener: (activos: ActivosDeclarados) => ItemDeclarado[];
}

/** Todas las categorías públicas; las que no tienen registros se agrupan al final. */
const CATEGORIAS_BIENES: CategoriaBienes[] = [
  { clave: "bienesInmueblesChile", etiqueta: "Inmuebles en Chile", obtener: (a) => a.bienesInmueblesChile },
  { clave: "bienesInmueblesExtranjero", etiqueta: "Inmuebles en el extranjero", obtener: (a) => a.bienesInmueblesExtranjero },
  { clave: "vehiculosMotorizados", etiqueta: "Vehículos motorizados", obtener: (a) => a.vehiculosMotorizados },
  { clave: "navesArtefactosNavales", etiqueta: "Naves y artefactos navales", obtener: (a) => a.navesArtefactosNavales },
  { clave: "otrosBienesMueblesRegistrables", etiqueta: "Otros bienes muebles registrables", obtener: (a) => a.otrosBienesMueblesRegistrables },
  { clave: "otrosBienesMueblesNoRegistrables", etiqueta: "Otros bienes muebles no registrables", obtener: (a) => a.otrosBienesMueblesNoRegistrables },
  { clave: "derechosAccionesChile", etiqueta: "Participaciones en sociedades de Chile", obtener: (a) => a.derechosAccionesChile },
  { clave: "derechosAccionesExtranjero", etiqueta: "Participaciones en sociedades extranjeras", obtener: (a) => a.derechosAccionesExtranjero },
  { clave: "valoresTransablesChile", etiqueta: "Valores transables en Chile", obtener: (a) => a.valoresTransablesChile },
  { clave: "valoresTransablesExtranjero", etiqueta: "Valores transables en el extranjero", obtener: (a) => a.valoresTransablesExtranjero },
  { clave: "cuentasAhorro", etiqueta: "Cuentas de ahorro", obtener: (a) => a.cuentasAhorro },
  { clave: "ahorroPrevisionalVoluntario", etiqueta: "Ahorro previsional voluntario", obtener: (a) => a.ahorroPrevisionalVoluntario },
  { clave: "depositosPlazo", etiqueta: "Depósitos a plazo", obtener: (a) => a.depositosPlazo },
  { clave: "seguros", etiqueta: "Seguros", obtener: (a) => a.seguros },
  { clave: "contratosAdministracionValores", etiqueta: "Contratos de administración de valores", obtener: (a) => a.contratosAdministracionValores },
  { clave: "derechosAprovechamientoAguas", etiqueta: "Derechos de aprovechamiento de aguas", obtener: (a) => a.derechosAprovechamientoAguas },
  { clave: "concesiones", etiqueta: "Concesiones", obtener: (a) => a.concesiones },
  { clave: "mandatos", etiqueta: "Mandatos", obtener: (a) => a.mandatos },
  { clave: "otrasFuentesConflictoIntereses", etiqueta: "Otras fuentes de conflicto de interés", obtener: (a) => a.otrasFuentesConflictoIntereses },
];

/** Etiquetas legibles de los campos públicos del grafo InfoProbidad. */
const ETIQUETAS_CAMPO: Record<string, string> = {
  region: "Región",
  comuna: "Comuna",
  pais: "País",
  ciudad: "Ciudad",
  avaluoFiscal: "Avalúo fiscal",
  fechaAdquisicion: "Fecha de adquisición",
  porcentaje: "Participación",
  anio: "Año",
  anioResolucion: "Año de la resolución",
  formaPropiedad: "Forma de propiedad",
  gravamenes: "Gravámenes",
  marca: "Marca",
  modelo: "Modelo",
  tasacion: "Tasación informada",
  tonelaje: "Tonelaje",
  nombre: "Nombre informado",
  titulo: "Título",
  razonSocial: "Razón social",
  giro: "Giro",
  valor: "Valor declarado",
  controlador: "Calidad de controlador",
  emisor: "Emisor",
  cantidad: "Cantidad",
  registro: "Registro",
  valorComercialEstimado: "Valor comercial estimado informado",
  naturaleza: "Naturaleza",
  numeroResolucion: "Número de resolución",
  entidadEmisora: "Entidad emisora",
  numero: "Número",
  acto: "Acto",
  servicioEmisor: "Servicio emisor",
  mandatario: "Mandatario",
  fecha: "Fecha",
  acreedor: "Acreedor",
  monto: "Monto",
  montoTotal: "Monto total",
  inscritoRegistroDeudores: "Inscripción en registro de deudores",
  descripcion: "Descripción",
  subcategoria: "Clase declarada",
  tipo: "Tipo",
  rubro: "Rubro",
  entidad: "Entidad",
  fechaInicio: "Fecha de inicio",
  fechaTermino: "Fecha de término",
  clasificacion: "Condición remunerada",
  naturalezaVinculo: "Naturaleza del vínculo",
  objeto: "Objeto",
};

const CAMPOS_INTERNOS = new Set([
  "clave", "categoria", "titular", "fuente", "moneda",
  "estado", "requiereRevision", "tipoMonto",
]);

type RegistroBien = ItemDeclarado & {
  tipo?: CampoDeclarado<string>;
  descripcion?: CampoDeclarado<string>;
  subcategoria?: string;
  region?: CampoDeclarado<string>;
  comuna?: CampoDeclarado<string>;
  avaluoFiscal?: MontoDeclarado;
  monto?: MontoDeclarado;
  valor?: MontoDeclarado;
  tasacion?: MontoDeclarado;
  porcentaje?: CampoDeclarado<number>;
};

interface SegmentoBarra {
  etiqueta: string;
  valor: string;
  porcentaje: string;
}

/** Las exportaciones oficiales llegan en mayúsculas: se presentan en texto normal. */
function normalizarTexto(valor: string): string {
  const texto = valor.replace(/\s+/g, " ").trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  return texto.toLowerCase().replace(/(^|[\s(])([a-zñáéíóúü])/g, (_todo, separador: string, letra: string) =>
    `${separador}${letra.toUpperCase()}`);
}

/** Fechas ISO de la fuente en formato chileno; otros textos se normalizan. */
function fechaChilena(valor: string | null | undefined): string {
  if (!valor) return ESTADOS.sin_informacion_declarada;
  const partes = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valor);
  return partes ? `${partes[3]}/${partes[2]}/${partes[1]}` : normalizarTexto(valor);
}

function textoCampo(campo: CampoDeclarado<string | number> | null | undefined, clave?: string): string {
  if (campo && typeof campo.valor === "string" && campo.valor.trim()) {
    return clave?.startsWith("fecha") ? fechaChilena(campo.valor) : normalizarTexto(campo.valor);
  }
  if (campo && typeof campo.valor === "number" && Number.isFinite(campo.valor)) {
    return String(campo.valor);
  }
  return campo?.estado ? ESTADOS[campo.estado] : ESTADOS.sin_informacion_declarada;
}

function totalTexto(total: number | null, estado?: EstadoCampo | null): string {
  if (typeof total === "number" && Number.isFinite(total)) return formatCLP(total);
  return estado ? ESTADOS[estado] : "No informado por la fuente";
}

function conteoTexto(cantidad: number): string {
  if (cantidad > 0) return `${cantidad} ${cantidad === 1 ? "registro" : "registros"}`;
  return ESTADOS.sin_informacion_declarada;
}

function etiquetaCategoria(categoria: string): string {
  return CATEGORIAS_COMPARACION[categoria] ?? normalizarTexto(categoria);
}

function esMonto(valor: unknown): valor is MontoDeclarado {
  return Boolean(valor && typeof valor === "object" && !Array.isArray(valor)
    && "tipoMonto" in valor && "valor" in valor && "estado" in valor);
}

function esCampo(valor: unknown): valor is CampoDeclarado<unknown> {
  return Boolean(valor && typeof valor === "object" && !Array.isArray(valor)
    && "valor" in valor && "estado" in valor);
}

function textoValor(valor: unknown, clave?: string): string | null {
  if (esMonto(valor)) {
    const importe = formatearMontoProbidad(valor);
    if (importe !== null) {
      return `${importe} · ${TIPOS_MONTO[valor.tipoMonto] ?? "monto declarado"}`;
    }
    return valor.estado ? ESTADOS[valor.estado] : ESTADOS.sin_informacion_declarada;
  }
  if (esCampo(valor)) {
    if (typeof valor.valor === "string" && valor.valor.trim()) {
      return clave?.startsWith("fecha") ? fechaChilena(valor.valor) : normalizarTexto(valor.valor);
    }
    if (typeof valor.valor === "number" && Number.isFinite(valor.valor)) return String(valor.valor);
    return valor.estado ? ESTADOS[valor.estado] : ESTADOS.sin_informacion_declarada;
  }
  if (typeof valor === "string" && valor.trim()) {
    return clave?.startsWith("fecha") ? fechaChilena(valor) : normalizarTexto(valor);
  }
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return null;
}

function numeroDe(texto: string): number | null {
  const numero = Number(texto.replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(numero) ? numero : null;
}

/** Complemento del porcentaje publicado por `metricasLectura`, sin nueva metodología. */
function complementoPorcentaje(porcentaje: string): string {
  const valor = numeroDe(porcentaje);
  if (valor === null) return ESTADOS.sin_informacion_declarada;
  return `${new Intl.NumberFormat("es-CL", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(Math.round((100 - valor) * 10) / 10)}%`;
}

/** CSS no acepta coma decimal: "57,8%" se convierte en "57.8%". */
function anchoBarra(porcentaje: string): string {
  return porcentaje.replace(",", ".");
}

/** Cifras destacadas dentro del texto editorial, sin HTML inyectado. */
function destacarCifras(texto: string): ReactNode[] {
  return texto
    .split(/(\$[\d.]+|\d+(?:[.,]\d+)?%|\d{1,3}(?:\.\d{3})+)/g)
    .map((parte, indice) => indice % 2 === 1
      ? <strong key={indice} className={styles.cifra}>{parte}</strong>
      : parte);
}

function etiquetaDeclaracion(declaracion: DeclaracionProbidad): string {
  return [
    fechaChilena(declaracion.fecha),
    textoCampo(declaracion.tipoDeclaracion),
    textoCampo(declaracion.organismo),
  ].join(" · ");
}

function urlBusquedaOficial(nombreCompleto: string): string {
  return `https://www.infoprobidad.cl/Resultados?busqueda=${encodeURIComponent(nombreCompleto)}`;
}

function tituloTitular(titular: Titular): string {
  return titular === "conyuge" ? "Cónyuge" : "Declarante";
}

function sinEstado(valor: string): boolean {
  return Boolean(valor) && !Object.values(ESTADOS).includes(valor);
}

function CamposItem({ item }: { item: object }) {
  const campos = Object.entries(item)
    .filter(([clave, valor]) => !CAMPOS_INTERNOS.has(clave) && valor !== undefined && valor !== null)
    .map(([clave, valor]) => ({
      clave,
      etiqueta: ETIQUETAS_CAMPO[clave] ?? normalizarTexto(clave),
      contenido: textoValor(valor, clave),
    }))
    .filter((campo) => campo.contenido !== null && campo.contenido !== ESTADOS.no_aplica);

  return (
    <dl className={styles.fields}>
      {"titular" in item && typeof item.titular === "string" && (
        <div className={styles.field}>
          <dt className={styles.fieldName}>Titular</dt>
          <dd className={styles.fieldValue}>{tituloTitular(item.titular as Titular)}</dd>
        </div>
      )}
      {campos.map((campo) => (
        <div key={campo.clave} className={styles.field}>
          <dt className={styles.fieldName}>{campo.etiqueta}</dt>
          <dd className={styles.fieldValue}>{campo.contenido}</dd>
        </div>
      ))}
    </dl>
  );
}

function Detalle({ children }: { children: ReactNode }) {
  return (
    <details className={styles.desplegableFila}>
      <summary className={styles.resumenDetalle}>Ver detalle</summary>
      {children}
    </details>
  );
}

function Barra({ titulo, total, segmentos, nota }: {
  titulo: string;
  total: string;
  segmentos: SegmentoBarra[];
  nota: string;
}) {
  return (
    <div className={styles.barraBloque}>
      <div className={styles.barraCabecera}>
        <span className={styles.barraTitulo}>{titulo}</span>
        <strong className={styles.barraTotal}>{total}</strong>
      </div>
      <div
        className={styles.barra}
        role="img"
        aria-label={`${titulo}: ${segmentos.map((segmento) => `${segmento.etiqueta} ${segmento.porcentaje}`).join(", ")}`}
      >
        {segmentos.map((segmento, indice) => (
          <span
            key={segmento.etiqueta}
            className={styles.segmento}
            style={{ width: anchoBarra(segmento.porcentaje), opacity: Math.max(0.45, 1 - indice * 0.18) }}
          />
        ))}
      </div>
      <ul className={styles.barraLeyenda}>
        {segmentos.map((segmento) => (
          <li key={segmento.etiqueta} className={styles.leyendaItem}>
            <span className={styles.leyendaEtiqueta}>{segmento.etiqueta}</span>
            <span className={styles.leyendaValor}>{segmento.valor} · {segmento.porcentaje}</span>
          </li>
        ))}
      </ul>
      <p className={styles.nota}>{nota}</p>
    </div>
  );
}

function FilaBien({ item, categoria }: { item: ItemDeclarado; categoria: string }) {
  const registro = item as RegistroBien;
  const principal = camposPrincipalesBien(item);
  const tipo = principal.nombre.map(normalizarTexto).join(" · ") || categoria;
  const lugar = [
    textoCampo(registro.region ?? null),
    textoCampo(registro.comuna ?? null),
  ].filter(sinEstado).join(" · ") || ESTADOS.no_aplica;
  const avaluo = principal.monto ? textoValor(principal.monto) : "No informado por la fuente";
  const participacion = typeof registro.porcentaje?.valor === "number"
    ? `${registro.porcentaje.valor} %`
    : textoCampo(registro.porcentaje ?? null);

  return (
    <li className={styles.fila}>
      <div className={styles.filaPrincipal}>
        <span className={`${styles.filaCelda} ${styles.bienNombre}`} data-etiqueta="Bien o interés">
          {tipo}<small className={styles.titular}>{tituloTitular(item.titular)}</small>
        </span>
        <span className={styles.filaCelda} data-etiqueta="Región / comuna">{lugar}</span>
        <span className={`${styles.filaCelda} ${styles.importe}`} data-etiqueta="Monto publicado">{avaluo}</span>
        <span className={styles.filaCelda} data-etiqueta="Participación">{participacion}</span>
        <Detalle><CamposItem item={registro} /></Detalle>
      </div>
    </li>
  );
}

export default function AuthorityProbidad({ nombreCompleto, declaraciones }: Props) {
  const { declaracionesParaPolitico, compararDeclaraciones } = useMemo(() => crearConsultaProbidad(declaraciones), [declaraciones]);
  const historial = useMemo(() => declaracionesParaPolitico(nombreCompleto), [nombreCompleto, declaracionesParaPolitico]);
  const selectorId = useId();
  const contrasteId = useId();
  const [idSeleccionada, setIdSeleccionada] = useState<string | null>(null);
  const [comparando, setComparando] = useState(false);
  const [idContraste, setIdContraste] = useState<string | null>(null);

  const declaracion = historial.find((item) => item.id === idSeleccionada) ?? historial[0] ?? null;
  const contraste = historial.find((item) => item.id === idContraste && item.id !== declaracion?.id)
    ?? historial.find((item) => item.id !== declaracion?.id)
    ?? null;
  const resumen = resumenDeclaracion(declaracion);
  const lectura = useMemo(() => lecturaParaDeclaracion(declaracion, declaraciones), [declaracion, declaraciones]);
  const metricas = useMemo(() => metricasLectura(declaracion), [declaracion]);
  const comparacion = comparando && declaracion && contraste
    ? compararDeclaraciones(contraste.id, declaracion.id)
    : null;

  if (!declaracion || !resumen) {
    return (
      <section id="declaracion-probidad" className={styles.panel} aria-labelledby="probidad-title">
        <span className={styles.eyebrow}>Patrimonio e intereses declarados</span>
        <h3 id="probidad-title" className={styles.title}>Declaración de intereses y patrimonio</h3>
        <p className={styles.muted}>
          No se encontró un registro indexado con coincidencia suficiente para este nombre en el corte consultado.
          Esto no acredita que la persona carezca de declaración: la búsqueda oficial permite revisar el historial público.
        </p>
        <p className={styles.sourceNote}>
          <a href={urlBusquedaOficial(nombreCompleto)} target="_blank" rel="noopener noreferrer" className={styles.source}>
            Buscar en el portal oficial de InfoProbidad ↗
          </a>
        </p>
      </section>
    );
  }

  const { conteos } = resumen;
  const urlOficial = declaracion.urlOficial || urlBusquedaOficial(nombreCompleto);
  const categoriasVacias = categoriasSinInformacion(declaracion);
  const bienesVisibles = CATEGORIAS_BIENES
    .map((categoria) => ({ ...categoria, registros: categoria.obtener(declaracion.activos) }))
    .filter((categoria) => categoria.registros.length > 0);
  const interesesVisibles = CATEGORIAS_INTERES.filter((categoria) => conteos[categoria.clave] > 0);
  const gruposActividades = (["declarante", "conyuge"] as const)
    .map((titular) => ({
      titular,
      items: declaracion.actividades.filter((actividad) => actividad.titular === titular),
    }))
    .sort((grupoA, grupoB) => grupoB.items.length - grupoA.items.length);
  const sumaDeudas = resumen.obligacionesPorTipo.reduce((total, obligacion) => total + (obligacion.montoTotal ?? 0), 0);

  const metricaVehiculos = metricas.find((metrica) => metrica.etiqueta.startsWith("Avalúos fiscales de vehículos"));
  const metricasDeudas = metricas.filter((metrica) => metrica.etiqueta.endsWith("dentro del pasivo global publicado"));
  const baseAvaluos = metricaVehiculos ? numeroDe(metricaVehiculos.base) : null;
  const valorVehiculos = metricaVehiculos ? numeroDe(metricaVehiculos.valor) : null;
  const segmentosAvaluos: SegmentoBarra[] = metricaVehiculos && baseAvaluos !== null
    && valorVehiculos !== null && baseAvaluos >= valorVehiculos
    ? [
      {
        etiqueta: "Inmuebles",
        valor: formatCLP(baseAvaluos - valorVehiculos),
        porcentaje: complementoPorcentaje(metricaVehiculos.porcentaje),
      },
      { etiqueta: "Vehículos", valor: metricaVehiculos.valor, porcentaje: metricaVehiculos.porcentaje },
    ]
    : [];
  const segmentosDeudas: SegmentoBarra[] = metricasDeudas.map((metrica: MetricaLectura) => ({
    etiqueta: normalizarTexto(metrica.etiqueta.replace(/\s+dentro del pasivo global publicado$/, "")),
    valor: metrica.valor,
    porcentaje: metrica.porcentaje,
  }));

  return (
    <section id="declaracion-probidad" className={styles.panel} aria-labelledby="probidad-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Declaración pública · Ley 20.880</span>
          <h3 id="probidad-title" className={styles.title}>Patrimonio e intereses declarados</h3>
          <p className={styles.meta}>{etiquetaDeclaracion(declaracion)}</p>
        </div>
      </div>

      <section className={styles.section} aria-labelledby="selector-title">
        <h4 id="selector-title" className={styles.sectionTitle}>Selector de declaración</h4>
        <div className={styles.controles}>
          <label htmlFor={selectorId} className={styles.campo}>
            <span className={styles.etiquetaCampo}>Declaración</span>
            <select
              id={selectorId}
              className={styles.select}
              value={declaracion.id}
              onChange={(evento) => {
                setIdSeleccionada(evento.target.value);
                setIdContraste(null);
              }}
            >
              {historial.map((item) => (
                <option key={item.id} value={item.id}>{etiquetaDeclaracion(item)}</option>
              ))}
            </select>
          </label>
          <a href={urlOficial} target="_blank" rel="noopener noreferrer" className={styles.enlace}>
            Ver en InfoProbidad ↗
          </a>
          <button
            type="button"
            className={styles.button}
            onClick={() => setComparando((valor) => !valor)}
            disabled={historial.length < 2}
            aria-expanded={comparando}
          >
            {comparando ? "Cerrar comparación" : "Comparar declaraciones"}
          </button>
        </div>

        <details className={styles.desplegable}>
          <summary className={styles.resumenDesplegable}>Datos generales</summary>
          <dl className={styles.datos}>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Fecha de la declaración</dt>
              <dd className={styles.datoValorTexto}>{fechaChilena(declaracion.fecha)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Periodo</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.periodo)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Tipo de declaración</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.tipoDeclaracion)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Corporación</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.organismo)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Cargo</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.cargo)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Fecha de asunción del cargo</dt>
              <dd className={styles.datoValorTexto}>
                {fechaChilena(declaracion.fechaAsuncion.valor)}
              </dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Profesión</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.profesion)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Formación</dt>
              <dd className={styles.datoValorTexto}>{textoCampo(declaracion.formacion)}</dd>
            </div>
            <div className={styles.datoPar}>
              <dt className={styles.datoNombre}>Cónyuge declarado</dt>
              <dd className={styles.datoValorTexto}>
                {declaracion.conyuge.declarado ? "Sí" : "No"}
                {declaracion.conyuge.estado ? ` · ${ESTADOS[declaracion.conyuge.estado]}` : ""}
              </dd>
            </div>
          </dl>
        </details>

        {comparando && (
          <div className={styles.comparacion}>
            <h5 className={styles.subtitulo}>Comparación entre declaraciones</h5>
            {historial.length < 2 ? (
              <p className={styles.nota}>Se necesitan dos declaraciones del mismo parlamentario para comparar.</p>
            ) : (
              <>
                <label htmlFor={contrasteId} className={styles.campo}>
                  <span className={styles.etiquetaCampo}>Declaración de contraste</span>
                  <select
                    id={contrasteId}
                    className={styles.select}
                    value={contraste?.id ?? ""}
                    onChange={(evento) => setIdContraste(evento.target.value)}
                  >
                    {historial.filter((item) => item.id !== declaracion.id).map((item) => (
                      <option key={item.id} value={item.id}>{etiquetaDeclaracion(item)}</option>
                    ))}
                  </select>
                </label>
                {comparacion && (
                  <>
                    <p className={styles.nota}>
                      {comparacion.nota} <strong>No inferir compras ni ventas</strong> a partir de estas diferencias.
                    </p>
                    <ul className={styles.lista}>
                      {comparacion.porCategoria
                        .filter((categoria) => categoria.altas || categoria.bajas || categoria.variacionesMonto)
                        .map((categoria) => (
                          <li key={categoria.categoria} className={styles.renglon}>
                            <span>{etiquetaCategoria(categoria.categoria)}</span>
                            <span className={styles.renglonValor}>
                              {categoria.altas} altas · {categoria.bajas} bajas · {categoria.variacionesMonto} variaciones de monto
                            </span>
                          </li>
                        ))}
                      {comparacion.porCategoria.every((categoria) =>
                        !categoria.altas && !categoria.bajas && !categoria.variacionesMonto) && (
                        <li className={styles.renglon}>Sin cambios publicados entre ambas fechas.</li>
                      )}
                    </ul>
                    <details className={styles.desplegable}>
                      <summary className={styles.resumenDesplegable}>Altas y bajas por categoría</summary>
                      <p className={styles.nota}>Titular separado: declarante y cónyuge no se mezclan.</p>
                      <ul className={styles.lista}>
                        {comparacion.altas.map((cambio, indice) => (
                          <li key={`alta-${cambio.categoria}-${cambio.clave}-${indice}`} className={styles.renglon}>
                            Alta · {etiquetaCategoria(cambio.categoria)} · {tituloTitular(cambio.titular)}
                          </li>
                        ))}
                        {comparacion.bajas.map((cambio, indice) => (
                          <li key={`baja-${cambio.categoria}-${cambio.clave}-${indice}`} className={styles.renglon}>
                            Baja · {etiquetaCategoria(cambio.categoria)} · {tituloTitular(cambio.titular)}
                          </li>
                        ))}
                      </ul>
                    </details>
                    <details className={styles.desplegable}>
                      <summary className={styles.resumenDesplegable}>Variaciones de monto</summary>
                      <ul className={styles.lista}>
                        {comparacion.variacionesMonto.map((variacion, indice) => (
                          <li key={`monto-${variacion.categoria}-${variacion.clave}-${indice}`} className={styles.renglon}>
                            <span>{etiquetaCategoria(variacion.categoria)} · {tituloTitular(variacion.titular)}</span>
                            <span className={styles.renglonValor}>
                              {totalTexto(variacion.anterior)} → {totalTexto(variacion.actual)}
                              {variacion.diferencia !== null
                                ? ` (${variacion.diferencia > 0 ? "+" : ""}${formatCLP(variacion.diferencia)})`
                                : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </>
                )}
              </>
            )}
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="resumen-title">
        <h4 id="resumen-title" className={styles.sectionTitle}>Resumen patrimonial</h4>
        <p className={styles.nota}>
          Montos publicados y distribuciones calculadas sobre campos identificados. Ningún monto ausente se cuenta como cero.
        </p>
        <div className={styles.resumenGraficos}>
        {segmentosAvaluos.length > 0 && metricaVehiculos && (
          <Barra
            titulo="Avalúos fiscales identificados"
            total={metricaVehiculos.base}
            segmentos={segmentosAvaluos}
            nota="Sólo avalúos fiscales de inmuebles y vehículos; se excluyen valores declarados y tasaciones."
          />
        )}
        {segmentosDeudas.length > 0 && resumen.sumaPasivosGlobales !== null && (
          <Barra
            titulo="Pasivo global declarado"
            total={formatCLP(resumen.sumaPasivosGlobales)}
            segmentos={segmentosDeudas}
            nota="El pasivo global es un campo declarado; el desglose no se usa para derivarlo."
          />
        )}
        {segmentosAvaluos.length === 0 && segmentosDeudas.length === 0 && (
          <p className={styles.nota}>No hay datos suficientes para mostrar distribuciones.</p>
        )}
        </div>
        {resumen.montosNoInformados > 0 && (
          <p role="status" className={styles.nota}>
            {resumen.montosNoInformados} {resumen.montosNoInformados === 1 ? "monto no informado" : "montos no informados"} por la fuente;
            no se cuentan como cero.
          </p>
        )}
        {resumen.camposReservados > 0 && (
          <p className={styles.nota}>
            {resumen.camposReservados} {resumen.camposReservados === 1 ? "campo figura" : "campos figuran"} como Reservado en la fuente;
            su contenido no se publica ni se estima.
          </p>
        )}
      </section>

      <section className={styles.section} aria-labelledby="bienes-title">
        <h4 id="bienes-title" className={styles.sectionTitle}>Bienes declarados</h4>
        <p className={styles.nota}>Se muestran primero las categorías con registros publicados.</p>
        {bienesVisibles.length === 0 ? (
          <p className={styles.nota}>{ESTADOS.sin_informacion_declarada}</p>
        ) : (
          bienesVisibles.map((categoria) => (
            <div key={categoria.clave} className={styles.categoria}>
              <h5 className={styles.categoriaTitulo}>
                {`${categoria.etiqueta} — ${conteoTexto(categoria.registros.length)}`}
              </h5>
              <div className={styles.filaCabecera} aria-hidden="true">
                <span>Bien o interés</span>
                <span>Región / comuna</span>
                <span>Monto publicado</span>
                <span>Participación</span>
                <span>Detalle</span>
              </div>
              <ul className={styles.filas}>
                {categoria.registros.map((item) => (
                  <FilaBien key={`${categoria.clave}-${item.clave}`} item={item} categoria={categoria.etiqueta} />
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <section className={styles.section} aria-labelledby="pasivos-title">
        <h4 id="pasivos-title" className={styles.sectionTitle}>Pasivos y obligaciones</h4>
        <div className={styles.pares}>
          <div className={styles.dato}>
            <span className={styles.datoEtiqueta}>Pasivo global declarado</span>
            <strong className={styles.datoValor}>
              {totalTexto(resumen.sumaPasivosGlobales, declaracion.pasivos.montoGlobal?.estado)}
            </strong>
          </div>
          <div className={styles.dato}>
            <span className={styles.datoEtiqueta}>Obligaciones individualizadas</span>
            <strong className={styles.datoValor}>{conteoTexto(conteos.deudas)}</strong>
            <span className={styles.datoDetalle}>
              {conteos.deudas > 0 ? `Suma declarada: ${formatCLP(sumaDeudas)}` : ESTADOS.sin_informacion_declarada}
            </span>
          </div>
        </div>
        <p className={styles.nota}>
          El pasivo global es un campo de la fuente; la suma de deudas es informativa y no se usa para derivarlo.
        </p>

        {resumen.obligacionesPorTipo.length > 0 && (
          <>
            <h5 className={styles.subtitulo}>Desglose por tipo de deuda</h5>
            <ul className={styles.lista}>
              {resumen.obligacionesPorTipo.map((obligacion) => (
                <li key={obligacion.tipo} className={styles.renglon}>
                  <span>{normalizarTexto(obligacion.tipo)}</span>
                  <span className={styles.renglonValor}>
                    {conteoTexto(obligacion.cantidad)} · {totalTexto(obligacion.montoTotal)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        <h5 className={styles.subtitulo}>Deudas declaradas</h5>
        {declaracion.pasivos.deudas.length === 0 ? (
          <p className={styles.nota}>{ESTADOS.sin_informacion_declarada}</p>
        ) : (
          <ul className={styles.filas}>
            {declaracion.pasivos.deudas.map((deuda) => (
              <li key={deuda.clave} className={styles.fila}>
                <div className={styles.filaPrincipal}>
                  <span className={styles.filaCelda} data-etiqueta="Tipo">{textoCampo(deuda.tipo)}</span>
                  <span className={styles.filaCelda} data-etiqueta="Acreedor">{textoCampo(deuda.acreedor)}</span>
                  <span className={styles.filaCelda} data-etiqueta="Monto adeudado">{textoValor(deuda.monto)}</span>
                  <span className={styles.filaCelda} data-etiqueta="Titular">{tituloTitular(deuda.titular)}</span>
                  <Detalle><CamposItem item={deuda} /></Detalle>
                </div>
              </li>
            ))}
          </ul>
        )}

        {declaracion.pasivos.deudasPensionAlimentos.length > 0 && (
          <>
            <h5 className={styles.subtitulo}>Deudas por pensión de alimentos</h5>
            <ul className={styles.filas}>
              {declaracion.pasivos.deudasPensionAlimentos.map((deuda) => (
                <li key={deuda.clave} className={styles.fila}>
                  <div className={styles.filaPrincipal}>
                    <span className={styles.filaCelda} data-etiqueta="Monto total">{textoValor(deuda.montoTotal)}</span>
                    <span className={styles.filaCelda} data-etiqueta="Titular">{tituloTitular(deuda.titular)}</span>
                    <Detalle><CamposItem item={deuda} /></Detalle>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={styles.section} aria-labelledby="actividades-title">
        <h4 id="actividades-title" className={styles.sectionTitle}>Actividades e intereses</h4>
        {interesesVisibles.length > 0 && (
          <>
            <h5 className={styles.subtitulo}>Intereses declarados</h5>
            <ul className={styles.lista}>
              {interesesVisibles.map((categoria) => (
                <li key={categoria.clave} className={styles.renglon}>
                  <span>{categoria.etiqueta}</span>
                  <span className={styles.renglonValor}>{conteoTexto(conteos[categoria.clave])}</span>
                </li>
              ))}
            </ul>
          </>
        )}
        <h5 className={styles.subtitulo}>Actividades por titular</h5>
        {gruposActividades.map((grupo) => (
            <div key={grupo.titular} className={styles.grupo}>
              <h6 className={styles.grupoTitulo}>{tituloTitular(grupo.titular)}</h6>
              {grupo.items.length === 0 ? (
                <p className={styles.nota}>{ESTADOS.sin_informacion_declarada}</p>
              ) : (
              <ul className={styles.filas}>
                {grupo.items.map((actividad) => {
                  const detalle = [
                    textoCampo(actividad.tipo),
                    textoCampo(actividad.rubro),
                    textoCampo(actividad.entidad),
                  ].filter(sinEstado).join(" · ");
                  return (
                    <li key={actividad.clave} className={styles.fila}>
                      <div className={styles.filaPrincipal}>
                        <span className={styles.filaCelda} data-etiqueta="Actividad">{detalle}</span>
                        <span className={styles.filaCelda} data-etiqueta="Desde">
                          {fechaChilena(actividad.fechaInicio.valor)}
                        </span>
                        <span className={styles.filaCelda} data-etiqueta="Condición remunerada">
                          {textoCampo(actividad.clasificacion)}
                        </span>
                        <span className={styles.filaCelda} data-etiqueta="Titular">{tituloTitular(actividad.titular)}</span>
                        <Detalle><CamposItem item={actividad} /></Detalle>
                      </div>
                    </li>
                  );
                })}
              </ul>
              )}
            </div>
        ))}
      </section>

      <section className={styles.section} aria-labelledby="antecedentes-title">
        <h4 id="antecedentes-title" className={styles.sectionTitle}>Otros antecedentes declarados</h4>
        {declaracion.otrosAntecedentes.filter((antecedente) => antecedente.descripcion !== null).length === 0 ? (
          <p className={styles.nota}>
            {ESTADOS[declaracion.otrosAntecedentes[0]?.estado ?? "sin_informacion_declarada"]}
          </p>
        ) : (
          <ul className={styles.lista}>
            {declaracion.otrosAntecedentes
              .filter((antecedente) => antecedente.descripcion !== null)
              .map((antecedente, indice) => (
                <li key={`antecedente-${indice}`} className={styles.antecedente}>
                  <span className={styles.datoEtiqueta}>
                    Texto declarado por la persona — no verificado por El Cambiómetro
                  </span>
                  <p className={styles.antecedenteTexto}>{antecedente.descripcion}</p>
                  <span className={styles.nota}>
                    {antecedente.estado ? `Estado de la fuente: ${ESTADOS[antecedente.estado]}` : "Estado de la fuente: declarado"}
                    {antecedente.requiereRevision ? " · Requiere revisión: el texto conserva marcas de reserva" : ""}
                  </span>
                </li>
              ))}
          </ul>
        )}
      </section>

      <section className={styles.section} aria-labelledby="vacias-title">
        <h4 id="vacias-title" className={styles.sectionTitle}>Categorías sin información</h4>
        <details className={styles.desplegable}>
          <summary className={styles.resumenDesplegable}>
            {`Categorías sin información declarada (${categoriasVacias.length})`}
          </summary>
          <ul className={styles.lista}>
            {categoriasVacias.map((categoria) => (
              <li key={categoria} className={styles.renglon}>
                <span>{etiquetaCategoria(categoria)}</span>
                <span className={styles.nota}>{ESTADOS.sin_informacion_declarada}</span>
              </li>
            ))}
          </ul>
          <p className={styles.nota}>Estados que la fuente puede publicar:</p>
          <ul className={styles.estados}>
            {Object.entries(ESTADOS).map(([clave, etiqueta]) => (
              <li key={clave} className={styles.estado}>{etiqueta}</li>
            ))}
          </ul>
          <p className={styles.nota}>Ninguno se interpreta como cero.</p>
        </details>
      </section>

      <section className={styles.section} aria-labelledby="lectura-title">
        <span className={styles.eyebrow}>Texto editorial · derivado de campos públicos</span>
        <h4 id="lectura-title" className={styles.sectionTitle}>Lectura de El Cambiómetro</h4>
        <p className={styles.nota}>{lectura.advertencia}</p>
        {lectura.parrafos.map((parrafo) => (
          <article key={parrafo.titulo} className={styles.parrafo}>
            <h5 className={styles.parrafoTitulo}>{parrafo.titulo}</h5>
            <p className={styles.texto}>{destacarCifras(parrafo.texto)}</p>
          </article>
        ))}
        {metricas.length > 0 && (
          <details className={styles.desplegable}>
            <summary className={styles.resumenDesplegable}>Ver cómo se calculó</summary>
            <ul className={styles.lista}>
              {metricas.map((metrica) => (
                <li key={metrica.etiqueta} className={styles.metodo}>
                  <span className={styles.metodoEtiqueta}>{normalizarTexto(metrica.etiqueta)}</span>
                  <p className={styles.nota}>{metrica.formula}</p>
                  <p className={styles.nota}>Registros: {metrica.registros.join(" · ")}</p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <p className={styles.sourceNote}>
        Fuente oficial de esta declaración:{" "}
        <a href={urlOficial} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Ver declaración en el portal oficial ↗
        </a>
      </p>
    </section>
  );
}
