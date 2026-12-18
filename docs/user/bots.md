# Local bots

Local bots give an agent a persistent home inside an environment: a home project,
default model and permissions, `soul.md` and `memory.md` files, skills, tracked
items, and scheduled automations. Bots run on the environment that owns them and
can be used from web, desktop, mobile, and the CLI.

## Enable and create a bot

1. Open **Settings → Bots** and turn on **Enable bots** for the environment.
   Turning it off pauses bot activity while keeping existing files, memory, chats,
   and items intact.
2. Create a bot in one of three ways:
   - **New bot** — choose a name, optional `@slug` handle, home project,
     workspace strategy (project checkout, new worktree, or specific checkout),
     default model, runtime mode, and busy follow-up policy (`steer` by default,
     or `queue`).
   - **From template** — preview starter `soul.md`, skills, and scheduled tasks
     before creating. Template automations are created paused so you can review
     them before turning them on.
   - **Import folder…** — inspect a local bot folder before applying it to an
     existing bot. Credential files are skipped automatically. On re-import,
     T3 Code uses incremental conflict handling and keeps local edits by default
     (`keep_local`) unless you explicitly choose to overwrite them.

Changing a bot's home project or deleting a bot asks how to handle its
automations. By default, personal automations are paused and unlinked (or kept
running as standalone project tasks if you opt in), and group automations are
deleted when a bot is removed.

## Bot Home

Open a bot from the sidebar or **Settings → Bots → Open home**. Bot Home has
four views:

- **Overview** — open items that need your attention, suggestions from Look
  around, and the bot's automations.
- **Chat** — the bot's persistent home thread. Sending the first message creates
  the home thread with the bot's `soul.md`, `memory.md`, and configured defaults.
- **History** — links to the home thread, worker threads, scheduled runs, and
  recent run history.
- **Configure** — model/runtime controls, `soul.md` and `memory.md` editors with
  revision history and restore, Look around, Memory upkeep, Skills, and Tool
  policy.

## Mentioning bots in threads

In any thread composer, type `@` followed by a bot's slug or name (for example
`@issue-triage`) to route a message to that bot. Bots stay quiet by default and
only respond when addressed directly in their home chat, mentioned with `@bot`,
or triggered by an automation.

## Items, approvals, and handoffs

Bots create **Items** when work needs tracking or waits on you (such as an
approval, a structured question, or a freeform reply).

- **Stale runtime requests** — if the server restarts or the underlying turn
  ends before you answer an approval or input prompt, the item is marked
  **Stale** because the live request can no longer be resumed directly. Open the
  linked thread or resume the item to continue.
- **Handoffs** — you can hand an item off to another bot in the same project. If
  the target bot is already running, the handoff is queued until its active run
  finishes.

## Local bot groups

Create a local bot group in **Settings → Bots** and open its workspace from
**Settings → Bots** or the **Bot groups** view to coordinate multiple bots in
shared rooms.

- Groups are **mention-only** and **quiet by default**: bots only respond when
  mentioned with `@bot` unless you turn off mention-only mode.
- Follow-up behavior (`steer` or `queue`) can be set on the group and optionally
  overridden per room.
- Rooms share a group **Items** list with user-to-bot and bot-to-bot handoffs,
  plus group-wide or room-scoped **Automations**.

## Automations, Look around, and Memory upkeep

- **Automations** — run a bot or group on a fixed schedule, interval, cron
  expression, or recurrence rule. Optional **precheck** commands skip a run when
  they exit non-zero; use **Run without precheck** to trigger a manual run
  immediately. Set **Missed-run grace window** (`missedRunGraceMinutes`) if an
  automation should still fire after the host wakes up within that window instead
  of skipping the missed run.
- **Look around** — a scheduled, server-enforced read-only check that inspects
  recent local bot context and produces **Suggestions**. Review suggestions on
  the bot's Overview tab to edit, dismiss, or convert them into a tracked item
  or a new thread.
- **Memory upkeep** — periodically checks whether `memory.md` should be
  consolidated. You can preview proposed changes before applying them (with
  revision conflict protection) and roll back with **Undo last upkeep**.

## Tool policy boundaries

Under **Configure → Skills & tools**, you can override a bot's **Tool policy**
to enable read-only mode or deny specific capability groups.

Tool policy is enforced across **T3 built-in MCP tools** (`tools/list`,
`tool_search`, and server call guards). Provider-native shell and file tools
follow the bot's runtime mode and the environment's local permissions —
worktrees and runtime modes are not sandboxes.

## CLI (`t3 bot`)

You can inspect and drive local bots from a terminal using `t3 bot`:

```sh
t3 bot list
t3 bot show <bot>
t3 bot send <bot> "Check open failures"
t3 bot switch <bot> --model <provider/model>
t3 bot runs <bot>
t3 bot look-around-run <bot>
t3 bot suggestions <bot>
t3 bot upkeep <bot>
t3 bot templates
t3 bot import-inspect <bot> <folder>
t3 bot skills <bot>
t3 bot tool-policy <bot>
t3 bot group-list
```

Pass `--json` to any subcommand for machine-readable output, or run
`t3 bot --help` for the full list of flags and group subcommands.
