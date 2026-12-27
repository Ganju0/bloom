// These are normal editable styles. The renderer gives them the same parts and
// limits as a theme written by a character or pasted from the clipboard.
const create = (material, name, accent, surface, popup, css) => ({
  id:name.toLowerCase().replaceAll(' ','-'), name, material, accent, surface, popup, css:css.trim(),
});

export const themeLibrary = [
  create('glass','Sea Glass','#75dfd9','#102e39','#102735', `
.taskbar { background: linear-gradient(100deg,#0a303ce8,#10222ddb); border-top:1px solid #7cfff478 }
.titlebar, .header { background:linear-gradient(95deg,#38caba24,transparent) }
.window, .dialogue { border-radius:20px; border-color:#b0fff854 }
.icon { color:#83e8dc }
.composer { border-radius:24px; border-color:#9afffa68 }`),
  create('glass','Rosewater','#ffadc9','#321d2c','#281726', `
.titlebar, .taskbar { background:linear-gradient(105deg,#451e34eb,#32192ce8); border-color:#fdc2ca82 }
.title, .speaker { font-family:Georgia,serif; font-style:italic }
.message { border-radius:24px 24px 24px 5px; border-color:#ffc4d438 }
.user { border-radius:24px 24px 5px 24px }
.composer, .active { border-radius:25px }`),
  create('glass','Aurora','#94efcf','#15243a','#191a31', `
.titlebar, .header, .taskbar { background:linear-gradient(115deg,#21443edd,#1a3149ea,#3e2a5ad9) }
.window, .dialogue { border-color:#88cbcc75; box-shadow:0 8px 36px #100a3259 }
.active { background:linear-gradient(110deg,#84f1c326,#b59bff29) }
.send { background:linear-gradient(120deg,#94efcf,#bebcff); color:#141732 }`),
  create('glass','Smoked Quartz','#dfdcfa','#292535','#211f2b', `
.window, .menu, .chat { border-radius:10px; border-color:#ffffff36; box-shadow:inset 0 1px 0 #ffffff24,0 12px 34px #0a071a66 }
.titlebar { background:linear-gradient(#ffffff14,transparent) }
.taskbar { background:#201e2de6; backdrop-filter:blur(36px) }
.icon { color:#e1dff6 }
.message { border-radius:8px }`),
  create('glass','Lantern Festival','#ffce87','#381e20','#2a181a', `
.taskbar { background:linear-gradient(90deg,#451621ee,#2b1716ed,#451621ee); border-top:3px double #eaa551 }
.titlebar, .header { border-bottom:1px solid #eaa55178; background:linear-gradient(90deg,#b9342b54,transparent) }
.title, .clock { color:#ffd796; font-family:Georgia,serif }
.window, .dialogue { border:3px double #d6975488; border-radius:10px }
.icon { color:#ffca80 }`),
  create('glass','Blue Hour','#9dc8ff','#14213b','#111a2c', `
.taskbar, .titlebar { background:linear-gradient(95deg,#102349ee,#1d3561bf); border-color:#b6d8ff6b }
.window { border-radius:14px; box-shadow:0 10px 36px #071d4280 }
.message { border-width:0; border-radius:16px }
.composer { border-color:#acccff69; background:#0c1a33dd }
.primary { border-radius:18px }`),
  create('glass','Stained Glass','#f3d998','#192340','#101d31', `
.titlebar, .header { background:linear-gradient(125deg,#242d56 22%,#b49755 22% 22.5%,#713c60 22.5% 43%,#b49755 43% 43.5%,#23515a 43.5% 77%,#b49755 77% 77.5%,#303759 77.5%);color:#fff4d1 }
.taskbar { background:linear-gradient(105deg,#17264cf0,#142f34ef);border-top:3px double #bf9d5d }
.window, .chat, .dialogue { border:3px double #e8c988; border-radius:26px 26px 6px 6px }
.title, .speaker, .prose { font-family:Georgia,serif }
.icon { color:#ebd797 }
.composer { border:1px solid #bb9e67; border-radius:4px }`),
  create('glass','Jellyfish','#99e4ff','#152439','#101e38', `
.titlebar, .header, .taskbar {background:radial-gradient(ellipse at 68% 130%,#613f7a99,transparent 60%),linear-gradient(125deg,#124f64b8,#10284ad9); color:#d9fbff }
.taskbar { border-top:1px solid #acfbff;box-shadow:0 0 18px #00f2ff3a }
.message, .window, .chat, .dialogue { border-radius:28px; border-color:#b8f8ff6b; box-shadow:inset 0 0 19px #85ecff19 }
.composer { border-radius:26px; border:1px solid #abd8ef88 }
.send { background:linear-gradient(#d3f7ff,#acb5ff); color:#17263b; border-radius:30px }`),
  create('glass','Honeycomb','#ffd095','#392a22','#281d18', `
.titlebar, .header, .taskbar { background:repeating-linear-gradient(120deg,#59391bb8 0 12px,#644120b8 12px 22px),#321d12cc;color:#fff3ca }
.taskbar {border-top:2px solid #fbba66}
.window, .dialogue, .chat {border-radius:6px 22px 6px 22px;border:1px solid #ffd79087}
.icon, .badge {color:#ffd89f}
.composer {background:#39200dcc;border:1px solid #ffc985;border-radius:14px 0 14px 0}
.title, .speaker {font-weight:700;letter-spacing:1px}`),
  create('matte','Graphite','#d0d4dc','#222429','#18191d', `
.window, .menu, .chat { border-radius:8px; border-color:#555960 }
.titlebar, .taskbar { background:#18191d; border-color:#4a4c50 }
.field, .button, .composer { border-radius:5px }
.active { border-bottom:2px solid #c2c7cc }`),
  create('matte','Night Train','#ffc88e','#262630','#1c1d27', `
.taskbar { background:#171922; border-top:3px double #c98e60 }
.titlebar { background:linear-gradient(105deg,#412c28,#23232f); border-bottom:1px solid #e9ae72 }
.title, .clock { font-family:monospace; color:#ffc88e; letter-spacing:1px }
.window, .chat, .menu { border-radius:4px }
.prose { font-family:Georgia,serif }`),
  create('matte','Orchard','#c7df84','#1a2b23','#15231b', `
.titlebar, .header { background:#253b29; border-bottom:1px solid #5c7243 }
.taskbar { background:#11211b; border-top:1px solid #6b7942 }
.message { border-left:3px solid #8aaa57; border-radius:3px 16px 16px 3px }
.user { border-left:0; border-right:3px solid #d0a66a; border-radius:16px 3px 3px 16px }
.icon { color:#cfe1a5 }`),
  create('matte','Noir','#f6efdf','#171717','#101010', `
.taskbar, .titlebar { background:#080808; border-color:#767676 }
.title, .heading { font-family:Georgia,serif; font-weight:700; font-style:italic }
.window, .chat, .menu, .message, .composer { border-radius:0 }
.prose { font-family:Georgia,serif }
.user { border-top:1px solid #aaa69f }
.active { background:#f6efdf; color:#101010 }`),
  create('matte','Blueprint','#b6deff','#102e51','#0d2340', `
.taskbar, .titlebar { background-color:#112d50; background-image:linear-gradient(#ace0ff18 1px,transparent 1px),linear-gradient(90deg,#ace0ff18 1px,transparent 1px); background-size:12px 12px }
.title, .clock { font-family:monospace; letter-spacing:1px }
.window, .dialogue, .chat { border:1px solid #94cbff; border-radius:3px }
.composer { border-radius:4px; border-color:#94cbff }`),
  create('matte','Velvet','#dec3ff','#2c1e37','#1d1626', `
.taskbar { background:#24152d; border-top:1px solid #ac82cb }
.window, .dialogue { border-radius:20px; border:1px solid #886190 }
.titlebar { background:#382746 }
.title, .speaker, .prose { font-family:Georgia,serif }
.active { background:#58396e; color:#f9edff }`),
  create('matte','Race Day','#fff287','#1e2325','#141a1c', `
.titlebar, .header {background:linear-gradient(116deg,#f4dc55 36%,#111918 36% 38%,#f4dc55 38% 40%,#111918 40% 42%,#f4dc55 42%);color:#13191c}
.title, .speaker {font-weight:800;font-style:italic}
.taskbar {border-top:3px solid #edd34a;background:#111617}
.window, .chat, .menu, .message, .button, .field, .composer {border-radius:2px}
.composer {border-left:4px solid #fbe570}
.user {background:#373623}
.active {border-bottom:2px solid #edd34a}`),
  create('matte','Espresso','#f3cea5','#30201c','#241918', `
.window, .chat, .dialogue {border:1px solid #a37e5a;border-radius:18px;box-shadow:0 10px 28px #19151488}
.titlebar, .header {background:#4c3028; color:#fff4de;border-bottom:1px solid #b6875f}
.title, .speaker, .prose {font-family:Georgia,serif}
.taskbar {background:#251817;border-top:4px double #cc976c}
.icon { color:#ffdbb5 }
.composer {border:1px solid #b18e70;border-radius:26px;background:#211713}
.button {border-radius:20px}`),
  create('matte','Darkroom Red','#ffac98','#202021','#141414', `
.taskbar {background:#171717; border-top:2px solid #bd3832}
.titlebar, .header {background:#991d1d;color:#fff}
.title, .clock {font-family:monospace;letter-spacing:1px}
.window, .chat, .dialogue {border-radius:3px; border:1px solid #d75346;box-shadow:5px 5px 0 #240e1088}
.composer, .button, .field, .message {border-radius:1px}
.composer {border-bottom:2px solid #d1463e}
.primary {background:#962d28;color:#fff5f1}`),
  create('paper','Spellbook','#803d20','#fbf1d8','#fff7e1', `
.window, .dialogue, .chat { border:4px double #875728; border-radius:3px 14px 3px 14px; box-shadow:0 6px 20px #26170750 }
.titlebar, .header { background:linear-gradient(100deg,#ebd5a9,#fff3d8,#e4cba0); border-bottom:3px double #936031 }
.taskbar { background:#ead5ac; border-top:4px double #835029 }
.title, .speaker, .heading { color:#793919; font-family:Georgia,serif; font-style:italic }
.composer { border:1px solid #865322; border-radius:3px }
.prose { font-family:Georgia,serif }`),
  create('paper','Morning Post','#78292b','#fffdf6','#f6f4eb', `
.window, .chat, .menu, .composer, .button { border-radius:0 }
.titlebar, .taskbar { background:#faf9f2 }
.titlebar { border-bottom:3px double #292622 }
.taskbar { border-top:3px double #292622 }
.title, .heading { text-transform:uppercase; letter-spacing:1px; font-weight:700; font-family:Georgia,serif }
.message { border-radius:0; border-bottom:1px solid #999686 }`),
  create('paper','Field Journal','#276344','#f6f5e7','#faf9ed', `
.titlebar, .header { background:#e4ead5; border-bottom:1px solid #627656 }
.taskbar { background:#dfe8d4; border-top:2px solid #526c47 }
.window, .chat { border-radius:5px; border:1px solid #576c47 }
.message { border-left:3px solid #759363; border-radius:0 }
.clock, .tab { font-family:monospace }`),
  create('paper','Porcelain','#214f90','#fafcff','#edf5ff', `
.window, .menu, .chat { border:1px solid #7098bf; border-radius:16px }
.header, .titlebar { background:linear-gradient(#f9fcff,#daebfc); border-bottom:1px solid #719ac1 }
.taskbar { background:#e6f2ff; border-top:3px double #4677a7 }
.title, .icon { color:#214f90 }
.composer { border-color:#6d94c7; border-radius:18px }`),
  create('paper','Petal','#923663','#fff5f6','#fffafb', `
.titlebar, .header { background:linear-gradient(90deg,#f2d3dc,#fff4f9) }
.taskbar { background:#fbe7ee; border-top:1px solid #c794a9 }
.window, .chat, .dialogue, .message { border-radius:18px; border-color:#c794a9 }
.title, .prose { font-family:Georgia,serif }
.title { font-style:italic }
.composer, .send { border-radius:26px }`),
  create('paper','Workbench','#1f455e','#eef0ef','#f7f9f8', `
.window, .menu, .chat, .button, .composer, .field { border-radius:2px }
.titlebar, .taskbar { background:#dce1e1; box-shadow:inset 0 1px 0 #fff; border-color:#667b84 }
.window { border:1px solid #4c5e68; box-shadow:4px 4px 0 #20293166 }
.title, .prose, .heading { font-family:system-ui,sans-serif }
.clock { font-family:monospace }`),
  create('paper','Postcard','#243e74','#fff5e3','#fffaf2', `
.titlebar, .header, .taskbar {background:repeating-linear-gradient(125deg,#b24337 0 8px,#fff9ed 8px 16px,#284779 16px 24px,#fff9ed 24px 32px) top left / 100% 4px no-repeat,#fff8ec; color:#253d6f}
.title, .speaker {font-family:Georgia,serif;font-style:italic}
.window, .chat, .dialogue {border-radius:3px;border:1px solid #536482;box-shadow:4px 4px 0 #25395b77}
.user {border-right:3px solid #a1413c}
.composer {background:#fffdf6;border:1px dashed #3a4e73;border-radius:3px}
.icon {color:#ae392d}`),
  create('paper','Mint Ledger','#186048','#e6f8f0','#effbf5', `
.titlebar, .header, .taskbar {background:#174e40; color:#f2fff4; border-color:#15382f}
.window, .dialogue, .chat {border:1px solid #245e4b;border-radius:4px}
.window, .chat {background-image:linear-gradient(#2e735311 1px,transparent 1px),linear-gradient(90deg,#2e735311 1px,transparent 1px); background-size:18px 18px}
.title, .clock, .tab, .heading {font-family:monospace}
.composer, .field, .button {border-radius:3px}
.composer {background:#fbfffc;border:1px solid #377763}`),
  create('paper','Pop Art','#402393','#fffdef','#fffcf5', `
.titlebar, .header {background:radial-gradient(#1c191822 1px,transparent 1.3px) 0 0 / 7px 7px,#ffdc56;color:#231a19; border-bottom:2px solid #1f1a18}
.title, .speaker, .heading {font-family:system-ui,sans-serif;font-style:italic;font-weight:800}
.window, .chat, .dialogue, .menu {border:3px solid #201b18;border-radius:14px;box-shadow:6px 6px 0 #1c1b1a}
.taskbar {background:#ff95be;color:#211924; border-top:3px solid #201b18}
.composer {border:2px solid #201b18;border-radius:18px;background:#fff}
.user {background:#b4edff;border-radius:18px 18px 2px 18px}
.send {background:#ffda4b;border:2px solid #242021;color:#181510}`),
  create('terminal','Amber CRT','#ffc266','#1a1006','#140e05', `
.taskbar, .titlebar { background:repeating-linear-gradient(#1f1506,#1f1506 2px,#2e1b09 3px); border-color:#c98d41 }
.title, .clock, .prose { color:#ffcc7f; text-shadow:0 0 6px #ff920a52 }
.field, .composer { border-color:#b57b30 }`),
  create('terminal','Sonar','#69ffcd','#031b18','#021612', `
.taskbar { background:repeating-radial-gradient(circle at 80% 100%,#0b3529 0 1px,#041b16 2px 14px); border-top:1px solid #75ebc5 }
.window, .dialogue { border-color:#45cb9d; box-shadow:inset 0 0 16px #14ed9c14 }
.title, .header { letter-spacing:1px }
.active { border-bottom:2px solid #69ffcd }`),
  create('terminal','Ice Station','#99e6ff','#061b2b','#081423', `
.titlebar, .header { background:#12364a; border-bottom:1px solid #5191af }
.taskbar { background:#041422; border-top:2px solid #6db5ce }
.window, .chat, .dialogue { border:1px solid #6db5ce }
.title, .clock { color:#bdeeff; letter-spacing:1px }
.prose { color:#d3f2fa }`),
  create('terminal','After Hours','#ff9bc9','#200f24','#180c1d', `
.taskbar, .titlebar { background:linear-gradient(110deg,#341333,#1f1339); border-color:#f98bd4 }
.window, .dialogue { border-color:#da79c3; box-shadow:3px 3px 0 #5d437b }
.active { background:#482454; color:#ffb0e8 }
.icon, .clock { color:#a6e1ff }`),
  create('terminal','Mainframe','#c5d1ff','#131943','#0a1135', `
.titlebar, .taskbar { background:#253976; border-color:#96a5e4 }
.window, .menu, .dialogue { border:3px double #b7c2ef; box-shadow:5px 5px 0 #101729aa }
.title { text-transform:uppercase; letter-spacing:1px }
.prose { color:#ecf0ff }
.field { border-bottom:2px solid #c5d1ff }`),
  create('terminal','Red Shift','#ff9f8d','#1c0a0c','#190a0a', `
.titlebar { background:linear-gradient(105deg,#4c1318,#200b10); border-bottom:1px solid #d86254 }
.taskbar { background:#160c0b; border-top:2px solid #dd5545 }
.clock, .title { color:#ffb599; font-weight:700 }
.active { background:#57212a; color:#ffd3ba }
.composer { border-left:3px solid #ff8a74 }`),
  create('terminal','Inverse LCD','#c7ff90','#14211a','#12211c', `
.taskbar, .titlebar, .header {background:#bcdd85;color:#162918;border-color:#233819}
.window, .chat, .dialogue {border:2px solid #bfda8c;box-shadow:4px 4px 0 #1d2819}
.prose {color:#e5ffbf}
.composer {border:2px solid #96b566;background:#0d150f}
.active {border-bottom:2px solid #e2ffb1}
.clock {font-weight:700}`),
  create('terminal','Deep Space','#8ceafc','#0d1524','#090f1e', `
.titlebar, .header {background:linear-gradient(110deg,#122342 55%,#396376 55% 56%,#12374b 56%); color:#bcf7ff}
.taskbar {background:#0c1828; border-top:1px solid #66d5e9;box-shadow:0 -2px 14px #41d6ff33}
.window, .chat, .dialogue {border:1px solid #78d6e8;box-shadow:inset 0 0 18px #73d6ec0f}
.composer {background:#0a1221;border-left:3px solid #ffa952}
.title, .speaker, .clock {letter-spacing:1px;text-transform:uppercase}
.clock, .send {color:#ffd69b;background:#102331}`),
  create('terminal','Monochrome','#f6f7f4','#131413','#080808', `
.window, .dialogue, .chat, .menu {border:3px double #eaebe9;box-shadow:6px 6px 0 #0a0a0a}
.titlebar, .header {background:#e5e5e3;color:#111}
.taskbar {background:#070707; color:#fff; border-top:3px double #fff}
.prose {color:#fff;text-shadow:none}
.button, .field {box-shadow:none}
.primary {background:#fff;color:#050505}
.composer {background:#050505;border:1px solid #eee}`),
];
