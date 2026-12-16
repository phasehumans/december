// The three ways to install the CLI. The first one is what a page shows before the
// browser script runs. install.sh and install.ps1 are in apps/docs/public.
export const INSTALL_COMMANDS = [
    {
        id: 'curl',
        label: 'macOS and Linux',
        cmd: 'curl -fsSL https://trydecember.com/install.sh | bash',
    },
    {
        id: 'powershell',
        label: 'Windows',
        cmd: 'irm https://trydecember.com/install.ps1 | iex',
    },
    {
        id: 'npm',
        label: 'npm',
        cmd: 'npm install -g @trydecember/cli',
    },
] as const
