import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const blossom = readFileSync(new URL('./sakura.html',import.meta.url),'utf8');
const oldPortrait = '0ab709ac2ef6408dd99d28167a80850f6bb2be6c61dd5941726ad779cfab0cfb';
const oldSky = '8bc0e1a1fa1b2e93c4a2e15a1f92a32168cddc26147b6db3b3591e025d842547';
const originalBlossom = 'b05a565062d1eefde3993d0a3b3ea054bc6f85d6e1f7c853bd075a915e5af2cb';
const digest = data => createHash('sha256').update(data).digest('hex');

export function starterProfiles() {
  const profiles = JSON.parse(readFileSync(new URL('./starters.json',import.meta.url),'utf8'));
  profiles.find(p=>p.source==='sakura').live = blossom;
  return profiles;
}

// Sign-in can use only these bundled assets. Never consult installed rooms,
// user imports, or the database when serving a signed-out request.
let blossomIcon;
export function sakuraArtwork(path) {
  if (path === '/sakura.html') return blossom;
  if (path === '/sakura.jpg') {
    blossomIcon ??= Buffer.from(starterProfiles().find(p => p.source === 'sakura').portrait, 'base64');
    return blossomIcon;
  }
}

// Only the exact original wallpaper gets the faster renderer. Keep the user's
// app, stored bytes, revisions, undo history and even one-character edits intact.
export function wallpaperSource(scene) {
  return scene && Buffer.byteLength(scene) === 10640 && digest(scene) === originalBlossom ? blossom : scene;
}

// A starter is identified by its import source, never by a character's name.
// Compare the two assets separately so an edited portrait is kept.
export function refreshSakura({one,run,transaction}, starter) {
  if (starter?.live !== blossom) return;
  const previous=one("SELECT room, live FROM openbloom WHERE source='sakura'");
  if (!previous || previous.live === blossom) return;
  const portrait=one('SELECT image FROM rooms WHERE id=?',previous.room)?.image;
  const originalIcon=portrait && digest(portrait)===oldPortrait;
  // The sample ferry originally used the landscape as its entire background.
  const ferry=previous.live===null && originalIcon && starter.style?.configured===false;
  if (!ferry && (!previous.live || digest(previous.live)!==oldSky)) return;
  transaction(()=>{
    run("UPDATE openbloom SET live=?,style=json_set(style,'$.live',json('true')) WHERE room=?",blossom,previous.room);
    if(originalIcon) run('UPDATE rooms SET image=? WHERE id=?',Buffer.from(starter.portrait,'base64'),previous.room);
  });
}
