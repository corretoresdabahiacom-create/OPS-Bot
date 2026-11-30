@echo off
setlocal
cd /d "%~dp0"
title OPS Bot
where node >nul 2>&1 || (echo Instale o Node.js LTS em https://nodejs.org e rode este arquivo de novo. & pause & exit /b 1)

echo [1/3] Atualizando o bot...
if exist ".git" (
  git pull --ff-only
) else (
  powershell -NoProfile -Command "$ErrorActionPreference='Stop'; $t=Join-Path $env:TEMP 'opsbot-up'; Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue; Invoke-WebRequest 'https://codeload.github.com/corretoresdabahiacom-create/OPS-Bot/zip/refs/heads/main' -OutFile \"$t.zip\"; Expand-Archive \"$t.zip\" $t -Force; $src=(Get-ChildItem $t -Directory)[0].FullName; robocopy $src '%CD%' /E /XF .env.local .dev.vars /XD node_modules .git /NFL /NDL /NJH /NJS | Out-Null; exit 0" || echo Aviso: nao foi possivel atualizar; seguindo com a versao atual.
)

echo [2/3] Instalando dependencias...
call npm install --no-audit --no-fund || (echo Falha no npm install. & pause & exit /b 1)

echo [3/3] Iniciando... abra http://localhost:5173
call npm run dev
pause
