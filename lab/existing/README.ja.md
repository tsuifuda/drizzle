# Tsuifuda の Drizzle ORM プラグイン：既存アプリに導入

[English](README.md)

架空の通販ショップで、平文の問い合わせ16件を使って対応中という想定です。

- **試せること**：問い合わせの追加・編集を続けながら既存データを暗号化し、復号して元の値と照合します。切り替え後はメールだけを平文に戻し、氏名は保護したままにできます。
- **学べること**：既存データをまとめて変換し、照合後に切り替え、必要な項目だけ暗号化を解除する手順が分かります。

[既存データの移行手順](../../MIGRATION.ja.md)

## 自分のアプリへの導入（読むだけ）

[導入説明を飛ばして Lab を試す](#ここからは-lab-の操作)

**Lab は設定済みです。検証サイトを試すだけなら、この節のコマンドは実行しません。**

### 1. npm から入れる

```sh
# npm 公開後に、自分のアプリで実行する
npm install @tsuifuda/drizzle @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4
```

### 2. 保護する項目と保存先を決める

#### 暗号化する項目の設定

先にメールだけを保護します。移行中は旧メール列にも書き続けます。 このルールを自分のアプリの `src/db/protection.ts` に書きます。Lab の実ファイルは [`lab/existing/protection.ts`](protection.ts) です。

```ts
// src/db/protection.ts：まずメールだけ保護して、移行中は旧列にも書く
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection(
  { inquiries: { email: { type: "text", nullable: true } } },
  { mirrorLegacyPlaintext: ["inquiries"] },
);
```

#### DB のテーブル定義

旧カラムは残し、まず NULL を許可する暗号文用カラムを追加します。 ここは Drizzle の `schema.ts` で定義します。自分のアプリでは `src/db/schema.ts`、Lab では [`lab/existing/schema.ts`](schema.ts) です。

```ts
// src/db/schema.ts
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
});
```

Lab の [`worker.mjs`](worker.mjs) はこの2ファイルを読み込みます。Lab はリポジトリ内のソース、導入例は npm パッケージを使います。

#### DB に作るカラムとマイグレーション

`protectedColumns()` は最初の2列を作ります。Lab は解除検証用に3列目も追加します。

| カラム | 用途 | 最初の制約 |
| --- | --- | --- |
| `protected_record_id` | 暗号文を行にひもづける内部ID | NULL 可・値は一意 |
| `protected_details` | 保護項目の暗号文をまとめて保存する列 | NULL 可 |
| `tsuifuda_unprotect_receipt` | 平文への書き戻しを確認する記録（Lab では追加） | TEXT・NULL 可 |

暗号化していた項目を平文カラムに戻して管理するときは、管理者が書き戻した値を確認します。Lab では「復号・照合」の欄でこの操作ができ、確認結果の記録に `tsuifuda_unprotect_receipt` を使います。パスキーで一時表示するだけなら不要です。

自分のアプリに作る SQL の例（平文カラムに戻す運用も試す場合）。暗号化したまま保存・閲覧するだけなら `tsuifuda_unprotect_receipt` は省略できます。

```sql
ALTER TABLE inquiries ADD COLUMN protected_record_id TEXT;
ALTER TABLE inquiries ADD COLUMN protected_details TEXT;
ALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;
CREATE UNIQUE INDEX inquiries_protected_record_id_unique
  ON inquiries (protected_record_id);
```

Lab は [`lab/existing/migrations/0001_plain.sql`](migrations/0001_plain.sql) で既存の状態を作ります。最初の移行SQLは [`lab/stages.mjs`](../stages.mjs) から生成し、Lab では一意制約も切り替え時に適用します。自分の既存アプリでは既存の Drizzle マイグレーション履歴に追加し、平文列は照合・切り替えが終わるまで残します。

自分のアプリでは、リポジトリのルートで Wrangler のマイグレーションを作り、上の SQL を保存します。ファイルは `wrangler.jsonc` の `migrations_dir` に作られます。

```sh
# マイグレーションファイルを作成する（DB は D1 バインディング名）
npx --no-install wrangler d1 migrations create DB add-inquiry-protection

# SQL を保存したらローカル D1 に適用する
npx --no-install wrangler d1 migrations apply DB --local

# ローカルで確認してから Cloudflare の D1 に適用する
npx --no-install wrangler d1 migrations apply DB --remote
```

### 3. Relay を接続して、保存先をプラグインに切り替える

**Lab はアプリと同じ Worker に入れた検証用の簡易版です。** Lab を試すだけなら、別の Relay を立てたり、以下の接続設定を追加したりする必要はありません。

**本番では、別 Worker として構築済みの Relay に接続します。** 構築と初期設定は [Relay の Cloudflare 導入手順](https://github.com/tsuifuda/relay/blob/main/docs/deployment.md)へ。以下はアプリ側の接続例です。登録口はサーバー内に置き、ブラウザに公開しません。

```jsonc
// wrangler.jsonc に追加する設定
{
  "services": [
    {
      "binding": "THRESHOLD_REGISTRY",
      "service": "your-relay-worker",
      "entrypoint": "ThresholdRegistry"
    }
  ]
}
```

```ts
// src/worker.ts
// db は初期化済みの Drizzle インスタンス
import { createProtectedStore } from "@tsuifuda/drizzle";
import { inquiries } from "./db/schema.js";
import { protection } from "./db/protection.js";

const store = createProtectedStore({
  db, schema: { inquiries }, protection,
  registry: env.THRESHOLD_REGISTRY,
});

// 新規登録
await store.save(inquiries, { subject, email, name });

// 既存行の編集
await store.update(inquiries, id, { email });
```

### 4. ブラウザで保護項目を開く

アプリが閲覧を許可した行だけを返し、SDK のパスキー確認後にブラウザで復号します。詳しくは[保護項目を表示する](../../README.ja.md#保護項目を表示する)。

既存データは、旧列を消す前に[変換・照合・切り替え](../../MIGRATION.ja.md)まで進めます。

## ここからは Lab の操作

### 1. 準備

リポジトリのルートから実行します。貼り付けるときは、`#` の付いていない行だけを使います。

```sh
# リポジトリの依存関係を入れる
npm ci

# Lab の依存関係を入れる
npm ci --prefix lab

# 検証ブランチを作る（作成済みなら -c を外す）
git switch -c test/drizzle-lab-check-01

# 検証フォルダに移動する
cd lab/existing

# 雛形から作業用の Wrangler 設定を作る（作成済みならそのまま使う）
test -e wrangler.jsonc || cp wrangler.jsonc.example wrangler.jsonc
```

作業用の `wrangler.jsonc` は Git の対象外です。初回デプロイで Wrangler が専用 D1 を作成し、その ID をこのファイルに追記します。

Cloudflare 未ログインの場合だけ： `npm --prefix .. exec --no -- wrangler login`

### 2. Cloudflare に反映

```sh
# アクセスキーを用意する（Lab 専用。表示された値を控える）
npm run --silent access:key

# Worker をデプロイする（初回は専用 D1 も作成）
npm run deploy

# D1 に SQL を適用する
npm run db:migrate:remote
```

SQL 適用後、デプロイ時に表示された URL を開き、アクセスキーを入力します。

<details>
<summary>実行される Wrangler コマンド</summary>

`deploy` は `wrangler deploy --secrets-file .local/remote-secrets.json`、SQL の適用は `wrangler d1 migrations apply LAB_DB --remote` を実行します。URL や UUID の手入力は不要です。

</details>

### 3. 動作確認

平文の問い合わせ16件が見え、追加・編集できることを確認します。続けて画面の「いまの手順」を上から進めます。

1. **メールを保護**：プレビュー → 途中で追加・編集 → 全件照合 → 平文カラムを外す。
2. **氏名も保護**：全件照合し、メールの暗号文が変わらないことを確認。
3. **メールだけ解除**：平文保存 → Safari で一時停止・再開 → 全件照合 → 平文に切り替え。氏名の暗号文は残す。
4. **氏名も解除**：全件照合して暗号文の保存先を外す。認証なしで操作でき、NULL・空文字・編集内容が残ることを確認。

段階を進めるときは、画面の案内で生成した SQL と `stage.json` をレビューし、1コミットにまとめます。

```sh
# D1 に SQL を適用する
npm run db:migrate:remote

# Worker をデプロイする
npm run deploy
```

**デプロイ後は同じ URL をブラウザで再読み込みし、次の段階の見出しを確認します。**

SQL 生成は Lab 専用。導入先では自分の Drizzle スキーマを変更します。GitHub への push は不要。失敗したら次の段階に進まず、原因を解消してその操作から再開します。SQL と Worker の段階がずれている間は 409 になります。

<details>
<summary>任意：不一致の修復を試す</summary>

メールを平文に保存した後、専用 D1 の平文メール1件だけを別の架空値に変更します。照合で不一致を表示 → 修復 → 再照合で一致、の順に確認します。

</details>

### 4. 任意：暗号化を解除する

一時的に画面で開く操作とは別です。暗号文をパスキーで復号し、平文カラムに戻して、以後はパスキーなしで扱えるようにします。まずメールだけを戻し、氏名は保護したままにします。

**開始地点：** メールと氏名をパスキーで開ける状態（`both-protected`）。検証用の Worker・D1 だけで試します。画面の「いまの手順」で各段階の条件を確認し、コマンドを上から実行します。新規アプリでは最初に「任意：暗号化を解除する」を開きます。

#### 段階の進め方

最初はメールの平文カラムを用意します。以降も画面に表示された段階名とコミット文を使い、同じ順番で進めます。

```sh
# email カラムを追加する SQL を生成し、stage.json を更新する（DB は未変更）
npm run advance -- restore-email

# 生成した SQL と設定を確認してから、同じ段階の変更をコミットする
git add -- stage.json migrations/ && git commit -m "Lab: advance to restore-email"

# 専用 D1 に SQL を適用する
npm run db:migrate:remote

# 同じ Worker を次の段階に切り替える
npm run deploy
```

**最後にブラウザで同じ URL を再読み込みし、次の段階の見出しを確認します。** デプロイが成功しても、開いているページは自動では切り替わりません。

`advance` は Lab 専用で、復号・SQL の適用・デプロイは行いません。`--confirmed` が付く段階では、画面のチェック項目と生成した SQL を確認してから適用します。ローカルでは `npm run db:migrate` を使い、デプロイせずに同じポートで `npm run dev` を起動し直します。

#### メールだけ解除し、続けて氏名も解除する

1. **メールの平文保存先を用意（`restore-email`）。** `draft-restore` は保存先と対象行を確認するだけです。検証用パスキーを登録したブラウザで画面の「復号・照合」→「復号した値を保存」からメールだけを選び、「認証して平文で保存」を押します。「DB表示を更新」して「保存データ」の「メール｜DB状態」で、値がある行に平文と暗号文が両方表示されることを確認します（NULL と空文字は元の値どおり）。氏名の暗号文も残ります。この段階でアプリはまだ暗号文側を読みます。「復号して照合」で全件一致を確認します。照合は読み取りだけです。
2. **メールの表示を切り替える（`read-email`）。** パスキーなしでメールが読め、氏名は保護されたままか確認します。メールを編集すると移行中は平文・暗号文の両方に書かれます。もう一度、全件照合します。
3. **メールの暗号文だけを削除（`email-plain`）。** メールの新規更新が平文だけに書かれることを確認します。画面に出る `cleanup` で対象を読み取り確認し、`cleanup --apply --confirmed` でメールの暗号文だけを削除します。もう一度 `cleanup` を実行して `eligible` と `conflicts` が 0、氏名はパスキーで開けることを確認します。部分解除だけならここまでです。
4. **氏名を平文で保存（`restore-name`）。** `draft-restore` で保存先を確認し、今度は氏名だけを選んでパスキーで復号・保存します。全件照合します。
5. **氏名の表示を切り替える（`read-name`）。** メールと氏名がパスキーなしで読めること、編集できることを確認し、氏名の全件照合をもう一度行います。
6. **暗号文の保存先を外す（`all-plain`）。** 全件一致を確認した後、生成 SQL を確認して適用します。暗号文の保存先を外しても、問い合わせと編集結果が残り、パスキーなしで追加・編集・閲覧できることを確認します。メールの NULL と空文字も区別できることを確認します。

不一致や失敗があれば次に進まず、原因を確認して再照合・再実行します。SQL 適用済みで Worker の反映だけ失敗した場合は、段階を生成し直さずデプロイをやり直します。DB と Worker の段階がずれている間は 409 が返ります。

### 5. 片付け

検証が終わったら、`lab/existing` で上から1つずつ実行します。専用 D1 を削除すると、検証データは元に戻せません。

```sh
# 検証用 Worker（drizzle-lab-existing）を削除する
npm run cleanup:worker

# Worker の削除を確認してから、同名の専用 D1 を削除する
npm run cleanup:db
```

検証用パスキーも不要なら、パスワード管理アプリから削除します。

D1 の削除後に最初からやり直すときは、作業用の `wrangler.jsonc` を削除し、手順1で雛形をコピーし直します。 新しい D1 では、同じ URL・同じブラウザで検証用パスキーを登録し直せます。ブラウザのデータを消す必要はありません。

## 任意：ローカルだけで試す

手順2の代わりに実行します。

```sh
# ローカル用アクセスキーを用意する
npm run --silent access:key -- --local

# ローカル D1 に SQL を適用する
npm run db:migrate

# ローカル Worker を起動する
npm run dev
```
