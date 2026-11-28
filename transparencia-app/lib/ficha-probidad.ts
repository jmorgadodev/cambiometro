/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaProbidad, type DeclaracionProbidad } from "./ficha-probidad-model";
export * from "./ficha-probidad-model";
function readSnapshot(): DeclaracionProbidad[] {
  try {
    return JSON.parse(readFileSync(join(process.cwd(), "data/ficha-probidad.json"), "utf8")) as DeclaracionProbidad[];
  } catch (error) {
    // Sólo un runtime sin filesystem puede mostrar ausencia explícita en desarrollo.
    // Una publicación o un archivo ausente/alterado deben fallar, nunca usar datos inventados.
    if ((error as NodeJS.ErrnoException).code === "ENOSYS" && process.env.CAMBIOMETRO_PUBLISHED_RELEASE_ONLY !== "1") return [];
    throw error;
  }
}
const snapshot = readSnapshot();
export const { REGISTROS_PROBIDAD, normalizarNombreProbidad, declaracionesParaPolitico, probidadParaPolitico, declaracionPorId, resumenDeclaracion, compararDeclaraciones, categoriasSinInformacion, campoOriginal } = crearConsultaProbidad(snapshot);
