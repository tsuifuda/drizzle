# ベータ版のリリース手順

[English](RELEASE.md)

この手順はパッケージのメンテナー向けです。利用者は [インストール手順](README.ja.md#インストール)を参照してください。[最初のベータ版 `0.1.0-beta.1`](https://www.npmjs.com/package/@tsuifuda/drizzle/v/0.1.0-beta.1) は公開済みです。公開済みのバージョンは再公開できません。

## 公開するバージョンを準備する

1. `package.json` と `package-lock.json` のバージョンを揃え、`main` に反映します。
2. 対象コミットにバージョンと一致するタグ（例：`v0.1.0-beta.2`）を付け、タグをプッシュします。
3. GitHub の **Actions → Publish npm beta → Run workflow** で `main` と対象タグを選び、**publish** をオフにしたまま実行します。ワークフローはタグが指すコミットをテストし、配布用パッケージを別のプロジェクトにインストールして動作を確認します。成功すると、実行結果の **Artifacts** に検証済みの `.tgz` が表示されます。

## Trusted Publisher を設定する（未設定の場合のみ）

GitHub で `npm-release` 環境を作り、使用できるブランチを `main` に限定します。npm の [Trusted Publisher 設定](https://docs.npmjs.com/trusted-publishers/)で GitHub Actions を選び、組織を `tsuifuda`、リポジトリを `drizzle`、ワークフローのファイル名を `publish-npm-beta.yml`、環境を `npm-release` に設定します。`npm publish` を許可してください。

## npm に公開する

同じワークフローを `main` から開き、同じタグを指定して **publish** をオンにします。検証が成功した場合に限り、ワークフローが npm トークンを使わず、検証済みのアーカイブを `beta` タグで公開します。公開後に `npm view @tsuifuda/drizzle dist-tags` を実行し、`beta` が意図したバージョンを指していることを確認します。

Lab とテスト用ファイルは npm パッケージに含まれません。GitHub Release の作成は任意で、それだけでは npm に公開されません。
