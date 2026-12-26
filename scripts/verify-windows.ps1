param([ValidateSet("29","30","all")][string]$Version="all")
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$versions = if ($Version -eq 'all') { '30','29' } else { $Version }
foreach ($v in $versions) {
    $support = (Resolve-Path ".deps/$v/Support").Path
    cmake -S . -DAC_ADDON_FOR_DISTRIBUTION=ON -B "build$v" -G "Visual Studio 17 2022" -A x64 -T v143 "-DAC_VERSION=$v" "-DAC_API_DEVKIT_DIR=$support"
    if ($LASTEXITCODE) { throw "Configuración AC$v" }
    cmake --build "build$v" --config Release --parallel 4
    if ($LASTEXITCODE) { throw "Compilación AC$v" }
    ctest --test-dir "build$v" -C Release --output-on-failure
    if ($LASTEXITCODE) { throw "Pruebas AC$v" }
    $dir = "artifacts/AC$v-Windows-x64"
    New-Item -Path $dir -ItemType Directory -Force | Out-Null
    Copy-Item -Path "build$v/Release/Urbai.apx" -Destination $dir
    (Get-Content package.json | ConvertFrom-Json).version | Set-Content -Encoding ascii "$dir/version.txt"
    Compress-Archive -Path "$dir/Urbai.apx","$dir/version.txt" -DestinationPath "$dir-registered.zip" -Force
    Get-FileHash -Path "$dir-registered.zip" -Algorithm SHA256
}
