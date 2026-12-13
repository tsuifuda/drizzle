import { reviewedStages, stageNames } from "./stages.mjs";

const c = (label, command) => ({ label, command });
const titles = {
  plain: "導入前：平文の状態を確認",
  "add-email": "メールを暗号化する",
  "email-protected": "メールの暗号化を確認",
  "add-name": "氏名も暗号化する",
  "both-protected": "メールと氏名の暗号化を確認",
  "restore-email": "部分解除：メールだけ戻す",
  "read-email": "メールの表示を平文に切り替える",
  "email-plain": "メールの二重書きを止めて古い暗号文を削除",
  "restore-name": "全解除：残りの氏名を戻す",
  "read-name": "氏名の表示を平文に切り替える",
  "all-plain": "全解除後の動作を確認",
};

const plan = {
  plain: {
    steps: ["DBを確認：暗号化カラムがなく、ID 1のメールはNULL、ID 2は空文字です。",
      "ID 50を追加し、件名を編集します。次の段階で同じ行を使います。"],
    checks: ["暗号文の保存先はなく、パスキーなしで閲覧・追加・編集できた。"],
  },
  "add-email": {
    steps: ["検証用パスキーを登録します。まずプレビューで対象項目と件数を確認します。",
      c("対象と件数を表示する（DBは変更しない）", "node ../cli.mjs job preview"),
      c("一括暗号化を1バッチだけ実行する", "node ../cli.mjs job backfill --apply"),
      "一度止め、未変換の行がある状態で登録・編集します。同じコマンドを繰り返し、結果が done になるまで進めます。",
      c("未変換・不完全・不正形式がないか確認する", "node ../cli.mjs job verify"),
      "ウィジェットの「復号して照合」で元のメールと全件比較します。"],
    checks: ["プレビューでは件数・値が変わらず、途中でも普通に登録・編集できた。",
      "全ページの未変換・不完全・不正形式が0で、復号照合に不一致も未確認もない。"],
  },
  "email-protected": {
    steps: ["DBから元のメールカラムがなくなり、暗号文の保存先がNOT NULLになったことを確認します。",
      "メールだけをパスキーで開き、あとで比較するメール暗号文の指紋を1件控えます。"],
    checks: ["元のメールカラムがなく、氏名は平文のまま、メールはパスキーで開けた。"],
  },
  "add-name": {
    steps: [c("既存の氏名を暗号化する（done まで繰り返す）", "node ../cli.mjs job backfill --apply"),
      "途中で氏名を編集します。「復号して照合」で氏名を全件比較し、控えたメール暗号文の指紋が変わっていないことも確認します。"],
    checks: ["氏名の全件照合が一致し、メールの暗号文は作り直されていない。"],
  },
  "both-protected": {
    steps: ["DBにメール・氏名の平文カラムがないことを確認します。",
      "両方をパスキーで開きます。件名は普通に編集できます。"],
    checks: ["氏名とメールを開けて、件名の編集もできた。"],
  },
  "restore-email": {
    steps: [c("メールの復元先を読み取り確認する", "node ../cli.mjs job draft-restore"),
      "ウィジェットで「復号した値を保存」を選び、メールだけ平文保存します。途中で一時停止し、パスキーで再開します。",
      "途中で問い合わせを追加・編集し、アプリはまだ暗号文側を読んでいることを確認します。",
      "「復号して照合」で全件比較します。不一致は確認してから修正し、再照合します。"],
    checks: ["対象はメールだけ。途中で登録・編集・再開でき、全件一致した。"],
  },
  "read-email": {
    steps: ["新しい画面でメールは認証なしで読め、氏名はまだ保護されることを確認します。",
      "メールを編集します。平文と暗号文の両方が更新されるはずです。編集後に復号して再照合します。"],
    checks: ["メールの表示が平文に切り替わり、二重書き後の照合に未確認や不一致がない。"],
  },
  "email-plain": {
    steps: ["メールを編集して、古いメール暗号文は更新されないことを確認します。",
      c("消す予定の暗号文を確認する（DBは変更しない）", "node ../cli.mjs job cleanup"),
      c("切り替えと対象を確認した後だけ削除する", "node ../cli.mjs job cleanup --apply --confirmed"),
      c("再確認：対象・競合が0かを見る", "node ../cli.mjs job cleanup"),
      "削除後、メールの平文と氏名の暗号文が残ることを確認します。"],
    checks: ["対象のメール暗号文だけ消え、氏名の指紋が不変でパスキーで開けた。"],
  },
  "restore-name": {
    steps: [c("氏名の復元先を読み取り確認する", "node ../cli.mjs job draft-restore"),
      "ウィジェットで氏名を平文に戻します。途中で氏名を編集し、一時停止と再開も試します。",
      "メールが平文のまま使え、氏名は全件照合で一致することを確認します。"],
    checks: ["氏名の保存・再開・照合が完了し、不一致・未確認が残っていない。"],
  },
  "read-name": {
    steps: ["両方が認証なしで表示され、氏名の編集をするとまだ両方に書かれることを確認します。",
      "最後に復号して照合し、全件一致してから共有の暗号文カラムを外します。"],
    checks: ["閲覧と編集が成功し、氏名の照合は全件一致した。"],
  },
  "all-plain": {
    steps: ["暗号文カラムと解除の完了記録カラムがDBにないことを確認します。",
      "パスキーなしで追加・編集・閲覧し、これまでの行・編集結果・NULLと空文字が残っているか確認します。",
      "ブランチ・コミット・デプロイ・端末・結果を記録して終了します。"],
    checks: ["パスキーなしで一通り操作でき、テストデータが欠けていない。"],
  },
};

export function stageGuide(stage, profile, remote) {
  const index = stageNames.indexOf(stage);
  if (index === -1) throw new Error("Unknown lab stage");
  const fresh = profile === "fresh";
  const start = fresh ? stageNames.indexOf("both-protected") : 0;
  const current = fresh && stage === "both-protected" ? {
    ...plan[stage],
    steps: ["空のDBから始まります。暗号文の保存先はNOT NULLで、メール・氏名の平文カラムはありません。",
      "検証用パスキーを登録して問い合わせを追加します。NULLと空文字は別々に試します。",
      "開き直してパスキーで値を開き、メールだけ編集します。氏名の暗号文の指紋はそのままです。",
      "新規導入だけの検証はここまで。解除も試す場合は次の段階へ進みます。"],
    checks: ["移行や二重書きなしで、最初から保護された状態で登録・閲覧・編集できた。"],
  } : plan[stage];
  const next = stageNames[index + 1];
  const commands = next ? [
    c("次の段階のSQLと設定を生成", "node ../cli.mjs advance " + next + (reviewedStages.has(next) ? " --confirmed" : "")),
    c("生成内容をレビューした後にコミット", 'git add -- stage.json migrations/ && git commit -m "Lab: advance to ' + next + '"'),
    c("同じ検証D1に適用", "node ../cli.mjs apply " + (remote ? "--remote" : "--local")),
    remote ? c("同じ検証Workerへ反映", "node ../cli.mjs deploy") :
      c("ローカルWorkerを停止してから同じポートで再起動", "node ../cli.mjs dev"),
  ] : [];
  return { title: fresh && stage === "both-protected" ? "新規アプリに暗号化を導入" : titles[stage],
    route: fresh ? "新規アプリ" : "既存アプリ", steps: current.steps, checks: current.checks,
    progress: (index - start + 1) + " / " + (stageNames.length - start),
    next: next ? titles[next] : null, commands };
}
