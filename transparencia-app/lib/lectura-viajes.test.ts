import { describe, expect, it } from "vitest";
import { resumenViajes, viajesParaPolitico } from "./ficha-viajes";
import { ADVERTENCIA_LECTURA_VIAJES, lecturaViajes } from "./lectura-viajes";

const NOMBRES_TECNICOS = /\b[a-z]+[A-Z][A-Za-z]*\b|\b(?:montoClp|naturalezaMonto|grupoVisual|montoEstado|porAnio|montosPorNaturaleza|totalPublicado|montosCompletos)\b|\b[a-z]+\.[a-zA-Z]/;
const PROHIBIDAS = /irregularidad|enriquecimiento|conflicto de interés|uso indebido|juicio político|tasación comercial/i;

const viajes = viajesParaPolitico("Fabiola Campillai Rojas");
const resumen = resumenViajes(viajes);
const lectura = lecturaViajes(viajes, resumen);

function textoDe(lecturaActual: ReturnType<typeof lecturaViajes>): string {
  return lecturaActual.parrafos.map((parrafo) => parrafo.texto).join(" ");
}

describe("lecturaViajes", () => {
  it("Fabiola: 2 misiones por año, destinos, $4.815.485 en viáticos y un pasaje sin monto", () => {
    const texto = textoDe(lectura);
    expect(texto).toContain("$4.815.485");
    expect(texto).toContain("para 2 misiones; no incluye pasajes");
    expect(texto).toContain("2024: 1; 2025: 1");
    expect(texto).toContain("Suiza");
    expect(texto).toContain("México");
    expect(texto).toMatch(/sin monto informado \(un pasaje\)/i);
    expect(texto).toContain("no equivalen al costo total");
    expect(texto).toContain("La ausencia del monto no se interpreta como cero");
    expect(lectura.parrafos.map((parrafo) => parrafo.titulo)).toEqual([
      "Misiones por año", "Destinos registrados", "Viáticos informados", "Registros sin monto",
    ]);
    expect(lectura.advertencia).toBe(ADVERTENCIA_LECTURA_VIAJES);
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.trazabilidad.length).toBeGreaterThan(0);
    }
  });

  it("cada cifra se reconstruye desde los registros y se explica en métricas", () => {
    const suma = viajes
      .filter((registro) => registro.naturalezaMonto === "viatico" && typeof registro.montoClp === "number")
      .reduce((total, registro) => total + (registro.montoClp as number), 0);
    expect(suma).toBe(4_815_485);

    const viaticos = lectura.metricas.find((metrica) => metrica.etiqueta === "Viáticos informados");
    expect(viaticos).toBeDefined();
    expect(viaticos).toMatchObject({ valor: "$4.815.485", base: "2 misiones" });
    expect(viaticos!.formula).toContain("2.263.717 + 2.551.768 = 4.815.485");
    expect(viaticos!.registros).toEqual(expect.arrayContaining([
      "senado-misiones-19326", "senado-misiones-19629",
    ]));

    const misiones = lectura.metricas.find((metrica) => metrica.etiqueta === "Misiones internacionales por año");
    expect(misiones).toMatchObject({ valor: "2" });
    expect(misiones!.formula).toContain("2024: 1; 2025: 1");

    const pasajes = lectura.metricas.find((metrica) => metrica.etiqueta === "Pasajes registrados");
    expect(pasajes).toMatchObject({ valor: "1", base: "3 registros" });

    const sinMonto = lectura.metricas.find((metrica) => metrica.etiqueta === "Registros sin monto informado");
    expect(sinMonto).toMatchObject({ valor: "1", porcentaje: "33,3%", base: "3 registros" });
    expect(sinMonto!.registros).toEqual(["senado-pasajes-227551"]);
  });

  it("no filtra nombres técnicos ni fórmulas en el texto; advertencia sin juicios", () => {
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.texto).not.toMatch(NOMBRES_TECNICOS);
      expect(parrafo.texto).not.toMatch(PROHIBIDAS);
      expect(Object.keys(parrafo)).not.toContain("formula");
      expect(Object.keys(parrafo)).not.toContain("registros");
      for (const metrica of lectura.metricas) expect(parrafo.texto).not.toContain(metrica.formula);
    }
    expect(lectura.advertencia).not.toMatch(PROHIBIDAS);
    expect(textoDe(lectura)).not.toMatch(/debería|innecesario|justificado|otro parlamentario/i);
  });

  it("devuelve parrafos y métricas vacíos sin registros", () => {
    const vacio = lecturaViajes([], resumenViajes([]));
    expect(vacio.parrafos).toEqual([]);
    expect(vacio.metricas).toEqual([]);
    expect(vacio.advertencia).toBe(ADVERTENCIA_LECTURA_VIAJES);
  });
});
