# antigravity-gemini-mcp

> **Disclaimer:** Unofficial community tool. Not affiliated with, endorsed by, or sponsored by Google.

A zero-dependency local **Model Context Protocol (MCP)** server (Streamable HTTP + OAuth 2.1) designed for connecting **Gemini (Web / Mobile / Antigravity.app built-in browser)** to your local workspace so you can offload **planning, code review, and test verification** to Gemini while keeping **implementation in Antigravity.app**.

---

## Why?

When building software with Antigravity, spending Antigravity tokens on initial architecture exploration, planning, and repeated test-log inspection burns quota quickly. With this bridge:

1. **Plan in Gemini** (reads local code via MCP and writes `PLAN.md`)
2. **Implement in Antigravity.app** ("Implement according to `PLAN.md`")
3. **Review & Test in Gemini** (inspects `git_diff` and runs `run_tests` locally)

## Features

- **Zero npm dependencies, zero build step** (Node.js 20+ standard modules only; works on macOS / Linux / Windows)
- **Gemini Custom MCP ready**:
  - Streamable HTTP (`/mcp`)
  - OAuth 2.1 with PKCE (`S256`), Discovery (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`), Dynamic Client Registration (`/oauth/register`)
  - Handles long OAuth `state` parameters (>2,000 chars) without truncation
  - Also supports static Bearer token (`Authorization: Bearer <AUTH_SECRET>`)
- **10 focused planning, context & QA tools**:
  - Exploration & planning: `list_projects`, `list_files`, `read_file`, `search_code`, `write_plan_file` (`.md`/`.txt` only)
  - Review & testing: `git_status`, `git_diff`, `run_tests`
  - Antigravity context sharing: `list_antigravity_sessions`, `read_antigravity_session` (sanitized user/assistant turns only, no raw tool logs)

## Quick Start

### 1. Configure (optional)

```bash
cp .env.example .env
```

Edit `.env` and set `ALLOWED_ROOTS` to the parent directory of your projects (comma-separated). If omitted, it defaults to the parent directory of this repo.

### 2. Run with Cloudflare Quick Tunnel (macOS / Linux)

Requires `node` (>= 20) and `cloudflared` (`brew install cloudflared`).

```bash
npm run tunnel
```

Or run the server directly (any OS, including Windows) and expose `http://127.0.0.1:8787` with your preferred HTTPS tunnel:

```bash
npm start
```

### 3. Auto-start on login (macOS LaunchAgent)

```bash
npm run daemon:install   # installs & starts background service + tunnel
npm run status           # shows Public MCP URL and AUTH_SECRET
npm run daemon:uninstall # stops & removes background service
```

For a **fixed URL** that never changes across restarts, create a Cloudflare Named Tunnel and set `CLOUDFLARED_TUNNEL_TOKEN` (and `PUBLIC_BASE_URL`) in `.env`.

### 4. Connect in Gemini

1. Open [gemini.google.com](https://gemini.google.com) (or Antigravity.app's built-in browser).
2. Go to **Settings → Connected Apps → Add a custom app**.
3. Enter your tunnel's MCP URL:
   ```text
   https://<your-tunnel-host>/mcp
   ```
4. When the OAuth consent page opens, enter the **`AUTH_SECRET`** shown by `npm run status` (or startup logs) and approve.

### 5. Install the Antigravity Skills (`gemini-collab`, `/relay`, `/gemini`, optional)

Copy the bundled skills so you can run `/relay` or `/gemini` (both share the same workflow: `<task>`, `review`, `apply`, or clipboard relay):

```bash
mkdir -p ~/.agents/skills/gemini-collab ~/.agents/skills/relay ~/.agents/skills/gemini
cp skill/gemini-collab/SKILL.md ~/.agents/skills/gemini-collab/SKILL.md
cp skill/relay/SKILL.md ~/.agents/skills/relay/SKILL.md
cp skill/gemini/SKILL.md ~/.agents/skills/gemini/SKILL.md
```

## Security Notes

- **Directory Sandboxing**: All file and git operations resolve symlinks and reject any path outside `ALLOWED_ROOTS`.
- **Plan File Guard**: `write_plan_file` only allows `.md` and `.txt` files.
- **Command Execution (`run_tests`)**: `run_tests` runs shell commands inside `ALLOWED_ROOTS`. Keep `AUTH_SECRET` private, avoid connecting untrusted repositories (prompt injection risk), and optionally restrict allowed commands via `ALLOWED_TEST_PREFIXES` in `.env` (e.g. `ALLOWED_TEST_PREFIXES=npm,pnpm,pytest,go,cargo,node`).
- **Local State**: `.env`, `.state/auth_secret`, and `.state/oauth_store.json` are gitignored. Never commit them.

## Self-Test

```bash
npm test
```

## License

MIT
