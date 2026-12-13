
import { createThresholdBrowserClient, createThresholdBrowserStore } from "@tsuifuda/sdk/browser";
import { openProtectedFields } from "../src/browser.mjs";
import { registerUnprotectWidget } from "../src/unprotect-widget.mjs";
import { stageGuide } from "./guide.mjs";
registerUnprotectWidget();
const $=selector=>document.querySelector(selector);
const report=message=>$("#status").textContent=message;
const api=async(path,data)=>{
  const response=await fetch(path,data===undefined?{}:{
    method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)
  });
  const value=await response.json();
  if(!response.ok) throw Error(value.error);
  return value;
};
const devices=createThresholdBrowserStore(), client=createThresholdBrowserClient({devices});
let current,binding,pending,unlock,widgetReady=false;
const show=value=>value===null?"NULL":value===""?'空文字 ""':String(value);
const cell=(tr,value,heading=false)=>{
  const el=document.createElement(heading?"th":"td");el.textContent=value;tr.append(el);return el;
};
function render(opened=new Map()){
  const table=$("#rows");table.replaceChildren();
  const header=table.createTHead().insertRow();
  for(const label of ["ID","件名","メール｜DB状態","氏名｜DB状態","アプリが読むメール","アプリが読む氏名","解除の記録"])cell(header,label,true);
  const body=table.createTBody();
  for(const row of current.rows){
    const tr=body.insertRow();cell(tr,row.id);cell(tr,row.subject);
    for(const key of ["email","name"]){
      const part=row.protected[key], plain=row.plain[key];
      const saved=part?.state==="encrypted"?"暗号文 "+part.fingerprint:part?.state==="null"?"保護値 NULL":"暗号文なし";
      cell(tr,(plain?"平文 "+show(plain.value):"平文カラムなし")+" / "+(row.malformed?"保存形式エラー":saved));
    }
    for(const key of ["email","name"]){
      const value=opened.get(row.id);
      cell(tr,row.plain[key]?.used?show(row.plain[key].value):value&&Object.hasOwn(value,key)?show(value[key]):
        row.protected[key]?"パスキーで表示":"未変換");
    }
    cell(tr,row.recorded?"あり":"なし");
  }
}
function drawGuide(){
  const guide=stageGuide(current.stage,current.profile,location.protocol==="https:");
  const panel=$("#guide-body");
  panel.replaceChildren();
  const heading=document.createElement("h3");
  heading.textContent=guide.route+" "+guide.progress+"： "+guide.title;
  panel.append(heading);
  const ordered=document.createElement("ol");
  ordered.className="guide-steps";
  const add=(list,item)=>{
    const li=document.createElement("li");
    list.append(li);
    if(typeof item==="string"){li.textContent=item;return;}
    const label=document.createElement("p"), row=document.createElement("div"), command=document.createElement("code"), copy=document.createElement("button");
    label.textContent=item.label; command.textContent=item.command; copy.textContent="コピー";
    copy.type="button"; row.className="guide-command"; row.append(command,copy);li.append(label,row);
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(item.command);copy.textContent="コピー済み";}
      catch{copy.textContent="文字を選択してコピー";}
    };
  };
  guide.steps.forEach(item=>add(ordered,item));
  panel.append(ordered);
  const review=document.createElement("fieldset");
  review.className="guide-check";
  const legend=document.createElement("legend");
  legend.textContent="確認できたらチェック";
  review.append(legend);panel.append(review);
  const next=document.createElement("div"), note=document.createElement("p");
  next.className="guide-next";
  panel.append(note,next);
  const key=["drizzle-lab-guide-v1",current.run,current.profile,current.stage,location.origin].join("|");
  const checked=new Set();
  try{for(const idx of JSON.parse(sessionStorage.getItem(key)||"[]"))checked.add(idx);}catch{}
  const update=()=>{
    const complete=guide.checks.every((_,index)=>checked.has(index));
    note.textContent=guide.next ? (complete?"次へ進むコマンドはMacの lab/"+current.profile+"/ で実行します。GitHubへのプッシュは不要です。":
      "合格条件をすべて確認すると、次の段階のコマンドが表示されます。") :
      (complete?"最終チェックを確認しました。実施内容と結果を記録して終了してください。":"上の条件を確認してから結果を記録してください。");
    next.hidden=!complete||!guide.next;
  };
  guide.checks.forEach((condition,index)=>{
    const label=document.createElement("label"), box=document.createElement("input"), text=document.createElement("span");
    box.type="checkbox";
    box.checked=checked.has(index);
    text.textContent=condition;label.append(box,text);review.append(label);
    box.onchange=()=>{
      if(box.checked)checked.add(index);else checked.delete(index);
      try{sessionStorage.setItem(key,JSON.stringify([...checked]));}catch{}
      update();
    };
  });
  if(guide.next){
    const title=document.createElement("h3"), commands=document.createElement("ol");
    title.textContent="次の段階： "+guide.next;
    commands.className="guide-steps";
    guide.commands.forEach(item=>add(commands,item));next.append(title,commands);
    const after=document.createElement("p");
    after.textContent="反映後、このページを再読み込みします。チェックは進行を助ける印で、照合や承認を代行しません。";
    next.append(after);
  }
  update();
}

async function refresh(){
  current=await api("/state");
  drawGuide();
  $("#stage").textContent=current.run+" / "+current.stage+" / "+current.stats.rows+"件（表示 "+current.stats.displayed+"件）";
  $("#columns").textContent=current.columns.map(col=>col.name+" "+col.type+(col.notNull?" NOT NULL":"")).join(" ｜ ");
  binding={vaultId:current.run,deviceId:"lab-device",label:"Drizzle 移行検証 "+current.run};
  render();
  $("#device").hidden=!current.protected.length;
  $("#register").hidden=current.device;
  $("#open").hidden=!current.device;
  $("#compare").hidden=!(current.device&&current.compare.length);
  if(current.device&&current.protected.length){
    if(!await devices.getDevice(binding)){report("このブラウザには検証用パスキーの設定がありません。登録したブラウザを使ってください。");$("#open").disabled=true;return;}
    unlock=await client.prepareUnlock(binding);
    $("#open").disabled=false;
    if(current.compare.length&&!widgetReady){
      widgetReady=true;
      await document.querySelector("tsuifuda-unprotect").configure({
        endpoint:"/admin/unprotect",language:"ja",prepareUnlock:()=>client.prepareUnlock(binding)
      });
    }
  }
}
async function finish(enrollment){
  await api("/enroll",enrollment);
  $("#finish").hidden=true;await refresh();report("検証用パスキーを設定しました。");
}
function action(selector,fn){
  const el=$(selector);
  el.onclick=async()=>{el.disabled=true;try{await fn();}catch(e){report("操作できません: "+e.message);}finally{el.disabled=false;}};
}
action("#refresh",async()=>{await refresh();report("DB表示を更新しました。");});
action("#register",async()=>{
  pending=await devices.beginInitialEnrollment(binding,navigator.credentials);
  if(pending.state==="ready")await finish(pending.enrollment);else $("#finish").hidden=false;
});
action("#finish",async()=>finish(await pending.finish()));
action("#open",async()=>{
  if(!unlock) return;
  const session=await unlock();
  try{
    const opened=new Map();
    for(const row of current.rows)if(row.protectedRead)opened.set(row.id,await openProtectedFields(session,row.protectedRead,row.protectedRead.fields));
    render(opened);report("この画面で保護項目を表示しました。");
  }finally{session.close();}
});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&current)render();});
$("#edit").onsubmit=async event=>{
  event.preventDefault();
  const op=event.submitter?.value, form=new FormData(event.currentTarget), values={};
  for(const name of ["subject","email","name"]){
    const value=form.get(name);
    if(typeof value==="string" && (op==="create" || value.trim() || name==="email"&&form.has("emailEmpty")))values[name]=value;
  }
  if(form.has("emailNull"))values.email=null;
  try{await api("/edit",{id:Number(form.get("id")),op,values});await refresh();report("問い合わせを保存しました。");}
  catch(e){report("保存できません: "+e.message);}
};
refresh().catch(e=>report("読み込みに失敗しました: "+e.message));
