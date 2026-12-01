import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const BRIDGE_ROOT = path.resolve(__dirname, '..');
export const STATE_DIR = path.join(BRIDGE_ROOT, '.state');

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadDotEnv(path.join(BRIDGE_ROOT, '.env'));

function ensureAuthSecret() {
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const secretFile = path.join(STATE_DIR, 'auth_secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing) return existing;
  }
  const generated = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(secretFile, `${generated}\n`, { mode: 0o600 });
  return generated;
}

function parseAllowedRoots(raw) {
  const defaultRoot = path.resolve(BRIDGE_ROOT, '..');
  const list = (raw || defaultRoot)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => {
      const resolved = path.resolve(p);
      try {
        return fs.realpathSync(resolved);
      } catch {
        return resolved;
      }
    });
  return Array.from(new Set(list));
}

function parseList(raw) {
  return (raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const config = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 8787),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
  allowedRoots: parseAllowedRoots(process.env.ALLOWED_ROOTS),
  allowedTestPrefixes: parseList(process.env.ALLOWED_TEST_PREFIXES),
  allowAntigravitySessions: process.env.ALLOW_ANTIGRAVITY_SESSIONS !== 'false',
  antigravityBrainDir: path.resolve(
    process.env.ANTIGRAVITY_BRAIN_DIR ||
      path.join(os.homedir(), '.gemini', 'antigravity', 'brain')
  ),
  authSecret: ensureAuthSecret(),
  allowUnauthenticated: process.env.ALLOW_UNAUTHENTICATED === 'true',
  cmdTimeoutSec: Number(process.env.CMD_TIMEOUT_SEC || 180),
};

export function isPathAllowed(targetPath) {
  const resolved = path.resolve(targetPath);
  let real = resolved;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    // For non-existent paths, resolve the deepest existing ancestor
    let cur = resolved;
    while (!fs.existsSync(cur)) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
    try {
      const realAncestor = fs.realpathSync(cur);
      real = path.join(realAncestor, path.relative(cur, resolved));
    } catch {
      real = resolved;
    }
  }

  for (const root of config.allowedRoots) {
    const rel = path.relative(root, real);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      return { allowed: true, realPath: real };
    }
  }
  return { allowed: false, realPath: real };
}

export function resolveSafePath(inputPath, baseDir = null) {
  if (!inputPath || typeof inputPath !== 'string') {
    throw new Error('Path is required');
  }
  const candidate = path.isAbsolute(inputPath)
    ? inputPath
    : path.resolve(baseDir || config.allowedRoots[0], inputPath);
  const check = isPathAllowed(candidate);
  if (!check.allowed) {
    throw new Error(
      `Access denied: "${candidate}" is outside ALLOWED_ROOTS (${config.allowedRoots.join(', ')})`
    );
  }
  return check.realPath;
}
