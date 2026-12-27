# 生成 ORBIT 黑金风格 Inno Setup 安装向导配图 (BMP 24-bit)
param(
  [string]$LogoPng = (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) "..\resources\app\assets\icon.png"),
  [string]$OutDir  = (Split-Path -Parent $MyInvocation.MyCommand.Path)
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

function Save-Bmp24($bmp, $path) {
  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Bmp)
}

# 1. 左侧欢迎页竖图：164 x 314 (Inno Setup 标准尺寸)
$w1 = 164; $h1 = 314
$bmp1 = New-Object System.Drawing.Bitmap($w1, $h1, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g1 = [System.Drawing.Graphics]::FromImage($bmp1)
$g1.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g1.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g1.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit

# 深炭黑金渐变背景
$rect1 = New-Object System.Drawing.Rectangle(0, 0, $w1, $h1)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  $rect1,
  [System.Drawing.Color]::FromArgb(14, 15, 20),
  [System.Drawing.Color]::FromArgb(24, 21, 16),
  [System.Drawing.Drawing2D.LinearGradientMode]::Vertical
)
$g1.FillRectangle($bgBrush, $rect1)

# 顶部柔光金色光晕
$glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$glowPath.AddEllipse(-30, 10, 224, 170)
$glowBrush = New-Object System.Drawing.Drawing2D.PathGradientBrush($glowPath)
$glowBrush.CenterColor = [System.Drawing.Color]::FromArgb(46, 201, 164, 92)
$glowBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 201, 164, 92))
$g1.FillPath($glowBrush, $glowPath)

# 极细金色轨道装饰圆弧
$ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(45, 227, 200, 120), 1)
$g1.DrawEllipse($ringPen, -40, 185, 244, 150)
$g1.DrawEllipse($ringPen, -15, 210, 194, 115)

# 绘制 ORBIT Logo
if (Test-Path $LogoPng) {
  $logo = [System.Drawing.Image]::FromFile($LogoPng)
  $g1.DrawImage($logo, 42, 46, 80, 80)
  $logo.Dispose()
}

# 品牌文字 ORBIT
$fontTitle = New-Object System.Drawing.Font("Segoe UI", 16, [System.Drawing.FontStyle]::Bold)
$fontSub   = New-Object System.Drawing.Font("Microsoft YaHei UI", 8.5, [System.Drawing.FontStyle]::Regular)
$fontFoot  = New-Object System.Drawing.Font("Microsoft YaHei UI", 7.5, [System.Drawing.FontStyle]::Regular)
$sfCenter  = New-Object System.Drawing.StringFormat
$sfCenter.Alignment = [System.Drawing.StringAlignment]::Center

$goldBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 206, 134))
$subBrush  = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(196, 192, 182))
$muteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(128, 124, 116))

$g1.DrawString("ORBIT", $fontTitle, $goldBrush, (New-Object System.Drawing.RectangleF(0, 140, $w1, 32)), $sfCenter)
$g1.DrawString("运维工作台浏览器", $fontSub, $subBrush, (New-Object System.Drawing.RectangleF(0, 174, $w1, 22)), $sfCenter)

# 金色分隔短线
$divPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 201, 164, 92), 1)
$g1.DrawLine($divPen, 52, 204, 112, 204)

$g1.DrawString("团队安全协作版", $fontFoot, $muteBrush, (New-Object System.Drawing.RectangleF(0, 216, $w1, 18)), $sfCenter)
$g1.DrawString("本地加密 · 增量同步", $fontFoot, $muteBrush, (New-Object System.Drawing.RectangleF(0, 234, $w1, 18)), $sfCenter)
$g1.DrawString("ORBIT Team Edition", $fontFoot, $muteBrush, (New-Object System.Drawing.RectangleF(0, 286, $w1, 18)), $sfCenter)

# 右侧金色细边线
$borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(95, 201, 164, 92), 1)
$g1.DrawLine($borderPen, $w1 - 1, 0, $w1 - 1, $h1)

Save-Bmp24 $bmp1 (Join-Path $OutDir "wizard-sidebar.bmp")
$g1.Dispose(); $bmp1.Dispose()

# 2. 顶部右上角小图标：55 x 55 (Inno Setup 标准尺寸)
$w2 = 55; $h2 = 55
$bmp2 = New-Object System.Drawing.Bitmap($w2, $h2, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g2 = [System.Drawing.Graphics]::FromImage($bmp2)
$g2.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.Clear([System.Drawing.Color]::FromArgb(18, 19, 24))
if (Test-Path $LogoPng) {
  $logo2 = [System.Drawing.Image]::FromFile($LogoPng)
  $g2.DrawImage($logo2, 5, 5, 45, 45)
  $logo2.Dispose()
}
Save-Bmp24 $bmp2 (Join-Path $OutDir "wizard-small.bmp")
$g2.Dispose(); $bmp2.Dispose()

Write-Host "Generated wizard-sidebar.bmp (164x314) and wizard-small.bmp (55x55)"
