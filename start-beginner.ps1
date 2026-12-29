param([switch]$Check, [switch]$WithServer, [switch]$UsbOnly)

$ErrorActionPreference = 'Stop'
if ($WithServer -and $UsbOnly) { throw 'Choose either -WithServer or -UsbOnly.' }
$gui = Join-Path $PSScriptRoot 'gui'
$jar = Join-Path $PSScriptRoot 'server\desktop\build\libs\slimevr.jar'
$runtime = Join-Path $PSScriptRoot 'build\beginner'
$data = Join-Path $PSScriptRoot '.beginner-data'
$java = Join-Path $runtime 'jre\bin\java.exe'
if ($env:SLIMEVR_BEGINNER_JAVA) { $java = $env:SLIMEVR_BEGINNER_JAVA }
$tools = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'tools\windows-tools.json') | ConvertFrom-Json
$node = Join-Path $PSScriptRoot ('build\tools\node-' + $tools.node.sha256.Substring(0, 12) + '\node.exe')
if (!(Test-Path -LiteralPath $node -PathType Leaf)) {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source
    if (!$node) { throw 'Missing Node.js. Run python tools\build_windows.py gui first.' }
}
$edge = @(
    (Get-Command msedge.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty Source)
    foreach ($hive in @('HKCU', 'HKLM')) {
        $entry = Get-ItemProperty -LiteralPath "${hive}:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe" -ErrorAction SilentlyContinue
        $entry.'(default)'
    }
    foreach ($folder in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
        if ($folder) { Join-Path $folder 'Microsoft\Edge\Application\msedge.exe' }
    }
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if (!$edge) { throw 'Microsoft Edge was not found. Install Edge and run this launcher again.' }

$vite = Join-Path $gui 'node_modules\vite\bin\vite.js'
$protocol = Join-Path $PSScriptRoot 'solarxr-protocol\protocol\typescript\dist\all_generated.js'
$required = @($vite, $protocol)
if (!$UsbOnly) { $required += @($java, $jar) }
foreach ($file in $required) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Missing $file. See the setup instructions in the root directory."
    }
}

$webPort = 5174
$serverPort = 21111
$frontendUrl = "http://127.0.0.1:$webPort"
$baseUrl = "$frontendUrl/?ip=127.0.0.1&port=$serverPort"
$url = if ($UsbOnly) { "$baseUrl&usb-only=1#/beginner-usb" } else { "$baseUrl&start=home#/" }
$mode = if ($UsbOnly) { 'USB check only' } else { 'Full SlimeVR' }
Write-Host "Slime Diagnostics: $PSScriptRoot"
Write-Host "Mode: $mode"
Write-Host "Browser: Microsoft Edge ($edge)"
Write-Host $url
if ($Check) { return }

. (Join-Path $PSScriptRoot 'beginner-endpoints.ps1')

function Wait-ForPort([int]$Port, [Diagnostics.Process]$Process) {
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($Process.HasExited) { break }
        if (Test-BeginnerListener $Port) { return }
        Start-Sleep -Milliseconds 500
    }
    if ($Port -eq $serverPort) {
        if ($Process.HasExited) { throw (Get-BeginnerJavaError $Process.ExitCode) }
        throw "Java (PID $($Process.Id)) did not open port $Port within 30 seconds. Check .beginner-data\logs before retrying."
    }
    throw "Port $Port did not start. Check the Vite console."
}

# Serialize concurrent double-clicks until both listeners are ready.
$launchLock = [Threading.Mutex]::new($false, 'Local\SlimeVR.Diagnostics.Beginner.Start')
$acquired = $false
try {
    try { $acquired = $launchLock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $acquired = $true }
    if (!$acquired) { Write-Host 'Slime Diagnostics is already starting.'; return }
    $frontend = Get-BeginnerEndpoint $webPort
    if ($frontend) { Write-Host "Reusing preview on port $webPort (PID $($frontend.Id))." }

    if (!$UsbOnly) {
        $server = Get-BeginnerEndpoint $serverPort
        if ($server) {
            Write-Host "Reusing SlimeVR Server on port $serverPort (PID $($server.Id))."
        } else {
            Assert-BeginnerServerPorts
        }
    }

    if (!$UsbOnly -and !$server) {
        $major = (Get-Item -LiteralPath $java).VersionInfo.FileMajorPart
        if ($major -gt 0 -and $major -lt 17) { throw "Java $major detected. Set SLIMEVR_BEGINNER_JAVA to Java 17 or newer, or use the bundled runtime." }
        [IO.Directory]::CreateDirectory($data) | Out-Null
        $config = Join-Path $data 'vrconfig.yml'
        if (!(Test-Path -LiteralPath $config)) {
            Set-Content -LiteralPath $config -Encoding ascii -Value @('server:', '  trackerPort: 6970')
        }

        $nativeTemp = Join-Path $data 'native-temp'
        [IO.Directory]::CreateDirectory($nativeTemp) | Out-Null
        $serverArgs = @(
            '-Xmx128m',
            ('"-Dslimevr.dataDir={0}"' -f $data),
            ('"-Djava.io.tmpdir={0}"' -f $nativeTemp),
            ('"-Djna.tmpdir={0}"' -f $nativeTemp),
            '-Dslimevr.websocket.bind=127.0.0.1',
            "-Dslimevr.websocket.port=$serverPort"
        ) + @(Get-BeginnerLaunchArguments) + @('run')
        # The development data directory is separate from the packaged SteamVR helpers.
        $bindings = Join-Path $runtime 'windows-installer\steamvr'
        $originalPath = $env:Path
        try {
            if ((Test-Path -LiteralPath (Join-Path $bindings 'SlimeVR-Bindings-Provider.exe') -PathType Leaf) -and
                (Test-Path -LiteralPath (Join-Path $bindings 'openvr_api.dll') -PathType Leaf)) {
                $env:Path = "$originalPath;$bindings"
            }
            $server = Start-Process -FilePath $java -ArgumentList $serverArgs -WorkingDirectory $data -WindowStyle Hidden -PassThru
        } catch {
            throw "Cannot start Java at $java. Check permissions and the runtime. $($_.Exception.Message)"
        } finally {
            $env:Path = $originalPath
        }
        Wait-ForPort $serverPort $server
    }
    if (!$frontend) {
        $frontend = Start-Process -FilePath $node -ArgumentList @(
            'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', "$webPort", '--strictPort'
        ) -WorkingDirectory $gui -WindowStyle Hidden -PassThru
        Wait-ForPort $webPort $frontend
    }
    Start-Process -FilePath $edge -ArgumentList $url
} finally {
    if ($acquired) { $launchLock.ReleaseMutex() }
    $launchLock.Dispose()
}
