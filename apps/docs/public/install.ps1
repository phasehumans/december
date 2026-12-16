# December CLI installer for Windows.
#
#   irm https://trydecember.com/install.ps1 | iex
#
# It installs the standalone December binary. If the binary cannot run on this
# machine and Node.js 18 or later is installed, it installs the npm package instead.
#
# Settings (environment variables):
#   DECEMBER_VERSION          version to install, for example 0.4.25 (default: latest)
#   DECEMBER_INSTALL_DIR      folder for december.exe (default: %LOCALAPPDATA%\Programs\december)
#   DECEMBER_NO_MODIFY_PATH   set to 1 to leave the user PATH unchanged
#   DECEMBER_DOWNLOAD_BASE    other download location (default: GitHub Releases)
#   DECEMBER_NONINTERACTIVE   set to 1 to exit with code 1 on failure (for scripts and CI)
#
# This file must run on Windows PowerShell 5.1 and must stay ASCII only.

function Install-December {
    $ErrorActionPreference = "Stop"
    # The progress bar of Windows PowerShell makes downloads many times slower.
    $ProgressPreference = "SilentlyContinue"
    try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    } catch {
        # Intentionally swallowed: newer PowerShell versions use TLS 1.2 or later already
    }

    $Repo = "phasehumans/december"
    $Package = "@trydecember/cli"
    $MinNodeMajor = 18
    $Archive = "december-x86_64-pc-windows-msvc.zip"
    $InstallDir = if ($env:DECEMBER_INSTALL_DIR) { $env:DECEMBER_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "Programs\december" }
    $ReleasesUrl = if ($env:DECEMBER_DOWNLOAD_BASE) { $env:DECEMBER_DOWNLOAD_BASE } else { "https://github.com/$Repo/releases" }
    $Version = if ($env:DECEMBER_VERSION) { $env:DECEMBER_VERSION.TrimStart("v") } else { "latest" }
    $NpmSpec = if ($Version -eq "latest") { $Package } else { "$Package@$Version" }

    $ESC = [char]27
    $UseColor = -not $env:NO_COLOR
    $Blue = if ($UseColor) { "$ESC[38;2;135;178;244m" } else { "" }
    $Red = if ($UseColor) { "$ESC[38;2;252;165;165m" } else { "" }
    $Yellow = if ($UseColor) { "$ESC[38;2;253;224;71m" } else { "" }
    $White = if ($UseColor) { "$ESC[38;2;244;244;245m" } else { "" }
    $Grey = if ($UseColor) { "$ESC[38;2;161;161;170m" } else { "" }
    $Trunk = if ($UseColor) { "$ESC[38;2;63;63;70m" } else { "" }
    $Reset = if ($UseColor) { "$ESC[0m" } else { "" }

    function Log-Step($msg) { Write-Host "$Blue*$Reset  $White$msg$Reset" }
    function Log-Tree($msg) { Write-Host "$Trunk|$Reset  $Grey$msg$Reset" }
    function Log-Cmd($msg) { Write-Host "$Trunk|$Reset    $White$msg$Reset" }
    function Log-Warn($msg) { Write-Host "$Trunk|$Reset  $Yellow$msg$Reset" }
    function Log-Space { Write-Host "$Trunk|$Reset" }
    function Log-Error($msg) { Write-Host "$Blue*$Reset  $Red$msg$Reset" }

    # "irm | iex" runs inside the user's own PowerShell window, so "exit" would close
    # it. Stop with a marker error; the caller at the end of this file handles it.
    function Stop-Install($ok) {
        Write-Host ""
        if ($ok) { throw "december-install-done" } else { throw "december-install-failed" }
    }

    function Test-NodeUsable {
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
        if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { return $false }
        try {
            $major = [int](& node -p "process.versions.node.split('.')[0]" 2>$null)
            return $major -ge $MinNodeMajor
        } catch {
            return $false
        }
    }

    # Safety net: used only when no December binary can run on this machine.
    function Install-WithNpm($reason) {
        Log-Warn $reason
        if (Test-NodeUsable) {
            Log-Tree "Node.js $(& node -v) found: installing the npm package instead..."
            Log-Space
            & npm install -g $NpmSpec
            if ($LASTEXITCODE -eq 0) {
                Log-Space
                Log-Step "december installed with npm"
                Log-Space
                Log-Tree "To get started:"
                Log-Cmd "december"
                Stop-Install $true
            }
            Log-Space
            Log-Error "npm could not install $Package. Read the npm messages above."
            Stop-Install $false
        }
        Log-Space
        Log-Error "December has no binary for this machine, and Node.js $MinNodeMajor or later was not found."
        Log-Tree "Install Node.js $MinNodeMajor or later, then run:"
        Log-Cmd "npm install -g $NpmSpec"
        Stop-Install $false
    }

    # Returns "ok", "missing" (the server has no such file) or "failed".
    function Get-File($url, $dest, [switch]$ShowProgress) {
        if (Get-Command curl.exe -ErrorAction SilentlyContinue) {
            $mode = if ($ShowProgress -and $UseColor) { "--progress-bar" } else { "-sS" }
            $code = & curl.exe -L $mode --connect-timeout 15 --retry 2 --retry-delay 2 -o $dest -w "%{http_code}" $url
            if ($LASTEXITCODE -eq 0) {
                if ($code -eq "200") { return "ok" }
                if ($code -eq "404") { return "missing" }
            }
            return "failed"
        }
        try {
            Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing -TimeoutSec 120
            return "ok"
        } catch {
            $status = 0
            if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
            if ($status -eq 404) { return "missing" }
            return "failed"
        }
    }

    $Arch = $env:PROCESSOR_ARCHITEW6432
    if (-not $Arch) { $Arch = $env:PROCESSOR_ARCHITECTURE }
    if ($Arch -ne "AMD64" -and $Arch -ne "ARM64") {
        Install-WithNpm "December has no binary for Windows on $Arch."
    }

    Write-Host ""
    Log-Step "installing december for Windows (x64)..."
    Log-Space

    $BaseUrl = if ($Version -eq "latest") { "$ReleasesUrl/latest/download" } else { "$ReleasesUrl/download/v$Version" }
    $TempDir = Join-Path ([IO.Path]::GetTempPath()) "december-install-$([Guid]::NewGuid().ToString('N'))"
    New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

    try {
        Log-Tree "downloading $Archive..."
        $ZipPath = Join-Path $TempDir $Archive
        $got = Get-File "$BaseUrl/$Archive" $ZipPath -ShowProgress
        if ($got -eq "missing") {
            if ($Version -eq "latest") {
                Install-WithNpm "The latest release has no binary for this machine."
            } else {
                Install-WithNpm "Release v$Version has no binary for this machine."
            }
        }
        if ($got -ne "ok") {
            Log-Space
            Log-Error "Download failed: $BaseUrl/$Archive"
            Log-Tree "Check your network, then run the install command again."
            Stop-Install $false
        }

        # The checksum is not optional: a download that cannot be checked is not installed.
        $SumsPath = Join-Path $TempDir "SHASUMS256.txt"
        if ((Get-File "$BaseUrl/SHASUMS256.txt" $SumsPath) -ne "ok") {
            Log-Space
            Log-Error "Could not download the checksum list (SHASUMS256.txt). Nothing was installed."
            Stop-Install $false
        }
        $Expected = ""
        foreach ($line in Get-Content $SumsPath) {
            $parts = $line.Trim() -split "\s+"
            if ($parts.Count -ge 2 -and $parts[1].TrimStart("*") -eq $Archive) {
                $Expected = $parts[0].ToLower()
                break
            }
        }
        $Actual = (Get-FileHash -Path $ZipPath -Algorithm SHA256).Hash.ToLower()
        if (-not $Expected -or $Expected -ne $Actual) {
            Log-Space
            Log-Error "Checksum does not match for $Archive. Nothing was installed."
            Log-Tree "expected: $(if ($Expected) { $Expected } else { 'not in SHASUMS256.txt' })"
            Log-Tree "received: $Actual"
            Stop-Install $false
        }
        Log-Tree "checksum verified"

        Expand-Archive -Path $ZipPath -DestinationPath $TempDir -Force
        $NewExe = Join-Path $TempDir "december.exe"
        if (-not (Test-Path $NewExe)) {
            Log-Space
            Log-Error "The archive does not contain december.exe. Nothing was installed."
            Stop-Install $false
        }

        # Start the new binary once before it replaces the installed one.
        $InstalledVersion = ""
        try {
            $out = & $NewExe --version 2>$null
            if ($LASTEXITCODE -eq 0 -and $out) { $InstalledVersion = ("$out" -split "\r?\n")[0].Trim().TrimStart("v") }
        } catch {
            $InstalledVersion = ""
        }
        if (-not $InstalledVersion) {
            Install-WithNpm "The December binary does not start on this machine."
        }

        New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
        $DestExe = Join-Path $InstallDir "december.exe"
        # Remove copies that an earlier update could not delete while december was running.
        Get-ChildItem -Path $InstallDir -Filter "december.exe.old-*" -ErrorAction SilentlyContinue |
            Remove-Item -Force -ErrorAction SilentlyContinue
        if (Test-Path $DestExe) {
            # Windows does not let a running .exe be overwritten, but it can be renamed.
            $OldExe = Join-Path $InstallDir "december.exe.old-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
            Move-Item -Path $DestExe -Destination $OldExe -Force
            try {
                Move-Item -Path $NewExe -Destination $DestExe -Force
            } catch {
                Move-Item -Path $OldExe -Destination $DestExe -Force
                throw
            }
            Remove-Item -Path $OldExe -Force -ErrorAction SilentlyContinue
        } else {
            Move-Item -Path $NewExe -Destination $DestExe -Force
        }
        Log-Tree "installed v$InstalledVersion to $DestExe"

        $NeedsNewTerminal = $false
        if ($env:DECEMBER_NO_MODIFY_PATH -ne "1") {
            $UserPath = [Environment]::GetEnvironmentVariable("PATH", "User")
            $entries = @()
            if ($UserPath) { $entries = $UserPath -split ";" | Where-Object { $_ } }
            $present = $entries | Where-Object { $_.TrimEnd("\") -ieq $InstallDir.TrimEnd("\") }
            if (-not $present) {
                $NewUserPath = (@($entries) + $InstallDir) -join ";"
                [Environment]::SetEnvironmentVariable("PATH", $NewUserPath, "User")
                Log-Tree "added $InstallDir to your user PATH"
                $NeedsNewTerminal = $true
            }
            if (-not (($env:PATH -split ";") | Where-Object { $_.TrimEnd("\") -ieq $InstallDir.TrimEnd("\") })) {
                $env:PATH = "$env:PATH;$InstallDir"
            }
        }

        # Another december earlier on PATH would hide this install.
        $Active = Get-Command december -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($Active -and $Active.Source -and ($Active.Source -ine $DestExe)) {
            Log-Warn "another december is first on your PATH: $($Active.Source)"
            Log-Tree "remove it, or put $InstallDir first in your PATH."
        }

        Log-Space
        Log-Step "december installed"
        Log-Space
        Log-Tree "To get started:"
        Log-Cmd "december"
        if ($NeedsNewTerminal) {
            Log-Space
            Log-Tree "If the command is not found, open a new terminal."
        }
        Write-Host ""
    } finally {
        Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}

try {
    Install-December
} catch {
    $DecemberInstallError = "$($_.Exception.Message)"
    if ($DecemberInstallError -ne "december-install-done") {
        if ($DecemberInstallError -ne "december-install-failed") {
            Write-Host "*  December install failed: $DecemberInstallError"
            Write-Host ""
        }
        if ($env:DECEMBER_NONINTERACTIVE -eq "1") { exit 1 }
    }
}
