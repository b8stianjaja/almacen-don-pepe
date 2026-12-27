@echo off
setlocal EnableExtensions
chcp 65001 >nul

title Almacen Don Pepe

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"
set "BACKEND_DIR=%ROOT_DIR%\backend"
set "FRONTEND_DIST_DIR=%ROOT_DIR%\frontend\dist"
set "PORT=3000"
set "HEALTH_URL=http://127.0.0.1:%PORT%/api/health"
set "APP_URL=http://localhost:%PORT%"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo [ERROR] No se encontro Node.js en este equipo.
  echo Instale Node.js 22 o superior y vuelva a intentar.
  echo.
  pause
  exit /b 1
)

if not exist "%FRONTEND_DIST_DIR%\index.html" (
  echo.
  echo [ERROR] No se encontro la aplicacion compilada en "frontend\dist\index.html".
  echo Ejecute primero "npm run build" dentro de la carpeta "frontend".
  echo.
  pause
  exit /b 1
)

REM Verificar si Almacen Don Pepe ya esta corriendo en el puerto 3000
node -e "fetch(process.argv[1], { signal: AbortSignal.timeout(1500) }).then(async (r) => { if (!r.ok) process.exit(1); const d = await r.json(); process.exit(d && d.status === 'ok' && d.database ? 0 : 1); }).catch(() => process.exit(1));" "%HEALTH_URL%" >nul 2>&1
if not errorlevel 1 (
  echo Almacen Don Pepe ya esta iniciado. Abriendo en el navegador...
  start "" "%APP_URL%"
  exit /b 0
)

echo Iniciando servidor local de Almacen Don Pepe en %APP_URL% ...
start "Almacen Don Pepe - Servidor" /min /D "%BACKEND_DIR%" cmd /c ""node" "src\server.js" || pause"

REM Esperar hasta 10 segundos a que el servidor responda en /api/health
node -e "const url = process.argv[1]; const deadline = Date.now() + 10000; (async () => { while (Date.now() < deadline) { try { const r = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (r.ok) { const d = await r.json(); if (d && d.status === 'ok' && d.database) process.exit(0); } } catch {} await new Promise((res) => setTimeout(res, 400)); } process.exit(1); })();" "%HEALTH_URL%" >nul 2>&1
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
