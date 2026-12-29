// @ts-check
export const maxMessageChars = 200000;
/** @param {any} v @param {string} message */
export const ensure = (v, message) => {
  if (!v) throw Error(message);
  return v;
};
/** @param {string} s */
export const clean = (s, max = maxMessageChars) =>
  ensure(typeof s === 'string' && s.trim().length && s.length <= max, 'Missing or oversized text.') &&
  s.trim();
