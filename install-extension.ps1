param(
    [string]$ExtensionPath = ""
)

if (-not $ExtensionPath) {
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $ExtensionPath = Join-Path $scriptDir "chrome-extension"
}

Write-Host "=========================================="
Write-Host "  Chrome Extension Installer"
Write-Host "=========================================="
Write-Host ""

if (-not (Test-Path $ExtensionPath)) {
    Write-Host "ERROR: Extension folder not found:"
    Write-Host "  $ExtensionPath"
    Write-Host ""
    Write-Host "Make sure the chrome-extension folder exists next to this script."
    pause
    exit 1
}

$absExtensionPath = (Resolve-Path $ExtensionPath).Path
Write-Host "Extension folder: $absExtensionPath"
Write-Host ""

$chromePaths = @(
    "$env:PROGRAMFILES\Google\Chrome\Application\chrome.exe",
    "${env:PROGRAMFILES(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)

$chromeExe = $null
foreach ($p in $chromePaths) {
    if (Test-Path $p) {
        $chromeExe = $p
        break
    }
}

if (-not $chromeExe) {
    $chromeExe = (Get-Command chrome.exe -ErrorAction SilentlyContinue).Source
}

if (-not $chromeExe) {
    Write-Host "ERROR: Chrome not found. Please install Google Chrome."
    pause
    exit 1
}

Write-Host "Chrome: $chromeExe"
Write-Host ""

$chromeRunning = Get-Process chrome -ErrorAction SilentlyContinue
if ($chromeRunning) {
    Write-Host "Closing Chrome to allow extension to load..."
    Stop-Process -Name chrome -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 4
    Write-Host "Chrome closed."
    Write-Host ""
}

Write-Host "Launching Chrome with Spotify Stream Capture extension..."
Write-Host ""

$arguments = @("--load-extension=$absExtensionPath", "https://open.spotify.com")

try {
    $proc = Start-Process -FilePath $chromeExe -ArgumentList $arguments -PassThru -ErrorAction Stop
    Write-Host "Chrome launched (PID: $($proc.Id))"
    Write-Host ""
    Start-Sleep -Seconds 2
    Write-Host "Opening chrome://extensions so you can verify..."
    Start-Process "$chromeExe" -ArgumentList "chrome://extensions"
    Write-Host ""
    Write-Host "If you don't see 'Spotify Stream Capture' in the extensions list:"
    Write-Host "1. Close Chrome completely (check Task Manager for remaining processes)"
    Write-Host "2. Run this script again"
    Write-Host ""
    Write-Host "To install manually:"
    Write-Host "1. Open chrome://extensions"
    Write-Host "2. Enable 'Developer mode'"
    Write-Host "3. Click 'Load unpacked'"
    Write-Host "4. Select: $absExtensionPath"
} catch {
    Write-Host "ERROR: Failed to launch Chrome with extension"
    Write-Host ""
    Write-Host "Error details: $_"
    Write-Host ""
    Write-Host "Try installing manually:"
    Write-Host "1. Open Chrome"
    Write-Host "2. Go to chrome://extensions"
    Write-Host "3. Enable 'Developer mode'"
    Write-Host "4. Click 'Load unpacked'"
    Write-Host "5. Select: $absExtensionPath"
}

Write-Host ""
pause
