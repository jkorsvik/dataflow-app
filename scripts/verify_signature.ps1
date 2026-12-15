# Verify the local key before building, or check a signed file after packaging.
[CmdletBinding(DefaultParameterSetName = 'File')]
param(
    [Parameter(Mandatory, ParameterSetName = 'Store')][switch]$CheckStore,
    [Parameter(Mandatory, ParameterSetName = 'File')][string]$Path
)
$ErrorActionPreference = 'Stop'
$expected = "$env:WINDOWS_CERTIFICATE_THUMBPRINT".Trim()
if (!$IsWindows -or $expected -notmatch '^[A-Fa-f0-9]{40}$') {
    throw 'Set WINDOWS_CERTIFICATE_THUMBPRINT on a Windows signing machine.'
}
if ($CheckStore) {
    $now = Get-Date
    $matchesFound = @(Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert |
        Where-Object {
            $_.Thumbprint -eq $expected -and $_.HasPrivateKey -and
            $_.NotBefore -le $now -and $_.NotAfter -gt $now
        })
    if ($matchesFound.Count -ne 1) { throw 'A current signing certificate and private key are required.' }
    return
}
$signature = Get-AuthenticodeSignature -LiteralPath $Path
if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
    $signature.SignerCertificate.Thumbprint -ne $expected -or !$signature.TimeStamperCertificate) {
    throw 'Expected a valid, timestamped Authenticode signature from the specified certificate.'
}
Write-Output "Verified publisher and timestamp on $(Split-Path -Leaf $Path)"
