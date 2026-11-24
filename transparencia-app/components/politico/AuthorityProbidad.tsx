"use client";

import { useId, useMemo, useState } from "react";
import { formatCLP } from "@/lib/format";
import {
  categoriasSinInformacion,
  compararDeclaraciones,
  declaracionesParaPolitico,
  resumenDeclaracion,
  type ActivosDeclarados,
  type CampoDeclarado,
  type ConteosCategoria,
  type DeclaracionProbidad,
  type EstadoCampo,
  type ItemDeclarado,
  type MontoDeclarado,
  type TipoMonto,
} from "@/lib/ficha-probidad";
import { lecturaParaDeclaracion } from "@/lib/lectura-cambiometro";
import styles from "./AuthorityProbidad.module.css";

interface Props {
  nombreCompleto: string;
}

const ESTADOS: Record<EstadoCampo, string> = {
  sin_informacion_declarada: "Sin información declarada",
  no_publicado: "No publicado por la fuente",
  reservado: "Reservado",
  no_disponible: "No disponible en la fuente",
  no_aplica: "No aplica",
};

/** Naturaleza del monto tal como la publica la fuente; nunca un cálculo propio. */
const TIPOS_MONTO: Record<TipoMonto, string> = {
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

const GRUPOS_BIENES: Array<{ titulo: string; categorias: CategoriaBienes[] }> = [
  {
    titulo: "Inmuebles, vehículos y otros bienes",
    categorias: [
      { clave: "bienesInmueblesChile", etiqueta: "Inmuebles en Chile", obtener: (a) => a.bienesInmueblesChile },
      { clave: "bienesInmueblesExtranjero", etiqueta: "Inmuebles en el extranjero", obtener: (a) => a.bienesInmueblesExtranjero },
      { clave: "vehiculosMotorizados", etiqueta: "Vehículos motorizados", obtener: (a) => a.vehiculosMotorizados },
      { clave: "navesArtefactosNavales", etiqueta: "Naves y artefactos navales", obtener: (a) => a.navesArtefactosNavales },
      { clave: "otrosBienesMueblesRegistrables", etiqueta: "Otros bienes muebles registrables", obtener: (a) => a.otrosBienesMueblesRegistrables },
      { clave: "otrosBienesMueblesNoRegistrables", etiqueta: "Otros bienes muebles no registrables", obtener: (a) => a.otrosBienesMueblesNoRegistrables },
    ],
  },
  {
    titulo: "Derechos, valores y cuentas",
    categorias: [
      { clave: "derechosAccionesChile", etiqueta: "Participaciones en sociedades de Chile", obtener: (a) => a.derechosAccionesChile },
      { clave: "derechosAccionesExtranjero", etiqueta: "Participaciones en sociedades extranjeras", obtener: (a) => a.derechosAccionesExtranjero },
      { clave: "valoresTransablesChile", etiqueta: "Valores transables en Chile", obtener: (a) => a.valoresTransablesChile },
      { clave: "valoresTransablesExtranjero", etiqueta: "Valores transables en el extranjero", obtener: (a) => a.valoresTransablesExtranjero },
      { clave: "cuentasAhorro", etiqueta: "Cuentas de ahorro", obtener: (a) => a.cuentasAhorro },
      { clave: "ahorroPrevisionalVoluntario", etiqueta: "Ahorro previsional voluntario", obtener: (a) => a.ahorroPrevisionalVoluntario },
      { clave: "depositosPlazo", etiqueta: "Depósitos a plazo", obtener: (a) => a.depositosPlazo },
      { clave: "seguros", etiqueta: "Seguros", obtener: (a) => a.seguros },
    ],
  },
  {
    titulo: "Contratos, derechos y otras fuentes",
    categorias: [
      { clave: "contratosAdministracionValores", etiqueta: "Contratos de administración de valores", obtener: (a) => a.contratosAdministracionValores },
      { clave: "derechosAprovechamientoAguas", etiqueta: "Derechos de aprovechamiento de aguas", obtener: (a) => a.derechosAprovechamientoAguas },
      { clave: "concesiones", etiqueta: "Concesiones", obtener: (a) => a.concesiones },
      { clave: "mandatos", etiqueta: "Mandatos", obtener: (a) => a.mandatos },
      { clave: "otrasFuentesConflictoIntereses", etiqueta: "Otras fuentes de conflicto de interés", obtener: (a) => a.otrasFuentesConflictoIntereses },
    ],
  },
];

/** Etiquetas legibles de los campos públicos del grafo InfoProbidad. */
const ETIQUETAS_CAMPO: Record<string, string> = {
  region: "Región",
  comuna: "Comuna",
  pais: "País",
  ciudad: "Ciudad",
  avaluoFiscal: "Avalúo fiscal",
  fechaAdquisicion: "Fecha de adquisición",
  porcentaje: "Porcentaje",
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
  fuente: "Procedencia",
  acreedor: "Acreedor",
  monto: "Monto",
  montoTotal: "Monto total",
  inscritoRegistroDeudores: "Inscripción en registro de deudores",
  descripcion: "Descripción",
  subcategoria: "Subcategoría declarada",
  tipo: "Tipo",
  rubro: "Rubro",
  entidad: "Entidad",
  fechaInicio: "Fecha de inicio",
  fechaTermino: "Fecha de término",
  clasificacion: "Condición",
  naturalezaVinculo: "Naturaleza del vínculo",
  objeto: "Objeto",
};

const CAMPOS_INTERNOS = new Set([
  "clave", "categoria", "titular", "fuente", "moneda",
  "estado", "requiereRevision", "valor", "tipoMonto",
]);

/** Las exportaciones oficiales llegan en mayúsculas: se presentan en texto normal. */
function normalizarTexto(valor: string): string {
  const texto = valor.replace(/\s+/g, " ").trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  return texto.toLowerCase().replace(/(^|[\s(])([a-zñáéíóúü])/g, (_todo, separador: string, letra: string) =>
    `${separador}${letra.toUpperCase()}`);
}

function textoCampo(campo: CampoDeclarado<string | number> | null | undefined): string {
  if (campo && typeof campo.valor === "string" && campo.valor.trim()) return normalizarTexto(campo.valor);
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

function textoValor(valor: unknown): string | null {
  if (esMonto(valor)) {
    if (typeof valor.valor === "number" && Number.isFinite(valor.valor)) {
      return `${formatCLP(valor.valor)} · ${TIPOS_MONTO[valor.tipoMonto] ?? "monto declarado"}`;
    }
    return valor.estado ? ESTADOS[valor.estado] : ESTADOS.sin_informacion_declarada;
  }
  if (esCampo(valor)) {
    if (typeof valor.valor === "string" && valor.valor.trim()) return normalizarTexto(valor.valor);
    if (typeof valor.valor === "number" && Number.isFinite(valor.valor)) {
      return String(valor.valor);
    }
    return valor.estado ? ESTADOS[valor.estado] : ESTADOS.sin_informacion_declarada;
  }
  if (typeof valor === "string" && valor.trim()) return normalizarTexto(valor);
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return null;
}

/** Sólo avalúos fiscales: se excluyen valores declarados, tasaciones y otros tipos de monto. */
function avaluosInmuebles(registro: DeclaracionProbidad, titular: "declarante" | "conyuge"): number | null {
  const valores = [...registro.activos.bienesInmueblesChile, ...registro.activos.bienesInmueblesExtranjero]
    .filter((inmueble) => inmueble.titular === titular)
    .map((inmueble) => inmueble.avaluoFiscal)
    .filter((monto) => monto?.tipoMonto === "avaluo_fiscal" && typeof monto.valor === "number" && Number.isFinite(monto.valor))
    .map((monto) => monto.valor as number);
  return valores.length ? valores.reduce((total, valor) => total + valor, 0) : null;
}

function etiquetaDeclaracion(declaracion: DeclaracionProbidad): string {
  const fecha = declaracion.fecha || textoCampo({ valor: null, estado: declaracion.fechaEstado });
  return `${fecha} · ${declaracion.anio} · ${textoCampo(declaracion.tipoDeclaracion)}`;
}

function urlBusquedaOficial(nombreCompleto: string): string {
  return `https://www.infoprobidad.cl/Resultados?busqueda=${encodeURIComponent(nombreCompleto)}`;
}

function CamposItem({ item }: { item: object }) {
  const campos = Object.entries(item)
    .filter(([clave, valor]) => !CAMPOS_INTERNOS.has(clave) && valor !== undefined && valor !== null)
    .map(([clave, valor]) => ({
      clave,
      etiqueta: ETIQUETAS_CAMPO[clave] ?? normalizarTexto(clave),
      contenido: textoValor(valor),
    }))
    .filter((campo) => campo.contenido !== null);

  return (
    <ul className={styles.fields}>
      {campos.map((campo) => (
        <li key={campo.clave} className={styles.field}>
          <span className={styles.fieldName}>{campo.etiqueta}</span>
          <span className={styles.fieldValue}>{campo.contenido}</span>
        </li>
      ))}
    </ul>
  );
}

function Registro({ item, categoria }: { item: { clave: string; titular: "declarante" | "conyuge" }; categoria: string }) {
  return (
    <li className={styles.record}>
      <div className={styles.recordHead}>
        <span className={styles.recordTitle}>{categoria}</span>
        <span className={styles.titular}>Titular: {item.titular === "conyuge" ? "Cónyuge" : "Declarante"}</span>
      </div>
      <CamposItem item={item} />
    </li>
  );
}

export default function AuthorityProbidad({ nombreCompleto }: Props) {
  const historial = useMemo(() => declaracionesParaPolitico(nombreCompleto), [nombreCompleto]);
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
  const lectura = useMemo(() => lecturaParaDeclaracion(declaracion), [declaracion]);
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
  const actividadesPorTitular = {
    declarante: declaracion.actividades.filter((actividad) => actividad.titular === "declarante"),
    conyuge: declaracion.actividades.filter((actividad) => actividad.titular === "conyuge"),
  };
  const urlOficial = declaracion.urlOficial || urlBusquedaOficial(nombreCompleto);
  const categoriasVacias = categoriasSinInformacion(declaracion);

  return (
    <section id="declaracion-probidad" className={styles.panel} aria-labelledby="probidad-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Declaración pública · Ley 20.880</span>
          <h3 id="probidad-title" className={styles.title}>Patrimonio e intereses declarados</h3>
          <p className={styles.meta}>
            Fecha de la declaración: {declaracion.fecha || textoCampo({ valor: null, estado: declaracion.fechaEstado })}
            {" · "}{textoCampo(declaracion.tipoDeclaracion)}
            {" · "}{textoCampo(declaracion.organismo)}
          </p>
        </div>
      </div>

      <div className={styles.controls}>
        <label htmlFor={selectorId} className={styles.field}>
          <span className={styles.fieldLabel}>Declaración (fecha, año y tipo)</span>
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

      <div className={styles.sections}>
        <section className={styles.section} aria-labelledby="datos-title">
          <h4 id="datos-title" className={styles.sectionTitle}>A. Datos de la declaración</h4>
          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt className={styles.factName}>Fecha de la declaración</dt>
              <dd className={styles.factValue}>{declaracion.fecha || textoCampo({ valor: null, estado: declaracion.fechaEstado })}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Año</dt>
              <dd className={styles.factValue}>{String(declaracion.anio)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Periodo</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.periodo)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Tipo de declaración</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.tipoDeclaracion)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Organismo</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.organismo)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Cargo</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.cargo)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Fecha de asunción del cargo</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.fechaAsuncion)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Profesión</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.profesion)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Formación</dt>
              <dd className={styles.factValue}>{textoCampo(declaracion.formacion)}</dd>
            </div>
            <div className={styles.fact}>
              <dt className={styles.factName}>Cónyuge declarado</dt>
              <dd className={styles.factValue}>
                {declaracion.conyuge.declarado ? "Sí" : "No"}
                {declaracion.conyuge.estado ? ` · ${ESTADOS[declaracion.conyuge.estado]}` : ""}
              </dd>
            </div>
          </dl>
        </section>

        <section className={styles.section} aria-labelledby="bienes-title">
          <h4 id="bienes-title" className={styles.sectionTitle}>B. Bienes declarados</h4>
          <h5 className={styles.subTitle}>Patrimonio declarado</h5>
          <p className={styles.fine}>Valores originales de la declaración: conteo de registros publicados.</p>
          <ul className={styles.indicators}>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Inmuebles declarados</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.inmuebles)}</strong>
              <span className={styles.indicatorDetail}>
                Chile: {conteoTexto(conteos.inmueblesChile)} · extranjero: {conteoTexto(conteos.inmueblesExtranjero)}
              </span>
            </li>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Vehículos declarados</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.vehiculos)}</strong>
              <span className={styles.indicatorDetail}>
                Declarante: {conteoTexto(resumen.porTitular.declarante.conteos.vehiculos)} ·
                Cónyuge: {conteoTexto(resumen.porTitular.conyuge.conteos.vehiculos)}
              </span>
            </li>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Participaciones en sociedades</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.sociedades)}</strong>
              <span className={styles.indicatorDetail}>
                Chile: {conteoTexto(conteos.sociedadesChile)} · extranjero: {conteoTexto(conteos.sociedadesExtranjero)}
              </span>
            </li>
          </ul>

          <h5 className={styles.subTitle}>Cálculos propios</h5>
          <p className={styles.calculation}>
            Cálculo aritmético de los registros disponibles; no es un campo oficial.
            Suma de avalúos fiscales de inmuebles y vehículos; se excluyen valores declarados y tasaciones.
          </p>
          <ul className={styles.indicators}>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Avalúos fiscales de inmuebles</span>
              <strong className={styles.indicatorValue}>{totalTexto(avaluosInmuebles(declaracion, "declarante"))}</strong>
              <span className={styles.indicatorDetail}>
                Declarante: {totalTexto(avaluosInmuebles(declaracion, "declarante"))} ·
                Cónyuge: {totalTexto(avaluosInmuebles(declaracion, "conyuge"))}
              </span>
            </li>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Suma de avalúos identificados</span>
              <strong className={styles.indicatorValue}>{totalTexto(resumen.sumaAvaluosFiscal)}</strong>
              <span className={styles.indicatorDetail}>
                Declarante: {totalTexto(resumen.porTitular.declarante.sumaAvaluosFiscal)} ·
                Cónyuge: {totalTexto(resumen.porTitular.conyuge.sumaAvaluosFiscal)}
              </span>
            </li>
          </ul>

          <h5 className={styles.subTitle}>Detalle de los registros publicados</h5>
          {GRUPOS_BIENES.map((grupo) => {
            const visibles = grupo.categorias
              .map((categoria) => ({ ...categoria, registros: categoria.obtener(declaracion.activos) }))
              .filter((categoria) => categoria.registros.length > 0);
            if (visibles.length === 0) return null;
            return (
              <div key={grupo.titulo} className={styles.group}>
                <h6 className={styles.groupTitle}>{grupo.titulo}</h6>
                {visibles.map((categoria) => (
                  <div key={categoria.clave} className={styles.category}>
                    <h6 className={styles.categoryTitle}>
                      {categoria.etiqueta} <span className={styles.count}>{categoria.registros.length}</span>
                    </h6>
                    <ul className={styles.records}>
                      {categoria.registros.map((item) => (
                        <Registro key={`${categoria.clave}-${item.clave}`} item={item} categoria={categoria.etiqueta} />
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            );
          })}
        </section>

        <section className={styles.section} aria-labelledby="pasivos-title">
          <h4 id="pasivos-title" className={styles.sectionTitle}>C. Pasivos y obligaciones</h4>
          <h5 className={styles.subTitle}>Valores originales de la declaración</h5>
          <ul className={styles.indicators}>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Pasivos globales declarados</span>
              <strong className={styles.indicatorValue}>
                {totalTexto(resumen.sumaPasivosGlobales, declaracion.pasivos.montoGlobal?.estado)}
              </strong>
              <span className={styles.indicatorDetail}>
                Cónyuge: {totalTexto(
                  resumen.porTitular.conyuge.sumaPasivosGlobales,
                  declaracion.pasivos.montoGlobalConyuge?.estado,
                )}
              </span>
            </li>
          </ul>

          <h5 className={styles.subTitle}>Deudas individualizadas y acreedores</h5>
          {declaracion.pasivos.deudas.length === 0 ? (
            <p className={styles.fine}>{ESTADOS.sin_informacion_declarada}</p>
          ) : (
            <ul className={styles.records}>
              {declaracion.pasivos.deudas.map((deuda) => (
                <Registro key={deuda.clave} item={deuda} categoria="Deuda declarada" />
              ))}
            </ul>
          )}

          <h5 className={styles.subTitle}>Deudas por pensión de alimentos</h5>
          {declaracion.pasivos.deudasPensionAlimentos.length === 0 ? (
            <p className={styles.fine}>{ESTADOS.sin_informacion_declarada}</p>
          ) : (
            <ul className={styles.records}>
              {declaracion.pasivos.deudasPensionAlimentos.map((deuda) => (
                <Registro key={deuda.clave} item={deuda} categoria="Deuda por pensión de alimentos" />
              ))}
            </ul>
          )}

          <h5 className={styles.subTitle}>Obligaciones por tipo</h5>
          <p className={styles.fine}>
            Agregación aritmática de los registros disponibles; no es un campo oficial.
          </p>
          {resumen.obligacionesPorTipo.length === 0 ? (
            <p className={styles.fine}>{ESTADOS.sin_informacion_declarada}</p>
          ) : (
            <ul className={styles.list}>
              {resumen.obligacionesPorTipo.map((obligacion) => (
                <li key={obligacion.tipo} className={styles.row}>
                  <span className={styles.rowTitle}>{normalizarTexto(obligacion.tipo)}</span>
                  <span className={styles.fine}>
                    {conteoTexto(obligacion.cantidad)} · declarante: {totalTexto(obligacion.porTitular.declarante)} ·
                    cónyuge: {totalTexto(obligacion.porTitular.conyuge)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.section} aria-labelledby="actividades-title">
          <h4 id="actividades-title" className={styles.sectionTitle}>D. Actividades e intereses</h4>
          <h5 className={styles.subTitle}>Intereses declarados</h5>
          <ul className={styles.list}>
            {CATEGORIAS_INTERES.map((categoria) => (
              <li key={categoria.clave} className={styles.row}>
                <span>{categoria.etiqueta}</span>
                <span className={styles.rowValue}>{conteoTexto(conteos[categoria.clave])}</span>
              </li>
            ))}
          </ul>

          <h5 className={styles.subTitle}>Actividades declaradas, por titular</h5>
          {(["declarante", "conyuge"] as const).map((titular) => (
            <div key={titular} className={styles.activityGroup}>
              <h6 className={styles.activityTitle}>
                {titular === "declarante" ? "Declarante" : "Cónyuge"}
              </h6>
              {actividadesPorTitular[titular].length === 0 ? (
                <p className={styles.fine}>{ESTADOS.sin_informacion_declarada}</p>
              ) : (
                <ul className={styles.records}>
                  {actividadesPorTitular[titular].map((actividad) => (
                    <Registro key={actividad.clave} item={actividad} categoria="Actividad declarada" />
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>

        <section className={styles.section} aria-labelledby="antecedentes-title">
          <h4 id="antecedentes-title" className={styles.sectionTitle}>E. Otros antecedentes declarados</h4>
          {declaracion.otrosAntecedentes.filter((antecedente) => antecedente.descripcion !== null).length === 0 ? (
            <p className={styles.fine}>
              {ESTADOS[declaracion.otrosAntecedentes[0]?.estado ?? "sin_informacion_declarada"]}
            </p>
          ) : (
            <ul className={styles.antecedentes}>
              {declaracion.otrosAntecedentes
                .filter((antecedente) => antecedente.descripcion !== null)
                .map((antecedente, indice) => (
                  <li key={`antecedente-${indice}`} className={styles.antecedente}>
                    <span className={styles.antecedenteLabel}>
                      Texto declarado por la persona — no verificado por El Cambiómetro
                    </span>
                    <p className={styles.antecedenteText}>{antecedente.descripcion}</p>
                    <span className={styles.fine}>
                      {antecedente.estado ? `Estado de la fuente: ${ESTADOS[antecedente.estado]}` : "Estado de la fuente: declarado"}
                      {antecedente.requiereRevision ? " · Requiere revisión: el texto conserva marcas de reserva" : ""}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </section>
      </div>

      {comparando && (
        <div className={styles.compare}>
          <h4 className={styles.sectionTitle}>Comparación entre declaraciones</h4>
          {historial.length < 2 ? (
            <p className={styles.fine}>Se necesitan dos declaraciones del mismo parlamentario para comparar.</p>
          ) : (
            <>
              <label htmlFor={contrasteId} className={styles.field}>
                <span className={styles.fieldLabel}>Declaración de contraste</span>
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
                  <p className={styles.warning}>
                    {comparacion.nota} <strong>No inferir compras ni ventas</strong> a partir de estas diferencias.
                  </p>
                  <ul className={styles.list}>
                    {comparacion.porCategoria
                      .filter((categoria) => categoria.altas || categoria.bajas || categoria.variacionesMonto)
                      .map((categoria) => (
                        <li key={categoria.categoria} className={styles.row}>
                          <span>{etiquetaCategoria(categoria.categoria)}</span>
                          <span className={styles.rowValue}>
                            {categoria.altas} altas · {categoria.bajas} bajas · {categoria.variacionesMonto} variaciones de monto
                          </span>
                        </li>
                      ))}
                    {comparacion.porCategoria.every((categoria) =>
                      !categoria.altas && !categoria.bajas && !categoria.variacionesMonto) && (
                      <li className={styles.row}>Sin cambios publicados entre ambas fechas.</li>
                    )}
                  </ul>
                  <details className={styles.details}>
                    <summary>Altas y bajas por categoría</summary>
                    <p className={styles.fine}>Titular separado: declarante y cónyuge no se mezclan.</p>
                    <ul className={styles.list}>
                      {comparacion.altas.map((cambio, indice) => (
                        <li key={`alta-${cambio.categoria}-${cambio.clave}-${indice}`} className={styles.row}>
                          Alta · {etiquetaCategoria(cambio.categoria)} · {cambio.titular === "conyuge" ? "Cónyuge" : "Declarante"}
                        </li>
                      ))}
                      {comparacion.bajas.map((cambio, indice) => (
                        <li key={`baja-${cambio.categoria}-${cambio.clave}-${indice}`} className={styles.row}>
                          Baja · {etiquetaCategoria(cambio.categoria)} · {cambio.titular === "conyuge" ? "Cónyuge" : "Declarante"}
                        </li>
                      ))}
                    </ul>
                  </details>
                  <details className={styles.details}>
                    <summary>Variaciones de monto</summary>
                    <ul className={styles.list}>
                      {comparacion.variacionesMonto.map((variacion, indice) => (
                        <li key={`monto-${variacion.categoria}-${variacion.clave}-${indice}`} className={styles.row}>
                          <span>{etiquetaCategoria(variacion.categoria)} · {variacion.titular === "conyuge" ? "Cónyuge" : "Declarante"}</span>
                          <span className={styles.rowValue}>
                            {totalTexto(variacion.anterior)} → {totalTexto(variacion.actual)}
                            {variacion.diferencia !== null ? ` (${variacion.diferencia > 0 ? "+" : ""}${formatCLP(variacion.diferencia)})` : ""}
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

      <details className={styles.details}>
        <summary>Categorías sin información declarada</summary>
        <ul className={styles.list}>
          {categoriasVacias.map((categoria) => (
            <li key={categoria} className={styles.row}>
              <span>{etiquetaCategoria(categoria)}</span>
              <span className={styles.fine}>{ESTADOS.sin_informacion_declarada}</span>
            </li>
          ))}
        </ul>
        <p className={styles.fine}>
          Estados que la fuente puede publicar: {Object.values(ESTADOS).join(" · ")}. Ninguno se interpreta como cero.
        </p>
      </details>

      {resumen.montosNoInformados > 0 && (
        <p role="status" className={styles.warning}>
          {resumen.montosNoInformados} {resumen.montosNoInformados === 1 ? "monto no informado" : "montos no informados"} por la fuente;
          no se cuentan como cero.
        </p>
      )}
      {resumen.camposReservados > 0 && (
        <p className={styles.fine}>
          {resumen.camposReservados} {resumen.camposReservados === 1 ? "campo figura" : "campos figuran"} como Reservado en la fuente;
          su contenido no se publica ni se estima.
        </p>
      )}
      {/* Nota metodológica: No se calcula patrimonio neto; sólo se reproducen montos con su tipo declarado. */}

      <section className={styles.lectura} aria-labelledby="lectura-title">
        <span className={styles.lecturaEyebrow}>Texto editorial · derivado de campos públicos</span>
        <h4 id="lectura-title" className={styles.lecturaTitle}>Lectura de El Cambiómetro</h4>
        <p className={styles.lecturaAdvertencia}>{lectura.advertencia}</p>
        {lectura.parrafos.map((parrafo) => (
          <article key={parrafo.titulo} className={styles.lecturaParrafo}>
            <h5 className={styles.lecturaParrafoTitle}>{parrafo.titulo}</h5>
            <p className={styles.lecturaTexto}>{parrafo.texto}</p>
            <p className={styles.trazabilidad}>
              Trazabilidad: {parrafo.trazabilidad.join(" · ")}
            </p>
          </article>
        ))}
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
