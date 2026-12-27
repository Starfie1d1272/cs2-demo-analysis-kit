$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP 'studio-signed-fixture'
$releases = Join-Path $root 'releases'
$target = Join-Path $env:LOCALAPPDATA 'Programs/DAK Signed Fixture'
$versionDir = Join-Path $releases 'v0.8.15'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{FCC65984-6FD6-4003-96FF-7029F2376C83}_is1'
if (Test-Path $key) { throw 'CI runner already has Studio' }
$payload = (Get-ChildItem -Directory python/dist -Filter 'dak-studio-0.8.15-build-*' | Select-Object -First 1).FullName + '/dak-studio'
./scripts/build-studio-installer.ps1 -Version 0.8.15 -PayloadDir $payload -OutputDir $versionDir
$installer = Get-Item -LiteralPath "$versionDir/DAK-Studio-Setup-0.8.15.exe"
$hash = (Get-FileHash -LiteralPath $installer.FullName).Hash.ToLowerInvariant()
$signed = [ordered]@{
    schemaVersion = 'cs2-demo-analysis-kit/update-2'; version = '0.8.15'; channel = 'stable'
    assets = @{windowsInstaller = @{
        platform = 'windows-x64'; name = $installer.Name; size = $installer.Length; sha256 = $hash
        urls = @("https://localhost:45431/releases/v0.8.15/$($installer.Name)")
    }}
} | ConvertTo-Json -Depth 6
Set-Content -LiteralPath "$releases/latest-v2.json" -Value $signed -Encoding utf8NoBOM
$env:STUDIO_FIXTURE_SECRET = Get-Content -LiteralPath "$root/private.ed25519" -Raw
uv run --project python --frozen python scripts/sign-update-manifest.py "$releases/latest-v2.json" "$releases/latest-v2.json.sig" --key-env STUDIO_FIXTURE_SECRET --verify-public-key $env:STUDIO_UPDATE_PUBLIC_KEY
if ($LASTEXITCODE -ne 0) { throw 'Could not sign fixture' }
Remove-Item Env:STUDIO_FIXTURE_SECRET
$python = (Resolve-Path python/.venv/Scripts/python.exe).Path
$server = Start-Process $python -ArgumentList @('scripts/fixture-studio-https.py',('"{0}"' -f $root)) -PassThru
try {
    $startExe = (Resolve-Path "./dist/DAK-Studio-Setup-$($env:DESKTOP_TAG.Substring(1)).exe").Path
    $installLog = Join-Path $root 'fixture-initial-setup.log'
    $arguments = @('/VERYSILENT','/SP-','/SUPPRESSMSGBOXES','/NORESTART',"/DIR=`"$target`"","/LOG=`"$installLog`"")
    $initial = Start-Process -FilePath $startExe -ArgumentList $arguments -PassThru
    if (!$initial.WaitForExit(120000) -or $initial.ExitCode -ne 0) {
        if (Test-Path -LiteralPath $installLog) { Get-Content -LiteralPath $installLog -Tail 40 }
        throw "Install fixture n failed: $($initial.ExitCode)"
    }
    if ((Get-ItemPropertyValue $key DisplayVersion) -ne '0.8.14') { throw 'Initial installed version not n' }
    $original = "$env:APPDATA/DAK Studio/userdata"
    New-Item -ItemType Directory -Force "$original/demos" | Out-Null
    Set-Content "$original/demos/original.zip" 'synthetic existing ZIP'
    $zipHash = (Get-FileHash "$original/demos/original.zip").Hash
    $n = Start-Process "$target/dak-studio.exe" -PassThru
    if (!$n.WaitForExit(120000)) {
        Get-ChildItem -LiteralPath "$env:APPDATA/DAK Studio/cache/logs" -File -ErrorAction SilentlyContinue | ForEach-Object {
            Get-Content -LiteralPath $_.FullName -Tail 35
        }
        throw 'n version did not hand off to automatic signed updater'
    }
    $limit = (Get-Date).AddSeconds(60)
    do {
        $apps = @(Get-Process 'dak-studio' -ErrorAction SilentlyContinue | Where-Object {$_.Path -eq "$target\dak-studio.exe" -and $_.MainWindowTitle -eq 'DAK Studio 0.8.15'})
        if ($apps.Count -eq 1) { break }
        Start-Sleep -Milliseconds 400
    } while ((Get-Date) -lt $limit)
    if ($apps.Count -ne 1 -or (Get-ItemPropertyValue $key DisplayVersion) -ne '0.8.15') {
        throw 'Expected one genuine n+1 application relaunch and upgraded registry'
    }
    if ((Get-FileHash "$original/demos/original.zip").Hash -ne $zipHash) { throw 'Original data was modified' }
    $log = Get-ChildItem -LiteralPath "$env:APPDATA/DAK Studio/updates" -Filter 'setup-0.8.15-*.log' | Select-Object -First 1
    if (!$log -or (Get-Content -LiteralPath $log.FullName -Raw) -notmatch 'updateMode=1 updateId=') { throw 'Missing automatic updater evidence' }
    Write-Host 'PASS: real 0.8.14 -> 0.8.15 frozen Windows automatic update; TLS verified, manifest verified, installer installed, n+1 relaunched exactly once, original ZIP unchanged.'
    [void]$apps[0].CloseMainWindow()
} finally {
    if (!$server.HasExited) { $server.Kill() }
}
