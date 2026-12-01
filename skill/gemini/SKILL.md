---
name: gemini
description: Alias of /relay — pass the current task, Antigravity conversation context, or clipboard text between Antigravity.app and Gemini in the built-in browser via antigravity-gemini-mcp. Invoke with `/gemini`, `/gemini <instruction>`, `/gemini review`, or `/gemini apply`.
---

# `/gemini` — Antigravity ↔ Gemini Baton Relay

Same workflow as `/relay`: explicitly pass the baton between **Antigravity.app** and **Gemini** (in the built-in browser connected to `antigravity-gemini-mcp`), sharing Antigravity's conversation context via `read_antigravity_session` at zero Antigravity summarization cost.

## Modes

Determine the mode from the user's arguments after `/gemini`:

### 1. `/gemini review` (Review & Test Baton → Gemini)
- Reuse the active Gemini `browser` subagent (or open `https://gemini.google.com` if none exists yet).
- Tell Gemini:
  - Target project: `<workspace>`
  - Antigravity session ID: `<current conversation ID>` (call `read_antigravity_session` if you need recent context)
  - Inspect `git_diff` and run relevant tests via `run_tests`.
  - Write the result to `<workspace>/.gemini-collab/REVIEW.md` via `write_plan_file` starting with `STATUS: PASS` or `STATUS: NEEDS_FIX`.
- Read `<workspace>/.gemini-collab/REVIEW.md` once Gemini finishes. If `STATUS: NEEDS_FIX`, summarize and offer/apply fixes.

### 2. `/gemini apply` (Apply Baton → Antigravity)
- Check `<workspace>/.gemini-collab/REVIEW.md` (if `STATUS: NEEDS_FIX`) or `<workspace>/.gemini-collab/PLAN.md`.
- If neither exists or the user explicitly copied instructions, read the clipboard (`pbpaste` on macOS).
- Implement the plan/fixes directly in Antigravity.app, then ask or automatically run `/gemini review` if requested.

### 3. `/gemini <instruction>` (Planning & Full Relay → Gemini → Antigravity → Gemini)
- Launch (or reuse) a `browser` subagent on `https://gemini.google.com`.
- Send a concise prompt to Gemini containing:
  - Target project path: `<workspace>`
  - Current Antigravity conversation ID: `<conversation-id>` — instruct Gemini to call `read_antigravity_session(conversation_id="<conversation-id>")` so it inherits Antigravity's full discussion context without Antigravity spending tokens to summarize it.
  - The user's `<instruction>`.
  - Instruction to inspect code via MCP (`list_files`, `read_file`, `search_code`) and write a concrete plan to `<workspace>/.gemini-collab/PLAN.md` via `write_plan_file`.
- Once `PLAN.md` is written, read it and implement in Antigravity.app, then pass the baton back to the same `browser` subagent for `git_diff` + `run_tests` verification (`REVIEW.md`).

### 4. `/gemini` (No Arguments — Smart Clipboard / Diff Relay)
1. Check clipboard content (`pbpaste` on macOS, `xclip -o` / `wl-paste` on Linux, `powershell Get-Clipboard` on Windows).
2. If clipboard has non-empty text (e.g. an error log, spec snippet, or notes):
   - Relay the clipboard text + current `<workspace>` + `<conversation-id>` to Gemini in the built-in browser, asking it to call `read_antigravity_session` if helpful, analyze the pasted content against the repo, and write the plan/fix spec to `<workspace>/.gemini-collab/PLAN.md`.
3. Otherwise (clipboard empty), check `git status --short` in `<workspace>`:
   - If there are uncommitted changes, run **Mode 1 (`/gemini review`)**.
   - If clean, ask the user what to send to Gemini.

## Rules
- Keep the `browser` subagent alive (do not kill it) so the same Gemini chat tab is reused across planning and review turns.
- If the built-in browser needs login or MCP approval, pause and ask the user to sign in, then resume the same `browser` subagent via `send_message`.
- If built-in browser submission is blocked, print the exact short prompt for the user to paste into Gemini and wait for `PLAN.md` / `REVIEW.md`.
