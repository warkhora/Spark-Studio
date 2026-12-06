# spark-bridge

> The Spark Studio desktop app has this built in. You only need the CLI if you run the workspace in a browser.

An optional companion CLI that lets Spark Studio reach your own machine. It has no dependencies and needs Node 18 or newer.

```sh
node packages/spark-bridge/index.js            # from the Spark Studio repo
npx ./packages/spark-bridge                     # same thing, via npx
node packages/spark-bridge/index.js --cwd ~/code/my-app --port 4311
```

It prints a **pairing token**. Paste it into **Spark Studio → Settings → Connectors → Local Bridge**, and the status pill turns green.

## What it unlocks (each action asks you first)

| Tool | What it does |
| --- | --- |
| `run_local_command` | Runs a real shell command (`npm test`, `git status`, builds…). |
| `local_read_file` / `local_list_dir` | Read files and folders anywhere on your machine. |
| `local_write_file` | Write a file anywhere on your machine. |
| Local MCP servers | Launches stdio MCP servers (for example `npx -y @modelcontextprotocol/server-filesystem ~/docs`) and exposes their tools. |

When the bridge is offline, Spark falls back to its browser sandbox and the File System Access API.

## SparkBuddy daemon & Telegram remote control (1.1)

While it runs, the bridge also acts as the **SparkBuddy daemon**:

- Spark Studio syncs your buddies (their name, schedule and status, but never keys or transcripts) to `~/.spark-bridge/state.json`. The file is written atomically with mode 600.
- When the browser tab has been gone for more than 90 seconds, the bridge keeps the schedules ticking. Due runs are queued, with at most one pending per buddy, and Spark Studio picks them up as soon as it's open again. Agents always run in the browser, where your provider keys live.
- **Telegram:** create a bot with @BotFather, then paste its token and your chat ID into **SparkBuddy → Remote Control**.
  - The bridge long-polls `getUpdates` from your machine. No webhook or public URL is needed, and messages from any other chat are ignored.
  - Commands: `/list`, `/status`, `/run <buddy> <task>`. Plain text goes to the last buddy you used.
  - Permission requests arrive with **Allow once / Deny** buttons. Sending email never gets an "always" option.

## Security

- It listens on **127.0.0.1 only**, so nothing on your network can reach it.
- Every request needs the pairing token. A new token is generated on each start, unless you pass `--token`.
- Only allow-listed page origins are accepted: the official Spark Studio domain plus `localhost`. Add your own deployment with `--origin https://your-domain`.
- Requests whose `Host` header isn't loopback are rejected, which blocks DNS-rebinding attacks.
- Spark Studio's **Permissions** engine asks you before every command or write.
- Stop it any time with **Ctrl+C**.
