#!/usr/bin/env pwsh
# dsh-plugin-compat publish:build tgz -> push git -> gh release.
# NOTE: ASCII only on purpose -- PowerShell 5.1 mis-parses UTF-8 scripts
# containing Chinese comments (historic house trap). Keep this file plain.
# The global gitconfig url.*insteadOf proxy rewrites pushes; bypass per-repo.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$repo = "CatmaoU/dsh-plugin-compat"
npm pack 2>$null
$tgz = Get-ChildItem -Path $root -Filter "*.tgz" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $tgz) { throw "no tgz produced" }
$version = (Get-Content package.json | ConvertFrom-Json).version
Write-Host "tgz: $($tgz.Name) version=$version"

git add -A
if (git diff --cached --quiet) { Write-Host "nothing to commit" }
else { git commit -m "v$version" }

# Bypass the global insteadOf proxy for this repo so the push goes direct.
git -c "url.https://github.com/CatmaoU/dsh-plugin-compat.git.insteadOf=https://github.com/CatmaoU/dsh-plugin-compat.git" push -u origin master
gh release create "v$version" $tgz.FullName --repo $repo --title "v$version" --notes "dsh-plugin-compat v$version - see README.md" || $true
Write-Host "done: https://github.com/$repo/releases/tag/v$version"