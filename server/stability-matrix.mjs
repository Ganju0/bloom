import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, extname, join, relative, resolve } from 'node:path';

const MODEL_EXTS = new Set(['.safetensors', '.ckpt', '.pt', '.pth', '.gguf', '.bin', '.onnx']);

function safeJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function stripHtml(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveStabilityMatrixDir(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const target = resolve(raw);
  if (!existsSync(target) || !statSync(target).isDirectory()) {
    throw Error('Stability Matrix folder not found.');
  }
  const hasDirect =
    existsSync(join(target, 'settings.json')) ||
    existsSync(join(target, 'Models')) ||
    existsSync(join(target, 'Packages'));
  if (hasDirect) return target;
  const nested = join(target, 'Data');
  if (
    existsSync(nested) &&
    statSync(nested).isDirectory() &&
    (existsSync(join(nested, 'settings.json')) ||
      existsSync(join(nested, 'Models')) ||
      existsSync(join(nested, 'Packages')))
  ) {
    return nested;
  }
  throw Error('Choose the Stability Matrix folder or its Data directory.');
}

export function detectStabilityMatrixDir() {
  const candidates = [
    process.env.STABILITY_MATRIX_DATA,
    join(homedir(), 'StabilityMatrix', 'Data'),
    join(homedir(), '.local', 'share', 'StabilityMatrix', 'Data'),
    resolve(process.cwd(), '..', 'StabilityMatrix', 'Data'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      return resolveStabilityMatrixDir(dir);
    } catch {}
  }
  return '';
}

function parsePort(pkg) {
  const rawArgs = [
    ...(Array.isArray(pkg?.LaunchArgs) ? pkg.LaunchArgs : []),
    typeof pkg?.ExtraLaunchArguments === 'string' ? pkg.ExtraLaunchArguments : '',
    typeof pkg?.LaunchCommand === 'string' ? pkg.LaunchCommand : '',
  ].join(' ');
  const m = /--port(?:=|\s+)(\d{2,5})/.exec(rawArgs);
  if (m) return Number(m[1]);
  if (/comfy/i.test(String(pkg?.PackageName || pkg?.DisplayName || ''))) return 8188;
  return null;
}

function readSidecarMetadata(modelPath) {
  const ext = extname(modelPath);
  const stem = modelPath.slice(0, -ext.length);
  const candidates = [
    stem + '.cm-info.json',
    modelPath + '.cm-info.json',
    stem + '.civitai.info',
    modelPath + '.civitai.info',
  ];
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    const data = safeJson(file);
    if (!data || typeof data !== 'object') continue;
    const trainedRaw = Array.isArray(data.TrainedWords)
      ? data.TrainedWords
      : Array.isArray(data.trainedWords)
        ? data.trainedWords
        : [];
    const trainedWords = [
      ...new Set(
        trainedRaw
          .flatMap((w) => String(w || '').split(','))
          .map((w) => w.trim())
          .filter(Boolean),
      ),
    ].slice(0, 24);
    const tagsRaw = Array.isArray(data.Tags)
      ? data.Tags
      : Array.isArray(data.model?.tags)
        ? data.model.tags
        : [];
    const tags = [...new Set(tagsRaw.map((t) => String(t || '').trim()).filter(Boolean))].slice(0, 12);
    const weight =
      typeof data.PreferredWeight === 'number'
        ? data.PreferredWeight
        : typeof data.DefaultWeight === 'number'
          ? data.DefaultWeight
          : undefined;
    return {
      displayName: String(data.ModelName || data.model?.name || '').trim() || undefined,
      versionName: String(data.ModelVersionName || data.name || '').trim() || undefined,
      baseModel: String(data.BaseModel || data.baseModel || '').trim() || undefined,
      trainedWords,
      tags,
      ...(weight !== undefined ? { defaultWeight: weight } : {}),
      description: stripHtml(data.ModelDescription || data.description || '').slice(0, 240) || undefined,
    };
  }
  return null;
}

function walkFiles(dir, matchFn, maxDepth = 4, depth = 0, out = []) {
  if (depth > maxDepth || !existsSync(dir)) return out;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (ent.name.startsWith('.') || ent.name === 'node_modules' || ent.name === '__pycache__') continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(full, matchFn, maxDepth, depth + 1, out);
    else if (ent.isFile() && matchFn(ent.name)) out.push(full);
  }
  return out;
}

export function scanStabilityMatrix(dir) {
  const dataDir = resolveStabilityMatrixDir(dir);
  const settings = safeJson(join(dataDir, 'settings.json')) || {};
  const packages = (Array.isArray(settings.InstalledPackages) ? settings.InstalledPackages : []).map(
    (pkg) => {
      const port = parsePort(pkg);
      return {
        id: String(pkg.Id || pkg.LibraryPath || pkg.DisplayName || ''),
        displayName: String(pkg.DisplayName || pkg.PackageName || 'Package'),
        packageName: String(pkg.PackageName || ''),
        version: String(pkg.Version?.InstalledReleaseVersion || ''),
        libraryPath: String(pkg.LibraryPath || ''),
        isComfy: /comfy/i.test(String(pkg.PackageName || pkg.DisplayName || '')),
        ...(port ? { port, url: 'http://127.0.0.1:' + port } : {}),
      };
    },
  );

  // Collect workflows from <Data>/Workflows and each ComfyUI package's user/default/workflows.
  const workflowFiles = [];
  const seenWf = new Set();
  const rootWfDir = join(dataDir, 'Workflows');
  for (const file of walkFiles(rootWfDir, (n) => n.toLowerCase().endsWith('.json'))) {
    const rel = relative(rootWfDir, file).replaceAll('\\', '/');
    const key = 'sm:Workflows/' + rel;
    if (seenWf.has(key)) continue;
    seenWf.add(key);
    workflowFiles.push({
      key,
      origin: 'Stability Matrix',
      name: basename(rel, '.json'),
      relPath: rel,
      fullPath: file,
    });
  }
  for (const pkg of packages) {
    if (!pkg.isComfy || !pkg.libraryPath) continue;
    const pkgWfDir = join(dataDir, pkg.libraryPath, 'user', 'default', 'workflows');
    for (const file of walkFiles(pkgWfDir, (n) => n.toLowerCase().endsWith('.json'))) {
      const rel = relative(pkgWfDir, file).replaceAll('\\', '/');
      const key = 'sm:' + pkg.libraryPath + '/' + rel;
      if (seenWf.has(key)) continue;
      seenWf.add(key);
      workflowFiles.push({
        key,
        origin: pkg.displayName,
        name: basename(rel, '.json'),
        relPath: rel,
        fullPath: file,
      });
    }
  }

  // Scan <Data>/Models/<Category>/** and read Civitai / Stability Matrix sidecar metadata.
  const modelsRoot = join(dataDir, 'Models');
  const models = [];
  if (existsSync(modelsRoot)) {
    let categories = [];
    try {
      categories = readdirSync(modelsRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
    } catch {}
    for (const cat of categories) {
      const catDir = join(modelsRoot, cat.name);
      const files = walkFiles(catDir, (n) => MODEL_EXTS.has(extname(n).toLowerCase()));
      for (const file of files) {
        const rel = relative(catDir, file).replaceAll('\\', '/');
        const meta = readSidecarMetadata(file);
        models.push({
          filename: rel,
          basename: basename(file),
          category: cat.name,
          displayName: meta?.displayName || basename(file, extname(file)),
          ...(meta?.versionName ? { versionName: meta.versionName } : {}),
          ...(meta?.baseModel ? { baseModel: meta.baseModel } : {}),
          trainedWords: meta?.trainedWords || [],
          ...(meta?.tags?.length ? { tags: meta.tags } : {}),
          ...(meta?.defaultWeight !== undefined ? { defaultWeight: meta.defaultWeight } : {}),
          ...(meta?.description ? { description: meta.description } : {}),
        });
      }
    }
  }
  models.sort((a, b) => a.category.localeCompare(b.category) || a.displayName.localeCompare(b.displayName));

  return {
    path: dataDir,
    packages,
    workflowFiles,
    models,
  };
}

export function searchStabilityMatrixModels(models, { query = '', category = '', limit = 30 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const cat = String(category || '').trim().toLowerCase();
  const bounded = Math.max(1, Math.min(80, Number(limit) || 30));
  return (models || [])
    .filter((m) => {
      if (cat && !m.category.toLowerCase().includes(cat)) return false;
      if (!q) return true;
      const hay = [
        m.filename,
        m.displayName,
        m.versionName || '',
        m.baseModel || '',
        ...(m.trainedWords || []),
        ...(m.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    })
    .slice(0, bounded);
}
