import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { loadExplorerBootstrap } from "./parliamentary-explorer-data";
import { POLITICOS_SEED } from "./politicos-source";
import { getPoliticoSlug } from "./politico-slugs";
import { asesoriasParaPolitico } from "./ficha-asesorias";
import type { PartitionData } from "./parliamentary-explorer";
import { buildStaffSearchIndex, type StaffSearchIndex, type StaffSearchRecord } from "./parliamentary-staff-search";

let cached: StaffSearchIndex | null = null;
/** Sólo servidor/build. Reutiliza particiones verificadas y las asesorías que muestran las fichas. */
export function loadParliamentaryStaffSearch(): StaffSearchIndex {
  if(cached) return cached;
  const members=POLITICOS_SEED.map(member=>({id:member.id,name:member.nombre_completo,slug:getPoliticoSlug(member.id),chamber:member.cargo==="Senador"?"senado" as const:"camara" as const}));
  const rows: StaffSearchRecord[]=[];
  const bootstrap=loadExplorerBootstrap();
  for(const partition of bootstrap?.partitions ?? []) {
    if(!["personal","asesorias"].includes(partition.component ?? "")) continue;
    if(!/^\/data\/parliamentary-explorer\/[a-zA-Z0-9._-]+\.json$/.test(partition.path)) throw new Error("STAFF_SEARCH_INVALID_PARTITION_PATH");
    let bytes: Buffer;
    try {
      bytes=fs.readFileSync(path.join(process.cwd(),"public",partition.path.slice(1)));
    } catch (error) {
      // La asociación depende de esta partición: rechazar la publicación, sin inventar un índice parcial.
      throw new Error("STAFF_SEARCH_PARTITION_UNAVAILABLE", { cause: error });
    }
    if(bytes.length!==partition.bytes || createHash("sha256").update(bytes).digest("hex")!==partition.sha256) throw new Error("STAFF_SEARCH_PARTITION_INTEGRITY_FAILED");
    const data=JSON.parse(bytes.toString("utf8")) as PartitionData;
    if(data.schemaVersion!==1 || data.releaseId!==bootstrap?.releaseId) throw new Error("STAFF_SEARCH_RELEASE_MISMATCH");
    for(const row of data.rows) {
      const name=row.component==="personal"?row.personName:row.providerName;
      if(name && (row.component==="personal" || row.component==="asesorias")) rows.push({name,memberId:row.memberId,component:row.component,period:row.period});
    }
  }
  for(const member of members) {
    for(const row of asesoriasParaPolitico(member.name)) {
      // Sólo relaciones individuales explícitas; no atribuir un comité a una persona.
      if(row.ambito!=="individual") continue;
      rows.push({name:row.asesorNombre,memberId:member.id,component:"asesorias",period:row.periodo ?? row.fechaInicio?.slice(0,7)});
    }
  }
  cached=buildStaffSearchIndex(members,rows);
  return cached;
}
