#!/usr/bin/env node
// Spark Studio's native 3D renderer (native/spark-rt, Windows only).
//   node scripts/native.mjs fetch   downloads NVIDIA's Real-Time Denoisers (NRD 4.18) and what its
//                                   build uses (NVIDIA's ShaderMake and MathLib, Microsoft's DXC),
//                                   each at a pinned version and SHA-256, into native/third_party.
//                                   Nothing from NVIDIA is kept in git.
//   node scripts/native.mjs build   fetch, then build native/bin/spark-rt.exe with CMake + MSVC
// On macOS and Linux both say so and exit cleanly: the app uses the in-app WebGL renderer there.
import { createHash } from "node:crypto";
import { cpSync, createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const THIRD_PARTY = join(ROOT, "native", "third_party");
// dir: where it goes in native/third_party; top: the folder inside the zip ("" = none)
const DEPS = [
  {
    name: "NVIDIA NRD 4.18.0",
    dir: "nrd",
    url: "https://github.com/NVIDIA-RTX/NRD/archive/8f12a22fc90e6a3c7f5da4c9c3103633c842963a.zip",
    sha256: "7dda88a615d549b5cad0f24db8ef2bb04a04a7f863a8cac71ecb1a58f2374eed",
    top: "NRD-8f12a22fc90e6a3c7f5da4c9c3103633c842963a",
    check: "Include/NRD.h",
  },
  {
    name: "NVIDIA ShaderMake (NRD's shader build tool)",
    dir: "shadermake",
    url: "https://github.com/NVIDIA-RTX/ShaderMake/archive/3f01623a76b092ac127d2debd79a672f55d77665.zip",
    sha256: "becdd4593f09f42b191c3a9579569d6497869ad624fdb0275f7708508bfcadd7",
    top: "ShaderMake-3f01623a76b092ac127d2debd79a672f55d77665",
    check: "CMakeLists.txt",
  },
  {
    name: "NVIDIA MathLib v11",
    dir: "mathlib",
    url: "https://github.com/NVIDIA-RTX/MathLib/archive/f8a21ea27028f34864f725f65b260a9384d75acb.zip",
    sha256: "3080bbcdab652250f6bf282cb26cfc75ba89c5bedf221ad13eabde2ab029fa0e",
    top: "MathLib-f8a21ea27028f34864f725f65b260a9384d75acb",
    check: "CMakeLists.txt",
  },
  {
    name: "Microsoft DXC 1.9.2609 (compiles NRD's shaders)",
    dir: "dxc",
    url: "https://github.com/microsoft/DirectXShaderCompiler/releases/download/v1.9.2609/dxc_2026_09_29.zip",
    sha256: "ad31b1fc8443175d204f77a611fdb3ef2ec42759bdc2f1167368de24a4a7e7f1",
    top: "",
    check: "bin/x64/dxc.exe",
  },
];

const log = (s) => console.log(`[native] ${s}`);
const windows = process.platform === "win32";

async function sha256(file) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

async function fetchOne(dep) {
  const dest = join(THIRD_PARTY, dep.dir);
  const stamp = join(dest, ".pinned");
  if (existsSync(stamp) && readFileSync(stamp, "utf8").trim() === dep.sha256 && existsSync(join(dest, dep.check)))
    return log(`${dep.name} is already in native/third_party/${dep.dir}`);
  const zip = join(tmpdir(), `spark-${dep.dir}-${dep.sha256.slice(0, 16)}.zip`);
  if (!existsSync(zip) || (await sha256(zip)) !== dep.sha256) {
    log(`downloading ${dep.name}`);
    const res = await fetch(dep.url, { redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`download of ${dep.name} failed: ${res.status} ${res.statusText}`);
    await pipeline(Readable.fromWeb(res.body), createWriteStream(zip));
  }
  const got = await sha256(zip);
  if (got !== dep.sha256) {
    rmSync(zip, { force: true });
    throw new Error(`the ${dep.name} download doesn't match its pinned SHA-256 (got ${got})`);
  }
  const out = join(tmpdir(), `spark-${dep.dir}-${process.pid}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // Windows' own tar (bsdtar) reads zip files; a GNU tar earlier on PATH (Git Bash) doesn't
  const winTar = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const tar = spawnSync(existsSync(winTar) ? winTar : "tar", ["-xf", zip, "-C", out], { stdio: "inherit" });
  if (tar.status !== 0) throw new Error(`couldn't unpack ${dep.name} (tar)`);
  const from = dep.top ? join(out, dep.top) : out;
  if (!existsSync(join(from, dep.check))) throw new Error(`${dep.name} doesn't look as expected (no ${dep.check})`);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(THIRD_PARTY, { recursive: true });
  try {
    renameSync(from, dest);
  } catch {
    cpSync(from, dest, { recursive: true });
  }
  rmSync(out, { recursive: true, force: true });
  writeFileSync(stamp, `${dep.sha256}\n`);
  log(`${dep.name} is ready (SHA-256 checks out)`);
}

async function fetchSdk() {
  if (!windows) return log("the native renderer is Windows only: nothing to fetch here");
  // what NVIDIA's Streamline (spark-rt before 8.1) left behind
  rmSync(join(THIRD_PARTY, "streamline"), { recursive: true, force: true });
  for (const dep of DEPS) await fetchOne(dep);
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
  const bin = join(ROOT, "native", "bin");
  for (const f of ["spark-rt.exe", "nrd.license.txt", "mathlib.license.txt"]) if (!existsSync(join(bin, f))) throw new Error(`the build finished without native/bin/${f}`);
  // NVIDIA's Streamline and DLSS files from builds before 8.1
  for (const f of readdirSync(bin)) if (/^(sl\.|nvngx_|streamline|reflex)/i.test(f)) rmSync(join(bin, f), { force: true });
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
