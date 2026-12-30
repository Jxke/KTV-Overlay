[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$appRoot = Split-Path -Parent $PSScriptRoot
$localRoot = if (Test-Path -LiteralPath (Join-Path $appRoot 'app.asar')) {
    Join-Path $env:LOCALAPPDATA 'KTV Overlay\audio'
} else { Join-Path $appRoot '.local' }
$envPath = Join-Path $localRoot 'sync-env'
$python = Join-Path $envPath 'Scripts\python.exe'
$modelPath = Join-Path $localRoot 'sync-small'
$revision = '536b0662742c02347bc0e980a01041f333bce120'
function ConvertTo-PythonCommand([string]$Source) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Source))
    return "exec(__import__('base64').b64decode('$encoded'))"
}
$hashes = @{
    'config.json' = 'B55496AC7940A7AE47D2C01EAB40EDFD8701FEEC1229D9CCE3B40014383FB828'
    'model.bin' = '3E305921506D8872816023E4C273E75D2419FB89B24DA97B4FE7BCE14170D671'
    'tokenizer.json' = 'FB7B63191E9BB045082C79FD742A3106A12C99513AB30DF4A0D47FA6CB6FD0AB'
    'vocabulary.txt' = '34CE3FE1C5041027B3F8D42912270993F986DBC4BB34CF27F951E34A1E453913'
}

New-Item -ItemType Directory -Force -Path $localRoot, $modelPath | Out-Null
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    & py -3.11 -m venv $envPath
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.11 virtual environment creation failed.' }
}

$versionCheck = @'
import sys, importlib.metadata as m
try:
    matches = sys.version_info[:2] == (3, 11) and all(m.version(k) == v for k, v in {"proc-tap":"1.1.1", "psutil":"7.2.2", "faster-whisper":"1.2.1"}.items())
except m.PackageNotFoundError:
    matches = False
sys.exit(0 if matches else 1)
'@
& $python -c (ConvertTo-PythonCommand $versionCheck)
if ($LASTEXITCODE -ne 0) {
    & $python -m pip install 'proc-tap==1.1.1' 'psutil==7.2.2' 'faster-whisper==1.2.1'
    if ($LASTEXITCODE -ne 0) { throw 'Audio sync dependency installation failed.' }
    & $python -c (ConvertTo-PythonCommand $versionCheck)
    if ($LASTEXITCODE -ne 0) { throw 'Audio sync environment does not match the required versions.' }
}

foreach ($name in $hashes.Keys) {
    $destination = Join-Path $modelPath $name
    if ((Test-Path -LiteralPath $destination -PathType Leaf) -and
        (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -eq $hashes[$name]) { continue }
    $temporary = "$destination.download-$([guid]::NewGuid().ToString('N'))"
    try {
        $url = "https://huggingface.co/Systran/faster-whisper-small/resolve/$revision/$name"
        & curl.exe --fail --location --silent --show-error --output $temporary $url
        if ($LASTEXITCODE -ne 0) { throw "Download failed for $name." }
        if ((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash -ne $hashes[$name]) {
            throw "SHA256 mismatch for $name."
        }
        Move-Item -LiteralPath $temporary -Destination $destination -Force
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}

$verification = 'import proctap, psutil, faster_whisper; from faster_whisper import WhisperModel; import sys; model = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", local_files_only=True); print("Audio sync dependencies and CPU int8 model verified.")'
& $python -c (ConvertTo-PythonCommand $verification) $modelPath
if ($LASTEXITCODE -ne 0) { throw 'Audio sync import or model verification failed.' }
