import { describe, expect, it } from "vitest";
import {
  asesoriasParaPolitico,
  proveedoresParaPolitico,
  resumenAsesorias,
} from "./ficha-asesorias";
import { ADVERTENCIA_LECTURA_ASESORIAS, lecturaAsesorias } from "./lectura-asesorias";

const NOMBRES_TECNICOS = /\b[a-z]+[A-Z][A-Za-z]*\b|\b(?:montoPublicado|montoTipo|registroTipo|tipoPersona|estadoPublicacion|contenidoResumen|porAnio|montosPorTipo|periodoSeleccionado|documentoUrl)\b|\b[a-z]+\.[a-zA-Z]/;
const PROHIBIDAS = /irregularidad|enriquecimiento|conflicto de interés|uso indebido|juicio político|tasación comercial/i;

const nombre = "Sergio Bobadilla Muñoz";
const registros = asesoriasParaPolitico(nombre);
const proveedores = proveedoresParaPolitico(nombre);
const resumen = resumenAsesorias(registros);
const lectura = lecturaAsesorias(proveedores, resumen);

function textoDe(lecturaActual: ReturnType<typeof lecturaAsesorias>): string {
  return lecturaActual.parrafos.map((parrafo) => parrafo.texto).join(" ");
}

describe("lecturaAsesorias", () => {
  it("describe 1 proveedor, 10 registros en 9 meses consecutivos y el período reciente", () => {
    const texto = textoDe(lectura);
    expect(texto).toContain("1 proveedor");
    expect(texto).toContain("10 registros de prestación");
    expect(texto).toContain("9 meses distintos");
    expect(texto).toContain("de enero de 2026 a septiembre de 2026");
    expect(texto).toContain("Los meses con registro son consecutivos");
    expect(texto).toContain("septiembre de 2026");
    expect(lectura.parrafos.map((parrafo) => parrafo.titulo)).toEqual([
      "Proveedores y períodos", "Servicios identificados", "Montos informados", "Disponibilidad documental",
    ]);
    expect(lectura.advertencia).toBe(ADVERTENCIA_LECTURA_ASESORIAS);
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.trazabilidad.length).toBeGreaterThan(0);
    }
  });

  it("no deduce servicios del nombre y reporta importes comparables y documentos disponibles", () => {
    const texto = textoDe(lectura);
    expect(texto).toContain("no se infiere un tipo de servicio a partir del nombre del proveedor");
    expect(texto).toContain("$4.397.823");
    expect(texto).toContain("Sólo se suman importes de la misma naturaleza declarada");
    expect(texto).toContain("27 documentos listados");
    expect(texto).toContain("0 tienen enlace público");
    expect(texto).toContain("no publicados o no disponibles");
  });

  it("cada cifra se reconstruye desde los proveedores y se explica en métricas", () => {
    const importes = proveedores.flatMap((proveedor) => proveedor.actividades
      .map((actividad) => actividad.monto)
      .filter((monto): monto is number => typeof monto === "number" && Number.isFinite(monto)));
    expect(importes).toHaveLength(10);
    expect(importes.reduce((total, monto) => total + monto, 0)).toBe(4_397_823);

    const proveedoresMetrica = lectura.metricas.find((metrica) => metrica.etiqueta === "Proveedores identificados");
    expect(proveedoresMetrica).toMatchObject({ valor: "1" });
    const prestacion = lectura.metricas.find((metrica) => metrica.etiqueta === "Registros de prestación");
    expect(prestacion).toMatchObject({ valor: "10", base: "9 meses distintos" });
    const montos = lectura.metricas.find((metrica) => /importes informados en actividades/i.test(metrica.etiqueta));
    expect(montos).toMatchObject({ valor: "$4.397.823", base: "10 registros" });
    expect(montos!.formula).toContain("4.397.823");
    expect(montos!.registros).toEqual(expect.arrayContaining(["FUNDACION JAIME GUZMAN | 2026-09"]));
    const documentos = lectura.metricas.find((metrica) => metrica.etiqueta === "Documentos con enlace público");
    expect(documentos).toMatchObject({ valor: "0", porcentaje: "0,0%", base: "27 documentos listados" });
  });

  it("no califica calidad ni filtra nombres técnicos o fórmulas en el texto", () => {
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.texto).not.toMatch(NOMBRES_TECNICOS);
      expect(parrafo.texto).not.toMatch(PROHIBIDAS);
      expect(parrafo.texto).not.toMatch(/calidad|insuficiente|excesivo|inadecuado|debido/i);
      expect(Object.keys(parrafo)).not.toContain("formula");
      expect(Object.keys(parrafo)).not.toContain("registros");
      for (const metrica of lectura.metricas) expect(parrafo.texto).not.toContain(metrica.formula);
    }
    expect(lectura.advertencia).not.toMatch(PROHIBIDAS);
    expect(textoDe(lectura)).not.toMatch(/otro parlamentario|más caro|menos caro/i);
  });

  it("devuelve parrafos y métricas vacíos sin proveedores", () => {
    const vacio = lecturaAsesorias([], resumenAsesorias([]));
    expect(vacio.parrafos).toEqual([]);
    expect(vacio.metricas).toEqual([]);
    expect(vacio.advertencia).toBe(ADVERTENCIA_LECTURA_ASESORIAS);
  });
});
