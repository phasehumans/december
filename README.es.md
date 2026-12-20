<p align="center">
  <img src="./apps/web/assets/logo.svg" alt="december" width="80" height="80" />
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">简体中文</a> | <a href="README.ja.md">日本語</a> | <a href="README.ko.md">한국어</a> | <b>Español</b> | <a href="README.ru.md">Русский</a> | <a href="README.mr.md">मराठी</a>
</p>

December es un agente de programación con su propio ordenador. Lee tu código, escribe cambios y ejecuta comandos. Úsalo en tu terminal o en tu navegador con [December Cloud](https://app.trydecember.com).

<p align="center">
  <img src="./apps/docs/public/illustrations/readme.png" alt="December in a web browser, in a terminal and on a phone" width="100%"/>
</p>

- **Usa cualquier modelo.** Vincula un plan que ya pagas (Claude, ChatGPT, GitHub Copilot, Gemini o Amazon Q Developer) o usa tus propias claves de API de más de 40 proveedores. También puedes comprar créditos de December.
- **Su propia computadora.** En December Cloud, cada sesión tiene un escritorio Linux con Chrome. December ejecuta tu app y hace clic por ella. Tú lo ves en vivo, en modo solo visualización.
- **Deshaz cualquier turno.** December guarda tus archivos en cada turno. Ejecuta `/rewind` para volver atrás.
- **Empieza desde GitHub.** Comenta en un issue o en un pull request y December empieza a trabajar.
- **Divide las tareas grandes.** Los agentes auxiliares trabajan en subtareas al mismo tiempo.
- **Añade tus propias herramientas.** Usa skills, hooks, plugins y servidores MCP.

### Primeros pasos

1. Instala la CLI:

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

2. Ve al directorio de tu proyecto y ejecuta `december`.

3. Escribe `/login` para conectar un modelo. Después, dile a December qué hacer.

Lee la [documentación](https://trydecember.com/docs/) para saber más.

### Comentarios y errores

Si encuentras un error o quieres una función nueva, [abre un issue](https://github.com/phasehumans/december/issues) o escribe a [team@trydecember.com](mailto:team@trydecember.com).
