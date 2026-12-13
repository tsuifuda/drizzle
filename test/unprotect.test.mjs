import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { createProtectedPayloadWriter, createProtectedStore, protectedColumns } from "@tsuifuda/drizzle";
import { openProtectedFields } from "@tsuifuda/drizzle/browser";
import { createUnprotectionHandler, draftUnprotection } from "@tsuifuda/drizzle/unprotect";
import { combineThresholdPublicShares,createThresholdShare,makeThresholdContribution,openThresholdRecord } from "@tsuifuda/sdk/threshold";

test("approved terminal restores selected fields in batches without replacing conflicting data or touching ciphertext", async () => {
  const origin="https://local.example.invalid", endpoint=origin+"/admin/tsuifuda-unprotect", dbRaw=new DatabaseSync(":memory:");
  try {
    dbRaw.exec("CREATE TABLE contacts (tenant TEXT NOT NULL, id INTEGER NOT NULL, protected_record_id TEXT NOT NULL, protected_details TEXT NOT NULL, PRIMARY KEY (tenant,id))");
    const db=drizzle(async (query,params,method) => {
      const stmt=dbRaw.prepare(query);
      if (method==="run") {stmt.run(...params);return {rows:[]};}
      return {rows:stmt.all(...params).map(row=>Object.values(row))};
    });
    const base={tenant:text().notNull(),id:integer().notNull(),...protectedColumns({nullable:false})};
    const make=columns=>sqliteTable("contacts",columns,t=>[primaryKey({columns:[t.tenant,t.id]})]);
    const encrypted=make(base);
    const protection={contacts:{email:{type:"text",nullable:true},score:{type:"integer",nullable:false},notes:{type:"text",nullable:false}}};
    const draft=await draftUnprotection({db,schema:{encrypted},protection,table:"contacts",fields:["email","score"]});
    assert.deepEqual(draft.statements,[
      'ALTER TABLE "contacts" ADD COLUMN "email" TEXT;',
      'ALTER TABLE "contacts" ADD COLUMN "score" INTEGER;',
      'ALTER TABLE "contacts" ADD COLUMN "tsuifuda_unprotect_receipt" TEXT;',
    ]);
    assert.equal(dbRaw.prepare("SELECT count(*) AS n FROM pragma_table_info('contacts')").get().n,4);
    for(const sql of draft.statements) dbRaw.exec(sql);
    const contacts=make({...base,email:text(),score:integer(),tsuifudaUnprotectReceipt:text("tsuifuda_unprotect_receipt")});
    const first=createThresholdShare(),second=createThresholdShare();
    const publicKey=combineThresholdPublicShares(first.publicShare,second.publicShare), permitted=new Map();
    const seal=createProtectedPayloadWriter({fields:["email","score","notes"],registry:{
      configuration:async()=>({vaultId:"tenant-test",publicKey}),register:async x=>{permitted.set(x.recordId,x.enc);return true;},
    }});
    const insert=dbRaw.prepare("INSERT INTO contacts (tenant,id,protected_record_id,protected_details) VALUES(?,?,?,?)");
    for(let i=1;i<=7;i++){
      const id="fixture-"+i;
      insert.run(i===7?"B":"A",i,id,JSON.stringify(await seal(id,{email:i===1?null:i===2?"":"fixture@example.invalid",score:i,notes:"not selected"})));
    }
    const before=dbRaw.prepare("SELECT protected_details FROM contacts ORDER BY id").all();
    const authKey=await crypto.subtle.generateKey({name:"HMAC",hash:"SHA-256",length:256},false,["sign","verify"]);
    let device="test-device", allowRow=true, allowCompare=true, allowRepair=true;
    const settings={db,schema:{contacts},protection,table:"contacts",fields:["email","score"],
      authKey,campaign:"local-restore",publicKey,origin,
      authorize:request=>request.headers.get("x-fixture-admin")==="yes"?{subject:"test-admin",deviceId:device}:null,
      authorizeComparison:()=>allowCompare,
      authorizeRepair:(_request,{ids})=>allowRepair && ids.tenant==="A",
      authorizeRow:(_request,{ids})=>allowRow&&ids.tenant==="A",
      scope:()=>eq(contacts.tenant,"A"),
    };
    let handle=createUnprotectionHandler(settings);
    const run=async (input,opts={})=>{
      const output=await handle(new Request(endpoint,{method:"POST",headers:{origin:opts.origin??origin,"content-type":"application/json",
        "x-fixture-admin":opts.admin??"yes"},body:JSON.stringify(input)}));
      assert.equal(output.headers.get("cache-control"),"no-store");
      return {status:output.status,...await output.json()};
    };
    assert.equal((await run({action:"preview"},{admin:"no"})).status,403);
    assert.equal((await run({action:"preview"},{origin:"https://other.invalid"})).status,403);
    const expectPreview=async(pending,done,review)=>{
      const preview=await run({action:"preview"});
      assert.deepEqual(preview,{status:200,table:"contacts",fields:["email","score"],partial:true,pending,done,review,canCompare:true,cursor:null});
    };
    await expectPreview(6,0,0);
    const initial=await run({action:"next"});
    assert.equal(initial.status,200);
    assert.equal(initial.rows.length,5);
    assert.deepEqual(Object.keys(initial.rows[0].envelope.fields),["email","score"]);
    assert.equal(typeof initial.checkpoint,"string");
    assert.equal((await run({action:"next",checkpoint:initial.checkpoint})).rows[0].ids.id,6);
    assert.equal((await run({action:"recheck",checkpoint:initial.checkpoint})).status,403);
    assert.doesNotMatch(JSON.stringify(initial),/not selected|fixture@example.invalid/);
    const realSession={open:(key,id,envelope)=>{
      assert.equal(permitted.get(id),envelope.enc);
      return openThresholdRecord(key,id,envelope,first.secret,makeThresholdContribution(second.secret,envelope.enc));
    }};
    const toWrite=async job=>({action:"write",ids:job.ids,ticket:job.ticket,expires:job.expires,
      values:await openProtectedFields(realSession,{publicKey,recordId:job.recordId,envelope:job.envelope},["email","score"])});
    const NULL=await toWrite(initial.rows[0]);
    device="other-device";assert.equal((await run(NULL)).error,"conflict");device="test-device";
    allowRow=false;assert.equal((await run(NULL)).status,403);allowRow=true;
    assert.equal((await run({...NULL,values:{email:null,score:"1"}})).status,400);
    assert.equal((await run(NULL)).state,"done");
    assert.equal(dbRaw.prepare("SELECT email,score FROM contacts WHERE tenant='A' AND id=1").get().email,null);
    assert.equal((await run(NULL)).error,"already-processed");
    await expectPreview(5,1,0);
    const restarted=await run({action:"next"});
    assert.equal(restarted.rows.length,4);
    const stale=await toWrite(restarted.rows[0]);
    dbRaw.exec("UPDATE contacts SET email='different' WHERE tenant='A' AND id=2");
    assert.equal((await run(stale)).error,"conflict");
    const conflict=await run({action:"next"});
    assert.equal((await run(await toWrite(conflict.rows[0]))).error,"conflict");
    dbRaw.exec("UPDATE contacts SET email=NULL WHERE tenant='A' AND id=2");
    for(const job of restarted.rows) assert.equal((await run(await toWrite(job))).state,"done");
    assert.equal(dbRaw.prepare("SELECT email FROM contacts WHERE tenant='A' AND id=2").get().email,"");
    const tail=await run({action:"next",cursor:restarted.cursor});
    assert.equal(tail.rows.length,1);
    assert.equal((await run(await toWrite(tail.rows[0]))).state,"done");
    const audit=await run({action:"audit"});
    assert.deepEqual(audit.rows,[]);assert.equal(audit.pending,0);
    assert.equal((await run({action:"audit",cursor:audit.cursor})).pending,0);
    assert.deepEqual(dbRaw.prepare("SELECT protected_details FROM contacts ORDER BY id").all(),before);
    assert.equal(dbRaw.prepare("SELECT score FROM contacts WHERE tenant='B'").get().score,null);
    await expectPreview(0,6,0);
    assert.deepEqual((await run({action:"next"})).rows,[]);
    dbRaw.exec("UPDATE contacts SET score=900 WHERE tenant='A' AND id=1");
    await expectPreview(0,5,1);
    assert.equal((await run({action:"audit"})).error,"conflict");

    const snapshot=dbRaw.prepare("SELECT * FROM contacts ORDER BY id").all();
    const compare=job=>toWrite(job).then(request=>({...request,action:"compare"}));
    assert.equal((await run({action:"recheck"},{admin:"no"})).status,403);
    assert.equal((await run({action:"recheck"},{origin:"https://other.invalid"})).status,403);
    allowRow=false;
    assert.equal((await run({action:"recheck"})).status,403);
    assert.equal((await run({action:"preview"})).status,403);
    allowRow=true;
    allowCompare=false;
    assert.equal((await run({action:"preview"})).canCompare,false);
    assert.equal((await run({action:"recheck"})).status,403);
    allowCompare=true;
    const firstPage=await run({action:"recheck"});
    assert.equal(firstPage.rows.length,5);
    assert.doesNotMatch(JSON.stringify(firstPage),/not selected|fixture@example.invalid|"plain"/);
    const mismatch=await compare(firstPage.rows[0]);
    assert.equal((await run(mismatch)).state,"different");
    allowCompare=false;assert.equal((await run(mismatch)).status,403);allowCompare=true;
    dbRaw.exec("UPDATE contacts SET score=901 WHERE tenant='A' AND id=1");
    assert.equal((await run(mismatch)).error,"conflict");
    dbRaw.exec("UPDATE contacts SET score=900 WHERE tenant='A' AND id=1");
    assert.equal((await run({...mismatch,action:"write"})).error,"conflict");
    assert.equal((await run({...NULL,action:"compare"})).error,"conflict");
    device="other-device";assert.equal((await run(mismatch)).error,"conflict");device="test-device";
    allowRow=false;assert.equal((await run(mismatch)).status,403);allowRow=true;
    for (const job of firstPage.rows.slice(1)) assert.equal((await run(await compare(job))).state,"match");
    const lastPage=await run({action:"recheck",cursor:firstPage.cursor});
    assert.equal(lastPage.rows.length,1);
    assert.equal((await run(await compare(lastPage.rows[0]))).state,"match");
    assert.deepEqual(dbRaw.prepare("SELECT * FROM contacts ORDER BY id").all(),snapshot);

    // A read ticket must not authorize a write even when the row is pending.
    for (let i=8;i<=28;i++) insert.run("A",i,"fixture-2",snapshot[1].protected_details);
    const statusPage=await run({action:"preview"});
    assert.equal(statusPage.pending+statusPage.done+statusPage.review,25);
    const statusTail=await run({action:"preview",cursor:statusPage.cursor});
    assert.deepEqual([statusTail.pending,statusTail.done,statusTail.review,statusTail.cursor],[2,0,0,null]);
    const pendingPage=await run({action:"recheck",cursor:{tenant:"A",id:7}});
    const pendingCheck=await compare(pendingPage.rows[0]);
    assert.equal((await run(pendingCheck)).state,"different");
    assert.equal((await run({...pendingCheck,action:"write"})).error,"conflict");
    assert.equal(dbRaw.prepare("SELECT score FROM contacts WHERE id=8").get().score,null);

    const compared=await run(mismatch);
    assert.deepEqual(compared.repair.fields,["score"]);
    assert.equal((await run(pendingCheck)).repair,undefined);
    allowRepair=false;
    assert.equal((await run(mismatch)).repair,undefined);
    const repair={...mismatch,...compared.repair,action:"repair",confirm:true};
    assert.equal((await run(repair)).status,403);
    allowRepair=true;
    assert.equal((await run({...repair,confirm:false})).status,400);
    assert.equal((await run({...repair,expires:Date.now()-1})).status,400);
    assert.equal((await run({...repair,ids:{tenant:"B",id:7}})).error,"conflict");
    assert.equal((await run({...repair,values:{email:null,score:42}})).error,"conflict");
    assert.equal((await run({...repair,ticket:mismatch.ticket,expires:mismatch.expires})).error,"conflict");
    device="other-device";assert.equal((await run(repair)).error,"conflict");device="test-device";
    dbRaw.exec("UPDATE contacts SET score=902 WHERE tenant='A' AND id=1");
    assert.equal((await run(repair)).error,"conflict");
    assert.equal(dbRaw.prepare("SELECT score FROM contacts WHERE id=1").get().score,902);
    const beforeRepair=dbRaw.prepare("SELECT * FROM contacts WHERE id<>1 ORDER BY id").all();
    const latestCompare=await compare((await run({action:"recheck"})).rows[0]);
    const latestRepair={...latestCompare,...(await run(latestCompare)).repair,action:"repair",confirm:true};
    assert.equal((await run(latestRepair)).state,"done");
    assert.equal((await run(latestRepair)).error,"conflict");
    assert.equal(dbRaw.prepare("SELECT score FROM contacts WHERE id=1").get().score,1);
    assert.deepEqual(dbRaw.prepare("SELECT * FROM contacts WHERE id<>1 ORDER BY id").all(),beforeRepair);
    assert.deepEqual(dbRaw.prepare("SELECT protected_details FROM contacts WHERE id<=7 ORDER BY id").all(),before);
    assert.equal((await run({action:"audit"})).pending,0);

    dbRaw.exec("UPDATE contacts SET email='current@example.invalid', score=77 WHERE tenant='A' AND id=1");
    let allowDetail=true;
    handle=createUnprotectionHandler({...settings,authorizeRepairDetail:()=>allowDetail});
    const candidate=await compare((await run({action:"recheck"})).rows[0]);
    const changesBefore=dbRaw.prepare("SELECT * FROM contacts ORDER BY id").all();
    const flagged=await run(candidate);
    assert.deepEqual(flagged.repair.current,{email:"current@example.invalid",score:77});
    const bookmark=flagged.repair.resume;
    assert.match(bookmark,/^[a-f0-9]+$/);
    const open=async token=>run({action:"resume-row",resume:token});
    assert.equal((await open(bookmark)).state,"ready");
    assert.equal((await open(bookmark.slice(0,-2)+(bookmark.endsWith("00")?"ff":"00"))).status,403);
    device="other-device";assert.equal((await open(bookmark)).status,403);device="test-device";
    const renewed=await compare(await open(bookmark));
    const issue=await run({...renewed,resume:bookmark});
    assert.deepEqual(issue.repair.current,flagged.repair.current);
    assert.equal(issue.repair.resume,bookmark);
    assert.equal((await run({...renewed,resume:bookmark,values:{...renewed.values,score:45}})).error,"conflict");

    assert.deepEqual(dbRaw.prepare("SELECT * FROM contacts ORDER BY id").all(),changesBefore);
    const apply={...candidate,...flagged.repair,action:"repair",confirm:true};
    assert.equal((await run({...apply,action:"repair-detail"})).status,400);
    assert.equal((await run({...apply,confirm:false})).status,400);
    allowDetail=false;
    const denied=await run(candidate);
    assert.equal(denied.repair,undefined);
    assert.doesNotMatch(JSON.stringify(denied),/current@example.invalid/);
    assert.equal((await run(apply)).status,403);
    allowDetail=true;
    dbRaw.exec("UPDATE contacts SET score=78 WHERE tenant='A' AND id=1");
    assert.equal((await run(apply)).error,"conflict");
    assert.equal(dbRaw.prepare("SELECT score FROM contacts WHERE id=1").get().score,78);
    assert.equal((await open(bookmark)).state,"changed");
    dbRaw.exec("UPDATE contacts SET score=77 WHERE tenant='A' AND id=1");
    assert.equal((await run(apply)).state,"done");
    assert.equal((await open(bookmark)).state,"done");

    // An existing single-signature receipt still identifies a completed row for the same scope.
    const originalRow=dbRaw.prepare("SELECT * FROM contacts WHERE id=6").get();
    const oldReceipt=Buffer.from(await crypto.subtle.sign("HMAC",authKey,new TextEncoder().encode(JSON.stringify([
      "receipt-v1","contacts",settings.campaign,publicKey,[["email","text",true],["score","integer",false]],["A",6],
      originalRow.protected_record_id,originalRow.protected_details,[originalRow.email,originalRow.score],
    ])))).toString("hex");
    const setMarker=dbRaw.prepare("UPDATE contacts SET tsuifuda_unprotect_receipt=? WHERE id=6");
    setMarker.run(oldReceipt);
    assert.equal((await run({action:"preview"})).done,6);
    setMarker.run(originalRow.tsuifuda_unprotect_receipt);

    // Run a second subset on the same rows and receipt column. Neither job owns the other fields.
    handle=createUnprotectionHandler({...settings,fields:["score"],campaign:"score-only"});
    const part=(await run({action:"next"})).rows[0];
    assert.deepEqual(Object.keys(part.envelope.fields),["score"]);
    assert.equal((await run({action:"write",ids:part.ids,ticket:part.ticket,expires:part.expires,values:{score:1,email:null}})).status,400);
    assert.equal((await run({action:"write",ids:part.ids,ticket:part.ticket,expires:part.expires,values:{score:1}})).state,"done");
    const marker=dbRaw.prepare("SELECT tsuifuda_unprotect_receipt AS receipt FROM contacts WHERE id=1").get().receipt;
    assert.equal(Object.keys(JSON.parse(marker)).length,2);
    handle=createUnprotectionHandler(settings);
    assert.equal((await run({action:"preview"})).done,6);

    // Cut over just email and score. Ordinary writes use plaintext columns for those
    // fields, while using the original row and vault to encrypt and open notes.
    const store=createProtectedStore({db,schema:{contacts},protection:{contacts:{notes:protection.contacts.notes}},registry:{
      configuration:async()=>({vaultId:"tenant-test",publicKey}),register:async x=>{permitted.set(x.recordId,x.enc);return true;},
    }});
    const changed=await store.update(contacts,{tenant:"A",id:1},{notes:"new protected value"});
    assert.equal(changed.status,"updated");
    const changedRow=dbRaw.prepare("SELECT * FROM contacts WHERE id=1").get();
    const oldEnvelope=JSON.parse(before[0].protected_details), nextEnvelope=JSON.parse(changedRow.protected_details);
    assert.deepEqual(nextEnvelope.fields.email,oldEnvelope.fields.email);
    assert.deepEqual(nextEnvelope.fields.score,oldEnvelope.fields.score);
    assert.equal(changedRow.email,null);
    assert.deepEqual(await openProtectedFields(realSession,{publicKey,recordId:changedRow.protected_record_id,envelope:nextEnvelope},["notes"]),
      {notes:"new protected value"});
    // Changing only the unselected field doesn't invalidate either existing receipt.
    assert.equal((await run({action:"preview"})).done,6);
    handle=createUnprotectionHandler({...settings,fields:["score"],campaign:"score-only"});
    assert.equal((await run({action:"preview"})).done,1);
    const newRecord=await store.save(contacts,{tenant:"A",id:29,email:"plaintext after cutover",score:42,notes:"still protected"});
    const newRow=dbRaw.prepare("SELECT * FROM contacts WHERE id=29").get();
    assert.equal(newRow.email,"plaintext after cutover");
    assert.deepEqual(Object.keys(JSON.parse(newRow.protected_details).fields),["notes"]);
    assert.deepEqual(await openProtectedFields(realSession,{publicKey,recordId:newRecord.recordId,envelope:JSON.parse(newRow.protected_details)},["notes"]),
      {notes:"still protected"});
  } finally { dbRaw.close(); }
});
