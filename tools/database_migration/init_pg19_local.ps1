# Secure Stage 7.2 Interactive PostgreSQL 19.0 Initialization Script
# - Prompts securely via Read-Host -AsSecureString (zero passwords in history or logs)
# - Restricts postgresql.conf listen_addresses to 127.0.0.1 (if writable/elevated)
# - Creates least-privilege prescripto_migrator + prescripto_app roles and dev/test DBs
# - Writes DATABASE_URL / MIGRATION_DATABASE_URL / TEST_DATABASE_URL to git-ignored backend/.env

$ErrorActionPreference = 'Stop'
$pgBin = 'C:\Program Files\PostgreSQL\19\bin'
$pgConf = 'C:\Program Files\PostgreSQL\19\data\postgresql.conf'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$envFile = Join-Path $repoRoot 'backend\.env'

if (-not (Test-Path "$pgBin\psql.exe")) {
    throw "PostgreSQL 19.0 psql.exe not found at $pgBin"
}

Write-Host "=== Prescripto PostgreSQL 19.0 Secure Setup ===" -ForegroundColor Cyan

# 1. Restrict listen_addresses to localhost-only if file is writable
if (Test-Path $pgConf) {
    try {
        $confRaw = Get-Content $pgConf -Raw
        if ($confRaw -match "(?m)^listen_addresses\s*=\s*'\*'") {
            $updated = $confRaw -replace "(?m)^#?\s*listen_addresses\s*=.*$", "listen_addresses = '127.0.0.1'"
            [System.IO.File]::WriteAllText($pgConf, $updated, (New-Object System.Text.UTF8Encoding($false)))
            Restart-Service -Name 'postgresql-x64-19' -Force
            Write-Host "Updated postgresql.conf listen_addresses = '127.0.0.1' and restarted service." -ForegroundColor Green
        }
    } catch {
        Write-Warning "Could not modify $pgConf directly (run PowerShell as Administrator to enforce listen_addresses = '127.0.0.1')."
    }
}

# 2. Prompt securely for superuser password (never echoed, never stored)
$secPass = Read-Host -AsSecureString "Enter your PostgreSQL 19 superuser (postgres) password"
$bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secPass)
$pgPassPlain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
[System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)

# Generate random hex passwords for least-privilege roles (safe URL characters only)
function New-RandomHex([int]$bytes = 24) {
    $buf = New-Object byte[] $bytes
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($buf)
    return ($buf | ForEach-Object { $_.ToString('x2') }) -join ''
}

$migratorPass = New-RandomHex 24
$appPass = New-RandomHex 24

$env:PGPASSWORD = $pgPassPlain
try {
    $psql = Join-Path $pgBin 'psql.exe'
    & $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "DO `$`$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prescripto_migrator') THEN CREATE ROLE prescripto_migrator WITH LOGIN CREATEDB PASSWORD '$migratorPass'; ELSE ALTER ROLE prescripto_migrator WITH PASSWORD '$migratorPass' CREATEDB; END IF; END `$`$;" | Out-Null
    & $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "DO `$`$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prescripto_app') THEN CREATE ROLE prescripto_app WITH LOGIN PASSWORD '$appPass'; ELSE ALTER ROLE prescripto_app WITH PASSWORD '$appPass'; END IF; END `$`$;" | Out-Null

    foreach ($dbName in @('doctor_appointment_dev', 'doctor_appointment_test')) {
        $exists = & $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = '$dbName';"
        if ($exists -ne '1') {
            & $psql -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE $dbName OWNER prescripto_migrator;" | Out-Null
        }
        & $psql -h 127.0.0.1 -p 5432 -U postgres -d $dbName -v ON_ERROR_STOP=1 -c "REVOKE ALL ON SCHEMA public FROM PUBLIC; GRANT USAGE ON SCHEMA public TO prescripto_app; GRANT ALL ON SCHEMA public TO prescripto_migrator;" | Out-Null
        & $psql -h 127.0.0.1 -p 5432 -U postgres -d $dbName -v ON_ERROR_STOP=1 -c "ALTER DEFAULT PRIVILEGES FOR ROLE prescripto_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO prescripto_app; ALTER DEFAULT PRIVILEGES FOR ROLE prescripto_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO prescripto_app;" | Out-Null
    }
    Write-Host "Created least-privilege roles (prescripto_migrator, prescripto_app) and databases (doctor_appointment_dev, doctor_appointment_test)." -ForegroundColor Green

    # Write/update URLs inside git-ignored backend/.env cleanly
    $existingLines = if (Test-Path $envFile) { Get-Content $envFile } else { @() }
    $filtered = $existingLines | Where-Object { $_ -notmatch '^(DATABASE_URL|MIGRATION_DATABASE_URL|TEST_DATABASE_URL)=' }
    $newEntries = @(
        "DATABASE_URL=postgresql://prescripto_app:$appPass@127.0.0.1:5432/doctor_appointment_dev",
        "MIGRATION_DATABASE_URL=postgresql://prescripto_migrator:$migratorPass@127.0.0.1:5432/doctor_appointment_dev",
        "TEST_DATABASE_URL=postgresql://prescripto_migrator:$migratorPass@127.0.0.1:5432/doctor_appointment_test"
    )
    [System.IO.File]::WriteAllText($envFile, (($filtered + $newEntries) -join [Environment]::NewLine) + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "Updated $envFile cleanly (secrets never printed)." -ForegroundColor Green
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    $pgPassPlain = $null
    $migratorPass = $null
    $appPass = $null
}
