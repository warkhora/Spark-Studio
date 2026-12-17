## Spark Studio 7.5: Mission Control, Goal Loops & Worktrees

**Goal mode.** A new **Goal** button in the message box. Say what has to be true when the work is done ("npm test passes", "the page loads with no console errors") and pick 3, 5, 8 or 12 passes. Spark works, then the fast Check-tier model reads the evidence from that pass (the commands it ran and what they returned) and decides whether the goal is met. If it isn't, Spark starts the next pass with what's still missing. It stops when the goal is met, when the pass limit is reached, when your quota or budget says stop, or when you press X.

**Clear context & build.** Approved plans get a second button next to Start plan. It drops the conversation so far and starts the build from your request and the approved plan alone, so every step of the build sends far fewer tokens.

**Mission Control.** One view of every conversation, from the radar button in the top bar, the command bar, or Ctrl+Shift+M. It shows what's working, waiting for your OK, queued, paused and finished today across Chat, Code, Cowork, SparkBuddy, the 3D sandbox, Ghosthand and subagents. Accept or deny prompts (Ghosthand's too), pause, stop, resume, end a goal loop, or open the conversation.

**Notes between conversations.** Send findings from one conversation to another from Mission Control or from the "Send to…" button under any answer, and the agent can do it too with its new `message_session` tool. A note arrives with the target's next message, marked as information from another conversation rather than an instruction from you, and can start that conversation straight away if Spark isn't busy.

**Fork to Worktree.** In a Git project, choose Fork to Worktree from the folder menu or the command bar. Spark makes a new branch in its own folder next to your repository, copies the conversation into it and connects that folder, so the agent can try something without touching your checkout. A strip above the message box shows the branch and its changes, with **Merge** (commits the work and merges it into the branch you started from, stopping cleanly on a conflict) and **Discard**.

**Token Doctor.** Settings → Skills and Settings → Mods now show what each one costs: tokens added on every run and when it's used, how often it's used and in how many conversations, total cost, a "heavy" flag for skills that weigh a lot, and for mods whether they're loaded, their calls per minute and refusals, and their storage.

**Checked before publishing.** Publishing a mod, skill or addon runs a Sanity & Sandbox Check first. It reads every file for secrets, desktop access, network use, attempts to reach Spark's page or override the agent's instructions, then runs each mod briefly in a hidden sandbox and reports errors and blocked requests. Real problems block publishing; warnings explain what won't work.

**Resume interrupted work.** If Spark closes in the middle of a task, a card is waiting when it opens again. One click carries on from the last saved step.

**Mobile Remote.** Mission Control → Mobile Remote → Pair a phone shows a QR code. Scan it and the phone's browser follows every task, sends prompts to any conversation, pauses or stops the running one, and (if you allow it) answers Accept or Deny prompts. The link is a long random secret that lasts 12 hours or until you turn it off; everything goes through your Spark account, and the computer checks every request before acting on it.
