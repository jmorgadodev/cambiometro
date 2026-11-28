import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthoritySectionNav from "../components/politico/AuthoritySectionNav";
import AuthorityProfile from "../components/politico/AuthorityProfile";
import { authoritySections } from "./authority-profile";

describe("contenido verificable de la ficha política", () => {
  const page = readFileSync(resolve("app/politico/[id]/page.tsx"), "utf8");
  const css = readFileSync(resolve("components/politico/AuthorityProfile.module.css"), "utf8");
  const all = authoritySections();
  const resumen = page.slice(page.indexOf("resumen: ("), page.indexOf("gastos: ("));

  it("muestra los nombres y cargos publicados del personal de apoyo con orden alfabetico", () => {
    const personalComp = readFileSync(resolve("components/PersonalApoyoMensual.tsx"), "utf8");
    expect(page).toContain("PersonalApoyoMensual");
    expect(personalComp).toContain("f.nombre");
    expect(personalComp).toContain("f.cargo");
    expect(personalComp).toContain("localeCompare");
  });

  it("conserva todos los detalles como contenido de servidor y ofrece enlaces a sus paneles", () => {
    const content=Object.fromEntries(all.map(s=>[s.id,createElement("div",{id:s.href.slice(1)},"Detalle de "+s.label)]));
    const html=renderToStaticMarkup(createElement(AuthorityProfile,{sections:all,content}));
    for(const section of all){
      expect(html.includes(`href="${section.href}"`)).toBe(true);
      expect(html.includes("Detalle de "+section.label)).toBe(true);
    }
    expect(html.includes('aria-label="Apartado de la ficha"')).toBe(true);
    expect(css.includes('@media (max-width:850px)')).toBe(true);
  });

  it("aplica el expediente editorial y mantiene accesos directos a sus secciones", () => {
    const sectionNav = readFileSync(resolve("lib/authority-profile.ts"), "utf8");

    expect(page.includes("AuthorityProfile")).toBe(true);
    expect(page).toContain('className="politico-editorial-profile"');
    expect(page).toContain("AuthorityProfileSummary");
    expect(page).toContain('id="seccion-gastos"');
    expect(page).toContain('id="seccion-asesores"');
    expect(page).toContain('id="seccion-votaciones"');
    expect(sectionNav).toContain("Gastos rendidos");
    expect(sectionNav).toContain("Personal de apoyo");
    expect(sectionNav).not.toContain("Personal y asesores");
    expect(css.includes(".navigation")).toBe(true);
  });

  it("integra datos oficiales de Cámara sin duplicar el módulo de asesorías en la página", () => {
    const chamberProfile = readFileSync(resolve("components/politico/CamaraOfficialProfileDetails.tsx"), "utf8");
    expect(page).not.toContain("Ficha oficial de la Cámara");
    expect(page).toContain("fichaCamara:");
    expect(page).toContain("externalAdvisoryAmountsByPeriod");
    expect(page).not.toContain("CamaraTransparencyDetails");
    expect(chamberProfile).toContain('label: "Comunas del distrito"');
    expect(chamberProfile).toContain('label: "Períodos parlamentarios publicados"');
    expect(chamberProfile).toContain("Partido publicado por Cámara");
    expect(chamberProfile).toContain("Contacto oficial");
  });

  it("muestra siempre ocho apartados y ningún enlace a secciones eliminadas", () => {
    const navHtml = renderToStaticMarkup(createElement(AuthoritySectionNav, {}));
    for (const section of all) expect(navHtml).toContain(`href="${section.href}"`);
    expect(navHtml).not.toContain('href="#seccion-electoral"');
    expect(navHtml).not.toContain('href="#dieta-parlamentaria"');
    expect(navHtml).not.toContain('href="#seccion-trayectoria"');
    expect(navHtml).not.toContain("Militancia");
    expect(renderToStaticMarkup(createElement(AuthoritySectionNav, { hasElectionData: false }))).toBe(navHtml);
  });

  it("integra dieta, resultado electoral y afiliación como tarjetas compactas del resumen", () => {
    expect(resumen).toContain("Afiliación política registrada");
    expect(resumen).toContain("pol.militancias");
    expect(resumen).toContain("Fuente: nómina parlamentaria oficial");
    expect(resumen).toContain('id="dieta-parlamentaria"');
    expect(resumen).toContain("FUENTE_REMUNERACIONES.url");
    expect(resumen).toContain("formatPublishedMonth(remuneracion.mes)");
    expect(resumen).toContain('id="seccion-electoral"');
    expect(resumen).toContain("Fuente: SERVEL");
    expect(resumen).toContain("2025");
    expect(resumen).not.toContain("gastosTotales");
    expect(page).not.toContain("Militancias y Períodos");
  });

  it("elimina el timeline y el bloque de trayectoria de la ficha", () => {
    expect(page).not.toContain("PoliticoTimeline");
    expect(page).not.toContain("getTimelineParaPolitico");
    expect(page).not.toContain("#seccion-trayectoria");
    expect(page).not.toContain('id="seccion-trayectoria"');
    expect(page).not.toContain("antecedentes:");
    expect(page).not.toContain("eleccion:");
    expect(page).not.toContain("dieta:");
  });

  it("el servidor entrega sólo los registros de la ficha y conserva las anclas", () => {
    expect(page).toContain('import AuthorityProbidad from "@/components/politico/AuthorityProbidad";');
    expect(page).toContain('import AuthorityViajes from "@/components/politico/AuthorityViajes";');
    expect(page).toContain('import AuthorityAsesorias from "@/components/politico/AuthorityAsesorias";');
    expect(page).toContain('id="seccion-probidad"');
    expect(page).toContain('id="seccion-viajes"');
    expect(page).toContain('id="asesorias-externas"');
    expect(page).toContain("<AuthorityProbidad nombreCompleto={pol.nombre_completo} declaraciones={declaracionesParaPolitico(pol.nombre_completo)} />");
    expect(page).toContain("<AuthorityViajes nombreCompleto={pol.nombre_completo} registrosPublicados={viajesParaPolitico(pol.nombre_completo)} fuentesPublicadas={fuentesViajes} />");
    expect(page).toContain("<AuthorityAsesorias nombreCompleto={pol.nombre_completo} registrosPublicados={asesoriasParaPolitico(pol.nombre_completo)} fuentesPublicadas={fuentesAsesorias} />");
    expect(page).not.toContain("registro={probidad}");
    expect(page).not.toContain("registros={viajes}");
    expect(page).not.toContain("urlPortalOficial");
    expect(page).not.toContain("probidadParaPolitico");
    expect(page).toContain("viajesParaPolitico(pol.nombre_completo)");
  });

  it("mantiene los anclas de patrimonio, viajes y asesorías con o sin datos previos", () => {
    const content=Object.fromEntries(all.map(s=>[s.id,createElement("div",{id:s.href.slice(1)},"Contenido de "+s.label)]));
    const html=renderToStaticMarkup(createElement(AuthorityProfile,{sections:all,content}));
    expect(html).toContain('href="#seccion-probidad"');
    expect(html).toContain('href="#seccion-viajes"');
    expect(html).toContain('href="#asesorias-externas"');
    expect(all.some(s=>s.id==="probidad")).toBe(true);
    expect(all.some(s=>s.id==="viajes")).toBe(true);
    expect(all.some(s=>s.id==="asesorias")).toBe(true);
  });

  it("deja la carga de datos de los paneles a sus propios componentes", () => {
    const probidadComp = readFileSync(resolve("components/politico/AuthorityProbidad.tsx"), "utf8");
    const viajesComp = readFileSync(resolve("components/politico/AuthorityViajes.tsx"), "utf8");
    expect(probidadComp).toContain("nombreCompleto");
    expect(viajesComp).toContain("nombreCompleto");
  });
});
