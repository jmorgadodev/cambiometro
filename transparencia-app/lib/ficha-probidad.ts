/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaProbidad, type DeclaracionProbidad } from "./ficha-probidad-model";
export * from "./ficha-probidad-model";
const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data/ficha-probidad.json"), "utf8")) as DeclaracionProbidad[];
export const { REGISTROS_PROBIDAD, normalizarNombreProbidad, declaracionesParaPolitico, probidadParaPolitico, declaracionPorId, resumenDeclaracion, compararDeclaraciones, categoriasSinInformacion, campoOriginal } = crearConsultaProbidad(snapshot);
