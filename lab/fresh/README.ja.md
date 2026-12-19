# Drizzle Lab：新規アプリへの導入を試す

[English](README.md)

架空の通販ショップに問い合わせ窓口を新設する想定です。

- **試せること**：問い合わせを1件登録。件名はそのまま読めて、返信先メールと氏名はDBに暗号文で保存され、パスキーで読めることを確かめます。
- **学べること**：Drizzleで保護する項目を指定し、保存時の暗号化と画面での復号を分ける方法が分かります。

## 自分のアプリに導入する場合

ここでは、自分のアプリに導入する際の設定とコードを紹介します。Lab は設定済みなので、Lab を試すだけならこの節のコマンドは実行せず、「ここからは Lab の操作」に進んでください。

[先に Lab を試す](#ここからは-lab-の操作)

**自分のアプリに導入する際の詳しい説明：** [保護項目の設定](../../README.ja.md#暗号化する項目を一つの設定にまとめる)・[保護項目の表示](../../README.ja.md#保護項目を表示する)。Lab を試すだけなら、リンク先の手順は不要です。

### 1. npm からインストールする

```sh
# 自分のアプリのディレクトリで実行する
npm install @tsuifuda/drizzle@0.1.0-beta.1 @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4
```

### 2. 保護する項目と保存先を決める

#### 暗号化する項目の設定

件名は平文のまま、メールと氏名を保護します。返信先メールアドレスが未入力の問い合わせは `email: null` で保存できます。氏名には `null` を指定できません。 このルールを自分のアプリの `src/db/protection.ts` に書きます。Lab の実ファイルは [`lab/fresh/protection.ts`](protection.ts) です。

```ts
// src/db/protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: {
    email: { type: "text", nullable: true },
    name: { type: "text", nullable: false },
  },
});
```

#### DB のテーブル定義

平文のメール・氏名カラムは作らず、暗号文の保存先を最初から NULL 不可にします。 ここは Drizzle の `schema.ts` で定義します。自分のアプリでは `src/db/schema.ts`、Lab では [`lab/fresh/schema.ts`](schema.ts) です。

```ts
// src/db/schema.ts
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { protectedColumns } from "@tsuifuda/drizzle";

export const inquiries = sqliteTable("inquiries", {
  id: integer().primaryKey(),
  subject: text().notNull(),
  ...protectedColumns({ nullable: false }),
  tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
});
```

Lab の [`worker.mjs`](worker.mjs) はこの2ファイルを読み込みます。Lab はリポジトリ内のソース、導入例は npm パッケージを使います。

#### DB に作るカラムとマイグレーション

`protectedColumns()` は最初の2列を作ります。Lab は解除検証用に3列目も追加します。

| カラム | 用途 | 最初の制約 |
| --- | --- | --- |
| `protected_record_id` | 暗号文を行にひもづける内部ID | NOT NULL・UNIQUE |
| `protected_details` | 保護項目の暗号文をまとめて保存する列 | NOT NULL |
| `tsuifuda_unprotect_receipt` | 平文への書き戻しを確認する記録（Lab では追加） | TEXT・NULL 可 |

暗号化していた項目を平文カラムに戻して管理するときは、管理者が書き戻した値を確認します。Lab では「復号・照合」の欄でこの操作ができ、確認結果の記録に `tsuifuda_unprotect_receipt` を使います。パスキーで一時表示するだけなら不要です。

自分のアプリに作る SQL の例（平文カラムに戻す運用も試す場合）。暗号化したまま保存・閲覧するだけなら `tsuifuda_unprotect_receipt` は省略できます。

```sql
CREATE TABLE inquiries (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  protected_record_id TEXT NOT NULL UNIQUE,
  protected_details TEXT NOT NULL,
  tsuifuda_unprotect_receipt TEXT
);
```

Lab が実行する SQL は [`lab/fresh/migrations/0001_fresh.sql`](migrations/0001_fresh.sql) です。メール・氏名の平文列は作りません。

自分のアプリでは、リポジトリのルートで Wrangler のマイグレーションを作り、上の SQL を保存します。ファイルは `wrangler.jsonc` の `migrations_dir` に作られます。

```sh
# マイグレーションファイルを作成する（DB は D1 バインディング名）
npx --no-install wrangler d1 migrations create DB create-protected-inquiries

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

## ここからは Lab の操作

### 1. 準備

初回と最初からやり直す場合の準備です。やり直す場合は [片付け](#5-片付け) で前回の検証用 Worker と D1 を削除してから、初期状態のベースブランチを起点にします。途中から再開する場合は、この節を飛ばします。

リポジトリのルートから実行します。

```sh
# リポジトリの依存関係を入れる
npm ci

# Lab の依存関係を入れる
npm ci --prefix lab

# 初期状態のベースブランチから新規導入用の検証ブランチを作る（同名が残っていれば別名にする）
git switch -c test/drizzle-lab-fresh

# 検証フォルダに移動する
cd lab/fresh

# 雛形をコピーし、前回のローカル設定があれば上書きする
cp wrangler.jsonc.example wrangler.jsonc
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

Lab は初期表示が英語です。画面上部の **日本語** を選ぶと、この手順と同じ日本語のボタン名になります。

自分のアプリでは上の手順で保護設定とスキーマを用意し、プラグイン経由の保存と認証後の表示を実装します。Lab は設定済みなので、ここではパスキーを登録し、空の DB で動作だけを確認します。手入力の代わりに「サンプルデータを入れる」で、メール入力済み・NULL・空文字を含む架空の問い合わせ6件を追加できます。初期の検証段階で1セットだけ追加できます。先に手入力した問い合わせは残ります。

1. メール・氏名の平文カラムがなく、暗号文を格納する `protected_details` カラムは NOT NULL。
2. 「配送予定を確認したい」などの架空の問い合わせを追加し、開き直して復号できる。
3. 返信先だけを訂正しても氏名の暗号文は変わらず、NULL と空文字を区別できる。

### 4. 任意：暗号化を解除する

一時的に画面で開く操作とは別です。暗号文をパスキーで復号し、平文カラムに戻して、以後はパスキーなしで扱えるようにします。まずメールだけを戻し、氏名は保護したままにします。

**開始地点：** メールと氏名をパスキーで開ける状態（`both-protected`）。検証用の Worker・D1 だけで試します。画面の「いまの手順」で各段階の条件を確認し、コマンドを上から実行します。新規アプリでは最初に「任意：暗号化を解除する」を開きます。

#### 自分のアプリで何を変えるか

Lab のコマンドはこの検証用 Worker・D1 専用です。自分のアプリでは Drizzle のスキーマ・保護設定・読み書きのコードを必要な段階で変更し、自分のマイグレーションとデプロイ手順を使います。`advance`、`stage.json`、`lab_state`・`lab_guard` は不要です。

ここで使う `src/db/schema.ts`（テーブル定義）、`src/db/protection.ts`（保護設定）、`src/worker.ts`（問い合わせ API）、`src/admin/unprotect.html` と `src/admin/unprotect.ts`（管理画面）は**導入先での配置例**です。既存のアプリでは同じ役割のファイルを編集します。SQL ファイルは `wrangler.jsonc` の D1 バインディングの `migrations_dir`（以下では `migrations/`）に置きます。

#### 手順1の記述例：メールを平文に戻す準備と実行

1. **`src/db/schema.ts`**：`sqliteTable("inquiries", { ... })` の中に次の項目を足します。`tsuifudaUnprotectReceipt` は復号した値を保存できたかを記録する列です。すでに定義されていれば再追加しません。`protectedColumns({ nullable: false })` は残します。

   ```ts
   email: text(),
   tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
   ```

2. **`migrations/`**：上の型定義を変えただけでは D1 に列はできません。アプリのルートで下のコマンドを実行し、作られた SQL ファイルに次の SQL を書きます。`DB` はアプリの D1 バインディング名に置き換えます。

   ```sh
   # D1 のマイグレーションファイルを作成
   npx --no-install wrangler d1 migrations create DB restore-inquiry-email
   ```

   ```sql
   ALTER TABLE inquiries ADD COLUMN email TEXT;
   -- DB にこの列がまだない場合だけ追加
   ALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;
   ```

   ```sh
   # ローカル D1 に適用し スキーマと登録・編集を確認
   npx --no-install wrangler d1 migrations apply DB --local
   ```

   本番はレビュー済みのマイグレーションをアプリのデプロイ手順で先に適用し、次の設定を使うアプリを反映します。

3. **`src/db/protection.ts`**：既存の `defineProtection` の第1引数にあるメールと氏名はそのまま。第2引数に以下を追加します。`src/worker.ts` やバッチ処理は同じ設定を使う `createProtectedStore` で保存します。この段階では既存の表示コードは変えません。

   ```ts
   { mirrorRestoredFields: { inquiries: ["email"] } }
   ```

4. **`src/worker.ts` と管理画面**：アプリの管理者用ルーターに `/admin/tsuifuda-unprotect` を追加し、`createUnprotectionHandler` を接続して、`table: "inquiries"` と `fields: ["email"]` を渡します。管理画面の HTML に `<tsuifuda-unprotect>` を置き、その画面の TypeScript で `registerUnprotectWidget()` と `.configure({ endpoint, prepareUnlock })` を設定します。[ルート・管理者認可・ウィジェットのコード例](../../MIGRATION.ja.md#暗号化を一括解除する)を参照してください。通常の問い合わせ画面には置きません。
5. **ブラウザの管理画面**：「復号した値を保存」からパスキーで認証し、メールを `inquiries.email` に戻します。次に「復号して照合」を実行し、未確認・不一致がないことを確かめます。照合は DB を変更しません。

#### 各段階のファイルと変更内容

| 段階 | 自分のアプリでやること | Lab が用意するもの |
| --- | --- | --- |
| 1. メールを戻す | 上の手順1を参照。 | `advance -- restore-email` はカラム追加と段階管理の SQL を生成。復号も保存もしない。 |
| 2. メールの読み取りを変更 | `src/worker.ts` の詳細レスポンスとブラウザの詳細画面を変更し、復号結果のメールではなく `inquiries.email` を表示。`src/db/protection.ts` は変えず、編集後に再照合。 | `advance -- read-email --confirmed` は表示モードに使う段階設定と検査用 SQL を生成。カラムは作らない。 |
| 3. メールの書き込みを変更 | `src/db/protection.ts` の `defineProtection` から `email` の定義とメールの二重書きを外す。`src/db/schema.ts` の平文 `email` と暗号文列は残す。旧処理の停止後に `src/jobs/cleanup-inquiry-email.ts`（例）で `createUnprotectionCleanup` を実行。`runBatch({ cursor })` で対象を確認し、承認後に `runBatch({ cursor, apply: true, confirmedCutover: true })`。どちらも `cursor: null` から始め、返されたカーソルで最後まで。 | `advance -- email-plain --confirmed` は段階設定と検査用 SQL を生成するだけ。削除は別の `job -- … cleanup --apply --confirmed`。 |
| 4. 氏名を戻す | `src/db/schema.ts` の `inquiries` に `name: text()` を追加し、`migrations/` に `ALTER TABLE inquiries ADD COLUMN name TEXT;`。`src/db/protection.ts` の `defineProtection` には氏名を残し、`mirrorRestoredFields: { inquiries: ["name"] }` に変更。管理者用ルートで `fields: ["name"]` と新しい `campaign` を設定し、氏名だけ保存・照合。 | `advance -- restore-name --confirmed` はカラム追加と段階管理の SQL を生成。値は入れない。 |
| 5. 氏名の読み取りを変更 | `src/worker.ts` の詳細レスポンスとブラウザの詳細画面を変更し、復号結果の氏名ではなく `inquiries.name` を表示。`src/db/protection.ts` の二重書きは維持し、編集後に再照合。 | `advance -- read-name --confirmed` は段階設定と検査用 SQL を生成。暗号文は残す。 |
| 6. 暗号文の保存先を外す | 全件一致と旧処理の停止後、`src/worker.ts` の登録・更新を通常の Drizzle に切り替え、解除ルートを閉じる。`src/db/schema.ts` の `name` は `text().notNull()` に戻す。依存を確認し、`protectedColumns(...)`・`tsuifudaUnprotectReceipt` の定義と `src/db/protection.ts` の `inquiries` 設定を外す。列を廃止する SQL を `migrations/` に作りレビューする。 | `advance -- all-plain --confirmed` は Lab のテーブルを組み直す SQL を生成。自分のアプリにはそのまま適用しない。 |

3 の設定差分（手順 2 の確認後に適用）：

```diff
 const protection = defineProtection({
   inquiries: {
-    email: { type: "text", nullable: true },
     name: { type: "text", nullable: false },
   },
-}, { mirrorRestoredFields: { inquiries: ["email"] } });
+});
```

平文だけに書き始めると、古い暗号文は最新ではなくなります。設定やデプロイを戻すだけでは元に戻りません。[ウィジェットの組み込み、照合、部分解除の実装手順](../../MIGRATION.ja.md#暗号化を一括解除する)を参照してください。

#### Lab で段階を進める

自分のアプリなら、`src/db/schema.ts` にメールの平文列を定義し、列を追加する SQL を作り、`src/db/protection.ts` に二重書きを設定します。Lab では最初の `advance` が、その SQL と、用意済みの二重書きを選ぶ設定を生成します。この時点では DB を変更しません。下の「適用」と「デプロイ」を行った後、復号・保存は画面で別に実行します。以降も画面で、コマンドごとの対応を確認できます。

```sh
# email カラムを追加する SQL を生成し、stage.json を更新する（DB は未変更）
npm run advance -- restore-email

# 生成した SQL と設定をレビューし、SQL を専用 D1 に適用する
npm run db:migrate:remote

# 同じ Worker を次の段階に切り替える
npm run deploy
```

**最後にブラウザで同じ URL を再読み込みし、次の段階の見出しを確認します。** デプロイが成功しても、開いているページは自動では切り替わりません。

`advance` は Lab 専用で、復号・SQL の適用・デプロイは行いません。`--confirmed` が付く段階では、画面のチェック項目と生成した SQL を確認してから適用します。ローカルでは `npm run db:migrate` を使い、デプロイせずに同じポートで `npm run dev` を起動し直します。

**実アプリの DB を変更しない段階：** `add-name`（氏名の保護・二重書きの設定）、`read-email` と `read-name`（読み取り先の変更）、`email-plain`（メールの二重書き停止）。この切り替えで実アプリに適用する SQL はありません。Lab で `npm run db:migrate:remote` が必要なのは、検査して検証 D1 の進行状態を更新するためです。問い合わせの値やカラムには触れません。氏名の既存データを暗号化する処理と、メールの古い暗号文を削除する処理は、それぞれ別に実行します。

検証の記録を残したい場合だけ、生成した SQL と `stage.json` をコミットします。

#### メールだけ解除し、続けて氏名も解除する

1. **メールの平文保存先を用意（`restore-email`）。** `draft-restore` は対象項目、平文の保存先、不足していれば追加 SQL を表示するだけです。検証用パスキーを登録したブラウザで画面の「復号・照合」→「復号した値を保存」からメールだけを選び、「認証して平文で保存」を押します。「DB表示を更新」して「保存データ」の「メール｜DB状態」で、値がある行に平文と暗号文が両方表示されることを確認します（NULL と空文字は元の値どおり）。氏名の暗号文も残ります。この段階でアプリはまだ暗号文側を読みます。「復号して照合」で全件一致を確認します。照合は読み取りだけです。
2. **メールの表示を切り替える（`read-email`）。** パスキーなしでメールが読め、氏名は保護されたままか確認します。メールを編集すると移行中は平文・暗号文の両方に書かれます。もう一度、全件照合します。
3. **メールの暗号文だけを削除（`email-plain`）。** メールの新規更新が平文だけに書かれることを確認します。画面に出る `cleanup` で対象を読み取り確認し、`cleanup --apply --confirmed` でメールの暗号文だけを削除します。もう一度 `cleanup` を実行して `eligible` と `conflicts` が 0、氏名はパスキーで開けることを確認します。部分解除だけならここまでです。
4. **氏名を平文で保存（`restore-name`）。** `draft-restore` で保存先を確認し、今度は氏名だけを選んでパスキーで復号・保存します。全件照合します。
5. **氏名の表示を切り替える（`read-name`）。** メールと氏名がパスキーなしで読めること、編集できることを確認し、氏名の全件照合をもう一度行います。
6. **暗号文の保存先を外す（`all-plain`）。** 全件一致を確認した後、生成 SQL を確認して適用します。暗号文の保存先を外しても、問い合わせと編集結果が残り、パスキーなしで追加・編集・閲覧できることを確認します。メールの NULL と空文字も区別できることを確認します。

不一致や失敗があれば次に進まず、原因を確認して再照合・再実行します。SQL 適用済みで Worker の反映だけ失敗した場合は、段階を生成し直さずデプロイをやり直します。DB と Worker の段階がずれている間は 409 が返ります。

### 5. 片付け

検証が終わったら、`lab/fresh` で上から1つずつ実行します。専用 D1 を削除すると、検証データは元に戻せません。

```sh
# 検証用 Worker（drizzle-lab-fresh）を削除する
npm run cleanup:worker

# Worker の削除を確認してから、同名の専用 D1 を削除する
npm run cleanup:db
```

検証用パスキーも不要なら、パスワード管理アプリから削除します。

最初からやり直す場合は、Worker と D1 を削除したあと [手順1の準備](#1-準備) に戻ります。新しい D1 では、同じ URL・同じブラウザで検証用パスキーを登録し直せます。ブラウザのデータを消す必要はありません。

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
