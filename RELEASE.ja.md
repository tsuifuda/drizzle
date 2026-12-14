# npm にベータ版を公開する

[English](RELEASE.md)

`main` 上の公開対象コミットで、`package.json` と `package-lock.json` のバージョンを揃えます。そのコミットにタグを付け（初回は `v0.1.0-beta.1`）、タグをプッシュします。Lab とテスト用ファイルは npm に含まれません。

1. GitHub の **Actions → Publish npm beta → Run workflow** で `main` を選び、タグを入力し、**publish** はオフのまま実行します。タグの内容をテストし、配布パッケージを実際にインストールして確認した後、検証済みのアーカイブが成果物に出ます。テストに失敗したら公開されません。
2. 初めて公開するパッケージで npm に Trusted Publisher の設定がまだ出ない場合は、検証済みの成果物をダウンロード・展開し、そのアーカイブを npm アカウントの二段階認証で一度だけ公開します。

   ```sh
   # ダウンロードして展開したアーカイブのあるディレクトリで実行
   npm publish ./tsuifuda-drizzle-0.1.0-beta.1.tgz --registry https://registry.npmjs.org/ --access public --tag beta --ignore-scripts
   ```

   既に公開済みのバージョンには実行しません。初回も `latest` には付けません。
3. GitHub で `npm-release` 環境を作り、利用を `main` ブランチに限定します。npm のパッケージにある [Trusted Publisher 設定](https://docs.npmjs.com/trusted-publishers/)で GitHub Actions を選び、組織を `tsuifuda`、リポジトリを `drizzle`、ワークフロー名を `publish-npm-beta.yml`、環境を `npm-release` にします。`npm publish` を許可します。未公開の次のベータが用意できてから設定してください。npm は設定から2日以内に最初の公開成功を要求します。
4. 次のベータは同じワークフローを `main` から開き、**publish** をオンにして実行します。npm トークンは不要で、検証済みアーカイブだけを公開します。npm の **beta** に想定したバージョンが付いたことを確認します。

GitHub Releases の説明欄は任意です。GitHub Release を作るだけでは npm に公開されません。
