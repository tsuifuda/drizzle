# Tsuifuda Plugin for Drizzle ORM: Set up a new app

[日本語](README.ja.md)

You're opening the support inbox for a fictional online store.

- **Try it**: Add one inquiry. Its subject stays readable, while its reply address and customer name are stored as ciphertext and can be opened with a passkey.
- **Learn**: Learn where to declare protected fields in Drizzle and how to keep encryption on writes separate from decryption for display.

[Configure protected fields](../../README.md#configure-protected-fields-once) · [Display protected fields](../../README.md#display-protected-fields)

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

Keep the subject readable in the database, and protect email and name. If no reply address was provided, save the inquiry with `email: null`. A customer name cannot be `null`. Put these rules in `src/db/protection.ts` in your app. The Lab uses [`lab/fresh/protection.ts`](protection.ts).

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

#### Define the database table

Do not create plaintext email or name columns. Make encrypted storage NOT NULL from the start. Put the Drizzle table definition in `src/db/schema.ts` in your app. The Lab uses [`lab/fresh/schema.ts`](schema.ts).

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

The Lab's [`worker.mjs`](worker.mjs) imports both files. The Lab reads local source; the integration examples use the npm package.

#### Required database columns and migration

`protectedColumns()` adds the first two columns. The Lab adds the third to test unprotection.

| Column | Purpose | Initial constraints |
| --- | --- | --- |
| `protected_record_id` | Internal ID tying ciphertext to the row | NOT NULL, UNIQUE |
| `protected_details` | Stores ciphertext for the protected fields | NOT NULL |
| `tsuifuda_unprotect_receipt` | Verification record for writing back plaintext (added by the Lab) | Nullable TEXT |

When switching a protected field back to plaintext storage, an administrator can write back and verify the values in the Lab’s **Decrypt and compare** section. The verification record is stored in `tsuifuda_unprotect_receipt`. This column is not needed for temporary viewing with a passkey.

Example SQL for an application that will also test switching back to plaintext columns. Omit `tsuifuda_unprotect_receipt` if you only need protected writes and reads.

```sql
CREATE TABLE inquiries (
  id INTEGER PRIMARY KEY,
  subject TEXT NOT NULL,
  protected_record_id TEXT NOT NULL UNIQUE,
  protected_details TEXT NOT NULL,
  tsuifuda_unprotect_receipt TEXT
);
```

The actual Lab migration is [`lab/fresh/migrations/0001_fresh.sql`](migrations/0001_fresh.sql). There are no plaintext email or name columns.

In your app, create a Wrangler migration from the project root and save the SQL above into it. Wrangler places it in the configured `migrations_dir`.

```sh
# Create a migration file (DB is the D1 binding name)
npx --no-install wrangler d1 migrations create DB create-protected-inquiries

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

## Run the configured Lab

### 1. Prepare

Use this setup for a new run or to start over. To start over, [clean up](#5-clean-up) the previous test Worker and D1, then start from the initial development branch. Skip this section if you are resuming the same run.

Run from the repository root.

```sh
# Install repository dependencies
npm ci

# Install Lab dependencies
npm ci --prefix lab

# Create the test branch for a new app from the initial base (use a different name if taken)
git switch -c test/drizzle-lab-fresh

# Enter the test project
cd lab/fresh

# Copy the Wrangler template, replacing any previous local config
cp wrangler.jsonc.example wrangler.jsonc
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

The Lab opens in English by default. Select **日本語** or **English** at the top of the page to change the interface. The instructions below use the English labels.

In your own app, configure the schema and protection rules above, then wire plugin writes and passkey-gated display. These are prewired in the Lab. Register a passkey. You can add inquiries manually or load six fictional inquiries with populated, NULL, and empty email addresses using **Load sample data**. You can load one set during the initial stage; it does not replace manually entered inquiries. Then check that:

1. The empty DB has no plaintext email or name columns and has a NOT NULL `protected_details` column for ciphertext.
2. You can add, reopen and decrypt a sample inquiry such as “When will my order ship?”.
3. Correcting only the reply address leaves the name ciphertext unchanged. NULL remains distinct from an empty string.

### 4. Optional: remove encryption

This is different from opening protected values for a moment. Use your passkey to decrypt the data, save it in plaintext columns, and switch the app to those columns so later reads no longer need a passkey. Start with email only and keep the name protected.

**Start at `both-protected`:** Confirm you can open email and name using a passkey. Use only the dedicated test Worker and D1. Review the conditions for each stage and run the displayed commands in order. In the new-app Lab, first expand the optional unprotection section.

#### What to change in your own app

The copyable commands operate on this Lab’s Worker and D1. In your app, make the corresponding Drizzle, protection, and read/write changes, then use your own migrations and deployment workflow. Do not copy `advance`, `stage.json`, `lab_state`, or `lab_guard`.

The paths below are **examples in your app**: `src/db/schema.ts` declares tables, `src/db/protection.ts` holds protection rules, `src/worker.ts` serves inquiry endpoints, and `src/admin/unprotect.html` and `src/admin/unprotect.ts` are the admin screen. In an existing app, edit the corresponding files. Put SQL in the D1 binding’s `migrations_dir` in `wrangler.jsonc` (`migrations/` below).

#### Stage 1 example: prepare and restore plaintext email

1. **`src/db/schema.ts`**: Add these entries inside `sqliteTable("inquiries", { ... })`. The receipt records successful write-back. Add it only if it is missing; keep `protectedColumns({ nullable: false })`.

   ```ts
   email: text(),
   tsuifudaUnprotectReceipt: text("tsuifuda_unprotect_receipt"),
   ```

2. **`migrations/`**: Changing the TypeScript does not add D1 columns. From your app root, create a migration and put the SQL below in the new file. Replace `DB` with your D1 binding name.

   ```sh
   # Create the D1 migration file
   npx --no-install wrangler d1 migrations create DB restore-inquiry-email
   ```

   ```sql
   ALTER TABLE inquiries ADD COLUMN email TEXT;
   -- Add only if this column is missing in D1
   ALTER TABLE inquiries ADD COLUMN tsuifuda_unprotect_receipt TEXT;
   ```

   ```sh
   # Apply to local D1 and verify the schema, inserts, and edits
   npx --no-install wrangler d1 migrations apply DB --local
   ```

   In production, apply the reviewed migration through your deployment workflow before rolling out the app with dual writes.

3. **`src/db/protection.ts`**: Keep email and name in the first argument to `defineProtection`. Add this second argument. Make sure `src/worker.ts` and batch writers save through a `createProtectedStore` instance using the same config. Leave the existing reads unchanged.

   ```ts
   { mirrorRestoredFields: { inquiries: ["email"] } }
   ```

4. **`src/worker.ts` and the admin screen**: Mount `createUnprotectionHandler` on the existing admin-only router at `/admin/tsuifuda-unprotect` with `table: "inquiries"` and `fields: ["email"]`. Place `<tsuifuda-unprotect>` in the admin HTML and call `registerUnprotectWidget()` and `.configure({ endpoint, prepareUnlock })` in its TypeScript. See the [route, authorization, and widget examples](../../MIGRATION.md#bulk-unprotection). Do not mount the widget in the ordinary inquiry view.
5. **In the browser’s admin screen**: Use **Save decrypted values** and authenticate with a passkey to populate `inquiries.email`. Run **Decrypt and compare** and confirm no rows remain unchecked or different. Comparison does not write to the DB.

#### Files and changes for each stage

| Stage | In your app | What the Lab prepares |
| --- | --- | --- |
| 1. Restore email | Follow the stage 1 example above. | `advance -- restore-email` generates the column-add and stage-tracking SQL. It does not decrypt or save values. |
| 2. Read plaintext email | In the detail endpoint in `src/worker.ts` and its browser view, return and display `inquiries.email` instead of the decrypted email. Leave `src/db/protection.ts` unchanged and compare again after editing. | `advance -- read-email --confirmed` generates the stage config for the read switch and the Lab’s guard SQL. No column is added. |
| 3. Write plaintext email | Remove email from `defineProtection` and remove its dual-write setting in `src/db/protection.ts`. Keep plaintext `email` and ciphertext storage in `src/db/schema.ts`. After old readers and writers drain, use `createUnprotectionCleanup` in an admin job such as `src/jobs/cleanup-inquiry-email.ts`. Preview with `runBatch({ cursor })`; after approval use `runBatch({ cursor, apply: true, confirmedCutover: true })`. Start each pass with `cursor: null` and follow the returned cursor to the end. | `advance -- email-plain --confirmed` generates the stage config and guard SQL. The separate `job -- … cleanup --apply --confirmed` removes ciphertext. |
| 4. Restore name | Add `name: text()` in `src/db/schema.ts` and `ALTER TABLE inquiries ADD COLUMN name TEXT;` in a new `migrations/` file. Keep protecting name in `src/db/protection.ts` and change the second argument to `mirrorRestoredFields: { inquiries: ["name"] }`. On the admin route, select `fields: ["name"]` and a new `campaign`. Save and compare names only. | `advance -- restore-name --confirmed` generates the column-add and stage-tracking SQL. It does not fill the column. |
| 5. Read plaintext name | In `src/worker.ts` and its browser detail view, return and display `inquiries.name` instead of the decrypted name. Keep dual writes in `src/db/protection.ts` and compare again after editing. | `advance -- read-name --confirmed` generates the stage config and guard SQL. It leaves ciphertext in place. |
| 6. Retire encrypted storage | After all rows match and old processes have drained, switch inquiry writes in `src/worker.ts` to ordinary Drizzle and close the admin route. Set `name` to `text().notNull()` in `src/db/schema.ts`. Check dependencies before removing `protectedColumns(...)`, `tsuifudaUnprotectReceipt`, and the `inquiries` entry in `src/db/protection.ts`. Write and review a separate drop migration in `migrations/`. | `advance -- all-plain --confirmed` generates SQL to rebuild the Lab fixture table. Do not apply that SQL to your app. |

The protection config change in stage 3 (after verifying stage 2):

```diff
 const protection = defineProtection({
   inquiries: {
-    email: { type: "text", nullable: true },
     name: { type: "text", nullable: false },
   },
-}, { mirrorRestoredFields: { inquiries: ["email"] } });
+});
```

Once plaintext-only writes begin, old ciphertext can go stale. Reverting the deployment does not restore protection. See [widget setup, comparison, and partial unprotection](../../MIGRATION.md#bulk-unprotection).

#### Advance one stage at a time in the Lab

In your app, add the plaintext email column to `src/db/schema.ts`, write its SQL migration, and enable dual writes in `src/db/protection.ts`. In the Lab, the first `advance` prepares the equivalent SQL and selects the prewritten dual-write code for the next deploy. It leaves the DB unchanged. Apply and deploy below, then use the widget to decrypt and save separately. For later stages, the screen pairs each copyable command with the corresponding work in your app.

```sh
# Generate SQL to add the email column and update stage.json without changing the database
npm run advance -- restore-email

# Review the generated SQL and config, then apply SQL to the dedicated D1
npm run db:migrate:remote

# Deploy the same Worker with the new stage
npm run deploy
```

**Finally, reload the same URL in your browser and check that the next stage is shown.** The open page does not switch stages automatically after deployment.

`advance` is a Lab helper: it does not decrypt, apply SQL, or deploy. For steps marked `--confirmed`, finish the on-screen checks and review the generated SQL before applying it. Locally, use `npm run db:migrate` and restart `npm run dev` on the same port instead of deploying.

**No application DB migration for these switches:** `add-name` (enable name protection and dual writes), `read-email` and `read-name` (switch reads), and `email-plain` (stop dual writes for email). The Lab still runs `npm run db:migrate:remote` to check and update progress in its dedicated D1. It does not change inquiry values or columns. Backfilling existing names and removing retired email ciphertext are separate jobs.

Commit the generated SQL and `stage.json` only if you want a record of the test.

#### Remove email protection first, then name protection

1. **Prepare and fill the plaintext email column (`restore-email`).** `draft-restore` reports the selected fields, destination columns, and any SQL needed to add missing columns; it does not write. In the browser with the registered test passkey, open the decryption and comparison panel, choose to save decrypted values, select email only, and authenticate. Select **Refresh database view**. Under **Stored data**, check that **Email in DB** shows both plaintext and ciphertext for populated email addresses, that NULL and empty values are preserved, and that name ciphertext remains. The app still reads from ciphertext at this stage. Compare all decrypted values with the stored plaintext. Comparison does not write.
2. **Switch email reads to plaintext (`read-email`).** Confirm that email is readable without a passkey and the name is still protected. Edit an email while the app still writes both versions, then compare all rows again.
3. **Remove only the email ciphertext (`email-plain`).** Confirm that new email edits write to plaintext only. Preview with the on-screen `cleanup` command, then remove the email ciphertext with `cleanup --apply --confirmed`. Preview again: `eligible` and `conflicts` should be zero, and names should still open with the passkey. Stop here if you only want partial removal.
4. **Save names as plaintext (`restore-name`).** Use `draft-restore` to check the destination. Select only the name, authenticate, save the decrypted values, then compare all rows.
5. **Switch name reads to plaintext (`read-name`).** Confirm that both fields can be read and edited without a passkey, then compare all names again.
6. **Drop encrypted storage (`all-plain`).** After all names match, review and apply the SQL. Confirm that rows, edits, NULL emails and empty emails are preserved, and that you can add, read and edit inquiries without a passkey.

If a comparison fails, resolve the issue and compare again before moving on. If SQL was applied but deployment failed, retry the deployment instead of generating another stage. Requests return 409 while the database and Worker are on different stages.

### 5. Clean up

When finished, run these commands one at a time from `lab/fresh`. Deleting the dedicated D1 permanently removes its test data.

```sh
# Delete the test Worker (drizzle-lab-fresh)
npm run cleanup:worker

# After confirming the Worker was deleted, delete the dedicated D1 with the same name
npm run cleanup:db
```

If you no longer need the test passkey, remove it from your password manager.

To start over after deleting the Worker and D1, return to [step 1](#1-prepare). With a new D1, you can register a test passkey again at the same URL in the same browser without clearing site data.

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
