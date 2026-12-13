import { openProtectedFields } from "./browser.mjs";

const tag = "tsuifuda-unprotect";
const strings = {
  en: { title:"Remove encryption", warning:"This writes decrypted values into ordinary database columns. Encryption is not removed from the application automatically.",
    confirm:"I understand that these values will become plaintext in the database.", checking:"Checking scope…",
    start:"Authenticate and start", pause:"Pause", resume:"Authenticate and resume", again:"Check again", refreshing:"Checking…",
    scope:(data)=>data.table+" · "+data.fields.join(", ")+" · "+data.pending+" pending / "+data.done+" written back / "+data.review+" need review",
    writing:"Writing back", auditing:"Checking write-back", comparing:"Comparing values", noRows:"No records in scope.",
    recheck:"Recheck all records", recheckHelp:"Uses your passkey to compare decrypted values with the destination columns. This does not write to the database.",
    compared:(matched,different)=>"Comparison complete: "+matched+" matched / "+different+" differed. Nothing was written.",
    pausedComparison:"Comparison paused. Recheck again to start from the beginning.",
    verifying:"Checking all records for changes or missing writes…", cancelled:"Paused. You can authenticate and resume.",
    done:"Write-back verified. The application has not switched to plaintext. Review the results before deployment.",
    conflict:"A record changed or the plaintext does not match. Nothing was overwritten for that record. Review the data, then check again.",
    blocked:"Could not start or resume. Check authorization, passkey, and the destination schema.",
    incomplete:"Some records are not confirmed. Review any concurrent writes and run again.",
  },
  ja: { title:"暗号化の一括解除", warning:"復号した値を通常のDBカラムへ平文で保存します。アプリの切り替えは自動では行いません。",
    confirm:"DBに平文が保存されることを確認しました。", checking:"対象を確認中…", start:"認証して開始",
    pause:"一時停止", resume:"再認証して再開", again:"再確認", refreshing:"確認中…",
    scope:(data)=>data.table+"・"+data.fields.join("、")+"｜未処理 "+data.pending+"件／書き戻し済み "+data.done+"件／要確認 "+data.review+"件",
    writing:"書き戻し中", auditing:"書き戻しの確認中", comparing:"再照合中", noRows:"対象のデータがありません。",
    recheck:"全件を再照合", recheckHelp:"パスキーで復号し、保存先の値と照合します。DBの値は変更しません。",
    compared:(matched,different)=>"照合完了：一致 "+matched+"件／不一致 "+different+"件。DBの値は変更していません。",
    pausedComparison:"照合を中断しました。再照合すると最初から確認します。",
    verifying:"書き戻し漏れや更新がないか全件確認中…", cancelled:"一時停止しました。再認証して続けられます。",
    done:"書き戻しを確認しました。アプリはまだ暗号文を使っています。結果を確認してから切り替えてください。",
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
    async configure({ endpoint, prepareUnlock, language, styleNonce } = {}) {
      if (this.#configured || typeof prepareUnlock !== "function") throw new TypeError("Invalid widget configuration");
      const url = new URL(endpoint,location.href);
      if (url.origin !== location.origin || url.search || url.hash) throw new TypeError("A same-origin endpoint is required");
      this.#configured = true;
      const s = strings[language ?? (navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en")] ?? strings.en;
      const make = (name,text) => {
        const element = document.createElement(name);
        if (text) element.textContent = text;
        return element;
      };
      const style = make("style",`
        :host { display:block; font:inherit; color:inherit }
        section { border:1px solid var(--tsuifuda-border,#c9d0d3); border-radius:var(--tsuifuda-radius,12px); padding:1rem }
        .progress { display:block; margin-top:.85rem }
        h2 { margin:0 0 .75rem } p { margin:.65rem 0 }
        label { display:flex; gap:.5rem; align-items:flex-start; margin:.8rem 0 }
        div { display:flex; flex-wrap:wrap; gap:.5rem }
        button { font:inherit; min-height:2.75rem; padding:.4rem .8rem; border-radius:var(--tsuifuda-radius,8px) }
        .controls > button:first-child:not(:disabled) { background:var(--tsuifuda-accent,#235e63); color:var(--tsuifuda-on-accent,#fff) }
        progress { display:block; width:100%; height:.8rem; accent-color:var(--tsuifuda-accent,#235e63) }
        .secondary { display:inline-grid; gap:0 }
        .secondary > button { grid-area:1 / 1 }
        .secondary > button[hidden] { display:inline-grid !important; visibility:hidden }
        .refresh { display:inline-grid; place-items:center }
        .refresh span { grid-area:1 / 1 }
        .refresh[aria-busy="true"] span:first-child,
        .refresh:not([aria-busy="true"]) span:last-child { visibility:hidden }
        .refresh[aria-disabled="true"] { opacity:.65 }
        .status { min-block-size:1.4em; overflow-wrap:anywhere }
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
      const recheck=make("button",s.recheck), recheckHelp=make("p",s.recheckHelp);
      for (const button of [start,pause,refresh,recheck]) button.type="button";
      const progressArea=make("div");
      progressArea.className="progress";
      const progressText=make("p"), progress=make("progress");
      progressText.id="tsuifuda-progress-label";
      progress.setAttribute("aria-labelledby",progressText.id);
      progressArea.hidden=true;
      progressArea.append(progressText,progress);
      controls.className="controls";
      const secondary=make("div"); secondary.className="secondary";
      secondary.append(pause,refresh);
      controls.append(start,recheck,secondary); wrap.append(title,summary,warning,label,recheckHelp,controls,progressArea,status);
      const root = this.#root;
      root.replaceChildren(style,wrap);

      let preview, unlock, controller, running=false, starting=false, preparing=false, resumed=false;
      let generation=0;
      const update = () => {
        const canWrite=!!preview?.pending && !preview.review;
        const busy=starting || running || preparing;
        start.hidden=label.hidden=warning.hidden=!canWrite;
        start.disabled=!canWrite || !confirmed.checked || !unlock || busy;
        const canCompare=!!preview?.total && preview.canCompare===true;
        recheck.hidden=recheckHelp.hidden=!canCompare;
        recheck.disabled=!canCompare || !unlock || busy;
        pause.hidden=!running;
        refresh.hidden=running;
        refresh.setAttribute("aria-disabled",String(busy));
        refresh.setAttribute("aria-busy",String(preparing));
        confirmed.disabled=busy;
        if (!running) start.textContent = resumed ? s.resume : s.start;
      };
      const api = async (input, signal) => {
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
          const counts={pending:0,done:0,review:0};
          let cursor=null, result;
          do {
            result=await api({action:"preview",cursor});
            if (version!==generation) return false;
            for (const key of Object.keys(counts)) counts[key]+=result[key];
            cursor=result.cursor;
          } while (cursor!==null);
          const total=counts.pending+counts.done+counts.review;
          const nextPreview={...result,...counts,total};
          // Prepare before the click so the SDK can start WebAuthn with a user gesture.
          if ((counts.pending && !counts.review) || (total && result.canCompare===true)) {
            const operation=await prepareUnlock();
            if (version!==generation) return false;
            if (typeof operation!=="function") throw new Error();
            unlock=operation;
          }
          preview=nextPreview;
          summary.textContent=s.scope(preview);
          const unchanged=previous && previous.canCompare===preview.canCompare &&
            previous.pending===preview.pending && previous.done===preview.done && previous.review===preview.review &&
            previous.table===preview.table && previous.fields.join("\0")===preview.fields.join("\0");
          status.textContent=keepUnchangedStatus && unchanged && previousStatus!==s.blocked ? previousStatus :
            counts.review?s.conflict:counts.pending?"":total?s.done:s.noRows;
          return true;
        } catch {
          if (version===generation) status.textContent=s.blocked;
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
          let cursor=null, checked=0, matched=0, different=0;
          const stage=comparison?s.comparing:s.writing, expected=comparison?preview.total:preview.pending;
          status.textContent="";
          showProgress(stage,0,expected);
          do {
            const page=await api({action:comparison?"recheck":"next",cursor},signal);
            for (const {ids,recordId,envelope,ticket,expires} of page.rows) {
              signal.throwIfAborted();
              const values=await openProtectedFields(session,{publicKey:page.publicKey,recordId,envelope},preview.fields);
              signal.throwIfAborted();
              const outcome=await api({action:comparison?"compare":"write",ids,ticket,expires,values},signal);
              if (comparison) {
                if (outcome.state==="match") matched++;
                else if (outcome.state==="different") different++;
                else throw new Error("Unexpected comparison result");
              }
              showProgress(stage,++checked,expected);
            }
            cursor=page.cursor;
          } while (cursor!==null);
          if (comparison) {
            showProgress(stage,checked,checked);
            status.textContent=s.compared(matched,different);
          } else {
            status.textContent=s.verifying;
            let pending=0, scanned=0;
            showProgress(s.auditing,0,preview.total);
            do {
              const audit=await api({action:"audit",cursor},signal);
              pending+=audit.pending;cursor=audit.cursor;
              scanned+=audit.scanned;
              showProgress(s.auditing,scanned,preview.total);
            } while (cursor!==null);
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
      start.onclick=()=>void run(false);
      recheck.onclick=()=>void run(true);
      this.#disconnect = () => { generation++; preparing=false; running=false; controller?.abort(); };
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
