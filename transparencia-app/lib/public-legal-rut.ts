import { validateModulo11 } from "./servicios-publicos-rut";

interface PublicRutIdentifier {
  scheme: string;
  value: string;
  isPublic: boolean;
  /** Pase el `kind` de la entidad cuando esté disponible: un RUT en `person` jamás es público. */
  kind?: string | null;
}

/** Returns a validated public juridical RUT only from known public identifier schemes. */
export function publicLegalRutValue(identifier: PublicRutIdentifier): string | null {
  if (!identifier.isPublic) return null;
  // Un `CL-RUT` en una persona es un RUN: aunque venga marcado `isPublic`,
  // no puede devolverse por búsqueda de RUT (Ley 20.880 art. 6 / matriz-rut.md).
  if (identifier.kind === "person") return null;

  let candidate: string | null = null;
  if (identifier.scheme === "CL-RUT" || identifier.scheme === "CHILECOMPRA-RUT") {
    candidate = identifier.value;
  } else if (identifier.scheme === "CL-MP") {
    // ChileCompra supplier IDs encode legal RUTs as `legal-cl-<compact RUT>`.
    // Do not infer a RUT from opaque MercadoPúblico identifiers.
    const match = /^legal-cl-(\d{7,8}[0-9k])$/i.exec(identifier.value.trim());
    candidate = match?.[1] ?? null;
  }

  if (!candidate || !validateModulo11(candidate)) return null;
  return candidate.replace(/[^0-9k]/gi, "").toUpperCase();
}
