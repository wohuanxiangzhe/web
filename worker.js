// 网络验证 · Workers 入口
// 只做卡密验证，不存任何文件

const SESSION_COOKIE = "hv_session";
const SESSION_SECONDS = 7 * 24 * 3600;
const PBKDF2_ITERATIONS = 10000;
const KEY_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const KEY_LEN = 16;
const VERIFY_FAIL_LIMIT = 20; // 10 分钟内最多验证失败次数
const QUERY_FAIL_LIMIT = 30; // 10 分钟内最多查询失败次数
const LOGIN_FAIL_LIMIT = 10; // 10 分钟内最多登录失败次数
const FAIL_WINDOW = 10 * 60 * 1000;
const ONLINE_WINDOW = 5 * 60 * 1000; // 心跳 5 分钟内算在线

// 接口限流：每个 IP 每分钟窗口内的最大请求次数
const RATE_WINDOW = 60 * 1000;
const RATE_DEFAULT = 120;
const RATE_LIMITS = {
  "POST verify": 40,
  "POST heartbeat": 40,
  "GET query": 40,
  "POST login": 10,
  "POST logout": 10,
  "GET me": 60,
  "POST keys/create": 20,
  "POST keys/update": 60,
  "POST keys/batch": 30,
  "POST keys/delete": 30,
  "GET keys": 120,
  "GET keys/export": 10,
  "GET stats": 60,
  "GET logs": 60,
  "GET devices": 60,
  "POST password": 10,
};

const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

function withSecurity(res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...headers,
    },
  });

/* ---------- 基础工具 ---------- */

const toHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

function randomHex(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toHex(buf);
}

function randomKey() {
  const buf = new Uint8Array(KEY_LEN);
  crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < KEY_LEN; i++) out += KEY_ALPHABET[buf[i] % KEY_ALPHABET.length];
  return out.replace(/(.{4})(?=.)/g, "$1-"); // XXXX-XXXX-XXXX-XXXX
}

function normalizeKey(input) {
  return String(input || "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

function formatKey(flat) {
  return flat.replace(/(.{4})(?=.)/g, "$1-");
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const salt = new Uint8Array(saltHex.match(/.{2}/g).map((h) => parseInt(h, 16)));
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return toHex(bits);
}

function safeEqual(a, b) {
  const x = String(a || "");
  const y = String(b || "");
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

async function hmacSign(env, message) {
  const secret = String(env.HMAC_SECRET || "").trim();
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toHex(sig);
}

function readCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return "";
}

const sessionCookie = (token) =>
  `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${SESSION_SECONDS}`;
const clearCookie = () =>
  `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

function clientIp(request) {
  return request.headers.get("CF-Connecting-IP") || "";
}

function nowIso() {
  return new Date().toISOString();
}

function addDays(days) {
  return new Date(Date.now() + Number(days) * 86400000).toISOString();
}

function daysLeft(expiresAt) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

function clamp(n, min, max) {
  const v = Number(n);
  if (!Number.isFinite(v)) return min;
  return Math.min(Math.max(Math.floor(v), min), max);
}

/* ---------- 卡密状态 ---------- */

// valid | pending（首次使用才开始计时，尚未激活）| expired | banned
function licenseState(lic) {
  if (Number(lic.status) !== 1) return "banned";
  if (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now()) return "expired";
  if (lic.start_mode === "activation" && !lic.activated_at && Number(lic.days) > 0) return "pending";
  return "valid";
}

function licenseView(lic, devices = 0, online = 0) {
  const state = licenseState(lic);
  return {
    key: lic.key,
    state,
    status: state, // 兼容旧字段
    enabled: Number(lic.status) === 1,
    type: lic.type || "",
    batch: lic.batch || "",
    days: Number(lic.days) || 0,
    permanent: Number(lic.days) === 0,
    start_mode: lic.start_mode || "created",
    created_at: lic.created_at,
    activated_at: lic.activated_at || null,
    expire: lic.expires_at || null,
    days_left: daysLeft(lic.expires_at),
    devices,
    max_devices: Number(lic.max_devices) || 1,
    online,
    note: lic.note || "",
    used_count: Number(lic.used_count) || 0,
    last_used_at: lic.last_used_at || null,
  };
}

/* ---------- 管理员 ---------- */

async function ensureAdmin(env) {
  const username = String(env.ADMIN_USER || "admin").trim();
  const password = String(env.ADMIN_PASSWORD || "").trim();
  if (!password) return;

  const row = await env.DB.prepare(`SELECT id, role FROM admins WHERE username = ?1`)
    .bind(username)
    .first();

  if (!row) {
    const salt = randomHex(16);
    const hash = await hashPassword(password, salt);
    await env.DB.prepare(
      `INSERT INTO admins (username, salt, hash, role, created_at) VALUES (?1, ?2, ?3, 'admin', ?4)`
    )
      .bind(username, salt, hash, nowIso())
      .run();
    return;
  }

  if (row.role !== "admin") {
    await env.DB.prepare(`UPDATE admins SET role = 'admin' WHERE id = ?1`).bind(row.id).run();
  }
}

async function currentAdmin(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT a.id, a.username, a.role FROM sessions s
       JOIN admins a ON a.id = s.admin_id
      WHERE s.token = ?1 AND s.expires_at > ?2`
  )
    .bind(token, nowIso())
    .first();
  return row || null;
}

async function createSession(env, adminId) {
  const token = randomHex(24);
  await env.DB.prepare(
    `INSERT INTO sessions (token, admin_id, expires_at) VALUES (?1, ?2, ?3)`
  )
    .bind(token, adminId, addDays(SESSION_SECONDS / 86400))
    .run();
  return token;
}

async function login(request, env) {
  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");

  const ip = clientIp(request);
  const cutoff = new Date(Date.now() - FAIL_WINDOW).toISOString();
  const fails = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM logs WHERE action = 'login_fail' AND ip = ?1 AND created_at > ?2`
  )
    .bind(ip, cutoff)
    .first();

  if ((Number(fails?.n) || 0) >= LOGIN_FAIL_LIMIT) {
    return json({ error: "rate_limited", message: "尝试太多次，10 分钟后再试" }, 429);
  }

  const row = await env.DB.prepare(`SELECT id, salt, hash FROM admins WHERE username = ?1`)
    .bind(username)
    .first();

  const fail = async (msg) => {
    await logRow(env, { key: null, device: null, action: "login_fail", code: "bad", ip });
    return json({ error: "bad_credentials", message: msg }, 401);
  };

  if (!row) return fail("用户名或密码不对");

  const hash = await hashPassword(password, row.salt);
  if (!safeEqual(hash, row.hash)) return fail("用户名或密码不对");

  const token = await createSession(env, row.id);
  return json({ ok: true, username }, 200, { "Set-Cookie": sessionCookie(token) });
}

async function logout(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?1`).bind(token).run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
}

async function me(request, env) {
  const admin = await currentAdmin(request, env);
  return json({
    admin: admin ? { username: admin.username, role: admin.role } : null,
    hmac: Boolean(String(env.HMAC_SECRET || "").trim()),
  });
}

/* ---------- 日志 ---------- */

async function logRow(env, { key, device, action, code, ip }) {
  try {
    await env.DB.prepare(
      `INSERT INTO logs (key, device, action, code, ip, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
    )
      .bind(key || null, device || null, action, code || "", ip || "", nowIso())
      .run();
  } catch {
    /* 日志失败不影响主流程 */
  }
}

async function countFails(env, action, ip, windowMs = FAIL_WINDOW) {
  try {
    const cutoff = new Date(Date.now() - windowMs).toISOString();
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM logs WHERE action = ?1 AND ip = ?2 AND created_at > ?3`
    )
      .bind(action, ip, cutoff)
      .first();
    return Number(row?.n) || 0;
  } catch {
    return 0;
  }
}

/* ---------- 核心：验证 ---------- */

async function loadLicense(env, flatKey) {
  return env.DB.prepare(
    `SELECT id, key, key_flat, status, type, batch, days, start_mode, created_at, activated_at,
            expires_at, max_devices, note, used_count, last_used_at
       FROM licenses WHERE key_flat = ?1`
  )
    .bind(flatKey)
    .first();
}

async function devicesOf(env, flatKey) {
  const { results } = await env.DB.prepare(
    `SELECT device, first_seen, last_seen, ip, ua FROM devices WHERE key_flat = ?1 ORDER BY id ASC`
  )
    .bind(flatKey)
    .all();
  return results || [];
}

async function verifyLicense(env, { flatKey, device, ip, ua }) {
  const lic = await loadLicense(env, flatKey);
  if (!lic) return { ok: false, code: "invalid", message: "卡密不存在" };

  if (Number(lic.status) !== 1) {
    return { ok: false, code: "banned", message: "卡密已被禁用" };
  }

  const deviceId = String(device || "").trim().slice(0, 128);
  if (!deviceId) return { ok: false, code: "no_device", message: "缺少设备标识" };

  // 首次使用才开始计时：第一次验证时写入激活时间和到期时间
  let activatedAt = lic.activated_at || null;
  let expiresAt = lic.expires_at || null;
  let days = Number(lic.days) || 0;

  if (lic.start_mode === "activation" && !activatedAt) {
    activatedAt = nowIso();
    if (days > 0) expiresAt = new Date(Date.now() + days * 86400000).toISOString();
    await env.DB.prepare(
      `UPDATE licenses SET activated_at = ?1, expires_at = ?2 WHERE id = ?3`
    )
      .bind(activatedAt, expiresAt, lic.id)
      .run();
  }

  if (expiresAt && new Date(expiresAt).getTime() < Date.now()) {
    return {
      ok: false,
      code: "expired",
      message: "卡密已过期",
      expire: expiresAt,
      days_left: 0,
    };
  }

  // 设备绑定
  const allDevices = await devicesOf(env, flatKey);
  const bound = allDevices.find((d) => d.device === deviceId);

  if (bound) {
    await env.DB.prepare(`UPDATE devices SET last_seen = ?1, ip = ?2 WHERE key_flat = ?3 AND device = ?4`)
      .bind(nowIso(), ip, flatKey, deviceId)
      .run();
  } else {
    const max = Number(lic.max_devices) || 1;
    if (allDevices.length >= max) {
      return {
        ok: false,
        code: "device_limit",
        message: `设备数已满（${allDevices.length}/${max}）`,
        devices: allDevices.length,
        max,
      };
    }
    await env.DB.prepare(
      `INSERT INTO devices (key_flat, device, first_seen, last_seen, ip, ua)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
    )
      .bind(flatKey, deviceId, nowIso(), nowIso(), ip, String(ua || "").slice(0, 200))
      .run();
  }

  await env.DB.prepare(
    `UPDATE licenses SET used_count = COALESCE(used_count, 0) + 1, last_used_at = ?1 WHERE id = ?2`
  )
    .bind(nowIso(), lic.id)
    .run();

  const devicesAfter = await devicesOf(env, flatKey);

  return {
    ok: true,
    code: "valid",
    key: formatKey(flatKey),
    type: lic.type || "",
    expire: expiresAt || null,
    permanent: days === 0,
    days: days,
    days_left: daysLeft(expiresAt),
    activated: Boolean(activatedAt),
    activated_at: activatedAt,
    devices: devicesAfter.length,
    max_devices: Number(lic.max_devices) || 1,
    note: lic.note || "",
    server_time: nowIso(),
  };
}

function verifySignature(env, { key, device, ok, code, expire, ts }) {
  return hmacSign(
    env,
    [key, device, ok ? "1" : "0", code || "", expire || "", String(ts)].join("|")
  );
}

async function apiVerify(request, env) {
  const ip = clientIp(request);
  const body = await request.json().catch(() => null);

  const flatKey = normalizeKey(body?.key);
  const device = String(body?.device || "").trim().slice(0, 128);
  const ua = request.headers.get("User-Agent") || "";

  if (!flatKey || flatKey.length !== KEY_LEN) {
    return json({ ok: false, code: "invalid_format", message: "卡密格式不对" }, 400);
  }

  // 失败限流：防爆破
  if ((await countFails(env, "verify_fail", ip)) >= VERIFY_FAIL_LIMIT) {
    await logRow(env, { key: formatKey(flatKey), device, action: "verify_fail", code: "rate_limited", ip });
    return json({ ok: false, code: "rate_limited", message: "请求太频繁，稍后再试" }, 429);
  }

  const result = await verifyLicense(env, { flatKey, device, ip, ua });

  await logRow(env, {
    key: formatKey(flatKey),
    device,
    action: result.ok ? "verify" : "verify_fail",
    code: result.code,
    ip,
  });

  const ts = Math.floor(Date.now() / 1000);
  const sig = await verifySignature(env, {
    key: formatKey(flatKey),
    device,
    ok: result.ok,
    code: result.code,
    expire: result.expire || "",
    ts,
  });

  if (sig) {
    result.ts = ts;
    result.signature = sig;
  }

  return json(result, result.ok ? 200 : 403);
}

// 心跳：软件运行中定时调用，保持在线状态
async function apiHeartbeat(request, env) {
  const ip = clientIp(request);
  const body = await request.json().catch(() => null);
  const flatKey = normalizeKey(body?.key);
  const device = String(body?.device || "").trim().slice(0, 128);

  if (!flatKey || flatKey.length !== KEY_LEN) {
    return json({ ok: false, code: "invalid_format", message: "卡密格式不对" }, 400);
  }

  const lic = await loadLicense(env, flatKey);
  if (!lic) return json({ ok: false, code: "invalid", message: "卡密不存在" }, 403);
  if (Number(lic.status) !== 1) return json({ ok: false, code: "banned", message: "卡密已被禁用" }, 403);

  if (lic.start_mode === "activation" && !lic.activated_at) {
    return json({ ok: false, code: "not_activated", message: "卡密未激活，请先验证" }, 403);
  }

  if (lic.expires_at && new Date(lic.expires_at).getTime() < Date.now()) {
    return json({ ok: false, code: "expired", message: "卡密已过期", expire: lic.expires_at }, 403);
  }

  const bound = await env.DB.prepare(
    `SELECT id FROM devices WHERE key_flat = ?1 AND device = ?2`
  )
    .bind(flatKey, device)
    .first();

  if (!bound) {
    return json({ ok: false, code: "not_bound", message: "设备未绑定，请先验证" }, 403);
  }

  await env.DB.prepare(`UPDATE devices SET last_seen = ?1, ip = ?2 WHERE id = ?3`)
    .bind(nowIso(), ip, bound.id)
    .run();

  // 心跳不计入验证次数，不写日志，避免刷表
  const ts = Math.floor(Date.now() / 1000);

  return json({
    ok: true,
    code: "valid",
    key: formatKey(flatKey),
    expire: lic.expires_at || null,
    permanent: Number(lic.days) === 0,
    days_left: daysLeft(lic.expires_at),
    server_time: nowIso(),
    ts,
  });
}

// 查询卡密状态（不绑定设备），给验证平台首页用
async function apiQuery(request, env) {
  const ip = clientIp(request);
  const url = new URL(request.url);
  const flatKey = normalizeKey(url.searchParams.get("key"));
  if (!flatKey || flatKey.length !== KEY_LEN) {
    return json({ ok: false, code: "invalid_format", message: "卡密格式不对" }, 400);
  }

  if ((await countFails(env, "query_fail", ip)) >= QUERY_FAIL_LIMIT) {
    return json({ ok: false, code: "rate_limited", message: "查询太频繁，稍后再试" }, 429);
  }

  const lic = await loadLicense(env, flatKey);
  if (!lic) {
    await logRow(env, { key: formatKey(flatKey), device: null, action: "query_fail", code: "invalid", ip });
    return json({ ok: false, code: "invalid", message: "卡密不存在" }, 404);
  }

  const allDevices = await devicesOf(env, flatKey);
  const view = licenseView(lic, allDevices.length, countOnline(allDevices));

  return json({ ok: true, ...view, server_time: nowIso() });
}

function countOnline(devices) {
  const cutoff = Date.now() - ONLINE_WINDOW;
  return (devices || []).filter((d) => new Date(d.last_seen).getTime() > cutoff).length;
}

/* ---------- 管理端接口 ---------- */

async function requireAdmin(request, env) {
  const admin = await currentAdmin(request, env);
  if (!admin) return { admin: null, res: json({ error: "unauthorized", message: "请先登录" }, 401) };
  if (admin.role !== "admin") return { admin, res: json({ error: "forbidden" }, 403) };
  return { admin, res: null };
}

async function apiCreateKeys(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const body = await request.json().catch(() => null);
  const count = clamp(body?.count ?? 1, 1, 200);
  const rawDays = Number(body?.days);
  const days = Number.isFinite(rawDays) && rawDays > 0 ? Math.min(Math.floor(rawDays), 3650) : 0;
  const permanent = days === 0;
  const startMode = body?.startMode === "activation" ? "activation" : "created";
  const maxDevices = clamp(body?.maxDevices ?? 1, 1, 20);
  const note = String(body?.note || "").trim().slice(0, 100);
  const type = String(body?.type || "").trim().slice(0, 20);
  const prefixRaw = String(body?.prefix || "")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
  const prefix = prefixRaw.length === 4 ? prefixRaw : "";
  const batch =
    String(body?.batch || "").trim().slice(0, 24) ||
    "B" + Date.now().toString(36).toUpperCase();

  // 创建时开始计时：现在就算出到期时间；首次使用开始计时：到期时间留空，验证时再算
  const expiresAt = permanent || startMode === "activation" ? null : addDays(days);
  const created = [];
  const createdAt = nowIso();

  for (let i = 0; i < count; i++) {
    let key = "";
    let flat = "";

    for (let attempt = 0; attempt < 10; attempt++) {
      key = randomKey();
      if (prefix) key = prefix + key.slice(4);
      flat = normalizeKey(key);
      if (flat.length !== KEY_LEN) continue;
      const exist = await env.DB.prepare(`SELECT id FROM licenses WHERE key_flat = ?1`)
        .bind(flat)
        .first();
      if (!exist) break;
      key = "";
      flat = "";
    }

    if (!flat) continue;

    try {
      await env.DB.prepare(
        `INSERT INTO licenses
           (key, key_flat, status, type, batch, days, start_mode, created_at, activated_at,
            expires_at, max_devices, note, used_count)
         VALUES (?1, ?2, 1, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9, ?10, 0)`
      )
        .bind(key, flat, type || null, batch, days, startMode, createdAt, expiresAt, maxDevices, note || null)
        .run();
      created.push(key);
    } catch {
      /* 极端情况冲突就跳过 */
    }
  }

  return json(
    {
      ok: true,
      count: created.length,
      keys: created,
      days,
      permanent,
      start_mode: startMode,
      maxDevices,
      type,
      batch,
      expire: expiresAt,
    },
    201
  );
}

async function apiListKeys(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const url = new URL(request.url);
  const q = normalizeKey(url.searchParams.get("q"));
  const status = url.searchParams.get("status") || "";
  const type = url.searchParams.get("type") || "";
  const batch = url.searchParams.get("batch") || "";
  const page = Math.max(Number(url.searchParams.get("page")) || 1, 1);
  const size = 50;
  const offset = (page - 1) * size;
  const now = nowIso();

  const conds = [];
  const binds = [];

  if (q) {
    binds.push("%" + q + "%");
    conds.push(`key_flat LIKE ?${binds.length}`);
  }
  if (type) {
    binds.push(type);
    conds.push(`type = ?${binds.length}`);
  }
  if (batch) {
    binds.push(batch);
    conds.push(`batch = ?${binds.length}`);
  }
  if (status === "valid") {
    binds.push(now);
    conds.push(`status = 1 AND (expires_at IS NULL OR expires_at > ?${binds.length})`);
  } else if (status === "pending") {
    conds.push(`status = 1 AND start_mode = 'activation' AND activated_at IS NULL AND days > 0`);
  } else if (status === "expired") {
    binds.push(now);
    conds.push(`expires_at IS NOT NULL AND expires_at <= ?${binds.length}`);
  } else if (status === "banned") {
    conds.push(`status = 0`);
  }

  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";

  const totalRow = await env.DB.prepare(`SELECT COUNT(*) AS n FROM licenses ${where}`)
    .bind(...binds)
    .first();
  const total = Number(totalRow?.n) || 0;

  const { results } = await env.DB.prepare(
    `SELECT key, key_flat, status, type, batch, days, start_mode, created_at, activated_at,
            expires_at, max_devices, note, used_count, last_used_at
       FROM licenses ${where} ORDER BY id DESC LIMIT ?${binds.length + 1} OFFSET ?${binds.length + 2}`
  )
    .bind(...binds, size, offset)
    .all();

  const items = [];
  for (const r of results || []) {
    const devs = await devicesOf(env, r.key_flat);
    items.push(licenseView(r, devs.length, countOnline(devs)));
  }

  return json({ ok: true, total, page, size, items });
}

// 单张卡操作：enable / disable / extend / permanent / note / devices / reset_devices / type / batch
async function applyUpdate(env, flatKey, action, body = {}) {
  const lic = await loadLicense(env, flatKey);
  if (!lic) return { error: "not_found", message: "卡密不存在" };

  const days = Number(lic.days) || 0;
  const activated = Boolean(lic.activated_at);

  if (action === "enable" || action === "disable") {
    await env.DB.prepare(`UPDATE licenses SET status = ?1 WHERE key_flat = ?2`)
      .bind(action === "enable" ? 1 : 0, flatKey)
      .run();
    return { ok: true };
  }

  if (action === "permanent") {
    if (lic.start_mode === "activation" && !activated) {
      await env.DB.prepare(
        `UPDATE licenses SET days = 0, expires_at = NULL, status = 1 WHERE key_flat = ?1`
      )
        .bind(flatKey)
        .run();
    } else {
      await env.DB.prepare(`UPDATE licenses SET expires_at = NULL, days = 0, status = 1 WHERE key_flat = ?1`)
        .bind(flatKey)
        .run();
    }
    return { ok: true, permanent: true };
  }

  if (action === "extend" || action === "renew") {
    const add = clamp(body?.days ?? 30, 1, 3650);

    // 永久卡不用延
    if (days === 0 && !lic.expires_at) {
      return { ok: true, permanent: true, unchanged: true };
    }

    const nextDays = days + add;

    // 首次使用计时且还没激活：只加时长，到期时间仍然留空
    if (lic.start_mode === "activation" && !activated) {
      await env.DB.prepare(`UPDATE licenses SET days = ?1, status = 1 WHERE key_flat = ?2`)
        .bind(nextDays, flatKey)
        .run();
      return { ok: true, days: nextDays, pending: true };
    }

    const base =
      lic.expires_at && new Date(lic.expires_at).getTime() > Date.now()
        ? new Date(lic.expires_at).getTime()
        : Date.now();
    const next = new Date(base + add * 86400000).toISOString();

    await env.DB.prepare(
      `UPDATE licenses SET expires_at = ?1, days = ?2, status = 1 WHERE key_flat = ?3`
    )
      .bind(next, nextDays, flatKey)
      .run();

    return { ok: true, expire: next, days: nextDays };
  }

  if (action === "note") {
    const note = String(body?.note || "").trim().slice(0, 100);
    await env.DB.prepare(`UPDATE licenses SET note = ?1 WHERE key_flat = ?2`)
      .bind(note || null, flatKey)
      .run();
    return { ok: true, note };
  }

  if (action === "type") {
    const type = String(body?.type || "").trim().slice(0, 20);
    await env.DB.prepare(`UPDATE licenses SET type = ?1 WHERE key_flat = ?2`)
      .bind(type || null, flatKey)
      .run();
    return { ok: true, type };
  }

  if (action === "batch") {
    const batch = String(body?.batch || "").trim().slice(0, 24);
    await env.DB.prepare(`UPDATE licenses SET batch = ?1 WHERE key_flat = ?2`)
      .bind(batch || null, flatKey)
      .run();
    return { ok: true, batch };
  }

  if (action === "devices") {
    const max = clamp(body?.maxDevices ?? 1, 1, 20);
    await env.DB.prepare(`UPDATE licenses SET max_devices = ?1 WHERE key_flat = ?2`)
      .bind(max, flatKey)
      .run();
    return { ok: true, max_devices: max };
  }

  if (action === "reset_devices") {
    await env.DB.prepare(`DELETE FROM devices WHERE key_flat = ?1`).bind(flatKey).run();
    return { ok: true, devices: 0 };
  }

  if (action === "unbind_device") {
    const device = String(body?.device || "").trim();
    if (!device) return { error: "bad_device" };
    await env.DB.prepare(`DELETE FROM devices WHERE key_flat = ?1 AND device = ?2`)
      .bind(flatKey, device)
      .run();
    return { ok: true };
  }

  return { error: "bad_action" };
}

async function apiUpdateKey(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const body = await request.json().catch(() => null);
  const flatKey = normalizeKey(body?.key);
  if (!flatKey) return json({ error: "bad_key" }, 400);

  const out = await applyUpdate(env, flatKey, String(body?.action || ""), body);
  if (out.error) {
    return json({ error: out.error, message: out.message || "操作失败" }, out.error === "not_found" ? 404 : 400);
  }
  return json(out);
}

// 批量操作：enable / disable / extend / delete
async function apiBatch(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const body = await request.json().catch(() => null);
  const action = String(body?.action || "");
  const keys = Array.isArray(body?.keys) ? body.keys.slice(0, 200) : [];
  if (!keys.length) return json({ error: "no_keys", message: "没选卡密" }, 400);

  let done = 0;
  let failed = 0;

  for (const k of keys) {
    const flat = normalizeKey(k);
    if (!flat) {
      failed++;
      continue;
    }

    if (action === "delete") {
      await env.DB.prepare(`DELETE FROM devices WHERE key_flat = ?1`).bind(flat).run();
      const r = await env.DB.prepare(`DELETE FROM licenses WHERE key_flat = ?1`).bind(flat).run();
      if ((r?.meta?.changes || 0) > 0) done++;
      else failed++;
      continue;
    }

    const out = await applyUpdate(env, flat, action, { days: body?.days ?? 30 });
    if (out && out.error) failed++;
    else done++;
  }

  return json({ ok: true, action, done, failed });
}

async function apiDeleteKey(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const body = await request.json().catch(() => null);
  const keys = Array.isArray(body?.keys) ? body.keys.slice(0, 200) : [body?.key];

  let deleted = 0;
  for (const k of keys) {
    const flat = normalizeKey(k);
    if (!flat) continue;
    await env.DB.prepare(`DELETE FROM devices WHERE key_flat = ?1`).bind(flat).run();
    const r = await env.DB.prepare(`DELETE FROM licenses WHERE key_flat = ?1`).bind(flat).run();
    deleted += (r?.meta?.changes || 0) > 0 ? 1 : 0;
  }

  return json({ ok: true, deleted });
}

async function apiStats(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const now = nowIso();
  const cutoff = new Date(Date.now() - 86400000).toISOString();
  const onlineCutoff = new Date(Date.now() - ONLINE_WINDOW).toISOString();

  const one = async (sql, ...binds) => {
    const row = await env.DB.prepare(sql).bind(...binds).first();
    return Number(row?.n) || 0;
  };

  const total = await one(`SELECT COUNT(*) AS n FROM licenses`);
  const valid = await one(
    `SELECT COUNT(*) AS n FROM licenses WHERE status = 1 AND (expires_at IS NULL OR expires_at > ?1)`,
    now
  );
  const pending = await one(
    `SELECT COUNT(*) AS n FROM licenses WHERE status = 1 AND start_mode = 'activation' AND activated_at IS NULL AND days > 0`
  );
  const expired = await one(
    `SELECT COUNT(*) AS n FROM licenses WHERE expires_at IS NOT NULL AND expires_at <= ?1`,
    now
  );
  const banned = await one(`SELECT COUNT(*) AS n FROM licenses WHERE status = 0`);
  const devices = await one(`SELECT COUNT(*) AS n FROM devices`);
  const online = await one(`SELECT COUNT(*) AS n FROM devices WHERE last_seen > ?1`, onlineCutoff);
  const verify24 = await one(
    `SELECT COUNT(*) AS n FROM logs WHERE action = 'verify' AND created_at > ?1`,
    cutoff
  );
  const fail24 = await one(
    `SELECT COUNT(*) AS n FROM logs WHERE action = 'verify_fail' AND created_at > ?1`,
    cutoff
  );

  const { results: typeRows } = await env.DB.prepare(
    `SELECT COALESCE(NULLIF(type, ''), '未分类') AS type, COUNT(*) AS n FROM licenses GROUP BY type ORDER BY n DESC`
  ).all();

  return json({
    ok: true,
    total,
    valid,
    pending,
    expired,
    banned,
    devices,
    online,
    verify_24h: verify24,
    fail_24h: fail24,
    types: (typeRows || []).map((r) => ({ type: r.type, count: Number(r.n) || 0 })),
  });
}

async function apiLogs(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const url = new URL(request.url);
  const key = normalizeKey(url.searchParams.get("key"));
  const action = url.searchParams.get("action") || "";
  const limit = clamp(url.searchParams.get("limit") ?? 100, 1, 300);

  const conds = [];
  const binds = [];
  if (key) {
    binds.push("%" + formatKey(key) + "%");
    conds.push(`key LIKE ?${binds.length}`);
  }
  if (action) {
    binds.push(action);
    conds.push(`action = ?${binds.length}`);
  }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";

  const { results } = await env.DB.prepare(
    `SELECT key, device, action, code, ip, created_at FROM logs ${where} ORDER BY id DESC LIMIT ?${binds.length + 1}`
  )
    .bind(...binds, limit)
    .all();

  return json({ ok: true, items: results || [] });
}

async function apiDevices(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const url = new URL(request.url);
  const flatKey = normalizeKey(url.searchParams.get("key"));
  if (!flatKey) return json({ error: "bad_key" }, 400);

  const devices = await devicesOf(env, flatKey);
  const cutoff = Date.now() - ONLINE_WINDOW;

  return json({
    ok: true,
    items: devices.map((d) => ({
      device: d.device,
      first_seen: d.first_seen,
      last_seen: d.last_seen,
      ip: d.ip || "",
      ua: d.ua || "",
      online: new Date(d.last_seen).getTime() > cutoff,
    })),
  });
}

async function apiExportKeys(request, env) {
  const { res } = await requireAdmin(request, env);
  if (res) return res;

  const url = new URL(request.url);
  const q = normalizeKey(url.searchParams.get("q"));
  const status = url.searchParams.get("status") || "";
  const type = url.searchParams.get("type") || "";
  const now = nowIso();

  const conds = [];
  const binds = [];
  if (q) {
    binds.push("%" + q + "%");
    conds.push(`key_flat LIKE ?${binds.length}`);
  }
  if (type) {
    binds.push(type);
    conds.push(`type = ?${binds.length}`);
  }
  if (status === "valid") {
    binds.push(now);
    conds.push(`status = 1 AND (expires_at IS NULL OR expires_at > ?${binds.length})`);
  } else if (status === "pending") {
    conds.push(`status = 1 AND start_mode = 'activation' AND activated_at IS NULL AND days > 0`);
  } else if (status === "expired") {
    binds.push(now);
    conds.push(`expires_at IS NOT NULL AND expires_at <= ?${binds.length}`);
  } else if (status === "banned") {
    conds.push(`status = 0`);
  }
  const where = conds.length ? "WHERE " + conds.join(" AND ") : "";

  const { results } = await env.DB.prepare(
    `SELECT key, status, type, batch, days, start_mode, created_at, activated_at, expires_at,
            max_devices, note, used_count
       FROM licenses ${where} ORDER BY id DESC LIMIT 5000`
  )
    .bind(...binds)
    .all();

  const esc = (v) => {
    const s = String(v === null || v === undefined ? "" : v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };

  const header = [
    "卡密", "状态", "类型", "批次", "时长(天)", "计时方式", "创建时间", "激活时间",
    "到期时间", "设备上限", "验证次数", "备注",
  ];

  const lines = [header.join(",")];
  for (const r of results || []) {
    const state = licenseState(r);
    const stateText =
      state === "valid" ? "有效" : state === "pending" ? "未激活" : state === "expired" ? "已过期" : "已禁用";
    lines.push(
      [
        r.key,
        stateText,
        r.type || "",
        r.batch || "",
        Number(r.days) || 0,
        r.start_mode === "activation" ? "首次使用" : "创建时",
        r.created_at || "",
        r.activated_at || "",
        r.expires_at || "",
        r.max_devices || 1,
        r.used_count || 0,
        r.note || "",
      ]
        .map(esc)
        .join(",")
    );
  }

  const csv = "\uFEFF" + lines.join("\r\n") + "\r\n";
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="keys-${Date.now()}.csv"`,
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
    },
  });
}

async function apiChangePassword(request, env) {
  const admin = await currentAdmin(request, env);
  if (!admin) return json({ error: "unauthorized" }, 401);

  const body = await request.json().catch(() => null);
  const current = String(body?.current || "");
  const next = String(body?.next || "");
  if (next.length < 8) return json({ error: "weak", message: "新密码至少 8 位" }, 400);

  const row = await env.DB.prepare(`SELECT salt, hash FROM admins WHERE id = ?1`)
    .bind(admin.id)
    .first();
  if (!row) return json({ error: "not_found" }, 404);

  const hash = await hashPassword(current, row.salt);
  if (!safeEqual(hash, row.hash)) {
    return json({ error: "bad_password", message: "当前密码不对" }, 401);
  }

  const salt = randomHex(16);
  const newHash = await hashPassword(next, salt);
  await env.DB.prepare(`UPDATE admins SET salt = ?1, hash = ?2 WHERE id = ?3`)
    .bind(salt, newHash, admin.id)
    .run();
  await env.DB.prepare(`DELETE FROM sessions WHERE admin_id = ?1`).bind(admin.id).run();

  return json({ ok: true });
}

/* ---------- 限流 ---------- */

const memRate = new Map();

function rateLimited(retryAfter) {
  return json(
    {
      ok: false,
      error: "rate_limited",
      code: "rate_limited",
      message: `请求太频繁，请 ${retryAfter} 秒后再试`,
      retry_after: retryAfter,
    },
    429,
    { "Retry-After": String(retryAfter) }
  );
}

function memRateHit(bucket, limit) {
  const win = Math.floor(Date.now() / RATE_WINDOW);
  let rec = memRate.get(bucket);

  if (!rec || rec.win !== win) {
    rec = { win, count: 0 };
    memRate.set(bucket, rec);

    // 简单的过期清理，防止 Map 无限膨胀
    if (memRate.size > 20000) {
      for (const [k, v] of memRate) {
        if (v.win !== win) memRate.delete(k);
      }
    }
  }

  rec.count++;
  if (rec.count > limit) {
    const retryAfter = Math.max(1, Math.ceil(((win + 1) * RATE_WINDOW - Date.now()) / 1000));
    return { ok: false, retryAfter };
  }
  return { ok: true };
}

// 用 D1 记录每个 IP 每分钟的请求数；表不存在时自动跳过（只保留内存限流）
async function dbRateHit(env, bucket, ip, limit) {
  const winStart = Math.floor(Date.now() / RATE_WINDOW) * RATE_WINDOW;
  try {
    await env.DB.prepare(
      `INSERT INTO rate_limits (bucket, ip, window_start, count) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(bucket, ip) DO UPDATE SET
         count = CASE WHEN window_start = excluded.window_start THEN count + 1 ELSE 1 END,
         window_start = excluded.window_start`
    )
      .bind(bucket, ip, winStart)
      .run();

    const row = await env.DB.prepare(
      `SELECT count, window_start FROM rate_limits WHERE bucket = ?1 AND ip = ?2`
    )
      .bind(bucket, ip)
      .first();

    const count = Number(row?.count) || 0;
    const start = Number(row?.window_start) || winStart;

    if (count > limit) {
      const retryAfter = Math.max(1, Math.ceil((start + RATE_WINDOW - Date.now()) / 1000));
      return { ok: false, retryAfter };
    }

    // 偶尔清掉过期窗口，保持表很小
    if (Math.random() < 0.02) {
      try {
        await env.DB.prepare(`DELETE FROM rate_limits WHERE window_start < ?1`)
          .bind(winStart - 5 * RATE_WINDOW)
          .run();
      } catch {
        /* 忽略 */
      }
    }

    return { ok: true };
  } catch {
    // 表不存在或数据库异常：不拦，交给上层兜底
    return { ok: true };
  }
}

/* ---------- 路由 ---------- */

const ROUTES = {
  "POST verify": apiVerify,
  "POST heartbeat": apiHeartbeat,
  "GET query": apiQuery,
  "POST login": login,
  "POST logout": logout,
  "GET me": me,
  "POST keys/create": apiCreateKeys,
  "GET keys": apiListKeys,
  "GET keys/export": apiExportKeys,
  "POST keys/update": apiUpdateKey,
  "POST keys/batch": apiBatch,
  "POST keys/delete": apiDeleteKey,
  "GET stats": apiStats,
  "GET logs": apiLogs,
  "GET devices": apiDevices,
  "POST password": apiChangePassword,
};

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, "").replace(/\/$/, "");

  if (path === "health") {
    return json({
      ok: true,
      service: "verify",
      db: Boolean(env.DB),
      hmac: Boolean(String(env.HMAC_SECRET || "").trim()),
      time: nowIso(),
    });
  }

  const key = `${request.method} ${path}`;
  const handler = ROUTES[key];
  const ip = clientIp(request) || "unknown";
  const limit = handler ? RATE_LIMITS[key] || RATE_DEFAULT : RATE_DEFAULT;

  // 第一层：进程内计数（快，挡住绝大多数重复请求）
  const mem = memRateHit(`${key}|${ip}`, limit);
  if (!mem.ok) return rateLimited(mem.retryAfter);

  // 第二层：D1 持久计数（跨实例一致）
  if (env.DB) {
    const db = await dbRateHit(env, key, ip, limit);
    if (!db.ok) return rateLimited(db.retryAfter);
  }

  if (!handler) return json({ error: "not_found", path }, 404);

  try {
    if (env.DB) await ensureAdmin(env);
    return await handler(request, env);
  } catch (err) {
    return json({ error: "server_error", message: String(err) }, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === "/robots.txt") {
      return withSecurity(
        new Response("User-agent: *\nDisallow: /admin.html\nDisallow: /api/\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        })
      );
    }

    if (pathname === "/api" || pathname.startsWith("/api/")) {
      return withSecurity(await handleApi(request, env));
    }

    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get("Content-Type") || "";

    if (type.includes("text/html") || /\.(js|css)$/.test(pathname)) {
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-cache, must-revalidate");
      return withSecurity(new Response(res.body, { status: res.status, headers }));
    }

    return withSecurity(res);
  },
};
