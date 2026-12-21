import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codexAgent } from "../dist/index.js";

test("Codex wire protocol, fail-closed approvals, streaming and interrupt", { skip: process.platform === "win32", timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "codex-test-"));
  const binary = join(dir, "fake.mjs");
  await writeFile(binary, `#!/usr/bin/env node
import {createInterface} from "node:readline";
import assert from "node:assert/strict";
const send = x => console.log(JSON.stringify(x));
const notify = (method,params) => send({method,params:{threadId:"id",...params}});
for await (const line of createInterface({input:process.stdin})) {
  const {method,id,params,result}=JSON.parse(line);
  const reply = result => send({id,result});
  if (method==="initialize") reply({});
  if (method==="account/read") reply({account:{type:"chatgpt"}});
  if (method==="thread/resume") {
    assert.equal(params.threadId,"id");
    assert.equal(params.sandbox,"workspace-write");
    assert.equal(params.config.mcp_servers.benhaus.http_headers["X-Benhaus-Chat"],"chat");
    assert.equal(process.env.BENHAUS_CHAT_AUTH,"Bearer test");
    reply({thread:{id:"id"},model:"astra"});
  }
  if (method==="model/list") reply({data:[{model:"astra",displayName:"Astra"}]});
  if (method==="turn/start") {
    reply({turn:{id:"turn"}});
    if (params.input[0].text==="wait") continue;
    assert.equal(params.effort,"high");
    assert.equal(params.approvalPolicy,"untrusted");
    assert.equal(params.input[1].url,"data:image/png;base64,YQ==");
    send({id:99,method:"item/commandExecution/requestApproval",params:{command:"test",threadId:"id",turnId:"turn"}});
  }
  if (id===99) {
    assert.equal(result.decision,"decline");
    notify("item/agentMessage/delta",{delta:"ok"});
    notify("item/completed",{item:{id:"answer",type:"agentMessage",text:"ok"}});
    notify("turn/completed",{turn:{id:"turn",status:"completed"}});
  }
  if(method==="turn/interrupt") {
    reply({});
    notify("turn/completed",{turn:{id:"turn",status:"interrupted"}});
  }
}`, {mode:0o700});
  const events=[];
  const session=codexAgent({ binary,benhaus:()=>({url:"http://localhost",token:"test"}) }).connect({
    cwd: dir,chatId:"chat",resume:"id",emit:e=>events.push(e),approve:async()=>false,
  });
  try {
    assert.equal((await session.ready).models[0].name,"Astra");
    await session.turn([{type:"text",text:"test"},{type:"image",mime:"image/png",data:"YQ=="}], undefined, {effort:"high",approvalPolicy:"untrusted"});
    assert.deepEqual(events.filter(e=>e.text).map(e=>e.type),["delta","message"]);
    const pending=session.turn([{type:"text",text:"wait"}]);
    await new Promise(resolve=>setTimeout(resolve,20));
    await session.interrupt();
    await pending;
  } finally {session.close();await rm(dir,{recursive:true,force:true});}
});
