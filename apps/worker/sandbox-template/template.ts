import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Template } from 'e2b'

/** the playwright the browser runner and the screencast script load in the sandbox */
export const PLAYWRIGHT_VERSION = '1.61.0'

/** the Geist font files (npm package) for the desktop, windows and terminal */
const GEIST_VERSION = '1.10.0'

/** where Chromium lives, readable by every user of the sandbox */
const BROWSERS_PATH = '/opt/ms-playwright'

/**
 * The December desktop (Computer tab): TigerVNC's Xvnc as the X screen and VNC server, the
 * Xfce window manager, top bar and notifications, Thunar, xfce4-terminal, Mousepad,
 * Ristretto, qpdfview, websockify, xdotool and ImageMagick. The desktop itself (wallpaper,
 * icons, right-click menu, dock) is files/bin/december-desktop.
 */
const DESKTOP_PACKAGES = [
    'tigervnc-standalone-server',
    'tigervnc-tools',
    'websockify',
    'xdotool',
    'wmctrl',
    'imagemagick',
    'x11-utils',
    'x11-xserver-utils',
    // ⋯ > Copy from computer reads the clipboard (task K)
    'xclip',
    'xauth',
    'dbus-x11',
    'xfwm4',
    'xfce4-panel',
    'xfce4-genmon-plugin',
    'xfce4-notifyd',
    'libnotify-bin',
    'thunar',
    'gvfs',
    'xfce4-terminal',
    'mousepad',
    'ristretto',
    'qpdfview',
    'python3-gi',
    'python3-gi-cairo',
    'gir1.2-gtk-3.0',
    // the dock reads the open windows with libwnck
    'gir1.2-wnck-3.0',
    'adwaita-icon-theme',
    'librsvg2-common',
    'xdg-utils',
    // screen recordings of the computer tool (DV3-B): x11grab + libx264 into MP4
    'ffmpeg',
]

/** F4: editors for the user's shells; nano is the default (EDITOR, VISUAL) */
const TERMINAL_PACKAGES = ['nano', 'vim-tiny']

/**
 * AP4: 2FA codes for a repo's test login: oathtool --totp -b "$TEST_LOGIN_TOTP".
 * P4: ripgrep (rg) is the search command the agent is told to use, and jq reads JSON.
 */
export const TOOL_PACKAGES = ['oathtool', 'ripgrep', 'jq']

/**
 * P4: the package managers a repository may need next to npm. They are not apt packages:
 * npm installs both for every user (its global bin folder is on PATH for root and `user`).
 */
export const NPM_TOOLS = ['bun@1', 'pnpm@10']

/** a tool that did not install fails the build of the template, not a run weeks later */
export const TOOL_CHECK_COMMAND = 'rg --version && jq --version && bun --version && pnpm --version'

/** F5: the default ls colours with folders anyone can write to (ow, tw) in plain bold blue */
const DIRCOLORS_COMMAND = [
    'dircolors -p',
    "sed -e 's/^OTHER_WRITABLE .*/OTHER_WRITABLE 01;34/' -e 's/^STICKY_OTHER_WRITABLE .*/STICKY_OTHER_WRITABLE 01;34/'",
].join(' | ')

/** the shell settings in files/profile.d, for login shells and every interactive bash */
const SHELL_PROFILE = '/etc/profile.d/december-shell.sh'

const GEIST_FILES = [
    'geist-sans/Geist-Regular.ttf',
    'geist-sans/Geist-Medium.ttf',
    'geist-sans/Geist-SemiBold.ttf',
    'geist-sans/Geist-Bold.ttf',
    'geist-mono/GeistMono-Regular.ttf',
    'geist-mono/GeistMono-Medium.ttf',
    'geist-mono/GeistMono-Bold.ttf',
].map((file) => `/tmp/package/dist/fonts/${file}`)

const here = path.dirname(fileURLToPath(import.meta.url))

/**
 * The sandbox every session starts from (E2B_TEMPLATE). It is E2B's base image (node, python,
 * git, the `user` account) plus playwright and its Chromium, so the agent's browser
 * (browser_action) works, and the December desktop for the Computer tab: `december-screen`,
 * `december-open` and `december-port-icon` in /usr/local/bin.
 */
export const decemberDevTemplate = Template({ fileContextPath: here })
    .fromTemplate('base')
    .setEnvs({ PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH })
    .runCmd(
        [
            `npm install -g playwright@${PLAYWRIGHT_VERSION}`,
            `PLAYWRIGHT_BROWSERS_PATH=${BROWSERS_PATH} npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium`,
            `chmod -R a+rX ${BROWSERS_PATH}`,
            // the worker's commands do not get the template's env, so playwright looks in its
            // default place (~/.cache/ms-playwright): point that at the shared copy, for both users
            `mkdir -p /home/user/.cache /root/.cache`,
            `ln -sfn ${BROWSERS_PATH} /home/user/.cache/ms-playwright`,
            `ln -sfn ${BROWSERS_PATH} /root/.cache/ms-playwright`,
            `chown -h user:user /home/user/.cache /home/user/.cache/ms-playwright`,
            // fonts, so pages in other scripts do not draw as boxes
            'apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-cjk fonts-noto-color-emoji',
            'rm -rf /var/lib/apt/lists/*',
        ],
        { user: 'root' }
    )
    .runCmd(
        [
            'apt-get update',
            `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${DESKTOP_PACKAGES.join(' ')} ${TERMINAL_PACKAGES.join(' ')} ${TOOL_PACKAGES.join(' ')}`,
            'rm -rf /var/lib/apt/lists/*',
            `npm install -g ${NPM_TOOLS.join(' ')}`,
            TOOL_CHECK_COMMAND,
            // Geist, the font of the windows (WL-A), and Geist Mono for the terminal
            `cd /tmp && npm pack geist@${GEIST_VERSION} >/dev/null && tar xzf geist-${GEIST_VERSION}.tgz`,
            'mkdir -p /usr/share/fonts/truetype/geist',
            `cp ${GEIST_FILES.join(' ')} /usr/share/fonts/truetype/geist/`,
            `rm -rf /tmp/package /tmp/geist-${GEIST_VERSION}.tgz`,
            'fc-cache -f >/dev/null',
        ],
        { user: 'root' }
    )
    .copy('files/bin', '/usr/local/bin/', { mode: 0o755 })
    .copy('files/icons/december', '/usr/share/icons/december/')
    .copy('files/themes/december', '/usr/share/themes/december/')
    .copy('files/applications', '/usr/share/applications/')
    .copy('files/xdg', '/etc/xdg/')
    .copy('files/profile.d', '/etc/profile.d/')
    .copy('assets', '/usr/share/backgrounds/december/')
    .runCmd(
        [
            'chmod 755 /usr/local/bin/december-*',
            'chmod -R a+rX /usr/share/icons/december /usr/share/themes/december /usr/share/backgrounds/december /etc/xdg',
            'gtk-update-icon-cache -f /usr/share/icons/december',
            'update-desktop-database /usr/share/applications || true',
            // the computer is called december (RC11-A): user@december in every shell
            "sed -i 's/\\\\u@\\\\h/\\\\u@december/g' /home/user/.bashrc /etc/bash.bashrc /root/.bashrc",
            'mkdir -p /workspace /home/user/Desktop /home/user/Downloads /home/user/.december /home/user/.config',
            'chown -R user:user /workspace /home/user/Desktop /home/user/Downloads /home/user/.december /home/user/.config',
            'chmod 700 /home/user/.december',
            // F4 + F5: nano as the editor and the ls colours, in the Terminal tab (a login
            // shell reads /etc/profile.d) and in xfce4-terminal (bash reads /etc/bash.bashrc).
            // ~/.bashrc reads ~/.dircolors after that, so it holds the same colours
            `chmod 644 ${SHELL_PROFILE}`,
            `echo '[ -r ${SHELL_PROFILE} ] && . ${SHELL_PROFILE}' >> /etc/bash.bashrc`,
            `${DIRCOLORS_COMMAND} > /home/user/.dircolors`,
            'cp /home/user/.dircolors /root/.dircolors',
            'chown user:user /home/user/.dircolors',
            '(update-alternatives --set editor /bin/nano || true)',
        ],
        { user: 'root' }
    )
    .setWorkdir('/workspace')
