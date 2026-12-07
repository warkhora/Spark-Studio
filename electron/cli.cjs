/* The `spark` command: puts it on the PATH (only when the user asks), keeps it up to date with
   the app, and hands it the app's settings.

   userData/cli/spark.mjs      the CLI itself, copied out of the app
   userData/cli/config.json    providers (with API keys), models and permissions; readable by this user only
   userData/cli/bin/spark(.cmd)  what the PATH points at (macOS and Linux: linked from ~/.local/bin) */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { newer } = require("./update.cjs");

const WIN = process.platform === "win32";

const run = (file, args, opts = {}) =>
  new Promise((resolve) => execFile(file, args, { windowsHide: true, timeout: 20_000, ...opts }, (err, stdout) => resolve({ ok: !err, out: String(stdout ?? "").trim(), error: err?.message })));

/* The user's own PATH, edited in the registry: `setx` cuts it at 1024 characters and expands
   the variables in it. Setting any variable through .NET tells running programs to reload. */
const PATH_SCRIPT = `
$ErrorActionPreference = 'Stop'
$dir = $env:SPARK_DIR
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$parts = @($old -split ';' | Where-Object { $_ -and ($_.TrimEnd('\\') -ne $dir) })
if ($env:SPARK_ADD -eq '1') { $parts += $dir }
$new = $parts -join ';'
if ($new -ne $old) {
  $key.SetValue('Path', $new, 'ExpandString')
  [Environment]::SetEnvironmentVariable('SPARK_PATH_REFRESH', '1', 'User')
  [Environment]::SetEnvironmentVariable('SPARK_PATH_REFRESH', $null, 'User')
}
$key.Close()`;

const editPath = (dir, add) => run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PATH_SCRIPT], { env: { ...process.env, SPARK_DIR: dir, SPARK_ADD: add ? "1" : "0" } });

/** PATH as a new terminal would see it */
async function freshPath() {
  if (WIN) {
    const r = await run("reg.exe", ["query", "HKCU\\Environment", "/v", "Path"]);
    const user = /REG_(?:EXPAND_)?SZ\s+(.*)/.exec(r.out)?.[1] ?? "";
    return user.replace(/%([^%]+)%/g, (all, name) => process.env[name] ?? all).split(";");
  }
  // apps opened from the dock don't get the shell's PATH
  const shell = process.env.SHELL || "/bin/sh";
  const r = await run(shell, ["-lc", 'printf "\\n%s" "$PATH"'], { timeout: 5000 });
  return (r.out.split("\n").pop() || process.env.PATH || "").split(":");
}

function createCli({ app, root, installed, setInstalled }) {
  const home = path.join(app.getPath("userData"), "cli");
  const script = path.join(home, "spark.mjs");
  const config = path.join(home, "config.json");
  const bin = path.join(home, "bin");
  const source = path.join(root, "packages", "spark-cli", "dist", "spark.mjs");
  const link = path.join(os.homedir(), ".local", "bin", "spark");
  const dir = WIN ? bin : path.dirname(link);

  /** an exe that can stand in for Node.js; the portable app unpacks to a new place every time */
  const electron = () => (process.env.PORTABLE_EXECUTABLE_FILE ? null : process.env.APPIMAGE || process.execPath);

  async function writeFiles() {
    await fsp.mkdir(bin, { recursive: true });
    const [ours, theirs] = await Promise.all([source, script].map((f) => fsp.readFile(f, "utf8").catch(() => "")));
    // `spark update` may have brought a newer one
    if (!newer(versionIn(theirs), versionIn(ours))) await fsp.writeFile(script, ours);
    const exe = electron();
    const sh = [
      "#!/bin/sh",
      "# Spark Studio's command line. Rewritten by the app: edits are lost.",
      `SCRIPT=${quote(script)}`,
      'if command -v node >/dev/null 2>&1; then exec node "$SCRIPT" "$@"; fi',
      ...(exe ? [`ELECTRON_RUN_AS_NODE=1 exec ${quote(exe)} "$SCRIPT" "$@"`] : ['echo "spark needs Node.js 20 or newer: https://nodejs.org" >&2', "exit 1"]),
      "",
    ].join("\n");
    await fsp.writeFile(path.join(bin, "spark"), WIN ? sh.replace(/^SCRIPT=.*$/m, 'SCRIPT="$(cygpath -w "$(dirname "$0")/../spark.mjs" 2>/dev/null || echo "$(dirname "$0")/../spark.mjs")"') : sh, { mode: 0o755 });
    if (WIN)
      await fsp.writeFile(
        path.join(bin, "spark.cmd"),
        [
          "@echo off",
          "setlocal",
          "where node >nul 2>nul",
          "if errorlevel 1 goto nonode",
          'node "%~dp0..\\spark.mjs" %*',
          "exit /b %errorlevel%",
          ":nonode",
          ...(exe ? ['set "ELECTRON_RUN_AS_NODE=1"', `"${exe.replace(/%/g, "%%")}" "%~dp0..\\spark.mjs" %*`, "exit /b %errorlevel%"] : ["echo spark needs Node.js 20 or newer: https://nodejs.org 1>&2", "exit /b 1"]),
          "",
        ].join("\r\n")
      );
  }

  /** scripts/build-cli.mjs puts it in the second line */
  const versionIn = (code) => /^\/\* spark (\S+) \*\/$/m.exec(code.slice(0, 200))?.[1];
  const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
  const ours = async () => (await fsp.realpath(link).catch(() => "")) === (await fsp.realpath(path.join(bin, "spark")).catch(() => "-"));
  /** the website's install.sh put it there: the same command */
  const standalone = async () => (await fsp.readFile(link, "utf8").catch(() => "")).slice(0, 400).includes("# Spark Studio's command line.");

  const status = async (error) => {
    const on = installed() && fs.existsSync(script);
    const onPath = on && (await freshPath()).some((p) => p.replace(/[\\/]+$/, "").toLowerCase() === dir.toLowerCase());
    const node = await (WIN ? run("node.exe", ["-v"], { timeout: 5000 }) : run(process.env.SHELL || "/bin/sh", ["-lc", "node -v"], { timeout: 5000 }));
    return { installed: on, dir, onPath, node: node.ok ? node.out.split("\n").pop() : electron() ? "built in" : null, ...(error ? { error } : {}) };
  };

  /** the CLI reads this; it holds API keys, so it only exists while the CLI is installed */
  async function share(value) {
    if (!installed()) return;
    await fsp.mkdir(home, { recursive: true });
    const tmp = `${config}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
    await fsp.rename(tmp, config);
  }

  return {
    status: () => status(),
    share,

    async install(value) {
      try {
        if (!fs.existsSync(source)) throw new Error("This copy of Spark Studio was built without the command line.");
        if (!WIN && fs.existsSync(link) && !(await ours()) && !(await standalone())) throw new Error(`Another program called "spark" is already in ${dir}.`);
        await writeFiles();
        if (WIN) {
          const r = await editPath(bin, true);
          if (!r.ok) throw new Error(`Windows didn't let Spark change the PATH. Add this folder to it yourself: ${bin}`);
        } else {
          await fsp.mkdir(dir, { recursive: true });
          await fsp.rm(link, { force: true });
          await fsp.symlink(path.join(bin, "spark"), link);
        }
        setInstalled(true);
        await share(value);
        return status();
      } catch (e) {
        return status(e.message);
      }
    },

    async uninstall() {
      try {
        setInstalled(false);
        if (WIN) await editPath(bin, false);
        else if (await ours()) await fsp.rm(link, { force: true });
        // the copied settings hold API keys: nothing may stay behind
        await fsp.rm(home, { recursive: true, force: true });
        return status();
      } catch (e) {
        return status(e.message);
      }
    },

    /** after an app update: the same CLI version as the app */
    async refresh() {
      try {
        if (installed() && fs.existsSync(source)) await writeFiles();
      } catch {
        /* the copy already there keeps working */
      }
    },
  };
}

module.exports = { createCli };
