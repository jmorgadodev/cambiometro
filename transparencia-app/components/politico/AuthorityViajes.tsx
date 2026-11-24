"use client";

import { useId, useMemo, useState } from "react";
import { camaraParaPolitico } from "@/lib/ficha-asesorias";
import {
  SIN_ENLACE_DIRECTO,
  fuentesViajes,
  resumenViajes,
  viajesParaPolitico,
  type EstadoMontoViaje,
  type GrupoVisualViaje,
  type NaturalezaMonto,
  type ViajeRecord,
} from "@/lib/ficha-viajes";
import { formatCLP } from "@/lib/format";
import styles from "./AuthorityViajes.module.css";

interface Props {
  nombreCompleto: string;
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
  senado_misiones: "Misiones internacionales del Senado",
  senado_pasajes: "Pasajes aéreos del Senado",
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

function porAnio(registros: ViajeRecord[]): [string, ViajeRecord[]][] {
  const grupos = new Map<string, ViajeRecord[]>();
  for (const viaje of [...registros].sort((a, b) =>
    String(b.fechaSalida ?? b.fecha).localeCompare(String(a.fechaSalida ?? a.fecha)))) {
    const lista = grupos.get(anioDe(viaje));
    if (lista) lista.push(viaje);
    else grupos.set(anioDe(viaje), [viaje]);
  }
  return [...grupos.entries()];
}

function fechaResumen(viaje: ViajeRecord): string {
  const partes: string[] = [];
  if (viaje.fechaSalida) partes.push(`Salida ${viaje.fechaSalida}`);
  else partes.push(viaje.fecha || "Sin fecha informada");
  if (viaje.fechaRegreso) partes.push(`Regreso ${viaje.fechaRegreso}`);
  if (typeof viaje.duracionDias === "number" && Number.isFinite(viaje.duracionDias)) {
    partes.push(`${viaje.duracionDias} ${viaje.duracionDias === 1 ? "día" : "días"}`);
  }
  return partes.join(" · ");
}

function financiamientoTexto(viaje: ViajeRecord): string {
  const tipo = viaje.financiadorTipo === "fiscal" ? "recursos fiscales"
    : viaje.financiadorTipo === "externo" ? "financiamiento externo"
      : "financiamiento no informado";
  return `${textoONoInformado(viaje.financiador)} · ${tipo}`;
}

export default function AuthorityViajes({ nombreCompleto }: Props) {
  const registros = useMemo(() => viajesParaPolitico(nombreCompleto), [nombreCompleto]);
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
  const grupos = useMemo(
    () => GRUPOS.map((grupo) => ({
      ...grupo,
      cantidad: registros.filter((viaje) => viaje.grupoVisual === grupo.clave).length,
    })),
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
  const agrupados = useMemo(() => GRUPOS.map(({ clave, etiqueta }) => ({
    clave,
    etiqueta,
    anios: porAnio(filtrados.filter((viaje) => viaje.grupoVisual === clave)),
  })).filter((seccion) => seccion.anios.length > 0), [filtrados]);

  const fuenteReferencia = useMemo(() => {
    const preferida = camara === "camara" ? "camara_viajes"
      : camara === "senado" ? "senado_misiones"
        : [...new Set(registros.map((viaje) => viaje.fuente))]
          .sort((a, b) => registros.filter((viaje) => viaje.fuente === b).length
            - registros.filter((viaje) => viaje.fuente === a).length)[0];
    return fuentesViajes.find((fuente) => fuente.fuente === preferida) ?? null;
  }, [camara, registros]);

  const limitacion = useMemo(() => {
    const aplicaCamara = camara === "camara" || (camara === null && registros.length === 0);
    if (!aplicaCamara) return null;
    const fuente = fuentesViajes.find((item) => item.fuente === "camara_viajes" && item.estado !== "publicado");
    return fuente ? "Cobertura parcial: los viajes declarados ante la Cámara de Diputados no están disponibles en este corte." : null;
  }, [camara, registros.length]);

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

      {limitacion && <p role="status" className={styles.warning}>{limitacion}</p>}

      <p className={styles.notice}>
        Un viático no equivale al costo total de una misión y el monto informado de una misión no es el valor del pasaje aéreo.
        Los grupos se presentan por separado: no se suman montos de naturaleza distinta ni se agrega un monto global.
        La ausencia de monto no se cuenta como cero.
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
          <span className={styles.fieldLabel}>Tipo de desplazamiento</span>
          <select id={selectorTipo} className={styles.select} value={grupo} onChange={(evento) => setGrupo(evento.target.value)}>
            <option value="todos">Todos los tipos</option>
            {grupos.map(({ clave, etiqueta, cantidad }) => (
              <option key={clave} value={clave} disabled={cantidad === 0}>{etiqueta}</option>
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

      <ul className={styles.indicators} aria-label="Indicadores no comparables entre sí">
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Misiones internacionales</span>
          <strong className={styles.indicatorValue}>{resumen.misionesInternacionales}</strong>
          <span className={styles.indicatorDetail}>Hechos registrados como misión.</span>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Viajes nacionales</span>
          <strong className={styles.indicatorValue}>{resumen.viajesNacionales}</strong>
          <span className={styles.indicatorDetail}>Desplazamientos dentro del país.</span>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Viáticos informados</span>
          <strong className={styles.indicatorValue}>{resumen.viaticosInformados}</strong>
          <span className={styles.indicatorDetail}>Montos de viático declarados, no costos totales.</span>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Pasajes informados</span>
          <strong className={styles.indicatorValue}>{resumen.pasajesInformados}</strong>
          <span className={styles.indicatorDetail}>Pasajes registrados; la fuente no publica su valor.</span>
        </li>
        <li className={styles.indicator}>
          <span className={styles.indicatorLabel}>Registros sin monto</span>
          <strong className={styles.indicatorValue}>{resumen.registrosSinMontos}</strong>
          <span className={styles.indicatorDetail}>La ausencia no se convierte en cero.</span>
        </li>
      </ul>
      <p className={styles.fine}>Estos indicadores cuentan hechos distintos: no son comparables entre sí ni se agregan en una sola cifra.</p>

      {agrupados.length === 0 ? (
        <p className={styles.muted}>
          Sin registros para los filtros seleccionados. Esto no implica que no existan viajes: consulta la fuente oficial antes
          de concluirlo.
        </p>
      ) : (
        <div className={styles.groups}>
          {agrupados.map((seccion) => (
            <section key={seccion.clave} className={styles.group} aria-labelledby={`viajes-${seccion.clave}`}>
              <h4 id={`viajes-${seccion.clave}`} className={styles.groupTitle}>{seccion.etiqueta}</h4>
              {seccion.anios.map(([claveAnio, viajes]) => (
                <section key={`${seccion.clave}-${claveAnio}`} className={styles.year} aria-label={`${seccion.etiqueta} de ${claveAnio}`}>
                  <h5 className={styles.yearTitle}>{claveAnio}</h5>
                  <ul className={styles.records}>
                    {viajes.map((viaje) => (
                      <li key={viaje.id} className={styles.record}>
                        <p className={styles.destination}>
                          {textoONoInformado(viaje.destinoNormalizado ?? viaje.destinoOriginal ?? viaje.destino)}
                        </p>
                        <p className={styles.meta}>{fechaResumen(viaje)}</p>
                        <p className={styles.line}>Motivo: {textoONoInformado(viaje.motivoExplicado ?? viaje.motivoOriginal)}</p>
                        <p className={styles.line}>Financiamiento: {financiamientoTexto(viaje)}</p>
                        <p className={styles.line}>
                          Monto: {typeof viaje.montoClp === "number" && Number.isFinite(viaje.montoClp)
                            ? formatCLP(viaje.montoClp)
                            : ESTADOS_MONTO[viaje.montoEstado] ?? "No informado por la fuente"}
                          {" · "}{NATURALEZAS[viaje.naturalezaMonto] ?? "Naturaleza no informada"}
                          {" · "}{ESTADOS_MONTO[viaje.montoEstado] ?? "Estado no informado"}
                        </p>
                        {(viaje.motivoOriginal || viaje.destinoOriginal) && (
                          <details className={styles.details}>
                            <summary>Ver texto original de la fuente</summary>
                            {viaje.destinoOriginal && <p className={styles.line}>Destino original: {normalizarTexto(viaje.destinoOriginal)}</p>}
                            {viaje.motivoOriginal && <p className={styles.line}>Motivo original: {normalizarTexto(viaje.motivoOriginal)}</p>}
                          </details>
                        )}
                        <div className={styles.provenance}>
                          <details className={styles.details}>
                            <summary>Procedencias y duplicados (el registro se cuenta una sola vez)</summary>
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
                                  {procedencia.duplicadoDe ? ` · duplicado de ${procedencia.duplicadoDe}` : ""}
                                </li>
                              ))}
                            </ul>
                            {viaje.duplicadoDe.length > 0 && (
                              <p className={styles.fine}>
                                {viaje.duplicadoDe.length} {viaje.duplicadoDe.length === 1 ? "registro absorbido" : "registros absorbidos"}:
                                {" "}{viaje.duplicadoDe.join(", ")}. No se cuentan como viajes adicionales.
                              </p>
                            )}
                          </details>
                          {viaje.url ? (
                            <a href={viaje.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                              Ver registro oficial ↗
                            </a>
                          ) : (
                            <span className={styles.fine}>{SIN_ENLACE_DIRECTO}</span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </section>
          ))}
        </div>
      )}

      <p className={styles.note}>
        Cada hecho deduplicado aparece una sola vez y sus procedencias se enumeran en el detalle. Los montos se muestran con su
        naturaleza y estado, sin sumarlos a otros tipos ni transformar ausencias en ceros.
      </p>
      {fuenteReferencia && (
        <p className={styles.note}>
          <a href={fuenteReferencia.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
            Fuente oficial: {FUENTES[fuenteReferencia.fuente] ?? normalizarTexto(fuenteReferencia.fuente)} ↗
          </a>
        </p>
      )}
    </section>
  );
}
