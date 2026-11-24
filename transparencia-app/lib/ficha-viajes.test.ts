import { describe, expect, it } from "vitest";
import {
  fichaViajesGeneradaEn,
  fuentesViajes,
  normalizarMatchNombre,
  resumenViajes,
  viajesParaPolitico,
  type ViajeRecord,
} from "./ficha-viajes";

const registro = (overrides: Partial<ViajeRecord> = {}): ViajeRecord => ({
  id: "senado-misiones-1",
  fuente: "senado_misiones",
  matchNombre: "juan perez",
  nombre: "Juan Pérez",
  fecha: "2026-05-12",
  destino: "Brasil",
  objeto: "Reunión",
  tipo: "Misión al extranjero",
  financiadoPor: null,
  montoClp: 1000,
  montoEstado: "publicado",
  periodo: "2026-05",
  url: "https://example.test",
  atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
  ...overrides,
});

describe("ficha de viajes publicada", () => {
  it("importa el snapshot con fuentes y fecha de generación", () => {
    expect(fichaViajesGeneradaEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(fuentesViajes.map((fuente) => fuente.fuente)).toEqual([
      "senado_misiones", "senado_pasajes", "camara_viajes",
    ]);
    const camara = fuentesViajes.find((fuente) => fuente.fuente === "camara_viajes");
    expect(camara?.estado).toBe("bloqueado");
    expect(camara?.registros).toBe(0);
  });

  it("busca por coincidencia exacta del nombre normalizado", () => {
    expect(normalizarMatchNombre("  María  José  Pérez  ")).toBe("maria jose perez");
    const viajes = viajesParaPolitico("MIGUEL CALISTO ÁGUILA");
    expect(viajes.length).toBeGreaterThan(0);
    expect(viajes.every((viaje) => viaje.matchNombre === "miguel calisto aguila")).toBe(true);
    expect(viajes.every((viaje) => viaje.fuente === "senado_pasajes")).toBe(true);
    expect(viajes.every((viaje) => viaje.montoClp === null && viaje.montoEstado === "no_publicado")).toBe(true);
    expect(viajesParaPolitico("Nombre Que No Existe En El Snapshot")).toEqual([]);
    expect(viajesParaPolitico("   ")).toEqual([]);
  });

  it("nunca expone campos internos de la fuente del Senado", () => {
    const campos = new Set<string>();
    for (const viaje of viajesParaPolitico("MIGUEL CALISTO AGUILA")) Object.keys(viaje).forEach((key) => campos.add(key));
    expect(campos.has("ip")).toBe(false);
    expect(campos.has("usuario")).toBe(false);
  });
});

describe("resumenViajes", () => {
  it("suma únicamente montos publicados", () => {
    const resumen = resumenViajes([
      registro({ montoClp: 1000 }),
      registro({ id: "senado-pasajes-2", fuente: "senado_pasajes", montoClp: null, montoEstado: "no_publicado" }),
      registro({ id: "camara-viajes-3", fuente: "camara_viajes", montoClp: 2500 }),
    ]);
    expect(resumen).toEqual({
      count: 3,
      totalPublicado: 3500,
      porFuente: { senado_misiones: 1, senado_pasajes: 1, camara_viajes: 1 },
      montosCompletos: false,
    });
  });

  it("ausencia de monto publicado no es cero", () => {
    const resumen = resumenViajes([
      registro({ montoClp: null, montoEstado: "no_publicado" }),
      registro({ id: "senado-pasajes-2", fuente: "senado_pasajes", montoClp: null, montoEstado: "no_publicado" }),
    ]);
    expect(resumen.totalPublicado).toBeNull();
    expect(resumen.totalPublicado).not.toBe(0);
    expect(resumen.montosCompletos).toBe(false);
    expect(resumen.count).toBe(2);
  });

  it("marca montos completos cuando todas las filas publican monto", () => {
    expect(resumenViajes([registro(), registro({ id: "camara-viajes-3", fuente: "camara_viajes", montoClp: 5 })])).toMatchObject({
      count: 2,
      totalPublicado: 1005,
      montosCompletos: true,
    });
  });
});
