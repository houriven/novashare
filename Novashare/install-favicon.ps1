$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$site = Join-Path $root 'Novashare'
if (!(Test-Path -LiteralPath (Join-Path $site 'index.html'))) { throw 'Place this script and icon files in the GitHub repository root (the folder containing Novashare).' }
$links = @'
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
'@
$utf8 = New-Object System.Text.UTF8Encoding($false)
$pages = @(Get-ChildItem -LiteralPath $site -Filter '*.html' -File -Recurse)
$rootIndex = Join-Path $root 'index.html'
if (Test-Path -LiteralPath $rootIndex) { $pages += Get-Item -LiteralPath $rootIndex }
$count = 0
foreach ($page in $pages) {
  $html = [System.IO.File]::ReadAllText($page.FullName)
  if ($html -notmatch '(?i)</head\s*>') { continue }
  $html = [regex]::Replace($html, '(?i)<link\b(?=[^>]*\brel\s*=\s*["''](?:shortcut\s+icon|icon|apple-touch-icon(?:-precomposed)?)["''])[^>]*>\s*', '')
  $html = [regex]::Replace($html, '(?i)</head\s*>', ($links + "`r`n</head>"), 1)
  [System.IO.File]::WriteAllText($page.FullName, $html, $utf8)
  $count++
}
Write-Host "Updated $count HTML pages. Review in GitHub Desktop, then commit and push."
