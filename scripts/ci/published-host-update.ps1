<#
THE PUBLISHED PROGRAMS' OWN HOST UPDATE, on a Windows test VM (Tynn #1153; scripts/published-host-update-row.mjs says what
each case proves). It is not a row of the gate: it downloads whole releases and the vendors' CLIs. A job file writes the
cases, one per line, as the row's own arguments, and runs it in genie's session:

    Set-Content ci-published.txt '--launcher published --cli due --phases incident,upgrade --candidate candidate'
    In-Session scripts/ci/published-host-update.ps1 110

  --candidate candidate                 the signed packages of a DRAFTED round, put in the tree's candidate\ folder
  --candidate release/tracks/packages   a candidate built here from this tree, signed with a throwaway key
  --launcher standin                    a STAND-IN: the launcher's source at its release tag, unmodified, built here to
                                        trust that throwaway key as well. A test build, deleted with the VM.
#>
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Set-Location (Resolve-Path (Join-Path $PSScriptRoot '..\..'))
$Repo = (Get-Location).Path
$Setup = Join-Path $Repo 'ci-out\setup'
if ($env:USERNAME -ne 'genie' -and $env:GENIE_TEST_MACHINE -ne '1') { Write-Output 'not a test machine'; exit 2 }
$env:GENIE_TEST_MACHINE = '1'
$cases = @(Get-Content ci-published.txt | Where-Object { $_.Trim() })
$text = $cases -join "`n"
if ($text -match 'release/tracks/packages|standin') {
    & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ci\windows.ps1 -Only package-tracks
    if (-not (Test-Path 'release\tracks\build.txt')) { Write-Output 'PUBLISHED: no candidate was built'; exit 1 }
} else {
    & powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ci\windows.ps1 -Only deps
}
if ($text -match 'standin') {
    # The commit the tag launcher-v2026.12.18-2 names. Built as release.yml builds it, but for the key.
    $commit = 'e0e5300fb8bc90f66c80977aaf2a94cf0ba59cec'
    $src = Join-Path $Repo 'release\standin'
    New-Item -ItemType Directory -Force $src | Out-Null
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest -UseBasicParsing "https://github.com/Renaissance-Analytics/genie/archive/$commit.zip" -OutFile "$src\source.zip"
    Expand-Archive "$src\source.zip" $src -Force
    $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
    $env:GENIE_TRACK_BUILD = '2026.12.18-2'
    $env:GENIE_MANIFEST_PUBLIC_KEYS = (Get-Content -Raw (Join-Path $Setup 'THROWAWAY-manifest-public-key.txt')).Trim()
    Push-Location "$src\genie-$commit\native\launcher"
    cargo build --locked --release --bin genie *> (Join-Path $Setup 'standin-build.log')
    $built = $LASTEXITCODE
    Pop-Location
    Remove-Item Env:GENIE_TRACK_BUILD, Env:GENIE_MANIFEST_PUBLIC_KEYS
    Write-Output "PUBLISHED: the STAND-IN launcher, source $commit, built with a throwaway key: exit $built"
    if ($built -ne 0) { Get-Content (Join-Path $Setup 'standin-build.log') -Tail 30; exit 1 }
    Copy-Item "$src\genie-$commit\native\launcher\target\release\genie.exe" "$src\Genie.exe" -Force
}
$failed = 0
$n = 0
foreach ($case in $cases) {
    $n++
    $given = $case.Trim() -replace '--launcher standin', '--launcher release/standin/Genie.exe' -split '\s+'
    $t = Get-Date
    New-Item -ItemType Directory -Force ci-out | Out-Null
    node scripts/published-host-update-row.mjs @given 2>&1 | ForEach-Object { Add-Content -Encoding UTF8 -Path "ci-out\published-$n.log" -Value "$_"; "$_" }
    $code = $LASTEXITCODE
    if ($code -ne 0) { $failed++ }
    Write-Output "PUBLISHED CASE $n exit $code in $([int]((Get-Date) - $t).TotalSeconds) s: $case"
}
Write-Output "PUBLISHED: $($cases.Count - $failed) of $($cases.Count) cases passed"
exit $(if ($failed) { 1 } else { 0 })
