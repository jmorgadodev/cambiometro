import { describe, expect, it } from "vitest";
import { declaracionesParaPolitico } from "./ficha-probidad";
import { crearConsultaProbidad } from "./ficha-probidad-model";
import { viajesParaPolitico, fuentesViajes, resumenViajes } from "./ficha-viajes";
import { crearConsultaViajes } from "./ficha-viajes-model";
import { asesoriasParaPolitico, fuentesAsesorias, proveedoresParaPolitico } from "./ficha-asesorias";
import { crearConsultaAsesorias } from "./ficha-asesorias-model";

const name="Fabiola Campillai Rojas";
describe("datos limitados al parlamentario consultado",()=>{
 it("conserva el historial y comparaciones sin incorporar otras declaraciones",()=>{
  const history=declaracionesParaPolitico(name); const view=crearConsultaProbidad(history);
  expect(view.declaracionesParaPolitico(name)).toEqual(history);
  expect(view.declaracionesParaPolitico("Francisco Huenchumilla Jaramillo")).toEqual([]);
  expect(history.length).toBeGreaterThan(1);
  expect(view.compararDeclaraciones(history[1].id,history[0].id)).not.toBeNull();
 });
 it("conserva todos los viajes, fuentes y totales de esa ficha",()=>{
  const records=viajesParaPolitico(name);const view=crearConsultaViajes({generatedAt:"",sources:fuentesViajes,records});
  expect(view.viajesParaPolitico(name)).toEqual(records);
  expect(view.viajesParaPolitico("Fidel Espinoza Sandoval")).toEqual([]);
  expect(view.resumenViajes(records)).toEqual(resumenViajes(records));
 });
 it("conserva proveedores, contratos y documentos sólo de esa ficha",()=>{
  const records=asesoriasParaPolitico(name);const view=crearConsultaAsesorias({generatedAt:"",sources:fuentesAsesorias,records});
  expect(view.proveedoresParaPolitico(name)).toEqual(proveedoresParaPolitico(name));
  expect(view.asesoriasParaPolitico("Francisco Huenchumilla Jaramillo")).toEqual([]);
 });
});
