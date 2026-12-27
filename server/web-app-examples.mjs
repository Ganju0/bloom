import { readFileSync } from 'node:fs';

export const examples = {
  wayfarer: {title:'Wayfarer',description:'Carry and equip treasures from Cape Orin.'},
  darkroom: {title:'Darkroom',description:'Build a collection of image prompts and refine them with a model.'},
  starfall: {title:'Starfall',description:'Speak to Liora beneath the falling stars.'},
  moonrise: {title:'Moonrise Café',description:'Order a drink and let your character serve it at the counter.'},
};

// Sample apps use exactly the same bundle format and permissions as other apps.
export function exampleBundle(slug) {
  if (!Object.hasOwn(examples,slug)) throw Error('Unknown example.');
  const read=name=>readFileSync(new URL('../docs/examples/'+slug+'/'+name,import.meta.url),'utf8');
  return {
    format:'bloom-vault-bundle',version:1,entry:'index.html',...examples[slug],html:read('index.html'),
    files:['app.js','styles.css'].map(path=>({path,content:read(path),encoding:'utf8'})),
  };
}

export async function installExamples(core,room) {
  const existing=core.state().rooms.find(r=>r.id===room)?.vaultApps || [];
  const installed={};
  for (const [slug,sample] of Object.entries(examples)) {
    const found=existing.find(a=>a.title===sample.title);
    installed[slug]=found || (await core.action('vaultBundleImport',{room,bundle:exampleBundle(slug)})).app;
  }
  return installed;
}
