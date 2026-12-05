# web

幻想 —— 带账号的资源站。Workers + 静态资源结构。

## 结构

```
web/
├─ index.html        主页
├─ login.html        登录 / 注册
├─ pan.html          资源库（我的文件）
├─ admin.html        管理页（仅站长）
├─ style.css         样式
├─ app.js            前端逻辑
├─ favicon.svg
├─ worker.js         后端：/api/* 与 /s/* 全部接口
├─ wrangler.jsonc    Worker 配置
└─ .assetsignore     发布时排除的文件
```

`/api/*` 和 `/s/*` 由 `worker.js` 处理，其余路径交给静态资源。

## 每个人一个独立空间

- 每个账号注册后自动在资源仓库里拥有 `u_<用户ID>/` 目录
- 只能看到、上传、删除自己目录里的文件，碰不到别人的
- 上传按钮在资源库页面，单文件最大 **90 MB**
- 15 MB 以下走仓库目录；超过的自动进 GitHub Releases（二进制直传，不吃 base64 内存）
- 图片超过 2 MB 会自动压缩再传，原始 50 MB 的照片也能传
- 文件可以生成分享链接，默认 7 天有效，别人不用登录就能下载

## 部署

1. 代码推到 GitHub（已就绪）
2. Cloudflare → Workers & Pages → 选你的 Worker `web` → **Settings → Build**，连上这个仓库
3. 建 D1 数据库：Workers & Pages → **D1 SQL Database** → Create → 名字 `huanxiang-db`
4. 进库 → **Console**，跑下面的建表 SQL
5. Worker `web` → **Settings → Bindings** → Add → **D1 database**：变量名 `DB`，选 `huanxiang-db`
6. Worker `web` → **Settings → Variables and Secrets**，加两个变量：

   | 变量 | 值 |
   |---|---|
   | `ADMIN_USER` | 站长用户名 |
   | `ADMIN_PASSWORD` | 站长密码（6 位以上） |

7. 重新部署一次（Deployments → Retry）

## 建表 SQL

粘进 D1 的 Console 执行：

```sql
CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT    NOT NULL UNIQUE,
  salt       TEXT    NOT NULL,
  hash       TEXT    NOT NULL,
  role        TEXT    NOT NULL DEFAULT 'user',
  created_at  TEXT    NOT NULL,
  banned      INTEGER NOT NULL DEFAULT 0,
  ip_hash     TEXT,
  fingerprint TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  created_at TEXT    NOT NULL,
  expires_at TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp  ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bans (
  key        TEXT PRIMARY KEY,
  reason     TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS signups (
  ip_hash     TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  user_id     INTEGER,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (ip_hash, fingerprint)
);

CREATE TABLE IF NOT EXISTS quotas (
  user_id  INTEGER NOT NULL,
  period   TEXT    NOT NULL,
  used     INTEGER NOT NULL DEFAULT 0,
  limit_n  INTEGER,
  PRIMARY KEY (user_id, period)
);

CREATE TABLE IF NOT EXISTS shares (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  path       TEXT NOT NULL,
  name       TEXT NOT NULL,
  size       INTEGER,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  kind       TEXT DEFAULT 'repo',
  asset_id   TEXT
);

-- 已经建过 shares 表的库，补这两列：
-- ALTER TABLE shares ADD COLUMN kind TEXT DEFAULT 'repo';
-- ALTER TABLE shares ADD COLUMN asset_id TEXT;
```

## 资源仓库

在 `/admin.html` 填一个 GitHub 仓库，所有用户的文件都放在这个仓库里，每人一个 `u_<ID>/` 子目录。

Token 需要 **Contents: Read and write**（Classic Token 勾 `repo` 整块），因为要上传和删除。

## 第一次使用

1. 用 `ADMIN_USER` / `ADMIN_PASSWORD` 登录
2. 打开 `/admin.html`
3. 填资源库：GitHub 用户名 / 仓库名 / 分支 / 读写 Token
4. 保存后回资源库，点「上传文件」
5. 别人注册登录，各自有独立目录

## 接口

| 路径 | 方法 | 说明 |
|---|---|---|
| `/api/hello` | GET | 探针 |
| `/api/register` | POST | 注册 |
| `/api/login` | POST | 登录 |
| `/api/logout` | POST | 退出 |
| `/api/me` | GET | 当前用户 |
| `/api/site` | GET | 资源库 + 是否管理员 |
| `/api/site` | POST | 设置资源库（仅站长） |
| `/api/files?path=` | GET | 列自己的目录 |
| `/api/upload` | POST | 上传（multipart，最大 30MB） |
| `/api/delete` | POST | 删除自己的文件 |
| `/api/share` | POST | 生成分享链接 |
| `/s/<token>` | GET | 分享下载（无需登录） |
| `/api/raw?path=` | GET | 私有仓库下载代理 |
| `/api/admin/users` | GET | 用户列表（仅站长） |
| `/api/admin/delete` | POST | 删除用户（仅站长） |
| `/api/admin/password` | POST | 重置密码（仅站长） |
| `/api/admin/stats` | GET | 统计（仅站长） |
| `/api/health` | GET | 状态 |
| `/api/diag` | GET | 部署自检 |

## 限制

- 单文件 90 MB（Workers 免费计划请求体上限 100 MB）
- 15 MB 以下存仓库目录，15–90 MB 存 GitHub Releases
- 图片会自动压缩，原始大小可以更大
- 公开仓库谁都能下载，隐私文件用私有仓库 + Token
- 分享链接默认 7 天，最长 365 天
