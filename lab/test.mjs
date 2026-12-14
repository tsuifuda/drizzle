import assert from "node:assert/strict";
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {build} from "esbuild";
import { Miniflare,convertV4MiniflareOptions } from "miniflare";
import { createThresholdShare,openThresholdRecord } from "@tsuifuda/sdk/threshold";
import { openProtectedFields } from "../src/browser.mjs";
import {migrationFor, reviewedStages, stageNames} from "./stages.mjs";
import {stageGuide} from "./guide.mjs";

for(const [index,stage] of stageNames.entries()){
  const guide=stageGuide(stage,"existing",true), next=stageNames[index+1];
  assert.ok(guide.steps.length && guide.checks.length);
  if(next) {
    assert.equal(guide.commands[0].command,"npm run advance -- "+next+(reviewedStages.has(next)?" --confirmed":""));
    assert.equal(guide.commands[2].command,"npm run db:migrate:remote");
    assert.equal(guide.commands[3].command,"npm run deploy");
  } else {
    assert.equal(guide.next,null);
    assert.deepEqual(guide.commands,[]);
  }
}
assert.equal(stageGuide("both-protected","fresh",false).title,"Create and edit encrypted inquiries");
assert.match(stageGuide("both-protected","fresh",false).commands[0].command,/restore-email/);
assert.equal(stageGuide("both-protected","fresh",false).progress,null);
assert.equal(stageGuide("both-protected","fresh",false).optionalUnprotect,true);
assert.equal(stageGuide("restore-email","fresh",false).progress,"1 / 6");
assert.equal(stageGuide("all-plain","fresh",false).progress,"6 / 6");
assert.equal(stageGuide("read-name","fresh",false).commands[2].command,"npm run db:migrate");

const checkOrigin="https://drizzle-lab-existing.example.workers.dev";
assert.ok(stageGuide("add-email","existing",true,checkOrigin).steps.some(step=>step.command==="npm run job -- "+checkOrigin+" preview"));
assert.ok(stageGuide("add-email","existing",false).steps.some(step=>step.command==="npm run job -- --local preview"));

const scriptsFor=async profile=>JSON.parse(await readFile(new URL(profile+"/package.json",import.meta.url),"utf8")).scripts;
const scripts=await scriptsFor("existing");
assert.equal(scripts.dev,"wrangler dev --local --ip localhost --port 8788");
assert.equal((await scriptsFor("fresh")).dev,"wrangler dev --local --ip localhost --port 8789");
for(const project of [scripts,await scriptsFor("fresh")]){
  assert.equal(project["db:migrate"],"wrangler d1 migrations apply LAB_DB --local");
  assert.equal(project["db:migrate:remote"],"wrangler d1 migrations apply LAB_DB --remote");
  assert.equal(project.deploy,"wrangler deploy --secrets-file .local/remote-secrets.json");
}

const dir=await mkdtemp(join(tmpdir(),"drizzle-lab-d1-"));
const origin="https://drizzle-lab-test.example.invalid", token="a".repeat(64);
const relay=createThresholdShare(), browser=createThresholdShare();
const vars={LAB_ORIGIN:origin,LAB_ACCESS_TOKEN:token,LAB_RELAY_SHARE:relay.secret,LAB_RELAY_PUBLIC:relay.publicShare};
const runFor=profile=>"drizzle-lab-"+profile+"-test";
const opts=async (stage, database="drizzle-lab-replay", profile="existing")=>{
  const [bundle]=(await build({entryPoints:[new URL(profile+"/worker.mjs",import.meta.url).pathname],bundle:true,write:false,platform:"browser",format:"esm",
    plugins:[{name:"stage-fixture",setup(api){api.onLoad({filter:/stage\.json$/},()=>({loader:"json",contents:JSON.stringify({stage})}));}}]})).outputFiles;
  return convertV4MiniflareOptions({d1Persist:dir,workers:[{name:"drizzle-lab-test",compatibilityDate:"2026-12-09",modules:true,
    script:bundle.text,bindings:{...vars,LAB_RUN:runFor(profile)},d1Databases:{LAB_DB:database}}]});
};
let mf,cookie,stage="plain",database="drizzle-lab-replay",profile="existing";
try{
  mf=new Miniflare(await opts(stage));
  const db=()=>mf.getD1Database("LAB_DB","drizzle-lab-test");
  async function migrate(sql){
    const d1=await db();
    return d1.batch(sql.split(";").map(x=>x.trim()).filter(Boolean).map(x=>d1.prepare(x)));
  }
  const apply=async next=>{await migrate(migrationFor(stage,next,profile));await mf.setOptions(await opts(next,database,profile));stage=next;};
  await migrate(await readFile(new URL("existing/migrations/0001_plain.sql",import.meta.url),"utf8"));
  const reply=async(path,value,{signed=true,tool=false,from=origin}={})=>{
    const headers={...(signed&&cookie?{cookie}:{}),...(value!==undefined?{origin:from,"content-type":"application/json"}:{}),
      ...(tool?{authorization:"Bearer "+token}:{})};
    return mf.dispatchFetch(origin+path,{method:value===undefined?"GET":"POST",headers,body:value===undefined?undefined:JSON.stringify(value)});
  };
  const api=async(path,value,opts)=>{
    const r=await reply(path,value,opts), data=await r.json();
    assert.equal(r.status,200,path+" "+JSON.stringify(data));return data;
  };
  const submitLogin=async (source={origin})=>mf.dispatchFetch(origin+"/login",{
    method:"POST",redirect:"manual",headers:{"content-type":"application/x-www-form-urlencoded",...source},body:"token="+token
  });
  const login=async source=>{
    const result=await submitLogin(source);
    assert.equal(result.status,303);
    assert.match(result.headers.get("set-cookie"),/HttpOnly.*SameSite=Strict.*Secure/);
    cookie=result.headers.get("set-cookie").split(";")[0];
  };
  const loginDocument=await reply("/",undefined,{signed:false});
  assert.equal(loginDocument.headers.get("referrer-policy"),"same-origin");
  const loginHtml=await loginDocument.text();
  assert.match(loginHtml,/<html lang="en">/);
  assert.match(loginHtml,/<h1>Tsuifuda Plugin for Drizzle ORM: Migrate an existing app<\/h1>/);
  assert.match(loginHtml,/Lab access key/);
  assert.match(await (await reply("/?lang=ja",undefined,{signed:false})).text(),/<html lang="ja">/);
  for(const source of [{},{origin:"null"},{origin:"https://other.example.invalid"},
      {origin:"null","sec-fetch-site":"cross-site"},{"sec-fetch-site":"same-site"},
      {origin:"https://other.example.invalid","sec-fetch-site":"same-origin"},{origin,"sec-fetch-site":"cross-site"}]){
    const denied=await submitLogin(source);
    assert.equal(denied.status,403);
    assert.deepEqual(await denied.json(),{error:"origin"});
  }
  await login({"sec-fetch-site":"same-origin"});
  await login({origin:"null","sec-fetch-site":"same-origin"});
  await login();
  assert.equal((await reply("/")).headers.get("referrer-policy"),"same-origin");
  assert.equal((await reply("/state",undefined,{signed:false})).status,403);
  assert.equal((await reply("/edit",{}, {from:"https://other.example.invalid"})).status,403);
  const view=()=>api("/state");
  const row=async id=>(await view()).rows.find(item=>item.id===id);
  const initial=await view();
  assert.equal(initial.profile,"existing");
  const englishHtml=await (await reply("/")).text();
  assert.match(englishHtml,/<html lang="en">/);
  assert.match(englishHtml,/id="data-heading">Stored data/);
  assert.match(englishHtml,/See the setup code: installation and configuration/);
  assert.doesNotMatch(englishHtml.replace("日本語",""),/[ぁ-んァ-ヶ一-龯]/);
  const html=await (await reply("/?lang=ja")).text();
  assert.match(html,/<title>Tsuifuda の Drizzle ORM プラグイン：既存アプリに導入<\/title>/);
  assert.match(html,/問い合わせの追加・編集を続けながら既存データを暗号化/);
  assert.match(html,/id="guide-body"/);
  assert.match(html,/id="implementation-setup"/);
  assert.match(html,/npm 公開後のコマンド例/);
  assert.match(html,/npm install @tsuifuda\/drizzle/);
  assert.doesNotMatch(html,/npm pack/);
  assert.match(html,/mirrorLegacyPlaintext/);
  assert.match(html,/migration preview --config/);
  assert.match(html,/ALTER TABLE inquiries ADD COLUMN protected_record_id TEXT/);
  assert.match(html,/lab\/existing\/migrations\/0001_plain\.sql/);
  assert.match(html,/id="schema"/);
  assert.match(html,/id="data-heading">保存データ/);
  assert.match(html,/id="refresh"/);
  assert.match(html,/id="email-mode"/);
  assert.doesNotMatch(html,/<input name="id"/);
  assert.deepEqual(initial.columns.map(x=>x.name),["id","subject","email","name"]);
  assert.equal(initial.stats.rows,16);
  assert.equal(initial.device,false);
  assert.equal((await row(1)).plain.email.value,null);
  assert.equal((await row(2)).plain.email.value,"");
  const create=async (email="extra@example.invalid")=>(await api("/edit",{op:"create",values:{subject:"Synthetic",name:"New Person",email}})).id;
  const edit=(id,values)=>api("/edit",{op:"update",id,values});
  const job=(name,values={})=>api("/job/"+name,values,{tool:true,signed:false});
  const signing=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const hex=value=>Buffer.from(value).toString("hex");
  const proofKey=hex(await crypto.subtle.exportKey("raw",signing.publicKey));
  let vaultId=runFor(profile);
  async function unlock(publicKey,id,envelope){
    const nonce=hex(crypto.getRandomValues(new Uint8Array(32))), expiresAt=Math.floor(Date.now()/1000)+30;
    const signed=["passkey-vault/threshold-contribution/v2","lab-owner",vaultId,"lab-device",id,envelope.enc,1,nonce,expiresAt];
    const signature=hex(await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},signing.privateKey,new TextEncoder().encode(JSON.stringify(signed))));
    const request={vaultId,deviceId:"lab-device",recordId:id,enc:envelope.enc,epoch:1,nonce,expiresAt,signature};
    const response=await api("/api/threshold/contribute",request);
    assert.equal((await reply("/api/threshold/contribute",request)).status,403);
    return openThresholdRecord(publicKey,id,envelope,browser.secret,response.contribution);
  }
  async function restore(operation,fields){
    let cursor=null, processed=0;
    do{
      const page=await api("/admin/unprotect",{action:operation==="write"?"next":"recheck",cursor});
      for(const item of page.rows){
        const values=await openProtectedFields({open:unlock},{...item,publicKey:page.publicKey},fields);
        const result=await api("/admin/unprotect",{action:operation,ids:item.ids,ticket:item.ticket,expires:item.expires,values});
        assert.equal(result.state,operation==="write"?"done":"match");processed++;
      }
      cursor=page.cursor;
    }while(cursor!==null);
    return processed;
  }
  await apply("add-email");
  await assert.rejects(migrate(migrationFor("add-email","email-protected",profile)));
  const enrollment={deviceId:"lab-device",vaultId:runFor(profile),publicShare:browser.publicShare,proofKey};
  assert.equal((await reply("/enroll",enrollment,{signed:false})).status,403);
  await api("/enroll",enrollment);
  await migrate(await readFile(new URL("existing/migrations/0001_run_identity.sql",import.meta.url),"utf8"));
  assert.equal((await view()).vaultId,runFor(profile),"An already enrolled device must keep its vault ID");
  assert.equal((await reply("/enroll",enrollment)).status,409);
  const preview=await job("preview");
  assert.equal(preview.pending,16);
  await job("backfill",{apply:true});
  assert.ok((await job("preview")).pending>0);
  const added=await create();
  assert.equal(added,17);
  await edit(7,{email:"during@example.invalid"});
  while((await job("backfill",{apply:true})).state==="more"){}
  assert.equal((await job("verify")).pending,0);
  assert.equal(await restore("compare",["email"]),17);
  const emailFingerprint=(await row(7)).protected.email.fingerprint;
  await apply("email-protected");
  assert.equal(Object.hasOwn((await row(7)).plain,"email"),false);
  assert.ok((await view()).columns.find(x=>x.name==="protected_details").notNull);
  await apply("add-name");
  await job("backfill",{apply:true});
  await edit(7,{name:"Edited while adding protection"});
  while((await job("backfill",{apply:true})).state==="more"){}
  assert.equal(await restore("compare",["name"]),17);
  assert.equal((await row(7)).protected.email.fingerprint,emailFingerprint);
  const retained=(await row(7)).protected.name.fingerprint;
  await apply("both-protected");
  await apply("restore-email");
  await edit(added,{email:"restore@example.invalid"});
  assert.equal(await restore("write",["email"]),17);
  assert.equal(await restore("write",["email"]),0);
  assert.equal(await restore("compare",["email"]),17);
  assert.equal((await row(7)).plain.email.used,false);
  await apply("read-email");
  assert.equal((await row(7)).plain.email.used,true);
  await edit(added,{email:"mixed@example.invalid"});
  assert.equal(await restore("compare",["email"]),17);
  await apply("email-plain");
  assert.equal((await job("cleanup")).removed,0);
  let cursor=null,removed=0;
  do{
    const result=await job("cleanup",{cursor,apply:true,confirmedCutover:true});
    removed+=result.removed;cursor=result.cursor;
  }while(cursor!==null);
  assert.equal(removed,17);
  assert.equal(Object.hasOwn((await row(7)).protected,"email"),false);
  const protectedRow=await row(7);
  assert.equal(protectedRow.protected.name.fingerprint,retained);
  assert.deepEqual(await openProtectedFields({open:unlock},protectedRow.protectedRead,["name"]),{name:"Edited while adding protection"});
  await apply("restore-name");
  await assert.rejects(migrate(migrationFor("restore-name","read-name",profile)));
  assert.equal(await restore("write",["name"]),17);
  assert.equal(await restore("compare",["name"]),17);
  await apply("read-name");await apply("all-plain");
  assert.deepEqual((await view()).columns.map(x=>x.name),["id","subject","email","name"]);
  assert.equal((await view()).device,false);
  assert.equal((await row(7)).plain.name.value,"Edited while adding protection");
  assert.equal((await row(added)).plain.email.value,"mixed@example.invalid");
  assert.equal((await row(1)).plain.email.value,null);
  assert.equal((await row(2)).plain.email.value,"");
  const afterRemoval=await create();await edit(afterRemoval,{name:"Plain after full removal"});
  assert.equal((await row(afterRemoval)).plain.name.value,"Plain after full removal");
  console.log("D1 lab: plain → adoption → add field → partial removal → full removal; same DB, protections, edits and NULL/empty verified.");
  profile="fresh";
  // Even a mistakenly shared database must not serve the other project's pages.
  await mf.setOptions(await opts("all-plain",database,profile));
  assert.equal((await reply("/state")).status,403); // cookie from existing
  await login();
  assert.equal((await reply("/state")).status,409); // valid fresh cookie, existing DB
  await assert.rejects(migrate(migrationFor("both-protected","restore-email",profile)));
  database="drizzle-lab-fresh";
  await mf.setOptions(await opts("both-protected",database,profile));
  await migrate(await readFile(new URL("fresh/migrations/0001_fresh.sql",import.meta.url),"utf8"));
  await migrate(await readFile(new URL("fresh/migrations/0001_run_identity.sql",import.meta.url),"utf8"));
  stage="both-protected";
  assert.match(await (await reply("/",undefined,{signed:false})).text(),/<h1>Tsuifuda Plugin for Drizzle ORM: Set up a new app<\/h1>/);
  assert.match(await (await reply("/")).text(),/<title>Tsuifuda Plugin for Drizzle ORM: Set up a new app<\/title>/);
  assert.match(await (await reply("/")).text(),/encrypt them on save, and decrypt them only when you need to display them/);
  const freshHtml=await (await reply("/")).text();
  assert.match(freshHtml,/id="implementation-schema"/);
  assert.match(freshHtml,/protectedColumns\(\{ nullable: false \}\)/);
  assert.match(freshHtml,/protected_record_id TEXT NOT NULL UNIQUE/);
  assert.match(freshHtml,/protected_details TEXT NOT NULL/);
  assert.match(freshHtml,/lab\/fresh\/migrations\/0001_fresh\.sql/);
  assert.match(freshHtml,/store\.update/);
  assert.match(freshHtml,/openProtectedFields/);
  assert.doesNotMatch(freshHtml,/mirrorLegacyPlaintext|migration preview --config/);
  const empty=await view();
  assert.equal(empty.stats.rows,0);
  assert.equal(empty.device,false);
  assert.equal(empty.profile,"fresh");
  assert.deepEqual(empty.columns.map(x=>x.name),["id","subject","protected_record_id","protected_details","tsuifuda_unprotect_receipt"]);
  assert.ok(empty.columns.find(x=>x.name==="protected_details").notNull);
  vaultId=empty.vaultId;
  assert.match(vaultId,/^drizzle-lab-fresh-test-[a-f0-9]{32}$/);
  assert.equal((await reply("/enroll",{...enrollment,vaultId:runFor(profile)})).status,409);
  await api("/enroll",{...enrollment,vaultId});
  assert.equal(await create(null),1);
  assert.equal(await create(""),2);
  const first=await row(1), second=await row(2);
  assert.deepEqual(first.plain,{});
  const nameFingerprint=first.protected.name.fingerprint;
  assert.deepEqual(await openProtectedFields({open:unlock},first.protectedRead,["email","name"]),{email:null,name:"New Person"});
  assert.deepEqual(await openProtectedFields({open:unlock},second.protectedRead,["email"]),{email:""});
  await edit(1,{email:"first@example.invalid"});
  const changed=await row(1);
  assert.equal(changed.protected.name.fingerprint,nameFingerprint);
  assert.deepEqual(await openProtectedFields({open:unlock},changed.protectedRead,["email"]),{email:"first@example.invalid"});
  await apply("restore-email");
  assert.equal((await view()).profile,"fresh");
  assert.equal(await restore("write",["email"]),2);
  assert.equal(await restore("compare",["email"]),2);
  console.log("D1 lab: fresh protected DB, first saves, update, passkey-side reads and optional removal verified.");
  profile="existing";database="drizzle-lab-replay";
  await mf.setOptions(await opts("all-plain",database,profile));
  await login();
  const untouched=await view();
  assert.equal(untouched.profile,"existing");
  assert.equal(untouched.stats.rows,18);
  assert.equal((await row(afterRemoval)).plain.name.value,"Plain after full removal");
  console.log("D1 lab: project bindings, sessions and migration state remain isolated.");

} finally {await mf?.dispose();await rm(dir,{force:true,recursive:true});}
