// @ts-check
export const ensure = (v, message) => {
  if (!v) throw Error(message);
  return v;
};
export const clean = (s, max = 200000) =>
  ensure(typeof s === 'string' && s.trim().length && s.length <= max, 'Missing or oversized text.') &&
  s.trim();
