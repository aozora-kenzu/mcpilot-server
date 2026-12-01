import crypto from 'node:crypto';
import http from 'node:http';
import { config } from './config.mjs';
import {
  exchangeToken,
  getAuthorizationServerMetadata,
  getBaseUrl,
  getProtectedResourceMetadata,
  handleDynamicRegistration,
  issueAuthorizationCode,
  renderAuthorizePage,
  verifyAccessToken,
} from './oauth.mjs';
import { TOOL_MAP, TOOLS } from './tools.mjs';

const SERVER_INFO = {
  name: 'antigravity-gemini-mcp',
  version: '0.1.0',
};
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

function sendJson(res, statusCode, body, extraHeaders = {}) {
  setCorsHeaders(res);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseFormOrJson(raw, contentType = '') {
  if (contentType.includes('application/json')) {
    return raw ? JSON.parse(raw) : {};
  }
  const params = new URLSearchParams(raw);
  const obj = {};
  for (const [k, v] of params.entries()) {
    obj[k] = v;
  }
  return obj;
}

async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: msg?.id ?? null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const { id, method, params } = msg;
  const isNotification = id === undefined;

  try {
    if (method === 'initialize') {
      const requestedVersion =
        typeof params?.protocolVersion === 'string'
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            'You are the planning, code review, and QA partner for Antigravity.app. Use list_projects/list_files/read_file/search_code to inspect code and design plans, write_plan_file to save implementation specs (e.g. PLAN.md) for Antigravity.app to implement, and git_status/git_diff/run_tests to review and verify changes made in Antigravity.app.',
        },
      };
    }

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (method === 'ping') {
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: TOOLS.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        },
      };
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      console.log(`[mcp] tools/call ${toolName}`);
      const tool = TOOL_MAP.get(toolName);
      if (!tool) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool: ${toolName}` },
        };
      }
      try {
        const result = await tool.handler(toolArgs);
        return { jsonrpc: '2.0', id, result };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Error: ${err?.message || String(err)}` }],
          },
        };
      }
    }

    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    if (isNotification) return null;
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || 'Internal error' },
    };
  }
}

const server = http.createServer(async (req, res) => {
  const reqStart = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - reqStart;
    console.log(`[http] ${req.method} ${req.url} -> ${res.statusCode} (${ms}ms)`);
  });
  try {
    const baseUrl = getBaseUrl(req);
    const url = new URL(req.url || '/', baseUrl);
    const pathname = url.pathname;

    if (req.method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    // Health check
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        server: SERVER_INFO,
        allowed_roots: config.allowedRoots,
        tools: TOOLS.map((t) => t.name),
      });
      return;
    }

    // OAuth 2.1 Discovery Endpoints
    if (
      req.method === 'GET' &&
      (pathname === '/.well-known/oauth-protected-resource' ||
        pathname === '/.well-known/oauth-protected-resource/mcp')
    ) {
      sendJson(res, 200, getProtectedResourceMetadata(baseUrl));
      return;
    }

    if (
      req.method === 'GET' &&
      (pathname === '/.well-known/oauth-authorization-server' ||
        pathname === '/.well-known/openid-configuration')
    ) {
      sendJson(res, 200, getAuthorizationServerMetadata(baseUrl));
      return;
    }

    // Dynamic Client Registration (RFC 7591)
    if (req.method === 'POST' && pathname === '/oauth/register') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const client = handleDynamicRegistration(body);
      sendJson(res, 201, client);
      return;
    }

    // OAuth Authorization Consent Screen
    if (req.method === 'GET' && pathname === '/oauth/authorize') {
      const params = Object.fromEntries(url.searchParams.entries());
      sendHtml(res, 200, renderAuthorizePage(params));
      return;
    }

    if (req.method === 'POST' && pathname === '/oauth/authorize') {
      const raw = await readBody(req);
      const params = parseFormOrJson(raw, req.headers['content-type'] || '');
      const result = issueAuthorizationCode(params);
      if (!result.ok) {
        sendHtml(res, 401, renderAuthorizePage(params, result.error));
        return;
      }
      res.writeHead(302, { Location: result.redirectUrl });
      res.end();
      return;
    }

    // OAuth Token Exchange
    if (req.method === 'POST' && pathname === '/oauth/token') {
      const raw = await readBody(req);
      const params = parseFormOrJson(raw, req.headers['content-type'] || '');
      const { status, body } = exchangeToken(params);
      sendJson(res, status, body, { 'Cache-Control': 'no-store' });
      return;
    }

    // MCP Streamable HTTP endpoint
    if (pathname === '/mcp') {
      const auth = verifyAccessToken(req.headers.authorization || '');
      if (!auth.ok) {
        sendJson(
          res,
          401,
          { error: 'unauthorized', message: 'Valid Bearer or OAuth token required' },
          {
            'WWW-Authenticate': `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource"`,
          }
        );
        return;
      }

      if (req.method === 'GET') {
        setCorsHeaders(res);
        res.writeHead(405, { Allow: 'POST, DELETE, OPTIONS' });
        res.end('Method Not Allowed');
        return;
      }

      if (req.method === 'DELETE') {
        setCorsHeaders(res);
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === 'POST') {
        const raw = await readBody(req);
        let payload;
        try {
          payload = JSON.parse(raw);
        } catch {
          sendJson(res, 400, {
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          });
          return;
        }

        const sessionId =
          req.headers['mcp-session-id'] || `sess_${crypto.randomBytes(8).toString('hex')}`;

        if (Array.isArray(payload)) {
          const responses = (await Promise.all(payload.map(handleJsonRpcMessage))).filter(Boolean);
          if (responses.length === 0) {
            setCorsHeaders(res);
            res.writeHead(202, { 'Mcp-Session-Id': sessionId });
            res.end();
            return;
          }
          sendJson(res, 200, responses, { 'Mcp-Session-Id': sessionId });
          return;
        }

        const response = await handleJsonRpcMessage(payload);
        if (!response) {
          setCorsHeaders(res);
          res.writeHead(202, { 'Mcp-Session-Id': sessionId });
          res.end();
          return;
        }
        sendJson(res, 200, response, { 'Mcp-Session-Id': sessionId });
        return;
      }
    }

    sendJson(res, 404, { error: 'not_found', path: pathname });
  } catch (err) {
    console.error('[server error]', err);
    sendJson(res, 500, { error: 'internal_error', message: err?.message || String(err) });
  }
});

server.listen(config.port, config.host, () => {
  console.log('======================================================');
  console.log(' antigravity-gemini-mcp started');
  console.log(` Local MCP URL : http://${config.host}:${config.port}/mcp`);
  console.log(` Health Check  : http://${config.host}:${config.port}/health`);
  console.log(` Allowed Roots : ${config.allowedRoots.join(', ')}`);
  console.log(` AUTH_SECRET   : ${config.authSecret}`);
  console.log('======================================================');
});
