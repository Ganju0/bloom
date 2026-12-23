import { sanitizeErrorText } from './sanitize-error.mjs';
const UI_ONLY_TYPES = new Set([
  'Note',
  'MarkdownNote',
  'Reroute',
  'PrimitiveNode',
  'Label (rgthree)',
  'Fast Groups Bypasser (rgthree)',
  'Fast Groups Muter (rgthree)',
]);

const SEED_CONTROL_VALUES = new Set(['fixed', 'increment', 'decrement', 'randomize']);

const VIDEO_NODE_RE = /video|vhs_videocombine|animatediff|svd|ltx|wan|minimax.*video|ref2v|i2v|t2v/i;
const IMAGE_OUTPUT_RE = /^(SaveImage|PreviewImage|SaveAnimatedWEBP|SaveAnimatedPNG)$/i;
const VIDEO_OUTPUT_RE = /^(SaveVideo|VHS_VideoCombine|SaveWEBM|SaveMP4)$/i;

export function comfyEndpoint(input) {
  const u = new URL(String(input || '').trim());
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash)
    throw Error('Enter an HTTP ComfyUI URL without credentials or query parameters.');
  return u.origin + u.pathname.replace(/\/+$/, '');
}

export function isApiPrompt(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return false;
  if (Array.isArray(json.nodes) && Array.isArray(json.links)) return false;
  const entries = Object.entries(json);
  if (!entries.length) return false;
  return entries.every(
    ([, v]) => v && typeof v === 'object' && typeof v.class_type === 'string' && v.inputs && typeof v.inputs === 'object',
  );
}

export function isUiWorkflow(json) {
  return !!(json && typeof json === 'object' && Array.isArray(json.nodes));
}

function isLinkRef(value) {
  return Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';
}

function widgetSpecsFromInputs(inputGroups, prefix = '') {
  if (!inputGroups || typeof inputGroups !== 'object') return [];
  const specs = [];
  for (const group of ['required', 'optional']) {
    const entries = inputGroups[group];
    if (!entries || typeof entries !== 'object') continue;
    for (const [name, spec] of Object.entries(entries)) {
      if (!Array.isArray(spec) || !spec.length) continue;
      const typeSpec = spec[0];
      const opts = spec[1] && typeof spec[1] === 'object' ? spec[1] : {};
      if (opts.forceInput) continue;
      const fullName = prefix ? prefix + '.' + name : name;
      if (typeSpec === 'COMFY_DYNAMICCOMBO_V3') {
        const dynamicOptions = Array.isArray(opts.options) ? opts.options : [];
        specs.push({
          name: fullName,
          rawType: 'DYNAMIC_COMBO',
          options: dynamicOptions.map((o) => o?.key).filter((k) => typeof k === 'string'),
          dynamicOptions,
          opts,
          optional: group === 'optional',
        });
        continue;
      }
      if (typeSpec === 'COMFY_DYNAMICGROUP_V3') {
        specs.push({
          name: fullName,
          rawType: 'DYNAMIC_GROUP',
          opts,
          optional: group === 'optional',
        });
        continue;
      }
      const isCombo = Array.isArray(typeSpec) || typeSpec === 'COMBO';
      const isWidget =
        isCombo ||
        typeSpec === 'INT' ||
        typeSpec === 'FLOAT' ||
        typeSpec === 'STRING' ||
        typeSpec === 'BOOLEAN';
      if (!isWidget) continue;
      const options = Array.isArray(typeSpec)
        ? typeSpec
        : Array.isArray(opts.options)
          ? opts.options
          : undefined;
      specs.push({
        name: fullName,
        rawType: isCombo ? 'COMBO' : typeSpec,
        options,
        opts,
        optional: group === 'optional',
      });
    }
  }
  return specs;
}

function widgetSpecs(nodeDef) {
  return widgetSpecsFromInputs(nodeDef?.input);
}

function hasControlAfterGenerate(name, spec) {
  if (spec.rawType !== 'INT') return false;
  if (spec.opts?.control_after_generate === true) return true;
  if (spec.opts?.control_after_generate === false) return false;
  const leaf = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : name;
  return /(?:^|_)seed$/i.test(leaf);
}

function normalizeLinks(links) {
  const map = new Map();
  if (!Array.isArray(links)) return map;
  for (const link of links) {
    if (Array.isArray(link) && link.length >= 5) {
      map.set(link[0], {
        id: link[0],
        origin_id: link[1],
        origin_slot: link[2],
        target_id: link[3],
        target_slot: link[4],
        type: link[5],
      });
    } else if (link && typeof link === 'object' && link.id != null) {
      map.set(link.id, link);
    }
  }
  return map;
}

function uiWidgetInputs(node, objectInfo) {
  const def = objectInfo?.[node.type];
  const specs = widgetSpecs(def);
  const wiredNames = new Set(
    (node.inputs || []).filter((inp) => inp && inp.link != null).map((inp) => inp.name),
  );
  const widgetValues = Array.isArray(node.widgets_values)
    ? node.widgets_values
    : node.widgets_values && typeof node.widgets_values === 'object'
      ? node.widgets_values
      : [];
  const result = {};

  if (!Array.isArray(widgetValues)) {
    function readObjectSpecs(list) {
      for (const spec of list) {
        if (Object.hasOwn(widgetValues, spec.name)) {
          const val = widgetValues[spec.name];
          if (!wiredNames.has(spec.name)) result[spec.name] = val;
          if (spec.rawType === 'DYNAMIC_COMBO') {
            const branch =
              spec.dynamicOptions?.find((o) => o?.key === val) || spec.dynamicOptions?.[0];
            if (branch?.inputs) readObjectSpecs(widgetSpecsFromInputs(branch.inputs, spec.name));
          }
        }
      }
    }
    readObjectSpecs(specs);
    return result;
  }

  // Fallback when objectInfo lacks this custom node definition: map widget-bearing node.inputs in order.
  if (!specs.length) {
    const fallbackInputs = (node.inputs || []).filter((inp) => inp?.widget?.name);
    let vi = 0;
    for (const inp of fallbackInputs) {
      if (vi >= widgetValues.length) break;
      const val = widgetValues[vi++];
      if (typeof val === 'number' && SEED_CONTROL_VALUES.has(widgetValues[vi])) vi++;
      if (!wiredNames.has(inp.name)) result[inp.name] = val;
    }
  } else {
    let vi = 0;
    function readArraySpecs(list) {
      for (const spec of list) {
        if (vi >= widgetValues.length) break;
        if (spec.rawType === 'DYNAMIC_GROUP') {
          const val = widgetValues[vi++];
          if (!wiredNames.has(spec.name)) result[spec.name] = val;
          continue;
        }
        // Skip control_after_generate strings if previous widget left one behind.
        if (
          spec.rawType !== 'STRING' &&
          spec.rawType !== 'COMBO' &&
          spec.rawType !== 'DYNAMIC_COMBO' &&
          SEED_CONTROL_VALUES.has(widgetValues[vi])
        ) {
          vi++;
          if (vi >= widgetValues.length) break;
        }
        const val = widgetValues[vi++];
        if (!wiredNames.has(spec.name)) result[spec.name] = val;
        if (spec.rawType === 'DYNAMIC_COMBO') {
          const branch =
            spec.dynamicOptions?.find((o) => o?.key === val) || spec.dynamicOptions?.[0];
          if (branch?.inputs) {
            readArraySpecs(widgetSpecsFromInputs(branch.inputs, spec.name));
          }
          continue;
        }
        if (hasControlAfterGenerate(spec.name, spec) && SEED_CONTROL_VALUES.has(widgetValues[vi])) {
          vi++;
        }
        if (node.type === 'LoadImage' && spec.name === 'image' && widgetValues[vi] === 'image') {
          vi++;
        }
      }
    }
    readArraySpecs(specs);
  }
  // Some ComfyUI V3 UI-only preview nodes (e.g. ImageCompare) declare socketless required widgets with empty widgets_values.
  for (const [name, spec] of Object.entries(def?.input?.required || {})) {
    if (
      Array.isArray(spec) &&
      spec[1] &&
      typeof spec[1] === 'object' &&
      spec[1].socketless === true &&
      !wiredNames.has(name) &&
      !Object.hasOwn(result, name)
    ) {
      result[name] = spec[1].default !== undefined ? spec[1].default : '';
    }
  }
  return result;
}

function collectNotes(nodes, notes) {
  for (const node of nodes || []) {
    if (node.type === 'MarkdownNote' || node.type === 'Note') {
      const text = Array.isArray(node.widgets_values) ? String(node.widgets_values[0] || '').trim() : '';
      if (text) notes.push({ title: node.title || node.type, text: text.slice(0, 1600) });
    }
  }
}

function flattenGraph(graph, subgraphsById, objectInfo, prefix, outerInputLookup, notes, promotedHints, visiting = new Set()) {
  const api = {};
  const meta = {};
  const links = normalizeLinks(graph.links);
  const nodesById = new Map((graph.nodes || []).map((n) => [n.id, n]));
  collectNotes(graph.nodes, notes);

  const subInputId = graph.inputNode?.id ?? -10;
  const subOutputId = graph.outputNode?.id ?? -20;
  const subResults = new Map();

  // First recursively expand any subgraph nodes inside this graph.
  function expandSubgraph(node) {
    if (subResults.has(node.id)) return subResults.get(node.id);
    if (visiting.has(node.type) || visiting.size >= 32) {
      throw new Error('Cyclic ComfyUI subgraph detected.');
    }
    const subDef = subgraphsById.get(node.type);
    const subPrefix = prefix ? prefix + ':' + node.id : String(node.id);
    const subInputMap = new Map();
    const subInputs = subDef.inputs || [];
    const parentInputsByName = new Map((node.inputs || []).map((inp) => [inp.name, inp]));
    const parentWidgets = Array.isArray(node.widgets_values) ? node.widgets_values : [];
    let wi = 0;

    for (let i = 0; i < subInputs.length; i++) {
      const sInp = subInputs[i];
      const pInp = parentInputsByName.get(sInp.name);
      const isWidgetType =
        sInp.type === 'STRING' ||
        sInp.type === 'INT' ||
        sInp.type === 'FLOAT' ||
        sInp.type === 'BOOLEAN' ||
        sInp.type === 'COMBO';
      let widgetVal;
      let hasWidget = false;
      if (isWidgetType && wi < parentWidgets.length) {
        widgetVal = parentWidgets[wi++];
        hasWidget = true;
        if (
          sInp.type === 'INT' &&
          /(?:^|_)seed$/i.test(sInp.label || sInp.name) &&
          SEED_CONTROL_VALUES.has(parentWidgets[wi])
        ) {
          wi++;
        }
      }
      if (pInp && pInp.link != null) {
        const resolved = resolveLink(pInp.link);
        if (resolved) {
          subInputMap.set(i, {
            kind: 'link',
            ref: resolved,
            label: sInp.label || pInp.label || sInp.name,
            type: sInp.type,
          });
          continue;
        }
      }
      if (hasWidget) {
        subInputMap.set(i, {
          kind: 'value',
          value: widgetVal,
          label: sInp.label || pInp?.label || sInp.name,
          type: sInp.type,
        });
      }
    }

    const nextVisiting = new Set(visiting);
    nextVisiting.add(node.type);
    const inner = flattenGraph(
      subDef,
      subgraphsById,
      objectInfo,
      subPrefix,
      subInputMap,
      notes,
      promotedHints,
      nextVisiting,
    );
    Object.assign(api, inner.api);
    Object.assign(meta, inner.meta);
    subResults.set(node.id, inner);
    return inner;
  }

  function resolveLink(linkId, depth = 0) {
    if (depth > 20) return null;
    const link = links.get(linkId);
    if (!link) return null;
    if (link.origin_id === subInputId) {
      const bound = outerInputLookup?.get(link.origin_slot);
      if (bound?.kind === 'link') return bound.ref;
      return null;
    }
    const origin = nodesById.get(link.origin_id);
    if (!origin || origin.mode === 2) return null;
    // Bypassed node (mode 4) or Reroute passes through matching input link.
    if (origin.mode === 4 || origin.type === 'Reroute') {
      const inps = origin.inputs || [];
      const match =
        inps.find((inp) => inp.link != null && inp.type === link.type) ||
        inps.find((inp) => inp.link != null);
      return match ? resolveLink(match.link, depth + 1) : null;
    }
    if (subgraphsById.has(origin.type)) {
      const expanded = expandSubgraph(origin);
      return expanded.outputs.get(link.origin_slot) || null;
    }
    if (UI_ONLY_TYPES.has(origin.type)) return null;
    const fullId = prefix ? prefix + ':' + origin.id : String(origin.id);
    return [fullId, link.origin_slot];
  }

  function resolveValueFromLink(linkId) {
    const link = links.get(linkId);
    if (!link) return null;
    if (link.origin_id === subInputId) {
      const bound = outerInputLookup?.get(link.origin_slot);
      if (bound?.kind === 'value') return bound;
    }
    return null;
  }

  for (const node of graph.nodes || []) {
    if (node.mode === 2 || node.mode === 4) continue;
    if (UI_ONLY_TYPES.has(node.type)) continue;
    if (subgraphsById.has(node.type)) {
      expandSubgraph(node);
      continue;
    }
    const fullId = prefix ? prefix + ':' + node.id : String(node.id);
    const inputs = uiWidgetInputs(node, objectInfo);
    for (const inp of node.inputs || []) {
      if (!inp || inp.link == null) continue;
      const valBound = resolveValueFromLink(inp.link);
      if (valBound) {
        inputs[inp.name] = valBound.value;
        promotedHints.push({
          nodeId: fullId,
          input: inp.name,
          label: valBound.label,
          type: valBound.type,
        });
        continue;
      }
      const ref = resolveLink(inp.link);
      if (ref) inputs[inp.name] = ref;
    }
    api[fullId] = {
      class_type: node.type,
      inputs,
      ...(node.title ? { _meta: { title: node.title } } : {}),
    };
    meta[fullId] = {
      title: node.title || node.type,
      class_type: node.type,
    };
  }

  const outputs = new Map();
  for (const link of links.values()) {
    if (link.target_id === subOutputId) {
      const ref = resolveLink(link.id);
      if (ref) outputs.set(link.target_slot, ref);
    }
  }
  return { api, meta, outputs };
}

export function compileWorkflow(raw, objectInfo = {}) {
  if (isApiPrompt(raw)) {
    const api = {};
    const meta = {};
    for (const [id, node] of Object.entries(raw)) {
      api[id] = {
        class_type: node.class_type,
        inputs: { ...node.inputs },
        ...(node._meta ? { _meta: { ...node._meta } } : {}),
      };
      meta[id] = {
        title: node._meta?.title || node.class_type,
        class_type: node.class_type,
      };
    }
    return {
      format: 'api',
      api,
      meta,
      notes: [],
      promotedHints: [],
      kind: detectWorkflowKind(api),
    };
  }
  if (!isUiWorkflow(raw)) {
    throw Error('Unsupported workflow JSON. Export a ComfyUI UI or API workflow.');
  }
  const subgraphsById = new Map((raw.definitions?.subgraphs || []).map((s) => [s.id, s]));
  const notes = [];
  const promotedHints = [];
  const { api, meta } = flattenGraph(raw, subgraphsById, objectInfo, '', null, notes, promotedHints);
  if (!Object.keys(api).length) throw Error('Workflow contains no executable nodes.');
  return {
    format: 'ui',
    api,
    meta,
    notes,
    promotedHints,
    kind: detectWorkflowKind(api),
  };
}

export function detectWorkflowKind(api) {
  let hasVideo = false;
  let hasImage = false;
  for (const node of Object.values(api || {})) {
    const ct = String(node?.class_type || '');
    if (VIDEO_OUTPUT_RE.test(ct) || /^CreateVideo$/i.test(ct)) hasVideo = true;
    else if (IMAGE_OUTPUT_RE.test(ct)) hasImage = true;
  }
  if (hasVideo && hasImage) return 'mixed';
  if (hasVideo) return 'video';
  if (hasImage) return 'image';
  for (const node of Object.values(api || {})) {
    if (VIDEO_NODE_RE.test(String(node?.class_type || ''))) return 'video';
  }
  return 'image';
}

function niceLabel(raw) {
  return String(raw || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+\d+$/, '')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function findInputSpec(inputGroups, segments, idx = 0) {
  if (!inputGroups || typeof inputGroups !== 'object' || idx >= segments.length) return null;
  const key = segments[idx];
  const spec = inputGroups.required?.[key] || inputGroups.optional?.[key];
  if (!Array.isArray(spec) || !spec.length) return null;
  if (idx === segments.length - 1) return spec;
  if (spec[0] === 'COMFY_DYNAMICCOMBO_V3') {
    const options = Array.isArray(spec[1]?.options) ? spec[1].options : [];
    for (const opt of options) {
      const nested = findInputSpec(opt?.inputs, segments, idx + 1);
      if (nested) return nested;
    }
  }
  return null;
}

function specForInput(classType, inputName, objectInfo) {
  const def = objectInfo?.[classType];
  if (!def?.input) return null;
  const spec =
    def.input.required?.[inputName] ||
    def.input.optional?.[inputName] ||
    (inputName.includes('.') ? findInputSpec(def.input, inputName.split('.')) : null);
  if (!Array.isArray(spec) || !spec.length) return null;
  const rawType = spec[0];
  const opts = spec[1] && typeof spec[1] === 'object' ? spec[1] : {};
  if (rawType === 'COMFY_DYNAMICCOMBO_V3') {
    const options = Array.isArray(opts.options)
      ? opts.options.map((o) => o?.key).filter((k) => typeof k === 'string')
      : undefined;
    return { rawType: 'COMBO', options, opts };
  }
  const isCombo = Array.isArray(rawType) || rawType === 'COMBO';
  const options = Array.isArray(rawType)
    ? rawType
    : Array.isArray(opts.options)
      ? opts.options
      : undefined;
  return { rawType: isCombo ? 'COMBO' : rawType, options, opts };
}

function controlTypeFor(slot, value, spec) {
  if (slot === 'image') return 'image';
  if (slot === 'prompt' || slot === 'negative') return 'textarea';
  if (spec?.options?.length) return 'select';
  if (spec?.rawType === 'BOOLEAN' || typeof value === 'boolean') return 'toggle';
  if (spec?.rawType === 'INT' || spec?.rawType === 'FLOAT' || typeof value === 'number') {
    if (
      slot !== 'seed' &&
      spec?.opts &&
      typeof spec.opts.min === 'number' &&
      typeof spec.opts.max === 'number' &&
      spec.opts.max - spec.opts.min <= 100 &&
      spec.opts.max - spec.opts.min > 0
    ) {
      return 'slider';
    }
    return 'number';
  }
  if (typeof value === 'string' && (value.length > 70 || value.includes('\n') || spec?.opts?.multiline))
    return 'textarea';
  return 'text';
}

export function listNodeInputs(api, meta = {}, objectInfo = {}) {
  const out = [];
  for (const [nodeId, node] of Object.entries(api || {})) {
    const classType = node.class_type;
    const title = meta[nodeId]?.title || node._meta?.title || classType;
    for (const [input, value] of Object.entries(node.inputs || {})) {
      if (isLinkRef(value)) continue;
      if (classType === 'SaveImage' || classType === 'SaveVideo') continue;
      const spec = specForInput(classType, input, objectInfo);
      out.push({
        nodeId,
        classType,
        nodeTitle: title,
        input,
        value,
        rawType: spec?.rawType || typeof value,
        options: spec?.options?.slice(0, 120),
        min: typeof spec?.opts?.min === 'number' ? spec.opts.min : undefined,
        max: typeof spec?.opts?.max === 'number' ? spec.opts.max : undefined,
        step: typeof spec?.opts?.step === 'number' ? spec.opts.step : undefined,
      });
    }
  }
  return out;
}

export function autoMapWorkflow(compiled, objectInfo = {}) {
  const { api, meta = {}, promotedHints = [] } = compiled;
  const hintMap = new Map(promotedHints.map((h) => [h.nodeId + ':' + h.input, h]));
  const bindings = [];
  const used = new Set();
  const usedKeys = new Set();

  function addBinding({ key, label, slot, nodeId, input, value, section }) {
    const idKey = nodeId + ':' + input;
    if (used.has(idKey)) return;
    used.add(idKey);
    let uniq = key;
    let n = 2;
    while (usedKeys.has(uniq)) uniq = key + '_' + n++;
    usedKeys.add(uniq);
    const classType = api[nodeId]?.class_type || '';
    const spec = specForInput(classType, input, objectInfo);
    const type = controlTypeFor(slot, value, spec);
    bindings.push({
      key: uniq,
      label,
      slot,
      nodeId,
      input,
      type,
      default: value,
      ...(typeof spec?.opts?.min === 'number' ? { min: spec.opts.min } : {}),
      ...(typeof spec?.opts?.max === 'number' ? { max: spec.opts.max } : {}),
      ...(typeof spec?.opts?.step === 'number' ? { step: spec.opts.step } : {}),
      ...(spec?.options?.length ? { options: spec.options.slice(0, 120) } : {}),
      section,
    });
  }

  const allInputs = listNodeInputs(api, meta, objectInfo);

  // 1. Prompt & Negative prompt
  let hasPrompt = false;
  let hasNegative = false;
  for (const item of allInputs) {
    const hint = hintMap.get(item.nodeId + ':' + item.input);
    const labelLower = (hint?.label || item.nodeTitle + ' ' + item.input).toLowerCase();
    const isString = typeof item.value === 'string';
    if (!isString) continue;
    if (
      item.classType === 'LoadImage' ||
      /loader|unet_name|clip_name|vae_name|lora_name|filename|prefix|codec|format/i.test(
        item.classType + ' ' + item.input,
      )
    )
      continue;
    if (!hasNegative && /negative/i.test(labelLower)) {
      hasNegative = true;
      addBinding({
        key: 'negative',
        label: 'Negative prompt',
        slot: 'negative',
        nodeId: item.nodeId,
        input: item.input,
        value: item.value,
        section: 'main',
      });
      continue;
    }
    const looksLikePrompt =
      /prompt/i.test(item.input) ||
      /prompt/i.test(hint?.label || '') ||
      (item.classType === 'CLIPTextEncode' && !/negative/i.test(item.nodeTitle)) ||
      (item.classType === 'PrimitiveStringMultiline' &&
        !/system|template|json|replace/i.test(item.nodeTitle) &&
        (hint || item.value.length > 15)) ||
      (item.classType === 'Krea2ImageNode' && item.input === 'prompt') ||
      (hint && hint.type === 'STRING' && !/trigger|replace|lora/i.test(hint.label || '') && item.value.length > 15);
    if (!hasPrompt && looksLikePrompt) {
      hasPrompt = true;
      addBinding({
        key: 'prompt',
        label: 'Prompt',
        slot: 'prompt',
        nodeId: item.nodeId,
        input: item.input,
        value: item.value,
        section: 'main',
      });
    }
  }

  // 2. Input images (LoadImage)
  let imageCount = 0;
  for (const item of allInputs) {
    if (item.classType === 'LoadImage' && item.input === 'image') {
      imageCount++;
      const label =
        item.nodeTitle && item.nodeTitle !== 'LoadImage'
          ? item.nodeTitle
          : imageCount === 1
            ? 'Input image'
            : 'Input image ' + imageCount;
      addBinding({
        key: imageCount === 1 ? 'image' : 'image_' + imageCount,
        label,
        slot: 'image',
        nodeId: item.nodeId,
        input: item.input,
        value: item.value,
        section: 'main',
      });
    }
  }

  // 3. Resolution (ResolutionSelector or width/height)
  const resNode = allInputs.filter((i) => i.classType === 'ResolutionSelector');
  if (resNode.length) {
    for (const item of resNode) {
      addBinding({
        key: item.input,
        label: niceLabel(item.input),
        slot: item.input === 'width' || item.input === 'height' ? item.input : 'custom',
        nodeId: item.nodeId,
        input: item.input,
        value: item.value,
        section: 'main',
      });
    }
  } else {
    for (const dim of ['width', 'height']) {
      const found = allInputs.find(
        (i) =>
          (i.input === dim || hintMap.get(i.nodeId + ':' + i.input)?.label === dim) &&
          typeof i.value === 'number',
      );
      if (found) {
        addBinding({
          key: dim,
          label: niceLabel(dim),
          slot: dim,
          nodeId: found.nodeId,
          input: found.input,
          value: found.value,
          section: 'main',
        });
      }
    }
  }

  // 4. Seed
  const seedItem = allInputs.find(
    (i) =>
      (typeof i.value === 'number' || i.rawType === 'INT') &&
      (/(?:^|_)seed$/i.test(i.input) || /(?:^|_)seed$/i.test(hintMap.get(i.nodeId + ':' + i.input)?.label || '')),
  );
  if (seedItem) {
    addBinding({
      key: 'seed',
      label: 'Seed',
      slot: 'seed',
      nodeId: seedItem.nodeId,
      input: seedItem.input,
      value: seedItem.value,
      section: 'main',
    });
  }

  // 5. Standard sampling & promoted subgraph controls -> advanced section
  const standardAdvanced = [
    ['steps', 'Steps', 'steps'],
    ['cfg', 'CFG scale', 'cfg'],
    ['denoise', 'Denoise', 'custom'],
    ['sampler_name', 'Sampler', 'custom'],
    ['scheduler', 'Scheduler', 'custom'],
    ['batch_size', 'Batch size', 'custom'],
    ['length', 'Frames', 'custom'],
    ['fps', 'FPS', 'custom'],
  ];
  for (const [name, label, slot] of standardAdvanced) {
    const found = allInputs.find((i) => i.input === name);
    if (found) {
      addBinding({
        key: name,
        label,
        slot,
        nodeId: found.nodeId,
        input: found.input,
        value: found.value,
        section: 'advanced',
      });
    }
  }

  // 6. Include remaining promoted subgraph inputs (excluding heavy model loader filenames unless needed)
  for (const item of allInputs) {
    const hint = hintMap.get(item.nodeId + ':' + item.input);
    if (!hint) continue;
    if (/unet_name|clip_name|vae_name/i.test(hint.label || item.input)) continue;
    addBinding({
      key: (hint.label || item.input).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
      label: niceLabel(hint.label || item.input),
      slot: 'custom',
      nodeId: item.nodeId,
      input: item.input,
      value: item.value,
      section: 'advanced',
    });
  }

  // 7. If a workflow has Krea2ImageNode or similar single-node API inputs, expose its options too.
  for (const item of allInputs) {
    if (item.classType === 'Krea2ImageNode' && !used.has(item.nodeId + ':' + item.input)) {
      const leaf = item.input.includes('.') ? item.input.slice(item.input.lastIndexOf('.') + 1) : item.input;
      addBinding({
        key: leaf,
        label: niceLabel(leaf),
        slot: leaf === 'width' || leaf === 'height' ? leaf : 'custom',
        nodeId: item.nodeId,
        input: item.input,
        value: item.value,
        section:
          leaf === 'aspect_ratio' || leaf === 'resolution' || leaf === 'model' ? 'main' : 'advanced',
      });
    }
  }

  return bindings;
}

export function validateBindings(bindings, api, objectInfo = {}) {
  if (!Array.isArray(bindings)) throw Error('Bindings must be a list.');
  const seenKeys = new Set();
  const clean = [];
  for (const raw of bindings.slice(0, 60)) {
    if (!raw || typeof raw !== 'object') continue;
    const nodeId = String(raw.nodeId || '').trim();
    const input = String(raw.input || '').trim();
    if (!nodeId || !input || !api?.[nodeId] || !Object.hasOwn(api[nodeId].inputs || {}, input)) {
      throw Error('Binding target not found in workflow: ' + nodeId + '.' + input);
    }
    if (isLinkRef(api[nodeId].inputs[input])) {
      throw Error('Cannot bind linked input ' + nodeId + '.' + input + ' directly.');
    }
    let key = String(raw.key || input)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]+/g, '_')
      .slice(0, 60);
    if (!key) key = 'field';
    let uniq = key;
    let n = 2;
    while (seenKeys.has(uniq)) uniq = key + '_' + n++;
    seenKeys.add(uniq);

    const slot = [
      'prompt',
      'negative',
      'seed',
      'width',
      'height',
      'steps',
      'cfg',
      'image',
      'video',
      'custom',
    ].includes(raw.slot)
      ? raw.slot
      : 'custom';
    const currentVal = api[nodeId].inputs[input];
    const spec = specForInput(api[nodeId].class_type, input, objectInfo);
    const type = ['textarea', 'text', 'number', 'slider', 'select', 'toggle', 'image'].includes(raw.type)
      ? raw.type
      : controlTypeFor(slot, currentVal, spec);
    const section = raw.section === 'advanced' ? 'advanced' : 'main';
    const label = String(raw.label || niceLabel(input)).trim().slice(0, 80) || niceLabel(input);
    const options = Array.isArray(raw.options)
      ? raw.options.slice(0, 120)
      : spec?.options?.slice(0, 120);
    clean.push({
      key: uniq,
      label,
      slot,
      nodeId,
      input,
      type,
      default: raw.default !== undefined ? raw.default : currentVal,
      ...(typeof raw.min === 'number'
        ? { min: raw.min }
        : typeof spec?.opts?.min === 'number'
          ? { min: spec.opts.min }
          : {}),
      ...(typeof raw.max === 'number'
        ? { max: raw.max }
        : typeof spec?.opts?.max === 'number'
          ? { max: spec.opts.max }
          : {}),
      ...(typeof raw.step === 'number'
        ? { step: raw.step }
        : typeof spec?.opts?.step === 'number'
          ? { step: spec.opts.step }
          : {}),
      ...(options?.length ? { options } : {}),
      section,
    });
  }
  return clean;
}

export function applyWorkflowValues(api, bindings, values = {}, rawOverrides = {}) {
  const prompt = structuredClone(api);
  const applied = {};
  const byKey = new Map((bindings || []).map((b) => [b.key, b]));
  const bySlot = new Map();
  for (const b of bindings || []) if (!bySlot.has(b.slot)) bySlot.set(b.slot, b);

  // Start from binding defaults (and randomize seed if value is -1 or 'random').
  for (const b of bindings || []) {
    let val = Object.hasOwn(values, b.key)
      ? values[b.key]
      : Object.hasOwn(values, b.slot) && bySlot.get(b.slot) === b
        ? values[b.slot]
        : b.default;
    if (b.slot === 'seed' && (val === -1 || val === '' || val === 'random' || val == null)) {
      const maxSeed =
        typeof b.max === 'number' && b.max > 0 ? Math.min(b.max, 0xffffffffffff) : 0x7fffffff;
      const minSeed = typeof b.min === 'number' && b.min >= 0 ? b.min : 0;
      val = minSeed + Math.floor(Math.random() * Math.max(1, maxSeed - minSeed));
    }
    if (val === undefined) continue;
    if (prompt[b.nodeId]?.inputs) {
      prompt[b.nodeId].inputs[b.input] = coerceValue(val, b.type, prompt[b.nodeId].inputs[b.input], b.options);
      applied[b.key] = prompt[b.nodeId].inputs[b.input];
    }
  }

  function applyDotted(k, v) {
    const first = k.indexOf('.');
    if (first > 0) {
      const nodeId = k.slice(0, first);
      const inp = k.slice(first + 1);
      if (prompt[nodeId]?.inputs && Object.hasOwn(prompt[nodeId].inputs, inp) && !isLinkRef(prompt[nodeId].inputs[inp])) {
        prompt[nodeId].inputs[inp] = v;
        applied[k] = v;
        return;
      }
    }
    const dot = k.lastIndexOf('.');
    if (dot > 0 && dot !== first) {
      const nodeId = k.slice(0, dot);
      const inp = k.slice(dot + 1);
      if (prompt[nodeId]?.inputs && Object.hasOwn(prompt[nodeId].inputs, inp) && !isLinkRef(prompt[nodeId].inputs[inp])) {
        prompt[nodeId].inputs[inp] = v;
        applied[k] = v;
      }
    }
  }

  // Apply explicit raw node overrides ({ "nodeId.input": value } or { nodeId: { input: value } }).
  if (rawOverrides && typeof rawOverrides === 'object') {
    for (const [k, v] of Object.entries(rawOverrides)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && prompt[k]?.inputs) {
        for (const [inp, val] of Object.entries(v)) {
          if (Object.hasOwn(prompt[k].inputs, inp) && !isLinkRef(prompt[k].inputs[inp])) {
            prompt[k].inputs[inp] = val;
            applied[k + '.' + inp] = val;
          }
        }
      } else if (k.includes('.')) {
        applyDotted(k, v);
      }
    }
  }

  // Also allow matching any value key directly against binding key if not already handled.
  for (const [k, v] of Object.entries(values || {})) {
    if (byKey.has(k) || bySlot.has(k)) continue;
    if (k.includes('.')) applyDotted(k, v);
  }

  return { prompt, applied };
}

function coerceValue(val, type, current, options) {
  if (type === 'select' && Array.isArray(options) && options.length && !options.includes(val)) {
    const needle = String(val ?? '').trim().toLowerCase();
    if (needle) {
      const exactCi = options.find((o) => String(o).toLowerCase() === needle);
      if (exactCi !== undefined) return exactCi;
      const prefixMatches = options.filter((o) => String(o).toLowerCase().startsWith(needle));
      if (prefixMatches.length === 1) return prefixMatches[0];
    }
  }
  if (type === 'number' || type === 'slider') {
    const n = Number(val);
    return Number.isFinite(n) ? n : current;
  }
  if (type === 'toggle') return Boolean(val);
  if (type === 'textarea' || type === 'text' || type === 'image') return String(val ?? '');
  return val;
}

export function sanitizeComfyError(err) {
  const raw = typeof err === 'string' ? err : err?.exception_message || err?.message || 'Generation failed.';
  const clean = sanitizeErrorText(raw, 320);
  if (err && typeof err === 'object' && err.node_type) {
    return `${err.node_type} (#${err.node_id || '?'}): ${err.exception_type ? err.exception_type + ' — ' : ''}${clean}`;
  }
  return clean || 'ComfyUI generation failed.';
}

function withDiagnostic(err, diagnostic) {
  if (err && typeof err === 'object') err.diagnostic = diagnostic;
  return err;
}

export function createComfyClient({ fetcher = fetch, WebSocketImpl = globalThis.WebSocket } = {}) {
  async function getJson(baseUrl, path, timeout = 10000) {
    const res = await fetcher(baseUrl + path, { signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw Error('ComfyUI returned HTTP ' + res.status + ' on ' + path);
    return res.json();
  }

  async function status(baseUrl) {
    const stats = await getJson(baseUrl, '/system_stats', 5000);
    return {
      ok: true,
      version: stats?.system?.comfyui_version || 'unknown',
      devices: (stats?.devices || []).map((d) => ({
        name: d.name,
        vramTotal: d.vram_total,
        vramFree: d.vram_free,
      })),
    };
  }

  async function objectInfo(baseUrl) {
    try {
      return await getJson(baseUrl, '/object_info', 15000);
    } catch {
      return {};
    }
  }

  async function listUserWorkflows(baseUrl) {
    const names = await getJson(baseUrl, '/api/userdata?dir=workflows', 8000);
    if (!Array.isArray(names)) return [];
    return names.filter((n) => typeof n === 'string' && n.endsWith('.json'));
  }

  async function readUserWorkflow(baseUrl, filename) {
    return getJson(baseUrl, '/api/userdata/' + encodeURIComponent('workflows/' + filename), 10000);
  }

  async function uploadImage(baseUrl, filename, mime, bytes) {
    const form = new FormData();
    form.append('image', new Blob([bytes], { type: mime || 'image/png' }), filename || 'input.png');
    form.append('overwrite', 'true');
    const res = await fetcher(baseUrl + '/upload/image', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw withDiagnostic(Error('ComfyUI image upload failed (HTTP ' + res.status + ').'), { stage: 'upload_input', errorCode: 'upload_failed', httpStatus: res.status });
    const data = await res.json();
    return data.subfolder ? data.subfolder + '/' + data.name : data.name;
  }

  async function submitPrompt(baseUrl, prompt, clientId) {
    const res = await fetcher(baseUrl + '/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, client_id: clientId }),
      signal: AbortSignal.timeout(15000),
    });
    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw withDiagnostic(Error('ComfyUI returned invalid response (HTTP ' + res.status + ').'), { stage: 'submit', httpStatus: res.status });
    }
    if (!res.ok || data?.error) {
      const nodeErrors = data?.node_errors ? Object.entries(data.node_errors) : [];
      const firstEntry = nodeErrors[0];
      let msg;
      if (firstEntry) {
        const [nodeId, nodeErr] = firstEntry;
        const err0 = nodeErr?.errors?.[0];
        const inputName = err0?.extra_info?.input_name;
        const head = `${nodeErr?.class_type || 'Node'} (#${nodeId})${inputName ? '.' + inputName : ''}`;
        const detail = err0?.details ? ' — ' + err0.details : '';
        msg = `${head}: ${err0?.message || 'Invalid input'}${detail}`;
      } else {
        msg =
          (data?.error?.message
            ? data.error.message + (data.error.details ? ' — ' + data.error.details : '')
            : null) || 'ComfyUI rejected workflow (HTTP ' + res.status + ').';
      }
      const firstNodeErr = firstEntry?.[1];
      const err0 = firstNodeErr?.errors?.[0];
      const extra = err0?.extra_info || {};
      throw withDiagnostic(Error(sanitizeComfyError(msg)), {
        stage: firstEntry ? 'validation' : 'submit',
        nodeType: firstNodeErr?.class_type || null,
        errorType: err0?.type || data?.error?.type || null,
        message: err0?.message || data?.error?.message || msg,
        expectedType: extra.expected_type || extra.expected || null,
        actualType: extra.received_type || extra.actual_type || null,
        httpStatus: res.status,
      });
    }
    return data.prompt_id;
  }

  async function interrupt(baseUrl, promptId) {
    if (!promptId) return false;
    const post = async (path, payload) => {
      try {
        const response = await fetcher(baseUrl + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000),
        });
        return response.ok;
      } catch {
        return false;
      }
    };
    // Remove a queued job before it can start, then interrupt it if already running.
    const removed = await post('/queue', { delete: [promptId] });
    const stopped = await post('/interrupt', { prompt_id: promptId });
    return removed && stopped;
  }

  async function history(baseUrl, promptId) {
    const data = await getJson(baseUrl, '/history/' + encodeURIComponent(promptId), 10000);
    return data?.[promptId] || null;
  }

  async function downloadOutput(baseUrl, item) {
    const qs = new URLSearchParams({
      filename: item.filename,
      ...(item.subfolder ? { subfolder: item.subfolder } : {}),
      ...(item.type ? { type: item.type } : {}),
    });
    const res = await fetcher(baseUrl + '/view?' + qs.toString(), { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw Error('Could not download output (HTTP ' + res.status + ').');
    const mime = res.headers.get('content-type') || 'application/octet-stream';
    const bytes = Buffer.from(await res.arrayBuffer());
    return { mime, bytes, filename: item.filename };
  }

  function extractOutputs(historyEntry) {
    const outputs = [];
    for (const [nodeId, out] of Object.entries(historyEntry?.outputs || {})) {
      for (const bucket of ['images', 'gifs', 'videos']) {
        const list = out?.[bucket];
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (!item?.filename) continue;
          if (item.type === 'temp' && bucket === 'images' && outputs.some((o) => o.type === 'output')) continue;
          const lower = item.filename.toLowerCase();
          const kind =
            bucket === 'videos' ||
            lower.endsWith('.mp4') ||
            lower.endsWith('.webm') ||
            lower.endsWith('.mov')
              ? 'video'
              : 'image';
          outputs.push({
            nodeId,
            filename: item.filename,
            subfolder: item.subfolder || '',
            type: item.type || 'output',
            kind,
          });
        }
      }
    }
    // Prefer saved output files over preview/temp duplicates if both exist.
    const saved = outputs.filter((o) => o.type === 'output');
    return saved.length ? saved : outputs;
  }

  async function waitForPrompt(baseUrl, promptId, clientId, signal, onProgress) {
    signal?.throwIfAborted();
    let ws;
    let wsError = null;
    let wsDiag = null;
    let wsDone = false;
    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws?clientId=' + encodeURIComponent(clientId);

    if (WebSocketImpl && !baseUrl.includes('.invalid')) {
      try {
        ws = new WebSocketImpl(wsUrl);
        ws.addEventListener('message', (ev) => {
          if (typeof ev.data !== 'string') return;
          try {
            const msg = JSON.parse(ev.data);
            const d = msg.data || {};
            if (d.prompt_id && d.prompt_id !== promptId) return;
            if (msg.type === 'executing') {
              if (d.node === null) wsDone = true;
              else onProgress?.({ stage: 'Running node #' + d.node, node: String(d.node) });
            } else if (msg.type === 'progress') {
              const pct = d.max ? Math.round((100 * d.value) / d.max) : undefined;
              onProgress?.({
                stage: d.max ? `Step ${d.value}/${d.max}` : 'Generating',
                step: d.value,
                max: d.max,
                percent: pct,
              });
            } else if (msg.type === 'execution_error') {
              wsError = sanitizeComfyError(d);
              wsDiag = {
                stage: 'execution',
                nodeType: d?.node_type || null,
                exceptionType: d?.exception_type || null,
                message: d?.exception_message || '',
              };
              wsDone = true;
            } else if (msg.type === 'execution_success' || msg.type === 'execution_interrupted') {
              if (msg.type === 'execution_interrupted') wsError = 'Generation cancelled.';
              wsDone = true;
            }
          } catch {}
        });
      } catch {
        ws = null;
      }
    }

    try {
      const deadline = Date.now() + 15 * 60 * 1000;
      while (Date.now() < deadline) {
        signal?.throwIfAborted();
        if (wsError) throw withDiagnostic(Error(wsError), wsDiag || { stage: 'execution' });
        const entry = await history(baseUrl, promptId).catch(() => null);
        if (entry) {
          const st = entry.status?.status_str;
          if (st === 'error') {
            const errMsg = entry.status?.messages?.find((m) => m[0] === 'execution_error')?.[1];
            throw withDiagnostic(Error(sanitizeComfyError(errMsg || 'ComfyUI execution failed.')), {
              stage: 'execution',
              nodeType: errMsg?.node_type || null,
              exceptionType: errMsg?.exception_type || null,
              message: errMsg?.exception_message || (typeof errMsg === 'string' ? errMsg : ''),
            });
          }
          if (entry.status?.completed || Object.keys(entry.outputs || {}).length || wsDone) {
            return entry;
          }
        }
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 400);
          const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason);
          };
          signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      throw withDiagnostic(Error('ComfyUI job timed out.'), { stage: 'timeout', errorCode: 'timeout' });
    } finally {
      try {
        ws?.close();
      } catch {}
    }
  }

  return {
    status,
    objectInfo,
    listUserWorkflows,
    readUserWorkflow,
    uploadImage,
    submitPrompt,
    interrupt,
    history,
    downloadOutput,
    extractOutputs,
    waitForPrompt,
  };
}

export const comfyTools = [
  {
    type: 'function',
    function: {
      name: 'comfy_list_workflows',
      description:
        'List all ComfyUI workflows configured in Bloom, including their IDs, media kind (image/video), notes, and currently mapped UI controls.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_inspect_workflow',
      description:
        'Inspect a ComfyUI workflow graph in detail: all tweakable node inputs, current values, valid options/ranges, workflow notes, and current Bloom UI field bindings.',
      parameters: {
        type: 'object',
        properties: {
          workflowId: { type: 'string', description: 'Workflow ID from comfy_list_workflows.' },
        },
        required: ['workflowId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_import_workflow',
      description:
        'Import a ComfyUI workflow JSON (either UI graph format or Export API format) into Bloom, compile it, and set up its UI field bindings.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Human-friendly workflow name.' },
          workflowJson: {
            type: 'string',
            description: 'Raw ComfyUI workflow JSON string (UI graph or API prompt format).',
          },
          bindings: {
            type: 'array',
            description: 'Optional custom UI bindings array; if omitted, Bloom auto-maps controls.',
            items: { type: 'object' },
          },
        },
        required: ['name', 'workflowJson'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_configure_ui',
      description:
        'Configure or update the Bloom Media Studio UI controls (bindings and optional presets) for a workflow so standard and custom node inputs appear cleanly in the UI.',
      parameters: {
        type: 'object',
        properties: {
          workflowId: { type: 'string', description: 'Workflow ID to configure.' },
          name: { type: 'string', description: 'Optional updated display name.' },
          bindings: {
            type: 'array',
            description:
              'Ordered list of UI field bindings: { key, label, slot (prompt|negative|seed|width|height|steps|cfg|image|custom), nodeId, input, type (textarea|text|number|slider|select|toggle|image), default?, min?, max?, step?, options?, section (main|advanced) }.',
            items: { type: 'object' },
          },
          presets: {
            type: 'array',
            description: 'Optional named presets: [{ name, values: { key: value } }].',
            items: { type: 'object' },
          },
        },
        required: ['workflowId', 'bindings'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_list_models',
      description:
        'Search installed checkpoints, diffusion models, LoRAs, VAEs, and text encoders indexed from Stability Matrix, including exact filenames, base models, recommended weights, and Civitai trigger words.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional filter by model name, filename, base model, tag, or trigger word.',
          },
          category: {
            type: 'string',
            description: 'Optional folder category filter (e.g. Lora, DiffusionModels, StableDiffusion, VAE, TextEncoders).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_list_media',
      description:
        'List recent images and videos saved in this room’s Gallery (with their IDs, /api/media?id=... URLs, prompts, and workflows) so you can embed them in HTML Canvas apps or wallpapers (<img src="...">, <video src="...">, CSS background-image), reference them as input images (using "media:<id>"), or set one as the room wallpaper.',
      parameters: {
        type: 'object',
        properties: {
          limit: {
            type: 'integer',
            minimum: 1,
            maximum: 30,
            description: 'Maximum number of recent items to return (default 12).',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_send_to_studio',
      description:
        'Send a workflow selection and drafted prompt/settings to the Media Studio Create UI so the user can review, tweak, and generate manually. Does not run the GPU.',
      parameters: {
        type: 'object',
        properties: {
          workflowId: { type: 'string', description: 'Workflow ID to open in Media Studio.' },
          values: {
            type: 'object',
            description: 'Map of binding keys or standard slots (prompt, negative, seed, width, height, image, etc.) to pre-fill in Media Studio.',
          },
          preset: { type: 'string', description: 'Optional preset name defined on this workflow.' },
          openStudio: {
            type: 'boolean',
            description: 'If true, automatically open the Media Studio app window on the user’s screen.',
          },
        },
        required: ['workflowId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_set_wallpaper',
      description:
        'Set a Gallery image as this room’s wallpaper (desktop, mobile, or both), or reset back to the room’s default artwork.',
      parameters: {
        type: 'object',
        properties: {
          mediaId: {
            type: 'string',
            description: 'Gallery image asset ID to apply. If omitted (and reset is false), uses this room’s most recent generated image.',
          },
          view: {
            type: 'string',
            enum: ['both', 'desktop', 'mobile'],
            description: 'Which display(s) to update (default "both").',
          },
          reset: {
            type: 'boolean',
            description: 'If true, reset the room’s custom wallpaper back to its default scene.',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'comfy_generate',
      description:
        'Queue an image or video generation on ComfyUI using a workflow ID and parameter values (mapped binding keys, standard slots like prompt/seed/width/height/image, or raw "nodeId.input" overrides). Result renders inline in chat and saves to the Gallery.',
      parameters: {
        type: 'object',
        properties: {
          workflowId: { type: 'string', description: 'Workflow ID to run.' },
          values: {
            type: 'object',
            description: 'Map of binding keys or standard slot names (e.g. prompt, negative, seed, width, height, image) to values. Use seed -1 for random.',
          },
          preset: { type: 'string', description: 'Optional preset name defined on this workflow.' },
          rawOverrides: {
            type: 'object',
            description: 'Optional direct node input overrides keyed by "nodeId.input".',
          },
          setWallpaper: {
            type: 'string',
            enum: ['both', 'desktop', 'mobile'],
            description: 'Optional: automatically set the generated image as this room’s wallpaper once finished.',
          },
          wait: {
            type: 'boolean',
            description: 'Optional: set true to wait for generation to finish and return the saved Gallery media IDs and /api/media?id=... URLs so you can immediately embed them in an HTML Canvas app, visual novel, or HTML wallpaper in the same reply.',
          },
        },
        required: ['workflowId'],
      },
    },
  },
];
