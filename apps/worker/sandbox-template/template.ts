import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { Template } from 'e2b'

/** the playwright the browser runner and the screencast script load in the sandbox */
export const PLAYWRIGHT_VERSION = '1.61.0'

/** the Geist font files (npm package) for the desktop, windows and terminal */
const GEIST_VERSION = '1.10.0'

/** the Ubuntu release of the computer (LB2-B): the official ubuntu image of Docker Hub */
export const UBUNTU_VERSION = '24.04'

/**
 * Node.js from nodejs.org, unpacked into /usr/local as E2B's base image has it, so npm's
 * global folder stays /usr/local/lib/node_modules and its programs stay in /usr/local/bin.
 * The same major version as before the move to Ubuntu.
 */
export const NODE_VERSION = '20.20.2'

/**
 * What E2B's base image (Debian, python 3.11, node 20) gave and the plain Ubuntu image does
 * not: the shell tools the scripts in files/bin use (ps, pgrep, ss, iptables, curl, sudo),
 * time zones for `december-screen start --tz`, git and gh, a C toolchain with the usual
 * headers for npm and pip packages that compile, and Ubuntu's own Python 3.12 as `python`.
 */
const BASE_PACKAGES = [
    'ca-certificates',
    'curl',
    'wget',
    'gnupg',
    'git',
    'gh',
    'openssh-client',
    'sudo',
    'procps',
    'psmisc',
    'iproute2',
    'iputils-ping',
    'iptables',
    'netbase',
    'tzdata',
    'less',
    'file',
    'patch',
    'unzip',
    'zip',
    'bzip2',
    'xz-utils',
    'build-essential',
    'pkg-config',
    'autoconf',
    'automake',
    'libtool',
    'python3',
    'python3-pip',
    'python3-venv',
    'python3-dev',
    'python-is-python3',
    'libssl-dev',
    'libffi-dev',
    'zlib1g-dev',
    'libbz2-dev',
    'liblzma-dev',
    'libreadline-dev',
    'libsqlite3-dev',
    'libncurses-dev',
    'libxml2-dev',
    'libxslt1-dev',
    'libyaml-dev',
    'libcurl4-openssl-dev',
    'libpq-dev',
    'default-libmysqlclient-dev',
    'libjpeg-dev',
    'libpng-dev',
    'libwebp-dev',
    'libgmp-dev',
    'libglib2.0-dev',
    'libevent-dev',
    'libgdbm-dev',
    'libdb-dev',
    'libkrb5-dev',
    'libmaxminddb-dev',
    'uuid-dev',
]

const NODE_ARCHIVE = `node-v${NODE_VERSION}-linux-x64.tar.xz`
const NODE_DIST = `https://nodejs.org/dist/v${NODE_VERSION}`

/** where Chromium lives, readable by every user of the sandbox */
const BROWSERS_PATH = '/opt/ms-playwright'
/** Playwright's Chromium at a path that stays the same over Playwright versions */
export const CHROMIUM_LINK = '/usr/local/bin/chromium'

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

/**
 * uv, for the plugins whose MCP servers start with uvx or uv run (Fetch, SQLite, AWS, Redis...).
 * pip installs it for every user into /usr/local/bin. Below 1, so a rebuild keeps the same flags
 */
export const PIP_TOOLS = ['uv<1']

/** a tool that did not install fails the build of the template, not a run weeks later */
export const TOOL_CHECK_COMMAND =
    'rg --version && jq --version && bun --version && pnpm --version && uv --version && uvx --version'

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
 * The sandbox every session starts from (E2B_TEMPLATE). It is Ubuntu 24.04 (E2B adds the
 * `user` account, sudo and its own tools to the image) with node, python and git, plus
 * playwright and its Chromium, so the agent's browser (browser_action) works, and the
 * December desktop for the Computer tab: `december-screen`, `december-open` and
 * `december-port-icon` in /usr/local/bin. Chromium is Playwright's build, not an apt
 * package: Ubuntu's `chromium` package is a snap, and snaps do not run in the sandbox.
 */
export const decemberDevTemplate = Template({ fileContextPath: here })
    .fromUbuntuImage(UBUNTU_VERSION)
    .setEnvs({ PLAYWRIGHT_BROWSERS_PATH: BROWSERS_PATH })
    .runCmd(
        [
            // the Ubuntu image has an `ubuntu` account with id 1000: `user` has that id, as on
            // every computer before the move
            '(id ubuntu >/dev/null 2>&1 && userdel -r ubuntu) || true',
            'if [ "$(id -u user)" != 1000 ]; then usermod -u 1000 user && groupmod -g 1000 user && chown -R user:user /home/user; fi',
            'apt-get update',
            `DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ${BASE_PACKAGES.join(' ')}`,
            // node and npm, checked against the release's signed list of hashes
            `cd /tmp && curl -fsSLO ${NODE_DIST}/${NODE_ARCHIVE} && curl -fsSL ${NODE_DIST}/SHASUMS256.txt | grep " ${NODE_ARCHIVE}$" | sha256sum -c -`,
            `tar -xJf /tmp/${NODE_ARCHIVE} -C /usr/local --strip-components=1 --no-same-owner --exclude=CHANGELOG.md --exclude=README.md --exclude=LICENSE`,
            `rm -f /tmp/${NODE_ARCHIVE}`,
            'ln -sfn /usr/local/bin/node /usr/local/bin/nodejs',
            'npm install -g yarn@1',
            // pip installs for every user into /usr/local, as it did on E2B's base image:
            // Ubuntu's Python refuses that (PEP 668) and its folder is not open to `user`
            "printf '[global]\\nbreak-system-packages = true\\n' > /etc/pip.conf",
            'mkdir -p /usr/local/lib/python3.12/dist-packages && chmod -R a+rwX /usr/local/lib/python3.12',
            'node --version && npm --version && python --version && pip --version && git --version && gh --version',
        ],
        { user: 'root' }
    )
    .runCmd(
        [
            `npm install -g playwright@${PLAYWRIGHT_VERSION}`,
            `PLAYWRIGHT_BROWSERS_PATH=${BROWSERS_PATH} npx -y playwright@${PLAYWRIGHT_VERSION} install --with-deps chromium`,
            `chmod -R a+rX ${BROWSERS_PATH}`,
            // one fixed path to Playwright's Chromium, for the browser plugins (Playwright,
            // Chrome DevTools) that start their own headless browser
            `ln -sfn "$(ls -d ${BROWSERS_PATH}/chromium-*/chrome-linux*/chrome | head -n 1)" ${CHROMIUM_LINK}`,
            `test -x ${CHROMIUM_LINK}`,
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
            // Ubuntu 24.04 keeps its python for apt (PEP 668); uv is one binary and touches none of it
            `pip install --no-cache-dir --break-system-packages ${PIP_TOOLS.map((tool) => `'${tool}'`).join(' ')}`,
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
            // Ubuntu makes a home folder closed to other accounts (750): open to read, as before
            'chmod 755 /home/user',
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
