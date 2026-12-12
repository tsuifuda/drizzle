# Backfill existing rows / 既存データの移行

Run this from a trusted write process with access to the existing table and its private Relay registry.

1. Add nullable `details` (a `protectedFieldsColumn`) and `encryptedRecordId` columns. Use an integer revision that the app increments on every edit. Switch new and edited rows to encrypted writes before the backfill; their original app row IDs do not change.
2. Run one batch at a time. Persist the returned cursor for each run. On `blocked`, fix the reported problem and retry from that cursor. Do not advance past an unprocessed row. The save must compare the old revision and write the encrypted record ID and envelope together.
3. Count rows still missing an envelope or encrypted record ID, and verify you can open the migrated records with their stored encrypted record IDs. Only then cut over reads and plan removal of the plaintext columns. The helper never deletes plaintext. Historical backups and exports need a separate retention plan.

**日本語:** 暗号化列と復号に使うIDの列を、最初はNULL可で追加します。新規・更新分を先に暗号化保存へ切り替え、既存分は小分けに移行します。更新時に増える番号を比較するので、移行中に編集された内容は上書きしません。処理が止まったら、返されたカーソルから再開してください。未移行件数を数えて復号を確認したあとに読み出しを切り替え、旧平文の削除は別工程で行います。

## SQLite / D1 adapter example

This example assumes `inquiries.id` is an immutable ASCII text key with SQLite's default BINARY collation, and `seal` is a [protected-fields writer](README.md). Keep the cursor per job. Own transaction and deployment details in the integrating app.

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

Use `result.cursor` as the checkpoint. An empty or short batch reports `done` for that scan; it is not proof that the table is ready for cutover. Check the missing-row count before removing the old columns. Until then, any legacy reads still need the application's existing access controls.

Relay registration and the app's database update are separate operations. If the update fails or the row changes between read and save, an unused registry entry may remain. Retries get a new encrypted record ID. Do not manually remove a registration unless you have confirmed that no saved row uses it.

移行用のジョブは公開APIに出さず、結果は件数とカーソルだけを記録してください。アプリDBへの保存が失敗するとRelayに未使用の登録が残る場合があります。再試行では新しいIDを使い、未使用と確認できない登録は消さないでください。
