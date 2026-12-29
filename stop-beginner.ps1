$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'beginner-endpoints.ps1')

function Stop-BeginnerEndpoint([string]$Name, [int]$Port) {
    $process = Get-BeginnerEndpoint $Port
    if (!$process) {
        Write-Host "$Name is already stopped."
        return
    }

    if (!$process.HasExited) { Stop-Process -InputObject $process }
    if (!$process.WaitForExit(5000) -or (Test-BeginnerListener $Port)) {
        throw "Port $Port is still listening."
    }
    Write-Host "$Name stopped. Port $Port is free."
}

$anyFailure = $false
foreach ($endpoint in @(@{ Name = 'Slime Diagnostics server'; Port = 21111 }, @{ Name = 'Slime Diagnostics web preview'; Port = 5174 })) {
    try {
        Stop-BeginnerEndpoint -Name $endpoint.Name -Port $endpoint.Port
    } catch {
        Write-Warning $_.Exception.Message
        $anyFailure = $true
    }
}
if ($anyFailure) { exit 1 }
