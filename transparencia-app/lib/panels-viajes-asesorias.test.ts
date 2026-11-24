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
import { SIN_ENLACE_DIRECTO, viajesParaPolitico } from "./ficha-viajes";

const VIAJES = "Fidel Espinoza Sandoval";
const VIAJES_SIN_ENLACE = "Espinoza Sandoval, Fidel";
const SENADOR = "Francisco Huenchumilla Jaramillo";
const DIPUTADO = "Sergio Bobadilla Muñoz";

const viajesHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: VIAJES }));
const viajesSinEnlaceHtml = renderToStaticMarkup(createElement(AuthorityViajes, { nombreCompleto: VIAJES_SIN_ENLACE }));
const senadorHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: SENADOR }));
const diputadoHtml = renderToStaticMarkup(createElement(AuthorityAsesorias, { nombreCompleto: DIPUTADO }));
const todosLosPaneles = [viajesHtml, viajesSinEnlaceHtml, senadorHtml, diputadoHtml];

describe("paneles comprensibles de viajes y asesorías", () => {
  it("renderiza ambos paneles con nombres que tienen datos", () => {
    const viajes = viajesParaPolitico(VIAJES);
    const asesorias = asesoriasParaPolitico(SENADOR);
    expect(viajes.length).toBeGreaterThan(0);
    expect(asesorias.length).toBeGreaterThan(0);

    expect(viajesHtml).toContain("Viajes y misiones declaradas");
    expect(viajesHtml).toContain("Misiones internacionales");
    expect(viajesHtml).toContain("Pasajes aéreos");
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

  it("lista viajes por grupo y año con indicadores no comparables y sin total único", () => {
    for (const etiqueta of [
      "Misiones internacionales", "Viajes nacionales", "Viáticos informados",
      "Pasajes informados", "Registros sin monto",
    ]) {
      expect(viajesHtml).toContain(etiqueta);
    }
    expect(viajesHtml).toContain("no es el valor del pasaje");
    expect(viajesHtml).toContain("Viático");
    expect(viajesHtml).toContain("Valor del pasaje");
    expect(viajesHtml).toContain("No disponible en la fuente");
    expect(viajesHtml).toContain("Procedencias");
    expect(viajesHtml).toContain("una sola vez");
    expect(viajesHtml).not.toMatch(/Total( de gastos| informado| general):/);
    expect(viajesHtml).not.toContain("totalPublicado");
    expect(viajesHtml).not.toContain("montosCompletos");
    expect(viajesHtml).not.toMatch(/<table|overflow-x/);
  });

  it("enlaza el registro específico y conserva la ausencia de enlace directo", () => {
    expect(viajesHtml).toContain('href="https://web-back.senado.cl/api/transparency/');
    expect(viajesHtml).toContain("Ver registro oficial");
    expect(viajesSinEnlaceHtml).toContain(SIN_ENLACE_DIRECTO);
    expect(viajesSinEnlaceHtml).not.toContain('href="/fuentes/');
  });

  it("filtra viajes por año y tipo de desplazamiento en el navegador", () => {
    const registros = viajesParaPolitico(VIAJES);
    expect(filtrarViajes(registros, "todos", "todos")).toEqual(registros);
    const delAnio = filtrarViajes(registros, "2024", "todos");
    expect(delAnio.length).toBeGreaterThan(0);
    expect(delAnio.every((viaje) => String(viaje.periodo ?? viaje.fecha).startsWith("2024"))).toBe(true);
    const pasajes = filtrarViajes(registros, "todos", "pasaje_aereo");
    expect(pasajes.length).toBeGreaterThan(0);
    expect(pasajes.every((viaje) => viaje.grupoVisual === "pasaje_aereo")).toBe(true);
    const misiones2026 = filtrarViajes(registros, "2026", "mision_internacional");
    expect(misiones2026.every((viaje) => viaje.grupoVisual === "mision_internacional"
      && String(viaje.periodo ?? viaje.fecha).startsWith("2026"))).toBe(true);
    expect(viajesHtml).toContain("Todos los años");
    expect(viajesHtml).toContain("Tipo de desplazamiento");
    expect(viajesHtml).toContain("Todos los tipos");
    for (const etiqueta of [
      "Misiones internacionales", "Viajes nacionales", "Pasajes aéreos",
      "Viáticos", "Registros de lobby", "Otros desplazamientos",
    ]) {
      expect(viajesHtml).toContain(`>${etiqueta}</option>`);
    }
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
