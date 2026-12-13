import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";
import { createProtectedPayloadWriter, createProtectedStore, protectedColumns } from "../src/index.mjs";
import { defineProtection } from "../src/fields.mjs";
import { createPlaintextMigration, createMigrationVerifier } from "../src/migration.mjs";
import { createUnprotectionHandler, createUnprotectionCleanup, draftUnprotection } from "../src/unprotect.mjs";
import { combineThresholdPublicShares, makeThresholdContribution } from "@tsuifuda/sdk/threshold";
import { parseProtectedPayload, fieldFormat } from "../src/envelope.mjs";
import { fields, stages } from "./stages.mjs";

const point=/^04[0-9a-f]{128}$/, key=/^[0-9a-f]{64}$/, ident=/^[a-zA-Z0-9_.-]{1,128}$/;
const enc=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
const bytes=value=>Uint8Array.from(value.match(/../g),pair=>parseInt(pair,16));
const digest=async value=>hex(await crypto.subtle.digest("SHA-256",enc.encode(value)));
const equal=(a,b)=>{ if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0; };
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json;charset=utf-8"}});
const secure=response=>{
  const headers=new Headers(response.headers);
  for(const [name,value] of Object.entries({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY",
    "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"})) headers.set(name,value);
  return new Response(response.body,{status:response.status,headers});
};
const loginPage='<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Drizzle lab</title><link rel="stylesheet" href="/lab.css"><main><h1>Drizzle 移行検証</h1><form action="/login" method="post"><label>検証用アクセスキー <input name="token" type="password" required autocomplete="off"></label><button>開く</button></form></main></html>';
const page='<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Drizzle lab</title><link rel="stylesheet" href="/lab.css"><main><h1>Drizzle 移行検証</h1><p id="stage"></p><p id="status" role="status"></p><section id="guide" aria-labelledby="guide-heading"><h2 id="guide-heading">いまの手順</h2><div id="guide-body"></div></section><section id="device" hidden><button id="register">検証用パスキーを登録</button><button id="finish" hidden>パスキーで設定を完了</button><button id="open" hidden>パスキーで保護項目を開く</button></section><section><h2>実際のD1</h2><button id="refresh">DB表示を更新</button><p id="columns"></p><div class="scroll"><table id="rows"></table></div></section><section><h2>問い合わせの登録・編集</h2><form id="edit"><label>ID <input name="id" type="number" min="1" required value="1"></label><label>件名 <input name="subject" maxlength="120"></label><label>メール <input name="email" maxlength="120"></label><label><input type="checkbox" name="emailNull">メールをNULLにする</label><label><input type="checkbox" name="emailEmpty">メールを空文字にする</label><label>氏名 <input name="name" maxlength="120"></label><button name="op" value="create">新規</button><button name="op" value="update">更新</button></form></section><section id="compare" hidden><h2>復号・照合</h2><tsuifuda-unprotect></tsuifuda-unprotect></section></main><script type="module" src="/app.js"></script></html>';
const html=body=>new Response(body,{headers:{"content-type":"text/html;charset=utf-8"}});
const protectionFor=names=>({inquiries:Object.fromEntries(names.map(field=>[field,fields[field]]))});
const tableFor=(stage,nullable)=>sqliteTable("inquiries",{id:integer().primaryKey(),subject:text().notNull(),
  ...Object.fromEntries(stage.plain.map(name=>[name,name==="name"&& !(stage.restore && stage.mirror?.includes(name))?text().notNull():text()])),
  ...(stage.protected.length?{...protectedColumns({nullable}),tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")}:{})});
const validValue=(name,value)=>name==="email"&&value===null || typeof value==="string"&&value.length<=120;
async function body(request){
  const raw=await request.text();
  if(raw.length>16384) throw Error("Request too large");
  return JSON.parse(raw);
}
const owner={subject:"lab-owner",deviceId:"lab-device"};
const scope=()=>sql`1 = 1`;
async function frame(env,stageName,stage){
  const d1=env.LAB_DB;
  const schema={inquiries:tableFor(stage,stageName==="add-email")};
  const table=schema.inquiries, db=drizzle(d1), spec=protectionFor(stage.protected);
  const protection=stage.protected.length?defineProtection(spec,stage.legacy?{mirrorLegacyPlaintext:["inquiries"]}:
    stage.mirror?{mirrorRestoredFields:{inquiries:stage.mirror}}:{}):null;
  const device=stage.protected.length?await d1.prepare("SELECT * FROM lab_device WHERE id = ?").bind(owner.deviceId).first():null;
  const registry={
    configuration:async()=>device&&({vaultId:env.LAB_RUN,publicKey:device.public_key}),
    register:async({vaultId,recordId,enc})=>vaultId===env.LAB_RUN&&Boolean((await d1.prepare(
      "INSERT OR IGNORE INTO lab_record (id,enc) VALUES (?,?)").bind(recordId,enc).run()).meta.changes),
  };
  return {d1,table,db,schema,protection,device,registry};
}
async function snapshot(ctx,stageName,stage,run){
  const {d1,device}=ctx;
  const physical=await d1.prepare("PRAGMA table_info(inquiries)").all();
  const rows=await d1.prepare("SELECT * FROM inquiries ORDER BY id LIMIT 250").all();
  const samples=await Promise.all(rows.results.map(async row=>{
    const protectedParts={}, openParts={};
    let malformed=false;
    if(row.protected_details!=null) try{
      const payload=parseProtectedPayload(JSON.parse(row.protected_details));
      if(payload.format!==fieldFormat || payload.legacy) throw Error();
      for(const [name,part] of Object.entries(payload.fields)){
        protectedParts[name]=part===null?{state:"null"}:{state:"encrypted",fingerprint:(await digest(JSON.stringify(part))).slice(0,16)};
        if(stage.protected.includes(name)&&(!stage.readMirror||!stage.mirror?.includes(name))) openParts[name]=part;
      }
    } catch {malformed=true;}
    const plain=Object.fromEntries(Object.keys(fields).flatMap(name=>!Object.hasOwn(row,name)?[]:[
      [name,{value:row[name],used:!stage.protected.includes(name) || !!stage.readMirror&&stage.mirror.includes(name)}],
    ]));
    return {id:row.id,subject:row.subject,plain,protected:protectedParts,malformed,
      ...(device && Object.keys(openParts).length?{protectedRead:{publicKey:device.public_key,recordId:row.protected_record_id,
        envelope:{format:fieldFormat,fields:openParts},fields:Object.keys(openParts)}}:{}),
      recorded:row.tsuifuda_unprotect_receipt!=null};
  }));
  const count=await d1.prepare("SELECT count(*) AS n FROM inquiries").first();
  const stats={rows:count.n,displayed:samples.length,
    ...Object.fromEntries(stage.protected.map(field=>[field,{pending:samples.filter(row=>!row.protected[field]).length,
      stored:samples.filter(row=>!!row.protected[field]).length}]))};
  return {run,stage:stageName,columns:physical.results.map(x=>({name:x.name,type:x.type,notNull:!!x.notnull})),
    device:!!device,protected:stage.protected,compare:stage.compare??[],restore:!!stage.restore,stats,rows:samples};
}
async function addName(ctx){
  const {d1,registry}=ctx;
  const rows=(await d1.prepare("SELECT id,name,protected_details,protected_record_id FROM inquiries WHERE json_type(protected_details,'$.fields.name') IS NULL ORDER BY id LIMIT 3").all()).results;
  const writer=createProtectedPayloadWriter({fields:["name"],registry});
  let migrated=0,conflicts=0;
  for(const row of rows){
    const original=parseProtectedPayload(JSON.parse(row.protected_details));
    if(original.format!==fieldFormat || original.legacy || typeof row.name!=="string") throw Error("Unexpected source");
    const envelope=await writer(row.protected_record_id,{name:row.name});
    const {meta}=await d1.prepare("UPDATE inquiries SET protected_details=? WHERE id=? AND name=? AND protected_details=? AND protected_record_id=?")
      .bind(JSON.stringify({format:fieldFormat,fields:{...original.fields,...envelope.fields}}),row.id,row.name,row.protected_details,row.protected_record_id).run();
    if(meta.changes===1) migrated++; else conflicts++;
  }
  return {state:rows.length===3?"more":"done",migrated,conflicts};
}
async function contribution(ctx,env,input){
  const {device,d1}=ctx, now=Math.floor(Date.now()/1000);
  if(!device || input.vaultId!==env.LAB_RUN || input.deviceId!==owner.deviceId || input.epoch!==1 ||
    !ident.test(input.recordId??"") || !point.test(input.enc??"") || !ident.test(input.nonce??"") ||
    !/^[a-f0-9]{128}$/.test(input.signature??"") || !Number.isSafeInteger(input.expiresAt) ||
    input.expiresAt<=now || input.expiresAt>now+120) return json({error:"forbidden"},403);
  const proof=await crypto.subtle.importKey("raw",bytes(device.proof),{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  const requestProof=["passkey-vault/threshold-contribution/v2",owner.subject,input.vaultId,input.deviceId,
    input.recordId,input.enc,input.epoch,input.nonce,input.expiresAt];
  if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},proof,bytes(input.signature),enc.encode(JSON.stringify(requestProof)))) return json({error:"forbidden"},403);
  await d1.prepare("DELETE FROM lab_nonce WHERE expires_at <= ?").bind(now).run();
  const registered=await d1.prepare("INSERT OR IGNORE INTO lab_nonce SELECT ?,? FROM lab_record WHERE id=? AND enc=? RETURNING nonce")
    .bind(input.nonce,input.expiresAt,input.recordId,input.enc).first();
  if(!registered) return json({error:"forbidden"},403);
  return json({contribution:makeThresholdContribution(bytes(env.LAB_RELAY_SHARE),input.enc)});
}
async function handle(request,env,profile,selected){
  const url=new URL(request.url);
  if(url.origin!==env.LAB_ORIGIN || !new RegExp("^drizzle-lab-"+profile+"-[a-z0-9-]{3,35}$").test(env.LAB_RUN??"") ||
    !key.test(env.LAB_ACCESS_TOKEN??"") || !key.test(env.LAB_RELAY_SHARE??"") || !point.test(env.LAB_RELAY_PUBLIC??"") || !env.LAB_DB) return json({error:"configuration"},403);
  const cookie=await digest(JSON.stringify(["drizzle-lab-session-v1",env.LAB_ACCESS_TOKEN,env.LAB_RUN,url.origin]));
  const browser=request.headers.get("cookie")?.split(/;\s*/).some(value=>equal(value,"lab_session="+cookie));
  const tool=equal(request.headers.get("authorization"),"Bearer "+env.LAB_ACCESS_TOKEN) && url.pathname.startsWith("/job/");
  if(url.pathname==="/lab.css" && request.method==="GET") return env.LAB_ASSETS.fetch(request);
  if(request.method==="POST" && request.headers.get("origin")!==url.origin) return json({error:"origin"},403);
  if(url.pathname==="/login" && request.method==="POST"){
    const form=await request.formData();
    if(!equal(form.get("token"),env.LAB_ACCESS_TOKEN)) return json({error:"access"},403);
    return new Response(null,{status:303,headers:{location:"/","set-cookie":"lab_session="+cookie+"; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800"+(url.protocol==="https:"?"; Secure":"")}});
  }
  if(!browser && !tool) return url.pathname==="/"&&request.method==="GET"?html(loginPage):json({error:"access"},403);
  const {stage:stageName}=selected, stage=stages[stageName];
  const state=await env.LAB_DB.prepare("SELECT stage,profile FROM lab_state WHERE id=1").first();
  if(!stage || state?.profile!==profile || state.stage!==stageName) return json({error:"stage-mismatch"},409);
  if(url.pathname==="/" && request.method==="GET") return html(page);
  if(url.pathname==="/app.js" && request.method==="GET") return env.LAB_ASSETS.fetch(request);
  const ctx=await frame(env,stageName,stage);
  const {d1,table,db,device,protection,registry,schema}=ctx;
  if(url.pathname==="/state"&&request.method==="GET") return json({...await snapshot(ctx,stageName,stage,env.LAB_RUN),profile});
  if(request.method!=="POST") return json({error:"not-found"},404);
  if(url.pathname==="/enroll" && stage.protected.length){
    const input=await body(request);
    if(device || input.deviceId!==owner.deviceId || input.vaultId!==env.LAB_RUN || !point.test(input.proofKey??"") || !point.test(input.publicShare??"")) return json({error:"enrollment"},409);
    const publicKey=combineThresholdPublicShares(input.publicShare,env.LAB_RELAY_PUBLIC);
    const result=await d1.prepare("INSERT OR IGNORE INTO lab_device (id,proof,public_key) VALUES (?,?,?)").bind(owner.deviceId,input.proofKey,publicKey).run();
    return result.meta.changes===1?json({ok:true}):json({error:"enrollment"},409);
  }
  if(url.pathname==="/api/threshold/session" && device) return json({subject:owner.subject,epoch:1,canApprove:false});
  if(url.pathname==="/api/threshold/contribute" && stage.protected.length) return contribution(ctx,env,await body(request));
  if(url.pathname==="/edit" && browser){
    const {id,op,values}=await body(request);
    if(!Number.isSafeInteger(id) || id<1 || !["create","update"].includes(op) || !values || !Object.keys(values).length ||
      Object.keys(values).some(name=>!["subject","name","email"].includes(name)||!validValue(name,values[name]))) return json({error:"data"},400);
    if(protection){
      if(!device) return json({error:"enroll-first"},409);
      const writer=createProtectedStore({db,schema,protection,registry});
      if(op==="create"){await writer.save(table,{id,...values});return json({ok:true});}
      const result=await writer.update(table,id,values);
      return json(result,result.status==="updated"?200:409);
    }
    if(op==="create"){
      if(["subject","email","name"].some(name=>!Object.hasOwn(values,name))) return json({error:"missing-fields"},400);
      await db.insert(table).values({id,...values});return json({ok:true});
    }
    const edited=await db.update(table).set(values).where(eq(table.id,id)).returning({id:table.id});
    return json({ok:!!edited.length},edited.length?200:404);
  }
  if(url.pathname==="/admin/unprotect" && device && stage.compare){
    const authKey=await crypto.subtle.importKey("raw",bytes(env.LAB_ACCESS_TOKEN),{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
    return createUnprotectionHandler({db,schema,protection,table:"inquiries",fields:stage.compare,publicKey:device.public_key,
      path:url.pathname,origin:url.origin,authKey,campaign:"lab-"+stage.compare.join("-"),
      authorize:(_request,{action})=>stage.restore||["preview","recheck","compare"].includes(action)?owner:null,
      authorizeComparison:()=>true,authorizeRow:()=>true,authorizeRepair:()=>!!stage.restore,authorizeRepairDetail:()=>!!stage.restore,scope})(request);
  }
  if(tool && device){
    const input=await body(request);
    const settings={db,schema,protection,registry,table:"inquiries"};
    if(url.pathname==="/job/preview" && stageName==="add-email") return json(await createPlaintextMigration(settings).preview());
    if(url.pathname==="/job/backfill" && stage.job==="backfill" && input.apply===true)
      return json(stageName==="add-email"?await createPlaintextMigration(settings).runBatch({limit:3}):await addName(ctx));
    if(url.pathname==="/job/verify" && protection){
      const verifier=createMigrationVerifier(settings), definition=await verifier.inspect();
      return json({definition,...await verifier.runBatch({cursor:input.cursor??null,limit:25})});
    }
    if(url.pathname==="/job/draft-restore" && stage.restore)
      return json(await draftUnprotection({...settings,fields:stage.compare}));
    if(url.pathname==="/job/cleanup" && stage.job==="cleanup"){
      const cleanup=createUnprotectionCleanup({...settings,protection:protectionFor(["email","name"]),nextProtection:protection,fields:["email"],scope:scope()});
      return json(await cleanup.runBatch({cursor:input.cursor??null,limit:10,apply:input.apply===true,confirmedCutover:input.confirmedCutover===true}));
    }
  }
  return json({error:"not-found"},404);
}
export function createLabWorker(profile,selected){
  if(!["fresh","existing"].includes(profile)) throw Error("Unknown lab profile");
  return {async fetch(request,env){
    try{return secure(await handle(request,env,profile,selected));}
    catch{return secure(json({error:"lab-operation-failed"},409));}
  }};
}
