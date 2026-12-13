import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createThresholdShare } from "@tsuifuda/sdk/threshold";
import { migrationFor, stageNames, reviewedStages } from "./stages.mjs";

const shared=dirname(fileURLToPath(import.meta.url)), root=resolve(shared,"..");
const dir=process.cwd(), profile=basename(dir);
const data=resolve(dir,".local"), config=resolve(data,"wrangler.json"), persist=resolve(data,"d1");
const prefix="drizzle-lab-"+profile+"-";
const slugRule=/^[a-z0-9][a-z0-9-]{2,34}$/;
const otherProfile=profile==="existing"?"fresh":"existing";
const read=async file=>JSON.parse(await readFile(file,"utf8"));
const write=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+"\n",{mode:0o600});
const stageFile=resolve(dir,"stage.json"), version="4.171.0";
const hex=bytes=>Buffer.from(bytes).toString("hex");
function run(command,args,cwd=root){
  const r=spawnSync(command,args,{cwd,stdio:"inherit"});
  if(r.error)throw r.error;
  if(r.status!==0)throw Error(command+" failed ("+r.status+")");
}
function git(...args){
  const r=spawnSync("git",args,{cwd:root,encoding:"utf8"});
  if(r.status!==0)throw Error("Git check failed");
  return r.stdout.trim();
}
function wrangler(...args){run("npm",["exec","--yes","--package=wrangler@"+version,"--","wrangler",...args,"--config",config]);}
function checkRemote(c){
  const branch=git("branch","--show-current");
  if(branch!=="test/drizzle-lab-"+c.name.slice(prefix.length))throw Error("This lab requires the matching test/drizzle-lab-<run> branch");
  if(git("status","--porcelain","--",".",":(exclude)lab/"+otherProfile+"/")) {
    throw Error("Commit this project and shared changes before deploying; the other project can remain uncommitted");
  }
  if(!c.workers_dev)throw Error("Run configure-remote with the disposable D1 ID first");
}
const validateRemote=(origin,name)=>origin.origin===origin.href.slice(0,-1) &&
  origin.protocol==="https:" && new RegExp("^"+name+"\\.[a-z0-9-]+\\.workers\\.dev$").test(origin.hostname);
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const [command,...args]=process.argv.slice(2);
async function main(){
  if(!["fresh","existing"].includes(profile)||dir!==resolve(shared,profile)) {
    throw Error("Move into lab/fresh or lab/existing and run node ../cli.mjs");
  }
  if(command==="init"){
    const [slug,port=profile==="existing"?"8788":"8789"]=args;
    const stage=await read(stageFile);
    if(!slugRule.test(slug??"") || !/^[0-9]{4,5}$/.test(port) || +port>65535 ||
        stage.stage!==(profile==="existing"?"plain":"both-protected"))
      throw Error("Start from this project's initial stage: init RUN [PORT]");
    try{await access(config);throw Error("An existing run is configured; retain its secrets or use a new worktree");}
    catch(e){if(e.code!=="ENOENT")throw e;}
    const runId=prefix+slug, pair=createThresholdShare();
    await mkdir(data,{recursive:true,mode:0o700});
    const secrets={LAB_ACCESS_TOKEN:hex(randomBytes(32)),LAB_RELAY_SHARE:pair.secret};
    await write(resolve(data,"secrets.json"),secrets);
    await writeFile(resolve(data,".dev.vars"),Object.entries(secrets).map(([k,v])=>k+"="+v).join("\n")+"\n",{mode:0o600});
    await write(config,{name:runId,main:"../worker.mjs",compatibility_date:"2026-12-09",workers_dev:false,preview_urls:false,
      assets:{binding:"LAB_ASSETS",directory:"../.assets",run_worker_first:true,html_handling:"none",not_found_handling:"none"},
      vars:{LAB_RUN:runId,LAB_ORIGIN:"http://127.0.0.1:"+port,LAB_RELAY_PUBLIC:pair.publicShare},
      d1_databases:[{binding:"LAB_DB",database_name:runId,database_id:randomUUID(),migrations_dir:"../migrations"}]});
    console.log(runId+" initialized locally. No Cloudflare resources created.");
    return;
  }
  if(command==="advance"){
    const [next,...flags]=args, before=await read(stageFile), previous=before.stage;
    if(!stageNames.includes(next) || flags.some(flag=>flag!=="--confirmed") ||
       (reviewedStages.has(next) && !flags.includes("--confirmed")))throw Error("Review the checklist before this transition and provide --confirmed where required");
    const sql=migrationFor(previous,next,profile), number=String(stageNames.indexOf(next)+1).padStart(4,"0");
    await writeFile(resolve(dir,"migrations",number+"_"+next+".sql"),sql,{flag:"wx"});
    await write(stageFile,{...before,stage:next});
    console.log("Staged "+next+". Review SQL and commit this project's stage.json and migrations together.");
    return;
  }
  if(command==="stages"){console.log(stageNames.join("\n"));return;}
  const c=await read(config);
  if(c.name!==c.vars?.LAB_RUN || !c.name?.startsWith(prefix) || !slugRule.test(c.name.slice(prefix.length)) ||
     c.main!=="../worker.mjs" || c.assets?.directory!=="../.assets" || c.preview_urls!==false ||
     c.d1_databases?.length!==1 || c.d1_databases[0].migrations_dir!=="../migrations" ||
     c.d1_databases[0].binding!=="LAB_DB"||c.d1_databases[0].database_name!==c.name||!uuid.test(c.d1_databases[0].database_id)) {
    throw Error("Invalid isolated lab configuration for "+profile);
  }
  let other;
  try { other=await read(resolve(shared,otherProfile,".local/wrangler.json")); }
  catch(error){if(error.code!=="ENOENT")throw error;}
  const otherDatabase=other?.d1_databases?.[0]?.database_id;
  if(otherDatabase===c.d1_databases[0].database_id)throw Error("The lab projects must use different D1 databases");
  if(command==="configure-remote"){
    const [url,id]=args, origin=new URL(url);
    if(!validateRemote(origin,c.name)||(!uuid.test(id??"")||id===otherDatabase))throw Error("Use https://"+c.name+".<account>.workers.dev and the disposable D1 database UUID");
    c.vars.LAB_ORIGIN=origin.origin;c.workers_dev=true;c.d1_databases[0].database_id=id;
    await write(config,c);console.log("Cloudflare bindings configured locally. Review the Worker and D1 names before deploying.");return;
  }
  if(command==="access-key"){
    console.log((await read(resolve(data,"secrets.json"))).LAB_ACCESS_TOKEN);return;
  }
  if(command==="apply"){
    if(args.length!==1 || !["--local","--remote"].includes(args[0]))throw Error("Choose exactly one: --local or --remote");
    if(args[0]==="--remote")checkRemote(c);
    wrangler("d1","migrations","apply","LAB_DB",args[0],...(args[0]==="--local"?["--persist-to",persist]:[]));return;
  }
  if(command==="dev"){
    const url=new URL(c.vars.LAB_ORIGIN);
    if(c.workers_dev||url.hostname!=="127.0.0.1")throw Error("Local config required");
    run(process.execPath,[resolve(shared,"build.mjs"),profile]);
    wrangler("dev","--local","--ip","127.0.0.1","--port",url.port,"--persist-to",persist);return;
  }
  if(command==="deploy"){
    checkRemote(c);
    if(!validateRemote(new URL(c.vars.LAB_ORIGIN),c.name))throw Error("Not a disposable lab origin");
    run(process.execPath,[resolve(shared,"build.mjs"),profile]);
    wrangler("deploy","--no-autoconfig","--secrets-file",resolve(data,"secrets.json"));return;
  }
  if(command==="job"){
    const [name,...flags]=args;
    if(!["preview","backfill","verify","draft-restore","cleanup"].includes(name) ||
      flags.some(flag=>!["--apply","--confirmed"].includes(flag)) ||
      (name==="backfill"&&!flags.includes("--apply")) ||
      (name==="cleanup"&&flags.includes("--apply")&&!flags.includes("--confirmed")))throw Error("Use an explicit reviewed job");
    const secrets=await read(resolve(data,"secrets.json"));
    let cursor=null, pages=0, result;
    do{
      const response=await fetch(c.vars.LAB_ORIGIN+"/job/"+name,{method:"POST",redirect:"error",headers:{
        authorization:"Bearer "+secrets.LAB_ACCESS_TOKEN,origin:c.vars.LAB_ORIGIN,"content-type":"application/json"
      },body:JSON.stringify({cursor,apply:flags.includes("--apply"),confirmedCutover:flags.includes("--confirmed")})});
      result=await response.json();
      console.log(JSON.stringify(result));
      if(!response.ok || result.state==="blocked")throw Error("Lab job blocked");
      cursor=result.cursor??null;
      if(++pages>200)throw Error("Job limit reached; inspect results before retrying");
    }while(cursor!==null);
    return;
  }
  throw Error("Use stages, init, configure-remote, access-key, advance, apply, dev, deploy, or job");
}
try{await main();}catch(e){console.error(e.message);process.exitCode=1;}
