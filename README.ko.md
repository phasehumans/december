<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<h1 align="center">December</h1>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | <b>한국어</b> | <a href="README.es.md">Español</a> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December는 더 나은 코딩 에이전트입니다. 코드를 읽고, 변경 사항을 작성하고, 명령을 실행합니다. 터미널에서도, 브라우저의 [December Cloud](https://app.trydecember.com)에서도 사용할 수 있습니다.

<p align="center">
  <img src="./apps/docs/public/illustrations/readme.png" alt="December in a web browser, in a terminal and on a phone" width="100%"/>
</p>

- **어떤 모델이든 사용하세요.** 이미 결제 중인 플랜(Claude, ChatGPT, GitHub Copilot, Gemini, Amazon Q Developer)을 연결하거나, 40개 이상 제공업체의 API 키를 사용하세요. December 크레딧을 구매할 수도 있습니다.
- **클라우드에서 작업하세요.** 각 세션은 샌드박스에서 실행되며 앱의 실시간 미리보기를 보여 줍니다.
- **어떤 턴이든 되돌리세요.** December는 턴마다 파일을 저장합니다. 되돌리려면 `/rewind`를 실행하세요.
- **GitHub에서 시작하세요.** 이슈나 풀 리퀘스트에 댓글을 달면 December가 작업을 시작합니다.
- **큰 작업을 나누세요.** 보조 에이전트가 하위 작업을 동시에 처리합니다.
- **나만의 도구를 추가하세요.** 스킬, 훅, 플러그인, MCP 서버를 사용하세요.

### 시작하기

1. CLI를 설치합니다:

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

2. 프로젝트 디렉터리로 이동한 후 `december`를 실행합니다.

3. `/login`을 입력해 모델을 연결한 다음, December에게 할 일을 알려 주세요.

자세한 내용은 [문서](https://trydecember.com/docs/)를 참고하세요: [빠른 시작](https://trydecember.com/docs/quickstart/), [CLI 레퍼런스](https://trydecember.com/docs/cli/), [모델 제공업체](https://trydecember.com/docs/integrations/), [보안](https://trydecember.com/docs/security/).

### 피드백 & 버그 제보

버그를 발견했거나 원하는 기능이 있다면 [이슈를 등록](https://github.com/phasehumans/december/issues)하거나 [team@trydecember.com](mailto:team@trydecember.com)으로 이메일을 보내 주세요.
