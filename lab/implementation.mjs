import { translator } from "./language.mjs";
// Lab-only documentation. These are examples for a consuming application, not deployment scripts.
export function implementationHelp(profile, language = "en"){
const t=translator(language);
const publishedInstall="npm install @tsuifuda/drizzle @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4";
const protectionNew=`// src/db/protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: {
    email: { type: "text", nullable: true },
    name: { type: "text", nullable: false },
  },
});`;
const protectionMigration=t("// src/db/protection.ts: Protect email first and keep the legacy column in sync\nimport { defineProtection } from \"@tsuifuda/drizzle/fields\";\n\nexport const protection = defineProtection(\n  { inquiries: { email: { type: \"text\", nullable: true } } },\n  { mirrorLegacyPlaintext: [\"inquiries\"] },\n);", `// src/db/protection.ts：まずメールだけ保護して、移行中は旧列にも書く
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection(
  { inquiries: { email: { type: "text", nullable: true } } },
  { mirrorLegacyPlaintext: ["inquiries"] },
);`);
const schema=`// src/db/schema.ts
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "@tsuifuda/drizzle";

export const inquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  ...protectedColumns({ nullable: false }),
  tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
});`;
const schemaMigration=t("// src/db/schema.ts\n// Keep the existing columns during this stage\nimport { integer, sqliteTable, text } from \"drizzle-orm/sqlite-core\";\nimport { protectedColumns } from \"@tsuifuda/drizzle\";\n\nexport const inquiries = sqliteTable(\"inquiries\", {\n  id: integer().primaryKey(),\n  subject: text().notNull(),\n  email: text(),\n  name: text().notNull(),\n  ...protectedColumns(),\n  tsuifudaUnprotectReceipt: text(\"tsuifuda_unprotect_receipt\"),\n});", `// src/db/schema.ts
// 既存の列はこの段階では残す
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "@tsuifuda/drizzle";

export const inquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  email: text(),
  name: text().notNull(),
  ...protectedColumns(),
  tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
});`);
const migrationNew=`CREATE TABLE inquiries (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  protected_record_id TEXT NOT NULL UNIQUE,
  protected_details TEXT NOT NULL,
  tsuifuda_unprotect_receipt TEXT
);`;
const migrationExisting=`ALTER TABLE inquiries ADD COLUMN protected_record_id TEXT;
ALTER TABLE inquiries ADD COLUMN protected_details TEXT;
ALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;
CREATE UNIQUE INDEX inquiries_protected_record_id_unique
  ON inquiries (protected_record_id);`;
const registry=t("// wrangler.jsonc — app-side binding\n{\n  \"services\": [\n    {\n      \"binding\": \"THRESHOLD_REGISTRY\",\n      \"service\": \"your-relay-worker\",\n      \"entrypoint\": \"ThresholdRegistry\"\n    }\n  ]\n}", `// wrangler.jsonc に追加する設定
{
  "services": [
    {
      "binding": "THRESHOLD_REGISTRY",
      "service": "your-relay-worker",
      "entrypoint": "ThresholdRegistry"
    }
  ]
}`);
const save=t("// src/worker.ts\nimport { drizzle } from \"drizzle-orm/d1\";\nimport { createProtectedStore } from \"@tsuifuda/drizzle\";\nimport { inquiries } from \"./db/schema.js\";\nimport { protection } from \"./db/protection.js\";\n\nconst store = createProtectedStore({\n  db: drizzle(env.DB),\n  schema: { inquiries },\n  protection,\n  registry: env.THRESHOLD_REGISTRY,\n});\n\n// Create an inquiry\nawait store.save(inquiries, { subject, email, name });\n\n// Edit an inquiry (pass only the changed fields)\nawait store.update(inquiries, id, { email });", `// src/worker.ts
import { drizzle } from "drizzle-orm/d1";
import { createProtectedStore } from "@tsuifuda/drizzle";
import { inquiries } from "./db/schema.js";
import { protection } from "./db/protection.js";

const store = createProtectedStore({
  db: drizzle(env.DB),
  schema: { inquiries },
  protection,
  registry: env.THRESHOLD_REGISTRY,
});

// 新規登録のハンドラ
await store.save(inquiries, { subject, email, name });

// 行編集のハンドラ（変更した項目だけ渡す）
await store.update(inquiries, id, { email });`);
const read=t("import { openProtectedFields } from \"@tsuifuda/drizzle/browser\";\nimport { createThresholdBrowserClient, createThresholdBrowserStore } from \"@tsuifuda/sdk/browser\";\n\nconst client = createThresholdBrowserClient({ devices: createThresholdBrowserStore() });\n// binding identifies the enrolled device approved by your app\nconst unlock = await client.prepareUnlock(binding);\n\nbutton.onclick = async () => {\n  const session = await unlock(); // Authenticate with the passkey\n  try {\n    const { email, name } = await openProtectedFields(\n      session, row.protectedRead, [\"email\", \"name\"],\n    );\n    emailLabel.textContent = email ?? \"Not provided\";\n    nameLabel.textContent = name;\n  } finally {\n    session.close();\n  }\n};", `import { openProtectedFields } from "@tsuifuda/drizzle/browser";
import { createThresholdBrowserClient, createThresholdBrowserStore } from "@tsuifuda/sdk/browser";

const client = createThresholdBrowserClient({ devices: createThresholdBrowserStore() });
// binding はアプリが許可した、登録済みの端末の情報
const unlock = await client.prepareUnlock(binding);

button.onclick = async () => {
  const session = await unlock(); // パスキーを確認
  try {
    const { email, name } = await openProtectedFields(
      session, row.protectedRead, ["email", "name"],
    );
    emailLabel.textContent = email ?? "未入力";
    nameLabel.textContent = name;
  } finally {
    session.close();
  }
};`);
const widgetHtml='<tsuifuda-unprotect></tsuifuda-unprotect>';
const widgetJs=`import { registerUnprotectWidget } from "@tsuifuda/drizzle/unprotect/widget";

registerUnprotectWidget();
await document.querySelector("tsuifuda-unprotect").configure({
  endpoint: "/admin/tsuifuda-unprotect",
  prepareUnlock: () => thresholdClient.prepareUnlock(approvedDevice),
});`;
const migrate=t("# After adding the destination columns, preview the fields and row counts\nnpx --no-install tsuifuda-drizzle migration preview --config ./tsuifuda-migration.mjs\n\n# Encrypt existing values and verify them before cutover\nnpx --no-install tsuifuda-drizzle migration encrypt --apply --config ./tsuifuda-migration.mjs\nnpx --no-install tsuifuda-drizzle migration verify --config ./tsuifuda-migration.mjs", `# 移行先の列を追加した後に、まず対象・件数を確認
npx --no-install tsuifuda-drizzle migration preview --config ./tsuifuda-migration.mjs

# 既存データを暗号化し、切り替え前に結果を確認
npx --no-install tsuifuda-drizzle migration encrypt --apply --config ./tsuifuda-migration.mjs
npx --no-install tsuifuda-drizzle migration verify --config ./tsuifuda-migration.mjs`);
const escape=value=>value.replace(/[&<>]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;"})[ch]);
const block=code=>'<pre tabindex="0"><code>'+escape(code)+'</code></pre>';
const details=(id,label,content)=>'<details class="implementation" id="'+id+'"><summary>'+label+'</summary>'+content+'</details>';

  const fresh=profile==="fresh";
  const setup=details("implementation-setup",t("See the setup code: installation and configuration", "導入コードを見る：インストールと初期設定"),
    t("<p>The Lab is already set up. You don’t need to install the plugin to try it. To add it to your own Drizzle app, follow the setup example in the README for this Lab.</p>", '<p>Lab は設定済みです。この画面を試すためにプラグインをインストールする必要はありません。自分の Drizzle アプリに入れる場合は、対応する README の導入例を上から確認してください。</p>')+
    t("<h3>1. Install the npm package in your app</h3><p>Example command once the package is published:</p>", '<h3>1. 自分のアプリで npm から入れる</h3><p>npm 公開後のコマンド例：</p>')+block(publishedInstall)+
    t("<h3>2. Choose the fields to protect</h3>", '<h3>2. 保護する項目を指定する</h3>')+
    '<p>'+(fresh?t("Keep the subject in plaintext and encrypt email and name.", '件名は平文のまま、メールと氏名を暗号化します。'):t("Start by encrypting email only. Continue writing to the legacy email column while you migrate.", '最初はメールだけを暗号化し、移行中は旧メール列にも書き続けます。'))+
    (fresh?t(" A missing reply address can be saved as <code>email: null</code>. Name does not accept <code>null</code>.", ' 返信先メールアドレスが未入力の問い合わせは <code>email: null</code> で保存できます。氏名には <code>null</code> を指定できません。'):'')+
    t(" Put these rules in <code>src/db/protection.ts</code> in your app. The Lab uses <code>lab/", ' このルールを <code>src/db/protection.ts</code> に書きます。Lab の実ファイルは <code>lab/')+profile+t("/protection.ts</code>.</p>", '/protection.ts</code> です。</p>')+
    block(fresh?protectionNew:protectionMigration)+
    t("<p>The Lab imports local source, but this example uses the npm package. See <a href=\"#implementation-schema\">the table definition and migration</a> under Table schema.</p>", '<p>Lab はリポジトリ内のソースを直接読み込み、上の例は npm パッケージを使います。<a href="#implementation-schema">DB のテーブル定義とマイグレーション</a>は下の「テーブル構造」で確認できます。</p>')+
    t("<h3>3. Connect your app to the production Relay</h3>", '<h3>3. 本番のアプリから Relay に接続する</h3>')+
    t("<p><strong>The Lab runs a simplified test Relay inside the same Worker.</strong> You don’t need a separate Relay or the configuration below to try the Lab.</p>", '<p><strong>Lab は同じ Worker に組み込んだ検証用の簡易版です。</strong> この検証サイトを試すだけなら、別の Relay も次の設定も不要です。</p>')+
    t("<p>This example connects your app to a configured production Relay running in a separate Worker. See the <a href=\"https://github.com/tsuifuda/relay/blob/main/docs/deployment.md\">Relay deployment guide for Cloudflare</a> for setup. Keep the registration endpoint server-side.</p>", '<p>以下は、別 Worker として設定済みの本番 Relay にアプリを接続する例です。構築と初期設定は <a href="https://github.com/tsuifuda/relay/blob/main/docs/deployment.md">Relay の Cloudflare 導入手順</a>を参照してください。登録口はブラウザに公開しません。</p>')+block(registry)+
    (fresh?'':t("<h3>4. Convert the existing data</h3>", '<h3>4. 既存データを変換する</h3>')+block(migrate)+t("<p>Pass your app’s database, schema, Relay, and protection rules to the migration configuration. Run it against a test database first and confirm that decrypted values match the originals before removing the legacy columns.</p>", '<p>アプリの DB・スキーマ・Relay・保護設定を移行設定に渡します。まず検証用DBで実行し、復号して元の値と一致することを確認してから、旧カラムの削除を検討します。</p>')));
  const storage=details("implementation-schema",t("See the code: table definition and migration", "実装を見る：テーブル定義とマイグレーション"),
    '<p>'+(fresh?t("Add shared ciphertext storage without creating plaintext email or name columns.", 'メール・氏名の平文カラムは作らず、暗号文を格納する共通カラムを追加します。'):t("Keep the legacy columns and add ciphertext storage. Allow NULL in the new storage while the conversion is in progress.", '旧カラムは残して、暗号文の保存先を追加します。変換中は保存先の NULL を許可します。'))+
    t(" Your Drizzle <code>schema.ts</code> defines the columns that actually exist in the database. The Lab uses <code>lab/", ' 実際に DB に持たせる列は Drizzle の <code>schema.ts</code> で定義します。Lab の実ファイルは <code>lab/')+profile+t("/schema.ts</code>.</p>", '/schema.ts</code> です。</p>')+
    block(fresh?schema:schemaMigration)+
    t("<h3>Database columns</h3><ul><li><code>protected_record_id</code>: internal ID linking ciphertext to an inquiry.</li>", '<h3>DB に作るカラム</h3><ul><li><code>protected_record_id</code>：暗号文を行にひもづける内部ID。</li>')+
    t("<li><code>protected_details</code>: stores ciphertext for the protected fields.</li></ul>", '<li><code>protected_details</code>：保護項目の暗号文を格納する列。</li></ul>')+
    t("<p><code>tsuifuda_unprotect_receipt</code> records successful write-back when you restore encrypted fields to plaintext columns. In the Lab, an admin uses Decrypt and compare to save plaintext and verify it. You don’t need this column just to view a value temporarily with a passkey.</p>", '<p><code>tsuifuda_unprotect_receipt</code> は、暗号化していた項目を復号して平文カラムに戻し、以後は平文で管理するときに使います。Lab では管理者が「復号・照合」の欄で平文に書き戻し、その結果を確認します。この列は確認結果の記録先です。パスキーで一時的に表示するだけなら不要です。</p>')+
    t("<h3>Example SQL for an app that will also test restoring plaintext</h3>", '<h3>導入先の SQL の例（平文カラムに戻す運用も試す場合）</h3>')+block(fresh?migrationNew:migrationExisting)+
    t("<p>SQL used by the Lab: ", '<p>Lab で使う SQL：')+(fresh?t("<code>lab/fresh/migrations/0001_fresh.sql</code>.", '<code>lab/fresh/migrations/0001_fresh.sql</code>。'):
      t("<code>lab/existing/migrations/0001_plain.sql</code> defines the starting schema. The Lab generates the migration for email protection from <code>lab/stages.mjs</code> and applies the unique constraint at cutover.", '<code>lab/existing/migrations/0001_plain.sql</code> が開始時のスキーマです。メールを保護する SQL は <code>lab/stages.mjs</code> から生成します。Lab では一意制約も切り替え時に適用します。'))+'</p>');
  const writeContent=
    t("<p>Use <code>save</code> to insert into a protected table and <code>update</code> to edit a row. <code>env.DB</code> is your app’s D1 binding. You don’t need to write encryption code in every form or for every field. Ordinary Drizzle operations stay the same for unprotected tables.</p>", '<p>保護するテーブルの追加は <code>save</code>、編集は <code>update</code>。<code>env.DB</code> は導入先の D1 バインディング名です。各項目やフォームに暗号化処理を書く必要はありません。保護しないテーブルの通常の Drizzle 操作はそのままです。</p>')+block(save);
  const openContent=
    t("<p>A Drizzle SELECT does not decrypt anything. Your app authorizes access, and the browser opens only the ciphertext returned by your API. <code>row.protectedRead</code> is the shape used by the Lab’s API.</p>", '<p>Drizzle の SELECT は復号しません。アプリが閲覧を許可し、API から渡した暗号文だけをブラウザで開きます。<code>row.protectedRead</code> はこの Lab の API が返す形式です。</p>')+
    block(fresh?read:read.replace('const { email, name }','const fields').replace('["email", "name"],','row.protectedRead.fields,').replace(t("emailLabel.textContent = email ?? \"Not provided\";", 'emailLabel.textContent = email ?? "未入力";'),t("if (\"email\" in fields) emailLabel.textContent = fields.email ?? \"Not provided\";", 'if ("email" in fields) emailLabel.textContent = fields.email ?? "未入力";')).replace('nameLabel.textContent = name;','if ("name" in fields) nameLabel.textContent = fields.name;'))+
    t("<p>Closing the session is separate from clearing the values already on screen. The Lab’s Lock button also hides those values.</p>", '<p>セッションを閉じるのと、画面に表示済みの値を消すのは別です。この Lab の「ロックする」は表示済みの値も消します。</p>');
  const widget=details("implementation-widget",t("See the code: the unprotection widget", "実装を見る：解除ウィジェット"),
    t("<h3>Add the unprotection widget to your admin page</h3>", '<h3>解除ウィジェットを管理ページに置く</h3>')+
    t("<p><strong>You don’t have to build your own screens for saving plaintext, comparing values, or fixing differences.</strong> The Lab’s Decrypt and compare section uses the same widget you can embed in your app. Show it only during the unprotection process.</p>", '<p><strong>平文保存・照合・不一致の修正画面は作らなくていい。</strong> Lab の「復号・照合」は、導入先でも使える同じウィジェットです。解除作業中だけ表示します。</p>')+
    t("<p>Add this to the admin page’s HTML.</p>", '<p>管理ページの HTML に置きます。</p>')+block(widgetHtml)+
    t("<p>In the browser, connect the widget to your admin route and the authorized device’s passkey flow. This example assumes the npm package is published. <code>thresholdClient</code> is the SDK client configured by your app; <code>approvedDevice</code> is the enrolled device your app has approved.</p>", '<p>フロントの JavaScript で、導入先の管理者専用ルートと、承認済み端末のパスキー認証をつなぎます。以下は npm 公開後の例です。<code>thresholdClient</code> と <code>approvedDevice</code> は導入先で設定した SDK クライアントと承認済み端末です。</p>')+block(widgetJs)+
    t("<p>On the server, mount <code>createUnprotectionHandler</code> on that route and authorize the operator and target records. Your app creates the destination plaintext columns. The widget does not create columns or change where the app reads values.</p>", '<p>サーバー側は <code>createUnprotectionHandler</code> をそのルートに接続し、対象と操作権限を確認します。DB に平文の保存先を用意するのも導入先です。ウィジェットはカラムの作成や、アプリの読み取り先の切り替えはしません。</p>')+
    t("<p>See <code>lab/app.mjs</code> and <code>lab/worker.mjs</code> for the Lab integration, and the Bulk unprotection section of <code>MIGRATION.md</code> for your app.</p>", '<p>Lab の実装は <code>lab/app.mjs</code> と <code>lab/worker.mjs</code>、導入先の設定手順は <code>MIGRATION.ja.md</code> の「暗号化を一括解除する」です。</p>'));
  const data= fresh ?
    details("implementation-data",t("See the code: ordinary Drizzle with selected fields protected", "実装を見る：いつもの Drizzle に、保護したい項目だけ"),
      t("<p><strong>Read the subject with ordinary Drizzle.</strong> For example, this list query needs no Tsuifuda call. Searching and sorting unencrypted fields works as before.</p>", '<p><strong>件名を読み出すのは、いつもの Drizzle。</strong> 例えば件名の一覧なら、下のコードに Tsuifuda の呼び出しは要りません。暗号化していない項目の検索や並べ替えもそのままです。</p>')+
      block('const rows = await db.select({ id: inquiries.id, subject: inquiries.subject }).from(inquiries);')+
      t("<p><strong>Use Tsuifuda only for fields you want to protect.</strong> Define email and name in one config and use <code>store.save</code> or <code>store.update</code> when writing inquiries. Open protected values with a passkey only when you need to display them. You don’t have to write encryption code for each field.</p>", '<p><strong>メールと氏名の保護だけ、Tsuifuda に任せます。</strong> 保護する項目は設定にまとめ、登録・編集は <code>store.save</code> / <code>store.update</code> に通します。画面では、見せたいときだけパスキーで復号します。項目ごとに暗号化の処理を書く必要はありません。</p>')+
      t("<h3>Create and edit inquiries</h3>", '<h3>問い合わせを登録・編集する</h3>')+writeContent+
      t("<h3>Display protected fields with a passkey</h3>", '<h3>パスキーで保護項目を表示する</h3>')+openContent+
      t("<p>You can’t search encrypted names or email addresses directly by their plaintext values.</p>", '<p>暗号化したメールや氏名は、平文の値でそのまま検索できません。</p>')) : "";
  const dataBefore= fresh ? "" : '<div class="implementation-links">'+
    details("implementation-write",t("See the code: create and edit inquiries", "実装を見る：問い合わせの登録・編集"),writeContent)+
    details("implementation-read",t("See the code: display protected fields with a passkey", "実装を見る：パスキーで保護項目を表示"),openContent)+'</div>';
  return {setup,storage,data,dataBefore,widgetBelow:widget};
}
