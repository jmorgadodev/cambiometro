/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaViajes, type FichaViajesSnapshot } from "./ficha-viajes-model";
export * from "./ficha-viajes-model";
function readSnapshot(): FichaViajesSnapshot {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), "data/ficha-viajes.json"), "utf8")) as FichaViajesSnapshot;
  } catch (error) {
    // Sólo un runtime sin filesystem puede mostrar ausencia explícita en desarrollo.
    // Una publicación o un archivo ausente/alterado deben fallar, nunca usar datos inventados.
    if ((error as NodeJS.ErrnoException).code === "ENOSYS" && process.env.CAMBIOMETRO_PUBLISHED_RELEASE_ONLY !== "1") return {generatedAt:"",sources:[],records:[]};
    throw error;
  }
}
const snapshot = readSnapshot();
export const { fichaViajesGeneradaEn, fuentesViajes, normalizarMatchNombre, viajesParaPolitico, resumenViajes } = crearConsultaViajes(snapshot);
