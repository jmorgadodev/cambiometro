import * as datosAsesorias from "./ficha-asesorias";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthorityAsesorias, { filtrarRegistrosAsesoria } from "../components/politico/AuthorityAsesorias";
import {
  asesoriasParaPolitico,
  proveedoresParaPolitico,
  resumenAsesorias,
} from "./ficha-asesorias";

const FABIOLA = "Fabiola Campillai Rojas";
const BOBADILLA = "Sergio Bobadilla Muñoz";

const registros = asesoriasParaPolitico(FABIOLA);
const proveedores = proveedoresParaPolitico(FABIOLA);
const resumen = resumenAsesorias(registros, null);
const fabiolaHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: FABIOLA, registrosPublicados: datosAsesorias.asesoriasParaPolitico(FABIOLA), fuentesPublicadas: datosAsesorias.fuentesAsesorias }));
const bobadillaHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: BOBADILLA, registrosPublicados: datosAsesorias.asesoriasParaPolitico(BOBADILLA), fuentesPublicadas: datosAsesorias.fuentesAsesorias }));
const ambosHtml = [fabiolaHtml, bobadillaHtml];

const NOTA_MONTOS = "Los registros actualmente consultados no contienen montos de honorarios verificables";

function valorIndicador(html: string, etiqueta: string): string | undefined {
  const coincidencia = new RegExp(`<span[^>]*>${etiqueta}</span><strong[^>]*>([^<]+)</strong>`).exec(html);
  return coincidencia?.[1];
}

describe("panel de asesorías externas con revelación progresiva", () => {
  it("presenta 6 proveedores y 7 contratos en Fabiola sin desplegar los detalles", () => {
    expect(registros).toHaveLength(7);
    expect(proveedores).toHaveLength(6);
    expect(resumen.contratosRegistrados).toBe(7);
    expect(fabiolaHtml).toContain("Asesorías externas declaradas");
    expect(fabiolaHtml).toContain("6 profesionales y entidades");
    for (const proveedor of proveedores) {
      expect(fabiolaHtml).toContain(proveedor.identificacion);
    }
    expect(fabiolaHtml.match(/Ver detalle/g) ?? []).toHaveLength(6);

    for (const html of ambosHtml) {
      expect(html).toMatch(/<details\b/);
      expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    }
    // Los enlaces documentales viven dentro del detalle contraído, no en la altura inicial.
    const antesDelPrimerDetalle = fabiolaHtml.split("</summary>")[0] ?? "";
    expect(antesDelPrimerDetalle).not.toContain("https://tramitacion.senado.cl/");
    expect(antesDelPrimerDetalle).not.toContain("Ver contrato");
    expect(fabiolaHtml).toContain("Período: 1 al 31 de enero de 2026");
  });

  it("muestra indicadores reales y omite tarjetas vacías", () => {
    expect(valorIndicador(fabiolaHtml, "Proveedores únicos · Profesionales y entidades identificadas")).toBe("6");
    expect(valorIndicador(fabiolaHtml, "Contratos registrados")).toBe("7");
    expect(valorIndicador(fabiolaHtml, "Formularios disponibles")).toBe("2");
    expect(valorIndicador(fabiolaHtml, "Informes disponibles")).toBe("2");
    expect(fabiolaHtml).not.toContain("Informes reservados");
    expect(fabiolaHtml).not.toContain("Monto contractual publicado");
    expect(fabiolaHtml).not.toContain("Honorarios publicados");
    expect(fabiolaHtml).not.toContain("Pagos mensuales publicados");

    expect(bobadillaHtml).toContain("Pagos mensuales publicados");
    expect(bobadillaHtml).toContain("$4.397.823");
    expect(bobadillaHtml).not.toContain(NOTA_MONTOS);
  });

  it("resume la ausencia de montos una sola vez, sin repetirla por proveedor", () => {
    expect(fabiolaHtml.split(NOTA_MONTOS)).toHaveLength(2);
    expect(fabiolaHtml.match(/Monto publicado: No publicado/g) ?? []).toHaveLength(1);
    expect(fabiolaHtml).not.toContain("Monto no publicado");
    for (const proveedor of proveedores) {
      expect(proveedor.contratos.every((contrato) => contrato.montoContractual === null)).toBe(true);
    }
  });

  it("agrupa los documentos por contrato o período con etiquetas comprensibles", () => {
    expect(fabiolaHtml).toContain("Enero de 2026");
    expect(fabiolaHtml).toContain("Ver contrato");
    expect(fabiolaHtml).toContain("Ver formulario de actividades");
    expect(fabiolaHtml).toContain("Ver informe de asesoría");
    expect(fabiolaHtml).toContain("Sin enlace directo");

    const inicioDelPeriodo = fabiolaHtml.indexOf("Período: 1 al 31 de enero de 2026");
    expect(fabiolaHtml.indexOf("https://tramitacion.senado.cl/", inicioDelPeriodo)).toBeGreaterThan(inicioDelPeriodo);

    const urls = [...new Set(proveedores.flatMap((proveedor) => proveedor.documentos
      .map((documento) => documento.url)
      .filter((url): url is string => typeof url === "string")))];
    expect(urls.length).toBeGreaterThan(5);
    for (const url of urls) {
      expect(fabiolaHtml.split(url.replace(/&/g, "&amp;"))).toHaveLength(2);
    }
  });

  it("incorpora la lectura editorial con metodología plegada", () => {
    for (const html of ambosHtml) {
      expect(html).toContain("Lectura de El Cambiómetro");
      expect(html).toContain("Ver cómo se calculó");
      expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    }
    expect(fabiolaHtml).toContain("6 proveedores");
    expect(fabiolaHtml).toContain("14 registros de prestación");
    expect(fabiolaHtml).toContain("Proveedores identificados");
    expect(fabiolaHtml).toContain("Registros de prestación");
    expect(fabiolaHtml).toContain("Documentos con enlace público");
    expect(fabiolaHtml).toContain("No hay importes informados en los registros consultados");
  });

  it("no publica enlaces de fuentes internas ni estados generales repetidos", () => {
    for (const html of ambosHtml) {
      expect(html).not.toContain("/fuentes/");
      expect(html).not.toContain("Estado: Público");
      expect(html.match(/Documento no disponible en el registro consultado/g) ?? []).toHaveLength(1);
      expect(html.match(/Materia no especificada en el registro publicado/g) ?? []).toHaveLength(1);
      expect(html.match(/Fuente oficial:/g) ?? []).toHaveLength(1);
      expect(html).not.toContain("Contenido no disponible para su revisión en cada");
    }
    expect(fabiolaHtml).toContain("Informe reservado");
    expect(fabiolaHtml).toContain("Documento no publicado");
    expect(fabiolaHtml).toContain("Acceso no verificado");
    // El tipo de persona aparece en el detalle, nunca en las filas compactas ni en cada contrato.
    const resumenes = fabiolaHtml.match(/<summary[^>]*>[\s\S]*?<\/summary>/g) ?? [];
    for (const resumen of resumenes.slice(0, proveedores.length)) {
      expect(resumen).not.toContain("Persona natural");
    }
    expect(fabiolaHtml.match(/Persona natural/g) ?? []).toHaveLength(proveedores.length + 1);
    for (const etiqueta of ["Servicios no especificados", "Actividad no detallada en el registro publicado"]) {
      expect(fabiolaHtml).not.toContain(etiqueta);
    }
  });

  it("filtra por año, mes y tipo de proveedor sin mezclar cámaras", () => {
    expect(filtrarRegistrosAsesoria(registros, "todos", "todos", "todos")).toEqual(registros);
    const delAnio = filtrarRegistrosAsesoria(registros, "2025", "todos", "todos");
    expect(delAnio.length).toBeGreaterThan(0);
    expect(delAnio.length).toBeLessThan(registros.length);
    expect(delAnio.every((registro) => registro.periodo?.startsWith("2025"))).toBe(true);
    const delMes = filtrarRegistrosAsesoria(registros, "todos", "01", "todos");
    expect(delMes.length).toBeGreaterThan(0);
    expect(delMes.every((registro) => registro.periodo?.slice(5, 7) === "01")).toBe(true);
    const naturales = filtrarRegistrosAsesoria(registros, "todos", "todos", "natural");
    expect(naturales).toEqual(registros);
    expect(filtrarRegistrosAsesoria(registros, "todos", "todos", "juridica")).toEqual([]);
    expect(proveedoresParaPolitico(FABIOLA, { registros: delAnio }).length).toBeLessThan(proveedores.length);
    expect(asesoriasParaPolitico(FABIOLA).every((registro) => registro.camara === "senado")).toBe(true);

    for (const html of ambosHtml) {
      expect(html).toContain("Todos los años");
      expect(html).toContain("Todos los meses");
      expect(html).toContain("Todos los tipos de proveedor");
    }
    expect(fabiolaHtml).toContain(">2026</option>");
    expect(bobadillaHtml).toContain(">Persona jurídica</option>");
  });
});
