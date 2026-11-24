import SourceLink from "@/components/data/SourceLink";
import { formatCLP } from "@/lib/format";
import { viajesParaPolitico, resumenViajes } from "@/lib/ficha-viajes";
import styles from "./AuthorityViajes.module.css";

type ViajeRecord = NonNullable<ReturnType<typeof viajesParaPolitico>>[number];

function texto(valor: unknown): string {
  if (typeof valor === "string" && valor.trim()) return valor.trim();
  if (typeof valor === "number" && Number.isFinite(valor)) return String(valor);
  return "No informado por la fuente";
}

export default function AuthorityViajes({ registros }: { registros: ViajeRecord[] }) {
  const resumen = resumenViajes(registros);
  const filas = [...registros].sort((a, b) => texto(b.fecha).localeCompare(texto(a.fecha)));
  const porFuente = Object.entries(resumen.porFuente ?? {}).sort(([a], [b]) => a.localeCompare(b, "es-CL"));

  return (
    <section id="viajes-misiones" className={styles.panel} aria-labelledby="viajes-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Registro público de viajes y misiones</span>
          <h3 id="viajes-title" className={styles.title}>Viajes y misiones declaradas</h3>
        </div>
        {resumen.count > 0 && (
          <span className={styles.count}>
            {resumen.count} {resumen.count === 1 ? "registro publicado" : "registros publicados"}
          </span>
        )}
      </div>

      <p className={styles.notice}>
        El monto publicado corresponde al costo de la misión informado por la fuente y <strong>no es el valor del pasaje aéreo</strong>.
        Cada registro conserva su fuente y su período; no se suman períodos distintos ni se interpreta un monto ausente como cero.
      </p>

      <div className={styles.summary} aria-label="Resumen de viajes publicados">
        <div className={styles.summaryCard}>
          <span className={styles.label}>Montos informados (suma simple de registros)</span>
          <strong className={styles.amount}>
            {resumen.totalPublicado === null ? "No calculable con los datos publicados" : formatCLP(resumen.totalPublicado)}
          </strong>
          <span className={styles.fine}>No constituye un total por período ni es comparable entre ejercicios.</span>
        </div>
        {porFuente.map(([fuente, cantidad]) => (
          <div key={fuente} className={styles.summaryCard}>
            <span className={styles.label}>Fuente: {fuente}</span>
            <strong className={styles.amount}>{cantidad}</strong>
            <span className={styles.fine}>{cantidad === 1 ? "registro" : "registros"} de esta fuente.</span>
          </div>
        ))}
      </div>

      {resumen.count > 0 && resumen.montosCompletos === false && (
        <p role="status" className={styles.warning}>
          No todos los registros publican un monto. Los valores no informados se muestran como «No publicado por la fuente» y
          no se incluyen en la suma; por eso el resumen de montos es incompleto.
        </p>
      )}

      {filas.length === 0 ? (
        <p className={styles.muted}>
          No se encontraron registros de viajes con coincidencia suficiente para este nombre en el corte consultado.
          Consulta directamente el registro oficial antes de concluir que no existen viajes.
          <SourceLink href="https://www.camara.cl/transparencia/" target="_blank" rel="noopener noreferrer" className={styles.source}>
            Ver transparencia oficial ↗
          </SourceLink>
        </p>
      ) : (
        <div id="seccion-viajes-misiones" className={styles.tableScroll}>
          <table className={styles.table}>
            <caption className={styles.caption}>Viajes y misiones según los portales oficiales consultados.</caption>
            <thead>
              <tr>
                {["Fuente", "Fecha", "Destino", "Objeto", "Financiado por", "Monto de la misión", "Período", "Registro"].map((label) => (
                  <th key={label} scope="col">{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filas.map((viaje) => {
                const monto = typeof viaje.montoClp === "number" && Number.isFinite(viaje.montoClp)
                  ? formatCLP(viaje.montoClp)
                  : "No publicado por la fuente";
                return (
                  <tr key={viaje.id || `${viaje.nombre}-${viaje.fecha}-${viaje.destino}`}>
                    <td>{texto(viaje.fuente)}</td>
                    <td>{texto(viaje.fecha)}</td>
                    <td>{texto(viaje.destino)}</td>
                    <td>{texto(viaje.objeto)}</td>
                    <td>{texto(viaje.financiadoPor)}</td>
                    <td className={styles.amountCell}>
                      {monto}
                      {viaje.montoEstado ? <span className={styles.state}>{texto(viaje.montoEstado)}</span> : null}
                    </td>
                    <td>{texto(viaje.periodo)}</td>
                    <td>
                      {viaje.url ? (
                        <SourceLink href={viaje.url} target="_blank" rel="noopener noreferrer" className={styles.source}>
                          Ver origen ↗
                        </SourceLink>
                      ) : (
                        <span className={styles.fine}>Sin enlace publicado</span>
                      )}
                      {viaje.atribucion?.method ? (
                        <span className={styles.fine}>Atribución: {texto(viaje.atribucion.method)}{viaje.atribucion.confidence ? ` (${texto(viaje.atribucion.confidence)})` : ""}</span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
