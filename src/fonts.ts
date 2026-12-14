export type CustomFont = {
  id: string;
  name: string;
  format: string;
  modified?: number;
};

export type BuiltInFont = {
  id: string;
  name: string;
  group: 'sans' | 'serif' | 'mono';
  fallback: string;
};

export const builtInFonts: BuiltInFont[] = [
  { id: 'Inter', name: 'Inter', group: 'sans', fallback: 'system-ui, sans-serif' },
  {
    id: 'Plus Jakarta Sans',
    name: 'Plus Jakarta Sans',
    group: 'sans',
    fallback: 'system-ui, sans-serif',
  },
  { id: 'Nunito', name: 'Nunito', group: 'sans', fallback: 'system-ui, sans-serif' },
  {
    id: 'Atkinson Hyperlegible Next',
    name: 'Atkinson Hyperlegible',
    group: 'sans',
    fallback: 'system-ui, sans-serif',
  },
  { id: 'Lora', name: 'Lora', group: 'serif', fallback: 'Georgia, serif' },
  { id: 'Literata', name: 'Literata', group: 'serif', fallback: 'Georgia, serif' },
  { id: 'Merriweather', name: 'Merriweather', group: 'serif', fallback: 'Georgia, serif' },
  { id: 'Crimson Pro', name: 'Crimson Pro', group: 'serif', fallback: 'Georgia, serif' },
  { id: 'JetBrains Mono', name: 'JetBrains Mono', group: 'mono', fallback: 'monospace' },
];

export function customFamily(id: string) {
  return 'BloomCustom-' + encodeURIComponent(id);
}

export function customFontCss(fonts: CustomFont[]) {
  return fonts
    .map(
      (f) =>
        `@font-face{font-family:${JSON.stringify(customFamily(f.id))};src:url("/api/font?id=${encodeURIComponent(f.id)}") format(${JSON.stringify(f.format)});font-display:swap;}`,
    )
    .join('\n');
}

export function chatFontFamily(selected: string | undefined, custom: CustomFont[]) {
  if (!selected) return '';
  if (selected.startsWith('custom:')) {
    const id = selected.slice(7);
    const match = custom.find((f) => f.id === id);
    return match ? JSON.stringify(customFamily(match.id)) + ', system-ui, sans-serif' : '';
  }
  const builtIn = builtInFonts.find((f) => f.id === selected);
  return builtIn ? JSON.stringify(builtIn.id) + ', ' + builtIn.fallback : '';
}
