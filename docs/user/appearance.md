# Appearance and themes

Customize T3 Code's theme, light/dark appearance, math rendering, motion, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

- **Web and desktop**: Open **Settings → Appearance** to choose a theme and light, dark, or system mode. Select the light or dark preview on a theme card to pair different themes with each mode.
  - Open theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette.
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text/code/terminal preferences and does not follow environment themes.
  - On Android 12+, **Material You** pulls colors from your wallpaper (configurable separately for light and dark), and **Material You Layout** controls Material You shapes and spacing independently of the theme.

To replace the desktop interface with your own build or try live edits, see [Custom frontends on desktop](./custom-frontends.md).

## Composer context

Git-backed projects show branch and worktree controls below the composer before the first message. Turn on **Settings → Appearance → Composer context** (web and desktop) to keep those controls visible after the thread starts.

## Math

Turn on **Settings → Appearance → Render math** (per device) to render LaTeX in agent replies and Markdown previews on web, desktop, and mobile.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Highlights

On web and desktop, select text in an assistant message and choose **Highlight** beside
**Cite**. You can also highlight text in a Markdown file while it is shown with **Show rendered
markdown**. Highlights stay in the browser where you made them; they are not synced across
devices.

Under **Settings → Appearance → Highlight colors**, pick how new highlights get their color:

- **Thread default** makes **Highlight** apply the thread's default color. Picking a swatch in the
  palette highlights the current selection and makes that color the thread's default. The swatch in
  settings is the starting color for new threads.
- **Per selection** shows a palette of swatches beside the selection, and each highlight uses
  the color you click.

Click highlighted text to **Cite** the original passage, **Add note**, or pick a new color from
its current-color swatch. This recolors only that passage. Under **Highlight colors**, set
**Palette for existing highlights** to **Default expanded** to show the swatches every time you
click a highlight.

A highlight can have several notes. Use its note marker to reopen them, or choose **Add to chat draft** on
a note to append it and its source without sending. If you’re answering a question, your answer
stays unchanged and the note is waiting in your regular chat draft. Editing the draft does not
change the saved note.

Open **Highlights** in the thread details card for the current conversation, or use **Highlights**
next to **Usage** in the sidebar (or **Open highlights** in the command palette) to browse across
conversations and projects. Search passages and notes, filter by source or color, and use **Context**
to read the surrounding text. Select multiple highlights to merge their notes and quotes into the
chat draft for the target thread shown at the bottom of the overview.

While writing a note, press **Enter** to save and focus **Add to chat draft**, then press **Enter**
again to add it without sending. **Shift+Enter** adds a line break. Use **Esc** to return to the
conversation from the overview. A note’s menu can open [Smalltalk](smalltalk.md) with **Explain note
in plain language**. Removing a highlight also removes its notes; use **Undo** to restore them.

## Conversation navigation

In **Settings → Chat → Conversation navigation**, choose **Left timeline**, **Question outline**,
or **Off**. With Question outline, open the directory from thread details to revisit your prompts,
including earlier questions that have not loaded in the chat yet. The previous and next question
controls navigate from your current reading position without opening the directory. This preference
is saved separately in each browser or desktop client.

## Motion

Sidebars, the right panel, and the terminal drawer open immediately by default. Adjust **Settings → Appearance → Panel animations** (0–400 ms) to enable transitions, unless OS reduced motion is enabled.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a T3 Code or VS Code theme, or export your theme as JSON. An imported VS Code theme also colors code with its syntax colors.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and non-`data:`/`#id` `url()`) is blocked for security. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `t3 theme set t3-chat` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** mode can restyle T3 Code for you (for example, "give T3 Code a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange thread rows in the sidebar and the mobile thread list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits in **Settings → Appearance** (mobile: **Settings → Thread rows**) win.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or local [background service](./background-service.md) when the built-in local environment is off). Hosted `app.t3.codes` and remote connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy.

Manage the server default from the CLI:

```bash
t3 theme set nightfall   # Set default and switch connected/reconnecting clients once
t3 theme clear           # Remove the default without changing current client themes
t3 theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.t3/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (e.g. `nightfall.json` → `t3 theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format—T3 Code generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (e.g. `nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
