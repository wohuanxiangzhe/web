# web

幻想 —— 带账号的资源站。Workers + 静态资源结构。

## 结构

```
web/
├─ index.html        主页
├─ login.html        登录 / 注册
├─ pan.html          资源库
├─ admin.html        管理页（仅站长）
├─ style.css         样式
├─ app.js            前端逻辑
├─ favicon.svg
├─ worker.js         后端：/api/* 全部接口
├─ wrangler.jsonc    Worker 配置
└─ .assetsignore     发布时排除的文件
```

`/api/*` 由 `worker.js` 处理，其余路径交给静态资源。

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
  role       TEXT    NOT NULL DEFAULT 'user',
  created_at TEXT    NOT NULL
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
```

## 第一次使用

1. 用 `ADMIN_USER` / `ADMIN_PASSWORD` 登录
2. 打开 `/admin.html`
3. 填资源库：GitHub 用户名 / 仓库名 / 分支（私有仓库再填只读 Token）
4. 把文件放进那个仓库
5. 别人注册登录，就能看到这些文件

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
| `/api/files?path=` | GET | 列目录 |
| `/api/raw?path=` | GET | 私有仓库下载代理 |
| `/api/admin/users` | GET | 用户列表（仅站长） |
| `/api/admin/delete` | POST | 删除用户（仅站长） |
| `/api/admin/password` | POST | 重置密码（仅站长） |
| `/api/admin/stats` | GET | 统计（仅站长） |
| `/api/health` | GET | 状态 |

## 限制

- 单文件 100 MB（GitHub 限制）
- 公开仓库谁都能下载，隐私文件用私有仓库 + Token
- jsDelivr 单文件 20 MB 上限，私有仓库走代理不受影响
