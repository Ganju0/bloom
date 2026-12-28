// Offline reading study. The examples are synthetic. No Bloom API, storage or model.
function readingSamples() {
  const ideas = [
    ['Check the dates first', 'Start with the dates inside the documents. The large export looks newer in Files because it was copied yesterday, but its most recent entry is from October.', 'Dates are useful for narrowing the search. They cannot tell you which version contains a handwritten correction.', 'Find the last entry for the east pier. If it mentions the blue flag, you have the late revision.'],
    ['Start with a contact sheet', 'The pictures account for nearly all the space. I would build a small contact sheet from the existing previews before doing anything to the archive.', 'Two pictures with the same moon can have different seeds, edits or captions. A thumbnail helps you recognize a scene, but it cannot prove that the files are interchangeable.', 'Put the two night views next to each other. Look for the reflection of the ferry under the pier.'],
    ['Keep the project together', 'Keep each working project in one place, even when the same illustration appears in several folders. A broken reference can cost more time than a duplicate costs space.', 'Treat the project file and its neighboring images as a single unit. Copying only the document to a review folder leaves its relative paths behind.', 'Open the working copy with the source directory temporarily out of view. Check each image in the preview.'],
    ['Make a reversible shortlist', 'I would keep a short list of candidates in Notes. It gives you one place to compare the old and new versions before you change any files.', 'The list needs enough detail to tell two identically named exports apart. Include the containing folder, its date and the reason you kept that version.', 'Start with the duplicate ferry timetable. Check that the last return trip appears in both editions.'],
    ['Group by what you can rebuild', 'Separate the things you made from the things a program generated for convenience. The folder of thumbnails is an easier place to start than the original illustrations.', 'A final render may be impossible to reproduce if its model or workflow has changed. Treat it as an original until you can reproduce it.', 'Pick one small preview and recreate it with the saved settings. Compare the result before classifying the rest.'],
    ['Find broken links first', 'Two albums still point at the older folder. The file list alone makes it look abandoned. I would resolve those links before choosing a copy to keep.', 'A preview can survive in a browser cache even when the source is gone. A clean session is a better test of whether the project still works.', 'Open the oldest album on the second device. Follow one link back to the original file.'],
    ['Keep the annotated copy', 'Keep the smaller harbor log. It contains the annotations from the night shift. The newer export includes larger photographs, but it stops just before those notes.', 'Both folders contain a file called `harbor-log.md`. One is a working document. The other was packaged for the exhibition. That distinction explains why the newer folder is missing text.', 'Search for the phrase “second bell”. It appears beside the revised departure time in the working copy.'],
    ['Separate the print masters', 'The print masters and the phone gallery have different jobs. I would set the print folder aside and look for duplicate exports inside the gallery first.', 'A print master may include bleed, a different color profile or an extra layer of lettering. It can look identical at phone size.', 'Compare the bottom edge of the two poster files. The printer’s marks identify the master.'],
    ['Trace the two names', 'The old name appears in a project shortcut and in two gallery captions. Renaming a folder would make it harder to tell which links are still live.', 'Make a map between display names and actual locations. Two shortcuts can lead to a single file, and removing a shortcut would reclaim almost no space.', 'Follow the two references from the gallery and record their destination side by side.'],
    ['Review one day at a time', 'Use the last day of the exhibition as a small trial. It includes a written log, a gallery export and one final print, so it exercises the whole process.', 'A day is a manageable unit for checking the result. If the naming convention changes halfway through the archive, stop and adjust the grouping there.', 'Start with the evening series. Confirm that the notes refer to the right photograph.'],
    ['Protect the oldest originals', 'The oldest files here are the most difficult to replace. Several have no corresponding source photograph. I would give them a protected category in the inventory.', 'An old timestamp can mean an imported original, a restored backup or an export that retained its capture date. Record what you actually recognize.', 'Open the earliest moonrise photo at full resolution and compare it with the cropped version in the gallery.'],
    ['Check the backup independently', 'There are two folders labeled backup. One looks like a catalog of links. I would verify a real recovery before counting either one as another copy.', 'Counting filenames will miss broken references and empty placeholders. Restore one representative item to a separate test folder and open the result.', 'Try the annotated log together with its first photograph. Both should open from the restored location.'],
    ['Preserve the edit history', 'The archive contains a sequence of edits rather than a stack of interchangeable files. The earlier versions show the harbor before the new terminal was built.', 'Keep meaningful milestones. A sequence of drafts can document a change that the final image hides entirely.', 'Compare the original skyline with the last revision. Look at the roof of the signal station.'],
    ['Build an inventory by type', 'Separate text, photographs and generated previews in the inventory. They need different checks and the largest category is easy to recognize once you see the totals.', 'The byte count tells you where the space went. Your ability to recreate a file tells you whether it belongs on a review list.', 'Take the largest five images and identify an original or source project for each.'],
    ['Compare the manifests', 'Both exports have a small manifest. Comparing those first will narrow a large folder to a handful of missing entries and renamed files.', 'Some entries describe files that were intentionally left out of a public export. Check whether the omissions were deliberate before restoring anything.', 'Look at entry 42. It points to a handwritten note in the working archive and a public caption in the exhibition copy.'],
    ['Watch for linked media', 'The gallery references several photographs by relative path. A complete backup needs to include the referenced folders as well as the gallery page.', 'Moving an asset within the same project can break an embedded page even if its file name stays unchanged. Test the whole directory as a unit.', 'Open the gallery from the backup and follow the thumbnail of the lighthouse all the way to its full-size image.'],
    ['Recover the missing captions', 'I found a set of captions that appears in neither export. The sidecar files next to the originals contain the handwritten names of the boats.', 'The sidecars are tiny and easily overlooked by a size-based cleanup. In this case they carry information that the largest images cannot recover.', 'Pair the evening photograph with its caption. Check whether the boat is called Juniper or June in the two copies.'],
    ['Keep the local working set small', 'Make the phone gallery a small working set. Keep the original resolution and project files together in the complete archive on the laptop.', 'A phone preview is useful for selecting an image. A laptop master is useful for making the next edit. Give them distinct names so neither is mistaken for a backup.', 'Choose one image on the phone and confirm that its name points to an unambiguous master.'],
    ['Revisit the export settings', 'Most of the repeated space comes from generating a full-size gallery for each revision. I would review the export settings before reorganizing the existing archive.', 'Changing the workflow prevents the same pile from rebuilding next month. Keep a dedicated delivery copy for the printer and a smaller one for preview.', 'Export a single finished poster in both sizes. Compare readability of the fine print on the phone.'],
    ['Leave disputed files alone', 'There is enough uncertain material here that I would separate confirmed duplicates from everything that still needs an editorial decision.', 'A folder called old is a poor reason to remove an item. If two versions have different text, source layers or external references, keep both in the inventory.', 'Read the last paragraph of the harbor log. The exhibition copy ends before the correction about the return boat.']
  ];
  const prompt = 'I have two copies of our harbor archive. Which should I keep, and how do I check before moving anything?';
  const results = ideas.map(([title,first,why,check],index) => {
    const model = ['Qwen 4 · 35B','Mistral · 24B','Gemma · 27B','Qwen 4 · 14B'][index%4];
    const paragraphs = [
      first, why,
      '## What to check first',
      check,
      '1. Open the working folder and the exhibition export side by side. Match the file names, then check the first and last entries in each document.\n2. Look for a matching source file for every finished image. A differently sized export can still be the only copy with the final lettering.\n3. Mark anything that disagrees as **needs review**. Leave it where it is until the difference is explained.',
      '## Inventory',
      '| Folder | Size | Contents |\n|---|---|---|\n| Working | 1.2 GB | Notes and edits |\n| Exhibition | 3.6 GB | Print masters |\n| Gallery | 840 MB | Web previews |',
      'The largest folder looks like the most promising place to recover space. It also contains the high-resolution poster the printer used. The gallery costs much less and is easier to regenerate once you find the original files.',
      '## A record you can reuse',
      'Use one row per decision. Here’s the entry I would put next to the first pair in a review file. The path stays visible so a second person can tell exactly which version you meant.',
      '```text\nproject = "Meridian Bay"\nsource = "working/night-shift/notes/harbor-log.md"\nstatus = "review"\n```',
      '> A backup only helps if you can open it without relying on the original folder.',
      '## Before you move anything',
      'Open the project from a separate location and choose a page from the middle of the album. Check the photograph, the caption and the handwritten notes against the working copy. An image that appears in the overview may still be missing when you open it at full size.',
      index%2 ? 'If a link fails, record the missing file and put that item back on the review list. Leave the other decisions alone. The point of a small trial is to learn which dependencies matter before tackling the rest of the collection.' : 'Keep the decision list next to the archive so it follows the work to the laptop. A month from now, the short reason for keeping each version will be more useful than another folder named final.',
      '**My recommendation** · '+check.split('. ')[0].replace(/\.$/,'')+'. Keep the originals through the recovery check.'
    ];
    // Vary length and structure as well as wording. Keep the source material
    // stable so the same prompt can be used to compare the layouts.
    const fieldNote = [
      'On the final evening the keeper switched from a white lantern to a red one. If you sort by the date the gallery was exported, the red lantern appears a month too early. The written entry on the pier schedule is a better reference for the order.',
      'There are two frames taken just a second apart. In the first the boat cuts through the reflection. In the next the wake has already crossed the brightest patch of water. Zooming in on the rail will tell you which photograph ended up in the printed version.',
      'The exhibition project expects its image folder one level above the page. A copy of the page by itself opens with a perfectly convincing title and a blank rectangle where the photograph belongs. Check the caption too, since that comes from another file.',
      'Three people edited the return time on opening night. An early export says 9:45, the printed program says 10, and the note in the margin says the last boat was held until 10:12. Each is accurate for a different stage of the evening.',
      'The moon poster is a good example. We have the scene description, the original rendering and a manually lettered print. Only the thumbnail can be recreated from that print without losing any of the work. The other three are worth keeping.'
    ][index % 5];
    paragraphs.splice(2,0,fieldNote);
    if (index%4===0) {
      paragraphs.splice(8,4,'## What I would preserve','- The source material, including handwritten corrections and the unedited picture.\n- The public version, with a short note about when it was delivered.\n- A single reference image of the finished page, so you can recognize a bad restore.','That last image is easy to overlook. It gives you something to compare the recovered page against months after you have forgotten how it was supposed to look.');
    } else if (index%4===1) {
      paragraphs.splice(3,4,'## The quick test',check,'Open the corresponding picture on your phone and then on the laptop. Read the first two lines of the caption aloud. If one device shows an earlier version, note which folder it came from. Next, compare the timestamp inside the record with the date shown in the gallery.');
      paragraphs.splice(8,0,'A large discrepancy can point to an embedded original. Before tagging the smaller item as redundant, check whether its sidecar contains an alternate caption or a different crop.');
    } else if(index%4===2) {
      paragraphs.splice(6,6,'## A second pass', 'Read the collection as a visitor would. Begin at the entrance panel, turn to the ferry timetable, then follow the printed reference to the back of the catalog. Make a note of every place you have to leave that folder to get the rest of the story.', 'When you finish, go through it again from the editor’s perspective. Can you get back to the full-resolution image? Can you still edit the title? Is there a record of the names the archivist corrected? A complete public edition can fail all three checks.','The two lists tell you which copy to keep for each job. If a file is unique to one of those lists, keep it with the version that uses it.');
    }
    return {title,model,paragraphs,body:paragraphs.join('\n\n')};
  });
  const turns=ideas.slice(0,9).map(([title,a,b,c],j)=>({ask:['Where do I begin with these files?','How would you review the photos?','What belongs together?','Can you summarize the next step?','Which files could I rebuild?','Why is the old folder still in use?','What is different in the log?','Does the print folder matter?','What if the names are different?'][j],answer:[a,b,c]}));
  return {turns,prompt,results};
}

// Reader UI. Reply selection lives only for this page, separate from Bloom.
(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const {prompt,turns,results}=readingSamples();
  const stream=$('#stream'), answer=$('#answer'), dialog=$('#popup'), body=$('#popupBody');
  const draft=$('textarea'), wide=matchMedia('(min-width:921px)');
  const panes=[$('#pane-a .scroller'),$('#pane-b .scroller')];
  const positions=new Map(), bookmarks=new Map();
  let mode='chat', current=19, shown=current, candidate=6, activeSide=1, viewWidth=innerWidth;
  let originalMode='chat', font=17, noteTimer, previousFocus;
  const icon=name=>'<svg aria-hidden="true" viewBox="0 0 24 24"><use href="/icons.svg#'+name+'"/></svg>';
  document.querySelectorAll('[data-icon]').forEach(el=>el.outerHTML=icon(el.dataset.icon));
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const inline=s=>escape(s).replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>').replace(/`([^`]+)`/g,'<code>$1</code>');
  function block(s) {
    const lines=s.split('\n');
    if(s.startsWith('## '))return '<h2>'+inline(s.slice(3))+'</h2>';
    if(s.startsWith('> '))return '<blockquote>'+inline(s.slice(2))+'</blockquote>';
    if(s.startsWith('```'))return '<pre>'+escape(lines.slice(1,-1).join('\n'))+'</pre>';
    if(s.startsWith('|')) {
      const cells=(line,t)=>'<tr>'+line.split('|').slice(1,-1).map(x=>'<'+t+'>'+inline(x.trim())+'</'+t+'>').join('')+'</tr>';
      return '<table><thead>'+cells(lines[0],'th')+'</thead><tbody>'+lines.slice(2).map(l=>cells(l,'td')).join('')+'</tbody></table>';
    }
    if(/^(-|1\.) /.test(s)) {
      const tag=s.startsWith('-')?'ul':'ol';
      return '<'+tag+'>'+lines.map(l=>'<li>'+inline(l.replace(/^(-|\d+\.) /,''))+'</li>').join('')+'</'+tag+'>';
    }
    return '<p>'+inline(s)+'</p>';
  }
  const prose=blocks=>'<div class="text">'+blocks.map(block).join('')+'</div>';
  const question=text=>'<div class="question">'+escape(text)+'</div>';
  const credit=(r,n)=>'<div class="byline"><b>Sakura</b>'+(r?'<span>'+r.model+'</span><span>'+(n===current?'Reply ':'Preview ')+(n+1)+'</span>':'')+'</div>';
  $('#past').innerHTML=turns.map(t=>question(t.ask)+credit()+prose(t.answer)).join('');
  $('#latestPrompt').innerHTML=question(prompt);
  function notice(message) {
    clearTimeout(noteTimer);
    $('#notice').textContent=message;
    noteTimer=setTimeout(()=>$('#notice').textContent='',2600);
  }
  // Use the first visible paragraph as the anchor when line lengths change.
  function anchor(el) {
    const top=el.getBoundingClientRect().top;
    const blocks=el.querySelectorAll('.question,.byline,.text>*');
    let i=0;
    while(i<blocks.length-1&&blocks[i].getBoundingClientRect().bottom<=top)i++;
    if(!blocks.length)return null;
    const rect=blocks[i].getBoundingClientRect();
    return {i,part:(top-rect.top)/Math.max(1,rect.height),end:el.scrollHeight-el.scrollTop-el.clientHeight<2};
  }
  function restore(el,mark) {
    if (!mark) return;
    const node=el.querySelectorAll('.question,.byline,.text>*')[mark.i];
    if (!node)return;
    const r=node.getBoundingClientRect();
    el.scrollTop=mark.end?el.scrollHeight:el.scrollTop+r.top-el.getBoundingClientRect().top+mark.part*r.height;
  }
  const topOf=node=>{stream.scrollTop+=node.getBoundingClientRect().top-stream.getBoundingClientRect().top-8};
  function updateHeader() {
    if(mode==='compare')return;
    const history=answer.getBoundingClientRect().top>stream.getBoundingClientRect().bottom-30;
    $('.paging').hidden=history;
    $('#latest').hidden=!history;
    $('#context').textContent=history?'Earlier messages':shown===current?'Harbor archive':'Preview · #'+(shown+1);
    const counter=(shown+1)+' / '+results.length;
    if($('#counter').textContent===counter && $('#preview').hidden===(shown===current) &&
        $('#counter').dataset.current===String(current))return;
    $('#counter').dataset.current=current;
    $('#counter').textContent=counter;
    $('#counter').setAttribute('aria-label','Reply '+(shown+1)+' of 20. Browse replies');
    $('#chat [data-do=previous]').disabled=shown===0;
    $('#chat [data-do=next]').disabled=shown===results.length-1;
    $('#preview').hidden=shown===current;
    $('[data-do=revert]').innerHTML=icon('RotateCcw')+' Back to #'+(current+1);
    $('#preview [data-do=use]').textContent='Use #'+(shown+1);
  }
  function renderReply(n,where='answer') {
    shown=n;
    const r=results[n];
    answer.innerHTML=credit(r,n)+prose(r.paragraphs);
    updateHeader();
    const mark=positions.get(shown);
    if(mark&&mode!=='scene')restore(stream,mark);
    else if(mode==='scene')stream.scrollTop=0;
    else topOf(where==='prompt'?$('#latestPrompt'):answer);
    updateHeader();
  }
  function preview(n) {
    if(n<0||n>=results.length||n===shown)return;
    if(mode!=='scene')positions.set(shown,anchor(stream));
    renderReply(n);
  }
  function savePanes() {
    panes.forEach(el=>{
      if(el.clientWidth && el.dataset.reply!==undefined)bookmarks.set(+el.dataset.reply,anchor(el));
    });
  }
  function syncCompare() {
    $('#readers').dataset.side=activeSide?'b':'a';
    [current,candidate].forEach((n,j)=>{
      const r=results[n], tag=j?'B':'A', tab=$('#pair button:nth-child('+(j+1)+')'), pane=panes[j];
      const label=tag+' · #'+(n+1);
      tab.textContent=label+' · '+(j?'Preview':'In chat');
      tab.setAttribute('aria-pressed',String(activeSide===j));
      if(pane.dataset.reply!==String(n)) {
        pane.dataset.reply=n;
        pane.previousElementSibling.innerHTML='<strong>'+tag+'</strong><span><b>'+r.model+' · Reply '+(n+1)+'</b><small>'+r.title+'</small></span>';
        pane.innerHTML='<div class="column"><div class="byline"><b>'+r.model+'</b><span>'+r.title+'</span></div>'+prose(r.paragraphs)+'</div>';
      }
      if(pane.clientWidth) {
        const mark=bookmarks.get(n);
        if(mark)restore(pane,mark);else pane.scrollTop=0;
      }
    });
    $('#against').textContent='Change B · '+(candidate+1)+'/20';
    $('#choose').textContent='Use #'+(candidate+1);
    for(const step of [-1,1]){
      $('#compare [data-do='+(step<0?'previous':'next')+']').disabled=nextCandidate(step)===undefined;
    }
  }
  function nextCandidate(step) {
    let n=candidate+step;
    if(n===current)n+=step;
    return n>=0&&n<results.length?n:undefined;
  }
  function setCandidate(n) {
    if(n===undefined||n===current)return;
    savePanes();candidate=n;activeSide=1;syncCompare();
  }
  function side(which) {savePanes();activeSide=which;syncCompare()}
  function setMode(next) {
    if(next===mode)return;
    const old=mode;
    if(old==='compare')savePanes();
    else if(old!=='scene')positions.set(shown,anchor(stream));
    if(next==='compare') {
      originalMode=old;
      if(shown!==current)candidate=shown;
      if(candidate===current)candidate=(current+1)%results.length;
      activeSide=1;
    }
    mode=next;
    document.body.dataset.mode=mode;
    $('#chat').hidden=mode==='compare';
    $('#compare').hidden=mode!=='compare';
    for(const b of document.querySelectorAll('nav button'))b.setAttribute('aria-pressed',String(b.dataset.do===mode));
    if(mode==='compare')syncCompare();
    else {
      if((old==='scene')!==(next==='scene')||old==='compare')renderReply(shown);
      else {restore(stream,positions.get(shown));updateHeader()}
    }
  }
  function accept() {
    const target=mode==='compare'?candidate:shown;
    const previous=current;
    if(mode==='compare')savePanes();
    current=target;
    candidate=previous;
    shown=current;
    if(mode!=='chat')setMode('chat');
    renderReply(current);
    notice('Sample chat now uses reply '+(current+1)+'.');
  }
  function openSheet(title,html) {
    if(!dialog.open)previousFocus=document.activeElement;
    $('#popupTitle').textContent=title;
    body.innerHTML=html;
    if(!dialog.open)dialog.showModal();
    body.scrollTop=0;
  }
  function closeSheet() {
    dialog.close();
    if(previousFocus?.isConnected)previousFocus.focus({preventScroll:true});
  }
  function picker() {
    const compare=mode==='compare', selected=compare?candidate:shown;
    openSheet(compare?'Choose B · 20 replies':'Browse 20 replies','<div class="filter"><input type="search" autocomplete="off" aria-label="Find a reply" placeholder="Number, model or words…"></div><div id="items"></div>');
    const filter=$('#popupBody input');
    const list=()=>{
      const q=filter.value.trim().toLowerCase().replace(/^#/,'');
      $('#items').innerHTML=results.map((r,n)=>{
        if(q&&(/^\d+$/.test(q)?!String(n+1).startsWith(q):!(r.model+' '+r.title+' '+r.body).toLowerCase().includes(q)))return '';
        const subtitle=r.model+(current===n?' · In chat':'');
        return '<button class="item" data-do="jump" data-n="'+n+'" aria-pressed="'+(n===selected)+'" '+(compare&&current===n?'disabled':'')+'><strong>'+(n+1)+'</strong><span>'+r.title+'<small>'+subtitle+'</small></span>'+(n===selected?icon('Check'):'')+'</button>';
      }).join('')||'<p>No matches. Try a reply number from 1 to 20.</p>';
      body.scrollTop=0;
    };
    filter.addEventListener('input',list);list();
    const item=$('.item[aria-pressed=true]');
    if(item)body.scrollTop=Math.max(0,item.offsetTop-body.clientHeight/2);
  }
  function options() {
    openSheet('Reading options','<div class="row"><b>Clear glass</b><button data-do="glass" aria-pressed="'+document.body.classList.contains('clear')+'">'+(document.body.classList.contains('clear')?'On':'Off')+'</button></div>'+
      '<div class="row"><b>Text style</b><button data-do="type">'+(document.body.classList.contains('serif')?'Serif':'Sans serif')+'</button></div>'+
      '<div class="row"><b>Size · '+font+' px</b><span><button data-do="smaller" aria-label="Smaller text">−</button> <button data-do="larger" aria-label="Larger text">+</button></span></div>'+
      '<button class="item" data-do="study">'+icon('ChartNoAxesColumn')+'Study and measurements</button>'+
      '<button class="item" data-do="start">'+icon('ArrowLeft')+'Start of the conversation</button>'+
      '<button class="item" data-do="latest">'+icon('ChevronDown')+'Latest answer</button>'+
      '<p>These choices last until you reload. This sample cannot send messages or change your real chats.</p>');
  }
  function study(){
    openSheet('Reading long replies',document.querySelector('#findings').innerHTML);
  }
  function step(by) {if(mode==='compare')setCandidate(nextCandidate(by));else preview(shown+by)}
  function change(action,button) {
    if(action==='close')return closeSheet();
    if(action==='options')return options();
    if(action==='study')return study();
    if(action==='prompt')return openSheet('Original question','<p>'+prompt+'</p><small>Sample conversation · Harbor archive</small>');
    if(action==='pick')return picker();
    if(['glass','type','smaller','larger'].includes(action)){
      const place=anchor(stream);
      if(action==='type'||action==='glass')document.body.classList.toggle(action==='type'?'serif':'clear');
      else font=Math.max(15,Math.min(25,font+(action==='smaller'?-1:1)));
      document.documentElement.style.setProperty('--size',font+'px');
      restore(stream,place);options();body.querySelector('[data-do='+action+']').focus({preventScroll:true});
      return;
    }
    if(dialog.open)closeSheet();
    if(action==='jump'){const n=Number(button.dataset.n);return mode==='compare'?setCandidate(n):preview(n)}
    if(action==='latest'){if(mode==='scene')setMode('chat');topOf(answer);return}
    if(action==='start'){if(mode==='scene')setMode('chat');stream.scrollTop=0;return}
    if(action==='use')return accept();
    if(action==='revert')return preview(current);
    if(action==='previous'||action==='next')return step(action==='previous'?-1:1);
    if(action==='a'||action==='b')return side(action==='b'?1:0);
    if(action==='return')return setMode(mode==='compare'?originalMode:'chat');
    if(action==='copy'){
      if(!draft.value.trim()){draft.focus();return notice('Try a draft. Nothing is sent.')}
      if(!navigator.clipboard){draft.select();return notice('Select Copy to copy this draft.')}
      return navigator.clipboard.writeText(draft.value).then(()=>notice('Draft copied.')).catch(()=>{draft.select();notice('Select Copy to copy this draft.')});
    }
    if(['chat','compare','read','scene'].includes(action))setMode(action);
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest('button[data-do]');
    if(button&&!button.disabled) change(button.dataset.do,button);
    if(e.target===dialog) {
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.x||e.clientY<r.y||e.clientX>r.right||e.clientY>r.bottom)closeSheet();
    }
  });
  document.addEventListener('keydown',e=>{
    if(dialog.open||e.target.matches('input, textarea')||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.key==='Escape')change('return');
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
  });
  let start;
  $('#readers').addEventListener('touchstart',e=>{
    start=e.touches.length===1&&e.touches[0].clientX>26&&e.touches[0].clientX<innerWidth-26?e.touches[0]:null;
  },{passive:true});
  $('#readers').addEventListener('touchend',e=>{
    if(!start||wide.matches||e.touches.length)return;
    const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
    if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.6)side(dx<0?1:0);
    start=null;
  },{passive:true});
  stream.addEventListener('scroll',updateHeader,{passive:true});
  draft.addEventListener('input',()=>{draft.style.height='44px';draft.style.height=Math.max(44,draft.scrollHeight)+'px'});
  function fit(){
    const h=window.visualViewport?.height||window.innerHeight;
    if(!window.visualViewport||window.visualViewport.scale===1)document.documentElement.style.setProperty('--vh',h+'px');
    document.body.classList.toggle('typing',document.activeElement===draft&&h<520);
    if(mode==='compare'&&viewWidth!==innerWidth){savePanes();syncCompare()}
    viewWidth=innerWidth;updateHeader();
  }
  window.addEventListener('resize',fit);window.visualViewport?.addEventListener('resize',fit);
  draft.addEventListener('focus',fit);draft.addEventListener('blur',fit);
  fit();
  renderReply(shown,'prompt');
  document.fonts.ready.then(()=>{if(mode==='chat'&&shown===19)topOf($('#latestPrompt'))});
})();
