/**
 * The fixed set of screen tasks of the screen benchmark (apps/worker/scripts/screen-bench.md). Each task
 * has a prompt for the agent, a setup and one check. The setup and the check are bash and
 * run in the sandbox as `user`; the check passes with exit code 0.
 *
 * `solve` reaches the end state with no screen. Only the run without a model uses it: it
 * proves that the check can pass and that it does not pass before the work.
 */

export const BENCH_DIR = '/home/user/bench'
const SERVER_PORT = 8765
const SERVER_URL = `http://127.0.0.1:${SERVER_PORT}`

export type ScreenTask = {
    id: string
    /** what the task tries, for the report */
    about: string
    prompt: string
    setup: string
    check: string
    solve: string
    /** apt packages that the template does not have */
    packages?: string[]
    /** the app gives assistive tools little or nothing to read (a canvas) */
    poorTree?: boolean
}

/** the environment of the desktop (DISPLAY, D-Bus), as december-open reads it */
const DESKTOP_ENV =
    'export DISPLAY=:0; [ -f /tmp/december-screen/env ] && . /tmp/december-screen/env'

/** waits up to 20 s for a window with $1 in its title */
const WAIT_WINDOW =
    '_window() { for _ in $(seq 1 100); do wmctrl -l | grep -qi -- "$1" && return 0; sleep 0.2; done; echo "no window: $1"; return 1; }'

/**
 * Closes what a task before left open, so each task starts from the same screen. Only the
 * apps of the tasks: the desktop and its bar stay. The [x] in a pattern keeps `pkill -f`
 * from matching the bash that runs this command: its own command line has the pattern.
 */
export const CLEANUP_COMMAND = [
    DESKTOP_ENV,
    'pkill -x mousepad',
    "pkill -f '[s]office.bin'",
    `pkill -f '${BENCH_DIR}/[c]hrome'`,
    `pkill -f '${BENCH_DIR}/[s]erver.py'`,
    'sleep 0.5',
    `rm -rf ${BENCH_DIR}`,
    `mkdir -p ${BENCH_DIR}`,
    'exit 0',
].join('\n')

/**
 * A small web server for the two tasks in Chrome: a page with a file input, a page with a
 * canvas, and the two places they send to. What it gets is written to files for the check.
 */
const SERVER_PY = `
import http.server, os, sys
ROOT = '${BENCH_DIR}'
UPLOAD = """<!doctype html><title>Upload test</title>
<body style="font: 18px sans-serif; margin: 60px">
<h1>Upload test</h1>
<p><input type="file" id="file"></p>
<p><button id="send" style="font-size: 18px; padding: 8px 24px">Upload</button></p>
<p id="state">No file sent.</p>
<script>
document.getElementById('send').onclick = async () => {
  const file = document.getElementById('file').files[0]
  if (!file) { document.getElementById('state').textContent = 'Choose a file first.'; return }
  await fetch('/upload', { method: 'POST', headers: { 'X-Name': file.name }, body: file })
  document.getElementById('state').textContent = 'Uploaded ' + file.name
}
</script>"""
CANVAS = """<!doctype html><title>Canvas test</title>
<body style="margin: 0; background: #f4f4f4">
<canvas id="c" width="900" height="560"></canvas>
<script>
const c = document.getElementById('c'), g = c.getContext('2d')
const first = [['Archive', 60, 80, '#8a6d3b'], ['Deploy', 520, 300, '#2e7d32'], ['Delete', 300, 120, '#b23b3b'], ['Export', 120, 380, '#3b5bb2']]
const second = [['Cancel', 180, 240, '#666666'], ['Confirm', 560, 110, '#2e7d32']]
let boxes = first
const draw = () => {
  g.fillStyle = '#f4f4f4'; g.fillRect(0, 0, c.width, c.height)
  for (const [name, x, y, color] of boxes) {
    g.fillStyle = color; g.fillRect(x, y, 200, 90)
    g.fillStyle = '#ffffff'; g.font = '26px sans-serif'; g.fillText(name, x + 40, y + 54)
  }
}
c.onclick = async (event) => {
  const hit = boxes.find(([, x, y]) => event.offsetX >= x && event.offsetX < x + 200 && event.offsetY >= y && event.offsetY < y + 90)
  if (!hit) return
  await fetch('/pick', { method: 'POST', body: hit[0] })
  boxes = hit[0] === 'Deploy' ? second : []
  draw()
}
draw()
</script>"""
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def page(self, text):
        body = text.encode()
        self.send_response(200); self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        self.page(CANVAS if self.path.startswith('/canvas') else UPLOAD)
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        if self.path == '/upload':
            name = os.path.basename(self.headers.get('X-Name') or 'file')
            os.makedirs(ROOT + '/out', exist_ok=True)
            open(ROOT + '/out/' + name, 'wb').write(body)
        elif self.path == '/pick':
            open(ROOT + '/picks.txt', 'ab').write(body + b'\\n')
        self.send_response(204); self.end_headers()
http.server.ThreadingHTTPServer(('127.0.0.1', ${SERVER_PORT}), Handler).serve_forever()
`

/** writes the server and starts it; fails when it does not answer */
export const SERVER_START_COMMAND = [
    `cat > ${BENCH_DIR}/server.py <<'DECEMBER_BENCH_PY'${SERVER_PY}DECEMBER_BENCH_PY`,
    `setsid -f python3 ${BENCH_DIR}/server.py >/dev/null 2>&1 </dev/null`,
    `for _ in $(seq 1 50); do curl -s -o /dev/null ${SERVER_URL}/ && break; sleep 0.2; done`,
    `curl -s -o /dev/null ${SERVER_URL}/ || { echo 'the test server did not start'; exit 1; }`,
].join('\n')

/** starts the server and Chrome on one of its pages: `_chrome <path> <window title>` */
const CHROME_SETUP = [
    DESKTOP_ENV,
    WAIT_WINDOW,
    SERVER_START_COMMAND,
    // its own profile: the agent's kept browser and its sign-ins are not touched
    `_chrome() { setsid -f chromium --no-sandbox --no-first-run --no-default-browser-check --disable-gpu --user-data-dir=${BENCH_DIR}/chrome --window-size=1000,700 --window-position=10,40 "${SERVER_URL}$1" >/dev/null 2>&1 </dev/null; _window "$2"; }`,
].join('\n')

const NOTES = `${BENCH_DIR}/notes.txt`
const BUDGET = `${BENCH_DIR}/budget.ods`
const MOUSEPAD_VIEW = 'org.xfce.mousepad.preferences.view'

/** content.xml of the sheet has the value $1 */
const SHEET_HAS = (value: string) =>
    `python3 -c "import sys, zipfile; sys.exit(0 if 'office:value=\\"${value}\\"' in zipfile.ZipFile('${BUDGET}').read('content.xml').decode() else 1)"`

const CSV_TO_ODS = `soffice -env:UserInstallation=file:///tmp/december-bench-convert --headless --convert-to ods --outdir ${BENCH_DIR} ${BENCH_DIR}/budget.csv >/dev/null 2>&1`

export const SCREEN_TASKS: ScreenTask[] = [
    {
        id: 'file-picker-upload',
        about: 'a file picker of a web page',
        prompt: `Chrome shows the page "Upload test". Upload the file ${BENCH_DIR}/in/report-2026.txt with it: choose the file in the file picker, then press Upload. Stop when the page says that it is uploaded.`,
        setup: [
            CHROME_SETUP,
            `mkdir -p ${BENCH_DIR}/in`,
            `printf 'report of 2026 %s\\n' "$RANDOM$RANDOM" > ${BENCH_DIR}/in/report-2026.txt`,
            `printf 'report of 2025\\n' > ${BENCH_DIR}/in/report-2025.txt`,
            `printf 'notes\\n' > ${BENCH_DIR}/in/notes.txt`,
            `_chrome / 'Upload test'`,
        ].join('\n'),
        check: `cmp -s ${BENCH_DIR}/in/report-2026.txt ${BENCH_DIR}/out/report-2026.txt`,
        solve: `curl -s -X POST -H 'X-Name: report-2026.txt' --data-binary @${BENCH_DIR}/in/report-2026.txt ${SERVER_URL}/upload`,
    },
    {
        id: 'editor-find-replace',
        about: 'a form in a desktop app (the Find and Replace dialog of Text Editor)',
        prompt: `Text Editor shows ${NOTES}. With Search > Find and Replace, replace every "draft" with "final". Then save the file.`,
        setup: [
            DESKTOP_ENV,
            WAIT_WINDOW,
            `printf '%s\\n' 'The draft plan is here.' 'Send the draft to the team.' 'No other word changes.' 'This draft is the last one.' > ${NOTES}`,
            `december-open text-editor ${NOTES} >/dev/null 2>&1`,
            `_window 'notes.txt'`,
        ].join('\n'),
        check: `! grep -q draft ${NOTES} && [ "$(grep -o final ${NOTES} | wc -l)" = 3 ] && grep -q 'No other word changes.' ${NOTES}`,
        solve: `sed -i 's/draft/final/g' ${NOTES}`,
    },
    {
        id: 'editor-settings',
        about: 'a settings change in several steps (two settings on two tabs of Preferences)',
        prompt: 'Text Editor is open. In Edit > Preferences, turn on "Show line numbers", and set the tab width to 4. Then close the Preferences window.',
        setup: [
            DESKTOP_ENV,
            WAIT_WINDOW,
            `gsettings reset ${MOUSEPAD_VIEW} show-line-numbers`,
            `gsettings set ${MOUSEPAD_VIEW} tab-width 8`,
            `printf 'one\\n\\ttwo\\n' > ${BENCH_DIR}/settings.txt`,
            `december-open text-editor ${BENCH_DIR}/settings.txt >/dev/null 2>&1`,
            `_window 'settings.txt'`,
        ].join('\n'),
        check: [
            DESKTOP_ENV,
            `[ "$(gsettings get ${MOUSEPAD_VIEW} show-line-numbers)" = true ] && [ "$(gsettings get ${MOUSEPAD_VIEW} tab-width | grep -o '[0-9]*$')" = 4 ]`,
        ].join('\n'),
        solve: [
            DESKTOP_ENV,
            `gsettings set ${MOUSEPAD_VIEW} show-line-numbers true && gsettings set ${MOUSEPAD_VIEW} tab-width 4`,
        ].join('\n'),
    },
    {
        id: 'libreoffice-edit',
        about: 'an edit of a spreadsheet in LibreOffice Calc',
        prompt: `LibreOffice Calc shows ${BUDGET}. Change the amount of Travel (cell B3) to 4200. Then save the file in the same format (Keep Current Format).`,
        packages: ['libreoffice-calc', 'libreoffice-gtk3'],
        setup: [
            DESKTOP_ENV,
            WAIT_WINDOW,
            `printf '%s\\n' 'Item,Amount' 'Rent,1800' 'Travel,350' 'Food,600' > ${BENCH_DIR}/budget.csv`,
            `${CSV_TO_ODS}; [ -s ${BUDGET} ] || { echo 'LibreOffice did not make the sheet'; exit 1; }`,
            `setsid -f soffice --calc --norestore --nologo --nofirststartwizard ${BUDGET} >/dev/null 2>&1 </dev/null`,
            `_window 'budget.ods'`,
        ].join('\n'),
        check: `${SHEET_HAS('4200')} && ${SHEET_HAS('1800')}`,
        // an open sheet is locked and cannot be written over, so LibreOffice closes first
        solve: [
            `pkill -f '[s]office.bin'`,
            `for _ in $(seq 1 50); do pgrep -f '[s]office.bin' >/dev/null || break; sleep 0.2; done`,
            `rm -f ${BENCH_DIR}/.~lock.budget.ods#`,
            `sed -i 's/Travel,350/Travel,4200/' ${BENCH_DIR}/budget.csv && ${CSV_TO_ODS}`,
        ].join('\n'),
    },
    {
        id: 'canvas-buttons',
        about: 'an app with a poor accessibility tree (buttons painted on a canvas)',
        poorTree: true,
        prompt: 'Chrome shows the page "Canvas test" with coloured boxes. Click the box "Deploy". New boxes come: click "Confirm". Stop when no boxes are left.',
        setup: [CHROME_SETUP, `rm -f ${BENCH_DIR}/picks.txt`, `_chrome /canvas 'Canvas test'`].join(
            '\n'
        ),
        check: `[ "$(tr '\\n' ' ' < ${BENCH_DIR}/picks.txt)" = 'Deploy Confirm ' ]`,
        solve: `curl -s -X POST --data-binary Deploy ${SERVER_URL}/pick && curl -s -X POST --data-binary Confirm ${SERVER_URL}/pick`,
    },
]

/** installs the apt packages of the tasks (the image has no apt lists) */
export const installCommand = (packages: string[]): string =>
    `sudo apt-get update -qq >/dev/null 2>&1; sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends ${packages.join(' ')} >/dev/null 2>&1 || { echo 'apt-get install failed: ${packages.join(' ')}'; exit 1; }`
