import { latestPublishedPeriod } from "./month-periods";

export interface AuthoritySection { id: string; href: string; label: string; description: string; aliases: readonly string[] }
const sections: AuthoritySection[] = [
  { id: "resumen", href: "#resumen-ficha", label: "Resumen", description: "Lo esencial y sus períodos", aliases: [] },
  { id: "gastos", href: "#seccion-gastos", label: "Gastos rendidos", description: "Meses, categorías e ítems", aliases: [] },
  { id: "personal", href: "#seccion-asesores", label: "Personal y asesores", description: "Nóminas e importes publicados", aliases: [] },
  { id: "asesorias", href: "#asesorias-externas", label: "Asesorías externas", description: "Contratos y períodos", aliases: [] },
  { id: "dieta", href: "#dieta-parlamentaria", label: "Dieta y períodos", description: "Referencia oficial y componentes", aliases: ["costo-mensual"] },
  { id: "votaciones", href: "#seccion-votaciones", label: "Votaciones", description: "Historial y votos emitidos", aliases: [] },
  { id: "eleccion", href: "#seccion-electoral", label: "Elección 2025", description: "Resultados publicados", aliases: [] },
  { id: "probidad", href: "#seccion-probidad", label: "Patrimonio e intereses", description: "Declaración, bienes y vínculos", aliases: ["declaracion-probidad", "enlace-infoprobidad-oficial", "bloque-formacion-dip"] },
  { id: "viajes", href: "#seccion-viajes", label: "Viajes y misiones", description: "Misiones, pasajes y registro de viajes", aliases: ["viajes-misiones", "seccion-viajes-misiones"] },
  { id: "antecedentes", href: "#seccion-trayectoria", label: "Antecedentes", description: "Timeline, militancias y declaración", aliases: ["chip-profesion-bcn", "camara-historical-title"] },
  { id: "fuentes", href: "#fuentes-ficha", label: "Fuentes y alcance", description: "Procedencia y límites de lectura", aliases: [] },
];

export function authoritySections({hasElectionData,hasExternalAdvisories=false,hasProbidad=false,hasViajes=false}:{hasElectionData:boolean;hasExternalAdvisories?:boolean;hasProbidad?:boolean;hasViajes?:boolean}): AuthoritySection[] {
  return sections.filter(s =>
    (s.id !== "eleccion" || hasElectionData) &&
    (s.id !== "asesorias" || hasExternalAdvisories) &&
    (s.id !== "probidad" || hasProbidad) &&
    (s.id !== "viajes" || hasViajes));
}
export function resolveAuthoritySection(hash:string,available:readonly AuthoritySection[]):AuthoritySection {
  let anchor="";try { anchor=decodeURIComponent(hash.replace(/^#/,"")); } catch { /* Un hash ajeno no impide consultar la ficha. */ }
  return available.find(s => s.href.slice(1) === anchor || s.aliases.includes(anchor)) ?? available[0];
}

export function latestProfileAmount(months: readonly ({periodo:string} & Partial<Record<"gastos"|"personal"|"asesorias",number|null>>)[],component:"gastos"|"personal"|"asesorias"):{amount:number|null;period:string|null} {
  const valid=months.filter(m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m.periodo) && typeof m[component] === "number" && Number.isSafeInteger(m[component]));
  const period=latestPublishedPeriod(valid.map(m=>m.periodo));
  const month=valid.find(m=>m.periodo===period);
  return {amount:month?.[component]??null,period:month?period:null};
}
