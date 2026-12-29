param([ValidatePattern('^COM[1-9][0-9]*$')][string]$Port)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

# Query only present Smol serial devices. A firmware read needs just its selected COM.
$portFilter = if ($Port) { " AND Name LIKE '%($Port)%'" } else { '' }
$query = @"
SELECT DeviceID, Name FROM Win32_PnPEntity
WHERE Present = TRUE AND PNPClass = 'Ports'
AND (DeviceID LIKE 'USB\\VID_1209&PID_7690%' OR DeviceID LIKE 'USB\\VID_1209&PID_7692%')$portFilter
"@
$devicePorts = @{}
foreach ($device in Get-CimInstance -Query $query) {
    $product = [regex]::Match($device.DeviceID, '(?i)^USB\\VID_1209&PID_(7690|7692)(?:&|\\)')
    if ($product.Success -and $device.Name -match '\((COM[1-9][0-9]*)\)') {
        $devicePorts[$Matches[1]] = if ($product.Groups[1].Value -eq '7690') { 'receiver' } else { 'tracker' }
    }
}

if (!$Port) {
    $sortedPorts = @($devicePorts.Keys | Sort-Object { [int]$_.Substring(3) })
    $driveInfo = @(
        foreach ($drive in [IO.DriveInfo]::GetDrives()) {
            if ($drive.DriveType -notin @('Removable', 'Fixed') -or !$drive.IsReady) { continue }
            $infoFile = Join-Path $drive.Name 'INFO_UF2.TXT'
            if ([IO.File]::Exists($infoFile) -or
                [IO.File]::Exists((Join-Path $drive.Name 'CURRENT.UF2'))) {
                $label = try { $drive.VolumeLabel } catch { $null }
                $info = try {
                    if ((Get-Item -LiteralPath $infoFile -ErrorAction Stop).Length -le 65536) {
                        Get-Content -LiteralPath $infoFile -Raw -Encoding UTF8 -ErrorAction Stop
                    }
                } catch { $null }
                @{ root = $drive.Name; label = $label; info = $info }
            }
        }
    )
    $drives = @($driveInfo | ForEach-Object { $_.root })
    ConvertTo-Json -InputObject @{
        ports = @($sortedPorts | Where-Object { $devicePorts[$_] -eq 'tracker' })
        receiverPorts = @($sortedPorts | Where-Object { $devicePorts[$_] -eq 'receiver' })
        drives = $drives
        driveInfo = $driveInfo
    } -Compress
    return
}

# Rescan before opening the port in case the USB device changed after discovery.
if (!$devicePorts.ContainsKey($Port)) {
    'null'
    return
}

function Read-FirmwareResponse {
    param(
        [IO.Ports.SerialPort]$Serial,
        [string]$Command,
        [int]$TimeoutMilliseconds
    )

    $Serial.DiscardInBuffer()
    $Serial.Write($Command + [char]13 + [char]10)

    $clock = [Diagnostics.Stopwatch]::StartNew()
    $lastLine = 0
    $receivedText = $false
    while ($clock.ElapsedMilliseconds -lt $TimeoutMilliseconds) {
        try {
            $line = $Serial.ReadLine()
        } catch [TimeoutException] {
            if ($receivedText -and $clock.ElapsedMilliseconds - $lastLine -ge 350) { break }
            continue
        }
        $lastLine = $clock.ElapsedMilliseconds
        $line = ($line -replace '\x1B\[[0-?]*[ -/]*[@-~]', '').TrimEnd()
        if ($line -and $line.Trim() -ne $Command) { $receivedText = $true }
        $line
    }
}

$serial = [IO.Ports.SerialPort]::new($Port, 115200)
$serial.Encoding = [Text.Encoding]::UTF8
$serial.DtrEnable = $true
$serial.RtsEnable = $true
$serial.ReadTimeout = 100
$serial.WriteTimeout = 500
try {
    $serial.Open()
    Start-Sleep -Milliseconds 250
    $infoLines = @(Read-FirmwareResponse -Serial $serial -Command 'info' -TimeoutMilliseconds 2500)
    if (!($infoLines -match '^\s*(?:SlimeVR[-\w]*\s+v?\d|(?:Board|SOC|Target|IMU|Firmware):\s*\S)')) {
        'null'
        return
    }

    $rawOutput = @('> info') + $infoLines
    try {
        $uptimeLines = @(Read-FirmwareResponse -Serial $serial -Command 'uptime' -TimeoutMilliseconds 1200)
        if ($uptimeLines.Count) {
            $rawOutput += @('', '> uptime') + $uptimeLines
        }
    } catch [UnauthorizedAccessException], [IO.IOException], [TimeoutException] {
        # Keep the info response if the optional uptime query loses the connection.
    }

    if ($devicePorts[$Port] -eq 'receiver') {
        try {
            $listLines = @(Read-FirmwareResponse -Serial $serial -Command 'list' -TimeoutMilliseconds 1500)
            if ($listLines.Count) {
                $rawOutput += @('', '> list') + $listLines
            }
        } catch [UnauthorizedAccessException], [IO.IOException], [TimeoutException] {
            # The firmware snapshot is still useful if the pair list is unavailable.
        }
    }

    ConvertTo-Json -InputObject (($rawOutput -join [Environment]::NewLine).TrimEnd()) -Compress
} catch [UnauthorizedAccessException], [IO.IOException], [TimeoutException] {
    'null'
} finally {
    $serial.Dispose()
}
