// Local-only browser integration. The virtual authenticator and database are discarded.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp,readFile,rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { sql } from "drizzle-orm";
import { integer,sqliteTable,text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { createProtectedPayloadWriter,protectedColumns } from "@tsuifuda/drizzle";
import { createUnprotectionHandler } from "@tsuifuda/drizzle/unprotect";
import { combineThresholdPublicShares,createThresholdShare,makeThresholdContribution } from "@tsuifuda/sdk/threshold";

const chrome=process.env.CHROME_BIN||(process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":"google-chrome");
const profile=await mkdtemp(join(tmpdir(),"tsuifuda-unprotect-chrome-"));
const raw=new DatabaseSync(":memory:");
raw.exec("CREATE TABLE contacts (id INTEGER PRIMARY KEY, email TEXT, protected_record_id TEXT NOT NULL, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT)");
const contacts=sqliteTable("contacts",{id:integer().primaryKey(),email:text(),...protectedColumns({nullable:false}),
  tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")});
const db=drizzle(async (query,params,method)=>{
  const stmt=raw.prepare(query);
  if(method==="run"){stmt.run(...params);return {rows:[]};}
  return {rows:stmt.all(...params).map(row=>Object.values(row))};
});
const backend=createThresholdShare(), authenticatorKey=await crypto.subtle.generateKey({name:"HMAC",hash:"SHA-256",length:256},false,["sign","verify"]);
let origin, handler, encrypted, browser, socket, created=false, before, releaseGate;
const gated=new Set();
const bindings=new Map();
const jsCode=`
import { createThresholdBrowserClient,createThresholdBrowserStore } from "@tsuifuda/sdk/browser";
import { registerUnprotectWidget } from "@tsuifuda/drizzle/unprotect/widget";
// Test-only access to the closed shadow tree.
window.addEventListener("unhandledrejection",event=>document.body.dataset.error=String(event.reason));
const saved=Element.prototype.attachShadow;
Element.prototype.attachShadow=function(opts){ const root=saved.call(this,opts); if(this.localName==="tsuifuda-unprotect") window.fixtureRoot=root; return root; };
registerUnprotectWidget();
Element.prototype.attachShadow=saved;
const devices=createThresholdBrowserStore(), client=createThresholdBrowserClient({devices});
const binding={vaultId:"fixture-vault",deviceId:"fixture-device",label:"Disposable test"};
let pending;
async function finish(enrollment){
  const response=await fetch("/fixture/enroll",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(enrollment)});
  if(!response.ok)throw Error("enrollment");
  await document.querySelector("tsuifuda-unprotect").configure({
    endpoint:"/admin/tsuifuda-unprotect",language:"en",prepareUnlock:()=>client.prepareUnlock(binding),
  });
  document.body.dataset.enrolled="yes";
}
document.querySelector("#enroll").onclick=async()=>{
  pending=await devices.beginInitialEnrollment(binding,navigator.credentials);
  if(pending.state==="ready") await finish(pending.enrollment);
  else document.querySelector("#finish").hidden=false;
};
document.querySelector("#finish").onclick=async()=>finish(await pending.finish());
`;
const [bundle]=(await build({stdin:{contents:jsCode,resolveDir:process.cwd()},platform:"browser",bundle:true,write:false})).outputFiles;
const server=createServer(async (req,res)=>{
  try {
    const headers=req.headers;
    const path=req.url;
    if (path==="/") {
      res.writeHead(200,{"content-type":"text/html"}).end('<!doctype html><button id="enroll">Enroll</button><button id="finish" hidden>Finish</button><tsuifuda-unprotect></tsuifuda-unprotect><script src="/app.js"></script>');return;
    }
    if(path==="/app.js"){res.writeHead(200,{"content-type":"application/javascript"}).end(bundle.text);return;}
    if(headers.origin!==origin||req.method!=="POST"){res.writeHead(403).end();return;}
    const request=new Request(new URL(path,origin),{headers,method:req.method,body:Readable.toWeb(req),duplex:"half"});
    const reply=(data)=>res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(data));
    if(path==="/fixture/enroll"&&!created){
      created=true;
      const enrollment=await request.json();
      const publicKey=combineThresholdPublicShares(enrollment.publicShare,backend.publicShare);
      encrypted=createProtectedPayloadWriter({fields:["email"],registry:{configuration:async()=>({vaultId:"fixture-vault",publicKey}),
        register:async x=>{bindings.set(x.recordId,x.enc);return true;}}});
      const source=[null,"","fixture@example.invalid","second@example.invalid","third@example.invalid","fourth@example.invalid"];
      for(const [i,email] of source.entries()){
        const id="record-"+i;
        raw.prepare("INSERT INTO contacts (id,protected_record_id,protected_details) VALUES (?,?,?)")
          .run(i+1,id,JSON.stringify(await encrypted(id,{email})));
      }
      before=raw.prepare("SELECT protected_details FROM contacts ORDER BY id").all();
      handler=createUnprotectionHandler({db,schema:{contacts},table:"contacts",fields:["email"],
        protection:{contacts:{ email:{type:"text",nullable:true} }},origin,publicKey,campaign:"fixture",
        authKey:authenticatorKey, authorize:()=>({subject:"fixture-admin",deviceId:enrollment.deviceId}),
        authorizeComparison:()=>true, authorizeRow:()=>true, scope:()=>sql`1 = 1` });
      reply({ok:true});return;
    }
    if(path==="/api/threshold/session"&&created){reply({subject:"fixture-admin",canApprove:false});return;}
    if(path==="/api/threshold/contribute"&&created){
      const input=await request.json();
      if(bindings.get(input.recordId)!==input.enc){res.writeHead(403).end();return;}
      reply({contribution:makeThresholdContribution(backend.secret,input.enc)});return;
    }
    if(path==="/admin/tsuifuda-unprotect"&&handler){
      const {action}=await request.clone().json();
      if (gated.has(action)) {
        gated.delete(action);
        await new Promise(resolve=>releaseGate=resolve);
      } else if (action==="write" || action==="compare") {
        if (!gated.has("seen-"+action)) {
          gated.add("seen-"+action);
          gated.add(action);
        }
      }
      const output=await handler(request);
      res.writeHead(output.status,Object.fromEntries(output.headers)).end(Buffer.from(await output.arrayBuffer()));
      return;
    }
    res.writeHead(404).end();
  } catch(err){console.error(err.message);res.writeHead(500).end();}
});
try {
  server.listen(0,"127.0.0.1");await once(server,"listening");origin="http://localhost:"+server.address().port;
  browser=spawn(chrome,["--headless","--no-first-run","--disable-background-networking","--remote-debugging-port=0",
    "--user-data-dir="+profile,"about:blank"],{stdio:"ignore"});
  let failure;
  browser.on("error",err=>{failure=err;});
  async function until(fn,label){
    const deadline=Date.now()+14000;
    while(Date.now()<deadline){if(failure)throw failure;const result=await fn();if(result)return result;await delay(45);}
    throw Error("Timed out: "+label);
  }
  const port=await until(async()=>(await readFile(join(profile,"DevToolsActivePort"),"utf8").catch(()=>"")).split("\n")[0],"Chrome startup");
  const pages=await (await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  socket=new WebSocket(pages.find(page=>page.type==="page").webSocketDebuggerUrl);
  await once(socket,"open");
  const pending=new Map();let seq=0;
  socket.addEventListener("message",e=>{
    const data=JSON.parse(e.data), call=pending.get(data.id);
    if(!call)return;
    clearTimeout(call.timer);pending.delete(data.id);
    if(data.error)call.reject(Error(data.error.message));else call.resolve(data.result);
  });
  function cdp(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method));},7500);
      pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
    });
  }
  const js=async(expression)=>{
    const reply=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
    return reply.result.value;
  };
  await cdp("WebAuthn.enable");
  const {authenticatorId}=await cdp("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",ctap2Version:"ctap2_1",
    hasResidentKey:true,hasUserVerification:true,hasPrf:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await cdp("Emulation.setDeviceMetricsOverride",{width:375,height:812,deviceScaleFactor:2,mobile:false});
  await cdp("Page.navigate",{url:origin});
  await until(()=>js("!!window.fixtureRoot"),"widget registration");
  await js("document.querySelector('#enroll').click()");
  const enrolled=await until(()=>js("document.body?.dataset.error ? 'error:'+document.body.dataset.error : document.body?.dataset.enrolled || (!document.querySelector('#finish')?.hidden && 'finish')"),"passkey enrollment");
  if (enrolled.startsWith("error:")) throw Error(enrolled);
  if(enrolled==="finish"){
    await js("document.querySelector('#finish').click()");
    await until(()=>js("document.body?.dataset.enrolled"),"passkey finish");
  }
  assert.equal(await js("fixtureRoot.querySelector('button').disabled"),true);
  await js("fixtureRoot.querySelector('input').click()");
  assert.equal(await js("fixtureRoot.querySelector('button').disabled"),false);
  const signCount=async()=>(await cdp("WebAuthn.getCredentials",{authenticatorId})).credentials[0].signCount;
  const previous=await signCount();
  await js("fixtureRoot.querySelector('button').click()");
  const progressState=()=>js("(() => { const p=fixtureRoot.querySelector('progress'); return [p.value,p.max,p.parentElement.hidden]; })()");
  await until(async()=>releaseGate&&(await progressState()).join()==="1,6,false","first write progress");
  releaseGate(); releaseGate=undefined;
  try { await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.startsWith('Write-back verified')"),"verified restoration"); }
  catch(error){throw Error(error.message+": "+await js("fixtureRoot.querySelector('[role=status]').textContent"));}
  assert.equal(await signCount(),previous+1);
  assert.deepEqual(raw.prepare("SELECT email FROM contacts ORDER BY id").all().map(x=>x.email),
    [null,"","fixture@example.invalid","second@example.invalid","third@example.invalid","fourth@example.invalid"]);
  assert.deepEqual(raw.prepare("SELECT protected_details FROM contacts ORDER BY id").all(),before);
  const recheckButton="Array.from(fixtureRoot.querySelectorAll('button')).find(button=>button.textContent==='Recheck all records')";
  await until(()=>js("fixtureRoot.querySelector('button').hidden && !("+recheckButton+").disabled"),"no writes remaining");
  assert.match(await js("fixtureRoot.textContent"),/0 pending \/ 6 written back \/ 0 need review/);
  assert.equal(await signCount(),previous+1);
  assert.deepEqual(await progressState(),[6,6,false]);
  const refresh="fixtureRoot.querySelector('[aria-label=\"Check again\"]')";
  const dimensions=()=>js(`(() => {
    const card=fixtureRoot.querySelector('section').getBoundingClientRect();
    const btn=(${refresh}).getBoundingClientRect();
    return [card.height,btn.x,btn.y,btn.width,btn.height];
  })()`);
  const stableRefresh=async(summary)=>{
    const beforeRefresh=await dimensions();
    const status=()=>js("fixtureRoot.querySelector('[role=status]').textContent");
    const beforeStatus=await status();
    gated.add("preview");
    await js(`(${refresh}).click()`);
    await until(async()=>releaseGate && await js(`(${refresh}).getAttribute('aria-busy')==='true'`),"pending refresh");
    assert.deepEqual(await dimensions(),beforeRefresh);
    assert.match(await js("fixtureRoot.textContent"),summary);
    assert.equal(await status(),beforeStatus);
    assert.deepEqual(await progressState(),[6,6,false]);
    releaseGate(); releaseGate=undefined;
    await until(()=>js(`(${refresh}).getAttribute('aria-busy')==='false'`),"refresh finished");
    assert.deepEqual(await dimensions(),beforeRefresh);
    assert.equal(await status(),beforeStatus);
  };
  await stableRefresh(/0 pending \/ 6 written back \/ 0 need review/);
  assert.equal(await signCount(),previous+1);
  raw.prepare("UPDATE contacts SET email=? WHERE id=2").run("changed@example.invalid");
  const snapshot=raw.prepare("SELECT * FROM contacts ORDER BY id").all();
  await js("("+recheckButton+").click()");
  await until(async()=>releaseGate&&(await progressState()).join()==="1,6,false","first comparison progress");
  releaseGate(); releaseGate=undefined;
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('5 matched / 1 differed')"),"read-only comparison");
  assert.equal(await signCount(),previous+2);
  assert.deepEqual(await progressState(),[6,6,false]);
  assert.deepEqual(raw.prepare("SELECT * FROM contacts ORDER BY id").all(),snapshot);
  assert.match(await js("fixtureRoot.textContent"),/0 pending \/ 5 written back \/ 1 need review/);
  await stableRefresh(/0 pending \/ 5 written back \/ 1 need review/);
  console.log("Chrome: restored six rows with one assertion, then found a mismatch with one read-only assertion; refresh kept the widget and button size unchanged at 375px");
} finally {
  releaseGate?.();
  socket?.close();
  if(browser?.pid){browser.kill();await once(browser,"exit").catch(()=>{});}
  await new Promise(resolve=>server.close(resolve));
  raw.close();await rm(profile,{recursive:true,force:true});
}
