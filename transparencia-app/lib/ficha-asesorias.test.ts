import { describe, expect, it } from "vitest";
import {
  asesoriasParaPolitico,
  asesoriasSinContratoSenado,
  fichaAsesoriasGeneradaEn,
  fuentesAsesorias,
  normalizarMatchNombre,
  registrosAsesorias,
  resumenAsesorias,
  type AsesoriaRecord,
} from "./ficha-asesorias";

const registro = (overrides: Partial<AsesoriaRecord> = {}): AsesoriaRecord => ({
  id: "camara-asesorias-1",
  fuente: "camara_asesorias",
  politicoMatchNombre: "juan perez",
  asesorNombre: "Ana Pérez",
  tipoPersona: "natural",
  materia: null,
  fechaInicio: null,
  fechaTermino: null,
  periodo: "2026-09",
  montoPublicado: 100000,
  montoTipo: "pagos_mensuales",
  contratoUrl: "https://example.test/contrato",
  formularioUrl: null,
  informeUrl: null,
  estadoReserva: "publico",
  causalReserva: null,
  ambito: "individual",
  enlaceOrigen: "https://example.test",
  documentos: {
    contrato: { estado: "publico", url: "https://example.test/contrato", causal: null },
    informe: { estado: "publico", url: "https://example.test/informe", causal: null },
  },
  ...overrides,
});

describe("ficha de asesorías publicada", () => {
  it("importa el snapshot con fuentes, fecha y sección independiente", () => {
    expect(fichaAsesoriasGeneradaEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const nombres = fuentesAsesorias.map((fuente) => fuente.fuente);
    expect(nombres).toContain("camara_asesorias_local");
    expect(nombres.some((nombre) => nombre.startsWith("senado_contratos"))).toBe(true);
    expect(asesoriasSinContratoSenado).toBeGreaterThanOrEqual(0);
  });

  it("busca por coincidencia exacta del nombre normalizado", () => {
    expect(normalizarMatchNombre("  María  José  Pérez  ")).toBe("maria jose perez");
    const asesorias = asesoriasParaPolitico("Sergio Bobadilla Muñoz");
    expect(asesorias.length).toBeGreaterThan(0);
    expect(asesorias.every((registro) => registro.politicoMatchNombre === "sergio bobadilla munoz")).toBe(true);
    expect(asesorias.every((registro) => registrosAsesorias.includes(registro))).toBe(true);
    expect(asesoriasParaPolitico("Bobadilla")).toEqual([]);
    expect(asesoriasParaPolitico("   ")).toEqual([]);
  });
});

describe("resumenAsesorias", () => {
  const registros = [
    registro(),
    registro({
      id: "camara-asesorias-2",
      asesorNombre: "Consultora X",
      tipoPersona: "juridica",
      montoPublicado: 200000,
      estadoReserva: "reservado",
      causalReserva: "Art. 21 N°1 Letra b)",
      documentos: {
        contrato: { estado: "publico", url: "https://example.test/contrato2", causal: null },
        informe: { estado: "reservado", url: null, causal: "Art. 21 N°1 Letra b)" },
      },
    }),
    registro({
      id: "senado-asesorias-comite-3",
      politicoMatchNombre: null,
      asesorNombre: "Luis Soto",
      montoPublicado: 50000,
      montoTipo: "contractual",
      ambito: "comite",
      contratoUrl: null,
      documentos: undefined,
    }),
    registro({
      id: "camara-asesorias-4",
      periodo: "2026-08",
      montoPublicado: 999999,
      documentos: { contrato: { estado: "publico", url: "https://example.test/4", causal: null } },
    }),
    registro({
      id: "camara-asesorias-5",
      asesorNombre: "Ana Pérez",
      tipoPersona: "juridica",
      montoPublicado: null,
      montoTipo: "no_informado",
      contratoUrl: null,
      documentos: undefined,
    }),
  ];

  it("separa montos por tipo y por periodo seleccionado", () => {
    const resumen = resumenAsesorias(registros);
    expect(resumen.periodoSeleccionado).toBe("2026-09");
    expect(resumen.montoPorPeriodo).toEqual({
      "2026-09|pagos_mensuales": 300000,
      "2026-09|contractual": 50000,
    });
    expect(Object.values(resumen.montoPorPeriodo).reduce((suma, monto) => suma + monto, 0)).toBe(350000);
    expect(resumen.montoPorPeriodo["2026-08|pagos_mensuales"]).toBeUndefined();
  });

  it("respeta el periodo solicitado y ausencia de periodo", () => {
    expect(resumenAsesorias(registros, "2026-08").montoPorPeriodo).toEqual({ "2026-08|pagos_mensuales": 999999 });
    expect(resumenAsesorias(registros, null).montoPorPeriodo).toEqual({});
    expect(resumenAsesorias(registros, "2026-10").montoPorPeriodo).toEqual({});
  });

  it("cuenta documentos, proveedores, ámbitos y años sin inferir importes", () => {
    const resumen = resumenAsesorias(registros);
    expect(resumen).toMatchObject({
      asesoresÚnicos: 3,
      asesoriasRegistradas: 5,
      informesDisponibles: 1,
      informesReservados: 1,
      registrosSinDocumentos: 2,
      porAnio: { "2026": 5 },
      porTipoProveedor: { natural: 3, juridica: 2 },
      porAmbito: { individual: 4, comite: 1 },
    });
  });

  it("un conjunto vacío no produce importes ni categorías inventadas", () => {
    expect(resumenAsesorias([])).toEqual({
      asesoresÚnicos: 0,
      asesoriasRegistradas: 0,
      montoPorPeriodo: {},
      periodoSeleccionado: null,
      informesDisponibles: 0,
      informesReservados: 0,
      registrosSinDocumentos: 0,
      porAnio: {},
      porTipoProveedor: { natural: 0, juridica: 0 },
      porAmbito: { individual: 0, comite: 0 },
    });
  });
});
