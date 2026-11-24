import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SENADO_CONTRATOS_URL,
  esBloqueoSenado,
  estadoReservaDesde,
  fechaDesdeSenado,
  fetchContratosSenado,
  normalizarMatchNombre,
  nombreDesdeSenado,
  parseContratosSenado,
  parseInformesSenado,
  tipoPersonaDesdeNombre,
  urlConAmbito,
  vincularDocumentosSenado,
} from "./senado-asesorias.mjs";

afterEach(() => vi.unstubAllGlobals());

const tabla = (cabeceras, filas) => `<table><tr>${cabeceras.map((c) => `<td>${c}</td>`).join("")}</tr>${filas.map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;

const contratoHtml = (ambito = "individual") => tabla(
  ["Senador", "Razón social", "Inicio", "Termino", "Docto", "Anexo", "SORT"],
  [[
    ambito === "comite" ? "COMITE DEMOCRATAS" : "Vodanovic Rojas, Paulina",
    ambito === "comite" ? "Consultores Asociados Ltda" : "Ignacio Andrés González Candia",
    "01/01/2026",
    "31/12/2026",
    '<a href="/appsenado/index.php?mo=transparencia&ac=doctoContratoGRP&id=123">Docto</a>',
    "",
    "20260101",
  ]],
);

const informesHtml = (ambito = "individual") => tabla(
  ["Fecha", ambito === "comite" ? "Comite" : "Senador", "Nombre / Razon Social Contrato", "Glosa", "Documento", "SORT"],
  [
    [
      "28/02/2026",
      ambito === "comite" ? "COMITE DEMOCRATAS" : "Vodanovic Rojas, Paulina",
      ambito === "comite" ? "Consultores Asociados Ltda" : "Ignacio Andrés González Candia",
      "Formulario de Actividades Desarrolladas Febrero 2026",
      '<a href="/appsenado/index.php?mo=transparencia&ac=doctoInformeAsesoria&id=900">Docto</a>',
      "2026/02/28",
    ],
    [
      "28/02/2026",
      ambito === "comite" ? "COMITE DEMOCRATAS" : "Vodanovic Rojas, Paulina",
      ambito === "comite" ? "Consultores Asociados Ltda" : "Ignacio Andrés González Candia",
      "Respaldo febrero 2026 reservado<br><label><span>Reservado por: </span>Art. 21 N°1 Letra b)</label>",
      '<a title="Art. 21 N°1 Letra b)">Reservado</a>',
      "2026/02/28",
    ],
  ],
);

describe("normalización de asesorías del Senado", () => {
  it("normaliza nombres, fechas y tipo de proveedor", () => {
    expect(normalizarMatchNombre("  María  José  Pérez  ")).toBe("maria jose perez");
    expect(nombreDesdeSenado("Vodanovic Rojas, Paulina")).toBe("Paulina Vodanovic Rojas");
    expect(fechaDesdeSenado("28/02/2026")).toBe("2026-02-28");
    expect(fechaDesdeSenado("no publicada")).toBe("");
    expect(tipoPersonaDesdeNombre("Ananda Comunicaciones SPA")).toBe("juridica");
    expect(tipoPersonaDesdeNombre("Bernardita Valdés García")).toBe("natural");
  });

  it("conserva la causal de un documento reservado sin descargarlo", () => {
    expect(estadoReservaDesde("Docto")).toEqual({ estado: "publico", causal: null });
    expect(estadoReservaDesde("Reservado por: Art. 21 N°1 Letra b)")).toEqual({
      estado: "reservado",
      causal: "Art. 21 N°1 Letra b)",
    });
  });

  it("genera la variante de comité a partir de la URL oficial", () => {
    expect(urlConAmbito(SENADO_CONTRATOS_URL, "comite")).toContain("tipo_contratante=2");
    expect(urlConAmbito(SENADO_CONTRATOS_URL, "individual")).toContain("tipo_contratante=1");
  });
});

describe("contratos e informes del Senado", () => {
  it("no publica montos en la tabla de contratos y separa comités", () => {
    const individual = parseContratosSenado(contratoHtml());
    const comite = parseContratosSenado(contratoHtml("comite"), { ambito: "comite" });
    expect(individual).toHaveLength(1);
    expect(individual[0]).toMatchObject({
      id: "senado-asesorias-individual-123",
      fuente: "senado_contratos",
      politicoMatchNombre: "paulina vodanovic rojas",
      asesorNombre: "Ignacio Andrés González Candia",
      fechaInicio: "2026-01-01",
      fechaTermino: "2026-12-31",
      periodo: "2026-01",
      montoPublicado: null,
      montoTipo: "no_informado",
      ambito: "individual",
      estadoReserva: "publico",
    });
    expect(comite[0]).toMatchObject({
      ambito: "comite",
      politicoMatchNombre: null,
      comiteNombre: "COMITE DEMOCRATAS",
      tipoPersona: "juridica",
    });
  });

  it("lee formularios públicos y respaldos reservados como documentos", () => {
    const documentos = parseInformesSenado(informesHtml());
    expect(documentos).toHaveLength(2);
    expect(documentos[0]).toMatchObject({ tipo: "formulario", estado: "publico" });
    expect(documentos[0].url).toMatch(/doctoInformeAsesoria&id=900/);
    expect(documentos[1]).toMatchObject({
      tipo: "informe",
      estado: "reservado",
      url: null,
      causal: "Art. 21 N°1 Letra b)",
    });
  });

  it("adjunta documentos al contrato sin crear asesorías nuevas", () => {
    const contratos = parseContratosSenado(contratoHtml());
    const documentos = parseInformesSenado(informesHtml());
    const vinculadas = vincularDocumentosSenado(contratos, documentos);
    expect(vinculadas.registros).toHaveLength(1);
    expect(vinculadas.documentosSinContrato).toBe(0);
    expect(vinculadas.registros[0]).toMatchObject({
      estadoReserva: "reservado",
      causalReserva: "Art. 21 N°1 Letra b)",
    });
    expect(vinculadas.registros[0].formularioUrl).toMatch(/id=900/);
    expect(vinculadas.registros[0].informeUrl).toBeNull();
    expect(vinculadas.registros[0].documentos.informe).toMatchObject({
      estado: "reservado",
      causal: "Art. 21 N°1 Letra b)",
      cantidad: 1,
    });
  });

  it("cuenta los documentos sin contrato pero no los publica como asesoría", () => {
    const documentoHuerfano = parseInformesSenado(informesHtml()).map((documento) => ({
      ...documento,
      asesorNombre: "Otro Asesor Sin Contrato",
    }));
    const resultado = vincularDocumentosSenado(parseContratosSenado(contratoHtml()), documentoHuerfano);
    expect(resultado.registros).toHaveLength(1);
    expect(resultado.documentosSinContrato).toBe(2);
    expect(resultado.registros[0].documentos.formulario.cantidad).toBe(0);
  });
});

describe("bloqueos de la fuente del Senado", () => {
  it("clasifica 403 como bloqueo y no devuelve registros", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    await expect(fetchContratosSenado()).rejects.toThrow(/403/);
    await fetchContratosSenado().catch((error) => expect(esBloqueoSenado(error)).toBe(true));
  });

  it("clasifica un desafío de Cloudflare como bloqueo", async () => {
    vi.stubGlobal("fetch", async () => new Response("<html>Just a moment...</html>", { status: 200 }));
    await expect(fetchContratosSenado()).rejects.toThrow(/challenge/);
    await fetchContratosSenado().catch((error) => expect(esBloqueoSenado(error)).toBe(true));
  });
});
