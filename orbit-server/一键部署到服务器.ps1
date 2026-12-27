# ORBIT 团队服务端 · 一键部署到腾讯云 OpenCloudOS / 宝塔服务器
param(
  [string]$ServerIp = "81.71.126.110",
  [string]$User = "root",
  [int]$Port = 22
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$LocalServerJs = Join-Path $ScriptDir "server.js"

if (-not (Test-Path $LocalServerJs)) {
  throw "未找到 $LocalServerJs"
}

Write-Host "============================================================" -ForegroundColor Yellow
Write-Host "  ORBIT 团队服务端 · 一键部署到腾讯云 ($User@$ServerIp)" -ForegroundColor Yellow
Write-Host "============================================================" -ForegroundColor Yellow
Write-Host "提示：过程中会要求输入 2 次服务器 SSH 密码（输入时不显示字符，输完直接回车）。" -ForegroundColor Gray
Write-Host ""

$Target = "$User@$ServerIp"
$RemoteDir = "/www/wwwroot/orbit-server"

Write-Host "[1/3] 正在远程创建目录 $RemoteDir 并检查 Node.js..." -ForegroundColor Cyan
$prepCmd = "mkdir -p $RemoteDir && (command -v node || find /www/server/nvm /www/server/nodejs -maxdepth 4 -name node -type f 2>/dev/null | head -n 1)"
$NodeBin = (& ssh -p $Port -o StrictHostKeyChecking=accept-new $Target $prepCmd).Trim()
if (-not $NodeBin) {
  throw "未在服务器上找到 Node.js！请先在宝塔面板 → 网站 → Node 项目 中安装任意 Node 18/20 版本，然后再重新运行本脚本。"
}
Write-Host "检测到服务器 Node.js：$NodeBin" -ForegroundColor Green

Write-Host "[2/3] 正在上传 server.js 到服务器..." -ForegroundColor Cyan
& scp -P $Port -o StrictHostKeyChecking=accept-new $LocalServerJs "${Target}:${RemoteDir}/server.js"
if ($LASTEXITCODE -ne 0) { throw "上传 server.js 失败" }

Write-Host "[3/3] 正在配置 systemd 开机自启并验证运行状态..." -ForegroundColor Cyan
$remoteSetup = @"
set -e
cat > /etc/systemd/system/orbit-server.service <<'EOF'
[Unit]
Description=ORBIT Team Collaboration Server
After=network.target

[Service]
Type=simple
WorkingDirectory=$RemoteDir
ExecStart=$NodeBin $RemoteDir/server.js
Restart=always
RestartSec=3
Environment=ORBIT_PORT=3890
Environment=ORBIT_HOST=127.0.0.1

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable orbit-server
systemctl restart orbit-server
sleep 1
echo "=== 服务健康检查 ==="
curl -sS http://127.0.0.1:3890/api/health
echo ""
echo "=== 你的管理员密钥 (Admin Token，请妥善保管) ==="
cat $RemoteDir/data/config.json
echo ""
"@

# 转为 Unix LF 换行后通过 ssh stdin 执行，避免 CRLF 导致 bash 报错
$unixScript = $remoteSetup -replace "`r`n", "`n"
$unixScript | & ssh -p $Port -o StrictHostKeyChecking=accept-new $Target "bash -s"
if ($LASTEXITCODE -ne 0) { throw "远程启动服务失败，请检查上面的报错信息" }

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host "  云端服务已成功启动并设为开机自启！(127.0.0.1:3890)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "最后只需 2 步点鼠标即可全员可用：" -ForegroundColor Yellow
Write-Host "  1. 域名 DNS 解析：新增 A 记录 orbit.ygyzn.cn -> $ServerIp" -ForegroundColor White
Write-Host "  2. 宝塔面板 → 网站 → PHP/纯静态项目 → 添加站点 orbit.ygyzn.cn：" -ForegroundColor White
Write-Host "     - SSL 标签页：一键申请免费 Let's Encrypt 证书并开启强制 HTTPS" -ForegroundColor White
Write-Host "     - 反向代理标签页：添加反代，目标 URL 填 http://127.0.0.1:3890" -ForegroundColor White
Write-Host "  完成后浏览器打开 https://orbit.ygyzn.cn/api/health 看到 ok:true 即大功告成！" -ForegroundColor Cyan
