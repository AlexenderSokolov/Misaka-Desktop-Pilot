# Only for a fresh disposable Windows runner. This installs a real program.
param(
    [Parameter(Mandatory)][string]$Candidate,
    [Parameter(Mandatory)][string]$Gui
)
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
    throw 'Run the native rehearsal on a disposable hosted Windows runner.'
}
$Candidate = (Resolve-Path $Candidate).Path
$Gui = (Resolve-Path $Gui).Path
$manifest = Get-Content "$Candidate/desktop-manifest.json" -Raw | ConvertFrom-Json
$installer = Join-Path $Candidate $manifest.installer.name
$slot = $manifest.bundleSha256.Substring(0, 12)
$parent = Join-Path $env:LOCALAPPDATA 'Programs/Misaka'
$profile = Join-Path $env:APPDATA 'Misaka/MisakaHome'
$key = 'HKCU:\Software\Luciole Studio\Misaka'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'Misaka.lnk'
foreach ($path in $parent, $key, $profile, $shortcut) {
    if (Test-Path $path) { throw 'Refusing a runner with an existing installation or user data.' }
}
if ((Get-FileHash $installer -Algorithm SHA256).Hash -ne $manifest.installer.sha256) {
    throw 'Installer digest mismatch.'
}
$project = Join-Path $env:RUNNER_TEMP '中文 研究项目'
New-Item -ItemType Directory -Path $project, $profile -Force | Out-Null
$originals = @("$project/原文.md", "$profile/settings.json")
foreach ($file in $originals) { Set-Content $file -Value '{}' -NoNewline }
function Invoke-DesktopProbe([string]$Program, [string]$Argument) {
    Write-Host "Checking $([IO.Path]::GetFileName($Program)) $Argument"
    $result = Start-Process -FilePath $Program -ArgumentList $Argument -WindowStyle Hidden -PassThru -Wait
    if ($result.ExitCode -ne 0) { throw "Desktop check for $([IO.Path]::GetFileName($Program)) exited with $($result.ExitCode)" }
}
Invoke-DesktopProbe $installer '/S'
$before = (Get-FileHash $shortcut).Hash
$installed = Join-Path $parent $slot
$payload = Join-Path $Candidate 'win-unpacked'
$index = Join-Path $payload 'resources/web/index.html'
$saved = [IO.File]::ReadAllBytes($index)
$broken = Join-Path $env:RUNNER_TEMP 'broken-upgrade.exe'
try {
    # Build an invalid second slot from a disposable copy. Only the staged HTML changes.
    Add-Content -LiteralPath $index -Value '<!-- fixture -->'
    & makensis /V2 /INPUTCHARSET UTF8 '/DAPP_VERSION=99.0.0' '/DSLOT=invalid-test' "/DPAYLOAD=$payload" "/DOUTPUT=$broken" "$Gui/apps/desktop/build/installer.nsi"
    if ($LASTEXITCODE) { throw 'Could not build the damaged upgrade fixture.' }
    $failed = Start-Process -FilePath $broken -ArgumentList '/S' -WindowStyle Hidden -PassThru -Wait
    if ($failed.ExitCode -ne 43) { throw "Damaged upgrade expected a failed app check, got $($failed.ExitCode)." }
} finally {
    [IO.File]::WriteAllBytes($index, $saved)
}
if ((Test-Path "$parent/invalid-test") -or (Get-FileHash $shortcut).Hash -ne $before -or
    (Get-ItemPropertyValue $key -Name Current) -ne $slot) {
    throw 'Failed upgrade changed the working installation.'
}
Invoke-DesktopProbe "$installed/Misaka.exe" '--misaka-verify-install'
Invoke-DesktopProbe "$installed/Uninstall.exe" '/S'
if ((Test-Path $installed) -or (Test-Path $shortcut)) { throw 'Incomplete uninstall.' }
foreach ($file in $originals) {
    if ((Get-Content $file -Raw) -ne '{}') { throw 'Profile or project changed.' }
}
