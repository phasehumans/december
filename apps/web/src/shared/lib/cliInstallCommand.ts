// The one-line command that installs the CLI, for the system this browser runs on.
// Same commands as the landing page (apps/docs/src/lib/install-commands.ts).
const CURL_COMMAND = 'curl -fsSL https://trydecember.com/install.sh | bash'
const POWERSHELL_COMMAND = 'irm https://trydecember.com/install.ps1 | iex'

export const isWindowsBrowser = (): boolean => {
    if (typeof navigator === 'undefined') return false
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
    const platform = (nav.userAgentData?.platform || nav.platform || '').toLowerCase()
    return platform.includes('win') || (nav.userAgent || '').toLowerCase().includes('windows')
}

export const getCliInstallCommand = (): string =>
    isWindowsBrowser() ? POWERSHELL_COMMAND : CURL_COMMAND

export const CLI_INSTALL_COMMAND = getCliInstallCommand()
