// Count render work on the fixture data in the shipped bundle. The native chat view
// maps turns for the list and parts once per rendered turn. No app test hooks.
export function installProbe() {
  // Each page starts on the same default desktop in this isolated browser context.
  if (location.protocol === 'about:') return;
  localStorage.clear();
  // React may flush a pending poll during an input event. The first visit to
  // a new response is polling work. Revisiting its arrays is extra render work,
  // even if React schedules it after the input event finishes.
  const mapped = new WeakSet();
  let lists = 0, turns = 0, repeatLists = 0, repeatTurns = 0, oldTurns = 0;
  const json = Response.prototype.json;
  Response.prototype.json = async function () {
    const data = await json.call(this);
    if (data?.turns && (this.url.includes('/api/ovis/conversation?') || this.url.includes('/api/agents/sync?'))) {
      data.turns.map = function (fn) {
        lists++;
        if (mapped.has(this)) repeatLists++;
        mapped.add(this);
        return Array.prototype.map.call(this, fn);
      };
      for (const turn of data.turns) {
        turn.parts.map = function (fn) {
          turns++;
          if (mapped.has(this)) repeatTurns++;
          mapped.add(this);
          if (turn !== data.turns.at(-1)) oldTurns++;
          return Array.prototype.map.call(this, fn);
        };
      }
    }
    return data;
  };
  let started = false;
  window.beginTyping = (field, expected) => {
    const latency = [], dispatch = [];
    let began = 0, rewrites = 0;
    // Rewriting the textarea's default content for each key invalidates its text nodes.
    const mutations = new MutationObserver(rows=>{ rewrites += rows.length; });
    mutations.observe(field,{subtree:true,childList:true,characterData:true});
    let typed = '', wrong = 0, stalls = 0;
    // Firefox has no longtask entries. Keep 50 ms frame gaps separate.
    const longTasks = PerformanceObserver.supportedEntryTypes.includes('longtask') ? [] : null;
    const observer = new PerformanceObserver(list => longTasks.push(...list.getEntries()));
    if (longTasks) observer.observe({ type: 'longtask' });
    let last = performance.now(), frame;
    function tick() {
      const now = performance.now();
      if (now - last >= 50) stalls++;
      last = now;
      frame = requestAnimationFrame(tick);
    }
    tick();
    const listeners = new AbortController();
    const { signal } = listeners;
    field.addEventListener('input', event => {
      const start = began = performance.now();
      typed += event.data;
      if (field.value !== expected.slice(0, typed.length)) wrong++;
      requestAnimationFrame(() => latency.push(performance.now() - start));
    }, { capture: true, signal });
    window.addEventListener('input',e=>{
      if (e.target===field) dispatch.push(performance.now()-began);
    },{signal});
    if (!started && (!lists || !turns)) throw Error('No initial transcript render counted');
    started = true;
    lists = turns = repeatLists = repeatTurns = oldTurns = 0;
    window.endTyping = () => {
      listeners.abort();
      mutations.disconnect();
      dispatch.sort((a,b)=>a-b);
      cancelAnimationFrame(frame);
      if (longTasks) longTasks.push(...observer.takeRecords());
      observer.disconnect();
      latency.sort((a, b) => a - b);
      const percentile = p => latency[Math.ceil(latency.length * p) - 1];
      return {
        rewrites, dispatchP95:dispatch[Math.ceil(dispatch.length*.95)-1],
        samples: latency.length, medianMs: percentile(0.5), p95Ms: percentile(0.95),
        lists, turns, repeatLists, repeatTurns, oldTurns, longTasks: longTasks?.length ?? null,
        frameGaps50ms: stalls, wrong, exact: typed === expected && field.value === expected,
      };
    };
  };
}
