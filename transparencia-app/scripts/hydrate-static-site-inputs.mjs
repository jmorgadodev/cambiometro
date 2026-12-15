import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { assertStaticInputContentQuality, assertStaticInputManifest, assertStaticInputManifestComplete, resolveSafeStaticPath, sha256Buffer } from "./static-site-inputs.mjs";
import { buildReleaseSet, assertReleaseSetArtifacts } from "./release-set.mjs";
import { runPool } from "./static-input-pool.mjs";

const root = resolve(import.meta.dirname, "..");
const bucket = argument("--bucket", "transparencia-public-data");
const required = process.argv.includes("--required");
const requiredAll = process.argv.includes("--required-all");
const force = process.argv.includes("--force");
const requiredFiles = argument("--required-files", "").split(",").map((value) => value.trim()).filter(Boolean);
const onlyFiles = argument("--only-files", "").split(",").map((value) => value.trim()).filter(Boolean);
const manifestFile = argument("--manifest-file", "");
const releaseSetFile = argument("--release-set-file", "");
const concurrency = Number(argument("--concurrency", process.env.STATIC_INPUT_CONCURRENCY || "6"));
if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("INVALID_STATIC_INPUT_CONCURRENCY");
if (releaseSetFile && onlyFiles.length > 0) throw new Error("RELEASE_SET_PARTIAL_HYDRATION_NOT_ALLOWED");
const localManifestPath = manifestFile ? resolve(root, manifestFile) : resolve(root, ".static-site-release-manifest.json");
const remoteKey = "projections/static-site-v1/manifest.json";

function readExistingManifest() {
  if (!existsSync(localManifestPath)) return null;
  try {
    return JSON.parse(readFileSync(localManifestPath, "utf8"));
  } catch {
    return null;
  }
}

function argument(name, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

function wrangler(args, allowFailure = false) {
  const bin = resolve(root, "node_modules/wrangler/bin/wrangler.js");
  const result = spawnSync(process.execPath, [bin, ...args, "--remote"], {
    cwd: root,
    encoding: "utf8",
    stdio: allowFailure ? "pipe" : "inherit",
  });
  if (!allowFailure && result.status !== 0) throw new Error(`WRANGLER_FAILED:${args.join(" ")}`);
  return result;
}

// La descarga por archivo invoca wrangler una vez; en serie, hidratar el
// release completo (~2.400 entradas) consume casi una hora. Se ejecutan en
// paralelo acotado para que la hidratacion en frio quepa en el presupuesto
// de la guardia de publicacion.
function wranglerAsync(args) {
  const bin = resolve(root, "node_modules/wrangler/bin/wrangler.js");
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [bin, ...args, "--remote"], {
      cwd: root,
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`WRANGLER_FAILED:${args.join(" ")}:${stderr.trim().slice(-400)}`));
    });
  });
}

let manifest;
if (manifestFile) {
  if (!existsSync(localManifestPath)) throw new Error(`STATIC_INPUT_MANIFEST_MISSING: ${manifestFile}`);
  manifest = JSON.parse(readFileSync(localManifestPath, "utf8"));
} else {
  const temporary = resolve(root, ".static-site-release-manifest.download.json");
  const result = wrangler(["r2", "object", "get", `${bucket}/${remoteKey}`, "--file", temporary], true);
  if (result.status !== 0 || !existsSync(temporary)) {
    rmSync(temporary, { force: true });
    if (required) throw new Error("STATIC_INPUT_REMOTE_MANIFEST_MISSING");
    console.log(JSON.stringify({ action: "skipped", reason: "remote-manifest-missing" }));
    process.exit(0);
  }
  manifest = JSON.parse(readFileSync(temporary, "utf8"));
  rmSync(temporary, { force: true });
}

assertStaticInputManifest(manifest);
const releaseSet = releaseSetFile ? buildReleaseSet(manifest) : null;
if (requiredAll) assertStaticInputManifestComplete(manifest);
const availableFiles = new Set(manifest.files.map((entry) => entry.path));
const existingManifest = readExistingManifest();
const existingFiles = new Map((existingManifest?.files ?? []).map((entry) => [entry.path, entry]));
for (const requiredFile of requiredFiles) {
  if (!availableFiles.has(requiredFile)) throw new Error(`STATIC_INPUT_REQUIRED_FILE_MISSING: ${requiredFile}`);
}
const pending = [];
let reused = 0;
for (const entry of manifest.files) {
  if (onlyFiles.length > 0 && !onlyFiles.includes(entry.path)) continue;
  const target = resolveSafeStaticPath(root, entry.path);
  mkdirSync(dirname(target), { recursive: true });
  const existing = existingFiles.get(entry.path);
  if (!force && existing?.size === entry.size && existing.checksumSha256 === entry.checksumSha256 && existsSync(target)) {
    const current = readFileSync(target);
    if (current.byteLength === entry.size && sha256Buffer(current) === entry.checksumSha256) {
      reused += 1;
      continue;
    }
  }
  pending.push({ entry, target });
}

async function fetchEntry({ entry, target }) {
  const temporary = `${target}.download`;
  try {
    await wranglerAsync(["r2", "object", "get", `${bucket}/${entry.key}`, "--file", temporary]);
    const data = readFileSync(temporary);
    if (data.byteLength !== entry.size || sha256Buffer(data) !== entry.checksumSha256) {
      throw new Error(`STATIC_INPUT_CHECKSUM_MISMATCH: ${entry.path}`);
    }
    assertStaticInputContentQuality(entry.path, data);
    writeFileSync(target, data);
  } finally {
    rmSync(temporary, { force: true });
  }
}

let downloaded = 0;
await runPool(pending.length, concurrency, async (index) => {
  await fetchEntry(pending[index]);
  downloaded += 1;
});
writeFileSync(localManifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
if (releaseSet) {
  assertReleaseSetArtifacts(releaseSet, manifest, (path) => readFileSync(resolveSafeStaticPath(root, path)));
  const pinPath = resolve(root, releaseSetFile);
  mkdirSync(dirname(pinPath), { recursive: true });
  writeFileSync(pinPath, `${JSON.stringify(releaseSet, null, 2)}\n`, "utf8");
}
console.log(JSON.stringify({ action: "hydrated", files: manifest.files.length, downloaded, reused, concurrency, checksumSha256: manifest.checksumSha256 }, null, 2));
