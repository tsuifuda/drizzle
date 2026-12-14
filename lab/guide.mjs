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
      "「新規登録」で問い合わせを追加し、その行の「編集」から件名を変更します。次の段階でも同じ行を使います。"],
    checks: ["暗号文の保存先はなく、パスキーなしで閲覧・追加・編集できた。"],
  },
  "add-email": {
    steps: ["検証用パスキーを登録します。まずプレビューで対象項目と件数を確認します。",
      c("対象と件数を表示する（DBは変更しない）", "npm run job -- preview"),
      c("一括暗号化を1バッチだけ実行する", "npm run job -- backfill --apply"),
      "一度止め、未変換の行がある状態で登録・編集します。同じコマンドを繰り返し、結果が done になるまで進めます。",
      c("未変換・不完全・不正形式がないか確認する", "npm run job -- verify"),
      "「復号・照合」欄の「復号して照合」で元のメールと全件比較します。"],
    checks: ["プレビューでは件数・値が変わらず、途中でも普通に登録・編集できた。",
      "全ページの未変換・不完全・不正形式が0で、復号照合に不一致も未確認もない。"],
  },
  "email-protected": {
    steps: ["「テーブル構造」で email カラムがなく、暗号文を格納する protected_details が NOT NULL になったことを確認します。",
      "メールだけをパスキーで開き、あとで比較するメール暗号文の指紋を1件控えます。"],
    checks: ["元のメールカラムがなく、氏名は平文のまま、メールはパスキーで開けた。"],
  },
  "add-name": {
    steps: [c("既存の氏名を暗号化する（done まで繰り返す）", "npm run job -- backfill --apply"),
      "途中で氏名を編集します。「復号して照合」で氏名を全件比較し、控えたメール暗号文の指紋が変わっていないことも確認します。"],
    checks: ["氏名の全件照合が一致し、メールの暗号文は作り直されていない。"],
  },
  "both-protected": {
    steps: ["DBにメール・氏名の平文カラムがないことを確認します。",
      "両方をパスキーで開きます。件名は普通に編集できます。"],
    checks: ["氏名とメールを開けて、件名の編集もできた。"],
  },
  "restore-email": {
    steps: [c("メールを平文で保存するカラムと対象行を確認する（DB は変更しない）", "npm run job -- draft-restore"),
      "「復号・照合」で「復号した値を保存」を開き、メールだけを選んで「認証して平文で保存」を押します。パスキーで復号し、用意した email カラムに保存します。途中で一時停止と再開も試します。",
      "途中で問い合わせを追加・編集し、アプリはまだ暗号文側を読んでいることを確認します。",
      "保存後に「DB表示を更新」を押し、「保存データ」の「メール｜DB状態」を確認します。値がある行では「平文 ‹メールアドレス› / 暗号文 ‹指紋›」と表示されます。空文字と NULL は元の値どおりか、氏名の暗号文は残っているかも確認します。この段階ではアプリはまだ暗号文側を読みます。",
      "「復号して照合」で、暗号文から復号した値と DB の平文を全件比較します。照合自体は保存しません。不一致があれば修正して再照合します。"],
    checks: ["メールの平文が DB に入り、メール・氏名の暗号文も残っている。途中で登録・編集・再開ができ、全件照合で一致した。"],
  },
  "read-email": {
    steps: ["新しい画面でメールは認証なしで読め、氏名はまだ保護されることを確認します。",
      "メールを編集します。平文と暗号文の両方が更新されるはずです。編集後に復号して再照合します。"],
    checks: ["メールの表示が平文に切り替わり、二重書き後の照合に未確認や不一致がない。"],
  },
  "email-plain": {
    steps: ["メールを編集して、古いメール暗号文は更新されないことを確認します。",
      c("削除対象のメール暗号文の件数を確認する（DB は変更しない）", "npm run job -- cleanup"),
      c("メールが平文で読めることを確認してから、メールの暗号文だけを削除する", "npm run job -- cleanup --apply --confirmed"),
      c("再実行して、対象（eligible）と競合（conflicts）が 0 か確認する", "npm run job -- cleanup"),
      "削除後、メールの平文と氏名の暗号文が残ることを確認します。"],
    checks: ["対象のメール暗号文だけ消え、氏名の指紋が不変でパスキーで開けた。"],
  },
  "restore-name": {
    steps: [c("氏名を平文で保存するカラムと対象行を確認する（DB は変更しない）", "npm run job -- draft-restore"),
      "「復号・照合」で「復号した値を保存」を開き、氏名だけを選んで「認証して平文で保存」を押します。パスキーで復号し、用意した name カラムに保存します。",
      "メールが平文のまま使え、氏名は全件照合で一致することを確認します。"],
    checks: ["氏名の保存・再開・照合が完了し、不一致・未確認が残っていない。"],
  },
  "read-name": {
    steps: ["両方が認証なしで表示され、氏名の編集をするとまだ両方に書かれることを確認します。",
      "最後に「復号して照合」で氏名を全件比較します。全件一致したら、次の段階で暗号文の保存先を外します。"],
    checks: ["閲覧と編集が成功し、氏名の照合は全件一致した。"],
  },
  "all-plain": {
    steps: ["暗号文カラムと解除の完了記録カラムがDBにないことを確認します。",
      "パスキーなしで追加・編集・閲覧し、これまでの行・編集結果・NULLと空文字が残っているか確認します。",
      "ブランチ・コミット・デプロイ・端末・結果を記録して終了します。"],
    checks: ["パスキーなしで一通り操作でき、テストデータが欠けていない。"],
  },
};

export function stageGuide(stage, profile, remote, origin) {
  const index = stageNames.indexOf(stage);
  if (index === -1) throw new Error("Unknown lab stage");
  const fresh = profile === "fresh";
  const start = fresh ? stageNames.indexOf("both-protected") : 0;
  const freshStart = fresh && stage === "both-protected";
  const current = freshStart ? {
    ...plan[stage],
    steps: ["「テーブル構造」で、暗号文を格納する protected_details が NOT NULL で、email・name の平文カラムがないことを確認します。",
      "検証用パスキーを登録し、「新規登録」で架空の問い合わせを追加します。手早く試すなら「サンプルデータを入れる」で、メール入力済み・NULL・空文字を含む6件を追加できます。既存の問い合わせは上書きしません。",
      "開き直してパスキーで値を開き、メールだけ編集します。氏名の暗号文の指紋はそのままです。"],
    checks: ["移行や二重書きなしで、最初から保護された状態で登録・閲覧・編集できた。"],
  } : plan[stage];
  const next = stageNames[index + 1];
  const prepare = {
    "restore-email": "メールを平文で入れる email カラムの追加 SQL を生成",
    "read-email": "メール表示を平文に切り替える設定と、未確認のデータがないか検査する SQL を生成",
    "email-plain": "メールの暗号文への書き込みを止める設定と、切り替え前の確認 SQL を生成",
    "restore-name": "氏名を平文で入れる name カラムの追加 SQL を生成",
    "read-name": "氏名表示を平文に切り替える設定と、未確認のデータがないか検査する SQL を生成",
    "all-plain": "平文を残したまま、暗号文・内部 ID・解除の確認記録のカラムを外す SQL を生成",
  };
  const commands = next ? [
    c((prepare[next] ?? "次の段階の SQL を生成")+"。stage.json も更新します（Lab 専用・DB はまだ変更しません）", "npm run advance -- " + next + (reviewedStages.has(next) ? " --confirmed" : "")),
    c("生成した SQL と stage.json を確認して、同じ段階の変更をコミットする", 'git add -- stage.json migrations/ && git commit -m "Lab: advance to ' + next + '"'),
    c("レビュー済みの SQL を同じ検証 D1 に適用する（この操作で DB が変わります）", remote ? "npm run db:migrate:remote" : "npm run db:migrate"),
    remote ? c("同じ検証 Worker を次の段階に切り替える（この操作では SQL を適用しません）", "npm run deploy") :
      c("ローカルWorkerを停止してから同じポートで再起動", "npm run dev"),
  ] : [];
  return { title: freshStart ? "暗号化した問い合わせを登録・編集する" : titles[stage],
    optionalUnprotect: freshStart,
    route: fresh ? "暗号化の解除" : "既存アプリ", steps: current.steps.map(step=>step.command?.startsWith("npm run job -- ") && (!remote || origin)
      ? {...step,command:step.command.replace("npm run job -- ","npm run job -- "+(remote?origin:"--local")+" ")} : step), checks: current.checks,
    progress: freshStart ? null : (fresh ? index - start : index + 1) + " / " + (stageNames.length - start - (fresh ? 1 : 0)),
    next: next ? titles[next] : null, commands };
}
