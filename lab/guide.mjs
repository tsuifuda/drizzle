import { changesInquirySchema, reviewedStages, stageNames } from "./stages.mjs";

const c = (label, command) => ({ label, command });
const paired = (app, label, command) => ({ app, label, command });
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

// The Lab stage is a fixture, not an application migration API.
const inYourApp = {
  "plain": "既存アプリの src/db/schema.ts の inquiries 定義と、問い合わせを取得・保存する処理（例：src/worker.ts）を確認します。ここではファイルも DB も変更しません。",
  "add-email": "src/db/schema.ts の inquiries に protectedColumns() を追加し、旧 email は残します。src/db/protection.ts の defineProtection に email だけを指定し、mirrorLegacyPlaintext: [\"inquiries\"] を設定します。migrations/ の SQL で D1 に保存先を作り、src/worker.ts の登録・更新を store.save / store.update に切り替えます。読み取りは旧 email のままです。その後、移行ジョブで既存分を暗号化・照合します。",
  "email-protected": "照合後、src/db/schema.ts で protectedColumns({ nullable: false }) に変更し、対応する NOT NULL の SQL を migrations/ に作ります。src/worker.ts とブラウザの詳細表示で、旧 email の代わりに認証後に復号したメールを使います。旧 email を使う処理がなくなったら、src/db/protection.ts の二重書き設定と旧列の定義を外し、別の SQL で旧 email を削除します。",
  "add-name": "src/db/protection.ts の defineProtection に name を追加し、mirrorRestoredFields: { inquiries: [\"name\"] } を設定します。src/db/schema.ts の旧 name は残し、表示は平文のままです。src/jobs/backfill-inquiry-name.ts（例）で、既存の氏名だけを追加で暗号化します。初回変換 CLI は使わず、メールの暗号文は変更しません。",
  "both-protected": "氏名を全件照合してから、src/worker.ts とブラウザの詳細表示で、旧 name の代わりに認証後に復号した氏名を使います。旧列の利用がなくなったら、src/db/protection.ts の氏名の二重書きと src/db/schema.ts の旧 name を外し、削除 SQL を migrations/ に追加します。",
  "restore-email": "① src/db/schema.ts の inquiries に email: text() と、未定義なら tsuifudaUnprotectReceipt: text(\"tsuifuda_unprotect_receipt\") を追加。migrations/ の SQL を D1 に適用します。② src/db/protection.ts の defineProtection に email を残し、第2引数に mirrorRestoredFields: { inquiries: [\"email\"] } を追加します。読み取りは暗号文のままです。③ 管理者専用の /admin/tsuifuda-unprotect に fields: [\"email\"] のハンドラーを接続し、管理画面のウィジェットで「復号した値を保存」→「復号して照合」の順に実行します。",
  "read-email": "src/worker.ts の問い合わせ詳細レスポンスに inquiries.email を含め、ブラウザの詳細表示で復号結果の email の代わりにその値を使います。src/db/protection.ts のメールの二重書きは変更しません。氏名は引き続きパスキーで開き、編集後にメールを再照合します。",
  "email-plain": "旧読み取りの停止後、src/db/protection.ts の保護設定から email とメールの二重書きを外します。src/db/schema.ts の email と暗号文保存先は残し、src/worker.ts の登録・更新は引き続きプラグイン経由です。旧書き込みの停止後、src/jobs/cleanup-inquiry-email.ts（例）で createUnprotectionCleanup をプレビューし、承認してメールの暗号文だけを消します。",
  "restore-name": "src/db/schema.ts の inquiries に name: text() を追加し、対応する SQL を migrations/ から D1 に適用します。src/db/protection.ts の defineProtection に name は残し、第2引数の mirrorRestoredFields を氏名だけにします。管理者用ルートを fields: [\"name\"] の新しい解除作業に切り替え、氏名だけ復号・保存して全件照合します。",
  "read-name": "src/worker.ts の詳細レスポンスに inquiries.name を含め、詳細画面で復号結果の name の代わりにその値を使います。src/db/protection.ts の氏名の二重書きは維持し、編集後に氏名を再照合します。",
  "all-plain": "全件一致と旧処理の停止後、src/worker.ts の問い合わせ登録・更新を普通の Drizzle に切り替えます。src/db/schema.ts の name を text().notNull() にし、使わなくなった保護用の定義と src/db/protection.ts の inquiries 設定を外します。migrations/ のレビュー済み SQL で保護用の列を外し、管理者用解除ルートも閉じます。"
};
const freshInstall = "アプリのルートで npm からプラグインを入れ、src/db/protection.ts でメール・氏名を保護対象にします。src/db/schema.ts の inquiries に protectedColumns({ nullable: false }) を追加し、migrations/ の SQL を D1 に適用します。src/worker.ts の登録・更新は store.save / store.update、ブラウザの詳細画面は認証後に復号します。Lab は設定済みです。";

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
    steps: [c("メールの平文保存先と不足しているカラムを確認する（DB は変更しない）", "npm run job -- draft-restore"),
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
    steps: [c("氏名の平文保存先と不足しているカラムを確認する（DB は変更しない）", "npm run job -- draft-restore"),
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

const transitions = {
  "add-email": [
    "src/db/schema.ts に暗号文の保存先を定義して SQL を作り、src/db/protection.ts と保存処理を二重書きにします。",
    "Lab は保存先を作る SQL を生成し、用意済みの二重書きを次回のデプロイで使うよう設定します。既存行は変換しません。"
  ],
  "email-protected": [
    "変換を照合し、暗号文と内部 ID を NOT NULL にする SQL を用意します。アプリのメール表示を切り替え、旧 email の利用がなくなってから別の SQL で列を外します。",
    "Lab は検証用に制約変更と旧 email の削除を同じ SQL にまとめ、用意済みの表示に切り替える設定を作ります。"
  ],
  "add-name": [
    "src/db/protection.ts に氏名を追加し、旧 name にも保存する設定を入れます。",
    "Lab は用意済みの氏名の二重書きを選ぶ設定と、段階を記録する SQL を生成します。列も既存の値も変更しません。"
  ],
  "both-protected": [
    "氏名の変換を照合し、表示を復号に切り替えます。旧 name を使う処理がなくなってから、その列を落とす SQL を用意します。",
    "Lab は用意済みの表示を選び、変換済みか検査して旧 name を外す SQL を生成します。"
  ],
  "restore-email": [
    "src/db/schema.ts の inquiries に email: text() を足す SQL を用意します。src/db/protection.ts ではメールの保護を残し、mirrorRestoredFields でメールだけ二重書きします。",
    "Lab は email を追加する SQL と、用意済みの二重書きを選ぶ設定を生成します。このコマンドはまだ DB を変更しません。反映後、管理者専用の /admin/tsuifuda-unprotect を使う画面でメールを復号・保存し、照合します。"
  ],
  "read-email": [
    "詳細 API と画面でメールだけ inquiries.email から読むようにします。二重書きは止めません。",
    "Lab は用意済みの読み取りを選ぶ設定と、切り替え前の検査 SQL を生成します。"
  ],
  "email-plain": [
    "平文のメールを読む処理に揃えた後、src/db/protection.ts からメールだけを外し、メールを平文だけに書きます。",
    "Lab は用意済みの平文書き込みを選ぶ設定と検査 SQL を生成します。既存のメール暗号文の削除は反映後の別コマンドです。"
  ],
  "restore-name": [
    "src/db/schema.ts の inquiries に name: text() を足す SQL を用意します。src/db/protection.ts では氏名の保護を残し、mirrorRestoredFields で氏名だけ二重書きします。",
    "Lab は name を追加する SQL と、用意済みの二重書きを選ぶ設定を生成します。このコマンドはまだ DB を変更しません。反映後も既存の氏名はまだ平文に戻っていません。管理画面で復号・保存して照合します。"
  ],
  "read-name": [
    "詳細 API と画面で氏名を inquiries.name から読むようにします。氏名の二重書きは続けます。",
    "Lab は用意済みの読み取りを選ぶ設定と、切り替え前の検査 SQL を生成します。"
  ],
  "all-plain": [
    "全件一致と旧処理の停止を確認し、通常の Drizzle の読み書きに切り替えます。src/db/schema.ts で name を NOT NULL に戻し、不要な保護用の列を外す SQL を用意します。",
    "Lab は用意済みの平文処理を選ぶ設定と、検証テーブルを組み直す SQL を生成します。"
  ]
};

const schemaChanges = {
  "add-email": "暗号文・内部 ID・解除記録の列を追加します。既存値の暗号化は後で行います。",
  "email-protected": "暗号文と内部 ID を NOT NULL にし、旧 email を外します。",
  "both-protected": "旧 name を外します。",
  "restore-email": "平文の email 列を追加します。既存値の復号・保存は後で行います。",
  "restore-name": "平文の name 列を追加します。既存値の復号・保存は後で行います。",
  "all-plain": "平文を残して保護用の列を外し、name を NOT NULL にします。",
};

const appWithoutSchemaChange = {
  "add-name": "この切り替えでは DB の変更は不要です。氏名の保護・二重書き設定をデプロイし、既存行の暗号化は後で別に実行します。",
  "read-email": "DB は変更しません。メールの表示元だけを平文の email に切り替えます。",
  "email-plain": "この切り替えでは DB の変更は不要です。メールの二重書きを止め、古い暗号文の削除は後で別に実行します。",
  "read-name": "DB は変更しません。氏名の表示元だけを平文の name に切り替えます。",
};

const jobTasks = {
  "preview": [
    "移行前に対象項目と件数を読み取り専用で調べます。",
    "検証用の移行プレビューを実行します。DB は変更しません。"
  ],
  "backfill --apply": [
    "自分の D1 に接続できる移行ジョブから、未変換の問い合わせを一括暗号化します。",
    "Lab の移行ジョブを1バッチ進めます。DB を更新します。"
  ],
  "verify": [
    "未変換・不完全・形式不正の行が残っていないか調べます。元の値との照合は別に行います。",
    "Lab の検証ジョブで保存形式と件数を調べます。値は照合せず、DB も変更しません。"
  ],
  "draft-restore": [
    "復号結果を入れる列を確認します。なければマイグレーションで追加し、その後に値を保存します。",
    "対象項目と、対応する平文の保存先があるかを表示します。列の追加も値の保存も行いません。"
  ],
  "cleanup": [
    "削除対象と競合の件数を管理ジョブでプレビューします。削除後はプレビューをやり直し、対象と競合が0か確認します。",
    "同じ確認を検証 D1 で行います。DB は変更しません。"
  ],
  "cleanup --apply --confirmed": [
    "平文での読み書きを確認し、旧処理を止めてから、承認済みの管理ジョブで不要なメール暗号文だけを削除します。",
    "検証 D1 でメール暗号文だけを削除します。氏名の暗号文とメールの平文は残します。"
  ]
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
  const transition = transitions[next];
  const schemaChange=changesInquirySchema(next);
  const commands = transition ? [
    paired(transition[0], transition[1]+"（Lab 専用・DB はまだ変更しません）", "npm run advance -- " + next + (reviewedStages.has(next) ? " --confirmed" : "")),
    paired(schemaChange ? "スキーマや設定の変更と、実アプリ用の SQL をレビューします。Git でデプロイする場合は必要な変更をコミットします。" :
      "Git でデプロイする場合は、読み取りコードや保護設定など変更したファイルだけをコミットします。この段階のマイグレーションは不要です。",
      "生成ファイルはレビューします。下のコミットは検証の記録を残したいときだけ実行します。SQL の適用・デプロイにコミットは不要です。",
      'git add -- stage.json migrations/ && git commit -m "Lab: advance to ' + next + '"'),
    paired(schemaChange ? "レビューしたマイグレーションを対象 DB に適用します。" : appWithoutSchemaChange[next],
      schemaChange ? "検証 D1 に SQL を適用し、進行状態を更新します。"+schemaChanges[next] :
        "この SQL は Lab 専用です。検査後に検証 D1 の進行状態だけを更新します。問い合わせの値やカラムは変更しません。",
      remote ? "npm run db:migrate:remote" : "npm run db:migrate"),
    remote ? paired("変更したアプリをデプロイします。","同じ検証 Worker を更新し、新しい設定を使い始めます。SQL は適用しません。", "npm run deploy") :
      paired("ローカルのアプリを変更後の設定で起動し直します。","Lab の Worker を止め、同じポートで起動し直します。", "npm run dev"),
  ] : [];
  const steps = current.steps.map(step=>{
    if(!step.command?.startsWith("npm run job -- ")) return step;
    const job=step.command.slice("npm run job -- ".length);
    const [app,lab]=job==="backfill --apply" && stage==="add-name" ?
      ["既にメールを保護している行に、氏名の暗号文だけを追加するジョブを実行します。","検証用ジョブで氏名だけを変換します。メールの暗号文は変更しません。"] : jobTasks[job];
    const command=!remote || origin ?
      step.command.replace("npm run job -- ","npm run job -- "+(remote?origin:"--local")+" ") : step.command;
    return paired(app,step.label+"。"+lab,command);
  });
  return { title: freshStart ? "暗号化した問い合わせを登録・編集する" : titles[stage],
    optionalUnprotect: freshStart,
    appChange: freshStart ? freshInstall : inYourApp[stage],
    route: fresh ? "暗号化の解除" : "既存アプリ", steps, checks: current.checks,
    progress: freshStart ? null : (fresh ? index - start : index + 1) + " / " + (stageNames.length - start - (fresh ? 1 : 0)),
    next: next ? titles[next] : null, commands };
}
