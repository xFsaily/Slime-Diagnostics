param([switch]$Check, [string]$Flatc = "$PSScriptRoot\flatc.exe")
$ErrorActionPreference = 'Stop'
$options = @('--flatc', $Flatc)
if (!$Check) { $options += '--write' }
python "$PSScriptRoot\generate.py" @options
if ($LASTEXITCODE -ne 0) { throw 'SolarXR generation failed.' }
