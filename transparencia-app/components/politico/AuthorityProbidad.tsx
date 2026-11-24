"use client";

import { useId, useMemo, useState } from "react";
import SourceLink from "@/components/data/SourceLink";
import { formatCLP } from "@/lib/format";
import {
  compararDeclaraciones,
  declaracionesParaPolitico,
  resumenDeclaracion,
  type CampoDeclarado,
  type ConteosCategoria,
  type DeclaracionProbidad,
  type EstadoCampo,
} from "@/lib/ficha-probidad";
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
  actividades: "Actividades",
  pasivosGlobales: "Pasivos globales",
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
    return new Intl.NumberFormat("es-CL").format(campo.valor);
  }
  return campo?.estado ? ESTADOS[campo.estado] : "Sin información declarada";
}

function totalTexto(total: number | null, estado?: EstadoCampo | null): string {
  if (typeof total === "number" && Number.isFinite(total)) return formatCLP(total);
  return estado ? ESTADOS[estado] : "No informado por la fuente";
}

function conteoTexto(cantidad: number): string {
  return cantidad === 0 ? "Sin registros declarados" : `${cantidad} ${cantidad === 1 ? "registro" : "registros"}`;
}

function etiquetaCategoria(categoria: string): string {
  return CATEGORIAS_COMPARACION[categoria] ?? normalizarTexto(categoria);
}

function avaluosInmuebles(registro: DeclaracionProbidad, titular: "declarante" | "conyuge"): number | null {
  const valores = [...registro.activos.bienesInmueblesChile, ...registro.activos.bienesInmueblesExtranjero]
    .filter((inmueble) => inmueble.titular === titular)
    .map((inmueble) => inmueble.avaluoFiscal)
    .filter((monto) => monto?.tipoMonto === "avaluo_fiscal" && typeof monto.valor === "number" && Number.isFinite(monto.valor))
    .map((monto) => monto.valor as number);
  return valores.length ? valores.reduce((total, valor) => total + valor, 0) : null;
}

function avaluosVehiculos(registro: DeclaracionProbidad, titular: "declarante" | "conyuge"): number | null {
  const valores = registro.activos.vehiculosMotorizados
    .filter((vehiculo) => vehiculo.titular === titular)
    .map((vehiculo) => vehiculo.avaluoFiscal)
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
        <SourceLink href={urlBusquedaOficial(nombreCompleto)} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Buscar en el portal oficial de InfoProbidad ↗
        </SourceLink>
      </section>
    );
  }

  const { conteos } = resumen;
  const actividadesPorTitular = {
    declarante: declaracion.actividades.filter((actividad) => actividad.titular === "declarante"),
    conyuge: declaracion.actividades.filter((actividad) => actividad.titular === "conyuge"),
  };
  const urlOficial = declaracion.urlOficial || urlBusquedaOficial(nombreCompleto);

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
        <SourceLink href={urlOficial} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Fuente oficial: InfoProbidad ↗
        </SourceLink>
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
        <section className={styles.section} aria-labelledby="patrimonio-title">
          <h4 id="patrimonio-title" className={styles.sectionTitle}>Patrimonio declarado</h4>
          <ul className={styles.indicators}>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Inmuebles declarados</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.inmuebles)}</strong>
              <span className={styles.indicatorDetail}>
                Chile: {conteos.inmueblesChile} · extranjero: {conteos.inmueblesExtranjero}
              </span>
            </li>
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
                Inmuebles y vehículos. Declarante: {totalTexto(resumen.porTitular.declarante.sumaAvaluosFiscal)} ·
                Cónyuge: {totalTexto(resumen.porTitular.conyuge.sumaAvaluosFiscal)}
              </span>
            </li>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Vehículos declarados</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.vehiculos)}</strong>
              <span className={styles.indicatorDetail}>
                Avalúo fiscal declarante: {totalTexto(avaluosVehiculos(declaracion, "declarante"))} ·
                cónyuge: {totalTexto(avaluosVehiculos(declaracion, "conyuge"))}
              </span>
            </li>
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Participaciones en sociedades</span>
              <strong className={styles.indicatorValue}>{conteoTexto(conteos.sociedades)}</strong>
              <span className={styles.indicatorDetail}>
                Chile: {conteos.sociedadesChile} · extranjero: {conteos.sociedadesExtranjero}
              </span>
            </li>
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
          <h5 className={styles.subTitle}>Obligaciones por tipo</h5>
          {resumen.obligacionesPorTipo.length === 0 ? (
            <p className={styles.fine}>Sin información declarada de obligaciones.</p>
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

        <section className={styles.section} aria-labelledby="intereses-title">
          <h4 id="intereses-title" className={styles.sectionTitle}>Intereses declarados</h4>
          <ul className={styles.list}>
            {CATEGORIAS_INTERES.map((categoria) => {
              const cantidad = conteos[categoria.clave];
              return (
                <li key={categoria.clave} className={styles.row}>
                  <span>{categoria.etiqueta}</span>
                  <span className={styles.rowValue}>{conteoTexto(cantidad)}</span>
                </li>
              );
            })}
          </ul>

          <h5 className={styles.subTitle}>Actividades declaradas, por titular</h5>
          {(["declarante", "conyuge"] as const).map((titular) => (
            <div key={titular} className={styles.activityGroup}>
              <h6 className={styles.activityTitle}>
                {titular === "declarante" ? "Declarante" : "Cónyuge"}
              </h6>
              {actividadesPorTitular[titular].length === 0 ? (
                <p className={styles.fine}>Sin información declarada.</p>
              ) : (
                <ul className={styles.list}>
                  {actividadesPorTitular[titular].map((actividad) => (
                    <li key={actividad.clave} className={styles.activity}>
                      <span className={styles.activityHead}>
                        {textoCampo(actividad.tipo)} · condición: {textoCampo(actividad.clasificacion)}
                      </span>
                      <span className={styles.fine}>
                        Rubro: {textoCampo(actividad.rubro)} · entidad: {textoCampo(actividad.entidad)}
                      </span>
                      <span className={styles.fine}>
                        Fechas: {textoCampo(actividad.fechaInicio)} → {textoCampo(actividad.fechaTermino)}
                      </span>
                      <span className={styles.fine}>
                        {actividad.fuente === "conyuge"
                          ? "Procedencia: declaración del cónyuge"
                          : actividad.fuente === "a_la_fecha"
                            ? "Procedencia: situación a la fecha"
                            : "Procedencia: últimos 12 meses"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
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
      <p className={styles.note}>
        Nota metodológica: los avalúos fiscales incluyen sólo inmuebles y vehículos declarados como tales; se excluyen valores
        declarados, tasaciones y otros tipos de monto. Las actividades se presentan según su titular, sin cifras conjuntas ni
        nombres de familiares. No se calcula patrimonio neto.
      </p>
    </section>
  );
}
