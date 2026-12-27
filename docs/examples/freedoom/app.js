(() => {
  'use strict';
  const { bloom } = window;
  const byId = id => document.getElementById(id);
  const canvas = byId('canvas'), play = byId('play'), pad = byId('pad');
  const level = byId('level'), skill = byId('skill'), touch = byId('touch');
  const valid = (n, max) => Number.isInteger(n) && n >= 1 && n <= max;
  for (let i = 1; i <= 32; i++) level.add(new Option(String(i).padStart(2, '0'), i));
  level.value = valid(bloom?.state?.level, 32) ? bloom.state.level : 1;
  skill.value = valid(bloom?.state?.skill, 5) ? bloom.state.skill : 3;
  let status = 'loading';
  // Touch is local to this frame. A laptop and phone can share launch settings.
  let showTouch = matchMedia('(pointer: coarse)').matches;
  const options = () => ({ level: Number(level.value), skill: Number(skill.value) });
  function publish() {
    const selection = { status, ...options(), touchControls: showTouch };
    if (JSON.stringify(bloom?.exposed) !== JSON.stringify(selection)) bloom?.expose(selection);
    return selection;
  }
  function setLaunch(args) {
    if (!['loading', 'ready'].includes(status) || !valid(args.level, 32) || !valid(args.skill, 5)) {
      throw Error('Choose level 1–32 and difficulty 1–5 before Play.');
    }
    level.value = args.level;
    skill.value = args.skill;
    bloom?.save(options());
    return publish();
  }
  level.onchange = skill.onchange = () => setLaunch(options());
  const removeLaunch = bloom?.action('setLaunch',
    'Choose starting level and difficulty before Play. Use {level:1..32,skill:1..5}. The player taps Play to start.', setLaunch);
  bloom?.action('setTouchControls', 'Show or hide the touch controls on this device with {show:boolean}.', ({ show }) => {
    if (typeof show !== 'boolean') throw Error('Choose whether to show touch controls.');
    return setTouch(show);
  });

  // SDL reads both the physical key code and the legacy numeric code.
  const keys = {
    KeyA: ['a', 65], KeyD: ['d', 68],
    ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39],
    ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40],
    ControlLeft: ['Control', 17], Space: [' ', 32], Escape: ['Escape', 27], Enter: ['Enter', 13],
  };
  const held = new Map();
  function send(code, type) {
    const [key, keyCode] = keys[code];
    canvas.dispatchEvent(new KeyboardEvent(type, {
      code, key, keyCode, which: keyCode, bubbles: true, cancelable: true,
    }));
  }
  // Use the same arrows in menus and in play. The port's S binding also
  // selects Save in the menu, so translate physical W/S for movement here.
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, event => {
      if (status !== 'playing' || !['KeyW', 'KeyS'].includes(event.code)) return;
      event.stopImmediatePropagation();
      send(event.code === 'KeyW' ? 'ArrowUp' : 'ArrowDown', type);
    }, true);
  }
  function release(pointerId, immediate = false) {
    const press = held.get(pointerId);
    if (!press) return;
    // A tap can begin and end between two game ticks.
    const wait = press.start + 75 - performance.now();
    if (wait > 0 && !immediate) {
      press.timer ??= setTimeout(() => release(pointerId, true), wait);
      return;
    }
    clearTimeout(press.timer);
    press.button.classList.remove('held');
    send(press.button.dataset.key, 'keyup');
    held.delete(pointerId);
  }
  function releaseAll() { for (const id of held.keys()) release(id, true); }
  pad.onpointerdown = event => {
    release(event.pointerId, true);
    const button = event.target.closest('[data-key]');
    if (!button || button.classList.contains('held')) return;
    event.preventDefault();
    canvas.focus();
    button.setPointerCapture(event.pointerId);
    held.set(event.pointerId, { button, start: performance.now() });
    button.classList.add('held');
    send(button.dataset.key, 'keydown');
  };
  pad.onpointerup = pad.onpointercancel = pad.onlostpointercapture = event => release(event.pointerId);
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', releaseAll);
  pad.oncontextmenu = canvas.oncontextmenu = event => event.preventDefault();

  function render() {
    const playing = status === 'playing';
    pad.hidden = !playing || !showTouch;
    byId('keys').hidden = showTouch;
    byId('cover').hidden = playing;
    // SDL measures the canvas during callMain, before onGameReady fires.
    canvas.hidden = !playing && status !== 'starting';
    document.body.classList.toggle('touch', showTouch);
    touch.setAttribute('aria-pressed', String(showTouch));
    touch.hidden = document.pointerLockElement === canvas;
    if (playing) canvas.focus();
  }
  function setTouch(show) {
    releaseAll();
    showTouch = show;
    if (show && document.pointerLockElement === canvas) document.exitPointerLock();
    render();
    return publish();
  }
  touch.onclick = () => setTouch(!showTouch);
  document.addEventListener('pointerlockchange', render);
  function capture() {
    if (showTouch || document.pointerLockElement === canvas) return;
    // Keyboard turning still works if the browser declines mouse capture.
    canvas.requestPointerLock?.()?.catch(() => {});
  }
  canvas.onclick = capture;
  function finish(message, phase) {
    releaseAll();
    removeLaunch?.();
    status = phase;
    play.disabled = true;
    play.hidden = true;
    byId('options').hidden = true;
    byId('status').hidden = false;
    byId('status').textContent = message;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    render();
    publish();
  }
  function fail(error) {
    console.error(error);
    finish('Freedoom could not start. Check the game files and reopen the app.', 'failed');
  }
  play.onclick = () => {
    if (status !== 'ready') return;
    removeLaunch?.();
    status = 'starting';
    render();
    capture();
    play.disabled = true;
    level.disabled = skill.disabled = true;
    play.textContent = 'Starting…';
    doom.gameStarted = true;
    try {
      doom.callMain([
        '-iwad', '/freedoom2.wad', '-savedir', '/persist',
        '-config', '/persist/default.cfg', '-extraconfig', '/persist/chocolate-doom.cfg',
        '-window', '-novert', '-nogui', '-warp', level.value, '-skill', skill.value,
      ]);
    } catch (error) { fail(error); }
  };

  async function load() {
    render();
    // A failed Emscripten data download can otherwise leave startup waiting
    // indefinitely for the game files. Surface download errors in the window.
    const response = await fetch('doom.data');
    if (!response.ok) throw Error('Could not load doom.data.');
    const data = await response.arrayBuffer();
    window.doom = await createDoom({
      canvas,
      getPreloadedPackage: () => data,
      onGameReady() { status = 'playing'; render(); publish(); },
      onExit() { finish('Reopen Freedoom to play again.', 'exited'); },
      onAbort: fail,
    });
    if (status !== 'loading') return;
    const config = '/persist/default.cfg';
    const defaults = doom.FS.readFile(config, { encoding: 'utf8' });
    doom.FS.writeFile(config, defaults.replace(/^key_(up|down) .*$/gm, ''));
    status = 'ready';
    byId('status').hidden = true;
    play.disabled = false;
    play.textContent = 'Play';
    publish();
  }
  load().catch(fail);
})();
