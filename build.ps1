[CmdletBinding()]
param(
    [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'

function Invoke-Npm {
    param(
        [Parameter(Mandatory = $true)]
        [string[]]$Arguments,
        [Parameter(Mandatory = $true)]
        [string]$Step
    )

    Write-Host "`n==> $Step" -ForegroundColor Cyan
    & npm @Arguments

    if ($LASTEXITCODE -ne 0) {
        throw "Failed during '$Step' (exit code: $LASTEXITCODE)."
    }
}

try {
    $projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
    $packageJsonPath = Join-Path $projectRoot 'package.json'
    $lockFilePath = Join-Path $projectRoot 'package-lock.json'

    if (-not (Test-Path $packageJsonPath)) {
        throw "package.json was not found in: $projectRoot"
    }

    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw 'npm was not found. Install Node.js (which includes npm), then reopen PowerShell.'
    }

    $package = Get-Content $packageJsonPath -Raw | ConvertFrom-Json
    if (-not $package.name -or -not $package.version) {
        throw 'package.json must contain both name and version.'
    }

    if (-not (Test-Path $lockFilePath)) {
        throw 'package-lock.json was not found. Run npm install once to create it.'
    }

    Set-Location $projectRoot

    if ($SkipInstall) {
        if (-not (Test-Path (Join-Path $projectRoot 'node_modules'))) {
            throw 'node_modules is missing. Run this script without -SkipInstall.'
        }
        Write-Host 'Skipping dependency installation.' -ForegroundColor Yellow
    }
    else {
        # The packaged lockfile may contain absolute tarball URLs from the
        # environment where it was generated. npm ci honors those URLs even
        # when a different registry is configured, so temporarily point those
        # entries at the user's active npm registry.
        $originalLockContent = [System.IO.File]::ReadAllText($lockFilePath)
        $registry = (& npm config get registry).Trim()
        if (-not $registry) {
            throw 'Could not read the configured npm registry.'
        }

        $lockPattern = '("resolved"\s*:\s*")https?://[^"]+/artifactory/api/npm/npm-public/([^"]+)'
        $rewriteCount = [regex]::Matches($originalLockContent, $lockPattern).Count
        $rewrittenLockContent = [regex]::Replace(
            $originalLockContent,
            $lockPattern,
            ('$1' + $registry.TrimEnd('/') + '/$2')
        )
        $lockWasRewritten = $rewrittenLockContent -ne $originalLockContent

        try {
            if ($lockWasRewritten) {
                [System.IO.File]::WriteAllText(
                    $lockFilePath,
                    $rewrittenLockContent,
                    [System.Text.UTF8Encoding]::new($false)
                )
                Write-Host "Using configured npm registry for $rewriteCount locked package URLs: $registry" -ForegroundColor Yellow
            }

            Invoke-Npm -Arguments @('ci') -Step 'Installing locked dependencies (npm ci)'
        }
        finally {
            if ($lockWasRewritten) {
                [System.IO.File]::WriteAllText(
                    $lockFilePath,
                    $originalLockContent,
                    [System.Text.UTF8Encoding]::new($false)
                )
                Write-Host 'Restored the original package-lock.json.' -ForegroundColor DarkGray
            }
        }
    }

    Invoke-Npm -Arguments @('test') -Step 'Compiling and running generator + activation tests'

    $distPath = Join-Path $projectRoot 'dist'
    New-Item -ItemType Directory -Path $distPath -Force | Out-Null

    $vsixFileName = "$($package.name)-$($package.version).vsix"
    $vsixPath = Join-Path $distPath $vsixFileName

    if (Test-Path $vsixPath) {
        Remove-Item $vsixPath -Force
    }

    Invoke-Npm -Arguments @('run', 'package', '--', '--out', $vsixPath) -Step 'Packaging VS Code extension'

    if (-not (Test-Path $vsixPath)) {
        throw "Packaging completed but the VSIX file was not found: $vsixPath"
    }

    $file = Get-Item $vsixPath
    Write-Host "`nBuild completed successfully." -ForegroundColor Green
    Write-Host "Output: $($file.FullName)" -ForegroundColor Green
    Write-Host "Size: $([math]::Round($file.Length / 1KB, 2)) KB" -ForegroundColor Green
}
catch {
    Write-Host "`nBUILD FAILED: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
