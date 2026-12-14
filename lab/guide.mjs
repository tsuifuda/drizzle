import { labLanguage, translator } from "./language.mjs";
import { changesInquirySchema, reviewedStages, stageNames } from "./stages.mjs";

const c = (label, command) => ({ label, command });
const paired = (app, label, command) => ({ app, label, command });
function guideCopy(t){
  const titles = {
    plain: t("Before you begin: inspect the plaintext data", "導入前：平文の状態を確認"),
    "add-email": t("Encrypt email addresses", "メールを暗号化する"),
    "email-protected": t("Verify email encryption", "メールの暗号化を確認"),
    "add-name": t("Encrypt names as well", "氏名も暗号化する"),
    "both-protected": t("Verify email and name encryption", "メールと氏名の暗号化を確認"),
    "restore-email": t("Partial removal: restore email only", "部分解除：メールだけ戻す"),
    "read-email": t("Switch email reads to plaintext", "メールの表示を平文に切り替える"),
    "email-plain": t("Stop dual-writing email and remove old ciphertext", "メールの二重書きを止めて古い暗号文を削除"),
    "restore-name": t("Full removal: restore names", "全解除：残りの氏名を戻す"),
    "read-name": t("Switch name reads to plaintext", "氏名の表示を平文に切り替える"),
    "all-plain": t("Verify complete removal", "全解除後の動作を確認"),
  };

  // The Lab stage is a fixture, not an application migration API.
  const inYourApp = {
    "plain": t("Review the inquiries definition in src/db/schema.ts and the code that reads and writes it (for example, src/worker.ts). Don’t change any files or the database yet.", "既存アプリの src/db/schema.ts の inquiries 定義と、問い合わせを取得・保存する処理（例：src/worker.ts）を確認します。ここではファイルも DB も変更しません。"),
    "add-email": t("Add protectedColumns() to inquiries in src/db/schema.ts and keep the legacy email column. In src/db/protection.ts, configure defineProtection for email only, with mirrorLegacyPlaintext: [\"inquiries\"]. Create the storage columns in D1 with SQL under migrations/ and switch inserts and updates in src/worker.ts to store.save and store.update. Keep reading legacy email, then run the backfill and compare the results.", "src/db/schema.ts の inquiries に protectedColumns() を追加し、旧 email は残します。src/db/protection.ts の defineProtection に email だけを指定し、mirrorLegacyPlaintext: [\"inquiries\"] を設定します。migrations/ の SQL で D1 に保存先を作り、src/worker.ts の登録・更新を store.save / store.update に切り替えます。読み取りは旧 email のままです。その後、移行ジョブで既存分を暗号化・照合します。"),
    "email-protected": t("After comparing, set protectedColumns({ nullable: false }) in src/db/schema.ts and prepare the NOT NULL migration under migrations/. Update src/worker.ts and the detail view to use emails decrypted after authentication instead of the legacy column. When no readers or writers depend on it, remove the dual-write setting and legacy column definition and drop the old column in a separate migration.", "照合後、src/db/schema.ts で protectedColumns({ nullable: false }) に変更し、対応する NOT NULL の SQL を migrations/ に作ります。src/worker.ts とブラウザの詳細表示で、旧 email の代わりに認証後に復号したメールを使います。旧 email を使う処理がなくなったら、src/db/protection.ts の二重書き設定と旧列の定義を外し、別の SQL で旧 email を削除します。"),
    "add-name": t("Add name to defineProtection in src/db/protection.ts and use mirrorRestoredFields: { inquiries: [\"name\"] }. Keep the legacy name column in src/db/schema.ts and keep reading plaintext. Use a job such as src/jobs/backfill-inquiry-name.ts to encrypt only existing names. Do not rerun the initial backfill or change the email ciphertext.", "src/db/protection.ts の defineProtection に name を追加し、mirrorRestoredFields: { inquiries: [\"name\"] } を設定します。src/db/schema.ts の旧 name は残し、表示は平文のままです。src/jobs/backfill-inquiry-name.ts（例）で、既存の氏名だけを追加で暗号化します。初回変換 CLI は使わず、メールの暗号文は変更しません。"),
    "both-protected": t("After comparing every name, update src/worker.ts and the detail view to display names decrypted after authentication. Once nothing uses the old column, remove name from the dual-write settings in src/db/protection.ts, remove the legacy column in src/db/schema.ts, and add the drop SQL under migrations/.", "氏名を全件照合してから、src/worker.ts とブラウザの詳細表示で、旧 name の代わりに認証後に復号した氏名を使います。旧列の利用がなくなったら、src/db/protection.ts の氏名の二重書きと src/db/schema.ts の旧 name を外し、削除 SQL を migrations/ に追加します。"),
    "restore-email": t("① Add email: text() to inquiries in src/db/schema.ts and, if missing, tsuifudaUnprotectReceipt: text(\"tsuifuda_unprotect_receipt\"). Apply the SQL under migrations/ to D1. ② Keep email protected in src/db/protection.ts and set mirrorRestoredFields: { inquiries: [\"email\"] } in the second argument to defineProtection. Keep reading ciphertext. ③ Mount the handler with fields: [\"email\"] on the admin-only /admin/tsuifuda-unprotect route. In the admin widget, save the decrypted values first, then select Decrypt and compare.", "① src/db/schema.ts の inquiries に email: text() と、未定義なら tsuifudaUnprotectReceipt: text(\"tsuifuda_unprotect_receipt\") を追加。migrations/ の SQL を D1 に適用します。② src/db/protection.ts の defineProtection に email を残し、第2引数に mirrorRestoredFields: { inquiries: [\"email\"] } を追加します。読み取りは暗号文のままです。③ 管理者専用の /admin/tsuifuda-unprotect に fields: [\"email\"] のハンドラーを接続し、管理画面のウィジェットで「復号した値を保存」→「復号して照合」の順に実行します。"),
    "read-email": t("Return inquiries.email in the detail response in src/worker.ts and show it instead of the decrypted email. Leave dual writes in src/db/protection.ts unchanged. Names still require a passkey. Compare email values again after editing.", "src/worker.ts の問い合わせ詳細レスポンスに inquiries.email を含め、ブラウザの詳細表示で復号結果の email の代わりにその値を使います。src/db/protection.ts のメールの二重書きは変更しません。氏名は引き続きパスキーで開き、編集後にメールを再照合します。"),
    "email-plain": t("Once legacy readers have stopped, remove email and its dual-write setting from src/db/protection.ts. Keep plaintext email and encrypted storage in src/db/schema.ts, and keep writes in src/worker.ts going through the plugin. Once old writers have stopped, preview and approve removing email ciphertext with createUnprotectionCleanup in a job such as src/jobs/cleanup-inquiry-email.ts.", "旧読み取りの停止後、src/db/protection.ts の保護設定から email とメールの二重書きを外します。src/db/schema.ts の email と暗号文保存先は残し、src/worker.ts の登録・更新は引き続きプラグイン経由です。旧書き込みの停止後、src/jobs/cleanup-inquiry-email.ts（例）で createUnprotectionCleanup をプレビューし、承認してメールの暗号文だけを消します。"),
    "restore-name": t("Add name: text() to inquiries in src/db/schema.ts and apply the SQL under migrations/ to D1. Keep name protected in src/db/protection.ts and set mirrorRestoredFields to name only. Set fields: [\"name\"] and use a new restoration campaign on the admin route, then decrypt, save, and compare names only.", "src/db/schema.ts の inquiries に name: text() を追加し、対応する SQL を migrations/ から D1 に適用します。src/db/protection.ts の defineProtection に name は残し、第2引数の mirrorRestoredFields を氏名だけにします。管理者用ルートを fields: [\"name\"] の新しい解除作業に切り替え、氏名だけ復号・保存して全件照合します。"),
    "read-name": t("Return inquiries.name in the detail response in src/worker.ts and show it instead of the decrypted name. Keep dual writes in src/db/protection.ts and compare names again after editing.", "src/worker.ts の詳細レスポンスに inquiries.name を含め、詳細画面で復号結果の name の代わりにその値を使います。src/db/protection.ts の氏名の二重書きは維持し、編集後に氏名を再照合します。"),
    "all-plain": t("Once all rows match and old processes have stopped, switch inquiry writes in src/worker.ts to ordinary Drizzle. Restore name to text().notNull() in src/db/schema.ts, remove unused protection definitions and the inquiries entry in src/db/protection.ts, and apply reviewed SQL to drop the old storage columns. Close the temporary admin route.", "全件一致と旧処理の停止後、src/worker.ts の問い合わせ登録・更新を普通の Drizzle に切り替えます。src/db/schema.ts の name を text().notNull() にし、使わなくなった保護用の定義と src/db/protection.ts の inquiries 設定を外します。migrations/ のレビュー済み SQL で保護用の列を外し、管理者用解除ルートも閉じます。")
  };
  const freshInstall = t("Install the plugin from npm at the root of your app. In src/db/protection.ts, protect email and name. In src/db/schema.ts, add protectedColumns({ nullable: false }) to inquiries and apply the SQL under migrations/ to D1. Use store.save and store.update in src/worker.ts, and decrypt after authentication in the browser detail view. The Lab already does this.", "アプリのルートで npm からプラグインを入れ、src/db/protection.ts でメール・氏名を保護対象にします。src/db/schema.ts の inquiries に protectedColumns({ nullable: false }) を追加し、migrations/ の SQL を D1 に適用します。src/worker.ts の登録・更新は store.save / store.update、ブラウザの詳細画面は認証後に復号します。Lab は設定済みです。");

  const plan = {
    plain: {
      steps: [t("Inspect the database: there are no ciphertext columns. Inquiry #1 has a NULL email; #2 has an empty string.", "DBを確認：暗号化カラムがなく、ID 1のメールはNULL、ID 2は空文字です。"),
        t("Select New inquiry, then use Edit on the new row to change its subject. Use that row again in the next stage.", "「新規登録」で問い合わせを追加し、その行の「編集」から件名を変更します。次の段階でも同じ行を使います。")],
      checks: [t("There is no ciphertext storage, and you can view, create, and edit inquiries without a passkey.", "暗号文の保存先はなく、パスキーなしで閲覧・追加・編集できた。")],
    },
    "add-email": {
      steps: [t("Register a test passkey. First, preview the fields and row counts.", "検証用パスキーを登録します。まずプレビューで対象項目と件数を確認します。"),
        c(t("Preview fields and row counts without changing the database", "対象と件数を表示する（DBは変更しない）"), "npm run job -- preview"),
        c(t("Encrypt one batch of existing values", "一括暗号化を1バッチだけ実行する"), "npm run job -- backfill --apply"),
        t("Pause while some rows are still unconverted, then create and edit inquiries. Repeat the same command until it reports done.", "一度止め、未変換の行がある状態で登録・編集します。同じコマンドを繰り返し、結果が done になるまで進めます。"),
        c(t("Check for pending, incomplete, or invalid rows", "未変換・不完全・不正形式がないか確認する"), "npm run job -- verify"),
        t("In Decrypt and compare, select Decrypt and compare to check every original email.", "「復号・照合」欄の「復号して照合」で元のメールと全件比較します。")],
      checks: [t("The preview did not change counts or values, and you could still create and edit inquiries during the backfill.", "プレビューでは件数・値が変わらず、途中でも普通に登録・編集できた。"),
        t("No pending, incomplete, or invalid rows remain on any page, and no comparisons are missing or different.", "全ページの未変換・不完全・不正形式が0で、復号照合に不一致も未確認もない。")],
    },
    "email-protected": {
      steps: [t("Under Table schema, confirm there is no email column and protected_details, which holds ciphertext, is NOT NULL.", "「テーブル構造」で email カラムがなく、暗号文を格納する protected_details が NOT NULL になったことを確認します。"),
        t("Open email with a passkey and note the fingerprint for one encrypted email for later comparison.", "メールだけをパスキーで開き、あとで比較するメール暗号文の指紋を1件控えます。")],
      checks: [t("There is no legacy email column. Names are still plaintext, and email opens with a passkey.", "元のメールカラムがなく、氏名は平文のまま、メールはパスキーで開けた。")],
    },
    "add-name": {
      steps: [c(t("Encrypt existing names; repeat until the job reports done", "既存の氏名を暗号化する（done まで繰り返す）"), "npm run job -- backfill --apply"),
        t("Edit a name during the backfill. Select Decrypt and compare to check all names and verify the email fingerprint you recorded is unchanged.", "途中で氏名を編集します。「復号して照合」で氏名を全件比較し、控えたメール暗号文の指紋が変わっていないことも確認します。")],
      checks: [t("All names match their originals, and the existing email ciphertext is unchanged.", "氏名の全件照合が一致し、メールの暗号文は作り直されていない。")],
    },
    "both-protected": {
      steps: [t("Check that there are no plaintext email or name columns.", "DBにメール・氏名の平文カラムがないことを確認します。"),
        t("Open both fields with a passkey. You can edit the subject normally.", "両方をパスキーで開きます。件名は普通に編集できます。")],
      checks: [t("You could open email and name and edit the subject.", "氏名とメールを開けて、件名の編集もできた。")],
    },
    "restore-email": {
      steps: [c(t("Check where plaintext email will be stored and whether any columns are missing. This does not change the database.", "メールの平文保存先と不足しているカラムを確認する（DB は変更しない）"), "npm run job -- draft-restore"),
        t("In Decrypt and compare, open Save decrypted values, select email only, and select Authenticate and save plaintext. Your passkey unlocks the email values and the widget saves them in the email column. Try pausing and resuming.", "「復号・照合」で「復号した値を保存」を開き、メールだけを選んで「認証して平文で保存」を押します。パスキーで復号し、用意した email カラムに保存します。途中で一時停止と再開も試します。"),
        t("While the job is in progress, add and edit an inquiry. The app should still read email from ciphertext.", "途中で問い合わせを追加・編集し、アプリはまだ暗号文側を読んでいることを確認します。"),
        t("After saving, select Refresh database view. Under Stored data, check Email in DB. A populated row should show Plaintext followed by the address, and Ciphertext followed by a fingerprint. Check that NULL and empty strings are preserved and that names remain encrypted. The app still reads email from ciphertext.", "保存後に「DB表示を更新」を押し、「保存データ」の「メール｜DB状態」を確認します。値がある行では「平文 ‹メールアドレス› / 暗号文 ‹指紋›」と表示されます。空文字と NULL は元の値どおりか、氏名の暗号文は残っているかも確認します。この段階ではアプリはまだ暗号文側を読みます。"),
        t("Select Decrypt and compare to check every decrypted email against the stored plaintext. This operation does not save. Fix any differences and compare again.", "「復号して照合」で、暗号文から復号した値と DB の平文を全件比較します。照合自体は保存しません。不一致があれば修正して再照合します。")],
      checks: [t("Plaintext email is stored and email and name ciphertext remain. You could create and edit inquiries, resume the job, and compare all values successfully.", "メールの平文が DB に入り、メール・氏名の暗号文も残っている。途中で登録・編集・再開ができ、全件照合で一致した。")],
    },
    "read-email": {
      steps: [t("Check that email is visible without a passkey but name is still protected.", "新しい画面でメールは認証なしで読め、氏名はまだ保護されることを確認します。"),
        t("Edit an email. Both plaintext and ciphertext should change. Decrypt and compare again.", "メールを編集します。平文と暗号文の両方が更新されるはずです。編集後に復号して再照合します。")],
      checks: [t("Email is now read from plaintext, and after a dual-write edit the comparison has no unchecked rows or differences.", "メールの表示が平文に切り替わり、二重書き後の照合に未確認や不一致がない。")],
    },
    "email-plain": {
      steps: [t("Edit an email and check that its old ciphertext is no longer updated.", "メールを編集して、古いメール暗号文は更新されないことを確認します。"),
        c(t("Preview the number of email ciphertext entries to remove. This does not change the database.", "削除対象のメール暗号文の件数を確認する（DB は変更しない）"), "npm run job -- cleanup"),
        c(t("After you confirm email is readable from plaintext, remove only its ciphertext.", "メールが平文で読めることを確認してから、メールの暗号文だけを削除する"), "npm run job -- cleanup --apply --confirmed"),
        c(t("Preview again and check that eligible and conflicts are both zero.", "再実行して、対象（eligible）と競合（conflicts）が 0 か確認する"), "npm run job -- cleanup"),
        t("Check that plaintext email and encrypted names remain.", "削除後、メールの平文と氏名の暗号文が残ることを確認します。")],
      checks: [t("Only email ciphertext was removed. The name fingerprint stayed the same and the name still opens with a passkey.", "対象のメール暗号文だけ消え、氏名の指紋が不変でパスキーで開けた。")],
    },
    "restore-name": {
      steps: [c(t("Check where plaintext names will be stored and whether any columns are missing. This does not change the database.", "氏名の平文保存先と不足しているカラムを確認する（DB は変更しない）"), "npm run job -- draft-restore"),
        t("In Decrypt and compare, open Save decrypted values, select name only, and select Authenticate and save plaintext. The widget saves the decrypted values in the name column.", "「復号・照合」で「復号した値を保存」を開き、氏名だけを選んで「認証して平文で保存」を押します。パスキーで復号し、用意した name カラムに保存します。"),
        t("Email still works from plaintext, and all names match when compared.", "メールが平文のまま使え、氏名は全件照合で一致することを確認します。")],
      checks: [t("You could save, resume, and compare names, with no unchecked rows or differences.", "氏名の保存・再開・照合が完了し、不一致・未確認が残っていない。")],
    },
    "read-name": {
      steps: [t("Both fields now show without a passkey. Editing a name should still update both copies.", "両方が認証なしで表示され、氏名の編集をするとまだ両方に書かれることを確認します。"),
        t("Select Decrypt and compare to check all names again. Once they match, the next stage removes encrypted storage.", "最後に「復号して照合」で氏名を全件比較します。全件一致したら、次の段階で暗号文の保存先を外します。")],
      checks: [t("Viewing and editing work, and every name comparison matches.", "閲覧と編集が成功し、氏名の照合は全件一致した。")],
    },
    "all-plain": {
      steps: [t("Confirm that the ciphertext, internal ID, and restore receipt columns are gone.", "暗号文カラムと解除の完了記録カラムがDBにないことを確認します。"),
        t("Create, edit, and read without a passkey. Verify that existing rows, edits, NULL values, and empty strings survived.", "パスキーなしで追加・編集・閲覧し、これまでの行・編集結果・NULLと空文字が残っているか確認します。"),
        t("Record the branch, commit, deployment, device, and results.", "ブランチ・コミット・デプロイ・端末・結果を記録して終了します。")],
      checks: [t("All ordinary actions work without a passkey, and all test data is intact.", "パスキーなしで一通り操作でき、テストデータが欠けていない。")],
    },
  };

  const transitions = {
    "add-email": [
      t("Define ciphertext storage in src/db/schema.ts and write the SQL. Configure dual writes in src/db/protection.ts and route saves through the plugin.", "src/db/schema.ts に暗号文の保存先を定義して SQL を作り、src/db/protection.ts と保存処理を二重書きにします。"),
      t("The Lab prepares the storage SQL and selects the prewritten dual-write code for the next deploy. It does not convert existing rows.", "Lab は保存先を作る SQL を生成し、用意済みの二重書きを次回のデプロイで使うよう設定します。既存行は変換しません。")
    ],
    "email-protected": [
      t("Verify the conversion and prepare SQL to make ciphertext and internal IDs NOT NULL. Switch how email is displayed, and drop the old email column separately once nothing depends on it.", "変換を照合し、暗号文と内部 ID を NOT NULL にする SQL を用意します。アプリのメール表示を切り替え、旧 email の利用がなくなってから別の SQL で列を外します。"),
      t("For this fixture, the Lab combines the constraint changes and the legacy email drop in one migration and selects the prewritten display mode.", "Lab は検証用に制約変更と旧 email の削除を同じ SQL にまとめ、用意済みの表示に切り替える設定を作ります。")
    ],
    "add-name": [
      t("Add name in src/db/protection.ts and configure writes to the old name column as well.", "src/db/protection.ts に氏名を追加し、旧 name にも保存する設定を入れます。"),
      t("The Lab selects its prewritten name dual-write code and generates progress-tracking SQL. It does not change inquiry columns or values.", "Lab は用意済みの氏名の二重書きを選ぶ設定と、段階を記録する SQL を生成します。列も既存の値も変更しません。")
    ],
    "both-protected": [
      t("Compare names, then switch the app to read them from ciphertext. Once no code uses the old name column, write a migration to drop it.", "氏名の変換を照合し、表示を復号に切り替えます。旧 name を使う処理がなくなってから、その列を落とす SQL を用意します。"),
      t("The Lab selects the prewritten reader and generates SQL to check the conversion and drop the old name column.", "Lab は用意済みの表示を選び、変換済みか検査して旧 name を外す SQL を生成します。")
    ],
    "restore-email": [
      t("Add email: text() to inquiries in src/db/schema.ts and prepare the SQL. Keep email protected in src/db/protection.ts and use mirrorRestoredFields to dual-write only email.", "src/db/schema.ts の inquiries に email: text() を足す SQL を用意します。src/db/protection.ts ではメールの保護を残し、mirrorRestoredFields でメールだけ二重書きします。"),
      t("The Lab generates the SQL for the email column and selects the prewritten dual-write code. After applying and deploying, use the admin screen at /admin/tsuifuda-unprotect to restore and compare emails.", "Lab は email を追加する SQL と、用意済みの二重書きを選ぶ設定を生成します。このコマンドはまだ DB を変更しません。反映後、管理者専用の /admin/tsuifuda-unprotect を使う画面でメールを復号・保存し、照合します。")
    ],
    "read-email": [
      t("Change the detail API and view to read email from inquiries.email. Keep dual writes on.", "詳細 API と画面でメールだけ inquiries.email から読むようにします。二重書きは止めません。"),
      t("The Lab selects its prewritten reader and generates a SQL guard for the transition.", "Lab は用意済みの読み取りを選ぶ設定と、切り替え前の検査 SQL を生成します。")
    ],
    "email-plain": [
      t("Once readers use plaintext email, remove only email from src/db/protection.ts so new writes are plaintext-only.", "平文のメールを読む処理に揃えた後、src/db/protection.ts からメールだけを外し、メールを平文だけに書きます。"),
      t("The Lab selects its prewritten plaintext write path and generates guard SQL. Use the separate cleanup command after deployment to remove old email ciphertext.", "Lab は用意済みの平文書き込みを選ぶ設定と検査 SQL を生成します。既存のメール暗号文の削除は反映後の別コマンドです。")
    ],
    "restore-name": [
      t("Add name: text() to inquiries in src/db/schema.ts and prepare the SQL. Keep name protected in src/db/protection.ts and use mirrorRestoredFields to dual-write only name.", "src/db/schema.ts の inquiries に name: text() を足す SQL を用意します。src/db/protection.ts では氏名の保護を残し、mirrorRestoredFields で氏名だけ二重書きします。"),
      t("The Lab generates the SQL for the name column and selects the prewritten dual-write code. After applying and deploying, use the admin screen to decrypt, save, and compare the existing names.", "Lab は name を追加する SQL と、用意済みの二重書きを選ぶ設定を生成します。このコマンドはまだ DB を変更しません。反映後も既存の氏名はまだ平文に戻っていません。管理画面で復号・保存して照合します。")
    ],
    "read-name": [
      t("Change the detail API and view to read name from inquiries.name. Keep dual writes on.", "詳細 API と画面で氏名を inquiries.name から読むようにします。氏名の二重書きは続けます。"),
      t("The Lab selects its prewritten reader and generates a SQL guard for the transition.", "Lab は用意済みの読み取りを選ぶ設定と、切り替え前の検査 SQL を生成します。")
    ],
    "all-plain": [
      t("Once all values match and old processes have stopped, switch to ordinary Drizzle reads and writes. Restore name to NOT NULL in src/db/schema.ts and prepare SQL to drop unused protected storage.", "全件一致と旧処理の停止を確認し、通常の Drizzle の読み書きに切り替えます。src/db/schema.ts で name を NOT NULL に戻し、不要な保護用の列を外す SQL を用意します。"),
      t("The Lab selects the prewritten plaintext path and generates SQL to rebuild its fixture table.", "Lab は用意済みの平文処理を選ぶ設定と、検証テーブルを組み直す SQL を生成します。")
    ]
  };

  const schemaChanges = {
    "add-email": t("Adds the ciphertext, internal ID, and restore receipt columns. Existing rows are encrypted separately afterward.", "暗号文・内部 ID・解除記録の列を追加します。既存値の暗号化は後で行います。"),
    "email-protected": t("Makes ciphertext and internal ID NOT NULL and drops the old email column.", "暗号文と内部 ID を NOT NULL にし、旧 email を外します。"),
    "both-protected": t("Drops the old name column.", "旧 name を外します。"),
    "restore-email": t("Adds a plaintext email column. Existing values are decrypted and saved separately afterward.", "平文の email 列を追加します。既存値の復号・保存は後で行います。"),
    "restore-name": t("Adds a plaintext name column. Existing values are decrypted and saved separately afterward.", "平文の name 列を追加します。既存値の復号・保存は後で行います。"),
    "all-plain": t("Keeps plaintext, removes protected storage, and makes name NOT NULL.", "平文を残して保護用の列を外し、name を NOT NULL にします。"),
  };

  const appWithoutSchemaChange = {
    "add-name": t("No database change for this switch. Deploy the name protection and dual-write settings, then run a separate job to encrypt existing names.", "この切り替えでは DB の変更は不要です。氏名の保護・二重書き設定をデプロイし、既存行の暗号化は後で別に実行します。"),
    "read-email": t("No database change. Switch only the email display to the plaintext email column.", "DB は変更しません。メールの表示元だけを平文の email に切り替えます。"),
    "email-plain": t("No database change for this switch. Stop dual-writing email, then remove old ciphertext in a separate job.", "この切り替えでは DB の変更は不要です。メールの二重書きを止め、古い暗号文の削除は後で別に実行します。"),
    "read-name": t("No database change. Switch only the name display to the plaintext name column.", "DB は変更しません。氏名の表示元だけを平文の name に切り替えます。"),
  };

  const jobTasks = {
    "preview": [
      t("Check the fields and row counts with a read-only preview.", "移行前に対象項目と件数を読み取り専用で調べます。"),
      t("Runs the Lab preview without changing the database.", "検証用の移行プレビューを実行します。DB は変更しません。")
    ],
    "backfill --apply": [
      t("Run a migration job with access to your D1 to encrypt existing rows that haven’t been converted.", "自分の D1 に接続できる移行ジョブから、未変換の問い合わせを一括暗号化します。"),
      t("Runs one Lab backfill batch. This writes to the database.", "Lab の移行ジョブを1バッチ進めます。DB を更新します。")
    ],
    "verify": [
      t("Check for pending, incomplete, or invalid rows. Compare the original values separately.", "未変換・不完全・形式不正の行が残っていないか調べます。元の値との照合は別に行います。"),
      t("Checks stored formats and counts. It does not compare values or change the database.", "Lab の検証ジョブで保存形式と件数を調べます。値は照合せず、DB も変更しません。")
    ],
    "draft-restore": [
      t("Check where decrypted values will go. If a destination column is missing, add it with a migration before saving.", "復号結果を入れる列を確認します。なければマイグレーションで追加し、その後に値を保存します。"),
      t("Reports the selected fields and whether their plaintext destination columns exist. It does not add columns or save values.", "対象項目と、対応する平文の保存先があるかを表示します。列の追加も値の保存も行いません。")
    ],
    "cleanup": [
      t("Preview the counts of entries eligible for removal and conflicts. Preview again after removing entries to verify both counts reach zero.", "削除対象と競合の件数を管理ジョブでプレビューします。削除後はプレビューをやり直し、対象と競合が0か確認します。"),
      t("Runs the same check on the Lab D1 without writing.", "同じ確認を検証 D1 で行います。DB は変更しません。")
    ],
    "cleanup --apply --confirmed": [
      t("Confirm plaintext reads and writes, drain old processes, then run the approved cleanup job to remove only the retired email ciphertext.", "平文での読み書きを確認し、旧処理を止めてから、承認済みの管理ジョブで不要なメール暗号文だけを削除します。"),
      t("Removes only email ciphertext in the Lab D1. Name ciphertext and plaintext email remain.", "検証 D1 でメール暗号文だけを削除します。氏名の暗号文とメールの平文は残します。")
    ]
  };

  return { titles, inYourApp, freshInstall, plan, transitions, schemaChanges, appWithoutSchemaChange, jobTasks };
}

const copyByLanguage=Object.fromEntries(["en","ja"].map(language=>[language,guideCopy(translator(language))]));

export function stageGuide(stage, profile, remote, origin, language = "en") {
  const { titles, inYourApp, freshInstall, plan, transitions, schemaChanges, appWithoutSchemaChange, jobTasks }=copyByLanguage[labLanguage(language)];
  const t=translator(language);
  const index = stageNames.indexOf(stage);
  if (index === -1) throw new Error("Unknown lab stage");
  const fresh = profile === "fresh";
  const start = fresh ? stageNames.indexOf("both-protected") : 0;
  const freshStart = fresh && stage === "both-protected";
  const current = freshStart ? {
    ...plan[stage],
    steps: [t("In Table schema, confirm protected_details is NOT NULL and there are no plaintext email or name columns.", "「テーブル構造」で、暗号文を格納する protected_details が NOT NULL で、email・name の平文カラムがないことを確認します。"),
      t("Register a test passkey and select New inquiry. Or choose Load sample data to add six fictional inquiries with populated, NULL, and empty email values without replacing any existing rows.", "検証用パスキーを登録し、「新規登録」で架空の問い合わせを追加します。手早く試すなら「サンプルデータを入れる」で、メール入力済み・NULL・空文字を含む6件を追加できます。既存の問い合わせは上書きしません。"),
      t("Reopen the inquiry, use your passkey to open protected fields, and edit only email. The name fingerprint should stay the same.", "開き直してパスキーで値を開き、メールだけ編集します。氏名の暗号文の指紋はそのままです。")],
    checks: [t("You could create, view, and edit encrypted inquiries without a backfill or dual writes.", "移行や二重書きなしで、最初から保護された状態で登録・閲覧・編集できた。")],
  } : plan[stage];
  const next = stageNames[index + 1];
  const transition = transitions[next];
  const schemaChange=changesInquirySchema(next);
  const commands = transition ? [
    paired(transition[0], transition[1]+t(" (Lab only; does not change the database yet.)", "（Lab 専用・DB はまだ変更しません）"), "npm run advance -- " + next + (reviewedStages.has(next) ? " --confirmed" : "")),
    paired(schemaChange ? t("Review the schema and configuration changes and your application’s SQL. If you deploy from Git, commit the files that changed.", "スキーマや設定の変更と、実アプリ用の SQL をレビューします。Git でデプロイする場合は必要な変更をコミットします。") :
      t("If you deploy from Git, commit only the changed code or settings. No application migration is needed for this stage.", "Git でデプロイする場合は、読み取りコードや保護設定など変更したファイルだけをコミットします。この段階のマイグレーションは不要です。"),
      t("Review the generated files. Commit only if you want a record of the test. Applying SQL and deploying do not require a commit.", "生成ファイルはレビューします。下のコミットは検証の記録を残したいときだけ実行します。SQL の適用・デプロイにコミットは不要です。"),
      'git add -- stage.json migrations/ && git commit -m "Lab: advance to ' + next + '"'),
    paired(schemaChange ? t("Apply the reviewed migration to your application database.", "レビューしたマイグレーションを対象 DB に適用します。") : appWithoutSchemaChange[next],
      schemaChange ? t("Applies the SQL to the dedicated test D1 and advances the Lab stage. ", "検証 D1 に SQL を適用し、進行状態を更新します。")+schemaChanges[next] :
        t("This SQL is for the Lab only. It checks the transition and advances the Lab stage without changing any inquiry values or columns.", "この SQL は Lab 専用です。検査後に検証 D1 の進行状態だけを更新します。問い合わせの値やカラムは変更しません。"),
      remote ? "npm run db:migrate:remote" : "npm run db:migrate"),
    remote ? paired(t("Deploy the updated app.", "変更したアプリをデプロイします。"),t("Deploys the same test Worker with the new settings. It does not apply SQL.", "同じ検証 Worker を更新し、新しい設定を使い始めます。SQL は適用しません。"), "npm run deploy") :
      paired(t("Restart your local app with the new settings.", "ローカルのアプリを変更後の設定で起動し直します。"),t("Stop the local Lab Worker and restart it on the same port.", "Lab の Worker を止め、同じポートで起動し直します。"), "npm run dev"),
  ] : [];
  const steps = current.steps.map(step=>{
    if(!step.command?.startsWith("npm run job -- ")) return step;
    const job=step.command.slice("npm run job -- ".length);
    const [app,lab]=job==="backfill --apply" && stage==="add-name" ?
      [t("Run a job that adds encrypted names to rows where email is already protected.", "既にメールを保護している行に、氏名の暗号文だけを追加するジョブを実行します。"),t("The Lab job converts only names; it does not change email ciphertext.", "検証用ジョブで氏名だけを変換します。メールの暗号文は変更しません。")] : jobTasks[job];
    const command=!remote || origin ?
      step.command.replace("npm run job -- ","npm run job -- "+(remote?origin:"--local")+" ") : step.command;
    return paired(app,step.label+t(". ", "。")+lab,command);
  });
  return { title: freshStart ? t("Create and edit encrypted inquiries", "暗号化した問い合わせを登録・編集する") : titles[stage],
    optionalUnprotect: freshStart,
    appChange: freshStart ? freshInstall : inYourApp[stage],
    route: fresh ? t("Remove encryption", "暗号化の解除") : t("Existing app", "既存アプリ"), steps, checks: current.checks,
    progress: freshStart ? null : (fresh ? index - start : index + 1) + " / " + (stageNames.length - start - (fresh ? 1 : 0)),
    next: next ? titles[next] : null, commands };
}
