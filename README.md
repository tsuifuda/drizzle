# Tsuifuda Plugin for Drizzle ORM

[日本語](README.ja.md)

Encrypt selected fields in a Drizzle ORM application with Tsuifuda Passkey Vault. In a support inbox, for example, staff can still filter by date or status while names and contact details are stored in an encrypted column. The adapter supports SQLite and Cloudflare D1. It does not decrypt fields automatically when you query the database.

## Install

[A beta is available on npm](https://www.npmjs.com/package/@tsuifuda/drizzle). From your application directory, run the following with Node.js 22.16 or later:

```sh
npm install @tsuifuda/drizzle@0.1.0-beta.1 @tsuifuda/sdk@0.2.0-beta.1 drizzle-orm@0.45.4
```

## New applications

Start with `protectedColumns({ nullable: false })` in the first migration, use the adapter for every protected write, and verify a test record with an authorized browser. Do not add plaintext columns for the protected values. No backfill or cleanup is needed.

## Configure protected fields once

Keep the SQL table name and the fields to encrypt in one file. Each protected table uses the same two storage columns, and ordinary Drizzle queries still work for unprotected columns.

```ts
// protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: {
    name: { type: "text", nullable: false },
    contact: { type: "text", nullable: true },
  },
});
```

```ts
// schema.ts
import { protectedColumns } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inquiries = sqliteTable("inquiries", {
  id: text().primaryKey(),
  status: text().notNull(),
  ...protectedColumns({ nullable: false }),
});
```

```ts
// Server
import { createProtectedStore } from "@tsuifuda/drizzle";
import { protection } from "./protection.js";
import * as schema from "./schema.js";

const store = createProtectedStore({ db, schema, protection, registry: env.THRESHOLD_REGISTRY });
await store.save(schema.inquiries, {
  id: crypto.randomUUID(), status: "new", name: "Example Person", contact: "example@example.invalid",
});
```

The store rejects an unconfigured table, a missing or misspelled field, and a schema that would save a configured field in plaintext. Use `store.save` for protected inserts and `store.update(table, id, changes)` for edits. You can update one protected field on a row that already has ciphertext. The write server never decrypts the old values. Ordinary Drizzle calls are not intercepted. The browser can read the same field list as `Object.keys(protection.inquiries)`. Each field gets its own ciphertext in the same storage column. Add a field to the config and pass only that value to `store.update` to fill existing rows. The other ciphertext is unchanged. Older grouped records remain readable; adding a field wraps the unchanged group alongside the new field. Until the new value has been saved, don't request it as though it were present. Renaming an existing field is not the same as adding one; automatic rename and removal are not provided.

Each protected field specifies `type` and `nullable`. Supported types are `text`, `integer` (safe JavaScript integers), and `boolean`. An optional literal `default` applies only to a new insert when the property is omitted. Explicit null and empty strings are not omissions. Updates and backfills do not apply defaults. Field-name arrays are not accepted for this configuration.

The high-level store supports strings, safe integers, booleans, and null. Null is stored as an explicit marker, not an encrypted value: the absence of a value is visible in a database copy and that marker has no ciphertext authentication. Empty strings are encrypted. Composite-key updates take an object with all key properties, for example `store.update(inquiries, { tenantId, number }, changes)`.

## Wire up Relay or use the lower-level API

This section explains how to connect your write server to Relay and how to use the lower-level API if you need to assemble the write path yourself.

1. Add a column with `protectedFieldsColumn("protected_details").notNull()` to your Drizzle schema.
2. Pass the field names and a private `ThresholdRegistry` binding from an initialized Relay to `createProtectedFieldsWriter`. The writer uses the installed SDK, so you do not need to supply an encryption function.
3. Generate a fresh record ID and store the returned ciphertext. Keep fields you need for ordinary filtering in separate columns.

On Cloudflare Workers, add the following binding **only to the server that writes records**. Do not expose the registry to the browser or proxy it through a public API. See the [Relay setup guide](https://github.com/tsuifuda/relay/blob/main/docs/deployment.md).

```toml
[[services]]
binding = "THRESHOLD_REGISTRY"
service = "your-relay-worker"
entrypoint = "ThresholdRegistry"
```

```js
import { createProtectedFieldsWriter, protectedFieldsColumn } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { defineProtectedFields } from "@tsuifuda/drizzle/fields";

// Put this definition in a module shared by the write server and the browser.
const fields = defineProtectedFields("name", "contact");

const inquiries = sqliteTable("inquiries", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  details: protectedFieldsColumn("protected_details").notNull(),
});

const seal = createProtectedFieldsWriter({
  fields,
  registry: env.THRESHOLD_REGISTRY,
});
const id = crypto.randomUUID();
await db.insert(inquiries).values({
  id, status: "new", details: await seal(id, { name, contact }),
});
```

Return only the unprotected columns the list view needs. For details, check the user's permission in your app, then pass the ciphertext and a passkey-unlocked browser SDK session to `openProtectedFields` from `@tsuifuda/drizzle/browser`. Clear plaintext from the view when the user leaves it.

In the Kamibiyori demo, an unlocked list can show contract numbers for up to five minutes in the same tab. Message bodies and contact details require separate authentication for each inquiry. For independently encrypted fields, each opened ciphertext requires a response from the decryption service, even when the browser reuses its unlocked session.

- Keep the stored row-level ID when opening fields. The adapter creates a fresh registered ID for each newly encrypted value. Relay registration and your database write are separate operations. If the write fails after registration, let the adapter generate new registered IDs on retry and decide how to monitor or clean up unused registrations.
- The integrating application is responsible for collecting plaintext safely, keeping it out of logs, and enforcing access permissions. This adapter does not assign reading permissions. Searching encrypted names and PostgreSQL or MySQL support are outside the initial scope.

## Display protected fields

Configure a row reader once, then pass API rows without unpacking the ciphertext or reading the encrypted record ID in each screen.

```js
import { createProtectedRowReader } from "@tsuifuda/drizzle/browser";

// Configure once. The API row has publicKey, protectedRecordId and protectedDetails.
const detailReader = createProtectedRowReader(["name", "contact"]);
// Use inside the app's existing authenticated view.
const details = await detailReader.open(session, row);
displayName.textContent = details.name;
```

List APIs can pass a public key once outside the rows via the third argument. For custom API shapes, configure `envelope` and `recordId` once. `reader.has(row)` only checks whether the response contains ciphertext. The reader never authenticates, caches plaintext, or replaces your access checks and lock behavior. It returns only the configured values.

## Migrate existing data

By default, `protectedColumns()` defines nullable storage for a staged rollout. It does not enable plaintext mirroring. Use `nullable: false` for new tables when no legacy rows need backfilling.

If the old columns must remain usable during testing, explicitly enable [temporary legacy mirroring](MIGRATION.md#keep-legacy-writes-working-during-transition). The same save and update functions write both copies. It is off by default.

Follow the [staged migration guide](MIGRATION.md) for existing apps. It covers adding storage, backfilling, rehearsing locally, reviewing and applying the cutover separately, and preparing a separate plaintext cleanup. The plugin never removes old columns automatically.

## Remove encryption

Stop protecting selected fields using the [bulk unprotection guide](MIGRATION.md#bulk-unprotection). The optional admin widget requires an authorized device and prepares plaintext copies without removing ciphertext or changing the application automatically.

## Test it locally

For adoption and removal rehearsals with the current checkout, follow the [Cloudflare migration lab](https://github.com/tsuifuda/drizzle/blob/main/lab/README.md).

Run `npm ci`, then `npm test` and `npm run typecheck`. The tests use the SDK from npm, so a separate SDK checkout is not required. `npm run check:package` installs the packaged adapter into a temporary project and verifies encryption, database storage through Drizzle, and decryption using the published SDK.

The [Kamibiyori support desk demo](https://github.com/tsuifuda/demo) shows the SDK and D1 working together. It is not included in the package and is not a production Relay deployment example.
