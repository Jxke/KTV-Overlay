[CmdletBinding()]
param(
    [string]$OutputDirectory,
    [switch]$VerifyOnly
)

$ErrorActionPreference = 'Stop'
# Robocopy uses nonzero exit codes for successful copies.
$PSNativeCommandUseErrorActionPreference = $false
$appRoot = Split-Path -Parent $PSScriptRoot
if (!$OutputDirectory) { $OutputDirectory = Join-Path $appRoot '.local/portable-audio-lean' }

function Copy-PortableDirectory([string]$Source, [string]$Destination, [string[]]$Exclusions) {
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $skipFiles = @('*.pyc', '*.pth', '*.whl', 'direct_url.json', 'silero_vad*.onnx',
        '_test*.pyd', '_ctypes_test.pyd', '_tkinter.pyd', 'tcl*.dll', 'tk*.dll', '*.ico', '*.cat')
    & robocopy.exe $Source $Destination /S /XJ /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD '__pycache__' 'tests' 'test' @Exclusions /XF @skipFiles | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copy failed for $Source with code $LASTEXITCODE." }
}

if (!$VerifyOnly) {
    $venvPython = Join-Path $appRoot '.local/sync-env/Scripts/python.exe'
    $model = Join-Path $appRoot '.local/sync-small'
    if (!(Test-Path -LiteralPath $venvPython) -or !(Test-Path -LiteralPath (Join-Path $model 'model.bin'))) {
        throw 'Run Install-AudioSync.ps1 in the source checkout first.'
    }
    if (Test-Path -LiteralPath $OutputDirectory) {
        throw 'The output directory already exists. Choose a new output directory or use -VerifyOnly.'
    }
    $base = & $venvPython -I -B -c 'import sys; sys.exit(1) if sys.version_info[:2] != (3, 11) or sys.maxsize < 2**32 else print(sys.base_prefix)'
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath (Join-Path $base 'python311.dll'))) {
        throw 'The source environment must use 64-bit Python 3.11.'
    }

    $output = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
    foreach ($name in @('python.exe', 'python311.dll', 'python3.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'LICENSE.txt')) {
        Copy-Item -LiteralPath (Join-Path $base $name) -Destination $output
    }
    Copy-PortableDirectory (Join-Path $base 'DLLs') (Join-Path $output 'DLLs')
    Copy-PortableDirectory (Join-Path $base 'Lib') (Join-Path $output 'Lib') @(
        'site-packages', 'idlelib', 'tkinter', 'turtledemo', 'ensurepip', 'venv'
    )
    # The worker uses native process loopback, PyAV resampling and local inference
    # with vad_filter=False. Leave out SciPy, ONNX VAD and the Xet downloader.
    Copy-PortableDirectory (Join-Path $appRoot '.local/sync-env/Lib/site-packages') (Join-Path $output 'Lib/site-packages') @(
        'pip', 'setuptools', 'wheel', '_distutils_hack', 'pkg_resources',
        'pip-*.dist-info', 'setuptools-*.dist-info', 'wheel-*.dist-info',
        'scipy', 'scipy.libs', 'scipy-*.dist-info', 'onnxruntime', 'onnxruntime-*.dist-info',
        'hf_xet', 'hf_xet-*.dist-info', 'flatbuffers', 'flatbuffers-*.dist-info', 'protobuf-*.dist-info', 'google'
    )
    $modelOutput = New-Item -ItemType Directory -Path (Join-Path $output 'sync-small')
    foreach ($name in @('model.bin', 'config.json', 'tokenizer.json', 'vocabulary.txt')) {
        Copy-Item -LiteralPath (Join-Path $model $name) -Destination $modelOutput.FullName
    }
    # Explicit paths keep this runtime independent of the registry, PYTHONPATH and installed Python.
    [IO.File]::WriteAllLines((Join-Path $output 'python311._pth'), @('.', 'DLLs', 'Lib', 'Lib/site-packages'), [Text.Encoding]::ASCII)
}

$output = (Resolve-Path -LiteralPath $OutputDirectory).Path
& (Join-Path $output 'python.exe') -I -B (Join-Path $appRoot 'test/verify_portable_audio.py')
if ($LASTEXITCODE -ne 0) { throw 'Portable runtime verification failed.' }
Write-Output "Portable audio runtime verified at $output"
