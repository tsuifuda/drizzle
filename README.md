# Tsuifuda for Drizzle

Drizzle ORM (SQLite / Cloudflare D1) と Tsuifuda Passkey Vault をつなぐ開発中のアダプターです。問い合わせ管理なら、受付日と対応状況は普通の列に残し、氏名・連絡先を1つの暗号化列に保存します。SELECT やフィルターでは自動復号しません。

## 導入側で書くコード

1. Drizzle のスキーマに `protectedFieldsColumn("protected_details").notNull()` を追加する。
2. **書き込みサーバー**で、SDK の `sealThresholdRecord`、非公開の `ThresholdRegistry` サービスバインディング、`defineProtectedFields` で定義した項目名を `createProtectedFieldsWriter` に渡す。同じ定義をブラウザでも読み込めます。
3. 新しいレコードIDを発行し、返った暗号文だけを保存する。

```js
import { createProtectedFieldsWriter, protectedFieldsColumn } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { defineProtectedFields } from "@tsuifuda/drizzle/fields";

// アプリ側ではこの定義を共有モジュールに置く。
const fields = defineProtectedFields("name", "contact");

const inquiries = sqliteTable("inquiries", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  details: protectedFieldsColumn("protected_details").notNull(),
});

const seal = createProtectedFieldsWriter({
  fields,
  sealThresholdRecord, // 対応するTsuifuda SDKの暗号化関数
  registry: env.THRESHOLD_REGISTRY, // 書き込みサーバーだけに設定
});
const id = crypto.randomUUID();
await db.insert(inquiries).values({
  id, status: "new", details: await seal(id, { name, contact }),
});
```

一覧で返すのは必要な公開列だけです。詳細を開くときは、アプリの閲覧許可を確認してから、ブラウザでパスキーを使って開いたSDKセッションと、暗号文を `openProtectedFields`（`@tsuifuda/drizzle/browser`）に渡します。詳細を閉じるたびに画面から平文を取り除きます。デモでは認証済みのセッションを同じタブ内のメモリで最長5分だけ再利用します。時間切れ・手動ロック・再読み込みで終了し、閲覧するレコードごとに復号支援サービスへの確認は引き続き行います。

- レコードIDは保存後に使い回しません。暗号文の登録とアプリDBの書き込みは別で、DB書き込み失敗後などの再試行には新しいIDが必要です。本番では孤立した登録の監視と扱いを決めてください。
- 平文の取得・ログ・権限は導入先の責任です。暗号化した氏名での検索、既存DBの一括移行・編集、PostgreSQL/MySQL、SDKの正式配布はこの初版の範囲外です。

## 動作確認

`npm ci` のあと `npm test`。プラグイン単体のテストにSDKや復号支援サービスのチェックアウトは不要です。

本物のSDKとD1を組み合わせた導入例は [紙日和の問い合わせ管理デモ](https://github.com/tsuifuda/demo) に移しました。デモアプリはパッケージの配布物に含まれません。
