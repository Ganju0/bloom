// Installed apps and chat canvases opt in to individual commands. This runs
// inside their sandbox and never has access to a provider or the host.
export const appActionBridge = `<script>
(()=>{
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
