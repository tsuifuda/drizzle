# Publish an npm beta

[日本語](RELEASE.ja.md)

Use a release commit on `main` with matching versions in `package.json` and `package-lock.json`. Tag that commit (first beta: `v0.1.0-beta.1`) and push the tag. Lab and test files are not shipped.

1. Open **Actions → Publish npm beta → Run workflow**, select `main`, enter the tag, and leave **publish** unchecked. The workflow tests the selected commit and the packed consumer package, then uploads the tested archive. A failed check blocks publication.
2. If this is a new package and npm does not yet offer its Trusted Publisher settings, download and extract the verified artifact, then publish that exact archive once with your npm account and its two-factor authentication:

   ```sh
   # Run from the directory with the downloaded and extracted archive.
   npm publish ./tsuifuda-drizzle-0.1.0-beta.1.tgz --registry https://registry.npmjs.org/ --access public --tag beta --ignore-scripts
   ```

   Skip this if the version is already published. The first upload does not make it the `latest` release.
3. In GitHub, create the `npm-release` environment and limit it to the `main` branch. In the npm package's [Trusted Publisher settings](https://docs.npmjs.com/trusted-publishers/), select GitHub Actions. Set organization `tsuifuda`, repository `drizzle`, workflow filename `publish-npm-beta.yml`, and environment `npm-release`. Allow `npm publish`. Configure this when the next unpublished beta is ready: npm requires the first trusted publish within two days of setup.
4. For later beta tags, run the same workflow from `main` with **publish** checked. It publishes only the verified archive, using OIDC without an npm token. Confirm the expected version on npm under **beta**.

A GitHub Release description is optional. Creating one does not trigger npm publishing.
