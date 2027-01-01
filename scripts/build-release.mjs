import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const BACKEND_DIR = join(REPO_ROOT, 'backend');
const FRONTEND_DIR = join(REPO_ROOT, 'frontend');
const FRONTEND_DIST_DIR = join(FRONTEND_DIR, 'dist');
const RELEASE_ROOT = join(REPO_ROOT, 'release');
const BUNDLE_DIR = join(RELEASE_ROOT, 'Almacen-Don-Pepe');
const BUNDLE_APP_DIR = join(BUNDLE_DIR, 'app');

const SERVER_PORT = 3000;

function toCrlf(text) {
  return text.replace(/\r?\n/g, '\r\n');
}

function writeBatchFile(targetPath, content) {
  writeFileSync(targetPath, toCrlf(content), 'utf8');
}

function buildLaunchServerVbsContent() {
  return `Option Explicit
Dim shell, fso, scriptDir, nodeExe, serverJs, backendDir, rootDataParent, dataDir, logFile, prevLog, cmd
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
nodeExe = scriptDir & "\\node\\node.exe"
backendDir = scriptDir & "\\backend"
serverJs = backendDir & "\\src\\server.js"
dataDir = shell.ExpandEnvironmentStrings("%ALMACEN_DATA_DIR%")
If dataDir = "" Or dataDir = "%ALMACEN_DATA_DIR%" Then
  rootDataParent = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\AlmacenDonPepe"
  If Not fso.FolderExists(rootDataParent) Then
    fso.CreateFolder(rootDataParent)
  End If
  dataDir = rootDataParent & "\\data"
End If
If Not fso.FolderExists(dataDir) Then
  fso.CreateFolder(dataDir)
End If

logFile = dataDir & "\\server.log"
prevLog = dataDir & "\\server.prev.log"
On Error Resume Next
If fso.FileExists(logFile) Then
  If fso.GetFile(logFile).Size > 2097152 Then
    If fso.FileExists(prevLog) Then fso.DeleteFile prevLog, True
    fso.MoveFile logFile, prevLog
  End If
End If
On Error GoTo 0

shell.Environment("Process")("SEED_BASE_BREAD") = "true"
shell.CurrentDirectory = backendDir
cmd = "cmd.exe /d /c """"" & nodeExe & """ """ & serverJs & """ >> """ & logFile & """ 2>&1"""
shell.Run cmd, 0, False
`;
}

/**
 * Generates a clean 32x32 32-bit BGRA Windows .ico depicting the terracotta Almacén Don Pepe storefront.
 */
function buildAlmacenIcoBuffer() {
  const size = 32;
  const pixelBytes = size * size * 4;
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowBytes * size;
  const dibHeaderSize = 40;
  const imageBytes = dibHeaderSize + pixelBytes + maskBytes;

  const buf = Buffer.alloc(6 + 16 + imageBytes);

  // ICONDIR (6 bytes)
  buf.writeUInt16LE(0, 0); // Reserved
  buf.writeUInt16LE(1, 2); // Type: 1 = ICO
  buf.writeUInt16LE(1, 4); // Image count: 1

  // ICONDIRENTRY (16 bytes)
  buf.writeUInt8(size, 6); // Width
  buf.writeUInt8(size, 7); // Height
  buf.writeUInt8(0, 8); // Color count
  buf.writeUInt8(0, 9); // Reserved
  buf.writeUInt16LE(1, 10); // Color planes
  buf.writeUInt16LE(32, 12); // Bits per pixel
  buf.writeUInt32LE(imageBytes, 14); // Size of image data
  buf.writeUInt32LE(22, 18); // Offset to image data

  // BITMAPINFOHEADER (40 bytes)
  const dibOffset = 22;
  buf.writeUInt32LE(dibHeaderSize, dibOffset);
  buf.writeInt32LE(size, dibOffset + 4);
  buf.writeInt32LE(size * 2, dibOffset + 8); // Height * 2 (XOR + AND mask)
  buf.writeUInt16LE(1, dibOffset + 12);
  buf.writeUInt16LE(32, dibOffset + 14);
  buf.writeUInt32LE(0, dibOffset + 16); // BI_RGB
  buf.writeUInt32LE(pixelBytes + maskBytes, dibOffset + 20);

  const pixelsOffset = dibOffset + dibHeaderSize;

  const setPixel = (x, y, r, g, b, a = 255) => {
    if (x < 0 || x >= size || y < 0 || y >= size) {
      return;
    }
    // BMP inside ICO is bottom-up
    const row = size - 1 - y;
    const idx = pixelsOffset + (row * size + x) * 4;
    buf[idx] = b;
    buf[idx + 1] = g;
    buf[idx + 2] = r;
    buf[idx + 3] = a;
  };

  const radius = 6;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Rounded square clip
      const dx = x < radius ? radius - x : x >= size - radius ? x - (size - 1 - radius) : 0;
      const dy = y < radius ? radius - y : y >= size - radius ? y - (size - 1 - radius) : 0;
      if (dx * dx + dy * dy > radius * radius) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      // Warm terracotta gradient background
      const t = (x + y) / (size * 2);
      let r = Math.round(196 - t * 52);
      let g = Math.round(66 - t * 24);
      let b = Math.round(48 - t * 18);

      // Awning (rows 7..13, cols 6..25)
      if (y >= 7 && y <= 13 && x >= 6 && x <= 25) {
        const stripe = Math.floor((x - 6) / 4) % 2 === 0;
        if (stripe) {
          r = 255; g = 247; b = 236;
        } else {
          r = 235; g = 205; b = 166;
        }
      }

      // Storefront body (rows 15..25, cols 8..23)
      if (y >= 15 && y <= 25 && x >= 8 && x <= 23) {
        r = 255; g = 248; b = 238;
        // Door (left)
        if (y >= 18 && y <= 25 && x >= 10 && x <= 14) {
          r = 154; g = 45; b = 31;
        }
        // Warm brass window (right)
        if (y >= 18 && y <= 22 && x >= 17 && x <= 21) {
          r = 232; g = 172; b = 78;
        }
      }

      setPixel(x, y, r, g, b, 255);
    }
  }

  return buf;
}

function buildStartBatContent() {
  return `@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Almacen Don Pepe

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not defined LOCALAPPDATA (
  echo.
  echo [ERROR] No se encontro la variable de entorno LOCALAPPDATA de Windows.
  echo.
  pause
  exit /b 1
)

set "APP_DIR=%SCRIPT_DIR%\\app"
set "NODE_EXE=%APP_DIR%\\node\\node.exe"
set "BACKEND_DIR=%APP_DIR%\\backend"
set "SERVER_JS=%BACKEND_DIR%\\src\\server.js"
set "LAUNCHER_VBS=%APP_DIR%\\launch-server.vbs"
set "FRONTEND_DIST_DIR=%APP_DIR%\\frontend\\dist"
set "ALMACEN_DATA_DIR=%LOCALAPPDATA%\\AlmacenDonPepe\\data"
set "SEED_BASE_BREAD=true"
set "PORT=${SERVER_PORT}"
set "HEALTH_URL=http://127.0.0.1:%PORT%/api/health"
set "APP_URL=http://localhost:%PORT%"

if not exist "%NODE_EXE%" (
  echo.
  echo [ERROR] No se encontro el ejecutable local de Node en:
  echo   "%NODE_EXE%"
  echo Ejecute nuevamente "Instalar-Almacen-Don-Pepe.bat".
  echo.
  pause
  exit /b 1
)

if not exist "%SERVER_JS%" (
  echo.
  echo [ERROR] No se encontro el servidor en:
  echo   "%SERVER_JS%"
  echo Ejecute nuevamente "Instalar-Almacen-Don-Pepe.bat".
  echo.
  pause
  exit /b 1
)

if not exist "%FRONTEND_DIST_DIR%\\index.html" (
  echo.
  echo [ERROR] No se encontro la interfaz web compilada en:
  echo   "%FRONTEND_DIST_DIR%\\index.html"
  echo Ejecute nuevamente "Instalar-Almacen-Don-Pepe.bat".
  echo.
  pause
  exit /b 1
)

if not exist "%ALMACEN_DATA_DIR%" (
  mkdir "%ALMACEN_DATA_DIR%" >nul 2>&1
)

REM Verificar si Almacen Don Pepe ya esta corriendo en el puerto ${SERVER_PORT}
"%NODE_EXE%" -e "fetch(process.argv[1], { signal: AbortSignal.timeout(1500) }).then(async (r) => { if (!r.ok) process.exit(1); const d = await r.json(); process.exit(d && d.status === 'ok' && d.database ? 0 : 1); }).catch(() => process.exit(1));" "%HEALTH_URL%" >nul 2>&1
if not errorlevel 1 (
  goto :open_app_window
)

REM Iniciar servidor local silenciosamente en segundo plano (sin ventana negra en la barra de tareas)
if exist "%LAUNCHER_VBS%" (
  wscript.exe //B //NoLogo "%LAUNCHER_VBS%"
) else (
  start "Almacen Don Pepe - Servidor" /min /D "%BACKEND_DIR%" cmd /c ""%NODE_EXE%" "src\\server.js" || pause"
)

REM Esperar hasta 15 segundos a que el servidor responda en /api/health
"%NODE_EXE%" -e "const url = process.argv[1]; const deadline = Date.now() + 15000; (async () => { while (Date.now() < deadline) { try { const r = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (r.ok) { const d = await r.json(); if (d && d.status === 'ok' && d.database) process.exit(0); } } catch {} await new Promise((res) => setTimeout(res, 400)); } process.exit(1); })();" "%HEALTH_URL%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] El servidor no respondio en %APP_URL% despues de 15 segundos.
  echo Revise el registro de diagnostico en:
  echo   "%ALMACEN_DATA_DIR%\\server.log"
  echo.
  pause
  exit /b 1
)

:open_app_window
REM Abrir en ventana de aplicacion limpia (Edge o Chrome --app=) para evitar pestanas y barra de direcciones
set "APP_BROWSER="
if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "APP_BROWSER=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"
if not defined APP_BROWSER if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "APP_BROWSER=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"
if not defined APP_BROWSER if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "APP_BROWSER=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"
if not defined APP_BROWSER if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "APP_BROWSER=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"
if not defined APP_BROWSER if exist "%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe" set "APP_BROWSER=%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe"

if defined APP_BROWSER (
  start "" "%APP_BROWSER%" --app="%APP_URL%" --start-maximized
) else (
  start "" "%APP_URL%"
)
exit /b 0
`;
}

function buildRestoreBatContent() {
  return `@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Restaurar Respaldo - Almacen Don Pepe

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not defined LOCALAPPDATA (
  echo [ERROR] No se encontro la variable LOCALAPPDATA de Windows.
  pause
  exit /b 1
)

set "INSTALL_ROOT=%LOCALAPPDATA%\\AlmacenDonPepe"
set "DATA_DIR=%INSTALL_ROOT%\\data"
set "STOP_BAT=%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat"
if not exist "%STOP_BAT%" set "STOP_BAT=%SCRIPT_DIR%\\Detener-Almacen-Don-Pepe.bat"

echo ========================================================
echo   Restaurar Respaldo de Almacen Don Pepe
echo ========================================================
echo.
echo Acepta un archivo ".zip" (respaldo completo con fotos)
echo o un archivo ".db" (respaldo de base de datos).
echo.

set "BACKUP_FILE=%~1"
if not defined BACKUP_FILE (
  echo Seleccione el archivo de respaldo en la ventana que se abrira...
  for /f "usebackq delims=" %%F in (\`powershell.exe -NoProfile -STA -Command "Add-Type -AssemblyName System.Windows.Forms; $dlg = New-Object System.Windows.Forms.OpenFileDialog; $dlg.Title = 'Seleccionar respaldo de Almacen Don Pepe'; $dlg.Filter = 'Respaldos Almacen Don Pepe (*.zip;*.db)|*.zip;*.db|Todos (*.*)|*.*'; if ($dlg.ShowDialog() -eq 'OK') { Write-Output $dlg.FileName }"\`) do set "BACKUP_FILE=%%F"
)

if not defined BACKUP_FILE (
  echo Operacion cancelada: no se selecciono ningun archivo.
  pause
  exit /b 0
)

if not exist "%BACKUP_FILE%" (
  echo [ERROR] No se encontro el archivo: "%BACKUP_FILE%"
  pause
  exit /b 1
)

echo Archivo seleccionado:
echo   "%BACKUP_FILE%"
echo.
echo Antes de restaurar se detendra el servidor y se guardara una
echo copia de seguridad de los datos actuales en "%INSTALL_ROOT%".
echo.
set /p "CONFIRM=Escriba SI para continuar con la restauracion: "
if /I not "%CONFIRM%"=="SI" (
  echo Restauracion cancelada. No se modifico ningun archivo.
  pause
  exit /b 0
)

if exist "%STOP_BAT%" (
  echo Deteniendo Almacen Don Pepe de forma segura...
  call "%STOP_BAT%" --quiet
  if errorlevel 1 (
    echo.
    echo [ERROR] No se pudo detener Almacen Don Pepe de forma segura.
    echo Cierre manualmente la ventana del programa y vuelva a ejecutar esta restauracion.
    echo No se modifico ningun archivo de sus datos.
    echo.
    pause
    exit /b 1
  )
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$src = $env:BACKUP_FILE;" ^
  "$dataDir = $env:DATA_DIR;" ^
  "$rootDir = $env:INSTALL_ROOT;" ^
  "$ext = [System.IO.Path]::GetExtension($src).ToLowerInvariant();" ^
  "if ($ext -ne '.zip' -and $ext -ne '.db') { throw 'El archivo debe terminar en .zip o .db' };" ^
  "New-Item -ItemType Directory -Force -Path $dataDir | Out-Null;" ^
  "$liveDb = Join-Path $dataDir 'store.db';" ^
  "if (Test-Path $liveDb) { try { $fs = [System.IO.File]::Open($liveDb, 'Open', 'ReadWrite', 'None'); $fs.Close() } catch { throw 'store.db esta abierto por otro programa. Cierre Almacen Don Pepe y vuelva a intentar.' } };" ^
  "$stamp = Get-Date -Format 'yyyyMMdd-HHmmss';" ^
  "$safetyDir = Join-Path $rootDir ('data.antes-de-restaurar-' + $stamp);" ^
  "if (Test-Path $liveDb) { Copy-Item -Path $dataDir -Destination $safetyDir -Recurse -Force; Write-Host ('Copia previa guardada en: ' + $safetyDir) };" ^
  "$checkSqlite = { param($p) $bytes = [System.IO.File]::ReadAllBytes($p); if ($bytes.Length -lt 16) { throw 'Archivo de base de datos demasiado pequeno.' }; $magic = [System.Text.Encoding]::ASCII.GetString($bytes, 0, 15); if ($magic -ne 'SQLite format 3') { throw 'El archivo store.db no es una base de datos SQLite valida.' } };" ^
  "if ($ext -eq '.zip') {" ^
  "  $tmp = Join-Path $env:TEMP ('almacen-restore-' + $stamp);" ^
  "  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force };" ^
  "  Expand-Archive -Path $src -DestinationPath $tmp -Force;" ^
  "  $zipDb = Join-Path $tmp 'store.db';" ^
  "  if (-not (Test-Path $zipDb)) { Remove-Item $tmp -Recurse -Force; throw 'El archivo .zip no contiene store.db.' };" ^
  "  & $checkSqlite $zipDb;" ^
  "  Remove-Item (Join-Path $dataDir 'store.db-wal') -Force -ErrorAction SilentlyContinue;" ^
  "  Remove-Item (Join-Path $dataDir 'store.db-shm') -Force -ErrorAction SilentlyContinue;" ^
  "  Copy-Item -Path $zipDb -Destination $liveDb -Force;" ^
  "  $zipImgs = Join-Path $tmp 'product-images';" ^
  "  if (Test-Path $zipImgs) {" ^
  "    $imgItems = @(Get-ChildItem -Path $zipImgs -File);" ^
  "    if ($imgItems.Count -gt 0) {" ^
  "      $destImgs = Join-Path $dataDir 'product-images';" ^
  "      New-Item -ItemType Directory -Force -Path $destImgs | Out-Null;" ^
  "      foreach ($img in $imgItems) { Copy-Item -Path $img.FullName -Destination (Join-Path $destImgs $img.Name) -Force };" ^
  "    };" ^
  "  };" ^
  "  Remove-Item $tmp -Recurse -Force;" ^
  "  Write-Host 'Base de datos y fotos restauradas correctamente.';" ^
  "} else {" ^
  "  & $checkSqlite $src;" ^
  "  Remove-Item (Join-Path $dataDir 'store.db-wal') -Force -ErrorAction SilentlyContinue;" ^
  "  Remove-Item (Join-Path $dataDir 'store.db-shm') -Force -ErrorAction SilentlyContinue;" ^
  "  Copy-Item -Path $src -Destination $liveDb -Force;" ^
  "  Write-Host 'Base de datos restaurada correctamente (las fotos locales existentes se conservaron).';" ^
  "}"

if errorlevel 1 (
  echo.
  echo [ERROR] No se pudo completar la restauracion. Sus datos previos estan resguardados.
  echo.
  pause
  exit /b 1
)

echo.
echo ========================================================
echo   Restauracion completada con exito
echo ========================================================
echo Ya puede abrir "Almacen Don Pepe" desde el Escritorio.
echo.
pause
exit /b 0
`;
}

function buildStopBatContent() {
  return `@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Detener Almacen Don Pepe

set "QUIET=0"
if /I "%~1"=="--quiet" set "QUIET=1"

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not defined LOCALAPPDATA (
  if "%QUIET%"=="0" (
    echo [ERROR] No se encontro la variable de entorno LOCALAPPDATA de Windows.
    pause
  )
  exit /b 1
)

set "DATA_DIR=%LOCALAPPDATA%\\AlmacenDonPepe\\data"
set "RUNTIME_FILE=%DATA_DIR%\\server-runtime.json"
set "PORT=${SERVER_PORT}"
set "BASE_URL=http://127.0.0.1:%PORT%"

set "NODE_EXE=%SCRIPT_DIR%\\app\\node\\node.exe"
if not exist "%NODE_EXE%" (
  set "NODE_EXE=%LOCALAPPDATA%\\AlmacenDonPepe\\app\\node\\node.exe"
)

if not exist "%NODE_EXE%" (
  if "%QUIET%"=="0" (
    echo [ERROR] No se encontro el ejecutable local de Node para detener el servidor.
    pause
  )
  exit /b 1
)

if "%QUIET%"=="0" (
  echo Deteniendo Almacen Don Pepe de forma segura y guardando la base de datos...
)

"%NODE_EXE%" -e "const fs = require('node:fs'); const runtimeFile = process.argv[1]; const baseUrl = process.argv[2]; const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); async function isHealthy() { try { const r = await fetch(baseUrl + '/api/health', { signal: AbortSignal.timeout(1200) }); if (!r.ok) return false; const d = await r.json(); return Boolean(d && d.status === 'ok' && d.database); } catch { return false; } } (async () => { const running = await isHealthy(); if (!running) { try { fs.rmSync(runtimeFile, { force: true }); } catch {} console.log('STOPPED'); process.exit(0); } let state = null; try { state = JSON.parse(fs.readFileSync(runtimeFile, 'utf8')); } catch { console.error('NO_RUNTIME_STATE'); process.exit(3); } if (!state || typeof state.shutdownToken !== 'string' || !state.shutdownToken) { console.error('INVALID_RUNTIME_STATE'); process.exit(3); } const targetUrl = 'http://' + (state.host || '127.0.0.1') + ':' + (state.port || ${SERVER_PORT}) + '/api/system/shutdown'; try { await fetch(targetUrl, { method: 'POST', headers: { 'X-Shutdown-Token': state.shutdownToken }, signal: AbortSignal.timeout(3000) }); } catch {} const deadline = Date.now() + 6500; while (Date.now() < deadline) { if (!(await isHealthy())) { console.log('STOPPED_CLEAN'); process.exit(0); } await sleep(250); } if (Number.isInteger(state.pid) && state.pid > 0) { console.log('FORCE_PID:' + state.pid); } process.exit(2); })();" "%RUNTIME_FILE%" "%BASE_URL%" > "%TEMP%\\almacen-stop-result.txt" 2>&1

set "STOP_CODE=%ERRORLEVEL%"

if "%STOP_CODE%"=="0" (
  del /Q "%TEMP%\\almacen-stop-result.txt" >nul 2>&1
  if "%QUIET%"=="0" (
    echo.
    echo Almacen Don Pepe se detuvo correctamente y la base de datos quedo guardada.
    echo.
    pause
  )
  exit /b 0
)

if "%STOP_CODE%"=="3" (
  del /Q "%TEMP%\\almacen-stop-result.txt" >nul 2>&1
  if "%QUIET%"=="0" (
    echo.
    echo [AVISO] Hay un servidor respondiendo en el puerto %PORT%, pero no se encontro su archivo de sesion en:
    echo   "%RUNTIME_FILE%"
    echo Si lo inicio manualmente en modo desarrollo, cierre esa ventana con Ctrl+C.
    echo.
    pause
  )
  exit /b 1
)

REM Fallback seguro: solo si el cierre ordenado no respondio a tiempo, verificar que el PID pertenezca a node.exe
set "FALLBACK_PID="
for /f "tokens=2 delims=:" %%P in ('findstr /B "FORCE_PID:" "%TEMP%\\almacen-stop-result.txt" 2^>nul') do set "FALLBACK_PID=%%P"
del /Q "%TEMP%\\almacen-stop-result.txt" >nul 2>&1

if defined FALLBACK_PID (
  tasklist /FI "PID eq %FALLBACK_PID%" /FO CSV /NH 2>nul | findstr /I "node.exe" >nul
  if not errorlevel 1 (
    if "%QUIET%"=="0" (
      echo El servidor no respondio al cierre ordenado. Cerrando proceso %FALLBACK_PID%...
    )
    taskkill /PID %FALLBACK_PID% /T /F >nul 2>&1
    timeout /t 1 /nobreak >nul
    if "%QUIET%"=="0" (
      echo Proceso detenido.
      echo.
      pause
    )
    exit /b 0
  )
)

if "%QUIET%"=="0" (
  echo.
  echo [ERROR] No se pudo detener el servidor automaticamente.
  echo Cierre la ventana "Almacen Don Pepe - Servidor" y vuelva a intentar.
  echo.
  pause
)
exit /b 1
`;
}

function buildResetPinBatContent() {
  return `@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Restablecer PIN Admin - Almacen Don Pepe

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not defined LOCALAPPDATA (
  echo.
  echo [ERROR] No se encontro la variable de entorno LOCALAPPDATA de Windows.
  echo.
  pause
  exit /b 1
)

set "INSTALL_ROOT=%LOCALAPPDATA%\\AlmacenDonPepe"
set "DATA_DIR=%INSTALL_ROOT%\\data"
set "DB_PATH=%DATA_DIR%\\store.db"
set "NODE_EXE=%SCRIPT_DIR%\\app\\node\\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=%INSTALL_ROOT%\\app\\node\\node.exe"
set "CRYPTO_JS=%SCRIPT_DIR%\\app\\backend\\src\\utils\\crypto.js"
if not exist "%CRYPTO_JS%" set "CRYPTO_JS=%INSTALL_ROOT%\\app\\backend\\src\\utils\\crypto.js"
set "STOP_BAT=%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat"
if not exist "%STOP_BAT%" set "STOP_BAT=%SCRIPT_DIR%\\Detener-Almacen-Don-Pepe.bat"

echo ========================================================
echo   Rescate de emergencia - Restablecer PIN Admin (0000)
echo ========================================================
echo.
echo Esta herramienta reactiva el usuario "Admin" con PIN 0000.
echo NO borra productos, ventas, fiados ni respaldos.
echo.
set /p "CONFIRM=Escriba S y presione Enter para continuar (o N para cancelar): "
if /I not "%CONFIRM%"=="S" (
  echo Operacion cancelada.
  pause
  exit /b 0
)

if not exist "%DB_PATH%" (
  echo.
  echo [AVISO] No se encontro la base de datos en "%DB_PATH%".
  echo Abra primero Almacen Don Pepe desde el Escritorio para inicializarla.
  echo.
  pause
  exit /b 1
)

if not exist "%NODE_EXE%" (
  echo [ERROR] No se encontro node.exe local.
  pause
  exit /b 1
)

if exist "%STOP_BAT%" (
  call "%STOP_BAT%" --quiet
)

"%NODE_EXE%" -e "const path = require('node:path'); const { pathToFileURL } = require('node:url'); const { DatabaseSync } = require('node:sqlite'); (async () => { const dbPath = process.argv[1]; const cryptoPath = process.argv[2]; const { hashPin } = await import(pathToFileURL(path.resolve(cryptoPath)).href); const db = new DatabaseSync(dbPath); try { db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE;'); const now = new Date().toISOString(); const pinHash = hashPin('0000'); const existing = db.prepare(\\"SELECT id FROM operators WHERE lower(trim(name)) = 'admin' ORDER BY id ASC LIMIT 1\\").get(); if (existing) { db.prepare('UPDATE operators SET pin_hash = ?, active = 1, deleted_at = NULL WHERE id = ?').run(pinHash, existing.id); } else { db.prepare('INSERT INTO operators (name, pin_hash, active, created_at) VALUES (?, ?, 1, ?)').run('Admin', pinHash, now); } db.exec('COMMIT;'); console.log('RESET_OK'); } catch (e) { try { db.exec('ROLLBACK;'); } catch {} console.error(e); process.exit(1); } finally { db.close(); } })();" "%DB_PATH%" "%CRYPTO_JS%"
if errorlevel 1 (
  echo.
  echo [ERROR] No se pudo restablecer el PIN Admin. Cierre Almacen Don Pepe e intente nuevamente.
  echo.
  pause
  exit /b 1
)

echo.
echo Listo! Ya puede abrir Almacen Don Pepe e ingresar como "Admin" con el PIN 0000.
echo Luego recuerde actualizar o crear sus usuarios en Caja y Negocio - Configuracion.
echo.
pause
exit /b 0
`;
}

function buildReadmeTxtContent() {
  return `ALMACEN DON PEPE - GUIA RAPIDA DE INSTALACION (PENDRIVE)
=========================================================

1. Copie la carpeta completa "Almacen-Don-Pepe" a su pendrive.
2. En el PC del almacen, abra la carpeta y haga doble clic en:
     Instalar-Almacen-Don-Pepe.bat
3. Ya puede retirar el pendrive y abrir el icono "Almacen Don Pepe"
   que aparecera en el Escritorio.
4. Primer ingreso:
     Usuario inicial: Admin
     PIN inicial:     0000
   El pan (Hallulla, Marraqueta y Coliza a $250 c/u) ya viene listo.
   Luego cree a cada persona con su propio PIN en:
     Caja y Negocio -> Configuracion

Novedades incluidas:
- Pulso de hoy (ventas vs mismo dia promedio, cajon vivo, utilidad
  neta del mes, compromisos 48h, quiebres inminentes y plata dormida).
- Caja chica y gastos del local (sencillo, retiros, gastos ef./banco),
  transferencia/tarjeta manual, pago mixto, anulaciones auditadas,
  relevo de turno y resumen de cierre listo para WhatsApp.
- Lector USB de codigo de barras en Mostrador (Ver precio F8,
  multiplicador 6*), Catalogo (unico lugar de registro, vinculacion
  rapida, carteles A4), Bodega y Pedidos, con sonido offline y probador.
- Proveedores y Pedidos inteligentes con bonificaciones comerciales
  (10+1, 10+2, 6+1, 12+1 y regalia $0), costo real con bonificacion,
  Calendario con feriados de Chile y alertas de vencimiento.
- Todo tipo de clientes: precio por mayor automatico en Mostrador y
  carteles A4, perfiles de libreta (vecino, familia, adulto mayor,
  trabajador, negocio), personas autorizadas y dia de pago habitual.
- Rebajas/descuentos auditados con redondeo rapido y comprobante
  interno listo para compartir por WhatsApp (no tributario).

Notas utiles:
- Si alguna vez olvida el PIN, use "Restablecer-PIN-Admin.bat"
  (reactiva Admin con 0000 sin borrar productos, ventas ni fiados).
- Sus datos y respaldos se guardan protegidos en:
    %LOCALAPPDATA%\\AlmacenDonPepe\\data
- No necesita internet ni instalar Node.js en el PC del almacen.
`;
}

function buildInstallBatContent() {
  return `@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Instalar Almacen Don Pepe

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

if not defined LOCALAPPDATA (
  echo.
  echo [ERROR] No se encontro la variable de entorno LOCALAPPDATA de Windows.
  echo.
  pause
  exit /b 1
)

set "SOURCE_APP=%SCRIPT_DIR%\\app"
set "SOURCE_START=%SCRIPT_DIR%\\Iniciar-Almacen-Don-Pepe.bat"
set "SOURCE_STOP=%SCRIPT_DIR%\\Detener-Almacen-Don-Pepe.bat"
set "SOURCE_RESTORE=%SCRIPT_DIR%\\Restaurar-Respaldo.bat"
set "SOURCE_RESET_PIN=%SCRIPT_DIR%\\Restablecer-PIN-Admin.bat"

set "INSTALL_ROOT=%LOCALAPPDATA%\\AlmacenDonPepe"
set "INSTALL_APP=%INSTALL_ROOT%\\app"
set "INSTALL_STAGING=%INSTALL_ROOT%\\app.staging"
set "INSTALL_PREV=%INSTALL_ROOT%\\app.previous"
set "INSTALL_DATA=%INSTALL_ROOT%\\data"

if /I "%SCRIPT_DIR%"=="%INSTALL_ROOT%" (
  echo.
  echo [ERROR] Ejecute este instalador desde la carpeta de descarga o pendrive, no desde "%INSTALL_ROOT%".
  echo.
  pause
  exit /b 1
)

if not exist "%SOURCE_APP%\\node\\node.exe" (
  echo.
  echo [ERROR] Paquete incompleto: falta "%SOURCE_APP%\\node\\node.exe".
  echo.
  pause
  exit /b 1
)

if not exist "%SOURCE_APP%\\backend\\src\\server.js" (
  echo.
  echo [ERROR] Paquete incompleto: falta "%SOURCE_APP%\\backend\\src\\server.js".
  echo.
  pause
  exit /b 1
)

if not exist "%SOURCE_APP%\\frontend\\dist\\index.html" (
  echo.
  echo [ERROR] Paquete incompleto: falta "%SOURCE_APP%\\frontend\\dist\\index.html".
  echo.
  pause
  exit /b 1
)

echo ========================================================
echo   Instalador / Actualizador de Almacen Don Pepe
echo ========================================================
echo.
echo Carpeta del programa: "%INSTALL_APP%"
echo Carpeta de datos:     "%INSTALL_DATA%" (se conserva intacta)
echo.

REM 1. Detener el servidor si estuviera corriendo para liberar archivos y guardar SQLite
if exist "%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat" (
  echo Verificando si Almacen Don Pepe esta abierto...
  call "%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat" --quiet
) else if exist "%SOURCE_STOP%" (
  echo Verificando si Almacen Don Pepe esta abierto...
  call "%SOURCE_STOP%" --quiet
)

REM 2. Crear carpetas base sin tocar nunca la base de datos existente
if not exist "%INSTALL_ROOT%" (
  mkdir "%INSTALL_ROOT%"
  if errorlevel 1 (
    echo [ERROR] No se pudo crear la carpeta "%INSTALL_ROOT%".
    pause
    exit /b 1
  )
)

if not exist "%INSTALL_DATA%" (
  mkdir "%INSTALL_DATA%"
  if errorlevel 1 (
    echo [ERROR] No se pudo crear la carpeta de datos "%INSTALL_DATA%".
    pause
    exit /b 1
  )
) else (
  echo Datos existentes detectados en "%INSTALL_DATA%". No seran modificados.
)

REM 3. Copiar la nueva version a una carpeta temporal (staging) antes de reemplazar app
if exist "%INSTALL_STAGING%" rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
if exist "%INSTALL_PREV%" rmdir /S /Q "%INSTALL_PREV%" >nul 2>&1

echo Copiando archivos de la aplicacion...
robocopy "%SOURCE_APP%" "%INSTALL_STAGING%" /E /NFL /NDL /NJH /NJS /NC /NS /NP >nul
if errorlevel 8 (
  echo.
  echo [ERROR] Fallo la copia de archivos hacia "%INSTALL_STAGING%".
  if exist "%INSTALL_STAGING%" rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
  echo Sus datos en "%INSTALL_DATA%" permanecen intactos.
  echo.
  pause
  exit /b 1
)

if not exist "%INSTALL_STAGING%\\node\\node.exe" (
  echo [ERROR] Verificacion fallida: no se copio node.exe correctamente.
  rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
  pause
  exit /b 1
)

if not exist "%INSTALL_STAGING%\\frontend\\dist\\index.html" (
  echo [ERROR] Verificacion fallida: no se copio la interfaz web correctamente.
  rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
  pause
  exit /b 1
)

REM 4. Reemplazar app de forma segura (con respaldo temporal en caso de bloqueo)
if exist "%INSTALL_APP%" (
  move /Y "%INSTALL_APP%" "%INSTALL_PREV%" >nul 2>&1
  if errorlevel 1 (
    echo.
    echo [ERROR] No se pudo reemplazar "%INSTALL_APP%" porque algun archivo sigue en uso.
    echo Cierre cualquier ventana de Almacen Don Pepe y vuelva a ejecutar este instalador.
    rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
    echo Sus datos en "%INSTALL_DATA%" permanecen intactos.
    echo.
    pause
    exit /b 1
  )
)

move /Y "%INSTALL_STAGING%" "%INSTALL_APP%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] No se pudo activar la nueva version. Restaurando version anterior...
  if exist "%INSTALL_PREV%" move /Y "%INSTALL_PREV%" "%INSTALL_APP%" >nul 2>&1
  if exist "%INSTALL_STAGING%" rmdir /S /Q "%INSTALL_STAGING%" >nul 2>&1
  pause
  exit /b 1
)

if exist "%INSTALL_PREV%" rmdir /S /Q "%INSTALL_PREV%" >nul 2>&1

REM 5. Instalar scripts de inicio y detencion junto a app y data
copy /Y "%SOURCE_START%" "%INSTALL_ROOT%\\Iniciar-Almacen-Don-Pepe.bat" >nul
if errorlevel 1 (
  echo [ERROR] No se pudo copiar Iniciar-Almacen-Don-Pepe.bat.
  pause
  exit /b 1
)

copy /Y "%SOURCE_STOP%" "%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat" >nul
if errorlevel 1 (
  echo [ERROR] No se pudo copiar Detener-Almacen-Don-Pepe.bat.
  pause
  exit /b 1
)

if exist "%SOURCE_RESTORE%" (
  copy /Y "%SOURCE_RESTORE%" "%INSTALL_ROOT%\\Restaurar-Respaldo.bat" >nul
)

if exist "%SOURCE_RESET_PIN%" (
  copy /Y "%SOURCE_RESET_PIN%" "%INSTALL_ROOT%\\Restablecer-PIN-Admin.bat" >nul
)

REM 6. Crear acceso directo en el Escritorio (compatible con Escritorio en OneDrive y Windows 11)
echo Creando acceso directo en el Escritorio...
set "SHORTCUT_TARGET=%INSTALL_ROOT%\\Iniciar-Almacen-Don-Pepe.bat"
set "SHORTCUT_WORKDIR=%INSTALL_ROOT%"
set "SHORTCUT_ICON=%INSTALL_APP%\\almacen.ico"
if not exist "%SHORTCUT_ICON%" set "SHORTCUT_ICON=%INSTALL_APP%\\node\\node.exe,0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$desktop = [Environment]::GetFolderPath('Desktop'); if (-not $desktop) { exit 1 }; $shell = New-Object -ComObject WScript.Shell; $lnkPath = Join-Path $desktop 'Almacen Don Pepe.lnk'; $shortcut = $shell.CreateShortcut($lnkPath); $shortcut.TargetPath = $env:SHORTCUT_TARGET; $shortcut.WorkingDirectory = $env:SHORTCUT_WORKDIR; $shortcut.WindowStyle = 7; $shortcut.Description = 'Iniciar Almacen Don Pepe'; $shortcut.IconLocation = $env:SHORTCUT_ICON; $shortcut.Save();"
if errorlevel 1 (
  echo.
  echo [AVISO] La aplicacion se instalo correctamente, pero no se pudo crear el acceso directo en el Escritorio.
  echo Puede iniciar el sistema directamente desde:
  echo   "%INSTALL_ROOT%\\Iniciar-Almacen-Don-Pepe.bat"
) else (
  echo Acceso directo "Almacen Don Pepe" creado en el Escritorio.
)

echo.
echo ========================================================
echo   Instalacion completada con exito
echo ========================================================
echo - Para abrir el sistema: haga doble clic en "Almacen Don Pepe" en el Escritorio.
echo - Para cerrar el servidor antes de mantencion: ejecute
echo   "%INSTALL_ROOT%\\Detener-Almacen-Don-Pepe.bat"
echo - Sus datos y respaldos se guardan protegidos en:
echo   "%INSTALL_DATA%"
echo.
pause
exit /b 0
`;
}

function assertNodeEnvironment() {
  if (process.platform !== 'win32') {
    throw new Error(
      `This release builder targets Windows (win32), but is running on "${process.platform}".`
    );
  }

  const major = Number(process.versions.node.split('.')[0]);
  if (!Number.isInteger(major) || major < 22) {
    throw new Error(
      `Node.js 22+ with built-in node:sqlite is required (found ${process.version}).`
    );
  }

  if (!existsSync(process.execPath)) {
    throw new Error(`Local Node executable not found at "${process.execPath}".`);
  }
}

async function assertBuiltinSqliteSupport() {
  try {
    const sqlite = await import('node:sqlite');
    if (typeof sqlite.DatabaseSync !== 'function') {
      throw new Error('DatabaseSync export is missing.');
    }
  } catch (error) {
    throw new Error(
      `Current Node binary (${process.version}) does not support built-in node:sqlite: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function buildFrontend() {
  console.log('[release] Building frontend production bundle (vite build)...');
  const comSpec = process.env.ComSpec || 'cmd.exe';
  const result = spawnSync(comSpec, ['/d', '/s', '/c', 'npm run build'], {
    cwd: FRONTEND_DIR,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(
      `Frontend build failed with exit code ${result.status ?? 'unknown'}.`
    );
  }

  const indexHtmlPath = join(FRONTEND_DIST_DIR, 'index.html');
  if (!existsSync(indexHtmlPath)) {
    throw new Error(
      `Frontend build finished, but "${indexHtmlPath}" was not found.`
    );
  }
}

function prepareCleanBundleDir(bundleDir) {
  if (!existsSync(bundleDir)) {
    return;
  }

  try {
    rmSync(bundleDir, {
      recursive: true,
      force: true,
      maxRetries: 6,
      retryDelay: 150,
    });
    return;
  } catch (error) {
    const code = error && typeof error === 'object' ? error.code : undefined;
    if (code !== 'EPERM' && code !== 'EBUSY') {
      throw error;
    }
  }

  // Fallback when Windows Explorer or a terminal holds the folder itself open:
  // remove direct children individually so we either refresh cleanly or pinpoint the locked file.
  for (const entryName of readdirSync(bundleDir)) {
    const entryPath = join(bundleDir, entryName);
    try {
      rmSync(entryPath, {
        recursive: true,
        force: true,
        maxRetries: 6,
        retryDelay: 150,
      });
    } catch (childError) {
      const childCode =
        childError && typeof childError === 'object' ? childError.code : undefined;
      if (childCode === 'EPERM' || childCode === 'EBUSY') {
        throw new Error(
          `Locked path "${entryPath}" (${childCode}). Detenga Almacen-Don-Pepe o cierre las ventanas abiertas dentro de esa carpeta antes de compilar el release.`
        );
      }
      throw childError;
    }
  }
}

function assembleReleaseBundle() {
  console.log(`[release] Preparing clean release folder: ${BUNDLE_DIR}`);
  prepareCleanBundleDir(BUNDLE_DIR);

  const targetNodeDir = join(BUNDLE_APP_DIR, 'node');
  const targetBackendDir = join(BUNDLE_APP_DIR, 'backend');
  const targetFrontendDistDir = join(BUNDLE_APP_DIR, 'frontend', 'dist');

  mkdirSync(targetNodeDir, { recursive: true });
  mkdirSync(targetBackendDir, { recursive: true });
  mkdirSync(targetFrontendDistDir, { recursive: true });

  const nodeBinaryName = basename(process.execPath).toLowerCase().endsWith('.exe')
    ? 'node.exe'
    : basename(process.execPath);
  const targetNodeExe = join(targetNodeDir, nodeBinaryName);
  console.log(`[release] Bundling Node.js ${process.version} from ${process.execPath}`);
  copyFileSync(process.execPath, targetNodeExe);

  console.log('[release] Copying backend/package.json and backend/src/ ...');
  copyFileSync(
    join(BACKEND_DIR, 'package.json'),
    join(targetBackendDir, 'package.json')
  );
  cpSync(join(BACKEND_DIR, 'src'), join(targetBackendDir, 'src'), {
    recursive: true,
    force: true,
  });

  console.log('[release] Copying frontend/dist/ ...');
  cpSync(FRONTEND_DIST_DIR, targetFrontendDistDir, {
    recursive: true,
    force: true,
  });

  console.log('[release] Writing silent launcher, app icon, and Windows scripts...');
  writeBatchFile(
    join(BUNDLE_APP_DIR, 'launch-server.vbs'),
    buildLaunchServerVbsContent()
  );
  const customIcoPath = join(FRONTEND_DIR, 'public', 'almacen.ico');
  if (existsSync(customIcoPath)) {
    console.log('[release] Using official multi-size logo icon (frontend/public/almacen.ico)...');
    copyFileSync(customIcoPath, join(BUNDLE_APP_DIR, 'almacen.ico'));
  } else {
    writeFileSync(
      join(BUNDLE_APP_DIR, 'almacen.ico'),
      buildAlmacenIcoBuffer()
    );
  }
  writeBatchFile(
    join(BUNDLE_DIR, 'Instalar-Almacen-Don-Pepe.bat'),
    buildInstallBatContent()
  );
  writeBatchFile(
    join(BUNDLE_DIR, 'Iniciar-Almacen-Don-Pepe.bat'),
    buildStartBatContent()
  );
  writeBatchFile(
    join(BUNDLE_DIR, 'Detener-Almacen-Don-Pepe.bat'),
    buildStopBatContent()
  );
  writeBatchFile(
    join(BUNDLE_DIR, 'Restaurar-Respaldo.bat'),
    buildRestoreBatContent()
  );
  writeBatchFile(
    join(BUNDLE_DIR, 'Restablecer-PIN-Admin.bat'),
    buildResetPinBatContent()
  );
  writeBatchFile(
    join(BUNDLE_DIR, 'LEEME-PRIMERO.txt'),
    buildReadmeTxtContent()
  );

  // Verify critical outputs
  const requiredPaths = [
    targetNodeExe,
    join(targetBackendDir, 'package.json'),
    join(targetBackendDir, 'src', 'server.js'),
    join(targetFrontendDistDir, 'index.html'),
    join(targetFrontendDistDir, 'store-logo.png'),
    join(targetFrontendDistDir, 'almacen.ico'),
    join(BUNDLE_APP_DIR, 'launch-server.vbs'),
    join(BUNDLE_APP_DIR, 'almacen.ico'),
    join(BUNDLE_DIR, 'Instalar-Almacen-Don-Pepe.bat'),
    join(BUNDLE_DIR, 'Iniciar-Almacen-Don-Pepe.bat'),
    join(BUNDLE_DIR, 'Detener-Almacen-Don-Pepe.bat'),
    join(BUNDLE_DIR, 'Restaurar-Respaldo.bat'),
    join(BUNDLE_DIR, 'Restablecer-PIN-Admin.bat'),
    join(BUNDLE_DIR, 'LEEME-PRIMERO.txt'),
  ];

  for (const requiredPath of requiredPaths) {
    if (!existsSync(requiredPath)) {
      throw new Error(`Release verification failed: missing "${requiredPath}".`);
    }
  }

  const nodeSizeMb = (statSync(targetNodeExe).size / (1024 * 1024)).toFixed(1);
  console.log('[release] Standalone Windows release bundle created successfully!');
  console.log(`[release] Output folder: ${BUNDLE_DIR}`);
  console.log(`[release] Bundled Node.js: ${process.version} (${nodeSizeMb} MB)`);
}

async function main() {
  assertNodeEnvironment();
  await assertBuiltinSqliteSupport();
  buildFrontend();
  assembleReleaseBundle();
}

main().catch((error) => {
  console.error(
    '[release] Build failed:',
    error instanceof Error ? error.message : error
  );
  process.exit(1);
});
