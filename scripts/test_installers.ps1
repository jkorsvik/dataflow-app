# Disposable GitHub runners only. The MSI changes the machine-wide installation.
param(
    [Parameter(Mandatory)][ValidateSet('exe', 'msi')][string]$Package,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$BinaryHash
)
$ErrorActionPreference = 'Stop'
trap {
    $message = $_.Exception.Message -replace '[\r\n]+', ' '
    Write-Output "::error title=Windows lifecycle::$message"
    break
}
if (!$IsWindows -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
    throw 'This installer test requires an isolated GitHub-hosted Windows runner.'
}

$dir = Join-Path $env:RUNNER_TEMP 'DataFlow Å Test'
$exe = Join-Path $dir 'dataflow.exe'
$uninstaller = Join-Path $dir 'uninstall.exe'
$release = Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json
$version = $release.version
if ($Package -eq 'msi' -and $release.bundle.windows.wix.version) {
    $version = $release.bundle.windows.wix.version
}
$setup = @(Get-Item "installers/*.$Package")
if ($setup.Count -ne 1 -or (Test-Path $dir)) { throw 'Expected one package and an empty runner.' }

function Get-DataFlowRegistration {
    $key = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
    Get-ItemProperty "HKCU:\$key", "HKLM:\$key" -ErrorAction SilentlyContinue |
        Where-Object DisplayName -eq 'DataFlow'
}

function Invoke-Setup([string]$Path, [string[]]$Options) {
    $process = Start-Process -FilePath $Path -ArgumentList $Options -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw "Installer returned $($process.ExitCode) for $Path" }
}

function Install-DataFlow([string]$Path, [string]$Expected) {
    if ($Package -eq 'exe') {
        # NSIS requires the unquoted destination as the last argument.
        Invoke-Setup $Path @('/S', "/D=$dir")
    } else {
        Invoke-Setup msiexec.exe @('/i', ('"' + $Path + '"'), '/qn', '/norestart', ('INSTALLDIR="' + $dir + '"'))
    }
    $entries = @(Get-DataFlowRegistration)
    if ($entries.Count -ne 1 -or $entries[0].DisplayVersion -ne $Expected) {
        throw "Expected one registration for $Expected. Found $($entries.Count) with version $($entries.DisplayVersion)"
    }
    if (!(Test-Path $exe -PathType Leaf)) { throw "Missing executable for $Expected" }
}

function Test-DataFlow {
    $hash = (Get-FileHash $exe -Algorithm SHA256).Hash.ToLowerInvariant()
    Write-Output "::notice title=Installed binary SHA-256::$hash"
    if ($hash -ne $BinaryHash) { throw "Installed executable differs from expected hash $BinaryHash." }
    python scripts/smoke_windows.py $exe
    if ($LASTEXITCODE -ne 0) { throw "Windows application check failed with $LASTEXITCODE" }
}

function Uninstall-DataFlow {
    if ($Package -eq 'exe') {
        Invoke-Setup $uninstaller @('/S')
    } else {
        Invoke-Setup msiexec.exe @('/x', ('"' + $setup[0].FullName + '"'), '/qn', '/norestart')
    }
    # The NSIS uninstaller can finish in a second process.
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    while ((Test-Path $exe) -or (Test-Path $uninstaller) -or (Get-DataFlowRegistration)) {
        if ([DateTime]::UtcNow -gt $deadline) { throw 'Uninstall left an executable or registration.' }
        Start-Sleep -Milliseconds 250
    }
}

if (Get-DataFlowRegistration) { throw 'The runner already has DataFlow installed.' }
Install-DataFlow $setup[0].FullName $version
Test-DataFlow
Uninstall-DataFlow
Write-Output "::notice title=Windows lifecycle::Clean install and removal passed for $Package"

# Released binaries are immutable test fixtures. Verify the published digest before use.
if ($Package -eq 'exe') {
    $file = 'DataFlow_1.1.0_x64-setup.exe'
    $sha = 'a6079b4db47ec227fcfed9e5b7fa0aa0e40d877bbaab6cb84491a4a7bf385f36'
} else {
    $file = 'DataFlow_1.1.0_x64_en-US.msi'
    $sha = 'f60298545f5c09e108ee76f2fd40e576d66497d3bde9b2a670f7c6692cbc3b1e'
}
$prior = Join-Path $env:RUNNER_TEMP $file
Invoke-WebRequest "https://github.com/jkorsvik/dataflow-app/releases/download/v1.1.0/$file" -OutFile $prior -MaximumRetryCount 2
if ((Get-FileHash $prior -Algorithm SHA256).Hash -ne $sha) { throw 'Previous release checksum mismatch.' }
Install-DataFlow $prior '1.1.0'
if ((Get-FileHash $exe -Algorithm SHA256).Hash -eq $BinaryHash) { throw 'Expected the older executable.' }
Install-DataFlow $setup[0].FullName $version
Test-DataFlow
Uninstall-DataFlow
Write-Output "::notice title=Windows lifecycle::Upgrade from 1.1.0 to $version and removal passed for $Package"
