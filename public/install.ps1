# Installs the spark command (Spark Studio in the terminal) for the current user.
#
#   irm https://sparkstudioai.vercel.app/install.ps1 | iex
#
# It goes in %LOCALAPPDATA%\Programs\Spark CLI and onto your PATH. Without Node.js 20 or newer
# on the computer, it also gets its own copy of Node.js from nodejs.org.
# To remove it: delete that folder, and take its bin folder off your PATH.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $releases = if ($env:SPARK_RELEASES_URL) { $env:SPARK_RELEASES_URL } else { 'https://github.com/warkhora/Spark-Studio/releases' }
  $dir = if ($env:SPARK_CLI_HOME) { $env:SPARK_CLI_HOME } else { Join-Path $env:LOCALAPPDATA 'Programs\Spark CLI' }
  $bin = Join-Path $dir 'bin'
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('spark-' + [Guid]::NewGuid().ToString('N'))

  function Save-File($url, $file) { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file }
  function Assert-Sum($file, $sum) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $sum) { throw 'A download was damaged. Run the command again.' }
  }
  function Write-Text($file, $text) { [IO.File]::WriteAllText($file, $text, (New-Object Text.ASCIIEncoding)) }

  try {
    New-Item -ItemType Directory -Force -Path $tmp, $bin | Out-Null
    Write-Host 'Installing Spark...'

    Save-File "$releases/latest/download/spark.mjs" "$tmp\spark.mjs"
    Save-File "$releases/latest/download/spark.mjs.sha256" "$tmp\spark.sha256"
    Assert-Sum "$tmp\spark.mjs" ((Get-Content -LiteralPath "$tmp\spark.sha256" -TotalCount 1) -split '\s+')[0]

    # Node.js runs it
    $own = Join-Path $dir 'node\node.exe'
    $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if ($env:SPARK_OWN_NODE -or ($node -and [int]((& $node -p 'process.versions.node.split(String.fromCharCode(46))[0]')) -lt 20)) { $node = $null }
    if (-not $node -and -not (Test-Path -LiteralPath $own)) {
      Write-Host 'Getting Node.js, which Spark runs on...'
      $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'win-arm64' } else { 'win-x64' }
      $dist = 'https://nodejs.org/dist/latest-v24.x'
      Save-File "$dist/SHASUMS256.txt" "$tmp\sums.txt"
      $row = Get-Content -LiteralPath "$tmp\sums.txt" | Where-Object { $_ -match "\s$arch/node\.exe$" } | Select-Object -First 1
      if (-not $row) { throw 'nodejs.org has no Node.js for this computer. Install Node.js from https://nodejs.org and run this again.' }
      Save-File "$dist/$arch/node.exe" "$tmp\node.exe"
      Assert-Sum "$tmp\node.exe" ($row -split '\s+')[0]
      New-Item -ItemType Directory -Force -Path (Split-Path $own) | Out-Null
      Move-Item -Force -LiteralPath "$tmp\node.exe" -Destination $own
    }

    Move-Item -Force -LiteralPath "$tmp\spark.mjs" -Destination (Join-Path $dir 'spark.mjs')
    Write-Text (Join-Path $bin 'spark.cmd') (@(
      '@echo off'
      'setlocal'
      'set "SPARK_NODE=node"'
      'if exist "%~dp0..\node\node.exe" set "SPARK_NODE=%~dp0..\node\node.exe"'
      '"%SPARK_NODE%" "%~dp0..\spark.mjs" %*'
      'exit /b %errorlevel%'
      ''
    ) -join "`r`n")
    # Git Bash
    Write-Text (Join-Path $bin 'spark') (@(
      '#!/bin/sh'
      "# Spark Studio's command line."
      'DIR="$(cygpath -m "$(dirname "$0")/.." 2>/dev/null || echo "$(dirname "$0")/..")"'
      'NODE=node'
      'if [ -x "$DIR/node/node.exe" ]; then NODE="$DIR/node/node.exe"; fi'
      'exec "$NODE" "$DIR/spark.mjs" "$@"'
      ''
    ) -join "`n")

    $version = & (Join-Path $bin 'spark.cmd') --version
    if ($LASTEXITCODE -ne 0) { throw 'Spark was installed, but it does not start.' }

    if (-not $env:SPARK_NO_PATH) {
      # in the registry: setx cuts a long PATH short
      $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
      $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
      if (-not (@($old -split ';' | ForEach-Object { $_.TrimEnd('\') }) -contains $bin)) {
        $key.SetValue('Path', (@(@($old -split ';' | Where-Object { $_ }) + $bin) -join ';'), 'ExpandString')
        # tells running programs to read it again
        [Environment]::SetEnvironmentVariable('SPARK_PATH_REFRESH', '1', 'User')
        [Environment]::SetEnvironmentVariable('SPARK_PATH_REFRESH', $null, 'User')
      }
      $key.Close()
      if (-not (@($env:Path -split ';') -contains $bin)) { $env:Path += ";$bin" }
    }

    Write-Host "Spark $version is installed." -ForegroundColor Green
    $first = (Get-Command spark -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if ($first -and (Split-Path $first) -ne $bin) { Write-Host "Typing spark runs another copy first: $first" -ForegroundColor Yellow }
    Write-Host ''
    Write-Host 'Set an API key, then type spark in a project folder:'
    Write-Host ''
    Write-Host '  $env:ANTHROPIC_API_KEY = "your key"'
    Write-Host '  spark'
    Write-Host ''
  } catch {
    Write-Host "Spark could not be installed: $($_.Exception.Message)" -ForegroundColor Red
  } finally {
    Remove-Item -Recurse -Force -LiteralPath $tmp -ErrorAction SilentlyContinue
  }
}
