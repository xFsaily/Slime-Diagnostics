function Test-BeginnerListener([int]$Port) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return $Port -in $listeners.Port
}

function Assert-BeginnerServerPorts {
    foreach ($port in 21110, 21112) {
        if (Test-BeginnerListener $port) {
            $label = 'another program'
            try {
                $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop | Select-Object -First 1
                $owner = Get-Process -Id $listener.OwningProcess -ErrorAction Stop
                $label = "$($owner.ProcessName) (PID $($owner.Id))"
            } catch {}
            throw "Port $port is in use by $label. Close the other SlimeVR instance before starting this server. Use -UsbOnly for USB checks alone."
        }
    }
}

function Get-BeginnerJavaError([int]$ExitCode) {
    $hex = $ExitCode.ToString('X8')
    if ($hex -eq 'C0000142') {
        return 'Windows could not initialize Java (0xC0000142). Close duplicate instances, restart Windows and check the Application event log if the problem persists.'
    }
    return "Java exited before startup (code $ExitCode / 0x$hex). Check Java 17+, ports, and .beginner-data\logs."
}

# The development launcher can use Gradle's compiled output without building a distribution.
# Keep the existing server jar last for third-party dependencies and resources.
function Get-BeginnerClassPath {
    @(
        'server\desktop\build\classes\kotlin\main'
        'server\desktop\build\classes\java\main'
        'server\core\build\classes\kotlin\main'
        'server\core\build\classes\java\main'
        'solarxr-protocol\protocol\java\build\classes\java\main'
        'server\desktop\build\libs\slimevr.jar'
    ) | ForEach-Object { Join-Path $PSScriptRoot $_ }
}

function Get-BeginnerLaunchArguments {
    $paths = @(Get-BeginnerClassPath)
    $jar = Get-Item -LiteralPath $paths[-1]
    $markers = @(
        (Join-Path $paths[0] 'dev\slimevr\desktop\serial\DesktopConsoleWire.class')
        (Join-Path $paths[2] 'dev\slimevr\serial\ConsoleHub.class')
        (Join-Path $paths[4] 'solarxr_protocol\rpc\SmolConsoleRequest.class')
    )
    foreach ($marker in $markers) {
        if (!(Test-Path -LiteralPath $marker -PathType Leaf) -or
            (Get-Item -LiteralPath $marker).LastWriteTimeUtc -lt $jar.LastWriteTimeUtc) {
            return @('-jar', ('"{0}"' -f $jar.FullName))
        }
    }
    return @('-cp', ('"{0}"' -f ($paths -join ';')), 'dev.slimevr.desktop.Main')
}

function Test-BeginnerServerCommand([string]$CommandLine) {
    $paths = @(Get-BeginnerClassPath)
    $dataPath = Join-Path $PSScriptRoot '.beginner-data'
    $jarArgument = '(?:^|\s)-jar\s+"?' + [regex]::Escape($paths[-1]) + '"?(?:\s|$)'
    $classes = '(?:^|\s)-cp\s+"' + [regex]::Escape(($paths -join ';')) + '"\s+dev\.slimevr\.desktop\.Main(?:\s|$)'
    $dataArgument = '(?:^|\s)"?-Dslimevr\.dataDir=' + [regex]::Escape($dataPath) + '"?(?:\s|$)'
    return ($CommandLine -match $jarArgument -or $CommandLine -match $classes) -and $CommandLine -match $dataArgument
}

# Only reuse or stop a listener verified against this checkout.
function Get-BeginnerEndpoint([int]$Port) {
    if (!(Test-BeginnerListener $Port)) { return }
    $owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen | Select-Object -ExpandProperty OwningProcess -Unique)
    if ($owners.Count -ne 1) { throw "Unable to identify the process on port $Port." }

    $process = Get-Process -Id $owners[0]
    $info = Get-CimInstance Win32_Process -Filter "ProcessId=$($process.Id)"
    $belongsToBeginner = $false
    if ($Port -eq 21111 -and $info.Name -in @('java.exe', 'javaw.exe')) {
        $belongsToBeginner = Test-BeginnerServerCommand $info.CommandLine
    } elseif ($Port -eq 5174 -and $info.Name -eq 'node.exe' -and $info.CommandLine -match 'node_modules[/\\]vite[/\\]bin[/\\]vite\.js') {
        # Windows PowerShell 5.1 misdecodes non-ASCII paths when JSON lacks a charset.
        # Read the bytes explicitly so even an already running Vite instance works.
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5174/api/beginner/status' -TimeoutSec 5 -MaximumRedirection 0
            $status = [Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json
            $belongsToBeginner = $status.worktree -is [string] -and $status.worktree -eq $PSScriptRoot
        } catch {
            throw "Could not verify the preview on port $Port. $($_.Exception.Message)"
        }
    }
    if (!$belongsToBeginner) { throw "Port $Port is owned by $($process.ProcessName) (PID $($process.Id)) outside this workspace." }
    return $process
}
