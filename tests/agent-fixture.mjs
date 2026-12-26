import { parseAgyUsage,parseCodexRateLimits } from '../server/usage.mjs';
// A scripted peer of the actual protocol adapters. Never invoke a signed-in CLI in CI.
export function agentFixture(root) {
  const calls=[], peers=[], library={extra:[],empty:false,agyFailure:false,codexFailure:false};
  let seq=0;
  function transport(provider,path,receive,disconnect) {
    const id=provider+'-'+ ++seq;
    let complete;
    const reply=value=>calls.push({method:'reply',value});
    const emit=(method,params)=>receive(method,params);
    function text(value) {
      if (provider==='codex') emit('item/agentMessage/delta',{itemId:'reply',delta:value});
      else emit('session/update',{update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:value}}});
    }
    function finish(stopped=false) {
      if (provider==='codex') emit('turn/completed',{turn:{id,status:stopped?'interrupted':'completed'}});
      else complete?.({stopReason:stopped?'cancelled':'end_turn'});
    }
    function ask(){
      if (provider==='codex') receive('item/commandExecution/requestApproval',{
        command:'npm run test:browser',reason:'Check the phone layout',cwd:'/project',
      },reply,23);
      else receive('session/request_permission',{toolCall:{title:'Run browser checks?',rawInput:'npm run test:browser'},
        options:[{kind:'allow_always',optionId:'all',name:'Always'},{kind:'allow_once',optionId:'ok',name:'Allow once'}]},reply,6);
    }
    peers.push({text,finish,ask,receive,disconnect});
    return {
      close(){complete?.({stopReason:'cancelled'});calls.push({method:'closed'});},
      notify(method,params) {
        calls.push({method,params});
        if (method==='session/cancel') finish(true);
      },
      async request(method,params) {
        calls.push({method,params});
        switch(method) {
          case 'initialize':return {protocolVersion:1,agentCapabilities:{sessionCapabilities:{resume:{}}}};
          case 'thread/list': {
            if (library.codexFailure) throw Error('Codex is offline.');
            if (library.empty) return {data:[]};
            const data=library.codexRows??[...library.extra,{id:'12ab3456-1234-5678-9abc-abcde1234567',cwd:path,name:'Review the keyboard layout'},
              {id:'busy',cwd:path,name:'Release notes',status:{type:'active'}}];
            const start=Number(params.cursor||0);
            const rows=data.filter(item=>!params.searchTerm || item.name?.includes(params.searchTerm));
            const end=start+params.limit;
            return {data:rows.slice(start,end),nextCursor:end<rows.length?String(end):undefined};
          }
          case 'thread/read':return {thread:{cwd:library.codexRows?.find(t=>t.id===params.threadId)?.cwd||path,status:{type:'notLoaded'}}};
          case 'thread/turns/list': {
            const start=Number(params.cursor||0);
            const number=i=>params.sortDirection==='desc'?48-start-i:start+i+1;
            return {data:Array.from({length:params.limit},(_,i)=>({items:[
              {type:'userMessage',content:[{type:'text',text:'Question '+number(i)}]},
              {type:'agentMessage',text:'Reply '+number(i)},
            ]})),nextCursor:start+params.limit<48?String(start+params.limit):null};
          }
          case 'thread/start':case 'thread/resume':
            return {cwd:params.cwd,thread:{id:params.threadId||id},model:'codex-test',reasoningEffort:'high'};
          case 'model/list':return {data:['codex-test','fast'].map(model=>({model,
            supportedReasoningEfforts:['low','high'].map(reasoningEffort=>({reasoningEffort}))}))};
          case 'account/rateLimits/read':return {rateLimits:{primary:{windowDurationMins:300,usedPercent:12},
            secondary:{windowDurationMins:10080,usedPercent:25}}};
          case 'turn/start':
            library.active = { text, finish };
            for (let i=0;i<4;i++) emit('item/completed',{item:{id:'tool'+i,type:'commandExecution',
              status:'completed',command:'Check view '+(i+1),aggregatedOutput:'Passed'}});
            text('The phone layout fits at 360 px. ');
            return {turn:{id}};
          case 'turn/interrupt':finish(true);return {};
          case 'session/list':
            if (library.agyFailure) throw Error('Sign in to Antigravity on the host.');
            if (library.empty) return {sessions:[]};
            return {sessions:[{sessionId:'past',title:'Canvas fixes',cwd:path}]};
          case 'session/new':case 'session/load':case 'session/resume':
            if (method==='session/load') text('I checked the canvas.');
            return {sessionId:params.sessionId||id,configOptions:[
              {id:'model',currentValue:'flash',options:[{value:'flash',name:'Flash'},{value:'pro',name:'Pro'}]}]};
          case 'session/set_config_option':return {};
          case 'session/prompt':
            text('Ready to check the canvas.');
            return new Promise(resolve=>{complete=resolve;});
          default:throw Error('Unexpected '+method);
        }
      },
    };
  }
  function readUsage(provider) {
    if (library.usageFailure) throw Error('Private CLI output');
    const now=Math.floor(Date.now()/1000);
    if (provider==='codex') return parseCodexRateLimits({rateLimits:{
      primary:{usedPercent:20,windowDurationMins:300,resetsAt:now+7200},
      secondary:{usedPercent:36,windowDurationMins:10080,resetsAt:now+169200},
    }});
    return parseAgyUsage({command:{data:{groups:[{name:'Gemini',buckets:[
      {window:'5h',remaining_fraction:0,reset_time:now+3600},
      {window:'weekly',remaining_fraction:.5,reset_time:now+108000},
    ]}]}}});
  }
  return {options:{root,transport,available:()=>true,readUsage,pollMs:300},calls,peers,library};
}
