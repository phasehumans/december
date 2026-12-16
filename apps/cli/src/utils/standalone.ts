/**
 * True when this process is the standalone December binary that the curl and
 * PowerShell installers download. scripts/build-binaries.ts replaces
 * process.env.DECEMBER_STANDALONE with "1" at build time; the npm package and a
 * source checkout leave it unset.
 */
export const isStandaloneBinary = (): boolean => process.env.DECEMBER_STANDALONE === '1'

export const INSTALL_SH_URL = 'https://trydecember.com/install.sh'
export const INSTALL_PS1_URL = 'https://trydecember.com/install.ps1'
export const INSTALL_SH_COMMAND = `curl -fsSL ${INSTALL_SH_URL} | bash`
export const INSTALL_PS1_COMMAND = `irm ${INSTALL_PS1_URL} | iex`
