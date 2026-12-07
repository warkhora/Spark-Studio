/* The spark command on its own, for people without the desktop app → release/cli/
     spark.mjs, spark.mjs.sha256   the whole program in one file (install.ps1, install.sh, spark update)
     spark-cli.tgz                 the same as an npm package */
import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCli } from "./build-cli.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "release", "cli");
const pkg = path.join(out, "package");

await buildCli();
rmSync(out, { recursive: true, force: true });
mkdirSync(pkg, { recursive: true });
const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const { description, engines } = JSON.parse(readFileSync(path.join(root, "packages/spark-cli/package.json"), "utf8"));
const code = readFileSync(path.join(root, "packages/spark-cli/dist/spark.mjs"));

writeFileSync(path.join(out, "spark.mjs"), code);
writeFileSync(path.join(out, "spark.mjs.sha256"), `${createHash("sha256").update(code).digest("hex")}  spark.mjs\n`);

writeFileSync(path.join(pkg, "spark.mjs"), code, { mode: 0o755 });
copyFileSync(path.join(root, "packages/spark-cli/README.md"), path.join(pkg, "README.md"));
writeFileSync(
  path.join(pkg, "package.json"),
  `${JSON.stringify({ name: "@warkhora/spark-cli", version, description, type: "module", bin: { spark: "spark.mjs" }, files: ["spark.mjs"], engines, homepage: "https://sparkstudioai.vercel.app", repository: { type: "git", url: "git+https://github.com/warkhora/Spark-Studio.git" } }, null, 2)}\n`
);
const name = execSync("npm pack --silent", { cwd: pkg, encoding: "utf8" }).trim().split("\n").pop();
renameSync(path.join(pkg, name), path.join(out, "spark-cli.tgz"));
rmSync(pkg, { recursive: true });
console.log(`spark ${version} → release/cli`);
