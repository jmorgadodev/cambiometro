import { describe, expect, it } from "vitest";
import {
  ACTIVIDAD_NO_DETALLADA,
  DOCUMENTO_NO_DISPONIBLE,
  MATERIA_NO_ESPECIFICADA,
  SERVICIOS_NO_ESPECIFICADOS,
  asesoriasParaPolitico,
  asesoriasSinContratoSenado,
  camaraParaPolitico,
  estructuraAsesorias,
  fichaAsesoriasGeneradaEn,
  fuentesAsesorias,
  normalizarMatchNombre,
  proveedoresParaPolitico,
  registrosAsesorias,
  resumenAsesorias,
  type AsesoriaRecord,
} from "./ficha-asesorias";

const registro = (overrides: Partial<AsesoriaRecord> = {}): AsesoriaRecord => ({
  id: "camara-asesorias-1",
  fuente: "camara_asesorias",
  camara: "camara",
  registroTipo: "periodo",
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
  descripcionActividad: null,
  documentos: {
    contrato: {
      estado: "publico", estadoPublicacion: "publico", url: "https://example.test/contrato",
      causal: null, contenidoEstado: "no_disponible", contenidoResumen: null, textoOriginal: null,
    },
    informe: {
      estado: "publico", estadoPublicacion: "publico", url: "https://example.test/informe",
      causal: null, contenidoEstado: "no_disponible", contenidoResumen: null, textoOriginal: null,
    },
  },
  ...overrides,
});

const DIPUTADO = "Jorge Alessandri Vergara";
const SENADOR = "Paulina Vodanovic Rojas";

describe("ficha de asesorías publicada", () => {
  it("importa el snapshot con fuentes, fecha y sección independiente", () => {
    expect(fichaAsesoriasGeneradaEn).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const nombres = fuentesAsesorias.map((fuente) => fuente.fuente);
    expect(nombres).toContain("camara_asesorias_local");
    expect(nombres.some((nombre) => nombre.startsWith("senado_contratos"))).toBe(true);
    expect(asesoriasSinContratoSenado).toBeGreaterThanOrEqual(0);
  });

  it("expone profesionales, contratos, formularios e informes en el dataset", () => {
    expect(estructuraAsesorias.profesionales.length).toBeGreaterThan(0);
    expect(estructuraAsesorias.contratos.length).toBeGreaterThan(0);
    expect(estructuraAsesorias.formularios.length).toBeGreaterThan(0);
    expect(estructuraAsesorias.informes.length).toBeGreaterThan(0);
    expect(registrosAsesorias.every((registro) => registro.camara === "senado" || registro.camara === "camara")).toBe(true);
    expect(registrosAsesorias.every((registro) => registro.materia === null)).toBe(true);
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

  it("resuelve el cargo y excluye la cámara contraria automáticamente", () => {
    expect(camaraParaPolitico(SENADOR)).toBe("senado");
    expect(camaraParaPolitico(DIPUTADO)).toBe("camara");
    expect(camaraParaPolitico("Nombre que no está en el catálogo")).toBeNull();

    const mixtos = [
      registro({ id: "c1", politicoMatchNombre: "jorge alessandri vergara", camara: "camara" }),
      registro({ id: "s1", politicoMatchNombre: "jorge alessandri vergara", camara: "senado" }),
    ];
    expect(asesoriasParaPolitico(DIPUTADO, { registros: mixtos }).map((fila) => fila.id)).toEqual(["c1"]);
    expect(asesoriasParaPolitico(SENADOR, {
      registros: mixtos.map((fila) => ({ ...fila, politicoMatchNombre: "paulina vodanovic rojas" })),
    }).map((fila) => fila.id)).toEqual(["s1"]);
    expect(asesoriasParaPolitico(DIPUTADO, { registros: mixtos, camara: null })).toHaveLength(2);
    expect(asesoriasParaPolitico(DIPUTADO, { registros: mixtos, camara: "senado" }).map((fila) => fila.id)).toEqual(["s1"]);
    expect(asesoriasParaPolitico("Sergio Bobadilla Muñoz").every((fila) => fila.camara === "camara")).toBe(true);
    expect(asesoriasParaPolitico(SENADOR).every((fila) => fila.camara === "senado")).toBe(true);
  });

  it("no publica textos de bloqueo en las fuentes", () => {
    expect(fuentesAsesorias.every((fuente) => fuente.estado !== "bloqueado")).toBe(true);
    expect(fuentesAsesorias.some((fuente) => fuente.motivo && !/fuente bloqueada/i.test(fuente.motivo))).toBe(true);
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
        contrato: {
          estado: "publico", estadoPublicacion: "publico", url: "https://example.test/contrato2", causal: null,
        },
        informe: {
          estado: "reservado", estadoPublicacion: "reservado", url: null, causal: "Art. 21 N°1 Letra b)",
        },
      },
    }),
    registro({
      id: "senado-asesorias-comite-3",
      politicoMatchNombre: null,
      asesorNombre: "Luis Soto",
      camara: "senado",
      registroTipo: "contrato",
      fechaInicio: "2026-01-01",
      fechaTermino: "2026-12-31",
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
      documentos: {
        contrato: { estado: "publico", estadoPublicacion: "publico", url: "https://example.test/4", causal: null },
      },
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
    expect(resumen.montosPorTipo).toEqual({
      contractual: 50000,
      honorarios_informados: 0,
      pagos_mensuales: 1299999,
      no_informado: 0,
    });
  });

  it("respeta el periodo solicitado y ausencia de periodo", () => {
    expect(resumenAsesorias(registros, "2026-08").montoPorPeriodo).toEqual({ "2026-08|pagos_mensuales": 999999 });
    expect(resumenAsesorias(registros, null).montoPorPeriodo).toEqual({});
    expect(resumenAsesorias(registros, "2026-10").montoPorPeriodo).toEqual({});
  });

  it("cuenta documentos, profesionales, contratos y períodos por separado", () => {
    const resumen = resumenAsesorias(registros);
    expect(resumen).toMatchObject({
      asesoresÚnicos: 3,
      profesionalesIdentificados: 4,
      asesoriasRegistradas: 5,
      contratosRegistrados: 1,
      periodosPrestacion: 4,
      formulariosDisponibles: 0,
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
      profesionalesIdentificados: 0,
      asesoriasRegistradas: 0,
      contratosRegistrados: 0,
      periodosPrestacion: 0,
      montoPorPeriodo: {},
      montosPorTipo: { contractual: 0, honorarios_informados: 0, pagos_mensuales: 0, no_informado: 0 },
      periodoSeleccionado: null,
      formulariosDisponibles: 0,
      informesDisponibles: 0,
      informesReservados: 0,
      registrosSinDocumentos: 0,
      porAnio: {},
      porTipoProveedor: { natural: 0, juridica: 0 },
      porAmbito: { individual: 0, comite: 0 },
    });
  });
});

describe("proveedoresParaPolitico", () => {
  it("agrupa por proveedor, no por registro ni por documento", () => {
    const proveedores = proveedoresParaPolitico("Carolina Goic Boroevic");
    const registros = asesoriasParaPolitico("Carolina Goic Boroevic");
    expect(registros.length).toBeGreaterThan(proveedores.length);
    expect(proveedores.length).toBeGreaterThan(1);
    expect(new Set(proveedores.map((proveedor) => `${proveedor.identificacion}|${proveedor.tipoPersona}`)).size)
      .toBe(proveedores.length);
    expect(proveedores.every((proveedor) => proveedor.camara === "senado")).toBe(true);
    expect(proveedores.every((proveedor) => proveedor.organismoContratante === "Senado de Chile")).toBe(true);
    expect(proveedores.every((proveedor) => proveedor.materia === MATERIA_NO_ESPECIFICADA)).toBe(true);
    const documentos = proveedores.flatMap((proveedor) => proveedor.documentos);
    expect(documentos.length).toBeGreaterThan(0);
    expect(documentos.every((documento) => !documento.url || !documento.url.includes("/fuentes/"))).toBe(true);
    expect(registros.flatMap((fila) => [fila.contratoUrl, fila.formularioUrl, fila.informeUrl])
      .every((url) => !url || !url.includes("/fuentes/"))).toBe(true);
  });

  it("conserva servicios del contrato, montos separados y actividad no detallada", () => {
    const proveedor = proveedoresParaPolitico(DIPUTADO, {
      camara: null,
      registros: [
        registro({
          id: "contrato-1",
          politicoMatchNombre: "jorge alessandri vergara",
          asesorNombre: "Ana Pérez",
          camara: "senado",
          registroTipo: "contrato",
          fechaInicio: "2026-01-01",
          fechaTermino: "2026-12-31",
          periodo: "2026-01",
          montoPublicado: 1000000,
          montoTipo: "contractual",
          contratoUrl: "https://example.test/contrato-1",
          documentos: {
            contrato: {
              estado: "publico", estadoPublicacion: "publico", url: "https://example.test/contrato-1", causal: null,
              contenidoEstado: "disponible", contenidoResumen: "Texto extraído del contrato sobre apoyo técnico.",
              textoOriginal: "Texto extraído del contrato sobre apoyo técnico.",
            },
          },
        }),
        registro({
          id: "periodo-1",
          politicoMatchNombre: "jorge alessandri vergara",
          asesorNombre: "Ana Pérez",
          camara: "camara",
          registroTipo: "periodo",
          periodo: "2026-09",
          montoPublicado: 250000,
          montoTipo: "pagos_mensuales",
          contratoUrl: null,
          documentos: undefined,
        }),
      ],
    });
    expect(proveedor).toHaveLength(1);
    expect(proveedor[0].contratos).toHaveLength(1);
    expect(proveedor[0].contratos[0]).toMatchObject({
      fechaInicio: "2026-01-01",
      fechaTermino: "2026-12-31",
      servicios: "Texto extraído del contrato sobre apoyo técnico.",
      montoContractual: 1000000,
      estado: "publico",
    });
    expect(proveedor[0].actividades).toHaveLength(2);
    expect(proveedor[0].actividades.find((actividad) => actividad.periodo === "2026-01")?.monto).toBeNull();
    expect(proveedor[0].actividades.find((actividad) => actividad.periodo === "2026-09")?.monto).toBe(250000);
    expect(proveedor[0].actividades.find((actividad) => actividad.periodo === "2026-09")?.descripcion)
      .toBe(ACTIVIDAD_NO_DETALLADA);
    expect(proveedor[0].documentos.length).toBeGreaterThan(0);
  });

  it("etiqueta estados documentales sin enlaces de /fuentes/", () => {
    const proveedores = proveedoresParaPolitico(DIPUTADO, {
      registros: [registro({
        politicoMatchNombre: "jorge alessandri vergara",
        periodo: "2026-01",
        contratoUrl: "https://example.test/fuentes/contrato-interno",
        documentos: {
          contrato: {
            estado: "publico", estadoPublicacion: "publico", url: "https://example.test/fuentes/contrato-interno", causal: null,
          },
          formulario: {
            estado: "no_disponible", estadoPublicacion: "no_publicado", url: null, causal: null,
          },
          informe: {
            estado: "reservado", estadoPublicacion: "reservado", url: null, causal: "Art. 21 N°1 Letra b)",
          },
        },
      })],
    });
    const documentos = proveedores[0].documentos;
    expect(documentos.every((documento) => documento.url === null)).toBe(true);
    expect(documentos.map((documento) => documento.estado)).toEqual(["no_disponible", "no_publicado", "reservado"]);
    expect(documentos.every((documento) => documento.etiqueta === DOCUMENTO_NO_DISPONIBLE)).toBe(true);
    expect(documentos.find((documento) => documento.tipo === "informe")?.causal).toBe("Art. 21 N°1 Letra b)");
  });

  it("etiqueta el formulario con el mes publicado y no inventa materia", () => {
    const proveedores = proveedoresParaPolitico(DIPUTADO, {
      registros: [registro({
        politicoMatchNombre: "jorge alessandri vergara",
        periodo: "2026-01",
        registroTipo: "contrato",
        fechaInicio: "2026-01-01",
        fechaTermino: "2026-12-31",
        contratoUrl: null,
        formularioUrl: "https://example.test/formulario",
        documentos: {
          formulario: {
            estado: "publico", estadoPublicacion: "publico", url: "https://example.test/formulario", causal: null,
          },
        },
      })],
    });
    expect(proveedores[0].materia).toBe(MATERIA_NO_ESPECIFICADA);
    expect(proveedores[0].contratos[0].servicios).toBe(SERVICIOS_NO_ESPECIFICADOS);
    expect(proveedores[0].contratos[0].montoContractual).toBeNull();
    expect(proveedores[0].documentos.find((documento) => documento.tipo === "formulario")?.etiqueta)
      .toBe("Ver formulario de actividades de enero de 2026");
  });
});
