import { openProtectedFields } from "./browser.mjs";

const tag = "tsuifuda-unprotect";
const strings = {
  en: { title:"Remove encryption", warning:"This writes decrypted values into ordinary database columns. Encryption is not removed from the application automatically.",
    confirm:"I understand that these values will become plaintext in the database.", checking:"Checking scope…",
    start:"Authenticate and start", pause:"Pause", resume:"Authenticate and resume", again:"Refresh counts", refreshing:"Refreshing counts…",
    scope:(data)=>(data.snapshots.length>1?data.snapshots.length+" tables":data.table+" · "+data.fields.join(", "))+" · "+data.pending+" pending / "+data.done+" written back / "+data.review+" need review",
    tableCount:(n)=>n+" tables", mismatches:(n)=>n+" different", noEligible:"No records in this table can be written back.", tables:"Compared tables",
    writing:"Writing back", auditing:"Checking write-back", comparing:"Comparing values", noRows:"No records in scope.",
    recheck:"Decrypt and compare", recheckHelp:"Use your passkey to decrypt every record in scope and compare it with the stored value. This does not write to the database.",
    compared:(matched,different)=>"Comparison complete: "+matched+" matched / "+different+" differed. Nothing was written.",
    pausedComparison:"Comparison paused. Recheck again to start from the beginning.",
    stored:"Current database value", replacement:"Value after write-back", nullValue:"No value (NULL)", emptyValue:"Empty string",
    repairTitle:"Differences by table", record:"Record", field:"Field", selectRecord:"Select record",
    chooseTable:"Table to display", findTable:"Filter tables by name", noTable:"No matching tables",
    bulk:(n)=>"Fix all differences ("+n+")",
    allConfirm:(n,t)=>"Replace current database values with the decrypted values in all "+n+" eligible records across "+t+" tables?",
    repairButton:(n)=>"Write back selected ("+n+")", repairConfirm:(n)=>"Replace the current values in "+n+" selected records?",
    confirmWrite:"Confirm write-back", back:"Cancel", unavailable:"Values are not available in this view.",
    previous:"Previous", next:"Next", page:(first,last,total)=>first+"–"+last+" of "+total+" records",
    receiptReview:"Values match; the write-back receipt needs to be renewed.",
    repairResult:(w,s)=>"Written back: "+w+" · Skipped: "+s+".",
    repairUnknown:"The last write could not be confirmed. Compare again before retrying it.",
    repairExpired:"The comparison expired. Decrypt and compare again to update the list.",
    repairSkipped:"Skipped records changed, were no longer authorized, or expired. Decrypt and compare again before retrying.",
    verifying:"Checking all records for changes or missing writes…", cancelled:"Paused. You can authenticate and resume.",
    done:"Write-back verified. The application has not switched to plaintext. Review the results before deployment.",
    conflict:"A record changed or the plaintext does not match. Nothing was overwritten for that record. Review the data, then check again.",
    blocked:"Could not start or resume. Check authorization, passkey, and the destination schema.",
    incomplete:"Some records are not confirmed. Review any concurrent writes and run again.",
  },
  ja: { title:"暗号化の一括解除", warning:"復号した値を通常のDBカラムへ平文で保存します。アプリの切り替えは自動では行いません。",
    confirm:"DBに平文が保存されることを確認しました。", checking:"対象を確認中…", start:"認証して平文で保存",
    pause:"一時停止", resume:"再認証して保存を再開", again:"件数を更新", refreshing:"件数を更新中…",
    scope:(data)=>(data.snapshots.length>1?"対象 "+data.snapshots.length+"テーブル":data.table+"・"+data.fields.join("、"))+"｜未処理 "+data.pending+"件／平文保存済み "+data.done+"件／要確認 "+data.review+"件",
    tableCount:(n)=>"対象 "+n+"テーブル", mismatches:(n)=>"不一致 "+n+"件", noEligible:"このテーブルに修正できる行はありません。", tables:"照合したテーブル",
    writing:"復号した値を保存中", auditing:"保存結果を確認中", comparing:"再照合中", noRows:"対象のデータがありません。",
    recheck:"復号して照合", recheckHelp:"パスキーで対象の全件を復号し、現在のDBの値と比べます。DBの値は変更しません。",
    compared:(matched,different)=>"照合完了：一致 "+matched+"件／不一致 "+different+"件。DBの値は変更していません。",
    pausedComparison:"照合を中断しました。再照合すると最初から確認します。",
    stored:"現在のDBの値", replacement:"修正後のDBの値（復号した値）", nullValue:"値なし（NULL）", emptyValue:"空文字（0文字）",
    repairTitle:"テーブル別の不一致", record:"レコード", field:"項目", selectRecord:"レコードを選択",
    chooseTable:"表示するテーブル", findTable:"テーブル名で絞り込む", noTable:"一致するテーブルがありません",
    bulk:(n)=>"不一致を一括修正（"+n+"件）",
    allConfirm:(n,t)=>t+"テーブルの不一致 "+n+"件の現在のDBの値を、暗号文を復号した値に置き換えますか？",
    repairButton:(n)=>"選択した"+n+"件を修正", repairConfirm:(n)=>"選択した"+n+"件の現在のDBの値を、暗号文を復号した値に置き換えますか？",
    confirmWrite:"置き換える", back:"キャンセル", unavailable:"この画面では値を表示できません。",
    previous:"前へ", next:"次へ", page:(first,last,total)=>total+"件中 "+first+"〜"+last+"件",
    receiptReview:"値は一致しています。DBに保存した記録だけ更新します。",
    repairResult:(w,s)=>"修正済み "+w+"件／見送り "+s+"件。",
    repairUnknown:"最後の更新結果を確認できませんでした。再試行する前に復号して照合してください。",
    repairExpired:"照合結果の有効期限が切れました。復号して照合し直してください。",
    repairSkipped:"見送った行は変更されたか、権限または照合結果が失効しました。復号して照合し直してください。",
    verifying:"保存漏れや更新がないか全件確認中…", cancelled:"一時停止しました。再認証して続けられます。",
    done:"平文が保存されたことを確認しました。アプリはまだ暗号文を使っています。結果を確認してから切り替えてください。",
    conflict:"元データが変わったか、復号結果と保存先の値が違います。この行は上書きしていません。データを確認して再開してください。",
    blocked:"開始・再開できません。実行権限、パスキー、復元先カラムを確認してください。",
    incomplete:"未確認の行があります。処理中に更新された行がないか確認して再実行してください。",
  },
};

export function registerUnprotectWidget() {
  if (customElements.get(tag)) return;
  customElements.define(tag,class extends HTMLElement {
    #root;
    #configured;
    #disconnect;
    constructor() {
      super();
      this.#root=this.attachShadow({mode:"closed"});
    }
    async configure({ endpoint, tables, prepareUnlock, language, styleNonce } = {}) {
      if (this.#configured || typeof prepareUnlock !== "function" || (tables!==undefined && endpoint!==undefined)) {
        throw new TypeError("Invalid widget configuration");
      }
      const entries=tables??[{endpoint}];
      if (!Array.isArray(entries) || !entries.length) throw new TypeError("At least one table endpoint is required");
      const targets=entries.map(entry=>{
        if (typeof entry?.endpoint!=="string" || !entry.endpoint ||
            (entry.label!==undefined && (typeof entry.label!=="string" || !entry.label.trim()))) {
          throw new TypeError("Invalid table endpoint");
        }
        const url=new URL(entry.endpoint,location.href);
        if (url.origin!==location.origin || url.search || url.hash || url.username || url.password) {
          throw new TypeError("A same-origin endpoint is required");
        }
        return {url:url.href,label:entry.label};
      });
      if (new Set(targets.map(item=>item.url)).size!==targets.length) throw new TypeError("Duplicate table endpoint");
      this.#configured = true;
      const s = strings[language ?? (navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en")] ?? strings.en;
      const make = (name,text) => {
        const element = document.createElement(name);
        if (text) element.textContent = text;
        return element;
      };
      const style = make("style",`
        :host { display:block; font:inherit; color:inherit; container-type:inline-size }
        section { border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:var(--tsuifuda-radius,12px); padding:1rem }
        .progress { display:block; margin-top:.85rem }
        h2 { margin:0 0 .75rem } p { margin:.65rem 0 }
        label { display:flex; gap:.5rem; align-items:flex-start; margin:.8rem 0 }
        div { display:flex; flex-wrap:wrap; gap:.5rem }
        button { font:inherit; min-height:2.75rem; padding:.4rem .8rem; border-radius:var(--tsuifuda-radius,8px) }
        .controls > button:first-child:not(:disabled) { background:var(--tsuifuda-accent,#235e63); color:var(--tsuifuda-on-accent,#fff) }
        progress { display:block; width:100%; height:.8rem; accent-color:var(--tsuifuda-accent,#235e63) }
        .scope { display:flex; align-items:center; justify-content:space-between; gap:.25rem .75rem }
        .scope p { flex:1 1 14rem; overflow-wrap:anywhere }
        .refresh { display:inline-grid; place-items:center; color:var(--tsuifuda-accent,#235e63);
          background:none; border:0; padding-inline:.35rem; text-decoration:underline; text-underline-offset:.18em }
        .comparison { display:block; border-block-start:1px solid var(--tsuifuda-border,#c9d0d3); margin-block-start:.75rem }
        .pause[hidden] { display:inline-block !important; visibility:hidden }
        .refresh span { grid-area:1 / 1 }
        .refresh[aria-busy="true"] span:first-child,
        .refresh:not([aria-busy="true"]) span:last-child { visibility:hidden }
        .refresh[aria-disabled="true"] { opacity:.65 }
        .status { min-block-size:1.4em; overflow-wrap:anywhere }
        .results { min-inline-size:0; margin-top:1.25rem; border:0; padding:0 }
        .table-picker { display:block; margin:.6rem 0 .85rem; max-inline-size:28rem; min-inline-size:0 }
        .table-picker label { display:block; margin:.45rem 0 .25rem; font-weight:650 }
        .table-picker select, .table-picker input { box-sizing:border-box; font:inherit; font-size:max(1em,16px); width:100%;
          min-width:0; min-height:44px; color:inherit; background:transparent; padding:.4rem .65rem;
          border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:var(--tsuifuda-radius,8px) }
        .results-bar .bulk { color:var(--tsuifuda-accent,#235e63); background:transparent;
          border:1px solid var(--tsuifuda-border,#c9d0d3) }
        .active-table { font-weight:700; overflow-wrap:anywhere }
        .page-nav, .table-window { overflow-anchor:none }
        .table-window { display:block }
        .results legend { font-size:1.15rem; font-weight:700; overflow-wrap:anywhere }
        .results-bar, .page-nav { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.45rem; margin:.5rem 0 }
        .results-bar button { background:var(--tsuifuda-accent,#235e63); color:var(--tsuifuda-on-accent,#fff); border:0; font-weight:600 }
        .results-bar button { overflow-wrap:anywhere; max-inline-size:100% }
        .results-bar button:disabled { opacity:.55 }
        .confirm-box { display:block; border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:.6rem; padding:.65rem; margin:.5rem 0 }
        .confirm-box button { margin-inline-end:.4rem }
        .difference-table { border-collapse:collapse; width:100%; table-layout:fixed; font-size:.94em }
        .difference-table th, .difference-table td { text-align:start; vertical-align:top; overflow-wrap:anywhere; padding:.55rem; border-bottom:1px solid var(--tsuifuda-border,#c9d0d3) }
        .difference-table th { font-weight:650 }
        .difference-table th:first-child { width:20% }
        .difference-table label { margin:0; gap:.4rem }
        .difference-table input { flex:none; margin:.2rem 0 0 }
        .value-pair { display:grid; grid-template-columns:minmax(5rem,.7fr) repeat(2,minmax(0,1fr)); align-items:baseline; gap:.5rem; margin:0 }
        .value-pair + .value-pair { border-top:1px solid var(--tsuifuda-border,#c9d0d3); margin-top:.4rem; padding-top:.4rem }
        .value-pair > div { display:block; min-inline-size:0 }
        .value-pair dd { margin:0; white-space:pre-wrap }
        .value-pair .mobile-label { display:none }
        @container (max-width:34rem) {
          .difference-table th:first-child { width:auto }
          .difference-table thead { display:none }
          .difference-table tr, .difference-table th, .difference-table td { display:block }
          .difference-table tbody tr { border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:.65rem; margin-bottom:.55rem }
          .difference-table th, .difference-table td { border:0 }
          .difference-table th { padding-bottom:.1rem }
          .value-pair { grid-template-columns:minmax(0,1fr) }
          .value-pair .mobile-label { display:block; font-weight:650; font-size:.85em }
        }
        [hidden] { display:none !important }
      `);
      if (styleNonce) style.nonce=styleNonce;
      const wrap=make("section"), title=make("h2",s.title), warning=make("p",s.warning), summary=make("p"), status=make("p");
      status.className="status";
      status.setAttribute("role","status"); status.setAttribute("aria-live","polite");
      const label=make("label"), confirmed=make("input"); confirmed.type="checkbox";
      label.append(confirmed,make("span",s.confirm));
      const controls=make("div"), start=make("button",s.start), pause=make("button",s.pause), refresh=make("button");
      refresh.className="refresh";
      refresh.append(make("span",s.again),make("span",s.refreshing));
      refresh.setAttribute("aria-label",s.again);
      pause.className="pause";
      const scopeHeader=make("div"); scopeHeader.className="scope"; scopeHeader.append(summary,refresh);
      const comparisonPanel=make("div"); comparisonPanel.className="comparison";
      const recheck=make("button",s.recheck), recheckHelp=make("p",s.recheckHelp);
      comparisonPanel.append(recheckHelp,recheck);
      for (const button of [start,pause,refresh,recheck]) button.type="button";
      const progressArea=make("div");
      progressArea.className="progress";
      const progressText=make("p"), progress=make("progress");
      progressText.id="tsuifuda-progress-label";
      progress.setAttribute("aria-labelledby",progressText.id);
      progressArea.hidden=true;
      progressArea.append(progressText,progress);
      controls.className="controls";
      const repairArea=make("fieldset"), repairTitle=make("legend"), repairBar=make("div"), repairButton=make("button"), bulkButton=make("button"),
        confirmBox=make("div"), confirmText=make("p"), confirmWrite=make("button",s.confirmWrite), cancelWrite=make("button",s.back),
        pageNav=make("nav"), prev=make("button",s.previous), next=make("button",s.next), pageText=make("span");
      const tablePicker=make("div"), tablePick=make("select"), findTable=make("input"), findLabel=make("label",s.findTable),
        pickLabel=make("label",s.chooseTable), activeHeading=make("p"), emptyTable=make("p",s.noEligible), noTable=make("p",s.noTable);
      tablePicker.className="table-picker";
      tablePick.id="tsuifuda-target-table";findTable.id="tsuifuda-find-table";findTable.type="search";
      pickLabel.htmlFor=tablePick.id;findLabel.htmlFor=findTable.id;
      tablePicker.append(findLabel,findTable,pickLabel,tablePick,noTable);
      activeHeading.className="active-table"; pageText.tabIndex=-1;
      const table=make("table"), head=make("thead"), headerRow=make("tr"), body=make("tbody");
      const tableWindow=make("div"); tableWindow.className="table-window"; tableWindow.append(table);
      table.className="difference-table";
      head.append(headerRow);
      const rowHeading=make("th",s.record), valueHeading=make("th"), valueColumns=make("div");
      rowHeading.scope=valueHeading.scope="col";
      valueColumns.className="value-pair";
      valueColumns.append(make("span",s.field),make("span",s.stored),make("span",s.replacement));
      valueHeading.append(valueColumns);headerRow.append(rowHeading,valueHeading);table.append(head,body);
      repairArea.className="results"; repairBar.className="results-bar"; confirmBox.className="confirm-box"; pageNav.className="page-nav";
      for (const button of [repairButton,bulkButton,confirmWrite,cancelWrite,prev,next]) button.type="button";
      bulkButton.className="bulk";repairBar.append(repairButton,bulkButton);confirmBox.append(confirmText,confirmWrite,cancelWrite);
      pageNav.append(prev,pageText,next);
      repairArea.append(repairTitle,tablePicker,activeHeading,repairBar,confirmBox,pageNav,tableWindow,emptyTable);
      controls.append(start,pause);
      wrap.append(title,scopeHeader,warning,label,controls,comparisonPanel,progressArea,status,repairArea);
      const root = this.#root;
      root.replaceChildren(style,wrap);

      let preview, unlock, controller, running=false, starting=false, preparing=false, resumed=false;
      let generation=0, candidates=[], groups=[], active, confirmMode=null, expiryTimer;
      const pages=new Map();
      const selected=new Set(), pageSize=10;
      const bulkTargets=()=>candidates.filter(row=>row.different && row.expires>Date.now());
      const confirmTargets=()=>confirmMode==="all"?bulkTargets():[...selected];
      const update = () => {
        const canWrite=!!preview?.pending && !preview.review;
        const busy=starting || running || preparing;
        start.hidden=label.hidden=warning.hidden=!canWrite;
        start.disabled=!canWrite || !confirmed.checked || !unlock || busy;
        const canCompare=!!preview?.total && preview.canCompare===true;
        comparisonPanel.hidden=!canCompare;
        recheck.disabled=!canCompare || !unlock || busy;
        pause.hidden=!running;
        controls.hidden=!canWrite && !running;
        refresh.setAttribute("aria-disabled",String(busy));
        refresh.setAttribute("aria-busy",String(preparing));
        confirmed.disabled=busy;
        if (!running) start.textContent = resumed ? s.resume : s.start;
        repairArea.hidden=(!candidates.length && groups.length<2) || !canCompare;
        repairArea.disabled=busy;
        repairButton.textContent=s.repairButton(selected.size);
        repairButton.disabled=!selected.size || busy || !!confirmMode;
        const all=bulkTargets();
        bulkButton.textContent=s.bulk(all.length);
        bulkButton.disabled=!all.length || busy || !!confirmMode;
        confirmBox.hidden=!confirmMode;
        const records=confirmTargets(), count=new Set(records.map(row=>row.url)).size;
        confirmWrite.disabled=busy||!records.length;
        confirmText.textContent=confirmMode==="all"?s.allConfirm(records.length,count):
          s.repairConfirm(records.length)+(count>1?" "+s.tableCount(count):"");
      };
      const api = async (input, signal, url=targets[0].url) => {
        const output=await fetch(url,{method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",signal,
          headers:{"content-type":"application/json"},body:JSON.stringify(input)});
        const result=await output.json();
        if (!output.ok) throw Object.assign(new Error("unprotect"), {uiCode:result?.error});
        return result;
      };
      const prepare = async ({ keepUnchangedStatus=false } = {}) => {
        const version=++generation;
        const previous=preview, previousStatus=status.textContent;
        preparing=true; unlock=undefined;
        if (!preview) status.textContent=s.checking;
        update();
        try {
          const counts={pending:0,done:0,review:0}, snapshots=[];
          for (const target of targets) {
            const local={pending:0,done:0,review:0};
            let cursor=null,result;
            do {
              result=await api({action:"preview",cursor},undefined,target.url);
              if (version!==generation) return false;
              for (const key of Object.keys(local)) local[key]+=result[key];
              cursor=result.cursor;
            } while (cursor!==null);
            snapshots.push({table:result.table,fields:result.fields,canCompare:result.canCompare,...target,...local,
              total:local.pending+local.done+local.review});
            for (const key of Object.keys(local)) counts[key]+=local[key];
          }
          const total=counts.pending+counts.done+counts.review, canCompare=snapshots.some(item=>item.canCompare && item.total);
          const nextPreview={...snapshots[0],...counts,total,canCompare,snapshots,
            comparableTotal:snapshots.filter(item=>item.canCompare).reduce((n,item)=>n+item.total,0)};
          // Prepare before the click so the SDK can start WebAuthn with a user gesture.
          if ((counts.pending && !counts.review) || canCompare) {
            const operation=await prepareUnlock();
            if (version!==generation) return false;
            if (typeof operation!=="function") throw new Error();
            unlock=operation;
          }
          preview=nextPreview;
          if (groups.some(group=>!snapshots.some(item=>item.url===group.url && item.table===group.table && item.canCompare))) showCandidates([]);
          summary.textContent=s.scope(preview);
          const unchanged=previous && JSON.stringify(previous.snapshots)===JSON.stringify(snapshots);
          status.textContent=keepUnchangedStatus && unchanged && previousStatus!==s.blocked ? previousStatus :
            counts.review?s.conflict:counts.pending?"":total?s.done:s.noRows;
          return true;
        } catch {
          if (version===generation) {
            if (groups.length) showCandidates([]);
            status.textContent=s.blocked;
          }
          return false;
        } finally {
          if (version===generation) { preparing=false; update(); }
        }
      };
      const showProgress=(stage,count,total)=>{
        const maximum=Math.max(count,total);
        progressArea.hidden=maximum===0;
        progress.max=Math.max(1,maximum);
        progress.value=count;
        progressText.textContent=stage+" "+count+" / "+maximum;
      };
      const visibleValue=(value,showWhitespace)=>{
        if (value===null) return s.nullValue;
        if (value==="") return s.emptyValue;
        return typeof value==="string" && showWhitespace?JSON.stringify(value):String(value);
      };
      const labelFor=group=>group?.label?group.label+" ("+group.table+")":group?.table??"";
      const visibleCandidates=()=>candidates.filter(item=>item.url===active);
      const renderRows=()=>{
        const records=visibleCandidates(), group=groups.find(item=>item.url===active);
        const page=pages.get(active)??0;
        const first=page*pageSize, last=Math.min(first+pageSize,records.length);
        repairTitle.textContent=s.repairTitle+(groups.length===1?" · "+labelFor(group):"");
        activeHeading.hidden=groups.length<2;
        activeHeading.textContent=groups.length>1?labelFor(group)+" · "+s.mismatches(group?.different??0):"";
        pageText.textContent=s.page(first+1,last,records.length);
        for (const [button,disabled] of [[prev,page===0],[next,last>=records.length]]) button.setAttribute("aria-disabled",String(disabled));
        pageNav.hidden=records.length<=pageSize;
        table.hidden=!records.length;emptyTable.hidden=!!records.length;
        const fragment=document.createDocumentFragment();
        for (const item of records.slice(first,last)) {
          const tr=make("tr"), heading=make("th"), select=make("input"), selectLabel=make("label"), values=make("td");
          const key=Object.entries(item.ids).map(([name,value])=>name+": "+value).join(" / ");
          heading.scope="row"; select.type="checkbox"; select.checked=selected.has(item);
          select.setAttribute("aria-label",s.selectRecord+" "+key);
          select.onchange=()=>{
            if (select.checked) selected.add(item); else selected.delete(item);
            confirmMode=null; update();
          };
          selectLabel.append(select,make("span",key)); heading.append(selectLabel);
          if (!item.fields.length) values.append(make("p",s.receiptReview));
          for (const field of item.fields) {
            const detail=make("dl");detail.className="value-pair";
            detail.append(make("dt",field));
            if (item.current === undefined) detail.append(make("dd",s.unavailable));
            else {
              const current=item.current[field], after=item.values[field];
              const whitespace=typeof current==="string" && typeof after==="string" &&
                current.replace(/\s+/g,"")===after.replace(/\s+/g,"");
              for (const [label,value] of [[s.stored,current],[s.replacement,after]]) {
                const col=make("div"), mobileLabel=make("dt",label);
                mobileLabel.className="mobile-label";
                col.append(mobileLabel,make("dd",visibleValue(value,whitespace)));detail.append(col);
              }
            }
            values.append(detail);
          }
          tr.append(heading,values);fragment.append(tr);
        }
        body.replaceChildren(fragment);update();
      };
      const renderTables=()=>{
        const query=findTable.value.trim().toLocaleLowerCase();
        const matches=new Set(groups.filter(group=>labelFor(group).toLocaleLowerCase().includes(query)));
        const shown=groups.filter(group=>group.url===active||matches.has(group));
        tablePick.replaceChildren(...shown.map(group=>{
          const option=make("option",labelFor(group)+" · "+s.mismatches(group.different));
          option.value=group.url;return option;
        }));
        if (active) tablePick.value=active;
        tablePicker.hidden=groups.length<2;
        findLabel.hidden=findTable.hidden=groups.length<12;
        noTable.hidden=!query || !!matches.size;
      };
      findTable.oninput=renderTables;
      tablePick.onchange=()=>{
        if (!groups.some(group=>group.url===tablePick.value)) return;
        preserveListPosition(activeHeading,()=>{
          active=tablePick.value;confirmMode=null;renderRows();
        });
      };
      const showCandidates=(rows,newGroups=[])=>{
        clearTimeout(expiryTimer);candidates=rows;groups=newGroups;
        if (!groups.some(item=>item.url===active && (rows.some(row=>row.url===active)||item.different))) {
          active=(groups.find(item=>item.different)||groups[0])?.url;
        }
        pages.clear();confirmMode=null;selected.clear();findTable.value="";tableWindow.style.minBlockSize="";renderTables();renderRows();
        if (rows.length) {
          const earliest=rows.reduce((time,row)=>Math.min(time,row.expires),Infinity);
          expiryTimer=setTimeout(()=>{
            showCandidates([]);
            if (!starting && !running) status.textContent=s.repairExpired;
          },Math.max(0,earliest-Date.now()));
        }
      };
      const scrollSurface=()=>{
        for (let node=this;node;) {
          const parent=node.parentElement??node.getRootNode()?.host;
          if (!parent) break;
          if (/auto|scroll|overlay/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight>parent.clientHeight) return parent;
          node=parent;
        }
        return document.scrollingElement;
      };
      let scrollFrame=0;
      const preserveListPosition=(anchor,change)=>{
        const surface=scrollSurface(), position=anchor.getBoundingClientRect().top;
        const oldScroll=surface?.scrollTop??0;
        tableWindow.style.minBlockSize="";
        change();
        if (surface) {
          const desired=surface.scrollTop+anchor.getBoundingClientRect().top-position;
          const reserve=Math.ceil(Math.max(oldScroll,desired)-Math.max(0,surface.scrollHeight-surface.clientHeight));
          if (reserve>0) tableWindow.style.minBlockSize=Math.ceil(tableWindow.getBoundingClientRect().height+reserve)+"px";
        }
        const retainPosition=()=>{
          if (!this.isConnected || !surface || anchor.hidden) return;
          const delta=anchor.getBoundingClientRect().top-position;
          if (Math.abs(delta)>=1) surface.scrollTop+=delta;
        };
        retainPosition();
        cancelAnimationFrame(scrollFrame);
        scrollFrame=requestAnimationFrame(retainPosition);
      };
      const goPage=offset=>{
        const current=pages.get(active)??0, target=current+offset;
        if (target<0 || target*pageSize>=visibleCandidates().length) return;
        preserveListPosition(pageNav,()=>{
          pages.set(active,target);confirmMode=null;renderRows();
          if (root.activeElement?.getAttribute("aria-disabled")==="true") pageText.focus({preventScroll:true});
        });
      };
      prev.onclick=()=>goPage(-1);
      next.onclick=()=>goPage(1);
      const run=async(comparison)=>{
        if ((comparison?recheck:start).disabled) return;
        const action=unlock, version=++generation;
        unlock=undefined; starting=true; update();
        let session;
        try {
          session=await action(); // Runs before any other async call, preserving the user gesture.
          if (version!==generation || !this.isConnected) return;
          if (!comparison) resumed=true;
          starting=false; running=true; controller=new AbortController(); update();
          const signal=controller.signal;
          const repairable=[], scannedTables=[];
          if (comparison) showCandidates([]);
          let checked=0, matched=0, different=0;
          const stage=comparison?s.comparing:s.writing, expected=comparison?preview.comparableTotal:preview.pending;
          const inScope=preview.snapshots.filter(item=>comparison?item.canCompare:item.pending);
          status.textContent="";
          showProgress(stage,0,expected);
          for (const target of inScope) {
            let cursor=null, tableDifferences=0;
            const first=repairable.length;
            do {
              const page=await api({action:comparison?"recheck":"next",cursor},signal,target.url);
              for (const {ids,recordId,envelope,ticket,expires} of page.rows) {
                signal.throwIfAborted();
                const values=await openProtectedFields(session,{publicKey:page.publicKey,recordId,envelope},target.fields);
                signal.throwIfAborted();
                const outcome=await api({action:comparison?"compare":"write",ids,ticket,expires,values},signal,target.url);
                if (comparison) {
                  if (outcome.state==="match") matched++;
                  else if (outcome.state==="different") {different++;tableDifferences++;}
                  else throw new Error("Unexpected comparison result");
                  if (outcome.repair) repairable.push({url:target.url,ids,values,different:outcome.state==="different",...outcome.repair});
                }
                showProgress(stage,++checked,expected);
              }
              cursor=page.cursor;
            } while (cursor!==null);
            if (comparison) scannedTables.push({...target,different:tableDifferences,repairable:repairable.length-first});
          }
          if (comparison) {
            showProgress(stage,checked,checked);
            status.textContent=s.compared(matched,different);
            showCandidates(repairable,scannedTables);
          } else {
            status.textContent=s.verifying;
            let pending=0, scanned=0;
            showProgress(s.auditing,0,preview.total);
            for (const target of preview.snapshots) {
              let cursor=null;
              do {
                const audit=await api({action:"audit",cursor},signal,target.url);
                pending+=audit.pending;cursor=audit.cursor;
                scanned+=audit.scanned;
                showProgress(s.auditing,scanned,preview.total);
              } while (cursor!==null);
            }
            showProgress(s.auditing,scanned,scanned);
            status.textContent=pending?s.incomplete:s.done;
            confirmed.checked=false;
          }
        } catch(error) {
          status.textContent=controller?.signal.aborted?(comparison?s.pausedComparison:s.cancelled):
            ["conflict","already-processed"].includes(error?.uiCode)?s.conflict:s.blocked;
        } finally {
          session?.close?.();starting=false;running=false;controller=undefined;
          if (version===generation) {
            const last=status.textContent;
            if (await prepare() && (!preview.review || comparison)) {
              status.textContent=!comparison && last===s.done && preview.pending?s.incomplete:last;
            }
          } else update();
        }
      };
      const beginConfirm=(mode,button)=>{
        if (button.disabled || repairArea.hidden) return;
        confirmMode=mode;update();cancelWrite.focus({preventScroll:true});
      };
      repairButton.onclick=()=>beginConfirm("selected",repairButton);
      bulkButton.onclick=()=>beginConfirm("all",bulkButton);
      cancelWrite.onclick=()=>{
        const button=confirmMode==="all"?bulkButton:repairButton;
        confirmMode=null;update();button.focus({preventScroll:true});
      };
      confirmWrite.onclick=async()=>{
        if (!confirmMode || starting || running || preparing) return;
        const targets=confirmTargets();
        if (!targets.length) return;
        const removed=new Set(), fixed=new Set(), version=++generation;
        let written=0, skipped=0, unknown=false;
        starting=true;confirmMode=null;update();
        try {
          for (const target of targets) {
            if (!this.isConnected || generation!==version) break;
            if (target.expires<=Date.now()) { skipped++;removed.add(target);continue; }
            try {
              const result=await api({action:"repair",ids:target.ids,ticket:target.ticket,expires:target.expires,values:target.values,confirm:true},undefined,target.url);
              if (result.state!=="done") throw Error("Unknown write result");
              written++; removed.add(target); fixed.add(target);
            } catch(error) {
              if (["conflict","forbidden","bad-request"].includes(error?.uiCode)) {
                skipped++;removed.add(target);
              } else {
                unknown=true;removed.add(target);break;
              }
            }
          }
        } finally {
          starting=false;
          if (generation===version) {
            const unresolved=candidates.filter(item=>!removed.has(item));
            const remainingGroups=groups.map(group=>({...group,different:group.different-
              [...fixed].filter(item=>item.url===group.url && item.different).length}));
            showCandidates(unresolved,remainingGroups);
            const message=s.repairResult(written,skipped)+(unknown?" "+s.repairUnknown:skipped?" "+s.repairSkipped:"");
            status.textContent=message;
            if (await prepare()) status.textContent=message;
          } else update();
        }
      };
      start.onclick=()=>void run(false);
      recheck.onclick=()=>void run(true);
      this.#disconnect = () => { generation++; preparing=false; running=false; controller?.abort(); cancelAnimationFrame(scrollFrame); showCandidates([]); };
      confirmed.onchange=update;
      pause.onclick=()=>controller?.abort();
      refresh.onclick=()=>{
        if (refresh.getAttribute("aria-disabled")!=="true") void prepare({keepUnchangedStatus:true});
      };
      update();
      await prepare();
    }
    disconnectedCallback() { this.#disconnect?.(); }
  });
}
