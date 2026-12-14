import { readFile, readdir, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(fileURLToPath(new URL("../", import.meta.url)), "out");
let removed = 0;
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    // Keep index.txt: the static App Router requests it during a client
    // transition. Link prefetch is disabled for the static UI, so the tree
    // metadata is not needed and can be removed to stay below Pages limits.
    // Next can change the names of its internal RSC metadata files between
    // versions. Pages only needs the per-route `index.txt` navigation payload;
    // remove every other generated .txt metadata file instead of relying on a
    // version-specific filename list.
    else if (entry.name.endsWith('.txt') && entry.name !== 'index.txt' && entry.name !== 'robots.txt') {
      await unlink(path);
      removed += 1;
    }
  }
}
await walk(out);
console.log(`Removed ${removed} non-public Next static metadata files.`);

// Con STATIC_DATA_PRUNE=1 los slices ya publicados en R2 (grupo pages-slices)
// se sirven vía Worker y salen del export de Pages para no contar en el limite.
if (process.env.STATIC_DATA_PRUNE === "1") {
  for (const dir of ["cruces", "remuneraciones-38bis", "transferencias", "remuneraciones-unified"]) {
    await rm(join(out, "data", dir), { recursive: true, force: true });
  }
  console.log("Removed Pages-served data slices (STATIC_DATA_PRUNE=1); served from R2 via Worker.");
}

// El despliegue de Pages rechaza exportaciones sobre 20.000 archivos: el
// conteo restante debe quedar visible en el log de cada build.
let remaining = 0;
async function countFiles(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await countFiles(join(dir, entry.name));
    else remaining += 1;
  }
}
await countFiles(out);
console.log(`Pages export files after prune: ${remaining} (limit: 20000).`);
if (remaining > 20_000) throw new Error(`PAGES_EXPORT_FILE_LIMIT_EXCEEDED: ${remaining} > 20000`);

// Historical copies of party logos were exposed at /partidos/<sigla>.svg,
// but the interface has always used the canonical /logos/partidos paths.
// Drop only byte-identical copies from the Pages export; keep their source
// files untouched so existing local tools and rollback snapshots are safe.
const duplicatePartyLogoDir = join(out, "partidos");
const canonicalPartyLogoDir = join(out, "logos", "partidos");
let duplicateLogosRemoved = 0;
for (const entry of await readdir(duplicatePartyLogoDir, { withFileTypes: true }).catch(() => [])) {
  if (!entry.isFile() || !entry.name.endsWith(".svg")) continue;
  const duplicatePath = join(duplicatePartyLogoDir, entry.name);
  const canonicalPath = join(canonicalPartyLogoDir, entry.name);
  const [duplicate, canonical] = await Promise.all([
    readFile(duplicatePath).catch(() => null),
    readFile(canonicalPath).catch(() => null),
  ]);
  if (duplicate && canonical && duplicate.equals(canonical)) {
    await unlink(duplicatePath);
    duplicateLogosRemoved += 1;
  }
}
console.log(`Removed ${duplicateLogosRemoved} duplicate party-logo assets from the Pages export.`);
