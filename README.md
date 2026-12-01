# 云影订阅 CloudSub

**云影订阅 CloudSub** 是一款面向 NAS 与家庭影音库的一体化网盘自动追剧、智能识别归档与 STRM 302 直链加速管理系统。

支持 **PanSou 资源检索 → 115 网盘原生转存 / 阿里云盘秒传至 115 → 智能反和谐识别与 Emby 规范重命名归档 → Emby 媒体库同步去重与高码率洗版 → 本地 STRM 自动生成与 302 直链播放加速** 全链路自动化闭环。

---

## 核心特性

### 1. 智能检索与多网盘转存
- **多渠道资源聚合**：对接 PanSou 检索与自定义别名回退搜索；支持在订阅卡片上**手动投喂 115 / 阿里云盘分享链接**。
- **双通道网盘入库**：原生支持 115 网盘扫码/Cookie 登录与自动转存，支持阿里云盘扫码/RefreshToken 转存并经秒传通道入库 115；内置 115 每日自动签到与暂存目录定期清理。
- **热度榜单与一键订阅**：内置 TMDB 热门电影、剧集、动漫、纪录片与搜索订阅，自动同步 TMDB 分季集数与连载状态。

### 2. 高精度识别与反和谐整理引擎
- **反和谐 Emoji 还原与谐音容错**：自动还原规避审核的替代符号（例如 `吞噬星空 剧场版 🩸落大🦌` → 识别匹配《吞噬星空 剧场版 血洛大陆》，`凡人修🧚传` → 《凡人修仙传》），剥离多余装饰 Emoji，并支持自定义词条替换规则。
- **父目录继承与纯数字集数识别**：针对外层目录带剧名/季号、内部文件仅为 `01.mkv` / `148.mp4` 的资源自动继承上下文，规范命名输出 `S01E01`、`S04E148`。
- **TMDB 绝对集数自动映射分季**：针对长篇连载番剧（如《海贼王》第 1100 集无季号），依据 TMDB 各季集数表自动换算并归档至准确季目录（如 `Season 21/海贼王 (1999) - S21E12.1080P.mkv`）。
- **多剧合集智能分拣与同系列衍生发现**：单条合集分享内包含多部剧时，自动执行四路分拣：
  - **本剧文件**：保留并按规范重命名归档；
  - **已订阅其他剧**：直接分流归档至对应订阅；
  - **同系列衍生/剧场版**：识别并进入待确认列表通知用户决定是否新增订阅；
  - **无关未订阅剧集**：自动剔除，防止污染媒体库。
- **特别篇与 Emby 规范分区**：自动识别 OVA / SP / 特别篇归入 `Season 00`；按电影 / 剧集 / 动漫 / 纪录片及地区（华语 / 日韩 / 欧美 / 其他）自动二级分类，支持自定义目录模板与单剧分区覆盖。

### 3. Emby 去重、高码率洗版与 STRM 302 直链
- **Emby 媒体库同步与洗版**：读取 Emby 已有剧集与画质信息，已存在高规格版本时自动跳过低清晰度资源；发现更高规格（如 `4K REMUX DV` 替换 `4K WEB-DL`）自动放行洗版。
- **TMDB 连载保护与完结策略**：自动识别 TMDB 连载状态（`Returning Series` 追平集数后仍保持活跃追更）；已完结剧集（`Ended`）齐集后支持按配置执行「保留长周期洗版 / 停止轮询 / 自动移出订阅」。
- **STRM 自动生成与 302 直链加速**：扫描 115 媒体库自动生成 `.strm` 文件供 Emby 挂载，播放时签发带过期时间与 HMAC-SHA256 防篡改签名的 302 直链跳转；内置**防误删熔断护栏**，且云端联动删除默认关闭。

### 4. 自动化调度、诊断与安全防护
- **8 项内置定时任务**：总巡检、Emby 媒体库定时读取、缺集/卡单监控、115 空目录与过期暂存清理、STRM 定时同步、AI 辅助审核、115 每日签到、企业微信日报。
- **一键连通性诊断**：设置页一键并发检测 115、阿里云盘、TMDB、PanSou、Emby、企业微信、大模型 7 项外部依赖状态与响应耗时。
- **多维度安全护栏**：敏感 Cookie/密钥服务端隔离存储且前端脱敏；支持公网部署可选管理密码；内置 SSRF 私网拦截（针对外部资源与备份恢复）；对外 API 默认关闭并支持只读（`ro_`）/ 读写（`cs_`）权限分级；支持一键导出脱敏配置备份与恢复。

---

## 技术栈

- **运行时与数据库**：Node.js 22（原生内置 `node:sqlite`，零额外数据库依赖）
- **后端服务**：Express + TypeScript（`tsx` 运行，单端口同源提供 API 与前端静态资源）
- **前端界面**：React 19 + Vite + Tailwind CSS v4 + Lucide Icons

---

## 快速部署

### 方式一：Docker Compose（推荐，适用于 NAS / Linux 服务器）

1. 克隆仓库并进入目录：
   ```bash
   git clone <你的仓库地址>
   cd cloudsub
   ```

2. 按需编辑 `docker-compose.yml` 中的环境变量（也可保持默认，启动后直接在网页端设置）：
   ```yaml
   services:
     cloudsub:
       build: .
       container_name: cloudsub
       restart: unless-stopped
       ports:
         - "3000:3000"
       volumes:
         - ./data:/data
       environment:
         - TZ=Asia/Shanghai
         - PORT=3000
         - CLOUDSUB_DATA=/data
         - CLOUDSUB_CLEAN_START=true
         # 如需公网暴露 Web 界面，建议设置登录密码
         # - CLOUDSUB_WEB_PASSWORD=your_strong_password
         # STRM 播放回源地址（填 Emby 可访问到的本服务地址）
         # - CLOUDSUB_STRM_BASE_URL=http://192.168.1.10:3000
   ```

3. 构建并启动容器：
   ```bash
   docker compose up -d --build
   ```

4. 浏览器访问 `http://<服务器IP>:3000` 即可进入管理界面。
   - 持久化数据（SQLite 数据库、STRM 目录等）均保存在宿主机的 `./data` 目录下。
   - 若使用 STRM 播放，将宿主机 `./data/strm` 挂载到 Emby 容器媒体库路径即可。
   - 容器内置健康检查探针：`GET /api/health`。

---

### 方式二：Node.js 本地运行

> 需要 **Node.js >= 22.14**（用于内置 `node:sqlite` 模块）。

```bash
# 1. 安装依赖
npm ci

# 2. 复制环境变量模板并按需修改
cp .env.example .env

# 3. 生产模式构建并启动
npm run build
npm start

# 或开发模式启动（默认监听 3000 端口）
npm run dev
```

---

## 开发与测试

```bash
npm ci              # 安装依赖（依赖 package-lock.json，请勿删除该文件）
npm run lint        # 类型检查（tsc --noEmit）
npm run build       # 前端构建
npm test            # 单元测试（node:test + tsx）
```

单元测试位于 `tests/`，是以下几处历史缺陷的回归护栏：

| 文件 | 覆盖内容 |
| :--- | :--- |
| `matcher-season-episode.test.ts` | `第N季` 的季号不得被当成集数；季号补零；`第N部` 按季处理 |
| `matcher-text-normalization.test.ts` | 中文数字季号归一化；装饰性 emoji 不得被当作反和谐替代符 |
| `netguard.test.ts` | 主机安全护栏：IPv6 字面量 / IPv4-mapped / 云元数据端点 / `allowLan` 边界 |
| `store-backup.test.ts` | 备份导出必须剥离密钥，并强制关闭 `strm_delete_cloud_on_missing` |

CI（`.github/workflows/ci.yml`）在每次 push / PR 上执行 `npm ci` → `tsc --noEmit` → `npm run build` → `npm test`。

### 已知限制

- **SSRF 护栏不做 DNS 解析**：解析到内网的域名（如 `localtest.me`）在字符串层面仍会被放行。
  彻底修复需要异步解析 + IP 钉扎，会与 HTTP 代理场景冲突。**公网部署时请在容器层额外封禁 RFC1918 出站。**
  详见 `src/server/netGuard.ts` 顶部注释。
- **反和谐 emoji 采用位置敏感策略**：只有紧贴汉字的 emoji 才被视为替代符并还原
  （`凡人修🧚传` → `凡人修仙传`）；独立装饰 emoji（`斗罗大陆 🔥`）不会被误替换成汉字。
  代价是**被空白隔开的替代符不再还原**（`斗破苍穹 🩸` 保持原样）。
- **`CLOUDSUB_CLEAN_START=true` 仅在数据库尚无快照时生效**：此时会清空全部业务状态
  （订阅 / 发现 / 待确认 / 媒体库 / 归档账本）。首次初始化完成后建议改为 `false`，
  或在容器编排里显式关闭，避免数据库文件异常时静默重置。

---

## 环境变量说明

所有业务集成参数均支持在 **Web 界面「系统设置」中配置并持久化到 SQLite**，以下环境变量可用于首次初始化或容器编排注入：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3000` | 服务监听端口 |
| `CLOUDSUB_DATA` | `./data` | 数据持久化根目录（Docker 默认 `/data`） |
| `CLOUDSUB_DB` | `<DATA>/cloudsub.db` | SQLite 数据库文件路径 |
| `CLOUDSUB_CLEAN_START` | `false` | 设为 `true` 时首次启动使用空白库（Docker 默认 `true`） |
| `CLOUDSUB_WEB_PASSWORD` | 空 | 可选 Web 管理登录密码，留空则不启用登录页 |
| `TMDB_API_KEY` | 空 | TMDB API Key（用于元数据、海报、分季集数与连载状态） |
| `TMDB_BASE` | `https://api.themoviedb.org/3` | TMDB 接口地址（支持自建反代） |
| `PANSOU_URL` | 空 | PanSou 检索服务地址（支持内网/Docker 地址） |
| `EMBY_URL` | 空 | Emby 服务器地址（如 `http://emby:8096`） |
| `EMBY_API_KEY` | 空 | Emby API Key |
| `CLOUDSUB_STRM_DIR` | `<DATA>/strm` | 本地 `.strm` 文件输出目录 |
| `CLOUDSUB_STRM_BASE_URL` | `http://127.0.0.1:3000` | 写入 `.strm` 的 302 播放回源基地址 |
| `CLOUDSUB_STRM_SECRET` | 自动生成 | STRM 签名密钥（留空会自动生成并持久化到 SQLite） |
| `LLM_BASE` | `https://api.deepseek.com/v1` | OpenAI 兼容大模型地址（可选，支持 DeepSeek / Ollama / vLLM） |
| `LLM_MODEL` | `qwen3.5-9b` | 模型名称 |
| `LLM_API_KEY` | 空 | 模型 API Key |
| `WECOM_CORPID` | 空 | 企业微信 CorpID（可选，用于推送与日报） |
| `WECOM_SECRET` | 空 | 企业微信应用 Secret |
| `WECOM_AGENTID` | 空 | 企业微信应用 AgentID |
| `WECOM_TOUSER` | `@all` | 推送接收人 |
| `WECOM_PROXY` | `https://qyapi.weixin.qq.com` | 企业微信 API 反代地址 |
| `CLOUDSUB_EXT_TOKENS` | 空 | 对外 API Token 列表，逗号分隔（默认留空禁用外部 API） |

---

## 首次使用配置流程

1. **绑定网盘**：进入「系统设置 → 115 / 阿里云盘」，通过扫码或粘贴 Cookie/RefreshToken 登录，并选择 115 的暂存目录与媒体库根目录。
2. **配置上游服务**：填入 TMDB API Key、PanSou 地址、Emby 地址与 Key（可选配置企业微信与大模型）。
3. **一键连通性诊断**：在设置页点击「一键诊断」，确认 7 项依赖连通状态与延迟均正常。
4. **添加追剧订阅**：在「订阅管理」或「探索发现」搜索片名添加订阅；也可以在订阅卡片上手动投喂分享链接，或使用「规则调试」实时验证文件名识别效果。

---

## 内置定时任务一览

| 任务标识 | 名称 | 说明 |
| :--- | :--- | :--- |
| `watchdog` | 总巡检 | 轮询活跃订阅（含完结长周期洗版队列），自动检索并转存归档 |
| `emby_sync` | Emby 媒体库定时读取 | 同步 Emby 已有剧集、集数进度与画质规格，驱动去重与洗版 |
| `strm_sync` | STRM 定时同步 | 扫描 115 媒体库增量生成/更新 `.strm` 文件并触发 Emby 刷新 |
| `skipwatch` | 缺集/卡单巡检 | 动态巡检长期缺失、疑似异常或卡单的订阅资源 |
| `clean_empty` | 空目录与暂存清理 | 清理 115 空文件夹、过期暂存目录及阿里云盘临时中转文件 |
| `checkin_115` | 115 每日签到 | 维护 115 登录态与日常签到 |
| `ai` | AI 辅助审核 | 调用配置的 OpenAI 兼容模型辅助研判待确认队列 |
| `daily` | 每日战报推送 | 通过企业微信汇总当日入库、追更与异常情况 |

---

## 外部 API v1（可选）

对外接口路径为 `/api/ext/*`，**默认关闭**（未配置 Token 时全部返回 `401`）。可在「系统设置」中一键生成或清空 Token，也可通过 `CLOUDSUB_EXT_TOKENS` 注入：

- **鉴权方式**：请求头携带 `X-CloudSub-Token: <token>`（或查询参数 `?token=<token>`）。
- **权限分级**：
  - `ro_` 前缀：只读权限，仅可访问 `GET` 接口（调用写接口返回 `403`）；
  - `cs_` 前缀：读写权限，可调用投喂转存等写操作。

常用接口：
- `GET /api/health` — 容器/探针免鉴权健康检查
- `GET /api/ext/health` — 外部接口状态与库统计
- `GET /api/ext/subscriptions` — 获取订阅列表
- `GET /api/ext/pending` — 获取待确认队列
- `GET /api/ext/rankings` — 获取热门榜单
- `GET /api/ext/search` — 搜索影视资源
- `POST /api/ext/transfer` — 提交分享链接执行转存（需读写 Token）

---

## 注意事项与安全建议

- 公网或反向代理部署时，强烈建议设置 `CLOUDSUB_WEB_PASSWORD` 并配合 HTTPS 使用。
- 备份导出接口（`GET /api/system/backup`）会自动剥离所有 Cookie、API Key 与密钥，并强制关闭 `strm_delete_cloud_on_missing` 危险开关，可安全用于配置迁移。
- 仅用于个人合法影视资源整理与家庭局域网媒体库管理，请遵守相关法律法规及各网盘服务条款。
