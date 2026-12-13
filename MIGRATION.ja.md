# 既存データの暗号化移行

[English](MIGRATION.md)

## 既存アプリへの導入順

1. 導入先の平文テストデータを使い、ローカルSQLite／D1で本番予定のマイグレーションを通します。本番データや鍵を持ち出しません。
2. 暗号文・復号用IDの保存先2列をNULL可で追加します。旧列は残し、本番作業前に復元できるバックアップを取ります。
3. 保護項目への書き込みを一時的な二重保存に切り替えます。切り替わらないバッチなどは止め、実行中の処理も終わらせます。プレビューと一括変換を実行し、既存行を開いて編集後も読めることを確認します。
4. 生成した仕上げをローカルで試し、同じ生成物を本番の切り替え専用ジョブで確認・適用します。通常デプロイには混ぜません。
5. 旧列は、閲覧・編集、依存関係、復元方法を開発者が確認してから別のデプロイで整理します。削除後にアプリだけ旧版へ戻しても平文は戻りません。

ローカルと本番には同じ移行処理を使い、DBと保管庫の接続を分けます。練習のために開発者のPCへ本番権限を配りません。

## 切り替えまで旧カラムも使い続ける

旧カラムは変更せず、最初はNULL可の暗号化列を足します。保護設定で、移行を試すテーブルだけを指定します。旧カラムのプロパティ名は、保護設定の項目名と揃えてください。

```ts
const protection = defineProtection(
  { inquiries: {
    name: { type: "text", nullable: false },
    contact: { type: "text", nullable: true },
  } },
  { mirrorLegacyPlaintext: ["inquiries"] },
);
// 既存のDrizzleスキーマでは、nameとcontactを残して次を足す。
const encryptionColumns = protectedColumns({ nullable: true });

await store.save(inquiries, { id, name, contact, status: "new" });
await store.update(inquiries, id, { contact: nextContact });
```

保存・更新は、旧カラムと暗号化用カラムに同じDB操作で書き込みます。既存画面は試験中も旧カラムを読み続けられます。バッチやインポートも含め、**保護対象への書き込みはすべてプラグイン経由に統一**します。生のSQLや通常のDrizzle更新を勝手に置き換えることはありません。複合主キーで更新する場合は `{ tenantId, number }` のように全項目を指定します。保護対象が別の処理で先に更新されたら上書きしません。移行中で暗号文がまだない行は、最初の部分更新時に旧カラムから値を補います。暗号文がある行なら、指定した項目だけを暗号化します。

移行中は平文が残るため、DBのコピーから保護できる段階ではありません。過去分の移行と復号を確認してから同時保存をオフにして、暗号化列が必須のスキーマへ切り替えます。旧カラムを消すのは別の確認済み工程です。平文の同時保存は暗黙には有効になりません。

## 暗号化・解除の対象をドライ実行で確認

導入先のアプリの `package.json` にスクリプトを追加します。

```json
{
  "scripts": {
    "protection:preview": "tsuifuda-drizzle migration preview --dry-run --config ./tsuifuda-migration.mjs"
  }
}
```

```sh
npm run protection:preview
npm run protection:preview -- --json
```

```js
// tsuifuda-migration.mjs
import previous from "./protection-applied.mjs";
import desired from "./protection.mjs";
import { countMigrationRows } from "./read-only-migration-counts.mjs";

export default { previous, desired, countRows: countMigrationRows };
```

`previous` は最後に適用した設定です。すべて未暗号化の状態から始める場合は、明示的に空のオブジェクトを使います。`desired` は次に使いたい設定です。対象のテーブル、追加・解除する項目、処理する件数の見込みが出ます。プレビューは書き込み・暗号化・復号を行いません。実際に変換するには下記の別コマンドに `--apply` を指定します。

`countRows(change)` には、行の中身を読まずにDBで件数だけを数える関数を渡します。`plainRows` は処理対象の平文行、`encryptedRows` は前の設定で暗号化され、処理対象になっている行です。重複させません。新規の暗号化だけなら暗号化済み行は0、保護を全解除するなら平文行は0を返します。同じテーブルに旧形式と新形式の暗号文が混在する場合は、形式の番号や移行済みの印を使って旧形式だけを数えます。不明な件数を0に置き換えないでください。設定ファイルは実行されるので、信頼できるファイルと読み取り専用のDB接続を使います。

暗号化済みの行に項目を足すだけなら、復号を許可された端末は不要です。新項目の値を用意して `store.update` に渡すと、既存の暗号文はそのままで新項目だけを保存できます。保護を解除して平文を取り出すには、復号を許可された端末が必要です。ドライ実行では、その必要性を表示するだけで平文を出しません。既存の平文を暗号化する実際の処理は、下のAPIを使います。

## 既存カラムから型付き設定を作る

一時設定から `{ schema, fields: { inquiries: ["name", "contact"] } }` をエクスポートし、`tsuifuda-drizzle migration draft-protection --config ./tsuifuda-protection-source.mjs` を実行します。配列を使うのはこの一度きりの入力だけです。型付き設定案を出力するだけで、DBも設定ファイルも変更しません。Drizzleから引き継ぐ既定値は、対応する型の固定値だけです。旧列がすでにない場合は、元の型とNULL可否を明示し、データから推測しません。

プレビューでも変換の実行直前でも、設定・元のDrizzleカラム・実DBが合うか確認します。名前、型、NULL可否が違う場合は止め、改名や型変換を自動では行いません。既存の暗号文の形式は変わりません。

## コマンドで既存の平文を暗号化する

まず本番に適用予定のスキーマをローカルの検証DBに当てて試し、復元できるバックアップを取ってください。導入先アプリと同じDrizzleのスキーマと保護設定を使います。対象テーブルには主キー（単一または複合）、旧カラム、最初はNULLを許す暗号化用の列が必要です。設定ファイルは信頼できるものだけ使い、暗号文の登録先は公開しません。

```js
// tsuifuda-migration.mjs
import { db, schema, registry } from "./migration-runtime.mjs";
import { protection } from "./protection.mjs";
export default { db, schema, registry, protection };
```

```sh
npx --no-install tsuifuda-drizzle migration preview --config ./tsuifuda-migration.mjs
npx --no-install tsuifuda-drizzle migration encrypt --apply --config ./tsuifuda-migration.mjs
```

両コマンドの標準対象は保護設定に書かれた全テーブルです。DBにある全テーブルを勝手に処理するわけではありません。1テーブルに絞るときだけ `--table inquiries` を指定します。プレビューは接続先DBを読み取り、件数だけ表示します。可能なら読み取り専用の接続を使います。保存先が片方だけ埋まった行、未対応の型や値、主キーがないか定義が実DBと異なる場合は止まります。文字列・安全に扱える整数・真偽値は元の型に戻ります。NULL可の列のNULLは暗号化せずそのまま、空文字は暗号化します。整数・真偽値を変換する際、プレビューには項目名と件数だけ出ます。変換コマンドは書き込み前に対象の全テーブルを確認し、問題がなければ小分けに処理します。中断したら同じコマンドで再開でき、変換済みの行は触りません。平文と列は削除しません。移行中は旧方式の書き込みを止めるか、すべてプラグイン経由にして、暗号文が古くならないようにします。元の平文を削除する前に、許可された端末で復号を確認してください。

D1では、必要な接続がすでにある信頼済みの移行環境から `createPlaintextMigration({ db, schema, registry, protection, table }).runBatch()` を呼べます。1バッチずつ処理し、`more`・`done`・`blocked` を返します。公開APIにしたり、CLIのためにローカル端末から本番DBへの接続を開けたりしないでください。

## 暗号文の保存結果を確認する

旧方式だけで書き込む処理を止めてから、切り替え対象のDBに対して `tsuifuda-drizzle migration verify --config ./tsuifuda-migration.mjs` を実行します。保護設定の全テーブルを小分けに読み、未変換・不完全・形式不正があれば失敗します。DBへの書き込みや復号支援サービスへの問い合わせは行いません。制約を適用した後は `--require-not-null` を追加すると、保存先の2列がともにNULL不可か確認できます。

出力は件数だけで、行の値や主キーは含みません。旧形式でまとめて暗号化した行は形式のみ確認し、暗号文の中の項目名は調べません。復号や平文との比較は別の確認です。ローカルで成功しても本番の結果にはなりません。このコマンドはマイグレーションの生成や適用を行いません。

## 自動生成した切り替えを確認して適用する

生成側に `drizzle-kit@0.31.11` を入れます。移行設定には、旧列を含む現在のDrizzleスキーマと、その定義を当てたローカルDBを指定します。

```sh
tsuifuda-drizzle migration draft-cutover --config ./tsuifuda-migration.mjs
tsuifuda-drizzle migration cutover --apply --config ./tsuifuda-migration.mjs \
  --draft PATH_TO_DRAFT_JSON --reviewed-sha256 APPROVED_SHA256 --target EXPECTED_DATABASE_ID
```

`.tsuifuda-drafts/` の `migration.sql.review` をレビューし、承認した `draft.json` と表示されたハッシュを保存します。**自動デプロイが拾うマイグレーションの置き場には入れないでください。** まず同じ生成物をローカルで試します。変えるのは新しい保存先2列のNULL不可制約だけで、旧列と二重保存設定はそのままです。外部キー・トリガー・ビューの影響や実DBとの定義差を安全に解決できない場合、生成は停止します。チェックを迂回せず、別途レビューするマイグレーションを用意してください。

設定には `identifyTarget()` と `applyCutover({ statements, target, reviewedSha256 })` を用意します。実際に接続するDBの識別子を返し、CLI引数をそのまま返してはいけません。Drizzleが読むDBと、適用処理が書くDBは同じものにします。対象、承認済み生成物、保護設定、実DB、変換状況を適用前に確認し、適用後に実DBをもう一度確認します。SQLは個別に送らず一つのトランザクションで適用します。非公開のD1移行ジョブなら同じ `runCutoverJob` APIを使い、適用処理で `binding.batch(statements.map(statement => binding.prepare(statement)))` を使えます。処理が制限に収まらない場合は十分な実行枠のある環境を使い、SQLを分割して無理に適用しません。[D1のSQLトランザクション](https://developers.cloudflare.com/d1/sql-api/sql-statements/)

| 止まった場所 | 開発者がすること |
| --- | --- |
| 接続先・承認済みファイル・保護設定が違う／適用前にスキーマ差分を検出 | この実行では適用していません。接続・設定・生成物を突き合わせます。以前の適用が不明なら履歴と実DBを調べ、古い確認結果を使わずやり直します。 |
| 適用前に未変換・不完全・形式不正を検出 | 旧列を残し、原因を直して一括変換を再開します。旧方式だけの書き込みは再開しません。 |
| 適用中に応答がなく結果が `unknown` | 適用済みか断定できないので、実DBと履歴を先に確認します。全て入っていれば同じジョブで確認だけ行い、一部だけ入っていれば復旧を先に行います。 |
| 適用後の確認に失敗 | 同じ接続先と設定で `verify --require-not-null` を実行します。いきなり適用し直さず、旧列は残します。アプリを戻すなら二重保存ができる版までにします。 |

結果に出すのは対象DB、段階、適用状態です。行の値はログに出しません。

## ローカル全件照合と旧列の整理

導入先の既存テストデータから移行前の行を取り、移行後の行と合わせて、テーブルごとに `@tsuifuda/drizzle/browser` の `compareMigrationRows` に渡します。`keyOf` は複合主キーなら全項目、`open: row => reader.open(session, row)` はテスト用パスキーで認証済みのセッションを使います。`result.ok` が偽ならテスト失敗です。主キーで行を突き合わせ、NULLと空文字を含めて型と値を比較します。過不足・重複・復号失敗も数え、値や主キーは結果に出しません。本番の実行条件にはしません。

切り替え後、**旧列も定義に残したNULL不可版のスキーマ**で `migration draft-cleanup --config ./tsuifuda-migration.mjs` を実行すると、削除用の別案を生成します。適用はしません。旧列に必須制約があると暗号文だけの保存を始められない場合があるので、先に制約を緩めるか、確認済みの削除を適用します。開発者が旧列への依存、復号・編集、復元方法を確認し、切り替えとは別に適用します。

## SQLite・Cloudflare D1での組み込み例

`inquiries.id` は変更しないASCIIテキストのキーで、SQLiteの既定のBINARY照合順序を使う前提です。`registry` には書き込みサーバー専用の接続を渡し、テーブルには `protectedColumns({ nullable: true })` を使います。カーソルはジョブごとに保存し、トランザクションとデプロイは導入先のアプリで管理します。

```js
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { migrateProtectedFieldsBatch } from "@tsuifuda/drizzle/migration";
import { createProtectedPayloadWriter } from "@tsuifuda/drizzle";

const seal = createProtectedPayloadWriter({ registry, fields: ["name", "contact"] });

const result = await migrateProtectedFieldsBatch({
  cursor: lastCheckpoint,
  limit: 25,
  writer: seal,
  async read({ after, limit }) {
    const rows = await db.select({
      id: inquiries.id, revision: inquiries.revision,
      name: inquiries.legacyName, contact: inquiries.legacyContact,
    }).from(inquiries)
      .where(and(isNull(inquiries.protectedDetails), after === null ? undefined : gt(inquiries.id, after)))
      .orderBy(asc(inquiries.id)).limit(limit);
    return rows.map(({ id, revision, name, contact }) => ({ id, revision, values: { name, contact } }));
  },
  async save({ id, revision, recordId, envelope }) {
    const [saved] = await db.update(inquiries).set({
      protectedDetails: envelope, protectedRecordId: recordId,
    }).where(and(eq(inquiries.id, id), eq(inquiries.revision, revision), isNull(inquiries.protectedDetails)))
      .returning({ id: inquiries.id });
    if (saved) return "saved";

    const [current] = await db.select({
      details: inquiries.protectedDetails, encryptedRecordId: inquiries.protectedRecordId,
    }).from(inquiries).where(eq(inquiries.id, id)).limit(1);
    return current?.details && current.encryptedRecordId ? "already-migrated" : "changed";
  },
});
```

`result.cursor` を再開位置として保存します。空のバッチ、または上限件数より少ないバッチは、その一巡が `done` になったことだけを示します。テーブル全体の移行完了を意味しないので、元の列を削除する前に未移行行の数を確認してください。切り替え前に旧列から読む場合は、従来の閲覧制限を維持します。

Relayへの登録とアプリDBへの保存は別の処理です。保存に失敗した場合や、読み込みと保存の間に行が編集された場合は、Relayに未使用の登録が残ることがあります。再試行では新しい復号用IDを使います。保存済みの行が使っていないと確認できない登録は消さないでください。

移行ジョブは公開APIに出さず、結果を記録するときは件数、止まった工程、再開位置を使います。平文はログに出しません。
