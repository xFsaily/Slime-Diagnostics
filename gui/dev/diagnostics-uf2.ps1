param([ValidateSet('Identify','Write')][string]$Mode)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json

function Get-DeviceProperty([string]$Instance, [string]$Key) {
    (Get-PnpDeviceProperty -InstanceId $Instance -KeyName $Key -ErrorAction SilentlyContinue).Data
}

function Get-PhysicalUsbDevice([string]$Instance) {
    for ($depth = 0; $Instance -and $depth -lt 8; $depth++) {
        if ($Instance -match '^USB\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}\\[^\\]+$') { return $Instance }
        $Instance = Get-DeviceProperty $Instance 'DEVPKEY_Device_Parent'
    }
}

function Get-UsbLocation([string]$Instance) {
    foreach ($location in @(Get-DeviceProperty $Instance 'DEVPKEY_Device_LocationPaths')) {
        if ($location -match '#USB\(\d+\)$' -and $location -notmatch '#USBMI\(') { $location }
    }
}

if ($Mode -eq 'Identify') {
    if ($request.port -notmatch '^COM[1-9][0-9]*$' -or $request.serial -notmatch '^[0-9A-F]{16}$') {
        throw 'Invalid device identity.'
    }
    $port = $request.port
    $devices = @(Get-CimInstance -Query "
        SELECT DeviceID, Name FROM Win32_PnPEntity WHERE Present = TRUE AND PNPClass = 'Ports'
        AND (DeviceID LIKE 'USB\\VID_1209&PID_7692%' OR DeviceID LIKE 'USB\\VID_1209&PID_7690%')
        AND Name LIKE '%($port)%'
    " | Where-Object DeviceID -match '^USB\\VID_1209&PID_(?:7692|7690)(?:&|\\)')
    if ($devices.Count -ne 1) { throw 'The selected device is unavailable.' }
    $physical = Get-PhysicalUsbDevice $devices[0].DeviceID
    if (!$physical -or ($physical -split '\\')[-1] -ne $request.serial) {
        throw 'The selected device has changed.'
    }
    $locations = @(Get-UsbLocation $physical)
    if (!$locations.Count) { throw 'The physical USB port could not be identified.' }
    ConvertTo-Json -InputObject @{ locations = $locations } -Compress
    return
}

$bytes = [Convert]::FromBase64String($request.firmware)
$deadline = [Diagnostics.Stopwatch]::StartNew()
$selectedVolume = $null
while ($deadline.Elapsed.TotalSeconds -lt 25) {
    $candidates = @(
        foreach ($disk in Get-CimInstance Win32_DiskDrive -Filter "InterfaceType = 'USB' OR PNPDeviceID LIKE 'USBSTOR\\%'") {
            $physical = Get-PhysicalUsbDevice $disk.PNPDeviceID
            if (!$physical -or ($physical -split '\\')[-1] -ne $request.serial) { continue }
            $locations = @(Get-UsbLocation $physical)
            if (!($locations | Where-Object { $_ -in $request.locations })) { continue }
            foreach ($partition in Get-CimAssociatedInstance -InputObject $disk -Association Win32_DiskDriveToDiskPartition) {
                foreach ($volume in Get-CimAssociatedInstance -InputObject $partition -Association Win32_LogicalDiskToPartition) {
                    if ($volume.DeviceID -notmatch '^[A-Z]:$') { continue }
                    $root = $volume.DeviceID + '\'
                    if ([IO.File]::Exists((Join-Path $root 'INFO_UF2.TXT')) -and [IO.File]::Exists((Join-Path $root 'CURRENT.UF2'))) {
                        @{ root = $root; instance = $physical }
                    }
                }
            }
        }
    )
    if ($candidates.Count -gt 1) { throw 'More than one UF2 volume matched the selected USB port.' }
    if ($candidates.Count -eq 1) {
        $selectedVolume = $candidates[0]
        break
    }
    Start-Sleep -Milliseconds 400
}
if (!$selectedVolume) { throw 'No UF2 volume appeared on the selected USB port.' }

$root = $selectedVolume.root
$bootBlock = [byte[]]::new(512)
$current = [IO.File]::OpenRead((Join-Path $root 'CURRENT.UF2'))
try {
    for ($offset = 0; $offset -lt $bootBlock.Length; $offset += $count) {
        $count = $current.Read($bootBlock, $offset, $bootBlock.Length - $offset)
        if (!$count) { throw 'The UF2 application region could not be read.' }
    }
} finally {
    $current.Dispose()
}
$appStart = [BitConverter]::ToUInt32($bootBlock,12)
$appEnd = $appStart + [long][BitConverter]::ToUInt32($bootBlock,24) * 256
$readbackFamily = [BitConverter]::ToUInt32($bootBlock,28)
$matchesFamily = $readbackFamily -eq [uint32]0xADA52840L

# Adafruit 0.6.0 exports CURRENT.UF2 with the USB board ID in this field.
if (!$matchesFamily -and $selectedVolume.instance -match '^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})\\') {
    $usbBoardId = [Convert]::ToUInt32($Matches[1] + $Matches[2],16)
    if ($readbackFamily -eq $usbBoardId) {
        $info = Get-Item -LiteralPath (Join-Path $root 'INFO_UF2.TXT')
        if ($info.Length -le 4096) {
            $matchesFamily = [IO.File]::ReadAllText($info.FullName) -match '(?im)^Board-ID:[ \t]*nRF52840(?:[-_ \t][^\r\n]*)?\r?$'
        }
    }
}

if ([BitConverter]::ToUInt32($bootBlock,0) -ne 0x0A324655 -or
    [BitConverter]::ToUInt32($bootBlock,4) -ne [uint32]2656915799 -or
    [BitConverter]::ToUInt32($bootBlock,508) -ne 0x0AB16F30 -or
    ([BitConverter]::ToUInt32($bootBlock,8) -band 0x2000) -eq 0 -or
    [BitConverter]::ToUInt32($bootBlock,16) -ne 256 -or
    [BitConverter]::ToUInt32($bootBlock,20) -ne 0 -or
    !$matchesFamily -or
    $appStart -ne $request.firstAddress -or $appEnd -lt $request.endAddress -or $appEnd -gt 0x100000) {
    throw 'The UF2 image does not match the bootloader application region.'
}

# Confirm the drive letter still belongs to the same bootloader before writing.
$letter = $root.Substring(0,2)
$volume = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID = '$letter'"
$disks = @(
    foreach ($partition in Get-CimAssociatedInstance -InputObject $volume -Association Win32_LogicalDiskToPartition) {
        Get-CimAssociatedInstance -InputObject $partition -Association Win32_DiskDriveToDiskPartition
    }
)
if ($disks.Count -ne 1 -or (Get-PhysicalUsbDevice $disks[0].PNPDeviceID) -ne $selectedVolume.instance) {
    throw 'The UF2 drive changed before writing.'
}
$destination = Join-Path $root 'SLIMEVR.UF2'
$writer = [IO.File]::Open($destination, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
try {
    $writer.Write($bytes, 0, $bytes.Length)
    $writer.Flush()
} finally {
    $writer.Dispose()
}
ConvertTo-Json -InputObject @{ drive = $root } -Compress
