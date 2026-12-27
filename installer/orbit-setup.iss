; ORBIT 运维工作台浏览器 · 团队版 Windows 安装包脚本 (Inno Setup 6)
#ifndef MyAppVersion
  #define MyAppVersion "1.0.0"
#endif
#ifndef SourceStageDir
  #define SourceStageDir "..\dist-team\_stage"
#endif
#ifndef OutputDirPath
  #define OutputDirPath "..\dist-team"
#endif

[Setup]
AppId={{8D4F6E2A-9B3C-4F1D-A7E5-6C2B8D9E1A04}
AppName=ORBIT 运维工作台浏览器
AppVersion={#MyAppVersion}
AppVerName=ORBIT 运维工作台浏览器 v{#MyAppVersion}
AppPublisher=ORBIT Team
DefaultDirName={localappdata}\ORBIT
DefaultGroupName=ORBIT 浏览器
DisableProgramGroupPage=yes
DisableWelcomePage=no
AllowNoIcons=yes
PrivilegesRequired=lowest
OutputDir={#OutputDirPath}
OutputBaseFilename=ORBIT-团队版-安装包-v{#MyAppVersion}
SetupIconFile=..\resources\app\assets\icon.ico
UninstallDisplayIcon={app}\ORBIT.exe
UninstallDisplayName=ORBIT 运维工作台浏览器
WizardStyle=modern
WizardSizePercent=110
WizardImageFile=wizard-sidebar.bmp
WizardSmallImageFile=wizard-small.bmp
WizardImageStretch=no
Compression=lzma2/fast
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "chinesesimp"; MessagesFile: "compiler:Default.isl"

[Messages]
SetupWindowTitle=安装 — ORBIT 运维工作台浏览器
SetupAppTitle=ORBIT 安装向导
ButtonBack=< 上一步(&B)
ButtonNext=下一步(&N) >
ButtonInstall=立即安装(&I)
ButtonCancel=取消
ButtonFinish=完成(&F)
ButtonBrowse=浏览(&R)...
ButtonYes=是(&Y)
ButtonNo=否(&N)
ButtonOK=确定
WelcomeLabel1=欢迎安装 ORBIT 浏览器
WelcomeLabel2=本向导将在您的电脑上安装 ORBIT 运维工作台浏览器 v{#MyAppVersion}（团队安全协作版）。%n%n· 专属黑金运维工作台与本地加密密码库%n· 团队共享文档、脚本、电话本与操作手册自动同步%n· 后续更新仅需增量热更（约 300KB），无需重新安装%n%n点击「下一步」选择安装目录。
WizardSelectDir=选择安装位置
SelectDirDesc=您希望将 ORBIT 浏览器安装到哪个文件夹？
SelectDirLabel3=安装程序将把 ORBIT 浏览器安装到以下文件夹中。
SelectDirBrowseLabel=如要继续请点击「下一步」；如需更换目录（例如 D:\ORBIT），请点击「浏览」。
DiskSpaceMBLabel=至少需要 [mb] MB 可用磁盘空间。
WizardSelectTasks=选择附加任务
SelectTasksDesc=您希望同时执行哪些附加操作？
SelectTasksLabel2=请选择在安装 ORBIT 浏览器时要执行的附加任务，然后点击「下一步」：
WizardReady=准备安装
ReadyLabel1=安装程序现已准备好在您的电脑上安装 ORBIT 浏览器。
ReadyLabel2a=点击「立即安装」开始安装，或点击「上一步」修改安装目录。
ReadyMemoDir=目标安装位置：
ReadyMemoTasks=附加任务：
WizardInstalling=正在安装
InstallingLabel=正在将 ORBIT 浏览器安装到您的电脑，请稍候...
FinishedHeadingLabel=ORBIT 浏览器安装完成
FinishedLabelNoIcons=ORBIT 浏览器已成功安装到您的电脑。
FinishedLabel=ORBIT 浏览器已成功安装到您的电脑。您可以通过桌面或开始菜单快捷方式随时启动。
ClickFinish=点击「完成」退出安装向导。
RunEntryShellExec=立即启动 ORBIT 浏览器
ConfirmUninstall=确定要彻底卸载 ORBIT 浏览器吗？（您的本地加密密码库与个人数据将保留在用户目录中以防误删）
UninstalledAll=ORBIT 浏览器已成功从您的电脑卸载。

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式（推荐）"; GroupDescription: "快捷方式："
Name: "startmenuicon"; Description: "创建开始菜单快捷方式"; GroupDescription: "快捷方式："

[Files]
Source: "{#SourceStageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\ORBIT 浏览器"; Filename: "{app}\ORBIT.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\assets\icon.ico"; Tasks: desktopicon
Name: "{autoprograms}\ORBIT 浏览器\ORBIT 浏览器"; Filename: "{app}\ORBIT.exe"; WorkingDir: "{app}"; IconFilename: "{app}\resources\app\assets\icon.ico"; Tasks: startmenuicon
Name: "{autoprograms}\ORBIT 浏览器\卸载 ORBIT 浏览器"; Filename: "{uninstallexe}"; Tasks: startmenuicon

[Registry]
; 注册到 Windows「设置 -> 默认应用 -> Web 浏览器」列表（用户级 HKCU，免管理员权限）
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "ORBIT 澜舟浏览器"; ValueData: "Software\Clients\StartMenuInternet\ORBIT\Capabilities"; Flags: uninsdeletevalue
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT"; ValueType: string; ValueName: ""; ValueData: "ORBIT 澜舟浏览器"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\ORBIT.exe"",0"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\ORBIT.exe"""
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "ORBIT 澜舟浏览器"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "ORBIT 团队运维协作浏览器"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: """{app}\ORBIT.exe"",0"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\URLAssociations"; ValueType: string; ValueName: "http"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\URLAssociations"; ValueType: string; ValueName: "https"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\FileAssociations"; ValueType: string; ValueName: ".htm"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\FileAssociations"; ValueType: string; ValueName: ".html"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\FileAssociations"; ValueType: string; ValueName: ".shtml"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\FileAssociations"; ValueType: string; ValueName: ".xht"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Clients\StartMenuInternet\ORBIT\Capabilities\FileAssociations"; ValueType: string; ValueName: ".xhtml"; ValueData: "ORBITHTML"
Root: HKCU; Subkey: "Software\Classes\ORBITHTML"; ValueType: string; ValueName: ""; ValueData: "ORBIT 网页文档"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\ORBITHTML\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\ORBIT.exe"",0"
Root: HKCU; Subkey: "Software\Classes\ORBITHTML\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\ORBIT.exe"" -- ""%1"""
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\ORBIT.exe"; ValueType: string; ValueName: ""; ValueData: "{app}\ORBIT.exe"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\App Paths\ORBIT.exe"; ValueType: string; ValueName: "Path"; ValueData: "{app}"

[Run]
Filename: "{app}\ORBIT.exe"; Description: "立即启动 ORBIT 浏览器"; Flags: nowait postinstall skipifsilent
