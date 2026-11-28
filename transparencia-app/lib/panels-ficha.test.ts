import * as datosProbidad from "./ficha-probidad";
import * as datosViajes from "./ficha-viajes";
import * as datosAsesorias from "./ficha-asesorias";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthorityProbidad from "../components/politico/AuthorityProbidad";
import AuthorityViajes from "../components/politico/AuthorityViajes";
import AuthorityAsesorias from "../components/politico/AuthorityAsesorias";
import { declaracionesParaPolitico } from "./ficha-probidad";
import { viajesParaPolitico } from "./ficha-viajes";
import { asesoriasParaPolitico } from "./ficha-asesorias";

function fuente(ruta: string): string {
  return readFileSync(resolve(ruta), "utf8");
}

const probidadComp = fuente("components/politico/AuthorityProbidad.tsx");
const viajesComp = fuente("components/politico/AuthorityViajes.tsx");
const asesoriasComp = fuente("components/politico/AuthorityAsesorias.tsx");

const probidad = renderToStaticMarkup(
  createElement(AuthorityProbidad, { nombreCompleto: "Fabiola Campillai Rojas", declaraciones: datosProbidad.declaracionesParaPolitico("Fabiola Campillai Rojas") }),
);
const viajes = renderToStaticMarkup(
  createElement(AuthorityViajes, { nombreCompleto: "MIGUEL CALISTO ÁGUILA", registrosPublicados: datosViajes.viajesParaPolitico("MIGUEL CALISTO ÁGUILA"), fuentesPublicadas: datosViajes.fuentesViajes }),
);
const asesorias = renderToStaticMarkup(
  createElement(AuthorityAsesorias, { nombreCompleto: "Sergio Bobadilla Muñoz", registrosPublicados: datosAsesorias.asesoriasParaPolitico("Sergio Bobadilla Muñoz"), fuentesPublicadas: datosAsesorias.fuentesAsesorias }),
);

describe("paneles de patrimonio, viajes y asesorías de la ficha", () => {
  it("cada panel es de cliente, carga sus propios datos y no consulta el servidor", () => {
    for (const codigo of [probidadComp, viajesComp, asesoriasComp]) {
      expect(codigo.startsWith('"use client"')).toBe(true);
      expect(codigo).not.toMatch(/\bfetch\s*\(/);
    }
    expect(probidadComp).toContain("declaracionesParaPolitico(nombreCompleto)");
    expect(probidadComp).toContain("resumenDeclaracion(declaracion)");
    expect(probidadComp).toContain("compararDeclaraciones(");
    expect(viajesComp).toContain("viajesParaPolitico(nombreCompleto)");
    expect(viajesComp).toContain("resumenViajes(filtrados)");
    expect(asesoriasComp).toContain("asesoriasParaPolitico(nombreCompleto)");
    expect(asesoriasComp).toContain("resumenAsesorias(filtrados");
  });

  it("separa patrimonio e intereses, sin patrimonio neto ni datos de familiares", () => {
    expect(declaracionesParaPolitico("Fabiola Campillai Rojas").length).toBeGreaterThan(1);
    expect(probidad).toContain("Patrimonio e intereses declarados");
    expect(probidad).toContain("Actividades e intereses");
    expect(probidad).toContain("Fecha de la declaración");
    expect(probidad).toContain("Inmuebles en Chile");
    expect(probidad).toContain("Avalúos fiscales identificados");
    expect(probidad).toContain("Vehículos");
    expect(probidad).toContain("Bienes declarados");
    expect(probidad).toContain("Pasivo global declarado");
    expect(probidad).toContain("Desglose por tipo de deuda");
    expect(probidad).toContain("Actividades por titular");
    expect(probidad).toContain("Declarante");
    expect(probidad).toContain("Cónyuge");
    expect(probidad).toContain("Comparar declaraciones");
    for (const monto of [
      "41.998.788", "57.500.000", "99.498.788", "76.713.357", "28.007.404", "48.705.953",
    ]) {
      expect(probidad).toContain(monto);
    }
    expect(probidad).not.toContain("Neto derivado");
    expect(probidad).not.toContain("netoDerivado");
    expect(probidad).not.toContain("totalActivosDeclarados");
    expect(probidadComp).not.toMatch(/parientes\.|familiaresCount|estadoCivil/);
    expect(probidadComp).toContain("No inferir compras ni ventas");
  });

  it("distingue todos los estados de ausencia y no inventa avalúos", () => {
    for (const estado of [
      "Sin información declarada",
      "No publicado por la fuente",
      "Reservado",
      "No disponible en la fuente",
      "No aplica",
    ]) {
      expect(probidadComp).toContain(estado);
    }
    expect(probidadComp).toContain("categoriasSinInformacion");
    expect(probidadComp).toContain("Ver cómo se calculó");
    expect(probidadComp).toContain("metricasLectura");
    for (const tipo of ["valor_declarado", "valor_mercado", "monto_adeudado"]) {
      expect(probidadComp).not.toContain(`tipoMonto === "${tipo}"`);
    }
  });

  it("muestra viajes en lista agrupada, con filtros y montos por naturaleza", () => {
    expect(viajesParaPolitico("MIGUEL CALISTO ÁGUILA").length).toBeGreaterThan(0);
    expect(viajes).toContain("Todos los años");
    expect(viajes).toContain("Todos los tipos");
    expect(viajes).toContain("Todos los financiamientos");
    expect(viajes).toContain("no es el valor del pasaje");
    expect(viajes).toContain("Registros sin monto");
    expect(viajes).toContain("Valor del pasaje");
    expect(viajes).toContain("No disponible en la fuente");
    expect(viajes).toContain("Procedencias");
    expect(viajes).toContain("2026");
    expect(viajes).toContain("Pasajes aéreos");
    expect(viajes).not.toContain("fuente bloqueada");
    expect(viajes).not.toContain("totalPublicado");
    expect(viajes).not.toContain("montosCompletos");
    expect(viajesComp).not.toContain("totalPublicado");
    expect(viajesComp).not.toContain("montosCompletos");
    expect(viajesComp).not.toContain("porFuente");
    expect(viajesComp).not.toContain("overflow-x:auto");
    expect(viajesComp).toContain("cuenta una sola vez");
  });

  it("presenta asesorías por asesor, separa comités y no cuenta documentos", () => {
    expect(asesoriasParaPolitico("Sergio Bobadilla Muñoz").length).toBeGreaterThan(0);
    expect(asesorias).toContain("Asesorías externas declaradas");
    expect(asesorias).toContain("Profesionales y entidades identificadas");
    expect(asesorias).toContain("Proveedores únicos");
    expect(asesorias).toContain("Pagos mensuales publicados");
    expect(asesorias).toContain("Documento no disponible en el registro consultado");
    expect(asesorias).toContain("Todos los meses");
    expect(asesorias).toContain("Todos los tipos de proveedor");
    expect(asesorias).toContain("Actividades por período");
    expect(asesorias).not.toContain("Fuentes y alcance");
    expect(asesoriasComp).not.toContain('href="/fuentes/');
    expect(asesoriasComp).toMatch(/no una\s+asesoría\s+nueva/);
  });

  it("usa selectores CSS puros con prefijo local y sin mayúsculas artificiales", () => {
    for (const nombre of [
      "AuthorityProbidad.module.css",
      "AuthorityViajes.module.css",
      "AuthorityAsesorias.module.css",
    ]) {
      const css = fuente(`components/politico/${nombre}`);
      for (const linea of css.split(/\r?\n/)) {
        const recortada = linea.trim();
        if (!recortada.includes("{") || recortada.startsWith("@")) continue;
        expect(recortada).toMatch(/^\.[A-Za-z]/);
        expect(recortada).not.toMatch(/^\s*(td|th|tr|table|dt|dd|a|strong|li|ul)\b/);
      }
      expect(css).not.toMatch(/text-transform\s*:\s*uppercase/);
    }
  });
});
