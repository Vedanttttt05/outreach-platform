<#
.SYNOPSIS
  Moves sending to the Linux server: copies the committed app, .env and resume there, installs it as a
  service (deploy/server/setup.sh), and only once it runs there tells this laptop to stop sending.
  Run it again after code changes to update the server.

.EXAMPLE
  .\deploy\to-server.ps1 -Server you@100.95.128.98
#>
param(
    [Parameter(Mandatory)] [string] $Server,
    [string] $Dir = "cold-email",
    [int] $Port = 22
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

function Get-EnvValue([string[]] $lines, [string] $name) {
    $line = $lines | Where-Object { $_ -match "^\s*$name\s*=" } | Select-Object -Last 1
    if ($line) { ($line -split "=", 2)[1].Trim() } else { $null }
}
function Set-EnvValue([string[]] $lines, [string] $name, [string] $value) {
    if ($lines | Where-Object { $_ -match "^\s*$name\s*=" }) {
        $lines | ForEach-Object { if ($_ -match "^\s*$name\s*=") { "$name=$value" } else { $_ } }
    } else {
        $lines + "$name=$value"
    }
}

if (git status --porcelain -- src prisma public templates package.json package-lock.json deploy) {
    Write-Warning "Uncommitted changes in the app: the server gets the last commit, not them."
}

$envLines = Get-Content .env
$resume = Get-EnvValue $envLines "RESUME_PATH"
if (-not $resume) { $resume = "./resume.pdf" }
if (-not (Test-Path $resume)) { throw "Resume not found at $resume (RESUME_PATH in .env)." }

$tmp = Join-Path $env:TEMP "cold-email-deploy"
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
New-Item -ItemType Directory $tmp | Out-Null
git archive --format=tar.gz -o "$tmp/app.tar.gz" HEAD
if ($LASTEXITCODE) { throw "git archive failed" }

# The server's .env: the same settings, but it sends and checks the inbox; the AI work stays on the laptop.
$serverEnv = Set-EnvValue $envLines "AUTOPILOT_TASKS" "send,inbox"
$serverEnv = Set-EnvValue $serverEnv "RESUME_PATH" "./resume.pdf"
[IO.File]::WriteAllText("$tmp/server.env", (($serverEnv -join "`n") + "`n"))
Copy-Item $resume "$tmp/resume.pdf"

$upload = "$Dir.upload"
Write-Host "Copying the app to $Server..."
ssh -p $Port $Server "rm -rf ~/$upload && mkdir -p ~/$upload ~/$Dir"
if ($LASTEXITCODE) { throw "Can't reach $Server over SSH." }
scp -P $Port "$tmp/app.tar.gz" "$tmp/server.env" "$tmp/resume.pdf" "${Server}:~/$upload/"
if ($LASTEXITCODE) { throw "Copying to $Server failed." }
Remove-Item -Recurse -Force $tmp

# Old code files go (data/, logs/, node_modules and .env stay), then the new ones are unpacked.
$remote = @"
set -e
cd ~/$Dir
rm -rf src prisma public templates deploy docs tests
tar -xzf ~/$upload/app.tar.gz
mv ~/$upload/server.env .env
mv ~/$upload/resume.pdf resume.pdf
rm -rf ~/$upload
bash deploy/server/setup.sh
"@
Write-Host "Installing on $Server (it may ask for your sudo password)..."
ssh -t -p $Port $Server ($remote -replace "`r", "")
if ($LASTEXITCODE) { throw "Setup on the server failed: the laptop keeps sending as before." }

# The server sends now: this laptop keeps the AI checks, contacts and discovery (it has the GPU).
if ((Get-EnvValue $envLines "AUTOPILOT_TASKS") -ne "upkeep,discovery") {
    [IO.File]::WriteAllText("$repo/.env", ((Set-EnvValue $envLines "AUTOPILOT_TASKS" "upkeep,discovery") -join "`r`n") + "`r`n")
    Write-Host "Laptop .env: AUTOPILOT_TASKS=upkeep,discovery (it no longer sends)."
}

$uiPort = Get-EnvValue $envLines "UI_PORT"
if (-not $uiPort) { $uiPort = 3000 }
$listener = Get-NetTCPConnection -LocalPort $uiPort -State Listen -ErrorAction SilentlyContinue
if ($listener) {
    $jobs = Invoke-RestMethod "http://localhost:$uiPort/api/jobs"
    if (@($jobs.running).Count + @($jobs.queued).Count -gt 0) {
        Write-Warning "Jobs are running in the laptop app, so it wasn't restarted. Restart it later to pick up the new setting."
    } else {
        Stop-Process -Id $listener[0].OwningProcess -Force
        Start-Sleep 2
        node --import tsx src/cli/desktop.ts start
        Write-Host "Laptop app restarted."
    }
}
Write-Host "Done: the server sends Mon-Fri in SEND_HOURS, even with the laptop off."
