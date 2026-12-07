/* Bundles the `spark` command (packages/spark-cli) with the app's agent engine into one file. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export async function buildCli() {
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  await build({
    absWorkingDir: root,
    entryPoints: ["packages/spark-cli/src/main.ts"],
    outfile: "packages/spark-cli/dist/spark.mjs",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    charset: "utf8",
    tsconfig: "tsconfig.json",
    // the app reads the version from here, so that it never puts an older one in its place
    banner: { js: `#!/usr/bin/env node\n/* spark ${version} */` },
    define: { __VERSION__: JSON.stringify(version) },
    logLevel: "warning",
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildCli();
