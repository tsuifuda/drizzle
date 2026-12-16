import { labLanguage, translator } from "./language.mjs";

import { createThresholdBrowserClient, createThresholdBrowserStore } from "@tsuifuda/sdk/browser";
import { openProtectedFields } from "../src/browser.mjs";
import { registerUnprotectWidget } from "../src/unprotect-widget.mjs";
import { stageGuide } from "./guide.mjs";
const language=labLanguage(document.documentElement.lang), t=translator(language);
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
const guideContent=$(".guide-content");
guideContent.addEventListener("wheel",event=>{
  if(!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey)return;
  const mode=event.deltaMode;
  if(event.deltaY<=0 || Math.abs(event.deltaX)>=event.deltaY)return;
  const max=guideContent.scrollHeight-guideContent.clientHeight;
  if(max<=0)return;
  const unit=mode===1 ? parseFloat(getComputedStyle(guideContent).lineHeight)||16 :
    mode===2 ? guideContent.clientHeight : 1;
  const amount=event.deltaY*unit;
  // Trackpads can keep a gesture attached to the inner scroller after it reaches its end.
  event.preventDefault();
  const current=Math.max(0,Math.min(max,guideContent.scrollTop));
  const inside=Math.min(amount,max-current);
  guideContent.scrollTop=current+inside;
  const outside=amount-inside;
  if(outside>0)window.scrollBy({top:outside,behavior:"instant"});
},{passive:false});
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
const show=value=>value===null?"NULL":value===""?t("Empty string \"\"", '空文字 ""'):String(value);
const cell=(tr,value,heading=false)=>{
  const el=document.createElement(heading?"th":"td");
  el.textContent=value;tr.append(el);
  if(heading)el.scope="col";
  return el;
};
const dataHeading={
  id:"ID", subject:t("Subject", "件名"), emailDb:t("Email in DB", "メール｜DB状態"), nameDb:t("Name in DB", "氏名｜DB状態"),
  emailValue:t("Email shown in app", "アプリで読むメール"), nameValue:t("Name shown in app", "アプリで読む氏名"), receipt:t("Plaintext restore receipt", "平文に戻した記録"), action:t("Actions", "操作"),
};
const columnMap={
  id:{hint:t("Automatically assigned when you create an inquiry.", "問い合わせを識別する番号。新規登録時に自動で付きます。"),targets:["id"]},
  subject:{hint:t("The inquiry subject is stored in plaintext.", "そのまま読める問い合わせの件名。"),targets:["subject"]},
  email:{hint:t("The reply email column stores plaintext.", "返信先メールの平文カラム。"),targets:["emailDb"]},
  name:{hint:t("The customer name column stores plaintext.", "氏名の平文カラム。"),targets:["nameDb"]},
  protected_record_id:{hint:t("Internal ID linking ciphertext to this inquiry. Not shown in the table below.", "暗号文を問い合わせにひもづける内部ID。表示しません。"),targets:[]},
  protected_details:{hint:t("Stores protected fields as ciphertext. The data table shows each field’s storage state and ciphertext fingerprint.", "保護対象の暗号文を格納するカラム。保存データでは項目ごとの格納状態と暗号文の指紋を表示します。"),targets:["emailDb","nameDb"]},
  tsuifuda_unprotect_receipt:{hint:t("Records verification of a protected value restored to a plaintext column.", "暗号化していた値を平文カラムに書き戻した結果の照合記録。"),targets:["receipt"]},
};
function renderSchema(){
  const body=$("#schema");body.replaceChildren();
  for(const col of current.columns){
    const tr=body.insertRow();
    const title=document.createElement("th"), code=document.createElement("code");
    title.scope="row";code.textContent=col.name;title.append(code);tr.append(title);
    cell(tr,[col.type,col.primaryKey?"PRIMARY KEY":null,col.notNull?"NOT NULL":null].filter(Boolean).join(" · "));
    const explanation=cell(tr,""), mapping=columnMap[col.name];
    if(!mapping){explanation.textContent=t("Not shown in the data table.", "画面には表示しません。");continue;}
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
    const empty=cell(body.insertRow(),t("No inquiries yet. Select New inquiry to add one.", "問い合わせはまだありません。「新規登録」から追加できます。"));
    empty.colSpan=Object.keys(dataHeading).length;return;
  }
  for(const row of current.rows){
    const tr=body.insertRow();tr.id="inquiry-"+row.id;cell(tr,row.id);cell(tr,row.subject);
    for(const key of ["email","name"]){
      const part=row.protected[key], plain=row.plain[key];
      const saved=part?.state==="encrypted"?t("Ciphertext ", "暗号文 ")+part.fingerprint:part?.state==="null"?t("Protected value: NULL", "保護値 NULL"):t("No ciphertext", "暗号文なし");
      cell(tr,(plain?t("Plaintext ", "平文 ")+show(plain.value):t("No plaintext column", "平文カラムなし"))+" / "+(row.malformed?t("Invalid storage format", "保存形式エラー"):saved));
    }
    const values=opened.get(row.id);
    for(const key of ["email","name"]){
      cell(tr,row.plain[key]?.used?show(row.plain[key].value):values&&Object.hasOwn(values,key)?show(values[key]):
        row.protected[key]?t("Locked", "ロック中"):t("Not yet converted", "未変換"));
    }
    cell(tr,row.recorded?t("Present", "あり"):t("None", "なし"));
    const edit=document.createElement("button");
    edit.type="button";edit.textContent=t("Edit", "編集");edit.setAttribute("aria-label",t("Edit inquiry #", "問い合わせ #")+row.id+t("", " を編集"));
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
  $("#editor-heading").textContent=row?t("Edit inquiry #", "問い合わせ #")+row.id+t("", " を編集"):t("New inquiry", "問い合わせを新規登録");
  $("#save").textContent=row?t("Save changes", "変更を保存"):t("Create inquiry", "登録する");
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
  const guide=stageGuide(current.stage,current.profile,location.protocol==="https:",location.origin,language);
  const panel=$("#guide-body");
  panel.replaceChildren();
  const heading=document.createElement("h3");
  heading.textContent=guide.progress ? guide.route+" "+guide.progress+t(": ","： ")+guide.title : guide.title;
  panel.append(heading);
  const appChange=(parent,text)=>{
    const paragraph=document.createElement("p"), label=document.createElement("strong");
    label.textContent=t("In your app: ", "自分のアプリでやること：");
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
  appPaths.textContent=t("Paths such as src/ and migrations/ are examples. In an existing app, edit the files that serve the same purpose.", "以下の src/ と migrations/ は導入先の配置例です。既存アプリでは同じ役割のファイルを編集します。");
  panel.append(appPaths);
  appChange(panel,guide.appChange);
  const labTitle=document.createElement("h3");
  labTitle.textContent=t("Try it in the Lab", "Lab で試す");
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
      title.textContent=t("In your app: ", "自分のアプリ：");
      lab.textContent=t("In the Lab: ", "Lab では：");
      app.append(title,item.app);
      label.append(lab,item.label);
      li.append(app);
    }else label.textContent=item.label;
    command.textContent=item.command; copy.textContent=t("Copy", "コピー");
    copy.type="button"; row.className="guide-command"; row.append(command,copy);li.append(label,row);
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(item.command);copy.textContent=t("Copied", "コピー済み");}
      catch{copy.textContent=t("Select the text to copy it", "文字を選択してコピー");}
    };
  };
  guide.steps.forEach(item=>add(ordered,item));
  panel.append(ordered);
  const reviewTitle=document.createElement("h3"), review=document.createElement("ul");
  reviewTitle.textContent=guide.next ? t("Before you continue", "次に進む前に確認すること") : t("Final checks", "最後に確認すること");
  review.className="guide-steps";
  guide.checks.forEach(condition=>add(review,condition));
  panel.append(reviewTitle,review);
  const next=document.createElement("div"), note=document.createElement("p");
  next.className="guide-next";
  if(guide.optionalUnprotect){
    const optional=document.createElement("details"), summary=document.createElement("summary");
    optional.className="implementation";
    optional.id="guide-optional-unprotect";
    summary.textContent=t("Optional: Remove encryption", "任意：暗号化を解除する");
    const overview=document.createElement("p");
    overview.textContent=t("Removing encryption moves selected fields into plaintext columns in D1. After switching reads, a passkey is no longer needed to display those fields. This is different from temporarily opening a protected value. Start with email and leave names protected; you can remove name protection afterward.", "解除すると、選んだ項目を D1 の平文カラムで管理し、以後は表示にパスキーが不要になります。一時的に画面で開く操作とは別です。まずメールだけを解除し、氏名は保護したままにします。続けて氏名も解除できます。");
    const sequence=document.createElement("p");
    sequence.textContent=t("Add plaintext columns, decrypt and save with a passkey, compare every row, switch the app to plaintext, and then remove unused ciphertext. The first command only prepares SQL and settings; it doesn’t change the database or decrypt values.", "平文カラムを用意 → パスキーで復号して保存 → 全件照合 → アプリを平文に切り替え → 不要な暗号文を削除。最初のコマンドは SQL と設定を用意するだけで、DB の変更や復号は行いません。");
    optional.append(summary,overview,sequence,note,next);
    panel.append(optional);
  }else panel.append(note,next);
  note.textContent=guide.optionalUnprotect
    ? t("The new-app setup test ends here. To also try removing encryption, run the commands below from lab/fresh/ in your terminal.", "新規導入の検証は、上の確認までで完了です。解除も試す場合は、ターミナルで lab/fresh/ から下のコマンドを実行します。")
    : guide.next
      ? t("After checking the conditions above, run these commands from lab/", "上の条件を確認したら、ターミナルで lab/")+current.profile+t("/ in your terminal. You don’t need to push to GitHub.", "/ から次のコマンドを実行します。GitHub へのプッシュは不要です。")
      : t("After checking the conditions above, record what you tested and the results.", "上の条件を確認したら、実施内容と結果を記録します。");
  if(guide.next){
    const title=document.createElement("h3"), commands=document.createElement("ol");
    title.textContent=t("Next stage: ", "次の段階： ")+guide.next;
    commands.className="guide-steps guide-lab-commands";
    guide.commands.forEach(item=>add(commands,item));
    const restart=location.protocol==="https:"?t("After deployment succeeds", "デプロイが成功したら"):t("After restarting the local Worker", "ローカル Worker を再起動したら");
    add(commands,restart+t(", reload this page in your browser and check that “", "、このページをブラウザで再読み込みし、「")+guide.next+t("” is displayed. The open page doesn’t switch stages automatically.", "」が表示されることを確認します。画面は自動では切り替わりません。"));
    next.append(title);
    const labNote=document.createElement("p"), labLabel=document.createElement("strong");
    labLabel.textContent=t("Copy and run in the Lab: ", "Lab のコピペ手順：");
    labNote.append(labLabel,t("Each command shows what you would do in your own app and what the Lab does for you.", "各コマンドの前に、実アプリで行う作業と、Lab が代わりに用意するものを示します。"));
    next.append(labNote,commands);
    const after=document.createElement("p");
    after.textContent=t("Don’t continue while differences or errors remain.", "不一致やエラーが残っている場合は、次に進まないでください。");
    next.append(after);
  }
}

async function refresh(){
  lockValues();
  current=await api("/state");
  drawGuide();
  $("#stage").textContent=current.run+" / "+current.stage+" / "+current.stats.rows+t(" rows (showing ", "件（表示 ")+current.stats.displayed+t(")", "件）");
  binding={vaultId:current.vaultId,deviceId:"lab-device",label:t("Drizzle Lab ", "Drizzle 検証 ")+current.run};
  unlock=null;
  renderSchema();render();syncToolbar();
  $("#register").hidden=!(current.protected.length&&!current.device);
  $("#compare").hidden=!(current.device&&current.compare.length);
  $("#guide-compare-link").hidden=$("#compare").hidden;
  if(current.device&&current.protected.length){
    if(!await devices.getDevice(binding)){report(t("This browser doesn’t have the test passkey setup. Use the browser where you registered it.", "このブラウザには検証用パスキーの設定がありません。登録したブラウザを使ってください。"));return;}
    unlock=await client.prepareUnlock(binding);
    syncToolbar();
    if(current.compare.length&&!widgetReady){
      widgetReady=true;
      await document.querySelector("tsuifuda-unprotect").configure({
        endpoint:"/admin/unprotect",language,styleNonce:document.querySelector('script[src="/app.js"]').nonce,
        prepareUnlock:()=>client.prepareUnlock(binding)
      });
    }
  }
}
async function finish(enrollment){
  await api("/enroll",enrollment);
  $("#finish").hidden=true;await refresh();report(t("Test passkey set up.", "検証用パスキーを設定しました。"));
}
function action(selector,fn){
  const el=$(selector);
  el.onclick=async()=>{el.disabled=true;try{await fn();}catch(e){report(t("Couldn’t complete the operation: ", "操作できません: ")+e.message);}finally{el.disabled=false;if(selector==="#open")syncToolbar();}};
}
action("#refresh",async()=>{if(saving)return;closeEditor();await refresh();report(t("Database view refreshed.", "DB表示を更新しました。"));});
action("#register",async()=>{
  pending=await devices.beginInitialEnrollment(binding,navigator.credentials);
  if(pending.state==="ready")await finish(pending.enrollment);else $("#finish").hidden=false;
});
action("#finish",async()=>finish(await pending.finish()));
action("#seed",async()=>{
  if(saving || editor){report(t("Save your edits or close the form before continuing.", "編集中の内容を保存するか、フォームを閉じてから操作してください。"));return;}
  saving=true;
  try{
    const {added}=await api("/seed?lang="+language,{});
    await refresh();
    report(added?t("Added ", "架空の問い合わせを ")+added+t(" sample inquiries.", "件追加しました。"):t("Sample inquiries have already been added.", "サンプルはすでに追加されています。"));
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
    if(editor?.id!==undefined&&!editor.fromReveal)report(t("Protected fields are visible. To edit them, reopen the row with Edit.", "保護項目を表示しました。フォームで保護項目も編集する場合は、行の「編集」を開き直してください。"));
    else report(t("Protected fields are visible. Select Lock to hide them again.", "保護項目を表示しました。「ロックする」で再び隠せます。"));
  }catch(e){if(generation===openGeneration)throw e;}
  finally{if(activeSession===session)activeSession=null;session.close();}
});
$("#lock").onclick=()=>{lockValues(t("Protected fields locked.", "保護項目をロックしました。"));if(!$("#open").disabled)$("#open").focus();};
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
  if(!Object.keys(values).length){personalReport(t("Nothing changed.", "変更された項目はありません。"));return;}
  saving=true;$("#save").disabled=true;
  try{
    const result=await api("/edit",{op,...(id===undefined?{}:{id}),values});
    closeEditor();await refresh();
    report(t("Inquiry #", "問い合わせ #")+(result.id??id)+t(" saved.", " を保存しました。"));
    document.querySelector("#inquiry-"+(result.id??id)+" button")?.focus({preventScroll:true});
  }catch(e){
    if(editor)personalReport(t("Couldn’t save: ", "保存できません: ")+e.message);
    else report(t("Couldn’t refresh the view after saving. Select Refresh database view.", "保存結果の表示を更新できませんでした。DB表示を更新してください。"));
  }finally{saving=false;$("#save").disabled=false;}
};
refresh().catch(e=>report(t("Couldn’t load the Lab: ", "読み込みに失敗しました: ")+e.message));
