import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { loadExplorerBootstrap } from "./parliamentary-explorer-data";
import { asesoriasParaPolitico } from "./ficha-asesorias";

vi.mock("node:fs",()=>({default:{readFileSync:vi.fn()}}));
vi.mock("./parliamentary-explorer-data",()=>({loadExplorerBootstrap:vi.fn()}));
vi.mock("./politicos-source",()=>({POLITICOS_SEED:[{id:"dip-1",nombre_completo:"Diputada publicada",cargo:"Diputado"}]}));
vi.mock("./politico-slugs",()=>({getPoliticoSlug:()=>"diputada-publicada"}));
vi.mock("./ficha-asesorias",()=>({asesoriasParaPolitico:vi.fn(()=>[])}));
const body=Buffer.from(JSON.stringify({schemaVersion:1,releaseId:"release",rows:[{personName:"Asesora publicada",memberId:"dip-1",component:"personal",period:"2026-09"}]}));
const partition={path:"/data/parliamentary-explorer/personal.json",component:"personal",bytes:body.length,sha256:createHash("sha256").update(body).digest("hex")};
beforeEach(()=>{vi.resetModules();vi.clearAllMocks();vi.mocked(fs.readFileSync).mockReturnValue(body);vi.mocked(loadExplorerBootstrap).mockReturnValue({releaseId:"release",partitions:[partition]} as never);vi.mocked(asesoriasParaPolitico).mockReturnValue([]);});

describe("fuentes verificadas del buscador parlamentario",()=>{
 it("reutiliza el detalle del release existente sin perder la asociación",async()=>{
  const {loadParliamentaryStaffSearch}=await import("./parliamentary-staff-search-data");
  expect(loadParliamentaryStaffSearch().entries).toEqual([["Asesora publicada","dip-1","personal","2026-09"]]);
 });
 it("rechaza particiones alteradas",async()=>{
  vi.mocked(fs.readFileSync).mockReturnValue(Buffer.from("alterado"));
  const {loadParliamentaryStaffSearch}=await import("./parliamentary-staff-search-data");
  expect(loadParliamentaryStaffSearch).toThrow("INTEGRITY_FAILED");
 });
 it("rechaza un release diferente aunque el archivo tenga hash válido",async()=>{
  vi.mocked(loadExplorerBootstrap).mockReturnValue({releaseId:"otro",partitions:[partition]} as never);
  const {loadParliamentaryStaffSearch}=await import("./parliamentary-staff-search-data");
  expect(loadParliamentaryStaffSearch).toThrow("RELEASE_MISMATCH");
 });
 it("rechaza rutas ajenas a las particiones publicadas",async()=>{
  vi.mocked(loadExplorerBootstrap).mockReturnValue({releaseId:"release",partitions:[{...partition,path:"/data/../otro.json"}]} as never);
  const {loadParliamentaryStaffSearch}=await import("./parliamentary-staff-search-data");
  expect(loadParliamentaryStaffSearch).toThrow("INVALID_PARTITION_PATH");
 });
 it("incluye las asesorías individuales de las fichas sin atribuir comités a un diputado",async()=>{
  vi.mocked(loadExplorerBootstrap).mockReturnValue(null);
  vi.mocked(asesoriasParaPolitico).mockReturnValue([
   {asesorNombre:"Asesora individual",ambito:"individual",periodo:"2026-08"},
   {asesorNombre:"Asesoría de comité",ambito:"comite",periodo:"2026-08"},
  ] as never);
  const {loadParliamentaryStaffSearch}=await import("./parliamentary-staff-search-data");
  expect(loadParliamentaryStaffSearch().entries).toEqual([["Asesora individual","dip-1","asesorias","2026-08"]]);
 });
});
