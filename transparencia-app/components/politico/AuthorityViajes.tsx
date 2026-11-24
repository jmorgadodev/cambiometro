"use client";

import { useId, useMemo, useState } from "react";
import SourceLink from "@/components/data/SourceLink";
import { formatCLP } from "@/lib/format";
import {
  fuentesViajes,
  resumenViajes,
  viajesParaPolitico,
  type EstadoMontoViaje,
  type NaturalezaMonto,
  type TipoViaje,
  type ViajeRecord,
} from "@/lib/ficha-viajes";
import styles from "./AuthorityViajes.module.css";

interface Props {
  nombreCompleto: string;
}

const TIPOS: Record<TipoViaje, string> = {
  mision_internacional: "Misión internacional",
  viaje_transparencia_lobby: "Viaje de transparencia y lobby",
  pasaje_aereo_nacional: "Pasaje aéreo nacional",
  otro_desplazamiento: "Otro desplazamiento",
};

const NATURALEZAS: Record<NaturalezaMonto, string> = {
  viatico: "Viático",
  costo_total: "Costo total de la misión",
  pasaje: "Valor del pasaje",
  alojamiento: "Alojamiento",
  otro: "Otro monto informado",
  no_informado: "Naturaleza no informada",
};

const ESTADOS_MONTO: Record<EstadoMontoViaje, string> = {
  informado: "Monto informado",
  informado_cero: "Monto informado en cero",
  no_publicado: "No publicado por la fuente",
  no_disponible: "No disponible en la fuente",
  reservado: "Reservado",
};

const FUENTES: Record<string, string> = {
  senado_misiones: "Misiones del Senado",
  senado_pasajes: "Pasajes del Senado",
  senado_viaticos: "Viáticos del Senado",
  camara_viajes: "Viajes de la Cámara de Diputados",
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

function anioDe(viaje: ViajeRecord): string {
  const candidato = String(viaje.periodo ?? viaje.fecha ?? "").slice(0, 4);
  return /^\d{4}$/.test(candidato) ? candidato : "Sin año informado";
}

export default function AuthorityViajes({ nombreCompleto }: Props) {
  const registros = useMemo(() => viajesParaPolitico(nombreCompleto), [nombreCompleto]);
  const selectorAnio = useId();
  const selectorTipo = useId();
  const selectorFinanciador = useId();
  const [anio, setAnio] = useState("todos");
  const [tipo, setTipo] = useState("todos");
  const [financiador, setFinanciador] = useState("todos");

  const anios = useMemo(
    () => [...new Set(registros.map(anioDe))].sort((a, b) => b.localeCompare(a)),
    [registros],
  );
  const tipos = useMemo(
    () => [...new Set(registros.map((viaje) => viaje.tipo))].sort((a, b) => TIPOS[a].localeCompare(TIPOS[b], "es-CL")),
    [registros],
  );
  const financiadores = useMemo(
    () => [...new Set(registros.map((viaje) => viaje.financiador || "no_informado"))]
      .sort((a, b) => normalizarTexto(a).localeCompare(normalizarTexto(b), "es-CL")),
    [registros],
  );

  const filtrados = useMemo(() => registros.filter((viaje) => (
    (anio === "todos" || anioDe(viaje) === anio)
    && (tipo === "todos" || viaje.tipo === tipo)
    && (financiador === "todos" || (viaje.financiador || "no_informado") === financiador)
  )), [registros, anio, tipo, financiador]);

  const resumen = useMemo(() => resumenViajes(filtrados), [filtrados]);
  const porAnio = useMemo(() => {
    const grupos = new Map<string, ViajeRecord[]>();
    for (const viaje of [...filtrados].sort((a, b) => b.fecha.localeCompare(a.fecha))) {
      const clave = anioDe(viaje);
      const lista = grupos.get(clave);
      if (lista) lista.push(viaje);
      else grupos.set(clave, [viaje]);
    }
    return [...grupos.entries()];
  }, [filtrados]);

  const montos = Object.entries(resumen.montosPorNaturaleza)
    .sort(([a], [b]) => a.localeCompare(b, "es-CL"))
    .filter(([, dato]) => dato.registrosConMonto > 0 || dato.total !== null);
  const bloqueadas = fuentesViajes.filter((fuente) => fuente.estado === "bloqueado");

  return (
    <section id="viajes-misiones" className={styles.panel} aria-labelledby="viajes-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Registro público de viajes y misiones</span>
          <h3 id="viajes-title" className={styles.title}>Viajes y misiones declaradas</h3>
        </div>
        <span className={styles.count}>
          {resumen.count} {resumen.count === 1 ? "registro único publicado" : "registros únicos publicados"}
        </span>
      </div>

      <p className={styles.notice}>
        El monto de una misión corresponde al costo informado por la fuente y <strong>no es el valor del pasaje aéreo</strong>.
        Los viáticos, los costos totales y los pasajes se presentan por separado y no se suman entre sí.
      </p>

      <div className={styles.filters}>
        <label htmlFor={selectorAnio} className={styles.field}>
          <span className={styles.fieldLabel}>Año</span>
          <select id={selectorAnio} className={styles.select} value={anio} onChange={(evento) => setAnio(evento.target.value)}>
            <option value="todos">Todos los años</option>
            {anios.map((valor) => <option key={valor} value={valor}>{valor}</option>)}
          </select>
        </label>
        <label htmlFor={selectorTipo} className={styles.field}>
          <span className={styles.fieldLabel}>Tipo de viaje</span>
          <select id={selectorTipo} className={styles.select} value={tipo} onChange={(evento) => setTipo(evento.target.value)}>
            <option value="todos">Todos los tipos</option>
            {tipos.map((valor) => <option key={valor} value={valor}>{TIPOS[valor]}</option>)}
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

      <ul className={styles.indicators} aria-label="Indicadores por naturaleza de monto">
        {montos.map(([naturaleza, dato]) => (
          <li key={naturaleza} className={styles.indicator}>
            <span className={styles.indicatorLabel}>{NATURALEZAS[naturaleza as NaturalezaMonto] ?? normalizarTexto(naturaleza)}</span>
            <strong className={styles.indicatorValue}>
              {dato.total === null ? "Sin monto informado" : formatCLP(dato.total)}
            </strong>
            <span className={styles.indicatorDetail}>
              {dato.registrosConMonto} {dato.registrosConMonto === 1 ? "registro con monto" : "registros con monto"}
            </span>
          </li>
        ))}
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Registros sin monto</span>
          <strong className={styles.indicatorValue}>{resumen.registrosSinMonto}</strong>
          <span className={styles.indicatorDetail}>La ausencia no se cuenta como cero.</span>
        </li>
      </ul>

      {bloqueadas.length > 0 && (
        <p role="status" className={styles.warning}>
          {bloqueadas.map((fuente) => (
            `${FUENTES[fuente.fuente] ?? normalizarTexto(fuente.fuente)}: fuente bloqueada (${fuente.motivo ?? "estado no disponible"}), ${fuente.registros} registros.`
          )).join(" ")} No se inventan registros para las fuentes no accesibles.
        </p>
      )}

      {porAnio.length === 0 ? (
        <p className={styles.muted}>
          Sin registros para los filtros seleccionados. Esto no implica que no existan viajes: consulta la fuente oficial antes
          de concluirlo.
          <SourceLink href="https://www.camara.cl/transparencia/" target="_blank" rel="noopener noreferrer" className={styles.source}>
            Ver transparencia oficial ↗
          </SourceLink>
        </p>
      ) : (
        <div className={styles.groups}>
          {porAnio.map(([claveAnio, viajes]) => (
            <section key={claveAnio} className={styles.group} aria-labelledby={`viajes-${claveAnio}`}>
              <h4 id={`viajes-${claveAnio}`} className={styles.groupTitle}>{claveAnio}</h4>
              <ul className={styles.records}>
                {viajes.map((viaje) => (
                  <li key={viaje.id} className={styles.record}>
                    <div className={styles.recordHead}>
                      <span className={styles.date}>{viaje.fecha || "Sin fecha informada"}</span>
                      <span className={styles.tag}>{TIPOS[viaje.tipo] ?? normalizarTexto(viaje.tipo)}</span>
                      <span className={styles.destination}>{textoONoInformado(viaje.destinoNormalizado ?? viaje.destinoOriginal)}</span>
                    </div>
                    <p className={styles.line}>
                      Desplazamiento: {TIPOS[viaje.tipo] ?? normalizarTexto(viaje.tipo)} ·
                      {" "}financiador: {textoONoInformado(viaje.financiador)} ·
                      {" "}{viaje.financiadorTipo === "fiscal" ? "recursos fiscales"
                        : viaje.financiadorTipo === "externo" ? "financiamiento externo" : "financiamiento no informado"}
                    </p>
                    <p className={styles.line}>Motivo explicado: {textoONoInformado(viaje.motivoExplicado ?? viaje.motivoOriginal)}</p>
                    <p className={styles.line}>
                      Monto: {typeof viaje.montoClp === "number" && Number.isFinite(viaje.montoClp)
                        ? formatCLP(viaje.montoClp)
                        : ESTADOS_MONTO[viaje.montoEstado]}
                      {" · "}{NATURALEZAS[viaje.naturalezaMonto] ?? normalizarTexto(viaje.naturalezaMonto)}
                      {" · "}{ESTADOS_MONTO[viaje.montoEstado]}
                    </p>
                    {(viaje.destinoOriginal || viaje.motivoOriginal) && (
                      <details className={styles.details}>
                        <summary>Ver texto original de la fuente</summary>
                        {viaje.destinoOriginal && (
                          <p className={styles.line}>Destino original: {normalizarTexto(viaje.destinoOriginal)}</p>
                        )}
                        {viaje.motivoOriginal && (
                          <p className={styles.line}>Motivo original: {normalizarTexto(viaje.motivoOriginal)}</p>
                        )}
                      </details>
                    )}
                    <div className={styles.provenance}>
                      <span className={styles.fine}>Procedencias (el registro se cuenta una sola vez):</span>
                      <ul className={styles.provenanceList}>
                        {viaje.fuentes.map((procedencia) => (
                          <li key={`${procedencia.fuente}-${procedencia.idFuente}`}>
                            <SourceLink href={procedencia.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                              {FUENTES[procedencia.fuente] ?? normalizarTexto(procedencia.fuente)} · {procedencia.idFuente} ↗
                            </SourceLink>
                            {procedencia.duplicadoDe ? ` · duplicado de ${procedencia.duplicadoDe}` : ""}
                          </li>
                        ))}
                      </ul>
                      {viaje.duplicadoDe.length > 0 && (
                        <span className={styles.fine}>
                          {viaje.duplicadoDe.length} {viaje.duplicadoDe.length === 1 ? "registro absorbido" : "registros absorbidos"}:
                          {" "}{viaje.duplicadoDe.join(", ")}. No se cuentan como viajes adicionales.
                        </span>
                      )}
                      <SourceLink href={viaje.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                        Ver origen ↗
                      </SourceLink>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className={styles.note}>
        Deduplicación: cada hecho se cuenta una vez y se enumeran todas sus procedencias. Los registros sin monto conservan su
        estado; un valor ausente nunca se transforma en cero ni se suma a otra naturaleza. Cada registro mantiene su período.
      </p>
    </section>
  );
}
