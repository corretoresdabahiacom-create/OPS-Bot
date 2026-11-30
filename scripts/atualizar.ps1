# Atualiza o bot: usa o zip mais novo da pasta Downloads (se houver) ou baixa do GitHub.
# Preserva .env.local, .dev.vars e node_modules. O iniciar.bat novo entra como iniciar.bat.new.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$stamp = Join-Path $root '.ultima-atualizacao'
$tmp = Join-Path $env:TEMP 'opsbot-up'
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $tmp | Out-Null

$last = if (Test-Path $stamp) { [datetime]::Parse((Get-Content $stamp -Raw).Trim()) } else { [datetime]::MinValue }
$zip = Get-ChildItem (Join-Path $env:USERPROFILE 'Downloads') -Filter 'OPS-Bot-main*.zip' -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -gt $last } | Sort-Object LastWriteTime -Descending | Select-Object -First 1

if ($zip) {
  Write-Host "Usando $($zip.Name) da pasta Downloads"
  $file = $zip.FullName; $when = $zip.LastWriteTime
} else {
  try {
    $file = Join-Path $tmp 'gh.zip'
    Invoke-WebRequest 'https://codeload.github.com/corretoresdabahiacom-create/OPS-Bot/zip/refs/heads/main' -OutFile $file -UseBasicParsing
    $when = Get-Date
  } catch { Write-Host 'Sem atualizacao nova (nada novo em Downloads e GitHub inacessivel).'; exit 0 }
}
Expand-Archive $file (Join-Path $tmp 'x') -Force
$src = (Get-ChildItem (Join-Path $tmp 'x') -Directory | Select-Object -First 1).FullName
robocopy $src $root /E /XF .env.local .dev.vars iniciar.bat /XD node_modules .git /NFL /NDL /NJH /NJS | Out-Null
$new = Join-Path $src 'iniciar.bat'
if ((Test-Path $new) -and ((Get-FileHash $new).Hash -ne (Get-FileHash (Join-Path $root 'iniciar.bat')).Hash)) { Copy-Item $new (Join-Path $root 'iniciar.bat.new') -Force }
$when.ToString('o') | Set-Content $stamp
Write-Host 'Bot atualizado.'
exit 0
