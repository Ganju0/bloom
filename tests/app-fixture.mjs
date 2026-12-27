import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync,rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createCore } from '../server/core.mjs';
const call=(name,args={},id)=>({id,type:'function',function:{name,arguments:JSON.stringify(args)}});
const tools=(...tool_calls)=>({content:null,tool_calls});
const reply={content:'Finished'};
const results=body=>body.messages.filter(m=>m.role==='tool').map(m=>JSON.parse(m.content));

async function fixture(t,{sendAppCommand,changed}={}) {
  const directory=mkdtempSync(join(tmpdir(),'bloom-grant-'));
  const requests=[];
  let respond=()=>reply;
  const fetcher=async(url,options)=>{
    if(url.endsWith('/models')) return Response.json({data:[{id:'one'},{id:'two'},{id:'basic',supported_parameters:['temperature']}]});
    if(!url.endsWith('/chat/completions')) return new Response(null,{status:404});
    const body=JSON.parse(options.body);
    requests.push(body);
    const {finish_reason,...message}=await respond(body,options.signal);
    return Response.json({choices:[{message,finish_reason:finish_reason ?? (message.tool_calls?'tool_calls':'stop')}]});
  };
  const start=()=>createCore(join(directory,'test.db'),{directory,fetcher,sendAppCommand,changed});
  let core=start();
  const restart=async()=>{await core.close(); core=start();};
  t.after(async()=>{await core.close();rmSync(directory,{recursive:true,force:true});});
  const act=(...args)=>core.action(...args);
  const {connection}=await act('connect',{name:'Test',url:'https://notes.invalid/v1'});
  const profile={connection,model:'one',context:16384,reserve:128};
  const {id:chat,room}=core.state().chats[0];
  const other=core.state().rooms.find(r=>r.id!==room).id;
  const profileRoom=()=>core.state().rooms.find(r=>r.id===room);
  const note=(title,body,id=room)=>act('note',{title,body,room:id});
  const selected=await note('Map','Moon gate');
  const secret=await note('Never share','Hidden orchard');
  const foreign=await note('Out of scope','Foreign orchard',other);
  const expected=()=>profileRoom().noteGrants.map(g=>g.revision);
  const grant=(scope,notes=[selected.id],options={})=>act('notesAccess',{chat,room,scope,notes,expected:expected(),...options});
  const thread=(id=chat)=>core.thread(id);
  const prompt=(id=chat)=>({chat:id,leaf:thread(id).chat.leaf,contextId:thread(id).chat.contextId,profile,text:'Look up my map'});
  const send=async(overrides={})=>act('generate',{...prompt(),...overrides});
  const done=async()=>{
    for(let i=0;i<200 && core.state().jobs.some(j=>j.status==='running');i++) await sleep(5);
    const job=core.state().jobs.find(j=>j.chat===chat);
    assert.equal(job.status,'done',job.error||job.status);
    return job;
  };
  return {core:()=>core,directory,other,room,chat,act,grant,thread,profileRoom,note,selected,secret,foreign,expected,
    requests,profile,prompt,send,done,restart,script:fn=>{respond=fn;}};
}

export {call,tools,reply,results,fixture};
