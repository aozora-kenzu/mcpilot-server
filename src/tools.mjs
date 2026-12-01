import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config, resolveSafePath } from './config.mjs';

const DEFAULT_IGNORE_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  'target',
  'coverage',
  '.turbo',
  '.cache',
]);

function truncateText(text, maxChars = 16000) {
  if (!text || text.length <= maxChars) return text || '';
  const headLen = Math.floor(maxChars * 0.45);
  const tailLen = Math.floor(maxChars * 0.45);
  const omitted = text.length - headLen - tailLen;
  return (
    text.slice(0, headLen) +
    `\n\n... [truncated ${omitted} chars] ...\n\n` +
    text.slice(text.length - tailLen)
  );
}

function runSpawn(cmd, args, options = {}) {
  const { cwd, timeoutMs = 60000, env = process.env, shell = false } = options;
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const child = spawn(cmd, args, {
      cwd,
      env,
      shell,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            child.kill('SIGTERM');
            setTimeout(() => child.kill('SIGKILL'), 3000).unref();
          }, timeoutMs)
        : null;

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (timer) clearTimeout(timer);
      resolve({
        exitCode: -1,
        stdout,
        stderr: `${stderr}\n${err.message}`.trim(),
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });

    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      resolve({
        exitCode: code ?? -1,
        stdout,
        stderr,
        timedOut,
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

function okText(text) {
  return {
    content: [{ type: 'text', text }],
  };
}

function okJson(obj) {
  return {
    content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }],
  };
}

async function toolListProjects() {
  const projects = [];
  for (const root of config.allowedRoots) {
    if (!fs.existsSync(root)) continue;
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const fullPath = path.join(root, entry.name);
      const isGit = fs.existsSync(path.join(fullPath, '.git'));
      projects.push({
        name: entry.name,
        path: fullPath,
        is_git: isGit,
      });
    }
  }
  return okJson({
    allowed_roots: config.allowedRoots,
    projects,
  });
}

async function toolListFiles(args) {
  const dirPath = resolveSafePath(args.path);
  const maxDepth = Math.min(Math.max(Number(args.max_depth ?? 4), 1), 10);
  const maxEntries = Math.min(Math.max(Number(args.max_entries ?? 300), 10), 2000);
  const includeHidden = Boolean(args.include_hidden ?? false);

  const stat = fs.statSync(dirPath);
  if (!stat.isDirectory()) {
    throw new Error(`Not a directory: ${dirPath}`);
  }

  const results = [];
  let truncated = false;

  function walk(currentDir, depth) {
    if (results.length >= maxEntries) {
      truncated = true;
      return;
    }
    if (depth > maxDepth) return;

    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= maxEntries) {
        truncated = true;
        return;
      }
      if (!includeHidden && entry.name.startsWith('.')) continue;
      if (entry.isDirectory() && DEFAULT_IGNORE_DIRS.has(entry.name)) continue;

      const full = path.join(currentDir, entry.name);
      const rel = path.relative(dirPath, full);
      if (entry.isDirectory()) {
        results.push(`${rel}/`);
        walk(full, depth + 1);
      } else {
        results.push(rel);
      }
    }
  }

  walk(dirPath, 1);
  return okJson({
    root: dirPath,
    count: results.length,
    truncated,
    entries: results,
  });
}

async function toolReadFile(args) {
  const filePath = resolveSafePath(args.path);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const startLine = Math.max(Number(args.start_line ?? 1), 1);
  const endLine = Math.min(
    Number(args.end_line ?? startLine + 299),
    totalLines
  );

  const slice = lines.slice(startLine - 1, endLine);
  const numbered = slice.map((line, i) => `${startLine + i}: ${line}`).join('\n');
  const header = `File: ${filePath} (lines ${startLine}-${endLine} of ${totalLines})\n---\n`;
  return okText(header + truncateText(numbered, 24000));
}

async function toolSearchCode(args) {
  const dirPath = resolveSafePath(args.path);
  const query = String(args.query || '').trim();
  if (!query) throw new Error('query is required');
  const maxResults = Math.min(Math.max(Number(args.max_results ?? 60), 1), 200);
  const glob = args.glob ? String(args.glob) : null;

  const rgArgs = [
    '--line-number',
    '--no-heading',
    '--color',
    'never',
    '--max-count',
    '20',
  ];
  if (args.case_sensitive === false) rgArgs.push('-i');
  if (args.fixed_strings !== false) rgArgs.push('-F');
  if (glob) rgArgs.push('--glob', glob);
  rgArgs.push('--', query, dirPath);

  let res = await runSpawn('rg', rgArgs, { cwd: dirPath, timeoutMs: 20000 });
  if (res.exitCode === -1) {
    // Fallback to grep if rg is unavailable
    const grepArgs = ['-rn', '--exclude-dir=.git', '--exclude-dir=node_modules'];
    if (args.case_sensitive === false) grepArgs.push('-i');
    if (args.fixed_strings !== false) grepArgs.push('-F');
    grepArgs.push('--', query, dirPath);
    res = await runSpawn('grep', grepArgs, { cwd: dirPath, timeoutMs: 20000 });
  }

  const lines = res.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(0, maxResults)
    .map((line) => (line.startsWith(dirPath) ? line.slice(dirPath.length + 1) : line));

  return okJson({
    path: dirPath,
    query,
    match_count: lines.length,
    matches: lines,
  });
}

async function toolGitStatus(args) {
  const projectPath = resolveSafePath(args.project_path);
  const [statusRes, logRes] = await Promise.all([
    runSpawn('git', ['status', '--short', '-b'], { cwd: projectPath, timeoutMs: 15000 }),
    runSpawn('git', ['log', '-n', '5', '--oneline'], { cwd: projectPath, timeoutMs: 15000 }),
  ]);

  return okJson({
    project_path: projectPath,
    status: statusRes.stdout.trim(),
    recent_commits: logRes.stdout.trim().split(/\r?\n/).filter(Boolean),
    stderr: [statusRes.stderr, logRes.stderr].filter(Boolean).join('\n').trim() || undefined,
  });
}

async function toolGitDiff(args) {
  const projectPath = resolveSafePath(args.project_path);
  const gitArgs = ['diff'];
  if (args.staged) gitArgs.push('--staged');
  if (args.stat_only) gitArgs.push('--stat');
  if (args.file_path) {
    const safeFile = resolveSafePath(args.file_path, projectPath);
    gitArgs.push('--', path.relative(projectPath, safeFile));
  }

  const res = await runSpawn('git', gitArgs, { cwd: projectPath, timeoutMs: 20000 });
  return okText(
    truncateText(res.stdout || '(no diff)', 24000) +
      (res.stderr ? `\n\n[stderr]\n${res.stderr}` : '')
  );
}

async function toolRunTests(args) {
  const projectPath = resolveSafePath(args.project_path);
  const command = String(args.command || '').trim();
  if (!command) throw new Error('command is required');

  if (config.allowedTestPrefixes.length > 0) {
    const firstToken = command.split(/\s+/)[0];
    const allowed = config.allowedTestPrefixes.some(
      (prefix) => firstToken === prefix || command.startsWith(`${prefix} `)
    );
    if (!allowed) {
      throw new Error(
        `Command "${firstToken}" is not in ALLOWED_TEST_PREFIXES (${config.allowedTestPrefixes.join(', ')})`
      );
    }
  }

  const timeoutSec = Math.min(
    Math.max(Number(args.timeout_sec ?? config.cmdTimeoutSec), 5),
    600
  );

  const isWin = process.platform === 'win32';
  const shellBin = isWin ? process.env.ComSpec || 'cmd.exe' : process.env.SHELL || '/bin/sh';
  const shellArgs = isWin ? ['/d', '/s', '/c', command] : ['-c', command];

  const res = await runSpawn(shellBin, shellArgs, {
    cwd: projectPath,
    timeoutMs: timeoutSec * 1000,
  });

  return okJson({
    project_path: projectPath,
    command,
    passed: res.exitCode === 0 && !res.timedOut,
    exit_code: res.exitCode,
    timed_out: res.timedOut,
    duration_ms: res.durationMs,
    stdout: truncateText(res.stdout, 14000),
    stderr: truncateText(res.stderr, 8000),
  });
}

async function toolWritePlanFile(args) {
  const filePath = resolveSafePath(args.path);
  const content = String(args.content ?? '');
  if (!filePath.endsWith('.md') && !filePath.endsWith('.txt')) {
    throw new Error('For safety, write_plan_file only allows .md or .txt files');
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return okJson({
    written: filePath,
    bytes: Buffer.byteLength(content, 'utf8'),
    message: 'Plan/review file written. You can now hand it to Antigravity.app.',
  });
}

function extractUserRequest(rawContent) {
  const text = String(rawContent || '');
  const match = text.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  return (match ? match[1] : text).trim();
}

function parseTranscriptTurns(transcriptPath) {
  const raw = fs.readFileSync(transcriptPath, 'utf8');
  const turns = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry.type === 'USER_INPUT' && entry.content) {
      const text = extractUserRequest(entry.content);
      if (text) {
        turns.push({
          role: 'user',
          created_at: entry.created_at || null,
          text,
        });
      }
    } else if (entry.type === 'PLANNER_RESPONSE' && typeof entry.content === 'string') {
      const text = entry.content.trim();
      if (text) {
        turns.push({
          role: 'assistant',
          created_at: entry.created_at || null,
          text,
        });
      }
    }
  }
  return turns;
}

function getAntigravitySessionEntries() {
  if (!config.allowAntigravitySessions) {
    throw new Error('Reading Antigravity sessions is disabled (ALLOW_ANTIGRAVITY_SESSIONS=false)');
  }
  const brainDir = config.antigravityBrainDir;
  if (!fs.existsSync(brainDir)) {
    return [];
  }
  const dirs = fs.readdirSync(brainDir, { withFileTypes: true });
  const sessions = [];
  for (const d of dirs) {
    if (!d.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(d.name)) continue;
    const transcriptPath = path.join(brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
    if (!fs.existsSync(transcriptPath)) continue;
    try {
      const stat = fs.statSync(transcriptPath);
      sessions.push({
        conversation_id: d.name,
        transcript_path: transcriptPath,
        updated_at: stat.mtime.toISOString(),
        mtime_ms: stat.mtimeMs,
      });
    } catch {
      // skip unreadable entries
    }
  }
  sessions.sort((a, b) => b.mtime_ms - a.mtime_ms);
  return sessions;
}

async function toolListAntigravitySessions(args) {
  const limit = Math.min(Math.max(Number(args.limit ?? 10), 1), 30);
  const entries = getAntigravitySessionEntries().slice(0, limit);
  const sessions = entries.map((e) => {
    let turns = [];
    try {
      turns = parseTranscriptTurns(e.transcript_path);
    } catch {
      // ignore parse errors
    }
    const firstUser = turns.find((t) => t.role === 'user')?.text || '';
    const lastUser = [...turns].reverse().find((t) => t.role === 'user')?.text || '';
    return {
      conversation_id: e.conversation_id,
      updated_at: e.updated_at,
      turn_count: turns.length,
      first_request_preview: firstUser.slice(0, 120),
      latest_request_preview: lastUser.slice(0, 120),
    };
  });
  return okJson({ sessions });
}

async function toolReadAntigravitySession(args) {
  const sessions = getAntigravitySessionEntries();
  if (sessions.length === 0) {
    throw new Error('No Antigravity sessions found');
  }

  let target;
  if (args.conversation_id) {
    const id = String(args.conversation_id).trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) {
      throw new Error('Invalid conversation_id format');
    }
    target = sessions.find((s) => s.conversation_id === id);
    if (!target) {
      throw new Error(`Antigravity session not found: ${id}`);
    }
  } else {
    target = sessions[0];
  }

  const maxTurns = Math.min(Math.max(Number(args.max_turns ?? 16), 1), 60);
  const allTurns = parseTranscriptTurns(target.transcript_path);
  const recentTurns = allTurns.slice(-maxTurns).map((t) => ({
    role: t.role,
    created_at: t.created_at,
    text: truncateText(t.text, 2000),
  }));

  return okJson({
    conversation_id: target.conversation_id,
    updated_at: target.updated_at,
    total_turns: allTurns.length,
    returned_turns: recentTurns.length,
    turns: recentTurns,
  });
}

export const TOOLS = [
  {
    name: 'list_projects',
    description:
      'List available local projects under ALLOWED_ROOTS (zero Antigravity token cost). Use this first to discover project paths.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    handler: toolListProjects,
  },
  {
    name: 'list_files',
    description:
      'List files and directories inside a project (zero Antigravity token cost). Useful for planning and architecture inspection.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path or path relative to ALLOWED_ROOTS[0]' },
        max_depth: { type: 'integer', description: 'Max recursion depth (default 4, max 10)' },
        max_entries: { type: 'integer', description: 'Max entries to return (default 300)' },
        include_hidden: { type: 'boolean', description: 'Include dotfiles (default false)' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    handler: toolListFiles,
  },
  {
    name: 'read_file',
    description:
      'Read a local file with line numbers (zero Antigravity token cost). Use for code review, planning, and test inspection.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path to read' },
        start_line: { type: 'integer', description: '1-based start line (default 1)' },
        end_line: { type: 'integer', description: '1-based end line (default start_line + 299)' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    handler: toolReadFile,
  },
  {
    name: 'search_code',
    description:
      'Search code in a local project using ripgrep/grep (zero Antigravity token cost).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory path to search' },
        query: { type: 'string', description: 'Search string or regex pattern' },
        glob: { type: 'string', description: 'Optional file glob filter, e.g. "*.ts"' },
        case_sensitive: { type: 'boolean', description: 'Case-sensitive search (default true)' },
        fixed_strings: { type: 'boolean', description: 'Treat query as literal text (default true)' },
        max_results: { type: 'integer', description: 'Max matching lines (default 60)' },
      },
      required: ['path', 'query'],
      additionalProperties: false,
    },
    handler: toolSearchCode,
  },
  {
    name: 'git_status',
    description:
      'Inspect git branch, modified/untracked files, and recent commits (zero Antigravity token cost).',
    inputSchema: {
      type: 'object',
      properties: {
        project_path: { type: 'string', description: 'Project directory path' },
      },
      required: ['project_path'],
      additionalProperties: false,
    },
    handler: toolGitStatus,
  },
  {
    name: 'git_diff',
    description:
      'Inspect git diff of a project to review changes made by Antigravity (zero Antigravity token cost).',
    inputSchema: {
      type: 'object',
      properties: {
        project_path: { type: 'string', description: 'Project directory path' },
        staged: { type: 'boolean', description: 'Show staged diff only (default false)' },
        stat_only: { type: 'boolean', description: 'Show diff --stat summary only (default false)' },
        file_path: { type: 'string', description: 'Optional specific file path to diff' },
      },
      required: ['project_path'],
      additionalProperties: false,
    },
    handler: toolGitDiff,
  },
  {
    name: 'run_tests',
    description:
      'Run test, lint, typecheck, or build commands directly in a project and return exit code and logs (zero Antigravity token cost).',
    inputSchema: {
      type: 'object',
      properties: {
        project_path: { type: 'string', description: 'Project directory path' },
        command: { type: 'string', description: 'Shell command to execute, e.g. "npm test" or "pytest"' },
        timeout_sec: { type: 'integer', description: 'Timeout in seconds (default 180, max 600)' },
      },
      required: ['project_path', 'command'],
      additionalProperties: false,
    },
    handler: toolRunTests,
  },
  {
    name: 'write_plan_file',
    description:
      'Write a markdown/text plan, specification, or test/review report (e.g. PLAN.md, REVIEW.md) into a project so the user can hand it directly to Antigravity.app for implementation.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target .md or .txt file path inside ALLOWED_ROOTS' },
        content: { type: 'string', description: 'Markdown or plain text content to write' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    handler: toolWritePlanFile,
  },
  {
    name: 'list_antigravity_sessions',
    description:
      'List recent Antigravity.app conversation sessions (ID, updated time, and sanitized request previews) so Gemini can locate the active Antigravity context.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Max sessions to return (default 10, max 30)' },
      },
      additionalProperties: false,
    },
    handler: toolListAntigravitySessions,
  },
  {
    name: 'read_antigravity_session',
    description:
      'Read sanitized user and assistant messages from an Antigravity.app conversation (omits raw tool logs and thinking). If conversation_id is omitted, reads the most recently updated session.',
    inputSchema: {
      type: 'object',
      properties: {
        conversation_id: {
          type: 'string',
          description: 'Antigravity conversation ID (optional; defaults to the latest session)',
        },
        max_turns: {
          type: 'integer',
          description: 'Number of most recent user/assistant messages to return (default 16, max 60)',
        },
      },
      additionalProperties: false,
    },
    handler: toolReadAntigravitySession,
  },
];

export const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));
