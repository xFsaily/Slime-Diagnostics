param(
    [Parameter(Mandatory)][string]$LogPath,
    [Parameter(Mandatory)][string]$StopFile,
    [switch]$Once
)

$ErrorActionPreference = 'Stop'
$encoding = [Text.UTF8Encoding]::new($false)
$logDirectory = [IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($LogPath))
[IO.Directory]::CreateDirectory($logDirectory) | Out-Null

function Write-Audit([string]$Event, [object]$Data) {
    $record = [ordered]@{ time = [DateTimeOffset]::Now.ToString('o'); event = $Event; data = $Data }
    $line = ConvertTo-Json -InputObject $record -Depth 8 -Compress
    [IO.File]::AppendAllText($LogPath, $line + [Environment]::NewLine, $encoding)
}

function Get-BoardSnapshot {
    $devices = @(Get-CimInstance -Query @'
SELECT DeviceID, Name, PNPClass FROM Win32_PnPEntity WHERE Present = TRUE
AND (DeviceID LIKE 'USB\\VID_1209&PID_7692%' OR DeviceID LIKE 'USB\\VID_239A%'
OR DeviceID LIKE 'USB\\VID_1915%' OR DeviceID LIKE 'USB\\VID_2FE3%')
'@)
    $roots = @($devices | Where-Object DeviceID -match '^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}\\[^\\]+$')
    if (!$roots.Count) { return @{} }

    $children = @($devices | Where-Object {
        $_.DeviceID -match '&MI_[0-9A-F]{2}\\' -and ($_.PNPClass -eq 'Ports' -or $_.Name -match 'Mass Storage|\u5927\u5BB9\u91CF\u5B58\u50A8')
    })
    $byParent = @{}
    foreach ($child in $children) {
        $parent = (Get-PnpDeviceProperty -InstanceId $child.DeviceID -KeyName 'DEVPKEY_Device_Parent' -ErrorAction SilentlyContinue).Data
        if (!$parent) { continue }
        if (!$byParent.ContainsKey($parent)) { $byParent[$parent] = @() }
        $byParent[$parent] += $child
    }

    $snapshot = @{}
    foreach ($root in $roots) {
        $identity = [regex]::Match($root.DeviceID, '^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})\\([^\\]+)$', 'IgnoreCase')
        $usbId = '{0}:{1}' -f $identity.Groups[1].Value, $identity.Groups[2].Value
        $serial = $identity.Groups[3].Value
        if ($serial.Contains('&')) { $serial = $null }
        $related = @($root) + @($byParent[$root.DeviceID] | Where-Object { $_ })
        $com = @($related | ForEach-Object {
            if ($_.PNPClass -eq 'Ports' -and $_.Name -match '\bCOM[1-9][0-9]*\b') { $Matches[0] }
        } | Sort-Object -Unique)
        $storage = @($related | Where-Object Name -match 'Mass Storage|\u5927\u5BB9\u91CF\u5B58\u50A8').Count -gt 0
        $mode = if ($usbId -eq '1209:7692') { 'tracker' } elseif ($storage) { 'usb_storage' } else { 'other_usb_mode' }
        $info = @{}
        foreach ($property in @(Get-PnpDeviceProperty -InstanceId $root.DeviceID -KeyName @('DEVPKEY_Device_LocationPaths', 'DEVPKEY_Device_LastArrivalDate') -ErrorAction SilentlyContinue)) {
            $info[$property.KeyName] = $property.Data
        }
        $locations = @($info['DEVPKEY_Device_LocationPaths'] | Where-Object { $_ -match '#USB\(\d+\)$' })
        $location = $locations | Where-Object { $_ -like 'PCIROOT*' } | Select-Object -First 1
        if (!$location) { $location = $locations | Select-Object -First 1 }
        $arrival = $info['DEVPKEY_Device_LastArrivalDate']
        $arrivedAt = if ($arrival -is [DateTime]) { $arrival.ToUniversalTime().ToString('o') }
        $snapshot[$root.DeviceID] = [ordered]@{
            serial = $serial; com = $com; usb_id = $usbId; mode = $mode
            usb_location = $location; instance = $root.DeviceID; arrived_at = $arrivedAt
        }
    }
    return $snapshot
}

$previous = @{}
$seen = @{}
$lastTracker = @{}
$bootByLocation = @{}
$initial = $true
$scanFailed = $false
Write-Audit 'session_started' @{ source = 'windows_pnp'; pid = $PID }
while (!(Test-Path -LiteralPath $StopFile)) {
    try {
        $current = Get-BoardSnapshot
        if ($scanFailed) { Write-Audit 'scan_resumed' @{} }
        $scanFailed = $false
    } catch {
        if (!$scanFailed) { Write-Audit 'scan_failed' @{ error = $_.Exception.Message } }
        $scanFailed = $true
        if ($Once) { throw }
        Start-Sleep -Milliseconds 800
        continue
    }

    foreach ($key in $previous.Keys) {
        if (!$current.ContainsKey($key)) { Write-Audit 'removed' $previous[$key] }
    }
    foreach ($key in $current.Keys) {
        $board = $current[$key]
        $old = $previous[$key]
        $location = $board.usb_location
        $serial = $board.serial
        $arrivedAgain = $old -and $old.arrived_at -and $board.arrived_at -and $old.arrived_at -ne $board.arrived_at
        $appeared = !$old -or $arrivedAgain
        if ($appeared) {
            $event = if ($initial) { 'initial' } elseif ($arrivedAgain -or ($serial -and $seen.ContainsKey($serial))) { 'reinserted' } else { 'inserted' }
            Write-Audit $event $board
            if ($serial) { $seen[$serial] = $true }
        } elseif (($old.com -join ',') -ne ($board.com -join ',') -or $old.mode -ne $board.mode -or $old.usb_location -ne $location) {
            Write-Audit 'usb_details_changed' $board
        }
        if (!$location) { continue }
        if ($board.mode -eq 'usb_storage' -and $lastTracker.ContainsKey($location)) {
            $bootByLocation[$location] = $board
        } elseif ($board.mode -eq 'tracker') {
            if ($appeared -and $bootByLocation.ContainsKey($location)) {
                $before = $lastTracker[$location]
                $boot = $bootByLocation[$location]
                $match = if (!$before.serial -or !$serial) { 'unknown' } elseif ($before.serial -eq $serial) { 'same' } else { 'different' }
                Write-Audit 'returned_after_usb_storage' @{
                    serial_before = $before.serial; serial_in_storage = $boot.serial; serial_after = $serial
                    comparison = $match; com_before = $before.com; com_after = $board.com
                    usb_location = $location; association = 'same_physical_usb_port'
                }
                $bootByLocation.Remove($location)
            }
            $lastTracker[$location] = $board
        }
    }
    $previous = $current
    $initial = $false
    if ($Once) { break }
    Start-Sleep -Milliseconds 300
}
Write-Audit 'session_stopped' @{ pid = $PID }
