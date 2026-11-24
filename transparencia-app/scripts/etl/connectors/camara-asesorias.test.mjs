import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CAMARA_ASESORIAS_URL,
  esBloqueoCamaraAsesorias,
  estadoReservaCamara,
  fetchAsesoriasCamara,
  normalizarFilaCamara,
  normalizarMatchNombre,
  parseMontoCamara,
  parseTablaAsesoriasCamara,
  periodoDesdeEtiqueta,
  registrosDesdeSnapshotLocal,
  tipoPersonaDesdeNombre,
} from "./camara-asesorias.mjs";

afterEach(() => vi.unstubAllGlobals());

const fila = (folio, asesor, monto, diputado, reserva = "Sin Reserva") => ({
  values: { Folio: folio, Asesor: asesor, Monto: monto, Diputado: diputado, "Reserva de Confidencialidad": reserva },
  sourceLinks: [],
});

const snapshot = {
  diputados: {
    "1009": {
      transparencia_camara: {
        asesorias_externas: {
          status: "available",
          period: "septiembre 2026",
          source_url: CAMARA_ASESORIAS_URL,
          rows: [fila("9001", "Asesora Publicada", "500.000", "Alessandri, Jorge")],
          periods: [
            { period: "agosto 2026", status: "available", rows: [fila("8001", "Asesora Publicada", "250.000", "Alessandri, Jorge")] },
            { period: "septiembre 2026", status: "available", rows: [fila("9001", "Asesora Publicada", "500.000", "Alessandri, Jorge")] },
          ],
        },
      },
    },
    "1017": {
      transparencia_camara: {
        asesorias_externas: {
          status: "available",
          period: "septiembre 2026",
          rows: [fila("9001", "Corporación Centro de Estudios", "120.000", "Villar, Ignacio")],
        },
      },
    },
  },
};

const profiles = {
  "1009": { name: "Jorge Alessandri Vergara" },
  "1017": { name: "Ignacio Villar Figueroa" },
};

describe("normalización de asesorías de la Cámara", () => {
  it("convierte el mes publicado y normaliza nombres", () => {
    expect(periodoDesdeEtiqueta("septiembre 2026")).toBe("2026-09");
    expect(periodoDesdeEtiqueta("mes sin fecha")).toBeNull();
    expect(normalizarMatchNombre("  María  José  Pérez  ")).toBe("maria jose perez");
    expect(tipoPersonaDesdeNombre("Corporación Centro de Estudios")).toBe("juridica");
  });

  it("el monto mensual ausente no se convierte en cero", () => {
    expect(parseMontoCamara("500.000")).toBe(500000);
    expect(parseMontoCamara("$ 250.000")).toBe(250000);
    expect(parseMontoCamara("-")).toBeNull();
    expect(parseMontoCamara("")).toBeNull();
  });

  it("conserva la causal de reserva publicada", () => {
    expect(estadoReservaCamara("Sin Reserva")).toEqual({ estado: "publico", causal: null });
    expect(estadoReservaCamara("Reservado por: Art. 21 N°1")).toEqual({ estado: "reservado", causal: "Art. 21 N°1" });
    expect(estadoReservaCamara("")).toEqual({ estado: "no_disponible", causal: null });
  });
});

describe("snapshot local de la Cámara", () => {
  it("crea un registro por mes y no duplica las filas del nivel superior", () => {
    const registros = registrosDesdeSnapshotLocal(snapshot, { profiles });
    expect(registros).toHaveLength(3);
    expect(registros.map((registro) => registro.periodo)).toEqual(["2026-08", "2026-09", "2026-09"]);
    expect(registros[0]).toMatchObject({
      fuente: "camara_asesorias",
      politicoMatchNombre: "jorge alessandri vergara",
      asesorNombre: "Asesora Publicada",
      montoPublicado: 250000,
      montoTipo: "pagos_mensuales",
      estadoReserva: "publico",
      ambito: "individual",
    });
    expect(registros.every((registro) => registro.montoTipo === "pagos_mensuales")).toBe(true);
  });

  it("no mezcla folios repetidos en identificadores", () => {
    const registros = registrosDesdeSnapshotLocal(snapshot, { profiles });
    expect(new Set(registros.map((registro) => registro.id)).size).toBe(3);
    expect(registros.filter((registro) => registro.folio === "9001")).toHaveLength(2);
  });

  it("no fabrica enlaces de documentos cuando el snapshot no los publica", () => {
    const registros = registrosDesdeSnapshotLocal(snapshot, { profiles });
    expect(registros.every((registro) => !registro.contratoUrl && !registro.formularioUrl && !registro.informeUrl)).toBe(true);
    expect(registros[0].documentos).toEqual({
      contrato: { estado: "no_disponible", url: null, causal: null },
      formulario: { estado: "no_disponible", url: null, causal: null },
      informe: { estado: "no_disponible", url: null, causal: null },
    });
  });

  it("conserva la reserva de una fila publicada", () => {
    const reservado = structuredClone(snapshot);
    reservado.diputados["1009"].transparencia_camara.asesorias_externas.periods[0].rows[0]
      .values["Reserva de Confidencialidad"] = "Reservado por: Art. 21 N°1 Letra b)";
    const registro = registrosDesdeSnapshotLocal(reservado, { profiles })[0];
    expect(registro.estadoReserva).toBe("reservado");
    expect(registro.causalReserva).toBe("Art. 21 N°1 Letra b)");
    expect(registro.documentos.informe).toMatchObject({ estado: "reservado", url: null });
  });
});

describe("tabla global y bloqueo de la Cámara", () => {
  const html = `<table><tr><td>Folio</td><td>Asesor</td><td>Monto</td><td>Diputado</td><td>Reserva de Confidencialidad</td></tr>
    <tr><td><a href="/docx.aspx?id=1">Ver</a></td><td>Juan Pérez</td><td>100.000</td><td>Alessandri, Jorge</td><td>Sin Reserva</td></tr></table>`;

  it("asigna el diputado por catálogo oficial cuando la tabla está disponible", () => {
    const resultado = parseTablaAsesoriasCamara(html, { profiles });
    expect(resultado.registros).toHaveLength(1);
    expect(resultado.sinAsignar).toHaveLength(0);
    expect(resultado.registros[0]).toMatchObject({
      politicoMatchNombre: "jorge alessandri vergara",
      montoPublicado: 100000,
      montoTipo: "pagos_mensuales",
    });
  });

  it("registra 403 como bloqueo sin fabricar filas", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    await expect(fetchAsesoriasCamara()).rejects.toThrow(/403/);
    await fetchAsesoriasCamara().catch((error) => expect(esBloqueoCamaraAsesorias(error)).toBe(true));
  });

  it("un enlace de formulario se conserva como documento del registro", () => {
    const registro = normalizarFilaCamara({
      values: { Folio: "1", Asesor: "Juan Pérez", Monto: "50.000", Diputado: "Alessandri, Jorge" },
      sourceLinks: ["https://www.camara.cl/doc/formulario.aspx?id=1"],
    }, { nombreOficial: "Jorge Alessandri Vergara", periodo: "2026-01" });
    expect(registro.formularioUrl).toMatch(/formulario/);
    expect(registro.documentos.formulario).toMatchObject({ estado: "publico" });
    expect(registro.montoTipo).toBe("pagos_mensuales");
  });
});
