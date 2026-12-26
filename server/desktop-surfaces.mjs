// Shared by inheritance, snapshots and the optimistic preview. Only named
// surfaces and bounded cosmetic fields can reach the trusted shell.
export const desktopSurfaces = [
  'windows', 'composer', 'taskbar', 'popup',
  'rooms', 'models', 'llamaswap', 'chats', 'media', 'canvas', 'lorebooks',
  'files', 'notes', 'system', 'agents', 'ovis', 'pi', 'plan', 'settings', 'diagnostics',
];

export function isSurface(id) {
  return typeof id === 'string' &&
    (desktopSurfaces.includes(id) || /^vault-[a-z0-9-]{1,72}$/i.test(id));
}

export function mergeSurfaces(...layers) {
  const merged = {};
  for (const layer of layers) {
    if (!layer || typeof layer !== 'object' || Array.isArray(layer)) continue;
    for (const [id, style] of Object.entries(layer)) {
      if (!isSurface(id)) continue;
      if (style === null) {
        delete merged[id];
        continue;
      }
      if (typeof style !== 'object') continue;
      const entry = { ...merged[id] };
      if (typeof style.color === 'string' && /^#[a-f0-9]{6}$/i.test(style.color)) entry.color = style.color;
      for (const [key, [min, max]] of Object.entries({ opacity: [82, 100], blur: [0, 42] })) {
        if (Number.isFinite(style[key])) entry[key] = Math.max(min, Math.min(max, Math.round(style[key])));
      }
      if (Object.keys(entry).length) merged[id] = entry;
    }
  }
  return merged;
}

export function mergeThemes(...layers) {
  const theme = Object.assign({}, ...layers);
  const surfaces = mergeSurfaces(...layers.map(layer => layer?.surfaces));
  if (Object.keys(surfaces).length) theme.surfaces = surfaces;
  else delete theme.surfaces;
  return theme;
}
