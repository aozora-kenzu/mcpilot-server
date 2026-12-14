import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, STATE_DIR } from './config.mjs';

const STORE_FILE = path.join(STATE_DIR, 'oauth_store.json');
const ACCESS_TOKEN_TTL_SEC = 60 * 60 * 24 * 30; // 30 days
const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const authCodes = new Map();

function loadStore() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(STORE_FILE)) {
    return { clients: {}, accessTokens: {}, refreshTokens: {} };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    return {
      clients: parsed.clients || {},
      accessTokens: parsed.accessTokens || {},
      refreshTokens: parsed.refreshTokens || {},
    };
  } catch {
    return { clients: {}, accessTokens: {}, refreshTokens: {} };
  }
}

const store = loadStore();

function saveStore() {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
}

export function getBaseUrl(req) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const proto =
    (req.headers['x-forwarded-proto'] || '').toString().split(',')[0].trim() ||
    'http';
  const host =
    (req.headers['x-forwarded-host'] || req.headers.host || `${config.host}:${config.port}`)
      .toString()
      .split(',')[0]
      .trim();
  return `${proto}://${host}`;
}

export function verifyAccessToken(authHeader) {
  if (config.allowUnauthenticated) return { ok: true, mode: 'unauthenticated' };
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return { ok: false };

  // Direct static bearer token (AUTH_SECRET)
  if (safeEqual(token, config.authSecret)) {
    return { ok: true, mode: 'static_bearer' };
  }

  // OAuth issued access token
  const rec = store.accessTokens[token];
  if (!rec) return { ok: false };
  if (rec.expiresAt && Date.now() > rec.expiresAt) {
    delete store.accessTokens[token];
    saveStore();
    return { ok: false };
  }
  return { ok: true, mode: 'oauth', clientId: rec.clientId, scope: rec.scope };
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sha256Base64Url(input) {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getProtectedResourceMetadata(baseUrl) {
  return {
    resource: `${baseUrl}/mcp`,
    authorization_servers: [baseUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: ['mcp:tools'],
  };
}

export function getAuthorizationServerMetadata(baseUrl) {
  return {
    issuer: baseUrl,
    authorization_endpoint: `${baseUrl}/oauth/authorize`,
    token_endpoint: `${baseUrl}/oauth/token`,
    registration_endpoint: `${baseUrl}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
    ],
    scopes_supported: ['mcp:tools'],
  };
}

export function handleDynamicRegistration(body) {
  const clientId = `mcp_${crypto.randomBytes(12).toString('hex')}`;
  const clientSecret = crypto.randomBytes(24).toString('hex');
  const redirectUris = Array.isArray(body?.redirect_uris) ? body.redirect_uris : [];
  const clientName = typeof body?.client_name === 'string' ? body.client_name : 'MCP Client';
  const authMethod =
    typeof body?.token_endpoint_auth_method === 'string'
      ? body.token_endpoint_auth_method
      : 'none';

  const client = {
    client_id: clientId,
    client_secret: authMethod === 'none' ? undefined : clientSecret,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: authMethod,
  };

  store.clients[clientId] = client;
  saveStore();
  return client;
}

export function renderAuthorizePage(params, errorMessage = '') {
  // Preserve full state string without any length truncation (Gemini can send >2000 chars)
  const fields = [
    'client_id',
    'redirect_uri',
    'response_type',
    'scope',
    'state',
    'code_challenge',
    'code_challenge_method',
    'resource',
  ];

  const hiddenInputs = fields
    .map(
      (k) =>
        `<input type="hidden" name="${k}" value="${escapeHtml(params[k] || '')}" />`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize mcpilot-server</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #0d1117; color: #e6edf3; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 12px; padding: 28px; width: 100%; max-width: 440px; box-shadow: 0 20px 50px rgba(0,0,0,0.45); }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p { font-size: 0.9rem; color: #8b949e; line-height: 1.5; }
    .meta { background: #0d1117; border: 1px solid #21262d; border-radius: 8px; padding: 12px; font-size: 0.82rem; margin: 14px 0; word-break: break-all; }
    label { display: block; font-size: 0.85rem; margin-bottom: 6px; font-weight: 600; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #30363d; background: #0d1117; color: #f0f6fc; font-size: 0.95rem; }
    button { margin-top: 16px; width: 100%; padding: 11px; border: none; border-radius: 8px; background: #238636; color: white; font-weight: 600; font-size: 0.95rem; cursor: pointer; }
    button:hover { background: #2ea043; }
    .err { color: #ffa198; background: #490202; border: 1px solid #f85149; padding: 10px; border-radius: 8px; font-size: 0.85rem; margin-bottom: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize mcpilot-server</h1>
    <p>Allow this MCP client to access configured local project roots and run tools on your machine.</p>
    <div class="meta">
      <div><strong>Client ID:</strong> ${escapeHtml(params.client_id || '(unspecified)')}</div>
      <div><strong>Redirect URI:</strong> ${escapeHtml(params.redirect_uri || '(unspecified)')}</div>
      <div><strong>Allowed Roots:</strong> ${escapeHtml(config.allowedRoots.join(', '))}</div>
    </div>
    ${errorMessage ? `<div class="err">${escapeHtml(errorMessage)}</div>` : ''}
    <form method="POST" action="/oauth/authorize">
      ${hiddenInputs}
      <label for="passphrase">AUTH_SECRET (from MCPilotUI Copy AUTH)</label>
      <input id="passphrase" name="passphrase" type="password" required autofocus placeholder="Enter AUTH_SECRET" />
      <button type="submit">Authorize &amp; Connect</button>
    </form>
  </div>
</body>
</html>`;
}

export function issueAuthorizationCode(params) {
  if (!safeEqual(params.passphrase || '', config.authSecret)) {
    return { ok: false, error: 'Invalid AUTH_SECRET.' };
  }
  if (!params.redirect_uri) {
    return { ok: false, error: 'redirect_uri is required.' };
  }

  const code = crypto.randomBytes(24).toString('base64url');
  authCodes.set(code, {
    clientId: params.client_id || 'default',
    redirectUri: params.redirect_uri,
    codeChallenge: params.code_challenge || '',
    codeChallengeMethod: params.code_challenge_method || 'S256',
    scope: params.scope || 'mcp:tools',
    expiresAt: Date.now() + AUTH_CODE_TTL_MS,
  });

  const redirect = new URL(params.redirect_uri);
  redirect.searchParams.set('code', code);
  if (params.state) {
    redirect.searchParams.set('state', params.state);
  }
  return { ok: true, redirectUrl: redirect.toString() };
}

export function exchangeToken(params) {
  const grantType = params.grant_type;

  if (grantType === 'authorization_code') {
    const code = params.code;
    const record = authCodes.get(code);
    if (!record) {
      return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid or expired authorization code' } };
    }
    authCodes.delete(code);

    if (Date.now() > record.expiresAt) {
      return { status: 400, body: { error: 'invalid_grant', error_description: 'Authorization code expired' } };
    }
    if (params.redirect_uri && params.redirect_uri !== record.redirectUri) {
      return { status: 400, body: { error: 'invalid_grant', error_description: 'redirect_uri mismatch' } };
    }
    if (record.codeChallenge) {
      const verifier = params.code_verifier || '';
      const computed =
        record.codeChallengeMethod === 'plain' ? verifier : sha256Base64Url(verifier);
      if (!safeEqual(computed, record.codeChallenge)) {
        return { status: 400, body: { error: 'invalid_grant', error_description: 'PKCE code_verifier mismatch' } };
      }
    }

    const accessToken = `mcpilot_${crypto.randomBytes(32).toString('base64url')}`;
    const refreshToken = `mcpilot_r_${crypto.randomBytes(32).toString('base64url')}`;
    const expiresAt = Date.now() + ACCESS_TOKEN_TTL_SEC * 1000;

    store.accessTokens[accessToken] = {
      clientId: record.clientId,
      scope: record.scope,
      expiresAt,
    };
    store.refreshTokens[refreshToken] = {
      clientId: record.clientId,
      scope: record.scope,
    };
    saveStore();

    return {
      status: 200,
      body: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope: record.scope,
      },
    };
  }

  if (grantType === 'refresh_token') {
    const rt = params.refresh_token;
    const rec = store.refreshTokens[rt];
    if (!rec) {
      return { status: 400, body: { error: 'invalid_grant', error_description: 'Invalid refresh_token' } };
    }
    const accessToken = `mcpilot_${crypto.randomBytes(32).toString('base64url')}`;
    store.accessTokens[accessToken] = {
      clientId: rec.clientId,
      scope: rec.scope,
      expiresAt: Date.now() + ACCESS_TOKEN_TTL_SEC * 1000,
    };
    saveStore();

    return {
      status: 200,
      body: {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: rt,
        scope: rec.scope,
      },
    };
  }

  return {
    status: 400,
    body: { error: 'unsupported_grant_type', error_description: `Unsupported grant_type: ${grantType}` },
  };
}
