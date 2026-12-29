# Run under Windows PowerShell. Only the Identify branch runs, with simulated PnP devices.
$ErrorActionPreference = 'Stop'
$worker = Join-Path $PSScriptRoot '..\dev\diagnostics-uf2.ps1'
$serial = '0123456789ABCDEF'
$location = 'PCIROOT(0)#PCI(1400)#USBROOT(0)#USB(4)'

function Get-CimInstance {
    param([string]$Query)
    if (!$Query.Contains("Name LIKE '%(COM30)%'") -or !$Query.Contains("PNPClass = 'Ports'")) {
        throw 'Unexpected port query'
    }
    foreach ($id in $deviceIds) {
        if ($Query.Contains("USB\\VID_1209&PID_$($id.Substring(0,4))%")) {
            [PSCustomObject]@{ DeviceID = "USB\VID_1209&PID_$id&MI_00\6&abc&0&0000" }
        }
    }
}

function Get-PnpDeviceProperty {
    param([string]$InstanceId, [string]$KeyName)
    if ($KeyName -eq 'DEVPKEY_Device_Parent') {
        [PSCustomObject]@{ Data = ($InstanceId -split '&MI_')[0] + '\' + $actualSerial }
    } elseif ($KeyName -eq 'DEVPKEY_Device_LocationPaths') {
        [PSCustomObject]@{ Data = @($location, "$location#USBMI(0)") }
    } else {
        throw 'Unexpected property request'
    }
}

function Test-UsbIdentity {
    param([string[]]$DeviceIds, [string]$ActualSerial, [string]$ExpectedError)
    $original = [Console]::In
    $inputJson = @{port='COM30'; serial=$serial} | ConvertTo-Json -Compress
    try {
        [Console]::SetIn([IO.StringReader]::new($inputJson))
        $result = & $worker -Mode Identify | ConvertFrom-Json
    } catch {
        if ($ExpectedError -and $_.Exception.Message -eq $ExpectedError) { return }
        throw
    } finally {
        [Console]::SetIn($original)
    }
    if ($ExpectedError -or $result.locations.Count -ne 1 -or $result.locations[0] -ne $location) {
        throw "Unexpected identity result for PID $DeviceIds"
    }
}

Test-UsbIdentity '7690' $serial
Test-UsbIdentity '7692' $serial
Test-UsbIdentity '7690' 'FEDCBA9876543210' 'The selected device has changed.'
Test-UsbIdentity '76901' $serial 'The selected device is unavailable.'
Test-UsbIdentity '7691' $serial 'The selected device is unavailable.'
Test-UsbIdentity @('7690','7692') $serial 'The selected device is unavailable.'
Write-Output 'UF2 identity checks passed for receiver, tracker, replaced, unknown and ambiguous devices.'
