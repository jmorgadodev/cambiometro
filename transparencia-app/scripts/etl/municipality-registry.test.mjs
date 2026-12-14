import { describe, expect, it } from "vitest";
import { createMunicipalityRegistry } from "./municipality-registry.mjs";

function catalog() {
  const communes = Array.from({ length: 346 }, (_, index) => ({
    id: `muni-c${index}`,
    nombre_comuna: `Comuna ${index}`,
    tiene_municipalidad_propia: true,
  }));
  communes[0] = { id: "muni-lascondes", nombre_comuna: "Las Condes", tiene_municipalidad_propia: true };
  communes[1] = { id: "muni-maipu", nombre_comuna: "Maipú", tiene_municipalidad_propia: true };
  return communes;
}

describe("registro de municipalidades CPLT", () => {
  it("resuelve la corporación de educación y salud a su comuna", () => {
    const registry = createMunicipalityRegistry(catalog());
    expect(registry.resolve("Corporación de Educación y Salud de Las Condes")).toBe("muni-lascondes");
    expect(registry.resolve("Corporación de Educación y Salud de Maipú")).toBe("muni-maipu");
  });

  it("mantiene las resoluciones directas de municipalidad conocidas", () => {
    const registry = createMunicipalityRegistry(catalog());
    expect(registry.resolve("Municipalidad de Las Condes")).toBe("muni-lascondes");
    expect(registry.resolve("Municipalidad de LasCondes")).toBe("muni-lascondes");
    expect(registry.resolve("Municipalidad de Maipú")).toBe("muni-maipu");
    expect(registry.resolve("Servicio de Registro Civil e Identificación")).toBeNull();
  });

  it("sigue rechazando municipalidades fuera del catálogo", () => {
    const registry = createMunicipalityRegistry(catalog());
    expect(() => registry.resolve("Municipalidad de Ñuñoa")).toThrow("CPLT_UNKNOWN_MUNICIPALITY");
  });
});
