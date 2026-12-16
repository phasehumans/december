<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <b>日本語</b> | <a href="README.ko.md">한국어</a> | <a href="README.es.md">Español</a> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December はより優れたコーディングエージェントです。コードを読み、変更を書き、コマンドを実行します。ターミナルでも、クラウド（[trydecember.com](https://trydecember.com)）でも使えます。

<p align="center">
  <img src="https://trydecember.com/illustrations/web.png?v=2" alt="December Cloud running in a web browser" width="100%"/>
</p>

<p align="center">
  <img src="https://trydecember.com/illustrations/terminal.png?v=2" alt="December running in a terminal" width="100%"/>
</p>

- どのモデルでも使えます。契約中のプラン（Claude、ChatGPT、GitHub Copilot、Gemini）を連携するか、December にサインインするか、40 以上のプロバイダーの API キーを使えます。
- クラウドで実行できます。December Cloud はプロジェクトをサンドボックスで実行し、アプリのライブプレビューを表示します。
- 大きなタスクを分割できます。December はサブタスクを複数の補助エージェントに同時に任せられます。
- ツールを追加できます。スキルで作業手順を教え、MCP でツールを接続できます。

### クイックスタート

1. CLI をインストールします：

```bash
# macOS, Linux, WSL
curl -fsSL https://trydecember.com/install.sh | bash

# Windows (PowerShell)
irm https://trydecember.com/install.ps1 | iex

# npm (Node.js 18 or later)
npm install -g @trydecember/cli
```

2. プロジェクトのディレクトリに移動して `december` を実行します。

3. `/login` と入力してモデルを接続し、December にやりたいことを伝えます。

詳しくは[ドキュメント](https://trydecember.com/docs)をご覧ください。

### フィードバック & バグ報告

バグを見つけた場合や機能のご要望は、[Issue を作成](https://github.com/phasehumans/december/issues)するか、[team@trydecember.com](mailto:team@trydecember.com) までメールでお知らせください。
