import { openProtectedFields } from "./browser.mjs";

const tag = "tsuifuda-unprotect";
const strings = {
  en: { title:"Remove encryption", saveChoice:"Save decrypted values", compareChoice:"Compare with database values",
    writes:"Changes the database", readOnly:"Does not change the database",
    nothingToSave:"No records are waiting to be saved.", saveNeedsReview:"Review the records that may have changed before saving.",
    warning:"Save decrypted values to columns already prepared. This does not add columns or switch the application to plaintext.",
    confirm:"Save the decrypted values as plaintext.", selectedFields:"Fields to restore", checking:"Checking scope…",
    start:"Authenticate and save", pause:"Pause", resume:"Authenticate and resume", again:"Refresh counts", refreshing:"Refreshing counts…",
    scope:(data)=>(data.snapshots.length>1?data.snapshots.length+" tables":data.table+" · "+data.fields.join(", "))+" · "+data.pending+" pending / "+data.done+" written back / "+data.review+" need review",
    hideValues:"Hide values", resumeWork:"Resume with passkey", reopenWork:"Show results with passkey", restartWork:"Clear resume information",
    restartConfirm:"Clear the information used to resume this operation? Changes already saved to the database are kept.",
    saveProgress:"Saving decrypted values", saveResult:"Save result", compareProgress:"Comparing database values",
    compareResult:"Comparison result", repairProgress:"Fixing differences", fixResult:"Repair result", operationResult:"Operation result",
    locked:(n)=>"Values are hidden. Last known differences: "+n+".",
    opening:"Opening results", authenticating:"Waiting for your passkey…", returnToTab:"Return to this tab to continue.",
    authRetry:"Passkey verification did not complete. Try opening the results again.",
    reopenRetry:"Could not reopen the results. The saved progress is still available; try again.",
    resolved:"No differences remain.", needsAttention:(n)=>n+" records still need review.",
    pausedWork:"Work is paused. Resume with your passkey; completed records are not repeated.",
    tableCount:(n)=>n+" tables", mismatches:(n)=>n+" different", noEligible:"No records in this table can be written back.", tables:"Compared tables",
    writing:"Writing back", auditing:"Checking write-back", comparing:"Comparing values", noRows:"No records in scope.",
    recheck:"Decrypt and compare", recheckHelp:"Use your passkey to decrypt every record in scope and compare it with the stored value. This does not write to the database.",
    compared:(matched,different)=>"Comparison complete: "+matched+" matched / "+different+" differed. Nothing was written.",
    pausedComparison:"Comparison paused. Recheck again to start from the beginning.",
    stored:"Current database value", replacement:"Value after write-back", nullValue:"No value (NULL)", emptyValue:"Empty string",
    repairTitle:"Differences by table", flaggedTitle:"Records to review",
    repairHelp:"Fixing a difference replaces the current database value with the decrypted value shown in the list.",
    needsComparison:"Some records may have changed after being saved. Compare the values before trying to save them again.", record:"Record", field:"Field", selectRecord:"Select record",
    chooseTable:"Table to display", findTable:"Filter tables by name", noTable:"No matching tables",
    clearSelection:"Clear selection", bulk:(n)=>"Fix all differences ("+n+")",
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
  ja: { title:"暗号化の一括解除", saveChoice:"復号した値を保存", compareChoice:"DBの値と照合",
    writes:"DBを変更する", readOnly:"DBを変更しない",
    nothingToSave:"未保存の行はありません。", saveNeedsReview:"保存後に変更された可能性がある行を、先に確認してください。",
    warning:"復号した値を、用意済みの保存先に平文で保存します。この操作ではカラムの追加やアプリの切り替えは行いません。",
    confirm:"復号した値を平文で保存する", selectedFields:"平文に戻す項目", checking:"対象データを確認中…", start:"認証して平文で保存",
    pause:"一時停止", resume:"再認証して保存を再開", again:"件数を更新", refreshing:"件数を更新中…",
    scope:(data)=>(data.snapshots.length>1?"対象 "+data.snapshots.length+"テーブル":data.table+"・"+data.fields.join("、"))+"｜未保存 "+data.pending+"件／平文保存済み "+data.done+"件／要確認 "+data.review+"件",
    hideValues:"値を隠す", resumeWork:"パスキーで再開", reopenWork:"パスキーで結果を開く", restartWork:"再開情報を消す",
    restartConfirm:"この操作の再開情報を消しますか？ DBに保存済みの変更は残ります。",
    saveProgress:"平文で保存中", saveResult:"保存結果", compareProgress:"照合中",
    compareResult:"照合結果", repairProgress:"不一致を修正中", fixResult:"修正結果", operationResult:"処理結果",
    locked:(n)=>"値は非表示です。前回確認した不一致： "+n+"件。",
    opening:"差分を表示中", authenticating:"パスキーの認証待ちです…", returnToTab:"このタブに戻ると処理を続けます。",
    authRetry:"パスキーの認証が完了しませんでした。もう一度お試しください。",
    reopenRetry:"差分を表示できませんでした。進捗は残っているので、もう一度お試しください。",
    resolved:"不一致はありません。", needsAttention:(n)=>n+"件は要確認です。",
    pausedWork:"一時停止しました。パスキーで再開すると、完了した行を除いて続けます。",
    tableCount:(n)=>"対象 "+n+"テーブル", mismatches:(n)=>"不一致 "+n+"件", noEligible:"このテーブルに修正できる行はありません。", tables:"照合したテーブル",
    writing:"復号した値を保存中", auditing:"保存結果を確認中", comparing:"現在のDBの値と比較中", noRows:"対象のデータがありません。",
    recheck:"復号して照合", recheckHelp:"暗号文を復号し、現在DBに入っている値と比べます。値の保存や上書きは行いません。",
    compared:(matched,different)=>"照合完了：一致 "+matched+"件／不一致 "+different+"件。DBの値は変更していません。",
    pausedComparison:"照合を中断しました。再照合すると最初から確認します。",
    stored:"現在のDBの値", replacement:"修正後のDBの値（復号した値）", nullValue:"値なし（NULL）", emptyValue:"空文字（0文字）",
    repairTitle:"テーブル別の不一致", flaggedTitle:"要確認の行",
    repairHelp:"修正すると、現在のDBの値を、一覧にある復号後の値で置き換えます。",
    needsComparison:"保存後に変更された可能性がある行があります。復号して照合すると、実際に値が違うか確認できます。", record:"レコード", field:"項目", selectRecord:"レコードを選択",
    chooseTable:"表示するテーブル", findTable:"テーブル名で絞り込む", noTable:"一致するテーブルがありません",
    clearSelection:"選択をクリア", bulk:(n)=>"不一致を一括修正（"+n+"件）",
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
      const checkMark=()=>{
        const mark=make("span");mark.className="ios-check";mark.setAttribute("aria-hidden","true");
        return mark;
      };
      const style = make("style",`
        :host { display:block; font:inherit; color:inherit; container-type:inline-size }
        section { border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:var(--tsuifuda-radius,12px); padding:1rem }
        .progress { display:block; margin-top:.6rem }
        .progress-head { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:start; gap:.35rem .65rem; margin-bottom:.35rem }
        .progress-head p { margin:0; overflow-wrap:anywhere }
        .work-actions { display:grid; grid-template-columns:minmax(0,1fr); gap:0 }
        .work-actions > button { grid-area:1 / 1; border:1px solid var(--tsuifuda-border,#c9d0d3);
          font-size:.9em; padding:.4rem .62rem }
        .work-actions > button[hidden] { display:inline-block !important; visibility:hidden }
        .work-actions .pause { background:transparent; color:inherit }
        h2 { margin:0 0 .75rem } p { margin:.65rem 0 }
        label { display:flex; gap:.5rem; align-items:flex-start; margin:.8rem 0 }
        .check-label { position:relative; box-sizing:border-box; min-height:44px; align-items:center; cursor:pointer }
        .check-label > input[type="checkbox"] { position:absolute; inline-size:1px; block-size:1px; margin:0; opacity:0 }
        .ios-check { display:grid; box-sizing:border-box; flex:0 0 22px; inline-size:22px; block-size:22px; place-items:center;
          border:1.5px solid var(--tsuifuda-selection-border,#737b86); border-radius:50%; background:transparent }
        .ios-check::after { content:""; inline-size:5px; block-size:9px; border:solid #fff; border-width:0 2px 2px 0;
          transform:translateY(-1px) rotate(45deg); visibility:hidden }
        .check-label > input:checked + .ios-check { background:var(--tsuifuda-selection-accent,#007aff);
          border-color:var(--tsuifuda-selection-accent,#007aff) }
        .check-label > input:checked + .ios-check::after { visibility:visible }
        .check-label > input:focus-visible + .ios-check { outline:2px solid var(--tsuifuda-selection-accent,#007aff); outline-offset:3px }
        .check-label > input:disabled + .ios-check { opacity:.45 }
        @media (forced-colors:active) {
          .ios-check { border-color:CanvasText }
          .check-label > input:checked + .ios-check { forced-color-adjust:none; background:Highlight; border-color:Highlight }
          .check-label > input:checked + .ios-check::after { border-color:HighlightText }
        }
        div { display:flex; flex-wrap:wrap; gap:.5rem }
        button { font:inherit; min-height:2.75rem; padding:.4rem .8rem; border-radius:var(--tsuifuda-radius,8px) }
        .controls > button:first-child:not(:disabled) { background:var(--tsuifuda-accent,#235e63); color:var(--tsuifuda-on-accent,#fff) }
        progress { display:block; width:100%; height:.8rem; accent-color:var(--tsuifuda-accent,#235e63) }
        .scope { display:flex; align-items:center; justify-content:space-between; gap:.25rem .75rem }
        .scope p { flex:1 1 14rem; overflow-wrap:anywhere }
        .refresh { display:inline-grid; place-items:center; color:var(--tsuifuda-accent,#235e63);
          background:none; border:0; padding-inline:.35rem; text-decoration:underline; text-underline-offset:.18em }
        .operation-options { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr)); gap:.65rem; margin-block-start:.75rem }
        .operation-option { display:block; min-inline-size:0; border:1px solid var(--tsuifuda-border,#c9d0d3);
          border-radius:var(--tsuifuda-radius,12px); padding:.75rem }
        .operation-option h3, .result-subhead h4 { margin:0; font-size:1.05em }
        .operation-tag { font-size:.82em; font-weight:650; display:inline-block; margin-block-start:.25rem }
        .result-subhead { display:block; margin:.65rem 0 .35rem }
        .result-subhead p { margin:.3rem 0 .65rem }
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
        .results-bar .bulk, .results-bar .clear-selection { color:var(--tsuifuda-accent,#235e63); background:transparent;
          border:1px solid var(--tsuifuda-border,#c9d0d3) }
        .page-nav, .table-window { overflow-anchor:none }
        .table-window { display:block }
        .result-zone { display:block; margin-top:1rem; padding:.9rem; border:1px solid var(--tsuifuda-border,#c9d0d3);
          border-radius:var(--tsuifuda-radius,12px) }
        .result-header { display:flex; min-block-size:44px; align-items:center; justify-content:space-between; gap:.4rem .8rem }
        .result-header h3 { font-size:1.15em; margin:0; min-inline-size:0; overflow-wrap:anywhere }
        .value-toggle, .resume-secondary { background:none; color:var(--tsuifuda-accent,#235e63); border:0; padding:.35rem .5rem }
        .lock-panel { display:block; margin-top:.25rem }
        .resume-secondary { font-size:.85em; text-decoration:underline; text-underline-offset:.18em; padding-inline:0 }
        .resume-primary { color:var(--tsuifuda-on-accent,#fff); background:var(--tsuifuda-accent,#235e63); font-weight:600 }
        .resume-primary:disabled, .resume-secondary:disabled { opacity:.6 }
        .results { margin-top:.5rem }
        .results legend { font-size:1.15rem; font-weight:700; overflow-wrap:anywhere }
        .results-bar, .page-nav { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:.45rem; margin:.5rem 0 }
        .results-bar button { background:var(--tsuifuda-accent,#235e63); color:var(--tsuifuda-on-accent,#fff); border:0; font-weight:600 }
        .results-bar button { overflow-wrap:anywhere; max-inline-size:100% }
        .results-bar button:disabled, .results-bar [aria-disabled="true"] { opacity:.55 }
        .confirm-box { display:block; border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:.6rem; padding:.65rem; margin:.5rem 0 }
        .confirm-box button { margin-inline-end:.4rem }
        .difference-table { border-collapse:collapse; width:100%; table-layout:fixed; font-size:.94em }
        .difference-table th, .difference-table td { text-align:start; vertical-align:top; overflow-wrap:anywhere; padding:.55rem; border-bottom:1px solid var(--tsuifuda-border,#c9d0d3) }
        .difference-table th { font-weight:650 }
        .difference-table th:first-child { width:20% }
        .difference-table label { margin:0; gap:.4rem }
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
      label.className="check-label";
      label.append(confirmed,checkMark(),make("span",s.confirm));
      const controls=make("div"), start=make("button",s.start), pause=make("button",s.pause), refresh=make("button");
      refresh.className="refresh";
      refresh.append(make("span",s.again),make("span",s.refreshing));
      refresh.setAttribute("aria-label",s.again);
      pause.className="pause";
      const scopeHeader=make("div"); scopeHeader.className="scope"; scopeHeader.append(summary,refresh);
      const fieldScope=make("p");
      fieldScope.hidden=true;
      fieldScope.className="field-scope";
      const comparisonPanel=make("div"), savePanel=make("div"), saveReason=make("p"), operationOptions=make("div");
      comparisonPanel.className="operation-option comparison";savePanel.className="operation-option save-option";
      operationOptions.className="operation-options";
      const recheck=make("button",s.recheck), recheckHelp=make("p",s.recheckHelp);
      const tagFor=text=>{const hint=make("span",text);hint.className="operation-tag";return hint;};
      comparisonPanel.append(make("h3",s.compareChoice),tagFor(s.readOnly),recheckHelp,recheck);
      savePanel.append(make("h3",s.saveChoice),tagFor(s.writes),warning,saveReason,label,controls);
      operationOptions.append(savePanel,comparisonPanel);
      for (const button of [start,pause,refresh,recheck]) button.type="button";
      const resultZone=make("div"), resultHeader=make("div"), resultTitle=make("h3",s.operationResult),
        lockPanel=make("div"), workActions=make("div"), panelStatus=make("p"),
        hideValues=make("button",s.hideValues), unlockResults=make("button",s.resumeWork), restartWork=make("button",s.restartWork);
      resultZone.className="result-zone";resultHeader.className="result-header";
      lockPanel.className="lock-panel";workActions.className="work-actions";
      hideValues.className="value-toggle";unlockResults.className="resume-primary";restartWork.className="resume-secondary";
      hideValues.type=unlockResults.type=restartWork.type="button";
      panelStatus.setAttribute("aria-live","polite");
      resultHeader.append(resultTitle,hideValues);
      workActions.append(pause,unlockResults);lockPanel.append(restartWork);
      const progressArea=make("div");
      progressArea.className="progress";
      const progressText=make("p"), progress=make("progress"), progressHead=make("div");
      progressHead.className="progress-head";
      progressText.id="tsuifuda-progress-label";
      progress.setAttribute("aria-labelledby",progressText.id);
      progressArea.hidden=progress.hidden=true;
      progressHead.append(progressText,panelStatus,workActions);progressArea.append(progressHead,progress);
      controls.className="controls";
      const repairArea=make("fieldset"), repairTitle=make("legend"), repairBar=make("div"), repairButton=make("button"), clearButton=make("button",s.clearSelection), bulkButton=make("button"),
        confirmBox=make("div"), confirmText=make("p"), confirmWrite=make("button",s.confirmWrite), cancelWrite=make("button",s.back),
        pageNav=make("nav"), prev=make("button",s.previous), next=make("button",s.next), pageText=make("span");
      const tablePicker=make("div"), tablePick=make("select"), findTable=make("input"), findLabel=make("label",s.findTable),
        pickLabel=make("label",s.chooseTable), emptyTable=make("p",s.noEligible), noTable=make("p",s.noTable);
      tablePicker.className="table-picker";
      tablePick.id="tsuifuda-target-table";findTable.id="tsuifuda-find-table";findTable.type="search";
      pickLabel.htmlFor=tablePick.id;findLabel.htmlFor=findTable.id;
      tablePicker.append(findLabel,findTable,pickLabel,tablePick,noTable);
      pageText.tabIndex=-1;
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
      for (const button of [repairButton,clearButton,bulkButton,confirmWrite,cancelWrite,prev,next]) button.type="button";
      bulkButton.className="bulk";clearButton.className="clear-selection";
      repairBar.append(repairButton,clearButton,bulkButton);confirmBox.append(confirmText,confirmWrite,cancelWrite);
      pageNav.append(prev,pageText,next);
      const resultSubhead=make("div"), mismatchTitle=make("h4",s.repairTitle), mismatchHelp=make("p",s.repairHelp);
      resultSubhead.className="result-subhead";
      resultSubhead.append(mismatchTitle,mismatchHelp);
      repairTitle.hidden=true;
      repairArea.setAttribute("aria-label",s.repairTitle);
      repairArea.append(repairTitle,tablePicker,repairBar,confirmBox,pageNav,tableWindow,emptyTable);
      resultZone.append(resultHeader,progressArea,status,lockPanel,resultSubhead,repairArea);
      controls.append(start);
      wrap.append(title,scopeHeader,fieldScope,operationOptions,resultZone);
      const root = this.#root;
      root.replaceChildren(style,wrap);

      let preview, unlock, controller, running=false, starting=false, preparing=false, resumed=false;
      let generation=0, candidates=[], groups=[], active, confirmMode=null, locked=false, authorized=false, authenticating=false;
      let reopening=false, awaitingVisible=false, reopenCount=0, reopenTotal=0, cancelVisibilityWait, lockNotice="", lastKind;
      let saved={job:null,result:null,attention:0};
      const targetUrls=new Set(targets.map(target=>target.url));
      const storageKey="tsuifuda:unprotect:checkpoint-v1:"+JSON.stringify([...targetUrls]);
      const remember=()=>{
        try {
          if (saved.job || saved.result?.marks.length || saved.attention) sessionStorage.setItem(storageKey,JSON.stringify(saved));
          else sessionStorage.removeItem(storageKey);
        } catch { /* Private browsing or storage quota: the current tab can still resume. */ }
      };
      try {
        const cached=JSON.parse(sessionStorage.getItem(storageKey)??"null");
        if (cached && (cached.job || Array.isArray(cached.result?.marks))) {
          const marks=[...(cached.result?.marks??[]),...(cached.job?.queue??[])];
          if (marks.every(mark=>targetUrls.has(mark.url) && typeof mark.resume==="string")) {
            saved={job:cached.job??null,result:cached.result??null,attention:cached.attention??0};
            locked=!!saved.job||!!saved.result?.marks.length;
          }
        }
      } catch { /* Nothing to recover. */ }
      const pages=new Map();
      const selected=new Set(), pageSize=10;
      const bulkTargets=()=>candidates.filter(row=>row.different);
      const confirmTargets=()=>confirmMode==="all"?bulkTargets():[...selected];
      const update = () => {
        const canWrite=preview?.canWrite===true;
        const busy=starting || running || preparing;
        savePanel.hidden=!preview;
        saveReason.hidden=canWrite;
        saveReason.textContent=preview?.review?s.saveNeedsReview:s.nothingToSave;
        start.hidden=label.hidden=!canWrite;
        start.disabled=!canWrite || !confirmed.checked || !unlock || busy || locked;
        const canCompare=!!preview?.total && preview.canCompare===true;
        comparisonPanel.hidden=!canCompare;
        recheck.disabled=!canCompare || !unlock || busy || locked;
        const hasResults=!!candidates.length && canCompare;
        const showLocked=locked||reopening;
        const hasWork=starting||running||showLocked;
        resultZone.hidden=!hasResults&&!hasWork&&!status.textContent;
        const operation=saved.job?.kind??lastKind;
        resultTitle.textContent=operation==="save"?(hasWork?s.saveProgress:s.saveResult):
          operation==="repair"?(hasWork?s.repairProgress:s.fixResult):
          operation==="compare"?(hasWork?s.compareProgress:s.compareResult):
          operation==="view"||hasResults?s.compareResult:s.operationResult;
        const hasDifferences=groups.some(group=>group.different>0);
        resultSubhead.hidden=showLocked||running||(!hasResults&&!hasDifferences);
        mismatchTitle.textContent=hasDifferences?s.repairTitle:s.flaggedTitle;
        mismatchHelp.hidden=!hasResults;
        progressArea.hidden=!hasWork&&progress.hidden;
        progressText.hidden=showLocked;
        panelStatus.hidden=!showLocked;
        status.hidden=showLocked;
        lockPanel.hidden=!showLocked||reopening;
        hideValues.hidden=!hasResults||showLocked;
        unlockResults.hidden=!showLocked||reopening;
        unlockResults.textContent=saved.job?s.resumeWork:s.reopenWork;
        unlockResults.disabled=busy || !unlock;
        restartWork.hidden=!showLocked||reopening;
        restartWork.disabled=busy;
        panelStatus.textContent=awaitingVisible?s.returnToTab:authenticating?s.authenticating:
          reopening?s.opening+" "+reopenCount+" / "+reopenTotal:showLocked?(lockNotice||lockMessage()):"";
        pause.hidden=!running;
        controls.hidden=!canWrite;
        refresh.setAttribute("aria-disabled",String(busy));
        refresh.setAttribute("aria-busy",String(preparing));
        confirmed.disabled=busy;
        if (!running) start.textContent = resumed ? s.resume : s.start;
        repairArea.hidden=showLocked || !hasResults;
        repairArea.disabled=busy;
        repairButton.textContent=s.repairButton(selected.size);
        repairButton.disabled=!selected.size || busy || !!confirmMode;
        clearButton.setAttribute("aria-disabled",String(!selected.size||busy));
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
            snapshots.push({table:result.table,fields:result.fields,partial:result.partial===true,live:result.live===true,canCompare:result.canCompare,...target,...local,
              total:local.pending+local.done+local.review});
            for (const key of Object.keys(local)) counts[key]+=local[key];
          }
          const total=counts.pending+counts.done+counts.review, canCompare=snapshots.some(item=>item.canCompare && item.total);
          const canWrite=counts.pending>0 && snapshots.every(item=>!item.review || item.live);
          const nextPreview={...snapshots[0],...counts,total,canCompare,canWrite,snapshots,
            comparableTotal:snapshots.filter(item=>item.canCompare).reduce((n,item)=>n+item.total,0)};
          // Prepare before the click so the SDK can start WebAuthn with a user gesture.
          if (canWrite || canCompare || locked) {
            const operation=await prepareUnlock();
            if (version!==generation) return false;
            if (typeof operation!=="function") throw new Error();
            unlock=operation;
          }
          preview=nextPreview;
          if (groups.some(group=>!snapshots.some(item=>item.url===group.url && item.table===group.table && item.canCompare))) {
            if (!locked) lock();
          }
          summary.textContent=s.scope(preview);
          const partial=snapshots.filter(item=>item.partial);
          fieldScope.hidden=!partial.length;
          fieldScope.textContent=partial.length?s.selectedFields+": "+partial.map(item=>
            item.table+" ("+item.fields.join(", ")+")").join(" · "):"";
          const unchanged=previous && JSON.stringify(previous.snapshots)===JSON.stringify(snapshots);
          status.textContent=locked ? lockMessage() :
            keepUnchangedStatus && unchanged && previousStatus!==s.blocked ? previousStatus :
            counts.review&&canCompare?s.needsComparison:counts.review?s.needsAttention(counts.review):counts.pending?"":total?s.done:s.noRows;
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
        progress.hidden=maximum===0;
        progressArea.hidden=maximum===0&&!running&&!locked;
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

        table.setAttribute("aria-label",group?labelFor(group)+" · "+s.mismatches(group.different):s.repairTitle);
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
          selectLabel.className="check-label";
          selectLabel.append(select,checkMark(),make("span",key)); heading.append(selectLabel);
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
      const rememberView=()=>{
        if (saved.result&&active) {
          saved.result.view={url:active,page:pages.get(active)??0};
          remember();
        }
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
        preserveListPosition(tablePicker,()=>{
          active=tablePick.value;confirmMode=null;renderRows();rememberView();
        });
      };
      const showCandidates=(rows,newGroups=[])=>{
        candidates=rows;groups=newGroups;
        if (!groups.some(item=>item.url===active && (rows.some(row=>row.url===active)||item.different))) {
          active=(groups.find(item=>item.different)||groups[0])?.url;
        }
        pages.clear();
        const view=saved.result?.view;
        if (view && groups.some(group=>group.url===view.url)) {
          active=view.url;
          const last=Math.max(0,Math.ceil(rows.filter(row=>row.url===active).length/pageSize)-1);
          if (Number.isSafeInteger(view.page)) pages.set(active,Math.max(0,Math.min(view.page,last)));
        }
        confirmMode=null;selected.clear();findTable.value="";tableWindow.style.minBlockSize="";renderTables();renderRows();
      };
      const lockMessage=()=>saved.job?s.pausedWork:
        s.locked(saved.result?.groups?.reduce((n,group)=>n+group.different,0)??0);
      const lock=()=>{
        if (locked || (!saved.job && !saved.result?.marks.length && !running)) return;
        locked=true;authorized=false;reopening=false;lockNotice="";
        controller?.abort();
        showCandidates([]);
        status.textContent=lockMessage();
        remember();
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
          pages.set(active,target);confirmMode=null;renderRows();rememberView();
          if (root.activeElement?.getAttribute("aria-disabled")==="true") pageText.focus({preventScroll:true});
        });
      };
      prev.onclick=()=>goPage(-1);
      next.onclick=()=>goPage(1);
      const rowErrors=new Set(["conflict","forbidden","invalid-checkpoint","already-processed"]);
      const markFor=row=>({url:row.url,resume:row.resume,different:row.different});
      const groupFor=(shots,url)=>shots.find(group=>group.url===url);
      const dropMark=(mark,fixed)=>{
        const result=saved.result;
        if (!result) return;
        result.marks=result.marks.filter(item=>item.resume!==mark.resume);
        if (fixed && mark.different) {
          const group=groupFor(result.groups,mark.url);
          if (group) {group.different=Math.max(0,group.different-1);result.matched++;}
        }
      };
      async function candidateFor(mark,session,signal,cached){
        try {
          const upcoming=await api({action:"resume-row",resume:mark.resume},signal,mark.url);
          if (upcoming.state!=="ready") return upcoming;
          const target=groupFor(preview.snapshots,mark.url);
          if (!target?.canCompare) return {state:"changed"};
          const values=cached??await openProtectedFields(session,upcoming,target.fields);
          signal.throwIfAborted();
          const outcome=await api({action:"compare",ids:upcoming.ids,ticket:upcoming.ticket,expires:upcoming.expires,values,resume:mark.resume},signal,mark.url);
          return outcome.repair ? {state:"ready",row:{url:mark.url,ids:upcoming.ids,values,different:outcome.state==="different",...outcome.repair}} :
            {state:outcome.state==="done"?"done":"changed"};
        } catch(error) {
          if (rowErrors.has(error?.uiCode)) return {state:"changed"};
          throw error;
        }
      }
      async function restoreResults(session,signal,opened=new Map()){
        const rows=[], marks=[...saved.result?.marks??[]];
        if (reopening) {reopenCount=0;reopenTotal=marks.length;update();}
        for (const mark of marks) {
          signal.throwIfAborted();
          const candidate=opened.get(mark.resume)??(await candidateFor(mark,session,signal));
          signal.throwIfAborted();
          if (candidate.state==="ready") rows.push(candidate.row);
          else {
            dropMark(mark,candidate.state==="done");
            if (candidate.state!=="done") saved.attention++;
            remember();
          }
          if (reopening) {reopenCount++;update();}
        }
        return rows;
      }
      function resultMessage(){
        if (!saved.result) return saved.attention?s.needsAttention(saved.attention):"";
        const differences=saved.result.groups.reduce((n,group)=>n+group.different,0);
        return !differences && !saved.attention && !saved.result.marks.length ? s.resolved :
          s.compared(saved.result.matched,differences)+(saved.attention?" "+s.needsAttention(saved.attention):"");
      }
      async function scan(job,session,signal,opened){
        const comparison=job.kind==="compare";
        const stage=comparison?s.comparing:s.writing;
        const expected=comparison?preview.comparableTotal:Math.max(job.checked,job.expected);
        showProgress(stage,job.checked,expected);
        for (;job.index<job.urls.length;) {
          const target=groupFor(preview.snapshots,job.urls[job.index]);
          if (!target || (comparison&&!target.canCompare)) throw Error("Scope changed");
          const input={action:comparison?"recheck":"next"};
          if (job.cursor) input.checkpoint=job.cursor;
          const page=await api(input,signal,target.url);
          let count=0, matched=0, different=0, changed=0;
          const batch=[];
          for (const row of page.rows) {
            signal.throwIfAborted();
            const values=await openProtectedFields(session,{publicKey:page.publicKey,...row},target.fields);
            signal.throwIfAborted();
            let outcome;
            try {
              outcome=await api({action:comparison?"compare":"write",ids:row.ids,ticket:row.ticket,expires:row.expires,values},signal,target.url);
            } catch (error) {
              if (!target.live || !["conflict","already-processed"].includes(error.uiCode)) throw error;
              if (comparison) changed++;
              showProgress(stage,job.checked+(++count),expected);
              continue;
            }
            if (comparison) {
              if (outcome.state==="match") matched++;
              else if (outcome.state==="different") different++;
              else throw Error("Unexpected comparison result");
              if (outcome.repair) batch.push({url:target.url,ids:row.ids,values,different:outcome.state==="different",...outcome.repair});
            }
            showProgress(stage,job.checked+(++count),expected);
          }
          signal.throwIfAborted();
          if (comparison) {
            saved.result.matched+=matched;
            saved.attention+=changed;
            groupFor(saved.result.groups,target.url).different+=different;
            for (const row of batch) {
              saved.result.marks.push(markFor(row));
              opened.set(row.resume,{state:"ready",row});
            }
          }
          job.checked+=count;
          if (page.checkpoint===null) {job.index++;job.cursor=null;}
          else if (typeof page.checkpoint==="string") job.cursor=page.checkpoint;
          else throw Error("Missing restart cursor");
          remember();
        }
        if (comparison) {
          showProgress(stage,job.checked,job.checked);
          return await restoreResults(session,signal,opened);
        }
        status.textContent=s.verifying;
        let pending=0,scanned=0;
        showProgress(s.auditing,0,preview.total);
        for (const target of preview.snapshots) {
          let cursor=null;
          do {
            signal.throwIfAborted();
            const audit=await api({action:"audit",cursor},signal,target.url);
            pending+=audit.pending;cursor=audit.cursor;scanned+=audit.scanned;
            showProgress(s.auditing,scanned,preview.total);
          } while (cursor!==null);
        }
        signal.throwIfAborted();
        showProgress(s.auditing,scanned,scanned);
        confirmed.checked=false;
        return pending?s.incomplete:s.done;
      }
      async function repair(job,session,signal,opened){
        let checked=job.written+job.skipped;
        const expected=checked+job.queue.length;
        showProgress(s.repairProgress,checked,expected);
        while (job.queue.length) {
          signal.throwIfAborted();
          const mark=job.queue[0];
          let item=opened.get(mark.resume)??(await candidateFor(mark,session,signal));
          if (item.state==="ready" && item.row.expires<=Date.now()+1000) {
            item=await candidateFor(mark,session,signal,item.row.values);
          }
          signal.throwIfAborted();
          let fixed=item.state==="done";
          if (item.state==="ready") {
            try {
              const row=item.row;
              const result=await api({action:"repair",ids:row.ids,ticket:row.ticket,expires:row.expires,values:row.values,confirm:true},signal,row.url);
              if (result.state!=="done") throw Error("Unverified write");
              fixed=true;
            } catch(error) {
              // A conflict may have been a response lost after a successful write.
              if (!rowErrors.has(error?.uiCode)) throw error;
              const state=await candidateFor(mark,session,signal,item.row.values);
              fixed=state.state==="done";
            }
          }
          if (fixed) job.written++;
          else { job.skipped++;saved.attention++; }
          dropMark(mark,fixed);
          opened.delete(mark.resume);
          job.queue.shift();
          remember();
          showProgress(s.repairProgress,++checked,expected);
        }
        return s.repairResult(job.written,job.skipped)+(job.skipped?" "+s.repairSkipped:"");
      }
      const waitToBeVisible=()=>{
        if (document.visibilityState!=="hidden") return Promise.resolve(true);
        awaitingVisible=true;update();
        return new Promise(resolve=>{
          let timer;
          const finish=visible=>{
            clearTimeout(timer);document.removeEventListener("visibilitychange",check);
            cancelVisibilityWait=undefined;awaitingVisible=false;resolve(visible);
          };
          const check=()=>{if(document.visibilityState!=="hidden") finish(true);};
          cancelVisibilityWait=()=>finish(false);
          timer=setTimeout(()=>finish(false),30_000);
          document.addEventListener("visibilitychange",check);
          check();
        });
      };
      const work=async(kind,mode)=>{
        if (starting||running||preparing) return;
        const action=unlock, needsPasskey=mode==="resume"||kind!=="repair"||!authorized;
        if (needsPasskey&&!action) return;
        const version=++generation, opened=new Map(candidates.map(row=>[row.resume,{state:"ready",row}]));
        reopening=mode==="resume" && !saved.job;
        lastKind=kind;
        if (kind==="view") progress.hidden=true;
        if (reopening) {reopenCount=0;reopenTotal=saved.result?.marks.length??0;}
        starting=true;authenticating=needsPasskey;lockNotice="";update();
        let session, message;
        try {
          if (needsPasskey) {
            try { session=await action(); }
            finally { authenticating=false; }
          }
          if (!this.isConnected || version!==generation) return;
          if (!(await waitToBeVisible()) || !this.isConnected || version!==generation) {lock();return;}
          if (mode!=="resume" && kind!=="repair") {
            const inScope=preview.snapshots.filter(item=>kind==="compare"?item.canCompare:item.pending);
            saved={job:{kind,urls:inScope.map(item=>item.url),index:0,cursor:null,checked:0,expected:preview.pending},result:null,attention:0};
            if (kind==="compare") saved.result={marks:[],matched:0,groups:inScope.map(({table,url,label})=>({table,url,label,different:0}))};
            opened.clear();showCandidates([]);remember();
          }
          locked=false;authorized=true;unlock=undefined;starting=false;running=true;
          controller=new AbortController();const signal=controller.signal;update();
          const job=saved.job;
          if (job?.kind==="repair") {
            message=await repair(job,session,signal,opened);
            const rows=await restoreResults(session,signal,opened);
            showCandidates(rows,saved.result?.groups);
            if (saved.attention) message+=" "+s.needsAttention(saved.attention);
            else if (!saved.result?.groups.some(group=>group.different)) message+=" "+s.resolved;
          } else if (job?.kind==="compare") {
            const rows=await scan(job,session,signal,opened);
            showCandidates(rows,saved.result.groups);
            message=resultMessage();
          } else if (job?.kind==="save") {
            resumed=true;message=await scan(job,session,signal,opened);
          } else {
            const rows=await restoreResults(session,signal);
            showCandidates(rows,saved.result?.groups);message=resultMessage();
          }
          signal.throwIfAborted();
          saved.job=null;remember();
          status.textContent=message;
        } catch(error) {
          if (mode==="resume" && !controller?.signal.aborted && !saved.job) {
            lock();lockNotice=session?s.reopenRetry:s.authRetry;status.textContent=lockNotice;
          } else if (controller?.signal.aborted) status.textContent=lockMessage();
          else if ((saved.job?.kind==="compare"||saved.job?.kind==="save") && error?.uiCode==="invalid-checkpoint") {
            saved.job=null;saved.result=null;remember();locked=false;status.textContent=s.repairExpired;
          } else if (saved.job && (saved.job.kind==="repair"||!rowErrors.has(error?.uiCode))) {
            lock();status.textContent=saved.job.kind==="repair"?s.repairUnknown:lockMessage();
          } else status.textContent=s.blocked;
        } finally {
          session?.close?.();authenticating=false;awaitingVisible=false;reopening=false;starting=false;running=false;controller=undefined;
          if (this.isConnected && version===generation) {
            const last=status.textContent;
            if (await prepare() && last && !locked) status.textContent=last;
          } else update();
        }
      };
      const beginConfirm=(mode,button)=>{
        if (button.disabled || repairArea.hidden) return;
        confirmMode=mode;update();cancelWrite.focus({preventScroll:true});
      };
      repairButton.onclick=()=>beginConfirm("selected",repairButton);
      clearButton.onclick=()=>{
        if (clearButton.getAttribute("aria-disabled")==="true" || locked) return;
        selected.clear();confirmMode=null;
        for (const checkbox of body.querySelectorAll('input[type="checkbox"]')) checkbox.checked=false;
        update();
      };
      bulkButton.onclick=()=>beginConfirm("all",bulkButton);
      cancelWrite.onclick=()=>{
        const button=confirmMode==="all"?bulkButton:repairButton;
        confirmMode=null;update();button.focus({preventScroll:true});
      };
      confirmWrite.onclick=()=>{
        if (!confirmMode || starting || running || preparing || locked) return;
        const chosen=confirmTargets();
        if (!chosen.length || chosen.some(row=>!row.resume)) return;
        saved.job={kind:"repair",queue:chosen.map(markFor),written:0,skipped:0};
        confirmMode=null;remember();
        void work("repair");
      };
      start.onclick=()=>void work("save");
      recheck.onclick=()=>void work("compare");
      hideValues.onclick=lock;
      unlockResults.onclick=()=>void work(saved.job?.kind??"view","resume");
      restartWork.onclick=()=>{
        if (restartWork.disabled||!locked||!globalThis.confirm(s.restartConfirm)) return;
        saved={job:null,result:null,attention:0}; locked=false; authorized=false;
        remember(); lastKind=undefined;showProgress("",0,0);showCandidates([]);void prepare();
      };
      const visibility=()=>{if(document.visibilityState==="hidden" && !authenticating) lock();};
      document.addEventListener("visibilitychange",visibility);
      this.#disconnect = () => {
        lock();generation++;controller?.abort();cancelVisibilityWait?.();cancelAnimationFrame(scrollFrame);
        document.removeEventListener("visibilitychange",visibility);showCandidates([]);
      };
      confirmed.onchange=update;
      pause.onclick=lock;
      refresh.onclick=()=>{
        if (refresh.getAttribute("aria-disabled")!=="true") void prepare({keepUnchangedStatus:true});
      };
      update();
      await prepare();
    }
    disconnectedCallback() { this.#disconnect?.(); }
  });
}
