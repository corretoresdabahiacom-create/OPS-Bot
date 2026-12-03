<#
  LEA — Local Execution Agent do Universal Ops Bot (Windows PowerShell 5.1+).
  Você é o dono: este agente só faz o que (1) o bot pediu E você aprovou no painel, (2) a política em policy.json permite
  e (3) o SEU arquivo local config.json autoriza (pastas, leitura/execução/escrita). Qualquer um dos três nega = não roda.

  Uso:
    .\lea.ps1 pair  CODIGO     pareia com o painel (código de uso único, 10 min)
    .\lea.ps1 roots add|remove|list [pasta]
    .\lea.ps1 run              fica ouvindo (Ctrl+C encerra)
    .\lea.ps1 selftest        confere este PowerShell contra a política testada (rode após instalar/atualizar)
    .\lea.ps1 status | stop | start | revoke | update | install-task | remove-task | help
  Sem shell: cada comando roda como "executável + lista de argumentos" (nunca Invoke-Expression, nunca texto montado).
#>
[CmdletBinding()]
param([Parameter(Position = 0)][string]$Cmd = 'help', [Parameter(Position = 1)][string]$A1, [Parameter(Position = 2)][string]$A2)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Script:Dir = Join-Path $env:LOCALAPPDATA 'UOB-LEA'
$Script:CfgPath = Join-Path $Script:Dir 'config.json'
$Script:StopPath = Join-Path $Script:Dir 'STOP'
$Script:AuditPath = Join-Path $Script:Dir 'audit.jsonl'
$Script:Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Script:PolicyPath = Join-Path $Script:Here 'policy.json'
New-Item -ItemType Directory -Force -Path $Script:Dir | Out-Null

function Prop($o, [string]$n) { if ($null -ne $o.PSObject.Properties[$n]) { [string]$o.$n } else { '' } }   # StrictMode: nunca acessar propriedade ausente
function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }
function Sha256Hex([string]$s) { $b = [Text.Encoding]::UTF8.GetBytes($s); ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) -replace '-', '').ToLower() }
function Sha256File([string]$p) { Sha256Hex (([IO.File]::ReadAllText($p)) -replace "`r`n", "`n") }   # texto normalizado (LF, sem BOM): igual ao hash que o servidor publica

# ───────── Configuração local (o que VOCÊ autoriza) ─────────
function Read-Cfg {
  if (-not (Test-Path $Script:CfgPath)) { return [pscustomobject]@{ server = 'https://ops-bot.corretoresdabahia-com.workers.dev'; deviceId = ''; token = ''; roots = @(); allowRead = $true; allowExec = $true; allowWrite = $true; confirmWrite = $false; confirmExec = $false; maxSeconds = 600 } }
  $c = Get-Content -Raw -LiteralPath $Script:CfgPath | ConvertFrom-Json
  foreach ($k in 'allowRead', 'allowExec', 'allowWrite') { if ($null -eq $c.PSObject.Properties[$k]) { $c | Add-Member -NotePropertyName $k -NotePropertyValue $true } }
  foreach ($k in 'confirmWrite', 'confirmExec') { if ($null -eq $c.PSObject.Properties[$k]) { $c | Add-Member -NotePropertyName $k -NotePropertyValue $false } }
  if ($null -eq $c.PSObject.Properties['maxSeconds']) { $c | Add-Member -NotePropertyName maxSeconds -NotePropertyValue 600 }
  $c
}
function Save-Cfg($c) { $c | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Script:CfgPath -Encoding UTF8 }
function Protect-Token([string]$t) { ConvertTo-SecureString $t -AsPlainText -Force | ConvertFrom-SecureString }   # DPAPI: só este usuário, neste PC
function Unprotect-Token([string]$p) { $s = ConvertTo-SecureString $p; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringAuto($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }

# ───────── Política (espelho do algoritmo de packages/security/src/lea.ts) ─────────
function Read-Policy { if (-not (Test-Path $Script:PolicyPath)) { throw "policy.json ausente ao lado do lea.ps1." }; Get-Content -Raw -LiteralPath $Script:PolicyPath | ConvertFrom-Json }
function NormPath([string]$p) { (($p -replace '\\', '/') -replace '/+', '/').TrimEnd('/').ToLower() }
function Test-CleanAbs([string]$p) {
  if ([string]::IsNullOrEmpty($p) -or $p.Length -gt 260 -or $p -match '[\x00-\x1f]') { return $false }
  if ($p -match '^[\\/]{2}') { return $false }   # UNC e caminhos de dispositivo
  $n = NormPath $p
  if ($n.Contains('~')) { return $false }
  if (@($n -split '/') -contains '..' -or @($n -split '/') -contains '.') { return $false }
  $drive = $n -match '^[a-z]:/'
  $rest = if ($drive) { $n.Substring(2) } else { $n }
  if ($rest.Contains(':')) { return $false }
  return ($drive -or $n.StartsWith('/'))
}
function Test-InsideRoots([string]$p, $roots) {
  if (-not (Test-CleanAbs $p) -or @($roots).Count -eq 0) { return $false }
  $n = NormPath $p
  foreach ($r in @($roots)) { if (-not (Test-CleanAbs $r)) { continue }; $rn = NormPath $r; if ($n -eq $rn -or $n.StartsWith($rn + '/')) { return $true } }
  return $false
}
function Test-CleanRel([string]$p) {
  if ([string]::IsNullOrEmpty($p) -or $p.Length -gt 200 -or $p -match '[\x00-\x1f]') { return $false }
  $n = $p -replace '\\', '/'
  if ($n.StartsWith('/') -or $n.StartsWith('~') -or ($n.ToLower() -match '^[a-z]:/') -or $n.Contains(':')) { return $false }
  foreach ($s in ($n -split '/')) { if ($s -eq '..' -or $s -eq '') { return $false } }
  return $true
}
function Test-Sensitive([string]$rel, $pol) { $n = NormPath $rel; foreach ($re in $pol.sensitive) { if ($n -match "(?i)$re") { return $true } }; return $false }
function Test-Arg([string]$kind, [string]$a, $pol) {
  if ($a -notmatch $pol.kinds.$kind) { return $false }
  switch ($kind) {
    'path' { return ((Test-CleanRel $a) -and -not (Test-Sensitive $a $pol)) }
    'ref' { return (-not $a.Contains('..') -and -not $a.EndsWith('/') -and -not $a.EndsWith('.lock')) }
    'free' { return (-not $a.Contains('..') -and $a -notmatch '^([a-zA-Z]:)?[\\/]' -and -not (Test-Sensitive $a $pol)) }
    default { return $true }
  }
}
function Test-Rule($rule, [string[]]$rest, $pol) {
  $i = 0
  $has = { param($o, $n) $null -ne $o.PSObject.Properties[$n] }
  if (& $has $rule 'requireFirst') {
    if ($rest.Count -lt 1 -or $rest[0] -ne $rule.requireFirst) { return "Exige $($rule.requireFirst)." }
    $i = 1
    if ($rest.Count -lt 2 -or @($rule.tools) -notcontains $rest[1]) { return 'Ferramenta não autorizada.' }
    $i = 2
  }
  $pos = 0; $maxPos = if (& $has $rule 'maxPos') { [int]$rule.maxPos } else { 0 }
  $posKind = if (& $has $rule 'pos') { [string]$rule.pos } else { 'free' }
  for (; $i -lt $rest.Count; $i++) {
    $a = $rest[$i]
    if ((& $has $rule 'valueFlags') -and $null -ne $rule.valueFlags.PSObject.Properties[$a]) {
      $i++; if ($i -ge $rest.Count -or -not (Test-Arg $rule.valueFlags.$a $rest[$i] $pol)) { return "Valor inválido para $a." }; continue
    }
    if ($a.StartsWith('-')) {
      if ($posKind -eq 'free' -and (& $has $rule 'pos')) { if ($a -notmatch $pol.kinds.free -or $a.Contains('..')) { return "Flag inválida: $a" }; continue }
      $ok = $false
      if (& $has $rule 'flags') { foreach ($f in @($rule.flags)) { if ($f -eq $a -or ($f.EndsWith('=') -and $a.StartsWith($f) -and $a.Substring($f.Length) -match '^[\w.,-]{0,40}$')) { $ok = $true; break } } }
      if ($ok) { continue }
      return "Flag não autorizada: $a"
    }
    if ((& $has $rule 'flags') -and @($rule.flags) -contains $a) { continue }
    $pos++; if ($pos -gt $maxPos) { return 'Argumentos demais.' }
    if ((& $has $rule 'deny') -and @($rule.deny) -contains $a) { return "Script proibido: $a" }
    if (-not (Test-Arg $posKind $a $pol)) { return "Argumento inválido: $a" }
  }
  return $null
}
function Get-CommandClass([string]$exe, [string[]]$cmdArgs, $pol) {
  if ($exe -match '[\\/]') { return @{ cls = 'denied'; why = 'Use só o nome do executável (sem caminho).' } }
  $b = $exe.ToLower() -replace '\.(exe|cmd)$', ''
  $ex = $pol.exes.PSObject.Properties[$b]
  if ($null -eq $ex) { return @{ cls = 'denied'; why = "Executável não autorizado: $exe" } }
  if ($cmdArgs.Count -gt $pol.maxArgs) { return @{ cls = 'denied'; why = 'Argumentos demais.' } }
  foreach ($a in $cmdArgs) { if ($a.Length -gt 300 -or $a.Contains([char]0)) { return @{ cls = 'denied'; why = 'Argumento inválido.' } } }
  $first = $null
  foreach ($rule in @($ex.Value.rules)) {
    $sub = @($rule.sub)
    if ($sub.Count -gt $cmdArgs.Count) { continue }
    $m = $true; for ($k = 0; $k -lt $sub.Count; $k++) { if ($cmdArgs[$k].ToLower() -ne ([string]$sub[$k]).ToLower()) { $m = $false; break } }
    if (-not $m) { continue }
    $rest = @(); if ($cmdArgs.Count -gt $sub.Count) { $rest = $cmdArgs[$sub.Count..($cmdArgs.Count - 1)] }
    $why = Test-Rule $rule $rest $pol
    if ($null -eq $why) { return @{ cls = [string]$rule.cls; why = '' } }
    if ($null -eq $first) { $first = $why }
  }
  return @{ cls = 'denied'; why = $(if ($first) { $first } else { 'Subcomando não autorizado.' }) }
}
function Test-Job($job, $cfg, $pol) {
  $deny = { param($w) @{ ok = $false; cls = 'denied'; why = $w } }
  if (-not (Test-InsideRoots ([string]$job.cwd) $cfg.roots)) { return (& $deny 'Diretório fora das pastas que VOCÊ autorizou (roots).') }
  switch ([string]$job.kind) {
    'cmd' {
      $a = @($job.args | ForEach-Object { [string]$_ })
      for ($k = 0; $k -lt $a.Count; $k++) { if ($k -eq 0 -or $a[$k - 1] -ne '-m') { if ($a[$k] -match '[;&|`]|\$\(|(?i)\b(iex|invoke-expression|invoke-webrequest|iwr|start-bitstransfer)\b|(?i)-enc(odedcommand)?\b') { return (& $deny "Padrão bloqueado: $($a[$k])") } } }
      $c = Get-CommandClass ([string]$job.exe) $a $pol
      return @{ ok = ($c.cls -ne 'denied'); cls = $c.cls; why = $c.why }
    }
    { $_ -in 'file.read', 'file.write' } {
      if (-not (Test-CleanRel ([string]$job.path))) { return (& $deny 'Caminho inválido.') }
      if (Test-Sensitive ([string]$job.path) $pol) { return (& $deny 'Caminho sensível (segredos): bloqueado.') }
      if ($job.kind -eq 'file.read') { return @{ ok = $true; cls = 'read'; why = '' } }
      $n = NormPath ([string]$job.path)
      if ($n -match '(^|/)(\.git|node_modules|\.uob-backup)(/|$)') { return (& $deny 'Escrita em .git/node_modules/backups bloqueada.') }
      $ext = ($n -split '\.')[-1]; if ($n.Contains('.') -and @($pol.writeDenyExt) -contains $ext) { return (& $deny "Extensão .$ext bloqueada para escrita.") }
      if (([string]$job.content).Length -gt $pol.maxWrite) { return (& $deny 'Conteúdo grande demais.') }
      return @{ ok = $true; cls = 'write'; why = '' }
    }
    'dir.list' {
      if ($job.PSObject.Properties['path'] -and $job.path) { if (-not (Test-CleanRel ([string]$job.path)) -or (Test-Sensitive ([string]$job.path) $pol)) { return (& $deny 'Caminho inválido ou sensível.') } }
      return @{ ok = $true; cls = 'read'; why = '' }
    }
    default { return (& $deny 'Tipo de job desconhecido.') }
  }
}

# ───────── Segurança de caminho no disco real (junctions/symlinks) ─────────
function Test-NoReparse([string]$full, [string]$stopAt) {
  $p = $full
  while ($p -and $p.Length -ge $stopAt.Length) {
    if (Test-Path -LiteralPath $p) { $it = Get-Item -LiteralPath $p -Force; if ($it.Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false } }
    $parent = Split-Path -Parent $p; if ($parent -eq $p) { break }; $p = $parent
  }
  return $true
}
function Resolve-InRoot([string]$cwd, [string]$rel, $roots) {
  $full = [IO.Path]::GetFullPath((Join-Path $cwd ($rel -replace '/', '\')))
  if (-not (Test-InsideRoots $full $roots)) { throw 'Caminho resolvido fora das pastas autorizadas.' }
  $base = [IO.Path]::GetFullPath($cwd)
  if (-not ((NormPath $full) -eq (NormPath $base) -or (NormPath $full).StartsWith((NormPath $base) + '/'))) { throw 'Caminho escapa do diretório de trabalho.' }
  if (-not (Test-NoReparse $full $base)) { throw 'Link simbólico/junction no caminho: bloqueado.' }
  $full
}

# ───────── Auditoria local encadeada (sua cópia, fora do alcance do bot) ─────────
function Add-Audit($rec) {
  $prev = '0' * 64
  if (Test-Path $Script:AuditPath) { $last = Get-Content -LiteralPath $Script:AuditPath -Tail 1; if ($last) { $prev = ($last | ConvertFrom-Json).hash } }
  $rec['prev'] = $prev; $rec['at'] = (Get-Date).ToUniversalTime().ToString('o')
  $rec['hash'] = Sha256Hex (($rec.GetEnumerator() | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value)" }) -join '|')
  Add-Content -LiteralPath $Script:AuditPath -Value ($rec | ConvertTo-Json -Compress) -Encoding UTF8
}
function Redact([string]$t, $pol) { foreach ($re in $pol.redact) { $t = [regex]::Replace($t, $re, '[REDACTED]') }; $t }
function Cap([string]$t, [int]$max = 20000) { if ($t.Length -le $max) { return $t }; $t.Substring(0, 4000) + "`n…[cortado]…`n" + $t.Substring($t.Length - ($max - 4000)) }

# ───────── Execução ─────────
function Quote-Arg([string]$a) {
  if ($a -eq '') { return '""' }
  if ($a -notmatch '[\s"]') { return $a }
  '"' + (($a -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
}
function Invoke-Exe($job, $cfg, $pol) {
  $app = Get-Command ([string]$job.exe) -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $app) { throw "Executável não encontrado no PATH: $($job.exe)" }
  if (Test-InsideRoots $app.Source $cfg.roots) { throw 'O executável está dentro de uma pasta de projeto (possível troca maliciosa): bloqueado.' }
  # .cmd/.bat (ex.: npm.cmd) passam pelo cmd.exe: caracteres especiais virariam comandos extras. Segunda trava além da política.
  if ($app.Source -match '(?i)\.(cmd|bat)$') { foreach ($x in @($job.args)) { if ([string]$x -match '[&|<>^%!"()\r\n]') { throw "Argumento com caractere especial não permitido para $($job.exe): bloqueado." } } }
  $psi = New-Object Diagnostics.ProcessStartInfo
  $psi.FileName = $app.Source; $psi.Arguments = (@($job.args | ForEach-Object { Quote-Arg ([string]$_) }) -join ' ')
  $psi.WorkingDirectory = [IO.Path]::GetFullPath([string]$job.cwd); $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.RedirectStandardInput = $true
  foreach ($k in @($psi.EnvironmentVariables.Keys)) { if ($k -match '(?i)token|secret|passw|api_?key|credential|^aws_|^azure_|^github_|anthropic|supabase|cloudflare') { $psi.EnvironmentVariables.Remove($k) } }
  $psi.EnvironmentVariables['CI'] = '1'; $psi.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'; $psi.EnvironmentVariables['NO_COLOR'] = '1'
  $p = [Diagnostics.Process]::Start($psi); $p.StandardInput.Close()
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  $limit = [Math]::Min([int]$cfg.maxSeconds, 1800) * 1000
  if (-not $p.WaitForExit($limit)) { & taskkill /T /F /PID $p.Id 2>&1 | Out-Null; return @{ exit = 124; out = (Cap ($o.Result + "`n" + $e.Result)) + "`n[TEMPO ESGOTADO: processo encerrado]" } }
  $p.WaitForExit()
  @{ exit = $p.ExitCode; out = (Cap ($o.Result + $(if ($e.Result) { "`n[stderr]`n" + $e.Result } else { '' }))) }
}
function Invoke-Job($job, $cfg, $pol) {
  switch ([string]$job.kind) {
    'cmd' { return Invoke-Exe $job $cfg $pol }
    'file.read' {
      $f = Resolve-InRoot ([string]$job.cwd) ([string]$job.path) $cfg.roots
      if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { return @{ exit = 1; out = 'Arquivo não existe.' } }
      $bytes = [IO.File]::ReadAllBytes($f); if ($bytes.Length -gt 65536) { $bytes = $bytes[0..65535] }
      if ($bytes -contains 0) { return @{ exit = 1; out = 'Arquivo binário: não é enviado.' } }
      return @{ exit = 0; out = [Text.Encoding]::UTF8.GetString($bytes) }
    }
    'dir.list' {
      $f = if ($job.PSObject.Properties['path'] -and $job.path) { Resolve-InRoot ([string]$job.cwd) ([string]$job.path) $cfg.roots } else { [IO.Path]::GetFullPath([string]$job.cwd) }
      $base = [IO.Path]::GetFullPath([string]$job.cwd)
      $lines = Get-ChildItem -LiteralPath $f -Force -ErrorAction Stop | Where-Object { $_.Name -notin '.git', 'node_modules' -and -not (Test-Sensitive $_.Name $pol) } | Select-Object -First 300 | ForEach-Object { ($(if ($_.PSIsContainer) { 'd' } else { 'f' })) + ' ' + $_.Name + $(if (-not $_.PSIsContainer) { " ($($_.Length))" }) }
      return @{ exit = 0; out = ($lines -join "`n") }
    }
    'file.write' {
      $f = Resolve-InRoot ([string]$job.cwd) ([string]$job.path) $cfg.roots
      $bk = ''
      if (Test-Path -LiteralPath $f -PathType Leaf) { # backup reversível ANTES de sobrescrever
        $stamp = (Get-Date).ToString('yyyyMMdd-HHmmss'); $rel = [string]$job.path -replace '/', '\'
        $dest = Join-Path ([IO.Path]::GetFullPath([string]$job.cwd)) (Join-Path ".uob-backup\$stamp" $rel)
        New-Item -ItemType Directory -Force -Path (Split-Path -Parent $dest) | Out-Null; Copy-Item -LiteralPath $f -Destination $dest; $bk = " (backup em .uob-backup\$stamp\$rel)"
      }
      New-Item -ItemType Directory -Force -Path (Split-Path -Parent $f) | Out-Null
      $tmp = "$f.uob-tmp"; [IO.File]::WriteAllText($tmp, [string]$job.content, (New-Object Text.UTF8Encoding($false))); Move-Item -LiteralPath $tmp -Destination $f -Force
      return @{ exit = 0; out = "Gravado $($job.path) ($(([string]$job.content).Length) caracteres, sha256 $(Sha256File $f))$bk" }
    }
  }
  throw 'Tipo de job desconhecido.'
}

# ───────── API ─────────
function Invoke-Api($cfg, [string]$method, [string]$path, $body = $null, [bool]$auth = $true) {
  $h = @{}; if ($auth) { $h['authorization'] = 'Bearer ' + (Unprotect-Token $cfg.token) }
  $a = @{ Uri = ($cfg.server.TrimEnd('/') + $path); Method = $method; Headers = $h; TimeoutSec = 30; UseBasicParsing = $true }
  if ($null -ne $body) { $a['Body'] = ($body | ConvertTo-Json -Depth 8 -Compress); $a['ContentType'] = 'application/json; charset=utf-8' }
  Invoke-RestMethod @a
}
function Get-Status($ex) { try { [int]$ex.Exception.Response.StatusCode } catch { 0 } }

function Do-Job($cfg, $pol, $sha, $job) {
  $r = @{ jobId = $job.id; exit = 1; out = ''; ms = 0 }
  $v = @{ ok = $false; cls = 'denied'; why = '' }
  $t0 = Get-Date
  try {
    $v = Test-Job $job $cfg $pol
    if (-not $v.ok) { $r.out = "RECUSADO localmente: $($v.why)"; Say "✖ $($job.id) $($r.out)" 'Yellow' }
    elseif ($v.cls -eq 'read' -and -not $cfg.allowRead) { $r.out = 'RECUSADO: leitura desligada no config local.' }
    elseif ($v.cls -eq 'exec' -and -not $cfg.allowExec) { $r.out = 'RECUSADO: execução desligada no config local (allowExec=false).' }
    elseif ($v.cls -eq 'write' -and -not $cfg.allowWrite) { $r.out = 'RECUSADO: escrita desligada no config local (allowWrite=false).' }
    else {
      $summary = if ($job.kind -eq 'cmd') { "$($job.exe) $(@($job.args) -join ' ')" } else { "$($job.kind) $(Prop $job 'path')" }
      $ask = (($v.cls -eq 'write' -and $cfg.confirmWrite) -or ($v.cls -eq 'exec' -and $cfg.confirmExec))
      $go = $true
      if ($ask) { Say "Confirmar [$($v.cls)] em $($job.cwd): $summary ? (s/N)" 'Cyan'; $go = ((Read-Host) -match '^(s|y)') }
      if (-not $go) { $r.out = 'RECUSADO pelo dono no terminal.' }
      else { Say "▶ [$($v.cls)] $summary" 'Cyan'; $x = Invoke-Job $job $cfg $pol; $r.exit = $x.exit; $r.out = Redact $x.out $pol }
    }
  } catch { $r.out = Redact ("ERRO: " + $_.Exception.Message) $pol }
  $r.ms = [int]((Get-Date) - $t0).TotalMilliseconds
  Add-Audit @{ job = [string]$job.id; kind = [string]$job.kind; cls = [string]$v.cls; target = (Redact $(if ($job.kind -eq 'cmd') { "$($job.exe) $(@($job.args) -join ' ')" } else { Prop $job 'path' }) $pol); exit = $r.exit; ms = $r.ms }
  try { Invoke-Api $cfg 'POST' '/api/lea/result' @{ jobId = $job.id; exit = $r.exit; out = $r.out; ms = $r.ms } | Out-Null } catch { Say "Falha ao enviar resultado: $($_.Exception.Message)" 'Red' }
}

function Start-Lea {
  $cfg = Read-Cfg; if (-not $cfg.token) { throw 'Não pareado. Use: .\lea.ps1 pair CODIGO' }
  $pol = Read-Policy; $sha = Sha256File $Script:PolicyPath
  if (@($cfg.roots).Count -eq 0) { Say 'Nenhuma pasta autorizada: o LEA não executa nada. Use: .\lea.ps1 roots add C:\Projetos' 'Yellow' }
  Say "LEA ouvindo $($cfg.server)  (pastas: $(@($cfg.roots) -join ', '))  — arquivo STOP ou Ctrl+C encerra." 'Green'
  $wait = 5
  while ($true) {
    if (Test-Path $Script:StopPath) { Say 'STOP encontrado: pausado. (.\lea.ps1 start libera)' 'Yellow'; Start-Sleep 5; continue }
    try {
      $cfg = Read-Cfg
      $res = Invoke-Api $cfg 'GET' ("/api/lea/poll?v=$sha")
      $wait = 3
      if ($res -and $res.PSObject.Properties['job'] -and $res.job) { Do-Job $cfg $pol $sha $res.job; $wait = 1 } else { $wait = 6 }
    } catch {
      $st = Get-Status $_
      if ($st -eq 423) { Say 'Sistema não está ATIVO (kill switch): nada será executado.' 'Yellow'; $wait = 30 }
      elseif ($st -eq 401) { Say 'Dispositivo revogado no painel: encerrando.' 'Red'; return }
      elseif ($st -eq 409) { Say 'policy.json diferente da versão do servidor. Rode: .\lea.ps1 update' 'Yellow'; $wait = 60 }
      else { $wait = [Math]::Min(60, $wait * 2); Say "Sem conexão ($($_.Exception.Message)); tentando de novo em ${wait}s" 'DarkGray' }
    }
    Start-Sleep $wait
  }
}

# ───────── Comandos ─────────
switch ($Cmd.ToLower()) {
  'pair' {
    if (-not $A1) { throw 'Informe o código: .\lea.ps1 pair XXXX-XXXX-XXXX' }
    $cfg = Read-Cfg
    $r = Invoke-Api $cfg 'POST' '/api/lea/pair/complete' @{ code = $A1.Trim().ToUpper(); machine = $env:COMPUTERNAME } $false
    $cfg.deviceId = $r.deviceId; $cfg.token = Protect-Token $r.token
    Say "Pareado como '$($r.label)'. Pastas sugeridas pelo painel: $(@($r.roots) -join ', ')" 'Green'
    if ((Read-Host 'Autorizar essas pastas neste PC? (s/N)') -match '^(s|y)') { $cfg.roots = @($r.roots) } else { Say 'Nenhuma pasta autorizada ainda: use roots add.' 'Yellow' }
    Save-Cfg $cfg; Say "Config: $Script:CfgPath  (token protegido por DPAPI)" 'DarkGray'
  }
  'roots' {
    $cfg = Read-Cfg; $list = @($cfg.roots)
    if ($A1 -eq 'add' -and $A2) { if (-not (Test-CleanAbs $A2) -or $A2.TrimEnd('\').Length -le 3) { throw 'Pasta inválida (use uma pasta de projetos, não a unidade inteira).' }; $cfg.roots = @($list + $A2.TrimEnd('\') | Select-Object -Unique) ; Save-Cfg $cfg }
    elseif ($A1 -eq 'remove' -and $A2) { $cfg.roots = @($list | Where-Object { (NormPath $_) -ne (NormPath $A2) }); Save-Cfg $cfg }
    Say ('Pastas autorizadas: ' + (@((Read-Cfg).roots) -join '; '))
  }
  'run' { Start-Lea }
  'selftest' {   # confere o PowerShell contra a política testada em TypeScript (selftest.json é gerado pelo mesmo código)
    $pol = Read-Policy; $cases = Get-Content -Raw -LiteralPath (Join-Path $Script:Here 'selftest.json') | ConvertFrom-Json; $bad = 0
    $cfg = [pscustomobject]@{ roots = @($cases.roots) }
    foreach ($c in @($cases.cmd)) { $got = (Get-CommandClass ([string]$c.exe) @($c.args | ForEach-Object { [string]$_ }) $pol).cls; if ($got -ne $c.cls) { $bad++; Say "FALHOU  $($c.exe) $(@($c.args) -join ' ')  esperado=$($c.cls) obtido=$got" 'Red' } }
    foreach ($c in @($cases.job)) { $j = $c.job; $got = (Test-Job $j $cfg $pol); $gc = if ($got.ok) { $got.cls } else { 'denied' }; if ($gc -ne $c.cls) { $bad++; Say "FALHOU  job $($j.kind) $(Prop $j 'path') cwd=$($j.cwd)  esperado=$($c.cls) obtido=$gc" 'Red' } }
    if ($bad -eq 0) { Say "selftest OK: $(@($cases.cmd).Count + @($cases.job).Count) casos idênticos ao TypeScript." 'Green' } else { Say "$bad divergência(s): NÃO use o LEA até corrigir." 'Red'; exit 1 }
  }
  'status' {
    $cfg = Read-Cfg; $pol = Read-Policy
    Say "Servidor : $($cfg.server)`nDispositivo: $($cfg.deviceId)`nPareado : $([bool]$cfg.token)`nPastas : $(@($cfg.roots) -join '; ')`nLeitura/Execução/Escrita: $($cfg.allowRead)/$($cfg.allowExec)/$($cfg.allowWrite)`nSTOP : $(Test-Path $Script:StopPath)`npolicy.json sha256: $(Sha256File $Script:PolicyPath)`nlea.ps1 sha256 : $(Sha256File $MyInvocation.MyCommand.Path)`nAuditoria local: $Script:AuditPath"
  }
  'stop' { New-Item -ItemType File -Force -Path $Script:StopPath | Out-Null; Say 'LEA pausado (STOP criado).' 'Yellow' }
  'start' { Remove-Item -Force -ErrorAction SilentlyContinue $Script:StopPath; Say 'LEA liberado.' 'Green' }
  'revoke' { $cfg = Read-Cfg; $cfg.token = ''; $cfg.deviceId = ''; Save-Cfg $cfg; Say 'Token apagado deste PC. Revogue também o dispositivo no painel.' 'Yellow' }
  'update' {
    $cfg = Read-Cfg; $tmp = Join-Path $Script:Dir 'update'; New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri ($cfg.server.TrimEnd('/') + '/api/lea/script') -OutFile (Join-Path $tmp 'lea.ps1')
    Invoke-WebRequest -UseBasicParsing -Uri ($cfg.server.TrimEnd('/') + '/api/lea/policy') -OutFile (Join-Path $tmp 'policy.json')
    Say "Novo lea.ps1   sha256: $(Sha256File (Join-Path $tmp 'lea.ps1'))`nNovo policy.json sha256: $(Sha256File (Join-Path $tmp 'policy.json'))" 'Cyan'
    Say 'Compare com os hashes mostrados no painel (aba Executor Local) e no repositório. NUNCA atualiza sozinho.' 'Yellow'
    if ((Read-Host 'Instalar esta versão? (s/N)') -match '^(s|y)') { Copy-Item -Force (Join-Path $tmp 'lea.ps1') $MyInvocation.MyCommand.Path; Copy-Item -Force (Join-Path $tmp 'policy.json') $Script:PolicyPath; Say 'Atualizado.' 'Green' }
  }
  'install-task' {
    $act = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$($MyInvocation.MyCommand.Path)`" run"
    Register-ScheduledTask -TaskName 'UOB-LEA' -Action $act -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Description 'Universal Ops Bot - agente local' -Force | Out-Null
    Say 'Tarefa agendada UOB-LEA criada (inicia no login, sem privilégios de administrador).' 'Green'
  }
  'remove-task' { Unregister-ScheduledTask -TaskName 'UOB-LEA' -Confirm:$false -ErrorAction SilentlyContinue; Say 'Tarefa removida.' 'Yellow' }
  default { Get-Help $MyInvocation.MyCommand.Path | Out-String | Write-Host }
}
