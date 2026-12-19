# Beta release guide

[日本語](RELEASE.ja.md)

This guide is for maintainers. To use the adapter, see [Install](README.md#install). [The first beta, `0.1.0-beta.1`](https://www.npmjs.com/package/@tsuifuda/drizzle/v/0.1.0-beta.1), is already on npm. A published version cannot be published again.

## Prepare and verify the release

1. Set the same version in `package.json` and `package-lock.json`, and land the change on `main`.
2. Create a matching tag on the release commit (for example, `v0.1.0-beta.2`) and push the tag.
3. Open **Actions → Publish npm beta → Run workflow**, select `main`, enter the tag, and leave **publish** unchecked. The workflow tests the tagged commit and installs the packed package in a separate project to verify it. When it succeeds, the verified `.tgz` appears under **Artifacts** in the workflow run.

## Set up trusted publishing if necessary

In GitHub, create the `npm-release` environment and limit it to the `main` branch. In the npm package's [Trusted Publisher settings](https://docs.npmjs.com/trusted-publishers/), select GitHub Actions. Set the organization to `tsuifuda`, the repository to `drizzle`, the workflow filename to `publish-npm-beta.yml`, and the environment to `npm-release`. Allow `npm publish`.

## Publish to npm

Run the same workflow from `main` with the same tag and **publish** checked. If verification succeeds, the workflow publishes the verified archive under the `beta` tag using OIDC, without an npm token. Run `npm view @tsuifuda/drizzle dist-tags` and confirm that `beta` points to the intended version.

The npm package does not include the Lab or test files. Creating a GitHub Release is optional and does not publish the package to npm.
