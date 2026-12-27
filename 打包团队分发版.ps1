# ORBIT 浏览器 · 一键生成干净团队分发包 (Windows PowerShell 5.1)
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

if (-not $Silent) {
  Write-Host "==========================================================" -ForegroundColor Yellow
  Write-Host "  ORBIT 团队版 · 一键生成干净分发包 (v$Version)" -ForegroundColor Yellow
  Write-Host "==========================================================" -ForegroundColor Yellow
  $inputUrl = Read-Host "请输入团队服务器地址 (直接回车默认: $ServerUrl)"
  if (-not [string]::IsNullOrWhiteSpace($inputUrl)) { $ServerUrl = $inputUrl.Trim() }
  $inputTeam = Read-Host "请输入团队名称 (直接回车默认: $TeamName)"
  if (-not [string]::IsNullOrWhiteSpace($inputTeam)) { $TeamName = $inputTeam.Trim() }
}

$OutBase = Join-Path $RootDir "dist-team"
$StageFolderName = "ORBIT浏览器-团队版-v$Version"
$StageDir = Join-Path $OutBase $StageFolderName
$ZipPath = Join-Path $OutBase "$StageFolderName.zip"

if (Test-Path $StageDir) { Remove-Item -Path $StageDir -Recurse -Force }
if (Test-Path $ZipPath) { Remove-Item -Path $ZipPath -Force }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

Write-Host "[1/4] 正在复制干净主体文件（自动排除 orbit-server、测试与备份文件）..." -ForegroundColor Cyan

# 使用 robocopy 高速排除敏感和无关目录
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
# robocopy 返回码 0~7 均表示成功
if ($LASTEXITCODE -gt 7) {
  throw "复制文件失败，robocopy 退出码: $LASTEXITCODE"
}

Write-Host "[2/4] 正在写入团队强制授权配置 team-config.json..." -ForegroundColor Cyan
$TeamCfg = [ordered]@{
  serverUrl   = $ServerUrl.TrimEnd('/')
  requireAuth = $true
  teamName    = $TeamName
}
$TeamCfgPath = Join-Path $StageDir "resources\app\team-config.json"
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($TeamCfgPath, ($TeamCfg | ConvertTo-Json -Depth 4), $Utf8NoBom)

Write-Host "[3/4] 正在执行安全自检..." -ForegroundColor Cyan
if (Test-Path (Join-Path $StageDir "orbit-server")) {
  throw "安全自检失败：分发包中不应包含 orbit-server！"
}
if (-not (Test-Path (Join-Path $StageDir "ORBIT.exe"))) {
  Write-Warning "未检测到 ORBIT.exe，请确认主程序可执行文件是否存在。"
}

Write-Host "[4/4] 正在压缩生成分发 ZIP（约需 10~20 秒）..." -ForegroundColor Cyan
Compress-Archive -Path $StageDir -DestinationPath $ZipPath -CompressionLevel Optimal -Force
Remove-Item -Path $StageDir -Recurse -Force

$SizeMB = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Write-Host ""
Write-Host "打包完成！输出文件：" -ForegroundColor Green
Write-Host "  $ZipPath ($SizeMB MB)" -ForegroundColor White
Write-Host "提示：请直接将该 ZIP 发到 8 人工作群，同事解压后双击 ORBIT.exe 申请授权即可。" -ForegroundColor Gray

if (-not $Silent) {
  Start-Process explorer.exe -ArgumentList "/select,`"$ZipPath`""
}
