/* Fork to Worktree: a conversation gets its own Git worktree (its own branch and folder next to
   the repository), so risky work never touches the main checkout until it's merged.
   Git runs with execFile (no shell), only on folders the user connected, and only on worktrees
   Spark made itself (remembered in the desktop prefs). */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function git(cwd, args, timeout = 90_000) {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (err, stdout, stderr) => {
      if (err) {
        if (err.code === "ENOENT") return reject(new Error("Git isn't installed, or isn't on the PATH. Install Git, then try again."));
        const text = String(stderr || stdout || err.message).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" ");
        return reject(new Error(text.slice(0, 400) || "Git failed."));
      }
      resolve(String(stdout).trim());
    });
  });
}

const slug = (s) =>
  String(s || "fork")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "fork";

const same = (a, b) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** list() / save(list): the worktrees Spark made, [{ dir, branch, base, root }] */
function createWorktrees({ isGranted, grant, list, save }) {
  const find = (dir) => {
    const w = typeof dir === "string" && list().find((x) => same(x.dir, dir));
    if (!w) throw new Error("Spark didn't make that worktree, so it won't touch it.");
    return w;
  };

  async function commitAll(cwd, message) {
    await git(cwd, ["add", "-A"]);
    if (!(await git(cwd, ["diff", "--cached", "--name-only"]))) return false;
    try {
      await git(cwd, ["commit", "-m", message]);
    } catch (e) {
      // no Git identity on this computer: commit as Spark rather than fail
      if (!/tell me who you are|user\.email|user\.name|identity/i.test(e.message)) throw e;
      await git(cwd, ["-c", "user.name=Spark Studio", "-c", "user.email=spark-studio@localhost", "commit", "-m", message]);
    }
    return true;
  }

  async function drop(w) {
    await git(w.root, ["worktree", "remove", "--force", w.dir]).catch(async (e) => {
      // a folder Git no longer knows: clean the list anyway
      if (fs.existsSync(w.dir)) throw e;
      await git(w.root, ["worktree", "prune"]).catch(() => undefined);
    });
    await git(w.root, ["branch", "-D", w.branch]).catch(() => undefined);
    save(list().filter((x) => !same(x.dir, w.dir)));
  }

  return {
    async create(root, name) {
      if (typeof root !== "string" || !isGranted(root)) throw new Error("This folder isn't connected.");
      let top;
      try {
        top = path.resolve(await git(root, ["rev-parse", "--show-toplevel"]));
      } catch {
        throw new Error("This folder isn't a Git repository. Run git init in it (and make a first commit) to fork into a worktree.");
      }
      await git(top, ["rev-parse", "--verify", "HEAD"]).catch(() => {
        throw new Error("The repository has no commits yet. Make a first commit, then fork.");
      });
      const head = await git(top, ["rev-parse", "--abbrev-ref", "HEAD"]);
      const base = head === "HEAD" ? await git(top, ["rev-parse", "HEAD"]) : head;
      const id = `${slug(name)}-${Date.now().toString(36).slice(-5)}`;
      const branch = `spark/${id}`;
      const dir = path.join(path.dirname(top), `${path.basename(top)}.worktrees`, id);
      fs.mkdirSync(path.dirname(dir), { recursive: true });
      await git(top, ["worktree", "add", "-b", branch, dir, "HEAD"]);
      const dirty = (await git(top, ["status", "--porcelain"]).catch(() => "")).length > 0;
      grant(dir);
      save([...list(), { dir, branch, base, root: top }]);
      return { dir, branch, base, root: top, dirty };
    },

    async status(dir) {
      const w = find(dir);
      if (!fs.existsSync(w.dir)) return { changes: 0, ahead: 0, missing: true };
      const changes = (await git(w.dir, ["status", "--porcelain"])).split(/\r?\n/).filter(Boolean).length;
      const ahead = Number(await git(w.root, ["rev-list", "--count", `${w.base}..${w.branch}`]).catch(() => "0")) || 0;
      return { changes, ahead, missing: false };
    },

    /** the fork's work → one commit on its branch → merged into the branch it came from */
    async merge(dir, message) {
      const w = find(dir);
      const title = String(message || "Spark worktree").replace(/\s+/g, " ").slice(0, 120);
      await commitAll(w.dir, title);
      const current = await git(w.root, ["rev-parse", "--abbrev-ref", "HEAD"]);
      if (current !== w.base && (await git(w.root, ["rev-parse", "HEAD"])) !== w.base)
        throw new Error(`The main folder is on ${current} now, not ${w.base}. Switch it back to ${w.base}, then merge.`);
      const ahead = Number(await git(w.root, ["rev-list", "--count", `HEAD..${w.branch}`]).catch(() => "0")) || 0;
      if (ahead) {
        try {
          await git(w.root, ["merge", "--no-ff", "--no-edit", "-m", `Merge ${w.branch}: ${title}`, w.branch]);
        } catch (e) {
          await git(w.root, ["merge", "--abort"]).catch(() => undefined);
          throw new Error(`Nothing was merged: ${e.message}`);
        }
      }
      await drop(w);
      return { merged: ahead > 0 };
    },

    async discard(dir) {
      await drop(find(dir));
      return { discarded: true };
    },
  };
}

module.exports = { createWorktrees };
