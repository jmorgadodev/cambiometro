import { describe, expect, it } from "vitest";
import {
  normalizarNombreProbidad,
  probidadParaPolitico,
  REGISTROS_PROBIDAD,
  resumenProbidad,
} from "./ficha-probidad";

describe("dataset local de patrimonio declarado", () => {
  it("cruza por nombre completo normalizado, sin tildes ni distinción de mayúsculas", () => {
    expect(normalizarNombreProbidad("  AGUSTÍN   Matías Romero Leiva ")).toBe("agustin matias romero leiva");
    const registro = probidadParaPolitico("Agustín Matías Romero Leiva");
    expect(registro).not.toBeNull();
    expect(registro?.matchNombre).toBe("agustin matias romero leiva");
    expect(probidadParaPolitico("agustin matias romero leiva")?.id).toBe(registro?.id);
    expect(registro?.nombreCompleto).toContain("ROMERO LEIVA");
    expect(registro?.urlOficial).toContain("datos.cplt.cl");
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

  it("no publica RUT personal, domicilio, patente ni nombres de familiares", () => {
    const serialized = JSON.stringify(REGISTROS_PROBIDAD);
    for (const patron of [/"run"\s*:/i, /"rut"\s*:/i, /"rutPersona"\s*:/i, /"domicilio"\s*:/i,
      /"placaPatente"\s*:/i, /"datosParientes"\s*:/i, /"otrosAntecedentes"\s*:/i]) {
      expect(serialized).not.toMatch(patron);
    }
    for (const registro of REGISTROS_PROBIDAD) {
      expect(Number.isInteger(registro.familiaresCount)).toBe(true);
      expect(registro.familiaresCount).toBeGreaterThanOrEqual(0);
    }
  });

  it("conserva una sola declaración por nombre normalizado", () => {
    const nombres = REGISTROS_PROBIDAD.map((registro) => registro.matchNombre);
    expect(nombres.length).toBeGreaterThan(150);
    expect(new Set(nombres).size).toBe(nombres.length);
    expect(new Set(REGISTROS_PROBIDAD.map((registro) => registro.id)).size).toBe(REGISTROS_PROBIDAD.length);
  });

  it("no convierte montos ausentes en cero", () => {
    const sinMontos = probidadParaPolitico("Eileen Patricia Urqueta Rojas");
    expect(sinMontos).not.toBeNull();
    const resumen = resumenProbidad(sinMontos);
    expect(resumen).toMatchObject({
      totalActivosDeclarados: null,
      totalPasivosDeclarados: null,
      netoDerivado: null,
      esCalculoPropio: true,
    });
    expect(resumenProbidad(null)).toBeNull();
  });

  it("suma los montos declarados sin duplicar deudas ni mezclar monedas", () => {
    const registro = probidadParaPolitico("Agustín Matías Romero Leiva")!;
    const resumen = resumenProbidad(registro)!;
    expect(resumen.totalPasivosDeclarados).toBe(registro.pasivos.montoGlobal);
    expect(resumen.esCalculoPropio).toBe(true);
    expect(resumen.netoDerivado).toBe(resumen.totalActivosDeclarados! - resumen.totalPasivosDeclarados!);

    const conOtraMoneda = probidadParaPolitico("Alejandro Kusanovic Glusevic")!;
    const resumenOtraMoneda = resumenProbidad(conOtraMoneda)!;
    expect(resumenOtraMoneda.montosEnOtraMoneda).toBeGreaterThan(0);
    expect(resumenOtraMoneda.totalPasivosDeclarados).toBeNull();
    expect(resumenOtraMoneda.netoDerivado).toBeNull();
    expect(conOtraMoneda.reservadoFieldsCount).toBeGreaterThan(0);
  });
});
