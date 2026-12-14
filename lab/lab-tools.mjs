import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createThresholdShare } from "@tsuifuda/sdk/threshold";
import { migrationFor, stageNames, reviewedStages } from "./stages.mjs";

const shared=dirname(fileURLToPath(import.meta.url));
const dir=process.cwd(), profile=basename(dir);
const initial=profile==="fresh"?"both-protected":"plain", port=profile==="fresh"?"8789":"8788";
const name="drizzle-lab-"+profile, localOrigin="http://localhost:"+port;
const data=resolve(dir,".local"), stageFile=resolve(dir,"stage.json");
const read=async file=>JSON.parse(await readFile(file,"utf8"));
const write=(file,value,exclusive=false)=>writeFile(file,JSON.stringify(value,null,2)+"\n",{mode:0o600,flag:exclusive?"wx":"w"});
const [command,...args]=process.argv.slice(2);
const workerURL=value=>{
  const url=new URL(value);
  if(url.origin!==url.href.slice(0,-1)||url.protocol!=="https:"||
      !new RegExp("^"+name+"\\.[a-z0-9-]+\\.workers\\.dev$").test(url.hostname))throw Error("Expected the "+name+" workers.dev URL");
  return url.origin;
};
const secretFile=remote=>resolve(data,remote?"remote-secrets.json":"local-secrets.json");
async function secrets(remote,{allowCreate=false}={}){
  const file=secretFile(remote);
  try{return await read(file);}catch(error){if(error.code!=="ENOENT")throw error;}
  if(!allowCreate)throw Error("The lab keys are missing. Restore them; do not replace the key for an enrolled test device.");
  const pair=createThresholdShare(), value={
    LAB_ACCESS_TOKEN:randomBytes(32).toString("hex"),LAB_RELAY_SHARE:pair.secret,LAB_RELAY_PUBLIC:pair.publicShare,
  };
  await mkdir(data,{recursive:true,mode:0o700});
  try{await write(file,value,true);return value;}catch(error){if(error.code==="EEXIST")return read(file);throw error;}
}
async function main(){
  if(!["fresh","existing"].includes(profile)||dir!==resolve(shared,profile))throw Error("Run from lab/fresh or lab/existing");
  if(command==="stages"){console.log(stageNames.slice(stageNames.indexOf(initial)).join("\n"));return;}
  const {stage}=await read(stageFile);
  if(command==="advance"){
    const [next,...flags]=args;
    if(!stageNames.includes(next) || flags.some(flag=>flag!=="--confirmed") ||
        (reviewedStages.has(next) && !flags.includes("--confirmed")))throw Error("Review the checklist and pass --confirmed where required");
    const sql=migrationFor(stage,next,profile), number=String(stageNames.indexOf(next)+1).padStart(4,"0");
    await writeFile(resolve(dir,"migrations",number+"_"+next+".sql"),sql,{flag:"wx"});
    await write(stageFile,{stage:next});
    console.log("Staged "+next+". Review SQL and commit stage.json and migrations together.");return;
  }
  if(command==="access-key" && (args.length===0 || (args.length===1&&args[0]==="--local"))){
    const local=args.length===1;
    const keys=await secrets(!local,{allowCreate:true});
    if(local){
      const vars={...keys,LAB_ORIGIN:localOrigin};
      await writeFile(resolve(dir,".dev.vars"),Object.entries(vars).map(([key,value])=>key+"="+value).join("\n")+"\n",{mode:0o600});
    }
    console.log(keys.LAB_ACCESS_TOKEN);return;
  }
  if(command==="job"){
    const [target,job,...flags]=args;
    if(!["preview","backfill","verify","draft-restore","cleanup"].includes(job) ||
      flags.some(flag=>!["--apply","--confirmed"].includes(flag)) ||
      (job==="backfill"&&!flags.includes("--apply")) ||
      (job==="cleanup"&&flags.includes("--apply")&&!flags.includes("--confirmed")))throw Error("Use an explicit reviewed job");
    const remote=target!=="--local";
    const origin=remote?workerURL(target):localOrigin;
    const keys=await secrets(remote);
    let cursor=null, pages=0, result;
    do{
      const response=await fetch(origin+"/job/"+job,{method:"POST",redirect:"error",headers:{
        authorization:"Bearer "+keys.LAB_ACCESS_TOKEN,origin,"content-type":"application/json"
      },body:JSON.stringify({cursor,apply:flags.includes("--apply"),confirmedCutover:flags.includes("--confirmed")})});
      result=await response.json();
      console.log(JSON.stringify(result));
      if(!response.ok || result.state==="blocked")throw Error("Lab job blocked");
      cursor=result.cursor??null;
      if(++pages>200)throw Error("Job limit reached; inspect results before retrying");
    }while(cursor!==null);
    return;
  }
  throw Error("These tools only handle lab access keys and testing fixtures. Use Wrangler for Cloudflare operations.");
}
try{await main();}catch(error){console.error(error.message);process.exitCode=1;}
