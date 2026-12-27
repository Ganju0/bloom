(() => {
  'use strict';
  const { bloom } = window;
  const get = selector => document.querySelector(selector);
  const dialogue = get('#dialogue');
  const status = get('#status');
  const input = get('#line');
  const send = get('#send');
  const first = get('#first');
  const second = get('#second');
  const journal = get('dialog');
  const opening = 'The star in your palm is still beating. Hold it to your ear. Whose voice do you hear?';
  const moods = ['curious', 'hopeful', 'worried'];
  const choices = [
    ['I hear my own voice.', 'I hear you singing.'],
    ['How do you know?', 'I believe you. Go on.'],
    ['What if we’re wrong?', 'Let’s try it together.'],
    ['Tell me what happened here.', 'Do you remember that song?'],
    ['What do you want me to do?', 'I’ll stay with you.']
  ];
  const state = bloom?.state;
  const history = Array.isArray(state?.history)
    ? state.history.filter(entry => typeof entry?.reply === 'string' && typeof entry.line === 'string')
    : [];
  let mood = moods.includes(state?.mood) ? state.mood : 'curious';
  let turn = Number.isSafeInteger(state?.turn) && state.turn >= 0 ? state.turn : 0;
  let waiting = false;
  let started = false;
  let pending;
  let timer;
  const preview = !bloom?.propose;

  // On narrow screens the dialogue can grow up into the portrait. Leave the
  // face in the space above it, even when the keyboard changes the frame.
  const panel = get('main');
  new ResizeObserver(() => {
    get('#stage').style.setProperty('--panel-height', panel.offsetHeight + 'px');
  }).observe(panel);

  // The journal is private to this save. Only the scene description is offered to Bloom.
  function publish() {
    document.body.dataset.mood = mood;
    const scene = { location: 'Bellwater', character: 'Liora', mood, turn };
    bloom?.expose?.(scene);
    return scene;
  }

  function save() {
    // Keep recent entries within Bloom's 100 KB save even for multilingual replies.
    const recent = history.slice(-24).map(({line, reply}) => ({
      line: line.slice(0, input.maxLength),
      reply: reply.length > 14000 ? reply.slice(0, 14000) + '…' : reply
    }));
    const encoder = new TextEncoder();
    while (recent.length && encoder.encode(JSON.stringify(recent)).length > 98000) recent.shift();
    bloom?.save?.({ mood, turn, history: recent });
    return publish();
  }

  bloom?.action?.('setMood', 'Change Liora’s expression. Use {mood:"curious"}, {mood:"hopeful"} or {mood:"worried"}.', args => {
    if (!moods.includes(args?.mood) || Object.keys(args).length !== 1) throw Error('Choose one expression.');
    mood = args.mood;
    return save();
  });

  function answers() {
    const index = turn ? 1 + (turn - 1) % (choices.length - 1) : 0;
    let labels = choices[index];
    if (preview && turn === 1) labels = ['Ring the bell.', 'Let the star keep singing.'];
    if (preview && turn === 2) labels = ['Start again.', 'Sing the last verse.'];
    if (preview && turn >= 3) labels = ['Start again.', ''];
    second.hidden = get('form').hidden = !labels[1];
    first.querySelector('span').textContent = labels[0];
    second.querySelector('span').textContent = labels[1];
  }

  function controls() {
    first.disabled = second.disabled = waiting;
    send.disabled = waiting || !input.value.trim();
  }

  function show(text, start = false) {
    const atEnd = dialogue.scrollHeight - dialogue.clientHeight - dialogue.scrollTop < 8;
    dialogue.textContent = text;
    if (start) dialogue.scrollTop = 0;
    else if (atEnd) dialogue.scrollTop = dialogue.scrollHeight;
  }

  function busy(message) {
    waiting = true;
    controls();
    dialogue.setAttribute('aria-busy', 'true');
    if (status.textContent !== message) status.textContent = message;
    // The host can ignore a proposal or stop sharing without a final snapshot.
    // Release the controls locally, never send a second turn automatically.
    clearTimeout(timer);
    timer = setTimeout(() => release('Check App chat for the reply.'), 90000);
  }

  function release(message) {
    clearTimeout(timer);
    if (pending?.custom && !input.value) input.value = pending.line;
    pending = undefined;
    waiting = false;
    started = false;
    status.textContent = message;
    dialogue.setAttribute('aria-busy', 'false');
    controls();
  }

  function snapshot({ status: phase, text, continuation }) {
    if (typeof text !== 'string') return;
    if (phase === 'done' && !waiting && text === history.at(-1)?.reply) return;
    // First send can bind a fresh App chat and remount the frame. Bloom
    // returns the submitting player's line with that direct reply only.
    if (!pending && typeof continuation?.line === 'string' &&
        continuation.line.length <= input.maxLength && moods.includes(continuation.mood)) {
      mood = continuation.mood;
      pending = { line: continuation.line, custom: mood === 'curious' };
      publish();
    }
    if (phase === 'running') {
      busy(text.trim() ? 'Liora is speaking…' : 'Waiting for Liora…');
      if (text.trim()) {
        show(text, !started);
        started = true;
      }
      return;
    }
    if (phase !== 'done' || !text.trim()) {
      if (text.trim()) show(text);
      else show(history.at(-1)?.reply || opening, true);
      if (phase === 'stopped' || phase === 'interrupted') release('Reply stopped.');
      else release('No reply. Check App chat.');
      return;
    }
    show(text, !started);
    history.push({ line: pending?.line || '', reply: text });
    if (history.length > 24) history.shift();
    turn++;
    pending = undefined;
    release('');
    answers();
    save();
  }

  window.addEventListener('bloom:reply', ({detail}) => snapshot(detail));
  window.addEventListener('bloom:status', ({detail}) => {
    if (detail === 'shared') busy('Waiting for Liora…');
    if (detail === 'pending') busy('Review your line in App chat.');
    if (detail === 'dismissed') release('Message dismissed.');
    if (detail === 'error') release('Couldn’t get the reply. Check App chat.');
  });

  // Outside the installed app, play a short branching scene without a model.
  function playSample(option) {
    const reply = turn === 0 ? [
      'Then it found you in time. At dawn you ring the drowned bell, and the sea takes your voice. Shall we change the ending?',
      'My mother taught me that lullaby before Bellwater sank. If we ring the old bell, she might hear us down there.',
      'Say it again. There, under your words… a bell. The last time I heard it, this whole town was underwater.'
    ][option] : turn === 1 ? (option === 0
      ? 'Look down. The bell woke every window beneath us. See the one with a candle in it? That’s my kitchen.'
      : 'It’s gone quiet. Wait… there’s a second voice answering from the sea. I’d know her anywhere.')
      : 'The last note rises through the water. On the shore, a woman shakes the stars from her coat. “Mama?”';
    setTimeout(() => snapshot({ status: 'running', text: reply.split('. ')[0] }), 340);
    setTimeout(() => snapshot({ status: 'done', text: reply }), 950);
  }

  function speak(line, option) {
    if (!line || waiting) return;
    if (preview && turn >= 2 && option === 0) {
      turn = 0;
      mood = 'curious';
      history.length = 0;
      show(opening, true);
      answers();
      save();
      return;
    }
    pending = { line, custom: option === 2 };
    if (pending.custom) input.value = '';
    mood = ['worried', 'hopeful', 'curious'][option];
    publish();
    busy('Waiting for Liora…');
    if (preview) return playSample(option);
    const prompt = [
      'Starfall · Bellwater, a city above a drowned town. You are Liora, keeper of the tide bell.',
      'A fallen star carries voices across time. I am the traveler holding it.',
      ...(turn === 0 ? ['You just said “' + opening + '”'] : []),
      'Reply as Liora in one or two short sentences. Advance the mystery and leave room for my next choice. Use only spoken dialogue.',
      'I say “' + line + '”'
    ].join('\n');
    clearTimeout(timer);
    timer = setTimeout(() => release('Check App chat before sending again.'), 10000);
    try { bloom.propose(prompt, { line, mood }); }
    catch { release('Couldn’t send. Check App chat.'); }
  }

  first.onclick = () => speak(first.textContent.trim(), 0);
  second.onclick = () => speak(second.textContent.trim(), 1);
  input.oninput = controls;
  get('form').onsubmit = event => {
    event.preventDefault();
    speak(input.value.replace(/[\x00-\x1f]/g, ' ').trim(), 2);
  };
  get('#journal').onclick = () => {
    const log = get('#log');
    log.replaceChildren();
    function add(who, text) {
      const entry = document.createElement('p');
      const name = document.createElement('strong');
      name.textContent = who;
      entry.append(name, text);
      log.append(entry);
    }
    if (history.length === turn) add('Liora', opening);
    for (const {line, reply} of history) {
      if (line) add('You', line);
      add('Liora', reply);
    }
    journal.showModal();
    log.scrollTop = log.scrollHeight;
  };
  get('#close').onclick = () => journal.close();
  show(history.at(-1)?.reply || opening, true);
  publish();
  answers();
  controls();
  if (bloom?.reply) snapshot(bloom.reply);
})();
