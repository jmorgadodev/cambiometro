import { describe, expect, it } from "vitest";
import {
  compararDeclaraciones,
  declaracionPorId,
  declaracionesParaPolitico,
  campoOriginal,
  categoriasSinInformacion,
  normalizarNombreProbidad,
  probidadParaPolitico,
  REGISTROS_PROBIDAD,
  resumenDeclaracion,
  type MontoDeclarado,
} from "./ficha-probidad";

const ESTADOS = new Set([
  "sin_informacion_declarada", "no_publicado", "reservado", "no_disponible", "no_aplica",
]);
const TIPOS_MONTO = new Set([
  "avaluo_fiscal", "valor_declarado", "valor_mercado", "monto_adeudado",
  "monto_global_pasivos", "no_informado",
]);

function visitarMontos(valor: unknown, visita: (monto: MontoDeclarado) => void): void {
  if (Array.isArray(valor)) {
    valor.forEach((item) => visitarMontos(item, visita));
    return;
  }
  if (valor && typeof valor === "object") {
    if ("tipoMonto" in valor && "valor" in valor && "estado" in valor) visita(valor as MontoDeclarado);
    Object.values(valor).forEach((item) => visitarMontos(item, visita));
  }
}

describe("dataset local de patrimonio declarado", () => {
  it("cruza por nombre completo normalizado, sin tildes ni distinción de mayúsculas", () => {
    expect(normalizarNombreProbidad("  AGUSTÍN   Matías Romero Leiva ")).toBe("agustin matias romero leiva");
    const historial = declaracionesParaPolitico("Agustín Matías Romero Leiva");
    expect(historial.length).toBeGreaterThan(1);
    const registro = probidadParaPolitico("Agustín Matías Romero Leiva");
    expect(registro?.matchNombre).toBe("agustin matias romero leiva");
    expect(registro?.id).toBe(historial[0].id);
    expect(registro!.fecha >= historial[1].fecha).toBe(true);
    expect(registro?.urlOficial).toContain("datos.cplt.cl");
    expect(probidadParaPolitico("agustin matias romero leiva")?.id).toBe(registro?.id);
  });

  it("no hace fuzzy: apellidos compartidos y nombres incompletos no coinciden", () => {
    const alvaro = probidadParaPolitico("Álvaro Jorge Carter Fernández");
    const rodolfo = probidadParaPolitico("Rodolfo Carter Fernández");
    expect(alvaro).not.toBeNull();
    expect(rodolfo).not.toBeNull();
    expect(alvaro?.id).not.toBe(rodolfo?.id);
    expect(probidadParaPolitico("Carter Fernández")).toBeNull();
    expect(probidadParaPolitico("Jorge Carter Fernández")).toBeNull();
    expect(probidadParaPolitico("Álvaro Carter Fernández")).toBeNull();
    expect(probidadParaPolitico("   ")).toBeNull();
    expect(probidadParaPolitico("Nombre Inexistente En La Fuente Oficial")).toBeNull();
  });

  it("publica el historial 2022-2026 completo, no sólo la última declaración", () => {
    const ids = REGISTROS_PROBIDAD.map((registro) => registro.id);
    expect(ids.length).toBeGreaterThan(1000);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(REGISTROS_PROBIDAD.map((registro) => registro.uri)).size).toBe(ids.length);
    expect(new Set(REGISTROS_PROBIDAD.map((registro) => registro.anio))).toEqual(new Set([2022, 2023, 2024, 2025, 2026]));
    const campillai = declaracionesParaPolitico("Fabiola Campillai Rojas");
    expect(campillai.length).toBeGreaterThanOrEqual(5);
    expect(campillai.map((registro) => registro.anio)).toEqual(expect.arrayContaining([2022, 2023, 2024, 2025, 2026]));
    for (let index = 1; index < campillai.length; index += 1) {
      expect(campillai[index - 1].fecha >= campillai[index].fecha).toBe(true);
    }
  });

  it("no publica RUT, domicilio, patente, nombres de familiares ni del cónyuge", () => {
    const serialized = JSON.stringify(REGISTROS_PROBIDAD);
    for (const patron of [
      /"run"\s*:/i, /"rut"\s*:/i, /"rutPersona"\s*:/i, /"domicilio"\s*:/i,
      /"direccion"\s*:/i, /"placaPatente"\s*:/i, /"datosParientes"\s*:/i,
      /"datosDelConyuge"\s*:/i, /"fechaNacimiento"\s*:/i,
      /15618732/i, /CORNEJO/i, /MARCO ANTONIO HERNANDEZ/i,
    ]) {
      expect(serialized).not.toMatch(patron);
    }
    for (const registro of REGISTROS_PROBIDAD) {
      expect(Number.isInteger(registro.parientes.total)).toBe(true);
      expect(registro.parientes.total).toBeGreaterThanOrEqual(0);
      for (const conteo of Object.values(registro.parientes.porParentesco)) {
        expect(Number.isInteger(conteo)).toBe(true);
      }
      expect(JSON.stringify(registro.conyuge)).not.toMatch(/nombre|apellido/i);
    }
  });

  it("conserva la categoría otrosAntecedentes aunque esté vacía, saneada", () => {
    const fabiola = declaracionPorId("1728443")!;
    expect(fabiola.otrosAntecedentes).toHaveLength(2);
    expect(fabiola.otrosAntecedentes.every((item) => typeof item.descripcion === "string")).toBe(true);
    expect(fabiola.otrosAntecedentes.some((item) => item.requiereRevision === true)).toBe(true);
    expect(JSON.stringify(fabiola.otrosAntecedentes)).not.toMatch(/\b\d{1,3}\.\d{3}\.\d{3}-[\dkK]\b/);
    expect(JSON.stringify(fabiola.otrosAntecedentes)).not.toMatch(/FABIOLA|CAMPILLAI|ROJAS/i);

    const sinAntecedentes = REGISTROS_PROBIDAD.find((item) =>
      item.otrosAntecedentes.every((antecedente) => antecedente.descripcion === null));
    expect(sinAntecedentes).toBeDefined();
    expect(sinAntecedentes!.otrosAntecedentes[0]).toMatchObject({ estado: "sin_informacion_declarada" });
  });

  it("publica fechaAsuncion y fechaAdquisicion sin reinterpretar la fuente", () => {
    const fabiola = declaracionPorId("1728443")!;
    expect(fabiola.fechaAsuncion).toEqual({ valor: "2022-03-11", estado: null });
    expect(fabiola.activos.bienesInmueblesChile[0].fechaAdquisicion)
      .toEqual({ valor: "2014-02-17", estado: null });
    expect(fabiola.activos.vehiculosMotorizados[0].fechaAdquisicion)
      .toEqual({ valor: null, estado: "sin_informacion_declarada" });
    expect(fabiola.activos.derechosAccionesChile.every((item) => "fechaAdquisicion" in item)).toBe(true);
  });

  it("categoriasSinInformacion y campoOriginal dan trazabilidad sin perder categorías", () => {
    const fabiola = declaracionPorId("1728443")!;
    const vacias = categoriasSinInformacion(fabiola);
    expect(vacias).toContain("derechosAccionesChile");
    expect(vacias).not.toContain("actividades");
    expect(vacias).not.toContain("bienesInmueblesChile");
    expect(vacias).not.toContain("vehiculosMotorizados");
    expect(categoriasSinInformacion(fabiola, "declarante")).toContain("actividades");
    expect(categoriasSinInformacion(fabiola, "conyuge")).not.toContain("actividades");
    expect(campoOriginal("activos.bienesInmueblesChile[0].avaluoFiscal.valor"))
      .toBe("Bienes_Inmuebles_Situados_En_Chile[0].Avaluo_Fiscal");
    expect(campoOriginal("pasivos.montoGlobal.valor")).toBe("Monto_Global_Pesos");
    expect(campoOriginal("pasivos.deudas[0].monto.valor")).toBe("Individualiza_Deudas[0].Monto_Adeudado_Pesos");
  });

  it("todo monto declara tipoMonto y todo monto ausente declara estado, nunca cero", () => {
    let revisados = 0;
    for (const registro of REGISTROS_PROBIDAD) {
      visitarMontos({ activos: registro.activos, pasivos: registro.pasivos }, (monto) => {
        revisados += 1;
        expect(TIPOS_MONTO.has(monto.tipoMonto)).toBe(true);
        if (monto.valor === null) {
          expect(ESTADOS.has(monto.estado ?? "")).toBe(true);
          expect(monto.tipoMonto).toBe("no_informado");
        } else {
          expect(Number.isFinite(monto.valor)).toBe(true);
        }
      });
    }
    expect(revisados).toBeGreaterThan(1000);
    const sinMontos = probidadParaPolitico("Eileen Patricia Urqueta Rojas");
    expect(sinMontos?.pasivos.montoGlobal).toMatchObject({
      valor: null,
      tipoMonto: "no_informado",
      estado: "no_publicado",
    });
  });
});

describe("resumenDeclaracion", () => {
  it("no publica patrimonio neto ni cálculos propios", () => {
    const resumen = resumenDeclaracion(probidadParaPolitico("Eileen Patricia Urqueta Rojas"))!;
    expect(resumen.sumaAvaluosFiscal).toBeNull();
    expect(resumen.sumaPasivosGlobales).toBeNull();
    expect(resumen).not.toHaveProperty("netoDerivado");
    expect(resumen).not.toHaveProperty("esCalculoPropio");
    expect(resumenDeclaracion(null)).toBeNull();
  });

  it("verifica los valores exactos de la declaración Id 1728443 (Fabiola Campillai)", () => {
    const registro = declaracionPorId("1728443");
    expect(registro).not.toBeNull();
    expect(registro).toMatchObject({
      id: "1728443",
      idDeclaracion: 1728443,
      fecha: "2026-03-31",
      anio: 2026,
      cargo: { valor: "SENADOR(A)" },
      organismo: { valor: "SENADO" },
      matchNombre: "fabiola campillai rojas",
    });
    expect(registro!.activos.bienesInmueblesChile.map((item) => item.avaluoFiscal.valor)).toEqual([34628118, 7370670]);
    expect(registro!.activos.vehiculosMotorizados[0].avaluoFiscal.valor).toBe(57500000);

    const resumen = resumenDeclaracion(registro)!;
    expect(resumen.sumaAvaluosFiscal).toBe(99498788);
    expect(resumen.sumaPasivosGlobales).toBe(76713357);
    expect(resumen.obligacionesPorTipo.find((item) => item.tipo === "CRÉDITO AUTOMOTRIZ"))
      .toMatchObject({ cantidad: 1, montoTotal: 28007404 });
    expect(resumen.obligacionesPorTipo.find((item) => item.tipo === "CRÉDITO DE CONSUMO"))
      .toMatchObject({ cantidad: 1, montoTotal: 48705953 });
    expect(resumen.conteos).toMatchObject({
      inmuebles: 2, vehiculos: 1, sociedades: 0, actividades: 1, deudas: 2,
    });
  });

  it("separa declarante y cónyuge: la actividad LABORAL/CONDUCTOR/SENADO es del cónyuge", () => {
    const registro = declaracionPorId(1728443)!;
    const resumen = resumenDeclaracion(registro)!;
    expect(registro.actividades).toHaveLength(1);
    expect(registro.actividades[0]).toMatchObject({
      titular: "conyuge",
      fuente: "conyuge",
      tipo: { valor: "LABORAL" },
      rubro: { valor: "CONDUCTOR" },
      entidad: { valor: "SENADO" },
      fechaInicio: { valor: "2022-03-11" },
      fechaTermino: { valor: null, estado: "sin_informacion_declarada" },
      clasificacion: { valor: "REMUNERADA" },
    });
    expect(registro.actividades.filter((item) => item.titular === "declarante")).toHaveLength(0);
    expect(resumen.porTitular.declarante).toMatchObject({
      titular: "declarante",
      sumaAvaluosFiscal: 99498788,
      sumaPasivosGlobales: 76713357,
      conteos: { inmuebles: 2, vehiculos: 1, actividades: 0, deudas: 2 },
    });
    expect(resumen.porTitular.conyuge).toMatchObject({
      titular: "conyuge",
      sumaAvaluosFiscal: null,
      sumaPasivosGlobales: null,
      conteos: { inmuebles: 0, vehiculos: 0, actividades: 1, deudas: 0 },
    });
  });

  it("cuenta cada categoría disponible sin mezclar cifras de titulares", () => {
    const registro = probidadParaPolitico("Alejandro Kusanovic Glusevic")!;
    const resumen = resumenDeclaracion(registro)!;
    expect(resumen.conteos.inmuebles).toBe(
      resumen.porTitular.declarante.conteos.inmuebles + resumen.porTitular.conyuge.conteos.inmuebles,
    );
    expect(resumen.sumaAvaluosFiscal).toBe(
      (resumen.porTitular.declarante.sumaAvaluosFiscal ?? 0)
      + (resumen.porTitular.conyuge.sumaAvaluosFiscal ?? 0),
    );
    expect(Object.keys(resumen.conteos)).toEqual(expect.arrayContaining([
      "cuentasAhorro", "ahorroPrevisionalVoluntario", "depositosPlazo", "seguros",
      "contratosAdministracionValores", "derechosAgua", "concesiones", "mandatos",
      "otrasFuentesConflictoIntereses", "actividades", "deudas",
    ]));
  });
});

describe("compararDeclaraciones", () => {
  it("describe altas, bajas y variaciones sin inferir operaciones", () => {
    const comparacion = compararDeclaraciones("1728443", "1406519")!;
    expect(comparacion).not.toBeNull();
    expect(comparacion.noInferirTransacciones).toBe(true);
    expect(comparacion.masReciente).toBe("1728443");
    expect(comparacion.porCategoria.length).toBeGreaterThan(15);
    expect(comparacion.altas.length + comparacion.bajas.length + comparacion.variacionesMonto.length).toBeGreaterThan(0);
    expect(JSON.stringify(comparacion)).not.toMatch(/compra|venta|enajen|adquirid/i);
    for (const cambio of [...comparacion.altas, ...comparacion.bajas, ...comparacion.variacionesMonto]) {
      expect(["declarante", "conyuge"]).toContain(cambio.titular);
    }
  });

  it("usa la declaración más reciente por defecto", () => {
    const comparacion = compararDeclaraciones("1406519")!;
    expect(comparacion.idB).toBe("1728443");
    expect(comparacion.masReciente).toBe("1728443");
    expect(compararDeclaraciones("id-que-no-existe")).toBeNull();
    expect(compararDeclaraciones()).not.toBeNull();
  });
});
