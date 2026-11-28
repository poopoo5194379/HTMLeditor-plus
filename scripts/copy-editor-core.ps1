param([string]$SierraStudioPath = (Join-Path $PSScriptRoot '../../html-studio'))

$ErrorActionPreference = 'Stop'
$source = Join-Path (Resolve-Path -LiteralPath $SierraStudioPath) 'src'
$target = Join-Path $PSScriptRoot '../src/core'
$modules = @(
    'editor-runtime',
    'domain/charts', 'domain/commands', 'domain/components', 'domain/navigation',
    'domain/responsive', 'domain/styles', 'domain/theme', 'domain/watermarks'
)
$files = @(
    'domain/document/html-document.ts',
    'domain/document/html-injection.ts', 'domain/document/runtime-dependencies.ts',
    'domain/document/script-policy.ts', 'shared/errors.ts', 'shared/ids.ts',
    'shared/open-shadow-dom.ts', 'types/echarts-wordcloud.d.ts'
)

foreach ($module in $modules) {
    Get-ChildItem -LiteralPath (Join-Path $source $module) -Recurse -File -Force -Filter '*.ts' |
        Where-Object { $_.Name -notlike '*.test.ts' } |
        ForEach-Object { $files += $_.FullName.Substring($source.Length + 1) }
}

foreach ($file in $files) {
    $destination = Join-Path $target $file
    New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $source $file) -Destination $destination -Force
    (Get-Item -LiteralPath $destination -Force).Attributes = [IO.FileAttributes]::Normal
}

Copy-Item -LiteralPath (Join-Path $SierraStudioPath 'LICENSE') -Destination (Join-Path $PSScriptRoot '../LICENSE')
(Get-Item -LiteralPath (Join-Path $PSScriptRoot '../LICENSE') -Force).Attributes = [IO.FileAttributes]::Normal
