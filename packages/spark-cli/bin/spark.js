#!/usr/bin/env node
/* Runs the bundled CLI, building it first when this is a fresh checkout. */
import { existsSync } from "node:fs";

const bundle = new URL("../dist/spark.mjs", import.meta.url);
if (!existsSync(bundle)) {
  try {
    await (await import("../../../scripts/build-cli.mjs")).buildCli();
  } catch (e) {
    console.error(`The spark command hasn't been built yet. In the Spark Studio folder, run:\n\n  npm install\n  npm run cli:build\n\n(${e.message})`);
    process.exit(1);
  }
}
await import(bundle.href);
