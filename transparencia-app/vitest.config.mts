import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      {
        find: "@/lib/snapshot",
        replacement: path.resolve(projectRoot, "fixtures/snapshot-test.ts"),
      },
      {
        find: "@",
        replacement: path.resolve(projectRoot),
      },
    ],
  },
  test: {
    include: ["scripts/movimientos-reconciliation.test.mjs","scripts/normative-monitor.test.mjs","components/dashboard/explorer/**/*.test.ts", "lib/**/*.test.ts", "lib/data-quality-reconciliation.test.mjs", "workers/**/*.test.ts", "scripts/static-site-inputs.test.mjs", "scripts/static-input-pool.test.mjs", "scripts/expense-release.test.mjs", "scripts/reviewed-expenses.test.mjs", "scripts/movimientos-pipeline.test.mjs", "scripts/etl-expenses-local.test.mjs", "scripts/etl-infolobby-workflow.test.mjs", "scripts/cplt-static-assets.test.mjs", "scripts/etl/transfer-release-cutoff.test.mjs", "scripts/etl/transfer-materialization.test.mjs", "scripts/etl/ranged-csv-source.test.mjs", "scripts/etl/latest-cplt-record-store.test.mjs", "scripts/etl/cplt-source-freshness.test.mjs", "scripts/etl/cplt-scope.test.mjs", "scripts/etl/incremental-window.test.mjs", "scripts/etl/camara-history.test.mjs", "scripts/etl/materialize-incremental.test.mjs", "scripts/etl/expense-window.test.mjs", "scripts/etl/senado-expense-periods.test.mjs", "scripts/etl/senado-support.test.mjs", "scripts/etl/remuneraciones-38bis-parliamentary.test.mjs", "scripts/etl/personal-apoyo-release.test.mjs", "scripts/etl/camara-request-headers.test.mjs", "scripts/etl/dipres-entity-fallback.test.mjs", "scripts/d1-post-reset-preflight.test.mjs", "scripts/d1-materialization-policy.test.mjs", "scripts/landing-summary.test.mjs", "scripts/etl/connectors/**/*.test.mjs"],
  },
});
