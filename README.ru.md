<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<h1 align="center">December</h1>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <a href="README.es.md">Español</a> | <b>Русский</b> | <a href="README.mr.md">मराठी</a>
</p>

December является более совершенным агентом для программирования. Он читает ваш код, вносит изменения и выполняет команды. Используйте его в терминале или в браузере с [December Cloud](https://app.trydecember.com).

<p align="center">
  <img src="./apps/docs/public/illustrations/readme.png" alt="December in a web browser, in a terminal and on a phone" width="100%"/>
</p>

- **Любая модель.** Подключите подписку, за которую вы уже платите (Claude, ChatGPT, GitHub Copilot, Gemini или Amazon Q Developer), или используйте свои API-ключи от более чем 40 провайдеров. Также можно купить кредиты December.
- **Работа в облаке.** Каждая сессия работает в песочнице с живым предпросмотром приложения.
- **Отмена любого хода.** December сохраняет ваши файлы на каждом ходу. Чтобы вернуться назад, выполните `/rewind`.
- **Запуск из GitHub.** Оставьте комментарий к issue или pull request, и December начнёт работу.
- **Разделение больших задач.** Вспомогательные агенты выполняют подзадачи одновременно.
- **Свои инструменты.** Используйте скиллы, хуки, плагины и MCP-серверы.

### Начало работы

1. Установите CLI:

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

2. Перейдите в каталог вашего проекта и запустите `december`.

3. Введите `/login`, чтобы подключить модель. Затем скажите December, что сделать.

Подробнее читайте в [документации](https://trydecember.com/docs/): [Быстрый старт](https://trydecember.com/docs/quickstart/), [Справочник по CLI](https://trydecember.com/docs/cli/), [Провайдеры моделей](https://trydecember.com/docs/integrations/) и [Безопасность](https://trydecember.com/docs/security/).

### Обратная связь и ошибки

Нашли ошибку или хотите новую функцию? [Создайте issue](https://github.com/phasehumans/december/issues) или напишите на [team@trydecember.com](mailto:team@trydecember.com).
