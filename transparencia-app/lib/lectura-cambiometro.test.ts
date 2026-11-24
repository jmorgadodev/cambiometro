import { describe, expect, it } from "vitest";
import { declaracionPorId, REGISTROS_PROBIDAD } from "./ficha-probidad";
import { ADVERTENCIA_LECTURA, lecturaParaDeclaracion } from "./lectura-cambiometro";

const PALABRAS_PROHIBIDAS = /neto|riqueza|irregularidad|regularidad|conflicto de interés|tasación comercial|intención|juicio político/i;

function textoDe(lectura: ReturnType<typeof lecturaParaDeclaracion>): string {
  return lectura.parrafos.map((parrafo) => parrafo.texto).join(" ");
}

describe("lecturaParaDeclaracion", () => {
  it("Fabiola (Id 1728443): cifras exactas, créditos, actividad del cónyuge y advertencia", () => {
    const declaracion = declaracionPorId("1728443");
    expect(declaracion).not.toBeNull();
    const lectura = lecturaParaDeclaracion(declaracion);
    const texto = textoDe(lectura);

    expect(texto).toContain("41.998.788");
    expect(texto).toContain("57.500.000");
    expect(texto).toContain("76.713.357");
    expect(texto).toMatch(/CRÉDITO AUTOMOTRIZ/i);
    expect(texto).toMatch(/CRÉDITO DE CONSUMO/i);
    expect(texto).toContain("actividad del cónyuge");
    expect(texto).toMatch(/CONDUCTOR/i);
    expect(texto).toMatch(/SENADO/i);
    expect(texto).toMatch(/dos inmuebles y un vehículo/i);
    expect(lectura.advertencia).toBe(ADVERTENCIA_LECTURA);
    expect(lectura.advertencia).toMatch(/patrimonio neto/i);
    expect(lectura.advertencia).toMatch(/tasación comercial/i);

    expect(declaracion!.otrosAntecedentes).toBeDefined();
    expect(declaracion!.otrosAntecedentes.length).toBeGreaterThan(0);
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.trazabilidad.length).toBeGreaterThan(0);
    }
    expect(lectura.parrafos.find((parrafo) => parrafo.titulo === "Resumen de bienes")?.trazabilidad)
      .toEqual(expect.arrayContaining(["Bienes_Inmuebles_Situados_En_Chile[0].Avaluo_Fiscal"]));
    expect(lectura.parrafos.find((parrafo) => parrafo.titulo === "Obligaciones")?.trazabilidad)
      .toEqual(expect.arrayContaining(["Monto_Global_Pesos"]));
  });

  it("no afirma palabras prohibidas en los párrafos, sólo las niega en la advertencia", () => {
    const seleccion = [
      declaracionPorId("1728443")!,
      declaracionPorId("1406519")!,
      REGISTROS_PROBIDAD[0],
      REGISTROS_PROBIDAD[REGISTROS_PROBIDAD.length - 1],
    ];
    for (const declaracion of seleccion) {
      const lectura = lecturaParaDeclaracion(declaracion);
      expect(textoDe(lectura)).not.toMatch(PALABRAS_PROHIBIDAS);
      expect(JSON.stringify(lectura.parrafos)).not.toMatch(/\b(compra|venta|enajenó|adquirió|compró|vendió)\b/i);
    }
    // La advertencia es la única parte que nombra lo que NO se afirma.
    expect(ADVERTENCIA_LECTURA).toMatch(PALABRAS_PROHIBIDAS);
  });

  it("omite párrafos cuando falta el dato en lugar de completarlo", () => {
    const sinObligaciones = REGISTROS_PROBIDAD.find((registro) =>
      registro.pasivos.montoGlobal.valor === null
      && registro.pasivos.deudas.length === 0
      && registro.pasivos.deudasPensionAlimentos.length === 0);
    expect(sinObligaciones).toBeDefined();
    const titulos = lecturaParaDeclaracion(sinObligaciones!).parrafos.map((parrafo) => parrafo.titulo);
    expect(titulos).not.toContain("Obligaciones");

    const vacia = lecturaParaDeclaracion(null);
    expect(vacia.parrafos).toEqual([]);
    expect(vacia.advertencia).toBe(ADVERTENCIA_LECTURA);
  });

  it("describe la concentración por registros y las diferencias sin inferir operaciones", () => {
    const lectura = lecturaParaDeclaracion(declaracionPorId("1728443"));
    const aspectos = lectura.parrafos.find((parrafo) => parrafo.titulo === "Aspectos relevantes");
    expect(aspectos).toBeDefined();
    expect(aspectos!.texto).toMatch(/por número de registros/i);
    expect(aspectos!.texto).toMatch(/no se infieren operaciones/i);
    expect(aspectos!.trazabilidad).toEqual(expect.arrayContaining(["Id_Declaracion"]));
  });
});
