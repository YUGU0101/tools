# ORBIT 团队协作服务端 · 宝塔面板 5 分钟部署指南

本服务端为 **零第三方依赖纯 Node.js 单文件**（无需 `npm install`、无需 MySQL/Redis），在 2核4G 云服务器上内存占用仅约 **25 MB**，CPU 几乎为 **0%**。

## 第一步：上传服务端文件
1. 登录你的宝塔面板 → **文件** → 新建目录 `/www/wwwroot/orbit-server`。
2. 将本目录的 `server.js` 上传到 `/www/wwwroot/orbit-server/server.js`。

## 第二步：在宝塔添加 Node 项目
1. 宝塔左侧菜单 → **网站** → **Node 项目** → **添加 Node 项目**。
2. 项目目录选择 `/www/wwwroot/orbit-server`。
3. 启动命令填写：`node server.js`（Node 版本选 18 或 20+）。
4. 项目端口填写：`3890`，勾选 **开机自启**，点击提交。

## 第三步：绑定域名并开启 HTTPS（推荐 `orbit.ygyzn.cn`）
1. 在域名 DNS 解析中新增一条 A 记录：`orbit.ygyzn.cn` → `81.71.126.110`。
2. 在刚才的宝塔 Node 项目设置中，绑定域名 `orbit.ygyzn.cn`，并在 **SSL** 标签页一键申请免费的 **Let's Encrypt 证书**，勾选 **强制 HTTPS**。
3. 无需对外开放 3890 端口（保持仅本机 `127.0.0.1:3890` + Nginx 443 反代，更安全！）。
4. 确认 Nginx 反向代理中已开启客户端真实 IP 透传（宝塔默认自带 `proxy_set_header X-Real-IP $remote_addr;`）且 `client_max_body_size` 不小于 `20m`。
5. **验证部署成功**：在浏览器访问 `https://orbit.ygyzn.cn/api/health`，看到返回 `{"ok":true,"service":"ORBIT-Team-Server"}` 即代表云端服务已正常上线！

## 第四步：查看你的管理员密钥 (Admin Token)
首次启动后，打开 `/www/wwwroot/orbit-server/data/config.json`，复制里面的 `adminToken`（格式为 `ORB-ADM-...`），**仅限管理员本人保存**。

## 第五步：在 ORBIT 客户端启用团队协作
1. **管理员（你）**：打开 ORBIT → **设置中心 → 团队协作与授权**：
   - 服务器地址填：`https://orbit.ygyzn.cn`
   - 管理员密钥填：刚才复制的 `ORB-ADM-...`
   - 先为自己点「提交设备申请」并在下方设备列表点「批准」；
   - 以后更新完文档/脚本/电话本/手册/版本号，点 **「一键发布到团队」** 即可推送给全部 7 位同事！
2. **其他 7 位同事**：
   - 你把浏览器目录中的 `resources/app/team-config.json` 填好 `{"serverUrl":"https://orbit.ygyzn.cn","requireAuth":true}` 后打包发给同事；
   - 同事首次打开会看到 **「设备授权锁定页」**，输入姓名点申请；
   - 你在自己的 ORBIT 设置里点一下 **「批准」**，同事即可进入并自动同步团队共享资料（已授权设备支持 **7 天离线宽限**，超过 7 天需联网复验；离职时你点「吊销」即刻锁死并自动清空团队共享资料）。
