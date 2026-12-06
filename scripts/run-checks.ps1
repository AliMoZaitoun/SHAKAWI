# Run from the project folder: powershell -ExecutionPolicy Bypass -File scripts\run-checks.ps1
# Detects Python and Node/pnpm, runs what it can, and says clearly what is missing.
$ErrorActionPreference = "Continue"
$env:SESSION_SECRET = "local-test-secret-0123456789-abcdefghijklmnop"
$env:PYTHONPATH = "."
# Never wait for interactive prompts (corepack download, pnpm confirmations).
$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
$env:CI = "true"
New-Item -ItemType Directory -Force generated-artifacts | Out-Null
$log = Join-Path (Get-Location).Path "generated-artifacts\check-results.log"
"Check run: $(Get-Date)" | Out-File $log -Encoding utf8

function Log($text) { $text | Tee-Object $log -Append }
function Find-Cmd($names) { foreach ($n in $names) { $c = Get-Command $n -ErrorAction SilentlyContinue; if ($c) { return $c.Source } } return $null }

# ---- Python ----
$py = Find-Cmd @("python", "py", "python3")
if (-not $py) {
  $guess = Get-ChildItem "$env:LOCALAPPDATA\Programs\Python" -Filter python.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($guess) { $py = $guess.FullName }
}
Log "== pytest =="
if ($py) {
  Log "python: $py"
  & $py -m pip install -q -r requirements.txt -r requirements-dev.txt 2>&1 | Tee-Object $log -Append
  & $py -m pytest tests -q --ignore=tests/browser_flow.py --ignore=tests/browser_react.py --ignore=tests/browser_recovery.py 2>&1 | Tee-Object $log -Append
} else {
  Log "SKIPPED: Python not found. Install Python 3.11+ from python.org (tick 'Add to PATH') and rerun."
}

# ---- Node / pnpm ----
$node = Find-Cmd @("node")
Log "== node =="
if (-not $node) {
  Log "SKIPPED: Node.js not found. Install Node 20+ LTS from nodejs.org (or: winget install OpenJS.NodeJS.LTS), reopen PowerShell, rerun."
} else {
  Log "node: $node"
  $pnpm = Find-Cmd @("pnpm")
  $runner = $null
  if ($pnpm) { $runner = { param($a) & pnpm @a } }
  elseif (Find-Cmd @("corepack")) { corepack enable 2>&1 | Out-Null; $runner = { param($a) & corepack pnpm @a } }
  else { $runner = { param($a) & npx --yes pnpm @a } }
  Log "== install =="
  & $runner @("install", "--reporter=append-only") 2>&1 | Tee-Object $log -Append
  Log "== typecheck =="
  & $runner @("--filter", "./frontend", "typecheck") 2>&1 | Tee-Object $log -Append
  if ($LASTEXITCODE -ne 0) { Push-Location frontend; & $runner @("typecheck") 2>&1 | Tee-Object $log -Append; Pop-Location }
  Log "== build =="
  Push-Location frontend; & $runner @("build") 2>&1 | Tee-Object $log -Append; Pop-Location
}
Log "Done. Send me the file: $log"
