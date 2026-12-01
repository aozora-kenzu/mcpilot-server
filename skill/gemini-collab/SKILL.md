---
name: gemini-collab
description: Collaborate with Gemini in Antigravity's built-in browser via antigravity-gemini-mcp. Offloads planning, code review, and test verification to Gemini (separate quota) while keeping implementation in Antigravity.app. Use when the user asks to "Gemini と連携して〜", "Gemini に計画とテストを任せて〜", or invokes /gemini-collab.
---

# Gemini Collab (Antigravity × Gemini Built-in Browser)

Offload **planning, code inspection, and test/diff review** to Gemini (running in Antigravity.app's built-in browser connected to `antigravity-gemini-mcp`) while **Antigravity.app focuses solely on implementation**.

## Prerequisites

- `antigravity-gemini-mcp` is running and connected to Gemini (`https://gemini.google.com`) as a Custom App (MCP).
- Shared handoff directory inside the target project: `<project>/.gemini-collab/`
  - `PLAN.md`: Implementation plan written by Gemini via `write_plan_file`.
  - `REVIEW.md`: Test & diff review written by Gemini via `write_plan_file` (starts with `STATUS: PASS` or `STATUS: NEEDS_FIX`).

## Workflow

### Phase 1: Planning in Gemini (Built-in Browser)

1. Identify the target project path `<project>` and summarize the user's request clearly.
2. Launch a `browser` subagent (keep its `conversationId` for reuse across Phase 3!):
   - Navigate to `https://gemini.google.com` (start a fresh chat for a new feature to keep Gemini's compute usage low).
   - If Gemini requires login or MCP authorization, pause and ask the user to complete it in the browser pane, then resume via `send_message` on the same `browser` subagent `conversationId`.
   - Submit a concise prompt to Gemini instructing it to:
     1. Use its connected MCP tools (`list_files`, `read_file`, `search_code`, `git_status`) to inspect `<project>`.
     2. Design a concrete, file-by-file implementation plan and test plan for the user's request.
     3. Save the finalized plan to `<project>/.gemini-collab/PLAN.md` using `write_plan_file`.
     4. Reply once `PLAN.md` has been written.
3. Wait for the `browser` subagent to confirm Gemini finished writing `<project>/.gemini-collab/PLAN.md`. Do **not** kill the `browser` subagent.

### Phase 2: Implementation in Antigravity.app

1. Read `<project>/.gemini-collab/PLAN.md` using `read_file`.
2. Implement the changes cleanly in `<project>` following `PLAN.md`. Avoid redundant broad exploration already completed by Gemini.
3. Keep edits focused and minimal.

### Phase 3: Test & Diff Review in Gemini (Same Browser Tab)

1. Reuse the **same** `browser` subagent via `send_message` (keeping the same Gemini chat URL/context):
   - Tell Gemini:
     1. Implementation for `PLAN.md` is complete in `<project>`.
     2. Use MCP `git_diff` and `run_tests` to review the diff and execute the relevant test/lint/build commands.
     3. Write the review result to `<project>/.gemini-collab/REVIEW.md` via `write_plan_file`, starting with either `STATUS: PASS` or `STATUS: NEEDS_FIX` on the first line, followed by concrete findings and required fixes if any.
2. Wait for the `browser` subagent to confirm `REVIEW.md` has been written.

### Phase 4: Fix Loop & Completion

1. Read `<project>/.gemini-collab/REVIEW.md`.
2. If `STATUS: PASS`:
   - Summarize what was implemented and verified, link to `PLAN.md` and `REVIEW.md`, and finish.
3. If `STATUS: NEEDS_FIX`:
   - Apply the requested fixes in Antigravity.app, then repeat Phase 3 (up to 3 fix cycles; if still failing after 3 cycles, stop and ask the user).

## Semi-Auto Fallback

If the built-in browser cannot access or submit prompts to `gemini.google.com` (e.g., auth restriction or user preference), smoothly fall back to semi-auto mode:
- Print the exact short prompt for the user to paste into Gemini, wait for the user to confirm `PLAN.md` / `REVIEW.md` is written, and continue from Phase 2 / Phase 4.
