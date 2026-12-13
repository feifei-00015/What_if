# What_if 上线指南：GitHub Pages + 云端 API

> 2026-12-13 21:12（北京时间）已更新杭州 FC 的 `what-if-api`，代码校验值 `12353194113242752143`。云端下载的代码包与本地发布包一致。函数配置未变，启动时保留旧版 Tablestore 字段。GitHub Pages 通过 Publish web 工作流单独发布，包含预写示例和浏览器密钥保护。
>
> 回滚包保存在本机 `../What_if-backups/20261213-fc-3384497533969179369/what-if-api-before.zip`。需要回滚时仅恢复函数代码，确认旧版免费开关保持关闭。新旧函数读取对方创建的故事并续算已通过本地模拟验证。

## 当前测试版

- 测试网址：https://feifei-00015.github.io/What_if/
- 代码仓库：https://github.com/feifei-00015/What_if
- API 测试地址：https://what-if-api-cyswmrtfbi.cn-hangzhou.fcapp.run
- 2026-10-22 发布运行 [39744418216](https://github.com/feifei-00015/What_if/actions/runs/39744418216) 成功，对应网页提交 `6ffde90`。浏览器已验证首页、访客初始化和通用 API 配置弹窗；免费体验关闭时显示「免费体验暂未开放」。
- FC 函数 `what-if-api` 位于杭州，启动命令 `npm run start:fc`，端口 `9000`，超时 `240` 秒，0.35 vCPU / 512 MB 内存，单实例并发度 `20`。允许的网页来源是 `https://feifei-00015.github.io`。
- Tablestore 实例 `what-if-state`、表 `trial_state` 已配置，使用 VPC 地址，公网访问关闭。函数通过 RAM 角色读写元数据。
- 云端未配置站点模型 Key。三个模式均需个人 API Key，旧版 `SITE_FREE_ENABLED` 开关不再生效。
- 每月 20 元是预算目标，目前没有设置达到 20 元自动停机的硬性限制；FC 和 Tablestore 仍可能产生用量费用。不能据此保证账单不超过 20 元。
- 下一项验收：在网页配置个人模型，完成一次轻度推演，再验证刷新恢复和新故事清除旧结果。暂未完成真实模型及 100 人并发验收。

## 先确定发布范围

第一版建议先发给少量体验用户，观察真实模型调用量和费用，再开放给更多人。目标架构为：

```text
浏览器 → GitHub Pages（只放 web/ 静态文件）
       → HTTPS API（阿里云函数计算 FC + 访问限流）
       → 共享持久数据库（访客、故事结构和分支占用）
       → 用户配置的模型服务（个人 Key 由后端转发）
```

GitHub Pages 在 GitHub Free 的公开仓库可用，只托管 HTML/CSS/JavaScript，不能运行本项目的 Node 后端。[GitHub Pages 说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)、[发布来源说明](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。因此「网页免费」不等于「整个 AI 产品免费」。

## 当前已经有的东西

- 页面、模型请求、分支校验和部分异常回复自动重试。
- 模型请求只接受用户提供的个人 API 配置。个人 Key 仅保留在页面内存中。
- 故事正文和结果保存在浏览器；本机的 `.what-if-trial.json` 只记录访客和无正文的故事结构。
- FC 入口已改为使用 Tablestore 共享状态，通过条件写入防止多实例重复提交同一分支。当前采用单行压缩状态，适合小范围试运行；大规模并发和容量仍需云端实测。
- 个人模型地址已阻止内网、本机和云元数据地址。
- 前端通过 `web/api-config.mjs` 配置独立 API Origin；本机默认留空，Pages 工作流在发布时注入上述 API 测试地址。
- `npm test` 在 2026-10-20 运行：80 项通过。测试使用模拟模型和模拟表格存储；真实模型与线上并发尚未验收。

当前目录已经推送到上述 GitHub 仓库，并启用手动触发的 Pages 工作流。`web/` 不是 GitHub Pages 分支发布功能可直接选择的目录；分支发布只支持仓库根目录或 `/docs`，这里用 GitHub Actions 只上传 `web/`。[GitHub 发布来源说明](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

当前选择的杭州地域正式对外提供 FC API，需要准备已备案并接入阿里云的自定义域名、域名解析与 HTTPS 证书。FC 默认公网域名仅供测试；没有域名时只能先完成云端测试，不能按正式版发布。[阿里云默认域名限制](https://help.aliyun.com/zh/functioncompute/the-default-public-network-domain-name-of-function-compute-is-not-allowed-in-the-production-environment)、[自定义域名配置](https://help.aliyun.com/zh/functioncompute/configure-custom-domain-names)

## 上线前必须完成的开发

按以下顺序处理，每项完成后按右侧标准验收：

| 顺序 | 工作 | 验收标准 |
| --- | --- | --- |
| 1 | 在 Pages 工作流中配置实际云端 HTTPS API Origin（测试版已完成） | 从 `https://<用户名>.github.io/<仓库名>/` 打开时，请求到云端 API；图片、CSS 和 JS 仍正常加载 |
| 2 | 在云端创建 Tablestore 表，验证共享状态条件写入并测出并发承载能力 | 两个后端实例同时处理同一分支，只保存一次 |
| 3 | 给公开接口加入口限流和成本控制 | 限制快速重复请求产生的 FC 和存储开销 |
| 4 | 固定允许的网页来源，并限制个人 Base URL 的出站访问范围 | 只允许正式 Pages 来源；不能通过自定义 Base URL 访问内网、回环地址或云元数据地址 |
| 5 | 告知用户本地故事的保留和删除规则 | 用户知道清除浏览器数据或换设备后无法恢复；新建故事会删除上一个故事及本地备份 |
| 6 | 配置部署包、环境变量、HTTPS、日志与告警 | API 可从公网经 HTTPS 访问，日志不包含任何 Key，异常和费用能被发现 |

前端在 `API_ORIGIN` 留空时仍使用同域 API。FC 入口现在使用 `TABLESTORE_ENDPOINT`、`TABLESTORE_INSTANCE`、`TABLESTORE_TABLE`。需要在同地域创建一张主键 `id`、类型 `String` 的数据表；代码会使用 `id=global` 的一行，属性列 `data` 和 `revision` 为字符串。表格存储实例可使用公网或 VPC 地址，函数网络配置需匹配该地址。函数执行角色必须有这张表的读取和写入权限。部署前运行 `npm ci` 和 `npm run pack:fc`；压缩包里包括 SDK 依赖。单行属性列有 2 MB 上限，当前代码在接近上限时停止写入，因此云端容量与并发压测仍是公开前的必过项。[表格存储单列限制](https://help.aliyun.com/en/tablestore/table-store-service/use-cases/table-design)

匿名访客凭证可以通过清除站点数据重置，不能作为防刷身份。`Origin`/CORS 只限制浏览器跨站访问，不能阻止脚本直接调用 API。仍需入口限流。个人 Base URL 已验证 HTTPS，并在实际连接时拒绝内网地址；云端应再测试 DNS、代理和网络策略。[OWASP SSRF 指南](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)

个人 API Key 也是敏感凭据。GitHub 提醒 Pages 不适合处理密码、信用卡等敏感交易；公开个人 Key 输入前，要明确告知用户它只保存在当前浏览器会话、会发送到本站后端，并检查页面脚本和跨站脚本风险。[GitHub HTTPS 与敏感信息说明](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)

## 费用先设上限

| 项目 | 费用判断 |
| --- | --- |
| GitHub Pages | GitHub Free 的公开仓库可用；有站点大小和流量限制。[GitHub Pages 限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) |
| FC 后端 | 最小实例数设为 0 时，空闲无调用不产生 FC 计算费用；有调用时按资源与时长计费。首次试用额度有期限，不能当长期免费服务。[FC 计费](https://www.alibabacloud.com/help/en/functioncompute/billing-overview-of-fc)、[试用额度](https://www.alibabacloud.com/help/en/functioncompute/trial-quota-1) |
| 数据库、网关、网络 | 另行计费；Tablestore 的存储和读写按用量收费。开通前用所在地域的计算器估算。[Tablestore 计费](https://www.alibabacloud.com/help/en/tablestore/product-overview/billing-overview) |
| 模型 | 按供应商的实际输入、输出 Token 收费，重试也可能计费。必须单独设置供应商侧额度或预付余额。 |

模型调用和重试费用由用户自己的模型账号承担。站点仍需监控云函数、存储和网络费用。

## GitHub Pages 发布步骤

### 1. 创建 Git 仓库并检查文件

本地 `main` 已建立并完成一次初始提交；`.gitignore` 已排除 `.env.local`、`.what-if-trial.json`、`dist/` 和设计源文件。推送前仍要检查待提交列表；不要直接 `git add .` 把备份或个人资料放进公开仓库。

```bash
git add web backend scripts test package.json .gitignore .github DEPLOYMENT_GUIDE.md
git status --short
```

检查暂存列表中没有 Key、用户故事或私有备份，再提交并推送到新建的 GitHub **公开**仓库。只要真实 Key 曾经进入 Git 历史，就应在模型平台撤销并更换该 Key；后来删除文件并不能消除已经发布过的历史。

### 2. 只发布 `web/`

`.github/workflows/pages.yml` 只在手动运行时发布 `web/`，并向发布副本的 `web/api-config.mjs` 注入 API 地址；工作流中的 `API_ORIGIN` 不是有效 HTTPS Origin 时会拒绝发布。Pages 产物不会包含后端代码、环境变量或故事数据；公开代码仓库仍包含后端源码。GitHub 官方提供 `configure-pages`、`upload-pages-artifact` 和 `deploy-pages` 这套流程。[GitHub 自定义 Pages 工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

在 GitHub 仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。填好 API 地址后手动运行工作流，查看 Actions 是否成功，并从 Pages 页面打开站点。普通项目仓库的地址通常是 `https://<用户名>.github.io/<仓库名>/`。相对资源路径要在这个带仓库名的地址下验证。[GitHub Pages 地址规则](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)

Pages 本身可启用 HTTPS；云端 API 也必须是 HTTPS。不要将任何 API Key 放入 GitHub Actions 生成的前端文件。[GitHub HTTPS 说明](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)

### 3. 部署后端

入口限流完成后，创建 Web 函数，选择带 Node.js 20 的自定义运行时，上传 `dist/what-if-fc.zip`，启动命令设为 `npm run start:fc`，监听端口设为 `9000`。为控制空闲费用，把控制台默认的最小实例数 `1` 改为 `0`；生成请求最长可等待 180 秒，函数执行超时需设置为至少 240 秒。配置表格存储地址、实例、表和精确的 Pages `ALLOWED_ORIGIN`；`Origin` 值是 `https://<用户名>.github.io`，**不包含** `/<仓库名>/` 路径。无需设置站点模型密钥。给函数执行角色授予表格存储目标表的读写权限，由函数运行时提供临时凭据。[FC Web 函数文档](https://help.aliyun.com/zh/functioncompute/creating-a-web-function)、[FC 环境变量文档](https://help.aliyun.com/zh/functioncompute/environment-variables)

入口网关需要限制请求频率和并发。先检查 FC 直接 HTTPS 入口和网关的实际报价，再选满足限流需求且账单可接受的方式。不要把“首次试用额度”当成长期预算。

## 发布前验收清单

- [ ] `npm test` 全部通过；真实模型用专门的低额度测试 Key 完成一次长故事整理和一次完整推演。
- [ ] 模拟坏 JSON、错误字段、超时、HTTP 429/503；确认重试有上限，失败不会保存半棵树。
- [ ] 验证三种模式无个人 Key 时均拒绝整理和生成，预设示例不调用模型。旧网页用 `funding: "own"` 登记故事结构，从整理阶段起才发送个人配置。
- [ ] FC 启动时保留 Tablestore 中的旧字段，验证旧网页和新版都能续算。回滚时使用部署前备份的函数包，避免覆盖上线后产生的故事进度。
- [ ] 生成一半刷新浏览器、重启后端，再继续同一故事；已完成分支不重复计费。
- [ ] 两个实例同时请求同一分支，结果只提交一次。
- [ ] 测试 20、50、100 个并发请求，记录 API 延迟、失败率、内存、数据库冲突和模型供应商限流；按结果设置并发上限。不要只根据 Node 能接受连接就宣称支持 100 人同时生成。
- [ ] 在实际 GitHub Pages 地址检查静态资源、API 跨站请求、HTTPS、页面刷新和手机浏览器。
- [ ] 查看前端网络请求、页面源码、构建产物和服务端日志，确认没有站点 Key 或个人 Key 泄漏。
- [ ] 配置云资源费用告警。
- [ ] 备份和恢复访客和故事结构元数据；确认本地故事删除规则已告知用户。

可以先把 Pages 链接发给少量测试者，观察真实成本和故障，再逐步放量。
