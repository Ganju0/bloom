// @ts-check

// Providers use JSON strings for arguments. Decode before dispatch so a JSON
// null, scalar or list cannot become a default read or an accidental write.
export function decodeArguments(raw) {
  try {
    const args = raw ? JSON.parse(raw) : {};
    if (args && typeof args === 'object' && !Array.isArray(args)) return { args, parseError: '' };
  } catch {
    // The provider error may include arbitrary input. Never copy it into diagnostics.
  }
  return { args: {}, parseError: 'Expected one JSON object for tool arguments.' };
}

// State and grant errors keep their domain-specific recovery guidance. When
// the argument shape is wrong, repeat only the public fields offered this turn.
export function argumentHint(definition, args, parseError) {
  const schema = definition?.function?.parameters;
  if (!schema?.properties) return;
  const { properties, required = [] } = schema;
  const missing = required.filter(key => !Object.hasOwn(args, key));
  const extra = schema.additionalProperties === false && Object.keys(args).some(key => !Object.hasOwn(properties, key));
  if (!parseError && !missing.length && !extra) return;
  const names = Object.keys(properties);
  if (!names.length) return 'Pass an empty object {}.';
  const first = [...new Set([...required, ...names])].slice(0, 12);
  const fields = first.map(name => {
    const type = properties[name]?.type;
    return name + (typeof type === 'string' ? ' (' + type + ')' : '') + (required.includes(name) ? ' required' : '');
  });
  return ('Expected fields' + (first.length < names.length ? ' include ' : ' are ') + fields.join(', ') + '.').slice(0, 420);
}
