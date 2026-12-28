param(
    [string]$Version = (Get-Content "$PSScriptRoot/../package.json" -Raw | ConvertFrom-Json).version,
    [string]$ArtifactVersion = $Version,
    [string]$PayloadDir = "$PSScriptRoot/../python/dist/dak-studio",
    [string]$OutputDir = "$PSScriptRoot/../dist"
)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$' -or $ArtifactVersion -notmatch '^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$') {
    throw 'Expected a numeric Studio version and stable or RC artifact version'
}
$PayloadDir = (Resolve-Path $PayloadDir).Path
foreach ($name in @('dak-studio.exe', '_internal/python315.dll', '_internal/bin/cs2df.exe', '_internal/studio_web/index.html')) {
    if (!(Test-Path -LiteralPath "$PayloadDir/$name" -PathType Leaf)) { throw "Missing Studio runtime: $name" }
}
foreach ($name in @('userdata', 'assets', 'cache', 'updates')) {
    if (Test-Path -LiteralPath "$PayloadDir/$name") { throw "User data does not belong in installer payload: $name" }
}
New-Item -ItemType Directory -Force $OutputDir | Out-Null
$OutputDir = (Resolve-Path $OutputDir).Path
$compiler = Get-Command ISCC.exe -ErrorAction SilentlyContinue
$iscc = if ($compiler) { $compiler.Source } else { "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
if (!(Test-Path -LiteralPath $iscc)) { throw 'Install Inno Setup 6.4+ from https://jrsoftware.org/isdl.php' }
& $iscc "/DAppVersion=$Version" "/DArtifactVersion=$ArtifactVersion" "/DPayloadDir=$PayloadDir" "/DOutputDir=$OutputDir" "$PSScriptRoot/../python/packaging/studio-setup.iss"
if ($LASTEXITCODE -ne 0) { throw "ISCC failed: $LASTEXITCODE" }
