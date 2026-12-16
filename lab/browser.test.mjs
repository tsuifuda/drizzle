// Isolated browser test: a disposable D1 and virtual passkey, never the deployed lab.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createThresholdShare } from "@tsuifuda/sdk/threshold";
import { migrationFor } from "./stages.mjs";

const chrome=process.env.CHROME_BIN||(process.platform==="darwin"?"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome":"google-chrome");
const directory=await mkdtemp(join(tmpdir(),"drizzle-lab-browser-"));
const built=async (file,format,fixtureStage)=>(await build({entryPoints:[fileURLToPath(new URL(file,import.meta.url))],
  bundle:true,write:false,platform:"browser",format,target:"es2022",
  plugins:fixtureStage?[{name:"fixture-stage",setup(builder){
    builder.onLoad({filter:/stage\.json$/},()=>({contents:JSON.stringify({stage:fixtureStage}),loader:"json"}));
  }}]:[]})).outputFiles[0].text;
const relay=createThresholdShare(), token="a".repeat(64);
let origin,mf,browser,socket,failure;
const server=createServer(async(req,res)=>{
  try {
    if(req.url==="/app.js"){res.writeHead(200,{"content-type":"application/javascript"}).end(script);return;}
    if(req.url==="/lab.css"){res.writeHead(200,{"content-type":"text/css"}).end(css);return;}
    const parts=[];for await(const part of req)parts.push(part);
    const out=await mf.dispatchFetch(origin+req.url,{method:req.method,headers:req.headers,
      ...(req.method==="POST"?{body:Buffer.concat(parts)}:{}),redirect:"manual"});
    res.writeHead(out.status,Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
  }catch(error){res.writeHead(500).end(error.message);}
});
let script,css;
async function until(fn,label){
  const deadline=Date.now()+14000;
  while(Date.now()<deadline){if(failure)throw failure;const result=await fn();if(result)return result;await delay(50);}
  throw Error("Timed out: "+label);
}
try{
  [script,css]=await Promise.all([built("./app.mjs","esm"),readFile(new URL("./lab.css",import.meta.url),"utf8")]);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  origin="http://localhost:"+server.address().port;
  const workerOptions=async (stage,database="fresh-browser-fixture")=>convertV4MiniflareOptions({d1Persist:join(directory,"db"),workers:[{
    name:"drizzle-lab-ui",modules:true,script:await built("./fresh/worker.mjs","esm",stage),compatibilityDate:"2026-12-09",bindings:{
      LAB_ORIGIN:origin,LAB_RUN:"drizzle-lab-fresh",LAB_ACCESS_TOKEN:token,LAB_RELAY_SHARE:relay.secret,LAB_RELAY_PUBLIC:relay.publicShare
    },d1Databases:{LAB_DB:database}}]});
  mf=new Miniflare(await workerOptions("both-protected"));
  const d1=await mf.getD1Database("LAB_DB","drizzle-lab-ui");
  const migrateInitial=async database=>{
    for(const file of ["0001_fresh.sql","0001_run_identity.sql"]){
      const sql=await readFile(new URL("./fresh/migrations/"+file,import.meta.url),"utf8");
      await database.batch(sql.split(";").map(s=>s.trim()).filter(Boolean).map(s=>database.prepare(s)));
    }
  };
  await migrateInitial(d1);
  browser=spawn(chrome,["--headless","--no-first-run","--disable-background-networking","--remote-debugging-port=0","--user-data-dir="+directory,"about:blank"],{stdio:"ignore"});
  browser.on("error",err=>{failure=err;});
  const port=await until(async()=>(await readFile(join(directory,"DevToolsActivePort"),"utf8").catch(()=>"")).split("\n")[0],"Chrome startup");
  const pages=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();
  socket=new WebSocket(pages.find(page=>page.type==="page").webSocketDebuggerUrl);await once(socket,"open");
  const pending=new Map();let seq=0;
  socket.addEventListener("message",event=>{
    const data=JSON.parse(event.data), call=pending.get(data.id);if(!call)return;
    clearTimeout(call.timer);pending.delete(data.id);
    if(data.error)call.reject(Error(data.error.message));else call.resolve(data.result);
  });
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++seq,timer=setTimeout(()=>{pending.delete(id);reject(Error(method));},9000);
    pending.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
  });
  const js=async expression=>{
    const reply=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(reply.exceptionDetails)throw Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
    return reply.result.value;
  };
  const $=selector=>"document.querySelector("+JSON.stringify(selector)+")";
  const click=selector=>js($(selector)+".click()");
  const wait=async(expression,label)=>{
    try{return await until(()=>js(expression),label);}
    catch(error){throw Error(error.message+": "+await js("document.body.textContent.slice(-650)"));}
  };
  await cdp("WebAuthn.enable");
  await cdp("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",ctap2Version:"ctap2_1",
    hasResidentKey:true,hasUserVerification:true,hasPrf:true,isUserVerified:true,automaticPresenceSimulation:true}});
  await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:2,mobile:false});
  await cdp("Page.navigate",{url:origin});
  await wait("!!"+$('input[name="token"]'),"access form");
  assert.equal(await js("document.documentElement.lang"),"en");
  assert.match(await js("document.querySelector('main').innerText"),/Lab access key/);
  await js($( 'input[name="token"]')+".value="+JSON.stringify(token)+"; document.querySelector('form').requestSubmit()");
  await wait($( "#register") + " && !"+$("#register")+".hidden","passkey registration");
  assert.equal(await js($("#guide-body > h3")+".textContent"),"Create and edit encrypted inquiries");
  assert.match(await js($("#guide-body")+".textContent"),/Load sample data/);
  await click(".lab-languages a[lang=ja]");
  await wait('document.documentElement.lang==="ja" && document.querySelector("#guide-body > h3")?.textContent.includes("問い合わせ")',"switch to Japanese with access preserved");
  assert.equal(await js($("#guide-body > h3")+".textContent"),"暗号化した問い合わせを登録・編集する");
  assert.equal(await js($("#guide-optional-unprotect summary")+".textContent"),"任意：暗号化を解除する");
  assert.equal(await js($("#guide-optional-unprotect")+".open"),false);
  assert.equal(await js("document.querySelectorAll('#guide-body input[type=checkbox]').length"),0);
  await click("#implementation-setup summary");
  assert.equal(await js($("#implementation-setup")+".open"),true);
  assert.equal(await js($("#schema-panel")+".open"),false);
  await click('#implementation-setup a[href="#implementation-schema"]');
  assert.equal(await js($("#schema-panel")+".open"),true);
  assert.equal(await js($("#implementation-schema")+".open"),true);
  await click("#schema-heading");
  assert.equal(await js($("#schema-panel")+".open"),false);
  const setupCopy=await js($("#implementation-setup")+".textContent");
  assert.match(setupCopy,/インストールする必要はありません/);
  assert.match(setupCopy,/npm install @tsuifuda\/drizzle/);
  assert.doesNotMatch(setupCopy,/npm pack/);
  const helpWidths=await js("[document.documentElement.scrollWidth,innerWidth]");
  assert.ok(helpWidths[0]<=helpWidths[1],"Implementation examples overflow the page");
  await click("#implementation-setup summary");
  await click("#register");
  const step=await wait("!"+$("#finish")+".hidden ? 'finish' : !"+$("#new")+".disabled && 'done'","passkey setup");
  if(step==="finish"){await click("#finish");await wait("!"+$("#new")+".disabled","passkey setup finish");}
  const [pageWidth,viewWidth]=await js("[document.documentElement.scrollWidth,innerWidth]");
  assert.ok(pageWidth<=viewWidth,"Page overflows: "+pageWidth+" > "+viewWidth);
  await click('.guide-jumps a[href="#schema-heading"]');
  assert.equal(await js($("#schema-panel")+".open"),true);
  assert.match(await js($("#schema")+".textContent"),/protected_details.*NOT NULL.*メール｜DB状態.*氏名｜DB状態/);
  assert.equal(await js($("#schema")+".querySelector('a[href=\"#data-col-emailDb\"]').hash"),"#data-col-emailDb");
  await click("#schema-heading");
  assert.equal(await js($("#schema-panel")+".open"),false);
  assert.ok(await js($("#rows")+".getClientRects().length"),"Folding the schema must not fold the data");
  const fill=(name,value)=>js($("[name="+name+"]")+".value="+JSON.stringify(value));
  await click("#new");
  assert.equal(await js("!!document.querySelector('#editor input[name=id]')"),false);
  await fill("subject","Delivery check");
  await fill("name","Fixture Name");
  await fill("email","first@example.invalid");
  await click("#save");
  await wait("!!"+$("#inquiry-1"),"auto-numbered save");
  assert.doesNotMatch(await js($("#inquiry-1")+".textContent"),/Fixture Name|first@example.invalid/);
  await click("#inquiry-1 button");
  assert.equal(await js($("#edit-email-field")+".hidden"),true);
  assert.equal(await js($("#edit-email-mode-field")+".hidden"),true);
  assert.equal(await js($("#edit-name-field")+".hidden"),true);
  assert.match(await js($("#edit-email-locked")+".innerText"),/返信先メール\s+ロック中/);
  assert.match(await js($("#edit-name-locked")+".innerText"),/氏名\s+ロック中/);
  assert.match(await js($("#editor-help")+".innerText"),/パスキーで保護項目を開く/);
  const lockedFingerprints=await js("[..."+$("#inquiry-1")+".cells].slice(2,4).map(cell=>cell.textContent)");
  await fill("subject","Subject edited while locked");
  await click("#save");
  await wait($("#editor")+".hidden && "+$("#inquiry-1")+".textContent.includes('Subject edited while locked')","edit subject while protected fields are locked");
  assert.deepEqual(await js("[..."+$("#inquiry-1")+".cells].slice(2,4).map(cell=>cell.textContent)"),lockedFingerprints);
  const implementation=$("#implementation-data");
  const table=$("#rows");
  assert.equal(await js("document.querySelectorAll('[aria-labelledby=data-heading] > details').length"),1);
  assert.equal(await js(table+".closest('.scroll').nextElementSibling==="+implementation),true);
  assert.ok(await js(implementation+".getBoundingClientRect().top - "+table+".closest('.scroll').getBoundingClientRect().bottom >= 24"),"The implementation panel is too close to the saved data table");
  const tableTop=table+".getBoundingClientRect().top+scrollY";
  const topBefore=await js(tableTop);
  await click("#implementation-data summary");
  assert.equal(await js(implementation+".open"),true);
  assert.equal(await js(tableTop),topBefore,"Opening examples moves the data table");
  const examples=await js(implementation+".textContent");
  assert.match(examples,/件名を読み出すのは、いつもの Drizzle/);
  assert.match(examples,/db\.select/);
  assert.match(examples,/store\.save/);
  assert.match(examples,/openProtectedFields/);
  assert.doesNotMatch(examples,/tsuifuda-unprotect|createUnprotectionHandler/);
  assert.equal(await js($("#implementation-widget")+".parentElement.id"),"compare");
  assert.equal(await js($("#compare")+".hidden"),true);
  assert.ok(await js("document.documentElement.scrollWidth<=innerWidth"),"Data examples overflow the page");
  await click("#implementation-data summary");
  assert.equal(await js(implementation+".open"),false);
  assert.equal(await js(tableTop),topBefore,"Closing examples moves the data table");
  await click("#open");
  await wait("!"+$("#lock")+".hidden","open protected fields");
  assert.match(await js($("#inquiry-1")+".textContent"),/Fixture Name/);
  await click("#inquiry-1 button");
  assert.equal(await js($("[name=email]")+".value"),"first@example.invalid");
  assert.equal(await js($("#edit-email-field")+".hidden"),false);
  assert.equal(await js($("#edit-email-locked")+".hidden"),true);
  assert.equal(await js($("#editor-help")+".hidden"),true);
  const fingerprint=await js($("#inquiry-1")+".cells[3].textContent");
  await fill("emailMode","empty");
  await js($("#email-mode")+".dispatchEvent(new Event('change'))");
  assert.equal(await js($("[name=email]")+".disabled"),true);
  await click("#save");
  await wait($("#editor")+".hidden && "+$("#status")+".textContent.includes('保存しました')","update chosen row");
  assert.equal(await js($("#inquiry-1")+".cells[3].textContent"),fingerprint);
  await click("#open");
  await wait("!"+$("#lock")+".hidden","reopen edited row");
  assert.match(await js($("#inquiry-1")+".textContent"),/空文字.*Fixture Name/);
  await click("#inquiry-1 button");await click("#lock");
  assert.equal(await js($("#editor")+".hidden"),true);
  assert.equal(await js($("[name=name]")+".value"),"");
  assert.doesNotMatch(await js($("#inquiry-1")+".textContent"),/Fixture Name/);
  assert.equal(await js($("#refresh")+".closest('section')==="+$("#rows")+".closest('section')"),true);
  assert.equal(await js($("#guide-optional-unprotect")+".open"),false);
  await click("#guide-optional-unprotect summary");
  assert.ok(await js($("#guide-optional-unprotect .guide-next")+".getClientRects().length"));
  const restoreGuide=await js($("#guide-optional-unprotect .guide-next")+".textContent");
  assert.match(restoreGuide,/Lab のコピペ手順：.*自分のアプリ：.*schema\.ts.*protection\.ts.*mirrorRestoredFields.*Lab では：.*DB を変更しません.*admin\/tsuifuda-unprotect.*npm run advance -- restore-email/);
  assert.match(await js($("#guide-optional-unprotect .guide-next .guide-lab-commands > li:last-child")+".textContent"),/ブラウザで再読み込み.*メールだけ戻す.*自動では切り替わりません/);
  await d1.batch(migrationFor("both-protected","restore-email","fresh").split(";").map(s=>s.trim()).filter(Boolean).map(s=>d1.prepare(s)));
  await mf.setOptions(await workerOptions("restore-email"));
  await cdp("Page.reload",{ignoreCache:true});
  await wait('document.querySelector("#stage")?.textContent.includes("restore-email") && !document.querySelector("#compare").hidden',"restore email page");
  assert.equal(await js($("#compare > tsuifuda-unprotect")+".nextElementSibling.id"),"implementation-widget");
  assert.equal(await js("document.querySelectorAll('#implementation-widget').length"),1);
  await click("#implementation-widget summary");
  assert.equal(await js($("#implementation-widget")+".open"),true);
  assert.match(await js($("#implementation-widget")+".innerText"),/registerUnprotectWidget/);
  await click("#implementation-widget summary");
  const exposeWidget=async()=>{
    const {root}=await cdp("DOM.getDocument",{depth:-1,pierce:true});
    const findWidget=node=>node.localName==="tsuifuda-unprotect"?node:
      node.children?.map(findWidget).find(Boolean);
    const shadow=findWidget(root)?.shadowRoots?.[0];
    assert.ok(shadow,"widget closed shadow root not found");
    const {object}=await cdp("DOM.resolveNode",{backendNodeId:shadow.backendNodeId});
    await cdp("Runtime.callFunctionOn",{objectId:object.objectId,functionDeclaration:"function(){globalThis.labWidget=this;}"});
  };
  await exposeWidget();

  await wait('window.labWidget?.querySelector(".scope")?.textContent.includes("未保存 1件")',"widget counts").catch(async error=>{
    const state=await js('({stage:document.querySelector("#stage")?.textContent,status:document.querySelector("#status")?.textContent,widget:window.labWidget?.querySelector(".scope")?.textContent,widgetStatus:window.labWidget?.querySelector(".status")?.textContent,head:document.querySelector("#compare")?.hidden})');
    throw Error(error.message+" "+JSON.stringify(state));
  });
  assert.equal(await js('getComputedStyle(window.labWidget.querySelector(".operation-options")).display'),"grid");
  assert.equal(await js('getComputedStyle(window.labWidget.querySelector(".refresh span:last-child")).visibility'),"hidden");
  assert.equal(await js('window.labWidget.querySelector(".save-option .controls button").disabled'),true);
  await js('window.labWidget.querySelector(".save-option input[type=checkbox]").click()');
  await js('window.labWidget.querySelector(".save-option .controls button").click()');
  await wait('window.labWidget?.querySelector(".scope")?.textContent.includes("平文保存済み 1件")',"widget save with passkey");
  assert.match(await js($("#guide-body")+".textContent"),/DB表示を更新.*メール｜DB状態/);
  const guideCopy=await js($("#guide-body")+".textContent");
  assert.match(guideCopy,/ターミナルで lab\/fresh\/ から/);
  assert.doesNotMatch(guideCopy,/Mac の/);
  const readEmailMigration=await js($("#guide-body .guide-lab-commands > li:nth-child(3)")+".textContent");
  assert.match(readEmailMigration,/自分のアプリ：DB は変更しません.*Lab では：.*進行状態だけ.*問い合わせの値やカラムは変更しません.*npm run db:migrate/);
  await click("#refresh");
  await wait($("#inquiry-1")+".cells[2].textContent.includes('平文 空文字')","restored plaintext visible in DB view");
  assert.match(await js($("#inquiry-1")+".cells[2].textContent"),/暗号文/);
  assert.match(await js($("#inquiry-1")+".cells[3].textContent"),/平文カラムなし.*暗号文/);
  assert.equal(await js($("#inquiry-1")+".cells[4].textContent"),"ロック中");
  await click("#inquiry-1 button");
  assert.equal(await js($("#edit-email-locked")+".hidden"),false);
  assert.equal(await js($("#guide-compare-link")+".hidden"),false);
  const guide=$("#guide");
  const disclosure=$("#guide-disclosure");
  await click('.guide-jumps a[href="#data-heading"]');
  assert.equal(await js("getComputedStyle("+$(".guide-desktop-header")+").display"),"none");
  const mobileLayout=await js("({guide:"+guide+".getBoundingClientRect().toJSON(),data:"+$("#data-heading")+".getBoundingClientRect().toJSON(),height:innerHeight})");
  assert.ok(mobileLayout.guide.top>=0 && mobileLayout.guide.top<25,"Guide does not stick on narrow screens");
  assert.ok(mobileLayout.data.top>=mobileLayout.guide.bottom && mobileLayout.data.top<mobileLayout.height,"Sticky guide obstructs the saved data heading");
  await click("#guide-heading");
  assert.equal(await js(disclosure+".open"),false);
  assert.ok(await js(guide+".getBoundingClientRect().height < 70"),"Collapsed guide takes too much space");
  assert.equal(await js("getComputedStyle("+$(".guide-title")+").display"),"none");
  assert.equal(await js($(".guide-open-icon")+".getClientRects().length"),1);
  await click("#guide-heading");
  assert.equal(await js(disclosure+".open"),true);
  // Wheel inside the open guide, without scrolling the surrounding page first.
  await cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:560,deviceScaleFactor:1,mobile:false});
  const guideContent=$(".guide-content");
  const waitLayout=()=>js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
  const guideWheel=async deltaY=>{
    const point=await js("(()=>{const rect="+guideContent+".getBoundingClientRect();return {x:Math.round(rect.left+30),y:Math.round(rect.top+35)};})()");
    await cdp("Input.dispatchMouseEvent",{type:"mouseWheel",...point,deltaX:0,deltaY});
  };
  await js("scrollTo(0,0);"+guideContent+".scrollTop=0");
  await waitLayout();
  const initialGuide=await js("({bottom:"+guide+".getBoundingClientRect().bottom,height:innerHeight,overflow:"+guideContent+".scrollHeight-"+guideContent+".clientHeight})");
  assert.ok(initialGuide.bottom>initialGuide.height && initialGuide.overflow>60,"Fixture does not reproduce the clipped desktop guide: "+JSON.stringify(initialGuide));
  await guideWheel(40);
  await wait(guideContent+".scrollTop>0","scroll part way through the guide");
  assert.equal(await js("scrollY"),0,"The page scrolled before the guide reached its end");
  const atGuideEnd=guideContent+".scrollHeight-"+guideContent+".clientHeight-"+guideContent+".scrollTop<=1";
  // Reaching the boundary alone must not move the page.
  await js(guideContent+".scrollTop="+guideContent+".scrollHeight");
  await wait(atGuideEnd,"reach the guide boundary");
  await waitLayout();
  assert.equal(await js("scrollY"),0,"The page jumped when the guide reached its end");
  // Further input on the guide should be handled by native vertical scroll chaining.
  await delay(350);
  await guideWheel(24);
  await wait("scrollY>=23","continue scrolling the page from the guide boundary");
  await waitLayout();
  const firstPageScroll=await js("scrollY");
  assert.ok(Math.abs(firstPageScroll-24)<=2,"The page jumped instead of following the wheel");
  await guideWheel(19);
  await wait("scrollY>="+(firstPageScroll+18),"continue moving the page by a second wheel increment");
  await waitLayout();
  assert.ok(Math.abs(await js("scrollY")-firstPageScroll-19)<=2,"The next wheel input did not scroll the page incrementally");
  assert.ok(await js(atGuideEnd),"The panel left its scroll boundary while the page scrolled");
  // One wheel gesture must be able to reach the guide's end and scroll the page.
  await js("scrollTo(0,0);"+guideContent+".scrollTop="+guideContent+".scrollHeight-16-"+guideContent+".clientHeight");
  await waitLayout();
  await guideWheel(25);
  await guideWheel(15);
  await wait("scrollY>=23","chain continuous wheel input across the guide boundary");
  await waitLayout();
  assert.ok(await js(atGuideEnd),"A gesture crossing the boundary did not reach the end of the guide");
  assert.ok(Math.abs(await js("scrollY")-24)<=2,"The page did not receive only the excess from continuous input");
  await cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await js("scrollTo(0, "+guide+".getBoundingClientRect().top + scrollY + 100)");
  assert.ok(await js(guide+".getBoundingClientRect().top >= 0 && "+guide+".getBoundingClientRect().top < 25"),"Guide does not stick when the wide page is scrolled");
  await click('.guide-jumps a[href="#compare-heading"]');
  const desktopLayout=await js("({guide:"+guide+".getBoundingClientRect().toJSON(),compare:"+$("#compare-heading")+".getBoundingClientRect().toJSON(),height:innerHeight})");
  assert.ok(desktopLayout.guide.right<desktopLayout.compare.left,"Guide and controls do not sit side by side");
  assert.ok(desktopLayout.guide.top>=-1 && desktopLayout.guide.top<desktopLayout.height-44,"Guide heading disappears at the comparison panel: "+JSON.stringify(desktopLayout));
  assert.ok(desktopLayout.compare.top>=0 && desktopLayout.compare.top<desktopLayout.height,"Comparison controls are not in view");
  assert.ok(await js("document.documentElement.scrollWidth<=innerWidth"),"Wide layout overflows the page");
  const operations=$(".lab-operations");
  const widthBefore=await js(operations+".getBoundingClientRect().width");
  const standardGuideWidth=await js(guide+".getBoundingClientRect().width");
  const button=mode=>'[data-guide-option="'+mode+'"]';
  const pressed=mode=>js($(button(mode))+'.getAttribute("aria-pressed")');
  assert.equal(await pressed("standard"),"true");
  assert.equal(await js($("#guide-heading")+".getClientRects().length"),0,"No full collapse control on desktop");
  await click(button("narrow"));
  assert.equal(await pressed("narrow"),"true");
  assert.ok(await js(guide+".getBoundingClientRect().width")<standardGuideWidth-100,"Narrow mode does not make the guide narrower");
  assert.ok(await js(operations+".getBoundingClientRect().width")>widthBefore+100,"Narrow mode did not give space back to the tables");
  assert.ok(await js($("#guide-body")+".getClientRects().length"),"Narrow mode has hidden the guide");
  await click(button("wide"));
  assert.equal(await pressed("wide"),"true");
  assert.ok(await js(guide+".getBoundingClientRect().width")>standardGuideWidth+80,"Wide mode does not widen the guide");
  await click(button("standard"));
  assert.equal(await pressed("standard"),"true");
  assert.equal(await js(operations+".getBoundingClientRect().width"),widthBefore);
  await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:2,mobile:false});
  await click("#guide-heading");
  assert.equal(await js(disclosure+".open"),false);
  await cdp("Emulation.setDeviceMetricsOverride",{width:1280,height:800,deviceScaleFactor:1,mobile:false});
  await wait(disclosure+".open","desktop reopens a mobile-collapsed guide");
  const state=()=>js('fetch("/state").then(response=>response.json()).then(({vaultId,device})=>({vaultId,device}))');
  const firstState=await state();
  await click(".lab-languages a[lang=en]");
  await wait('document.documentElement.lang==="en" && !document.querySelector("#compare")?.hidden',"switch back to English");
  assert.match(await js($("#guide-body")+".textContent"),/Partial removal: restore email only.*No database change/);
  assert.match(await js($("#implementation-widget summary")+".textContent"),/See the code: the unprotection widget/);
  await exposeWidget();
  await wait('window.labWidget?.querySelector(".operation-options")?.textContent.includes("Save decrypted values")',"widget shown in English");
  assert.equal((await state()).vaultId,firstState.vaultId);
  await mf.setOptions(await workerOptions("both-protected","fresh-browser-retry"));
  await migrateInitial(await mf.getD1Database("LAB_DB","drizzle-lab-ui"));
  await cdp("Page.navigate",{url:origin+"/?lang=ja"});
  await wait("!"+$("#register")+".hidden","a new D1 at the same browser origin");
  const restartedState=await state();
  assert.notEqual(restartedState.vaultId,firstState.vaultId);
  assert.equal(restartedState.device,false);
  await click("#register");
  const enrolledAgain=await wait($("#finish")+".hidden ? (!"+$("#new")+".disabled && 'done') : 'finish'","passkey registration on the second D1 in the same browser");
  if(enrolledAgain==="finish"){await click("#finish");await wait("!"+$("#new")+".disabled","second registration finish");}
  assert.equal((await state()).device,true);
  await click("#new");
  await fill("subject","Keep this manual inquiry");
  await fill("name","Manual fixture");
  await fill("email","manual@example.invalid");
  await click("#save");
  await wait("!!"+$("#inquiry-1")+" && "+$("#editor")+".hidden","manual inquiry before loading samples");
  assert.equal(await js($("#seed")+".hidden"),false);
  await click("#seed");
  await wait("!"+$("#new")+".disabled && "+$("#seed")+".hidden && document.querySelectorAll('#rows tbody tr[id]').length===7","load sample inquiries");
  assert.doesNotMatch(await js($("#rows")+".textContent"),/サンプル 導子|delivery@example.invalid/);
  await click("#open");
  await wait("!"+$("#lock")+".hidden","decrypt the sample inquiries");
  assert.match(await js($("#inquiry-1")+".textContent"),/Keep this manual inquiry.*manual@example.invalid/);
  assert.match(await js($("#inquiry-2")+".textContent"),/delivery@example.invalid/);
  assert.match(await js($("#inquiry-3")+".cells[4].textContent"),/NULL/);
  assert.match(await js($("#inquiry-4")+".cells[4].textContent"),/空文字/);
  assert.deepEqual(await js('fetch("/seed",{method:"POST",body:"{}"}).then(r=>r.json())'),{added:0});

  console.log("Chrome: unprotection widget stylesheet under CSP and passkey save verified.");
  console.log("Chrome: vertical schema, linked labels, automatic ID, row edit, empty string, preserved name ciphertext, and manual lock verified at 390 px.");
}finally{
  socket?.close();
  if(browser&&!browser.killed){browser.kill();await once(browser,"exit").catch(()=>{});}
  await mf?.dispose();
  server.closeAllConnections();
  if(server.listening)await new Promise(resolve=>server.close(resolve));
  await rm(directory,{recursive:true,force:true,maxRetries:4});
}
