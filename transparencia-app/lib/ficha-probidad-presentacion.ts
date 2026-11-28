import type { ItemDeclarado, MontoDeclarado } from "./ficha-probidad";
import { formatCLP } from "./format";

/** Conserva la unidad original; no convierte UF ni moneda extranjera a pesos. */
export function formatearMontoProbidad(monto: MontoDeclarado): string | null {
  if (monto.estado !== null || typeof monto.valor !== "number" || !Number.isFinite(monto.valor)) return null;
  const moneda = monto.moneda?.valor?.trim().toUpperCase();
  if (!moneda || moneda === "CLP") return formatCLP(monto.valor);
  return `${new Intl.NumberFormat("es-CL", { maximumFractionDigits: 20 }).format(monto.valor)} ${moneda}`;
}

/** Prioriza la identificación propia de cada categoría sin perder el detalle original. */
export function camposPrincipalesBien(item: ItemDeclarado): { nombre: string[]; monto: MontoDeclarado | null } {
  const registro = item as unknown as Record<string, unknown>;
  const nombres = ["razonSocial", "titulo", "emisor", "tipo", "marca", "modelo", "descripcion", "nombre", "mandatario", "fuente"]
    .map((clave) => registro[clave])
    .flatMap((campo) => campo && typeof campo === "object" && "valor" in campo && typeof campo.valor === "string"
      && (!("estado" in campo) || campo.estado === null) && campo.valor.trim() ? [campo.valor] : []);
  const monto = ["avaluoFiscal", "valor", "monto", "tasacion", "valorComercialEstimado"]
    .map((clave) => registro[clave])
    .find((campo): campo is MontoDeclarado => Boolean(campo && typeof campo === "object" && "tipoMonto" in campo));
  return { nombre: [...new Set(nombres)], monto: monto ?? null };
}
