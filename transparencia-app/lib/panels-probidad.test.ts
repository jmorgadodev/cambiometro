import * as datosProbidad from "./ficha-probidad";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthorityProbidad from "../components/politico/AuthorityProbidad";
import { categoriasSinInformacion, declaracionPorId } from "./ficha-probidad";
import { lecturaParaDeclaracion, metricasLectura } from "./lectura-cambiometro";

function fuente(ruta: string): string {
  return readFileSync(resolve(ruta), "utf8");
}

const codigo = fuente("components/politico/AuthorityProbidad.tsx");
const css = fuente("components/politico/AuthorityProbidad.module.css");
const html = renderToStaticMarkup(
  createElement(AuthorityProbidad, { nombreCompleto: "Fabiola Campillai Rojas", declaraciones: datosProbidad.declaracionesParaPolitico("Fabiola Campillai Rojas") }),
);
const fabiola = declaracionPorId("1728443")!;
const lectura = lecturaParaDeclaracion(fabiola, datosProbidad.declaracionesParaPolitico(fabiola.nombreCompleto));
const metricas = metricasLectura(fabiola);

function bloque(desde: string, hasta: string): string {
  const inicio = html.indexOf(desde);
  expect(inicio, `falta el inicio "${desde}"`).toBeGreaterThanOrEqual(0);
  const fin = html.indexOf(hasta, inicio + desde.length);
  expect(fin, `falta el fin "${hasta}"`).toBeGreaterThan(inicio);
  return html.slice(inicio, fin);
}

describe("panel de patrimonio e intereses con tres niveles de consulta", () => {
  it("respeta el orden resumen → exploración → detalle → lectura → fuente", () => {
    const marcas = [
      "Selector de declaración",
      "Resumen patrimonial",
      "Bienes declarados",
      "Pasivos y obligaciones",
      "Actividades e intereses",
      "Otros antecedentes declarados",
      "Categorías sin información declarada (",
      "Lectura de El Cambiómetro",
      "Fuente oficial de esta declaración",
    ];
    const indices = marcas.map((marca) => html.indexOf(marca));
    expect(indices.every((indice) => indice >= 0)).toBe(true);
    for (let i = 1; i < indices.length; i += 1) {
      expect(indices[i], `${marcas[i]} debe ir después de ${marcas[i - 1]}`).toBeGreaterThan(indices[i - 1]);
    }
    expect(html).not.toContain("A. Datos de la declaración");
    expect(html).not.toContain("Valores originales de la declaración");
    expect(html).not.toContain("Cálculo aritmético de los registros disponibles");
  });

  it("mantiene el selector compacto, sus filtros y los datos generales desplegables", () => {
    const selector = bloque("Selector de declaración", "Resumen patrimonial");
    expect(selector).toContain("31/03/2026");
    expect(selector).toMatch(/actualización periódica \(marzo\)/i);
    expect(selector).toMatch(/senado/i);
    expect(selector).toContain("Ver en InfoProbidad ↗");
    expect(selector).toContain("Comparar declaraciones");
    expect(selector).toContain('aria-expanded="false"');
    expect(selector).toContain("Datos generales");
    expect(selector).toContain("Fecha de asunción del cargo");
    expect(selector).toContain("11/03/2022");
    expect(selector.match(/<select\b/g)).toHaveLength(1);
    expect(selector.match(/<details\b[^>]*\bopen\b/g)).toBeNull();
    expect(codigo).toContain("setIdSeleccionada(evento.target.value)");
    expect(codigo).toContain("setComparando((valor) => !valor)");
    expect(codigo).toContain("setIdContraste(evento.target.value)");
  });

  it("resume el patrimonio con barras segmentadas y los porcentajes de metricasLectura", () => {
    const resumenHtml = bloque("Resumen patrimonial", "Bienes declarados");
    expect(resumenHtml).toContain("Avalúos fiscales identificados");
    expect(resumenHtml).toContain("$99.498.788");
    expect(resumenHtml).toContain("57,8%");
    expect(resumenHtml).toContain("42,2%");
    expect(resumenHtml).toContain("Inmuebles");
    expect(resumenHtml).toContain("Vehículos");
    expect(resumenHtml).toContain("Pasivo global declarado");
    expect(resumenHtml).toContain("$76.713.357");
    expect(resumenHtml).toContain("36,5%");
    expect(resumenHtml).toContain("63,5%");
    expect(resumenHtml).toMatch(/crédito automotriz/i);
    expect(resumenHtml).toMatch(/crédito de consumo/i);
    expect(resumenHtml).toContain("width:57.8%");
    expect(resumenHtml).toContain("width:42.2%");
    expect(resumenHtml).toMatch(/class="[^"]*barra[^"]*"/);
    expect(resumenHtml).not.toMatch(/patrimonio neto/i);
  });

  it("muestra los bienes por categoría con datos y contraídos por defecto", () => {
    const bienes = bloque("Bienes declarados", "Pasivos y obligaciones");
    expect(bienes).toContain("Inmuebles en Chile — 2 registros");
    expect(bienes).toContain("Vehículos motorizados — 1 registro");
    expect(bienes).toContain("Ver detalle");
    expect(bienes).toContain("Avalúo fiscal");
    expect(bienes).toContain("Participación");
    expect(bienes).toContain("Región / comuna");
    expect(bienes).toMatch(/metropolitana de santiago · san bernardo/i);
    expect(bienes).toContain("34.628.118");
    expect(bienes).toContain("57.500.000");
    expect(bienes).toContain("100 %");
    expect(bienes).toContain("Titular");
    const detalles = bienes.match(/<details\b[^>]*>/g) ?? [];
    expect(detalles).toHaveLength(3);
    for (const detalle of detalles) expect(detalle).not.toMatch(/\bopen\b/);
    expect(bienes).not.toContain("Cuentas de ahorro —");
  });

  it("separa el pasivo global de la suma de deudas y conserva acreedores", () => {
    const pasivos = bloque("Pasivos y obligaciones", "Actividades e intereses");
    expect(pasivos).toContain("Pasivo global declarado");
    expect(pasivos).toContain("$76.713.357");
    expect(pasivos).toContain("Suma declarada: $76.713.357");
    expect(pasivos).toContain("El pasivo global es un campo de la fuente");
    expect(pasivos).toMatch(/forum servicios financieros/i);
    expect(pasivos).toMatch(/coopeuch/i);
    expect(pasivos).toContain("28.007.404");
    expect(pasivos).toContain("48.705.953");
    expect(pasivos).toContain("Monto adeudado");
    expect(pasivos).toMatch(/crédito automotriz/i);
    expect(pasivos).toMatch(/crédito de consumo/i);
  });

  it("presenta actividades por titular con fechas chilenas y condición remunerada", () => {
    const actividades = bloque("Actividades e intereses", "Otros antecedentes declarados");
    expect(actividades).toContain("Cónyuge");
    expect(actividades).toContain("Declarante");
    expect(actividades).toContain("11/03/2022");
    expect(actividades).toMatch(/laboral · conductor · senado/i);
    expect(actividades).toMatch(/remunerada/i);
    expect(actividades).not.toMatch(/fechaInicio|clasificacion/i);
  });

  it("agrupa todas las categorías vacías en un único desplegable con cinco estados", () => {
    const inicio = html.indexOf('id="vacias-title"');
    expect(inicio).toBeGreaterThan(0);
    expect(html).toContain(`Categorías sin información declarada (${categoriasSinInformacion(fabiola).length})`);
    const vacias = html.slice(inicio, html.indexOf("Lectura de El Cambiómetro", inicio));
    expect(vacias.match(/<details\b/g)).toHaveLength(1);
    for (const estado of [
      "Sin información declarada",
      "No publicado por la fuente",
      "Reservado",
      "No disponible en la fuente",
      "No aplica",
    ]) {
      expect(vacias).toContain(estado);
    }
    expect(vacias).toContain("Ninguno se interpreta como cero.");
  });

  it("mantiene los otros antecedentes como texto declarado y no verificado", () => {
    const antecedentes = bloque("Otros antecedentes declarados", "Categorías sin información declarada (");
    expect(antecedentes).toContain("Texto declarado por la persona — no verificado por El Cambiómetro");
    expect(antecedentes).toContain("RECIBE UNA PENSION DE INVALIDEZ");
    expect(antecedentes).toContain("Requiere revisión");
    expect(antecedentes).toContain("443.973");
  });

  it("publica la lectura sin trazabilidad visible y con metodología desplegable", () => {
    const inicio = html.indexOf("Lectura de El Cambiómetro");
    const lecturaHtml = html.slice(inicio, html.indexOf("Fuente oficial de esta declaración"));
    const indiceCalculo = lecturaHtml.indexOf("Ver cómo se calculó");
    expect(indiceCalculo).toBeGreaterThan(-1);
    const principal = lecturaHtml.slice(0, indiceCalculo);
    const textoVisible = principal.replace(/<[^>]*>/g, "");
    expect(textoVisible).not.toContain("Trazabilidad:");
    for (const parrafo of lectura.parrafos) {
      expect(principal).toContain(parrafo.titulo);
      expect(textoVisible).toContain(parrafo.texto);
    }
    expect(principal).toContain("<strong");
    for (const tecnico of [
      "Bienes_Inmuebles", "Vehiculos_Motorizados", "Monto_Global_Pesos",
      "Individualiza_Deudas", "Id_Declaracion", "trazabilidad",
    ]) {
      expect(textoVisible).not.toContain(tecnico);
    }
    for (const metrica of metricas) {
      expect(lecturaHtml).toContain(metrica.formula);
      for (const registro of metrica.registros) expect(lecturaHtml).toContain(registro);
    }
    expect(lecturaHtml).toContain("Registros:");
  });

  it("conserva cifras exactas sin convertirlas en patrimonio neto", () => {
    for (const valor of [
      "41.998.788", "57.500.000", "99.498.788", "76.713.357",
      "28.007.404", "48.705.953", "34.628.118", "7.370.670",
    ]) {
      expect(html, `falta la cifra ${valor}`).toContain(valor);
    }
    expect(html).not.toMatch(/patrimonio neto\s*:/i);
    expect(html).not.toMatch(/patrimonio neto\s*\$/i);
    expect(html).not.toContain("Neto derivado");
    expect(html).not.toContain("tasación comercial propia");
  });

  it("mantiene dos enlaces oficiales y el comparador ligado al estado", () => {
    expect(html.match(/target="_blank"/g)).toHaveLength(2);
    expect(html).toContain(fabiola.urlOficial);
    expect(html).toContain("Ver declaración en el portal oficial ↗");
    expect(codigo).toContain("compararDeclaraciones(contraste.id, declaracion.id)");
  });

  it("oculta nombres internos de campos en el texto principal", () => {
    const indiceMetodo = html.indexOf("Ver cómo se calculó");
    expect(indiceMetodo).toBeGreaterThan(0);
    const principal = html.slice(0, indiceMetodo).replace(/<[^>]*>/g, " ");
    for (const tecnico of [
      "bienesInmueblesChile", "montoGlobal", "avaluoFiscal", "tipoMonto",
      "no_publicado", "monto_adeudado", "Id_Declaracion", "actividades[",
      "fechaInicio", "clasificacion",
    ]) {
      expect(principal, `no debe aparecer ${tecnico}`).not.toContain(tecnico);
    }
  });

  it("sigue siendo un componente de cliente, sin fetch y con CSS puro y legible", () => {
    expect(codigo.startsWith('"use client"')).toBe(true);
    expect(codigo).not.toMatch(/\bfetch\s*\(/);
    expect(codigo).toContain("declaracionesParaPolitico(nombreCompleto)");
    expect(codigo).toContain("resumenDeclaracion(declaracion)");
    expect(codigo).toContain("lecturaParaDeclaracion(declaracion, declaraciones)");
    expect(codigo).toContain("metricasLectura(declaracion)");
    expect(codigo).toContain("categoriasSinInformacion(declaracion)");
    expect(codigo).not.toMatch(/parientes\.|familiaresCount|estadoCivil/);
    for (const linea of css.split(/\r?\n/)) {
      const recortada = linea.trim();
      if (!recortada.includes("{") || recortada.startsWith("@")) continue;
      expect(recortada).toMatch(/^\.[A-Za-z]/);
      expect(recortada).not.toMatch(/^\s*(td|th|tr|table|dt|dd|a|strong|li|ul)\b/);
    }
    expect(css).not.toMatch(/text-transform\s*:\s*uppercase/);
    for (const clase of [".texto", ".filaCelda", ".nota", ".estado", ".renglon", ".field"]) {
      const coincidencia = new RegExp(`${clase}\\s*\\{[^}]*font-size:\\s*([0-9.]+)rem`).exec(css);
      expect(coincidencia, `falta font-size legible en ${clase}`).not.toBeNull();
      expect(Number(coincidencia![1])).toBeGreaterThanOrEqual(0.8);
    }
  });
});
