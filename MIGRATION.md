# Backfill existing rows

[日本語](MIGRATION.ja.md)

Run this from a trusted write process with access to the existing table and its private Relay registry.

1. Add nullable storage columns with `protectedColumns({ nullable: true })`. Use an integer revision that the app increments on every edit. Switch new and edited rows to encrypted writes before the backfill; their original app row IDs do not change.
2. Run one batch at a time. Persist the returned cursor for each run. On `blocked`, fix the reported problem and retry from that cursor. Do not advance past an unprocessed row. The save must compare the old revision and write the encrypted record ID and envelope together.
3. Count rows still missing an envelope or encrypted record ID, and verify you can open the migrated records with their stored encrypted record IDs. Only then cut over reads and plan removal of the plaintext columns. The helper never deletes plaintext. Historical backups and exports need a separate retention plan.

## Keep legacy writes working during transition

Add nullable encrypted storage columns without changing the old columns. Enable mirroring only for the named tables in the same protection config. The old column properties must match the configured property names.

```ts
const protection = defineProtection(
  { inquiries: ["name", "contact"] },
  { mirrorLegacyPlaintext: ["inquiries"] },
);
// In the existing Drizzle schema, keep name and contact and add:
const encryptionColumns = protectedColumns({ nullable: true });

await store.save(inquiries, { id, name, contact, status: "new" });
await store.update(inquiries, id, { contact: nextContact });
```

Each protected save or edit writes the old and encrypted values in a single database statement. Existing code that reads the old columns can keep reading them during the trial. Route **all writes to protected values** through the adapter, including imports and background jobs: raw SQL and ordinary Drizzle updates bypass mirroring. An edit matches the entire primary key, including composite keys, and refuses an intervening protected edit. Use a key object such as `{ tenantId, number }` for a composite key. For a row without ciphertext in transition mode, a partial edit fills the initial encrypted values from the old columns. For an already encrypted row, it writes only the supplied protected values.

This mode is not protection against a database copy: plaintext is still stored. After the backfill and verification, stop mirroring, switch the write schema to the non-null encrypted columns, and remove old plaintext columns in a separate, verified step. Do not silently turn mirroring on in a production table.

## Preview encryption or removal

Add the following npm script to the integrating app.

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

`previous` is the last applied protection configuration (use an explicit empty object for an entirely unprotected baseline). `desired` is the proposed configuration. The plan lists changed tables, added or removed protection, and the estimated affected row count. It does not write, encrypt, or decrypt data. The separate backfill command below requires an explicit `--apply`.

Provide a read-only `countRows(change)` that returns `{ plainRows, encryptedRows }` using database counts, not row contents. Count only affected rows, with no overlap: use the first number for rows still in plaintext and the second for rows with ciphertext in the previous layout. For an encryption-only table, return zero encrypted rows; for full removal, return zero plaintext rows. If a table mixes old and new ciphertext layouts, use a stored layout version or migration marker to count the old rows. Never substitute zero for an unknown count. Run with a read-only database connection when possible; the trusted config module itself is executable.

Adding a field to an already encrypted row does not need an authorized device. Use `store.update` to encrypt the added value from its source without opening other fields. An addition alone does not supply a value for old rows. Removing protection to recover plaintext still requires an authorized device. A plan marks that requirement but does not produce plaintext. To carry out a new plaintext backfill, use the API below.

## Backfill plaintext with the CLI

Test on a local database copy with the planned schema already applied. Take a restorable backup, then use the same Drizzle schema and protection config as your application. The table needs a declared primary key (single or composite), the old columns and nullable encrypted storage. Keep the write registry private. The config is trusted executable code.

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

By default, both commands cover every table listed in the protection config, not every table in the database. Add `--table inquiries` only to limit the scope. The preview reads only counts from the selected database. Use a read-only connection if available. It stops on inconsistent storage or unsupported types or values, or a missing or mismatched primary key. Text, safe integers and booleans round-trip as their original types. Nullable columns can preserve SQL NULL without encryption, while an empty string is encrypted. The preview lists typed values by field and count, not their contents. The second command verifies those checks again and checks all selected tables before writing, then processes them in batches; rerun the same command after interruption to continue. Neither command deletes columns or plaintext. During the migration, pause old writes or route them through the protected store so they cannot leave stale encrypted values. Before removing plaintext, verify the converted records with an authorized device.

For D1, run `createPlaintextMigration({ db, schema, registry, protection, table }).runBatch()` inside your trusted migration environment with its own bindings. It processes one batch and returns `more`, `done`, or `blocked`. Do not expose a public endpoint or add production access to a development machine just to run the CLI.

## SQLite / D1 adapter example

This example assumes `inquiries.id` is an immutable ASCII text key with SQLite's default BINARY collation, and `registry` is a private registry binding. The table uses `protectedColumns({ nullable: true })`. Keep the cursor per job. Own transaction and deployment details in the integrating app.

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

Use `result.cursor` as the checkpoint. An empty or short batch reports `done` for that scan; it is not proof that the table is ready for cutover. Check the missing-row count before removing the old columns. Until then, any legacy reads still need the application's existing access controls.

Relay registration and the app's database update are separate operations. If the update fails or the row changes between read and save, an unused registry entry may remain. Retries get a new encrypted record ID. Do not manually remove a registration unless you have confirmed that no saved row uses it.

Keep the migration job off public routes. Record counts, stage, and checkpoint without logging plaintext.
