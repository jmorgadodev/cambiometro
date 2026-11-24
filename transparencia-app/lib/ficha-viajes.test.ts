import { describe, expect, it } from "vitest";
import {
  fichaViajesGeneradaEn,
  fuentesViajes,
  SIN_ENLACE_DIRECTO,
  normalizarMatchNombre,
  resumenViajes,
  viajesParaPolitico,
  type ViajeRecord,
} from "./ficha-viajes";

const registro = (overrides: Partial<ViajeRecord> = {}): ViajeRecord => ({
  id: "senado-misiones-1",
  fuente: "senado_misiones",
  fuentes: [{ fuente: "senado_misiones", idFuente: "1", url: "https://example.test", duplicadoDe: null }],
  duplicadoDe: [],
  matchNombre: "juan perez",
  clavePersona: "juan perez",
  nombre: "Juan Pérez",
  fecha: "2026-05-12",
  fechaSalida: null,
  fechaRegreso: null,
  duracionDias: null,
  destinoOriginal: "Brasil",
  destinoNormalizado: "Brasil",
  precisionDestino: "pais",
  motivoOriginal: "Reunión",
  motivoExplicado: "Reunión",
  tipo: "mision_internacional",
  grupoVisual: "mision_internacional",
  naturalezaMonto: "costo_total",
  montoClp: 1000,
  montoEstado: "informado",
  montosPorFuente: [{ fuente: "senado_misiones", naturalezaMonto: "costo_total", montoClp: 1000, montoEstado: "informado" }],
  financiador: null,
  financiadorTipo: "no_informado",
  gestionInvitacion: null,
  periodo: "2026-05",
  url: "https://example.test",
  atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
  ...overrides,
});

describe("ficha de viajes publicada", () => {
  it("importa el snapshot con las cuatro fuentes y fecha de generación", () => {
    expect(fichaViajesGeneradaEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(fuentesViajes.map((fuente) => fuente.fuente)).toEqual([
      "senado_misiones", "senado_pasajes", "senado_viaticos", "camara_viajes",
    ]);
    const camara = fuentesViajes.find((fuente) => fuente.fuente === "camara_viajes");
    expect(camara?.estado).toBe("bloqueado");
    expect(camara?.registros).toBe(0);
    const viaticos = fuentesViajes.find((fuente) => fuente.fuente === "senado_viaticos");
    expect(viaticos?.descripcion).toContain("viáticos");
  });

  it("busca por coincidencia exacta del nombre normalizado", () => {
    expect(normalizarMatchNombre("  María  José  Pérez  ")).toBe("maria jose perez");
    const viajes = viajesParaPolitico("MIGUEL CALISTO ÁGUILA");
    expect(viajes.length).toBeGreaterThan(0);
    expect(viajes.every((viaje) => viaje.matchNombre === "miguel calisto aguila")).toBe(true);
    expect(viajes.every((viaje) => viaje.fuente === "senado_pasajes")).toBe(true);
    expect(viajes.every((viaje) => viaje.tipo === "pasaje_aereo_nacional")).toBe(true);
    expect(viajes.every((viaje) => viaje.montoClp === null && viaje.montoEstado === "no_disponible")).toBe(true);
    expect(viajes.every((viaje) => typeof viaje.url === "string" && viaje.url.includes("filters%5Bid%5D"))).toBe(true);
    expect(viajes.every((viaje) => viaje.grupoVisual === "pasaje_aereo")).toBe(true);
    expect(viajes.every((viaje) => viaje.duracionDias === null)).toBe(true);
    expect(viajesParaPolitico("Nombre Que No Existe En El Snapshot")).toEqual([]);
    expect(viajesParaPolitico("   ")).toEqual([]);
  });

  it("expone el texto para registros sin enlace directo, nunca /fuentes/", () => {
    expect(SIN_ENLACE_DIRECTO).toBe("Registro sin enlace directo");
    expect(fuentesViajes.every((fuente) => !fuente.url.includes("/fuentes/"))).toBe(true);
  });

  it("nunca expone campos internos de la fuente del Senado", () => {
    const campos = new Set<string>();
    for (const viaje of viajesParaPolitico("MIGUEL CALISTO AGUILA")) Object.keys(viaje).forEach((key) => campos.add(key));
    expect(campos.has("ip")).toBe(false);
    expect(campos.has("usuario")).toBe(false);
  });
});

describe("resumenViajes", () => {
  it("separa montos por naturaleza y no calcula un total mezclado", () => {
    const resumen = resumenViajes([
      registro({ montoClp: 1000 }),
      registro({
        id: "senado-viaticos-2", fuente: "senado_viaticos", tipo: "viaje_transparencia_lobby",
        grupoVisual: "viatico",
        naturalezaMonto: "viatico", montoClp: 2000, montoEstado: "informado",
      }),
      registro({
        id: "senado-viaticos-3", fuente: "senado_viaticos", tipo: "viaje_transparencia_lobby",
        grupoVisual: "viatico",
        naturalezaMonto: "viatico", montoClp: 500, montoEstado: "informado",
        periodo: "2025-02", financiador: "Fundación Privada",
      }),
      registro({
        id: "senado-pasajes-4", fuente: "senado_pasajes", tipo: "pasaje_aereo_nacional",
        grupoVisual: "pasaje_aereo",
        naturalezaMonto: "pasaje", montoClp: null, montoEstado: "no_disponible",
      }),
      registro({ id: "camara-viajes-5", fuente: "camara_viajes", montoClp: null, montoEstado: "no_publicado" }),
    ]);

    expect(resumen.count).toBe(5);
    expect(resumen.misionesInternacionales).toBe(2);
    expect(resumen.viajesNacionales).toBe(0);
    expect(resumen.viaticosInformados).toBe(2);
    expect(resumen.pasajesInformados).toBe(1);
    expect(resumen.registrosSinMontos).toBe(2);
    expect(resumen.porTipo).toEqual({
      mision_internacional: 2,
      viaje_transparencia_lobby: 2,
      pasaje_aereo_nacional: 1,
      otro_desplazamiento: 0,
    });
    expect(resumen.montosPorNaturaleza).toEqual({
      costo_total: { total: 1000, registrosConMonto: 1 },
      viatico: { total: 2500, registrosConMonto: 2 },
      pasaje: { total: null, registrosConMonto: 0 },
    });
    expect(resumen.registrosSinMonto).toBe(2);
    expect(resumen.porAnio).toEqual({ 2026: 4, 2025: 1 });
    expect(resumen.porFinanciador).toEqual({ no_informado: 4, "Fundación Privada": 1 });
    expect(Object.keys(resumen)).not.toContain("totalPublicado");
    expect(JSON.stringify(resumen)).not.toContain("totalPublicado");
    // Compatibilidad no enumerable con el panel publicado: nunca una suma.
    expect(resumen.totalPublicado).toBeNull();
    expect(resumen.montosCompletos).toBe(false);
    expect(resumen.porFuente).toEqual({
      senado_misiones: 1, senado_viaticos: 2, senado_pasajes: 1, camara_viajes: 1,
    });
  });

  it("cero explícito cuenta como monto informado, sin convertir ausencias en cero", () => {
    const resumen = resumenViajes([
      registro({ id: "camara-viajes-cero", montoClp: 0, montoEstado: "informado_cero", financiador: "Cámara de Diputados" }),
      registro({ id: "senado-misiones-sin", montoClp: null, montoEstado: "no_publicado" }),
    ]);
    expect(resumen.montosPorNaturaleza.costo_total).toEqual({ total: 0, registrosConMonto: 1 });
    expect(resumen.registrosSinMonto).toBe(1);
    expect(resumen.porFinanciador).toEqual({ "Cámara de Diputados": 1, no_informado: 1 });
  });

  it("un resumen vacío no produce totales", () => {
    const resumen = resumenViajes([]);
    expect(resumen.count).toBe(0);
    expect(resumen.registrosSinMonto).toBe(0);
    expect(resumen.montosPorNaturaleza).toEqual({});
    expect(resumen.porTipo.mision_internacional).toBe(0);
  });
});
