"use client";

import { useId, useMemo, useState } from "react";
import {
  DOCUMENTO_NO_DISPONIBLE,
  MATERIA_NO_ESPECIFICADA,
  asesoriasParaPolitico,
  fuentesAsesorias,
  proveedoresParaPolitico,
  resumenAsesorias,
  type AsesoriaRecord,
  type DocumentoProveedorAsesoria,
  type EstadoDocumentoAsesoria,
  type TipoPersonaAsesoria,
} from "@/lib/ficha-asesorias";
import { formatCLP } from "@/lib/format";
import styles from "./AuthorityAsesorias.module.css";

interface Props {
  nombreCompleto: string;
}

const MESES = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

const TIPO_PERSONA: Record<TipoPersonaAsesoria, string> = {
  natural: "Persona natural",
  juridica: "Persona jurídica",
};

const ESTADO_DOCUMENTO: Record<EstadoDocumentoAsesoria, string> = {
  publico: "Público",
  reservado: "Reservado",
  no_disponible: "No disponible",
  no_publicado: "No publicado",
};

/** Las exportaciones oficiales llegan en mayúsculas: se presentan en texto normal. */
function normalizarTexto(valor: string): string {
  const texto = valor.replace(/\s+/g, " ").trim();
  if (!texto || texto !== texto.toUpperCase()) return texto;
  return texto.toLowerCase().replace(/(^|[\s(])([a-zñáéíóúü])/g, (_todo, separador: string, letra: string) =>
    `${separador}${letra.toUpperCase()}`);
}

function textoONoInformado(valor: string | null | undefined): string {
  return typeof valor === "string" && valor.trim() ? normalizarTexto(valor) : "No informado por la fuente";
}

function partesPeriodo(periodo: string | null | undefined): [string, string] | null {
  const coincidencia = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodo ?? "");
  return coincidencia ? [MESES[Number(coincidencia[2]) - 1], coincidencia[1]] : null;
}

function periodoTexto(periodo: string | null | undefined): string {
  if (periodo === "sin-periodo") return "Sin período informado";
  const partes = partesPeriodo(periodo);
  return partes ? `${partes[0]} ${partes[1]}` : textoONoInformado(periodo);
}

function etiquetaPeriodo(periodo: string | null | undefined): string {
  const partes = partesPeriodo(periodo);
  return partes ? `de ${partes[0].toLowerCase()} de ${partes[1]}` : "del período informado";
}

function fechaTexto(fecha: string | null | undefined): string {
  return typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    ? `${Number(fecha.slice(8, 10))}/${Number(fecha.slice(5, 7))}/${fecha.slice(0, 4)}`
    : "No informada por la fuente";
}

function montoTexto(monto: number | null): string {
  return typeof monto === "number" && Number.isFinite(monto) ? formatCLP(monto) : "No publicado";
}

/** Etiqueta específica del documento, nunca el nombre de una asesoría nueva. */
function etiquetaDocumento(documento: DocumentoProveedorAsesoria): string {
  if (!documento.url) return DOCUMENTO_NO_DISPONIBLE;
  if (documento.tipo === "contrato") return "Ver contrato";
  if (documento.tipo === "formulario") {
    return documento.etiqueta.startsWith("Ver formulario") ? documento.etiqueta : "Ver formulario de actividades";
  }
  return documento.etiqueta.replace("de actividades", "de asesoría");
}

function documentosUnicos(documentos: DocumentoProveedorAsesoria[]): DocumentoProveedorAsesoria[] {
  const vistos = new Set<string>();
  return documentos.filter((documento) => {
    const clave = `${documento.tipo}|${documento.url ?? documento.estado}|${documento.causal ?? ""}`;
    if (vistos.has(clave)) return false;
    vistos.add(clave);
    return true;
  });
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

export default function AuthorityAsesorias({ nombreCompleto }: Props) {
  const registros = useMemo(() => asesoriasParaPolitico(nombreCompleto), [nombreCompleto]);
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
    [nombreCompleto, filtrados],
  );

  const indicadoresMonto = [
    { etiqueta: "Monto contractual publicado", valor: resumen.montosPorTipo.contractual },
    { etiqueta: "Honorarios publicados", valor: resumen.montosPorTipo.honorarios_informados },
    { etiqueta: "Pagos mensuales publicados", valor: resumen.montosPorTipo.pagos_mensuales },
  ].filter(({ valor }) => valor > 0);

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

      {limitacion && <p role="status" className={styles.warning}>{limitacion}</p>}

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

      <ul className={styles.indicators} aria-label="Indicadores de profesionales, contratos y documentos">
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Profesionales y entidades identificadas</span>
          <strong className={styles.indicatorValue}>{resumen.profesionalesIdentificados}</strong>
        </li>
        {resumen.contratosRegistrados > 0 && (
          <li className={styles.indicator}>
            <span className={styles.indicatorLabel}>Contratos registrados</span>
            <strong className={styles.indicatorValue}>{resumen.contratosRegistrados}</strong>
          </li>
        )}
        {resumen.periodosPrestacion > 0 && (
          <li className={styles.indicator}>
            <span className={styles.indicatorLabel}>Períodos de prestación registrados</span>
            <strong className={styles.indicatorValue}>{resumen.periodosPrestacion}</strong>
          </li>
        )}
        {indicadoresMonto.map(({ etiqueta, valor }) => (
          <li key={etiqueta} className={styles.indicator}>
            <span className={styles.indicatorLabel}>{etiqueta}</span>
            <strong className={styles.indicatorValue}>{formatCLP(valor)}</strong>
          </li>
        ))}
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Formularios disponibles</span>
          <strong className={styles.indicatorValue}>{resumen.formulariosDisponibles}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Informes disponibles</span>
          <strong className={styles.indicatorValue}>{resumen.informesDisponibles}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Informes reservados</span>
          <strong className={styles.indicatorValue}>{resumen.informesReservados}</strong>
        </li>
      </ul>
      <p className={styles.fine}>
        Los importes se publican por tipo y no se suman entre sí; cuando la fuente no informa un monto no se crea un indicador monetario.
      </p>

      {proveedores.length === 0 ? (
        <p className={styles.muted}>
          Sin profesionales ni entidades para los filtros seleccionados. Esto no acredita que no existan contratos: revisa el registro oficial.
        </p>
      ) : (
        <ul className={styles.providers}>
          {proveedores.map((proveedor) => {
            const clave = `${proveedor.identificacion}|${proveedor.tipoPersona}|${proveedor.camara}`;
            const documentos = documentosUnicos(proveedor.documentos);
            return (
              <li key={clave} className={styles.provider}>
                <h4 className={styles.providerName}>{normalizarTexto(proveedor.identificacion)}</h4>
                <p className={styles.meta}>
                  {TIPO_PERSONA[proveedor.tipoPersona]} · {proveedor.organismoContratante}
                </p>
                <p className={styles.line}>
                  Materia: {proveedor.materia === MATERIA_NO_ESPECIFICADA
                    ? proveedor.materia
                    : textoONoInformado(proveedor.materia)}
                </p>

                {proveedor.contratos.length > 0 && (
                  <div className={styles.block}>
                    <h5 className={styles.subtitle}>Contrato</h5>
                    <ul className={styles.list}>
                      {proveedor.contratos.map((contrato, indice) => (
                        <li key={`${clave}-contrato-${indice}`} className={styles.row}>
                          <p className={styles.line}>
                            Inicio: {fechaTexto(contrato.fechaInicio)} · Término: {fechaTexto(contrato.fechaTermino)}
                          </p>
                          <p className={styles.line}>Servicios: {textoONoInformado(contrato.servicios)}</p>
                          <p className={styles.line}>
                            Monto contractual: {montoTexto(contrato.montoContractual)} · Estado: {ESTADO_DOCUMENTO[contrato.estado]}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {proveedor.actividades.length > 0 && (
                  <div className={styles.block}>
                    <h5 className={styles.subtitle}>Actividades por período</h5>
                    <ul className={styles.list}>
                      {proveedor.actividades.map((actividad, indice) => (
                        <li key={`${clave}-actividad-${indice}`} className={styles.row}>
                          <p className={styles.line}>
                            {periodoTexto(actividad.periodo)}: {textoONoInformado(actividad.descripcion)}
                          </p>
                          <p className={styles.line}>Monto publicado: {montoTexto(actividad.monto)}</p>
                          {actividad.documentoUrl ? (
                            <a href={actividad.documentoUrl} target="_blank" rel="noopener noreferrer" className={styles.source}>
                              {`Ver formulario de actividades ${etiquetaPeriodo(actividad.periodo)} ↗`}
                            </a>
                          ) : (
                            <span className={styles.fine}>{DOCUMENTO_NO_DISPONIBLE}</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {documentos.length > 0 && (
                  <div className={styles.block}>
                    <h5 className={styles.subtitle}>Documentos</h5>
                    <ul className={styles.list}>
                      {documentos.map((documento, indice) => (
                        <li key={`${clave}-documento-${indice}`} className={styles.row}>
                          {documento.url ? (
                            <a href={documento.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                              {etiquetaDocumento(documento)} ↗
                            </a>
                          ) : (
                            <span className={styles.line}>{etiquetaDocumento(documento)}</span>
                          )}
                          {" · Estado: "}{ESTADO_DOCUMENTO[documento.estado]}
                          {documento.estado === "reservado" && documento.causal
                            ? ` · Causal: ${normalizarTexto(documento.causal)}`
                            : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p className={styles.note}>
        Los contratos y los períodos de prestación se cuentan por separado; un formulario o un informe es un documento, no una
        asesoría nueva. El formulario se presenta aunque el informe esté reservado, y la causal de reserva se conserva.
      </p>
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
