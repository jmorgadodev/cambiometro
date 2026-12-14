import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import worker, { listRecordsFromR2 } from "./index";

function r2Object(value: unknown) {
  if (value instanceof ArrayBuffer) {
    return {
      json: async <T>() => JSON.parse(new TextDecoder().decode(new Uint8Array(value))) as T,
      arrayBuffer: async () => value,
    };
  }
  const encoded = new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
  return {
    json: async <T>() => JSON.parse(new TextDecoder().decode(encoded)) as T,
    arrayBuffer: async () => encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength),
  };
}

function fakeBucket(objects: Record<string, unknown>) {
  const requested: string[] = [];
  return {
    requested,
    get: async (key: string) => {
      requested.push(key);
      return Object.prototype.hasOwnProperty.call(objects, key) ? r2Object(objects[key]) : null;
    },
  };
}

function gzipJsonl(records: unknown[]) {
  const data = gzipSync(`${records.map((record) => JSON.stringify(record)).join("\n")}\n`);
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

function sha256(data: ArrayBuffer) {
  return createHash("sha256").update(Buffer.from(data)).digest("hex");
}

describe("registros públicos R2", () => {
  it.each([false, true])("reads a municipal projection with gzip=%s without altering missing or zero amounts", async (compressed) => {
    const root = "projections/funcionarios-v1";
    const key = `${root}/versions/test/muni-tortel.json${compressed ? ".gz" : ""}`;
    const rows = [{ id: "a", nombre_completo: "Ana Perez", remuneracion_bruta_mensual: 468212, remuneracion_liquida_mensual: null }, { id: "b", nombre_completo: "Berta Perez", remuneracion_bruta_mensual: 0, remuneracion_liquida_mensual: 0 }];
    const bytes = gzipSync(JSON.stringify(rows));
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: { version: "test", generatedAt: "2026-10-01T00:00:00Z", assets: [{ key }] },
      [key]: compressed ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : rows,
    });
    const response = await worker.fetch(new Request("https://example.test/api/funcionarios?muni=muni-tortel&include_zero=true"), { PUBLIC_DATA: bucket as never } as never);
    expect(response.status).toBe(200);
    const payload = await response.json() as { data: typeof rows };
    expect(payload.data.map(row => [row.id, row.remuneracion_bruta_mensual, row.remuneracion_liquida_mensual])).toEqual([["a", 468212, null], ["b", 0, 0]]);
    expect(bucket.requested).toContain(key);
  });
  it("no convierte bruto ausente a cero ni estadísticas de página en estadísticas municipales", async () => {
    const root = "projections/funcionarios-v1";
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: { version: "test", generatedAt: "2026-10-01T00:00:00Z", assets: [], searchIndex: { key: `${root}/index.json` } },
      [`${root}/index.json`]: { totalRows: 3, pageSize: 3, pages: [{ page: 1, key: `${root}/page.json`, count: 3 }], filters: { "organismo:muni-tortel": { key: `${root}/org.json`, count: 3 } } },
      [`${root}/org.json`]: [0, 1, 2],
      [`${root}/page.json`]: [{ id: "missing", oid: "muni-tortel", n: "Ana Perez", p: "2026-09", b: null }, { id: "zero", oid: "muni-tortel", n: "Berta Perez", p: "2026-09", b: 0 }, { id: "positive", oid: "muni-tortel", n: "Carla Perez", p: "2026-09", b: 468212 }],
    });
    for (const [page, expected] of [[1, null], [2, 0], [3, 468212]] as const) {
      const response = await worker.fetch(new Request(`https://example.test/api/funcionarios?muni=muni-tortel&limit=1&page=${page}`), { PUBLIC_DATA: bucket as never } as never);
      const payload = await response.json() as { data: Array<{ remuneracion_bruta_mensual: number | null }>; meta: Record<string, unknown> };
      expect(payload.data).toHaveLength(1);
      expect(payload.data[0].remuneracion_bruta_mensual).toBe(expected);
      expect(payload.meta.total).toBe(3);
      expect(payload.meta.sueldoCompletoCount).toBeNull();
      expect(payload.meta.stats).toMatchObject({ scope: "page", rows: 1 });
      expect(payload.meta.countUnit).toBe("records");
      expect(payload.meta.completeMonthlyPayroll).toBe(false);
    }
  });
  it("sirve slices de cruces desde R2 cuando STATIC_DATA_FROM_R2=1", async () => {
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": {
        files: [
          { path: "public/data/cruces/manifest.json", key: "releases/test/public/data/cruces/manifest.json" },
          { path: "public/data/cruces/p-0001.json", key: "releases/test/public/data/cruces/p-0001.json" },
          { path: "public/data/transferencias/p-0001.json", key: "releases/test/public/data/transferencias/p-0001.json" },
          { path: "public/data/remuneraciones-unified/manifest.json", key: "releases/test/public/data/remuneraciones-unified/manifest.json" },
        ],
      },
      "releases/test/public/data/cruces/p-0001.json": [{ id: "edge-1" }],
      "releases/test/public/data/transferencias/p-0001.json": [{ id: "transfer-1" }],
      "releases/test/public/data/remuneraciones-unified/manifest.json": { dataset: "remuneraciones-unified" },
    });
    const response = await worker.fetch(
      new Request("https://example.test/data/cruces/p-0001.json"),
      { PUBLIC_DATA: bucket as never, STATIC_DATA_FROM_R2: "1" } as never,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ id: "edge-1" }]);
    expect(response.headers.get("Cache-Control")).toContain("immutable");
    for (const [path, expected] of [
      ["/data/transferencias/p-0001.json", [{ id: "transfer-1" }]],
      ["/data/remuneraciones-unified/manifest.json", { dataset: "remuneraciones-unified" }],
    ] as const) {
      const migrated = await worker.fetch(
        new Request(`https://example.test${path}`),
        { PUBLIC_DATA: bucket as never, STATIC_DATA_FROM_R2: "1" } as never,
      );
      expect(migrated.status).toBe(200);
      expect(await migrated.json()).toEqual(expected);
      expect(migrated.headers.get("Cache-Control")).toContain("immutable");
    }
    // Sin flag, delega siempre al asset de Pages (origen), nunca 404 propio.
    vi.stubGlobal("fetch", async () => new Response("asset-pages", { status: 200 }));
    try {
      const off = await worker.fetch(
        new Request("https://example.test/data/cruces/p-0001.json"),
        { PUBLIC_DATA: fakeBucket({}) as never, STATIC_DATA_FROM_R2: "0" } as never,
      );
      expect(off.status).toBe(200);
      expect(await off.text()).toBe("asset-pages");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("delega al origen cuando el slice no está en el manifiesto R2", async () => {
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": { files: [] },
    });
    vi.stubGlobal("fetch", async () => new Response("asset-pages", { status: 200 }));
    try {
      const response = await worker.fetch(
        new Request("https://example.test/data/cruces/p-0001.json"),
        { PUBLIC_DATA: bucket as never, STATIC_DATA_FROM_R2: "1" } as never,
      );
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("asset-pages");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("no presenta Ley 19.862 como vacía cuando se consulta por la ruta genérica", async () => {
    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=ley-19862&limit=1"),
      { PUBLIC_DATA: fakeBucket({}) as never } as never,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "SOURCE_HAS_DEDICATED_ROUTE", details: { queryRoute: "/api/v1/transferencias" } },
    });
  });

  it("usa el release dedicado completo para el estado público de Ley 19.862", async () => {
    const bucket = fakeBucket({
      "projections/sources-v1/source-inventory.json": {
        sources: [{ id: "ley-19862", label: "Registro Ley 19.862", status: "partial", recordCount: 1 }],
      },
      "projections/sources-v1/source-health.json": {
        sources: { "ley-19862": { status: "partial", recordCount: 1, generatedAt: "2026-08-01T00:00:00Z" } },
      },
      "catalog/v1/manifest.json": {
        sources: [{ id: "ley-19862", status: "partial" }],
        partitions: [{ sourceId: "ley-19862", period: "2026-07", recordCount: 1 }],
      },
      "projections/transferencias-v1/manifest.json": {
        schemaVersion: 1,
        dataset: "transferencias-ley-19862",
        generatedAt: "2026-09-28T12:00:00Z",
        totalRows: 1,
        pageSize: 1,
        totalPages: 1,
        pages: [{ page: 1, key: "projections/transferencias-v1/pages/0001.json", count: 1 }],
        searchIndex: { key: "projections/transferencias-v1/search-index.json", count: 1 },
        checksumSha256: "release-checksum",
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/sources"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<Record<string, unknown>> };
    const source = payload.data.find((item) => item.id === "ley-19862");

    expect(response.status).toBe(200);
    expect(source).toMatchObject({
      status: "partial",
      recordCount: 1,
      queryable: true,
      queryableCount: 1,
      checksumSha256: "release-checksum",
      lastUpdated: "2026-09-28T12:00:00Z",
      lastUpdatedKind: "release",
      queryRoute: "/api/v1/transferencias",
    });
    expect(source?.statusDetail).toContain("El explorador de Transferencias consulta el release publicado de 1 registros");
    expect(source?.statusDetail).toContain("cobertura frente al catálogo general aún no está conciliada");
  });

  it("mantiene la consulta de monitoreo estrictamente en R2 cuando falta el catálogo", async () => {
    const prepare = vi.fn(() => { throw new Error("D1 must not be read by the monitor"); });
    const response = await worker.fetch(
      new Request("https://example.test/api/v1/sources?r2Only=1"),
      { PUBLIC_DATA: fakeBucket({}) as never, DB: { prepare } as never, ALLOW_PUBLIC_D1_READS: "1" } as never,
    );
    expect(response.status).toBe(503);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("ignora respuestas Cache API de versiones anteriores del contrato", async () => {
    const url = "https://example.test/api/v1/records?source=contraloria&limit=1";
    const entries = new Map<string, Response>([[url, new Response(JSON.stringify({ meta: { publishedRows: 62 } }))]]);
    const cache = {
      match: async (request: Request) => entries.get(request.url)?.clone(),
      put: async (request: Request, response: Response) => { entries.set(request.url, response.clone()); },
    };
    vi.stubGlobal("caches", { default: cache });

    try {
      const response = await worker.fetch(
        new Request(url),
        { PUBLIC_DATA: fakeBucket({}) as never } as never,
      );
      const payload = await response.json() as { meta: Record<string, unknown> };

      expect(payload.meta.sourceStatus).toBe("temporarily-unavailable");
      expect(payload.meta.publishedRows).not.toBe(62);
      expect([...entries.keys()].some((key) => key !== url)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("no presenta como vigente un conteo fijo cuando Contraloría no está disponible", async () => {
    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=contraloria&limit=1"),
      { PUBLIC_DATA: fakeBucket({}) as never } as never,
    );
    const payload = await response.json() as { meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta.sourceStatus).toBe("temporarily-unavailable");
    expect(payload.meta.expectedTotal).toBeNull();
  });

  it("genera enlaces de paginación con el mismo cursor que acepta el lector", async () => {
    const key = "partitions/contraloria/2026/07/records.jsonl.gz";
    const manifestKey = "partitions/contraloria/2026/07/manifest.json";
    const records = gzipJsonl(Array.from({ length: 51 }, (_, index) => ({
      id: `cgr-${index}`,
      sourceId: "contraloria",
      kind: "audit",
      occurredAt: `2026-07-${String(31 - Math.floor(index / 2)).padStart(2, "0")}`,
      data: {},
    })));
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": {
        generatedAt: "2026-09-28T00:00:00Z",
        partitions: [{ sourceId: "contraloria", period: "2026-07", recordCount: 51, manifestKey }],
      },
      [manifestKey]: { projectionChecksumSha256: "projection", artifacts: [{ key, checksumSha256: sha256(records), releaseAssetName: "cgr-july" }] },
      [key]: records,
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=contraloria&limit=50"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { links: { next: string }; meta: { nextCursor: string } };
    const nextLink = new URL(payload.links.next);

    expect(response.status).toBe(200);
    expect(nextLink.searchParams.get("cursor")).toBe(payload.meta.nextCursor);
    expect(payload.meta.nextCursor).toBe("v1_1e");
  });

  it("distingue las filas disponibles de las leídas para servir la primera página", async () => {
    const julyKey = "partitions/contraloria/2026/07/records.jsonl.gz";
    const julyManifestKey = "partitions/contraloria/2026/07/manifest.json";
    const juneKey = "partitions/contraloria/2026/06/records.jsonl.gz";
    const juneManifestKey = "partitions/contraloria/2026/06/manifest.json";
    const julyRecords = gzipJsonl(Array.from({ length: 62 }, (_, index) => ({
      id: `cgr-july-${index}`,
      sourceId: "contraloria",
      kind: "audit",
      occurredAt: "2026-07-01",
      data: {},
    })));
    const juneRecords = gzipJsonl(Array.from({ length: 213 }, (_, index) => ({
      id: `cgr-june-${index}`,
      sourceId: "contraloria",
      kind: "audit",
      occurredAt: "2026-06-01",
      data: {},
    })));
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": {
        generatedAt: "2026-09-28T00:00:00Z",
        partitions: [
          { id: "july", sourceId: "contraloria", period: "2026-07", recordCount: 62, manifestKey: julyManifestKey, checksumSha256: "available" },
          { id: "august", sourceId: "contraloria", period: "2026-08", recordCount: 35, manifestKey: "partitions/contraloria/2026/08/missing.json", checksumSha256: "missing" },
          { id: "june", sourceId: "contraloria", period: "2026-06", recordCount: 213, manifestKey: juneManifestKey, checksumSha256: "available" },
        ],
      },
      [julyManifestKey]: { projectionChecksumSha256: "projection", artifacts: [{ key: julyKey, checksumSha256: sha256(julyRecords), releaseAssetName: "cgr-july" }] },
      [julyKey]: julyRecords,
      [juneManifestKey]: { projectionChecksumSha256: "projection", artifacts: [{ key: juneKey, checksumSha256: sha256(juneRecords), releaseAssetName: "cgr-june" }] },
      [juneKey]: juneRecords,
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=contraloria&limit=1"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: unknown[]; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.data).toHaveLength(1);
    expect(payload.meta).toMatchObject({
      total: 275,
      publishedRows: 275,
      rowsRead: 62,
      expectedRows: 310,
      missingPartitions: 1,
    });
  });

  it("reporta publishedRows dentro del filtro aplicado en la proyección estática", async () => {
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": {
        files: [{ path: "data/lake-subsets/contraloria.subset.json", key: "subsets/contraloria.json" }],
      },
      "subsets/contraloria.json": {
        sourceId: "contraloria",
        records: [{ id: "cgr-july", fecha: "2026-07-01", periodo: "2026-07", titulo: "Auditoría", fuente: "CGR" }],
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=contraloria&period=2026-09&limit=1"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: unknown[]; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.data).toEqual([]);
    expect(payload.meta).toMatchObject({ total: 0, publishedRows: 0, sourceBackend: "r2" });
  });

  it("consulta un organismo mediante posiciones paginadas, sin descargar su archivo completo", async () => {
    const root="projections/funcionarios-central-v1";
    const bucket=fakeBucket({
      [`${root}/manifest.json`]:{version:"test",generatedAt:"2026-09-14T00:00:00Z",assets:[{key:`${root}/versions/test/org-ine.json`}],searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]:{totalRows:4,pageSize:4,pages:[{page:1,key:`${root}/page.json`,count:4}],publicationExclusions:{key:`${root}/excluded.json`,count:1},filters:{"organismo:org-ine":{key:`${root}/organism.json`,count:3}}},
      [`${root}/organism.json`]:[0,2,3], [`${root}/excluded.json`]:[2],
      [`${root}/page.json`]:[{id:"ine-1",oid:"org-ine",n:"Persona A",p:"2026-07",b:100000},{id:"other",oid:"org-other",n:"Persona B",p:"2026-07",b:100000},{id:"future",oid:"org-ine",n:"Persona C",p:"2029-01",b:100000},{id:"ine-2",oid:"org-ine",n:"Persona D",p:"2026-07",b:100000}],
    });
    const response=await worker.fetch(new Request("https://example.test/api/funcionarios?scope=central&organismo=org-ine&include_zero=true&limit=1&page=2"),{PUBLIC_DATA:bucket as never} as never);
    const payload=await response.json() as {data:Array<{id:string}>;meta:{total:number}};
    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(2);
    expect(payload.data.map(row=>row.id)).toEqual(["ine-2"]);
    expect(bucket.requested).not.toContain(`${root}/versions/test/org-ine.json`);
  });
  it("filtra Código del Trabajo con sus variantes públicas usando el índice R2 canónico", async () => {
    const root = "projections/funcionarios-v1";
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: { version: "test", generatedAt: "2026-09-15T00:00:00Z", assets: [], searchIndex: { key: `${root}/index.json` } },
      [`${root}/index.json`]: {
        totalRows: 2,
        pageSize: 2,
        pages: [{ page: 1, key: `${root}/page.json`, count: 2 }],
        filters: {
          "organismo:muni-talca": { key: `${root}/organism.json`, count: 1 },
          "contrato:codigotrabajo": { key: `${root}/contract.json`, count: 1 },
          "periodo:2026-07": { key: `${root}/period.json`, count: 1 },
        },
      },
      [`${root}/organism.json`]: [1],
      [`${root}/contract.json`]: [1],
      [`${root}/period.json`]: [1],
      [`${root}/page.json`]: [
        { id: "other-row", oid: "muni-talca", n: "Persona Honorarios", t: "Honorarios", p: "2026-07", b: 100000 },
        { id: "codigo-trabajo-row", oid: "muni-talca", n: "Persona Código Trabajo", t: "CodigoTrabajo", p: "2026-07", b: 200000 },
      ],
    });

    for (const contract of ["Código del Trabajo", "Codigo del Trabajo", "CodigoTrabajo"]) {
      const query = new URLSearchParams({ scope: "municipal", organismo: "muni-talca", contrato: contract, periodo: "2026-07", include_zero: "true", limit: "10" });
      const response = await worker.fetch(
        new Request(`https://example.test/api/v1/funcionarios?${query}`),
        { PUBLIC_DATA: bucket as never } as never,
      );
      const payload = await response.json() as { data: Array<{ id: string }>; meta: { total: number } };

      expect(response.status).toBe(200);
      expect(payload.meta.total).toBe(1);
      expect(payload.data.map((row) => row.id)).toEqual(["codigo-trabajo-row"]);
    }
  });
  it("consulta páginas de remuneraciones comprimidas sin cambiar registros ni paginación", async () => {
    const root = "projections/funcionarios-central-v1";
    const raw = [{id:"salary-original",n:"Sofía Pumpin",p:"2026-07",b:5674763}];
    const compressed = gzipSync(JSON.stringify(raw));
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: {version:"test",generatedAt:"2026-09-14T00:00:00Z",assets:[],searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]: {totalRows:1,pageSize:1,pages:[{page:1,key:`${root}/page.json.gz`,count:1}],filters:{}},
      [`${root}/page.json.gz`]: compressed.buffer.slice(compressed.byteOffset,compressed.byteOffset+compressed.byteLength),
    });
    const response = await worker.fetch(new Request("https://example.test/api/funcionarios?scope=central&include_zero=true"),{PUBLIC_DATA:bucket as never} as never);
    const payload = await response.json() as {data:Array<{id:string;nombre_completo:string;remuneracion_bruta_mensual:number}>;meta:{total:number}};
    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(1);
    expect(payload.data[0]).toMatchObject({id:"salary-original",nombre_completo:"Sofía Pumpin",remuneracion_bruta_mensual:5674763});
  });
  it("no declara disponible una página comprimida corrupta", async () => {
    const root="projections/funcionarios-v1";
    const bucket=fakeBucket({
      [`${root}/manifest.json`]:{version:"test",generatedAt:"2026-09-14T00:00:00Z",assets:[],searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]:{totalRows:1,pageSize:1,pages:[{page:1,key:`${root}/page.json.gz`,count:1}],filters:{}},
      [`${root}/page.json.gz`]:new Uint8Array([0,1,2]).buffer,
    });
    const response=await worker.fetch(new Request("https://example.test/api/funcionarios?scope=municipal"),{PUBLIC_DATA:bucket as never} as never);
    expect(response.status).toBe(503);
  });
  it("excluye períodos fuera del corte antes de contar y paginar sin modificar los originales", async () => {
    const root = "projections/funcionarios-central-v1";
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: {version:"test", generatedAt:"2026-09-14T00:00:00Z", assets:[], searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]: {totalRows:4,pageSize:4,pages:[{page:1,key:`${root}/page.json`,count:4}],publicationExclusions:{key:`${root}/excluded.json`,count:1},filters:{"tipo:servicio":{key:`${root}/service.json`,count:3},"tipo:municipalidad":{key:`${root}/municipal.json`,count:1}}},
      [`${root}/municipal.json`]: [1], [`${root}/excluded.json`]: [2],
      [`${root}/page.json`]: [{id:"valid-1",n:"Persona A",b:100000,p:"2026-07"},{id:"municipal",n:"Persona B",b:100000,p:"2026-07"},{id:"future",n:"Persona C",b:100000,p:"2029-01"},{id:"valid-2",n:"Persona D",b:100000,p:"2026-07"}],
    });
    for (const [page,id] of [[1,"valid-1"],[2,"valid-2"]] as const) {
      const response = await worker.fetch(new Request(`https://example.test/api/funcionarios?scope=central&include_zero=true&limit=1&page=${page}`),{PUBLIC_DATA:bucket as never} as never);
      const payload = await response.json() as {data:Array<{id:string}>;meta:{total:number;totalHeadcount:number}};
      expect(response.status).toBe(200);
      expect(payload.meta.total).toBe(2);
      expect(payload.meta.totalHeadcount).toBe(2);
      expect(payload.data.map(row=>row.id)).toEqual([id]);
    }
    expect(bucket.requested).not.toContain(`${root}/service.json`);
  });
  it("aplica las exclusiones también a una búsqueda nominal", async () => {
    const root = "projections/funcionarios-v1";
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: {version:"test",generatedAt:"2026-09-14T00:00:00Z",assets:[],searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]: {totalRows:2,pageSize:2,pages:[{page:1,key:`${root}/page.json`,count:2}],publicationExclusions:{key:`${root}/excluded.json`,count:1},shards:{pe:`${root}/tokens.json`}},
      [`${root}/tokens.json`]: [["persona",[0,1]]], [`${root}/excluded.json`]: [1],
      [`${root}/page.json`]: [{id:"valid",n:"Persona A",p:"2026-07",b:100000},{id:"future",n:"Persona B",p:"2029-01",b:100000}],
    });
    const response=await worker.fetch(new Request("https://example.test/api/funcionarios?q=persona&include_zero=true"),{PUBLIC_DATA:bucket as never} as never);
    const payload=await response.json() as {data:Array<{id:string}>;meta:{total:number}};
    expect(payload.meta.total).toBe(1);
    expect(payload.data.map(row=>row.id)).toEqual(["valid"]);
  });
  it("un índice de exclusión inconsistente no publica una nómina parcialmente validada", async () => {
    const root = "projections/funcionarios-v1";
    const bucket = fakeBucket({
      [`${root}/manifest.json`]: {version:"test",assets:[],searchIndex:{key:`${root}/index.json`}},
      [`${root}/index.json`]: {totalRows:2,pageSize:2,pages:[{page:1,key:`${root}/page.json`,count:2}],publicationExclusions:{key:`${root}/excluded.json`,count:2}},
      [`${root}/excluded.json`]: [1,1],
    });
    const response=await worker.fetch(new Request("https://example.test/api/funcionarios?scope=municipal"),{PUBLIC_DATA:bucket as never} as never);
    expect(response.status).toBe(503);
    expect(bucket.requested).not.toContain(`${root}/page.json`);
  });
  it("no pierde registros centrales cuando una página combinada cruza una página de la fuente", async () => {
    const objects:Record<string,unknown> = {};
    for (const [name,total] of [["funcionarios-v1",2],["funcionarios-central-v1",4]] as const) {
      const root = `projections/${name}`;
      objects[`${root}/manifest.json`] = {version:"test",generatedAt:"2026-09-15T00:00:00Z",assets:[],searchIndex:{key:`${root}/index.json`}};
      objects[`${root}/index.json`] = {totalRows:total,pageSize:10,pages:[{page:1,key:`${root}/page.json`,count:total}],filters:{}};
      objects[`${root}/page.json`] = Array.from({length:total},(_,i)=>({id:`${name}-${i}`,n:`Nombre ${i}`,b:100000,p:"2026-07"}));
    }
    const bucket = fakeBucket(objects);
    const response = await worker.fetch(new Request("https://example.test/api/funcionarios?scope=all&limit=3&page=2&include_zero=true&sortBy=nombre_asc"), { PUBLIC_DATA: bucket as never } as never);
    const payload = await response.json() as {data:Array<{id:string}>;meta:{total:number}};
    expect(payload.meta.total).toBe(6);
    expect(payload.data.map(row=>row.id)).toEqual(["funcionarios-central-v1-1","funcionarios-central-v1-2","funcionarios-central-v1-3"]);
  });
  it("excluye municipales del alcance central leyendo el complemento pequeño verificado", async () => {
    const root = "projections/funcionarios-central-v1/versions/test";
    const bucket = fakeBucket({
      "projections/funcionarios-central-v1/manifest.json": { version: "test", generatedAt: "2026-09-15T00:00:00Z", assets: [], searchIndex: { key: `${root}/search_index.json` } },
      [`${root}/search_index.json`]: { totalRows: 3, pageSize: 3, pages: [{page:1,key:`${root}/page.json`,count:3}], filters: { "tipo:servicio": {key:`${root}/service.json`,count:2}, "tipo:municipalidad": {key:`${root}/municipal.json`,count:1} } },
      [`${root}/municipal.json`]: [1],
      [`${root}/page.json`]: [
        {id:"central-1",n:"Persona Uno",c:"Asesor",ot:"servicio",p:"2026-07",b:100000},
        {id:"municipal-1",n:"Persona Dos",c:"Asesor",ot:"municipalidad",p:"2026-07",b:100000},
        {id:"central-2",n:"Persona Tres",c:"Asesor",ot:"servicio",p:"2026-07",b:100000},
      ],
    });
    const response = await worker.fetch(new Request("https://example.test/api/funcionarios?scope=central&limit=2&include_zero=true"), { PUBLIC_DATA: bucket as never } as never);
    const payload = await response.json() as {data:Array<{id:string}>;meta:{total:number}};
    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(2);
    expect(payload.data.map(row => row.id).sort()).toEqual(["central-1", "central-2"]);
    expect(bucket.requested).not.toContain(`${root}/service.json`);
  });
  it("consulta primero el índice paginado y evita cargar la proyección estática completa", async () => {
    const line = JSON.stringify({
      id: "chilecompra-1",
      sourceId: "chilecompra",
      kind: "contract",
      occurredAt: "2026-06-01",
      data: { title: "Orden de compra", monto_clp: 1000 },
    }) + "\n";
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": { files: [] },
      "catalog/v1/manifest.json": { sources: [{ id: "chilecompra", recordCount: 1 }] },
      "indexes/v1/chilecompra/manifest.json": {
        schemaVersion: 1,
        sourceId: "chilecompra",
        totalRows: 1,
        pageSize: 50,
        recordArchiveKey: "indexes/v1/chilecompra/records.jsonl",
        pages: [{ offset: 0, length: new TextEncoder().encode(line).byteLength }],
      },
      "indexes/v1/chilecompra/records.jsonl": line,
    });

    const response = await listRecordsFromR2(
      new URL("https://example.test/api/v1/records?source=chilecompra&limit=50"),
      { PUBLIC_DATA: bucket as never },
    );
    const payload = await response!.json() as { data: unknown[]; meta: Record<string, unknown> };

    expect(response!.status).toBe(200);
    expect(payload.data).toHaveLength(1);
    expect(payload.meta.sourceBackend).toBe("r2-lake");
    expect(bucket.requested).not.toContain("projections/static-site-v1/manifest.json");
  });

  it("informa como completo un mes oficial sin sesiones y conserva evidencia de cobertura", async () => {
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": {
        generatedAt: "2026-09-24T00:00:00Z",
        sources: [{
          id: "votaciones_senado",
          coverage: {
            confirmedEmptyPeriods: [{
              period: "2026-02",
              kind: "vote",
              reason: "Las legislaturas 373 y 374 no registran sesiones en febrero de 2026.",
              verifiedAt: "2026-09-24",
              evidenceUrls: [
                "https://tramitacion.senado.cl/wspublico/sesiones.php?legislatura=373",
                "https://tramitacion.senado.cl/wspublico/sesiones.php?legislatura=374",
              ],
            }],
          },
        }],
        partitions: [],
      },
    });

    const response = await listRecordsFromR2(
      new URL("https://example.test/api/v1/records?source=votaciones_senado&kind=vote&period=2026-02&limit=10"),
      { PUBLIC_DATA: bucket as never },
    );
    const payload = await response!.json() as { data: unknown[]; meta: Record<string, unknown> };

    expect(response!.status).toBe(200);
    expect(payload.data).toEqual([]);
    expect(payload.meta).toMatchObject({
      total: 0,
      sourceBackend: "r2-lake",
      sourceStatus: "complete",
      expectedRows: 0,
      missingPartitions: 0,
      periodCoverage: "confirmed-empty",
    });
  });

  it("respeta period en una consulta pública de gastos de Senado", async () => {
    const january = gzipJsonl([{ id: "senado-expense-jan", sourceId: "gastos_senado", kind: "expense", occurredAt: "2026-01-15", data: { title: "Enero" } }]);
    const february = gzipJsonl([{ id: "senado-expense-feb", sourceId: "gastos_senado", kind: "expense", occurredAt: "2026-02-15", data: { title: "Febrero" } }]);
    const januaryPartition = {
      sourceId: "gastos_senado", period: "2026-01", recordCount: 1,
      manifestKey: "partitions/gastos_senado/2026/01/manifest.json", checksumSha256: "jan", releaseTag: "test",
      manifest: { projectionChecksumSha256: "projection", artifacts: [{ key: "partitions/gastos_senado/2026/01/records.jsonl.gz", checksumSha256: sha256(january), releaseAssetName: "jan" }] },
    };
    const februaryPartition = {
      sourceId: "gastos_senado", period: "2026-02", recordCount: 1,
      manifestKey: "partitions/gastos_senado/2026/02/manifest.json", checksumSha256: "feb", releaseTag: "test",
      manifest: { projectionChecksumSha256: "projection", artifacts: [{ key: "partitions/gastos_senado/2026/02/records.jsonl.gz", checksumSha256: sha256(february), releaseAssetName: "feb" }] },
    };
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-12T00:00:00Z", partitions: [januaryPartition, februaryPartition] },
      [januaryPartition.manifestKey]: januaryPartition.manifest,
      [februaryPartition.manifestKey]: februaryPartition.manifest,
      "partitions/gastos_senado/2026/01/records.jsonl.gz": january,
      "partitions/gastos_senado/2026/02/records.jsonl.gz": february,
    });

    const response = await listRecordsFromR2(
      new URL("https://example.test/api/v1/records?source=gastos_senado&kind=expense&period=2026-01&limit=10"),
      { PUBLIC_DATA: bucket as never },
    );
    const payload = await response!.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response!.status).toBe(200);
    expect(payload.meta.total).toBe(1);
    expect(payload.data.map((row) => row.id)).toEqual(["senado-expense-jan"]);
  });

  it("excluye el corte retirado de Cámara desde el lake R2 antes de contar", async () => {
    const june = gzipJsonl([{ id: "cam-june", sourceId: "gastos_camara", kind: "expense", occurredAt: "2026-06-15", data: { title: "Junio" } }]);
    const july = gzipJsonl([{ id: "cam-july", sourceId: "gastos_camara", kind: "expense", occurredAt: "2026-07-15", data: { title: "Julio" } }]);
    const makePartition = (period: string, data: ArrayBuffer) => ({
      sourceId: "gastos_camara", period, recordCount: 1,
      manifestKey: `partitions/gastos_camara/${period}/manifest.json`,
      checksumSha256: period,
      manifest: { projectionChecksumSha256: "projection", artifacts: [{ key: `partitions/gastos_camara/${period}/records.jsonl.gz`, checksumSha256: sha256(data), releaseAssetName: period }] },
    });
    const junePartition = makePartition("2026-06", june);
    const julyPartition = makePartition("2026-07", july);
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-27T00:00:00Z", partitions: [junePartition, julyPartition] },
      [junePartition.manifestKey]: junePartition.manifest,
      [julyPartition.manifestKey]: julyPartition.manifest,
      "partitions/gastos_camara/2026-06/records.jsonl.gz": june,
      "partitions/gastos_camara/2026-07/records.jsonl.gz": july,
    });

    const response = await listRecordsFromR2(
      new URL("https://example.test/api/v1/records?source=gastos_camara&kind=expense&limit=10"),
      { PUBLIC_DATA: bucket as never },
    );
    const payload = await response!.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response!.status).toBe(200);
    expect(payload.meta.total).toBe(1);
    expect(payload.data.map((row) => row.id)).toEqual(["cam-june"]);
  });

  it("respeta period en la proyección compacta de gastos", async () => {
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": {
        files: [{ path: "data/lake-subsets/gastos-senado.subset.json", key: "subsets/gastos-senado.json" }],
      },
      "subsets/gastos-senado.json": {
        sourceId: "gastos_senado",
        generatedAt: "2026-09-12T00:00:00Z",
        records: [
          { id: "expense-jan", fecha: "2026-01-15", periodo: "2026-01", nombre: "Senador Enero", item: "ITEM", monto_clp: 1, url: "https://example.test/jan", fuente: "Senado" },
          { id: "expense-feb", fecha: "2026-02-15", periodo: "2026-02", nombre: "Senador Febrero", item: "ITEM", monto_clp: 2, url: "https://example.test/feb", fuente: "Senado" },
        ],
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_senado&kind=expense&period=2026-01&limit=10"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(1);
    expect(payload.data.map((row) => row.id)).toEqual(["expense-jan"]);
  });

  it("consulta el fragmento mensual de gastos sin descargar el histórico completo", async () => {
    const monthPath = "data/lake-subsets/expense-periods/gastos_camara/2026-04.json";
    const monthKey = "subsets/expense-periods/gastos_camara/2026-04.json";
    const fullSubsetKey = "subsets/gastos-camara.json";
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-27T00:00:00Z", sources: [], partitions: [] },
      "projections/static-site-v1/manifest.json": {
        files: [
          { path: "data/lake-subsets/expense-periods/manifest.json", key: "subsets/expense-periods/manifest.json" },
          { path: monthPath, key: monthKey, sourceId: "gastos_camara", period: "2026-04", recordCount: 1 },
          { path: "data/lake-subsets/gastos-camara.subset.json", key: fullSubsetKey },
        ],
      },
      "subsets/expense-periods/manifest.json": {
        schemaVersion: 1,
        dataset: "gastos-operacionales-por-periodo",
        generatedAt: "2026-09-27T00:00:00Z",
        sources: [{
          sourceId: "gastos_camara",
          periods: [{ period: "2026-04", path: monthPath, recordCount: 1 }],
        }],
      },
      [monthKey]: {
        sourceId: "gastos_camara",
        period: "2026-04",
        generatedAt: "2026-09-27T00:00:00Z",
        recordCount: 1,
        records: [
          { id: "expense-april", fecha: "2026-04-10", periodo: "2026-04", nombre: "Diputada Abril", item: "Traslado", monto_clp: 1000, url: "https://example.test/april", fuente: "Cámara" },
        ],
      },
      [fullSubsetKey]: { sourceId: "gastos_camara", records: Array.from({ length: 1000 }, () => ({ id: "historical" })) },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_camara&kind=expense&period=2026-04&limit=10"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string; period: { periodo: string } }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta).toMatchObject({ total: 1, sourceBackend: "r2-months" });
    expect(payload.data.map((row) => [row.id, row.period.periodo])).toEqual([["expense-april", "2026-04"]]);
    expect(bucket.requested).toContain(monthKey);
    expect(bucket.requested).not.toContain(fullSubsetKey);
  });

  it("prioriza fragmentos mensuales sobre el lake en las consultas públicas de gastos", async () => {
    const monthPath = "data/lake-subsets/expense-periods/gastos_camara/2026-06.json";
    const monthKey = "subsets/expense-periods/gastos_camara/2026-06.json";
    const lakeKey = "partitions/gastos_camara/2026/06/records.jsonl.gz";
    const monthlyRow = {
      id: "camera-june-monthly",
      fecha: "2026-06-15",
      periodo: "2026-06",
      nombre: "Diputada Junio",
      item: "Traslado",
      monto_clp: 1000,
      url: "https://example.test/camera-june",
      fuente: "Cámara",
    };
    const lake = gzipJsonl([{
      id: monthlyRow.id,
      sourceId: "gastos_camara",
      kind: "expense",
      occurredAt: monthlyRow.fecha,
      data: { title: monthlyRow.item },
    }]);
    const partitionManifestKey = "partitions/gastos_camara/2026/06/manifest.json";
    const partition = {
      sourceId: "gastos_camara",
      period: "2026-06",
      recordCount: 1,
      manifestKey: partitionManifestKey,
      checksumSha256: "june",
      releaseTag: "test",
      manifest: {
        projectionChecksumSha256: "projection",
        artifacts: [{ key: lakeKey, checksumSha256: sha256(lake), releaseAssetName: "june" }],
      },
    };
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-27T00:00:00Z", partitions: [partition] },
      [partitionManifestKey]: partition.manifest,
      [lakeKey]: lake,
      "projections/static-site-v1/manifest.json": {
        files: [
          { path: "data/lake-subsets/expense-periods/manifest.json", key: "subsets/expense-periods/manifest.json" },
          { path: monthPath, key: monthKey, sourceId: "gastos_camara", period: "2026-06", recordCount: 1 },
        ],
      },
      "subsets/expense-periods/manifest.json": {
        schemaVersion: 1,
        dataset: "gastos-operacionales-por-periodo",
        generatedAt: "2026-09-27T00:00:00Z",
        sources: [{ sourceId: "gastos_camara", periods: [{ period: "2026-06", path: monthPath, recordCount: 1 }] }],
      },
      [monthKey]: {
        sourceId: "gastos_camara",
        period: "2026-06",
        recordCount: 1,
        records: [monthlyRow],
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_camara&kind=expense&period=2026-06&limit=10"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta).toMatchObject({ total: 1, sourceBackend: "r2-months" });
    expect(payload.data.map((row) => row.id)).toEqual([monthlyRow.id]);
    expect(bucket.requested).not.toContain(lakeKey);
  });

  it("pagina el histórico por mes y no descarga meses anteriores al completar la página", async () => {
    const julyPath = "data/lake-subsets/expense-periods/gastos_senado/2026-07.json";
    const junePath = "data/lake-subsets/expense-periods/gastos_senado/2026-06.json";
    const julyKey = "subsets/expense-periods/senado-2026-07.json";
    const juneKey = "subsets/expense-periods/senado-2026-06.json";
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-27T00:00:00Z", sources: [], partitions: [] },
      "projections/static-site-v1/manifest.json": {
        files: [
          { path: "data/lake-subsets/expense-periods/manifest.json", key: "subsets/expense-periods/manifest.json" },
          { path: julyPath, key: julyKey, sourceId: "gastos_senado", period: "2026-07", recordCount: 2 },
          { path: junePath, key: juneKey, sourceId: "gastos_senado", period: "2026-06", recordCount: 2 },
        ],
      },
      "subsets/expense-periods/manifest.json": {
        schemaVersion: 1,
        dataset: "gastos-operacionales-por-periodo",
        generatedAt: "2026-09-27T00:00:00Z",
        sources: [{ sourceId: "gastos_senado", periods: [
          { period: "2026-07", path: julyPath, recordCount: 2 },
          { period: "2026-06", path: junePath, recordCount: 2 },
        ] }],
      },
      [julyKey]: { sourceId: "gastos_senado", period: "2026-07", recordCount: 2, records: [
        { id: "july-2", fecha: "2026-07-15", periodo: "2026-07", nombre: "Senador", item: "Viaje", monto_clp: 200, url: "https://example.test/july-2", fuente: "Senado" },
        { id: "july-1", fecha: "2026-07-10", periodo: "2026-07", nombre: "Senador", item: "Viaje", monto_clp: 100, url: "https://example.test/july-1", fuente: "Senado" },
      ] },
      [juneKey]: { sourceId: "gastos_senado", period: "2026-06", recordCount: 2, records: [
        { id: "june-2", fecha: "2026-06-15", periodo: "2026-06", nombre: "Senador", item: "Viaje", monto_clp: 20, url: "https://example.test/june-2", fuente: "Senado" },
        { id: "june-1", fecha: "2026-06-10", periodo: "2026-06", nombre: "Senador", item: "Viaje", monto_clp: 10, url: "https://example.test/june-1", fuente: "Senado" },
      ] },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_senado&kind=expense&limit=1"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta).toMatchObject({ total: 4, sourceBackend: "r2-months" });
    expect(payload.data.map((row) => row.id)).toEqual(["july-2"]);
    expect(bucket.requested).toContain(julyKey);
    expect(bucket.requested).not.toContain(juneKey);
  });

  it("retira los períodos observados no válidos de gastos de Cámara antes del total", async () => {
    const bucket = fakeBucket({
      "projections/static-site-v1/manifest.json": {
        files: [{ path: "data/lake-subsets/gastos-camara.subset.json", key: "subsets/gastos-camara.json" }],
      },
      "subsets/gastos-camara.json": {
        sourceId: "gastos_camara",
        generatedAt: "2026-09-27T00:00:00Z",
        records: [
          { id: "expense-june", fecha: "2026-06-15", periodo: "2026-06", nombre: "Diputado Junio", item: "ITEM", monto_clp: 1, url: "https://example.test/june", fuente: "Cámara" },
          { id: "expense-july", fecha: "2026-07-15", periodo: "2026-07", nombre: "Diputado Julio", item: "ITEM", monto_clp: 0, url: "https://example.test/july", fuente: "Cámara" },
          { id: "expense-august", fecha: "2026-08-15", periodo: "2026-08", nombre: "Diputado Agosto", item: "ITEM", monto_clp: 0, url: "https://example.test/august", fuente: "Cámara" },
        ],
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_camara&kind=expense&limit=10"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(1);
    expect(payload.data.map((row) => row.id)).toEqual(["expense-june"]);
  });

  it("usa la respuesta R2 ya filtrada sin volver a descargar el subconjunto de gastos", async () => {
    const subsetKey = "subsets/gastos-camara.json";
    const bucket = fakeBucket({
      "catalog/v1/manifest.json": { generatedAt: "2026-09-27T00:00:00Z", sources: [], partitions: [] },
      "projections/static-site-v1/manifest.json": {
        files: [{ path: "data/lake-subsets/gastos-camara.subset.json", key: subsetKey }],
      },
      [subsetKey]: {
        sourceId: "gastos_camara",
        generatedAt: "2026-09-27T00:00:00Z",
        records: [
          { id: "expense-april", fecha: "2026-04-10", periodo: "2026-04", nombre: "Diputada Abril", item: "Traslado", monto_clp: 1000, url: "https://example.test/april", fuente: "Cámara" },
          { id: "expense-may", fecha: "2026-05-10", periodo: "2026-05", nombre: "Diputada Mayo", item: "Traslado", monto_clp: 2000, url: "https://example.test/may", fuente: "Cámara" },
        ],
      },
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/v1/records?source=gastos_camara&kind=expense&period=2026-04&limit=10"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string; period: { periodo: string } }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta).toMatchObject({ total: 1, sourceBackend: "r2" });
    expect(payload.data.map((row) => [row.id, row.period.periodo])).toEqual([["expense-april", "2026-04"]]);
    expect(bucket.requested.filter((key) => key === subsetKey)).toHaveLength(1);
  });

  it("omite palabras vacías nacionales y consulta ambas nóminas sin cargar su shard gigante", async () => {
    const municipalVersion = "municipal-test";
    const centralVersion = "central-test";
    const municipalManifest = {
      version: municipalVersion,
      generatedAt: "2026-09-15T00:00:00Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-v1/versions/${municipalVersion}/search_index.json` },
    };
    const centralManifest = {
      version: centralVersion,
      generatedAt: "2026-09-15T00:00:00Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-central-v1/versions/${centralVersion}/search_index.json` },
    };
    const makeIndex = (root: string, version: string, rowKey: string) => ({
      totalRows: 1,
      pageSize: 10,
      pages: [{ page: 1, key: `${root}/versions/${version}/search_index/p-0001.json`, count: 1 }],
      shards: { lu: `${root}/versions/${version}/search_index/lu-001.json` },
      filters: {},
      rowKey,
    });
    const municipalIndex = makeIndex("projections/funcionarios-v1", municipalVersion, "municipal-row");
    const centralIndex = makeIndex("projections/funcionarios-central-v1", centralVersion, "central-row");
    const bucket = fakeBucket({
      "projections/funcionarios-v1/manifest.json": municipalManifest,
      "projections/funcionarios-central-v1/manifest.json": centralManifest,
      [municipalManifest.searchIndex.key]: municipalIndex,
      [centralManifest.searchIndex.key]: centralIndex,
      "projections/funcionarios-v1/versions/municipal-test/search_index/lu-001.json": [["lucy", [0]]],
      "projections/funcionarios-central-v1/versions/central-test/search_index/lu-001.json": [["lucy", [0]]],
      "projections/funcionarios-v1/versions/municipal-test/search_index/p-0001.json": [{ id: "municipal-row", n: "Lucy Depablos Chacon", c: "Asesora", o: "Municipalidad" }],
      "projections/funcionarios-central-v1/versions/central-test/search_index/p-0001.json": [{ id: "central-row", n: "Lucy Depablos Chacon", c: "Asesora", o: "Servicio público" }],
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/funcionarios?scope=all&query=Lucy%20de&include_zero=true&limit=20"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.meta.total).toBe(2);
    expect(payload.data.map((row) => row.id).sort()).toEqual(["central-row", "municipal-row"]);
    expect(bucket.requested.some((key) => key.includes("/de-"))).toBe(false);
  });

  it("no vuelve a leer la misma página R2 al combinar la primera página nacional", async () => {
    const municipalVersion = "municipal-first-page";
    const centralVersion = "central-first-page";
    const municipalManifest = {
      version: municipalVersion,
      generatedAt: "2026-09-15T00:00:00Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-v1/versions/${municipalVersion}/search_index.json` },
    };
    const centralManifest = {
      version: centralVersion,
      generatedAt: "2026-09-15T00:00:00Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-central-v1/versions/${centralVersion}/search_index.json` },
    };
    const makeIndex = (root: string, version: string, rowKey: string) => ({
      totalRows: 1,
      pageSize: 10,
      pages: [{ page: 1, key: `${root}/versions/${version}/search_index/p-0001.json`, count: 1 }],
      shards: { lu: `${root}/versions/${version}/search_index/lu-001.json` },
      filters: {},
      rowKey,
    });
    const municipalIndex = makeIndex("projections/funcionarios-v1", municipalVersion, "municipal-row");
    const centralIndex = makeIndex("projections/funcionarios-central-v1", centralVersion, "central-row");
    const bucket = fakeBucket({
      "projections/funcionarios-v1/manifest.json": municipalManifest,
      "projections/funcionarios-central-v1/manifest.json": centralManifest,
      [municipalManifest.searchIndex.key]: municipalIndex,
      [centralManifest.searchIndex.key]: centralIndex,
      "projections/funcionarios-v1/versions/municipal-first-page/search_index/lu-001.json": [["lucy", [0]]],
      "projections/funcionarios-central-v1/versions/central-first-page/search_index/lu-001.json": [["lucy", [0]]],
      "projections/funcionarios-v1/versions/municipal-first-page/search_index/p-0001.json": [{ id: "municipal-row", n: "Lucy Depablos Chacon", c: "Asesora", o: "Municipalidad" }],
      "projections/funcionarios-central-v1/versions/central-first-page/search_index/p-0001.json": [{ id: "central-row", n: "Lucy Depablos Chacon", c: "Asesora", o: "Servicio público" }],
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/funcionarios?scope=all&query=Lucy&include_zero=true&limit=20&page=1"),
      { PUBLIC_DATA: bucket as never } as never,
    );

    expect(response.status).toBe(200);
    const counts = new Map<string, number>();
    for (const key of bucket.requested) counts.set(key, (counts.get(key) ?? 0) + 1);
    for (const key of [
      "projections/funcionarios-v1/manifest.json",
      municipalManifest.searchIndex.key,
      "projections/funcionarios-v1/versions/municipal-first-page/search_index/lu-001.json",
      "projections/funcionarios-v1/versions/municipal-first-page/search_index/p-0001.json",
      "projections/funcionarios-central-v1/manifest.json",
      centralManifest.searchIndex.key,
      "projections/funcionarios-central-v1/versions/central-first-page/search_index/lu-001.json",
      "projections/funcionarios-central-v1/versions/central-first-page/search_index/p-0001.json",
    ]) expect(counts.get(key)).toBe(1);
  });

  it("conserva la nómina municipal si la nómina central falla en una búsqueda combinada", async () => {
    const version = "municipal-only";
    const manifest = {
      version,
      generatedAt: "2026-09-15T00:00:00Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-v1/versions/${version}/search_index.json` },
    };
    const index = {
      totalRows: 1,
      pageSize: 10,
      pages: [{ page: 1, key: `projections/funcionarios-v1/versions/${version}/search_index/p-0001.json`, count: 1 }],
      shards: { lu: `projections/funcionarios-v1/versions/${version}/search_index/lu-001.json` },
      filters: {},
    };
    const bucket = fakeBucket({
      "projections/funcionarios-v1/manifest.json": manifest,
      [manifest.searchIndex.key]: index,
      [`projections/funcionarios-v1/versions/${version}/search_index/lu-001.json`]: [["lucy", [0]]],
      [`projections/funcionarios-v1/versions/${version}/search_index/p-0001.json`]: [{ id: "municipal-row", n: "Lucy Depablos Chacon", c: "Asesora", o: "Municipalidad" }],
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/funcionarios?scope=all&query=Lucy&include_zero=true&limit=20"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.data.map((row) => row.id)).toEqual(["municipal-row"]);
  });

  it("no expone períodos CPLT posteriores al corte del manifiesto", async () => {
    const version = "central-period-guard";
    const manifest = {
      version,
      generatedAt: "2026-09-14T03:51:42.634Z",
      assets: [],
      searchIndex: { key: `projections/funcionarios-central-v1/versions/${version}/search_index.json` },
    };
    const bucket = fakeBucket({
      "projections/funcionarios-central-v1/manifest.json": manifest,
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/funcionarios?scope=central&periodo=2121-01&limit=20"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: unknown[]; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.data).toEqual([]);
    expect(payload.meta.total).toBe(0);
    expect(bucket.requested).toEqual(["projections/funcionarios-central-v1/manifest.json"]);
  });

  it("blinda el alcance central contra filas municipales del release anterior", async () => {
    const version = "central-runtime-scope";
    const root = `projections/funcionarios-central-v1/versions/${version}`;
    const manifest = {
      version,
      generatedAt: "2026-09-14T03:51:42.634Z",
      assets: [],
      searchIndex: { key: `${root}/search_index.json` },
    };
    const index = {
      totalRows: 2,
      pageSize: 10,
      pages: [{ page: 1, key: `${root}/search_index/p-0001.json`, count: 2 }],
      shards: { lu: `${root}/search_index/lu-001.json` },
      filters: {
        "tipo:servicio": { key: `${root}/search_index/filter-service.json`, count: 1 },
        "tipo:municipalidad": { key: `${root}/search_index/filter-municipal.json`, count: 1 },
      },
    };
    const bucket = fakeBucket({
      "projections/funcionarios-central-v1/manifest.json": manifest,
      [manifest.searchIndex.key]: index,
      [`${root}/search_index/lu-001.json`]: [["lucy", [0, 1]]],
      [`${root}/search_index/filter-service.json`]: [0],
      [`${root}/search_index/filter-municipal.json`]: [1],
      [`${root}/search_index/p-0001.json`]: [
        { id: "central-row", n: "Lucy Servicio", c: "Asesora", o: "Ministerio", ot: "servicio_publico", b: 1000000 },
        { id: "municipal-row", n: "Lucy Municipalidad", c: "Asesora", o: "Municipalidad", ot: "municipalidad", b: 900000 },
      ],
    });

    const response = await worker.fetch(
      new Request("https://example.test/api/funcionarios?scope=central&query=Lucy&include_zero=true&limit=20"),
      { PUBLIC_DATA: bucket as never } as never,
    );
    const payload = await response.json() as { data: Array<{ id: string }>; meta: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(payload.data.map((row) => row.id)).toEqual(["central-row"]);
    expect(payload.meta.total).toBe(1);
    expect(payload.meta.totalHeadcount).toBe(1);
    expect(bucket.requested).toContain(`${root}/search_index/filter-service.json`);
    expect(bucket.requested).not.toContain(`${root}/search_index/filter-municipal.json`);
  });
});
