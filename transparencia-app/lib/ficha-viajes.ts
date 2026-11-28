/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaViajes, type FichaViajesSnapshot } from "./ficha-viajes-model";
export * from "./ficha-viajes-model";
const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data/ficha-viajes.json"), "utf8")) as FichaViajesSnapshot;
export const { fichaViajesGeneradaEn, fuentesViajes, normalizarMatchNombre, viajesParaPolitico, resumenViajes } = crearConsultaViajes(snapshot);
