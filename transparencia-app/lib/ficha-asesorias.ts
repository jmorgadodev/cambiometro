/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaAsesorias, type FichaAsesoriasSnapshot } from "./ficha-asesorias-model";
export * from "./ficha-asesorias-model";
function readSnapshot(): FichaAsesoriasSnapshot {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), "data/ficha-asesorias.json"), "utf8")) as FichaAsesoriasSnapshot;
  } catch (error) {
    // Sólo un runtime sin filesystem puede mostrar ausencia explícita en desarrollo.
    // Una publicación o un archivo ausente/alterado deben fallar, nunca usar datos inventados.
    if ((error as NodeJS.ErrnoException).code === "ENOSYS" && process.env.CAMBIOMETRO_PUBLISHED_RELEASE_ONLY !== "1") return {generatedAt:"",sources:[],records:[]};
    throw error;
  }
}
const snapshot = readSnapshot();
export const { fichaAsesoriasGeneradaEn, fuentesAsesorias, registrosAsesorias, estructuraAsesorias, asesoriasSinContratoSenado, normalizarMatchNombre, camaraParaPolitico, asesoriasParaPolitico, resumenAsesorias, proveedoresParaPolitico } = crearConsultaAsesorias(snapshot);
