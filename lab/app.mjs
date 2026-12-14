
import { createThresholdBrowserClient, createThresholdBrowserStore } from "@tsuifuda/sdk/browser";
import { openProtectedFields } from "../src/browser.mjs";
import { registerUnprotectWidget } from "../src/unprotect-widget.mjs";
import { stageGuide } from "./guide.mjs";
registerUnprotectWidget();
const $=selector=>document.querySelector(selector);
const guideWorkspace=$(".lab-workspace");
const widthOptions=[...document.querySelectorAll("[data-guide-option]")];
for(const option of widthOptions){
  option.onclick=()=>{
    guideWorkspace.dataset.guideWidth=option.dataset.guideOption;
    for(const other of widthOptions)other.setAttribute("aria-pressed",String(other===option));
  };
}
const desktopGuide=matchMedia("(min-width: 1050px)");
const syncGuideLayout=()=>{if(desktopGuide.matches)$("#guide-disclosure").open=true;};
desktopGuide.addEventListener("change",syncGuideLayout);
syncGuideLayout();
const revealSchema=hash=>{
  if(hash!=="#schema-heading"&&hash!=="#implementation-schema")return;
  $("#schema-panel").open=true;
  if(hash==="#implementation-schema")$("#implementation-schema").open=true;
};
for(const link of document.querySelectorAll('a[href="#schema-heading"],a[href="#implementation-schema"]')){
  link.addEventListener("click",()=>revealSchema(link.hash));
}
window.addEventListener("hashchange",()=>revealSchema(location.hash));
revealSchema(location.hash);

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
let current,binding,pending,unlock,widgetReady=false, activeSession=null, openGeneration=0, isOpen=false;
let opened=new Map(), editor=null, saving=false;
const form=$("#edit");
const field=name=>form.elements.namedItem(name);
const show=value=>value===null?"NULL":value===""?'空文字 ""':String(value);
const cell=(tr,value,heading=false)=>{
  const el=document.createElement(heading?"th":"td");
  el.textContent=value;tr.append(el);
  if(heading)el.scope="col";
  return el;
};
const dataHeading={
  id:"ID", subject:"件名", emailDb:"メール｜DB状態", nameDb:"氏名｜DB状態",
  emailValue:"アプリで読むメール", nameValue:"アプリで読む氏名", receipt:"平文に戻した記録", action:"操作",
};
const columnMap={
  id:{hint:"問い合わせを識別する番号。新規登録時に自動で付きます。",targets:["id"]},
  subject:{hint:"そのまま読める問い合わせの件名。",targets:["subject"]},
  email:{hint:"返信先メールの平文カラム。",targets:["emailDb"]},
  name:{hint:"氏名の平文カラム。",targets:["nameDb"]},
  protected_record_id:{hint:"暗号文を問い合わせにひもづける内部ID。表示しません。",targets:[]},
  protected_details:{hint:"保護対象の暗号文を格納するカラム。保存データでは項目ごとの格納状態と暗号文の指紋を表示します。",targets:["emailDb","nameDb"]},
  tsuifuda_unprotect_receipt:{hint:"暗号化していた値を平文カラムに書き戻した結果の照合記録。",targets:["receipt"]},
};
function renderSchema(){
  const body=$("#schema");body.replaceChildren();
  for(const col of current.columns){
    const tr=body.insertRow();
    const title=document.createElement("th"), code=document.createElement("code");
    title.scope="row";code.textContent=col.name;title.append(code);tr.append(title);
    cell(tr,[col.type,col.primaryKey?"PRIMARY KEY":null,col.notNull?"NOT NULL":null].filter(Boolean).join(" · "));
    const explanation=cell(tr,""), mapping=columnMap[col.name];
    if(!mapping){explanation.textContent="画面には表示しません。";continue;}
    const targets=col.name==="protected_details"?mapping.targets.filter(target=>{
      const key=target==="emailDb"?"email":"name";
      return current.protected.includes(key)||current.rows.some(row=>Object.hasOwn(row.protected,key));
    }):mapping.targets;
    for(const target of targets){
      const link=document.createElement("a");
      link.href="#data-col-"+target;link.textContent=dataHeading[target];link.className="column-link";explanation.append(link);
    }
    const note=document.createElement("span");
    note.textContent=mapping.hint;note.className="column-note";explanation.append(note);
  }
}
function render(){
  const table=$("#rows");table.replaceChildren();
  const header=table.createTHead().insertRow();
  for(const [key,label] of Object.entries(dataHeading))cell(header,label,true).id="data-col-"+key;
  const body=table.createTBody();
  if(!current.rows.length){
    const empty=cell(body.insertRow(),"問い合わせはまだありません。「新規登録」から追加できます。");
    empty.colSpan=Object.keys(dataHeading).length;return;
  }
  for(const row of current.rows){
    const tr=body.insertRow();tr.id="inquiry-"+row.id;cell(tr,row.id);cell(tr,row.subject);
    for(const key of ["email","name"]){
      const part=row.protected[key], plain=row.plain[key];
      const saved=part?.state==="encrypted"?"暗号文 "+part.fingerprint:part?.state==="null"?"保護値 NULL":"暗号文なし";
      cell(tr,(plain?"平文 "+show(plain.value):"平文カラムなし")+" / "+(row.malformed?"保存形式エラー":saved));
    }
    const values=opened.get(row.id);
    for(const key of ["email","name"]){
      cell(tr,row.plain[key]?.used?show(row.plain[key].value):values&&Object.hasOwn(values,key)?show(values[key]):
        row.protected[key]?"ロック中":"未変換");
    }
    cell(tr,row.recorded?"あり":"なし");
    const edit=document.createElement("button");
    edit.type="button";edit.textContent="編集";edit.setAttribute("aria-label","問い合わせ #"+row.id+" を編集");
    edit.disabled=current.protected.length>0&&!current.device;
    edit.onclick=()=>startEditor(row);
    cell(tr,"").append(edit);
  }
}
function syncToolbar(){
  $("#new").disabled=!current || (current.protected.length>0&&!current.device);
  $("#seed").hidden=!current?.seedAvailable;
  $("#open").hidden=!current?.protected.length || !current.device || isOpen;
  $("#open").disabled=!unlock;
  $("#lock").hidden=!isOpen;
}
function closeEditor({focus=false}={}){
  const target=editor?.id;
  editor=null;form.reset();$("#editor").hidden=true;$("#edit-status").hidden=true;$("#edit-status").textContent="";
  if(focus)(target===undefined?$("#new"):document.querySelector("#inquiry-"+target+" button"))?.focus();
}
function emailControl(){
  const text=field("email"), mode=field("emailMode");
  text.disabled=mode.disabled||mode.value!=="text";
  text.required=!text.disabled;
}
function startEditor(row){
  if(saving)return;
  closeEditor();
  const initial={subject:row?.subject??""};
  const values=row&&opened.get(row.id);
  const readable=(name)=>row?.plain[name]?.used ? row.plain[name].value : values?.[name];
  if(row)for(const name of ["email","name"]){
    const value=readable(name);
    if(value!==undefined)initial[name]=value;
  }
  editor={id:row?.id,initial,fromReveal:!!values};
  field("subject").value=initial.subject;
  field("name").value=initial.name??"";
  field("name").disabled=!!row&&!Object.hasOwn(initial,"name");
  field("name").required=!field("name").disabled;
  field("email").value=initial.email??"";
  field("emailMode").value=initial.email===null?"null":initial.email===""?"empty":"text";
  field("emailMode").disabled=!!row&&!Object.hasOwn(initial,"email");
  emailControl();
  const nameLocked=field("name").disabled, emailLocked=field("emailMode").disabled;
  $("#edit-email-mode-field").hidden=$("#edit-email-field").hidden=emailLocked;
  $("#edit-email-locked").hidden=!emailLocked;
  $("#edit-name-field").hidden=nameLocked;
  $("#edit-name-locked").hidden=!nameLocked;
  $("#editor-help").hidden=!(nameLocked||emailLocked);
  $("#editor-heading").textContent=row?"問い合わせ #"+row.id+" を編集":"問い合わせを新規登録";
  $("#save").textContent=row?"変更を保存":"登録する";
  $("#editor").hidden=false;
  $("#editor-heading").focus();
}
function lockValues(message){
  ++openGeneration;
  activeSession?.close();activeSession=null;opened.clear();isOpen=false;
  if(editor?.fromReveal)closeEditor();
  if(current)render();
  syncToolbar();
  if(message)report(message);
}
function drawGuide(){
  const guide=stageGuide(current.stage,current.profile,location.protocol==="https:",location.origin);
  const panel=$("#guide-body");
  panel.replaceChildren();
  const heading=document.createElement("h3");
  heading.textContent=guide.progress ? guide.route+" "+guide.progress+"： "+guide.title : guide.title;
  panel.append(heading);
  const appChange=(parent,text)=>{
    const paragraph=document.createElement("p"), label=document.createElement("strong");
    label.textContent="自分のアプリでやること：";
    const steps=text.match(/[①②③][^①②③]+/g);
    if(!steps){
      paragraph.append(label,text);
      parent.append(paragraph);
      return;
    }
    paragraph.append(label);
    const list=document.createElement("ol");
    list.className="guide-steps";
    for(const step of steps){
      const item=document.createElement("li");
      item.textContent=step.slice(1).trim();
      list.append(item);
    }
    parent.append(paragraph,list);
  };
  const appPaths=document.createElement("p");
  appPaths.textContent="以下の src/ と migrations/ は導入先の配置例です。既存アプリでは同じ役割のファイルを編集します。";
  panel.append(appPaths);
  appChange(panel,guide.appChange);
  const labTitle=document.createElement("h3");
  labTitle.textContent="Lab で試す";
  panel.append(labTitle);
  const ordered=document.createElement("ol");
  ordered.className="guide-steps";
  const add=(list,item)=>{
    const li=document.createElement("li");
    list.append(li);
    if(typeof item==="string"){li.textContent=item;return;}
    const label=document.createElement("p"), row=document.createElement("div"), command=document.createElement("code"), copy=document.createElement("button");
    if(item.app){
      const app=document.createElement("p"), title=document.createElement("strong"), lab=document.createElement("strong");
      title.textContent="自分のアプリ：";
      lab.textContent="Lab では：";
      app.append(title,item.app);
      label.append(lab,item.label);
      li.append(app);
    }else label.textContent=item.label;
    command.textContent=item.command; copy.textContent="コピー";
    copy.type="button"; row.className="guide-command"; row.append(command,copy);li.append(label,row);
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(item.command);copy.textContent="コピー済み";}
      catch{copy.textContent="文字を選択してコピー";}
    };
  };
  guide.steps.forEach(item=>add(ordered,item));
  panel.append(ordered);
  const reviewTitle=document.createElement("h3"), review=document.createElement("ul");
  reviewTitle.textContent=guide.next ? "次に進む前に確認すること" : "最後に確認すること";
  review.className="guide-steps";
  guide.checks.forEach(condition=>add(review,condition));
  panel.append(reviewTitle,review);
  const next=document.createElement("div"), note=document.createElement("p");
  next.className="guide-next";
  if(guide.optionalUnprotect){
    const optional=document.createElement("details"), summary=document.createElement("summary");
    optional.className="implementation";
    optional.id="guide-optional-unprotect";
    summary.textContent="任意：暗号化を解除する";
    const overview=document.createElement("p");
    overview.textContent="解除すると、選んだ項目を D1 の平文カラムで管理し、以後は表示にパスキーが不要になります。一時的に画面で開く操作とは別です。まずメールだけを解除し、氏名は保護したままにします。続けて氏名も解除できます。";
    const sequence=document.createElement("p");
    sequence.textContent="平文カラムを用意 → パスキーで復号して保存 → 全件照合 → アプリを平文に切り替え → 不要な暗号文を削除。最初のコマンドは SQL と設定を用意するだけで、DB の変更や復号は行いません。";
    optional.append(summary,overview,sequence,note,next);
    panel.append(optional);
  }else panel.append(note,next);
  note.textContent=guide.optionalUnprotect
    ? "新規導入の検証は、上の確認までで完了です。解除も試す場合は、ターミナルで lab/fresh/ から下のコマンドを実行します。"
    : guide.next
      ? "上の条件を確認したら、ターミナルで lab/"+current.profile+"/ から次のコマンドを実行します。GitHub へのプッシュは不要です。"
      : "上の条件を確認したら、実施内容と結果を記録します。";
  if(guide.next){
    const title=document.createElement("h3"), commands=document.createElement("ol");
    title.textContent="次の段階： "+guide.next;
    commands.className="guide-steps guide-lab-commands";
    guide.commands.forEach(item=>add(commands,item));
    const restart=location.protocol==="https:"?"デプロイが成功したら":"ローカル Worker を再起動したら";
    add(commands,restart+"、このページをブラウザで再読み込みし、「"+guide.next+"」が表示されることを確認します。画面は自動では切り替わりません。");
    next.append(title);
    const labNote=document.createElement("p"), labLabel=document.createElement("strong");
    labLabel.textContent="Lab のコピペ手順：";
    labNote.append(labLabel,"各コマンドの前に、実アプリで行う作業と、Lab が代わりに用意するものを示します。");
    next.append(labNote,commands);
    const after=document.createElement("p");
    after.textContent="不一致やエラーが残っている場合は、次に進まないでください。";
    next.append(after);
  }
}

async function refresh(){
  lockValues();
  current=await api("/state");
  drawGuide();
  $("#stage").textContent=current.run+" / "+current.stage+" / "+current.stats.rows+"件（表示 "+current.stats.displayed+"件）";
  binding={vaultId:current.vaultId,deviceId:"lab-device",label:"Drizzle 検証 "+current.run};
  unlock=null;
  renderSchema();render();syncToolbar();
  $("#register").hidden=!(current.protected.length&&!current.device);
  $("#compare").hidden=!(current.device&&current.compare.length);
  $("#guide-compare-link").hidden=$("#compare").hidden;
  if(current.device&&current.protected.length){
    if(!await devices.getDevice(binding)){report("このブラウザには検証用パスキーの設定がありません。登録したブラウザを使ってください。");return;}
    unlock=await client.prepareUnlock(binding);
    syncToolbar();
    if(current.compare.length&&!widgetReady){
      widgetReady=true;
      await document.querySelector("tsuifuda-unprotect").configure({
        endpoint:"/admin/unprotect",language:"ja",styleNonce:document.querySelector('script[src="/app.js"]').nonce,
        prepareUnlock:()=>client.prepareUnlock(binding)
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
  el.onclick=async()=>{el.disabled=true;try{await fn();}catch(e){report("操作できません: "+e.message);}finally{el.disabled=false;if(selector==="#open")syncToolbar();}};
}
action("#refresh",async()=>{if(saving)return;closeEditor();await refresh();report("DB表示を更新しました。");});
action("#register",async()=>{
  pending=await devices.beginInitialEnrollment(binding,navigator.credentials);
  if(pending.state==="ready")await finish(pending.enrollment);else $("#finish").hidden=false;
});
action("#finish",async()=>finish(await pending.finish()));
action("#seed",async()=>{
  if(saving || editor){report("編集中の内容を保存するか、フォームを閉じてから操作してください。");return;}
  saving=true;
  try{
    const {added}=await api("/seed",{});
    await refresh();
    report(added?"架空の問い合わせを "+added+"件追加しました。":"サンプルはすでに追加されています。");
  }finally{saving=false;}
});
action("#open",async()=>{
  if(!unlock || saving)return;
  const generation=++openGeneration;
  const session=await unlock();
  try{
    if(generation!==openGeneration||document.hidden)return;
    activeSession=session;
    const revealed=new Map();
    for(const row of current.rows){
      if(generation!==openGeneration)return;
      if(row.protectedRead)revealed.set(row.id,await openProtectedFields(session,row.protectedRead,row.protectedRead.fields));
    }
    if(generation!==openGeneration||document.hidden)return;
    opened=revealed;isOpen=true;render();syncToolbar();
    if(editor?.id!==undefined&&!editor.fromReveal)report("保護項目を表示しました。フォームで保護項目も編集する場合は、行の「編集」を開き直してください。");
    else report("保護項目を表示しました。「ロックする」で再び隠せます。");
  }catch(e){if(generation===openGeneration)throw e;}
  finally{if(activeSession===session)activeSession=null;session.close();}
});
$("#lock").onclick=()=>{lockValues("保護項目をロックしました。");if(!$("#open").disabled)$("#open").focus();};
$("#new").onclick=()=>startEditor();
$("#cancel").onclick=()=>{if(!saving)closeEditor({focus:true});};
field("emailMode").onchange=emailControl;
document.addEventListener("visibilitychange",()=>{if(document.hidden&&current)lockValues();});
form.onsubmit=async event=>{
  event.preventDefault();
  if(!editor||saving)return;
  const {id,initial}=editor;
  const op=id===undefined?"create":"update", values={};
  for(const name of ["subject","name"]){
    if(!field(name).disabled && (op==="create" || field(name).value!==initial[name]))values[name]=field(name).value;
  }
  if(!field("emailMode").disabled){
    const mode=field("emailMode").value;
    const value=mode==="null"?null:mode==="empty"?"":field("email").value;
    if(op==="create" || value!==initial.email)values.email=value;
  }
  const personalReport=message=>{$("#edit-status").textContent=message;$("#edit-status").hidden=false;};
  if(!Object.keys(values).length){personalReport("変更された項目はありません。");return;}
  saving=true;$("#save").disabled=true;
  try{
    const result=await api("/edit",{op,...(id===undefined?{}:{id}),values});
    closeEditor();await refresh();
    report("問い合わせ #"+(result.id??id)+" を保存しました。");
    document.querySelector("#inquiry-"+(result.id??id)+" button")?.focus({preventScroll:true});
  }catch(e){
    if(editor)personalReport("保存できません: "+e.message);
    else report("保存結果の表示を更新できませんでした。DB表示を更新してください。");
  }finally{saving=false;$("#save").disabled=false;}
};
refresh().catch(e=>report("読み込みに失敗しました: "+e.message));
