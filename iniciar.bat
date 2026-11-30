@echo off
setlocal
cd /d "%~dp0"
title OPS Bot
if exist "%~dp0iniciar.bat.new" (move /y "%~dp0iniciar.bat.new" "%~dp0iniciar.bat" >nul & start "" "%~dp0iniciar.bat" & exit)
set "HOME_DIR=%USERPROFILE%\OPS-Bot"
rem --- Se o .bat estiver solto (dentro do zip, Temp, Desktop...), o bot se instala sozinho em %HOME_DIR% ---
if not exist "%~dp0package.json" (
  echo Instalando o bot em %HOME_DIR% ...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $d=$env:HOME_DIR; $z=Get-ChildItem (Join-Path $env:USERPROFILE 'Downloads') -Filter 'OPS-Bot-main*.zip' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1; if(-not $z){ $f=Join-Path $env:TEMP 'opsbot.zip'; Invoke-WebRequest 'https://codeload.github.com/corretoresdabahiacom-create/OPS-Bot/zip/refs/heads/main' -OutFile $f -UseBasicParsing } else { $f=$z.FullName }; $t=Join-Path $env:TEMP 'opsbot-x'; Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue; Expand-Archive $f $t -Force; $s=(Get-ChildItem $t -Directory | Select-Object -First 1).FullName; New-Item -ItemType Directory $d -Force | Out-Null; robocopy $s $d /E /XF .env.local .dev.vars /XD node_modules .git /NFL /NDL /NJH /NJS | Out-Null; exit 0" || (echo Nao consegui instalar: baixe o OPS-Bot-main.zip para a pasta Downloads e rode de novo. & pause & exit /b 1)
  if not exist "%HOME_DIR%\package.json" (echo Instalacao nao encontrou os arquivos do bot. Baixe o OPS-Bot-main.zip para Downloads e rode de novo. & pause & exit /b 1)
  start "OPS Bot" "%HOME_DIR%\iniciar.bat"
  exit /b 0
)

where node >nul 2>&1 || (echo Instale o Node.js LTS em https://nodejs.org e rode este arquivo de novo. & pause & exit /b 1)

echo [1/3] Atualizando o bot...
if exist ".git" (
  git pull --ff-only
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\atualizar.ps1"
)

echo [2/3] Instalando dependencias...
call npm install --no-audit --no-fund || goto reinstall
call node -e "require('wrangler/package.json');require('cloudflare')" >nul 2>&1 && goto start
:reinstall
echo Instalacao incompleta ou corrompida. Refazendo do zero (pode levar 1-2 minutos)...
if exist node_modules rmdir /s /q node_modules
call npm cache verify >nul 2>&1
call npm install --no-audit --no-fund || (echo Falha no npm install. Se persistir, adicione esta pasta as exclusoes do antivirus ^(Windows Defender^) e rode de novo. & pause & exit /b 1)
:start

echo [3/3] Iniciando... abra http://localhost:5173
call npm run dev
pause
