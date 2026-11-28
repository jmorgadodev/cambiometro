import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalSourceId } from "./data-platform-d1";

const read = (path: string) => readFileSync(resolve(import.meta.dirname, "..", path), "utf8");
const fileExists = (path: string) => existsSync(resolve(import.meta.dirname, "..", path));

describe("portada editorial conectada a datos públicos", () => {
  const home = read("app/page.tsx");
  const searchCard = read("components/home/SearchBar.tsx");
  const search = read("components/HomeInlineSearch.tsx");
  const movements = read("components/home/MovementsTimeline.tsx");
  const votes = read("components/home/FeaturedVotes.tsx");
  const hero = read("components/home/Hero.tsx");
  const homeVotes = read("components/home/HomeFeaturedVotes.tsx");
  const sources = read("components/home/SourcesCatalog.tsx");
  const territory = read("components/home/TerritorialBlock.tsx");
  const globalStyles = read("app/globals.css");
  const homeStyles = read("app/home-editorial.css");

  it("mantiene el diseño separado del contrato de datos y sin ejemplos codificados", () => {
    expect(home).toContain("buildEditorialMovements(MOVIMIENTOS, MOVIMIENTOS_PIPELINE_METADATA.signals)");
    expect(home).toContain("buildLatestSenateVotes(annualVotes, 3)");
    expect(home).toContain("buildEditorialChapters(operationalSources)");
    expect(movements).not.toContain("const LEAD_MOVEMENT");
    expect(votes).not.toContain("DEFAULT_VOTES");
    expect(sources).not.toContain("PILLAR_CHAPTERS");
    expect(searchCard).not.toContain("SEARCH_INDEX");
  });

  it("reutiliza el buscador real y conserva rutas públicas", () => {
    expect(searchCard).toContain("<HomeInlineSearch staffIndex={staffIndex} />");
    expect(searchCard).toContain("loadParliamentaryStaffSearch()");
    expect(search).toContain("publicApiUrl(`/api/v1/search?q=${encodeURIComponent(normalizedQuery)}`)");
    expect(search).toContain("searchStaticRemunerations(normalizedQuery, controller.signal)");
    expect(search).toContain("Promise.allSettled([workerRequest, remunerationRequest])");
    expect(search).toContain("isLoading && results.length === 0");
    expect(search).toContain("interleaveDistinctSearchResults(workerResults, remunerationResults)");
    expect(search).toContain('action="/buscar"');
    expect(search).toContain("router.push(fullSearchTarget.href)");
    expect(searchCard).toContain('href: "/politico"');
    expect(searchCard).toContain('href: "/movimientos"');
    expect(searchCard).not.toContain('href: "/municipalidades"');
  });

  it("muestra cifras y estados del release, no números de la maqueta", () => {
    expect(home).toContain("qualitySummary.totalRegistrosCanonicos");
    expect(home).toContain("parlamentarios: POLITICOS_SEED.length");
    expect(home).not.toContain("registros: qualitySummary.totalRegistrosCanonicos");
    expect(home).not.toContain("GLOBAL_KPIS.registros_canonicos");
    expect(home).toContain("GLOBAL_KPIS.votaciones");
    expect(home).toContain("MOVIMIENTOS_HOME_SUMMARY.renuncias");
    expect(home).toContain("MOVIMIENTOS_PIPELINE_METADATA.last_success_at");
    expect(sources).not.toContain("SHA-256 verificado");
  });

  it("no promete cobertura municipal o central superior al catálogo real", () => {
    expect(territory).toContain("<strong>346 comunas</strong>");
    expect(territory).toContain("<strong>16 gobiernos regionales</strong>");
    expect(territory).toContain("Los indicadores disponibles dependen del período y alcance de cada fuente integrada.");
    expect(territory).toContain("Comunas catalogadas");
    expect(territory).not.toContain(">Municipios<");
    expect(territory).not.toContain("todos los servicios de la administración pública central");
  });

  it("actualiza los días desde anuncios publicados y detecta cambios efectivos", () => {
    expect(home).toContain("ultimoCambioEfectivo={MOVIMIENTOS_HOME_SUMMARY.ultimoCambioEfectivo}");
    expect(movements).toContain("latestPublishedMovementDate(fechaCambioEfectivoActualizada, ultimaSenal)");
    expect(movements).toContain("daysSinceCalendarDate(latestPublishedDate)");
    expect(movements).toContain("window.setInterval(actualizarDiasSinCambios, 60_000)");
    expect(movements).toContain('fetch(publicApiUrl("/api/v1/records?source=movimientos&limit=1"), { cache: "no-store" })');
    expect(movements).toContain('payload.meta?.sourceBackend !== "r2" || payload.meta.sourceStatus !== "complete"');
    expect(movements).toContain("latestEffectiveMovementDate(payload.data)");
    expect(movements).toContain("window.setInterval(() => { void revisarUltimoCambioPublicado(); }, 10 * 60_000)");
  });

  it("muestra fechas legibles y alimenta las fichas recientes desde el release R2", () => {
    expect(movements).toContain("ÚLTIMA SEÑAL PUBLICADA");
    expect(movements).toContain("CAMBIO EFECTIVO");
    expect(movements).toContain("Última revisión publicada");
    expect(movements).toContain("animate-line-draw");
    expect(movements).not.toContain("grid grid-cols-1 sm:grid-cols-2 gap-3");
    expect(home).toContain("ultimaSenal={latestMovementSignalDate(MOVIMIENTOS_PIPELINE_METADATA.signals)}");
    expect(movements).toContain("dateTime=");
    expect(movements).toContain("fechaCambioEfectivoActualizada");
    expect(homeVotes).toContain("source=votaciones_senado&kind=vote&limit=50");
    expect(homeVotes).toContain("buildLatestSenateVotes(payload.data as Parameters<typeof buildLatestSenateVotes>[0], 3)");
    expect(homeVotes).toContain("composeHomeLatestSenateVotes(latestSenateVotes)");
    expect(homeVotes).toContain('sourceBackend !== "r2-lake"');
    expect(home).toContain("<HomeFeaturedVotes");
  });

  it("rota las fotografías del hero automáticamente y respeta movimiento reducido", () => {
    expect(hero).toContain("setInterval");
    expect(hero).toContain("prefers-reduced-motion: reduce");
    expect(hero).toContain("clearInterval");
  });

  it("sirve imágenes responsive AVIF/WebP y prioriza sólo la foto visible del hero", () => {
    expect(hero).toContain("<picture>");
    expect(hero).toContain('type="image/avif"');
    expect(hero).toContain('type="image/webp"');
    expect(hero).toContain("srcSet");
    expect(hero).toContain('const HERO_IMAGE_SIZES = "(max-width: 1023px) calc(100vw - 2rem), (max-width: 1312px) 50vw, 640px"');
    expect(hero).toContain("sizes={HERO_IMAGE_SIZES}");
    expect(hero).toContain('loading={idx === currentSlide ? "eager" : "lazy"}');
    expect(hero).toContain('fetchPriority={idx === currentSlide ? "high" : "low"}');
    expect(hero).toContain('decoding="async"');

    const responsiveAssets = [
      "congreso-480.avif", "congreso-960.avif", "congreso-1376.avif",
      "congreso-480.webp", "congreso-960.webp", "congreso-1376.webp",
      "lamoneda-384.avif", "lamoneda-512.avif", "lamoneda-384.webp", "lamoneda-512.webp",
      "cordillera-480.avif", "cordillera-960.avif", "cordillera-1376.avif",
      "cordillera-480.webp", "cordillera-960.webp", "cordillera-1376.webp",
    ].map((name) => `public/assets/${name}`);

    expect(responsiveAssets.every(fileExists)).toBe(true);
    expect(statSync(resolve(import.meta.dirname, "..", "public/assets/congreso-480.avif")).size).toBeLessThan(50_000);
  });

  it("conserva la identidad de los datasets parlamentarios", () => {
    expect(canonicalSourceId("votaciones_senado")).toBe("senado");
    expect(canonicalSourceId("gastos_camara")).toBe("camara");
  });

  it("aplica la maqueta sólo a la portada y evita textos internos", () => {
    expect(globalStyles).toContain("*:not(.home-desk, .home-desk *)");
    expect(homeStyles).toContain("body:has(.home-desk) .site-footer");
    expect(homeStyles).toContain("padding-bottom: 0;");
    expect(sources).not.toContain("Pipelines</span>");
    expect(sources).not.toContain("Intermediarios</span>");
  });
});
