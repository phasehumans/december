<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<p align="center">
  <a href="README.md">English</a> | <b>简体中文</b> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.es.md">Español</a> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December 是一个更好的编程智能体。它读取你的代码、编写修改并运行命令，可以在终端中使用，也可以在云端 [trydecember.com](https://trydecember.com) 使用。

<p align="center">
  <img src="https://trydecember.com/illustrations/web.png?v=2" alt="December Cloud running in a web browser" width="100%"/>
</p>

<p align="center">
  <img src="https://trydecember.com/illustrations/terminal.png?v=2" alt="December running in a terminal" width="100%"/>
</p>

- 支持任意模型。可以关联你已付费的套餐（Claude、ChatGPT、GitHub Copilot 或 Gemini），登录 December 账号，或使用来自 40 多家服务商的 API 密钥。
- 在云端运行。December Cloud 在沙箱中运行你的项目，并提供应用的实时预览。
- 拆分大任务。December 可以把子任务交给多个辅助智能体同时处理。
- 扩展工具。用 Skills 教会 December 你的工作流程，并通过 MCP 连接外部工具。

### 快速上手

1. 安装 CLI：

```bash
# macOS, Linux, WSL
curl -fsSL https://trydecember.com/install.sh | bash

# Windows (PowerShell)
irm https://trydecember.com/install.ps1 | iex

# npm (Node.js 18 or later)
npm install -g @trydecember/cli
```

2. 进入你的项目目录并运行 `december`。

3. 输入 `/login` 连接一个模型，然后告诉 December 要做什么。

更多内容请阅读[文档](https://trydecember.com/docs)。

### 反馈与问题报告

发现问题或有功能建议？欢迎[提交 Issue](https://github.com/phasehumans/december/issues) 或发送邮件至 [team@trydecember.com](mailto:team@trydecember.com)。
