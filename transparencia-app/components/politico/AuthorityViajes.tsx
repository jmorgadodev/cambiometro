"use client";

import { useId, useMemo, useState } from "react";
import { camaraParaPolitico } from "@/lib/ficha-asesorias-model";
import {
  SIN_ENLACE_DIRECTO,
  resumenViajes,
  type EstadoMontoViaje,
  type GrupoVisualViaje,
  type NaturalezaMonto,
  crearConsultaViajes,
  type FuenteViajes,
  type ViajeRecord,
} from "@/lib/ficha-viajes-model";
import { formatCLP } from "@/lib/format";
import { lecturaViajes } from "@/lib/lectura-viajes";
import styles from "./AuthorityViajes.module.css";

interface Props {
  nombreCompleto: string;
  registrosPublicados: ViajeRecord[];
  fuentesPublicadas: FuenteViajes[];
}

const GRUPOS: { clave: GrupoVisualViaje; etiqueta: string }[] = [
  { clave: "mision_internacional", etiqueta: "Misiones internacionales" },
  { clave: "viaje_nacional", etiqueta: "Viajes nacionales" },
  { clave: "pasaje_aereo", etiqueta: "Pasajes aéreos" },
  { clave: "viatico", etiqueta: "Viáticos" },
  { clave: "registro_lobby", etiqueta: "Registros de lobby" },
  { clave: "otro", etiqueta: "Otros desplazamientos" },
];

const NATURALEZAS: Record<NaturalezaMonto, string> = {
  viatico: "Viáticos informados",
  costo_total: "Costo total informado",
  pasaje: "Valor del pasaje",
  alojamiento: "Alojamiento informado",
  otro: "Otro monto informado",
  no_informado: "Monto informado",
};

const ESTADOS_SIN_MONTO: Record<EstadoMontoViaje, string> = {
  informado_cero: "monto informado en cero",
  no_publicado: "no publicado por la fuente",
  no_disponible: "no disponible en la fuente",
  reservado: "reservado",
  informado: "no informado por la fuente",
};

const FUENTES: Record<string, string> = {
  senado_misiones: "Misiones internacionales del Senado",
  senado_pasajes: "Pasajes aéreos del Senado",
  senado_viaticos: "Viáticos del Senado",
  camara_viajes: "Viajes de la Cámara de Diputados",
};

const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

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

function anioDe(viaje: ViajeRecord): string {
  const candidato = String(viaje.periodo ?? viaje.fecha ?? "").slice(0, 4);
  return /^\d{4}$/.test(candidato) ? candidato : "Sin año informado";
}

/** Filtro puro en navegador: ninguna petición y ninguna lectura del servidor. */
export function filtrarViajes(
  registros: ViajeRecord[],
  anio: string,
  grupo: string,
  financiador = "todos",
): ViajeRecord[] {
  return registros.filter((viaje) =>
    (anio === "todos" || anioDe(viaje) === anio)
    && (grupo === "todos" || viaje.grupoVisual === grupo)
    && (financiador === "todos" || (viaje.financiador ?? "no_informado") === financiador));
}

function fechaParseada(iso: string | null): { dia: number; mes: number; anio: number } | null {
  if (!iso) return null;
  const coincidencia = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!coincidencia) return null;
  const anio = Number(coincidencia[1]);
  const mes = Number(coincidencia[2]);
  const dia = Number(coincidencia[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  return { dia, mes, anio };
}

/** Fecha en texto chileno; el rango se condensa cuando comparte mes y año. */
function fechaChilena(viaje: ViajeRecord): string {
  const salida = fechaParseada(viaje.fechaSalida);
  const regreso = fechaParseada(viaje.fechaRegreso);
  const fecha = salida ?? fechaParseada(viaje.fecha);
  if (!fecha) return viaje.fecha || "Fecha no informada por la fuente";

  let base: string;
  if (salida && regreso) {
    base = salida.anio === regreso.anio && salida.mes === regreso.mes
      ? `${salida.dia} al ${regreso.dia} de ${MESES[salida.mes - 1]} de ${salida.anio}`
      : `${salida.dia} de ${MESES[salida.mes - 1]} de ${salida.anio} al ${regreso.dia} de ${MESES[regreso.mes - 1]} de ${regreso.anio}`;
  } else {
    base = `${fecha.dia} de ${MESES[fecha.mes - 1]} de ${fecha.anio}`;
  }
  if (typeof viaje.duracionDias === "number" && Number.isFinite(viaje.duracionDias) && viaje.duracionDias > 0) {
    base += ` · ${viaje.duracionDias} ${viaje.duracionDias === 1 ? "día" : "días"} calendario`;
  }
  return base;
}

function destinoDe(viaje: ViajeRecord): string {
  return textoONoInformado(viaje.destinoNormalizado ?? viaje.destinoOriginal ?? viaje.destino);
}

function motivoDe(viaje: ViajeRecord): string | null {
  const motivo = viaje.motivoExplicado ?? viaje.motivoOriginal;
  return typeof motivo === "string" && motivo.trim() ? normalizarTexto(motivo) : null;
}

function financiamientoTexto(viaje: ViajeRecord): string {
  if (viaje.financiador && viaje.financiadorTipo !== "no_informado") {
    const tipo = viaje.financiadorTipo === "fiscal" ? "recursos fiscales" : "financiamiento externo";
    return `${normalizarTexto(viaje.financiador)} · ${tipo}`;
  }
  return "No informado por la fuente";
}

function montoTexto(viaje: ViajeRecord): string {
  if (typeof viaje.montoClp === "number" && Number.isFinite(viaje.montoClp)) {
    return `${formatCLP(viaje.montoClp)} — ${NATURALEZAS[viaje.naturalezaMonto] ?? "Monto informado"}`;
  }
  const estado = ESTADOS_SIN_MONTO[viaje.montoEstado] ?? "no informado por la fuente";
  if (viaje.naturalezaMonto === "pasaje") {
    return `Valor del pasaje · ${estado.charAt(0).toUpperCase()}${estado.slice(1)}`;
  }
  return `Monto ${estado}`;
}

function porAnio(registros: ViajeRecord[]): [string, ViajeRecord[]][] {
  const grupos = new Map<string, ViajeRecord[]>();
  for (const viaje of [...registros].sort((a, b) =>
    String(b.fechaSalida ?? b.fecha).localeCompare(String(a.fechaSalida ?? a.fecha)) || a.id.localeCompare(b.id))) {
    const lista = grupos.get(anioDe(viaje));
    if (lista) lista.push(viaje);
    else grupos.set(anioDe(viaje), [viaje]);
  }
  return [...grupos.entries()];
}

export default function AuthorityViajes({ nombreCompleto, registrosPublicados, fuentesPublicadas }: Props) {
  const { fuentesViajes, viajesParaPolitico } = useMemo(() => crearConsultaViajes({ generatedAt: "", sources: fuentesPublicadas, records: registrosPublicados }), [registrosPublicados, fuentesPublicadas]);
  const registros = useMemo(() => viajesParaPolitico(nombreCompleto), [nombreCompleto, viajesParaPolitico]);
  const camara = useMemo(() => camaraParaPolitico(nombreCompleto), [nombreCompleto]);
  const selectorAnio = useId();
  const selectorTipo = useId();
  const selectorFinanciador = useId();
  const [anio, setAnio] = useState("todos");
  const [grupo, setGrupo] = useState("todos");
  const [financiador, setFinanciador] = useState("todos");

  const anios = useMemo(
    () => [...new Set(registros.map(anioDe))].sort((a, b) => b.localeCompare(a)),
    [registros],
  );
  const tipos = useMemo(
    () => GRUPOS.filter(({ clave }) => registros.some((viaje) => viaje.grupoVisual === clave)),
    [registros],
  );
  const financiadores = useMemo(
    () => [...new Set(registros.map((viaje) => viaje.financiador || "no_informado"))]
      .sort((a, b) => normalizarTexto(a).localeCompare(normalizarTexto(b), "es-CL")),
    [registros],
  );

  const filtrados = useMemo(
    () => filtrarViajes(registros, anio, grupo, financiador),
    [registros, anio, grupo, financiador],
  );

  const resumen = useMemo(() => resumenViajes(filtrados), [filtrados]);
  const lectura = useMemo(() => lecturaViajes(filtrados, resumen), [filtrados, resumen]);

  const secciones = useMemo(() => [
    {
      clave: "misiones",
      etiqueta: "Misiones internacionales",
      registros: filtrados.filter((viaje) => viaje.grupoVisual === "mision_internacional"),
    },
    {
      clave: "nacionales",
      etiqueta: "Viajes y pasajes nacionales",
      registros: filtrados.filter((viaje) => viaje.grupoVisual !== "mision_internacional"),
    },
  ].map((seccion) => ({ ...seccion, anios: porAnio(seccion.registros) }))
    .filter((seccion) => seccion.anios.length > 0), [filtrados]);

  const indicadores = useMemo(() => {
    const items: { etiqueta: string; valor: string; contexto: string }[] = [];
    if (resumen.misionesInternacionales > 0) {
      items.push({
        etiqueta: "Misiones internacionales",
        valor: String(resumen.misionesInternacionales),
        contexto: "Hechos registrados como misión internacional.",
      });
    }
    if (resumen.viajesNacionales > 0) {
      items.push({
        etiqueta: "Viajes nacionales",
        valor: String(resumen.viajesNacionales),
        contexto: "Desplazamientos dentro de Chile.",
      });
    }
    if (resumen.pasajesInformados > 0) {
      items.push({
        etiqueta: "Pasajes nacionales",
        valor: String(resumen.pasajesInformados),
        contexto: "Pasajes registrados; la fuente no informa su valor.",
      });
    }
    const total = resumen.montosPorNaturaleza?.viatico?.total;
    if (typeof total === "number" && Number.isFinite(total) && total > 0) {
      const conViatico = filtrados.filter((viaje) => viaje.naturalezaMonto === "viatico"
        && typeof viaje.montoClp === "number" && Number.isFinite(viaje.montoClp));
      const misiones = new Set(conViatico
        .filter((viaje) => viaje.grupoVisual === "mision_internacional").map((viaje) => viaje.id)).size;
      const base = misiones > 0
        ? `${misiones} ${misiones === 1 ? "misión" : "misiones"}`
        : `${conViatico.length} ${conViatico.length === 1 ? "registro" : "registros"}`;
      items.push({
        etiqueta: "Total de viáticos informados",
        valor: formatCLP(total),
        contexto: `Suma de viáticos informados para ${base}. No incluye el costo de los pasajes.`,
      });
    }
    return items;
  }, [filtrados, resumen]);

  const fuenteReferencia = useMemo(() => {
    const preferida = camara === "camara" ? "camara_viajes"
      : camara === "senado" ? "senado_misiones"
        : [...new Set(registros.map((viaje) => viaje.fuente))]
          .sort((a, b) => registros.filter((viaje) => viaje.fuente === b).length
            - registros.filter((viaje) => viaje.fuente === a).length)[0];
    return fuentesViajes.find((fuente) => fuente.fuente === preferida) ?? null;
  }, [camara, registros, fuentesViajes]);

  return (
    <section id="viajes-misiones" className={styles.panel} aria-labelledby="viajes-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Registro público de viajes y misiones</span>
          <h3 id="viajes-title" className={styles.title}>Viajes y misiones declaradas</h3>
        </div>
      </div>

      <div className={styles.filters}>
        <label htmlFor={selectorAnio} className={styles.field}>
          <span className={styles.fieldLabel}>Año</span>
          <select id={selectorAnio} className={styles.select} value={anio} onChange={(evento) => setAnio(evento.target.value)}>
            <option value="todos">Todos los años</option>
            {anios.map((valor) => <option key={valor} value={valor}>{valor}</option>)}
          </select>
        </label>
        <label htmlFor={selectorTipo} className={styles.field}>
          <span className={styles.fieldLabel}>Tipo de desplazamiento</span>
          <select id={selectorTipo} className={styles.select} value={grupo} onChange={(evento) => setGrupo(evento.target.value)}>
            <option value="todos">Todos los tipos</option>
            {tipos.map(({ clave, etiqueta }) => (
              <option key={clave} value={clave}>{etiqueta}</option>
            ))}
          </select>
        </label>
        <label htmlFor={selectorFinanciador} className={styles.field}>
          <span className={styles.fieldLabel}>Financiamiento</span>
          <select id={selectorFinanciador} className={styles.select} value={financiador} onChange={(evento) => setFinanciador(evento.target.value)}>
            <option value="todos">Todos los financiamientos</option>
            {financiadores.map((valor) => (
              <option key={valor} value={valor}>
                {valor === "no_informado" ? "No informado" : normalizarTexto(valor)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {indicadores.length > 0 && (
        <ul className={styles.indicators} aria-label="Indicadores del corte seleccionado">
          {indicadores.map((indicador) => (
            <li key={indicador.etiqueta} className={styles.indicator}>
              <span className={styles.indicatorLabel}>{indicador.etiqueta}</span>
              <strong className={styles.indicatorValue}>{indicador.valor}</strong>
              <span className={styles.indicatorDetail}>{indicador.contexto}</span>
            </li>
          ))}
        </ul>
      )}

      {secciones.length === 0 ? (
        <p className={styles.muted}>No hay registros para los filtros seleccionados.</p>
      ) : (
        <div className={styles.groups}>
          {secciones.map((seccion) => (
            <section key={seccion.clave} className={styles.group} aria-labelledby={`seccion-viajes-${seccion.clave}`}>
              <h4 id={`seccion-viajes-${seccion.clave}`} className={styles.groupTitle}>{seccion.etiqueta}</h4>
              {seccion.anios.map(([claveAnio, viajes]) => (
                <section key={`${seccion.clave}-${claveAnio}`} className={styles.year} aria-label={`${seccion.etiqueta} de ${claveAnio}`}>
                  <h5 className={styles.yearTitle}>{claveAnio}</h5>
                  <ul className={styles.records}>
                    {viajes.map((viaje) => {
                      const motivo = motivoDe(viaje);
                      return (
                        <li key={viaje.id} className={styles.record}>
                          <div className={styles.recordHead}>
                            <h6 className={styles.destination}>{destinoDe(viaje)}</h6>
                            <span className={styles.kind}>
                              {GRUPOS.find(({ clave }) => clave === viaje.grupoVisual)?.etiqueta ?? "Desplazamiento"}
                            </span>
                          </div>
                          <p className={styles.meta}>{fechaChilena(viaje)}</p>
                          {motivo && <p className={styles.motivo}>{motivo}</p>}
                          <p className={styles.line}>Monto: {montoTexto(viaje)}</p>
                          <p className={styles.line}>Financiamiento: {financiamientoTexto(viaje)}</p>
                          <div className={styles.recordFoot}>
                            {viaje.url ? (
                              <a href={viaje.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                                Ver registro oficial ↗
                              </a>
                            ) : (
                              <span className={styles.fine}>{SIN_ENLACE_DIRECTO}</span>
                            )}
                            <details className={styles.details}>
                              <summary>Ver texto original y procedencias</summary>
                              {viaje.motivoOriginal && (
                                <p className={styles.original}>Motivo original: {viaje.motivoOriginal}</p>
                              )}
                              {viaje.destinoOriginal && (
                                <p className={styles.original}>Destino original: {viaje.destinoOriginal}</p>
                              )}
                              {viaje.fuentes.length > 0 && (
                                <>
                                  <p className={styles.fine}>Procedencias:</p>
                                  <ul className={styles.provenanceList}>
                                  {viaje.fuentes.map((procedencia) => (
                                    <li key={`${procedencia.fuente}-${procedencia.idFuente}`}>
                                      {procedencia.url ? (
                                        <a href={procedencia.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                                          {FUENTES[procedencia.fuente] ?? normalizarTexto(procedencia.fuente)} · {procedencia.idFuente} ↗
                                        </a>
                                      ) : (
                                        <span className={styles.fine}>
                                          {FUENTES[procedencia.fuente] ?? normalizarTexto(procedencia.fuente)} · {SIN_ENLACE_DIRECTO}
                                        </span>
                                      )}
                                      {procedencia.duplicadoDe ? ` · procedencia de ${procedencia.duplicadoDe}` : ""}
                                    </li>
                                  ))}
                                  </ul>
                                </>
                              )}
                              {viaje.duplicadoDe.length > 0 && (
                                <p className={styles.fine}>
                                  Registros relacionados: {viaje.duplicadoDe.join(", ")}. Este hecho se cuenta una sola vez.
                                </p>
                              )}
                            </details>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </section>
          ))}
        </div>
      )}

      {lectura.parrafos.length > 0 && (
        <section className={styles.lectura} aria-labelledby="lectura-viajes-title">
          <span className={styles.lecturaEyebrow}>Lectura de El Cambiómetro</span>
          <h4 id="lectura-viajes-title" className={styles.lecturaTitle}>Lo que muestran los registros</h4>
          {lectura.parrafos.map((parrafo) => (
            <article key={parrafo.titulo} className={styles.lecturaParrafo}>
              <h5 className={styles.lecturaParrafoTitle}>{parrafo.titulo}</h5>
              <p className={styles.lecturaTexto}>{parrafo.texto}</p>
            </article>
          ))}
          {lectura.metricas.length > 0 && (
            <details className={styles.details}>
              <summary>Ver cómo se calculó</summary>
              <ul className={styles.metricas}>
                {lectura.metricas.map((metrica) => (
                  <li key={metrica.etiqueta} className={styles.metrica}>
                    <span className={styles.metricaEtiqueta}>{metrica.etiqueta}: {metrica.valor}</span>
                    <span className={styles.fine}>{metrica.formula}</span>
                    {metrica.registros.length > 0 && (
                      <span className={styles.fine}>Registros: {metrica.registros.join(" · ")}</span>
                    )}
                  </li>
                ))}
              </ul>
              <p className={styles.fine}>Un viático no es el valor del pasaje.</p>
            </details>
          )}
        </section>
      )}

      {fuenteReferencia && (
        <p className={styles.sourceNote}>
          <a href={fuenteReferencia.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
            Fuente oficial: {FUENTES[fuenteReferencia.fuente] ?? normalizarTexto(fuenteReferencia.fuente)} ↗
          </a>
        </p>
      )}
    </section>
  );
}
