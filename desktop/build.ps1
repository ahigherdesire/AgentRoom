$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
. (Join-Path $PSScriptRoot 'icon.ps1')
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$cache = Join-Path $dist 'cache'
$tempRoot = (Resolve-Path -LiteralPath ([System.IO.Path]::GetTempPath())).Path.TrimEnd('\')
$build = Join-Path $tempRoot ('ar-' + [guid]::NewGuid().ToString('N').Substring(0,16))
$app = Join-Path $build 'app'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { throw 'Install the .NET Framework 4.8 on 64-bit Windows before building.' }
New-Item -ItemType Directory -Force -Path $app,$cache | Out-Null

function Get-AgentRoomHash([string]$Path) {
    $stream = [System.IO.File]::OpenRead($Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return [System.BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
    finally { $sha.Dispose(); $stream.Dispose() }
}

function Get-AgentRoomPackage([string]$File,[string]$Url,[string]$Sha) {
    $path = Join-Path $cache $File
    if (-not (Test-Path -LiteralPath $path)) {
        Write-Host "Downloading $File"
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $path
    }
    if ((Get-AgentRoomHash $path) -ne $Sha) {
        throw "Checksum mismatch for $File. Check the download in dist/cache."
    }
    return [System.IO.Compression.ZipFile]::OpenRead($path)
}

function Copy-AgentRoomEntry($Zip, [string]$Entry, [string]$To) {
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($Zip.GetEntry($Entry), (Join-Path $app $To))
}

$compile = @('/nologo','/optimize+','/codepage:65001','/platform:x64','/r:System.Drawing.dll','/r:System.Windows.Forms.dll')
try {
    $sdk = Get-AgentRoomPackage 'webview2-1.0.4402.50.nupkg' 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' 'CE932A5FC2E49A050839434EEC3D31F8FF0B7CB8E2FFCC79CB541B256F4B1F2B'
    try {
        foreach ($name in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll') {
            Copy-AgentRoomEntry $sdk "lib/net462/$name" $name
        }
        Copy-AgentRoomEntry $sdk 'runtimes/win-x64/native/WebView2Loader.dll' 'WebView2Loader.dll'
        Copy-AgentRoomEntry $sdk 'LICENSE.txt' 'WebView2-LICENSE.txt'
        Copy-AgentRoomEntry $sdk 'NOTICE.txt' 'WebView2-NOTICE.txt'
    } finally { $sdk.Dispose() }
    $node = Get-AgentRoomPackage 'node-v24.22.1-win-x64.zip' 'https://nodejs.org/dist/v24.22.1/node-v24.22.1-win-x64.zip' 'D2046D28C2C3DCD211AC5145C0BF30E2047EF9DFB306693C8C6E2ECCD8B95FA5'
    try {
        Copy-AgentRoomEntry $node 'node-v24.22.1-win-x64/node.exe' 'node.exe'
        Copy-AgentRoomEntry $node 'node-v24.22.1-win-x64/LICENSE' 'Node-LICENSE.txt'
    } finally { $node.Dispose() }

    Write-Host 'Compiling AgentRoom for Windows x64'
    Write-AgentRoomIcon (Join-Path $root 'public\brand.svg') (Join-Path $build 'AgentRoom.ico')
    & $csc @compile /target:library "/out:$app\AgentRoom.Window.dll" "/r:$app\Microsoft.Web.WebView2.Core.dll" "/r:$app\Microsoft.Web.WebView2.WinForms.dll" "$PSScriptRoot\Window.cs"
    if ($LASTEXITCODE) { throw 'Window build failed.' }

    # Package only the tracked application modules, never a working database, checkout or installed dependency tree.
    foreach ($name in 'server.js','mcp-server.js','package.json','package-lock.json') {
        Copy-Item -LiteralPath (Join-Path $root $name) -Destination $app
    }
    foreach ($directory in 'desktop','public','lib') {
        New-Item -ItemType Directory -Path (Join-Path $app $directory) | Out-Null
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'worker.js') -Destination "$app\desktop"
    $manifest = @{
        lib = 'activity.js api-agent.js browser.js connectors.js context.js database.js dispatch.js files.js images.js process.js protocol.js providers.js runner.js skills.js usage.js worktrees.js'
        public = 'activity.js app.js brand.svg browser.js context.js dialogs.js files.css files.js icons.js index.html media.js pattern.svg providers.js render.js routing.js settings.js styles.css team.js tools.js workspace.css'
    }
    foreach ($directory in $manifest.Keys) {
        foreach ($name in $manifest[$directory].Split(' ')) {
            Copy-Item -LiteralPath (Join-Path $root "$directory\$name") -Destination (Join-Path $app $directory)
        }
    }
    Push-Location $app
    try {
        & npm.cmd ci --ignore-scripts --prefer-offline --no-audit --no-fund --omit=dev --include=optional
        if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath 'node_modules\@openai\codex-win32-x64\vendor')) { throw 'Windows CLI dependency installation failed.' }
        & .\node.exe --input-type=module -e "await import('./server.js')"
        if ($LASTEXITCODE) { throw 'Could not load the packaged server.' }
        Copy-Item -LiteralPath 'node_modules\playwright-core\LICENSE' -Destination 'Apache-2.0.txt'
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ThirdParty.txt') -Destination $app
    } finally { Pop-Location }
    Write-Host 'Packing the private runtime and coding CLI'
    $archive = Join-Path $build 'payload.zip'
    [System.IO.Compression.ZipFile]::CreateFromDirectory($app, $archive, [System.IO.Compression.CompressionLevel]::Fastest, $false)
    $id = Get-AgentRoomHash $archive
    Set-Content -LiteralPath "$build\Bundle.cs" -Encoding ASCII -Value ('internal static class Bundle { public const string Hash = "' + $id + '"; }')
    & $csc @compile /target:winexe /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/resource:$archive,payload.zip" "/win32icon:$build\AgentRoom.ico" "/win32manifest:$PSScriptRoot\app.manifest" "/out:$build\AgentRoom.exe" "$build\Bundle.cs" "$PSScriptRoot\Bootstrap.cs"
    if ($LASTEXITCODE) { throw 'Executable build failed.' }
    Copy-Item -LiteralPath "$build\AgentRoom.exe" -Destination $dist -Force
    $checksum = (Get-AgentRoomHash "$dist\AgentRoom.exe").ToLowerInvariant()
    Set-Content -LiteralPath "$dist\AgentRoom.exe.sha256" -Value "$checksum  AgentRoom.exe" -Encoding ASCII
    Write-Host "Built $dist\AgentRoom.exe"
    Write-Host "SHA256 $checksum"
} finally {
    $resolved = (Resolve-Path -LiteralPath $build).Path
    if ($resolved -eq $build -and (Split-Path -Parent $resolved) -eq $tempRoot -and (Split-Path -Leaf $resolved) -match '^ar-[0-9a-f]{16}$') {
        Remove-Item -LiteralPath $resolved -Force -Recurse
    }
}
