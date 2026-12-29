param(
    [string]$ApplicationDirectory,
    [string]$Makensis,
    [uri]$PackageUrl
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$staging = Join-Path $project 'build/diagnostics/windows-installer'
$resources = Join-Path $project 'gui/electron/resources'
$fileCheck = (Resolve-Path -LiteralPath (Join-Path $project 'build/native/Release/DiagnosticsFileCheck.exe')).Path
$output = Join-Path $staging 'nsis'
if ($PackageUrl) {
    if (!$PackageUrl.IsAbsoluteUri -or $PackageUrl.UserInfo -or $PackageUrl.Fragment -or
        ($PackageUrl.Scheme -ne 'https' -and !($PackageUrl.Scheme -eq 'http' -and $PackageUrl.IsLoopback))) {
        throw 'Use a public HTTPS package URL or an HTTP loopback URL for a local test.'
    }
    $output = Join-Path $output 'web'
}
[void][IO.Directory]::CreateDirectory($output)

if (!$ApplicationDirectory) {
    $ApplicationDirectory = Join-Path $staging 'artifacts/win-unpacked'
}
$ApplicationDirectory = (Resolve-Path -LiteralPath $ApplicationDirectory).Path.TrimEnd('\')
if (!(Test-Path -LiteralPath (Join-Path $ApplicationDirectory 'Slime Diagnostics.exe') -PathType Leaf)) {
    throw 'Package the Windows desktop app with electron-builder.diagnostics.yml before building the installer.'
}
foreach ($component in @(
    'slimevr-openvr-driver-win64/driver.vrdrivermanifest',
    'slimevr-openvr-driver-win64/bin/win64/driver_slimevr.dll',
    'slimevr-openvr-driver-win64/resources/settings/default.vrsettings',
    'licenses/SlimeVR-OpenVR-Driver/LICENSE-MIT',
    'licenses/SlimeVR-OpenVR-Driver/LICENSE-APACHE'
)) {
    if (!(Test-Path -LiteralPath (Join-Path $ApplicationDirectory "resources/$component") -PathType Leaf)) {
        throw "SteamVR component missing: $component. Rebuild the desktop application."
    }
}
$version = (Get-Content -Raw -LiteralPath (Join-Path $project 'gui/package.json') -Encoding utf8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a three-part Diagnostics version.' }
$appVersion = (Get-Item -LiteralPath (Join-Path $ApplicationDirectory 'Slime Diagnostics.exe')).VersionInfo.FileVersion
if ($appVersion -ne $version) { throw "Desktop version $appVersion does not match Diagnostics $version. Rebuild the desktop application." }
if (!$Makensis) {
    $command = Get-Command makensis.exe -ErrorAction SilentlyContinue
    if ($command) {
        $Makensis = $command.Source
    } else {
        $cache = Join-Path $staging 'builder-cache'
        $candidate = Get-ChildItem -LiteralPath $cache -Filter 'makensis.exe' -File -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.Directory.Name -eq 'Bin' } | Select-Object -First 1
        if (!$candidate) {
            throw 'Install NSIS or pass the path to makensis.exe with -Makensis.'
        }
        $Makensis = $candidate.FullName
    }
}
$Makensis = (Resolve-Path -LiteralPath $Makensis).Path

$entries = @(Get-ChildItem -LiteralPath $ApplicationDirectory -Recurse -Force)
if ($entries | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } | Select-Object -First 1) {
    throw 'The staged application must not contain filesystem links.'
}
$uninstallFiles = Join-Path $output 'uninstall-files.nsh'
$uninstallDirs = Join-Path $output 'uninstall-dirs.nsh'
$entries | Where-Object { !$_.PSIsContainer } | Sort-Object FullName | ForEach-Object {
    $relative = [IO.Path]::GetRelativePath($ApplicationDirectory, $_.FullName).Replace('$', '$$')
    "  !insertmacro DeleteInstalledFile ""$relative"""
} | Set-Content -LiteralPath $uninstallFiles -Encoding utf8BOM
$entries | Where-Object PSIsContainer | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
    $relative = [IO.Path]::GetRelativePath($ApplicationDirectory, $_.FullName).Replace('$', '$$')
    '  RMDir "$INSTDIR\' + $relative + '"'
} | Set-Content -LiteralPath $uninstallDirs -Encoding utf8BOM

$installerName = "Slime-Diagnostics-$version-Setup-x64.exe"
$packageArguments = @()
if ($PackageUrl) {
    $installerName = "Slime-Diagnostics-$version-Web-Setup-x64.exe"
    $plugin = Get-ChildItem -LiteralPath (Join-Path $staging 'builder-cache') -Filter 'INetC.dll' -File -Recurse |
        Where-Object {
            $_.Directory.Name -eq 'x86-unicode' -and
            (Test-Path -LiteralPath (Join-Path $_.DirectoryName 'StdUtils.dll')) -and
            (Test-Path -LiteralPath (Join-Path $_.DirectoryName 'nsisunz.dll'))
        } | Select-Object -First 1
    if (!$plugin) {
        throw 'Stage the electron-builder NSIS resources to build the web installer.'
    }
    $payload = Join-Path $output "Slime-Diagnostics-$version-win64.zip"
    $temporaryPayload = Join-Path $output ('payload-' + [Guid]::NewGuid().ToString('N') + '.zip')
    try {
        [IO.Compression.ZipFile]::CreateFromDirectory($ApplicationDirectory, $temporaryPayload, [IO.Compression.CompressionLevel]::Fastest, $false)
        [IO.File]::Move($temporaryPayload, $payload, $true)
    } finally {
        if (Test-Path -LiteralPath $temporaryPayload) { [IO.File]::Delete($temporaryPayload) }
    }
    $safeUrl = $PackageUrl.AbsoluteUri.Replace('$', '$$')
    $packageArguments = @(
        "/DPACKAGE_URL=$safeUrl",
        "/DPACKAGE_HASH=$((Get-FileHash -LiteralPath $payload).Hash)",
        "/DPACKAGE_PLUGINS=$($plugin.DirectoryName)"
    )
}

$installer = Join-Path $output $installerName
$start = [Diagnostics.ProcessStartInfo]::new()
$start.FileName = $Makensis
$start.WorkingDirectory = $output
$start.UseShellExecute = $false
$start.Environment['TEMP'] = $output
$start.Environment['TMP'] = $output
$arguments = @(
    '/V3', '/INPUTCHARSET', 'UTF8',
    "/DAPP_VERSION=$version",
    "/DFILE_CHECK=$fileCheck",
    "/DOUTPUT_EXE=$installer",
    "/DAPP_FILES=$ApplicationDirectory",
    "/DAPP_ICON=$(Join-Path $resources 'icons/icon.ico')",
    "/DAPP_LICENSE=$(Join-Path $project 'LICENSE-MIT')",
    "/DUNINSTALL_FILES=$uninstallFiles",
    "/DUNINSTALL_DIRS=$uninstallDirs"
) + $packageArguments + (Join-Path $resources 'windows-diagnostics.nsi')
foreach ($argument in $arguments) {
    $start.ArgumentList.Add($argument)
}
$process = [Diagnostics.Process]::Start($start)
try {
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) {
        throw "makensis exited with code $($process.ExitCode)."
    }
} finally {
    $process.Dispose()
}
Write-Output $installer
if ($PackageUrl) {
    Write-Output $payload
}
