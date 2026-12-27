# ORBIT 团队运维协作浏览器（澜舟浏览器 · Team Edition）

> 专为内部运维与技术支持团队打造的桌面协作工作台浏览器（Electron 35 + 零依赖 Node.js 轻量团队服务端 + Inno Setup 6 安装包）。

---

## 一、核心功能一览

1. **首页即运维工作台**：在线文档看板（支持微信群公告批量解析导入与分组）、分类脚本库、各单位电话本、常见问题与在线操作手册（一键复制链接分享）、维修资金系统版本记录、服务器资源配置台账、每日下班倒计时与下班前 30 分钟打卡写日志提醒。
2. **同站多账号不串号 · 容器扇形秒切**：生产 / 测试 / 第三方 / 独立多开 4 类隔离会话容器；多开标签自动折叠为扇形卡片组，自动识别当前登录账号与系统名，按键盘 `1~9` 秒切。
3. **本地加密密码库 + 2FA 动态口令**：Windows DPAPI + AES-256 纯本地存储（绝不上传云端），按网站分组与拖动排序、深度适配圣博润堡垒机加密登录框、内置 Google Authenticator / TOTP 验证器（支持 30s/60s、SHA1/SHA256/SHA512、6/8 位及自动网络校时）、锁屏自动上锁。
4. **日常提效神器**：页面定时自动刷新（1~120 分钟）、Easel 故障复盘画板（支持 `Ctrl+V` 贴图涂鸦导出 PNG）、一代/二代身份证转换、权威 IP 归属地查询、URL 追踪参数清理、元素橡皮擦、单标签崩溃隔离、自定义下载目录与关闭二次确认/强制关闭自动恢复网页。
5. **8 人团队安全协同 & 治理**：
   - **一码一机硬件绑定**：一次性高强度激活码 + 防爆破限流 + 7 天离线宽限 + 远程吊销擦除；
   - **资料更新与程序热更新彻底分离**：文档/脚本/电话/手册/服务器台账走几 KB 纯 JSON 秒级无损同步（不覆盖个人密码库和书签）；客户端代码走约 300~600 KB 增量 ZIP + SHA-256 校验热更新；
   - **审批治理与消息通知中心**：首页一键「☁️ 共享同步」提交给超级管理员或二级管理员审批，全员只读同步审计日志，顶部 🔔 铃铛聚合更新/审批/团队公告并支持每 3 分钟后台静默巡检。

---

## 二、仓库目录结构

```text
.
├── resources/app/                 # Electron 浏览器核心源码
│   ├── main.js                    # 主进程：窗口管理、默认浏览器注册、下载、安全锁、2FA 校时、团队 IPC
│   ├── preload.js                 # 渲染进程安全桥接 (contextBridge)
│   ├── webview-preload.js         # 网页注入：堡垒机与 2FA 智能填充、元素橡皮擦
│   ├── package.json               # 依赖与当前程序版本号
│   ├── assets/                    # 图标资源 (icon.png / icon.ico)
│   ├── renderer/                  # 前端界面 (index.html / styles.css / app.js / ops-modules.js / ops-toolbox.js / calendar-widget.js / instant-tools.js)
│   ├── src/
│   │   ├── vault-store.js         # 本地加密密码库、2FA/TOTP、工作台持久化与无损合并引擎
│   │   ├── device-auth.js         # Windows 硬件设备指纹与 7 天离线宽限校验
│   │   └── patch-updater.js       # 增量热更新打包、SHA-256 校验与自动回滚引擎
│   └── tests/
│       └── core.test.js           # 23 项核心单元测试与端到端联调测试
├── orbit-server/                  # 零第三方依赖 Node.js 团队服务端（部署在云服务器）
│   ├── server.js                  # 授权、激活码、协同审批、只读日志、公告、增量热更接口
│   └── DEPLOY.md                  # 宝塔 / systemd 云服务器部署文档
├── installer/                     # Inno Setup 6 Windows 单文件 EXE 安装包脚本与黑金向导图
│   └── orbit-setup.iss            # 含 Windows 默认浏览器 HKCU 协议注册
├── 一键生成EXE安装包.ps1 / .bat     # 一键清理打包并编译团队版 EXE 安装包
├── 打包团队分发版.ps1 / .bat        # 一键生成绿色免安装 ZIP 分发包
└── ORBIT团队运维浏览器-功能简介手册.pdf # 8 页带目录与实拍截图的功能简介 PDF
```

---

## 三、换一台新设备继续开发 / 维护完整步骤

### 1. 克隆本分支代码
```bash
git clone -b orbit-team-browser --single-branch https://github.com/YUGU0101/tools.git orbit-browser
cd orbit-browser
```

### 2. 环境准备（Windows 10 / 11）
- 安装 **Node.js 18+**（推荐 Node.js 20 LTS，内置 `node:test`）
- 安装应用依赖：
```powershell
cd resources\app
npm install
```

### 3. 运行 23 项核心单元测试（每次改完代码必跑）
```powershell
node --test "resources\app\tests\core.test.js"
```

### 4. 本地启动调试 ORBIT 浏览器
- **方式 A（推荐，直接套入现有绿色版外壳）**：
  将本仓库代码拉取到已装好的 ORBIT 目录（或将 Electron 35 绿色版壳文件 `ORBIT.exe` / `*.dll` / `*.pak` / `locales/` 放到仓库根目录），直接双击 `ORBIT.exe` 即可运行调试。
- **方式 B（纯 npm 安装 Electron 调试）**：
  ```powershell
  cd resources\app
  npx electron .
  ```

### 5. 发布更新给团队成员（两种方式）
- **日常小改动（推荐 · 增量热更新，无需重装）**：
  1. 在本机打开 ORBIT → **「设置 → 团队协作与授权 → 团队发布」**；
  2. 填写管理员密钥（`Admin Token`，存放在云服务器 `/www/wwwroot/orbit-server/data/config.json`）；
  3. 填新版本号（如 `1.0.3`）与更新日志，点 **「一键打包本机代码并发布热更新」**；
  4. 全体成员 3 分钟内自动收到顶部 🔔 红点提醒，点一下 5 秒热更重启。
- **首次分发或新成员安装（编译单文件 EXE 安装包）**：
  1. 本机安装 [Inno Setup 6](https://jrsoftware.org/isinfo.php)；
  2. 确保根目录包含 Electron 运行时外壳 `ORBIT.exe` 等文件；
  3. 运行 `一键生成EXE安装包.bat`（或 `powershell -ExecutionPolicy Bypass -File 一键生成EXE安装包.ps1`），将在 `dist-team/` 生成完整团队版安装包。

### 6. 云服务器运维速查（`orbit-server`）
- 服务端仅 1 个零依赖文件：`orbit-server/server.js`，部署路径 `/www/wwwroot/orbit-server/server.js`；
- 如修改了 `orbit-server/server.js`，上传覆盖后执行 `systemctl restart orbit-server` 即可；
- 服务器已配置每日 `03:00` 自动全量备份 `/www/wwwroot/orbit-server/data/` 至 `/www/backup/orbit-data/`（保留 14 天）。

---

## 四、安全须知
- 本仓库 `.gitignore` 已自动忽略所有**个人密码库、本地数据、`team-config.json`、`orbit-server/data/`（含 Admin Token 与设备授权表）**，请勿手动强行 `git add -f` 提交敏感文件。
- 后续若在本地继续开发提交代码，建议始终保持在 `orbit-team-browser` 分支：
  ```bash
  git add .
  git commit -m "feat: 你的改动说明"
  git push origin orbit-team-browser
  ```
