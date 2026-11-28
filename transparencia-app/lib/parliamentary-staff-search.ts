/** Proyección ligera de vínculos ya publicados; nunca asocia por parecido de nombres. */
export interface StaffSearchMember { id: string; name: string; slug: string; chamber: "camara" | "senado" }
export interface StaffSearchRecord { name: string; memberId: string; component: "personal" | "asesorias"; period?: string | null }
export interface StaffSearchIndex {
  members: StaffSearchMember[];
  /** Nombre original, ID del parlamentario, componente, último período publicado. */
  entries: [string, string, "personal" | "asesorias", string | null][];
}
export const EMPTY_STAFF_SEARCH_INDEX: StaffSearchIndex = {members:[],entries:[]};

export interface StaffSearchResult {
  type: "asesor"; id: string; nombre: string; url: string; cargo: string; organo: string;
  periodo: string | null; relationshipKey: string;
}
const normalize = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-CL").replace(/[^a-z0-9]+/g," ").trim();
const identity = (value: string) => normalize(value).split(" ").filter(Boolean).sort().join(" ");

export function buildStaffSearchIndex(members: StaffSearchMember[], rows: StaffSearchRecord[]): StaffSearchIndex {
  const known = new Set(members.map(member=>member.id));
  const entries = new Map<string, StaffSearchIndex["entries"][number]>();
  for(const row of rows) {
    if(!known.has(row.memberId) || !normalize(row.name) || !["personal","asesorias"].includes(row.component)) continue;
    const key = `${row.memberId}:${row.component}:${identity(row.name)}`;
    const period = /^\d{4}-(0[1-9]|1[0-2])$/.test(row.period ?? "") ? row.period! : null;
    const previous = entries.get(key);
    if(!previous || (period ?? "") > (previous[3] ?? "")) entries.set(key,[row.name,row.memberId,row.component,period]);
  }
  return {members,entries:[...entries.values()].sort((a,b)=>a[0].localeCompare(b[0],"es-CL") || a[1].localeCompare(b[1]))};
}

export function searchParliamentaryStaff(index: StaffSearchIndex, query: string, limit = Infinity): StaffSearchResult[] {
  const tokens=normalize(query).split(" ").filter(token=>token.length>=2);
  if(!tokens.length || limit <= 0) return [];
  const members=new Map(index.members.map(member=>[member.id,member]));
  return index.entries.filter(([name])=>tokens.every(token=>normalize(name).includes(token)))
    .sort((a,b)=>Number(identity(b[0])===identity(query))-Number(identity(a[0])===identity(query)))
    .slice(0,limit).flatMap(([name,memberId,component,period])=>{
      const member=members.get(memberId);if(!member)return [];
      const relationshipKey=`${memberId}:${component}`;
      const label=component==="personal"?"Personal de apoyo":"Asesoría externa";
      return [{type:"asesor" as const,id:`${relationshipKey}:${identity(name)}`,nombre:name,
        url:`/politico/${member.slug}/#${component==="personal"?"seccion-asesores":"asesorias-externas"}`,
        cargo:`${label} de ${member.name}`,organo:member.chamber==="camara"?"Cámara de Diputados":"Senado",periodo:period,relationshipKey}];
    });
}
