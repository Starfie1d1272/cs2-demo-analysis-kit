# Only for an ephemeral native Windows CI runner. All contents are synthetic.
param(
    [Parameter(Mandatory)][string]$Installer,
    [Parameter(Mandatory)][string]$UpgradeInstaller,
    [Parameter(Mandatory)][string]$UpgradeVersion
)
$ErrorActionPreference = 'Stop'
if (!$env:RUNNER_TEMP -or $env:GITHUB_ACTIONS -ne 'true') { throw 'Requires ephemeral CI runner' }
$root = Join-Path $env:RUNNER_TEMP 'Studio 安装 验证'
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{FCC65984-6FD6-4003-96FF-7029F2376C83}_is1'
$storageKey = 'HKCU:\Software\Starfie1d1272\DAK Studio'
if ((Test-Path $key) -or (Test-Path $storageKey)) { throw 'Existing Studio setup cannot be touched' }
$target = Join-Path $root '程序 空格'
$old = Join-Path $root '旧版根目录/dak-studio'
$library = Join-Path $old 'userdata'
New-Item -ItemType Directory -Force "$library/demos", "$old/assets", "$old/cache", "$old/updates" | Out-Null
Set-Content -LiteralPath "$old/keep.txt" -Value 'foreign file'
Set-Content -LiteralPath "$old/dak-studio.exe" -Value 'unowned placeholder'
Set-Content -LiteralPath "$library/demos/demo.zip" -Value 'original ZIP'
Set-Content -LiteralPath "$old/assets/keep.dat" -Value 'original asset'
Set-Content -LiteralPath "$old/cache/keep.dat" -Value 'original cache'
Set-Content -LiteralPath "$old/updates/keep.dat" -Value 'original update file'
$env:STUDIO_TEST_DATABASE = "$library/studio.sqlite"
uv run --project python --frozen python -c "import os,sqlite3; db=sqlite3.connect(os.environ['STUDIO_TEST_DATABASE']); db.execute('create table records (namespace text not null, key text not null, value text not null, primary key (namespace,key))'); db.execute('insert into records values (?,?,?)', ('fixture','record','1')); db.commit(); db.close()"
if ($LASTEXITCODE -ne 0) { throw 'Failed to create SQLite fixture' }
$files = @(Get-ChildItem -LiteralPath $old -Recurse -File | ForEach-Object FullName)
$before = @{}
foreach ($file in $files) { $before[$file] = (Get-FileHash -LiteralPath $file).Hash }

function Assert-Fixture {
    foreach ($file in $files) {
        if ((Get-FileHash -LiteralPath $file).Hash -ne $before[$file]) { throw "Changed original: $file" }
    }
}
function Setup($exe, $directory, $logName, $expected, [string[]]$extra = @(), $guardLog = $true) {
    $log = Join-Path $root $logName
    $arguments = @('/VERYSILENT','/SP-','/SUPPRESSMSGBOXES','/NORESTART',"/DIR=`"$directory`"","/LOG=`"$log`"") + $extra
    $proc = Start-Process -FilePath $exe -ArgumentList $arguments -PassThru
    if (!$proc.WaitForExit(120000)) { throw "Installer timed out: $log" }
    if (($proc.ExitCode -eq 0) -ne $expected) { throw "Unexpected exit $($proc.ExitCode) in $log" }
    if (!$expected -and $guardLog -and ((Get-Content -LiteralPath $log -Raw) -notmatch 'directory.rejected')) {
        throw "Expected guard did not block the installer: $log"
    }
}
$fresh = Join-Path $root '全新安装'
# A truly empty existing directory is a valid fresh install target.
New-Item -ItemType Directory -Path $fresh | Out-Null
Setup $Installer $fresh 'fresh-default.log' $true
if (Test-Path $storageKey) { throw 'Fresh install should use the default library' }
$freshUninstaller = (Get-ChildItem "$fresh/unins*.exe" -File).FullName
$freshExit = Start-Process $freshUninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait -PassThru
if ($freshExit.ExitCode -ne 0 -or (Test-Path $key)) { throw 'Fresh test installation did not uninstall' }
# A stale registry entry must not confer ownership of an arbitrary non-empty folder.
New-Item -Path $key -Force | Out-Null
New-ItemProperty -Path $key -Name 'Inno Setup: App Path' -Value $old -PropertyType String | Out-Null
New-ItemProperty -Path $key -Name 'DisplayVersion' -Value '0.1.0' -PropertyType String | Out-Null
Setup $Installer $old 'stale-owner-rejected.log' $false
Remove-Item -LiteralPath $key
Setup $Installer $old 'old-runtime-rejected.log' $false
Setup $Installer ([IO.Path]::GetPathRoot($root)) 'drive-root-rejected.log' $false @() $false
Setup $Installer $target 'custom-first.log' $true @("/DAK_DATA_DIR=`"$library`"")
if ((Get-ItemPropertyValue $storageKey UserdataPath) -ne $library) { throw 'Explicit prior library was not retained' }
if (!(Test-Path "$target/_internal/bin/cs2df.exe") -or !(Test-Path "$target/_internal/studio_web/index.html")) { throw 'Incomplete runtime' }
if (Test-Path "$target/userdata") { throw 'Data must be outside installation' }
Set-Content -LiteralPath "$target/unmanaged.txt" -Value 'preserve non-install files'
$junction = Join-Path $target 'foreign-link'
New-Item -ItemType Junction -Path $junction -Target "$old/assets" | Out-Null
Setup $UpgradeInstaller $target 'junction-rejected.log' $false
cmd /c rmdir "$junction"
if ($LASTEXITCODE -ne 0 -or (Test-Path $junction)) { throw 'Failed to remove fixture junction' }
Assert-Fixture
Setup $UpgradeInstaller $target 'upgrade.log' $true @('/DAK_UPDATE_RELAUNCH=1','/DAK_UPDATE_ID=isolated-ci')
if ((Get-ItemPropertyValue $key DisplayVersion) -ne $UpgradeVersion) { throw 'Registry did not transition to new version' }
$deadline = (Get-Date).AddSeconds(45)
do {
    Start-Sleep -Milliseconds 500
    $app = @(Get-Process 'dak-studio' -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$target\dak-studio.exe" -and $_.MainWindowHandle -ne [IntPtr]::Zero })
} until ($app.Count -ge 1 -or (Get-Date) -gt $deadline)
if ($app.Count -ne 1) { throw 'Updated Studio did not start exactly once' }
if (!$app[0].CloseMainWindow() -or !$app[0].WaitForExit(15000)) { throw 'Studio did not close normally' }
if ((Get-Content "$target/unmanaged.txt") -ne 'preserve non-install files') { throw 'Unmanaged file changed' }
Assert-Fixture
Setup $Installer $target 'downgrade-rejected.log' $false
$uninstaller = (Get-ChildItem "$target/unins*.exe" -File).FullName
# Substitute an existing owned resource subtree with a junction before uninstall.
$owned = Join-Path $target '_internal/studio_web'
$savedOwned = Join-Path $root 'owned-web-restore'
Move-Item -LiteralPath $owned -Destination $savedOwned
$outside = Join-Path $root 'uninstall-external'
New-Item -ItemType Directory -Path $outside | Out-Null
Set-Content -LiteralPath "$outside/index.html" -Value 'external sentinel'
$sentinelHash = (Get-FileHash -LiteralPath "$outside/index.html").Hash
New-Item -ItemType Junction -Path $owned -Target $outside | Out-Null
$rejected = Start-Process $uninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART',"/LOG=`"$root/uninstall-junction-rejected.log`"" -Wait -PassThru
if ($rejected.ExitCode -eq 0 -or !(Test-Path $key) -or !(Test-Path "$target/dak-studio.exe") -or
    !(Test-Path "$outside/index.html") -or (Get-FileHash -LiteralPath "$outside/index.html").Hash -ne $sentinelHash) {
    throw 'Uninstall traversed an unowned junction or removed active installation'
}
cmd /c rmdir "$owned"
if ($LASTEXITCODE -ne 0 -or (Test-Path $owned)) { throw 'Failed to remove uninstall fixture junction' }
Move-Item -LiteralPath $savedOwned -Destination $owned
$proc = Start-Process $uninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait -PassThru
if ($proc.ExitCode -ne 0 -or (Test-Path $key) -or (Test-Path "$target/dak-studio.exe") -or !(Test-Path "$target/unmanaged.txt")) {
    throw 'Uninstall did not honor Inno ownership'
}
Assert-Fixture
# Uninstall preserves the custom data reference; the next explicit default selection
# must not silently reopen that previous library.
$defaultAgain = Join-Path $root 'default-reinstall'
Setup $Installer $defaultAgain 'default-reinstall.log' $true
if (Get-ItemProperty -Path $storageKey -Name UserdataPath -ErrorAction SilentlyContinue) {
    throw 'Default selection retained the previous custom library'
}
$uninstaller = (Get-ChildItem "$defaultAgain/unins*.exe" -File).FullName
$proc = Start-Process $uninstaller -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait -PassThru
if ($proc.ExitCode -ne 0) { throw 'Default reinstall uninstallation failed' }
Assert-Fixture
Write-Host 'Studio native install, relaunch, downgrade rejection, original-directory hashes and uninstall passed'
