// @ts-check
// Own keys only. A duplicate is a startup error, never a silent override.
export function commandRegistry(...groups) {
  const commands = new Map();
  for (const group of groups) {
    for (const [name, handler] of Object.entries(group)) {
      if (commands.has(name)) throw Error('Duplicate command ' + name);
      if (typeof handler !== 'function') throw Error('Invalid command ' + name);
      commands.set(name, handler);
    }
  }
  return commands;
}
