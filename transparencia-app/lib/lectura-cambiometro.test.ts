import { describe, expect, it } from "vitest";
import { campoOriginal, declaracionPorId, REGISTROS_PROBIDAD } from "./ficha-probidad";
import {
  ADVERTENCIA_LECTURA,
  lecturaParaDeclaracion,
  metricasLectura,
} from "./lectura-cambiometro";

const PALABRAS_PROHIBIDAS = /neto|riqueza|irregularidad|regularidad|conflicto de interés|tasación comercial|intención|juicio político/i;
const NOMBRES_TECNICOS = /\b[a-z]+[A-Z][A-Za-z]*\b|\b(?:avaluoFiscal|montoGlobal|montoClp|montoTipo|naturalezaMonto|grupoVisual|registroTipo|montoPublicado|estadoPublicacion|contenidoResumen|porAnio|montosPorTipo|periodoSeleccionado)\b|\b[a-z]+\.[a-zA-Z]/;

function textoDe(lectura: ReturnType<typeof lecturaParaDeclaracion>): string {
  return lectura.parrafos.map((parrafo) => parrafo.texto).join(" ");
}

describe("lecturaParaDeclaracion", () => {
  it("Fabiola (Id 1728443): cifras exactas, créditos, actividad del cónyuge y advertencia", () => {
    const declaracion = declaracionPorId("1728443");
    expect(declaracion).not.toBeNull();
    const lectura = lecturaParaDeclaracion(declaracion, REGISTROS_PROBIDAD);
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
      const lectura = lecturaParaDeclaracion(declaracion, REGISTROS_PROBIDAD);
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
    const titulos = lecturaParaDeclaracion(sinObligaciones!, REGISTROS_PROBIDAD).parrafos.map((parrafo) => parrafo.titulo);
    expect(titulos).not.toContain("Obligaciones");

    const vacia = lecturaParaDeclaracion(null);
    expect(vacia.parrafos).toEqual([]);
    expect(vacia.advertencia).toBe(ADVERTENCIA_LECTURA);
  });

  it("describe la concentración por registros y las diferencias sin inferir operaciones", () => {
    const lectura = lecturaParaDeclaracion(declaracionPorId("1728443"), REGISTROS_PROBIDAD);
    const aspectos = lectura.parrafos.find((parrafo) => parrafo.titulo === "Aspectos relevantes");
    expect(aspectos).toBeDefined();
    expect(aspectos!.texto).toMatch(/por número de registros/i);
    expect(aspectos!.texto).toMatch(/no se infieren operaciones/i);
    expect(aspectos!.trazabilidad).toEqual(expect.arrayContaining(["Id_Declaracion"]));
  });
});

describe("metricasLectura", () => {
  const fabiola = declaracionPorId("1728443")!;
  const metricas = metricasLectura(fabiola);

  it("Fabiola (Id 1728443): vehículos 57,8% de 99.498.788 y crédito de consumo 63,5% de 76.713.357", () => {
    const vehiculos = metricas.find((metrica) => /vehículos/i.test(metrica.etiqueta));
    expect(vehiculos).toBeDefined();
    expect(vehiculos).toMatchObject({
      valor: "$57.500.000",
      porcentaje: "57,8%",
      base: "$99.498.788",
    });
    expect(vehiculos!.formula).toContain("57.500.000");
    expect(vehiculos!.formula).toContain("99.498.788");
    expect(vehiculos!.formula).toContain("57,8%");
    expect(vehiculos!.registros).toEqual(expect.arrayContaining([
      campoOriginal("activos.vehiculosMotorizados[0].avaluoFiscal.valor"),
      campoOriginal("activos.bienesInmueblesChile[0].avaluoFiscal.valor"),
    ]));

    const consumo = metricas.find((metrica) => /CRÉDITO DE CONSUMO/i.test(metrica.etiqueta));
    expect(consumo).toBeDefined();
    expect(consumo).toMatchObject({
      valor: "$48.705.953",
      porcentaje: "63,5%",
      base: "$76.713.357",
    });
    expect(consumo!.formula).toContain("(48.705.953) ÷ pasivo global publicado (76.713.357) × 100 = 63,5%");
    expect(consumo!.registros).toEqual(expect.arrayContaining([
      campoOriginal("pasivos.montoGlobal.valor"),
      campoOriginal("pasivos.deudas[1].monto.valor"),
    ]));
  });

  it("redondea a un decimal con coma decimal chilena y nunca afirma valores comerciales", () => {
    expect(metricas.length).toBeGreaterThan(1);
    for (const metrica of metricas) {
      expect(metrica.porcentaje).toMatch(/^\d{1,3}(?:\.\d{3})*,\d%$/);
      expect(metrica.formula).toContain(metrica.porcentaje);
    }
    expect(JSON.stringify(metricas)).not.toMatch(/tasación comercial|valor comercial|patrimonio neto/i);
  });

  it("la metodología vive sólo en métricas, nunca en el texto de los párrafos", () => {
    const lectura = lecturaParaDeclaracion(fabiola, REGISTROS_PROBIDAD);
    expect(lectura.metricas).toEqual(metricas);
    for (const parrafo of lectura.parrafos) {
      expect(parrafo.texto).not.toMatch(NOMBRES_TECNICOS);
      expect(Object.keys(parrafo)).not.toContain("formula");
      expect(Object.keys(parrafo)).not.toContain("registros");
      for (const metrica of metricas) {
        expect(parrafo.texto).not.toContain(metrica.formula);
        expect(parrafo.texto).not.toContain(metrica.etiqueta);
      }
    }
  });

  it("devuelve métricas vacías cuando faltan los importes de la razón", () => {
    expect(metricasLectura(null)).toEqual([]);
    expect(lecturaParaDeclaracion(null).metricas).toEqual([]);
    const sinDeudas = REGISTROS_PROBIDAD.find((registro) => registro.pasivos.deudas.length === 0);
    expect(sinDeudas).toBeDefined();
    expect(metricasLectura(sinDeudas!).some((metrica) => /pasivo global/i.test(metrica.etiqueta))).toBe(false);
  });
});
