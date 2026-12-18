# Local bots

Local bots give an agent a persistent home inside an environment: a home project,
default model and permissions, `soul.md` and `memory.md` files, skills, tracked
items, and scheduled automations. Bots run on the environment that owns them and
can be used from web, desktop, mobile, and the CLI.

## Enable and create a bot

1. Open **Settings → Bots** and turn on **Enable bots** for the environment.
   Turning it off pauses bot activity while keeping existing files, memory, chats,
   and items intact.
   You can show or hide the **Bots** section in the sidebar at any time using
   **Show Bots in sidebar** in **Settings → Bots**, the sidebar section header
   menu, or the Command Palette (on web and desktop).
2. Create a bot in one of three ways:
   - **New bot** — choose a name, home project, project access scope
     (**Home project only**, **Selected projects**, or **All projects (Butler)**
     so a Butler bot can work across and be `@mentioned` in every project in the
     environment), and optional purpose. Under **More options**, configure an
     optional `@slug` handle, avatar (choose a character mascot with custom
     color and accessory, upload a picture, or pick an icon/emoji), workspace
     strategy (project checkout, new worktree, or specific checkout), default
     model, runtime mode, and busy follow-up policy (`steer` by default, or
     `queue`).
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

Bot threads live under their Bot rather than in your ordinary **Active**,
**Working**, **Snoozed**, or **Settled** thread shelves. A bot's Home Chat is a
long-lived conversation that stays open permanently and is never settled or
archived.

Open a bot from the sidebar or **Settings → Bots** to open its persistent center
**Chat** alongside the collapsible **Bot panel** (or switch between tabs on
mobile):

- **Chat** — the bot's persistent Home Chat (or a **Give it a first job**
  onboarding prompt for brand-new bots). Whenever active items or running
  workers exist, a live **Active Dispatch Strip** appears above the chat with
  direct links to each item or worker thread.
- **Home** — progressive **Items** filters (**Active**, **Planned**,
  **Closed**), **Suggestions** with 1-click **Look around**, and an item
  drill-down drawer with the chronological **Activity & decisions** timeline,
  approval/input controls, worker diff links, and an inline reply composer.
- **Automations** — scheduled tasks, **Look around**, and **Memory upkeep**
  (with proposal review and **Undo last upkeep**).
- **Chats** — searchable directory of the bot's home chat, worker and mention
  threads, scheduled runs, and run history. When you open a worker thread to
  inspect its conversation or diff, an ownership banner at the top links back to
  the owning bot and item.
- **Files** — virtual folder browser for `SOUL.md`, `MEMORY.md`,
  `skills/*/SKILL.md` (read-first preview with edit and revision history
  controls), the **Decisions & activity log**, and **Bot configuration**
  (model/runtime controls, busy follow-up policy, skills, tool policy, and
  edit/import actions).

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

Create a local bot group in **Settings → Bots** (or from the **Bots** section)
and open it directly from the inline **Bots** list to coordinate multiple bots
in shared rooms. Each group displays a composite avatar of its members by
default, or you can set a custom group avatar.

- Opening a group shows its **Main chat** and room tabs in the center alongside
  the collapsible group panel (**Members**, **Items**, and **Automations**), or
  switches between tabs on mobile. You can designate any room as the group's
  **Main chat**.
- Groups are **mention-only** and **quiet by default**: bots only respond when
  mentioned with `@bot` (or `@all`) unless you turn off mention-only mode.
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
  the bot's **Home** tab to edit, dismiss, or convert them into a tracked item
  or a new thread.
- **Memory upkeep** — periodically checks whether `memory.md` should be
  consolidated. You can preview proposed changes before applying them (with
  revision conflict protection) and roll back with **Undo last upkeep**.

## Tool policy boundaries

Under **Files → Bot configuration**, you can override a bot's **Tool policy**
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
