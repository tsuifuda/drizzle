import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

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
