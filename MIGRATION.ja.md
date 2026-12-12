# 既存データの暗号化移行

[English](MIGRATION.md)

既存のテーブルとRelayの非公開の登録先にアクセスできる、信頼された書き込み処理から実行します。

1. 暗号化列 `details`（`protectedFieldsColumn`）と、復号時に使うIDの列 `encryptedRecordId` を、最初はNULL可で追加します。更新のたびに増える整数の版番号も用意します。先に新規・更新分を暗号化保存へ切り替えます。アプリで使う元の行IDは変更しません。
2. 既存分は1バッチずつ移し、毎回返されるカーソルを保存します。`blocked` の場合は原因を解消し、返された位置から再開します。未処理の行を飛ばさないでください。保存時は読み込んだ時点の版番号と比較し、復号用IDと暗号文を同時に保存します。
3. 暗号文または復号用IDがない行を数え、保存した復号用IDで既存データを開けることを確認します。その後に読み出しを切り替え、元の平文列を削除する工程を計画してください。このヘルパーは平文を削除しません。過去のバックアップやエクスポートの保管期間も別途確認します。

## SQLite・Cloudflare D1での組み込み例

`inquiries.id` は変更しないASCIIテキストのキーで、SQLiteの既定のBINARY照合順序を使う前提です。`seal` は[保護項目を書き込む関数](README.ja.md)です。カーソルはジョブごとに保存し、トランザクションとデプロイは導入先のアプリで管理します。

```js
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { migrateProtectedFieldsBatch } from "@tsuifuda/drizzle/migration";

const result = await migrateProtectedFieldsBatch({
  cursor: lastCheckpoint,
  limit: 25,
  writer: seal,
  async read({ after, limit }) {
    const rows = await db.select({
      id: inquiries.id, revision: inquiries.revision,
      name: inquiries.legacyName, contact: inquiries.legacyContact,
    }).from(inquiries)
      .where(and(isNull(inquiries.details), after === null ? undefined : gt(inquiries.id, after)))
      .orderBy(asc(inquiries.id)).limit(limit);
    return rows.map(({ id, revision, name, contact }) => ({ id, revision, values: { name, contact } }));
  },
  async save({ id, revision, recordId, envelope }) {
    const [saved] = await db.update(inquiries).set({
      details: envelope, encryptedRecordId: recordId,
    }).where(and(eq(inquiries.id, id), eq(inquiries.revision, revision), isNull(inquiries.details)))
      .returning({ id: inquiries.id });
    if (saved) return "saved";

    const [current] = await db.select({
      details: inquiries.details, encryptedRecordId: inquiries.encryptedRecordId,
    }).from(inquiries).where(eq(inquiries.id, id)).limit(1);
    return current?.details && current.encryptedRecordId ? "already-migrated" : "changed";
  },
});
```

`result.cursor` を再開位置として保存します。空のバッチ、または上限件数より少ないバッチは、その一巡が `done` になったことだけを示します。テーブル全体の移行完了を意味しないので、元の列を削除する前に未移行行の数を確認してください。切り替え前に旧列から読む場合は、従来の閲覧制限を維持します。

Relayへの登録とアプリDBへの保存は別の処理です。保存に失敗した場合や、読み込みと保存の間に行が編集された場合は、Relayに未使用の登録が残ることがあります。再試行では新しい復号用IDを使います。保存済みの行が使っていないと確認できない登録は消さないでください。

移行ジョブは公開APIに出さず、結果を記録するときは件数、止まった工程、再開位置を使います。平文はログに出しません。
