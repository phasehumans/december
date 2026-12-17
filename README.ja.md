<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<h1 align="center">December</h1>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <b>日本語</b> | <a href="README.ko.md">한국어</a> | <a href="README.es.md">Español</a> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December はより優れたコーディングエージェントです。コードを読み、変更を書き、コマンドを実行します。ターミナルでも、ブラウザの [December Cloud](https://app.trydecember.com) でも使えます。

<p align="center">
  <img src="./apps/docs/public/illustrations/readme.png" alt="December in a web browser, in a terminal and on a phone" width="100%"/>
</p>

- **どのモデルでも使えます。** 契約中のプラン（Claude、ChatGPT、GitHub Copilot、Gemini、Amazon Q Developer）を連携するか、40 以上のプロバイダーの API キーを使えます。December クレジットを購入することもできます。
- **クラウドで作業できます。** 各セッションはサンドボックスで動き、アプリのライブプレビューを表示します。
- **どのターンでも元に戻せます。** December はターンごとにファイルを保存します。戻すには `/rewind` を実行します。
- **GitHub から始められます。** Issue やプルリクエストにコメントすると、December が作業を始めます。
- **大きなタスクを分割できます。** 補助エージェントがサブタスクを同時に進めます。
- **自分のツールを追加できます。** スキル、フック、プラグイン、MCP サーバーを使えます。

### クイックスタート

1. CLI をインストールします：

    macOS, Linux, WSL:

    ```bash
    curl -fsSL https://trydecember.com/install.sh | bash
    ```

    Windows:

    ```powershell
    irm https://trydecember.com/install.ps1 | iex
    ```

    npm:

    ```bash
    npm install -g @trydecember/cli
    ```

2. プロジェクトのディレクトリに移動して `december` を実行します。

3. `/login` と入力してモデルを接続し、December にやりたいことを伝えます。

詳しくは[ドキュメント](https://trydecember.com/docs/)をご覧ください：[クイックスタート](https://trydecember.com/docs/quickstart/)、[CLI リファレンス](https://trydecember.com/docs/cli/)、[モデルプロバイダー](https://trydecember.com/docs/integrations/)、[セキュリティ](https://trydecember.com/docs/security/)。

### フィードバック & バグ報告

バグを見つけた場合や機能のご要望は、[Issue を作成](https://github.com/phasehumans/december/issues)するか、[team@trydecember.com](mailto:team@trydecember.com) までメールでお知らせください。
