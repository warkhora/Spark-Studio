#!/usr/bin/env node
// Spark Studio's native 3D renderer (native/spark-rt, Windows only).
//   node scripts/native.mjs fetch   downloads NVIDIA's Streamline SDK (pinned version and SHA-256)
//                                   into native/third_party/streamline. Nothing from NVIDIA is kept in git.
//   node scripts/native.mjs build   fetch, then build native/bin/spark-rt.exe with CMake + MSVC
// On macOS and Linux both say so and exit cleanly: the app uses the in-app WebGL renderer there.
// SPARK_SL_ZIP=<path> uses an already downloaded copy of the SDK zip (still checked against the hash).
import { createHash } from "node:crypto";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SL = {
  version: "2.14.16",
  url: "https://github.com/NVIDIA-RTX/Streamline/releases/download/v2.14.16/streamline-sdk-v2.14.16.zip",
  sha256: "32041e51db0cab709a271b72a352281b690c2abbd669a827809401a5dd23956b",
};
const DEST = join(ROOT, "native", "third_party", "streamline");
const STAMP = join(DEST, ".sdk");
// what spark-rt loads at run time, with the license files that have to travel with them
const RUNTIME = [
  "sl.interposer.dll", "sl.common.dll", "sl.dlss.dll", "sl.dlss_d.dll", "sl.dlss_g.dll", "sl.reflex.dll", "sl.pcl.dll",
  "nvngx_dlss.dll", "nvngx_dlssd.dll", "nvngx_dlssg.dll", "nvngx_dlss.license.txt", "reflex.license.txt",
];

const log = (s) => console.log(`[native] ${s}`);
const windows = process.platform === "win32";

async function sha256(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

async function fetchSdk() {
  if (!windows) return log("the native renderer is Windows only: nothing to fetch here");
  if (existsSync(STAMP) && readFileSync(STAMP, "utf8").trim() === `${SL.version} ${SL.sha256}` && existsSync(join(DEST, "include", "sl.h")))
    return log(`Streamline ${SL.version} is already in native/third_party/streamline`);

  let zip = process.env.SPARK_SL_ZIP;
  if (!zip) {
    zip = join(tmpdir(), `streamline-sdk-v${SL.version}.zip`);
    if (!existsSync(zip) || (await sha256(zip)) !== SL.sha256) {
      log(`downloading Streamline ${SL.version} from NVIDIA's GitHub releases`);
      const res = await fetch(SL.url, { redirect: "follow" });
      if (!res.ok || !res.body) throw new Error(`download failed: ${res.status} ${res.statusText}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
    }
  }
  const got = await sha256(zip);
  if (got !== SL.sha256) {
    if (!process.env.SPARK_SL_ZIP) rmSync(zip, { force: true });
    throw new Error(`the Streamline download doesn't match its pinned SHA-256 (got ${got})`);
  }
  log("SHA-256 checks out");

  const out = join(tmpdir(), `spark-streamline-${process.pid}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Windows' own tar (bsdtar) reads zip files; a GNU tar earlier on PATH (Git Bash) doesn't
  const winTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const tar = spawnSync(existsSync(winTar) ? winTar : "tar", ["-xf", zip, "-C", out], { stdio: "inherit" });
  if (tar.status !== 0) throw new Error("couldn't unpack the Streamline zip (tar)");

  rmSync(DEST, { recursive: true, force: true });
  mkdirSync(join(DEST, "bin"), { recursive: true });
  mkdirSync(join(DEST, "lib", "x64"), { recursive: true });
  cpSync(join(out, "include"), join(DEST, "include"), { recursive: true });
  cpSync(join(out, "lib", "x64", "sl.interposer.lib"), join(DEST, "lib", "x64", "sl.interposer.lib"));
  for (const f of RUNTIME) cpSync(join(out, "bin", "x64", f), join(DEST, "bin", f));
  cpSync(join(out, "license.txt"), join(DEST, "streamline.license.txt"));
  cpSync(join(out, "3rd-party-licenses.md"), join(DEST, "3rd-party-licenses.md"));
  rmSync(out, { recursive: true, force: true });
  writeFileSync(STAMP, `${SL.version} ${SL.sha256}\n`);
  log(`Streamline ${SL.version} is ready`);
}

function findCmake() {
  if (process.env.CMAKE) return process.env.CMAKE;
  if (spawnSync("cmake", ["--version"], { stdio: "ignore" }).status === 0) return "cmake";
  // the CMake that comes with Visual Studio
  const vswhere = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  if (existsSync(vswhere)) {
    const r = spawnSync(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"], { encoding: "utf8" });
    const vs = r.stdout?.trim().split(/\r?\n/)[0];
    const cmake = vs && join(vs, "Common7", "IDE", "CommonExtensions", "Microsoft", "CMake", "CMake", "bin", "cmake.exe");
    if (cmake && existsSync(cmake)) return cmake;
  }
  throw new Error("CMake wasn't found. Install Visual Studio (or Build Tools) with the C++ desktop workload, or put cmake on PATH");
}

async function build() {
  if (!windows) return log("the native renderer is Windows only: skipping (the in-app WebGL renderer is used here)");
  await fetchSdk();
  const cmake = findCmake();
  const src = join(ROOT, "native", "spark-rt"), dir = join(ROOT, "native", "build");
  const run = (args) => {
    const r = spawnSync(cmake, args, { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`cmake ${args[0]} failed`);
  };
  run(["-S", src, "-B", dir, "-A", "x64"]);
  run(["--build", dir, "--config", "Release", "--parallel"]);
  const exe = join(ROOT, "native", "bin", "spark-rt.exe");
  if (!existsSync(exe)) throw new Error("the build finished without native/bin/spark-rt.exe");
  for (const f of [...RUNTIME, "spark-rt.exe", "streamline.license.txt", "streamline-3rd-party-licenses.md"])
    if (!existsSync(join(ROOT, "native", "bin", f))) throw new Error(`native/bin is missing ${f}`);
  log("native/bin/spark-rt.exe is built");
}

const cmd = process.argv[2];
const jobs = { fetch: fetchSdk, build };
if (!jobs[cmd]) {
  console.error("usage: node scripts/native.mjs fetch|build");
  process.exit(2);
}
jobs[cmd]().catch((e) => {
  console.error(`[native] ${e.message}`);
  process.exit(1);
});
