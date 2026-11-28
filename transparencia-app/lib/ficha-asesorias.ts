/** Lectura de servidor/build; el navegador consume únicamente el historial de la ficha. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crearConsultaAsesorias, type FichaAsesoriasSnapshot } from "./ficha-asesorias-model";
export * from "./ficha-asesorias-model";
const snapshot = JSON.parse(readFileSync(join(process.cwd(), "data/ficha-asesorias.json"), "utf8")) as FichaAsesoriasSnapshot;
export const { fichaAsesoriasGeneradaEn, fuentesAsesorias, registrosAsesorias, estructuraAsesorias, asesoriasSinContratoSenado, normalizarMatchNombre, camaraParaPolitico, asesoriasParaPolitico, resumenAsesorias, proveedoresParaPolitico } = crearConsultaAsesorias(snapshot);
