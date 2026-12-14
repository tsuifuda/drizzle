import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sqliteTable, integer, text } from "drizzle-orm/sqlite-core";
import { createProtectedPayloadWriter, createProtectedStore, protectedColumns } from "../src/index.mjs";
import { defineProtection } from "../src/fields.mjs";
import { createPlaintextMigration, createMigrationVerifier } from "../src/migration.mjs";
import { createUnprotectionHandler, createUnprotectionCleanup, draftUnprotection } from "../src/unprotect.mjs";
import { combineThresholdPublicShares, makeThresholdContribution } from "@tsuifuda/sdk/threshold";
import { parseProtectedPayload, fieldFormat } from "../src/envelope.mjs";
import { stages } from "./stages.mjs";
import { implementationHelp } from "./implementation.mjs";

const point=/^04[0-9a-f]{128}$/, key=/^[0-9a-f]{64}$/, ident=/^[a-zA-Z0-9_.-]{1,128}$/;
const enc=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,"0")).join("");
const bytes=value=>Uint8Array.from(value.match(/../g),pair=>parseInt(pair,16));
const digest=async value=>hex(await crypto.subtle.digest("SHA-256",enc.encode(value)));
const equal=(a,b)=>{ if(typeof a!=="string"||typeof b!=="string"||a.length!==b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff|=a.charCodeAt(i)^b.charCodeAt(i); return diff===0; };
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json;charset=utf-8"}});
const secure=(response,styleNonce)=>{
  const headers=new Headers(response.headers);
  const widgetStyle=styleNonce && headers.get("content-type")?.startsWith("text/html") ? " 'nonce-"+styleNonce+"'" : "";
  // Keep the Origin on same-origin POSTs while suppressing cross-origin referrers.
  for(const [name,value] of Object.entries({"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY",
    "Referrer-Policy":"same-origin","Content-Security-Policy":"default-src 'none'; script-src 'self'; style-src 'self'"+widgetStyle+"; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"})) headers.set(name,value);
  return new Response(response.body,{status:response.status,headers});
};
const loginPage=(title,intro)=>'<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>'+title+'</title><link rel="stylesheet" href="/lab.css"><main><h1>'+title+'</h1>'+intro+'<form action="/login" method="post"><label>検証用アクセスキー <input name="token" type="password" required autocomplete="off"></label><button>開く</button></form></main></html>';
const page=(title,intro,help,styleNonce)=>`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/lab.css">
<main class="lab-page"><h1>${title}</h1>${intro}${help.setup}<p id="stage"></p>
<div class="lab-workspace" data-guide-width="standard">
<aside id="guide" aria-label="いまの手順">
<header class="guide-desktop-header">
<h2>いまの手順</h2>
<div class="guide-widths" role="group" aria-label="手順の表示幅">
<button type="button" data-guide-option="narrow" aria-pressed="false">狭い</button>
<button type="button" data-guide-option="standard" aria-pressed="true">標準</button>
<button type="button" data-guide-option="wide" aria-pressed="false">広い</button>
</div>
</header>
<details id="guide-disclosure" open>
<summary id="guide-heading" aria-label="いまの手順" title="いまの手順を開閉">
<span class="guide-title">いまの手順</span>
<svg class="guide-open-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M9 5v14m3.5-7h4.5m-1.7-1.7 1.7 1.7-1.7 1.7"/></svg>
<span class="guide-close-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m14 7-5 5 5 5"/></svg></span>
</summary>
<div class="guide-content" tabindex="0" role="region" aria-label="手順と操作へのリンク">
<nav class="guide-jumps" aria-label="操作へ移動"><a href="#schema-heading">テーブル構造</a><a href="#data-heading">保存データ</a><a href="#compare-heading" id="guide-compare-link" hidden>復号・照合</a></nav>
<div id="guide-body"></div></div>
</details></aside>
<div class="lab-operations">
<section class="schema-card" aria-labelledby="schema-heading"><details id="schema-panel">
<summary id="schema-heading"><h2>テーブル構造 <code>inquiries</code></h2></summary>
<div class="schema-card-body">
<div class="scroll"><table class="schema-table"><thead><tr><th scope="col">カラム名</th><th scope="col">型・制約</th><th scope="col">保存データとの対応</th></tr></thead><tbody id="schema"></tbody></table></div>
${help.storage}</div></details></section>
<section aria-labelledby="data-heading"><h2 id="data-heading">保存データ</h2>
<div class="toolbar">
<button id="new" type="button" disabled>新規登録</button><button id="seed" type="button" hidden>サンプルデータを入れる</button><button id="refresh" type="button">DB表示を更新</button>
<button id="register" type="button" hidden>検証用パスキーを登録</button><button id="finish" type="button" hidden>パスキーで設定を完了</button>
<button id="open" type="button" hidden>パスキーで保護項目を開く</button><button id="lock" type="button" hidden>ロックする</button>
</div><p id="status" role="status"></p>
${help.dataBefore}
<div id="editor" class="editor" hidden><h3 id="editor-heading" tabindex="-1"></h3>
<form id="edit" aria-labelledby="editor-heading" autocomplete="off">
<label>件名 <input name="subject" maxlength="120" required placeholder="例：配送予定を確認したい"></label>
<label id="edit-email-mode-field">返信先の種類 <select id="email-mode" name="emailMode"><option value="text">メールアドレスを入力</option><option value="null">NULL（値なし）</option><option value="empty">空文字</option></select></label>
<label id="edit-email-field">返信先メール <input name="email" maxlength="120" inputmode="email" placeholder="例：sample@example.invalid"></label>
<p id="edit-email-locked" class="editor-locked" hidden>返信先メール <strong>ロック中</strong></p>
<label id="edit-name-field">氏名 <input name="name" maxlength="120"></label>
<p id="edit-name-locked" class="editor-locked" hidden>氏名 <strong>ロック中</strong></p>
<p id="editor-help" class="editor-note" hidden>ロック中は、現在の値や未入力かどうかは表示されません。編集するには、保存データの「パスキーで保護項目を開く」を押してから、この行を開き直してください。</p>
<div class="toolbar"><button id="save" type="submit">登録する</button><button id="cancel" type="button">キャンセル</button></div>
<p id="edit-status" class="editor-note" role="status" hidden></p>
</form></div>
<div class="scroll" tabindex="0" role="region" aria-label="問い合わせの保存データ"><table id="rows" class="data-table"></table></div>
${help.data}</section>
<section id="compare" aria-labelledby="compare-heading" hidden><h2 id="compare-heading">復号・照合</h2><tsuifuda-unprotect></tsuifuda-unprotect>
${help.widgetBelow}</section>
</div></div>
</main><script type="module" src="/app.js" nonce="${styleNonce}"></script></html>`;
const html=body=>new Response(body,{headers:{"content-type":"text/html;charset=utf-8"}});
const protectionFor=(names,fields)=>({inquiries:Object.fromEntries(names.map(field=>[field,fields[field]]))});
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
const samples=[
  {subject:"配送予定を確認したい",email:"delivery@example.invalid",name:"サンプル 導子"},
  {subject:"領収書を発行してほしい",email:null,name:"サンプル 領太"},
  {subject:"色を変更したい",email:"",name:"サンプル 彩"},
  {subject:"ギフト包装の相談",email:"gift@example.invalid",name:"サンプル 包"},
  {subject:"注文内容を変更したい",email:"order@example.invalid",name:"サンプル 直"},
  {subject:"返品方法を知りたい",email:"returns@example.invalid",name:"サンプル 返美"},
];
const samplesAvailable="NOT EXISTS (SELECT 1 FROM inquiries WHERE protected_record_id GLOB 'lab-sample-*') AND EXISTS (SELECT 1 FROM lab_state WHERE id=1 AND profile='fresh' AND stage='both-protected')";
async function canSeed(d1){
  return Boolean((await d1.prepare("SELECT "+samplesAvailable+" AS available").first()).available);
}
async function seedFresh(ctx){
  const {d1,registry}=ctx;
  if(!await canSeed(d1))return json({added:0});
  const seal=createProtectedPayloadWriter({fields:["email","name"],registry});
  const values=[];
  for(const [index,{subject,email,name}] of samples.entries()){
    const recordId="lab-sample-"+(index+1);
    values.push(subject,recordId,JSON.stringify(await seal(recordId,{email,name})));
  }
  // Insert the whole sample in one write. A repeated click or concurrent manual
  // registration cannot duplicate samples or overwrite an existing inquiry.
  const placeholders=samples.map(()=>"(?,?,?)").join(",");
  const result=await d1.prepare("WITH sample(subject,record_id,details) AS (VALUES "+placeholders+") "+
    "INSERT INTO inquiries (subject,protected_record_id,protected_details) "+
    "SELECT subject,record_id,details FROM sample WHERE "+samplesAvailable).bind(...values).run();
  return json({added:result.meta.changes});
}

async function frame(env,stageName,stage,setup,labVaultId){
  const d1=env.LAB_DB, fields=setup.fullProtection.inquiries;
  const first=stageName===setup.firstProtectedStage;
  const schema=first?setup.schema:stageName==="plain"?setup.plaintextSchema:{inquiries:tableFor(stage,false)};
  const table=schema.inquiries, db=drizzle(d1);
  const protection=first?setup.protection:stage.protected.length?defineProtection(protectionFor(stage.protected,fields),
    stage.mirror?{mirrorRestoredFields:{inquiries:stage.mirror}}:{}):null;
  const device=stage.protected.length?await d1.prepare("SELECT * FROM lab_device WHERE id = ?").bind(owner.deviceId).first():null;
  const registry={
    configuration:async()=>device&&({vaultId:labVaultId,publicKey:device.public_key}),
    register:async({vaultId,recordId,enc})=>vaultId===labVaultId&&Boolean((await d1.prepare(
      "INSERT OR IGNORE INTO lab_record (id,enc) VALUES (?,?)").bind(recordId,enc).run()).meta.changes),
  };
  return {d1,table,db,schema,protection,device,registry,fields,labVaultId};
}
async function snapshot(ctx,stageName,stage,run){
  const {d1,device,fields,labVaultId}=ctx;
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
  return {run,vaultId:labVaultId,stage:stageName,columns:physical.results.map(x=>({name:x.name,type:x.type,notNull:!!x.notnull,primaryKey:!!x.pk})),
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
  const {device,d1,labVaultId}=ctx, now=Math.floor(Date.now()/1000);
  if(!device || input.vaultId!==labVaultId || input.deviceId!==owner.deviceId || input.epoch!==1 ||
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
async function handle(request,env,profile,selected,setup,styleNonce){
  const title=profile==="fresh"?"Tsuifuda の Drizzle ORM プラグイン：新規アプリに導入":"Tsuifuda の Drizzle ORM プラグイン：既存アプリに導入";
  const [scenario, tryIt, learn]=profile==="fresh"
    ? ['架空の通販ショップに問い合わせ窓口を新設する想定です。','問い合わせを1件登録。件名はそのまま読めて、返信先メールと氏名はDBに暗号文で保存され、パスキーで読めることを確かめます。','Drizzleで保護する項目を指定し、保存時の暗号化と画面での復号を分ける方法が分かります。']
    : ['架空の通販ショップで、平文の問い合わせ16件を使って対応中という想定です。','問い合わせの追加・編集を続けながら既存データを暗号化し、復号して元の値と照合します。切り替え後はメールだけを平文に戻し、氏名は保護したままにできます。','既存データをまとめて変換し、照合後に切り替え、必要な項目だけ暗号化を解除する手順が分かります。'];
  const intro='<p>'+scenario+'</p><ul><li><strong>試せること：</strong>'+tryIt+'</li><li><strong>学べること：</strong>'+learn+'</li></ul>';
  const url=new URL(request.url);
  const service="drizzle-lab-"+profile;
  const acceptsOrigin=env.LAB_ORIGIN?url.origin===env.LAB_ORIGIN:
    url.protocol==="https:" && new RegExp("^"+service+"\\.[a-z0-9-]+\\.workers\\.dev$").test(url.hostname);
  if(!acceptsOrigin || (env.LAB_RUN!==service && !new RegExp("^"+service+"-[a-z0-9-]{3,35}$").test(env.LAB_RUN??"")) ||
    !key.test(env.LAB_ACCESS_TOKEN??"") || !key.test(env.LAB_RELAY_SHARE??"") || !point.test(env.LAB_RELAY_PUBLIC??"") || !env.LAB_DB) return json({error:"configuration"},403);
  const cookie=await digest(JSON.stringify(["drizzle-lab-session-v1",env.LAB_ACCESS_TOKEN,env.LAB_RUN,url.origin]));
  const browser=request.headers.get("cookie")?.split(/;\s*/).some(value=>equal(value,"lab_session="+cookie));
  const tool=equal(request.headers.get("authorization"),"Bearer "+env.LAB_ACCESS_TOKEN) && url.pathname.startsWith("/job/");
  if(url.pathname==="/lab.css" && request.method==="GET") return env.LAB_ASSETS.fetch(request);
  if(request.method==="POST"){
    const origin=request.headers.get("origin");
    const site=request.headers.get("sec-fetch-site");
    // Browser-controlled Fetch Metadata can identify same-origin POSTs with no usable Origin.
    const sameOrigin=origin===url.origin || ((origin===null || origin==="null") && site==="same-origin");
    if(!sameOrigin || (site!==null && site!=="same-origin"))return json({error:"origin"},403);
  }
  if(url.pathname==="/login" && request.method==="POST"){
    const form=await request.formData();
    if(!equal(form.get("token"),env.LAB_ACCESS_TOKEN)) return json({error:"access"},403);
    return new Response(null,{status:303,headers:{location:"/","set-cookie":"lab_session="+cookie+"; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800"+(url.protocol==="https:"?"; Secure":"")}});
  }
  if(!browser && !tool) return url.pathname==="/"&&request.method==="GET"?html(loginPage(title,intro)):json({error:"access"},403);
  const {stage:stageName}=selected, stage=stages[stageName];
  const state=await env.LAB_DB.prepare("SELECT * FROM lab_state WHERE id=1").first();
  if(!stage || state?.profile!==profile || state.stage!==stageName) return json({error:"stage-mismatch"},409);
  if(url.pathname==="/" && request.method==="GET") return html(page(title,intro,implementationHelp(profile),styleNonce));
  if(url.pathname==="/app.js" && request.method==="GET") return env.LAB_ASSETS.fetch(request);
  // Existing enrollments retain their original vault identity. A new D1 gets a fresh identity,
  // so an earlier enrollment stored at the same origin cannot occupy the current browser slot.
  if(state.vault_nonce!=null && !/^[a-f0-9]{32}$/.test(state.vault_nonce))return json({error:"configuration"},403);
  const labVaultId=state.vault_nonce ? env.LAB_RUN+"-"+state.vault_nonce : env.LAB_RUN;
  const ctx=await frame(env,stageName,stage,setup,labVaultId);
  const {d1,table,db,device,protection,registry,schema}=ctx;
  if(url.pathname==="/state"&&request.method==="GET"){
    const seedAvailable=profile==="fresh" && stageName==="both-protected" && !!device && await canSeed(d1);
    return json({...await snapshot(ctx,stageName,stage,env.LAB_RUN),profile,seedAvailable});
  }
  if(request.method!=="POST") return json({error:"not-found"},404);
  if(url.pathname==="/enroll" && stage.protected.length){
    const input=await body(request);
    if(device || input.deviceId!==owner.deviceId || input.vaultId!==labVaultId || !point.test(input.proofKey??"") || !point.test(input.publicShare??"")) return json({error:"enrollment"},409);
    const publicKey=combineThresholdPublicShares(input.publicShare,env.LAB_RELAY_PUBLIC);
    const result=await d1.prepare("INSERT OR IGNORE INTO lab_device (id,proof,public_key) VALUES (?,?,?)").bind(owner.deviceId,input.proofKey,publicKey).run();
    return result.meta.changes===1?json({ok:true}):json({error:"enrollment"},409);
  }
  if(url.pathname==="/api/threshold/session" && device) return json({subject:owner.subject,epoch:1,canApprove:false});
  if(url.pathname==="/api/threshold/contribute" && stage.protected.length) return contribution(ctx,env,await body(request));
  if(url.pathname==="/seed" && browser && profile==="fresh" && stageName==="both-protected"){
    return device?seedFresh(ctx):json({error:"enroll-first"},409);
  }
  if(url.pathname==="/edit" && browser){
    const {id,op,values}=await body(request);
    if(!["create","update"].includes(op) || (op==="create"?id!==undefined:(!Number.isSafeInteger(id)||id<1)) ||
      !values || Object.getPrototypeOf(values)!==Object.prototype || !Object.keys(values).length ||
      Object.keys(values).some(name=>!["subject","name","email"].includes(name)||!validValue(name,values[name]))) return json({error:"data"},400);
    if(op==="create" && ["subject","email","name"].some(name=>!Object.hasOwn(values,name)))
      return json({error:"missing-fields"},400);
    if(protection){
      if(!device) return json({error:"enroll-first"},409);
      const writer=createProtectedStore({db,schema,protection,registry});
      if(op==="create"){
        const {recordId}=await writer.save(table,values);
        const [saved]=await db.select({id:table.id}).from(table).where(eq(table.protectedRecordId,recordId));
        return saved?json({ok:true,id:saved.id}):json({error:"not-found"},409);
      }
      const result=await writer.update(table,id,values);
      return json(result,result.status==="updated"?200:409);
    }
    if(op==="create"){
      const [saved]=await db.insert(table).values(values).returning({id:table.id});
      return json({ok:true,id:saved.id});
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
      const cleanup=createUnprotectionCleanup({...settings,protection:protectionFor(["email","name"],ctx.fields),nextProtection:protection,fields:["email"],scope:scope()});
      return json(await cleanup.runBatch({cursor:input.cursor??null,limit:10,apply:input.apply===true,confirmedCutover:input.confirmedCutover===true}));
    }
  }
  return json({error:"not-found"},404);
}
export function createLabWorker(profile,selected,setup){
  if(!["fresh","existing"].includes(profile)) throw Error("Unknown lab profile");
  return {async fetch(request,env){
    // Allow only the widget's nonce-bearing inline stylesheet, not arbitrary inline CSS.
    const styleNonce=new URL(request.url).pathname==="/" && request.method==="GET" ?
      hex(crypto.getRandomValues(new Uint8Array(16))) : null;
    try{return secure(await handle(request,env,profile,selected,setup,styleNonce),styleNonce);}
    catch{return secure(json({error:"lab-operation-failed"},409));}
  }};
}
