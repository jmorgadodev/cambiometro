import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchMisionesSenado,
  fetchPasajesSenado,
  normalizarMisionSenado,
  normalizarMatchNombre,
  normalizarPasajeSenado,
  parseMontoSenado,
} from "./senado-viajes.mjs";

afterEach(() => vi.unstubAllGlobals());

const mision = (overrides = {}) => ({
  id: 6537,
  attributes: {
    ano: 2026,
    mes: 5,
    nombre: "PAULINA",
    appaterno: "VODANOVIC",
    apmaterno: "ROJAS",
    destino: "EE.UU.",
    fecha_ida: "2026-05-07",
    fecha_regreso: "2026-05-08",
    objeto: "CHILE DAY",
    monto: "967269",
    ip: "192.168.1.1",
    usuario: "interno",
    ...overrides,
  },
});

const fila = (id, overrides = {}) => ({ id, attributes: { ...mision().attributes, ...overrides } });

const pasaje = (overrides = {}) => ({
  id: 161327,
  attributes: {
    ano: 2017,
    mes: 6,
    unidad_ejecutora: 23,
    nombre: "ALEJANDRO",
    appaterno: "NAVARRO",
    apmaterno: "BRAIN",
    pasajero: "NAVARRO/ALEJANDRO",
    origendestino: "SCL/CCP",
    fecha: "2017-05-03",
    monto: "123456",
    ip: "192.168.115.48",
    usuario: "acarvallo",
    ...overrides,
  },
});

describe("normalización de viajes del Senado", () => {
  it("normaliza matchNombre sin tildes, en minúsculas y con espacios colapsados", () => {
    expect(normalizarMatchNombre("  María  José  Carvajal   Araya ")).toBe("maria jose carvajal araya");
  });

  it('publica el monto de la misión sólo si es entero no negativo; "-" no es cero', () => {
    expect(parseMontoSenado("967269")).toEqual({ montoClp: 967269, montoEstado: "publicado" });
    expect(parseMontoSenado(0)).toEqual({ montoClp: 0, montoEstado: "publicado" });
    expect(parseMontoSenado("1.234")).toEqual({ montoClp: 1234, montoEstado: "publicado" });
    expect(parseMontoSenado("-")).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    expect(parseMontoSenado("")).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    expect(parseMontoSenado(null)).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    expect(parseMontoSenado("-5")).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    expect(parseMontoSenado(12.5)).toEqual({ montoClp: null, montoEstado: "no_publicado" });
  });

  it("normaliza misiones sin vincular a una persona y sin campos internos", () => {
    const registro = normalizarMisionSenado(mision());
    expect(registro).toMatchObject({
      id: "senado-misiones-6537",
      fuente: "senado_misiones",
      matchNombre: "paulina vodanovic rojas",
      nombre: "PAULINA VODANOVIC ROJAS",
      fecha: "2026-05-07",
      destino: "EE.UU.",
      objeto: "CHILE DAY",
      tipo: "Misión al extranjero",
      montoClp: 967269,
      montoEstado: "publicado",
      periodo: "2026-05",
      atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
    });
    expect(JSON.stringify(registro)).not.toMatch(/"(ip|usuario)"/);
    expect(normalizarMisionSenado(mision({ monto: "-" }))).toMatchObject({
      montoClp: null,
      montoEstado: "no_publicado",
    });
  });

  it("los pasajes conservan ejecutor y nunca adoptan un monto de misión", () => {
    const registro = normalizarPasajeSenado(pasaje());
    expect(registro).toMatchObject({
      id: "senado-pasajes-161327",
      fuente: "senado_pasajes",
      matchNombre: "alejandro navarro brain",
      nombre: "ALEJANDRO NAVARRO BRAIN",
      fecha: "2017-05-03",
      destino: "SCL/CCP",
      unidadEjecutora: 23,
      montoClp: null,
      montoEstado: "no_publicado",
      periodo: "2017-05",
      atribucion: { method: "official_senate_executor_id", confidence: 0.99 },
    });
    expect(JSON.stringify(registro)).not.toMatch(/"(ip|usuario|pasajero|monto)"/);
  });
});

describe("paginación de transparencia del Senado", () => {
  function stub(endpoint, filas) {
    vi.stubGlobal("fetch", async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe(endpoint);
      expect(url.searchParams.get("pagination[pageSize]")).toBe("1");
      const page = Number(url.searchParams.get("pagination[page]"));
      return Response.json({
        status: "ok",
        data: {
          data: [filas[page - 1]].filter(Boolean),
          meta: { pagination: { page: 1, pageSize: 1, pageCount: filas.length, total: filas.length } },
        },
      });
    });
  }

  it("descarga todas las páginas indicadas por la fuente", async () => {
    stub("/api/transparency/foreign-missions", [fila(1), fila(2, { monto: "-" })]);
    const registros = await fetchMisionesSenado({ pageSize: 1 });
    expect(registros.map((registro) => registro.id)).toEqual(["senado-misiones-1", "senado-misiones-2"]);
    expect(registros[1].montoEstado).toBe("no_publicado");
  });

  it("falla si la fuente declara más filas que las descargadas", async () => {
    vi.stubGlobal("fetch", async () => Response.json({
      data: { data: [mision()], meta: { pagination: { page: 1, pageSize: 1, pageCount: 1, total: 3 } } },
      status: "ok",
    }));
    await expect(fetchMisionesSenado({ pageSize: 1 })).rejects.toThrow("SENADO_VIAJES_PAGINATION_INCOMPLETE:1/3");
  });

  it("aplica paginación a pasajes y mantiene monto no publicado", async () => {
    stub("/api/transparency/domestic-air-tickets", [pasaje()]);
    const registros = await fetchPasajesSenado({ pageSize: 1 });
    expect(registros).toHaveLength(1);
    expect(registros[0].montoClp).toBeNull();
    expect(registros[0].montoEstado).toBe("no_publicado");
  });
});
