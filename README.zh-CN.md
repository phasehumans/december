<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<h1 align="center">December</h1>

<p align="center">
  <a href="README.md">English</a> | <b>简体中文</b> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.es.md">Español</a> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December 是一个更好的编程智能体。它读取你的代码、编写修改并运行命令。你可以在终端中使用，也可以在浏览器中通过 [December Cloud](https://app.trydecember.com) 使用。

<p align="center">
  <img src="./apps/docs/public/illustrations/readme.png" alt="December in a web browser, in a terminal and on a phone" width="100%"/>
</p>

- **支持任意模型。** 可以关联你已付费的套餐（Claude、ChatGPT、GitHub Copilot、Gemini 或 Amazon Q Developer），或使用来自 40 多家服务商的 API 密钥。你也可以购买 December 额度。
- **在云端工作。** 每个会话都在沙箱中运行，并提供应用的实时预览。
- **撤销任意一轮。** December 在每一轮都会保存你的文件。运行 `/rewind` 即可回退。
- **从 GitHub 开始。** 在 Issue 或 Pull Request 中评论，December 就会开始工作。
- **拆分大任务。** 辅助智能体同时处理子任务。
- **添加你自己的工具。** 使用 Skills、Hooks、插件和 MCP 服务器。

### 快速上手

1. 安装 CLI：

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

2. 进入你的项目目录并运行 `december`。

3. 输入 `/login` 连接一个模型，然后告诉 December 要做什么。

更多内容请阅读[文档](https://trydecember.com/docs/)：[快速上手](https://trydecember.com/docs/quickstart/)、[CLI 参考](https://trydecember.com/docs/cli/)、[模型服务商](https://trydecember.com/docs/integrations/)和[安全](https://trydecember.com/docs/security/)。

### 反馈与问题报告

发现问题或有功能建议？欢迎[提交 Issue](https://github.com/phasehumans/december/issues) 或发送邮件至 [team@trydecember.com](mailto:team@trydecember.com)。
