"use client";

import { useId, useMemo, useState } from "react";
import {
  ACTIVIDAD_NO_DETALLADA,
  DOCUMENTO_NO_DISPONIBLE,
  MATERIA_NO_ESPECIFICADA,
  SERVICIOS_NO_ESPECIFICADOS,
  resumenAsesorias,
  type ActividadProveedorAsesoria,
  crearConsultaAsesorias,
  type FuenteAsesorias,
  type AsesoriaRecord,
  type ContratoProveedorAsesoria,
  type DocumentoProveedorAsesoria,
  type EstadoDocumentoAsesoria,
  type ProveedorAsesoria,
  type TipoPersonaAsesoria,
} from "@/lib/ficha-asesorias-model";
import { lecturaAsesorias } from "@/lib/lectura-asesorias";
import { formatCLP } from "@/lib/format";
import styles from "./AuthorityAsesorias.module.css";

interface Props {
  nombreCompleto: string;
  registrosPublicados: AsesoriaRecord[];
  fuentesPublicadas: FuenteAsesorias[];
}

const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];
const MESES_MINUSCULA = MESES.map((mes) => mes.toLowerCase());
const MESES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const SIN_PERIODO = "sin-periodo";

const TIPO_PERSONA: Record<TipoPersonaAsesoria, string> = {
  natural: "Persona natural",
  juridica: "Persona jurídica",
};

const ESTADO_SIN_ENLACE: Record<EstadoDocumentoAsesoria, string> = {
  publico: "acceso no verificado",
  reservado: "reservado",
  no_disponible: "no disponible",
  no_publicado: "no publicado",
};

/** Las exportaciones oficiales llegan en mayúsculas: se presentan en texto normal. */
function normalizarTexto(valor: string): string {
  const texto = valor.replace(/\s+/g, " ").trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  return texto.toLowerCase().replace(/(^|[\s(])([a-zñáéíóúü])/g, (_todo, separador: string, letra: string) =>
    `${separador}${letra.toUpperCase()}`);
}

function esPeriodo(valor: string | null | undefined): valor is string {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(valor ?? ""));
}

function partesPeriodo(periodo: string | null | undefined): [string, string] | null {
  return esPeriodo(periodo) ? [MESES[Number(periodo.slice(5, 7)) - 1], periodo.slice(0, 4)] : null;
}

function periodoTexto(periodo: string | null | undefined): string {
  const partes = partesPeriodo(periodo);
  return partes ? `${partes[0]} de ${partes[1]}` : "Período no informado";
}

function periodoCorto(periodo: string | null | undefined): string {
  return esPeriodo(periodo) ? `${MESES_CORTO[Number(periodo.slice(5, 7)) - 1]} ${periodo.slice(0, 4)}` : "Sin período";
}

function fechaLarga(fecha: string | null | undefined): string | null {
  return typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    ? `${Number(fecha.slice(8, 10))} de ${MESES_MINUSCULA[Number(fecha.slice(5, 7)) - 1]} de ${fecha.slice(0, 4)}`
    : null;
}

function rangoTexto(inicio: string | null, fin: string | null): string | null {
  const inicioTexto = fechaLarga(inicio);
  const finTexto = fechaLarga(fin);
  if (!inicioTexto || !finTexto) return inicioTexto ?? (finTexto ? `Hasta ${finTexto}` : null);
  if (inicio!.slice(0, 7) === fin!.slice(0, 7)) {
    return `${Number(inicio!.slice(8, 10))} al ${Number(fin!.slice(8, 10))} de ${MESES_MINUSCULA[Number(inicio!.slice(5, 7)) - 1]} de ${inicio!.slice(0, 4)}`;
  }
  return `${inicioTexto} al ${finTexto}`;
}

/** Extrae el período de la etiqueta oficial (fecha ISO o "de enero de 2026"). */
function periodoEnEtiqueta(texto: string): string | null {
  const iso = /(\d{4})-(0[1-9]|1[0-2])/.exec(texto);
  if (iso) return `${iso[1]}-${iso[2]}`;
  const larga = new RegExp(`de (${MESES_MINUSCULA.join("|")}) de (\\d{4})`, "i").exec(texto);
  if (larga) {
    const mes = MESES_MINUSCULA.indexOf(larga[1].toLowerCase()) + 1;
    return `${larga[2]}-${String(mes).padStart(2, "0")}`;
  }
  return null;
}

/** Ningún enlace editorial `/fuentes/` se publica como documento. */
function urlDocumento(url: string | null): string | null {
  return url && !/\/fuentes\//i.test(url) ? url : null;
}

function esMonto(valor: number | null): valor is number {
  return typeof valor === "number" && Number.isFinite(valor);
}

function etiquetaDocumento(documento: DocumentoProveedorAsesoria): string {
  if (documento.tipo === "contrato") return "Ver contrato";
  if (documento.tipo === "formulario") {
    return documento.etiqueta.startsWith("Ver formulario") ? documento.etiqueta : "Ver formulario de actividades";
  }
  return documento.etiqueta.replace("Ver informe de actividades", "Ver informe de asesoría");
}

function documentosUnicos(documentos: DocumentoProveedorAsesoria[]): DocumentoProveedorAsesoria[] {
  const vistos = new Set<string>();
  return documentos.filter((documento) => {
    const clave = `${documento.tipo}|${urlDocumento(documento.url) ?? documento.estado}|${documento.causal ?? ""}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
}

interface PeriodoDetalle {
  clave: string;
  contratos: ContratoProveedorAsesoria[];
  actividades: ActividadProveedorAsesoria[];
  documentos: DocumentoProveedorAsesoria[];
}

/** Contratos, actividades y documentos se agrupan por período, sin fichas paralelas. */
function agruparDetalle(proveedor: ProveedorAsesoria): PeriodoDetalle[] {
  const grupos = new Map<string, PeriodoDetalle>();
  const obtener = (clave: string): PeriodoDetalle => {
    const existente = grupos.get(clave);
    if (existente) return existente;
    const creado: PeriodoDetalle = { clave, contratos: [], actividades: [], documentos: [] };
    grupos.set(clave, creado);
    return creado;
  };

  for (const contrato of proveedor.contratos) {
    const clave = periodoEnEtiqueta(contrato.fechaInicio ?? "")
      ?? periodoEnEtiqueta(contrato.fechaTermino ?? "")
      ?? SIN_PERIODO;
    obtener(clave).contratos.push(contrato);
  }
  for (const actividad of proveedor.actividades) {
    obtener(esPeriodo(actividad.periodo) ? actividad.periodo : SIN_PERIODO).actividades.push(actividad);
  }
  for (const documento of documentosUnicos(proveedor.documentos)) {
    const clave = urlDocumento(documento.url) ? periodoEnEtiqueta(documento.etiqueta) ?? SIN_PERIODO : SIN_PERIODO;
    obtener(clave).documentos.push(documento);
  }

  return [...grupos.values()].sort((a, b) =>
    a.clave === SIN_PERIODO ? 1 : b.clave === SIN_PERIODO ? -1 : b.clave.localeCompare(a.clave));
}

function periodosDelProveedor(proveedor: ProveedorAsesoria): string[] {
  const valores = [
    ...proveedor.contratos.flatMap((contrato) => [contrato.fechaInicio, contrato.fechaTermino]),
    ...proveedor.actividades.map((actividad) => actividad.periodo),
  ].filter(esPeriodo);
  return [...new Set(valores)].sort();
}

function resumenPeriodos(periodos: string[]): string {
  if (!periodos.length) return "Sin período informado";
  if (periodos.length === 1) return periodoCorto(periodos[0]);
  return `${periodoCorto(periodos[0])} – ${periodoCorto(periodos[periodos.length - 1])}`;
}

function tieneMontos(proveedor: ProveedorAsesoria): boolean {
  return proveedor.contratos.some((contrato) => esMonto(contrato.montoContractual))
    || proveedor.actividades.some((actividad) => esMonto(actividad.monto));
}

/** Filtro puro en navegador: contratos y períodos se cuentan por separado. */
export function filtrarRegistrosAsesoria(
  registros: AsesoriaRecord[],
  anio: string,
  mes: string,
  tipoProveedor: string,
): AsesoriaRecord[] {
  return registros.filter((registro) => {
    const anioRegistro = registro.periodo?.slice(0, 4) || registro.fechaInicio?.slice(0, 4) || "sin-anio";
    const mesRegistro = registro.periodo?.slice(5, 7) ?? "sin-mes";
    return (anio === "todos" || anioRegistro === anio)
      && (mes === "todos" || mesRegistro === mes)
      && (tipoProveedor === "todos" || registro.tipoPersona === tipoProveedor);
  });
}

export default function AuthorityAsesorias({ nombreCompleto, registrosPublicados, fuentesPublicadas }: Props) {
  const { asesoriasParaPolitico, fuentesAsesorias, proveedoresParaPolitico } = useMemo(() => crearConsultaAsesorias({ generatedAt: "", sources: fuentesPublicadas, records: registrosPublicados }), [registrosPublicados, fuentesPublicadas]);
  const registros = useMemo(() => asesoriasParaPolitico(nombreCompleto), [nombreCompleto, asesoriasParaPolitico]);
  const selectorAnio = useId();
  const selectorMes = useId();
  const selectorProveedor = useId();
  const [anio, setAnio] = useState("todos");
  const [mes, setMes] = useState("todos");
  const [tipoProveedor, setTipoProveedor] = useState("todos");

  const anios = useMemo(() => [...new Set(registros.map((registro) =>
    registro.periodo?.slice(0, 4) || registro.fechaInicio?.slice(0, 4) || "sin-anio",
  ))].sort((a, b) => b.localeCompare(a)), [registros]);
  const meses = useMemo(() => [...new Set(registros.map((registro) => registro.periodo?.slice(5, 7) ?? "sin-mes"))]
    .filter((valor) => /^\d{2}$/.test(valor))
    .sort((a, b) => Number(a) - Number(b)), [registros]);
  const tiposProveedor = useMemo(
    () => [...new Set(registros.map((registro) => registro.tipoPersona))],
    [registros],
  );

  const filtrados = useMemo(
    () => filtrarRegistrosAsesoria(registros, anio, mes, tipoProveedor),
    [registros, anio, mes, tipoProveedor],
  );
  const resumen = useMemo(() => resumenAsesorias(filtrados, null), [filtrados]);
  const proveedores = useMemo(
    () => proveedoresParaPolitico(nombreCompleto, { registros: filtrados }),
    [nombreCompleto, filtrados, proveedoresParaPolitico],
  );
  const lectura = useMemo(() => lecturaAsesorias(proveedores, resumen), [proveedores, resumen]);

  const indicadoresMonto = [
    { etiqueta: "Monto contractual publicado", valor: resumen.montosPorTipo.contractual },
    { etiqueta: "Honorarios publicados", valor: resumen.montosPorTipo.honorarios_informados },
    { etiqueta: "Pagos mensuales publicados", valor: resumen.montosPorTipo.pagos_mensuales },
  ].filter(({ valor }) => valor > 0);

  const documentos = useMemo(() => proveedores.flatMap((proveedor) => proveedor.documentos), [proveedores]);
  const causalReserva = documentos.find((documento) => documento.estado === "reservado" && documento.causal)?.causal ?? null;
  const sinMateria = proveedores.some((proveedor) => proveedor.materia === MATERIA_NO_ESPECIFICADA);
  const sinContenido = proveedores.some((proveedor) =>
    proveedor.contratos.some((contrato) => contrato.servicios === SERVICIOS_NO_ESPECIFICADOS)
    || proveedor.actividades.some((actividad) => actividad.descripcion === ACTIVIDAD_NO_DETALLADA));

  const camara = registros[0]?.camara ?? null;
  const limitacion = camara === "camara" && fuentesAsesorias.some((fuente) =>
    fuente.fuente === "camara_asesorias_web" && fuente.estado !== "publicado")
    ? "Cobertura parcial: la tabla web de la Cámara de Diputados no está disponible en este corte; se conserva el registro local publicado."
    : null;
  const fuenteReferencia = fuentesAsesorias.find((fuente) =>
    fuente.fuente === (camara === "senado" ? "senado_portal" : "camara_asesorias_local")) ?? null;

  return (
    <section id="asesorias-externas-panel" className={styles.panel} aria-labelledby="asesorias-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Asesorías externas · sección independiente</span>
          <h3 id="asesorias-title" className={styles.title}>Asesorías externas declaradas</h3>
        </div>
        <span className={styles.count}>
          {proveedores.length} {proveedores.length === 1 ? "profesional o entidad" : "profesionales y entidades"}
        </span>
      </div>

      <div className={styles.filters}>
        <label htmlFor={selectorAnio} className={styles.field}>
          <span className={styles.fieldLabel}>Año</span>
          <select id={selectorAnio} className={styles.select} value={anio} onChange={(evento) => setAnio(evento.target.value)}>
            <option value="todos">Todos los años</option>
            {anios.map((valor) => <option key={valor} value={valor}>{valor === "sin-anio" ? "Sin año informado" : valor}</option>)}
          </select>
        </label>
        <label htmlFor={selectorMes} className={styles.field}>
          <span className={styles.fieldLabel}>Mes</span>
          <select id={selectorMes} className={styles.select} value={mes} onChange={(evento) => setMes(evento.target.value)}>
            <option value="todos">Todos los meses</option>
            {meses.map((valor) => <option key={valor} value={valor}>{MESES[Number(valor) - 1]}</option>)}
          </select>
        </label>
        <label htmlFor={selectorProveedor} className={styles.field}>
          <span className={styles.fieldLabel}>Tipo de proveedor</span>
          <select id={selectorProveedor} className={styles.select} value={tipoProveedor} onChange={(evento) => setTipoProveedor(evento.target.value)}>
            <option value="todos">Todos los tipos de proveedor</option>
            {tiposProveedor.map((valor) => <option key={valor} value={valor}>{TIPO_PERSONA[valor]}</option>)}
          </select>
        </label>
      </div>

      {limitacion && <p role="status" className={styles.warning}>{limitacion}</p>}

      {proveedores.length > 0 && (
        <>
          <ul className={styles.indicators} aria-label="Indicadores de contratación">
            <li className={styles.indicator}>
              <span className={styles.indicatorLabel}>Proveedores únicos · Profesionales y entidades identificadas</span>
              <strong className={styles.indicatorValue}>{resumen.profesionalesIdentificados}</strong>
            </li>
            {resumen.contratosRegistrados > 0 && (
              <li className={styles.indicator}>
                <span className={styles.indicatorLabel}>Contratos registrados</span>
                <strong className={styles.indicatorValue}>{resumen.contratosRegistrados}</strong>
              </li>
            )}
            {resumen.formulariosDisponibles > 0 && (
              <li className={styles.indicator}>
                <span className={styles.indicatorLabel}>Formularios disponibles</span>
                <strong className={styles.indicatorValue}>{resumen.formulariosDisponibles}</strong>
              </li>
            )}
            {resumen.informesDisponibles > 0 && (
              <li className={styles.indicator}>
                <span className={styles.indicatorLabel}>Informes disponibles</span>
                <strong className={styles.indicatorValue}>{resumen.informesDisponibles}</strong>
              </li>
            )}
            {resumen.informesReservados > 0 && (
              <li className={styles.indicator}>
                <span className={styles.indicatorLabel}>Informes reservados</span>
                <strong className={styles.indicatorValue}>{resumen.informesReservados}</strong>
              </li>
            )}
            {indicadoresMonto.map(({ etiqueta, valor }) => (
              <li key={etiqueta} className={styles.indicator}>
                <span className={styles.indicatorLabel}>{etiqueta}</span>
                <strong className={styles.indicatorValue}>{formatCLP(valor)}</strong>
              </li>
            ))}
          </ul>
          {indicadoresMonto.length === 0 ? (
            <p className={styles.fine}>
              Los registros actualmente consultados no contienen montos de honorarios verificables. Monto contractual: sin valor
              publicado en este corte. Monto publicado: No publicado. La ausencia de monto no se convierte en cero.
            </p>
          ) : (
            <p className={styles.fine}>
              Los importes se publican por tipo y no se suman entre sí; la ausencia de monto no se convierte en cero.
            </p>
          )}
        </>
      )}

      {proveedores.length === 0 ? (
        <p className={styles.muted}>
          Sin profesionales ni entidades para los filtros seleccionados. Esto no acredita que no existan contratos: revisa el registro oficial.
        </p>
      ) : (
        <>
          <div className={styles.listHead} aria-hidden="true">
            <span>Profesional o empresa</span>
            <span>Período registrado</span>
            <span>Contratos</span>
            <span>Monto informado</span>
            <span>Documentación</span>
            <span />
          </div>
          <ul className={styles.providers}>
            {proveedores.map((proveedor) => {
              const clave = `${proveedor.identificacion}|${proveedor.tipoPersona}|${proveedor.camara}`;
              const periodos = periodosDelProveedor(proveedor);
              const detalles = agruparDetalle(proveedor);
              const conEnlace = proveedor.documentos.filter((documento) => !!urlDocumento(documento.url)).length;
              return (
                <li key={clave} className={styles.providerItem}>
                  <details className={styles.provider}>
                    <summary className={styles.summary}>
                      <span className={styles.name} data-label="Profesional o empresa">{normalizarTexto(proveedor.identificacion)}</span>
                      <span className={styles.cell} data-label="Período registrado">{resumenPeriodos(periodos)}</span>
                      <span className={styles.cell} data-label="Contratos">{proveedor.contratos.length}</span>
                      <span className={styles.cell} data-label="Monto informado">{tieneMontos(proveedor) ? "Sí" : "—"}</span>
                      <span className={styles.cell} data-label="Documentación">{conEnlace} con enlace</span>
                      <span className={styles.toggle}>
                        <span className={styles.toggleClosed}>Ver detalle</span>
                        <span className={styles.toggleOpen}>Ocultar</span>
                      </span>
                    </summary>
                    <div className={styles.detail}>
                      <p className={styles.detailMeta}>
                        {TIPO_PERSONA[proveedor.tipoPersona]} · {proveedor.organismoContratante} · {proveedor.contratos.length}
                        {" "}{proveedor.contratos.length === 1 ? "contrato registrado" : "contratos registrados"}
                      </p>
                      {proveedor.actividades.length > 0 && (
                        <h5 className={styles.subtitle}>Actividades por período</h5>
                      )}
                      {detalles.length === 0 ? (
                        <p className={styles.fine}>Sin contratos ni períodos con fecha en el registro consultado.</p>
                      ) : detalles.map((grupo) => {
                        const titulo = grupo.clave === SIN_PERIODO
                          ? "Documentación sin período informado"
                          : periodoTexto(grupo.clave);
                        const conEnlaceGrupo = grupo.documentos.filter((documento) => !!urlDocumento(documento.url));
                        const sinEnlaceGrupo = grupo.documentos.filter((documento) => !urlDocumento(documento.url));
                        const estadosSinEnlace = [...new Set(sinEnlaceGrupo.map((documento) => ESTADO_SIN_ENLACE[documento.estado]))];
                        const tiposSinEnlace = [...new Set(sinEnlaceGrupo.map((documento) => documento.tipo))];
                        const etiquetasTipo: Record<string, string> = {
                          contrato: "contrato", formulario: "formulario", informe: "informe",
                        };
                        return (
                          <article key={grupo.clave} className={styles.period}>
                            <h6 className={styles.periodTitle}>{titulo}</h6>
                            {grupo.contratos.map((contrato, indice) => {
                              const rango = rangoTexto(contrato.fechaInicio, contrato.fechaTermino);
                              return (
                                <div key={`contrato-${indice}`} className={styles.contract}>
                                  {rango && <p className={styles.line}>Período: {rango}</p>}
                                  {contrato.servicios !== SERVICIOS_NO_ESPECIFICADOS && (
                                    <p className={styles.line}>Objeto de contratación: {normalizarTexto(contrato.servicios)}</p>
                                  )}
                                  {esMonto(contrato.montoContractual) && (
                                    <p className={styles.line}>Monto contractual: {formatCLP(contrato.montoContractual)}</p>
                                  )}
                                </div>
                              );
                            })}
                            {grupo.actividades.map((actividad, indice) => {
                              const descripcion = actividad.descripcion !== ACTIVIDAD_NO_DETALLADA
                                ? normalizarTexto(actividad.descripcion)
                                : "actividad registrada";
                              return (
                                <p key={`actividad-${indice}`} className={styles.line}>
                                  {`${periodoCorto(actividad.periodo)}: ${descripcion}`}
                                  {esMonto(actividad.monto) && ` · Honorarios: ${formatCLP(actividad.monto)}`}
                                </p>
                              );
                            })}
                            {conEnlaceGrupo.length > 0 && (
                              <ul className={styles.docList}>
                                {conEnlaceGrupo.map((documento, indice) => (
                                  <li key={`documento-${indice}`} className={styles.docItem}>
                                    <a
                                      href={urlDocumento(documento.url) ?? undefined}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className={styles.source}
                                    >
                                      {etiquetaDocumento(documento)} ↗
                                    </a>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {sinEnlaceGrupo.length > 0 && (
                              <p className={styles.fine}>
                                {`Sin enlace directo: ${tiposSinEnlace.map((tipo) => etiquetasTipo[tipo] ?? tipo).join(" y ")} (${estadosSinEnlace.join(" · ")}).`}
                              </p>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>

          <details className={styles.details}>
            <summary className={styles.detailsSummary}>Notas sobre el contenido y los documentos</summary>
            <p className={styles.fine}>
              Los contratos y los períodos se cuentan por separado; un formulario o un informe es un documento, no una asesoría
              nueva. Cada documento se cuenta una sola vez.
            </p>
            {sinMateria && (
              <p className={styles.fine}>
                {MATERIA_NO_ESPECIFICADA}: no se infiere una materia a partir del nombre del proveedor.
              </p>
            )}
            {sinContenido && (
              <p className={styles.fine}>
                Contenido no disponible para su revisión: el registro consultado no entrega un resumen del documento ni una
                descripción de la actividad; no se afirma que la fuente no lo publique.
              </p>
            )}
            <p className={styles.fine}>
              Los enlaces se presentan como Contrato, Formulario de actividades o Informe de asesoría. Sin enlace directo pueden
              figurar Informe reservado, Documento no publicado, Documento no disponible o Acceso no verificado;{" "}
              {DOCUMENTO_NO_DISPONIBLE} describe una limitación de la extracción, no una reserva legal.
            </p>
            {causalReserva && <p className={styles.fine}>Reservado: {normalizarTexto(causalReserva)}</p>}
          </details>
        </>
      )}

      {lectura.parrafos.length > 0 && (
        <section className={styles.lectura} aria-labelledby="asesorias-lectura-title">
          <span className={styles.lecturaEyebrow}>Texto editorial · derivado de registros públicos</span>
          <h4 id="asesorias-lectura-title" className={styles.lecturaTitle}>Lectura de El Cambiómetro</h4>
          <p className={styles.lecturaAdvertencia}>{lectura.advertencia}</p>
          {lectura.parrafos.map((parrafo) => (
            <article key={parrafo.titulo} className={styles.lecturaParrafo}>
              <h5 className={styles.lecturaParrafoTitle}>{parrafo.titulo}</h5>
              <p className={styles.lecturaTexto}>{parrafo.texto}</p>
            </article>
          ))}
          {lectura.metricas.length > 0 && (
            <details className={styles.details}>
              <summary className={styles.detailsSummary}>Ver cómo se calculó</summary>
              <ul className={styles.metricList}>
                {lectura.metricas.map((metrica, indice) => (
                  <li key={`${metrica.etiqueta}-${indice}`} className={styles.metrica}>
                    <span className={styles.metricaEtiqueta}>{metrica.etiqueta}</span>
                    <strong className={styles.metricaValor}>{metrica.valor}</strong>
                    {(metrica.base || metrica.porcentaje) && (
                      <span className={styles.fine}>{[metrica.base, metrica.porcentaje].filter(Boolean).join(" · ")}</span>
                    )}
                    <span className={styles.fine}>{metrica.formula}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {fuenteReferencia && (
        <p className={styles.note}>
          <a href={fuenteReferencia.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
            {`Fuente oficial: ${camara === "senado" ? "Portal de asesorías del Senado" : "Asesorías externas de la Cámara de Diputados"} ↗`}
          </a>
        </p>
      )}
    </section>
  );
}
