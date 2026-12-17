[CmdletBinding()]
param(
    [string] $OutputDirectory = (Join-Path ([IO.Path]::GetTempPath()) ('vivid-console-collection-' + [guid]::NewGuid())),
    [string] $ModFile = '',
    [string] $CoreRepository = ''
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
$binary = Join-Path $OutputDirectory $(if ($IsWindows) { 'collection.test.exe' } else { 'collection.test' })
$savedReport = $env:VIVID_CONSOLE_COLLECTION_REPORT
$savedWork = $env:GOWORK
$priorLocation = Get-Location
function Get-SourceFingerprint([string] $directory) {
    $files = @(& git -C $directory ls-files --cached --others --exclude-standard | Where-Object {
        $_ -match '\.(go|ts|tsx|ps1)$|(^|/)(go.mod|go.sum|package.json|pnpm-lock.yaml)$' -and -not $_.StartsWith('.openidea/')
    } | Sort-Object -Unique)
    $manifest = [Text.StringBuilder]::new()
    foreach ($file in $files) {
        $content = [IO.File]::ReadAllText((Join-Path $directory $file)).Replace("`r`n", "`n").Replace("`r", "`n")
        $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($content))).ToLowerInvariant()
        [void]$manifest.Append("$file`t$hash`n")
    }
    return [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($manifest.ToString()))).ToLowerInvariant()
}
try {
    Set-Location $repo
    $env:GOWORK = 'off'
    $sourceBefore = Get-SourceFingerprint $repo
    $coreBefore = $(if ($CoreRepository) { Get-SourceFingerprint $CoreRepository } else { $null })
    $env:VIVID_CONSOLE_COLLECTION_REPORT = Join-Path $OutputDirectory 'collection-report.json'
    $arguments = @('test', '-c', '-o', $binary)
    if ($ModFile) { $arguments += @('-modfile', [IO.Path]::GetFullPath($ModFile)) }
    $arguments += './deploy/cmd/vivid-node'
    & go @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Collection test compilation failed.' }
    & $binary '-test.run=^TestCollectionModes$' '-test.v' '-test.timeout=2m' 2>&1 | Tee-Object (Join-Path $OutputDirectory 'test.log')
    if ($LASTEXITCODE -ne 0) { throw 'Collection mode check failed.' }
    $report = Get-Content $env:VIVID_CONSOLE_COLLECTION_REPORT -Raw | ConvertFrom-Json
    $report.modes | ForEach-Object {
        $internal = 0L; $network = 0L; $business = 0L
        for ($i = 0; $i -lt $_.nodes_after.Count; $i++) {
            $internal += $_.nodes_after[$i].InternalActorProcessedTotal - $_.nodes_before[$i].InternalActorProcessedTotal
            $network += $_.nodes_after[$i].EnvelopsSent - $_.nodes_before[$i].EnvelopsSent
            $business += $_.nodes_after[$i].BusinessRequestsTotal - $_.nodes_before[$i].BusinessRequestsTotal
        }
        [pscustomobject]@{ Mode = $_.mode; Seconds = $_.seconds; Polls = $_.polls; InternalActorProcessed = $internal; NetworkEnvelopesSent = $network; DeploymentProbeRequests = $business }
    } | Format-Table -AutoSize
    $sourceAfter = Get-SourceFingerprint $repo
    $coreAfter = $(if ($CoreRepository) { Get-SourceFingerprint $CoreRepository } else { $null })
    $evidence = @{
        commit = (git rev-parse HEAD); toolchain = (go version); finishedUtc = [DateTime]::UtcNow.ToString('o'); scope = $report.scope
        consoleSourceSHA256 = $sourceBefore; coreSourceSHA256 = $coreBefore
        sourceChangedDuringRun = ($sourceBefore -ne $sourceAfter -or $coreBefore -ne $coreAfter)
        dependency = $(if ($ModFile) { 'temporary external modfile' } else { 'repository go.mod' })
    }
    $evidence | ConvertTo-Json | Set-Content (Join-Path $OutputDirectory 'evidence.json')
    if ($evidence.sourceChangedDuringRun) { throw 'Sources changed during collection mode check.' }
} finally {
    $env:VIVID_CONSOLE_COLLECTION_REPORT = $savedReport
    $env:GOWORK = $savedWork
    Set-Location $priorLocation
}
