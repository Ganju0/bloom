'use strict';

const { bloom } = window;
const byId = id => document.getElementById(id);
const subject = byId('subject');
const promptField = byId('prompt');
const result = byId('result');
const dialog = document.querySelector('dialog');
const presets = {
  Daybreak: 'warm amber light, deep plum shadows and fine film grain',
  Nocturne: 'blue hour, indigo shadows and luminous teal highlights',
  Silver: 'silver gelatin print, soft highlights and rich black shadows'
};
const frames = {
  Wide: 'Wide establishing shot',
  Portrait: 'Vertical composition with a clear central subject',
  Detail: 'Tight close-up with a shallow depth of field'
};

function compose({ subject, preset, framing }) {
  const text = subject.trim();
  if (!text) return '';
  return text + (/[.!?]$/.test(text) ? ' ' : '. ') + frames[framing] + ', ' + presets[preset] + '.';
}

function validDraft(draft) {
  return typeof draft?.subject === 'string' && draft.subject.length <= subject.maxLength
    && typeof draft.prompt === 'string' && draft.prompt.length <= promptField.maxLength
    && typeof draft.preset === 'string' && Object.hasOwn(presets, draft.preset)
    && typeof draft.framing === 'string' && Object.hasOwn(frames, draft.framing);
}

function draftOf({ subject, preset, framing, prompt }) {
  return { subject, preset, framing, prompt };
}

const saved = bloom?.state;
const initial = {
  subject: 'A steam train crossing a viaduct above a mountain lake',
  preset: 'Daybreak',
  framing: 'Wide'
};
let draft = validDraft(saved) ? draftOf(saved) : { ...initial, prompt: compose(initial) };
let collection = Array.isArray(saved?.collection) ? saved.collection.filter(validDraft).map(draftOf) : [];
let previous;
let pendingSave;
let lastShared = JSON.stringify(bloom?.exposed);
addEventListener('bloom:selection-cleared', () => {
  // A private edit must not publish a selection the owner cleared.
  lastShared = JSON.stringify(selection());
});
if (typeof saved?.result === 'string' && saved.result.length <= promptField.maxLength) result.value = saved.result;

function selection() {
  const { subject, preset, framing } = draft;
  return { subject, preset, framing };
}

function share() {
  const values = selection();
  if (JSON.stringify(values) !== lastShared) {
    bloom?.expose?.(values);
    lastShared = JSON.stringify(values);
  }
  return values;
}

function save() {
  clearTimeout(pendingSave);
  pendingSave = undefined;
  const keep = result.value.length <= promptField.maxLength ? result.value : '';
  bloom?.save?.({ ...draft, collection, result: keep });
}

// Let a burst of typing finish before writing to the host. A click or a blur flushes it.
function flush() {
  if (pendingSave) {
    share();
    save();
  }
}
addEventListener('blur', flush, true);
document.addEventListener('focusin', event => {
  if (event.target.matches('button:focus-visible')) event.target.scrollIntoView({ block: 'nearest' });
});
document.addEventListener('visibilitychange', flush);

function report(message = '', before) {
  byId('feedback').hidden = !message;
  byId('status').textContent = message;
  previous = before;
  byId('undo').hidden = !before;
}

function linkedSubject() {
  const value = bloom?.links?.subject;
  return typeof value === 'string' && value.trim() && value.length <= subject.maxLength ? value.trim() : '';
}

function showLink() {
  const incoming = linkedSubject();
  byId('incoming').textContent = incoming;
  byId('link').hidden = !incoming || incoming === draft.subject;
}
addEventListener('bloom:links', showLink);

function render() {
  document.body.dataset.preset = draft.preset;
  for (const button of document.querySelectorAll('button[data-preset],button[data-frame]')) {
    button.setAttribute('aria-pressed', button.dataset.preset === draft.preset || button.dataset.frame === draft.framing);
  }
  if (subject.value !== draft.subject) subject.value = draft.subject;
  if (promptField.value !== draft.prompt) promptField.value = draft.prompt;
  byId('length').textContent = draft.subject.length + ' / ' + subject.maxLength;
  byId('rebuild').hidden = !draft.subject.trim() || draft.prompt === compose(draft);
  byId('count').textContent = collection.length;
  byId('suggestion').hidden = !result.value;
  byId('apply').disabled = result.value.length > promptField.maxLength;
  byId('too-long').hidden = !byId('apply').disabled;
  byId('refine').hidden = !bloom?.proposeTask;
  byId('refine').disabled = byId('save').disabled = byId('copy').disabled = !draft.prompt.trim();
  byId('preview').hidden = Boolean(bloom?.save);
  showLink();
}

function commit(next, message, undo = true) {
  report(message, undo && draft);
  draft = next;
  render();
  const values = share();
  save();
  return values;
}

function blend(change) {
  const next = { ...draft, ...change };
  // Keep manual wording intact until the author explicitly rebuilds it.
  if (!draft.prompt || draft.prompt === compose(draft)) next.prompt = compose(next);
  return next;
}

function type(event) {
  draft = event.target === subject ? blend({ subject: subject.value }) : { ...draft, prompt: promptField.value };
  report();
  render();
  clearTimeout(pendingSave);
  pendingSave = setTimeout(flush, 200);
}
subject.oninput = promptField.oninput = type;

function adjust(change) {
  const next = blend(change);
  const edited = next.subject.trim() && next.prompt !== compose(next);
  return commit(next, edited ? 'Rebuild to replace your edited prompt.' : 'Composition updated.');
}
for (const button of document.querySelectorAll('button[data-preset]')) {
  button.onclick = () => adjust({ preset: button.dataset.preset });
}
for (const button of document.querySelectorAll('button[data-frame]')) {
  button.onclick = () => adjust({ framing: button.dataset.frame });
}
byId('use-link').onclick = () => {
  const value = linkedSubject();
  if (value) adjust({ subject: value });
};
byId('rebuild').onclick = () => commit({ ...draft, prompt: compose(draft) }, 'Prompt rebuilt.');
byId('undo').onclick = () => commit(previous, 'Restored.', false);
byId('copy').onclick = () => {
  promptField.focus();
  promptField.select();
  // Sandboxed frames can lack clipboard permission. Keep the selection for manual copy.
  let copied = false;
  try { copied = document.execCommand('copy'); } catch {}
  report(copied ? 'Prompt copied.' : 'Use Copy on the selected text.');
};

byId('save').onclick = () => {
  if (collection.some(item => JSON.stringify(item) === JSON.stringify(draft))) {
    report('Already in your collection.');
    return;
  }
  // Bloom stores up to 100,000 bytes. Reserve room for the active draft and model suggestion.
  const updated = [draftOf(draft), ...collection];
  if (new TextEncoder().encode(JSON.stringify(updated)).length > 47000) {
    report('Collection full. Remove a prompt to make space.');
    return;
  }
  collection = updated;
  save();
  render();
  report('Added to collection.');
};

function showEntries() {
  const entries = byId('entries');
  entries.replaceChildren();
  if (!collection.length) entries.textContent = 'Use Save prompt to start your collection.';
  for (const [index, item] of collection.entries()) {
    const row = document.createElement('div');
    row.className = 'entry';
    const open = document.createElement('button');
    const label = document.createElement('span');
    const excerpt = document.createElement('p');
    label.textContent = item.preset + ' · ' + item.framing;
    excerpt.textContent = item.prompt;
    open.append(label, excerpt);
    open.onclick = () => {
      dialog.close();
      commit(draftOf(item), 'Prompt restored.');
      promptField.scrollIntoView({ block: 'nearest' });
    };
    const remove = document.createElement('button');
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove prompt ' + (index + 1));
    remove.onclick = () => {
      const before = collection;
      collection = collection.filter(entry => entry !== item);
      byId('restore').hidden = false;
      byId('restore').onclick = () => {
        collection = before;
        byId('restore').hidden = true;
        showEntries();
        render();
        save();
      };
      showEntries();
      render();
      save();
      byId('restore').focus();
    };
    row.append(open, remove);
    entries.append(row);
  }
}
byId('collection').onclick = () => {
  byId('restore').hidden = true;
  showEntries();
  dialog.showModal();
};
byId('close').onclick = () => dialog.close();

byId('refine').onclick = () => {
  bloom.proposeTask('Rewrite this image prompt in under 80 words. Preserve its subject and visual style. '
    + 'Add concrete details about light and composition. Return only the revised prompt.\n\n' + draft.prompt);
};
addEventListener('bloom:task', ({ detail }) => {
  if (detail?.status !== 'done' || typeof detail.text !== 'string' || !detail.text.trim()) return;
  const suggestion = detail.text.trim();
  if (result.value === suggestion) return;
  result.value = suggestion;
  if (pendingSave) share();
  render();
  save();
});
byId('apply').onclick = () => {
  const text = result.value;
  result.value = '';
  commit({ ...draft, prompt: text }, 'Suggestion applied.');
};
byId('dismiss').onclick = () => {
  result.value = '';
  render();
  save();
};

bloom?.action?.('setSubject', 'Set the subject with {subject:"a mountain lake"} up to 600 characters. Keeps any manually edited prompt.', args => {
  if (typeof args?.subject !== 'string' || !args.subject.trim() || args.subject.length > subject.maxLength
      || Object.keys(args).length !== 1) throw Error('Supply one subject.');
  return adjust({ subject: args.subject.trim() });
});
bloom?.action?.('setPreset', 'Choose {preset:"Daybreak"}, {preset:"Nocturne"} or {preset:"Silver"}. Keeps any manually edited prompt.', args => {
  if (typeof args?.preset !== 'string' || !Object.hasOwn(presets, args.preset)
      || Object.keys(args).length !== 1) throw Error('Choose one preset.');
  return adjust({ preset: args.preset });
});

render();
if (!saved || bloom?.exposed) share();
else lastShared = JSON.stringify(selection());
