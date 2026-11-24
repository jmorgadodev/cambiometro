"use client";

import { useId, useMemo, useState } from "react";
import SourceLink from "@/components/data/SourceLink";
import { formatCLP } from "@/lib/format";
import {
  asesoriasParaPolitico,
  fuentesAsesorias,
  normalizarMatchNombre,
  resumenAsesorias,
  type AmbitoAsesoria,
  type AsesoriaRecord,
  type DocumentoAsesoria,
  type EstadoReservaAsesoria,
  type MontoTipoAsesoria,
  type TipoPersonaAsesoria,
} from "@/lib/ficha-asesorias";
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

const MONTO_TIPO: Record<MontoTipoAsesoria, string> = {
  contractual: "Monto contractual",
  honorarios_informados: "Honorarios informados",
  pagos_mensuales: "Pagos mensuales informados",
  no_informado: "Monto no informado",
};

const ESTADO: Record<EstadoReservaAsesoria, string> = {
  publico: "Público",
  reservado: "Reservado",
  no_disponible: "No disponible",
};

const AMBITO: Record<AmbitoAsesoria, string> = {
  individual: "Asesoría individual",
  comite: "Asesoría de comité",
};

const FUENTES: Record<string, string> = {
  camara_asesorias_local: "Asesorías externas de la Cámara (snapshot local)",
  senado_portal: "Portal de asesorías del Senado",
  senado_contratos_individual: "Contratos individuales del Senado",
  senado_contratos_individual_anteriores: "Contratos individuales anteriores del Senado",
  senado_contratos_comite: "Contratos de comités del Senado",
  senado_informes_individual: "Informes individuales del Senado",
  senado_informes_comite: "Informes de comités del Senado",
  camara_asesorias_web: "Asesorías externas de la Cámara (web)",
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

function periodoTexto(periodo: string | null | undefined): string {
  const coincidencia = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periodo ?? "");
  if (periodo === "sin-periodo") return "Sin período informado";
  if (!coincidencia) return textoONoInformado(periodo);
  return `${MESES[Number(coincidencia[2]) - 1]} ${coincidencia[1]}`;
}

function fechaTexto(fecha: string | null | undefined): string {
  return typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    ? `${Number(fecha.slice(8, 10))}/${Number(fecha.slice(5, 7))}/${fecha.slice(0, 4)}`
    : "No informada por la fuente";
}

function documentoDe(
  registro: AsesoriaRecord,
  tipo: "contrato" | "formulario" | "informe",
): DocumentoAsesoria {
  const documento = registro.documentos?.[tipo];
  const urlDirecta = tipo === "contrato" ? registro.contratoUrl
    : tipo === "formulario" ? registro.formularioUrl
      : registro.informeUrl;
  if (documento) {
    return { ...documento, url: documento.url ?? urlDirecta ?? null };
  }
  const estado = urlDirecta ? "publico" : registro.estadoReserva;
  return {
    estado,
    url: urlDirecta ?? null,
    causal: estado === "reservado" ? registro.causalReserva : null,
  };
}

interface Grupo {
  clave: string;
  nombre: string;
  tipoPersona: TipoPersonaAsesoria;
  ambito: AmbitoAsesoria;
  registros: AsesoriaRecord[];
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
  const proveedores = useMemo(() => [...new Set(registros.map((registro) => registro.tipoPersona))], [registros]);

  const filtrados = useMemo(() => registros.filter((registro) => {
    const anioRegistro = registro.periodo?.slice(0, 4) || registro.fechaInicio?.slice(0, 4) || "sin-anio";
    const mesRegistro = registro.periodo?.slice(5, 7) ?? "sin-mes";
    return (anio === "todos" || anioRegistro === anio)
      && (mes === "todos" || mesRegistro === mes)
      && (tipoProveedor === "todos" || registro.tipoPersona === tipoProveedor);
  }), [registros, anio, mes, tipoProveedor]);

  const resumen = useMemo(() => resumenAsesorias(filtrados, null), [filtrados]);
  const montosPorPeriodo = useMemo(() => {
    const montos = new Map<string, number>();
    for (const registro of filtrados) {
      if (registro.montoTipo === "no_informado"
        || typeof registro.montoPublicado !== "number"
        || !Number.isFinite(registro.montoPublicado)) continue;
      const clave = `${registro.periodo ?? "sin-periodo"}|${registro.montoTipo}`;
      montos.set(clave, (montos.get(clave) ?? 0) + registro.montoPublicado);
    }
    return [...montos.entries()].sort(([a], [b]) => b.localeCompare(a, "es-CL"));
  }, [filtrados]);

  const grupos = useMemo(() => {
    const mapa = new Map<string, Grupo>();
    for (const registro of [...filtrados].sort((a, b) => (b.periodo ?? "").localeCompare(a.periodo ?? ""))) {
      const nombre = registro.comiteNombre?.trim() || registro.asesorNombre;
      const clave = `${registro.ambito}|${normalizarMatchNombre(nombre)}`;
      const grupo = mapa.get(clave);
      if (grupo) grupo.registros.push(registro);
      else mapa.set(clave, {
        clave,
        nombre,
        tipoPersona: registro.tipoPersona,
        ambito: registro.ambito,
        registros: [registro],
      });
    }
    return [...mapa.values()];
  }, [filtrados]);

  const individuales = grupos.filter((grupo) => grupo.ambito === "individual");
  const comites = grupos.filter((grupo) => grupo.ambito === "comite");
  const bloqueadas = fuentesAsesorias.filter((fuente) => fuente.estado === "bloqueado");

  return (
    <section id="asesorias-externas-panel" className={styles.panel} aria-labelledby="asesorias-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Asesorías externas · sección independiente</span>
          <h3 id="asesorias-title" className={styles.title}>Asesorías externas declaradas</h3>
        </div>
        <span className={styles.count}>
          {resumen.asesoriasRegistradas} {resumen.asesoriasRegistradas === 1 ? "asesoría registrada" : "asesorías registradas"}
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
            {proveedores.map((valor) => <option key={valor} value={valor}>{TIPO_PERSONA[valor]}</option>)}
          </select>
        </label>
      </div>

      <ul className={styles.indicators} aria-label="Indicadores de asesorías">
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Asesores únicos</span>
          <strong className={styles.indicatorValue}>{resumen.asesoresÚnicos}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Asesorías registradas</span>
          <strong className={styles.indicatorValue}>{resumen.asesoriasRegistradas}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Informes disponibles</span>
          <strong className={styles.indicatorValue}>{resumen.informesDisponibles}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Informes reservados</span>
          <strong className={styles.indicatorValue}>{resumen.informesReservados}</strong>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Registros sin documentos</span>
          <strong className={styles.indicatorValue}>{resumen.registrosSinDocumentos}</strong>
        </li>
      </ul>

      <div className={styles.amounts}>
        <h4 className={styles.blockTitle}>Monto del período por tipo</h4>
        {montosPorPeriodo.length === 0 ? (
          <p className={styles.fine}>Sin montos informados para los filtros seleccionados. La ausencia no equivale a cero.</p>
        ) : (
          <ul className={styles.list}>
            {montosPorPeriodo.map(([clave, monto]) => {
              const [periodo, tipoMonto] = clave.split("|");
              return (
                <li key={clave} className={styles.row}>
                  <span>{periodoTexto(periodo)} · {MONTO_TIPO[tipoMonto as MontoTipoAsesoria] ?? textoONoInformado(tipoMonto)}</span>
                  <span className={styles.rowValue}>{formatCLP(monto)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {bloqueadas.length > 0 && (
        <p role="status" className={styles.warning}>
          {bloqueadas.map((fuente) => (
            `${FUENTES[fuente.fuente] ?? normalizarTexto(fuente.fuente)}: fuente bloqueada (${fuente.motivo ?? "estado no disponible"}), ${fuente.registros} registros.`
          )).join(" ")} No se inventan asesorías para las fuentes no accesibles.
        </p>
      )}

      {grupos.length === 0 ? (
        <p className={styles.muted}>
          Sin asesorías para los filtros seleccionados. Esto no acredita que no existan contratos: revisa el registro oficial.
          <SourceLink href="https://www.camara.cl/transparencia/asesoriasexternasgral.aspx" target="_blank" rel="noopener noreferrer" className={styles.source}>
            Ver transparencia oficial ↗
          </SourceLink>
        </p>
      ) : (
        <div className={styles.blocks}>
          {([
            { titulo: "Asesorías individuales", grupos: individuales },
            { titulo: "Asesorías de comités", grupos: comites },
          ] as const).filter((bloque) => bloque.grupos.length > 0).map((bloque) => (
            <section key={bloque.titulo} className={styles.block} aria-label={bloque.titulo}>
              <h4 className={styles.blockTitle}>{bloque.titulo}</h4>
              <ul className={styles.groups}>
                {bloque.grupos.map((grupo) => (
                  <li key={grupo.clave} className={styles.group}>
                    <details>
                      <summary className={styles.summary}>
                        {normalizarTexto(grupo.nombre)}
                        <span className={styles.fine}>
                          {grupo.registros.length} {grupo.registros.length === 1 ? "registro" : "registros"} ·
                          {" "}{TIPO_PERSONA[grupo.tipoPersona]} · {AMBITO[grupo.ambito]}
                        </span>
                      </summary>
                      <ul className={styles.months}>
                        {grupo.registros.map((registro) => {
                          const documentos = (["contrato", "formulario", "informe"] as const).map((tipo) => ({
                            tipo,
                            documento: documentoDe(registro, tipo),
                          }));
                          return (
                            <li key={registro.id} className={styles.month}>
                              <span className={styles.monthTitle}>{periodoTexto(registro.periodo)}</span>
                              <p className={styles.line}>
                                Materia: {textoONoInformado(registro.materia)} · fechas: {fechaTexto(registro.fechaInicio)} → {fechaTexto(registro.fechaTermino)}
                              </p>
                              <p className={styles.line}>
                                Monto: {typeof registro.montoPublicado === "number" && Number.isFinite(registro.montoPublicado)
                                  ? formatCLP(registro.montoPublicado)
                                  : "No informado por la fuente"}
                                {" · "}{MONTO_TIPO[registro.montoTipo]}
                              </p>
                              <p className={styles.line}>
                                Estado: {ESTADO[registro.estadoReserva]}
                                {registro.causalReserva ? ` · causal: ${normalizarTexto(registro.causalReserva)}` : ""}
                              </p>
                              <ul className={styles.documents}>
                                {documentos.map(({ tipo, documento }) => (
                                  <li key={tipo} className={styles.document}>
                                    <span>{tipo === "contrato" ? "Contrato" : tipo === "formulario" ? "Formulario" : "Informe"}:</span>
                                    {" "}{documento.estado === "publico" && documento.url ? (
                                      <SourceLink href={documento.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                                        Ver documento ↗
                                      </SourceLink>
                                    ) : ESTADO[documento.estado]}
                                    {" · "}estado: {ESTADO[documento.estado]}
                                    {documento.causal ? ` · causal: ${normalizarTexto(documento.causal)}` : ""}
                                  </li>
                                ))}
                              </ul>
                              <SourceLink href={registro.enlaceOrigen} target="_blank" rel="noopener noreferrer" className={styles.source}>
                                Ver origen ↗
                              </SourceLink>
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className={styles.note}>
        Nota metodológica: los formularios, contratos e informes son documentos de una asesoría, no asesorías nuevas, y no se
        suman como montos. Los comités se presentan separados de las asesorías individuales. Los tipos de monto no se mezclan
        y los importes no informados no se cuentan como cero.
      </p>
    </section>
  );
}
