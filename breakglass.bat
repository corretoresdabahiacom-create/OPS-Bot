@echo off
REM Caminho de administração independente: trava o OPS Bot direto na Cloudflare, sem passar pelo bot nem pelo painel.
REM Uso: breakglass status | breakglass lock | breakglass lock --kill | breakglass unlock
REM O token é pedido aqui, fica só nesta janela e não é gravado em arquivo.
powershell -NoProfile -Command "$s = Read-Host 'Token da Cloudflare (oculto)' -AsSecureString; $env:CLOUDFLARE_API_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)); if (-not $env:CLOUDFLARE_ACCOUNT_ID) { $env:CLOUDFLARE_ACCOUNT_ID = Read-Host 'Account ID da Cloudflare' }; node scripts/breakglass.mjs %*"
