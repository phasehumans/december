#!/usr/bin/env bash
# December CLI installer for macOS, Linux and WSL.
#
#   curl -fsSL https://trydecember.com/install.sh | bash
#
# It installs the standalone December binary. If no binary fits this machine and
# Node.js 18 or later is installed, it installs the npm package instead.
#
# Settings (environment variables):
#   DECEMBER_VERSION          version to install, for example 0.4.25 (default: latest)
#   DECEMBER_INSTALL_DIR      folder for the binary (default: ~/.december/bin)
#   DECEMBER_NO_MODIFY_PATH   set to 1 to leave the shell profile unchanged
#   DECEMBER_DOWNLOAD_BASE    other download location (default: GitHub Releases)
#
# This file must run on bash 3.2 (the bash that macOS ships).
set -euo pipefail

main() {
    local REPO="phasehumans/december"
    local PACKAGE="@trydecember/cli"
    local MIN_NODE_MAJOR=18
    local INSTALL_DIR="${DECEMBER_INSTALL_DIR:-$HOME/.december/bin}"
    local RELEASES_URL="${DECEMBER_DOWNLOAD_BASE:-https://github.com/${REPO}/releases}"
    local VERSION="${DECEMBER_VERSION:-latest}"
    VERSION="${VERSION#v}"

    local BLUE="" RED="" YELLOW="" WHITE="" GREY="" TRUNK="" RESET=""
    if [ -z "${NO_COLOR:-}" ] && [ -t 1 ]; then
        BLUE=$'\033[38;2;135;178;244m'
        RED=$'\033[38;2;252;165;165m'
        YELLOW=$'\033[38;2;253;224;71m'
        WHITE=$'\033[38;2;244;244;245m'
        GREY=$'\033[38;2;161;161;170m'
        TRUNK=$'\033[38;2;63;63;70m'
        RESET=$'\033[0m'
    fi

    log_step()  { printf '%s\n' "${BLUE}*${RESET}  ${WHITE}$1${RESET}"; }
    log_tree()  { printf '%s\n' "${TRUNK}|${RESET}  ${GREY}$1${RESET}"; }
    log_cmd()   { printf '%s\n' "${TRUNK}|${RESET}    ${WHITE}$1${RESET}"; }
    log_warn()  { printf '%s\n' "${TRUNK}|${RESET}  ${YELLOW}$1${RESET}"; }
    log_space() { printf '%s\n' "${TRUNK}|${RESET}"; }
    log_error() { printf '%s\n' "${BLUE}*${RESET}  ${RED}$1${RESET}" >&2; }

    has() { command -v "$1" >/dev/null 2>&1; }

    npm_spec() {
        if [ "$VERSION" = "latest" ]; then
            printf '%s' "$PACKAGE"
        else
            printf '%s' "${PACKAGE}@${VERSION}"
        fi
    }

    node_is_usable() {
        has node && has npm || return 1
        local major
        major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
        [ "$major" -ge "$MIN_NODE_MAJOR" ] 2>/dev/null
    }

    # Safety net: used only when no December binary can run on this machine.
    npm_fallback() {
        local reason="$1"
        log_warn "$reason"
        if node_is_usable; then
            log_tree "Node.js $(node -v) found: installing the npm package instead..."
            log_space
            if npm install -g "$(npm_spec)"; then
                log_space
                log_step "december installed with npm"
                log_space
                log_tree "To get started:"
                log_cmd "december"
                echo ""
                exit 0
            fi
            log_space
            log_error "npm could not install ${PACKAGE}. Read the npm messages above."
            exit 1
        fi
        log_space
        log_error "December has no binary for this machine, and Node.js ${MIN_NODE_MAJOR} or later was not found."
        log_tree "Install Node.js ${MIN_NODE_MAJOR} or later, then run:"
        log_cmd "npm install -g $(npm_spec)"
        echo ""
        exit 1
    }

    # Prints the release target for this machine, or a word that starts with "none:".
    detect_target() {
        local os arch
        os="$(uname -s)"
        arch="$(uname -m)"
        case "$os" in
            Linux)
                # A glibc system can also have the musl package, so ask ldd first.
                local libc
                libc="$(ldd --version 2>&1 || true)"
                case "$libc" in
                    *musl*) echo "none:musl"; return ;;
                    *GLIBC* | *glibc* | *"GNU libc"* | *"Free Software Foundation"*) ;;
                    *)
                        if ls /lib/ld-musl-* >/dev/null 2>&1; then
                            echo "none:musl"
                            return
                        fi
                        ;;
                esac
                case "$arch" in
                    x86_64 | amd64) echo "x86_64-unknown-linux-gnu" ;;
                    aarch64 | arm64) echo "aarch64-unknown-linux-gnu" ;;
                    *) echo "none:arch" ;;
                esac
                ;;
            Darwin)
                # A terminal that runs under Rosetta reports x86_64 on Apple silicon.
                if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
                    arch="arm64"
                fi
                case "$arch" in
                    arm64 | aarch64) echo "aarch64-apple-darwin" ;;
                    x86_64 | amd64) echo "x86_64-apple-darwin" ;;
                    *) echo "none:arch" ;;
                esac
                ;;
            MINGW* | MSYS* | CYGWIN* | Windows_NT) echo "none:windows" ;;
            *) echo "none:os" ;;
        esac
    }

    # http_get <url> <file> [progress]: returns 0 when saved, 44 when the server has
    # no such file, 1 for all other failures.
    http_get() {
        local url="$1" dest="$2" progress="${3:-}" code
        if has curl; then
            if [ -n "$progress" ] && [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then
                code="$(curl -L --connect-timeout 15 --retry 2 --retry-delay 2 --progress-bar -o "$dest" -w '%{http_code}' "$url")" || return 1
            else
                code="$(curl -sSL --connect-timeout 15 --retry 2 --retry-delay 2 -o "$dest" -w '%{http_code}' "$url" 2>"${dest}.err")" || return 1
            fi
            case "$code" in
                200) return 0 ;;
                404) return 44 ;;
                *) echo "HTTP $code" >"${dest}.err"; return 1 ;;
            esac
        elif has wget; then
            local rc=0
            wget -q -O "$dest" "$url" 2>"${dest}.err" || rc=$?
            case "$rc" in
                0) return 0 ;;
                8) return 44 ;;
                *) return 1 ;;
            esac
        fi
        log_error "curl or wget is necessary to download December."
        exit 1
    }

    sha256_of() {
        if has sha256sum; then
            sha256sum "$1" | awk '{print $1}'
        elif has shasum; then
            shasum -a 256 "$1" | awk '{print $1}'
        elif has openssl; then
            openssl dgst -sha256 "$1" | awk '{print $NF}'
        else
            echo ""
        fi
    }

    local TARGET
    TARGET="$(detect_target)"

    case "$TARGET" in
        none:windows)
            log_error "This is a Windows shell. Use the PowerShell command:"
            log_cmd "irm https://trydecember.com/install.ps1 | iex"
            echo ""
            exit 1
            ;;
        none:musl) npm_fallback "December has no binary for Alpine Linux (musl) at this time." ;;
        none:*) npm_fallback "December has no binary for $(uname -s) $(uname -m)." ;;
    esac

    local DISPLAY_TARGET="$TARGET"
    case "$TARGET" in
        x86_64-unknown-linux-gnu) DISPLAY_TARGET="Linux (x64)" ;;
        aarch64-unknown-linux-gnu) DISPLAY_TARGET="Linux (arm64)" ;;
        aarch64-apple-darwin) DISPLAY_TARGET="macOS (Apple silicon)" ;;
        x86_64-apple-darwin) DISPLAY_TARGET="macOS (Intel)" ;;
    esac

    echo ""
    log_step "installing december for ${DISPLAY_TARGET}..."
    log_space

    local ARCHIVE="december-${TARGET}.tar.gz"
    local BASE_URL
    if [ "$VERSION" = "latest" ]; then
        BASE_URL="${RELEASES_URL}/latest/download"
    else
        BASE_URL="${RELEASES_URL}/download/v${VERSION}"
    fi

    TMP_DIR="$(mktemp -d)"
    STAGED_BIN=""
    # shellcheck disable=SC2064
    trap 'rm -rf "$TMP_DIR"; [ -n "$STAGED_BIN" ] && rm -f "$STAGED_BIN"' EXIT

    log_tree "downloading ${ARCHIVE}..."
    local rc=0
    http_get "${BASE_URL}/${ARCHIVE}" "${TMP_DIR}/${ARCHIVE}" progress || rc=$?
    if [ "$rc" -eq 44 ]; then
        if [ "$VERSION" = "latest" ]; then
            npm_fallback "The latest release has no binary for this machine."
        else
            npm_fallback "Release v${VERSION} has no binary for this machine."
        fi
    elif [ "$rc" -ne 0 ]; then
        log_space
        log_error "Download failed: ${BASE_URL}/${ARCHIVE}"
        if [ -s "${TMP_DIR}/${ARCHIVE}.err" ]; then
            log_tree "$(tr '\r\n' '  ' <"${TMP_DIR}/${ARCHIVE}.err")"
        fi
        log_tree "Check your network, then run the install command again."
        echo ""
        exit 1
    fi

    # The checksum is not optional: a download that cannot be checked is not installed.
    if ! http_get "${BASE_URL}/SHASUMS256.txt" "${TMP_DIR}/SHASUMS256.txt"; then
        log_space
        log_error "Could not download the checksum list (SHASUMS256.txt). Nothing was installed."
        echo ""
        exit 1
    fi
    local expected actual
    expected="$(awk -v f="$ARCHIVE" '$2 == f || $2 == "*" f { print $1; exit }' "${TMP_DIR}/SHASUMS256.txt")"
    actual="$(sha256_of "${TMP_DIR}/${ARCHIVE}")"
    if [ -z "$actual" ]; then
        log_space
        log_error "No sha256 tool found (sha256sum, shasum or openssl). Nothing was installed."
        echo ""
        exit 1
    fi
    if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
        log_space
        log_error "Checksum does not match for ${ARCHIVE}. Nothing was installed."
        log_tree "expected: ${expected:-not in SHASUMS256.txt}"
        log_tree "received: ${actual}"
        echo ""
        exit 1
    fi
    log_tree "checksum verified"

    tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR"
    if [ ! -f "${TMP_DIR}/december" ]; then
        log_space
        log_error "The archive does not contain the december binary. Nothing was installed."
        echo ""
        exit 1
    fi

    # Stage the binary in the install folder (same file system), start it once, then
    # rename it into place. A rename is atomic and also works while december runs.
    mkdir -p "$INSTALL_DIR"
    STAGED_BIN="${INSTALL_DIR}/.december.tmp.$$"
    cp "${TMP_DIR}/december" "$STAGED_BIN"
    chmod +x "$STAGED_BIN"

    local installed_version=""
    installed_version="$("$STAGED_BIN" --version 2>/dev/null | head -n 1 || true)"
    if [ -z "$installed_version" ]; then
        rm -f "$STAGED_BIN"
        STAGED_BIN=""
        npm_fallback "The December binary does not start on this machine."
    fi

    mv -f "$STAGED_BIN" "${INSTALL_DIR}/december"
    STAGED_BIN=""
    log_tree "installed v${installed_version#v} to ${INSTALL_DIR}/december"

    # ripgrep, for the code search of December. The binary knows the version and the
    # checksum, and checks the file before it keeps it. An older binary prints its
    # report here, which is not shown. A failure never stops the install: December
    # downloads ripgrep on its first start.
    local rg_out=""
    if rg_out="$("${INSTALL_DIR}/december" doctor --ripgrep 2>/dev/null)"; then
        case "$rg_out" in
            ripgrep*) log_tree "$(printf '%s\n' "$rg_out" | head -n 1)" ;;
        esac
    else
        log_warn "ripgrep was not installed. December downloads it on the first start."
    fi

    # Put the install folder on PATH for new shells.
    local profile="" path_added=0
    case ":${PATH}:" in
        *":${INSTALL_DIR}:"*) ;;
        *)
            if [ "${DECEMBER_NO_MODIFY_PATH:-}" != "1" ]; then
                local shell_name export_line
                shell_name="$(basename "${SHELL:-bash}")"
                case "$shell_name" in
                    zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
                    fish) profile="$HOME/.config/fish/config.fish" ;;
                    bash)
                        if [ -f "$HOME/.bashrc" ] || [ ! -f "$HOME/.bash_profile" ]; then
                            profile="$HOME/.bashrc"
                        else
                            profile="$HOME/.bash_profile"
                        fi
                        ;;
                    *) profile="$HOME/.profile" ;;
                esac
                if [ "$shell_name" = "fish" ]; then
                    export_line="fish_add_path \"${INSTALL_DIR}\""
                else
                    export_line="export PATH=\"${INSTALL_DIR}:\$PATH\""
                fi
                if [ -f "$profile" ] && grep -Fq "$INSTALL_DIR" "$profile"; then
                    path_added=1
                else
                    mkdir -p "$(dirname "$profile")"
                    printf '\n# December CLI\n%s\n' "$export_line" >>"$profile"
                    path_added=1
                    log_tree "added ${INSTALL_DIR} to PATH in ${profile}"
                fi
            fi
            ;;
    esac

    # Another december earlier on PATH would hide this install.
    local active=""
    active="$(command -v december 2>/dev/null || true)"
    if [ -n "$active" ] && [ "$active" != "${INSTALL_DIR}/december" ]; then
        log_warn "another december is first on your PATH: ${active}"
        log_tree "remove it, or put ${INSTALL_DIR} first in your PATH."
    fi

    log_space
    log_step "december installed"
    log_space
    log_tree "To get started:"
    if [ "$path_added" -eq 1 ] && [ -n "$profile" ]; then
        log_cmd "source ${profile} && december"
    elif [ -z "$active" ]; then
        log_cmd "${INSTALL_DIR}/december"
    else
        log_cmd "december"
    fi
    echo ""
}

main "$@"
