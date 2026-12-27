import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, statSync, writeFileSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const MAX_OUTPUT_LINES = 400;
const MAX_OUTPUT_BYTES = 32 * 1024;
const MAX_CAPTURE_BYTES = 4 * 1024 * 1024;
const MAX_READ_LINES = 500;
const MAX_READ_BYTES = 48 * 1024;
const MAX_READ_FILE_SCAN = 4 * 1024 * 1024;

export function defaultHostCwd() {
  return process.env.BLOOM_PI_CWD || homedir() || process.cwd();
}

export function resolveHostPath(rawPath, baseCwd = defaultHostCwd()) {
  const base = expandHome(String(baseCwd || '').trim()) || defaultHostCwd();
  const resolvedBase = isAbsolute(base) ? resolve(base) : resolve(defaultHostCwd(), base);
  const input = expandHome(String(rawPath ?? '').trim());
  if (!input) return resolvedBase;
  return isAbsolute(input) ? resolve(input) : resolve(resolvedBase, input);
}

function expandHome(p) {
  if (!p) return '';
  const home = homedir();
  if (p === '~') return home;
  if (p.startsWith('~/') || p.startsWith('~\\')) return join(home, p.slice(2));
  return p;
}

function buildShellEnv(extra = {}) {
  const home = process.env.HOME || homedir();
  const xdgData = process.env.XDG_DATA_HOME || join(home, '.local', 'share');
  const candidateBins = [
    dirname(process.execPath),
    join(home, '.local', 'bin'),
    join(xdgData, 'pi-node', 'current', 'bin'),
    join(home, 'bin'),
  ];
  const existing = String(process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin')
    .split(':')
    .filter(Boolean);
  const merged = [];
  const seen = new Set();
  for (const dir of [...candidateBins, ...existing]) {
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    merged.push(dir);
  }
  return {
    ...process.env,
    HOME: home,
    PATH: merged.join(':'),
    ...extra,
  };
}

function killProcessGroup(pid, sig) {
  if (!pid) return;
  try {
    process.kill(-pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {
      // Process already exited.
    }
  }
}

export function truncateBashOutput(fullText, prefix = 'bloom-pi-bash') {
  const text = String(fullText ?? '');
  const lines = text.split('\n');
  const byteLen = Buffer.byteLength(text, 'utf8');
  if (lines.length <= MAX_OUTPUT_LINES && byteLen <= MAX_OUTPUT_BYTES) {
    return { output: text, truncated: false, full_output_path: undefined };
  }

  let fullOutputPath;
  try {
    const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    fullOutputPath = join(tmpdir(), `${prefix}-${id}.log`);
    writeFileSync(fullOutputPath, text, 'utf8');
  } catch {
    fullOutputPath = undefined;
  }

  // Keep head (40 lines) + tail (up to 320 lines) within MAX_OUTPUT_BYTES.
  let preview;
  if (lines.length > MAX_OUTPUT_LINES) {
    const headCount = 40;
    const tailCount = MAX_OUTPUT_LINES - headCount - 1;
    const omitted = Math.max(0, lines.length - headCount - tailCount);
    preview = [
      ...lines.slice(0, headCount),
      `... [${omitted} lines omitted] ...`,
      ...lines.slice(-tailCount),
    ].join('\n');
  } else {
    preview = text;
  }

  if (Buffer.byteLength(preview, 'utf8') > MAX_OUTPUT_BYTES) {
    const buf = Buffer.from(preview, 'utf8');
    const headBuf = buf.subarray(0, 4096).toString('utf8');
    const tailBuf = buf.subarray(buf.length - (MAX_OUTPUT_BYTES - 4608)).toString('utf8');
    preview = `${headBuf}\n... [truncated to ${MAX_OUTPUT_BYTES} bytes] ...\n${tailBuf}`;
  }

  const hint = fullOutputPath
    ? `\n[Output truncated (${byteLen} bytes, ${lines.length} lines). Full output saved to ${fullOutputPath} — inspect with read using offset/limit.]`
    : `\n[Output truncated (${byteLen} bytes, ${lines.length} lines).]`;

  return {
    output: preview + hint,
    truncated: true,
    full_output_path: fullOutputPath,
  };
}

export async function execHostBash({
  command,
  cwd = undefined,
  defaultCwd = defaultHostCwd(),
  timeoutSeconds = 120,
  background = false,
  signal,
  envExtra = {},
}) {
  const cmd = String(command ?? '');
  if (!cmd.trim()) throw new Error('command is required.');
  signal?.throwIfAborted?.();

  const workDir = resolveHostPath(cwd || '', defaultCwd);
  if (!existsSync(workDir)) {
    throw new Error(`Working directory does not exist: ${workDir}`);
  }
  if (!statSync(workDir).isDirectory()) {
    throw new Error(`Working directory is not a directory: ${workDir}`);
  }

  const env = buildShellEnv(envExtra);
  const startedAt = Date.now();

  if (background) {
    const id = `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
    const logPath = join(tmpdir(), `bloom-pi-bg-${id}.log`);
    const fd = openSync(logPath, 'a');
    let spawnError = '';
    let exitedCode = null;
    const child = spawn('bash', ['-c', cmd], {
      cwd: workDir,
      env,
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    try {
      closeSync(fd);
    } catch {
      // ignore
    }
    child.on('error', (err) => {
      spawnError = err.message || String(err);
    });
    child.on('exit', (code) => {
      exitedCode = code;
    });
    child.unref();

    await new Promise((r) => setTimeout(r, 120));
    if (spawnError) throw new Error(`Failed to start background command: ${spawnError}`);

    return {
      status: exitedCode !== null ? 'exited' : 'running_in_background',
      pid: child.pid,
      cwd: workDir,
      log_path: logPath,
      ...(exitedCode !== null ? { exit_code: exitedCode } : {}),
    };
  }

  const timeoutMs = Math.min(3600, Math.max(1, Number(timeoutSeconds) || 120)) * 1000;

  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    let capturedBytes = 0;
    let captureCapped = false;
    const chunks = [];
    let killEscalationTimer = null;
    let drainTimer = null;

    const child = spawn('bash', ['-c', cmd], {
      cwd: workDir,
      env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const onChunk = (buf) => {
      if (captureCapped) return;
      if (capturedBytes + buf.length <= MAX_CAPTURE_BYTES) {
        chunks.push(buf);
        capturedBytes += buf.length;
      } else {
        const remain = Math.max(0, MAX_CAPTURE_BYTES - capturedBytes);
        if (remain > 0) {
          chunks.push(buf.subarray(0, remain));
          capturedBytes += remain;
        }
        captureCapped = true;
      }
    };

    child.stdout?.on('data', onChunk);
    child.stderr?.on('data', onChunk);

    const terminate = (reason) => {
      if (reason === 'timeout') timedOut = true;
      if (reason === 'abort') aborted = true;
      killProcessGroup(child.pid, 'SIGTERM');
      killEscalationTimer = setTimeout(() => {
        killProcessGroup(child.pid, 'SIGKILL');
      }, 1200);
      killEscalationTimer.unref?.();
    };

    const timeoutTimer = setTimeout(() => terminate('timeout'), timeoutMs);
    const onAbort = () => terminate('abort');
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (killEscalationTimer) clearTimeout(killEscalationTimer);
      if (drainTimer) clearTimeout(drainTimer);
      signal?.removeEventListener?.('abort', onAbort);
    };

    const finalize = (code, sig) => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        child.stdout?.destroy();
        child.stderr?.destroy();
      } catch {
        // ignore
      }

      if (aborted) {
        const err = new Error('Command stopped.');
        err.name = 'AbortError';
        rejectPromise(err);
        return;
      }

      let rawText = Buffer.concat(chunks).toString('utf8');
      if (captureCapped) {
        rawText += `\n[Capture capped at ${MAX_CAPTURE_BYTES} bytes to protect server memory.]`;
      }
      const trunc = truncateBashOutput(rawText);
      const exitCode = typeof code === 'number' ? code : sig ? 128 : 1;
      const wallTimeSeconds = Number(((Date.now() - startedAt) / 1000).toFixed(2));

      resolvePromise({
        output: trunc.output,
        exit_code: exitCode,
        cwd: workDir,
        truncated: trunc.truncated,
        ...(trunc.full_output_path ? { full_output_path: trunc.full_output_path } : {}),
        ...(timedOut ? { timed_out: true, timeout_seconds: timeoutMs / 1000 } : {}),
        wall_time_seconds: wallTimeSeconds,
      });
    };

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectPromise(new Error(`Failed to execute bash command: ${err.message}`));
    });

    // Listen on 'exit' with a brief pipe drain so backgrounded subcommands (`cmd &`)
    // do not block the tool return by holding inherited stdout/stderr descriptors open.
    child.on('exit', (code, sig) => {
      drainTimer = setTimeout(() => finalize(code, sig), 60);
    });
    child.on('close', (code, sig) => {
      finalize(code, sig);
    });
  });
}

export async function readHostFile({
  signal = undefined,
  path: rawPath,
  offset = 1,
  limit = 200,
  cwd = undefined,
  defaultCwd = defaultHostCwd(),
}) {
  if (!String(rawPath ?? '').trim()) throw new Error('path is required.');
  const target = resolveHostPath(rawPath, cwd || defaultCwd);
  let info;
  try {
    info = await stat(target);
  } catch (err) {
    throw new Error(`Cannot access ${target}: ${err.code === 'ENOENT' ? 'File or directory does not exist' : err.message}`);
  }

  signal?.throwIfAborted();
  if (info.isDirectory()) {
    const entries = await readdir(target, { withFileTypes: true });
    entries.sort((a, b) => {
      const aDir = a.isDirectory() ? 0 : 1;
      const bDir = b.isDirectory() ? 0 : 1;
      if (aDir !== bDir) return aDir - bDir;
      return a.name.localeCompare(b.name);
    });
    const capped = entries.slice(0, 300).map((e) => (e.isDirectory() ? `${e.name}/` : e.isSymbolicLink() ? `${e.name}@` : e.name));
    return {
      path: target,
      kind: 'directory',
      total_entries: entries.length,
      entries: capped,
      ...(entries.length > 300 ? { truncated: true } : {}),
    };
  }

  if (info.size > MAX_READ_FILE_SCAN) {
    throw new Error(
      `File is ${info.size} bytes (> ${MAX_READ_FILE_SCAN} bytes). Use bash (e.g. head, tail, sed, grep, or python) to inspect specific sections.`,
    );
  }

  const buf = await readFile(target, { signal });
  const probeLen = Math.min(buf.length, 4096);
  for (let i = 0; i < probeLen; i++) {
    if (buf[i] === 0) {
      return {
        path: target,
        kind: 'binary',
        size_bytes: info.size,
        message: 'Binary file detected. Use bash tools if you need metadata or hex/header inspection.',
      };
    }
  }

  const text = buf.toString('utf8');
  const lines = text.split('\n');
  const totalLines = lines.length;
  const startLine = Math.min(Math.max(1, Math.floor(Number(offset) || 1)), Math.max(1, totalLines));
  const maxLines = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(Number(limit) || 200)));

  const outLines = [];
  let usedBytes = 0;
  let endLine = startLine - 1;
  for (let i = startLine - 1; i < Math.min(totalLines, startLine - 1 + maxLines); i++) {
    const formatted = `${i + 1}: ${lines[i]}`;
    const lineBytes = Buffer.byteLength(formatted, 'utf8') + 1;
    if (outLines.length > 0 && usedBytes + lineBytes > MAX_READ_BYTES) break;
    outLines.push(formatted);
    usedBytes += lineBytes;
    endLine = i + 1;
  }

  return {
    path: target,
    kind: 'file',
    total_lines: totalLines,
    start_line: startLine,
    end_line: Math.max(startLine, endLine),
    ...(endLine < totalLines ? { next_offset: endLine + 1 } : {}),
    content: outLines.join('\n'),
  };
}

export async function writeHostFile({
  signal = undefined,
  path: rawPath,
  content,
  cwd = undefined,
  defaultCwd = defaultHostCwd(),
}) {
  if (!String(rawPath ?? '').trim()) throw new Error('path is required.');
  if (content === undefined || content === null) throw new Error('content is required.');
  const target = resolveHostPath(rawPath, cwd || defaultCwd);
  const body = String(content);
  signal?.throwIfAborted();
  await mkdir(dirname(target), { recursive: true });
  signal?.throwIfAborted();
  await writeFile(target, body, 'utf8');
  return {
    path: target,
    bytes: Buffer.byteLength(body, 'utf8'),
    lines: body.split('\n').length,
  };
}

function buildCompactDiff(beforeText, afterText, maxBytes = 4096) {
  const beforeLines = beforeText.split('\n');
  const afterLines = afterText.split('\n');
  let prefix = 0;
  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] === afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix++;
  }
  const ctxStart = Math.max(0, prefix - 2);
  const beforeEnd = beforeLines.length - suffix;
  const afterEnd = afterLines.length - suffix;
  const ctxAfter = Math.min(afterLines.length, afterEnd + 2);

  const out = [`@@ line ${prefix + 1} @@`];
  for (let i = ctxStart; i < prefix; i++) out.push(`  ${beforeLines[i]}`);
  for (let i = prefix; i < beforeEnd; i++) out.push(`- ${beforeLines[i]}`);
  for (let i = prefix; i < afterEnd; i++) out.push(`+ ${afterLines[i]}`);
  for (let i = afterEnd; i < ctxAfter; i++) out.push(`  ${afterLines[i]}`);

  const joined = out.join('\n');
  if (Buffer.byteLength(joined, 'utf8') <= maxBytes) return joined;
  return Buffer.from(joined, 'utf8').subarray(0, maxBytes).toString('utf8') + '\n... [diff preview truncated]';
}

export function applyTextPatch(originalRaw, { oldText = undefined, newText = undefined, edits = undefined, label = 'document' } = {}) {
  const rawList =
    Array.isArray(edits) && edits.length > 0
      ? edits
      : oldText !== undefined
        ? [{ oldText, newText: newText ?? '' }]
        : [];
  if (!rawList.length) {
    throw new Error('Provide oldText and newText (or a non-empty edits array of { oldText, newText }).');
  }

  const textStr = String(originalRaw ?? '');
  const hadCrlf = textStr.includes('\r\n');
  const source = hadCrlf ? textStr.replace(/\r\n/g, '\n') : textStr;

  const located = [];
  for (let idx = 0; idx < rawList.length; idx++) {
    const item = rawList[idx];
    const findRaw = String(item?.oldText ?? '');
    const repRaw = String(item?.newText ?? '');
    const findStr = hadCrlf ? findRaw.replace(/\r\n/g, '\n') : findRaw;
    const repStr = hadCrlf ? repRaw.replace(/\r\n/g, '\n') : repRaw;
    if (!findStr) throw new Error(`Edit #${idx + 1}: oldText cannot be empty.`);

    const firstIdx = source.indexOf(findStr);
    if (firstIdx === -1) {
      throw new Error(`Edit #${idx + 1}: oldText did not match ${label}. Read the current lines first to match exact whitespace.`);
    }
    const secondIdx = source.indexOf(findStr, firstIdx + 1);
    if (secondIdx !== -1) {
      throw new Error(
        `Edit #${idx + 1}: oldText matched multiple locations in ${label}. Include more surrounding lines so the match is unique.`,
      );
    }
    located.push({ start: firstIdx, end: firstIdx + findStr.length, replace: repStr, index: idx });
  }

  located.sort((a, b) => a.start - b.start);
  for (let i = 1; i < located.length; i++) {
    if (located[i].start < located[i - 1].end) {
      throw new Error('Edits overlap in the target content. Merge overlapping changes into one edit.');
    }
  }

  const firstChangedLine = source.slice(0, located[0].start).split('\n').length;
  let updated = source;
  for (let i = located.length - 1; i >= 0; i--) {
    const h = located[i];
    updated = updated.slice(0, h.start) + h.replace + updated.slice(h.end);
  }

  return {
    content: hadCrlf ? updated.replace(/\n/g, '\r\n') : updated,
    edits_applied: located.length,
    first_changed_line: firstChangedLine,
    diff: buildCompactDiff(source, updated),
  };
}

export function paginateTextLines(rawText, { offset = 1, limit = 250, maxBytes = MAX_READ_BYTES } = {}) {
  const text = String(rawText ?? '');
  const lines = text.split('\n');
  const totalLines = lines.length;
  const startLine = Math.min(Math.max(1, Math.floor(Number(offset) || 1)), Math.max(1, totalLines));
  const maxLines = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(Number(limit) || 250)));

  const outLines = [];
  let usedBytes = 0;
  let endLine = startLine - 1;
  for (let i = startLine - 1; i < Math.min(totalLines, startLine - 1 + maxLines); i++) {
    const formatted = `${i + 1}: ${lines[i]}`;
    const lineBytes = Buffer.byteLength(formatted, 'utf8') + 1;
    if (outLines.length > 0 && usedBytes + lineBytes > maxBytes) break;
    outLines.push(formatted);
    usedBytes += lineBytes;
    endLine = i + 1;
  }

  return {
    total_lines: totalLines,
    start_line: startLine,
    end_line: Math.max(startLine, endLine),
    ...(endLine < totalLines ? { next_offset: endLine + 1 } : {}),
    content: outLines.join('\n'),
  };
}

export async function editHostFile({
  signal = undefined,
  path: rawPath,
  oldText,
  newText,
  edits,
  cwd = undefined,
  defaultCwd = defaultHostCwd(),
}) {
  if (!String(rawPath ?? '').trim()) throw new Error('path is required.');
  const target = resolveHostPath(rawPath, cwd || defaultCwd);

  let originalRaw;
  try {
    originalRaw = await readFile(target, { encoding: 'utf8', signal });
  } catch (err) {
    throw new Error(`Cannot read ${target}: ${err.code === 'ENOENT' ? 'File does not exist' : err.message}`);
  }

  const patched = applyTextPatch(originalRaw, { oldText, newText, edits, label: target });
  signal?.throwIfAborted();
  await writeFile(target, patched.content, 'utf8');

  return {
    path: target,
    edits_applied: patched.edits_applied,
    first_changed_line: patched.first_changed_line,
    diff: patched.diff,
  };
}
