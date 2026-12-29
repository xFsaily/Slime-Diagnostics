param(
    [ValidateSet('tray','exit','offline','timeout','lost','frozen','reopen')]
    [string[]]$Scenario = @('tray','exit','offline','timeout','lost','frozen','reopen')
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$versions = Get-Content -Raw -LiteralPath "$repo\tools\windows-tools.json" | ConvertFrom-Json
$node = Join-Path $repo ('build\tools\node-' + $versions.node.sha256.Substring(0,12) + '\node.exe')
$electron = Join-Path $repo ('build\tools\electron-' + $versions.electron.sha256.Substring(0,12) + '\electron.exe')
$entry = Join-Path $PSScriptRoot 'windows-tray-smoke.mjs'
foreach ($case in $Scenario) {
    $testDir = (New-Item -ItemType Directory -Path "$repo\build\tray-$case-$([guid]::NewGuid())").FullName
    $params = @(('"' + $entry + '"'), '--skip-server-if-running', '--disable-background-networking',
        '--disable-gpu', ('--user-data-dir="' + $testDir + '"'), "--scenario=$case")
    $proc = Start-Process -FilePath $electron -ArgumentList $params -WindowStyle Hidden -PassThru -WorkingDirectory "$repo\gui"
    if (!$proc.WaitForExit(32000) -or $proc.ExitCode -ne 0) { throw "Check $testDir" }
    $log = Join-Path $testDir 'test.log'
    if ($case -eq 'reopen') {
        for ($i=0; $i -lt 150; $i++) {
            if (Select-String -LiteralPath $log -Pattern '^Replacement exit ' -Quiet) { break }
            Start-Sleep -Milliseconds 100
        }
    }
    $lines = Get-Content -LiteralPath $log
    $lines
    if ($lines -notcontains 'Electron exit 0, external listener still running true') { throw "Unexpected exit in $testDir" }
    if ($case -eq 'reopen') {
        if ($lines -notcontains 'OK second-instance while exiting' -or
            $lines -notcontains 'OK replacement window loaded' -or
            $lines -notcontains 'Replacement exit 0, external listener still running true' -or
            @($lines -match '^reopen restarted ').Count -ne 1) { throw "Reopen failed in $testDir" }
        & $node "$PSScriptRoot\windows-reopen-checks.mjs" $testDir $proc.Id
        if ($LASTEXITCODE -ne 0) { throw "Reopen integrity check failed in $testDir" }
    } elseif ($case -eq 'frozen') {
        if (!($lines -match '^OK frozen renderer fallback')) { throw "No close fallback in $testDir" }
    } else {
        $data = Get-Content -Raw -LiteralPath "$testDir\gui-settings.dat" | ConvertFrom-Json
        if (($data.'config.json' | ConvertFrom-Json).useTray -ne ($case -ne 'exit')) { throw "Incorrect setting in $testDir" }
    }
    "PASS $case"
}
