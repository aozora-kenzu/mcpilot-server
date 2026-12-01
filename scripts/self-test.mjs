import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 18787;
const BASE = `http://127.0.0.1:${PORT}`;
const TEST_SECRET = 'test-secret-for-self-check';

const proc = spawn(process.execPath, ['src/server.mjs'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    AUTH_SECRET: TEST_SECRET,
    ALLOWED_ROOTS: path.resolve(ROOT, '..'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let stderrLog = '';
proc.stderr.on('data', (d) => {
  stderrLog += d.toString();
});

async function waitForHealth() {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server failed to start. stderr: ${stderrLog}`);
}

try {
  const health = await waitForHealth();
  assert.equal(health.status, 'ok');
  assert.ok(health.tools.includes('run_tests'));
  assert.ok(health.tools.includes('write_plan_file'));
  console.log('[PASS] GET /health:', health.tools.length, 'tools registered');

  // 1. Discovery endpoints
  const prm = await (await fetch(`${BASE}/.well-known/oauth-protected-resource`)).json();
  assert.equal(prm.resource, `${BASE}/mcp`);
  const asm = await (await fetch(`${BASE}/.well-known/oauth-authorization-server`)).json();
  assert.equal(asm.authorization_endpoint, `${BASE}/oauth/authorize`);
  console.log('[PASS] OAuth 2.1 Discovery endpoints');

  // 2. Unauthenticated request must return 401 with WWW-Authenticate
  const unauth = await fetch(`${BASE}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
  });
  assert.equal(unauth.status, 401);
  assert.ok(unauth.headers.get('www-authenticate')?.includes('oauth-protected-resource'));
  console.log('[PASS] Unauthenticated /mcp rejected with 401 + resource_metadata');

  // 3. Full OAuth 2.1 PKCE flow with 2500-char state (Gemini edge case)
  const regRes = await fetch(`${BASE}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'SelfTest Gemini',
      redirect_uris: ['https://gemini.google.com/oauth/callback'],
    }),
  });
  assert.equal(regRes.status, 201);
  const client = await regRes.json();

  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const longState = 's'.repeat(2500);

  const authForm = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: 'https://gemini.google.com/oauth/callback',
    response_type: 'code',
    scope: 'mcp:tools',
    state: longState,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    passphrase: TEST_SECRET,
  });

  const authRes = await fetch(`${BASE}/oauth/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: authForm.toString(),
    redirect: 'manual',
  });
  assert.equal(authRes.status, 302);
  const loc = new URL(authRes.headers.get('location'));
  assert.equal(loc.searchParams.get('state'), longState);
  const code = loc.searchParams.get('code');
  assert.ok(code);

  const tokRes = await fetch(`${BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: 'https://gemini.google.com/oauth/callback',
      code_verifier: verifier,
    }).toString(),
  });
  assert.equal(tokRes.status, 200);
  const tok = await tokRes.json();
  assert.ok(tok.access_token);
  console.log('[PASS] OAuth 2.1 DCR + PKCE + 2500-char state flow');

  // 4. MCP initialize, tools/list, tools/call
  const mcpCall = async (method, params = {}, id = 1) => {
    const r = await fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tok.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  const init = await mcpCall('initialize', { protocolVersion: '2025-03-26' }, 1);
  assert.equal(init.result.serverInfo.name, 'antigravity-gemini-mcp');
  console.log('[PASS] MCP initialize');

  const list = await mcpCall('tools/list', {}, 2);
  assert.equal(list.result.tools.length, 10);
  console.log('[PASS] MCP tools/list (10 tools)');

  const projectsRes = await mcpCall('tools/call', { name: 'list_projects', arguments: {} }, 3);
  const parsedProjects = JSON.parse(projectsRes.result.content[0].text);
  assert.ok(parsedProjects.projects.some((p) => p.name === 'antigravity-gemini-mcp'));
  console.log('[PASS] MCP tool list_projects');

  const sessionsRes = await mcpCall(
    'tools/call',
    { name: 'list_antigravity_sessions', arguments: { limit: 3 } },
    4
  );
  const parsedSessions = JSON.parse(sessionsRes.result.content[0].text);
  assert.ok(Array.isArray(parsedSessions.sessions));
  console.log('[PASS] MCP tool list_antigravity_sessions:', parsedSessions.sessions.length, 'found');

  const blockedRes = await mcpCall(
    'tools/call',
    { name: 'read_file', arguments: { path: '/etc/passwd' } },
    5
  );
  assert.equal(blockedRes.result.isError, true);
  assert.ok(blockedRes.result.content[0].text.includes('Access denied'));
  console.log('[PASS] Path traversal outside ALLOWED_ROOTS blocked');

  console.log('\nALL SELF-TESTS PASSED.');
} finally {
  proc.kill('SIGTERM');
}
