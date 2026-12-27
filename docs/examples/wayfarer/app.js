(() => {
  'use strict';
  const { bloom } = window;
  const byId = id => document.getElementById(id);

  // All drawings share a 96 unit square. Only authored paths go into SVG.
  const drawings = {
    blade: `
      <path fill="#51bdb7" d="M27 57Q65 5 86 8L77 34 38 70Z"/>
      <path fill="#abf5e2" d="M27 57Q65 5 86 8L34 64Z"/>
      <path fill="#fffddd" stroke="none" d="M33 54Q71 8 84 10L63 25 38 55Z"/>
      <path fill="#237188" stroke="none" d="M39 62L76 29 71 36 40 67Z"/>
      <path d="M44 56L70 29M56 36l1-9M66 39l6-1" stroke="#eaffd5" stroke-width="1.8"/>
      <path fill="#804635" d="M9 79l19-22 12 10-22 20Z"/>
      <path stroke="#f7af57" d="M23 65l3 11M17 70l4 11"/>
      <path fill="#ffbf55" d="M7 81l6-6 9 9-6 6H9ZM14 43l9 6 9 2 11 11 3 9 6 9-10-2-8-10-12-12-8-3Z"/>
      <path fill="#fff0a0" d="M24 62l5-11 14 3-4 13-10 3Z"/>
      <path fill="#0aaab2" d="M29 61l3-5 6 2-3 6Z"/>
      <path fill="#fff6bd" stroke="none" d="M56 45l2 8 7 2-7 2-2 8-2-8-7-2 7-2Z"/>`,
    cloak: `
      <path fill="#cd493b" d="M28 37Q18 25 42 9L60 7Q72 14 71 35L88 73Q77 84 62 79L48 89 23 79 8 82Q19 60 20 46Z"/>
      <path fill="#822d37" stroke="none" d="M24 77l11-32-1 21 13 17L54 46l9 27 3-23 17 22-11 5-11-3-13 11Z"/>
      <path fill="#fb9253" stroke="none" d="M26 32L35 17 53 10 41 23 40 38 26 51 14 77 22 46Z"/>
      <path fill="#312333" d="M34 31Q45 4 57 19L67 37 48 49 33 44Z"/>
      <path fill="#f16a40" d="M21 37l12-7 16 11 20-10 7 8-25 15-22-3Z"/>
      <path stroke="#ffc36d" fill="none" d="M15 74Q24 71 32 76L48 82 60 74Q72 78 82 72"/>
      <path fill="#ffd476" d="M43 45l8-7 8 7-8 10Z"/>`,
    charm: `
      <path d="M28 7Q1 26 46 41 91 30 70 8" fill="none" stroke="#d2934b" stroke-width="5" stroke-dasharray="4 2"/>
      <circle cx="48" cy="35" r="8" fill="#ffdc82"/>
      <path fill="#ffca64" d="M48 27l9 13 18 12-12 23-15 15-18-17-9-21 17-12Z"/>
      <path fill="#654cac" d="M48 39L66 56 48 78 30 56Z"/>
      <path fill="#eaacff" stroke="none" d="M48 42l-1 16-13-2ZM62 56L50 72l2-11Z"/>
      <path fill="#fff5cf" stroke="none" d="M49 46l2 8 7 2-7 2-2 9-2-9-7-2 7-2ZM32 25l2 5 6 1-6 1-2 7-2-7-6-1 6-1Z"/>`,
    lantern: `
      <path fill="none" stroke="#f4bc6e" stroke-width="5" d="M39 27Q21 6 48 7T57 27"/>
      <path fill="#f1a346" d="M20 37l15-13v-6h26v6l14 12-8 6 3 31 5 6-4 6H26l-4-6 6-7 1-30Z"/>
      <path fill="#73534c" d="M30 35l10-11h17l10 11ZM32 76h33l4 5H28Z"/>
      <path fill="#ffe994" d="M30 40h36l1 31H29Z"/>
      <path fill="#fffef0" stroke="none" d="M44 68q-12-6 5-23-2 8 6 13 4 13-11 10"/>
      <path fill="none" d="M31 40l9 10v21m26-31-9 10v21"/>
      <path stroke="#fff5bc" d="M12 42l5 3M10 60l7-3m62-12 6-3m-6 15 7 3"/>`,
    tonic: `
      <g transform="rotate(15 48 48)">
        <path fill="#cb8554" d="M36 7h23l-3 15H39Z"/>
        <path fill="#aedbdb" d="M34 15h28v9h-4v10a28 28 0 1 1-20 0V24h-4Z"/>
        <path fill="#ed3659" d="M26 52Q42 58 68 44C87 84 19 98 26 52Z"/>
        <path fill="#ff7c79" stroke="none" d="M27 54Q47 59 68 47L54 59 28 65Z"/>
        <path fill="none" stroke="#fff7e2" stroke-width="5" d="M32 46l6-6M31 60q1 10 8 12"/>
        <path fill="#ffdb78" d="M32 26h31v6H32Z"/><path fill="#ffbe62" d="M61 28q14-12 17 0L66 32l10 7q-9 6-15-11"/>
      </g>`,
    berries: `
      <path fill="#79b249" d="M44 43Q9 41 13 13Q37 9 44 32 60 7 85 20 77 41 53 43Z"/>
      <path d="M26 22L46 38 64 9M46 38l27-13" fill="none"/>
      <g fill="#c64357"><circle cx="32" cy="50" r="17"/><circle cx="61" cy="48" r="18"/><circle cx="43" cy="69" r="18"/></g>
      <path stroke="#ffb08a" stroke-width="6" d="M23 47l5-5m25 4 6-6M35 68l5-6"/>
      <path d="M32 42l6-8 2 9 6 5-9-2-3 6-3-8-7-4Z" fill="#95ce6e"/>`,
    mushroom: `
      <path fill="#f3d796" d="M33 40Q40 62 22 73q8 21 36 7L46 38Z"/>
      <path d="M38 60l-4 12M48 62l3 12" stroke="#bc814d"/>
      <path fill="#ef6933" d="M10 53Q10 3 39 8 63 7 72 42 45 58 10 53Z"/>
      <path fill="#ffd38d" d="M10 53q22 13 62-11-31 4-62 11Z"/>
      <path fill="#ffeabd" stroke="none" d="M20 33q1-11 13-10l-1 7Zm17-15 7-4 6 5-4 5Zm3 18q9-11 15-1l-3 6H41Z"/>
      <path fill="#fbd486" d="M62 65l-4 17q10 5 18-2l-5-19Z"/>
      <path fill="#ed9644" d="M47 66q15-41 39-4Z"/><path d="M60 56l5-3m5 5h5" stroke="#fff3b0"/>`,
    fish: `
      <path fill="#56a3ae" d="M27 60Q29 35 47 25l-2-13 18 5 19-3q5 30-14 45l-4 13-8-9-23 5-6 19-7-10L6 68Z"/>
      <path fill="#ffc574" d="M35 65q36-23 39-42-15 32-41 41Z"/>
      <path fill="#b1e4cc" d="M61 19Q60 34 78 39L85 11Z"/>
      <circle cx="74" cy="24" r="3"/>
      <path fill="none" stroke="#daf9d0" stroke-width="2" d="M44 35q4 2 7-3l4 3 3-4m-19 13q5 2 7-3l4 3 4-5m-20 14q6 1 8-4"/>`,
    chart: `
      <path fill="#e6b973" d="M18 17l22 6L57 9l30 7-9 57-22-3-20 15-28-8Z"/>
      <path fill="#ffdf9e" d="M39 23l-4 61 20-15 2-59Z"/>
      <path fill="#75ae91" stroke="none" d="M21 23l7 3 3 9-9 6 5 12-10-1Zm60-2-12-3 2 11-10 7 4 14 11 7Z"/>
      <path fill="none" d="M21 64C78 79 13 29 64 30" stroke="#8d5438" stroke-dasharray="3 6"/>
      <path d="M53 23l14 13M53 36l15-14" stroke="#b83f28" stroke-width="5"/>`,
    key: `
      <g transform="rotate(39 48 48)">
        <path fill="#f5b849" d="M43 35h10v27h14v8h-7v6h8v8H43Z"/>
        <path d="M47 42v37" stroke="#fff4a6"/>
        <path fill="#e09738" d="M36 13Q48-6 60 13 79 19 63 34L48 45 32 34Q18 19 36 13Z"/>
        <path fill="#ffd675" d="M37 14h22l5 13-16 12-16-12Z"/>
        <path fill="#278582" d="M48 13l9 10-9 9-9-9Z"/>
        <path d="M36 46h24" stroke="#ffc362" stroke-width="5"/>
      </g>`,
    shell: `
      <path fill="#ec8b78" d="M28 76l4-9Q5 53 9 36l6-4q0-15 12-14Q33 7 46 13q10-9 20 4 13-1 16 14 8 16-17 35l3 10-12-2-7 8-9-8Z"/>
      <path fill="#ffcab2" d="M14 31q3-13 13-13l16 45ZM46 13q13-9 20 5L50 63ZM82 31q8 16-23 32Z"/>
      <path fill="none" stroke="#fff0cb" d="M34 18l10 35M72 25L56 56M18 44l12 13"/>
      <circle fill="#ffe4df" cx="48" cy="63" r="13"/><circle fill="#fff" stroke="none" cx="44" cy="58" r="5"/>`,
    gem: `
      <path fill="#387ab2" d="M14 43l14-17 10 4L55 6l17 12-2 28 15-3-5 27-36 19-23-13Z"/>
      <path fill="#71cfe1" d="M14 43l17 4 13 42-23-13ZM38 30l16 5 18-17L55 6Zm7 55 20-24 20-18-15 3Z"/>
      <path fill="#bbfcf3" d="M14 43l14-17 10 4-7 17Zm24-13L55 6l-1 29Z"/>
      <path fill="none" d="M54 35L44 88M70 46l-5 15"/>
      <path fill="#fff" stroke="none" d="M30 32l4 12 9 2-9 3-4 12-2-12-11-3 11-2Z"/>`
  };

  function icon(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox', '0 0 96 96');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = Object.hasOwn(drawings, key) ? drawings[key] : drawings.gem;
    return svg;
  }

  const gear = ['Hand','Cloak','Charm'];
  const types = [...gear,'Supplies','Relics'];
  const provisions = [
    ['Tideglass Blade','blade','Hand',1,'A silver blade with a core of green sea glass. Its edge sings in the spray.'],
    ['Ember Cloak','cloak','Cloak',1,'A wool cloak dyed with madder root. Salt beads on its gold hem.'],
    ['Evening Star','charm','Charm',1,'A violet stone in a brass setting. It glows an hour before the tide turns.'],
    ['Fog Lantern','lantern','Hand',1,'A brass lamp with a whale oil wick. The keeper left it lit on the steps.'],
    ['Rose Tonic','tonic','Supplies',3,'A little red bottle of wild rose cordial, sealed with a ribbon.'],
    ['Cliff Berries','berries','Supplies',8,'Tart berries from the cliff path. A handful stains your fingers for days.'],
    ['Honeycaps','mushroom','Supplies',5,'Amber mushrooms with speckled caps. The cooks at Orin fry them in butter.'],
    ['Silver Bream','fish','Supplies',2,'A blue fish with a silver belly, smoked over a driftwood fire.'],
    ['Harbor Chart','chart','Relics',1,'A faded chart of the shallows. Someone marked a cross below the tower.'],
    ['Beacon Key','key','Relics',1,'A long brass key with a green stone. It fits the sea door at low tide.'],
    ['Pearl Shell','shell','Relics',4,'A pink scallop cradling a pearl. Hold it close to hear the bell at Orin.'],
    ['Frost Shard','gem','Relics',6,'A cluster of blue crystals from the old salt mine. Even in sunlight it stays cold.']
  ].map(([name,art,type,quantity,description]) =>
    ({ name, art, type, quantity, description, equipped: art === 'cloak' || art === 'charm' }));

  const validName = name => typeof name === 'string' && name.trim() && name.length <= 48;
  const validCount = n => Number.isInteger(n) && n >= 1 && n <= 999;
  const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const saved = bloom?.state;
  const isNew = saved == null || (typeof saved === 'object' && !Array.isArray(saved) && !Object.keys(saved).length);
  const compatible = (saved?.schema === 1 || saved?.schema === undefined) &&
    Array.isArray(saved?.items) && saved.items.every(i =>
      validName(i?.name) && validCount(i.quantity) && types.includes(i.type) &&
      (i.equipped == null || i.equipped === false || (i.equipped === true && gear.includes(i.type))) &&
      (i.description == null || typeof i.description === 'string')) &&
    gear.every(slot => saved.items.filter(i => i.type === slot && i.equipped).length <= 1) &&
    new Set(saved.items.map(i => i.name.toLowerCase())).size === saved.items.length;

  const problem = byId('problem');
  const dialog = document.querySelector('dialog');
  const tabs = document.querySelectorAll('nav button');
  const grid = byId('grid');
  const details = byId('details');
  const art = byId('emblem');
  const byName = (items,name) => items.find(i => i.name.toLowerCase() === name.toLowerCase());
  const isGear = item => gear.includes(item.type);
  const category = item => isGear(item) ? 'Gear' : item.type;
  const includes = (i,filter) => filter === 'All' || category(i) === filter || (filter === 'Equipped' && i.equipped);
  let filter = Array.from(tabs).some(tab => tab.textContent === saved?.filter) ? saved.filter : 'All';
  let undo = null;
  let pack = isNew ? {schema:1, items:provisions, selected:provisions[0].name} : saved;
  const current = () => pack.items.find(i => i.name === pack.selected);

  // Unknown saves stay intact, even if this version is opened by a rollback.
  if (!isNew && !compatible) {
    document.querySelector('main section').hidden = true;
    problem.textContent = 'This satchel uses a different save format. Open the app version that made it in Versions.';
    bloom?.expose?.(null);
    return;
  }
  if (!current() || !includes(current(),filter))
    pack = {...pack, selected:pack.items.find(i => includes(i,filter))?.name ?? null};

  function summary() {
    const result = {
      selected: pack.selected,
      quantity: current()?.quantity ?? 0,
      equipped: pack.items.filter(i => i.equipped).map(i => i.name),
      total: pack.items.reduce((n,i) => n + i.quantity, 0),
      items: []
    };
    for (const {name,quantity} of pack.items) {
      result.items.push({name,quantity});
      if (bytes(result) > 4000) {
        result.items.pop();
        result.moreItems = pack.items.length - result.items.length;
        break;
      }
    }
    return result;
  }

  function render() {
    const result = summary();
    byId('total').textContent = result.total + (result.total === 1 ? ' item' : ' items');
    tabs.forEach(tab => tab.setAttribute('aria-pressed', tab.textContent === filter));
    const items = pack.items.filter(i => includes(i,filter));
    const focus = grid.contains(document.activeElement) && document.activeElement.dataset.name;
    grid.replaceChildren(...items.map(item => {
      const button = document.createElement('button');
      button.dataset.name = item.name;
      button.setAttribute('aria-label', item.name + ', quantity ' + item.quantity + (item.equipped ? ', equipped' : ''));
      button.setAttribute('aria-pressed', item === current());
      button.title = item.name;
      button.classList.toggle('equipped', Boolean(item.equipped));
      button.classList.toggle('custom', !provisions.some(i => i.name === item.name && i.art === item.art));
      const label = document.createElement('span');
      label.textContent = item.name;
      button.append(icon(item.art),label);
      if (item.quantity > 1) {
        const count = document.createElement('b');
        count.textContent = item.quantity;
        button.append(count);
      }
      button.onclick = () => tryChange(() => {
        selectItem({name:item.name});
        if (matchMedia('(max-width: 719px)').matches && details.getBoundingClientRect().bottom > innerHeight)
          details.scrollIntoView({block:'nearest'});
      });
      return button;
    }));
    if (focus) Array.from(grid.children).find(b => b.dataset.name === focus)?.focus({preventScroll:true});
    byId('removed').hidden = !undo;
    byId('notice').textContent = undo ? undo.selected + ' removed' : '';
    byId('empty').textContent = items.length ? '' : !pack.items.length ? 'Your satchel is empty.' :
      filter === 'Equipped' ? 'Choose a piece of gear to equip.' : 'No ' + filter.toLowerCase() + ' in your satchel.';

    const item = current();
    details.hidden = !item;
    if (item) {
      art.replaceChildren(icon(item.art));
      byId('kind').textContent = (isGear(item) ? item.type : item.type === 'Relics' ? 'Relic' : 'Supply') +
        (item.equipped ? ' · Equipped' : '');
      byId('itemName').textContent = item.name;
      byId('description').textContent = item.description ?? '';
      byId('quantity').value = item.quantity;
      byId('plus').disabled = item.quantity >= 999;
      byId('minus').setAttribute('aria-label', item.quantity === 1 ? 'Remove item' : 'Decrease quantity');
      byId('stackLabel').hidden = isGear(item);
      byId('equip').hidden = !isGear(item);
      byId('equip').textContent = item.equipped ? 'Unequip' : 'Equip';
      const worn = pack.items.find(i => i.equipped && i.type === item.type && i !== item);
      byId('swap').textContent = worn ? 'Replaces ' + worn.name : '';
      byId('share').hidden = !bloom?.proposeEvent;
    }
    bloom?.expose?.(result);
    return result;
  }

  function update(items, selected, nextFilter = filter, removed = null) {
    const next = {...pack, schema:1, items, selected, filter:nextFilter};
    if (bytes(next) >= 100000) throw Error('The satchel is full. Remove an item to make room.');
    bloom?.save?.(next);
    pack = next;
    filter = nextFilter;
    undo = removed;
    problem.textContent = '';
    return render();
  }

  function getItem(name) {
    const item = validName(name) && byName(pack.items,name.trim());
    if (!item) throw Error('Choose a named item in the satchel.');
    return item;
  }

  function selectItem({name}) {
    const item = getItem(name);
    return update(pack.items,item.name,includes(item,filter) ? filter : 'All');
  }

  function addItem({name,quantity = 1,type = 'Relics',description = ''}) {
    if (!validName(name)) throw Error('Enter an item name up to 48 characters.');
    if (!validCount(quantity)) throw Error('Choose a quantity from 1 to 999.');
    if (!types.includes(type) || typeof description !== 'string' || description.length > 240)
      throw Error('Choose a type and use up to 240 characters for the description.');
    const existing = byName(pack.items,name.trim());
    if (existing) {
      if (existing.quantity + quantity > 999) throw Error('Each stack holds up to 999 items.');
      const items = pack.items.map(i => i === existing ? {...i, quantity:i.quantity + quantity} : i);
      return update(items,existing.name,'All');
    }
    const art = {Hand:'blade',Cloak:'cloak',Charm:'charm',Supplies:'tonic',Relics:'gem'}[type];
    const item = {name:name.trim(),quantity,art,type,description:description.trim(),equipped:false};
    return update([item,...pack.items],item.name,'All');
  }

  function setQuantity({name,quantity}) {
    const item = getItem(name);
    if (quantity === 0) {
      const items = pack.items.filter(i => i !== item);
      const next = items.find(i => includes(i,filter));
      const result = update(items,next?.name ?? null,filter,{...pack,selected:item.name});
      byId('undo').focus();
      return result;
    }
    if (!validCount(quantity)) throw Error('Choose a quantity from 0 to 999.');
    const items = pack.items.map(i => i === item ? {...i,quantity} : i);
    return update(items,item.name,includes(item,filter) ? filter : 'All');
  }

  function equipItem({name,equipped = true}) {
    const item = getItem(name);
    if (!isGear(item) || typeof equipped !== 'boolean') throw Error('Choose gear to equip or unequip.');
    const items = pack.items.map(i => i === item ? {...i,equipped} :
      equipped && i.type === item.type ? {...i,equipped:false} : i);
    const visible = filter === 'Gear' || (filter === 'Equipped' && equipped);
    return update(items,item.name,visible ? filter : 'All');
  }

  function tryChange(fn) {
    try { fn(); }
    catch (err) { problem.textContent = err.message; }
  }
  tabs.forEach(tab => tab.onclick = () => tryChange(() => {
    const next = tab.textContent;
    const first = pack.items.find(i => includes(i,next));
    const selected = current() && includes(current(),next) ? pack.selected : first?.name ?? null;
    update(pack.items,selected,next);
  }));
  byId('plus').onclick = () => tryChange(() => setQuantity({name:pack.selected,quantity:current().quantity + 1}));
  byId('minus').onclick = () => tryChange(() => setQuantity({name:pack.selected,quantity:current().quantity - 1}));
  byId('equip').onclick = () => tryChange(() => equipItem({name:pack.selected,equipped:!current().equipped}));
  byId('undo').onclick = () => tryChange(() => {
    update(undo.items,undo.selected,'All');
    byId('minus').focus();
  });

  byId('open').onclick = () => dialog.showModal();
  byId('cancel').onclick = () => dialog.close();
  byId('add').oninput = () => {
    const found = byName(pack.items,byId('name').value.trim());
    byId('type').disabled = byId('notes').disabled = Boolean(found);
    byId('formError').textContent = found ? 'Adds to your stack of ' + found.quantity + '.' : '';
  };
  byId('add').onsubmit = event => {
    event.preventDefault();
    try {
      addItem({name:byId('name').value, quantity:byId('count').valueAsNumber,
        type:byId('type').value, description:byId('notes').value});
      dialog.close();
      event.target.reset();
      byId('add').oninput();
      grid.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
    } catch (err) {
      byId('formError').textContent = err.message;
    }
  };

  byId('share').onclick = () => {
    const {name,description} = current();
    const subject = description ? name + ' — ' + description.slice(0,500) : name;
    const action = 'wayfarer-' + crypto.getRandomValues(new Uint32Array(3)).join('-');
    problem.textContent = bloom.proposeEvent(action,'subject',subject) ? '' : 'Bloom could not open the sharing review.';
  };
  // A returned caption belongs to Links. Undo or Pause must remove it immediately.
  function readLinks() {
    const caption = bloom?.links?.caption;
    byId('link').hidden = typeof caption !== 'string' || !caption.trim();
    byId('link').textContent = byId('link').hidden ? '' : caption;
  }
  addEventListener('bloom:links',readLinks);
  readLinks();
  bloom?.action?.('addItem','Add {name:"Moon Pearl",quantity:2}. Existing stacks grow. Optional type is Hand, Cloak, Charm, Supplies or Relics. Optional description up to 240 characters.',addItem);
  bloom?.action?.('selectItem','Select an item by name, e.g. {name:"Tideglass Blade"}.',selectItem);
  bloom?.action?.('setQuantity','Set the stack size with {name:"Rose Tonic",quantity:3}. Use 0 to remove or 1 to 999 to keep.',setQuantity);
  bloom?.action?.('equipItem','Equip gear by name with {name:"Fog Lantern",equipped:true}. Replaces the current item in that slot. Set equipped to false to take it off.',equipItem);
  render();
})();
