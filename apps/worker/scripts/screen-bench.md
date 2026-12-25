# Screen benchmark

This page helps you measure how fast the agent uses the screen of its computer, and test one change at a time.

The benchmark runs a fixed set of screen tasks on a real E2B computer with a real model. It uses the real `computer` tool and the real agent loop. It writes one json file and one markdown table for each run.

**A run costs money:** the model calls, and the E2B computer for the time of the run. The command does not start a model run without `--max-cost`.

## Before you start

1. Go to `apps/worker`.
2. Make sure that `.env` at the repository root has `E2B_API_KEY`, `E2B_TEMPLATE` (the `december-dev` template) and the key of the provider (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GEMINI_API_KEY`).

Each command below starts with this prefix:

```bash
bunx --bun dotenv-cli -e ../../.env -- bun scripts/screen-bench.ts
```

## The tasks

| Task                  | What the agent does                                                      |
| --------------------- | ------------------------------------------------------------------------ |
| `file-picker-upload`  | Picks a file in the file picker of a web page, then uploads it.          |
| `editor-find-replace` | Fills in the Find and Replace dialog of Text Editor, then saves.         |
| `editor-settings`     | Changes two settings on two tabs of the Text Editor preferences.         |
| `libreoffice-edit`    | Changes one cell in LibreOffice Calc, then saves.                        |
| `canvas-buttons`      | Clicks buttons that are painted on a canvas (a poor accessibility tree). |

Each task has a prompt, a setup and one check. The setup and the check run in the computer. The check decides pass or fail. The tasks are in `apps/worker/src/screen-bench/tasks.ts`.

`libreoffice-edit` installs LibreOffice first. That takes some minutes of computer time.

## Step 1: check the tasks, with no model

```bash
<prefix> --no-model
```

This run calls no model. For each task it runs the setup, takes one screenshot with the real tool, reaches the end state with a shell command, and runs the check. It costs only the E2B computer for some minutes.

Go on only when every task says `ok`. If a task does not, fix its setup or its check first. The numbers of a broken task mean nothing.

## Step 2: the base run

```bash
<prefix> --model <model> --max-cost 3 --label base
```

- `--max-cost` is in dollars. It has no default. The run stops when the model calls reach it, and the tasks that are left do not start.
- The model must read images, and its price must be in the price table. If not, the command stops before it starts a computer.
- The files go to `apps/worker/screen-bench-results/` (not in git). Use `--out <folder>` for another place.
- The computer is deleted at the end of the run, also after an error.

Run the base two or three times. Model answers change from run to run, so one run is not a base.

## Step 3: one switch, then compare

Change one switch for each run, and keep the same model:

```bash
<prefix> --model <model> --max-cost 3 --label quality-60 --quality 60
<prefix> --compare screen-bench-results/<base>.json screen-bench-results/<quality-60>.json
```

| Switch                                          | Default  | What it tests                                                            |
| ----------------------------------------------- | -------- | ------------------------------------------------------------------------ |
| `--settle still\|fixed`                         | `still`  | `fixed` waits the whole 400 ms (1500 ms for `open_app`) after an action. |
| `--quality <30-95>`                             | `80`     | The JPEG quality of the screenshot.                                      |
| `--screenshot-tool import\|ffmpeg\|maim\|scrot` | `import` | A faster program for the screenshot.                                     |
| `--actions on\|off`                             | `on`     | `off`: the tool takes one action for each call.                          |

Other options: `--task <id>` (one task; give it again for more), `--provider`, `--task-timeout <seconds>`, `--max-turns <count>`.

`maim` and `scrot` are not in the template: the command installs the one you ask for at the start of the run. They cannot scale a picture, so on a screen larger than 1280x800 `import` takes the picture. `ffmpeg` is in the template and scales. If the report says "import took the picture", the faster program was not used and the run measured `import`.

## How to read the report

For each task: pass or fail, the steps (calls of the `computer` tool), the model calls, the time, and the sums of three times. The json file has the same three times for each step:

- **model**: the model calls that led to the step.
- **input to still screen**: the action in the computer, and the wait until the screen stops changing.
- **capture and send**: the screenshot, and its way from the computer to the worker.

The report also gives the bytes of the pictures, an estimate of their tokens, the input tokens and the cost.

- The picture tokens are an estimate: width x height / 750. They change with the size of the picture, not with the JPEG quality. A lower quality makes the picture smaller to send, not cheaper to read.
- The benchmark has its own short prompt and only the `computer` tool. So the model times are lower than in a real session. Compare two benchmark runs, not a benchmark run and a session.
- The steps do not go to a Computer tab, so the time of the step reports is not in these numbers.

## What to turn on after which result

Keep a change only if the compare says "The pass rate is the same or better" on at least two runs of each side.

| Result of the compare                                                             | What to do                                                        |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `--quality 60`: same pass rate, smaller pictures or a lower "capture and send"    | Set `COMPUTER_JPEG_QUALITY=60` on the worker.                     |
| `--screenshot-tool ffmpeg`: same pass rate, lower "capture and send", no fallback | Set `COMPUTER_SCREENSHOT_TOOL=ffmpeg` on the worker.              |
| `--screenshot-tool maim` or `scrot` wins                                          | Add the package to the template, build it, then set the variable. |
| `--settle fixed` has a better pass rate than `still`                              | Set `COMPUTER_SETTLE=fixed` on the worker, and open an issue.     |
| `--settle fixed` has the same pass rate and is slower                             | Change nothing: the still wait is the default.                    |
| `--actions off` has a better pass rate than `on`                                  | Open an issue: there is no worker switch for it.                  |
| "model" is still most of the time of a step                                       | Plan the small fast screen model (#667 part 4).                   |
| `canvas-buttons` passes, and the editor tasks need many steps                     | Plan the accessibility tree (#667 part 3).                        |

The three worker variables are read when a run starts. A value the worker does not know is not used. With no variable set, the tool works as it does today.

The quality is one value for both pictures: the one the model reads and the one in the Computer tab. Look at the Computer tab once at the lower quality before you keep it.
