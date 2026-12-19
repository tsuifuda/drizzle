# Backfill existing rows

[日本語](MIGRATION.ja.md)

## Rollout order

1. Apply the production-bound schema changes to a local SQLite/D1 database seeded with your app's existing plaintext fixtures. Use a test vault and test passkey, not production data or keys.
2. Add both nullable storage columns, keep the old columns, and take a restorable backup before production.
3. Switch protected writes to temporary mirroring or stop legacy-only writers and drain in-flight jobs. Preview and backfill, then use the app to confirm that migrated records open and can be edited.
4. Review and rehearse the exact generated cutover draft locally, then use the dedicated production job to confirm and apply it. Do not mix this stage with normal deployments.
5. Retire old columns in a separate deployment only after the app owner approves access, dependencies, and recovery. Deploying an old binary after removal will not restore its plaintext.

The same migration code runs locally and in production; only the trusted database and vault connections change. Do not grant developer laptops production access for the rehearsal.

## Keep legacy writes working during transition

Add nullable encrypted storage columns without changing the old columns. Enable mirroring only for the named tables in the same protection config. The old column properties must match the configured property names.

```ts
const protection = defineProtection(
  { inquiries: {
    name: { type: "text", nullable: false },
    contact: { type: "text", nullable: true },
  } },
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

## Draft a typed configuration from existing columns

Export `{ schema, fields: { inquiries: ["name", "contact"] } }` from a temporary config and run `tsuifuda-drizzle migration draft-protection --config ./tsuifuda-protection-source.mjs`. This is a one-time input list. The command prints a typed configuration for review and does not edit the database or configuration files. It copies only supported literal defaults from the Drizzle columns. If an old column has already been removed, declare its known type and nullability explicitly rather than guessing from data.

Before backfill, both preview and apply compare each field against the source Drizzle column and the actual database. If name, type, or nullability differs, migration stops; the CLI does not rename or coerce existing values. The encrypted record format is unchanged.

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

## Verify encrypted storage

Run `tsuifuda-drizzle migration verify --config ./tsuifuda-migration.mjs` against the database you actually plan to cut over, after the last legacy-only writer is stopped. It checks every configured table in batches without writing data or contacting Relay. Any missing, partial, or malformed storage makes the command fail. Use `--require-not-null` after applying the schema change to verify both storage columns.

The report contains counts, not record values or keys. Grouped legacy ciphertext is checked for structure only: its encrypted field names cannot be inspected. This is not a decryption or plaintext equality test. A successful local check does not attest to production data. This command does not generate or apply schema changes.

## Generate, review, and apply the cutover SQL

Install `drizzle-kit@0.31.11` where you generate the draft. Use the currently deployed Drizzle schema including the old columns and point the generator at the local database with that schema applied.

```sh
tsuifuda-drizzle migration draft-cutover --config ./tsuifuda-migration.mjs
tsuifuda-drizzle migration cutover --apply --config ./tsuifuda-migration.mjs \
  --draft PATH_TO_DRAFT_JSON --reviewed-sha256 APPROVED_SHA256 --target EXPECTED_DATABASE_ID
```

Generation writes only review artifacts in `.tsuifuda-drafts/`, not deployable migration files. Review `migration.sql.review`, and save the approved `draft.json` and printed hash. **Do not place these files in an automatic deployment's migration directory.** Rehearse the exact approved draft locally first. The draft makes both storage columns NOT NULL, leaves old columns in place, and never changes mirroring. If the current schema cannot be reconstructed without risking dependent foreign keys, triggers, views, or schema drift, generation stops. Prepare a separately reviewed migration rather than bypassing the check.

The application config provides `identifyTarget()` and `applyCutover({ statements, target, reviewedSha256 })`. Identify the actual database bound to the job; do not echo the CLI flag. Use the same database for the Drizzle reads and the apply callback. The job verifies the target, approved artifact, protection settings and current schema, checks stored data, then verifies the actual result. Apply the statements in one transaction, never independently. On a private D1 job, the same `runCutoverJob` API can use `binding.batch(statements.map(statement => binding.prepare(statement)))` for the apply callback. Use a job with adequate execution capacity; do not split the DDL to sidestep a failed job. [D1 SQL transactions](https://developers.cloudflare.com/d1/sql-api/sql-statements/)

| Where the job stopped | What the developer does |
| --- | --- |
| Target, approved draft, protection config or preflight schema mismatch | The job did not apply the draft. Fix the target or config, or inspect actual schema and deployment history if a previous attempt may have changed it. Restart the checks; do not apply a stale draft. |
| Missing or invalid data in preflight | Keep old columns, fix or resume the backfill, and rerun the dedicated job. Do not restart writers that only save plaintext. |
| Apply reported unknown | The job cannot tell whether the database committed. Inspect actual schema and deployment history first. A fully applied draft can be rechecked by rerunning without applying twice. Reconcile partial changes before retrying. |
| Postcheck failed | Check the actual DB with `verify --require-not-null` and the same config; do not blindly apply again. Keep old columns. If rolling app code back, use the dual-write version, not a plaintext-only writer. |

The job returns the requested DB identifier, stage, and apply status without printing row values.

## Full local comparison and separate cleanup

Use the app's existing fixtures and a test passkey. For each protected table, pass the before and after rows to `compareMigrationRows` from `@tsuifuda/drizzle/browser`. Give `keyOf` all primary key components and use `open: row => reader.open(session, row)` with the authenticated test session. Assert `result.ok`. The helper checks row coverage, duplicates, decryption errors, and exact equality by field and type; the report has no values or row keys. Use this for local tests, not as a production gate.

After cutting over, keep old columns declared while generating `migration draft-cleanup --config ./tsuifuda-migration.mjs` against the strict storage schema. It prepares a second, destructive proposal but cannot run it. Review code and database dependencies, restore procedures, and the proposed column list. If a legacy column still requires a value at insert time, remove that requirement or safely remove the column before switching off mirroring. The developer authorizes and applies cleanup separately.

## Bulk unprotection

Unprotection writes plaintext back into database columns. Test with your app's fixtures and take a restorable backup before production. Rename and type conversion are unsupported. Use one table, vault and fixed list of fields per campaign.

```sh
tsuifuda-drizzle migration draft-unprotect --config ./tsuifuda-unprotect.mjs
```

1. Export `{ db, schema, protection, table, fields }` in the draft config. The command prints a review-only JSON proposal and does not apply it. After review, add the destination columns through your usual migration process. In a restoration-only Drizzle schema, declare those columns with their original logical types (nullable during the migration) and `tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt")`. For booleans use `integer({ mode: "boolean" })`. Do not reuse this schema for ordinary encrypted-only writes.
2. Mount `createUnprotectionHandler` from `@tsuifuda/drizzle/unprotect` on the app's existing admin-only route. In addition to the settings above, pass `origin`, matching `path`, the vault's `publicKey`, a stable unique `campaign` and an `authKey` (HMAC-SHA-256 of at least 256 bits with sign and verify usage). This app-held key verifies receipts, not ciphertext. Keep it stable and server-side until you finish.
3. Supply `authorize` and `authorizeRow`. On every request, verify the authenticated admin and allowed device; return trusted opaque `{ subject, deviceId }` identifiers or deny. Never trust request JSON for identity. Restrict `scope(actor)` to the intended authorized vault or tenant and recheck the operator's access to each record. The application server trusts the authorized operator's browser to submit the decrypted values; it cannot independently prove plaintext equality. Do not mount this route publicly or give Relay application DB access.
4. Mount the component below with your existing SDK. The widget opens a passkey session from the click, decrypts in batches and checks the persisted values. The passkey and the device-side key stay on the device; neither is passed as an environment variable. An expired session or interrupted browser pauses decryption; reauthenticate to resume.

```html
<tsuifuda-unprotect class="unprotect"></tsuifuda-unprotect>
```

```js
import { registerUnprotectWidget } from "@tsuifuda/drizzle/unprotect/widget";

registerUnprotectWidget();
await document.querySelector("tsuifuda-unprotect").configure({
  endpoint: "/admin/tsuifuda-unprotect",
  prepareUnlock: () => thresholdClient.prepareUnlock(approvedDevice),
});
```

```css
.unprotect { --tsuifuda-accent: #27656d; --tsuifuda-radius: 8px; }
```

The widget separates saving decrypted values, comparing with existing database values (read-only), and explicitly repairing a difference. None of these actions adds columns or switches application reads; prepare the destination columns through your usual schema migration first. The widget shows pending, written-back and needs-review counts. A valid write-back receipt keeps a row out of future writes, including successfully restored NULLs. When there are no pending rows, there is no write-back button. During a run, the progress bar shows the current stage and row count; reconnecting or pressing **Refresh counts** reloads the status totals without decrypting anything.

To enable **Decrypt and compare**, provide `authorizeComparison(request, actor)` and return `true` only when your app explicitly permits that operator and device to access the destination plaintext. Use a recently reauthenticated admin session where your app requires one. This control is disabled by default: a comparison reveals whether a submitted value equals stored plaintext, and the browser’s local passkey prompt is not server-side authentication. Once enabled, the widget uses a fresh passkey session to decrypt every scoped row, including completed rows, and compare the original typed values with the destination columns. It reports matches and differences without writing values or updating receipts. The app server receives the decrypted values for comparison; do not log request bodies on this route. Pausing a recheck means the next one starts from the beginning. A matching row without a receipt is not marked as written back. Investigate differences before changing any values; the recheck never overwrites records. Run checks while overlapping writers are stopped if you need a stable pre-cutover result.

To allow correction, provide `authorizeRepair(request, { actor, table, ids, recordId, fields })` and grant permission to replace plaintext for the specific row. To include current plaintext values beside the proposed values, also provide `authorizeRepairDetail(request, context)`. Opt in only for server-verified sessions entitled to see those values. Rows without that permission are not eligible for this repair when the hook is configured. Only differing fields are shown. An absent value (NULL) is distinct from an empty string.

For multiple tables in the same vault, mount a separate, scoped handler for each table. Pass `tables: [{ endpoint: "/admin/unprotect/contacts", label: "Contacts" }, { endpoint: "/admin/unprotect/orders", label: "Orders" }]` to the widget in place of `endpoint`; `prepareUnlock` must open their common vault. Keep separate widgets for different vaults. A single table picker shows difference counts and offers name filtering when there are 12 or more tables. The selected table has its own page position and displays up to ten records at a time. Select records across pages, or use **Fix all differences** to queue all eligible mismatches across all compared tables without selecting rows. Both options require one confirmation. Visible differences no longer expire after five minutes. **Hide values** or moving the tab to the background clears the displayed plaintext and pauses work. Use the control in the same results section to authenticate again. Loading waits for the browser tab to be visible after the native passkey prompt. It reloads only previously identified differences or continues from the last completed small batch. If a repair response was lost, resume checks whether the approved value was saved before attempting a write. Tab storage contains only counts, progress and server-encrypted checkpoints, not plaintext. The same tab can recover after reload while its checkpoints are valid (up to 24 hours). If the browser clears tab storage, run the comparison again. Each write checks the approved snapshot and both permissions; changed or unauthorized records are skipped without overwriting them. A batch can partially succeed and its results distinguish written-back and skipped rows. If a response is lost, recheck before retrying. Do not overwrite a newer legitimate edit with the captured encrypted version.

Before final cutover, stop scoped writers that could leave ciphertext and the restored values out of sync, and rerun the check. A changed record, differing non-NULL existing value, authorization failure or type mismatch stops the operation instead of overwriting that record. A restored NULL can be successful; the receipt records completion separately. If a request disconnects, recheck before retrying instead of assuming the write failed. Investigate conflicts before clearing receipts or values.

### Stop protecting only some fields

For example, to restore email addresses only, use `table: "inquiries", fields: ["email"]` in both the draft config and the handler. Use the **current** protection definition, including email. The draft prepares only that destination and the shared receipt column if it is missing. The widget compares and saves only the selected fields. It does not change the other destination columns or the original ciphertext. Old grouped ciphertext is decrypted as a group in browser memory, but only the selected values are sent to the app server.

Run one reviewed scope at a time per table. Different selections have separate completion records. To keep the application running, use the same configuration for the application writer and the restoration handler:

```js
const protection = defineProtection(currentProtection, {
  mirrorRestoredFields: { inquiries: ["email"] },
});
```

1. Add the nullable plaintext destination first. Deploy this configuration to **all** writers (including import and job writers), and wait for old writers to drain before starting. The application still reads ciphertext. New or edited email addresses now save both copies in one database write. Other protected fields have no plaintext destination. Do not log requests or include the temporary plaintext columns in ordinary responses.
2. Run **Save decrypted values**, then **Decrypt and compare**. A row changed while a batch was in flight is not overwritten. Other rows continue; a skipped comparison is not a match. Investigate differences and rerun until all rows in the intended scope were checked and no records remain unconfirmed. A matching row in live mode needs no receipt refresh just because a dual write happened after a prior restoration. If raw SQL or older writers bypassed the adapter, a passing comparison alone does not establish a safe cutover.
3. Switch readers for email to the restored column **while keeping dual writes on**. Once old readers have drained and the new behavior is confirmed, switch all writers to plaintext-only for email by removing only that field from the protection settings and browser reader. Keep the remaining protection and the shared storage. Verify existing rows, inserts and edits. Disable the temporary endpoint. Rolling back to ciphertext after plaintext-only writes is not automatic because the old encrypted email can be stale.
4. After explicitly approving the cutover and confirming that all dual writers stopped, run cleanup as a separate trusted job. `createUnprotectionCleanup` is exported from `@tsuifuda/drizzle/unprotect`. It takes `{ db, schema, table, fields, protection: currentProtection, nextProtection, scope }`; `nextProtection` is the deployed config and `scope` is a server-built Drizzle SQL filter for the reviewed data. First run `cleanup.runBatch({ cursor })` from `cursor: null` until it returns a null cursor. Review its counts. To apply, start from a null cursor again and use `cleanup.runBatch({ cursor, apply: true, confirmedCutover: true })`. Recheck conflicts on a new pass. Do not mount this job on a public endpoint or chain it to comparison or normal deployment.

Cleanup removes only the retired field's envelopes and preserves the row ID, other fields and plaintext. Old grouped or hybrid envelopes are reported as `legacy` and left intact; removing one field from those plaintext groups would require rebuilding their ciphertext. Do not drop the shared encrypted storage after a partial cutover. Backups and database history may still contain previous copies.

A successful check leaves the application on ciphertext. The application owner reviews results and independently approves the change to read and write plaintext, any final constraints, and the later removal of ciphertext or receipts. Disable the temporary admin route when done. The bundled handler supports the widget; no public operation API is provided in this version.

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
