import {describe,expect,it} from "vitest";
import {authoritySections,resolveAuthoritySection,latestProfileAmount} from "./authority-profile";
describe("navegación de la ficha",()=>{
  const all=authoritySections();
  it("consta de ocho secciones exactas en el orden acordado",()=>{
    expect(all.map(s=>[s.id,s.href,s.label])).toEqual([
      ["resumen","#resumen-ficha","Resumen"],
      ["gastos","#seccion-gastos","Gastos rendidos"],
      ["personal","#seccion-asesores","Personal de apoyo"],
      ["asesorias","#asesorias-externas","Asesorías externas"],
      ["viajes","#seccion-viajes","Viajes y misiones"],
      ["probidad","#seccion-probidad","Patrimonio e intereses"],
      ["votaciones","#seccion-votaciones","Votaciones"],
      ["fuentes","#fuentes-ficha","Fuentes y alcance"],
    ]);
    expect(all).toHaveLength(8);
    expect(all.some(s=>["antecedentes","eleccion","dieta"].includes(s.id))).toBe(false);
    expect(new Set(all.map(s=>s.href)).size).toBe(all.length);
    expect(all.every(s=>s.description.length>0)).toBe(true);
  });
  it("no condiciona las secciones a la disponibilidad de datos",()=>{
    expect(authoritySections({hasElectionData:false,hasExternalAdvisories:false,hasProbidad:false,hasViajes:false})).toEqual(all);
    expect(authoritySections({hasElectionData:true,hasExternalAdvisories:true,hasProbidad:true,hasViajes:true})).toEqual(all);
  });
  it("redirige los alias de dieta y resultado electoral al resumen",()=>{
    for(const hash of ["#costo-mensual","#dieta-parlamentaria","#seccion-electoral"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("resumen");
    }
  });
  it("redirige los alias de patrimonio a probidad",()=>{
    const section=all.find(s=>s.id==="probidad")!;
    expect(section.href).toBe("#seccion-probidad");
    expect(section.label).toBe("Patrimonio e intereses");
    expect(section.aliases).toEqual(["declaracion-probidad","enlace-infoprobidad-oficial","bloque-formacion-dip"]);
    for(const hash of ["#seccion-probidad","#declaracion-probidad","#enlace-infoprobidad-oficial","#bloque-formacion-dip"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("probidad");
    }
  });
  it("redirige los alias de viajes y misiones, incluido el antiguo lobby",()=>{
    const section=all.find(s=>s.id==="viajes")!;
    expect(section.href).toBe("#seccion-viajes");
    expect(section.label).toBe("Viajes y misiones");
    expect(section.aliases).toEqual(["seccion-lobby","viajes-misiones","seccion-viajes-misiones"]);
    for(const hash of ["#seccion-viajes","#seccion-lobby","#viajes-misiones","#seccion-viajes-misiones"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("viajes");
    }
  });
  it("resuelve cada ancla canónica y cae a resumen para hashes desconocidos o mal formados",()=>{
    for(const section of all){
      expect(resolveAuthoritySection(section.href,all).id).toBe(section.id);
    }
    for(const hash of ["","#no-existe","#seccion-trayectoria","#chip-profesion-bcn","#camara-historical-title","#%E0%A4%A"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("resumen");
    }
  });
});
describe("componentes financieros del resumen",()=>{
  it("conserva el mes de cada componente y no convierte un vacío reciente en cero",()=>{
    const months=[{periodo:"2026-08",gastos:6834219,personal:100},{periodo:"2026-09",gastos:null,personal:120}];
    expect(latestProfileAmount(months,"gastos")).toEqual({amount:6834219,period:"2026-08"});
    expect(latestProfileAmount(months,"personal")).toEqual({amount:120,period:"2026-09"});
  });
  it("un cero explícito se distingue de ausencia y no se inventa un período",()=>{
    expect(latestProfileAmount([{periodo:"2026-09",personal:0}],"personal")).toEqual({amount:0,period:"2026-09"});
    expect(latestProfileAmount([{periodo:"no informado",gastos:10},{periodo:"2026-09",gastos:null}],"gastos")).toEqual({amount:null,period:null});
  });
});
