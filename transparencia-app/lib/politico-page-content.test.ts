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

  it("muestra los nombres y cargos publicados del personal de apoyo con orden alfabetico", () => {
    const personalComp = readFileSync(resolve("components/PersonalApoyoMensual.tsx"), "utf8");
    expect(page).toContain("PersonalApoyoMensual");
    expect(personalComp).toContain("f.nombre");
    expect(personalComp).toContain("f.cargo");
    expect(personalComp).toContain("localeCompare");
  });



  it("conserva todos los detalles como contenido de servidor y ofrece enlaces a sus paneles", () => {
    const sections=authoritySections({hasElectionData:true,hasExternalAdvisories:true,hasProbidad:true,hasViajes:true});
    const content=Object.fromEntries(sections.map(s=>[s.id,createElement("div",{id:s.href.slice(1)},"Detalle de "+s.label)]));
    const html=renderToStaticMarkup(createElement(AuthorityProfile,{sections,content}));
    for(const section of sections){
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
    expect(page).toContain('id="seccion-gastos"');
    expect(page).toContain('id="seccion-asesores"');
    expect(page).toContain('id="seccion-votaciones"');
    expect(sectionNav).toContain("Gastos rendidos");
    expect(sectionNav).toContain("Personal y asesores");
    expect(css.includes(".navigation")).toBe(true);
  });

  it("integra datos oficiales de Cámara en la ficha y presenta asesorías en un módulo separado", () => {
    const chamberProfile = readFileSync(resolve("components/politico/CamaraOfficialProfileDetails.tsx"), "utf8");
    const chamberRecords = readFileSync(resolve("components/politico/CamaraTransparencyDetails.tsx"), "utf8");
    expect(page).not.toContain("Ficha oficial de la Cámara");
    expect(page).toContain("fichaCamara:");
    expect(page).toContain("CamaraTransparencyDetails");
    expect(page).toContain("externalAdvisoryAmountsByPeriod");
    expect(chamberProfile).toContain('label: "Comunas del distrito"');
    expect(chamberProfile).toContain('label: "Períodos parlamentarios publicados"');
    expect(chamberProfile).toContain("Partido publicado por Cámara");
    expect(chamberProfile).toContain("Contacto oficial");
    expect(chamberRecords).toContain("asesoriaexterna.aspx");
    expect(chamberRecords).toContain('id="asesorias-externas"');
    expect(chamberRecords).toContain("subtotal publicado");
  });

  it("no enlaza una sección electoral cuando la ficha no tiene votos publicados", () => {
    const withoutElection = renderToStaticMarkup(createElement(AuthoritySectionNav, { hasElectionData: false }));
    const withElection = renderToStaticMarkup(createElement(AuthoritySectionNav, { hasElectionData: true, hasExternalAdvisories: true }));

    expect(withoutElection).not.toContain('href="#seccion-electoral"');
    expect(withElection).toContain('href="#seccion-electoral"');
    expect(withoutElection).not.toContain('href="#asesorias-externas"');
    expect(withElection).toContain('href="#asesorias-externas"');
    expect(withoutElection).toContain('href="#seccion-gastos"');
  });

  it("incorpora los paneles de patrimonio y viajes con sus anclas y salvaguardas", () => {
    const probidadComp = readFileSync(resolve("components/politico/AuthorityProbidad.tsx"), "utf8");
    const viajesComp = readFileSync(resolve("components/politico/AuthorityViajes.tsx"), "utf8");

    expect(page).toContain("probidadParaPolitico");
    expect(page).toContain("viajesParaPolitico");
    expect(page).toContain("hasProbidad:");
    expect(page).toContain("hasViajes:");
    expect(page).toContain('id="seccion-probidad"');
    expect(page).toContain('id="seccion-viajes"');
    expect(page).toContain("<AuthorityProbidad");
    expect(page).toContain("<AuthorityViajes");
    // La tarjeta DIP se trasladó desde Antecedentes al panel de patrimonio.
    expect(page).not.toContain('id="declaracion-probidad"');

    expect(probidadComp).toContain('id="declaracion-probidad"');
    expect(probidadComp).toContain("Fecha de la declaración");
    expect(probidadComp).toContain("Neto derivado (cálculo propio)");
    expect(probidadComp).toContain("RESERVADO");
    expect(probidadComp).toContain("familiares");
    expect(probidadComp).toContain("No publicado por la fuente");
    expect(probidadComp).toContain("Buscar en el portal oficial de InfoProbidad");
    expect(probidadComp).toContain("no acredita que la persona carezca de declaración");

    expect(viajesComp).toContain('id="viajes-misiones"');
    expect(viajesComp).toContain('id="seccion-viajes-misiones"');
    expect(viajesComp).toContain("No publicado por la fuente");
    expect(viajesComp).toContain("no es el valor del pasaje");
    expect(viajesComp).toContain("montosCompletos === false");
  });

  it("muestra las anclas de los paneles nuevos sólo cuando hay datos que los sustenten", () => {
    const withData=authoritySections({hasElectionData:true,hasProbidad:true,hasViajes:true});
    const withoutData=authoritySections({hasElectionData:true});
    expect(withData.map(s=>s.id)).toContain("probidad");
    expect(withData.map(s=>s.id)).toContain("viajes");
    expect(withoutData.some(s=>s.id==="probidad"||s.id==="viajes")).toBe(false);

    const content=Object.fromEntries(withData.map(s=>[s.id,createElement("div",{id:s.href.slice(1)},"Contenido de "+s.label)]));
    const htmlWith=renderToStaticMarkup(createElement(AuthorityProfile,{sections:withData,content}));
    expect(htmlWith).toContain('href="#seccion-probidad"');
    expect(htmlWith).toContain('href="#seccion-viajes"');

    const htmlWithout=renderToStaticMarkup(createElement(AuthoritySectionNav,{hasElectionData:true}));
    expect(htmlWithout).not.toContain('href="#seccion-probidad"');
    expect(htmlWithout).not.toContain('href="#seccion-viajes"');
  });
});
