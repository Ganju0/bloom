// The thread stores only changes, keyed by stable transcript IDs. A numeric
// message position is a display label and must never be used as an edit target.
export function validateEdits(chat, path, request) {
  if (request.leaf !== chat.leaf || request.contextId !== chat.contextId)
    throw Error('This branch changed. Reopen the context editor.');
  const { edits } = request;
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const validText = (v) => typeof v === 'string' && v.trim() && v.length <= 200000;
  if (!object(edits)) throw Error('Expected context edits.');
  const allowed = new Set(path.map((turn) => turn.id));
  const result = {};
  for (const [id, edit] of Object.entries(edits)) {
    if (!allowed.has(id)) throw Error('Choose a message on this branch.');
    if (!object(edit) || Object.keys(edit).some((key) => !['excluded', 'text', 'insert'].includes(key)))
      throw Error('Invalid context edit.');
    const value = {};
    if (edit.excluded !== undefined) {
      if (typeof edit.excluded !== 'boolean') throw Error('Invalid exclusion.');
      if (edit.excluded) value.excluded = true;
    }
    if (edit.text !== undefined) {
      if (!validText(edit.text)) throw Error('Enter replacement text or exclude the message.');
      value.text = edit.text;
    }
    if (edit.insert !== undefined) {
      if (!object(edit.insert)) throw Error('Invalid inserted message.');
      const { position, role, text } = edit.insert;
      if (
        !['before', 'after'].includes(position) ||
        !['assistant', 'user', 'system'].includes(role) ||
        !validText(text)
      )
        throw Error('Choose a position and role and enter the inserted message.');
      value.insert = { position, role, text };
    }
    if (Object.keys(value).length) result[id] = value;
  }
  return result;
}

export function effectivePath(path, edits, mode, omissions) {
  const messages = [];
  let first = 0;
  const endRange = (end) => {
    if (!first) return;
    omissions.push(
      (first === end ? 'Message #' + first : 'Messages #' + first + '–' + end) +
        ' excluded on this branch.',
    );
    first = 0;
  };
  for (const [index, turn] of path.entries()) {
    const number = index + 1;
    const edit = edits?.[turn.id];
    if (number === path.length && ['continue', 'correct', 'retry'].includes(mode) && edit?.excluded)
      throw Error('Include the selected message in Chat menu → Prompt inspector before using this action.');
    if (edit?.excluded) {
      first ||= number;
      continue;
    }
    endRange(index);
    const insert = edit?.insert;
    if (number === path.length && mode === 'continue' && (edit?.text || insert?.position === 'after'))
      throw Error('Restore the end of this reply in Chat menu → Prompt inspector before continuing it.');
    const extra = insert && {
      role: insert.role,
      content: insert.text,
      number,
      position: insert.position,
    };
    if (insert?.position === 'before') messages.push(extra);
    messages.push({ ...turn, number, content: edit?.text ?? turn.content, replaced: !!edit?.text });
    if (insert?.position === 'after') messages.push(extra);
  }
  endRange(path.length);
  return messages;
}
