param(
    [switch]$StopOnly,
    [switch]$Background
)

$ErrorActionPreference = 'Stop'
$RootDir = $PSScriptRoot
$LogDir = Join-Path $RootDir '.run_logs'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Get-ListeningPid {
    param([int]$Port)
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return [int]$conn.OwningProcess }
    return $null
}

function Stop-PidSafe {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return }
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) {
            & taskkill /PID $ProcessId /T /F 2>$null | Out-Null
        }
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Stop-WorkspaceProcessesOnPort {
    param([int]$Port, [switch]$ForceAll)
    $conns = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    foreach ($c in $conns) {
        if ($c.OwningProcess -gt 0) {
            $wmi = Get-CimInstance Win32_Process -Filter "ProcessId = $($c.OwningProcess)" -ErrorAction SilentlyContinue
            $cmd = if ($wmi) { [string]$wmi.CommandLine } else { '' }
            $isOwnWorkspace = ($cmd -like "*$RootDir*") -or ($cmd -match 'nodemon|vite|main:app')
            if ($ForceAll -or $isOwnWorkspace) {
                $proc = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
                if ($proc) {
                    Write-Host ("[cleanup] Stopping existing process on port {0}: {1} (PID {2})" -f $Port, $proc.ProcessName, $proc.Id) -ForegroundColor DarkYellow
                    Stop-PidSafe -ProcessId $proc.Id
                }
            }
        }
    }
}

$PidFile = Join-Path $LogDir 'pids.json'

if ($StopOnly) {
    if (Test-Path $PidFile) {
        try {
            $saved = Get-Content $PidFile -Raw | ConvertFrom-Json
            foreach ($entry in $saved) {
                Stop-PidSafe -ProcessId ([int]$entry.pid)
            }
        } catch { }
        Remove-Item -Force -ErrorAction SilentlyContinue $PidFile
    }
    foreach ($p in @(4000, 5173, 5174)) {
        Stop-WorkspaceProcessesOnPort -Port $p -ForceAll
    }
    Stop-WorkspaceProcessesOnPort -Port 8000
    Stop-WorkspaceProcessesOnPort -Port 8001
    Write-Host '[cleanup] Prescripto services stopped.' -ForegroundColor Green
    exit 0
}

Write-Host '=== Prescripto Full-Stack Single Runner ===' -ForegroundColor Cyan

# 1. Verify PostgreSQL 19 service is running (auto-strip UTF-8 BOM from postgresql.conf if present & start via UAC if needed)
$pgConf = 'C:\Program Files\PostgreSQL\19\data\postgresql.conf'
$pgHasBom = $false
if (Test-Path $pgConf) {
    try {
        $head = [System.IO.File]::ReadAllBytes($pgConf)
        if ($head.Length -ge 3 -and $head[0] -eq 0xEF -and $head[1] -eq 0xBB -and $head[2] -eq 0xBF) {
            $pgHasBom = $true
        }
    } catch { }
}

$pgService = Get-Service -Name 'postgresql-x64-19' -ErrorAction SilentlyContinue
if ($pgService -and $pgService.Status -ne 'Running') {
    Write-Host '[postgres] PostgreSQL 19 service is not running. Attempting start...' -ForegroundColor Yellow
    $elevatedCmd = if ($pgHasBom) {
        "`$c='$pgConf'; `$b=[IO.File]::ReadAllBytes(`$c); if(`$b.Length -ge 3 -and `$b[0] -eq 239 -and `$b[1] -eq 187 -and `$b[2] -eq 191){ [IO.File]::WriteAllBytes(`$c, `$b[3..(`$b.Length-1)]) }; Start-Service -Name 'postgresql-x64-19'"
    } else {
        "Start-Service -Name 'postgresql-x64-19'"
    }
    try {
        if ($pgHasBom) { throw 'Needs elevation to strip UTF-8 BOM from postgresql.conf' }
        Start-Service -Name 'postgresql-x64-19' -ErrorAction Stop
    } catch {
        Write-Host '[postgres] Administrator approval required to repair/start "postgresql-x64-19". Requesting Windows UAC prompt...' -ForegroundColor Yellow
        try {
            Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -ArgumentList '-NoProfile', '-Command', $elevatedCmd
        } catch {
            Write-Host '[postgres] UAC was cancelled or failed. Start service "postgresql-x64-19" from Services (services.msc) or an Administrator PowerShell.' -ForegroundColor Red
            exit 1
        }
    }
}

$pgReady = $null
$pgOk = $false
for ($i = 0; $i -lt 15; $i++) {
    $pgReady = & "C:\Program Files\PostgreSQL\19\bin\pg_isready.exe" -h 127.0.0.1 -p 5432 2>&1
    if ($LASTEXITCODE -eq 0) {
        $pgOk = $true
        break
    }
    Start-Sleep -Seconds 1
}
if (-not $pgOk) {
    Write-Host "[postgres] PostgreSQL is not accepting connections on 127.0.0.1:5432 ($pgReady)" -ForegroundColor Red
    exit 1
}
Write-Host '[postgres] Accepting connections on 127.0.0.1:5432' -ForegroundColor Green

# 2. Stop previous Prescripto listeners cleanly
if (Test-Path $PidFile) {
    try {
        $prev = Get-Content $PidFile -Raw | ConvertFrom-Json
        foreach ($entry in $prev) {
            Stop-PidSafe -ProcessId ([int]$entry.pid)
        }
    } catch { }
}
foreach ($p in @(4000, 5173, 5174)) {
    Stop-WorkspaceProcessesOnPort -Port $p -ForceAll
}
Start-Sleep -Milliseconds 300

# 3. Choose AI service port safely (uses 8000 if free, or falls back to 8001..8005 if another app holds 8000)
$AiPort = $null
foreach ($candidate in @(8000, 8001, 8002, 8003, 8004, 8005)) {
    $existingPid = Get-ListeningPid -Port $candidate
    if (-not $existingPid) {
        $AiPort = $candidate
        break
    }
    $wmi = Get-CimInstance Win32_Process -Filter "ProcessId = $existingPid" -ErrorAction SilentlyContinue
    $cmd = if ($wmi) { [string]$wmi.CommandLine } else { '' }
    if ($cmd -like "*$RootDir*") {
        Stop-WorkspaceProcessesOnPort -Port $candidate -ForceAll
        Start-Sleep -Milliseconds 300
        if (-not (Get-ListeningPid -Port $candidate)) {
            $AiPort = $candidate
            break
        }
    }
}
if (-not $AiPort) {
    Write-Host '[ai_service] No free port found in range 8000-8005.' -ForegroundColor Red
    exit 1
}
if ($AiPort -ne 8000) {
    Write-Host "[ai_service] Port 8000 is occupied by another process; using port $AiPort for Prescripto AI automatically." -ForegroundColor Yellow
}

$env:AI_SERVICE_PORT = "$AiPort"
$env:AI_SERVICE_URL = "http://127.0.0.1:$AiPort"

# 4. Resolve AI Service Python executable from conda `ai` env
$AiPythonCandidates = @(
    (Join-Path $env:USERPROFILE 'miniconda3\envs\ai\python.exe'),
    (Join-Path $env:USERPROFILE 'anaconda3\envs\ai\python.exe'),
    (Join-Path $RootDir 'ai_service\.venv\Scripts\python.exe')
)
$AiPython = $AiPythonCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $AiPython) {
    $cmdPy = Get-Command python -ErrorAction SilentlyContinue
    if ($cmdPy) { $AiPython = $cmdPy.Source }
}
if (-not $AiPython) {
    Write-Host '[ai_service] Could not locate Python executable for ai_service.' -ForegroundColor Red
    exit 1
}
$AiEnvDir = Split-Path $AiPython -Parent
$env:PATH = "$AiEnvDir;$AiEnvDir\Library\bin;$AiEnvDir\Scripts;$env:PATH"
if (-not $env:HF_HUB_OFFLINE) { $env:HF_HUB_OFFLINE = '1' }
Write-Host "[ai_service] Using Python: $AiPython (port $AiPort)" -ForegroundColor DarkCyan

$Services = @(
    @{
        Name    = 'ai_service'
        Color   = 'Magenta'
        WorkDir = (Join-Path $RootDir 'ai_service')
        Cmd     = "`"$AiPython`" -u -m uvicorn main:app --host 127.0.0.1 --port $AiPort"
        LogFile = (Join-Path $LogDir 'ai_service.log')
    },
    @{
        Name    = 'backend'
        Color   = 'Cyan'
        WorkDir = (Join-Path $RootDir 'backend')
        Cmd     = 'npm run server'
        LogFile = (Join-Path $LogDir 'backend.log')
    },
    @{
        Name    = 'frontend'
        Color   = 'Green'
        WorkDir = (Join-Path $RootDir 'frontend')
        Cmd     = 'npm run dev'
        LogFile = (Join-Path $LogDir 'frontend.log')
    },
    @{
        Name    = 'admin'
        Color   = 'Yellow'
        WorkDir = (Join-Path $RootDir 'admin')
        Cmd     = 'npm run dev'
        LogFile = (Join-Path $LogDir 'admin.log')
    }
)

$Started = @()
$LogReaders = @()

try {
    foreach ($svc in $Services) {
        Remove-Item -Force -ErrorAction SilentlyContinue $svc.LogFile

        $wrappedCmd = "/c `"$($svc.Cmd) > `"$($svc.LogFile)`" 2>&1 < NUL`""
        $p = Start-Process -FilePath 'cmd.exe' `
            -ArgumentList $wrappedCmd `
            -WorkingDirectory $svc.WorkDir `
            -WindowStyle Hidden `
            -PassThru

        $Started += [pscustomobject]@{ Config = $svc; Process = $p }
        Write-Host ("[{0}] Started (PID {1})" -f $svc.Name, $p.Id) -ForegroundColor $svc.Color
    }

    ($Started | ForEach-Object { @{ name = $_.Config.Name; pid = $_.Process.Id } }) | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8

    Write-Host ''
    Write-Host 'Waiting for all 4 services to become ready...' -ForegroundColor Gray

    $Endpoints = @(
        @{ Name = 'Backend API';      Url = 'http://127.0.0.1:4000/health/live' },
        @{ Name = 'FastAPI AI';       Url = "http://127.0.0.1:$AiPort/health" },
        @{ Name = 'Patient Frontend'; Url = 'http://localhost:5173/' },
        @{ Name = 'Admin Portal';     Url = 'http://localhost:5174/' }
    )

    $deadline = (Get-Date).AddSeconds(60)
    $readyMap = @{}
    while ((Get-Date) -lt $deadline) {
        foreach ($ep in $Endpoints) {
            if (-not $readyMap.ContainsKey($ep.Url)) {
                try {
                    $resp = Invoke-WebRequest -Uri $ep.Url -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop
                    if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400) {
                        $readyMap[$ep.Url] = $true
                        Write-Host ("  [READY] {0,-18} -> {1}" -f $ep.Name, $ep.Url) -ForegroundColor Green
                    }
                } catch { }
            }
        }
        if ($readyMap.Count -eq $Endpoints.Count) { break }
        Start-Sleep -Milliseconds 600
    }

    foreach ($item in $Started) {
        if ($item.Process.HasExited) {
            Write-Host ("  [EXITED] {0} exited early with code {1}" -f $item.Config.Name, $item.Process.ExitCode) -ForegroundColor Red
        }
    }

    if ($readyMap.Count -lt $Endpoints.Count) {
        Write-Host '  [WARN] Some endpoints did not respond within 60s. Check .run_logs\*.log for details.' -ForegroundColor Yellow
    }

    Write-Host ''
    Write-Host '=======================================================' -ForegroundColor Cyan
    Write-Host '  Patient Portal : http://localhost:5173' -ForegroundColor Green
    Write-Host '  Admin Portal   : http://localhost:5174' -ForegroundColor Yellow
    Write-Host '  Express API    : http://localhost:4000/health/ready' -ForegroundColor Cyan
    Write-Host "  FastAPI AI     : http://127.0.0.1:$AiPort/docs" -ForegroundColor Magenta
    if ($Background) {
        Write-Host '  Running in background mode. Run "npm run stop" or ".\start_all.ps1 -StopOnly" to stop.' -ForegroundColor Gray
    } else {
        Write-Host '  Press Ctrl+C to stop all services cleanly.' -ForegroundColor Gray
    }
    Write-Host '=======================================================' -ForegroundColor Cyan

    if ($Background) {
        exit 0
    }

    foreach ($item in $Started) {
        $path = $item.Config.LogFile
        if (Test-Path $path) {
            $fs = [System.IO.File]::Open($path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
            $sr = New-Object System.IO.StreamReader($fs)
            $LogReaders += [pscustomobject]@{
                Name   = $item.Config.Name
                Color  = $item.Config.Color
                Stream = $fs
                Reader = $sr
            }
        }
    }

    while ($true) {
        foreach ($lr in $LogReaders) {
            while ($null -ne ($line = $lr.Reader.ReadLine())) {
                if ($line.Trim()) {
                    Write-Host ("[{0}] {1}" -f $lr.Name, $line) -ForegroundColor $lr.Color
                }
            }
        }
        foreach ($item in $Started) {
            if ($item.Process.HasExited) {
                Write-Host ("[{0}] Exited with code {1}" -f $item.Config.Name, $item.Process.ExitCode) -ForegroundColor Red
                return
            }
        }
        Start-Sleep -Milliseconds 300
    }
} finally {
    foreach ($lr in $LogReaders) {
        try { $lr.Reader.Dispose() } catch { }
        try { $lr.Stream.Dispose() } catch { }
    }
    if (-not $Background) {
        Write-Host ''
        Write-Host '[shutdown] Stopping all running services...' -ForegroundColor Yellow
        foreach ($item in $Started) {
            if ($item.Process -and -not $item.Process.HasExited) {
                Stop-PidSafe -ProcessId $item.Process.Id
            }
        }
        Stop-WorkspaceProcessesOnPort -Port 4000 -ForceAll
        Stop-WorkspaceProcessesOnPort -Port 5173 -ForceAll
        Stop-WorkspaceProcessesOnPort -Port 5174 -ForceAll
        Stop-WorkspaceProcessesOnPort -Port $AiPort
        Write-Host '[shutdown] Done.' -ForegroundColor Green
    }
}
