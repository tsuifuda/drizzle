import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { stageGuide } from "./guide.mjs";
import { migrationFor, stageNames } from "./stages.mjs";

for(const profile of ["fresh","existing"]){
  const stages=profile==="fresh"?stageNames.slice(stageNames.indexOf("both-protected")):stageNames;
  for(const [index,stage] of stages.entries()){
    const current=stageGuide(stage,profile,true,"https://example.invalid","ja");
    const next=stages[index+1];
    assert.ok(current.appChange && current.steps.length && current.checks.length,profile+"/"+stage);
    assert.ok(current.steps.filter(step=>step.command).every(step=>step.app && step.label),profile+"/"+stage);
    if(next){
      assert.ok(current.commands.every(command=>command.app && command.label),profile+"/"+next);
      assert.ok(current.commands[0].command.startsWith("npm run advance -- "+next));
      assert.match(current.commands[0].label,/Lab 専用・DB はまだ変更しません/);
      assert.match(current.commands[1].label,/コミットは不要/);
      const ddl = /(?:CREATE TABLE|ALTER TABLE|DROP TABLE) inquiries/.test(migrationFor(stage,next,profile));
      const migration = current.commands.find(item=>item.command==="npm run db:migrate:remote");
      if(ddl){
        assert.match(migration.app,/レビューしたマイグレーションを対象 DB に適用/);
        assert.doesNotMatch(migration.label,/進行状態だけ/);
      }else{
        assert.match(migration.app,/DB (の変更は不要|は変更しません)/);
        assert.match(migration.label,/進行状態だけ.*問い合わせの値やカラムは変更しません/);
      }
    }else{
      assert.deepEqual(current.commands,[]);
    }
  }
}
assert.match(stageGuide("both-protected","fresh",true,undefined,"ja").appChange,/設定済み/);
assert.match(stageGuide("restore-email","fresh",true,undefined,"ja").appChange,/schema\.ts.*tsuifuda_unprotect_receipt.*protection\.ts.*admin\/tsuifuda-unprotect.*復号して照合/);
assert.match(stageGuide("read-email","fresh",true,undefined,"ja").commands[0].app,/protection\.ts.*メールだけを外し/);
const restoreName=stageGuide("email-plain","fresh",true,undefined,"ja").commands[0];
assert.match(restoreName.app,/schema\.ts.*name: text\(\).*protection\.ts.*二重書き/);
assert.match(restoreName.label,/DB を変更しません.*管理画面で復号・保存して照合/);
assert.equal(restoreName.command,"npm run advance -- restore-name --confirmed");
assert.match(stageGuide("add-name","existing",true,undefined,"ja").appChange,/初回変換 CLI は使わず/);

for(const stage of stageNames){
  const guide=stageGuide(stage,"existing",true,"https://example.invalid");
  assert.doesNotMatch(JSON.stringify(guide),/[ぁ-んァ-ヶ一-龯]/,stage);
}
assert.match(stageGuide("restore-email","fresh",true).commands[2].app,/No database change/);
assert.match(stageGuide("restore-email","fresh",true).commands[2].label,/without changing any inquiry values or columns/);

const shared=fileURLToPath(new URL(".",import.meta.url));
const root=await mkdtemp(join(tmpdir(),"drizzle-lab-tools-"));
const lab=join(root,"lab");
const npm=(profile,args,status=0)=>{
  const proc=spawnSync("npm",args,{cwd:join(lab,profile),encoding:"utf8"});
  assert.equal(proc.status,status,proc.stderr||proc.stdout);
  return proc.stdout.trim();
};
try{
  await mkdir(lab);
  await symlink(fileURLToPath(new URL("../node_modules",import.meta.url)),join(root,"node_modules"),"dir");
  for(const file of ["lab-tools.mjs","stages.mjs"])await cp(join(shared,file),join(lab,file));
  for(const profile of ["fresh","existing"]){
    await mkdir(join(lab,profile));
    for(const file of ["stage.json","package.json"])await cp(join(shared,profile,file),join(lab,profile,file));
    const key=npm(profile,["run","--silent","access:key"]);
    const local=npm(profile,["run","--silent","access:key","--","--local"]);
    assert.match(key,/^[a-f0-9]{64}$/);
    assert.notEqual(key,local);
    assert.equal(npm(profile,["run","--silent","access:key"]),key);
    assert.equal(JSON.parse(await readFile(join(lab,profile,".local/remote-secrets.json"))).LAB_ACCESS_TOKEN,key);
    assert.match(await readFile(join(lab,profile,".dev.vars"),"utf8"),/LAB_ORIGIN=http:\/\/localhost:878[89]/);
    npm(profile,["run","job","--","https://tsuifuda.example.invalid","preview"],1);
  }
  console.log("Lab-only tools: access keys stay stable and isolated, and jobs reject unrelated sites.");
}finally{ await rm(root,{recursive:true,force:true}); }
