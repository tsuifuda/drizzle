# Tsuifuda Plugin for Drizzle ORM: Migrate an existing app

[日本語](README.ja.md)

You're already handling support for a fictional online store with 16 plaintext inquiries.

- **Try it**: Add and edit inquiries during backfill, then decrypt and compare the results to the originals. After cutover, restore email to plaintext while keeping names protected.
- **Learn**: Learn how to backfill existing data, verify it before switching over, and remove protection from selected fields.

[Migration guide](../../MIGRATION.md)

## Integrate into your own app (read-only walkthrough)

[Skip the integration walkthrough and try the Lab](#run-the-configured-lab)

**The Lab is already configured. Do not run the commands in this section just to try the Lab.**

### 1. Install from npm

```sh
# Run in your own app after npm publication
npm install @tsuifuda/drizzle @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4
```

### 2. Choose the protected fields and storage

#### Decide what to encrypt

Protect email first and keep writing to the legacy column during migration. Put these rules in `src/db/protection.ts` in your app. The Lab uses [`lab/existing/protection.ts`](protection.ts).

```ts
// src/db/protection.ts: protect email first and keep the legacy column in sync
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection(
  { inquiries: { email: { type: "text", nullable: true } } },
  { mirrorLegacyPlaintext: ["inquiries"] },
);
```

#### Define the database table

Keep the legacy columns and start with nullable encrypted storage. Put the Drizzle table definition in `src/db/schema.ts` in your app. The Lab uses [`lab/existing/schema.ts`](schema.ts).

```ts
// src/db/schema.ts
// Keep the existing columns during migration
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

The Lab's [`worker.mjs`](worker.mjs) imports both files. The Lab reads local source; the integration examples use the npm package.

#### Required database columns and migration

`protectedColumns()` adds the first two columns. The Lab adds the third to test unprotection.

| Column | Purpose | Initial constraints |
| --- | --- | --- |
| `protected_record_id` | Internal ID tying ciphertext to the row | Nullable, unique when present |
| `protected_details` | Stores ciphertext for the protected fields | Nullable |
| `tsuifuda_unprotect_receipt` | Verification record for writing back plaintext (added by the Lab) | Nullable TEXT |

When switching a protected field back to plaintext storage, an administrator can write back and verify the values in the Lab's decryption and comparison section (復号・照合). The verification record is stored in `tsuifuda_unprotect_receipt`. This column is not needed for temporary viewing with a passkey.

Example SQL for an application that will also test switching back to plaintext columns. Omit `tsuifuda_unprotect_receipt` if you only need protected writes and reads.

```sql
ALTER TABLE inquiries ADD COLUMN protected_record_id TEXT;
ALTER TABLE inquiries ADD COLUMN protected_details TEXT;
ALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;
CREATE UNIQUE INDEX inquiries_protected_record_id_unique
  ON inquiries (protected_record_id);
```

The Lab starts with [`lab/existing/migrations/0001_plain.sql`](migrations/0001_plain.sql) and generates the first migration from [`lab/stages.mjs`](../stages.mjs). The Lab also defers its unique constraint to cutover. In your own app, extend the existing Drizzle migration history and keep the plaintext columns until comparison and cutover are complete.

In your app, create a Wrangler migration from the project root and save the SQL above into it. Wrangler places it in the configured `migrations_dir`.

```sh
# Create a migration file (DB is the D1 binding name)
npx --no-install wrangler d1 migrations create DB add-inquiry-protection

# Apply the reviewed SQL to local D1 first
npx --no-install wrangler d1 migrations apply DB --local

# Apply to remote D1 after local verification
npx --no-install wrangler d1 migrations apply DB --remote
```

### 3. Connect Relay and write through the plugin

**The Lab embeds a simplified test Relay in the same Worker.** You do not need a separate Relay or the binding below to try the Lab.

**In production, connect to a configured Relay on a separate Worker.** See the [Relay deployment guide](https://github.com/tsuifuda/relay/blob/main/docs/deployment.md) for setup. The example below is the app-side binding only. Keep the registration endpoint server-side.

```jsonc
// Add to wrangler.jsonc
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
// db is your initialized Drizzle instance
import { createProtectedStore } from "@tsuifuda/drizzle";
import { inquiries } from "./db/schema.js";
import { protection } from "./db/protection.js";

const store = createProtectedStore({
  db, schema: { inquiries }, protection,
  registry: env.THRESHOLD_REGISTRY,
});

// New inquiry
await store.save(inquiries, { subject, email, name });

// Edit an existing inquiry
await store.update(inquiries, id, { email });
```

### 4. Open protected fields in the browser

Return only rows the viewer may access, then decrypt in the browser after the SDK checks the passkey. See [Display protected fields](../../README.md#display-protected-fields).

[Backfill, compare and cut over](../../MIGRATION.md) before removing the legacy columns.

## Run the configured Lab

### 1. Prepare

Run from the repository root. When pasting, copy only the command lines, not the `#` comments.

```sh
# Install repository dependencies
npm ci

# Install Lab dependencies
npm ci --prefix lab

# Create the test branch (omit -c if it already exists)
git switch -c test/drizzle-lab-check-01

# Enter the test project
cd lab/existing

# Copy the Wrangler template without replacing an existing config
test -e wrangler.jsonc || cp wrangler.jsonc.example wrangler.jsonc
```

The working `wrangler.jsonc` is ignored by Git. On first deploy, Wrangler creates the dedicated D1 and writes its ID to this file.

Only if you are not signed in to Cloudflare: `npm --prefix .. exec --no -- wrangler login`

### 2. Deploy to Cloudflare

```sh
# Prepare the access key (Lab only; keep the printed value)
npm run --silent access:key

# Deploy the Worker (first deploy also creates the dedicated D1)
npm run deploy

# Apply SQL to D1
npm run db:migrate:remote
```

After migration, open the URL printed by the deploy command and enter the access key.

<details>
<summary>Underlying Wrangler commands</summary>

`deploy` runs `wrangler deploy --secrets-file .local/remote-secrets.json`; migration runs `wrangler d1 migrations apply LAB_DB --remote`. No manual URL or UUID entry.

</details>

### 3. Verify

Check that the sixteen plaintext inquiries are visible and you can add and edit them. Follow the on-screen guide in order.

1. **Protect email**: preview, edit mid-backfill, compare all values, then drop the plaintext column.
2. **Protect name**: compare all names and check that email ciphertext did not change.
3. **Remove email protection**: save plaintext, pause and resume in Safari, compare, then switch to plaintext reads. Preserve name ciphertext.
4. **Remove name protection**: compare before dropping encrypted storage. Confirm that ordinary operations require no passkey and preserve NULL, empty strings, and the edited values.

At each transition, review the SQL and `stage.json` generated by the on-screen steps and commit them together.

```sh
# Apply SQL to D1
npm run db:migrate:remote

# Deploy the Worker
npm run deploy
```

**After deployment, reload the same URL in your browser and check that the next stage is shown.**

SQL generation here is Lab-only; in your application, change your own Drizzle schema. No GitHub push is needed. On failure, stay on the same stage and resume the failed operation after fixing it. A Worker/schema mismatch returns 409.

<details>
<summary>Optional: verify mismatch repair</summary>

After restoring email to plaintext, change one synthetic plaintext email in the dedicated D1. Compare to see the mismatch, repair it, and compare again to confirm a match.

</details>

### 4. Optional: remove encryption

This is different from opening protected values for a moment. Use your passkey to decrypt the data, save it in plaintext columns, and switch the app to those columns so later reads no longer need a passkey. Start with email only and keep the name protected.

**Start at `both-protected`:** Confirm you can open email and name using a passkey. Use only the dedicated test Worker and D1. Review the conditions for each stage and run the displayed commands in order. In the new-app Lab, first expand the optional unprotection section.

#### Advance one stage at a time

First, prepare a plaintext column for email. For later stages, use the stage name and commit command shown in the Lab, in the same order.

```sh
# Generate SQL to add the email column and update stage.json without changing the database
npm run advance -- restore-email

# Review the SQL and settings, then commit them together
git add -- stage.json migrations/ && git commit -m "Lab: advance to restore-email"

# Apply the SQL to the dedicated D1
npm run db:migrate:remote

# Deploy the same Worker with the new stage
npm run deploy
```

**Finally, reload the same URL in your browser and check that the next stage is shown.** The open page does not switch stages automatically after deployment.

`advance` is a Lab helper: it does not decrypt, apply SQL, or deploy. For steps marked `--confirmed`, finish the on-screen checks and review the generated SQL before applying it. Locally, use `npm run db:migrate` and restart `npm run dev` on the same port instead of deploying.

#### Remove email protection first, then name protection

1. **Prepare and fill the plaintext email column (`restore-email`).** `draft-restore` checks the destination and target rows without writing. In the browser with the registered test passkey, open the decryption and comparison panel, choose to save decrypted values, select email only, and authenticate. Refresh the DB display. In “保存データ” (stored data), check that “メール｜DB状態” (email in the DB) shows both plaintext and ciphertext for populated email addresses, that NULL and empty values are preserved, and that name ciphertext remains. The app still reads from ciphertext at this stage. Compare all decrypted values with the stored plaintext. Comparison does not write.
2. **Switch email reads to plaintext (`read-email`).** Confirm that email is readable without a passkey and the name is still protected. Edit an email while the app still writes both versions, then compare all rows again.
3. **Remove only the email ciphertext (`email-plain`).** Confirm that new email edits write to plaintext only. Preview with the on-screen `cleanup` command, then remove the email ciphertext with `cleanup --apply --confirmed`. Preview again: `eligible` and `conflicts` should be zero, and names should still open with the passkey. Stop here if you only want partial removal.
4. **Save names as plaintext (`restore-name`).** Use `draft-restore` to check the destination. Select only the name, authenticate, save the decrypted values, then compare all rows.
5. **Switch name reads to plaintext (`read-name`).** Confirm that both fields can be read and edited without a passkey, then compare all names again.
6. **Drop encrypted storage (`all-plain`).** After all names match, review and apply the SQL. Confirm that rows, edits, NULL emails and empty emails are preserved, and that you can add, read and edit inquiries without a passkey.

If a comparison fails, resolve the issue and compare again before moving on. If SQL was applied but deployment failed, retry the deployment instead of generating another stage. Requests return 409 while the database and Worker are on different stages.

### 5. Clean up

When finished, run these commands one at a time from `lab/existing`. Deleting the dedicated D1 permanently removes its test data.

```sh
# Delete the test Worker (drizzle-lab-existing)
npm run cleanup:worker

# After confirming the Worker was deleted, delete the dedicated D1 with the same name
npm run cleanup:db
```

If you no longer need the test passkey, remove it from your password manager.

To start over after deleting D1, remove your working `wrangler.jsonc` and copy the template again in step 1. With a new D1, you can register a test passkey again at the same URL in the same browser without clearing site data.

## Optional: local-only rehearsal

Use this instead of step 2.

```sh
# Prepare the local access key
npm run --silent access:key -- --local

# Apply SQL to local D1
npm run db:migrate

# Start the local Worker
npm run dev
```
