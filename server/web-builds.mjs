import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { constants, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { sendFile } from './media-response.mjs';

const manifestLimit = 16 * 1024;
const entryLimit = 8 * 1024 * 1024;
const buildLimit = 1024 * 1024 * 1024;
const maxEntries = 20_000;
const maxDepth = 24;
const binary = 'application/octet-stream';
const script = 'application/javascript; charset=utf-8';
const shader = 'text/plain; charset=utf-8';
const types = {
  '.js': script, '.mjs': script, '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.wasm': 'application/wasm', '.bin': binary, '.data': binary, '.wad': binary, '.pck': binary,
  '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.obj': 'model/obj', '.mtl': 'model/mtl',
  '.glsl': shader, '.vert': shader, '.frag': shader, '.wgsl': shader,
  '.ktx': 'image/ktx', '.ktx2': 'image/ktx2', '.hdr': binary, '.exr': binary, '.basis': binary,
  '.avif': 'image/avif', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.mid': 'audio/midi',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg',
};

// An app directory should contain only public build output. Skip common development
// and credential files even if they have an otherwise supported extension.
const reserved = /^(?:source|licenses?|node_modules|__macosx|(?:package(?:-lock)?|tsconfig|manifest)\.json)$/i;
const sensitive = /(?:^|[._ -])(?:credentials?|secrets?|passwords?|auth|tokens?|env|private|api[-_]?keys?|service[-_]?account)(?:$|[._ -])/i;
function publicPart(name) {
  if ((!extname(name) || /\.(?:json|m?js|data|bin)$/i.test(name)) && sensitive.test(name)) return false;
  return name && name === name.trim() && !name.startsWith('.') && !name.endsWith('.') &&
    !/[\\/:%?#\x00-\x1f\x7f]/.test(name) && !reserved.test(name);
}

class BuildError extends Error {}
function check(condition, message) {
  if (!condition) throw new BuildError(message);
}
function publicError(error) {
  return error instanceof BuildError ? error : new BuildError('Could not read this Web App. Check manifest.json, index.html and the build files.');
}

const linksError = 'Use local Web App files and directories without links.';
async function localFolder(path, create = false) {
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  check((await lstat(path)).isDirectory() && await realpath(path) === path, linksError);
  return path;
}

// Paths are rooted at the canonical data directory. Check parent components too,
// and inspect the open file before reading any bytes or streaming a response.
async function openLocal(path) {
  const expected = await lstat(path);
  check(expected.isFile() && expected.nlink === 1, linksError);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    check(info.dev === expected.dev && info.ino === expected.ino && info.nlink === 1 &&
      await realpath(path) === path, linksError);
    return { file, size: info.size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readText(path, limit, message) {
  const { file, size } = await openLocal(path);
  try {
    check(size && size <= limit, message);
    const bytes = Buffer.concat(await file.createReadStream({ end: size }).toArray());
    check(bytes.length === size && isUtf8(bytes) && !bytes.includes(0), message);
    const text = bytes.toString();
    check(text.trim(), message);
    return text;
  } finally {
    await file.close();
  }
}

function metadata(id, text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BuildError('Use valid JSON in manifest.json.');
  }
  check(data?.id === id, 'The manifest id must match the folder name.');
  const { name, version, description = '' } = data;
  check(typeof name === 'string' && name.trim() && name.length <= 80, 'Set a name of up to 80 characters.');
  check(typeof version === 'string' && version.trim() && version.length <= 64, 'Set a version string of up to 64 characters.');
  check(typeof description === 'string' && description.length <= 240, 'Use a description of up to 240 characters.');
  return { id, name: name.trim(), version: version.trim(), description: description.trim() };
}

const htmlMessage = 'Use a nonempty UTF-8 index.html up to 8 MiB.';
async function source(apps, id) {
  check(typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id),
    'Use up to 64 lowercase letters, digits, underscores or hyphens. Start with a letter or digit.');
  const folder = await localFolder(join(apps, id));
  const text = await readText(join(folder, 'manifest.json'), manifestLimit, 'Use a UTF-8 manifest.json up to 16 KiB.');
  const info = metadata(id, text);
  const html = await readText(join(folder, 'index.html'), entryLimit, htmlMessage);
  return { folder, info, html };
}

const outputOptions = { flag: 'wx', mode: 0o400 };
async function snapshot({ folder, info, html }, stage) {
  // Hash paths and byte lengths before their bytes so file boundaries and
  // renames matter. Copy the same bytes we hash, even for large game data.
  const hash = createHash('sha256').update(JSON.stringify(info));
  let bytes = Buffer.byteLength(html);
  let count = 0;
  hash.update(JSON.stringify(['index.html', bytes])).update(html);
  await writeFile(join(stage, 'index.html'), html, outputOptions);

  async function visit(path, prefix, depth) {
    const entries = await readdir(path, { withFileTypes: true });
    count += entries.length;
    check(count <= maxEntries && depth <= maxDepth, 'Use at most 20,000 entries and 24 path segments per Web App.');
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const item of entries) {
      if (!publicPart(item.name)) continue;
      const from = join(path, item.name);
      const relative = prefix + item.name;
      check(!item.isSymbolicLink(), linksError);
      if (item.isDirectory()) {
        await visit(await localFolder(from), relative + '/', depth + 1);
        continue;
      }
      if (!types[extname(item.name).toLowerCase()]) continue;
      check(item.isFile(), linksError);
      const target = join(stage, relative);
      const { file, size } = await openLocal(from);
      try {
        bytes += size;
        check(bytes <= buildLimit, 'Use a Web App build up to 1 GiB.');
        hash.update(JSON.stringify([relative, size]));
        if (prefix) await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        // One extra byte catches a growing file without an unbounded read.
        const input = file.createReadStream({ end: size });
        input.on('data', chunk => hash.update(chunk));
        await pipeline(input, createWriteStream(target, { flags: 'wx', mode: 0o400 }));
        check(input.bytesRead === size, 'Build files changed during publication. Try again.');
      } finally {
        await file.close();
      }
    }
  }
  await visit(folder, '', 1);
  return hash.digest('hex');
}

export function webBuilds(directory) {
  async function root(name) {
    return localFolder(join(await realpath(directory), name), true);
  }

  async function list() {
    let apps, items;
    try {
      apps = await root('apps');
      items = await readdir(apps, { withFileTypes: true });
    } catch (error) {
      throw publicError(error);
    }
    const rows = [];
    for (const item of items) {
      const id = item.name;
      if (id.startsWith('.') || !(item.isDirectory() || item.isSymbolicLink())) continue;
      try {
        rows.push((await source(apps, id)).info);
      } catch (error) {
        rows.push({ id, error: publicError(error).message });
      }
    }
    return rows.sort((a, b) => a.id.localeCompare(b.id));
  }

  async function publish(id) {
    let stage;
    try {
      const input = await source(await root('apps'), id);
      const snapshots = await root('web-builds');
      stage = await mkdtemp(join(snapshots, '.pending-'));
      const digest = await snapshot(input, stage);
      try {
        await rename(stage, join(snapshots, digest));
        stage = undefined;
      } catch (error) {
        // A concurrent or earlier publication already committed this version.
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
        await entry(digest);
      }
      return { ...input.info, digest };
    } catch (error) {
      throw publicError(error);
    } finally {
      if (stage) await rm(stage, { recursive: true, force: true }).catch(() => {
        throw new BuildError('Could not remove the temporary Web App files.');
      });
    }
  }

  async function published(digest) {
    check(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest), 'Invalid Web App version.');
    return localFolder(join(await realpath(directory), 'web-builds', digest));
  }

  async function entry(digest) {
    try {
      return await readText(join(await published(digest), 'index.html'), entryLimit, htmlMessage);
    } catch {
      throw new BuildError('This Web App version is unavailable.');
    }
  }

  async function serve(req, res, digest, encodedRelativePath) {
    function missing() {
      res.writeHead(404);
      return res.end();
    }
    try {
      const parts = encodedRelativePath.split('/').map(decodeURIComponent);
      const mime = types[extname(parts.at(-1)).toLowerCase()];
      if (!['GET', 'HEAD'].includes(req.method) || !mime || parts.length > maxDepth || !parts.every(publicPart))
        return missing();
      const { file } = await openLocal(join(await published(digest), ...parts));
      return await sendFile(req, res, {
        file,
        cacheControl: 'private, max-age=31536000, immutable',
        headers: {
          'Content-Type': mime,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges',
        },
      });
    } catch {
      if (!res.headersSent && !res.destroyed) return missing();
      res.destroy();
    }
  }

  return { list, publish, entry, serve };
}
