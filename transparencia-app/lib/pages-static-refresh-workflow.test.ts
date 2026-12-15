import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("workflow de refresco de Pages", () => {
  const workflow = readFileSync(resolve(import.meta.dirname, "../../.github/workflows/pages-static-refresh.yml"), "utf8");

  it("usa el código de la rama desplegada y no el commit antiguo del ETL", () => {
    expect(workflow).toContain("ref: ${{ github.ref_name }}");
    expect(workflow).not.toContain("github.event.workflow_run.head_sha");
  });
  it("no permite que un no-op posterior cancele una promoción activa", () => {
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("needs: refresh-decision");
    expect(workflow).toContain("if: needs.refresh-decision.outputs.refresh == 'true'");
  });
  it("publica la proyección de personal de apoyo y refija el release antes de construir", () => {
    const hydration = workflow.indexOf("name: Rehidratar Personal de Apoyo desde el release vigente de R2");
    const publish = workflow.indexOf("npm run data:publish:static -- --files data/personal-apoyo.json,data/lake-subsets/personal-apoyo.subset.json");
    const repin = workflow.indexOf("--release-set-file .ci-data-version/release-set.json", publish);
    const build = workflow.indexOf("Construir Pages estático");

    expect(hydration).toBeGreaterThanOrEqual(0);
    expect(publish).toBeGreaterThan(hydration);
    expect(repin).toBeGreaterThan(publish);
    expect(build).toBeGreaterThan(repin);
  });
});
