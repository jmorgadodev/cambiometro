import { describe, expect, it } from "vitest";
import { buildStaffSearchIndex, searchParliamentaryStaff, type StaffSearchRecord } from "./parliamentary-staff-search";
import { interleaveDistinctSearchResults, resolveSearchResultUrl } from "./home-search-routing";

const members = [
  { id: "dip-070", name: "Ana María Gazmuri Vieira", slug: "ana-maria-gazmuri-vieira", chamber: "camara" as const },
  { id: "dip-116", name: "Otro Diputado", slug: "otro-diputado", chamber: "camara" as const },
  { id: "sen-001", name: "Enrique Lee Flores", slug: "enrique-lee-flores", chamber: "senado" as const },
];
const rows: StaffSearchRecord[] = [
  { name: "ABARCA CASTRO PEDRO ENRIQUE", memberId: "dip-070", component: "personal", period: "2026-03" },
  { name: "ABARCA CASTRO PEDRO ENRIQUE", memberId: "dip-070", component: "personal", period: "2026-09" },
  { name: "SILVANA DE LOURDES VÉLIZ FLORES", memberId: "sen-001", component: "personal", period: "2026-09" },
  { name: "Fundación ejemplo", memberId: "dip-070", component: "asesorias", period: "2026-08" },
  { name: "ABARCA CASTRO PEDRO ENRIQUE", memberId: "dip-116", component: "personal", period: "2026-07" },
  { name: "Otra persona", memberId: "dip-070", component: "personal", period: "2026-09" },
];

describe("búsqueda de vínculos parlamentarios publicados", () => {
  const index=buildStaffSearchIndex(members, rows);
  it("abre la ficha del diputado contratante y personal de apoyo, no remuneraciones", () => {
    const hits=searchParliamentaryStaff(index,"Pedro Enrique Abarca Castro");
    expect(hits).toHaveLength(2);
    expect(hits[0].nombre).toBe("ABARCA CASTRO PEDRO ENRIQUE");
    expect(hits[0].url).toBe("/politico/ana-maria-gazmuri-vieira/#seccion-asesores");
    expect(hits[0].cargo).toContain("Ana María Gazmuri Vieira");
    expect(hits[0].periodo).toBe("2026-09");
    expect(resolveSearchResultUrl(hits[0])).toBe(hits[0].url);
  });
  it("encuentra Senado sin tildes y por nombres en distinto orden", () => {
    expect(searchParliamentaryStaff(index,"veliz silvana")[0].url).toBe("/politico/enrique-lee-flores/#seccion-asesores");
  });
  it("distingue asesorías externas de personal de apoyo", () => {
    expect(searchParliamentaryStaff(index,"fundacion ejemplo")[0].url).toBe("/politico/ana-maria-gazmuri-vieira/#asesorias-externas");
  });
  it("conserva varios contratantes y nombres distintos con el mismo destino", () => {
    const hits=searchParliamentaryStaff(index,"persona");
    const sameDestination=searchParliamentaryStaff(index,"Abarca").slice(0,1);
    expect(interleaveDistinctSearchResults([...sameDestination,...hits],[])).toHaveLength(2);
    expect(searchParliamentaryStaff(index,"Abarca")).toHaveLength(2);
  });
  it("no inventa asociaciones, no duplica meses y respeta el límite solicitado", () => {
    expect(buildStaffSearchIndex(members,[...rows,{name:"Sin asociación",memberId:"ausente",component:"personal"}]).entries).toHaveLength(5);
    expect(searchParliamentaryStaff(index,"No existe")).toEqual([]);
    expect(searchParliamentaryStaff(index,"a")).toEqual([]);
    expect(searchParliamentaryStaff(index,"Abarca",1)).toHaveLength(1);
  });
});
