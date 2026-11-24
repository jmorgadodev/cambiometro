import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchViajesCamara, parseMontoCamara, parseTablaViajesCamara } from "./camara-viajes.mjs";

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
    <td>María González</td><td>Chile</td><td>03/04/2026</td><td>Pasaje aéreo</td>
    <td>Visita distrital</td><td>Cámara de Diputados</td><td>-</td>
  </tr>
</table></body></html>`;

describe("parser de viajes de la Cámara", () => {
  it("conserva etiquetas y valores originales y mapea las columnas publicadas", () => {
    const { registros, columnasOriginales } = parseTablaViajesCamara(HTML);
    expect(columnasOriginales).toEqual([
      "Sujeto Pasivo", "Destino", "Fecha", "Tipo", "Objeto", "Financiado por", "Costo total ($)",
    ]);
    expect(registros).toHaveLength(2);
    expect(registros[0]).toMatchObject({
      fuente: "camara_viajes",
      matchNombre: "juan perez",
      nombre: "Juan Pérez",
      fecha: "2026-05-12",
      destino: "Brasil",
      tipo: "Misión oficial",
      objeto: "Reunión bilateral",
      financiadoPor: "Cámara de Diputados",
      montoClp: 1234567,
      montoEstado: "publicado",
      periodo: "2026-05",
      atribucion: { method: "name_sequence_match", confidence: 0.9 },
    });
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

  it("no publicado no es cero", () => {
    expect(parseMontoCamara("$ 1.234.567")).toEqual({ montoClp: 1234567, montoEstado: "publicado" });
    expect(parseMontoCamara("0")).toEqual({ montoClp: 0, montoEstado: "publicado" });
    expect(parseMontoCamara("-")).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    expect(parseMontoCamara("No informado")).toEqual({ montoClp: null, montoEstado: "no_publicado" });
    const { registros } = parseTablaViajesCamara(HTML);
    expect(registros[1]).toMatchObject({ montoClp: null, montoEstado: "no_publicado" });
  });

  it("falla explícitamente si no hay tabla con las columnas esperadas", () => {
    expect(() => parseTablaViajesCamara("<html><table><tr><td>otra cosa</td></tr></table></html>"))
      .toThrow("CAMARA_VIAJES_TABLE_NOT_FOUND");
  });
});

describe("acceso a la fuente de la Cámara", () => {
  it("descarga y parsea la tabla cuando la fuente responde", async () => {
    vi.stubGlobal("fetch", async () => new Response(HTML, { status: 200 }));
    const respuesta = await fetchViajesCamara();
    expect(respuesta.registros).toHaveLength(2);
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
