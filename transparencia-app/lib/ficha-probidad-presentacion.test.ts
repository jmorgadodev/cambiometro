import { describe, expect, it } from "vitest";
import { camposPrincipalesBien, formatearMontoProbidad } from "./ficha-probidad-presentacion";
import type { ItemDeclarado, MontoDeclarado } from "./ficha-probidad";

const campo = <T>(valor: T) => ({ valor, estado: null });
const monto = (valor: number | null, moneda: string | null = "CLP"): MontoDeclarado => ({
  valor, estado: valor === null ? "no_publicado" : null,
  tipoMonto: "valor_declarado", moneda: { valor: moneda, estado: null },
});
const bien = (extra: object): ItemDeclarado => ({ clave: "1", titular: "declarante", categoria: "ejemplo", ...extra });

describe("presentación de bienes declarados", () => {
  it("identifica la sociedad y su valor, en vez de exigir un avalúo fiscal", () => {
    const valor = monto(12500, "USD");
    const presentacion = camposPrincipalesBien(bien({ razonSocial: campo("Sociedad ejemplo"), valor }));
    expect(presentacion.nombre).toEqual(["Sociedad ejemplo"]);
    expect(presentacion.monto).toEqual(valor);
    expect(formatearMontoProbidad(valor)).toBe("12.500 USD");
  });
  it("conserva UF, EUR y montos cero explícitos sin convertir unidades", () => {
    expect(formatearMontoProbidad(monto(125.75, "UF"))).toBe("125,75 UF");
    expect(formatearMontoProbidad(monto(500, "EUR"))).toBe("500 EUR");
    expect(formatearMontoProbidad(monto(0))).toBe("$0");
    expect(formatearMontoProbidad(monto(null))).toBeNull();
    expect(formatearMontoProbidad({ ...monto(100), estado: "reservado" })).toBeNull();
  });
  it("identifica marca y modelo y conserva el avalúo original", () => {
    const avaluoFiscal = { ...monto(12000000), tipoMonto: "avaluo_fiscal" as const };
    const presentacion = camposPrincipalesBien(bien({ tipo: campo("Automóvil"), marca: campo("Marca"), modelo: campo("Modelo"), avaluoFiscal }));
    expect(presentacion.nombre).toEqual(["Automóvil", "Marca", "Modelo"]);
    expect(presentacion.monto).toEqual(avaluoFiscal);
  });
  it("no expone valores reservados ni inventa identificación o montos ausentes", () => {
    expect(camposPrincipalesBien(bien({}))).toEqual({ nombre: [], monto: null });
    expect(camposPrincipalesBien(bien({ nombre: { valor: "oculto", estado: "reservado" } })).nombre).toEqual([]);
  });
});
