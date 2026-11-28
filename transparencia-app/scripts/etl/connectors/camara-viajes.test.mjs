import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ESTADO_MONTO,
  GRUPO_VISUAL,
  NATURALEZA_MONTO,
  TIPO_VIAJE,
} from "./senado-viajes.mjs";
import {
  clasificarTipoCamara,
  fetchViajesCamara,
  parseMontoCamara,
  parseTablaViajesCamara,
  urlRegistroCamara,
} from "./camara-viajes.mjs";

afterEach(() => vi.unstubAllGlobals());

const HTML = `<!DOCTYPE html><html><body>
<table class="tabla">
  <tr>
    <th>Sujeto Pasivo</th><th>Destino</th><th>Fecha</th><th>Tipo</th>
    <th>Objeto</th><th>Financiado por</th><th>Costo total ($)</th>
  </tr>
  <tr>
    <td>Juan&nbsp;Pérez</td><td>Brasil</td><td>12/05/2026</td><td>Misión oficial</td>
    <td>Reunión bilateral</td><td>Cámara de Diputados</td><td>$ 1.234.567</td>
  </tr>
  <tr>
    <td>María González</td><td>ARI</td><td>03/04/2026</td><td>Pasaje aéreo</td>
    <td>Visita distrital</td><td>Fundación Privada</td><td>-</td>
  </tr>
  <tr>
    <td>Ana Muñoz</td><td>Suiza</td><td>11/03/2026</td><td>Misión oficial</td>
    <td>CONFERENCIA INTERNACIONAL DEL TRABAJO OIT</td><td>Organización Internacional del Trabajo</td><td>$ 0</td>
  </tr>
</table></body></html>`;

describe("parser de viajes de la Cámara", () => {
  it("conserva etiquetas y valores originales y mapea las columnas publicadas", () => {
    const { registros, columnasOriginales } = parseTablaViajesCamara(HTML);
    expect(columnasOriginales).toEqual([
      "Sujeto Pasivo", "Destino", "Fecha", "Tipo", "Objeto", "Financiado por", "Costo total ($)",
    ]);
    expect(registros).toHaveLength(3);
    expect(registros[0]).toMatchObject({
      fuente: "camara_viajes",
      matchNombre: "juan perez",
      nombre: "Juan Pérez",
      fecha: "2026-05-12",
      destinoOriginal: "Brasil",
      destinoNormalizado: "Brasil",
      precisionDestino: "pais",
      motivoOriginal: "Reunión bilateral",
      tipo: TIPO_VIAJE.MISION_INTERNACIONAL,
      naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
      montoClp: 1234567,
      montoEstado: ESTADO_MONTO.INFORMADO,
      financiador: "Cámara de Diputados",
      financiadoPor: "Cámara de Diputados",
      financiadorTipo: "fiscal",
      periodo: "2026-05",
      fechaSalida: null,
      fechaRegreso: null,
      duracionDias: null,
      grupoVisual: GRUPO_VISUAL.MISION_INTERNACIONAL,
      url: null,
      atribucion: { method: "name_sequence_match", confidence: 0.9 },
    });
    expect(registros[0].fuentes).toHaveLength(1);
    expect(registros[0].fuentes[0].url).toBeNull();
    expect(registros[0].values).toEqual({
      "Sujeto Pasivo": "Juan Pérez",
      Destino: "Brasil",
      Fecha: "12/05/2026",
      Tipo: "Misión oficial",
      Objeto: "Reunión bilateral",
      "Financiado por": "Cámara de Diputados",
      "Costo total ($)": "$ 1.234.567",
    });
  });

  it("el monto es costo total de la Cámara: cero explícito, no publicado y reservado", () => {
    expect(parseMontoCamara("$ 1.234.567")).toEqual({
      montoClp: 1234567, montoEstado: ESTADO_MONTO.INFORMADO, naturalezaMonto: NATURALEZA_MONTO.COSTO_TOTAL,
    });
    expect(parseMontoCamara("$ 0")).toMatchObject({ montoClp: 0, montoEstado: ESTADO_MONTO.INFORMADO_CERO });
    expect(parseMontoCamara("-")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoCamara("No informado")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(parseMontoCamara("Reservado")).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.RESERVADO });
    const { registros } = parseTablaViajesCamara(HTML);
    expect(registros[1]).toMatchObject({ montoClp: null, montoEstado: ESTADO_MONTO.NO_PUBLICADO });
    expect(registros[2]).toMatchObject({ montoClp: 0, montoEstado: ESTADO_MONTO.INFORMADO_CERO });
  });

  it("separa pasajes de misiones y no presenta financiador externo como gasto fiscal", () => {
    const { registros } = parseTablaViajesCamara(HTML);
    expect(registros[1]).toMatchObject({
      tipo: TIPO_VIAJE.PASAJE_AEREO_NACIONAL,
      destinoNormalizado: "Arica",
      precisionDestino: "ciudad",
      financiador: "Fundación Privada",
      financiadorTipo: "externo",
    });
    expect(registros[2].motivoExplicado).toContain("Organización Internacional del Trabajo");
    expect(registros[2].financiadorTipo).toBe("externo");
    expect(clasificarTipoCamara("Viaje de lobby", "Chile")).toBe(TIPO_VIAJE.VIAJE_TRANSPARENCIA_LOBBY);
  });

  it("falla explícitamente si no hay tabla con las columnas esperadas", () => {
    expect(() => parseTablaViajesCamara("<html><table><tr><td>otra cosa</td></tr></table></html>"))
      .toThrow("CAMARA_VIAJES_TABLE_NOT_FOUND");
  });

  it("usa el enlace del registro cuando la fila lo publica y null en caso contrario", () => {
    const htmlConEnlace = HTML.replace(
      "<td>Reunión bilateral</td>",
      '<td><a href="/transparencia/viaje.aspx?prmId=42">Reunión bilateral</a></td>',
    );
    const { registros } = parseTablaViajesCamara(htmlConEnlace);
    expect(registros[0].url).toBe("https://www.camara.cl/transparencia/viaje.aspx?prmId=42");
    expect(registros[0].fuentes[0].url).toBe(registros[0].url);
    expect(registros[1].url).toBeNull();
    expect(urlRegistroCamara('<a href="javascript:void(0)">x</a>', "https://www.camara.cl/")).toBeNull();
    expect(urlRegistroCamara("<td>sin enlace</td>", "https://www.camara.cl/")).toBeNull();
  });
});

describe("acceso a la fuente de la Cámara", () => {
  it("descarga y parsea la tabla cuando la fuente responde", async () => {
    vi.stubGlobal("fetch", async () => new Response(HTML, { status: 200 }));
    const respuesta = await fetchViajesCamara();
    expect(respuesta.registros).toHaveLength(3);
    expect(respuesta.url).toBe("https://www.camara.cl/transparencia/listadodeviajes.aspx");
  });

  it("falla con código explícito ante HTTP 403, sin fabricar registros", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>bloqueado</html>", { status: 403 }));
    await expect(fetchViajesCamara()).rejects.toMatchObject({
      code: "CAMARA_VIAJES_SOURCE_BLOCKED",
      status: 403,
    });
  });

  it("también reconoce el desafío de Cloudflare devuelto con HTTP 200", async () => {
    vi.stubGlobal("fetch", async () => new Response("<title>Attention Required! | Cloudflare</title>", { status: 200 }));
    await expect(fetchViajesCamara()).rejects.toThrow("CAMARA_VIAJES_SOURCE_BLOCKED:challenge");
  });
});
