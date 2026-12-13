# Tsuifuda for Drizzle

[English](README.md)

Drizzle ORM (SQLite / Cloudflare D1) と Tsuifuda Passkey Vault をつなぐ開発中のアダプターです。問い合わせ管理なら、受付日と対応状況は普通の列に残し、氏名・連絡先を1つの暗号化列に保存します。SELECT やフィルターでは自動復号しません。保護する項目名の定義は、ブラウザでもそのまま使えます。

## 暗号化する項目を一つの設定にまとめる

実際のテーブル名と暗号化する項目を一つのファイルにまとめます。対象テーブルに加える暗号化用の列は共通で、暗号化しない列の検索は今までどおりDrizzleで書けます。

```ts
// protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: ["name", "contact"],
});
```

```ts
// schema.ts
import { protectedColumns } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inquiries = sqliteTable("inquiries", {
  id: text().primaryKey(),
  status: text().notNull(),
  ...protectedColumns(),
});
```

```ts
// サーバー側
import { createProtectedStore } from "@tsuifuda/drizzle";
import { protection } from "./protection.js";
import * as schema from "./schema.js";

const store = createProtectedStore({ db, schema, protection, registry: env.THRESHOLD_REGISTRY });
await store.save(schema.inquiries, {
  id: crypto.randomUUID(), status: "new", name: "Example Person", contact: "example@example.invalid",
});
```

設定にないテーブル、項目の書き忘れやタイプミス、指定した項目を平文で保存するスキーマはエラーになります。保護対象の新規保存には `store.save`、更新には `store.update(table, id, changes)` を使います。移行モード以外で保護項目を更新する場合は、閲覧を許可された画面から保護項目の値をすべて渡します。書き込みサーバーは既存データを復号しません。通常のDrizzle操作は書き換えません。ブラウザでも同じ設定から `protection.inquiries` を使えます。項目の設定を変えても過去の暗号文は変わらないため、既存行の読み出しを切り替える前に移行を計画します。

## Relayの接続と低レベルAPI

パッケージは開発中で、npmには未公開です。書き込み側には Drizzle ORM と対応する Tsuifuda SDK が必要です。

1. Drizzle のスキーマに `protectedFieldsColumn("protected_details").notNull()` を追加する。
2. **書き込みサーバー**で、保護する項目名と、初期設定済みの Relay の `ThresholdRegistry` サービスバインディングを渡す。暗号化にはインストール済みの SDK を使うので、暗号化関数を自分で渡す必要はありません。
3. 新しいレコードIDを発行し、返った暗号文だけを保存する。

Cloudflare Workers の場合は、**書き込みサーバー側だけ**に次のサービスバインディングを追加します。登録口はブラウザや公開APIに中継しません。Relayの初期設定は [導入手順](https://github.com/tsuifuda/relay/blob/main/docs/deployment.md) を参照してください。

```toml
[[services]]
binding = "THRESHOLD_REGISTRY"
service = "your-relay-worker"
entrypoint = "ThresholdRegistry"
```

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
  registry: env.THRESHOLD_REGISTRY, // 書き込みサーバーだけに設定
});
const id = crypto.randomUUID();
await db.insert(inquiries).values({
  id, status: "new", details: await seal(id, { name, contact }),
});
```

一覧で返すのは必要な公開列だけです。詳細を開くときは、アプリの閲覧許可を確認してから、ブラウザでパスキーを使って開いたSDKセッションと、暗号文を `openProtectedFields`（`@tsuifuda/drizzle/browser`）に渡します。詳細を閉じるたびに画面から平文を取り除きます。紙日和のデモでは、一覧の契約番号は同じタブで最長5分間、再認証なしで表示できます。本文や連絡先は問い合わせごとに認証します。認証を引き継ぐ場合も、閲覧する暗号文ごとに復号支援サービスへの確認は引き続き行います。

- レコードIDは保存後に使い回しません。暗号文の登録とアプリDBの書き込みは別で、DB書き込み失敗後などの再試行には新しいIDが必要です。本番では孤立した登録の監視と扱いを決めてください。
- 平文の取得・ログ・権限は導入先の責任です。暗号化した氏名での検索とPostgreSQL/MySQLはこの初版の範囲外です。閲覧権限を決める機能はこのアダプターには含みません。

## 既存データの移行

導入テスト中に旧列を使い続けるなら、[一時的な旧列との同時保存](MIGRATION.ja.md#切り替えまで旧カラムも使い続ける)を明示的に有効にできます。同じ保存・更新の関数が両方に書きます。初期設定ではオフです。

[移行用ヘルパー](MIGRATION.ja.md)で、過去分を小分けに暗号化し、中断した位置から再開できます。元の平文列はヘルパーでは消しません。

## 動作確認

`npm ci` のあと `npm test` と `npm run typecheck`。SDKはnpmから入るため、別のチェックアウトは不要です。`npm run check:package` は配布用のアーカイブを一時プロジェクトにインストールし、実際のSDKで暗号化・Drizzle経由の保存・復号まで確認します。

本物のSDKとD1を組み合わせた導入例は [紙日和の問い合わせ管理デモ](https://github.com/tsuifuda/demo) に移しました。デモアプリはパッケージの配布物に含まれません。
