# Tsuifuda の Drizzle ORM プラグイン

[English](README.md)

Drizzle ORM（SQLite / Cloudflare D1）と Tsuifuda Passkey Vault を組み合わせて、選んだ項目だけを暗号化できます。たとえば問い合わせ管理では、受付日や対応状況で絞り込みながら、氏名と連絡先は暗号文として保存できます。検索や絞り込みの際に自動で復号することはありません。保護項目の定義はブラウザでも共有できます。

## インストール

[npmでベータ版を公開しています](https://www.npmjs.com/package/@tsuifuda/drizzle)。Node.js 22.16 以上の環境で、アプリのディレクトリから実行してください。

```sh
npm install @tsuifuda/drizzle@0.1.0-beta.1 @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4
```

## 新規アプリに導入する

最初のマイグレーションに `protectedColumns({ nullable: false })` を含め、保護対象に平文列を作りません。保存・更新はプラグイン経由にして、検証用の保管庫で書き込みと復号を確認します。既存データの一括変換や旧列の削除は不要です。

## 暗号化する項目を一つの設定にまとめる

実際のテーブル名と暗号化する項目を一つのファイルにまとめます。対象テーブルに加える暗号化用の列は共通で、暗号化しない列の検索は今までどおりDrizzleで書けます。

```ts
// protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: {
    name: { type: "text", nullable: false },
    contact: { type: "text", nullable: true },
  },
});
```

```ts
// schema.ts
import { protectedColumns } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inquiries = sqliteTable("inquiries", {
  id: text().primaryKey(),
  status: text().notNull(),
  ...protectedColumns({ nullable: false }),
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

未設定のテーブル、必須項目の不足やタイプミス、平文保存につながる定義はエラーにします。追加は `store.save`、編集は `store.update(table, id, changes)` を使います。暗号文がある行では、保護項目を一つだけ指定して更新でき、サーバーは既存値を復号しません。通常のDrizzle操作は自動で置き換えません。ブラウザでも `Object.keys(protection.inquiries)` で同じ項目名を使えます。

暗号文の保存先は1カラムのまま、項目ごとに独立して暗号化します。項目を足すときは設定に追加して、その値だけを `store.update` に渡せば、既存の暗号文は変わりません。旧形式でまとめて暗号化した行も、元の暗号文をそのまま残して読み続けられます。新項目は保存後に読み出せます。既存項目の名前変更や保護解除は自動では行いません。

保護設定では各項目に `type` と `nullable` を指定します。型は `text`、`integer`（安全に扱える整数）、`boolean` のみ。任意の `default` は新規保存で項目を省略した場合だけ使い、更新や既存データの変換には使いません。明示したNULLや空文字は省略ではありません。項目名の配列は保護設定として受け付けません。

通常の保存処理では、文字列・安全に扱える整数・真偽値・NULLを扱えます。NULLは値なしの印として残すため、DBを見れば未入力だと分かり、その印に暗号文と同じ改ざん検知はありません。空文字は暗号化します。複合主キーの更新は `store.update(inquiries, { tenantId, number }, changes)` のように主キーの全項目を渡します。

## Relayの接続と低レベルAPI

この節では、書き込みサーバーから Relay に接続する方法と、保存処理を個別に組み立てる場合の API を説明します。

1. Drizzle のスキーマに `protectedFieldsColumn("protected_details").notNull()` を追加する。
2. **書き込みサーバー**で、保護する項目名と、初期設定済みの Relay の `ThresholdRegistry` サービスバインディングを渡す。暗号化にはインストール済みの SDK を使うので、暗号化関数を自分で渡す必要はありません。
3. 新しいレコードIDを発行し、返った暗号文だけを保存する。

Cloudflare Workers の場合は、**書き込みサーバー側だけ**に次のサービスバインディングを追加します。Relay の登録用インターフェースは、ブラウザや公開 API に中継しないでください。Relayの初期設定は [導入手順](https://github.com/tsuifuda/relay/blob/main/docs/deployment.md) を参照してください。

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

一覧で返すのは必要な公開列だけです。詳細を開くときは、アプリの閲覧許可を確認してから、ブラウザでパスキーを使って開いたSDKセッションと、暗号文を `openProtectedFields`（`@tsuifuda/drizzle/browser`）に渡します。詳細を閉じるたびに画面から平文を取り除きます。紙日和のデモでは、一覧の契約番号は同じタブで最長5分間、再認証なしで表示できます。本文や連絡先は問い合わせごとに認証します。認証を引き継ぐ場合も、項目別に暗号化したデータは、開く暗号文ごとに復号支援サービスへの確認が必要です。

- 読み出しには行に保存したIDを使います。新しく暗号化する値には、それぞれ新しい登録IDを発行します。復号支援サーバーへの登録とDB書き込みは別処理なので、DB側で失敗した場合は未使用の登録が残ることがあります。
- 平文の取得・ログ・権限は導入先の責任です。暗号化した氏名での検索とPostgreSQL/MySQLはこの初版の範囲外です。閲覧権限を決める機能はこのアダプターには含みません。

## 保護項目を表示する

読み取りの設定は一度だけ行います。各画面で暗号文や復号用 ID を取り出す必要はなく、API が返した行をそのまま渡せます。

```js
import { createProtectedRowReader } from "@tsuifuda/drizzle/browser";

// APIの行に publicKey、protectedRecordId、protectedDetails を含めます。
const detailReader = createProtectedRowReader(["name", "contact"]);
// 認証済みの画面で呼び出します。
const details = await detailReader.open(session, row);
displayName.textContent = details.name;
```

一覧APIで公開鍵を行の外にまとめる場合は、第3引数で渡せます。独自のAPI形式なら `envelope` と `recordId` を最初に設定します。`reader.has(row)` は暗号文が届いたかを見るだけです。認証・閲覧許可・再ロックはアプリの担当で、この関数は平文を保持せず、指定項目の値だけ返します。

## 既存データの移行

`protectedColumns()` は既存アプリへ段階的に導入できるよう、既定でNULL可です。旧カラムへの平文保存は自動では有効になりません。未変換の行がない新規テーブルでは `nullable: false` を指定できます。

導入テスト中に旧列を使い続けるなら、[一時的な旧列との同時保存](MIGRATION.ja.md#切り替えまで旧カラムも使い続ける)を明示的に有効にできます。同じ保存・更新の関数が両方に書きます。初期設定ではオフです。

[段階移行ガイド](MIGRATION.ja.md)に、保存先の追加、一括変換、ローカルでの照合、切り替え、旧平文列の整理を順に記載しています。元の平文列は自動では消しません。

## 暗号化を解除する

保護をやめる項目は[一括解除の手順](MIGRATION.ja.md#暗号化を一括解除する)を参照してください。管理者向けウィジェットは許可済み端末で認証し、平文を書き戻すところまで行います。暗号文の削除やアプリの切り替えは自動では行いません。


導入から解除までの結合検証は、[Cloudflare移行検証サイトの手順](https://github.com/tsuifuda/drizzle/blob/main/lab/README.ja.md)を参照してください。

## 動作確認

このリポジトリを開発する場合は、`npm ci` のあとに `npm test` と `npm run typecheck` を実行します。SDK は npm からインストールするため、ソースを別途取得する必要はありません。`npm run check:package` は配布用のアーカイブを一時プロジェクトにインストールし、実際のSDKで暗号化・Drizzle経由の保存・復号まで確認します。

公開版の SDK と D1 を組み合わせた実装例は [紙日和の問い合わせ管理デモ](https://github.com/tsuifuda/demo) を参照してください。デモアプリは npm パッケージに含まれず、本番向けの Relay 構成を示すものではありません。
