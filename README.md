# 网络验证

自己用的卡密验证平台。只存卡密、设备绑定和验证日志，**不存任何文件**，**不做任何转发**。

## 一、部署

### 1. 建 D1 数据库

Cloudflare 控制台 → Storage & Databases → D1 → Create database

名字填 `verify-db`，创建后复制数据库 ID。

### 2. 建表

进 D1 → Console，把下面整段贴进去执行：

```sql
CREATE TABLE IF NOT EXISTS admins (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  username   TEXT NOT NULL UNIQUE,
  salt       TEXT NOT NULL,
  hash       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  admin_id   INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS licenses (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  key          TEXT NOT NULL UNIQUE,
  key_flat     TEXT NOT NULL UNIQUE,
  status       INTEGER NOT NULL DEFAULT 1,
  type         TEXT,                          -- 卡类型：月卡 / 季卡 / 年卡…
  batch        TEXT,                          -- 批次
  days         INTEGER NOT NULL DEFAULT 0,    -- 时长天数，0 = 永久
  start_mode   TEXT NOT NULL DEFAULT 'created', -- created=创建时计时, activation=首次使用计时
  created_at   TEXT NOT NULL,
  activated_at TEXT,                          -- 首次验证时间（activation 模式才有）
  expires_at   TEXT,                          -- 到期时间；永久或未激活时为空
  max_devices  INTEGER NOT NULL DEFAULT 1,
  note         TEXT,
  used_count   INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_licenses_flat ON licenses(key_flat);
CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);

CREATE TABLE IF NOT EXISTS devices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key_flat   TEXT NOT NULL,
  device     TEXT NOT NULL,
  first_seen TEXT NOT NULL,
  last_seen  TEXT NOT NULL,
  ip         TEXT,
  ua         TEXT,
  UNIQUE(key_flat, device)
);

CREATE INDEX IF NOT EXISTS idx_devices_key ON devices(key_flat);

CREATE TABLE IF NOT EXISTS logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT,
  device     TEXT,
  action     TEXT NOT NULL,
  code       TEXT,
  ip         TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_logs_action ON logs(action, created_at);
CREATE INDEX IF NOT EXISTS idx_logs_ip ON logs(ip, created_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       TEXT NOT NULL,
  ip           TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL,
  PRIMARY KEY (bucket, ip)
);
```

### 3. 改 wrangler.jsonc

把 `database_id` 换成你自己的。

### 4. 设置环境变量

Worker → Settings → Variables and Secrets → Add：

| 名称 | 值 | 说明 |
|---|---|---|
| `ADMIN_USER` | 你的用户名 | 管理员账号 |
| `ADMIN_PASSWORD` | 你的密码（至少 8 位） | 类型选 Secret |
| `HMAC_SECRET` | 一串随机字符串 | 可选。设了之后验证结果会带签名，客户端可校验 |

第一次访问时会自动用这组账号密码建管理员。

### 5. 推代码

把本目录文件推到 GitHub，Cloudflare 里连接仓库即可自动部署。

---

## 二、接口

### 验证（软件端调用）

```
POST /api/verify
Content-Type: application/json

{
  "key": "A1B2-C3D4-E5F6-G7H8",
  "device": "设备唯一标识"
}
```

成功（HTTP 200）：

```json
{
  "ok": true,
  "code": "valid",
  "key": "A1B2-C3D4-E5F6-G7H8",
  "type": "月卡",
  "expire": "2027-01-28T00:00:00.000Z",
  "permanent": false,
  "days": 30,
  "days_left": 30,
  "activated": true,
  "activated_at": "2026-12-29T12:00:00.000Z",
  "devices": 1,
  "max_devices": 2,
  "note": "客户 A",
  "server_time": "2026-12-29T12:00:00.000Z",
  "ts": 1767225600,
  "signature": "9f2a…（设置 HMAC_SECRET 后才有）"
}
```

失败（HTTP 403，或 400/429）：

```json
{ "ok": false, "code": "expired", "message": "卡密已过期" }
```

失败码：

| code | HTTP | 含义 |
|---|---|---|
| `invalid` | 403 | 卡密不存在 |
| `invalid_format` | 400 | 格式不对（要 16 位） |
| `expired` | 403 | 已过期 |
| `banned` | 403 | 被禁用 |
| `device_limit` | 403 | 设备数已满（返回里带 `devices` / `max`） |
| `no_device` | 403 | 没传设备标识 |
| `rate_limited` | 429 | 请求太频繁（带 `retry_after` 秒数） |

### 心跳（软件运行中定时调用）

```
POST /api/heartbeat
{ "key": "A1B2-C3D4-E5F6-G7H8", "device": "设备唯一标识" }
```

- 必须已经验证过（设备已绑定）
- 只更新设备的 `last_seen`，不增加验证次数、不写日志
- 5 分钟内有心跳的设备算「在线」，管理页能看到

返回：

```json
{ "ok": true, "code": "valid", "expire": "…", "days_left": 30, "ts": 1767225600 }
```

失败码额外有 `not_bound`（设备未绑定，先调用 verify）、`not_activated`（未激活）。

### 查询状态（不绑定设备）

```
GET /api/query?key=A1B2-C3D4-E5F6-G7H8
```

返回卡密状态、类型、到期时间、设备数、验证次数。主页就是用这个。

### 管理接口

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/login` | 登录 |
| POST | `/api/logout` | 退出 |
| GET | `/api/me` | 当前管理员、是否开启 HMAC |
| POST | `/api/keys/create` | 生成卡密（count / days / maxDevices / startMode / type / prefix / batch / note） |
| GET | `/api/keys` | 列表（page / q / status / type 筛选） |
| GET | `/api/keys/export` | 导出 CSV（同筛选条件） |
| POST | `/api/keys/update` | 单张卡操作 |
| POST | `/api/keys/batch` | 批量操作：enable / disable / extend / delete |
| POST | `/api/keys/delete` | 删除（支持数组） |
| GET | `/api/stats` | 统计（含未激活、在线设备、类型分布） |
| GET | `/api/logs` | 日志（key / action / limit 筛选） |
| GET | `/api/devices` | 某张卡的设备列表 |
| POST | `/api/password` | 改密码 |

`keys/update` 的 `action`：

| action | 参数 | 说明 |
|---|---|---|
| `enable` / `disable` | — | 启用 / 禁用 |
| `extend` | `days` | 延长 N 天（永久卡不变） |
| `permanent` | — | 设为永久 |
| `note` | `note` | 改备注 |
| `type` | `type` | 改类型 |
| `devices` | `maxDevices` | 改设备上限 |
| `reset_devices` | — | 清空所有绑定设备 |
| `unbind_device` | `device` | 解绑单个设备 |
| `batch` | `batch` | 改批次 |

---

## 三、客户端接入示例

### Android（Kotlin）

```kotlin
data class VerifyResult(
    val ok: Boolean,
    val code: String,
    val expire: String?,
    val daysLeft: Int?,
    val devices: Int?,
    val maxDevices: Int?,
    val message: String?,
)

suspend fun verify(key: String, device: String): VerifyResult = withContext(Dispatchers.IO) {
    val url = URL("https://你的域名/api/verify")
    val conn = url.openConnection() as HttpURLConnection
    conn.requestMethod = "POST"
    conn.doOutput = true
    conn.connectTimeout = 10000
    conn.readTimeout = 10000
    conn.setRequestProperty("Content-Type", "application/json")
    conn.outputStream.use {
        it.write("""{"key":"$key","device":"$device"}""".toByteArray())
    }
    val code = conn.responseCode
    val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
        .bufferedReader().readText()
    // 用 org.json 解析 body
    val j = JSONObject(body)
    VerifyResult(
        ok = j.optBoolean("ok"),
        code = j.optString("code"),
        expire = j.optString("expire").ifEmpty { null },
        daysLeft = if (j.has("days_left")) j.optInt("days_left") else null,
        devices = if (j.has("devices")) j.optInt("devices") else null,
        maxDevices = if (j.has("max_devices")) j.optInt("max_devices") else null,
        message = j.optString("message").ifEmpty { null },
    )
}
```

设备标识可以用：

```kotlin
val device = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID)
```

### Python

```python
import requests

r = requests.post("https://你的域名/api/verify", json={
    "key": "A1B2-C3D4-E5F6-G7H8",
    "device": "my-pc-001",
}, timeout=10)

data = r.json()
if data.get("ok"):
    print("有效，剩余", data["days_left"], "天")
else:
    print("失败：", data["code"], data.get("message"))
```

### Node.js

```js
const res = await fetch("https://你的域名/api/verify", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ key: "A1B2-C3D4-E5F6-G7H8", device: "my-pc-001" }),
});
const data = await res.json();
console.log(data.ok, data.days_left);
```

### 校验 HMAC 签名（可选）

设置 `HMAC_SECRET` 后，verify 成功/失败都会带 `ts` 和 `signature`。

签名的原文是：

```
key|device|ok|code|expire|ts
```

其中 `key` 是带横线的格式，`device` 是你发送的原文，`ok` 为 `1` 或 `0`，`expire` 为空或 ISO 时间，`ts` 是秒级时间戳。

Python 验证：

```python
import hmac, hashlib, time

def check_sig(data, device, secret):
    msg = f"{data['key']}|{device}|{'1' if data['ok'] else '0'}|{data['code']}|{data.get('expire') or ''}|{data['ts']}"
    want = hmac.new(secret.encode(), msg.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, data["signature"]):
        return False
    # 时间戳不能太旧，防重放
    return abs(time.time() - data["ts"]) < 300
```

客户端校验签名后，即使有人自己搭假服务器返回 `ok: true`，签名对不上也会被识破。

---

## 四、卡密规则

- 16 位，字母数字，格式 `XXXX-XXXX-XXXX-XXXX`
- 字符集排除了容易看错的 `0 O 1 I`，只用 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`
- 组合数 32^16 ≈ 1.2×10²⁴，猜不出来
- 存储时同时存带横线 `key` 和去横线 `key_flat`，查询用 `key_flat`
- 前缀（4 位）会替换前 4 位，方便按客户/批次区分

### 两种计时方式

| start_mode | 行为 |
|---|---|
| `created`（默认） | 生成时就算到期时间 |
| `activation` | 生成时不算；**第一次 /api/verify 成功时**记录 `activated_at` 并开始计时 |

`activation` 模式下，未激活的卡密在列表里显示「未激活」，主页查询也显示「卡密未激活」。
延长天数时，未激活的卡只增加 `days`，到期时间仍留空。

## 五、防刷 / 限流

两层限流，按 **IP + 接口** 每分钟计数：

| 接口 | 每分钟上限 |
|---|---|
| `POST /api/verify` | 40 |
| `POST /api/heartbeat` | 40 |
| `GET /api/query` | 40 |
| `POST /api/login` | 10 |
| `POST /api/password` | 10 |
| `POST /api/keys/create` | 20 |
| `POST /api/keys/batch` / `keys/delete` | 30 |
| `GET /api/keys/export` | 10 |
| 其他接口 | 120 |

- 第一层在 Worker 内存里计数（快），第二层写 D1 `rate_limits` 表（跨实例一致）
- 超限返回 `429`，带 `Retry-After` 和 `retry_after` 秒数
- `rate_limits` 表不存在时自动退化成只用内存限流
- 失败次数另有更严格的限制：同 IP 10 分钟内验证失败 20 次 / 查询失败 30 次 / 登录失败 10 次，都会锁 10 分钟

## 六、安全与边界

- **不做转发**：Worker 只做自己的逻辑（算卡密、查 D1、返回 JSON），不请求任何第三方服务器或代理节点
- 所有接口都是同源调用，不接收外部 URL 参数
- 管理端用 HttpOnly + Secure + SameSite=Lax 的会话 Cookie
- 卡密明文存在数据库里（要按卡密查询，无法哈希），数据库只有你能访问
- 设备绑定按 `key_flat + device` 唯一，解绑后用户可以换设备
- 登录失败 10 次锁 10 分钟；改密码后所有会话失效

## 七、自测

项目自带一份内存 D1 mock 的流程测试（不依赖 Cloudflare）：

```bash
cd verify
node test_flow.mjs
```

覆盖 37 项检查：验证通过/过期/禁用/格式错/设备上限、首次使用计时激活、设备绑定、心跳、状态查询、
延长/永久、HMAC 签名可复算、每分钟限流 40 次拦截、其他 IP 不受影响。

正常输出 `===== 结果: 37 通过, 0 失败 =====`。

## 八、接口速查

| 接口 | 限流 | 说明 |
|---|---|---|
| `POST /api/verify` | 40/分 | 验证并绑定设备 |
| `POST /api/heartbeat` | 40/分 | 保持在线（5 分钟内有心跳算在线） |
| `GET /api/query?key=` | 40/分 | 查状态，不绑定 |
| `POST /api/login` | 10/分 | 管理员登录 |
| 其余 `/api/*` | 120/分 | 管理接口 |

所有 `429` 都会带 `Retry-After` 响应头和 `retry_after` 字段（秒）。

## 九、从旧网盘库迁移（重要）

`wrangler.jsonc` 里 Worker 名还是 `web`，绑定的还是原来的 D1 `huanxiang-db`。
旧网盘的表还在那个库里，其中 `sessions` 的字段和验证平台的 `sessions`（`admin_id`）冲突，**必须先删掉旧表**。

在 D1 Console 执行：

```sql
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS settings;
DROP TABLE IF EXISTS shares;
DROP TABLE IF EXISTS quotas;
DROP TABLE IF EXISTS bans;
DROP TABLE IF EXISTS signups;
DROP TABLE IF EXISTS posts;
DROP TABLE IF EXISTS activity;
DROP TABLE IF EXISTS quick_log;
DROP TABLE IF EXISTS chat_meta;
DROP TABLE IF EXISTS login_log;
```

然后再执行上面「2. 建表」的整段 SQL。

> 如果之后想用新的 D1，建好库后把 `wrangler.jsonc` 里的 `database_name` / `database_id` 换掉即可。

### 环境变量

Worker `web` 里需要这两个：

| 名称 | 类型 | 值 |
|---|---|---|
| `ADMIN_USER` | 普通变量（wrangler.jsonc 已写） | `幻想35` |
| `ADMIN_PASSWORD` | **Secret** | 你的密码（至少 8 位） |
| `HMAC_SECRET` | Secret（可选） | 随机字符串，设了验证结果带签名 |

`ADMIN_PASSWORD` 没设的话，不会自动创建管理员，就没人能登录管理页。
