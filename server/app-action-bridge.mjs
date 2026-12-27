// Installed apps and chat canvases opt in to individual commands. This runs
// inside their sandbox and never has access to a provider or the host.
export const appActionBridge = `<script>
(()=>{
  // This script runs before the app. Keep the port and the original DOM
  // getters private so later script cannot manufacture a user interaction.
  const {port1,port2}=new MessageChannel();
  const send=port1.postMessage.bind(port1);
  const enqueue=queueMicrotask.bind(window);
  const trim=Function.call.bind(String.prototype.trim);
  const getter=(proto,key)=>Function.call.bind(Object.getOwnPropertyDescriptor(proto,key).get);
  const phase=getter(Event.prototype,'eventPhase');
  const key=getter(KeyboardEvent.prototype,'key');
  const repeat=getter(KeyboardEvent.prototype,'repeat');
  const button=getter(MouseEvent.prototype,'button');
  parent.postMessage({type:'bloom:gesture'},'*',[port2]);

  // A tap can deliver both pointerup and click. Activating a button by
  // keyboard can deliver a click between keydown and keyup. Spend it once.
  let active,used=false,pointer=false;
  addEventListener('pointerdown',e=>{if(e.isTrusted){pointer=true;used=false}},true);
  // Firefox can deliver just mouse events on a hybrid device. Ignore the
  // compatibility mousedown after touch pointerup until its click arrives.
  addEventListener('mousedown',e=>{if(e.isTrusted&&!pointer)used=false},true);
  addEventListener('pointerup',e=>{if(e.isTrusted&&button(e)===0)active=e},true);
  addEventListener('click',e=>{if(e.isTrusted){pointer=false;active=e}},true);
  const activation=e=>e.isTrusted&&(key(e)==='Enter'||key(e)===' ');
  addEventListener('keydown',e=>{
    if(activation(e)&&!repeat(e)){used=false;active=e}
  },true);
  addEventListener('keyup',e=>{if(activation(e))active=e},true);
  window.bloom.interact=text=>{
    if(!active?.isTrusted||!phase(active)||used||typeof text!=='string'||text.length>240||!trim(text))return false;
    used=true;
    // expose() queues a microtask even when the button calls it after
    // interact(). Yield once to that publish without arming a delayed timer.
    enqueue(()=>enqueue(()=>send(trim(text))));
    return true;
  };

  const handlers=new Map();
  const announce=()=>parent.postMessage({type:'bloom:actions',actions:Array.from(handlers,([name,h])=>({name,description:h.description}))},'*');
  window.bloom.action=(name,description,run)=>{
    if(typeof name!=='string'||!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(name)||typeof description!=='string'||!description.trim()||description.length>160||typeof run!=='function')
      throw Error('Provide a short action name, description (up to 160 characters), and handler.');
    if(!handlers.has(name)&&handlers.size>=8)throw Error('Register up to eight actions.');
    handlers.set(name,{description,run});
    announce();
    return ()=>{if(handlers.get(name)?.run===run){handlers.delete(name);announce()}};
  };
  addEventListener('message',async e=>{
    if(e.source!==parent||e.data?.type!=='bloom:action'||e.ports.length!==1)return;
    const port=e.ports[0],entry=handlers.get(e.data.action);
    try{
      if(!entry)throw Error();
      const result=JSON.stringify((await entry.run(e.data.args))??null);
      if(new TextEncoder().encode(result).length>4096)throw Error();
      port.postMessage({ok:true,value:JSON.parse(result),selection:window.bloom.exposed});
    }catch{port.postMessage({ok:false})}finally{port.close()}
  });
})();
</script>`;
