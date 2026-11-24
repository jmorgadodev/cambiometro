import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthorityProbidad from "../components/politico/AuthorityProbidad";
import { declaracionPorId } from "./ficha-probidad";
import { lecturaParaDeclaracion } from "./lectura-cambiometro";

function fuente(ruta: string): string {
  return readFileSync(resolve(ruta), "utf8");
}

const codigo = fuente("components/politico/AuthorityProbidad.tsx");
const css = fuente("components/politico/AuthorityProbidad.module.css");
const html = renderToStaticMarkup(
  createElement(AuthorityProbidad, { nombreCompleto: "Fabiola Campillai Rojas" }),
);
/** La advertencia editorial cita la expresión "patrimonio neto" para aclarar que no se estima. */
const datosOriginales = html.split("Lectura de El Cambiómetro")[0] ?? html;
const fabiola = declaracionPorId("1728443")!;
const lectura = lecturaParaDeclaracion(fabiola);

describe("panel de patrimonio e intereses con mayor profundidad", () => {
  it("organiza la información en cinco apartados identificados", () => {
    for (const titulo of [
      "A. Datos de la declaración",
      "B. Bienes declarados",
      "C. Pasivos y obligaciones",
      "D. Actividades e intereses",
      "E. Otros antecedentes declarados",
    ]) {
      expect(html).toContain(titulo);
    }
    expect(html).toContain("Fecha de la declaración");
    expect(html).toContain("Fecha de asunción del cargo");
    expect(html).toContain("Declaración (fecha, año y tipo)");
    expect(html).toContain("Comparar declaraciones");
    expect(html).toContain("Titular: Cónyuge");
    expect(html).not.toContain("2.026");
    expect(html).toContain("2026");
  });

  it("muestra montos, acreedores y la actividad del cónyuge", () => {
    for (const monto of ["41.998.788", "57.500.000", "76.713.357"]) {
      expect(html).toContain(monto);
    }
    expect(html).toContain("acreedores");
    expect(html).toMatch(/Forum Servicios Financieros/i);
    expect(html).toMatch(/Coopeuch/i);
    expect(html).toContain("actividad del cónyuge");
    expect(html).toContain("Conductor");
    expect(html).toContain("Senado");
  });

  it("publica los campos de cada registro, no sólo los totales", () => {
    for (const campo of [
      "Forma de propiedad", "Región", "Comuna", "Avalúo fiscal", "Porcentaje",
      "Fecha de adquisición", "Gravámenes", "Marca", "Modelo", "Acreedor",
      "Condición", "Fecha de inicio", "Fecha de término",
    ]) {
      expect(html).toContain(campo);
    }
    expect(html).toContain("avalúo fiscal");
    expect(html).toContain("monto adeudado");
  });

  it("muestra otros antecedentes como texto declarado y no verificado", () => {
    expect(html).toContain("Otros antecedentes declarados");
    expect(html).toContain("Texto declarado por la persona — no verificado por El Cambiómetro");
    expect(html).toContain("RECIBE UNA PENSION DE INVALIDEZ");
    expect(html).toContain("Requiere revisión");
  });

  it("concentra las categorías sin información en un único bloque desplegable", () => {
    expect(html).toContain("Categorías sin información declarada");
    expect(html).not.toContain("Sin registros declarados");
    expect(html).toContain("Ninguno se interpreta como cero");
    for (const estado of [
      "Sin información declarada",
      "No publicado por la fuente",
      "Reservado",
      "No disponible en la fuente",
      "No aplica",
    ]) {
      expect(html).toContain(estado);
    }
  });

  it("separa los valores originales de los cálculos propios", () => {
    expect(html).toContain("Valores originales de la declaración");
    expect(html).toContain("Cálculo aritmético de los registros disponibles; no es un campo oficial");
    expect(html).toContain("Agregación aritmática de los registros disponibles; no es un campo oficial");
    expect(datosOriginales).not.toMatch(/patrimonio neto/i);
    expect(html).not.toContain("Neto derivado");
    expect(html).not.toContain("tasación comercial propia");
  });

  it("agrega la lectura editorial con títulos, advertencia y trazabilidad", () => {
    expect(html).toContain("Lectura de El Cambiómetro");
    expect(html).toContain(lectura.advertencia);
    expect(html.indexOf("Lectura de El Cambiómetro")).toBeLessThan(html.indexOf("Fuente oficial de esta declaración"));
    for (const parrafo of lectura.parrafos) {
      expect(html).toContain(parrafo.titulo);
      expect(html).toContain(parrafo.texto);
    }
    expect(html).toContain("Trazabilidad:");
    expect(html).toContain("Bienes_Inmuebles_Situados_En_Chile[0].Avaluo_Fiscal");
    expect(html).toContain("Monto_Global_Pesos");
    expect(lectura.parrafos.length).toBeGreaterThan(1);
  });

  it("deja una sola referencia breve a la fuente oficial, sin repetir Fuentes y alcance", () => {
    expect(html.match(/Fuentes y alcance/g)).toBeNull();
    expect(html.match(/target="_blank"/g)).toHaveLength(1);
    expect(html).toContain("Fuente oficial de esta declaración");
    expect(html).toContain(fabiola.urlOficial);
    expect(html).toContain("Ver declaración en el portal oficial");
  });

  it("sigue siendo un componente de cliente sin fetch ni estilos globales", () => {
    expect(codigo.startsWith('"use client"')).toBe(true);
    expect(codigo).not.toMatch(/\bfetch\s*\(/);
    expect(codigo).toContain("declaracionesParaPolitico(nombreCompleto)");
    expect(codigo).toContain("resumenDeclaracion(declaracion)");
    expect(codigo).toContain("lecturaParaDeclaracion(declaracion)");
    expect(codigo).toContain("categoriasSinInformacion(declaracion)");
    expect(codigo).not.toMatch(/parientes\.|familiaresCount|estadoCivil/);
    for (const linea of css.split(/\r?\n/)) {
      const recortada = linea.trim();
      if (!recortada.includes("{") || recortada.startsWith("@")) continue;
      expect(recortada).toMatch(/^\.[A-Za-z]/);
      expect(recortada).not.toMatch(/^\s*(td|th|tr|table|dt|dd|a|strong|li|ul)\b/);
    }
    expect(css).not.toMatch(/text-transform\s*:\s*uppercase/);
  });
});
