# Drizzle migration lab for Cloudflare

[日本語](README.ja.md)

Run this checklist after changing protected writes, the encrypted schema, migrations or the unprotection widget. Use the current checkout, a disposable Worker and D1, and synthetic data only. The public demo and standalone Relay are not involved. The lab uses an isolated test implementation of the server's contribution to decryption.

## Start

Install from the repository root with `npm ci` and `npm ci --prefix lab`. Use **one** branch per rehearsal, for example `git switch -c test/drizzle-lab-check-01`.

| Project | Initial database | Worker and D1 for this example | Local port |
| --- | --- | --- | --- |
| `lab/existing/` | Sixteen synthetic plaintext inquiries | `drizzle-lab-existing-check-01` | 8788 |
| `lab/fresh/` | Empty database with encrypted columns | `drizzle-lab-fresh-check-01` | 8789 |

Enter the selected folder and run `node ../cli.mjs init check-01` in either project. Each contains its own initial migration and stage. Their ignored `.local/` directories retain separate test secrets and local D1 state. Rehearse locally with `node ../cli.mjs apply --local` and `node ../cli.mjs dev`.

For Cloudflare, create a distinct D1 with the same name as its Worker. Never use a public or shared DB. Each app requires its own login key and turns version previews off; use Cloudflare Access as an additional barrier if needed. See [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) and [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/).

From the selected project directory:

```sh
node ../cli.mjs configure-remote https://<project-name>.<account>.workers.dev <project-d1-uuid>
node ../cli.mjs apply --remote
node ../cli.mjs deploy
```

Remote commands require the matching `test/drizzle-lab-<run>` branch with the active project and shared files committed; no GitHub push is required. Obtain the login key privately with `node ../cli.mjs access-key`. Keep the same URL, database and secrets for each project throughout the run. The second project must not use the first project's D1.

## Fresh application route

The first fresh deployment starts at `both-protected` with zero inquiries. Check NOT NULL encrypted storage and the absence of the email/name plaintext columns. Enroll a test passkey, add an inquiry, reload and open the protected fields, and edit email without changing the name ciphertext fingerprint. Check that NULL and empty email remain distinct. There is no legacy preview or backfill. If you also want to rehearse removal, continue from `restore-email` in the same fresh D1.

## Repeat at each stage

The on-screen checklist shows the current action, pass criteria and terminal commands. The checkboxes only help you follow the guide; they do not run migrations or prove equality.

Run `node ../cli.mjs advance <stage>`; reviewed stages require `--confirmed` after the operator checks the preceding comparison. Review SQL and commit the new migration and `stage.json` together. Apply and deploy against the same D1. The viewer reads real D1 columns and distinguishes missing columns, NULL, empty values and ciphertext fingerprints. Use it to inspect, not change, DB state. Use the inquiry form and the existing widget for normal writes.

Stop on an unexpected result. The database/app stage mismatch between applying SQL and deploying returns HTTP 409. Check normal writes during the backfill and restoration jobs under their deployed stages; this does not claim a zero-downtime schema/deploy handoff.

| Stage | Action and expected result |
| --- | --- |
| `plain` | Only ordinary columns; no passkey needed. IDs 1 and 2 have NULL and empty email. Add and edit ID 50 and keep the data across deployments. |
| `add-email` | Enroll a test passkey. `node ../cli.mjs job preview` is read-only. Run `node ../cli.mjs job backfill --apply` once, pause with pending rows, try an edit, then repeat until done. Run `node ../cli.mjs job verify`; all pages show no pending, incomplete or malformed rows. In the widget, decrypt and compare against the original values. |
| `email-protected` (reviewed) | Old email column gone; encrypted storage NOT NULL. Email needs a passkey. Record one ciphertext fingerprint. |
| `add-name` | Backfill in batches using the same job command. Edit a name mid-run, compare all names, and verify the email fingerprint did not change. |
| `both-protected` (reviewed) | Neither plaintext destination exists; both protected fields open with the passkey. The subject stays ordinary. |
| `restore-email` | `node ../cli.mjs job draft-restore` checks the destination. Use the widget to save and compare email only. Try normal adds and edits during restoration. The app still reads encrypted email. |
| `read-email` (reviewed) | Email reads without a passkey and edits still write both copies. Name remains protected. Recompare after editing. |
| `email-plain` (reviewed) | Email edits no longer change its old ciphertext. Preview with `node ../cli.mjs job cleanup`. Apply with `node ../cli.mjs job cleanup --apply --confirmed`. Repeat preview: eligible and conflicts both zero; name fingerprints stay unchanged. |
| `restore-name` (reviewed) | Restore and compare names with the widget. Try an edit and pause/resume. Email continues to read as an ordinary value. |
| `read-name` (reviewed) | Both values read as plaintext while a name edit still writes both copies. Compare all rows before removing storage. |
| `all-plain` (reviewed) | Encrypted storage and receipt column have been removed. Old rows, edits made during migration, NULL and empty string survive. Read, insert and edit without a passkey. |

## Failure checks and closeout

- During partial and full restoration, pause or background Safari. Values hide; resume from the same browser with a passkey. Completed rows are not written twice.
- For the deliberate mismatch only, use the isolated D1 console to change only one saved fake destination email in `restore-email`. The widget compare must report the mismatch without writing. Explicitly repair it and recompare. The viewer has no generic DB-write mode.
- Without the access key, data and jobs are inaccessible. A browser without the enrolled passkey cannot open protected values, even with lab access. Verify edits made during migration are not overwritten by stale work. Do not proceed if differences or unconfirmed rows remain. `--confirmed` is explicit operator review, not proof of decrypted equality.
- Run `npm test`, `npm run typecheck`, `npm run check:package`, `npm run test:unprotect:browser` and `npm --prefix lab test`. These also cover fresh protected setups, types, composite keys, NULL and empty values. The lab's automated replay uses local D1 and simulated device signing; record real Safari on Cloudflare separately.

Record branch, commit, deployment, device/browser and per-stage outcomes. Do not count unexecuted checks as passed. Never merge the run branch. After confirming resource names, remove only the run's Worker, D1, private local config and branch. Branch deletion does not remove Cloudflare resources. The public demo remains unchanged.
