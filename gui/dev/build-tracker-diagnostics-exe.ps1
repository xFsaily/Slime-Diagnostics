$ErrorActionPreference = 'Stop'

$project = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$staging = Join-Path $project 'build/diagnostics/windows-installer'
$final = Join-Path $staging 'final'
$wix = Join-Path $staging 'wix'
$temporary = Join-Path $staging 'wix-exe-temp'
$version = (Get-Content -Raw -LiteralPath (Join-Path $project 'gui/package.json') -Encoding utf8 | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a three-part version' }
$package = Join-Path $final "Slime-Diagnostics-$version-Setup-x64.msi"
$installer = Join-Path $final "Slime-Diagnostics-$version-Upgrade-WiX-x64.exe"
$source = Join-Path $project 'gui/electron/resources/TrackerDiagnosticsBundle.wxs'
$object = Join-Path $final 'TrackerDiagnosticsBundle.wixobj'
$icon = Join-Path $project 'gui/electron/resources/icons/icon.ico'
$logo = Join-Path $project 'gui/electron/resources/icons/64x64.png'
$license = Join-Path $final 'license.rtf'
$extension = Join-Path $wix 'WixBalExtension.dll'

[IO.Directory]::CreateDirectory($temporary) | Out-Null
foreach ($inputFile in $package, $license, $extension, $icon, $logo) {
    if (!(Test-Path -LiteralPath $inputFile -PathType Leaf)) {
        throw "Build the Slime Diagnostics MSI and stage WiX first. Missing: $inputFile"
    }
}

function Invoke-WixTool([string]$name, [string[]]$toolArguments) {
    $processInfo = [Diagnostics.ProcessStartInfo]::new()
    $processInfo.FileName = Join-Path $wix ($name + '.exe')
    $processInfo.UseShellExecute = $false
    $processInfo.CreateNoWindow = $true
    $processInfo.Environment['WIX_TEMP'] = $temporary
    $processInfo.Environment['TEMP'] = $temporary
    $processInfo.Environment['TMP'] = $temporary
    foreach ($argument in $toolArguments) {
        $processInfo.ArgumentList.Add($argument)
    }
    $process = [Diagnostics.Process]::Start($processInfo)
    try {
        $process.WaitForExit()
        if ($process.ExitCode) {
            throw "$name exited with code $($process.ExitCode)."
        }
    } finally {
        $process.Dispose()
    }
}

Invoke-WixTool 'candle' @(
    '-nologo', '-ext', $extension, "-dAppVersion=$version", "-dMsi=$package", "-dIcon=$icon",
    "-dLogo=$logo", "-dLicense=$license", '-out', $object, $source
)
Invoke-WixTool 'light' @('-nologo', '-ext', $extension, '-out', $installer, $object)
Write-Output $installer
