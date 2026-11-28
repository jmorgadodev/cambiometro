import * as datosViajes from "./ficha-viajes";
import * as datosAsesorias from "./ficha-asesorias";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import AuthorityAsesorias, { filtrarRegistrosAsesoria } from "../components/politico/AuthorityAsesorias";
import AuthorityViajes, { filtrarViajes } from "../components/politico/AuthorityViajes";
import {
  MATERIA_NO_ESPECIFICADA,
  asesoriasParaPolitico,
  proveedoresParaPolitico,
  resumenAsesorias,
} from "./ficha-asesorias";
import { SIN_ENLACE_DIRECTO, resumenViajes, viajesParaPolitico } from "./ficha-viajes";

const VIAJES = "Fidel Espinoza Sandoval";
const VIAJES_SIN_ENLACE = "Espinoza Sandoval, Fidel";
const FABIOLA = "Fabiola Campillai Rojas";
const SENADOR = "Francisco Huenchumilla Jaramillo";
const DIPUTADO = "Sergio Bobadilla Muñoz";

const viajesHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: VIAJES, registrosPublicados: datosViajes.viajesParaPolitico(VIAJES), fuentesPublicadas: datosViajes.fuentesViajes }));
const viajesSinEnlaceHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: VIAJES_SIN_ENLACE, registrosPublicados: datosViajes.viajesParaPolitico(VIAJES_SIN_ENLACE), fuentesPublicadas: datosViajes.fuentesViajes }));
const fabiolaHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: FABIOLA, registrosPublicados: datosViajes.viajesParaPolitico(FABIOLA), fuentesPublicadas: datosViajes.fuentesViajes }));
const sinMontosHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: SENADOR, registrosPublicados: datosViajes.viajesParaPolitico(SENADOR), fuentesPublicadas: datosViajes.fuentesViajes }));
const senadorHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: SENADOR, registrosPublicados: datosAsesorias.asesoriasParaPolitico(SENADOR), fuentesPublicadas: datosAsesorias.fuentesAsesorias }));
const diputadoHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: DIPUTADO, registrosPublicados: datosAsesorias.asesoriasParaPolitico(DIPUTADO), fuentesPublicadas: datosAsesorias.fuentesAsesorias }));
const todosLosPaneles = [viajesHtml, viajesSinEnlaceHtml, fabiolaHtml, sinMontosHtml, senadorHtml, diputadoHtml];

describe("paneles comprensibles de viajes y asesorías", () => {
  it("renderiza ambos paneles con nombres que tienen datos", () => {
    const viajes = viajesParaPolitico(VIAJES);
    const asesorias = asesoriasParaPolitico(SENADOR);
    expect(viajes.length).toBeGreaterThan(0);
    expect(asesorias.length).toBeGreaterThan(0);

    expect(viajesHtml).toContain("Viajes y misiones declaradas");
    expect(viajesHtml).toContain("Misiones internacionales");
    expect(viajesHtml).toContain("Viajes y pasajes nacionales");
    expect(viajesHtml).toContain("2026");
    expect(senadorHtml).toContain("Asesorías externas declaradas");
    expect(senadorHtml).toContain("Ximena del Carmen Sepulveda Varas");
    for (const html of [viajesHtml, senadorHtml, diputadoHtml]) {
      expect(html).toContain("<select");
    }
  });

  it("no repite Fuentes y alcance ni publica textos de bloqueo o enlaces internos de fuentes", () => {
    for (const html of todosLosPaneles) {
      expect(html).not.toContain("Fuentes y alcance");
      expect(html).not.toContain("fuente bloqueada");
      expect(html).not.toContain('href="/fuentes/');
      expect(html.match(/Fuente oficial:/g) ?? []).toHaveLength(1);
    }
  });

  it("muestra indicadores útiles con el total de viáticos y su contexto", () => {
    expect(viajesHtml).toContain("Misiones internacionales");
    expect(viajesHtml).toContain("Pasajes nacionales");
    expect(viajesHtml).toContain("Total de viáticos informados");
    expect(viajesHtml).toContain("Suma de viáticos informados para 31 misiones. No incluye el costo de los pasajes.");
    expect(viajesHtml).toContain("$43.949.341");

    expect(fabiolaHtml).toContain("Misiones internacionales");
    expect(fabiolaHtml).toContain("Pasajes nacionales");
    expect(fabiolaHtml).toContain("Total de viáticos informados");
    expect(fabiolaHtml).toContain("$4.815.485");
    expect(fabiolaHtml).toContain("Suma de viáticos informados para 2 misiones. No incluye el costo de los pasajes.");
    expect(fabiolaHtml).not.toContain("Viajes nacionales");
    expect(fabiolaHtml).not.toContain("$0");

    expect(sinMontosHtml).toContain("Pasajes nacionales");
    expect(sinMontosHtml).not.toContain("Total de viáticos informados");
    expect(sinMontosHtml).not.toContain("$0");
  });

  it("presenta un listado cronológico con destino protagonista y fechas chilenas", () => {
    expect(fabiolaHtml).toContain("Misiones internacionales");
    expect(fabiolaHtml).toContain("Viajes y pasajes nacionales");
    expect(fabiolaHtml).toMatch(/<h6[^>]*>México<\/h6>/);
    expect(fabiolaHtml).toMatch(/<h6[^>]*>Suiza<\/h6>/);
    expect(fabiolaHtml).toMatch(/<h6[^>]*>Santiago → Arica → Santiago<\/h6>/);
    expect(fabiolaHtml).toContain("10 al 15 de agosto de 2025 · 6 días calendario");
    expect(fabiolaHtml).toContain("28 de abril de 2024 al 1 de mayo de 2024 · 4 días calendario");
    expect(fabiolaHtml).toContain("$2.551.768 — Viáticos informados");
    expect(fabiolaHtml).toContain("$2.263.717 — Viáticos informados");
    expect(fabiolaHtml).toContain("Participación en la evaluación periódica de derechos humanos de Chile ante el Consejo de Derechos Humanos");
    expect(fabiolaHtml).toContain("Financiamiento: No informado por la fuente");
    expect(fabiolaHtml).not.toMatch(/<table|overflow-x/);

    const destino = fabiolaHtml.indexOf("<h6");
    const fecha = fabiolaHtml.indexOf("10 al 15 de agosto de 2025");
    expect(destino).toBeGreaterThanOrEqual(0);
    expect(fecha).toBeGreaterThan(destino);
  });

  it("guarda el detalle técnico en desplegables contraídos", () => {
    expect(fabiolaHtml).toContain("Ver texto original y procedencias");
    expect(fabiolaHtml).toContain("II FORO PARLAMENTARIO DE AMERICA LATINA Y EL CARIBE");
    expect(fabiolaHtml).toContain("SCL:ARI:SCL");
    expect(fabiolaHtml).toContain("<details");
    expect(fabiolaHtml).not.toContain("<details open");
    expect(fabiolaHtml).not.toContain("Procedencias y duplicados (el registro se cuenta una sola vez)");
    expect(fabiolaHtml).not.toContain("Trazabilidad:");
    for (const campo of ["motivoExplicado", "destinoNormalizado", "montoEstado", "naturalezaMonto", "duplicadoDe"]) {
      expect(fabiolaHtml).not.toContain(campo);
    }
  });

  it("ofrece una lectura editorial sin trazabilidad visible y con cálculo desplegable", () => {
    expect(fabiolaHtml).toContain("Lectura de El Cambiómetro");
    expect(fabiolaHtml).toContain("Los viáticos informados suman $4.815.485 para 2 misiones; no incluye pasajes.");
    expect(fabiolaHtml).toContain("Ver cómo se calculó");
    expect(fabiolaHtml).toContain("2.263.717 + 2.551.768 = 4.815.485");
    expect(fabiolaHtml).not.toContain("Trazabilidad:");
    expect(sinMontosHtml).toContain("Lectura de El Cambiómetro");
  });

  it("enlaza el registro específico y conserva la ausencia de enlace directo", () => {
    expect(viajesHtml).toContain('href="https://web-back.senado.cl/api/transparency/');
    expect(viajesHtml).toContain("Ver registro oficial ↗");
    expect(fabiolaHtml).toContain("https://web-back.senado.cl/api/transparency/foreign-missions");
    expect(fabiolaHtml.split("Ver registro oficial ↗")).toHaveLength(4);
    expect(viajesSinEnlaceHtml).toContain(SIN_ENLACE_DIRECTO);
    expect(viajesSinEnlaceHtml).not.toContain('href="/fuentes/');
  });

  it("filtra viajes por año y tipo en el navegador y adapta los indicadores al corte", () => {
    const registros = viajesParaPolitico(VIAJES);
    expect(filtrarViajes(registros, "todos", "todos")).toEqual(registros);
    const delAnio = filtrarViajes(registros, "2024", "todos");
    expect(delAnio.length).toBeGreaterThan(0);
    expect(delAnio.every((viaje) => String(viaje.periodo ?? viaje.fecha).startsWith("2024"))).toBe(true);
    const pasajes = filtrarViajes(registros, "todos", "pasaje_aereo");
    expect(pasajes.length).toBeGreaterThan(0);
    expect(pasajes.every((viaje) => viaje.grupoVisual === "pasaje_aereo")).toBe(true);
    const misiones2026 = filtrarViajes(registros, "2026", "mision_internacional");
    expect(misiones2026.length).toBeGreaterThan(0);
    expect(misiones2026.every((viaje) => viaje.grupoVisual === "mision_internacional"
      && String(viaje.periodo ?? viaje.fecha).startsWith("2026"))).toBe(true);
    expect(resumenViajes(pasajes).montosPorNaturaleza?.viatico?.total ?? null).toBeNull();

    expect(viajesHtml).toContain("Todos los años");
    expect(viajesHtml).toContain("Tipo de desplazamiento");
    expect(viajesHtml).toContain("Todos los tipos");
    expect(viajesHtml).toContain(">Misiones internacionales</option>");
    expect(viajesHtml).toContain(">Pasajes aéreos</option>");
    expect(viajesHtml).not.toContain(">Viajes nacionales</option>");
    expect(viajesHtml).toContain("Todos los financiamientos");
  });

  it("usa indicadores compactos sin llamar asesorías a documentos ni períodos", () => {
    for (const etiqueta of [
      "Profesionales y entidades identificadas", "Contratos registrados",
      "Formularios disponibles", "Informes disponibles", "Informes reservados",
    ]) {
      expect(senadorHtml).toContain(etiqueta);
    }
    expect(senadorHtml).not.toContain("Asesorías registradas");
    expect(senadorHtml).not.toContain("asesoría registrada");
    expect(senadorHtml).not.toMatch(/Total( de honorarios| general| publicado):/);

    const resumen = resumenAsesorias(asesoriasParaPolitico(SENADOR), null);
    expect(Object.values(resumen.montosPorTipo).every((monto) => monto === 0)).toBe(true);
    expect(senadorHtml).not.toContain("Honorarios publicados");
    expect(senadorHtml).not.toContain("Monto contractual publicado");
    expect(senadorHtml).not.toContain("Pagos mensuales publicados");

    expect(diputadoHtml).toContain("Pagos mensuales publicados");
    expect(diputadoHtml).toContain(MATERIA_NO_ESPECIFICADA);
  });

  it("muestra una ficha por profesional con contrato, actividades y documentos etiquetados", () => {
    const proveedores = proveedoresParaPolitico(SENADOR);
    expect(proveedores.length).toBeGreaterThan(1);
    const nombre = "Ximena del Carmen Sepulveda Varas";
    expect(senadorHtml.split(nombre)).toHaveLength(2);

    expect(senadorHtml).toContain("Persona natural");
    expect(senadorHtml).toContain("Senado de Chile");
    expect(senadorHtml).toContain("Contrato");
    expect(senadorHtml).toContain("Actividades por período");
    expect(senadorHtml).toContain("Monto contractual");
    expect(senadorHtml).toContain("Monto publicado: No publicado");
    expect(senadorHtml).toContain("Ver contrato");
    expect(senadorHtml).toContain("Ver formulario de actividades de noviembre de 2025");
    expect(senadorHtml).toContain("Reservado");
    expect(senadorHtml).toContain("Art. 21 N°1 Letra b)");
    expect(senadorHtml).toContain("Documento no disponible en el registro consultado");
    expect(senadorHtml).toContain('href="https://tramitacion.senado.cl/');
    expect(senadorHtml).not.toContain('href="/fuentes/');
  });

  it("filtra asesorías por año, mes y tipo de proveedor sin mezclar cámaras", () => {
    const registros = asesoriasParaPolitico(SENADOR);
    expect(filtrarRegistrosAsesoria(registros, "todos", "todos", "todos")).toEqual(registros);
    const delAnio = filtrarRegistrosAsesoria(registros, "2025", "todos", "todos");
    expect(delAnio.length).toBeGreaterThan(0);
    expect(delAnio.length).toBeLessThan(registros.length);
    expect(delAnio.every((registro) => registro.periodo?.startsWith("2025"))).toBe(true);
    const delMes = filtrarRegistrosAsesoria(registros, "todos", "01", "todos");
    expect(delMes.length).toBeGreaterThan(0);
    expect(delMes.every((registro) => registro.periodo?.slice(5, 7) === "01")).toBe(true);
    const naturales = filtrarRegistrosAsesoria(registros, "todos", "todos", "natural");
    expect(naturales.every((registro) => registro.tipoPersona === "natural")).toBe(true);
    expect(proveedoresParaPolitico(SENADOR, { registros: delAnio }).length)
      .toBeLessThan(proveedoresParaPolitico(SENADOR).length);

    for (const html of [senadorHtml, diputadoHtml]) {
      expect(html).toContain("Todos los años");
      expect(html).toContain("Todos los meses");
      expect(html).toContain("Todos los tipos de proveedor");
    }
    expect(asesoriasParaPolitico(SENADOR).every((registro) => registro.camara === "senado")).toBe(true);
    expect(asesoriasParaPolitico(DIPUTADO).every((registro) => registro.camara === "camara")).toBe(true);
    expect(senadorHtml).toContain("Portal de asesorías del Senado");
    expect(senadorHtml).not.toContain("Asesorías externas de la Cámara de Diputados ↗");
    expect(diputadoHtml).toContain("Asesorías externas de la Cámara de Diputados ↗");
    expect(diputadoHtml).not.toContain("Portal de asesorías del Senado");
  });
});
