import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ESTADO_MONTO,
  GRUPO_VISUAL,
  NATURALEZA_MONTO,
  SENADO_VIATICOS_URL,
  TIPO_VIAJE,
  assertSinCamposInternos,
  clavePersona,
  datosCronologicos,
  deduplicarRegistros,
  fechaCompletaValida,
  grupoVisualViaje,
  fetchMisionesSenado,
  fetchPasajesSenado,
  fetchViaticosSenado,
  normalizarDestino,
  normalizarMisionSenado,
  normalizarMatchNombre,
  normalizarMotivo,
  normalizarPasajeSenado,
  parseMontoSenado,
  parseTablaViaticosSenado,
  urlFichaApiSenado,
  urlFichaTramitacionSenado,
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
    objeto: "EXAMEN PERIODICO UNIVERSAL DE CHILE ANTE EL CONSEJO DE DD.HH.",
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

const HTML_VIATICOS = `<html><body>
<!-- <table><tr><th>Pasajero</th><th>Monto en $</th></tr>
<tr><td colspan="6">IGNORADO, NOMBRE</td></tr></table> -->
<h2>Viajes al extranjero</h2>
Detalle de viaticos<table style="width: 100%;">
<tr class="heading">
<th>Pasajero</th><th>Destino</th><th>Fecha Ida</th><th>Fecha Regreso</th><th>Objeto del viaje</th><th>Monto en $</th>
</tr>
<tr>
<td colspan="6">VODANOVIC ROJAS, PAULINA</td>
<tr>
<td></td><td>EE.UU.</td><td>2026-05-07</td><td>2026-05-08</td>
<td>EXAMEN PERIODICO UNIVERSAL DE CHILE ANTE EL CONSEJO DE DD.HH.</td>
<td style="text-align: right;">1.234.567</td>
</tr>
</tr>
<tr>
<td colspan="6">NAVARRO BRAIN, ALEJANDRO</td>
<tr>
<td></td><td>SUIZA</td><td>2026-06-01</td><td>2026-06-03</td>
<td>CONFERENCIA INTERNACIONAL DEL TRABAJO OIT</td>
<td>-</td>
</tr>
</tr>
</table></body></html>`;

describe("normalización del Senado", () => {
  it("normaliza matchNombre y clavePersona en ambos órdenes de apellidos", () => {
    expect(normalizarMatchNombre("  María  José  Carvajal   Araya ")).toBe("maria jose carvajal araya");
    expect(clavePersona("VODANOVIC ROJAS, PAULINA")).toBe("paulina rojas vodanovic");
    expect(clavePersona("PAULINA VODANOVIC ROJAS")).toBe("paulina rojas vodanovic");
  });

  it("diferencia monto informado, cero explícito, no publicado y reservado", () => {
    expect(parseMontoSenado("967269")).toEqual({
      montoClp: 967269, montoEstado: ESTADO_MONTO.INFORMADO, naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
    });
    expect(parseMontoSenado(0)).toMatchObject({ montoClp: 0, montoEstado: ESTADO_MONTO.INFORMADO_CERO });
    expect(parseMontoSenado("1.234")).toMatchObject({ montoClp: 1234, montoEstado: ESTADO_MONTO.INFORMADO });
    expect(parseMontoSenado("-")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoSenado("")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoSenado("-5")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoSenado(12.5)).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoSenado("Reservado")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.RESERVADO });
  });

  it("normaliza destinos con catálogo verificable sin inventar ciudad", () => {
    expect(normalizarDestino("SCL")).toMatchObject({ destinoNormalizado: "Santiago", precisionDestino: "ciudad" });
    expect(normalizarDestino("ARI")).toMatchObject({ destinoNormalizado: "Arica", precisionDestino: "ciudad" });
    expect(normalizarDestino("SUIZA")).toMatchObject({ destinoNormalizado: "Suiza", precisionDestino: "pais" });
    expect(normalizarDestino("MEXICO")).toMatchObject({ destinoNormalizado: "México", precisionDestino: "pais" });
    expect(normalizarDestino("EE.UU.")).toMatchObject({ destinoNormalizado: "Estados Unidos", precisionDestino: "pais" });
    expect(normalizarDestino("SCL/CCP")).toMatchObject({
      destinoOriginal: "SCL/CCP", destinoNormalizado: "Santiago → Concepción", precisionDestino: "ruta",
    });
    expect(normalizarDestino("LA SERENA/SANTIAGO")).toMatchObject({
      destinoNormalizado: "La Serena → Santiago", precisionDestino: "ruta",
    });
    expect(normalizarDestino(null)).toMatchObject({ destinoNormalizado: null, precisionDestino: "no_informado" });
  });

  it("explica motivos en lenguaje ciudadano sin cambiar el sentido", () => {
    expect(normalizarMotivo("EXAMEN PERIODICO UNIVERSAL DE CHILE ANTE EL CONSEJO DE DD.HH.").motivoExplicado)
      .toBe("Participación en la evaluación periódica de derechos humanos de Chile ante el Consejo de Derechos Humanos");
    expect(normalizarMotivo("CONFERENCIA INTERNACIONAL DEL TRABAJO OIT").motivoExplicado)
      .toContain("Organización Internacional del Trabajo");
    const generico = normalizarMotivo("REUNION CON LA OEA EN MEXICO");
    expect(generico.motivoOriginal).toBe("REUNION CON LA OEA EN MEXICO");
    expect(generico.motivoExplicado).toContain("Organización de los Estados Americanos");
    expect(generico.motivoExplicado).toContain("México");
    expect(generico.motivoExplicado).not.toBe(generico.motivoOriginal);
  });

  it("sólo construye un rango cronológico cuando ambas fechas son válidas y ordenadas", () => {
    expect(fechaCompletaValida("2026-02-30")).toBeNull();
    expect(fechaCompletaValida("3013-10-30")).toBeNull();
    expect(datosCronologicos({ fecha: "2026-05-07", fechaRegreso: "2026-05-08" })).toEqual({
      fechaSalida: "2026-05-07", fechaRegreso: "2026-05-08", duracionDias: 2,
    });
    expect(datosCronologicos({ fecha: "2026-05-08", fechaRegreso: "2026-05-07" })).toEqual({
      fechaSalida: null, fechaRegreso: null, duracionDias: null,
    });
    expect(datosCronologicos({ fecha: "3013-10-30", fechaRegreso: "3013-11-03" })).toEqual({
      fechaSalida: null, fechaRegreso: null, duracionDias: null,
    });
    expect(datosCronologicos({ fecha: "2026-05-07", fechaRegreso: null })).toEqual({
      fechaSalida: null, fechaRegreso: null, duracionDias: null,
    });
  });

  it("deriva el grupo visual sin mezclar pasajes, viáticos y misiones", () => {
    expect(grupoVisualViaje({ tipo: TIPO_VIAJE.PASAJE_AEREO_NACIONAL })).toBe(GRUPO_VISUAL.PASAJE_AEREO);
    expect(grupoVisualViaje({ tipo: TIPO_VIAJE.MISION_INTERNACIONAL, naturalezaMonto: NATURALEZA_MONTO.VIATICO }))
      .toBe(GRUPO_VISUAL.MISION_INTERNACIONAL);
    expect(grupoVisualViaje({ tipo: TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY, naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO }))
      .toBe(GRUPO_VISUAL.VIATICO);
    expect(grupoVisualViaje({ tipo: TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY, naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL }))
      .toBe(GRUPO_VISUAL.REGISTRO_LOBBY);
    expect(grupoVisualViaje({ tipo: TIPO_VIAJE.OTRO_DESPLAZAMIENTO })).toBe(GRUPO_VISUAL.VIAJE_NACIONAL);
    expect(grupoVisualViaje({})).toBe(GRUPO_VISUAL.OTRO);
  });

  it("las misiones son misiones internacionales con monto de misión", () => {
    const registro = normalizarMisionSenado(mision());
    expect(registro).toMatchObject({
      id: "senado-misiones-6537",
      fuente: "senado_misiones",
      tipo: TIPO_VIAJE.MISION_INTERNACIONAL,
      naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
      montoClp: 967269,
      montoEstado: ESTADO_MONTO.INFORMADO,
      destinoNormalizado: "Estados Unidos",
      precisionDestino: "pais",
      periodo: "2026-05",
      fechaSalida: "2026-05-07",
      fechaRegreso: "2026-05-08",
      duracionDias: 2,
      grupoVisual: GRUPO_VISUAL.MISION_INTERNACIONAL,
      atribucion: { method: "unlinked_no_official_identifier", confidence: 0 },
    });
    expect(registro.url).toContain("filters%5Bid%5D%5B%24eq%5D=6537");
    expect(registro.url).not.toContain("/fuentes/");
    expect(registro.fuentes[0].url).toBe(registro.url);
    expect(registro.fuentes).toHaveLength(1);
    expect(registro.duplicadoDe).toEqual([]);
    expect(registro.montosPorFuente[0].naturalezaMonto).toBe(NATURALEZA_MONTO.COSTO_TOTAL);
    expect(JSON.stringify(registro)).not.toMatch(/"(ip|usuario)":/);
    expect(normalizarMisionSenado(mision({ monto: "-" }))).toMatchObject({
      montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO,
    });
  });

  it("los pasajes nunca adoptan monto de misión ni se clasifican como misión", () => {
    const registro = normalizarPasajeSenado(pasaje());
    expect(registro).toMatchObject({
      id: "senado-pasajes-161327",
      tipo: TIPO_VIAJE.PASAJE_AEREO_NACIONAL,
      naturalezaMonto: NATURALEZA_MONTO.PASAJE,
      montoClp: null,
      montoEstado: ESTADO_MONTO.NO_DISPONIBLE,
      destinoNormalizado: "Santiago → Concepción",
      unidadEjecutora: 23,
      fechaSalida: null,
      fechaRegreso: null,
      duracionDias: null,
      grupoVisual: GRUPO_VISUAL.PASAJE_AEREO,
      atribucion: { method: "official_senate_executor_id", confidence: 0.99 },
    });
    expect(registro.url).toContain("filters%5Bid%5D%5B%24eq%5D=161327");
    expect(JSON.stringify(registro)).not.toMatch(/"(ip|usuario|pasajero|monto)":/);
    expect(assertSinCamposInternos([registro])).toBe(true);
  });
});

describe("detalle de viáticos del Senado", () => {
  it("parsea la tabla real omitiendo el bloque comentado y marca los montos como viáticos", () => {
    const { registros, columnasOriginales } = parseTablaViaticosSenado(HTML_VIATICOS, { anno: 2026 });
    expect(columnasOriginales).toEqual(["Pasajero", "Destino", "Fecha Ida", "Fecha Regreso", "Objeto del viaje", "Monto en $"]);
    expect(registros).toHaveLength(2);
    expect(registros[0]).toMatchObject({
      nombre: "VODANOVIC ROJAS, PAULINA",
      clavePersona: "paulina rojas vodanovic",
      fecha: "2026-05-07",
      fechaRegreso: "2026-05-08",
      destinoNormalizado: "Estados Unidos",
      tipo: TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY,
      naturalezaMonto: NATURALEZA_MONTO.VIATICO,
      montoClp: 1234567,
      montoEstado: ESTADO_MONTO.INFORMADO,
      fechaSalida: "2026-05-07",
      fechaRegreso: "2026-05-08",
      duracionDias: 2,
      grupoVisual: GRUPO_VISUAL.VIATICO,
      url: null,
    });
    expect(registros[0].fuentes[0].url).toContain("anno=2026");
    expect(registros[0].fuentes[0].url).not.toContain("/fuentes/");
    expect(registros[0].motivoExplicado).toContain("derechos humanos");
    expect(registros[1]).toMatchObject({
      montoClp: null,
      montoEstado: ESTADO_MONTO.NO_PUBLICADO,
      naturalezaMonto: NATURALEZA_MONTO.NO_INFORMADO,
    });
    expect(JSON.stringify(registros)).not.toMatch(/"(ip|usuario)":/);
  });

  it("falla explícitamente si no aparece la tabla de viáticos", () => {
    expect(() => parseTablaViaticosSenado("<html><table><tr><td>otra cosa</td></tr></table></html>"))
      .toThrow("SENADO_VIATICOS_TABLE_NOT_FOUND");
  });

  it("descarga el año pedido con mesid=0 y falla ante bloqueo", async () => {
    vi.stubGlobal("fetch", async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("anno")).toBe("2026");
      expect(url.searchParams.get("mesid")).toBe("0");
      return new Response(HTML_VIATICOS, { status: 200 });
    });
    const resultado = await fetchViaticosSenado({ anios: [2026] });
    expect(resultado.registros).toHaveLength(2);
    expect(resultado.porAnio).toEqual({ 2026: 2 });
    expect(SENADO_VIATICOS_URL).toContain("tipo=200");

    vi.stubGlobal("fetch", async () => new Response("bloqueado", { status: 403 }));
    await expect(fetchViaticosSenado({ anios: [2026] })).rejects.toThrow("SENADO_VIATICOS_BLOCKED:403");
  });
});

describe("paginación de la API del Senado", () => {
  function stub(endpoint, filas) {
    vi.stubGlobal("fetch", async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe(endpoint);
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
    expect(registros[1].montoEstado).toBe(ESTADO_MONTO.NO_PUBLICADO);
  });

  it("falla si la fuente declara más filas que las descargadas", async () => {
    vi.stubGlobal("fetch", async () => Response.json({
      data: { data: [mision()], meta: { pagination: { page: 1, pageSize: 1, pageCount: 1, total: 3 } } },
      status: "ok",
    }));
    await expect(fetchMisionesSenado({ pageSize: 1 })).rejects.toThrow("SENADO_VIAJES_PAGINATION_INCOMPLETE:1/3");
  });

  it("aplica paginación a pasajes y mantiene monto no disponible", async () => {
    stub("/api/transparency/domestic-air-tickets", [pasaje()]);
    const registros = await fetchPasajesSenado({ pageSize: 1 });
    expect(registros).toHaveLength(1);
    expect(registros[0].montoClp).toBeNull();
    expect(registros[0].montoEstado).toBe(ESTADO_MONTO.NO_DISPONIBLE);
  });
});

describe("enlaces directos", () => {
  it("la ficha pública del API filtra por id y tramitación no inventa enlace por fila", () => {
    const url = urlFichaApiSenado("https://web-back.senado.cl/api/transparency/foreign-missions", 6537);
    expect(url).toContain("filters%5Bid%5D%5B%24eq%5D=6537");
    expect(new URL(url).searchParams.get("filters[id][$eq]")).toBe("6537");
    expect(url).not.toContain("/fuentes/");
    expect(urlFichaTramitacionSenado()).toBeNull();
  });
});

describe("deduplicación de viajes", () => {
  it("cuenta una sola vez un hecho presente en misión y viáticos, conservando todas las procedencias", () => {
    const viaMision = normalizarMisionSenado(mision());
    const viaViatico = parseTablaViaticosSenado(HTML_VIATICOS, { anno: 2026 }).registros[0];
    const { registros, estadisticas } = deduplicarRegistros([viaMision, viaViatico]);
    expect(estadisticas).toEqual({ registrosFuente: 2, registrosUnicos: 1, duplicadosAbsorbidos: 1 });
    expect(registros).toHaveLength(1);
    expect(registros[0].fuentes.map((procedencia) => procedencia.fuente).sort())
      .toEqual(["senado_misiones", "senado_viaticos"]);
    expect(registros[0].fuentes.find((procedencia) => procedencia.fuente === "senado_viaticos").duplicadoDe)
      .toBe(registros[0].id);
    expect(registros[0].duplicadoDe).toEqual([viaViatico.id]);
    expect(registros[0].tipo).toBe(TIPO_VIAJE.MISION_INTERNACIONAL);
    expect(registros[0].naturalezaMonto).toBe(NATURALEZA_MONTO.VIATICO);
    expect(registros[0].montosPorFuente.map((monto) => monto.naturalezaMonto))
      .toEqual([NATURALEZA_MONTO.COSTO_TOTAL, NATURALEZA_MONTO.VIATICO]);
    expect(registros[0].url).toBe(viaMision.url);
    expect(registros[0].url).not.toContain("/fuentes/");
    expect(registros[0].fuentes.find((procedencia) => procedencia.fuente === "senado_viaticos").url)
      .toContain("anno=2026");
    expect(registros[0].grupoVisual).toBe(GRUPO_VISUAL.MISION_INTERNACIONAL);
    expect(registros[0]).toMatchObject({ fechaSalida: "2026-05-07", duracionDias: 2 });
  });

  it("nunca agrupa un pasaje con una misión aunque compartan persona y fecha", () => {
    const viaMision = normalizarMisionSenado(mision());
    const mismoPasaje = normalizarPasajeSenado(pasaje({ origendestino: "EE.UU.", fecha: "2026-05-07" }));
    const nombreIgual = { ...mismoPasaje, nombre: viaMision.nombre, clavePersona: viaMision.clavePersona };
    const { registros } = deduplicarRegistros([viaMision, nombreIgual]);
    expect(registros).toHaveLength(2);
    expect(registros.map((registro) => registro.tipo).sort()).toEqual([
      TIPO_VIAJE.MISION_INTERNACIONAL, TIPO_VIAJE.PASAJE_AEREO_NACIONAL,
    ]);
  });
});
