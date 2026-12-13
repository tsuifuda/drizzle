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
raw.exec("CREATE TABLE contacts (id INTEGER PRIMARY KEY, email TEXT, phone TEXT, name TEXT, protected_record_id TEXT NOT NULL, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT)");
raw.exec("CREATE TABLE orders (id INTEGER PRIMARY KEY, email TEXT, phone TEXT, name TEXT, protected_record_id TEXT NOT NULL, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT)");
const orders=sqliteTable("orders",{id:integer().primaryKey(),email:text(),phone:text(),name:text(),...protectedColumns({nullable:false}),
  tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")});
const contacts=sqliteTable("contacts",{id:integer().primaryKey(),email:text(),phone:text(),name:text(),...protectedColumns({nullable:false}),
  tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")});
const emptyTables=Object.fromEntries(Array.from({length:12},(_,i)=>{
  const name="extra_"+(i+1);
  raw.exec("CREATE TABLE "+name+" (id INTEGER PRIMARY KEY, email TEXT, phone TEXT, name TEXT, protected_record_id TEXT NOT NULL, protected_details TEXT NOT NULL, tsuifuda_unprotect_receipt TEXT)");
  return [name,sqliteTable(name,{id:integer().primaryKey(),email:text(),phone:text(),name:text(),...protectedColumns({nullable:false}),
    tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")})];
}));
const emptyHandlers=new Map();
const db=drizzle(async (query,params,method)=>{
  const stmt=raw.prepare(query);
  if(method==="run"){stmt.run(...params);return {rows:[]};}
  return {rows:stmt.all(...params).map(row=>Object.values(row))};
});
const backend=createThresholdShare(), authenticatorKey=await crypto.subtle.generateKey({name:"HMAC",hash:"SHA-256",length:256},false,["sign","verify"]);
let origin, handler, ordersHandler, encrypted, browser, socket, created=false, before, releaseGate, loseRepairResponse;
const actions=new Map();
let gateAt, resumedWithCheckpoint=false;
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
  await configure();
}
async function configure(){
  await document.querySelector("tsuifuda-unprotect").configure({
    tables:[{endpoint:"/admin/tsuifuda-unprotect",label:"Contacts"},{endpoint:"/admin/tsuifuda-orders",label:"Orders"},
      ...${JSON.stringify(Object.keys(emptyTables).map(name=>({endpoint:"/admin/"+name,label:"Extra long table "+name})))}
    ],language:"en",prepareUnlock:async()=>{
      const unlock=await client.prepareUnlock(binding);
      return async()=>{
        const session=await unlock();
        if(window.fixtureHideAfterPasskey){
          window.fixtureHideAfterPasskey=false;
          Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});
          document.dispatchEvent(new Event("visibilitychange"));
        }
        return session;
      };
    },
  });
  document.body.dataset.enrolled="yes";
  sessionStorage.setItem("fixture-enrolled","yes");
}
if(sessionStorage.getItem("fixture-enrolled")==="yes") void configure();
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
      res.writeHead(200,{"content-type":"text/html"}).end('<!doctype html><div style="height:950px"></div><button id="enroll">Enroll</button><button id="finish" hidden>Finish</button><tsuifuda-unprotect></tsuifuda-unprotect><script src="/app.js"></script>');return;
    }
    if(path==="/app.js"){res.writeHead(200,{"content-type":"application/javascript"}).end(bundle.text);return;}
    if(headers.origin!==origin||req.method!=="POST"){res.writeHead(403).end();return;}
    const request=new Request(new URL(path,origin),{headers,method:req.method,body:Readable.toWeb(req),duplex:"half"});
    const reply=(data)=>res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(data));
    if(path==="/fixture/enroll"&&!created){
      created=true;
      const enrollment=await request.json();
      const publicKey=combineThresholdPublicShares(enrollment.publicShare,backend.publicShare);
      encrypted=createProtectedPayloadWriter({fields:["email","phone","name"],registry:{configuration:async()=>({vaultId:"fixture-vault",publicKey}),
        register:async x=>{bindings.set(x.recordId,x.enc);return true;}}});
      const source=[null,"","fixture@example.invalid","second@example.invalid","third@example.invalid","fourth@example.invalid"];
      for(const [i,email] of source.entries()){
        const id="record-"+i;
        raw.prepare("INSERT INTO contacts (id,protected_record_id,protected_details) VALUES (?,?,?)")
          .run(i+1,id,JSON.stringify(await encrypted(id,{email,phone:"000-1",name:"Original name"})));
      }
      before=raw.prepare("SELECT protected_details FROM contacts ORDER BY id").all();
      const fields={email:{type:"text",nullable:true},phone:{type:"text",nullable:true},name:{type:"text",nullable:true}};
      const settings={db,schema:{contacts,orders},fields:["email","phone","name"],protection:{contacts:fields,orders:fields},
        origin,publicKey,authKey:authenticatorKey,authorize:()=>({subject:"fixture-admin",deviceId:enrollment.deviceId}),
        authorizeComparison:()=>true,authorizeRepair:()=>true,authorizeRepairDetail:()=>true,authorizeRow:()=>true,scope:()=>sql`1 = 1` };
      handler=createUnprotectionHandler({...settings,table:"contacts",campaign:"fixture"});
      ordersHandler=createUnprotectionHandler({...settings,table:"orders",fields:["email"],campaign:"fixture-orders",path:"/admin/tsuifuda-orders"});
      for (const [name,table] of Object.entries(emptyTables)) {
        const path="/admin/"+name;
        emptyHandlers.set(path,createUnprotectionHandler({...settings,schema:{[name]:table},protection:{[name]:fields},table:name,campaign:name,path}));
      }
      reply({ok:true});return;
    }
    if(path==="/api/threshold/session"&&created){reply({subject:"fixture-admin",canApprove:false});return;}
    if(path==="/api/threshold/contribute"&&created){
      const input=await request.json();
      if(bindings.get(input.recordId)!==input.enc){res.writeHead(403).end();return;}
      reply({contribution:makeThresholdContribution(backend.secret,input.enc)});return;
    }
    if((path==="/admin/tsuifuda-unprotect"||path==="/admin/tsuifuda-orders"||emptyHandlers.has(path))&&handler){
      const body=await request.clone().json();
      const {action}=body;
      actions.set(action,(actions.get(action)??0)+1);
      if(action==="recheck" && body.checkpoint) resumedWithCheckpoint=true;
      if (gateAt?.action===action && actions.get(action)===gateAt.at) {
        gateAt=null;
        await new Promise(resolve=>releaseGate=resolve);
      }
      if (gated.has(action)) {
        gated.delete(action);
        await new Promise(resolve=>releaseGate=resolve);
      } else if (action==="write" || action==="compare") {
        if (!gated.has("seen-"+action)) {
          gated.add("seen-"+action);
          gated.add(action);
        }
      }
      const output=await (emptyHandlers.get(path)??(path==="/admin/tsuifuda-orders"?ordersHandler:handler))(request);
      if (loseRepairResponse && action==="repair" && output.ok) {
        loseRepairResponse=false;
        // The commit succeeded but its response cannot be decoded by the widget.
        res.writeHead(200,{"content-type":"application/json"}).end("{");return;
      }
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
  assert.equal(await js("fixtureRoot.querySelector('.controls > button:first-child').disabled"),true);
  assert.match(await js("fixtureRoot.querySelector('.save-option').textContent"),/Save decrypted values.*Changes the database.*does not add columns/);
  assert.match(await js("fixtureRoot.querySelector('.comparison').textContent"),/Compare with database values.*Does not change the database/);
  assert.equal(await js("getComputedStyle(fixtureRoot.querySelector('.ios-check')).borderRadius"),"50%");
  assert.equal(await js("getComputedStyle(fixtureRoot.querySelector('.ios-check'),'::after').visibility"),"hidden");
  await js("fixtureRoot.querySelector('.check-label .ios-check').click()");
  assert.equal(await js("getComputedStyle(fixtureRoot.querySelector('.ios-check')).backgroundColor"),"rgb(0, 122, 255)");
  assert.equal(await js("getComputedStyle(fixtureRoot.querySelector('.ios-check'),'::after').visibility"),"visible");
  assert.equal(await js("fixtureRoot.querySelector('.check-label').getBoundingClientRect().height>=44"),true);
  assert.equal(await js("fixtureRoot.querySelector('.controls > button:first-child').disabled"),false);
  const signCount=async()=>(await cdp("WebAuthn.getCredentials",{authenticatorId})).credentials[0].signCount;
  const previous=await signCount();
  await js("fixtureRoot.querySelector('.controls > button:first-child').click()");
  const progressState=()=>js("(() => { const p=fixtureRoot.querySelector('progress'); return [p.value,p.max,p.parentElement.hidden]; })()");
  try { await until(async()=>releaseGate&&(await progressState()).join()==="1,6,false","first write progress"); }
  catch(error){throw Error(error.message+"; "+await js("fixtureRoot.querySelector('[role=status]').textContent + ' / ' + document.visibilityState") + "; " + JSON.stringify(await progressState()));}
  assert.equal(await js("fixtureRoot.querySelector('.result-header h3').textContent"),"Saving decrypted values");
  releaseGate(); releaseGate=undefined;
  try { await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.startsWith('Write-back verified')"),"verified restoration"); }
  catch(error){throw Error(error.message+": "+await js("fixtureRoot.querySelector('[role=status]').textContent"));}
  assert.equal(await signCount(),previous+1);
  assert.deepEqual(raw.prepare("SELECT email FROM contacts ORDER BY id").all().map(x=>x.email),
    [null,"","fixture@example.invalid","second@example.invalid","third@example.invalid","fourth@example.invalid"]);
  assert.deepEqual(raw.prepare("SELECT protected_details FROM contacts ORDER BY id").all(),before);
  const recheckButton="Array.from(fixtureRoot.querySelectorAll('button')).find(button=>button.textContent==='Decrypt and compare')";
  await until(()=>js("fixtureRoot.querySelector('.controls > button:first-child').hidden && !("+recheckButton+").disabled"),"no writes remaining");
  assert.match(await js("fixtureRoot.textContent"),/0 pending \/ 6 written back \/ 0 need review/);
  assert.match(await js("fixtureRoot.querySelector('.save-option').textContent"),/No records are waiting to be saved/);
  assert.equal(await signCount(),previous+1);
  assert.deepEqual(await progressState(),[6,6,false]);
  const refresh="fixtureRoot.querySelector('[aria-label=\"Refresh counts\"]')";
  assert.equal(await js(`(${refresh}).closest('.scope')!==null && (${recheckButton}).closest('.comparison')!==null`),true);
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
  assert.equal(await js("fixtureRoot.querySelector('.result-header h3').textContent"),"Comparing database values");
  assert.equal(await js("fixtureRoot.querySelector('.result-subhead').hidden"),true);
  releaseGate(); releaseGate=undefined;
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('5 matched / 1 differed')"),"read-only comparison");
  assert.equal(await js("fixtureRoot.querySelector('.result-header h3').textContent"),"Comparison result");
  assert.equal(await js("fixtureRoot.querySelector('.result-subhead h4').textContent"),"Differences by table");
  assert.equal(await js("fixtureRoot.querySelector('.result-subhead').hidden"),false);
  assert.equal(await signCount(),previous+2);
  assert.deepEqual(await progressState(),[6,6,false]);
  assert.deepEqual(raw.prepare("SELECT * FROM contacts ORDER BY id").all(),snapshot);
  assert.match(await js("fixtureRoot.textContent"),/0 pending \/ 5 written back \/ 1 need review/);
  await stableRefresh(/0 pending \/ 5 written back \/ 1 need review/);
  const repairSelector="fixtureRoot.querySelector('.results-bar button')";
  const checkboxAt=n=>"fixtureRoot.querySelectorAll('tbody input[type=checkbox]')["+n+"]";
  const confirm="fixtureRoot.querySelector('.confirm-box button:first-of-type')";
  assert.equal(await js(`(${repairSelector}).disabled`),true);
  assert.match(await js("fixtureRoot.querySelector('.difference-table').getAttribute('aria-label')"),/contacts/);
  assert.match(await js("fixtureRoot.querySelector('.difference-table').textContent"),/changed@example.invalid.*Empty string/);
  assert.equal(await js("fixtureRoot.querySelector('tbody tr').querySelectorAll('dl').length"),1);
  await js(`(${checkboxAt(0)}).click()`);
  await js(`(${repairSelector}).click()`);
  assert.equal(raw.prepare("SELECT email FROM contacts WHERE id=2").get().email,"changed@example.invalid");
  await js(`(${confirm}).click()`);
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('Written back: 1')"),"selected repair");
  assert.equal(await signCount(),previous+2);
  assert.equal(raw.prepare("SELECT email FROM contacts WHERE id=2").get().email,"");
  assert.doesNotMatch(await js("fixtureRoot.textContent"),/changed@example.invalid/);
  assert.deepEqual(raw.prepare("SELECT * FROM contacts WHERE id<>2 ORDER BY id").all(),snapshot.filter(row=>row.id!==2));
  assert.deepEqual(raw.prepare("SELECT protected_details FROM contacts ORDER BY id").all(),before);

  const seed=raw.prepare("INSERT INTO contacts (id,email,phone,name,protected_record_id,protected_details) VALUES (?,?,?,?,?,?)");
  for (let i=7;i<=34;i++) {
    const id="additional-"+i, expected={email:"a@example.invalid",phone:"000-1",name:"Original name"};
    const email=i%3===0?expected.email:"old@example.invalid";
    const phone=i%3===1?"000-2":expected.phone;
    const name=i%3===0?"Old name":expected.name;
    seed.run(i,email,phone,name,id,JSON.stringify(await encrypted(id,expected)));
  }
  const seedOrders=raw.prepare("INSERT INTO orders (id,email,phone,name,protected_record_id,protected_details) VALUES (?,?,?,?,?,?)");
  for (let i=7;i<=10;i++){
    const id="order-"+i,expected={email:"order@example.invalid",phone:"200-1",name:"Order holder"};
    seedOrders.run(i,"old-order@example.invalid","Leave this phone untouched",expected.name,id,JSON.stringify(await encrypted(id,expected)));
  }
  await until(()=>js("!("+recheckButton+").disabled"),"ready for multi-page comparison");
  const simulateBackground=()=>js(`(() => {
    Object.defineProperty(document,"visibilityState",{configurable:true,value:"hidden"});
    document.dispatchEvent(new Event("visibilitychange"));
    delete document.visibilityState;
    document.dispatchEvent(new Event("visibilitychange"));
  })()`);
  const resumeButton="Array.from(fixtureRoot.querySelectorAll('button')).find(b=>!b.hidden && ['Show results with passkey','Resume with passkey'].includes(b.textContent))";
  const waitToResume=()=>until(()=>js(`!!(${resumeButton})&&!((${resumeButton}).disabled)`),"ready to resume");
  gateAt={action:"recheck",at:actions.get("recheck")+2};
  await js("("+recheckButton+").click()");
  await until(()=>releaseGate,"pause after a complete comparison page");
  assert.equal(await js("fixtureRoot.querySelector('.controls .pause')"),null);
  assert.equal(await js("fixtureRoot.querySelector('.progress-head .pause').hidden"),false);
  const pausePosition=await js("(() => { const p=fixtureRoot.querySelector('.progress-head .pause'), base=p.closest('.result-zone').getBoundingClientRect(), r=p.getBoundingClientRect();return [r.x-base.x,r.y-base.y,r.width]; })()");
  await js("fixtureRoot.querySelector('.progress-head .pause').click()");
  releaseGate();releaseGate=undefined;
  await waitToResume();
  assert.equal(await js("fixtureRoot.querySelector('.progress-head .pause').hidden"),true);
  const resumePosition=await js(`(() => { const p=${resumeButton}, base=p.closest('.result-zone').getBoundingClientRect(), r=p.getBoundingClientRect();return [r.x-base.x,r.y-base.y,r.width]; })()`);
  assert.deepEqual(resumePosition,pausePosition);
  assert.match(await js("fixtureRoot.querySelector('.resume-secondary').textContent"),/Clear resume information/);
  const resumePageNumber=actions.get("recheck");
  resumedWithCheckpoint=false;
  await js(`(${resumeButton}).click()`);
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('6 matched / 32 differed') && !fixtureRoot.querySelector('fieldset').disabled"),"32 mismatches across tables");
  assert.ok(actions.get("recheck")>resumePageNumber && resumedWithCheckpoint);
  assert.deepEqual(await js("Array.from(fixtureRoot.querySelectorAll('tbody tr')).slice(0,3).map(tr=>Array.from(tr.querySelectorAll('dl > dt')).map(x=>x.textContent))"),
    [["email","phone"],["email"],["name"]]);
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),10);
  await js("window.fixtureOriginalNow=Date.now; Date.now=()=>window.fixtureOriginalNow()+360000");
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),10);
  await js("Date.now=window.fixtureOriginalNow; delete window.fixtureOriginalNow");
  assert.equal(await js("getComputedStyle(fixtureRoot.querySelector('thead')).display"),"none");
  await cdp("Emulation.setDeviceMetricsOverride",{width:1000,height:900,deviceScaleFactor:1,mobile:false});
  assert.notEqual(await js("getComputedStyle(fixtureRoot.querySelector('thead')).display"),"none");
  const picker="fixtureRoot.querySelector('.table-picker select')";
  const pickTable=(suffix)=>js(`(() => { const picker=${picker}; picker.value=Array.from(picker.options).find(option=>option.value.endsWith(${JSON.stringify(suffix)})).value; picker.dispatchEvent(new Event("change")); })()`);
  assert.match(await js(`(${picker}).textContent`),/Contacts.*28 different.*Orders.*4 different/);
  assert.equal(await js("fixtureRoot.querySelector('.active-table')"),null);
  assert.match(await js(`(${picker}).selectedOptions[0].textContent`),/Contacts.*28 different/);

  assert.equal(await js(`(${picker}).options.length`),14);
  const search="fixtureRoot.querySelector('.table-picker input')";
  assert.equal(await js(`(${search}).hidden`),false);
  await js(`(${search}).value='extra_12';(${search}).dispatchEvent(new Event('input'));`);
  assert.equal(await js(`(${picker}).options.length`),2);
  assert.match(await js(`(${picker}).textContent`),/extra_12/);
  await js(`(${search}).value='';(${search}).dispatchEvent(new Event('input'));`);

  await simulateBackground();
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),0);
  assert.doesNotMatch(await js("sessionStorage.getItem(Object.keys(sessionStorage).find(k=>k.includes('checkpoint')))"),/old-order@example.invalid|"ids"|a@example.invalid/);
  const rechecksBefore=actions.get("recheck"), resumeReads=actions.get("resume-row")??0;
  assert.equal(await js("fixtureRoot.querySelector('.result-zone').hidden"),false);
  assert.equal(await js("fixtureRoot.querySelector('.lock-panel').hidden"),false);
  assert.equal(await js("fixtureRoot.querySelector('fieldset').hidden"),true);
  await js(`window.fixtureHideAfterPasskey=true;(${resumeButton}).click()`);
  await until(()=>js("fixtureRoot.querySelector('.progress-head [aria-live]').textContent.includes('Return to this tab')"),"temporary native authentication background");
  assert.equal(actions.get("resume-row")??0,resumeReads);
  await js("delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange'));");
  await until(()=>js("fixtureRoot.querySelectorAll('tbody tr').length===10 && !fixtureRoot.querySelector('fieldset').disabled"),"reopened without full scan");
  assert.equal(await js("fixtureRoot.querySelector('.lock-panel').hidden"),true);
  assert.equal(await js("fixtureRoot.querySelector('.result-header .value-toggle').hidden"),false);
  assert.equal(actions.get("recheck"),rechecksBefore);
  const nextPage="fixtureRoot.querySelector('nav button:last-child')";
  await js(`(${nextPage}).scrollIntoView();`);
  const pagerPosition=await js(`[window.scrollY,(${nextPage}).getBoundingClientRect().top]`);
  assert.ok(pagerPosition[0]>500);
  await js(`(${checkboxAt(0)}).click()`);
  await js(`(${nextPage}).focus({preventScroll:true});(${nextPage}).click()`);
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  const newPagerPosition=await js(`[window.scrollY,(${nextPage}).getBoundingClientRect().top]`);
  assert.ok(newPagerPosition[0]>500);
  assert.ok(Math.abs(newPagerPosition[1]-pagerPosition[1])<2,JSON.stringify([pagerPosition,newPagerPosition]));
  const previousPage="fixtureRoot.querySelector('nav button:first-child')";
  await js(`(${previousPage}).focus({preventScroll:true});(${previousPage}).click()`);
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  assert.ok(Math.abs(await js(`(${previousPage}).getBoundingClientRect().top`)-pagerPosition[1])<2);
  await js(`(${nextPage}).click()`);
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),10);
  await js("fixtureRoot.querySelector('nav button:last-child').click()");
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),8);
  await js(`(${checkboxAt(0)}).click()`);
  const beforeSwitch=await js("window.scrollY");
  await pickTable("/admin/tsuifuda-orders");
  await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
  assert.ok(Math.abs(await js("window.scrollY")-beforeSwitch)<2);
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),4);
  assert.match(await js("fixtureRoot.querySelector('tbody').textContent"),/old-order@example.invalid/);
  await js(`(${checkboxAt(0)}).click()`);
  await pickTable("/admin/tsuifuda-unprotect");
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody tr').length"),8);
  assert.match(await js(`(${repairSelector}).textContent`),/3/);
  const clearSelection="fixtureRoot.querySelector('.clear-selection')";
  const writesBeforeClear=actions.get("repair");
  await js(`(${clearSelection}).click()`);
  assert.equal(await js(`(${clearSelection}).getAttribute('aria-disabled')`),"true");
  assert.match(await js(`(${repairSelector}).textContent`),/0/);
  assert.equal(await js("fixtureRoot.querySelector('nav span').textContent"),"21–28 of 28 records");
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody input:checked').length"),0);
  await pickTable("/admin/tsuifuda-orders");
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody input:checked').length"),0);
  assert.equal(actions.get("repair"),writesBeforeClear);
  await js(`(${checkboxAt(0)}).click()`);
  await pickTable("/admin/tsuifuda-unprotect");
  await js(`(${checkboxAt(0)}).click()`);
  await js("fixtureRoot.querySelector('nav button:first-child').click();fixtureRoot.querySelector('nav button:first-child').click()");
  await js(`(${checkboxAt(0)}).click()`);
  const untouched=raw.prepare("SELECT * FROM contacts WHERE id NOT IN (7,27) ORDER BY id").all();
  // A concurrent edit affects only its own selected row.
  raw.prepare("UPDATE contacts SET phone=? WHERE id=27").run("newer");
  await js(`(${repairSelector}).click()`);
  await js(`(${confirm}).click()`);
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('Written back: 2 · Skipped: 1')"),"partial repair");
  assert.equal(raw.prepare("SELECT phone FROM contacts WHERE id=7").get().phone,"000-1");
  assert.equal(raw.prepare("SELECT phone FROM contacts WHERE id=27").get().phone,"newer");
  assert.equal(raw.prepare("SELECT email FROM orders WHERE id=7").get().email,"order@example.invalid");
  assert.equal(raw.prepare("SELECT email FROM orders WHERE id=8").get().email,"old-order@example.invalid");
  assert.deepEqual(raw.prepare("SELECT * FROM contacts WHERE id NOT IN (7,27) ORDER BY id").all(),untouched);
  assert.equal(await signCount(),previous+5);
  const bulk="fixtureRoot.querySelector('.results-bar .bulk')";
  assert.match(await js(`(${bulk}).textContent`),/29/);
  assert.equal(await js("fixtureRoot.querySelectorAll('tbody input:checked').length"),0);
  await js(`(${bulk}).click()`);
  assert.match(await js("fixtureRoot.querySelector('.confirm-box').textContent"),/29 eligible records across 2 tables/);
  assert.equal(raw.prepare("SELECT email FROM orders WHERE id=8").get().email,"old-order@example.invalid");
  loseRepairResponse=true;
  await js(`(${confirm}).click()`);
  await waitToResume();
  const repairAttempts=actions.get("repair");
  await cdp("Page.reload");
  await until(()=>js("document.body?.dataset.enrolled==='yes'"),"tab reloaded");
  await waitToResume();
  await js(`(${resumeButton}).click()`);
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('Written back: 29 · Skipped: 0')"),"resume all remaining eligible mismatches");
  assert.equal(actions.get("repair")-repairAttempts,28);
  assert.equal(actions.get("recheck"),rechecksBefore);
  assert.equal(raw.prepare("SELECT email FROM orders WHERE id=8").get().email,"order@example.invalid");
  assert.equal(raw.prepare("SELECT phone FROM orders WHERE id=8").get().phone,"Leave this phone untouched");
  assert.match(await js("fixtureRoot.querySelector('.field-scope').textContent"),/Fields to restore: orders \(email\)/);
  assert.equal(raw.prepare("SELECT phone FROM contacts WHERE id=27").get().phone,"newer");
  assert.equal(await signCount(),previous+6);
  assert.equal(await js("fixtureRoot.querySelector('fieldset').hidden"),true);
  assert.match(await js("fixtureRoot.querySelector('[role=status]').textContent"),/1 records still need review/);
  await until(()=>js("!("+recheckButton+").disabled"),"ready to compare after resumed repair");
  await js("("+recheckButton+").click()");
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('1 differed') && !fixtureRoot.querySelector('fieldset').disabled"),"one changed record still needs review");
  await js(`(${bulk}).click()`);
  await js(`(${confirm}).click()`);
  await until(()=>js("fixtureRoot.querySelector('[role=status]').textContent.includes('No differences remain.')"),"no differences remain");
  assert.equal(await js("fixtureRoot.querySelector('fieldset').hidden"),true);
  assert.equal(await js("fixtureRoot.querySelector('.result-header h3').textContent"),"Repair result");
  assert.equal(await js("fixtureRoot.querySelector('.result-subhead').hidden"),true);
  console.log("Chrome: distinct write, comparison and repair headings; diff values lock on background, reopen without full scan, resume after lost write response without duplicating updates");

} finally {
  releaseGate?.();
  socket?.close();
  if(browser?.pid){browser.kill();await once(browser,"exit").catch(()=>{});}
  await new Promise(resolve=>server.close(resolve));
  raw.close();await rm(profile,{recursive:true,force:true});
}
