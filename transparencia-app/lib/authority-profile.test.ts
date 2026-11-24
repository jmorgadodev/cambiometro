import {describe,expect,it} from "vitest";
import {authoritySections,resolveAuthoritySection,latestProfileAmount} from "./authority-profile";
describe("navegación de la ficha",()=>{
  const all=authoritySections({hasElectionData:true,hasExternalAdvisories:true,hasProbidad:true,hasViajes:true});
  it("abre resumen y conserva los enlaces anteriores",()=>{
    expect(resolveAuthoritySection("",all).id).toBe("resumen");
    expect(resolveAuthoritySection("#seccion-gastos",all).id).toBe("gastos");
    expect(resolveAuthoritySection("#costo-mensual",all).id).toBe("dieta");
    expect(resolveAuthoritySection("#chip-profesion-bcn",all).id).toBe("antecedentes");
    expect(resolveAuthoritySection("#camara-historical-title",all).id).toBe("antecedentes");
    expect(resolveAuthoritySection("#seccion-trayectoria",all).id).toBe("antecedentes");
  });
  it("incorpora patrimonio e intereses con sus anclas históricas",()=>{
    const section=all.find(s=>s.id==="probidad")!;
    expect(section.href).toBe("#seccion-probidad");
    expect(section.label).toBe("Patrimonio e intereses");
    expect(section.aliases).toEqual(["declaracion-probidad","enlace-infoprobidad-oficial","bloque-formacion-dip"]);
    for(const hash of ["#seccion-probidad","#declaracion-probidad","#enlace-infoprobidad-oficial","#bloque-formacion-dip"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("probidad");
    }
    // Estas anclas ya no pertenecen a Antecedentes tras el traslado de la tarjeta DIP.
    expect(resolveAuthoritySection("#declaracion-probidad",all).id).not.toBe("antecedentes");
    expect(resolveAuthoritySection("#enlace-infoprobidad-oficial",all).id).not.toBe("antecedentes");
    expect(resolveAuthoritySection("#bloque-formacion-dip",all).id).not.toBe("antecedentes");
    expect(resolveAuthoritySection("#seccion-lobby",all).id).toBe("resumen");
  });
  it("incorpora viajes y misiones con sus alias",()=>{
    const section=all.find(s=>s.id==="viajes")!;
    expect(section.href).toBe("#seccion-viajes");
    expect(section.label).toBe("Viajes y misiones");
    expect(section.aliases).toEqual(["viajes-misiones","seccion-viajes-misiones"]);
    for(const hash of ["#seccion-viajes","#viajes-misiones","#seccion-viajes-misiones"]){
      expect(resolveAuthoritySection(hash,all).id).toBe("viajes");
    }
  });
  it("inserta las secciones nuevas después de elección y antes de antecedentes, sin alterar las ocho originales",()=>{
    const ids=all.map(s=>s.id);
    expect(ids).toEqual(["resumen","gastos","personal","asesorias","dieta","votaciones","eleccion","probidad","viajes","antecedentes","fuentes"]);
    expect(ids.indexOf("probidad")).toBeGreaterThan(ids.indexOf("eleccion"));
    expect(ids.indexOf("probidad")).toBeLessThan(ids.indexOf("antecedentes"));
    expect(ids.indexOf("viajes")).toBeGreaterThan(ids.indexOf("probidad"));
    expect(ids.indexOf("viajes")).toBeLessThan(ids.indexOf("antecedentes"));
  });
  it("oculta opciones sin datos y resuelve hashes ajenos o mal formados",()=>{
    const sections=authoritySections({hasElectionData:false,hasExternalAdvisories:false});
    expect(sections.some(s=>["eleccion","asesorias","probidad","viajes"].includes(s.id))).toBe(false);
    for(const hash of ["#seccion-electoral","#asesorias-externas","#seccion-probidad","#seccion-viajes","#no-existe","#%E0%A4%A"]){expect(resolveAuthoritySection(hash,sections).id).toBe("resumen");}
  });
  it("muestra las secciones nuevas sólo cuando hay datos que sustenten el panel",()=>{
    const onlyProbidad=authoritySections({hasElectionData:true,hasProbidad:true});
    expect(onlyProbidad.some(s=>s.id==="probidad")).toBe(true);
    expect(onlyProbidad.some(s=>s.id==="viajes")).toBe(false);
    const onlyViajes=authoritySections({hasElectionData:true,hasViajes:true});
    expect(onlyViajes.some(s=>s.id==="viajes")).toBe(true);
    expect(onlyViajes.some(s=>s.id==="probidad")).toBe(false);
  });
  it("cada apartado tiene destino único y descripción propia",()=>{
    expect(new Set(all.map(s=>s.href)).size).toBe(all.length);
    expect(all.every(s=>s.description.length>0)).toBe(true);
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
