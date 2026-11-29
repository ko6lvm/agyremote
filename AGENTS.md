# Agent Handbook (`AGENTS.md`)

Practical instructions and hard invariants for AI agents maintaining **AgyRemote** (`/home/ryankim/Projects/agyremote`).

---

## 1. Hard Architectural Constraints

- **Zero External `npm` Dependencies**: `package.json` must remain dependency-free. Use Node.js 22+ built-ins (`node:http`, `node:crypto`, `node:sqlite`, `node:test`, etc.), vanilla browser ESM, and Python 3 stdlib only (for `lib/pty_helper.py`).
- **Node.js 22+ ESM**: The package uses `"type": "module"`. Always use explicit `.js` relative import extensions in backend modules.
- **Strictly Read-Only Antigravity Integration**:
  - **NEVER** write to, mutate, or lock `~/.gemini/antigravity-cli/*` or `~/.gemini/config/projects/*` (`conversation_summaries.db`, `settings.json`, `annotations/`, `brain/*/logs/`, `brain/*/swarm/`).
  - Do not run ad-hoc shell queries against Antigravity's private SQLite DB or protobuf state files outside read-only logic in [lib/projects.js](lib/projects.js), [lib/model_state.js](lib/model_state.js), and [lib/workspace.js](lib/workspace.js).
  - Persist AgyRemote-only state strictly under `getConfigDir()` (`~/.config/agyremote/` or `$AGYREMOTE_CONFIG_DIR`) using `atomicWriteFileSync()`.

---

## 2. Process Ancestry & Service Restart Safety

- Agents launched from an AgyRemote ACP turn run **inside the `agyremote.service` process tree**.
- **NEVER** execute `systemctl --user restart agyremote.service`, `systemctl --user stop agyremote.service`, or `kill` on the running server from inside an agent session — doing so terminates your own parent process and cuts off the live turn.
- **When restart is needed vs not needed**:
  - `public/*` assets (`index.html`, `app.js`, `styles.css`, `terminal_emulator.js`, `login.html`) are served by `servePublicFile()` in [server.js](server.js) with `Cache-Control: no-store`. Frontend-only edits take effect immediately on browser refresh without restarting the daemon.
  - Edits to [server.js](server.js) or `lib/*` require a daemon restart by the user. Always finish and verify first, then give the command in a **top-level** fenced code block (never inside a blockquote or alert):

```bash
systemctl --user restart agyremote.service
```

---

## 3. UI & CSS Restraint Rules

[public/styles.css](public/styles.css) enforces a flat, high-legibility Claude-inspired aesthetic (`light-dark(...)` warm parchment / warm charcoal). Do **NOT** introduce any of the following (verified by [test/frontend_syntax.test.js](test/frontend_syntax.test.js)):

- `color-mix(...)`
- `--*-soft` CSS custom properties
- `text-transform: uppercase`
- `font-weight: 600` or `font-weight: 700` (use `400` or `500` matching Google Sans `wght@400..500`)
- `blur(...)` / `backdrop-filter` glassmorphism
- Shorthand `transition: ... allow-discrete` (put `transition-behavior: allow-discrete;` as its own declaration if needed)
- AI-style centered hero empty states, semi-transparent card washes, gradient fade `mask-image` overlays, topbar left-to-right progress sweeps, stop-button ping halos, or per-message drop/reprint animations (`view-rise-in` on `.msg-user`/`.msg-assistant` or `.chat-enter`).

### Activity, Plan Mode, and Swarm Styling Conventions

- **Plan Mode Transitions (`.plan-mode-banner`)**: `exit_plan_mode` and `enter_plan_mode` normalize to `type: "plan_mode"` blocks in [lib/event_normalizer.js](lib/event_normalizer.js) and render in [public/app.js](public/app.js) (`renderPlanModeBlock`) as larger bordered standalone banners **outside** `.activity-group` runs (`isActivityBlock()`). Keep `getPlanModeBlockInfo()`'s fallback for generic `{ type: "tool", name: "*plan_mode" }` blocks so pre-restart or cached sessions render consistently.
- **Tool, Edit, Command & Subagent Rows**: `.tool-group`, `.tool-card`, `.inline-edit-card`, and `.subagent-group` intentionally use borderless, background-free summary rows matching `"Explored N files"`; bordered code/diff/output panes belong only inside their expanded child body.
- **Swarm Agent Labels & Sidebar Dots**:
  - `.swarm-agent-pill` renders as plain monospace colored text (no border, no pill fill, no background).
  - Sidebar `.chat-busy-dot` (`var(--green)`) and `.unread-dot` (`var(--accent)` orange) sit directly on `.chat-item` (flex row sibling of `.chat-item-main`) so they stay vertically centered across the two-line row.
- **Workspace Topbar Button**: Keep `#btn-inspector-toggle` free of numeric count badges (counts live inside the inspector tabbar, e.g. `#tab-changes-count`).

---

## 4. Frontend & Mock-DOM Gotchas

- **`querySelectorAll()` Returns a `NodeList`, Not an `Array`**: In real browsers, calling `.map()`, `.find()`, or `.filter()` directly on `el.querySelectorAll(...)` throws `TypeError` (whereas mock elements in unit tests often return plain arrays!). Always wrap with `Array.from(el.querySelectorAll(...))` or `[...el.querySelectorAll(...)]` before using Array prototype methods.
- **Test Mock-DOM Limitations ([test/frontend_syntax.test.js](test/frontend_syntax.test.js))**:
  - The VM `MockEl.querySelectorAll()` supports simple tag or single `.class` selectors — avoid complex attribute selectors (`details[data-key="..."]`) in runtime queries needed during unit tests; filter via `.dataset` in JS instead.
  - Prefer `lastChild` / `firstChild` / `childNodes` over `lastElementChild` unless added cleanly, because DOM text/comment nodes do not appear inside generated container elements where elements are appended directly.
- **Preserve DOM Identity & `<details>` Open State During Streaming**:
  - Never replace whole `<article class="msg-assistant">` elements during token streaming. Update tail messages via `scheduleTailPatch()` → `flushTailPatch()` → `patchAssistantMessageEl()`, tagging every block child with `_blockKey` and `_blockSig` and transferring open/hydrated disclosure state with `copyDetailsOpenState()`.
  - Keep disclosure bodies (diffs, read lists, command outputs, `plan-mode-body`) lazily built inside `el._hydrate` on `toggle` so long sessions stay fast to render.
- **Markdown Linear-Time Safety**:
  - `renderMarkdownToFragment()` and `appendInlineText()` in [public/app.js](public/app.js) must guarantee strict progress (`i > loopStartI`) on every loop iteration and short-circuit unclosed inline delimiters (`` ` ``, `[`, `*`) in O(N) time. A stalled `while` loop on streaming partial Markdown (`|`, 1–2 dash table separators, `\u2028`) will freeze the browser main thread.

---

## 5. Verification Checklist Before Committing

Run all checks after your final edit and verify every command passes with zero skipped or relaxed assertions:

```bash
# 1. Per-file JS syntax validation
for f in server.js lib/*.js public/*.js test/*.js; do node --check "$f" || exit 1; done

# 2. Full zero-dependency unit & UI test suite
npm test

# 3. Verify CSS restraint rules against public/styles.css
grep -nE "color-mix\(|--[a-z0-9-]+-soft|text-transform:\s*uppercase|font-weight:\s*(600|700)\b|\bblur\(|transition:[^\n;]*allow-discrete" public/styles.css || echo "CSS_RESTRAINT_OK"
```

When creating Git commits, preserve the repository's configured author/signing settings and include a `Co-Authored-By:` trailer for contributing AI models if required by user rules.
