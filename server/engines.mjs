// Only inspect the launcher. A model path, alias or later flag can contain any
// engine name and must never decide which request parameters Bloom sends.
export function commandEngine(command) {
  if (typeof command !== 'string') return;
  const words =
    command
      .slice(0, 4096)
      .toLowerCase()
      .match(/"[^"]*"|'[^']*'|[^\s]+/g) || [];
  const args = words.map((s) => s.replace(/^["']|["']$/g, '').replaceAll('\\', '/'));
  const name = () =>
    args[0]
      ?.split('/')
      .at(-1)
      ?.replace(/\.exe$/, '');
  while (args.length && (['env', 'exec', 'nohup'].includes(name()) || /^[a-z_]\w*=/.test(args[0])))
    args.shift();
  if (/^(?:python(?:\d+(?:\.\d+)?)?|bash|sh)$/.test(name())) {
    args.shift();
    if (args[0] === '-m') args.shift();
  }
  const launch = args[0] || '';
  const file = name();
  if (!file || file.startsWith('-')) return;
  if (/^llama-server(?:[.-]|$)/.test(file)) return 'llamacpp';
  if (/^vllm(?:\.|$)/.test(file)) return 'vllm';
  if (/^sglang(?:\.|$)/.test(file)) return 'sglang';
  if (/^koboldcpp(?:[-_.]|$)/.test(file)) return 'koboldcpp';
  if (file === 'ollama') return 'ollama';
  if (/^(?:tabbyapi|exllamav2)(?:[.-]|$)/.test(file)) return 'tabbyapi';
  if (/^(?:main\.py|llamaswap-run\.sh|start\.sh|run\.sh)$/.test(file)) {
    const folders = launch.split('/');
    const matches = ['tabbyapi', 'llama.cpp', 'sglang', 'vllm', 'koboldcpp', 'ollama'].filter(
      (folder) => folders.includes(folder),
    );
    if (matches.length === 1) return matches[0] === 'llama.cpp' ? 'llamacpp' : matches[0];
  }
}
