import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("separación de workflows Pages", () => {
  it("valida la proyección y los subsets de ChileCompra antes de escribir el release R2", () => {
    const workflow = readFileSync(resolve(process.cwd(), "../.github/workflows/etl-chilecompra.yml"), "utf8");
    const qualityGate = workflow.indexOf("npm run check:static-input-quality");
    const lakePublish = workflow.indexOf("npm run data:publish");

    expect(qualityGate).toBeGreaterThanOrEqual(0);
    expect(lakePublish).toBeGreaterThan(qualityGate);
  });

  it("separa el estado de Pages del Worker API para evitar bloqueos SQLite", () => {
    for (const file of ["pages-ui-refresh.yml", "build-e2e.yml"]) {
      const workflow = readFileSync(resolve(process.cwd(), "../.github/workflows", file), "utf8");
      const pagesCommand = workflow.split("\n").find(line => line.includes("wrangler pages dev out"));
      expect(pagesCommand).toContain("--persist-to .wrangler/pages-test-state");
    }
  });
  it("envía cambios de código a UI y reserva el refresco estático push para datos", () => {
    const staticRefresh = readFileSync(resolve(process.cwd(), "../.github/workflows/pages-static-refresh.yml"), "utf8");
    const uiRefresh = readFileSync(resolve(process.cwd(), "../.github/workflows/pages-ui-refresh.yml"), "utf8");

    expect(staticRefresh).not.toContain('      - "transparencia-app/lib/**"');
    expect(staticRefresh).not.toContain('      - "transparencia-app/scripts/**"');
    expect(uiRefresh).toContain('      - "transparencia-app/lib/**"');
    expect(uiRefresh).toContain('      - "transparencia-app/scripts/**"');
    expect(staticRefresh).toContain("workflow_run:");
    expect(staticRefresh).toContain("name: Regenerar salud de fuentes desde el snapshot publicado");
    expect(staticRefresh).toContain("run: npm run data:health");
    expect(uiRefresh).toContain("name: Regenerar salud de fuentes desde el snapshot publicado");
    expect(uiRefresh).toContain("run: npm run data:health");
    for (const workflow of [staticRefresh, uiRefresh]) {
      expect(workflow).toContain("name: Reaplicar catálogo R2 canónico después de la caché");
      expect(workflow).toContain("EXPECTED_CATALOG_SHA256");
      expect(workflow).toContain("catalog/v1/manifest.json");
      expect(workflow).toContain("sha256sum data/lake/catalog/v1/manifest.json");
      expect(workflow).toContain("catalog_sha256=${catalogSha256}\\n");
      expect(workflow).not.toContain("catalog_sha256=${catalogSha256}\\\\n");
    }
  });

  it("fija cada build de interfaz al release canónico vigente de transferencias", () => {
    const uiRefresh = readFileSync(resolve(process.cwd(), "../.github/workflows/pages-ui-refresh.yml"), "utf8");

    expect(uiRefresh).toContain("projections/transferencias-v1/manifest.json");
    expect(uiRefresh).toContain('".ci-data-version/transfer-api-manifest.json"');
    expect(uiRefresh).toContain("name: Hidratar release API canónico de transferencias para Pages");
    expect(uiRefresh).toContain("scripts/hydrate-transfer-api-release.mjs");
    expect(uiRefresh).toContain("TRANSFER_STATIC_CANONICAL_MANIFEST_FILE=");
    expect(uiRefresh).toContain("id: transfer-release-cache");
    expect(uiRefresh).toContain("pages-ui-transfer-release-v1-");
    expect(uiRefresh).toContain("transparencia-app/public/data/transferencias");
    expect(uiRefresh).toContain("if: steps.transfer-release-cache.outputs.cache-hit != 'true'");
    expect(uiRefresh).toContain("name: Verificar coherencia con el release API de R2");
    expect(uiRefresh).toContain("scripts/verify-transfer-r2-consistency.mjs");
  });

  it("Movimientos nunca vuelve al snapshot del commit si falla R2", () => {
    const workflow = readFileSync(resolve(process.cwd(), "../.github/workflows/etl-movimientos.yml"), "utf8");
    expect(workflow).toContain("--manifest-file .ci-movimientos/static-site-manifest.json");
    expect(workflow).toContain("--required-files data/movimientos.json");
    expect(workflow).not.toContain("No hay manifest estático en R2; se usa el baseline versionado");
    expect(workflow).not.toContain("repair_reconciled");
  });

  it("un build ui-only no adopta una proyección más nueva que su ReleaseSet", () => {
    const uiRefresh = readFileSync(resolve(process.cwd(), "../.github/workflows/pages-ui-refresh.yml"), "utf8");

    expect(uiRefresh).not.toContain("projections/personal-apoyo-v1");
    expect(uiRefresh).not.toContain("verify-personal-apoyo-release.mjs");
    expect(uiRefresh).toContain("--required-files data/personal-apoyo.json");
    expect(uiRefresh).toContain("--only-files data/personal-apoyo.json");
  });
});
