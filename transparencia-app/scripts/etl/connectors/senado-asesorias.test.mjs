import { afterEach, describe, expect, it, vi } from "vitest";
import { deflateSync } from "fflate";
import {
  CONTENIDO_ORIGINAL_MAX,
  SENADO_CONTRATOS_URL,
  contenidoDesdeBytes,
  enriquecerContenidoSenado,
  esBloqueoSenado,
  esUrlFuentes,
  estadoReservaDesde,
  fechaDesdeSenado,
  fetchContratosSenado,
  normalizarMatchNombre,
  nombreDesdeSenado,
  parseContratosSenado,
  parseInformesSenado,
  resumenDesdeTextoDocumento,
  textoDesdeHtmlDocumento,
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
      camara: "senado",
      registroTipo: "contrato",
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

describe("documentos del Senado: enlaces y contenido real", () => {
  const contratoFuentes = () => tabla(
    ["Senador", "Razón social", "Inicio", "Termino", "Docto"],
    [[
      "Vodanovic Rojas, Paulina",
      "Ignacio Andrés González Candia",
      "01/01/2026",
      "31/12/2026",
      '<a href="/fuentes/contrato-interno">Docto</a>',
    ]],
  );

  it("nunca publica enlaces a /fuentes/", () => {
    expect(esUrlFuentes("https://tramitacion.senado.cl/fuentes/x")).toBe(true);
    expect(esUrlFuentes("https://tramitacion.senado.cl/appsenado/index.php?id=1")).toBe(false);
    const registro = parseContratosSenado(contratoFuentes())[0];
    expect(registro.contratoUrl).toBeNull();
    expect(registro.documentos.contrato).toMatchObject({ url: null, estadoPublicacion: "no_publicado" });
  });

  it("conserva la glosa publicada como descripción de la actividad", () => {
    const vinculadas = vincularDocumentosSenado(
      parseContratosSenado(contratoHtml()),
      parseInformesSenado(informesHtml()),
    );
    expect(vinculadas.registros[0].descripcionActividad)
      .toBe("Formulario de Actividades Desarrolladas Febrero 2026");
    expect(vinculadas.registros[0].documentos.formulario.estadoPublicacion).toBe("publico");
    expect(vinculadas.registros[0].documentos.informe.estadoPublicacion).toBe("reservado");
  });

  it("extrae texto de HTML y recorta el resumen en palabra", () => {
    const html = "<html><head><script>oculto</script></head><body>El contrato &aacute;mbito de asesor&iacute;a t&eacute;cnica se detalla aquí.</body></html>";
    expect(textoDesdeHtmlDocumento(html)).toBe("El contrato ámbito de asesoría técnica se detalla aquí.");
    expect(resumenDesdeTextoDocumento("una palabra dos palabras tres palabras", 12)).toBe("una palabra…");
  });

  it("extrae texto incrustado de un PDF, pero no de un PDF escaneado", () => {
    const texto = "El contrato establece asesoría técnica en materia presupuestaria para el senado.";
    const comprimido = deflateSync(new TextEncoder().encode(`BT (${texto}) Tj ET`));
    const inicio = new TextEncoder().encode("%PDF-1.4\n1 0 obj<<>>endobj\nstream\n");
    const fin = new TextEncoder().encode("\nendstream\n%%EOF");
    const pdfConTexto = new Uint8Array(inicio.length + comprimido.length + fin.length);
    pdfConTexto.set(inicio, 0);
    pdfConTexto.set(comprimido, inicio.length);
    pdfConTexto.set(fin, inicio.length + comprimido.length);
    expect(contenidoDesdeBytes(pdfConTexto, "application/pdf")).toMatchObject({
      contenidoEstado: "disponible",
      contenidoResumen: texto,
    });
    const escaneado = new TextEncoder().encode("%PDF-1.4\nstream\nimage bytes\nendstream\n%%EOF");
    expect(contenidoDesdeBytes(escaneado, "application/pdf")).toEqual({
      contenidoEstado: "no_disponible", contenidoResumen: null, textoOriginal: null,
    });
  });

  it("enriquece desde el documento accesible sin inferir materia", async () => {
    const texto = "El contrato determina labores de apoyo técnico en materia de presupuesto público durante el año 2026.";
    vi.stubGlobal("fetch", async () => new Response(
      `<html><body>${texto}</body></html>`,
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
    ));
    const registros = parseContratosSenado(contratoHtml());
    const resultado = await enriquecerContenidoSenado(registros, { maxDocumentos: 1 });
    expect(resultado).toMatchObject({ consultados: 1, disponibles: 1 });
    expect(resultado.registros[0].documentos.contrato.contenidoEstado).toBe("disponible");
    expect(resultado.registros[0].documentos.contrato.contenidoResumen).toContain("presupuesto público");
    expect(resultado.registros[0].documentos.contrato.textoOriginal.length).toBeLessThanOrEqual(CONTENIDO_ORIGINAL_MAX + 1);
    expect(resultado.registros[0].materia).toBeNull();
  });

  it("sin acceso al documento deja contenido no disponible", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 403 }));
    const registros = parseContratosSenado(contratoHtml());
    const resultado = await enriquecerContenidoSenado(registros, { maxDocumentos: 1 });
    expect(resultado.disponibles).toBe(0);
    expect(resultado.registros[0].documentos.contrato).toMatchObject({
      contenidoEstado: "no_disponible", contenidoResumen: null, textoOriginal: null,
    });
    expect(resultado.registros[0].materia).toBeNull();
  });
});
