import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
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
set "FRONTEND_DIST_DIR=%APP_DIR%\\frontend\\dist"
set "ALMACEN_DATA_DIR=%LOCALAPPDATA%\\AlmacenDonPepe\\data"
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
  echo Almacen Don Pepe ya esta iniciado. Abriendo en el navegador...
  start "" "%APP_URL%"
  exit /b 0
)

echo Iniciando servidor local de Almacen Don Pepe en %APP_URL% ...
echo Carpeta de datos: "%ALMACEN_DATA_DIR%"
start "Almacen Don Pepe - Servidor" /min /D "%BACKEND_DIR%" cmd /c ""%NODE_EXE%" "src\\server.js" || pause"

REM Esperar hasta 10 segundos a que el servidor responda en /api/health
"%NODE_EXE%" -e "const url = process.argv[1]; const deadline = Date.now() + 10000; (async () => { while (Date.now() < deadline) { try { const r = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (r.ok) { const d = await r.json(); if (d && d.status === 'ok' && d.database) process.exit(0); } } catch {} await new Promise((res) => setTimeout(res, 400)); } process.exit(1); })();" "%HEALTH_URL%" >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] El servidor no respondio en %APP_URL% despues de 10 segundos.
  echo Verifique si otro programa esta usando el puerto %PORT% o revise la ventana "Almacen Don Pepe - Servidor".
  echo.
  pause
  exit /b 1
)

echo Servidor listo. Abriendo Almacen Don Pepe en el navegador...
start "" "%APP_URL%"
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

REM 6. Crear acceso directo en el Escritorio (compatible con Escritorio en OneDrive y Windows 11)
echo Creando acceso directo en el Escritorio...
set "SHORTCUT_TARGET=%INSTALL_ROOT%\\Iniciar-Almacen-Don-Pepe.bat"
set "SHORTCUT_WORKDIR=%INSTALL_ROOT%"
set "SHORTCUT_ICON=%INSTALL_APP%\\node\\node.exe,0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$desktop = [Environment]::GetFolderPath('Desktop'); if (-not $desktop) { exit 1 }; $shell = New-Object -ComObject WScript.Shell; $lnkPath = Join-Path $desktop 'Almacen Don Pepe.lnk'; $shortcut = $shell.CreateShortcut($lnkPath); $shortcut.TargetPath = $env:SHORTCUT_TARGET; $shortcut.WorkingDirectory = $env:SHORTCUT_WORKDIR; $shortcut.Description = 'Iniciar Almacen Don Pepe'; $shortcut.IconLocation = $env:SHORTCUT_ICON; $shortcut.Save();"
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

function assembleReleaseBundle() {
  console.log(`[release] Preparing clean release folder: ${BUNDLE_DIR}`);
  rmSync(BUNDLE_DIR, { recursive: true, force: true });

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

  console.log('[release] Writing Windows installer and launcher scripts...');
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

  // Verify critical outputs
  const requiredPaths = [
    targetNodeExe,
    join(targetBackendDir, 'package.json'),
    join(targetBackendDir, 'src', 'server.js'),
    join(targetFrontendDistDir, 'index.html'),
    join(BUNDLE_DIR, 'Instalar-Almacen-Don-Pepe.bat'),
    join(BUNDLE_DIR, 'Iniciar-Almacen-Don-Pepe.bat'),
    join(BUNDLE_DIR, 'Detener-Almacen-Don-Pepe.bat'),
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
