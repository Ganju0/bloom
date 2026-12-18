// The thread stores only changes, keyed by stable transcript IDs. A numeric
// message position is a display label and must never be used as an edit target.
const roles = ['assistant', 'user', 'system'];

function sortByOrder(items) {
  return [...items].sort(
    (a, b) =>
      (a.order ?? a.index + 1) - (b.order ?? b.index + 1) ||
      Number(a.order === undefined) - Number(b.order === undefined) ||
      a.index - b.index,
  );
}

export function validateEdits(chat, path, request) {
  if (request.leaf !== chat.leaf || request.contextId !== chat.contextId)
    throw Error('This branch changed. Reopen the context editor.');
  const { edits } = request;
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const validText = (v) => typeof v === 'string' && v.trim() && v.length <= 200000;
  if (!object(edits)) throw Error('Expected context edits.');
  const byId = new Map(path.map((turn, index) => [turn.id, { turn, index }]));
  const result = {};
  for (const [id, edit] of Object.entries(edits)) {
    const entry = byId.get(id);
    if (!entry) throw Error('Choose a message on this branch.');
    if (
      !object(edit) ||
      Object.keys(edit).some(
        (key) => !['excluded', 'pinned', 'role', 'order', 'text', 'insert'].includes(key),
      )
    )
      throw Error('Invalid context edit.');
    const value = {};
    if (edit.excluded !== undefined) {
      if (typeof edit.excluded !== 'boolean') throw Error('Invalid exclusion.');
      if (edit.excluded) value.excluded = true;
    }
    if (edit.pinned !== undefined) {
      if (typeof edit.pinned !== 'boolean') throw Error('Invalid pin setting.');
      if (edit.pinned) value.pinned = true;
    }
    if (edit.role !== undefined) {
      if (!roles.includes(edit.role)) throw Error('Choose a valid role.');
      if (edit.role !== entry.turn.role) value.role = edit.role;
    }
    if (edit.order !== undefined) {
      if (!Number.isInteger(edit.order) || edit.order < 1 || edit.order > path.length)
        throw Error('Choose a valid message position.');
      value.order = edit.order;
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
        !roles.includes(role) ||
        !validText(text)
      )
        throw Error('Choose a position and role and enter the inserted message.');
      value.insert = { position, role, text };
    }
    if (Object.keys(value).length) result[id] = value;
  }
  // Drop redundant order overrides when the resulting sequence matches the transcript.
  if (Object.values(result).some((v) => v.order !== undefined)) {
    const sorted = sortByOrder(
      path.map((turn, index) => ({ id: turn.id, index, order: result[turn.id]?.order })),
    );
    if (sorted.every((item, i) => item.index === i)) {
      for (const id of Object.keys(result)) {
        delete result[id].order;
        if (!Object.keys(result[id]).length) delete result[id];
      }
    }
  }
  return result;
}

export function effectivePath(path, edits, mode, omissions) {
  const groups = [];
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
      throw Error(
        'Include the selected message in Chat menu → Prompt inspector before using this action.',
      );
    if (edit?.excluded) {
      first ||= number;
      continue;
    }
    endRange(index);
    const insert = edit?.insert;
    const roleChanged = !!edit?.role && edit.role !== turn.role;
    if (
      number === path.length &&
      mode === 'continue' &&
      (edit?.text || insert?.position === 'after' || roleChanged)
    )
      throw Error(
        'Restore the end of this reply in Chat menu → Prompt inspector before continuing it.',
      );
    const extra = insert && {
      role: insert.role,
      content: insert.text,
      number,
      position: insert.position,
    };
    const items = [];
    if (insert?.position === 'before') items.push(extra);
    const main = {
      ...turn,
      role: edit?.role ?? turn.role,
      ...(roleChanged ? { originalRole: turn.role } : {}),
      number,
      content: edit?.text ?? turn.content,
      replaced: !!edit?.text,
      ...(edit?.pinned ? { pinned: true } : {}),
    };
    items.push(main);
    if (insert?.position === 'after') items.push(extra);
    groups.push({ index, groupIndex: groups.length, order: edit?.order, id: turn.id, main, items });
  }
  endRange(path.length);
  if (!groups.some((g) => g.order !== undefined)) return groups.flatMap((g) => g.items);
  const sorted = sortByOrder(groups);
  const lastId = path.at(-1)?.id;
  if (mode === 'continue' && sorted.at(-1)?.id !== lastId)
    throw Error(
      'Restore the end of this reply in Chat menu → Prompt inspector before continuing it.',
    );
  for (const [i, group] of sorted.entries()) {
    if (group.groupIndex !== i) group.main.reordered = true;
  }
  return sorted.flatMap((g) => g.items);
}

// Only dialogue from this branch is eligible. In particular never read the
// opening card greeting, inserted instructions, reasoning, media or the draft.
export function dialogue(path, chat) {
  const covered = new Set(chat.summaries?.flatMap((s) => s.ids));
  const ordered = sortByOrder(
    path.map((turn, index) => ({ turn, index, order: chat.edits?.[turn.id]?.order })),
  );
  const rows = [];
  for (const { turn, index } of ordered) {
    const edit = chat.edits?.[turn.id];
    const role = edit?.role ?? turn.role;
    if (
      !turn.parent ||
      turn.picture ||
      edit?.excluded ||
      covered.has(turn.id) ||
      !['user', 'assistant'].includes(role)
    )
      continue;
    const text = edit?.text ?? turn.content;
    if (!text.trim() || /```html\s*\n/i.test(text)) continue;
    rows.push({ id: turn.id, number: index + 1, role, text });
  }
  return rows;
}

export function summarySource(path, chat) {
  const rows = dialogue(path, chat);
  return rows.slice(0, Math.floor(rows.length / 2));
}

export function summaryRange(numbers) {
  const ranges = [];
  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i];
    while (numbers[i + 1] === numbers[i] + 1) i++;
    ranges.push('#' + start + (numbers[i] === start ? '' : '–' + numbers[i]));
  }
  return ranges.join(', ');
}

// A change to a source message retires its whole recap, so removing private
// text from context cannot leave that text behind in an earlier summary.
export function validSummaries(chat, edits, revisions) {
  return chat.summaries?.filter((s) =>
    s.ids.every(
      (id) =>
        !edits?.[id]?.excluded &&
        !edits?.[id]?.pinned &&
        edits?.[id]?.text === chat.edits?.[id]?.text &&
        edits?.[id]?.role === chat.edits?.[id]?.role &&
        edits?.[id]?.order === chat.edits?.[id]?.order &&
        revisions?.[id] === chat.revisions?.[id],
    ),
  );
}

export const summaryText = (text) => '[Earlier conversation summary]\n' + text;

export function summarizedPath(path, summaries, mode) {
  if (!summaries?.length) return path;
  const numbers = new Map(path.filter((t) => !t.position).map((t) => [t.id, t.number]));
  const last = [...numbers.keys()].at(-1);
  const replace = new Map();
  for (const summary of summaries) {
    if (!summary.ids.every((id) => numbers.has(id))) continue;
    // Regeneration/continuation may intentionally target an earlier turn.
    if (['correct', 'retry', 'continue'].includes(mode) && summary.ids.includes(last)) continue;
    for (const id of summary.ids) replace.set(id, summary);
  }
  return path.flatMap((t) => {
    const summary = replace.get(t.id);
    if (!summary) return [t];
    if (t.id !== summary.ids.at(-1)) return [];
    return [
      {
        role: 'assistant',
        number: t.number,
        summary: summaryRange(summary.ids.map((id) => numbers.get(id))),
        content: summaryText(summary.text),
      },
    ];
  });
}
