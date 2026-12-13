import { describe, expect, it } from "vitest";
import { assertHtmlIsUsable } from "../scripts/detail-html-guard.mjs";

describe("universo de fichas activas y aplazadas", () => {
  it("exige identidad y HTML utilizable en cada ficha parlamentaria", () => {
    expect(() => assertHtmlIsUsable("<h1>Carlos Bianchi</h1>", "Carlos Bianchi", "politico/carlos-bianchi")).not.toThrow();
    expect(() => assertHtmlIsUsable("<h1>Otra persona</h1>", "Carlos Bianchi", "politico/carlos-bianchi")).toThrow("DETAIL_NAME_MISSING");
    expect(() => assertHtmlIsUsable("Carlos Bianchi", "Carlos Bianchi", "politico/carlos-bianchi")).toThrow("DETAIL_H1_MISSING");
  });
  it("acepta la ficha municipal habilitada sin aviso ni noindex", () => {
    const html = '<h1>Municipalidad de <!-- -->O&#x27;Higgins</h1><p>Presupuesto y personal municipal</p>';
    const check = (value: string) => assertHtmlIsUsable(value, "Municipalidad de O'Higgins", "municipalidades/ohiggins");
    expect(() => check(html)).not.toThrow();
    expect(() => check(html.replace("O&#x27;Higgins", "Otra comuna"))).toThrow("DETAIL_NAME_MISSING");
  });
  it("conserva aviso y noindex en rutas que siguen en construcción", () => {
    const notice = '<section aria-label="Aviso de apartado en desarrollo" role="note"><strong>Personas<!-- --> está en construcción</strong></section>';
    const html = '<meta name="robots" content="noindex, follow">' + notice + '<h1>Persona de Prueba</h1>';
    const check = (value: string) => assertHtmlIsUsable(value, "Persona de Prueba", "personas/persona-prueba");
    expect(() => check(html)).not.toThrow();
    expect(() => check(html.replace("noindex", "index"))).toThrow("DETAIL_CONSTRUCTION_INDEXABLE");
    expect(() => check(html.replace(notice, ''))).toThrow("DETAIL_CONSTRUCTION_NOTICE_MISSING");
  });
  it("no admite errores de aplicación como pantalla de construcción", () => {
    expect(() => assertHtmlIsUsable("<h1>Application error</h1>", "", "municipalidades/maipu")).toThrow("DETAIL_HTML_INVALID");
  });
});
