# Tsuifuda for Drizzle

[日本語](README.ja.md)

Encrypt selected fields in a Drizzle ORM application with Tsuifuda Passkey Vault. In a support inbox, for example, staff can still filter by date or status while names and contact details are stored in an encrypted column. The adapter supports SQLite and Cloudflare D1. It does not decrypt fields automatically when you query the database.

## Configure protected fields once

Keep the SQL table name and the fields to encrypt in one file. Each protected table uses the same two storage columns, and ordinary Drizzle queries still work for unprotected columns.

```ts
// protection.ts
import { defineProtection } from "@tsuifuda/drizzle/fields";

export const protection = defineProtection({
  inquiries: ["name", "contact"],
});
```

```ts
// schema.ts
import { protectedColumns } from "@tsuifuda/drizzle";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";

export const inquiries = sqliteTable("inquiries", {
  id: text().primaryKey(),
  status: text().notNull(),
  ...protectedColumns(),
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

The store rejects an unconfigured table, a missing or misspelled field, and a schema that would save a configured field in plaintext. Use `store.save` for protected inserts and `store.update(table, id, changes)` for edits. To change protected fields outside transition mode, send the full set of protected values from an authorized workflow; the write server does not decrypt existing values. Ordinary Drizzle calls are not intercepted. The browser can read the same field list as `protection.inquiries`. Changing the field list does not rewrite existing ciphertext: plan a migration before switching the read code for those rows.

## Wire up Relay or use the lower-level API

The adapter is in development and is not available on npm yet. Your write server needs Drizzle ORM and a compatible Tsuifuda SDK.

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

In the Kamibiyori demo, an unlocked list can show contract numbers for up to five minutes in the same tab. Message bodies and contact details require separate authentication for each inquiry. Reusing authentication still requires the decryption service to respond for each protected record.

- Do not reuse record IDs. Relay registration and your database write are separate operations. If the write fails after registration, retry with a new ID and decide how to monitor or clean up unused registrations.
- The integrating application is responsible for collecting plaintext safely, keeping it out of logs, and enforcing access permissions. This adapter does not assign reading permissions. Searching encrypted names and PostgreSQL or MySQL support are outside the initial scope.

## Migrate existing data

If the old columns must remain usable during testing, explicitly enable [temporary legacy mirroring](MIGRATION.md#keep-legacy-writes-working-during-transition). The same save and update functions write both copies. It is off by default.

The [backfill helper](MIGRATION.md) encrypts existing rows in batches and lets you resume from a checkpoint. It does not remove your original plaintext columns.

## Test it locally

Run `npm ci`, then `npm test` and `npm run typecheck`. The tests use the SDK from npm, so a separate SDK checkout is not required. `npm run check:package` installs the packaged adapter into a temporary project and verifies encryption, database storage through Drizzle, and decryption using the published SDK.

The [Kamibiyori support desk demo](https://github.com/tsuifuda/demo) shows the SDK and D1 working together. It is not included in the package and is not a production Relay deployment example.
