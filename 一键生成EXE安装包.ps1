# ORBIT 浏览器 · 一键生成干净团队版 EXE 安装包 (Inno Setup 6)
param(
  [string]$ServerUrl = "http://81.71.126.110:8390",
  [string]$TeamName = "ORBIT 运维团队",
  [switch]$Silent
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PkgFile = Join-Path $RootDir "resources\app\package.json"
$Version = "1.0.0"
if (Test-Path $PkgFile) {
  $PkgJson = Get-Content -Path $PkgFile -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($PkgJson.version) { $Version = [string]$PkgJson.version }
}

# 查找 Inno Setup 6 编译器 ISCC.exe
$IsccCandidates = @(
  "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
  "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
  "C:\Program Files\Inno Setup 6\ISCC.exe"
)
$IsccExe = $IsccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $IsccExe) {
  $cmd = Get-Command iscc -ErrorAction SilentlyContinue
  if ($cmd) { $IsccExe = $cmd.Source }
}
if (-not $IsccExe) {
  throw "未检测到 Inno Setup 6 (ISCC.exe)。请先运行：winget install -e --id JRSoftware.InnoSetup"
}

if (-not $Silent) {
  Write-Host "==========================================================" -ForegroundColor Yellow
  Write-Host "  ORBIT 团队版 · 一键生成 EXE 安装包 (v$Version)" -ForegroundColor Yellow
  Write-Host "==========================================================" -ForegroundColor Yellow
  $inputUrl = Read-Host "请输入团队服务器地址 (直接回车默认: $ServerUrl)"
  if (-not [string]::IsNullOrWhiteSpace($inputUrl)) { $ServerUrl = $inputUrl.Trim() }
  $inputTeam = Read-Host "请输入团队名称 (直接回车默认: $TeamName)"
  if (-not [string]::IsNullOrWhiteSpace($inputTeam)) { $TeamName = $inputTeam.Trim() }
}

$OutBase = Join-Path $RootDir "dist-team"
$StageDir = Join-Path $OutBase "_stage"
$IssFile = Join-Path $RootDir "installer\orbit-setup.iss"

# 确保 .iss 带 UTF-8 BOM，防止 Inno Setup 6 中文显示乱码
$issText = [System.IO.File]::ReadAllText($IssFile, [System.Text.Encoding]::UTF8)
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
[System.IO.File]::WriteAllText($IssFile, $issText, $utf8Bom)

# 确保安装界面黑金封面图存在
if (-not (Test-Path (Join-Path $RootDir "installer\wizard-sidebar.bmp"))) {
  & (Join-Path $RootDir "installer\generate-art.ps1")
}

if (Test-Path $StageDir) { Remove-Item -Path $StageDir -Recurse -Force }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

Write-Host "[1/3] 正在整理干净程序文件（自动排除服务端、脚本、测试与备份文件）..." -ForegroundColor Cyan
$excludeDirs = @(
  (Join-Path $RootDir "orbit-server"),
  (Join-Path $RootDir "dist-team"),
  (Join-Path $RootDir "installer"),
  (Join-Path $RootDir "resources\app\tests"),
  (Join-Path $RootDir "resources\app\dist"),
  (Join-Path $RootDir ".git")
)
$excludeFiles = @(
  "打包团队分发版.ps1",
  "一键打包团队分发版.bat",
  "一键生成EXE安装包.ps1",
  "一键生成EXE安装包.bat",
  "*.bak",
  "*.tmp",
  "*.log",
  "vault-data.enc",
  "browser-state.enc"
)
$roboArgs = @($RootDir, $StageDir, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/NP", "/XD") + $excludeDirs + @("/XF") + $excludeFiles
& robocopy @roboArgs | Out-Null
if ($LASTEXITCODE -gt 7) { throw "复制文件失败，robocopy 退出码: $LASTEXITCODE" }

Write-Host "[2/3] 正在注入团队强制授权配置 team-config.json..." -ForegroundColor Cyan
$TeamCfg = [ordered]@{
  serverUrl   = $ServerUrl.TrimEnd('/')
  requireAuth = $true
  teamName    = $TeamName
}
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $StageDir "resources\app\team-config.json"), ($TeamCfg | ConvertTo-Json -Depth 4), $Utf8NoBom)

Write-Host "[3/3] 正在使用 Inno Setup 6 编译单文件 EXE 安装包（约需 25~40 秒）..." -ForegroundColor Cyan
& $IsccExe "/DMyAppVersion=$Version" "/DSourceStageDir=$StageDir" "/DOutputDirPath=$OutBase" $IssFile
if ($LASTEXITCODE -ne 0) { throw "ISCC 编译安装包失败，退出码: $LASTEXITCODE" }

# 清理临时 stage 目录
Remove-Item -Path $StageDir -Recurse -Force

$OutExe = Join-Path $OutBase "ORBIT-团队版-安装包-v$Version.exe"
$SizeMB = [math]::Round((Get-Item $OutExe).Length / 1MB, 2)
Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host "  ORBIT 团队版安装包编译成功！" -ForegroundColor Green
Write-Host "  文件：$OutExe ($SizeMB MB)" -ForegroundColor White
Write-Host "==========================================================" -ForegroundColor Green

if (-not $Silent) {
  Start-Process explorer.exe -ArgumentList "/select,`"$OutExe`""
}
