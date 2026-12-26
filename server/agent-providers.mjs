import { execFile } from 'node:child_process';
import { agentExecutable, connectAgent } from './agent-rpc.mjs';
import { fetchAgyUsage, parseCodexRateLimits } from './usage.mjs';

const short = (value,n=16000) => {
  const str=typeof value==='string' ? value : JSON.stringify(value ?? '',null,2);
  return str.length<=n ? str : str.slice(0,n)+'\n[Preview truncated]';
};
const unknown = reply=>reply(null,{code:-32601,message:'Bloom does not support this request.'});
const options = [{id:'allow',label:'Allow once'},{id:'deny',label:'Decline'}];
const info = {name:'bloom',title:'Bloom',version:'1.0.0'};

function codexTool(item) {
  const error = item.status==='failed' || item.status==='declined' || Boolean(item.error);
  const tool = {kind:'tool',state:item.status,error};
  if (item.type==='commandExecution') return {...tool,name:'Command',summary:short(item.command,140),
    input:short(item.command),output:short(item.aggregatedOutput||'')};
  if (item.type==='fileChange') return {...tool,name:'File changes',
    summary:short(item.changes?.map(c=>c.path).join(', ')||'',160),
    output:short(item.changes?.map(c=>c.path+'\n'+c.diff).join('\n')||'')};
  if (item.type==='webSearch') return {...tool,name:'Search',input:short(item.query)};
  if (item.tool) return {...tool,name:short(item.tool,120),input:short(item.arguments||item.prompt||''),
    output:short(item.error||item.result||item.contentItems||'')};
}

function codexRequests(method,p,reply,ask) {
  if (method==='item/commandExecution/requestApproval' || method==='item/fileChange/requestApproval') {
    const command=method.includes('commandExecution');
    const target=command?p.command:p.grantRoot;
    const detail=[p.reason,target,p.cwd && 'Folder · '+p.cwd,p.networkApprovalContext && JSON.stringify(p.networkApprovalContext),
      p.additionalPermissions && JSON.stringify(p.additionalPermissions)].filter(Boolean).join('\n');
    const canAllow=(!command || p.command || p.networkApprovalContext) && detail.length<=16000 &&
      (!p.availableDecisions || p.availableDecisions.includes('accept'));
    const title=command?(p.command?'Run this command?':'Allow network access?'):'Allow file changes?';
    const choices=!command && p.grantRoot?[{id:'allow',label:'Allow for this session'},options[1]]:options;
    ask({title,detail:short(detail),options:canAllow?choices:choices.slice(1)},
      answer=>reply({decision:answer==='allow'?'accept':'decline'}));
  } else if (method==='item/permissions/requestApproval') {
    ask({title:'Grant access for this turn?',detail:short(p.permissions),options:JSON.stringify(p.permissions||{}).length>16000?options.slice(1):options},
      answer=>reply({permissions:answer==='allow'?p.permissions:{},scope:'turn'}));
  } else if (method==='item/tool/requestUserInput' && p.questions?.length && p.questions.every(q=>!q.isSecret)) {
    ask({title:'Codex needs your input',questions:p.questions.map(q=>({
      id:q.id,label:short(q.question,2000),choices:q.options?.map(o=>o.label)||[],
    }))},values=>reply({answers:Object.fromEntries(p.questions.map(q=>[q.id,{answers:values?.[q.id]?[values[q.id]]:[]}]))}));
  } else if (method==='mcpServer/elicitation/request') reply({action:'decline',content:null});
  else unknown(reply);
}

function codex(path,hooks,transport) {
  let thread='',turn='',cancelled=false,complete,ending;
  const rpc=transport('codex',path,(method,p,reply,id)=>{
    if (method==='account/rateLimits/updated') return hooks.usage?.(parseCodexRateLimits(p));
    if (!thread || (p.threadId && p.threadId!==thread)) {
      if (reply) unknown(reply);
      return;
    }
    if (reply) return codexRequests(method,p,reply,(question,answer)=>hooks.ask(id,question,answer));
    if (method==='serverRequest/resolved') return hooks.resolved(p.requestId);
    if (!complete) return;
    const turnId=p.turnId||p.turn?.id;
    if (turnId && turn && turn!==turnId) return;
    if (turnId) turn=turnId;
    if (method==='error' && p.willRetry) hooks.retrying?.();
    const item=p.item;
    if (method==='item/agentMessage/delta' || method==='item/plan/delta')
      hooks.output(p.itemId,{kind:'text',text:p.delta},true);
    if ((method==='item/started'||method==='item/completed') && item) {
      if (item.type==='agentMessage'||item.type==='plan') {
        if (item.text) hooks.output(item.id,{kind:'text',text:item.text});
      } else {
        const tool=codexTool(item);
        if (tool) hooks.output(item.id,tool);
      }
    }
    if (method==='turn/completed') {
      const status=p.turn?.status;
      complete({error:status==='failed' ? p.turn.error?.message||'Codex stopped unexpectedly.' : '',
        stopped:status==='interrupted'});
    }
  },hooks.disconnected);
  let catalog=[],initializing;
  function init() {
    // A usage read can coincide with opening the first session.
    return initializing??=rpc.request('initialize',{clientInfo:info,capabilities:{experimentalApi:false}})
      .then(()=>rpc.notify('initialized',{}));
  }
  async function listModels() {
    const models=await rpc.request('model/list',{},8000).catch(()=>null);
    catalog=(models?.data||[]).filter(m=>!m.hidden).map(m=>({id:m.model||m.id,label:m.displayName||m.model||m.id,
      efforts:(m.supportedReasoningEfforts||[]).map(e=>e.reasoningEffort)}));
    return {models:catalog};
  }
  const policy = {cwd:path,sandbox:'workspace-write',approvalPolicy:'on-request',approvalsReviewer:'user'};
  async function interrupt(){
    if (turn) await rpc.request('turn/interrupt',{threadId:thread,turnId:turn},5000);
  }
  return {
    close(){ complete?.({stopped:true}); rpc.close(); },
    async prepare(){await init();return listModels();},
    async list(cursor,query='',projects=false) {
      await init();
      const exact=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(query);
      const filter=exact ? {includedThreadIds:[query.toLowerCase()]} : query ? {searchTerm:query} : {};
      const res=await rpc.request('thread/list',{...(!projects?{cwd:path}:{}),modelProviders:[],sortKey:'updated_at',limit:40,...filter,...(cursor?{cursor}:{})});
      // Older servers can ignore newer filters. Never offer a different ID as an exact match.
      const records=res.data.filter(t=>!t.ephemeral && (projects || t.cwd===path) && (!exact || t.id===query.toLowerCase()));
      return {items:records.map(t=>({id:t.id,cwd:t.cwd,
        title:t.name?.trim()||t.preview?.trim()||'Untitled Codex session',
        updated:t.updatedAt*1000,active:t.status?.type==='active'})),cursor:exact?null:res.nextCursor};
    },
    async preview(nativeId,cursor) {
      await init();
      const page=await rpc.request('thread/turns/list',{
        threadId:nativeId,limit:12,itemsView:'full',sortDirection:'desc',...(cursor?{cursor}:{}),
      });
      const turns=[];
      for (const turn of page.data.slice().reverse()) {
        for (const item of turn.items||[]) {
          const user=item.type==='userMessage';
          if (!user && item.type!=='agentMessage') continue;
          const text=user?item.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'):item.text;
          if (text) turns.push({role:user?'user':'assistant',ts:null,parts:[{kind:'text',text}]});
        }
      }
      return {turns,busy:page.data.some(t=>t.status==='inProgress'),cursor:page.nextCursor};
    },
    async open(nativeId,importing,original=path) {
      await init();
      if (importing) {
        const {thread:t}=await rpc.request('thread/read',{threadId:nativeId,includeTurns:false});
        if (t.cwd!==original && t.cwd!==path) throw Error('Choose the original project before opening this thread.');
        const busy='This thread is busy. Finish the current turn before opening it in Bloom.';
        if (t.status?.type==='active') throw Error(busy);
        let cursor;
        do {
          const page=await rpc.request('thread/turns/list',{
            threadId:nativeId,limit:12,itemsView:'full',sortDirection:'asc',...(cursor?{cursor}:{}),
          });
          for (const turn of page.data) {
            if (turn.status==='inProgress') throw Error(busy);
            for (const item of turn.items||[]) {
              if (item.type==='userMessage') hooks.history('user',{
                kind:'text',text:item.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'),
              });
              else if (item.type==='agentMessage' && item.text) hooks.history('assistant',{kind:'text',text:item.text});
              else {
                const tool=codexTool(item);
                if (tool) hooks.history('assistant',tool);
              }
            }
          }
          if (cursor && page.nextCursor===cursor) throw Error('Codex returned a repeated history page.');
          cursor=page.nextCursor;
        } while (cursor);
      }
      const res=nativeId ? await rpc.request('thread/resume',{...policy,threadId:nativeId,excludeTurns:true}) :
        await rpc.request('thread/start',policy);
      thread=res.thread.id;
      if (nativeId && nativeId!==thread) throw Error('Codex returned a different thread.');
      if ((res.cwd || original!==path) && res.cwd!==path) throw Error('Codex opened a different working folder.');
      if (!catalog.length) await listModels();
      return {id:thread,models:catalog,model:res.model,effort:res.reasoningEffort};
    },
    async send(text,model,effort) {
      cancelled=false;
      turn='';
      ending=new Promise(resolve=>{complete=resolve;});
      try {
        const res=await rpc.request('turn/start',{threadId:thread,input:[{type:'text',text,text_elements:[]}],
          ...(model?{model}:{}),...(effort?{effort}:{})});
        turn=res.turn.id;
        if (cancelled) await interrupt();
        return await ending;
      } finally {complete=null;}
    },
    async stop(){cancelled=true;await interrupt();},
    async usage(){await init();return parseCodexRateLimits(await rpc.request('account/rateLimits/read',{},8000));},
  };
}

function acpOptions(config,category) {
  const entry=config?.find(c=>c.category===category||c.id===category);
  const values=(entry?.options||[]).flatMap(o=>o.options||[o]);
  return {id:entry?.id,current:entry?.currentValue,values:values.map(o=>({id:o.value,label:o.name||o.value}))};
}
function antigravity(path,hooks,transport) {
  let session='',loading=false,history=false,config,models,efforts,seq=0,chunk='',lastTool='';
  const tools=new Map();
  const rpc=transport('agy',path,(method,p,reply,id)=>{
    if (session && p.sessionId && p.sessionId!==session) {if (reply) unknown(reply);return;}
    if (reply) {
      if (method!=='session/request_permission') return unknown(reply);
      const detail=short(p.toolCall?.rawInput||p.toolCall?.content||'');
      const choices=(p.options||[]).filter(o=>(o.kind==='allow_once' && detail.length<=16000)||o.kind==='reject_once');
      const choicesUI=choices.map(o=>({id:o.optionId,label:o.name,deny:o.kind==='reject_once'}));
      if (!choicesUI.some(o=>o.deny)) choicesUI.push({id:'cancel',label:'Decline',deny:true});
      hooks.ask(id,{title:short(p.toolCall?.title||'Allow this action?',240),
        detail,options:choicesUI},
        answer=>reply({outcome:choices.some(o=>o.optionId===answer)?{outcome:'selected',optionId:answer}:{outcome:'cancelled'}}));
      return;
    }
    if (method!=='session/update' || (loading && !history)) return;
    const u=p.update||{};
    const type=u.sessionUpdate;
    if (type==='agent_message_chunk'||type==='user_message_chunk') {
      if (u.content?.type!=='text') return;
      const role=type==='user_message_chunk'?'user':'assistant';
      if (loading) return hooks.history(role,{kind:'text',text:u.content.text});
      if (role==='assistant') {
        if (!chunk) chunk='text-'+ ++seq;
        hooks.output(chunk,{kind:'text',text:u.content.text},true);
      }
    } else if (type==='tool_call'||type==='tool_call_update') {
      chunk='';
      const key=u.toolCallId;
      const part=tools.get(key)||{kind:'tool',name:'Tool'};
      if (u.title) part.name=short(u.title,160);
      if (u.rawInput!=null) part.input=short(u.rawInput);
      if (u.content?.length) part.output=short(u.content.map(c=>c.type==='diff' ?
        c.path+'\n'+(c.oldText||'')+'\n→\n'+c.newText : c.content?.text||'').join('\n'));
      else if (u.rawOutput!=null) part.output=short(u.rawOutput);
      part.state=u.status||part.state;
      part.error=part.state==='failed';
      tools.set(key,part);
      if (loading) {
        if (type==='tool_call'||lastTool!==key) hooks.history('assistant',part);
        lastTool=key;
      } else hooks.output('tool-'+key,part);
    } else if (type==='usage_update') {
      hooks.tokens?.(u.used,u.size);
    }
  },hooks.disconnected);
  let support;
  async function init() {
    if (support) return support;
    const res=await rpc.request('initialize',{protocolVersion:1,clientInfo:info,clientCapabilities:{}});
    if (res.protocolVersion!==1) throw Error('This version of Antigravity requires a different ACP version.');
    support=res.agentCapabilities||{};
    return support;
  }
  return {
    close:rpc.close,
    async prepare(){await init();return {models:[]};},
    async list(cursor,_query,projects=false) {
      await init();
      const data=await rpc.request('session/list',{...(!projects?{cwd:path}:{}),...(cursor?{cursor}:{})});
      return {items:data.sessions.filter(s=>projects || s.cwd===path).map(s=>({
        id:s.sessionId,cwd:s.cwd,title:s.title?.trim()||s.preview?.trim()||'Untitled Antigravity session',
        updated:Date.parse(s.updatedAt),
      })),cursor:data.nextCursor};
    },
    async open(nativeId,importing) {
      const support=await init();
      const method=!nativeId?'session/new':!importing && support.sessionCapabilities?.resume?'session/resume':'session/load';
      const params={cwd:path,mcpServers:[],...(nativeId?{sessionId:nativeId}:{})};
      loading=true;
      history=importing;
      const result=await rpc.request(method,params);
      session=nativeId || result.sessionId;
      loading=false;
      if (!session) throw Error('Antigravity did not return a session.');
      config=result.configOptions||[];
      models=acpOptions(config,'model');
      efforts=acpOptions(config,'thought_level');
      if (!models.values.length && result.models) {
        models.values=result.models.availableModels.map(m=>({id:m.modelId,label:m.name}));
        models.current=result.models.currentModelId;
      }
      return {id:session,models:models.values,model:models.current,efforts:efforts.values,effort:efforts.current};
    },
    async send(text,model,effort) {
      tools.clear();chunk='';
      for (const [choice,value] of [[models,model],[efforts,effort]]) {
        if (!value || choice.current===value) continue;
        if (choice.id) await rpc.request('session/set_config_option',{sessionId:session,configId:choice.id,value});
        else await rpc.request('session/set_model',{sessionId:session,modelId:value});
        choice.current=value;
      }
      const res=await rpc.request('session/prompt',{sessionId:session,prompt:[{type:'text',text}]},0);
      return {stopped:res.stopReason==='cancelled',error:res.stopReason==='refusal'?'Antigravity declined the prompt.':''};
    },
    async stop(){rpc.notify('session/cancel',{sessionId:session});},
    usage:readAntigravityUsage,
  };
}

export function readAntigravityUsage() {
  return fetchAgyUsage((_,args,opts,cb)=>execFile(agentExecutable('agy'),args,opts,cb));
}

export function createAgentClient(provider,path,hooks,transport=connectAgent) {
  return (provider==='codex'?codex:antigravity)(path,hooks,transport);
}
