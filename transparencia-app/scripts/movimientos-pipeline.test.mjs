import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildMovementReviewReport,
  buildMovementPayload,
  calculateMovimientoEstado,
  classifySignalType,
  collectMovementSources,
  fetchSource,
  materializeKnownSignals,
  MOVIMIENTOS_SOURCES,
  normalizeMovementPayload,
  parseMovementSignals,
  sha256,
  validateMovementPayload,
} from "./movimientos-pipeline.mjs";

const baseline = {
  pipeline: "etl_movimientos_autoridades",
  movimientos: [
    { id: "mov-1", estado: "verificado", fuentes: [{ nivel: "oficial", url: "https://example.test/a" }], fecha: "2026-08-15", tipo_evento: "renuncia", organismo: "Ministerio" },
    { id: "mov-2", estado: "en_confirmacion", fuentes: [{ nivel: "prensa", url: "https://example.test/b" }], fecha: "2026-08-14", tipo_evento: "cambio", organismo: "Ministerio" },
  ],
  stats: {},
};

const publishedMovements = JSON.parse(readFileSync(new URL("../data/movimientos.json", import.meta.url), "utf8"));

describe("anuncios únicos y decisiones aún no adoptadas", () => {
  const announcement = {
    signal_id: "announcement-first", source_id: "radio", source_tier: "press", source_label: "Radio",
    title: "Seremi de Economía de Aysén renuncia por motivos personales",
    summary: "La autoridad presentó su renuncia; la documentación legal sigue pendiente.",
    url: "https://radio.example.test/renuncia-aysen/", date: "2026-10-19",
    detected_at: "2026-10-19T12:00:00Z", status: "en_confirmacion", fase: "anunciado", tipo: "renuncia",
    role: "Seremi de Economía",
  };
  const postponed = { ...announcement, signal_id: "postponed", title: "Suprema posterga decisión sobre remoción del juez: ministro emitirá su voto tras vacaciones", url: "https://radio.example.test/decision-pendiente/" };

  it("no extrae una decisión postergada como anuncio de salida", () => {
    expect(parseMovementSignals(JSON.stringify([postponed]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(0);
  });

  it("descarta debate genérico sobre cambios de gabinete y conserva anuncios concretos", () => {
    const commentary = {
      ...announcement,
      title: "Cambio de gabinete divide al oficialismo: parlamentarios insisten en la necesidad de un reajuste pese a la negativa del Presidente",
      summary: "Parlamentarios cuestionan la conducción política y llaman a reforzar los equipos.",
      person_name: undefined,
    };
    expect(parseMovementSignals(JSON.stringify([commentary]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(0);
    expect(parseMovementSignals(JSON.stringify([announcement]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(1);

    const result = buildMovementPayload({ ...baseline, signals: [commentary] }, {now:"2026-10-29T12:00:00Z"});
    expect(result.signals).toHaveLength(0);
    expect(result.signal_observations).toContainEqual(expect.objectContaining({
      signal_id: commentary.signal_id,
      reason: "generic_cabinet_commentary_not_departure",
    }));
  });

  it("no confunde ministros de una corte con cargos del Gobierno", () => {
    const judicial = { ...announcement, role: undefined, title: "Corte Suprema remueve a un juez: ministro Contreras confirma la decisión", summary: "La salida corresponde a un magistrado del Poder Judicial." };
    expect(parseMovementSignals(JSON.stringify([judicial]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(0);
    const result = buildMovementPayload({ ...baseline, signals: [judicial] }, {now:"2026-10-29T12:00:00Z"});
    expect(result.signals).toHaveLength(0);
    expect(result.signal_observations).toContainEqual(expect.objectContaining({reason:"outside_government_scope"}));
  });

  it("mantiene un anuncio de seremi aunque la noticia mencione una resolución judicial", () => {
    const executive = { ...announcement, title: "Seremi renuncia tras resolución de la Corte Suprema", summary: "El Ministerio confirmó que la autoridad presentó su renuncia." };
    expect(parseMovementSignals(JSON.stringify([executive]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(1);
  });

  it("conserva la renuncia de un ministro del Gobierno que menciona una corte", () => {
    const executive = { ...announcement, title: "Ministro de Justicia renuncia tras resolución de la Corte Suprema", summary: "La autoridad presentó su renuncia." };
    expect(parseMovementSignals(JSON.stringify([executive]), {id:"radio",url:"https://radio.example.test",contentType:"application/json"})).toHaveLength(1);
  });

  it("fusiona variantes del mismo artículo sin persona conservando el ID inicial y el anuncio contado", () => {
    const result = buildMovementPayload({ ...baseline, signals: [announcement] }, {
      now: "2026-10-29T12:00:00Z",
      signals: [{ ...announcement, signal_id: "announcement-feed", title: announcement.title + " - Diario y Radio" }],
    });
    expect(result.signals).toHaveLength(1);
    expect(result.signals[0].signal_id).toBe("announcement-first");
    expect(result.stats.total_eventos_publicados).toBe(baseline.movimientos.length + 1);
  });

  it("retira decisiones pendientes ya heredadas, conserva evidencia y los movimientos anteriores", () => {
    const result = buildMovementPayload({ ...baseline, signals: [announcement, postponed] }, {now:"2026-10-29T12:00:00Z"});
    expect(result.signals.map(row => row.signal_id)).toEqual(["announcement-first"]);
    expect(result.movimientos).toHaveLength(baseline.movimientos.length);
    expect(result.signal_observations).toContainEqual(expect.objectContaining({ signal_id: "postponed", reason: "pending_decision_not_announcement", url: postponed.url }));
  });

  it("no fusiona personas distintas anunciadas en un mismo artículo", () => {
    const result = buildMovementPayload({ ...baseline, signals: [
      { ...announcement, person_name: "Persona Primera", role: "Seremi de Economía" },
      { ...announcement, signal_id: "second-person", person_name: "Persona Segunda", role: "Seremi de Hacienda" },
    ] }, {now:"2026-10-29T12:00:00Z"});
    expect(result.signals).toHaveLength(2);
  });

  it("conserva cargos distintos aunque el artículo todavía no individualice nombres", () => {
    const result = buildMovementPayload({ ...baseline, signals: [
      { ...announcement, role: "Seremi de Economía" },
      { ...announcement, signal_id: "second-office", role: "Seremi de Hacienda" },
    ] }, {now:"2026-10-29T12:00:00Z"});
    expect(result.signals).toHaveLength(2);
  });
});

describe("contención de titulares de reacción y señales anónimas (diciembre 2026)", () => {
  const feed = (rows) => parseMovementSignals(JSON.stringify(rows), { id: "press", url: "https://press.example.test/feed", contentType: "application/json" });
  const row = (title) => ({ title, date: "2026-12-04", url: `https://press.example.test/${encodeURIComponent(title.slice(0, 24))}`, description: "Cobertura de prensa nacional." });

  it.each([
    "Israel: los conflictos que condicionan la salida de Netanyahu y la formación de un nuevo gobierno",
    "Diputado Schalper (RN) pide un cambio de gabinete para 2027: Tenemos que dotar de mayor coordinación al Gobierno",
    "Gobierno explica la salida de Iván Poduje del Minvu: Requería un cambio de dirección",
    "La salida de Poduje golpea al Gobierno: oficialismo y oposición exigen un ajuste de gabinete",
    "El principal beneficiado es el ministro Quiroz: analistas evalúan salida de Poduje y predicen un cambio",
    "El vocero Gonzalo Arenas y salida de Iván Poduje: El trabajo del gabinete se hace en equipo",
    "Gobernador Orrego pide cambios profundos en el gabinete tras salida de Poduje: Se requiere mayor coordinación",
    "Tercer cambio de gabinete abre debate por diseño del Gobierno: oficialismo pide coordinación",
    "Presidente de la UDI proyecta un cambio de gabinete más profundo: El Presidente tiene toda la facultad",
  ])("no extrae como anuncio la reacción ni el debate: %s", (title) => {
    expect(feed([row(title)])).toHaveLength(0);
  });

  it("no publica titulares anónimos heredados ni nuevos; quedan como observación", () => {
    const anonymousRemoval = { signal_id: "anon-removal", source_id: "press", source_tier: "press", source_label: "Prensa", title: "Presidente Kast remueve a ministro Iván Poduje luego de sus críticas al informe de la Dipres", url: "https://press.example.test/poduje-remocion", date: "2026-12-04", detected_at: "2026-12-04T12:00:00Z", status: "en_confirmacion", fase: "anunciado", tipo: "remocion" };
    const anonymousAppointment = { ...anonymousRemoval, signal_id: "anon-appointment", title: "Guillermo Rolando es el nuevo ministro de Vivienda tras polémica salida de Iván Poduje", url: "https://press.example.test/rolando", tipo: "renuncia" };
    const named = { ...anonymousRemoval, signal_id: "named-signal", person_name: "Seremi de Ejemplo", role: "Seremi de Ejemplo", title: "Seremi de Ejemplo presenta su renuncia" };
    const result = buildMovementPayload({ ...baseline, signals: [anonymousRemoval, anonymousAppointment, named] }, { now: "2026-12-12T12:00:00Z" });
    expect(result.signals.map((signal) => signal.signal_id)).toEqual(["named-signal"]);
    expect(result.signal_observations).toContainEqual(expect.objectContaining({ signal_id: "anon-removal", reason: "anonymous_unreviewed_signal" }));
    expect(result.signal_observations).toContainEqual(expect.objectContaining({ signal_id: "anon-appointment", reason: "anonymous_unreviewed_signal" }));
  });

  it("escanea un índice oficial aunque traiga fecha editorial en sus metadatos", () => {
    const html = '<meta property="article:published_time" content="2026-12-09T10:00:00Z"><a href="/noticias/2026/12/04/presidente-kast-remueve-a-ivan-poduje/">Presidente Kast remueve a ministro Iván Poduje del Minvu</a>';
    const rows = parseMovementSignals(html, { id: "gob-cl", url: "https://www.gob.cl/noticias/", contentType: "text/html" });
    expect(rows).toHaveLength(1);
    expect(rows[0].date).toBe("2026-12-04");
  });

  it("lee el RSS oficial de gob.cl como fuente estructurada", () => {
    const rss = '<?xml version="1.0"?><rss version="2.0"><channel><title>Gob.cl</title><item><title>Presidente Kast nombra ministro de Vivienda a Guillermo Rolando</title><link>https://www.gob.cl/noticias/presidente-kast-nombra-ministro/</link><description>El Presidente nombra ministro de Vivienda y Urbanismo a Guillermo Rolando.</description><pubDate>Wed, 09 Dec 2026 12:00:00 GMT</pubDate></item></channel></rss>';
    const rows = parseMovementSignals(rss, { id: "gob-cl", url: "https://www.gob.cl/noticias/feed/rss/", contentType: "application/rss+xml" });
    expect(rows).toHaveLength(1);
    expect(rows[0].date).toBe("2026-12-09");
  });

  it("marca como no sana una fuente oficial que sólo responde un shell SPA", async () => {
    const shell = '<html><head><script type="module" crossorigin src="/assets/index-ejemplo.js"></script></head><body><div id="app"></div></body></html>'.padEnd(220);
    const result = await fetchSource(
      { id: "prensa-presidencia", tier: "official", url: "https://prensa.example.test/comunicados.aspx" },
      { retries: 0, fetchImpl: async () => new Response(shell, { headers: { "content-type": "text/html" } }) },
    );
    expect(result).toMatchObject({ ok: false, error: "SOURCE_SPA_SHELL" });
  });

  it("clasifica por el marcador más temprano y no por la palabra salida", () => {
    expect(classifySignalType("Guillermo Rolando es el nuevo ministro de Vivienda tras polémica salida de Iván Poduje")).toBe("nombramiento");
    expect(classifySignalType("Presidente Kast remueve a ministro Iván Poduje luego de sus críticas al informe de la Dipres")).toBe("remocion");
    expect(classifySignalType("Seremi de Salud presenta su renuncia al cargo")).toBe("renuncia");
    expect(classifySignalType("Tras cambio de gabinete: Juana Nazal finalmente no asumirá como subsecretaria de Vivienda")).toBe("nombramiento-fallido");
  });
});

function pressOnlyOteroSnapshot() {
  const id = "mov-kast-2026-2026-08-14-andres-otero";
  const original = publishedMovements.movimientos.find((row) => row.id === id);
  const pressSource = original?.fuentes?.find((source) => source.nivel === "prensa");
  if (!original || !pressSource) throw new Error("OTERO_PRESS_FIXTURE_MISSING");
  return {
    ...publishedMovements,
    movimientos: publishedMovements.movimientos.map((row) => row.id !== id ? row : {
      ...row,
      fuentes: [pressSource],
      referencia_externa: {
        ...row.referencia_externa,
        tipo_fuente: "registro_oficial_y_prensa",
        documento_primario_verificado: true,
      },
    }),
  };
}

describe("pipeline automático de movimientos", () => {
  it("relee diariamente la evidencia pendiente fuera del feed reciente sin consultar hosts ajenos", async () => {
    const requested = [];
    const result = await collectMovementSources({
      sources: [{ id: "official", tier: "official", url: "https://official.test/feed" }],
      pendingSignals: [{ status: "en_confirmacion", url: "https://official.test/old-case" },
        { status: "en_confirmacion", url: "https://untrusted.test/case" },
        { status: "verificado_oficial", url: "https://official.test/closed-case" },
        { status: "en_confirmacion", url: "https://www.minvu.gob.cl/noticia/caso" }],
      retries: 0,
      fetchImpl: async (url) => {
        requested.push(url);
        return new Response(JSON.stringify([{ title: "Seremi anuncia su renuncia", date: "2026-09-01", url, description: "Anuncio de salida de la autoridad regional publicado por la fuente." }]), { headers: { "content-type": "application/json" } });
      },
    });
    expect(requested).toEqual(["https://official.test/feed", "https://official.test/old-case", "https://www.minvu.gob.cl/noticia/caso"]);
    expect(result.pendingEvidenceChecked).toBe(2);
    expect(result.signals.some((signal) => signal.url.endsWith("old-case"))).toBe(true);
  });
  it("consulta prensa regional de Antofagasta sin usar el agregador como fuente", () => {
    expect(MOVIMIENTOS_SOURCES).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "desierto-fm", tier: "press", url: "https://www.desiertofm.cl/feed/" }),
    ]));
    expect(MOVIMIENTOS_SOURCES.some((source) => source.url.includes("renunciaskast"))).toBe(false);
  });
  it("releva anuncios de prensa aunque el origen oficial esté bloqueado, sin publicar los anónimos", async () => {
    const result = await collectMovementSources({
      sources: [
        { id: "official", tier: "official", url: "https://official.test" },
        { id: "press", tier: "press", url: "https://press.test" },
      ],
      retries: 0,
      fetchImpl: async (url) => url.includes("official")
        ? new Response("blocked", { status: 403 })
        : new Response(JSON.stringify([{ title: "Seremi anuncia su renuncia", date: "2026-10-01", url: "https://press.test/renuncia", description: "Anuncio de salida de la autoridad regional." }]), { headers: { "content-type": "application/json" } }),
    });
    expect(result.allOfficialBlocked).toBe(true);
    expect(result.canPublishAnnouncements).toBe(true);
    const payload = buildMovementPayload(baseline, { signals: result.signals });
    expect(payload.stats.total_eventos_publicados).toBe(2);
    expect(payload.signals).toHaveLength(0);
    expect(payload.signal_observations).toContainEqual(expect.objectContaining({ reason: "anonymous_unreviewed_signal" }));
  });
  it("no habilita publicación por una página de prensa sin anuncios válidos", async () => {
    const result = await collectMovementSources({
      sources: [{ id: "press", tier: "press", url: "https://press.test" }],
      retries: 0,
      fetchImpl: async () => new Response("<html>Sin anuncios de autoridades</html>".padEnd(160)),
    });
    expect(result.canPublishAnnouncements).toBe(false);
  });
  it("conserva la primera fecha de detección al releer una señal conocida", () => {
    const movement = publishedMovements.movimientos.find((row) => row.id === "mov-kast-2026-2026-09-01-patricio-lohr");
    const signals = [{ title: "Patricio Löhr renuncia como seremi de Transportes de Arica", date: "2026-09-01", url: "https://source.test/noticia", source_label: "Prensa", source_tier: "press" }];
    const first = materializeKnownSignals([movement], signals, "2026-10-01T10:00:00Z");
    const second = materializeKnownSignals(first, signals, "2026-10-02T10:00:00Z");
    expect(second[0].fecha_deteccion).toBe(first[0].fecha_deteccion);
  });
  it("no presenta todos los eventos del corte como confirmados", () => {
    const payload = buildMovementPayload(publishedMovements);
    const backed = payload.movimientos.filter((row) => ["verificado", "verificado_oficial", "corroborado"].includes(row.estado)).length
      + payload.signals.filter((row) => row.status === "verificado_oficial").length;
    const pending = payload.movimientos.filter((row) => row.estado === "en_confirmacion").length
      + payload.signals.filter((row) => row.status === "en_confirmacion").length;
    expect(payload.stats.eventos_con_respaldo).toBe(backed);
    expect(payload.stats.en_confirmacion).toBe(pending);
  });
  it("no declara documento primario verificado si la fila sólo conserva evidencia de prensa", () => {
    const pressOnlySnapshot = pressOnlyOteroSnapshot();
    const payload = buildMovementPayload(pressOnlySnapshot);
    const otero = payload.movimientos.find((row) => /andr[eé]s otero/i.test(row.saliente ?? row.salio?.nombre ?? ""));

    expect(otero).toMatchObject({
      estado: "corroborado",
      tipo_evento: "renuncia",
      verificado: false,
      documento_pendiente: true,
      referencia_externa: {
        tipo_fuente: "prensa_publicada",
        documento_primario_verificado: false,
      },
    });
    expect(otero?.fuentes).toEqual(expect.arrayContaining([
      expect.objectContaining({ nivel: "prensa", medio: "T13" }),
    ]));
  });
  it("corrige la metadata contradictoria al normalizar el snapshot local", () => {
    const pressOnlySnapshot = pressOnlyOteroSnapshot();
    const normalized = normalizeMovementPayload(pressOnlySnapshot);
    const otero = normalized.movimientos.find((row) => /andr[eé]s otero/i.test(row.saliente ?? row.salio?.nombre ?? ""));

    expect(otero?.referencia_externa).toMatchObject({
      tipo_fuente: "prensa_publicada",
      documento_primario_verificado: false,
    });
    expect(otero?.fuentes).toEqual(pressOnlySnapshot.movimientos.find((row) => row.id === otero.id)?.fuentes);
  });
  it("no cuenta noticias internacionales ni críticas sin anuncio de salida", () => {
    const signals = parseMovementSignals(JSON.stringify([
      { title: 'Irán: salida de EE.UU. de Irak', description: 'El Gobierno de Bagdad celebra la salida de tropas.', url: 'https://www.cooperativa.cl/noticias/mundo/iran/salida.html', date: '2026-10-01' },
      { title: 'Heraldo Muñoz acusó doble estándar del Gobierno por mantener a Zaliasnik', description: 'Se menciona la renuncia de una embajadora y un nombramiento anterior de autoridades.', url: 'https://www.cooperativa.cl/noticias/pais/critica.html', date: '2026-10-01' },
      { title: 'Ministro renuncia en Irak', description: 'El Gobierno informa su salida.', url: 'https://www.cooperativa.cl/noticias/mundo/irak/ministro.html', date: '2026-10-01' },
      { title: 'Seremi descarta renuncia', url: 'https://www.cooperativa.cl/noticias/pais/desmentido.html', date: '2026-10-01' },
    ]), { id: 'cooperativa', tier: 'press', url: 'https://www.cooperativa.cl/noticias/site/tax/port/all/rss__1.xml', contentType: 'application/json' });
    expect(signals).toEqual([]);
  });

  it("no cuenta protestas, exigencias ni investigaciones como salidas de autoridades", () => {
    const signals = parseMovementSignals(JSON.stringify([
      { title: "Feministas protestan frente a La Moneda y exigen renuncia del ministro Rabat", description: "Manifestantes piden que deje el cargo.", url: "https://press.test/protesta-rabat", date: "2026-11-04" },
      { title: "Causa por rebaja de penas: ministro Fernando Rabat asume calidad de imputado", description: "La Fiscalía investiga la tramitación de decretos.", url: "https://press.test/rabat-imputado", date: "2026-11-02" },
      { title: "Oposición por salida de Silva: el Gobierno no puede usarlo como fusible", description: "Parlamentarios critican al Ejecutivo.", url: "https://press.test/oposicion-silva", date: "2026-10-30" },
      { title: "La salida de Silva no descomprime nada", description: "Un analista comenta la crisis del Ministerio de Justicia.", url: "https://press.test/analisis-silva", date: "2026-11-01" },
    ]), { id: "press", tier: "press", url: "https://press.test/feed", contentType: "application/json" });

    expect(signals).toEqual([]);
  });

  it("conserva una sola señal por salida cuando hay varias notas sobre la misma autoridad", () => {
    const reviewed = {
      signal_id: "signal-julio-anativia-2026-10-30",
      source_id: "adn-radio",
      source_tier: "press",
      source_label: "ADN Radio",
      title: "Julio Anativia renuncia como delegado presidencial del Biobío",
      url: "https://press.test/julio-anativia-a",
      date: "2026-10-30",
      status: "en_confirmacion",
      fase: "anunciado",
      tipo: "renuncia",
      person_name: "Julio Anativia",
      role: "Delegado Presidencial Regional",
      ministry: "Delegación Presidencial Regional del Biobío",
      region: "Biobío",
    };
    const laterArticle = {
      ...reviewed,
      signal_id: "article-julio-anativia-followup",
      title: "Me dedicaré a defender mi honra: Julio Anativia renuncia al cargo de delegado presidencial del Biobío",
      url: "https://press.test/julio-anativia-b",
      person_name: undefined,
    };
    const result = buildMovementPayload({ ...baseline, signals: [] }, {
      now: "2026-11-04T12:00:00Z",
      signalSeeds: [reviewed],
      signals: [laterArticle],
    });

    expect(result.signals).toHaveLength(1);
    expect(result.signals[0].signal_id).toBe("signal-julio-anativia-2026-10-30");
    expect(result.signals[0].related_sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: "https://press.test/julio-anativia-a" }),
      expect.objectContaining({ url: "https://press.test/julio-anativia-b" }),
    ]));
  });

  it("mantiene separado el nombramiento del reemplazo de la salida de quien dejó el cargo", () => {
    const seeds = JSON.parse(readFileSync(new URL("../data/movimientos-reviewed-signals.json", import.meta.url), "utf8")).signals;
    const luis = seeds.find((signal) => signal.person_name === "Luis Silva");
    const josefina = seeds.find((signal) => signal.person_name === "Josefina Soto");
    const result = buildMovementPayload({ ...baseline, signals: [] }, {
      now: "2026-11-04T12:00:00Z",
      signalSeeds: [luis, josefina],
      signals: [josefina],
    });
    const luisSignal = result.signals.find((signal) => signal.person_name === "Luis Silva");
    const josefinaSignal = result.signals.find((signal) => signal.person_name === "Josefina Soto");

    expect(result.signals).toHaveLength(2);
    expect(luisSignal.related_sources.some((source) => source.url === josefina.url)).toBe(false);
    expect(josefinaSignal.related_sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: josefina.url }),
    ]));
  });
  it("mantiene 46 salidas y añade evidencia oficial a Jorge Olivares", () => {
    const jorge = publishedMovements.movimientos.find((movement) => movement.id === "mov-kast-2026-2026-09-14-jorge-olivares");

    expect(publishedMovements.movimientos).toHaveLength(46);
    expect(jorge?.fuentes).toEqual(expect.arrayContaining([
      expect.objectContaining({
        nivel: "oficial",
        medio: "Ministerio de Vivienda y Urbanismo",
        url: "https://www.minvu.gob.cl/noticia/declaracion-publica-14-septiembre-2026/",
        fecha: "2026-09-14",
      }),
    ]));
    expect(jorge).toMatchObject({ estado: "corroborado", verificado: false, documento_pendiente: true });
  });

  it("mantiene a José Bravo como señal oficial pendiente, sin sumarlo a las salidas", () => {
    const minsalUrl = "https://www.minsal.cl/el-ministerio-de-salud-informa-que-solicito-la-renuncia-del-secretario-regional-ministerial-de-salud-de-la-region-de-la-araucania/";
    const joseRows = publishedMovements.movimientos.filter((movement) => /jos[eé] bravo/i.test(`${movement.saliente ?? ""} ${movement.salio?.nombre ?? ""}`));
    const signal = publishedMovements.signals?.find((item) => item.url === minsalUrl);

    expect(joseRows).toHaveLength(0);
    expect(signal).toMatchObject({
      source_id: "minsal",
      source_label: "Ministerio de Salud de Chile",
      source_tier: "official",
      date: "2026-09-15",
      fase: "anunciado",
      status: "en_confirmacion",
      tipo: "renuncia",
    });
    expect(publishedMovements.stats.total_eventos_publicados).toBe(
      publishedMovements.movimientos.length + publishedMovements.signals.length,
    );
    expect(publishedMovements.stats.signals_en_confirmacion).toBe(
      publishedMovements.signals.filter((item) => item.status === "en_confirmacion").length,
    );
    expect(validateMovementPayload(publishedMovements)).toBe(publishedMovements);
  });

  it("conserva como tres eventos pendientes los anuncios del 30 de septiembre aunque el ETL parta del release anterior", () => {
    const seeds = publishedMovements.signals;
    const previousCooperativaArticle = {
      source_id: "cooperativa",
      source_label: "Cooperativa",
      source_tier: "press",
      title: "El Gobierno perdió tres seremis en sólo un día",
      url: "https://www.cooperativa.cl/noticias/seremis-30-septiembre/",
      date: "2026-09-30",
      summary: "Kattia Durán dejó Desarrollo Social; Sebastián Norambuena salió de Vivienda y Juan Carlos Meléndez dejó Economía en O'Higgins.",
      status: "en_confirmacion",
      fase: "anunciado",
    };
    const payload = buildMovementPayload({ ...publishedMovements, signals: [previousCooperativaArticle] }, {
      now: "2026-10-01T03:00:00.000Z",
      signalSeeds: seeds,
      signals: [
        {
          source_id: "radio-uchile",
          source_label: "Radio Universidad de Chile",
          source_tier: "press",
          title: "Por razones familiares: renuncia seremi de Desarrollo Social de la RM, Kattia Durán",
          url: "https://radio.uchile.cl/2026/09/30/kattia-duran/",
          date: "2026-09-30",
          summary: "Kattia Durán deja la Seremi de Desarrollo Social.",
          status: "en_confirmacion",
          fase: "anunciado",
        },
      ],
    });

    const septemberSignals = payload.signals.filter((signal) => signal.date === "2026-09-30");
    expect(septemberSignals).toHaveLength(3);
    expect(septemberSignals.map((signal) => signal.person_name).sort()).toEqual([
      "Juan Carlos Meléndez Santelices",
      "Kattia Durán",
      "Sebastián Norambuena",
    ]);
    expect(septemberSignals.every((signal) => signal.status === "en_confirmacion")).toBe(true);
    expect(septemberSignals.every((signal) => signal.related_sources?.some((source) => source.source_id === "cooperativa"))).toBe(true);
    expect(payload.signals.some((signal) => signal.title === "El Gobierno perdió tres seremis en sólo un día")).toBe(false);
    expect(payload.stats.total_eventos_publicados).toBe(51);
    expect(payload.stats.signals_en_confirmacion).toBe(5);
    expect(payload.last_event_date).toBe("2026-09-30");
    expect(payload.stats.ultimos_7_dias).toBe(3);
  });

  it("registra la salida reportada de Fabián Páez como señal pendiente sin alterar las 46 salidas reconciliadas", () => {
    const signal = publishedMovements.signals?.find((item) => /fabi[aá]n p[aá]ez/i.test(`${item.title} ${item.summary}`));

    expect(publishedMovements.movimientos).toHaveLength(46);
    expect(publishedMovements.movimientos.some((movement) => /fabi[aá]n p[aá]ez/i.test(`${movement.saliente ?? ""} ${movement.salio?.nombre ?? ""}`))).toBe(false);
    expect(signal).toMatchObject({
      source_id: "media-review",
      source_label: "Chilevisión (comunicado DPR citado)",
      source_tier: "provisional",
      date: "2026-09-17",
      fase: "anunciado",
      status: "en_confirmacion",
      tipo: "renuncia",
      url: "https://www.chilevision.cl/noticias/nacional/seremi-de-energia-de-coquimbo-renuncia-tras-observaciones-de-contraloria-por-su-experiencia-profesional/",
    });
    expect(signal.summary).toContain("falta localizar el comunicado primario enlazable");
    expect(publishedMovements.stats.signals_en_confirmacion).toBe(5);
    expect(validateMovementPayload(publishedMovements)).toBe(publishedMovements);
  });

  it("registra las tres novedades del 30-09 como señales pendientes, separadas del corte oficial", () => {
    const novedades = [
      { name: "Sebastián Norambuena", source: "Ministerio de Vivienda y Urbanismo", effectiveDate: "2026-09-30" },
      { name: "Kattia Durán", source: "Radio Universidad de Chile", effectiveDate: "2026-10-01" },
      { name: "Juan Carlos Meléndez Santelices", source: "Ministerio de Economía, Fomento y Turismo", effectiveDate: "2026-09-30" },
    ];

    expect(publishedMovements.movimientos).toHaveLength(46);
    for (const item of novedades) {
      const signal = publishedMovements.signals?.find((entry) => entry.person_name === item.name);
      expect(signal).toMatchObject({
        date: "2026-09-30",
        effective_date: item.effectiveDate,
        fase: "anunciado",
        status: "en_confirmacion",
        tipo: "renuncia",
        source_label: item.source,
      });
      expect(signal.url).toMatch(/^https:\/\//);
    }
    expect(publishedMovements.stats.signals_en_confirmacion).toBe(5);
    expect(validateMovementPayload(publishedMovements)).toBe(publishedMovements);
  });

  it("monitorea prensa confiable y páginas institucionales para captar señales y su respaldo", () => {
    expect(MOVIMIENTOS_SOURCES).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "radio-uchile", tier: "press", url: "https://radio.uchile.cl/feed/" }),
      expect.objectContaining({ id: "cooperativa", tier: "press", url: "https://www.cooperativa.cl/noticias/site/tax/port/all/rss____1.xml" }),
      expect.objectContaining({ id: "midesof-registros", tier: "official", url: "https://www.midesof.gob.cl/feed/" }),
      expect.objectContaining({ id: "economia-registros", tier: "official", url: "https://www.economia.gob.cl/category/noticias-ministerio/feed/" }),
    ]));
  });

  it("lee titulares fechados de RSS y mantiene las señales en confirmación", () => {
    const signals = parseMovementSignals(`<?xml version="1.0"?><rss><channel><item><title><![CDATA[Comunicado de prensa]]></title><link>https://radio.uchile.cl/noticia-kattia</link><pubDate>Wed, 30 Sep 2026 15:44:00 +0000</pubDate><description><![CDATA[El Ministerio informa que la Seremi Kattia Durán presenta su renuncia efectiva el 1 de octubre.]]></description></item><item><title><![CDATA[Trump califica una retirada como el fin de una incursión]]></title><link>https://radio.uchile.cl/noticia-ruido</link><pubDate>Wed, 30 Sep 2026 15:44:00 +0000</pubDate><description><![CDATA[La nota menciona la renuncia de un funcionario extranjero.]]></description></item></channel></rss>`, {
      id: "radio-uchile",
      url: "https://radio.uchile.cl/feed/",
      contentType: "application/rss+xml",
    });
    expect(signals).toEqual([expect.objectContaining({
      title: "Comunicado de prensa",
      url: "https://radio.uchile.cl/noticia-kattia",
      date: "2026-09-30",
      status: "en_confirmacion",
      fase: "anunciado",
      summary: "El Ministerio informa que la Seremi Kattia Durán presenta su renuncia efectiva el 1 de octubre.",
    })]);
  });

  it("conserva pendientes entre revisiones y sólo propone coincidencias normativas exactas para revisión", () => {
    const pending = {
      signal_id: "signal-person",
      person_name: "Kattia Durán",
      role: "Seremi de Desarrollo Social y Familia",
      status: "en_confirmacion",
      title: "Kattia Durán presenta su renuncia",
    };
    const legalEvidence = {
      signal_id: "signal-legal",
      source_id: "diario-oficial",
      source_label: "Diario Oficial",
      title: "Decreto de cese de Kattia Durán Álvarez",
      summary: "Se acepta la renuncia de la Seremi de Desarrollo Social Kattia Durán Álvarez.",
      url: "https://diariooficial.interior.gob.cl/ejemplo",
      date: "2026-10-01",
      status: "en_confirmacion",
    };
    const report = buildMovementReviewReport({
      collected: { hasOfficialSource: true, results: [], signals: [legalEvidence] },
      pendingSignals: [pending],
    });
    expect(report.pending_signals).toEqual([expect.objectContaining({
      signal_id: "signal-person",
      related_sources: expect.arrayContaining([expect.objectContaining({ url: legalEvidence.url })]),
    })]);
    expect(report.legal_followups).toEqual([expect.objectContaining({
      signal_id: "signal-person",
      source_id: "diario-oficial",
      requires_manual_review: true,
      status: "posible_respaldo_normativo",
    })]);
    expect(report.published).toBe(false);
  });

  it("agrega una nueva fuente al pendiente existente de la misma persona sin duplicar el evento", () => {
    const existing = {
      signal_id: "signal-kattia-curated",
      person_name: "Kattia Durán",
      role: "Seremi de Desarrollo Social y Familia",
      title: "Kattia Durán renuncia a la Seremi",
      url: "https://ministerio.example/comunicado",
      source_label: "Ministerio",
      status: "en_confirmacion",
    };
    const payload = buildMovementPayload({ ...baseline, signals: [existing] }, {
      now: "2026-10-01T07:00:00.000Z",
      signals: [{
        signal_id: "signal-kattia-rss",
        title: "Kattia Durán deja su cargo de Seremi de Desarrollo Social",
        url: "https://radio.example/noticia-kattia",
        source_label: "Radio Universidad de Chile",
        detected_at: "2026-10-01T07:00:00.000Z",
        status: "en_confirmacion",
      }],
    });
    expect(payload.signals).toHaveLength(1);
    expect(payload.signals[0]).toMatchObject({ signal_id: "signal-kattia-curated", person_name: "Kattia Durán", status: "en_confirmacion" });
    expect(payload.signals[0].related_sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: existing.url }),
      expect.objectContaining({ url: "https://radio.example/noticia-kattia" }),
    ]));
  });

  it("confirma el mismo evento cuando un acto legal oficial coincide con persona, cargo y causal", () => {
    const pending = {
      signal_id: "signal-kattia-duran-2026-09-30",
      person_name: "Kattia Durán",
      role: "Seremi de Desarrollo Social y Familia",
      ministry: "Ministerio de Desarrollo Social y Familia",
      region: "Metropolitana",
      title: "Kattia Durán renuncia a la Seremi de Desarrollo Social de la Región Metropolitana",
      url: "https://radio.uchile.cl/2026/09/30/por-razones-familiares-renuncia-seremi-de-desarrollo-social-de-la-rm-kattia-duran/",
      date: "2026-09-30",
      status: "en_confirmacion",
      source_id: "radio-uchile",
      source_tier: "press",
      source_label: "Radio Universidad de Chile",
      detected_at: "2026-09-30T07:00:00.000Z",
    };
    const legalDocument = {
      signal_id: "legal-kattia-duran",
      title: "Decreto acepta renuncia de Kattia Durán a la Seremi de Desarrollo Social de la Región Metropolitana",
      summary: "Acéptase, a contar del 30 de septiembre, la renuncia presentada por Kattia Durán al cargo de Seremi de Desarrollo Social de la Región Metropolitana.",
      url: "https://www.diariooficial.interior.gob.cl/publicaciones/2026/10/01/",
      date: "2026-10-01",
      status: "en_confirmacion",
      source_id: "diario-oficial",
      source_tier: "official",
      source_label: "Diario Oficial",
      detected_at: "2026-10-01T07:00:00.000Z",
    };

    const payload = buildMovementPayload({ ...baseline, signals: [pending] }, {
      now: "2026-10-01T07:00:00.000Z",
      sourceResults: [{ id: "diario-oficial", tier: "official", ok: true, signals: [legalDocument] }],
      signals: [legalDocument],
    });

    expect(payload.signals).toHaveLength(1);
    expect(payload.signals[0]).toMatchObject({
      signal_id: pending.signal_id,
      status: "verificado_oficial",
      verification: {
        source_id: "diario-oficial",
        url: legalDocument.url,
        date: legalDocument.date,
      },
    });
    expect(payload.stats.signals_en_confirmacion).toBe(0);
    expect(payload.stats.signals_verificadas_oficialmente).toBe(1);
    expect(payload.stats.total_eventos_publicados).toBe(3);
    expect(payload.stats.eventos_con_respaldo).toBe(2);
    expect(payload.movimientos.filter((movement) => /Kattia Durán/i.test(movement.saliente ?? ""))).toHaveLength(0);
  });

  it("oficializa un nombramiento entrante cuando el acto legal nombra a la persona en el cargo", () => {
    const pending = {
      signal_id: "signal-rolando-prensa",
      person_name: "Guillermo Rolando",
      role: "Ministro de Vivienda y Urbanismo",
      ministry: "Ministerio de Vivienda y Urbanismo",
      region: "Nacional",
      title: "Guillermo Rolando es el nuevo ministro de Vivienda",
      url: "https://radio.example.test/rolando",
      date: "2026-12-09",
      status: "en_confirmacion",
      source_id: "radio",
      source_tier: "press",
      source_label: "Radio",
      detected_at: "2026-12-09T12:00:00Z",
      tipo: "nombramiento",
    };
    const legalDocument = {
      signal_id: "legal-rolando",
      title: "Decreto nombra ministro de Vivienda y Urbanismo a Guillermo Rolando",
      summary: "Nómbrese a Guillermo Rolando en el cargo de Ministro de Vivienda y Urbanismo.",
      url: "https://www.diariooficial.interior.gob.cl/publicaciones/2026/12/10/",
      date: "2026-12-10",
      status: "en_confirmacion",
      source_id: "diario-oficial",
      source_tier: "official",
      source_label: "Diario Oficial",
      detected_at: "2026-12-10T12:00:00Z",
    };

    const payload = buildMovementPayload({ ...baseline, signals: [pending] }, {
      now: "2026-12-10T12:00:00Z",
      signals: [legalDocument],
    });

    expect(payload.signals).toHaveLength(1);
    expect(payload.signals[0]).toMatchObject({
      signal_id: pending.signal_id,
      status: "verificado_oficial",
      verification: { source_id: "diario-oficial", url: legalDocument.url, date: legalDocument.date },
    });
  });

  it("no confirma un anuncio sólo por encontrar el nombre en un documento legal sin acto de cese", () => {
    const pending = {
      signal_id: "signal-person",
      person_name: "Kattia Durán",
      role: "Seremi de Desarrollo Social y Familia",
      region: "Metropolitana",
      title: "Kattia Durán deja la Seremi de Desarrollo Social",
      status: "en_confirmacion",
      source_id: "radio-uchile",
      source_tier: "press",
    };
    const unrelatedLegalMention = {
      signal_id: "legal-mention",
      person_name: "Kattia Durán",
      role: "Seremi de Desarrollo Social y Familia",
      region: "Metropolitana",
      title: "Kattia Durán participa en una reunión de coordinación regional",
      summary: "La autoridad participó en una actividad del ministerio.",
      url: "https://www.diariooficial.interior.gob.cl/publicaciones/2026/10/01/",
      date: "2026-10-01",
      status: "en_confirmacion",
      source_id: "diario-oficial",
      source_tier: "official",
    };

    const payload = buildMovementPayload({ ...baseline, signals: [pending] }, {
      now: "2026-10-01T07:00:00.000Z",
      signals: [unrelatedLegalMention],
    });

    expect(payload.signals).toHaveLength(1);
    expect(payload.signals[0].status).toBe("en_confirmacion");
    expect(payload.signals[0]).not.toHaveProperty("verification");
  });

  it("deja el modo de revisión en verde y no publica señales como movimientos", () => {
    const signal = {
      signal_id: "signal-jose-bravo",
      title: "Minsal solicita la renuncia del seremi José Bravo",
      status: "en_confirmacion",
    };
    const report = buildMovementReviewReport({
      now: "2026-09-23T13:00:00.000Z",
      collected: {
        hasOfficialSource: true,
        results: [{ id: "minsal", tier: "official", ok: true, signals: [signal] }],
        signals: [signal],
      },
    });

    expect(report).toMatchObject({
      status: "review_only",
      published: false,
      signal_count: 1,
      signals: [signal],
    });
    expect(report).not.toHaveProperty("movimientos");
    expect(report.sources[0]).not.toHaveProperty("signals");
  });

  it("registra indisponibilidad de fuentes sin fallar ni intentar publicación", () => {
    const report = buildMovementReviewReport({
      now: "2026-09-23T13:00:00.000Z",
      collected: {
        hasOfficialSource: false,
        results: [{ id: "minsal", tier: "official", ok: false, status: 403, signals: [] }],
        signals: [],
      },
    });

    expect(report).toMatchObject({
      status: "review_only_sources_unavailable",
      published: false,
      signal_count: 0,
    });
  });

  it("acepta sólo señales fechadas desde el inicio del gobierno vigente", () => {
    const signals = parseMovementSignals(
      JSON.stringify([
        { title: "Presidente Boric nombra al director del IND", url: "https://fuente.test/boric", date: "2023-07-15" },
        { title: "Nombran autoridad regional", url: "https://fuente.test/sin-fecha", date: null },
        { title: "Gobierno anuncia nuevo nombramiento", url: "https://fuente.test/vigente", date: "2026-03-11T10:30:00-03:00" },
      ]),
      { url: "https://fuente.test/noticias", contentType: "application/json" },
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      title: "Gobierno anuncia nuevo nombramiento",
      date: "2026-03-11",
      fase: "anunciado",
      status: "en_confirmacion",
    });
  });

  it("conserva el día publicado de fechas ISO con zona horaria", () => {
    const signals = parseMovementSignals(
      JSON.stringify([{
        title: "Gobierno anuncia nuevo nombramiento",
        url: "https://fuente.test/vigente",
        date: "2026-03-11T00:30:00+03:00",
      }]),
      { url: "https://fuente.test/noticias", contentType: "application/json" },
    );
    expect(signals[0]?.date).toBe("2026-03-11");
  });

  it("conserva el día publicado de fechas RSS RFC 2822", () => {
    const signals = parseMovementSignals(
      '<rss><channel><item><title>Gobierno anuncia nuevo nombramiento</title><link>https://fuente.test/vigente</link><pubDate>Wed, 11 Mar 2026 00:30:00 +0300</pubDate></item></channel></rss>',
      { url: "https://fuente.test/feed.xml", contentType: "application/rss+xml" },
    );
    expect(signals[0]?.date).toBe("2026-03-11");
  });

  it("no convierte titulares HTML sin fecha verificable en señales nuevas", () => {
    const signals = parseMovementSignals(
      '<html><a href="/boric">Presidente Boric nombra a través de Alta Dirección Pública al director del IND</a></html>',
      { url: "https://fuente.test/noticias", contentType: "text/html" },
    );
    expect(signals).toEqual([]);
  });

  it("lee titulares, fecha y resumen de una página de noticia", () => {
    const signals = parseMovementSignals(
      '<html><head><meta property="og:title" content="Alonso Velásquez renuncia como seremi de Vivienda de Tarapacá"><meta property="article:published_time" content="2026-09-03T09:00:00-04:00"><meta name="description" content="El Ministerio de Vivienda informó la salida de la autoridad regional."></head></html>',
      { url: "https://radio.example/noticia", contentType: "text/html" },
    );
    expect(signals).toHaveLength(1);
    expect(signals[0]).toMatchObject({
      title: "Alonso Velásquez renuncia como seremi de Vivienda de Tarapacá",
      date: "2026-09-03",
      summary: "El Ministerio de Vivienda informó la salida de la autoridad regional.",
    });
  });

  it("mantiene el estado provisional cuando no hay fuente oficial", () => {
    expect(calculateMovimientoEstado({ fuentes: [{ nivel: "prensa" }] })).toBe("en_confirmacion");
    expect(calculateMovimientoEstado({ fuentes: [{ nivel: "oficial" }] })).toBe("en_confirmacion");
    expect(calculateMovimientoEstado({ decreto_url: "https://www.bcn.cl/leychile/navegar?idNorma=1", fuentes: [{ nivel: "oficial" }] })).toBe("en_confirmacion");
  });

  it("materializa una señal oficial de nombramiento y corrige el anuncio previo no corroborado", () => {
    const previous = [
      {
        id: "mov-100",
        cargo: "Subsecretaria del Deporte",
        estado: "verificado",
        decreto_url: "https://www.bcn.cl/leychile/navegar?idNorma=1215435",
        entro: { nombre: "Sofía Rengifo Ottone", fecha: "2026-08-14" },
        fuentes: [{ nivel: "oficial", medio: "Ley Chile", url: "https://www.bcn.cl/leychile/navegar?idNorma=1215435", fecha: "2026-08-14" }],
      },
    ];
    const result = materializeKnownSignals(previous, [{
      title: "Presidente Kast nombra a María Paz Ríos Lama como nueva subsecretaria de Deportes",
      summary: "",
      url: "https://prensa.presidencia.cl/comunicado.aspx?id=339274",
    }], "2026-08-28T07:00:00.000Z");
    expect(result).toHaveLength(2);
    expect(result[0].tipo_evento).toBe("nombramiento-fallido");
    expect(result[0].estado).toBe("en_confirmacion");
    expect(result[0].decreto_url).toBeUndefined();
    expect(result[1]).toMatchObject({ id: "mov-rios-deportes-2026-08-27", entrante: "María Paz Ríos Lama", estado: "en_confirmacion", documento_pendiente: true });
    expect(result[1].fuentes.some((source) => source.medio === "Prensa Presidencia")).toBe(true);
  });

  it("materializa señales periodísticas conocidas como anuncios en confirmación", () => {
    const result = materializeKnownSignals([], [
      {
        title: "Alonso Velásquez renuncia como seremi de Vivienda de Tarapacá",
        summary: "El Ministerio de Vivienda informó la salida de la autoridad regional.",
        url: "https://radiopaulina.cl/2026/09/03/renuncia-seremi-vivienda-tarapaca/",
        date: "2026-09-03",
        source_label: "Radio Paulina",
        source_tier: "provisional",
      },
      {
        title: "Gobierno pide la renuncia a seremi de Transportes de Arica, Patricio Löhr",
        summary: "La salida ocurrió tras una denuncia de funcionarios de la DGAC.",
        url: "https://www.adnradio.cl/2026/09/01/gobierno-pide-renuncia-seremi-transportes-arica/",
        date: "2026-09-01",
        source_label: "ADN Radio",
        source_tier: "provisional",
      },
    ], "2026-09-05T07:00:00.000Z");
    expect(result).toHaveLength(2);
    expect(result).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "mov-alonso-velasquez-2026-09-03",
        estado: "en_confirmacion",
        fecha: "2026-09-02",
        salio: { nombre: "Alonso Velásquez", fecha: "2026-09-02" },
      }),
      expect.objectContaining({
        id: "mov-patricio-lohr-2026-09-01",
        estado: "en_confirmacion",
        fecha: "2026-09-01",
      }),
    ]));
    expect(result.every((movement) => movement.documento_pendiente)).toBe(true);
    expect(result.find((movement) => movement.id === "mov-alonso-velasquez-2026-09-03").fuentes).toEqual(expect.arrayContaining([
      expect.objectContaining({ medio: "Ministerio de Vivienda y Urbanismo", nivel: "oficial", fecha: "2026-09-02" }),
      expect.objectContaining({ medio: "Radio Paulina", fecha: "2026-09-03" }),
      expect.objectContaining({ medio: "Pauta", fecha: "2026-09-03" }),
    ]));
    expect(result.find((movement) => movement.id === "mov-patricio-lohr-2026-09-01").fuentes).toEqual(expect.arrayContaining([
      expect.objectContaining({ medio: "ADN Radio", fecha: "2026-09-01" }),
      expect.objectContaining({ medio: "BioBioChile", fecha: "2026-09-01" }),
      expect.objectContaining({ medio: "Emol", fecha: "2026-09-02" }),
    ]));
  });

  it("reconcilia un anuncio ya publicado y agrega la fuente oficial sin duplicarlo", () => {
    const previous = [{
      id: "mov-alonso-velasquez-2026-09-03",
      cargo: "Secretario Regional Ministerial de Vivienda y Urbanismo de Tarapacá",
      region: "Región de Tarapacá",
      salio: { nombre: "Alonso Velásquez", fecha: "2026-09-03" },
      fecha: "2026-09-03",
      estado: "en_confirmacion",
      fuentes: [{
        nivel: "prensa",
        medio: "Radio Paulina",
        url: "https://radiopaulina.cl/2026/09/03/entrevero-irreconciliable-ex-seremi-de-vivienda-de-tarapaca-justifico-su-salida-por-un-desencuentro-con-el-ministro-poduje/",
        fecha: "2026-09-03",
      }],
    }];
    const result = materializeKnownSignals(previous, [{
      title: "Alonso Velásquez renuncia como seremi de Vivienda de Tarapacá",
      url: "https://radiopaulina.cl/2026/09/03/entrevero-irreconciliable-ex-seremi-de-vivienda-de-tarapaca-justifico-su-salida-por-un-desencuentro-con-el-ministro-poduje/",
      date: "2026-09-03",
      source_label: "Radio Paulina",
      source_tier: "provisional",
    }], "2026-09-05T13:00:00.000Z");
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      fecha: "2026-09-02",
      salio: { nombre: "Alonso Velásquez", fecha: "2026-09-02" },
      estado: "en_confirmacion",
    });
    expect(result[0].fuentes).toEqual(expect.arrayContaining([
      expect.objectContaining({ medio: "Ministerio de Vivienda y Urbanismo", nivel: "oficial" }),
      expect.objectContaining({ medio: "Radio Paulina" }),
    ]));
  });

  it("declara bloqueo cuando ninguna fuente oficial responde", async () => {
    const result = await collectMovementSources({
      sources: [
        { id: "a", label: "A", tier: "official", url: "https://a.test" },
        { id: "b", label: "B", tier: "official", url: "https://b.test" },
      ],
      retries: 0,
      fetchImpl: async () => new Response("blocked", { status: 403 }),
    });
    expect(result.allOfficialBlocked).toBe(true);
    expect(result.hasOfficialSource).toBe(false);
    expect(result.results.map((source) => source.status)).toEqual([403, 403]);
  });

  it("usa sólo variantes oficiales de gob.cl cuando la ruta de noticias está bloqueada", async () => {
    const requested = [];
    const canonicalUrl = "https://www.gob.cl/noticias/";
    const result = await collectMovementSources({
      sources: [{ id: "gob-cl", label: "Gob.cl", tier: "official", url: canonicalUrl }],
      retries: 0,
      fetchImpl: async (url) => {
        requested.push(url);
        if (url === canonicalUrl) return new Response("blocked", { status: 403 });
        return new Response(
          `<html><a href="/noticia">Gobierno anuncia nombramiento de autoridad</a>${" ".repeat(128)}</html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });
    expect(result.hasOfficialSource).toBe(true);
    expect(result.results[0]).toMatchObject({ ok: true, status: 200, resolved_url: "https://www.gob.cl/" });
    expect(requested).toEqual([canonicalUrl, "https://www.gob.cl/"]);
    expect(result.signals).toHaveLength(0);
  });

  it("actualiza metadata, preserva el baseline y genera checksum", () => {
    const existingPending = { signal_id: "signal-older", title: "Renuncia de autoridad", status: "en_confirmacion", role: "Seremi de Ejemplo" };
    const payload = buildMovementPayload({ ...baseline, signals: [existingPending] }, {
      now: "2026-08-28T07:00:00.000Z",
      sourceResults: [{ id: "ley-chile", tier: "official", ok: true, signals: [] }],
      signals: [{ signal_id: "signal-1", status: "en_confirmacion", role: "Seremi de Ejemplo", title: "Renuncia de otra autoridad" }],
    });
    expect(payload.movimientos).toHaveLength(2);
    expect(payload.last_success_at).toBe("2026-08-28T07:00:00.000Z");
    expect(payload.stats.signals_en_confirmacion).toBe(2);
    expect(payload.signals.map((signal) => signal.signal_id)).toEqual(["signal-older", "signal-1"]);
    expect(payload.conectores.t1_ley_chile.estado).toBe("Disponible");
    expect(payload.conectores.t1_ley_chile.http_status).toBeNull();
    expect(payload.checksum_sha256).toBe(sha256({ ...payload, checksum_sha256: undefined }));
    expect(() => validateMovementPayload({ ...payload, movimientos: Array(78).fill(payload.movimientos[0]) })).toThrow("MOVIMIENTOS_UNIVERSE_INCOMPLETE");
  });

  it("normaliza snapshots históricos sin modificar sus movimientos", () => {
    const legacy = { ...baseline, last_run: "2026-08-17T03:00:00-04:00" };
    const normalized = normalizeMovementPayload(legacy);
    expect(normalized.movimientos).toEqual(legacy.movimientos);
    expect(normalized.last_attempt_at).toBe(legacy.last_run);
    expect(normalized.last_success_at).toBe(legacy.last_run);
    expect(normalized.checksum_sha256).toBe(sha256({ ...normalized, checksum_sha256: undefined }));
  });

  it("renombra duplicados históricos de forma estable sin eliminar filas", () => {
    const legacy = {
      ...baseline,
      movimientos: [baseline.movimientos[0], { ...baseline.movimientos[1], id: baseline.movimientos[0].id }],
    };
    const normalized = normalizeMovementPayload(legacy);
    expect(normalized.movimientos).toHaveLength(2);
    expect(new Set(normalized.movimientos.map((movement) => movement.id)).size).toBe(2);
    expect(normalized.movimientos[1].id).toMatch(/^mov-1-[a-f0-9]{12}$/);
  });
});
