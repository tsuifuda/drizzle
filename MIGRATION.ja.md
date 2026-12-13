# 既存データの暗号化移行

[English](MIGRATION.md)

既存のテーブルとRelayの非公開の登録先にアクセスできる、信頼された書き込み処理から実行します。

1. `protectedColumns({ nullable: true })` で暗号文と復号時に使うIDの列を追加します。更新のたびに増える整数の版番号も用意します。先に新規・更新分を暗号化保存へ切り替えます。アプリで使う元の行IDは変更しません。
2. 既存分は1バッチずつ移し、毎回返されるカーソルを保存します。`blocked` の場合は原因を解消し、返された位置から再開します。未処理の行を飛ばさないでください。保存時は読み込んだ時点の版番号と比較し、復号用IDと暗号文を同時に保存します。
3. 暗号文または復号用IDがない行を数え、保存した復号用IDで既存データを開けることを確認します。その後に読み出しを切り替え、元の平文列を削除する工程を計画してください。このヘルパーは平文を削除しません。過去のバックアップやエクスポートの保管期間も別途確認します。

## 切り替えまで旧カラムも使い続ける

旧カラムは変更せず、最初はNULL可の暗号化列を足します。保護設定で、移行を試すテーブルだけを指定します。旧カラムのプロパティ名は、保護設定の項目名と揃えてください。

```ts
const protection = defineProtection(
  { inquiries: ["name", "contact"] },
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
