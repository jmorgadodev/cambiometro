import SourceLink from "@/components/data/SourceLink";
import { formatCLP } from "@/lib/format";
import { probidadParaPolitico, resumenProbidad, type RegistroProbidad } from "@/lib/ficha-probidad";
import styles from "./AuthorityProbidad.module.css";

type ProbidadRecord = NonNullable<ReturnType<typeof probidadParaPolitico>>;

interface Categoria {
  label: string;
  total: number | null;
  count: number;
}

/** Suma sólo los montos efectivamente declarados; la ausencia nunca se convierte en cero. */
function sumaCampo<T>(items: readonly T[] | undefined, campo: (item: T) => number | null): { total: number | null; count: number } {
  const filas = Array.isArray(items) ? items : [];
  const montos = filas.map(campo).filter((monto): monto is number => typeof monto === "number" && Number.isFinite(monto));
  return {
    total: montos.length ? montos.reduce((suma, monto) => suma + monto, 0) : null,
    count: filas.length,
  };
}

function mostrarCategoria({ total, count }: Categoria): string {
  if (total !== null) return `${formatCLP(total)}${count > 1 ? ` · ${count} registros` : ""}`;
  return count > 0
    ? `Sin monto publicado (${count} ${count === 1 ? "registro" : "registros"})`
    : "Sin registros declarados";
}

function mostrarTotal(valor: number | null): string {
  return valor === null ? "No calculable con los datos publicados" : formatCLP(valor);
}

function valorTexto(valor: string | null | undefined): string | null {
  return typeof valor === "string" && valor.trim() ? valor.trim() : null;
}

function urlBusquedaOficial(nombreCompleto: string): string {
  return `https://www.infoprobidad.cl/Resultados?busqueda=${encodeURIComponent(nombreCompleto)}`;
}

function categoriasDe(registro: RegistroProbidad): Categoria[] {
  const activos = registro.activos;
  return [
    { label: "Inmuebles", ...sumaCampo(activos.inmuebles, (item) => item.avaluoFiscal) },
    { label: "Vehículos", ...sumaCampo(activos.vehiculos, (item) => item.avaluoFiscal) },
    { label: "Acciones", ...sumaCampo(activos.acciones, (item) => item.valor) },
    { label: "Valores", ...sumaCampo(activos.valores, (item) => item.valor) },
    { label: "Derechos de agua", ...sumaCampo(activos.derechosAgua, () => null) },
    { label: "Concesiones", ...sumaCampo(activos.concesiones, () => null) },
    { label: "Mandatos", ...sumaCampo(activos.mandatos, (item) => item.valor) },
  ];
}

export default function AuthorityProbidad({ registro, nombreCompleto, urlPortalOficial }: {
  registro: ProbidadRecord | null;
  nombreCompleto: string;
  urlPortalOficial?: string | null;
}) {
  const portal = urlPortalOficial || urlBusquedaOficial(nombreCompleto);
  if (!registro) {
    return (
      <section id="declaracion-probidad" className={styles.panel} aria-labelledby="probidad-title">
        <span className={styles.eyebrow}>Patrimonio e intereses</span>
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

  const resumen = resumenProbidad(registro) ?? {
    totalActivosDeclarados: null,
    totalPasivosDeclarados: null,
    netoDerivado: null,
    esCalculoPropio: true as const,
    montosNoDeclarados: 0,
  };
  const categorias = categoriasDe(registro);
  const intereses = Array.isArray(registro.intereses) ? registro.intereses.length : 0;
  const datosPersonales = [
    { label: "Profesión", value: valorTexto(registro.profesion) },
    { label: "Formación", value: valorTexto(registro.formacion) },
    { label: "Estado civil", value: valorTexto(registro.estadoCivil) },
    { label: "Régimen patrimonial", value: valorTexto(registro.regimenPatrimonial) },
  ].filter((item): item is { label: string; value: string } => item.value !== null);
  const reservados = typeof registro.reservadoFieldsCount === "number" ? registro.reservadoFieldsCount : 0;

  return (
    <section id="declaracion-probidad" className={styles.panel} aria-labelledby="probidad-title">
      <div className={styles.head}>
        <div>
          <span className={styles.eyebrow}>Declaración pública · Ley 20.880</span>
          <h3 id="probidad-title" className={styles.title}>{registro.nombreCompleto || nombreCompleto}</h3>
          <p className={styles.meta}>
            {registro.cargo ? `${registro.cargo} · ` : ""}
            Fecha de la declaración: {registro.fecha || "No informada por la fuente"}
            {registro.tipoDeclaracion ? ` · ${registro.tipoDeclaracion}` : ""}
          </p>
        </div>
        <SourceLink href={registro.urlOficial || portal} target="_blank" rel="noopener noreferrer" className={styles.source}>
          Fuente oficial: InfoProbidad ↗
        </SourceLink>
      </div>

      <div className={styles.totals} aria-label="Resumen de la declaración">
        <div className={styles.totalCard}>
          <span className={styles.label}>Total activos declarados</span>
          <strong className={styles.amount}>{mostrarTotal(resumen.totalActivosDeclarados)}</strong>
        </div>
        <div className={styles.totalCard}>
          <span className={styles.label}>Total pasivos declarados</span>
          <strong className={styles.amount}>{mostrarTotal(resumen.totalPasivosDeclarados)}</strong>
        </div>
        <div className={styles.totalCard}>
          <span className={styles.label}>Neto derivado (cálculo propio)</span>
          <strong className={styles.amount}>{mostrarTotal(resumen.netoDerivado)}</strong>
          <span className={styles.fine}>Cálculo propio a partir de los montos publicados; no es una cifra certificada por la fuente.</span>
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.block}>
          <h4 className={styles.blockTitle}>Activos declarados por categoría</h4>
          <ul className={styles.list}>
            {categorias.map((categoria) => (
              <li key={categoria.label} className={styles.listRow}>
                <span>{categoria.label}</span>
                <span className={styles.amountSmall}>{mostrarCategoria(categoria)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.block}>
          <h4 className={styles.blockTitle}>Pasivos y vínculos declarados</h4>
          <ul className={styles.list}>
            <li className={styles.listRow}>
              <span>Pasivo global</span>
              <span className={styles.amountSmall}>
                {registro.pasivos?.montoGlobal === null || registro.pasivos?.montoGlobal === undefined
                  ? "No publicado por la fuente"
                  : formatCLP(registro.pasivos.montoGlobal)}
              </span>
            </li>
            <li className={styles.listRow}>
              <span>Deudas</span>
              <span className={styles.amountSmall}>
                {registro.pasivos?.deudas?.length
                  ? `${registro.pasivos.deudas.length} ${registro.pasivos.deudas.length === 1 ? "deuda informada" : "deudas informadas"}`
                  : "Sin registros declarados"}
              </span>
            </li>
            <li className={styles.listRow}>
              <span>Intereses</span>
              <span className={styles.amountSmall}>
                {intereses ? `${intereses} ${intereses === 1 ? "interés declarado" : "intereses declarados"}` : "Sin registros declarados"}
              </span>
            </li>
            <li className={styles.listRow}>
              <span>Familiares declarados</span>
              <span className={styles.amountSmall}>{registro.familiaresCount}</span>
            </li>
          </ul>
          <p className={styles.fine}>El registro publica sólo el conteo de familiares; no se muestran nombres ni RUN.</p>
          {reservados > 0 && (
            <p className={styles.reserved}>
              {reservados} {reservados === 1 ? "campo figura" : "campos figuran"} como RESERVADO en la fuente oficial; su contenido no se publica ni se estima.
            </p>
          )}
        </div>
      </div>

      {datosPersonales.length > 0 && (
        <dl className={styles.details}>
          {datosPersonales.map((item) => (
            <div key={item.label} className={styles.detail}>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {resumen.montosNoDeclarados > 0 && (
        <p role="status" className={styles.warning}>
          {resumen.montosNoDeclarados} {resumen.montosNoDeclarados === 1 ? "monto no fue declarado" : "montos no fueron declarados"} por la fuente;
          no se cuentan como cero y por eso los totales son parciales.
        </p>
      )}
      <p className={styles.notice}>
        Los montos conservan la fecha y el tipo de declaración informados. Un valor ausente no equivale a cero y las cifras
        se presentan según la categoría declarada, sin sumar períodos distintos.
      </p>
    </section>
  );
}
