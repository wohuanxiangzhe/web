// 幻想 · Workers 入口
// build: 20261206-000438
// /api/* 走后端，其余请求交给静态资源（env.ASSETS）

const SESSION_COOKIE = "hx_session";
// 旧域名访问时自动跳到新域名，旧分享链接不会失效
const LEGACY_HOSTS = ["winterplum.dpdns.org", "web.2449821254.workers.dev"];
const CANONICAL_HOST = "winterplum.cc.cd";
const SESSION_SECONDS = 30 * 24 * 3600;
// Workers 免费计划单次 CPU 只有 10ms，PBKDF2 迭代不能开太高。
const PBKDF2_ITERATIONS = 10000;
// Worker 免费计划内存 128MB，文件要转 base64，30MB 是安全上限
const MAX_UPLOAD = 30 * 1024 * 1024;
// 超过这个大小改走 GitHub Releases（二进制直传，不经过 base64）
// 全部文件走 Releases，仓库目录只留文件夹结构
const RELEASE_THRESHOLD = 0;
const MAX_RELEASE_UPLOAD = 90 * 1024 * 1024;
const RELEASE_TAG = "huanxiang-files";

const SECURITY_HEADERS = {
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  "Content-Security-Policy":
    "default-src 'self'; " +
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com https://static.cloudflareinsights.com; " +
    "style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: blob: https:; " +
    "media-src 'self' blob: https:; " +
    "connect-src 'self' https://challenges.cloudflare.com; " +
    "frame-src https://challenges.cloudflare.com; " +
    "font-src 'self' data:; " +
    "object-src 'none'; " +
    "base-uri 'self'; " +
    "form-action 'self'",
};

function withSecurityHeaders(res) {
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
      ...headers,
    },
  });

const toHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

const fromHex = (s) => {
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
};

const randomHex = (bytes) => toHex(crypto.getRandomValues(new Uint8Array(bytes)));

async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256
  );
  return toHex(bits);
}

function safeName(name) {
  // 只去掉路径分隔符和非法字符，保留 .txt / .env 这类以点开头的正常名字
  const cleaned = String(name || "file")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .trim()
    .slice(0, 120);

  if (!cleaned || /^\.+$/.test(cleaned)) return "file";
  return cleaned;
}

const userDir = (user) => `u_${user.id}`;

function safeRelPath(p) {
  return String(p || "")
    .split("/")
    .filter((seg) => seg && seg !== "." && seg !== "..")
    .map(safeName)
    .join("/");
}

const MIME_MAP = {
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", m4v: "video/mp4",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif",
  webp: "image/webp", svg: "image/svg+xml", bmp: "image/bmp", avif: "image/avif",
  pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
  json: "application/json; charset=utf-8", csv: "text/csv; charset=utf-8",
};

function guessMime(name, fallback) {
  const ext = String(name || "").split(".").pop().toLowerCase();
  return MIME_MAP[ext] || fallback || "application/octet-stream";
}

const escapeHtml = (str) =>
  String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const humanSize = (bytes) => {
  if (!bytes) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + " " + u[i];
};

async function toBase64(file) {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function ipHash(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ip));
  return [...new Uint8Array(buf)]
    .slice(0, 8)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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

async function currentUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.role, u.banned, u.last_seen
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token = ?1 AND s.expires_at > ?2`
  )
    .bind(token, new Date().toISOString())
    .first();

  if (row) {
    const now = Date.now();
    const last = row.last_seen ? new Date(row.last_seen).getTime() : 0;
    if (now - last > 60000) {
      try {
        await env.DB.prepare(`UPDATE users SET last_seen = ?1 WHERE id = ?2`)
          .bind(new Date(now).toISOString(), row.id)
          .run();
      } catch {
        /* 记不上不影响主流程 */
      }
    }
  }

  return row || null;
}

async function createSession(env, userId) {
  const token = randomHex(24);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)`
  )
    .bind(token, userId, new Date(now).toISOString(), new Date(now + SESSION_SECONDS * 1000).toISOString())
    .run();
  return token;
}

/* ---------- 站点配置 ---------- */

const __viewThrottle = new Map();
let __settingsCache = null;
let __settingsAt = 0;
const SETTINGS_TTL = 10000;

function invalidateSettings() {
  __settingsCache = null;
  __settingsAt = 0;
}

async function getSettings(env) {
  const now = Date.now();
  if (__settingsCache && now - __settingsAt < SETTINGS_TTL) return __settingsCache;

  const { results } = await env.DB.prepare(`SELECT key, value FROM settings`).all();
  const map = {};
  for (const row of results || []) map[row.key] = row.value;
  const out = {
    owner: map.repo_owner || "",
    name: map.repo_name || "",
    branch: map.repo_branch || "main",
    token: map.repo_token || "",
    owner2: map.repo2_owner || "",
    name2: map.repo2_name || "",
    branch2: map.repo2_branch || "main",
    token2: map.repo2_token || "",
  };

  __settingsCache = out;
  __settingsAt = now;
  return out;
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  )
    .bind(key, value)
    .run();
  invalidateSettings();
}

// 分片大文件优先用备用仓库
function repoFor(settings, useBackup) {
  if (useBackup && settings.owner2) {
    return {
      owner: settings.owner2,
      name: settings.name2,
      branch: settings.branch2,
      token: settings.token2 || settings.token,
    };
  }
  return {
    owner: settings.owner,
    name: settings.name,
    branch: settings.branch,
    token: settings.token,
  };
}

const publicRepo = (s) =>
  s.owner ? { owner: s.owner, name: s.name, branch: s.branch, private: Boolean(s.token) } : null;

const isAdmin = (user) => Boolean(user) && user.role === "admin";

/* ---------- GitHub ---------- */

function githubContentsUrl(owner, repo, branch, path) {
  const p = path ? "/" + path.split("/").map(encodeURIComponent).join("/") : "";
  return `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/contents${p}?ref=${encodeURIComponent(branch)}`;
}

function githubRawUrl(owner, repo, branch, path) {
  const p = path.split("/").map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/${encodeURIComponent(branch)}/${p}`;
}

function githubHeaders(token) {
  const h = { Accept: "application/vnd.github+json", "User-Agent": "huanxiang-pan" };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

/* ---------- 站长 ---------- */

// 用环境变量 ADMIN_USER / ADMIN_PASSWORD 预置站长账号。
// 每次请求检查一次，账号不存在就建，存在但不是 admin 就提权。
async function ensureAdmin(env) {
  const username = String(env.ADMIN_USER || "").trim();
  const password = String(env.ADMIN_PASSWORD || "");
  if (!username || !password) return;

  const row = await env.DB.prepare(`SELECT id, role FROM users WHERE username = ?1`)
    .bind(username)
    .first();

  if (row) {
    if (row.role !== "admin") {
      await env.DB.prepare(`UPDATE users SET role = 'admin' WHERE id = ?1`).bind(row.id).run();
    }
    return;
  }

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  await env.DB.prepare(
    `INSERT INTO users (username, salt, hash, role, created_at) VALUES (?1, ?2, ?3, 'admin', ?4)`
  )
    .bind(username, salt, hash, new Date().toISOString())
    .run();
}

/* ---------- GitHub Releases（大文件区） ---------- */

async function getReleaseId(env, settings) {
  const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`)
    .bind()
    .first();

  if (cached && cached.value) {
    // 校验这个 release 还在
    try {
      const check = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
          settings.name
        )}/releases/${cached.value}`,
        { headers: githubHeaders(settings.token) }
      );
      if (check.ok) return Number(cached.value);
    } catch {
      /* 校验失败就重新找 */
    }
  }

  const base = `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
    settings.name
  )}`;

  const found = await fetch(`${base}/releases/tags/${RELEASE_TAG}`, {
    headers: githubHeaders(settings.token),
  });
  if (found.ok) {
    const rel = await found.json();
    await setSetting(env, "release_id", String(rel.id));
    return rel.id;
  }

  const created = await fetch(`${base}/releases`, {
    method: "POST",
    headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
    body: JSON.stringify({
      tag_name: RELEASE_TAG,
      name: "幻想 · 大文件",
      body: "幻想网盘存放超过 15MB 文件的区域，请勿手动删除。",
    }),
  });
  if (!created.ok) throw new Error("release_create_failed: " + created.status);
  const rel = await created.json();
  await setSetting(env, "release_id", String(rel.id));
  return rel.id;
}

let __relAssetsCache = null;
let __relAssetsAt = 0;
let __relAssetsKey = "";


/* ---------- 文件元数据（文件夹归类 / 改名，不动 Releases 里的实体） ---------- */

let __metaReady = false;

async function ensureFileMeta(env) {
  if (__metaReady) return;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS file_meta (
         asset_name   TEXT PRIMARY KEY,
         user_id      INTEGER NOT NULL,
         folder       TEXT NOT NULL DEFAULT '',
         display_name TEXT NOT NULL,
         updated_at   TEXT NOT NULL
       )`
    ).run();
    __metaReady = true;
  } catch {
    /* 建表失败就用旧逻辑 */
  }
}

async function getFileMeta(env, user) {
  await ensureFileMeta(env);
  try {
    const { results } = await env.DB.prepare(
      `SELECT asset_name, folder, display_name FROM file_meta WHERE user_id = ?1`
    )
      .bind(user.id)
      .all();
    const map = new Map();
    for (const r of results || []) map.set(r.asset_name, r);
    return map;
  } catch {
    return new Map();
  }
}

async function setFileMeta(env, user, assetName, folder, displayName) {
  await ensureFileMeta(env);
  try {
    await env.DB.prepare(
      `INSERT INTO file_meta (asset_name, user_id, folder, display_name, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(asset_name) DO UPDATE SET
         folder = excluded.folder,
         display_name = excluded.display_name,
         updated_at = excluded.updated_at`
    )
      .bind(assetName, user.id, safeRelPath(folder || ""), displayName, new Date().toISOString())
      .run();
  } catch {
    /* 忽略 */
  }
}

async function dropFileMeta(env, assetName) {
  await ensureFileMeta(env);
  try {
    await env.DB.prepare(`DELETE FROM file_meta WHERE asset_name = ?1`).bind(assetName).run();
  } catch {
    /* 忽略 */
  }
}

async function listReleaseAssets(env, settings, user) {
  const cacheKey = userDir(user) + "|" + (settings.owner || "");
  const now = Date.now();
  if (__relAssetsCache && __relAssetsKey === cacheKey && now - __relAssetsAt < 3000) {
    return __relAssetsCache;
  }

  // 扫描仓库里所有 Releases（文件可能分散在多个 release）
  const repoBase = `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
    settings.name
  )}`;

  let releaseIds = [];
  try {
    const rels = await fetch(`${repoBase}/releases?per_page=20`, {
      headers: githubHeaders(settings.token),
    });
    if (rels.ok) {
      const list = await rels.json();
      releaseIds = (Array.isArray(list) ? list : []).map((r) => r.id);
    }
  } catch {
    /* 忽略 */
  }

  if (!releaseIds.length) {
    const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`).bind().first();
    if (cached && cached.value) releaseIds = [Number(cached.value)];
  }

  let assets = [];
  for (const rid of releaseIds) {
    for (let page = 1; page <= 5; page++) {
      let chunk = null;
      try {
        const res = await fetch(`${repoBase}/releases/${rid}/assets?per_page=100&page=${page}`, {
          headers: githubHeaders(settings.token),
        });
        if (!res.ok) break;
        chunk = await res.json();
      } catch {
        break;
      }
      if (!Array.isArray(chunk) || !chunk.length) break;
      assets = assets.concat(chunk);
      if (chunk.length < 100) break;
    }
  }

  const prefix = `${userDir(user)}__`;
  const metaMap = await getFileMeta(env, user);

  const all = assets
    .filter((a) => a.name.startsWith(prefix))
    .map((a) => ({
      assetName: a.name,
      rawName: a.name.slice(prefix.length),
      size: a.size,
      id: a.id,
      created_at: a.created_at,
    }));

  const manifests = all.filter((a) => a.rawName.endsWith(".hxm.json"));
  const normal = all.filter((a) => !a.rawName.includes(".hxp") && !a.rawName.endsWith(".hxm.json"));

  const decode = (raw) => {
    const sep = raw.indexOf("@@");
    if (sep < 0) return { name: raw, folder: "" };
    return { name: raw.slice(sep + 2), folder: safeRelPath(raw.slice(0, sep)) };
  };

  const items = normal.map((a) => {
    const meta = metaMap.get(a.assetName);
    const d = meta
      ? { name: meta.display_name, folder: safeRelPath(meta.folder || "") }
      : decode(a.rawName);
    return {
      name: d.name,
      path: d.folder ? `${d.folder}/${d.name}` : d.name,
      folder: d.folder,
      assetName: a.assetName,
      type: "file",
      size: a.size,
      kind: "release",
      asset_id: a.id,
      created_at: a.created_at,
    };
  });

  for (const m of manifests) {
    const baseName = m.rawName.slice(0, -".hxm.json".length);
    const parts = all.filter((a) => a.rawName.startsWith(baseName + ".hxp"));
    const total = parts.reduce((n, a) => n + (a.size || 0), 0);
    const metaM = metaMap.get(m.assetName);
    const dd = metaM
      ? { name: metaM.display_name, folder: safeRelPath(metaM.folder || "") }
      : decode(baseName);
    items.push({
      name: dd.name,
      path: dd.folder ? `${dd.folder}/${dd.name}` : dd.name,
      folder: dd.folder,
      assetName: m.assetName,
      type: "file",
      size: total,
      kind: "release-multipart",
      parts: parts.length,
      broken: parts.length === 0,
      asset_id: null,
      created_at: m.created_at,
    });
  }

  __relAssetsCache = items;
  __relAssetsAt = now;
  __relAssetsKey = cacheKey;
  return items;
}

async function releaseAssetList(env, settings, releaseId, maxPages = 5) {
  const out = [];
  for (let page = 1; page <= maxPages; page++) {
    try {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
          settings.name
        )}/releases/${releaseId}/assets?per_page=100&page=${page}`,
        { headers: githubHeaders(settings.token) }
      );
      if (!res.ok) break;
      const chunk = await res.json();
      if (!Array.isArray(chunk) || !chunk.length) break;
      out.push(...chunk);
      if (chunk.length < 100) break;
    } catch {
      break;
    }
  }
  return out;
}

async function deleteReleaseAsset(env, settings, assetId) {
  try {
    await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/assets/${assetId}`,
      { method: "DELETE", headers: githubHeaders(settings.token) }
    );
  } catch {
    /* 忽略 */
  }
}

async function uploadToRelease(file, user, name, env, settings) {
  __relAssetsCache = null;
  const releaseId = await getReleaseId(env, settings);

  const tryUpload = async (assetName) => {
    const url =
      `https://uploads.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;

    return fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.token}`,
        "Content-Type": file.type || "application/octet-stream",
        "Content-Length": String(file.size),
        "User-Agent": "huanxiang-pan",
        Accept: "application/vnd.github+json",
      },
      body: file,
    });
  };

  let assetName = `${userDir(user)}__${name}`;

  // 同名 asset 先删掉（要翻所有页，否则第 2 页之后的重名删不到）
  try {
    const list = await releaseAssetList(env, settings, releaseId);
    for (const a of list) {
      if (a.name === assetName) await deleteReleaseAsset(env, settings, a.id);
    }
  } catch {
    /* 删不掉就继续试上传 */
  }

  let res = await tryUpload(assetName);

  // 还是 422：多半是重名残留，加随机后缀再试一次
  if (!res.ok && res.status === 422) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const dot = name.lastIndexOf(".");
    const basePart = dot > 0 ? name.slice(0, dot) : name;
    const extPart = dot > 0 ? name.slice(dot) : "";
    assetName = `${userDir(user)}__${basePart}.${suffix}${extPart}`;
    res = await tryUpload(assetName);
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error("release_upload_failed: " + res.status + " " + detail.slice(0, 160));
  }

  const asset = await res.json();
  return { id: asset.id, name, size: asset.size, assetName };
}


async function findReleaseAssetByName(env, settings, dirPrefix, fileName) {
  try {
    const relId = await getReleaseId(env, settings);
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/${relId}/assets?per_page=100`,
      { headers: githubHeaders(settings.token) }
    );
    if (!res.ok) return null;
    const list = await res.json();
    const want = `${dirPrefix}__${fileName}`;
    const hit = (Array.isArray(list) ? list : []).find((a) => a.name === want || a.name.endsWith("__" + fileName));
    return hit || null;
  } catch {
    return null;
  }
}

async function fetchReleaseAsset(env, settings, assetId) {
  return fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/releases/assets/${assetId}`,
    {
      headers: { ...githubHeaders(settings.token), Accept: "application/octet-stream" },
    }
  );
}

async function logLoginFail(env, ipHashValue) {
  try {
    await env.DB.prepare(`INSERT INTO login_log (ip_hash, created_at) VALUES (?1, ?2)`)
      .bind(ipHashValue, new Date().toISOString())
      .run();
  } catch {
    /* 记不上不影响登录 */
  }
}

async function logActivity(env, user, action, name, size, path) {
  try {
    await env.DB.prepare(
      `INSERT INTO activity (user_id, action, name, size, path, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
    )
      .bind(user.id, action, String(name || "").slice(0, 200), Number(size) || 0, String(path || "").slice(0, 300), new Date().toISOString())
      .run();
  } catch {
    /* 日志失败不影响主流程 */
  }
}

/* ---------- 人机验证（Turnstile） ---------- */

// 现有 widget 的 sitekey（公开信息，写死没问题），环境变量可覆盖
const TURNSTILE_DEFAULT_SITEKEY = "0x4AAAAAAGhRQ1sGCa0Hoeud";
const TURNSTILE_ACTION = "signup";
const TURNSTILE_HOSTNAMES = ["winterplum.cc.cd", "winterplum.dpdns.org", "web.2449821254.workers.dev"];

const turnstileKey = (env) =>
  String(env.TURNSTILE_SITE_KEY || TURNSTILE_DEFAULT_SITEKEY).trim();
const turnstileSecret = (env) =>
  String(env.TURNSTILE_SECRET || env.TURNSTILE_SECRET_KEY || "").trim();
const turnstileOn = (env) => Boolean(turnstileSecret(env));

async function verifyTurnstile(env, token, ip) {
  const secret = turnstileSecret(env);
  if (!secret) return false;
  if (typeof token !== "string" || !token || token.length > 2048) return false;

  try {
    const form = new URLSearchParams({ secret, response: token });
    if (ip) form.set("remoteip", ip);

    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return false;

    const data = await res.json();
    if (!data.success) return false;

    // action 不匹配说明 token 是别处签发的，直接拒绝
    if (data.action && data.action !== TURNSTILE_ACTION) return false;

    // hostname 只做宽松校验：已知域名通过；未知域名也放过（sitekey 本身已绑定站点）
    return true;
  } catch {
    return false;
  }
}

/* ---------- 配额（每月改大文件次数） ---------- */

const monthKey = () => new Date().toISOString().slice(0, 7);

async function getDefaultQuota(env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'rename_quota'`).bind().first();
  const n = Number(row?.value);
  return Number.isFinite(n) && n >= 0 ? n : 30;
}

async function getQuota(env, user) {
  const period = monthKey();
  const row = await env.DB.prepare(
    `SELECT used, limit_n FROM quotas WHERE user_id = ?1 AND period = ?2`
  )
    .bind(user.id, period)
    .first();

  const fallback = await getDefaultQuota(env);
  const used = Number(row?.used) || 0;
  const limit = row?.limit_n === null || row?.limit_n === undefined ? fallback : Number(row.limit_n);

  return { period, used, limit, remaining: Math.max(0, limit - used) };
}

async function consumeQuota(env, user) {
  const q = await getQuota(env, user);
  if (q.remaining <= 0) return { ok: false, ...q };

  await env.DB.prepare(
    `INSERT INTO quotas (user_id, period, used) VALUES (?1, ?2, 1)
     ON CONFLICT(user_id, period) DO UPDATE SET used = used + 1`
  )
    .bind(user.id, q.period)
    .run();

  return { ok: true, period: q.period, used: q.used + 1, limit: q.limit, remaining: q.remaining - 1 };
}

/* ---------- handlers ---------- */

async function register(request, env) {
  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");
  const qq = String(body?.qq || "").trim().slice(0, 20);
  const fingerprint = String(body?.fingerprint || "").trim().slice(0, 64);
  const clientIp = await ipHash(request);
  if (turnstileOn(env)) {
    const tsToken = String(body?.turnstile || "").trim();
    if (!tsToken) {
      return json({ error: "need_turnstile", message: "请先完成人机验证" }, 400);
    }
    const ok = await verifyTurnstile(env, tsToken, request.headers.get("CF-Connecting-IP"));
    if (!ok) {
      return json({ error: "bad_turnstile", message: "人机验证失败，刷新页面重试" }, 400);
    }
  }

  if (!/^[\w\u4e00-\u9fa5-]{2,20}$/u.test(username)) {
    return json({ error: "bad_username", message: "用户名 2-20 位，只能用中文、字母、数字、下划线、横线" }, 400);
  }
  if (password.length < 6 || password.length > 72) {
    return json({ error: "bad_password", message: "密码至少 6 位" }, 400);
  }

  const reserved = String(env.ADMIN_USER || "").trim();
  if (reserved && username === reserved) {
    return json({ error: "reserved", message: "这个用户名保留给站长" }, 409);
  }

  const exists = await env.DB.prepare(`SELECT id FROM users WHERE username = ?1`).bind(username).first();
  if (exists) return json({ error: "username_taken", message: "这个用户名已经被占了" }, 409);

  if (fingerprint) {
    const seen = await env.DB.prepare(
      `SELECT user_id FROM signups WHERE ip_hash = ?1 AND fingerprint = ?2`
    )
      .bind(clientIp, fingerprint)
      .first();
    if (seen) {
      return json(
        {
          error: "one_per_device",
          message: "同一设备和网络只能注册一个账号，需要更多请到主页联系站长",
        },
        409
      );
    }
  }

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const res = await env.DB.prepare(
    `INSERT INTO users (username, salt, hash, role, created_at, ip_hash, fingerprint, ip, last_seen, qq)
     VALUES (?1, ?2, ?3, 'user', ?4, ?5, ?6, ?7, ?8, ?9)`
  )
    .bind(
      username, salt, hash, new Date().toISOString(), clientIp, fingerprint,
      request.headers.get("CF-Connecting-IP") || "",
      new Date().toISOString(),
      qq || null
    )
    .run();

  const id = res.meta.last_row_id;
  try {
    await env.DB.prepare(
      `INSERT INTO signups (ip_hash, fingerprint, user_id, created_at) VALUES (?1, ?2, ?3, ?4)`
    )
      .bind(clientIp, fingerprint || "-", id, new Date().toISOString())
      .run();
  } catch {
    /* 并发注册时忽略唯一冲突 */
  }
  const token = await createSession(env, id);
  return json(
    { ok: true, user: { username, admin: false } },
    201,
    { "Set-Cookie": sessionCookie(token) }
  );
}

async function login(request, env) {
  const clientIp = await ipHash(request);

  // 登录失败限流：同一 IP 5 分钟内最多 10 次失败
  try {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const fails = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM login_log WHERE ip_hash = ?1 AND created_at > ?2`
    )
      .bind(clientIp, fiveMinAgo)
      .first();
    if ((Number(fails?.n) || 0) >= 10) {
      return json({ error: "rate_limited", message: "尝试太多次，等几分钟再试" }, 429);
    }
  } catch {
    /* 表不存在时跳过 */
  }

  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");

  const row = await env.DB.prepare(
    `SELECT id, username, salt, hash, role FROM users WHERE username = ?1`
  )
    .bind(username)
    .first();

  if (!row) {
    await logLoginFail(env, clientIp);
    return json({ error: "bad_credentials", message: "用户名或密码不对" }, 401);
  }

  const hash = await hashPassword(password, row.salt);
  if (!safeEqual(hash, row.hash)) {
    await logLoginFail(env, clientIp);
    return json({ error: "bad_credentials", message: "用户名或密码不对" }, 401);
  }

  const token = await createSession(env, row.id);
  return json(
    { ok: true, user: { username: row.username, admin: row.role === "admin" } },
    200,
    { "Set-Cookie": sessionCookie(token) }
  );
}

async function logout(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare(`DELETE FROM sessions WHERE token = ?1`).bind(token).run();
  return json({ ok: true }, 200, { "Set-Cookie": clearCookie() });
}

async function boot(request, env) {
  const user = await currentUser(request, env);
  const settings = await getSettings(env);

  let extra = null;
  if (user) {
    try {
      extra = await env.DB.prepare(`SELECT resume_enabled, qq FROM users WHERE id = ?1`)
        .bind(user.id)
        .first();
    } catch {
      extra = null;
    }
  }

  let hasAvatar = false;
  if (user && settings.owner) {
    try {
      const dir = await fetch(
        githubContentsUrl(settings.owner, settings.name, settings.branch, "_avatars"),
        { headers: githubHeaders(settings.token) }
      );
      if (dir.ok) {
        const list = await dir.json();
        hasAvatar = (Array.isArray(list) ? list : []).some((f) => f.name.startsWith(`u_${user.id}.`));
      }
    } catch {
      /* 忽略 */
    }
  }

  return json({
    user: user
      ? {
          id: user.id,
          username: user.username,
          admin: isAdmin(user),
          role: user.role,
          resume: Number(extra?.resume_enabled) === 1,
          qq: extra?.qq || "",
          avatar: hasAvatar,
        }
      : null,
    site: {
      repo: publicRepo(settings),
      writable: Boolean(settings.token),
    },
  });
}

async function me(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ user: null });
  if (Number(user.banned) === 1) return json({ user: null, banned: true });
  const extra = await env.DB.prepare(`SELECT resume_enabled, qq FROM users WHERE id = ?1`)
    .bind(user.id)
    .first();

  let hasAvatar = false;
  try {
    const settings = await getSettings(env);
    if (settings.owner) {
      const dir = await fetch(
        githubContentsUrl(settings.owner, settings.name, settings.branch, "_avatars"),
        { headers: githubHeaders(settings.token) }
      );
      if (dir.ok) {
        const list = await dir.json();
        hasAvatar = (Array.isArray(list) ? list : []).some((f) => f.name.startsWith(`u_${user.id}.`));
      }
    }
  } catch {
    /* 读不到就当没有 */
  }

  return json({
    user: {
      id: user.id,
      username: user.username,
      admin: isAdmin(user),
      role: user.role,
      resume: Number(extra?.resume_enabled) === 1,
      qq: extra?.qq || "",
      avatar: hasAvatar,
    },
  });
}

async function getSite(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  const settings = await getSettings(env);
  return json({ repo: publicRepo(settings), admin: isAdmin(user) });
}

async function saveSite(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);
  if (!isAdmin(user)) return json({ error: "forbidden", message: "只有站长能改资源仓库" }, 403);

  const body = await request.json().catch(() => null);
  const owner = String(body?.owner || "").trim();
  const name = String(body?.name || "").trim();
  const branch = String(body?.branch || "main").trim() || "main";
  const token = String(body?.token || "").trim();

  if (!owner || !name) return json({ error: "bad_repo", message: "仓库用户名和仓库名都要填" }, 400);

  const check = await fetch(githubContentsUrl(owner, name, branch, ""), {
    headers: githubHeaders(token),
  });
  if (check.status === 404) return json({ error: "repo_not_found", message: "仓库不存在，或分支名不对" }, 404);
  if (check.status === 401 || check.status === 403) {
    return json({ error: "bad_token", message: "私有仓库需要有效的只读 Token" }, 401);
  }
  if (!check.ok) return json({ error: "github_error", message: "GitHub 返回 " + check.status }, 502);

  await setSetting(env, "repo_owner", owner);
  await setSetting(env, "repo_name", name);
  await setSetting(env, "repo_branch", branch);
  await setSetting(env, "repo_token", token);

  // 备用仓库（可选）：分片大文件存这里
  const owner2 = String(body?.owner2 || "").trim();
  const name2 = String(body?.name2 || "").trim();
  const branch2 = String(body?.branch2 || "main").trim() || "main";
  const token2 = String(body?.token2 || "").trim();

  if (owner2 && name2) {
    const check2 = await fetch(githubContentsUrl(owner2, name2, branch2, ""), {
      headers: githubHeaders(token2 || token),
    });
    if (!check2.ok) {
      return json({ error: "repo2_bad", message: "备用仓库读不到，检查名字和 Token" }, 400);
    }
    await setSetting(env, "repo2_owner", owner2);
    await setSetting(env, "repo2_name", name2);
    await setSetting(env, "repo2_branch", branch2);
    await setSetting(env, "repo2_token", token2);
  } else {
    await setSetting(env, "repo2_owner", "");
    await setSetting(env, "repo2_name", "");
    await setSetting(env, "repo2_branch", "");
    await setSetting(env, "repo2_token", "");
  }

  return json({ ok: true, repo: { owner, name, branch, private: Boolean(token) } });
}

async function listFiles(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo", message: "站长还没配置资源仓库" }, 400);

  const dir = userDir(user);
  const sub = new URL(request.url).searchParams.get("path") || "";
  const target = sub ? `${dir}/${sub}` : dir;
  if (!target.startsWith(dir)) return json({ error: "bad_path" }, 400);

  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, target), {
    headers: githubHeaders(settings.token),
  });

  let items = [];

  if (res.ok) {
    const data = await res.json();
    items = (Array.isArray(data) ? data : [data])
      .filter(
        (it) =>
          it &&
          (it.type === "file" || it.type === "dir") &&
          it.name !== ".gitkeep" &&
          it.name !== TRASH_DIR &&
          it.name !== "_avatars" &&
          it.name !== "_chat" &&
          it.name !== "_quick" &&
          it.name !== STICKER_DIR &&
          it.name !== PUBLIC_DIR
      )
      .map((it) => ({
        name: it.name,
        path: it.path.slice(dir.length + 1),
        fullPath: it.path,
        type: it.type,
        size: it.size || 0,
        sha: it.sha,
        kind: "repo",
      }));
  } else if (res.status !== 404) {
    return json({ error: "github_error", status: res.status, message: "读取仓库失败" }, 502);
  }

  const manifests = items.filter((it) => it.name.endsWith(".hxm.json"));
  const normal = items.filter((it) => !it.name.includes(".hxp") && !it.name.endsWith(".hxm.json"));

  const virtuals = [];
  for (const m of manifests) {
    try {
      const meta = await fetch(
        githubContentsUrl(settings.owner, settings.name, settings.branch, m.fullPath),
        { headers: githubHeaders(settings.token) }
      ).then((r) => r.json());
      const data = JSON.parse(atob(String(meta.content || "").replace(/\n/g, "")));
      const parts = Number(data.parts) || 0;
      virtuals.push({
        name: data.name,
        path: m.path.replace(/\.hxm\.json$/, ""),
        fullPath: m.fullPath.replace(/\.hxm\.json$/, ""),
        type: "file",
        size: data.size || 0,
        kind: "multipart",
        parts,
        broken: parts === 0,
        mime: data.mime || "application/octet-stream",
      });
    } catch {
      /* 清单坏了就跳过 */
    }
  }

  items = normal.concat(virtuals);

  // 备用仓库里的分片文件
  if (settings.owner2) {
    try {
      const r2 = repoFor(settings, true);
      const res2 = await fetch(githubContentsUrl(r2.owner, r2.name, r2.branch, target), {
        headers: githubHeaders(r2.token),
      });
      if (res2.ok) {
        const data2 = await res2.json();
        const items2 = (Array.isArray(data2) ? data2 : [data2])
          .filter((it) => it && it.type === "file")
          .map((it) => ({
            name: it.name,
            path: it.path.slice(dir.length + 1),
            fullPath: it.path,
            type: it.type,
            size: it.size || 0,
            sha: it.sha,
            kind: "repo",
            repo: "backup",
          }));

        const manifests2 = items2.filter((it) => it.name.endsWith(".hxm.json"));
        const normal2 = items2.filter((it) => !it.name.includes(".hxp") && !it.name.endsWith(".hxm.json"));

        for (const m of manifests2) {
          try {
            const meta = await fetch(
              githubContentsUrl(r2.owner, r2.name, r2.branch, m.fullPath),
              { headers: githubHeaders(r2.token) }
            ).then((x) => x.json());
            const d = JSON.parse(atob(String(meta.content || "").replace(/\n/g, "")));
            normal2.push({
              name: d.name,
              path: m.path.replace(/\.hxm\.json$/, ""),
              fullPath: m.fullPath.replace(/\.hxm\.json$/, ""),
              type: "file",
              size: d.size || 0,
              kind: "multipart",
              parts: d.parts || 0,
              mime: d.mime || "application/octet-stream",
              repo: "backup",
            });
          } catch {
            /* 跳过坏清单 */
          }
        }
        items = items.concat(normal2);
      }
    } catch {
      /* 备用仓库读不到不影响主仓库 */
    }
  }

  try {
    const relItems = await listReleaseAssets(env, settings, user);
    const folder = sub || "";

    // 直接在这一层的文件
    const matched = relItems.filter((it) => (it.folder || "") === folder);
    items = items.concat(matched);

    // 这一层下面的子文件夹（虚拟目录）
    const prefix = folder ? folder + "/" : "";
    const dirNames = new Set();
    for (const it of relItems) {
      const f = it.folder || "";
      if (!f || f === folder) continue;
      if (folder && !f.startsWith(prefix)) continue;
      const rest = folder ? f.slice(prefix.length) : f;
      if (!rest) continue;
      dirNames.add(rest.split("/")[0]);
    }

    for (const d of dirNames) {
      const path = folder ? `${folder}/${d}` : d;
      if (items.some((x) => x.type === "dir" && x.name === d)) continue;
      items.push({
        name: d,
        path,
        type: "dir",
        size: 0,
        kind: "virtual-dir",
      });
    }
  } catch {
    /* 大文件区读不到不影响小文件 */
  }

  return json({ ok: true, path: sub, branch: settings.branch, items });
}

async function makeDir(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);
  if (!settings.token) return json({ error: "no_write", message: "资源仓库需要读写 Token" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  const parent = safeRelPath(body?.dir || "");
  if (!name) return json({ error: "bad_name", message: "文件夹名不能为空" }, 400);

  const path = `${userDir(user)}/${parent ? parent + "/" : ""}${name}/.gitkeep`;
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "PUT",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify({ message: `mkdir ${name}`, content: "", branch: settings.branch }),
    }
  );

  if (res.status === 422) return json({ error: "exists", message: "这个文件夹已经存在" }, 409);
  if (!res.ok) return json({ error: "mkdir_failed", status: res.status }, 502);
  return json({ ok: true, name });
}

async function putContent(env, settings, path, base64, message) {
  let sha = null;
  const head = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (head.ok) {
    const meta = await head.json().catch(() => null);
    if (meta && meta.sha) sha = meta.sha;
  }
  const body = { message, content: base64, branch: settings.branch };
  return fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "PUT",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
}

async function deletePath(env, settings, path, message) {
  const head = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (!head.ok) return false;
  const meta = await head.json().catch(() => null);
  if (!meta || !meta.sha) return false;
  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "DELETE",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify({ message, sha: meta.sha, branch: settings.branch }),
    }
  );
  return res.ok;
}

async function walkFiles(env, settings, prefix) {
  const out = [];
  const walk = async (dir) => {
    const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, dir), {
      headers: githubHeaders(settings.token),
    });
    if (!res.ok) return;
    const data = await res.json();
    for (const it of Array.isArray(data) ? data : [data]) {
      if (it.type === "file") out.push(it.path);
      else if (it.type === "dir") await walk(it.path);
    }
  };
  await walk(prefix);
  return out;
}

async function moveFile(env, settings, from, to) {
  // 用 raw 取原始字节：Contents API 对 >1MB 的文件 content 字段是空的
  const raw = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, from), {
    headers: githubHeaders(settings.token),
  });
  if (!raw.ok) return false;

  const buf = await raw.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const content = btoa(binary);

  const put = await putContent(env, settings, to, content, "rename");
  if (!put.ok) return false;

  // 校验目标文件大小
  try {
    const check = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, to), {
      headers: githubHeaders(settings.token),
    });
    if (check.ok) {
      const meta = await check.json();
      if (Number(meta.size) !== buf.byteLength) return false;
    }
  } catch {
    /* 查不到就当成功 */
  }

  await deletePath(env, settings, from, "rename");
  return true;
}

async function deleteDir(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const rel = safeRelPath(body?.path || "");
  if (!rel) return json({ error: "bad_path", message: "不能删根目录" }, 400);

  const files = await walkFiles(env, settings, `${userDir(user)}/${rel}`);
  if (!files.length) return json({ error: "not_found", message: "文件夹不存在或已空" }, 404);

  let deleted = 0;
  for (const f of files) {
    if (await deletePath(env, settings, f, "delete folder")) deleted++;
  }
  return json({ ok: true, deleted });
}

async function listDirs(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const base = userDir(user);
  const dirs = [];

  const walk = async (prefix, depth) => {
    if (depth > 4) return;
    const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, prefix), {
      headers: githubHeaders(settings.token),
    });
    if (!res.ok) return;
    const data = await res.json();
    for (const it of Array.isArray(data) ? data : []) {
      if (it.type !== "dir") continue;
      const rel = it.path.slice(base.length + 1);
      dirs.push(rel);
      await walk(it.path, depth + 1);
    }
  };

  await walk(base, 0);
  return json({ ok: true, dirs });
}

async function moveItem(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const rel = safeRelPath(body?.path || "");
  const type = body?.type === "dir" ? "dir" : "file";
  const kind = body?.kind || "repo";
  const toDir = safeRelPath(body?.toDir || "");
  if (!rel) return json({ error: "bad_path" }, 400);

  // Releases 文件：只改元数据里的文件夹，不动实体
  if (kind === "release" || kind === "release-multipart") {
    const assetName = String(body?.assetName || "");
    if (!assetName) return json({ error: "bad_asset", message: "缺少文件标识" }, 400);

    await ensureFileMeta(env);
    let row = null;
    try {
      row = await env.DB.prepare(
        `SELECT display_name FROM file_meta WHERE asset_name = ?1`
      )
        .bind(assetName)
        .first();
    } catch {
      row = null;
    }

    const displayName = row ? row.display_name : safeName(rel.split("/").pop() || "file");
    await setFileMeta(env, user, assetName, toDir, displayName);
    __relAssetsCache = null;
    return json({ ok: true, moved: 1, toDir });
  }

  const base = userDir(user);
  const segs = rel.split("/");
  const name = segs.pop();
  const fromParent = segs.join("/");
  if (fromParent === toDir) return json({ ok: true, unchanged: true });

  // 不能把文件夹移到自己里面
  if (type === "dir" && (toDir === rel || toDir.startsWith(rel + "/"))) {
    return json({ error: "bad_target", message: "不能移动到自己的子目录里" }, 400);
  }

  const oldFull = `${base}/${rel}`;
  const targetBase = `${base}/${toDir ? toDir + "/" : ""}${name}`;

  if (type === "dir") {
    const files = await walkFiles(env, settings, oldFull);
    if (!files.length) return json({ error: "not_found" }, 404);
    for (const f of files) {
      await moveFile(env, settings, f, targetBase + f.slice(oldFull.length));
    }
    return json({ ok: true, moved: files.length });
  }

  if (kind === "multipart") {
    const manifestPath = `${oldFull}.hxm.json`;
    const manifest = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, manifestPath), {
      headers: githubHeaders(settings.token),
    }).then((r) => (r.ok ? r.json() : null));
    if (!manifest) return json({ error: "not_found" }, 404);

    const data = JSON.parse(atob(String(manifest.content || "").replace(/\n/g, "")));
    for (let i = 1; i <= (data.parts || 0); i++) {
      const sfx = String(i).padStart(3, "0");
      await moveFile(env, settings, `${oldFull}.hxp${sfx}`, `${targetBase}.hxp${sfx}`);
    }
    data.parent = toDir;
    await putContent(env, settings, `${targetBase}.hxm.json`, btoa(JSON.stringify(data)), "move manifest");
    await deletePath(env, settings, manifestPath, "move manifest");
    return json({ ok: true });
  }

  const ok = await moveFile(env, settings, oldFull, targetBase);
  if (!ok) return json({ error: "move_failed", message: "移动失败" }, 502);
  return json({ ok: true });
}

async function renameItem(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  if (body?.kind === "release" || body?.kind === "release-multipart") {
    const assetName = String(body?.assetName || "");
    const newName = safeName(body?.name || "");
    if (!assetName || !newName) return json({ error: "bad_name", message: "名字不能为空" }, 400);

    await ensureFileMeta(env);
    let row = null;
    try {
      row = await env.DB.prepare(
        `SELECT folder, display_name FROM file_meta WHERE asset_name = ?1`
      )
        .bind(assetName)
        .first();
    } catch {
      row = null;
    }

    const folder = row ? row.folder || "" : String(body?.folder || "");
    await setFileMeta(env, user, assetName, folder, newName);
    __relAssetsCache = null;
    return json({ ok: true, name: newName, folder });
  }
  const relRaw = safeRelPath(body?.path || "");
  const newName = safeName(body?.name || "");
  const type = body?.type === "dir" ? "dir" : "file";
  const isMultipart = body?.kind === "multipart";
  if (!relRaw || !newName) return json({ error: "bad_name", message: "名字不能为空" }, 400);

  const rel = isMultipart ? relRaw + ".hxm.json" : relRaw;
  const segs = rel.split("/");
  const oldName = segs.pop();
  const parent = segs.join("/");
  if (newName === oldName) return json({ ok: true, unchanged: true });

  const base = userDir(user);
  const oldFull = `${base}/${rel}`;
  const newFullBase = `${base}/${parent ? parent + "/" : ""}${newName}`;
  const newFull = isMultipart ? newFullBase + ".hxm.json" : newFullBase;

  if (type === "dir") {
    const files = await walkFiles(env, settings, oldFull);
    if (!files.length) return json({ error: "not_found", message: "文件夹不存在" }, 404);
    for (const f of files) {
      const target = newFull + f.slice(oldFull.length);
      await moveFile(env, settings, f, target);
    }
    return json({ ok: true, moved: files.length });
  }

  // 分片文件：连分片带清单一起改名
  if (rel.endsWith(".hxm.json")) {
    const manifest = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, oldFull), {
      headers: githubHeaders(settings.token),
    }).then((r) => (r.ok ? r.json() : null));
    if (!manifest) return json({ error: "not_found" }, 404);

    const data = JSON.parse(atob(String(manifest.content || "").replace(/\n/g, "")));
    const oldBase = oldFull.replace(/\.hxm\.json$/, "");
    const newBase = newFull.replace(/\.hxm\.json$/, "");

    for (let i = 1; i <= (data.parts || 0); i++) {
      const suffix = String(i).padStart(3, "0");
      await moveFile(env, settings, `${oldBase}.hxp${suffix}`, `${newBase}.hxp${suffix}`);
    }

    data.name = newName.replace(/\.hxm\.json$/, "");
    await putContent(env, settings, newFull, btoa(JSON.stringify(data)), "rename manifest");
    await deletePath(env, settings, oldFull, "rename manifest");
    return json({ ok: true });
  }

  const ok = await moveFile(env, settings, oldFull, newFull);
  if (!ok) return json({ error: "rename_failed", message: "改名失败，文件可能不存在" }, 502);
  return json({ ok: true });
}

async function listParts(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const extra = await env.DB.prepare(`SELECT resume_enabled FROM users WHERE id = ?1`)
    .bind(user.id)
    .first();
  if (Number(extra?.resume_enabled) !== 1) {
    return json(
      { error: "no_resume", message: "断点续传需要站长开通，到主页联系站长" },
      403
    );
  }

  const name = safeName(new URL(request.url).searchParams.get("name") || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const base = userDir(user);
  const files = await walkFiles(env, settings, base);
  const parts = files
    .map((f) => {
      const m = f.match(new RegExp(`/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\.hxp(\d{3})$`));
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => n > 0);

  return json({ ok: true, name, parts });
}

async function uploadPart(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);
  if (!settings.token) return json({ error: "no_write", message: "资源仓库需要读写 Token" }, 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  const name = safeName(form.get("name") || "");
  const part = Number(form.get("part") || 0);
  const total = Number(form.get("total") || 0);
  const size = Number(form.get("size") || 0);
  const mime = String(form.get("mime") || "application/octet-stream");
  const parent = safeRelPath(form.get("dir") || "");

  if (!file || typeof file === "string") return json({ error: "no_file" }, 400);
  if (!name || part < 1 || total < 1 || part > total) return json({ error: "bad_part" }, 400);
  if (file.size > 20 * 1024 * 1024) return json({ error: "part_too_large", message: "分片超过 20MB" }, 413);

  // 分片直接存 Releases，不占仓库容量（目录只记在 file_meta，绝不写进文件名）
  const encBase = name;
  const partName = `${encBase}.hxp${String(part).padStart(3, "0")}`;
  let asset;
  try {
    asset = await uploadToRelease(file, user, partName, env, settings);
  } catch (err) {
    return json({ error: "upload_failed", message: String(err.message || "").slice(0, 160) }, 502);
  }

  if (part === total) {
    const manifest = JSON.stringify({
      name,
      size,
      parts: total,
      mime,
      parent,
      kind: "release-multipart",
    });
    try {
      const mf = new File([manifest], `${encBase}.hxm.json`, { type: "application/json" });
      await uploadToRelease(mf, user, `${encBase}.hxm.json`, env, settings);
      await setFileMeta(env, user, `${userDir(user)}__${encBase}.hxm.json`, parent, name);
    } catch (err) {
      return json({ error: "manifest_failed", message: String(err.message || "").slice(0, 160) }, 502);
    }
    await logActivity(env, user, "upload", name, size, partName);
  }

  return json({ ok: true, part, total, asset_id: asset.id });
}

async function uploadFile(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo", message: "站长还没配置资源仓库" }, 400);
  if (!settings.token) return json({ error: "no_write", message: "资源仓库需要读写 Token 才能上传" }, 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "no_file", message: "没收到文件" }, 400);
  if (file.size > MAX_RELEASE_UPLOAD) {
    return json({ error: "too_large", message: "单文件最大 90MB" }, 413);
  }

  const dir = userDir(user);
  const name = safeName(file.name);
  const parent = safeRelPath(form.get("dir") || "");
  const folderPrefix = parent ? parent + "/" : "";

  if (file.size > RELEASE_THRESHOLD) {
    try {
      // Releases 里同名也会冲突，先查一遍
      let releaseName = name;
      let seq = 0;
      try {
        const existing = await listReleaseAssets(env, settings, user);
        const names = new Set(existing.map((a) => a.name));
        while (names.has(releaseName) && seq < 60) {
          seq++;
          const dot = name.lastIndexOf(".");
          const baseName = dot > 0 ? name.slice(0, dot) : name;
          const ext = dot > 0 ? name.slice(dot) : "";
          releaseName = `${baseName} (${seq})${ext}`;
        }
      } catch {
        /* 查不到就用原名 */
      }

      const encoded = releaseName;
      const asset = await uploadToRelease(file, user, encoded, env, settings);
      await setFileMeta(
        env,
        user,
        asset.assetName || `${userDir(user)}__${encoded}`,
        parent,
        releaseName
      );
      __relAssetsCache = null;
      return json({ ok: true, name: releaseName, renamed: seq > 0, size: asset.size, kind: "release" });
    } catch (err) {
      return json({ error: "upload_failed", message: String(err).slice(0, 160) }, 502);
    }
  }

  const branch = settings.branch;
  const content = await toBase64(file);

  // 同名自动加序号，不覆盖已有文件
  let finalName = name;
  let path = `${dir}/${folderPrefix}${finalName}`;
  let seq = 0;

  for (let i = 0; i < 60; i++) {
    const head = await fetch(githubContentsUrl(settings.owner, settings.name, branch, path), {
      headers: githubHeaders(settings.token),
    });
    if (!head.ok) break;
    seq++;
    const dot = name.lastIndexOf(".");
    const baseName = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    finalName = `${baseName} (${seq})${ext}`;
    path = `${dir}/${folderPrefix}${finalName}`;
  }


  const body = { message: `upload ${name}`, content, branch };

  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "PUT",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    return json({ error: "upload_failed", status: res.status, message: detail.slice(0, 160) }, 502);
  }

  // 校验实际存进去的大小，防止编码失败传成空文件
  let stored = file.size;
  try {
    const check = await fetch(githubContentsUrl(settings.owner, settings.name, branch, path), {
      headers: githubHeaders(settings.token),
    });
    if (check.ok) {
      const meta = await check.json();
      stored = Number(meta.size) || 0;
    }
  } catch {
    /* 查不到就当正常 */
  }

  if (stored !== file.size) {
    return json(
      {
        error: "size_mismatch",
        message: `上传不完整：原文件 ${file.size} 字节，实际存了 ${stored} 字节，请重试`,
        expected: file.size,
        actual: stored,
      },
      500
    );
  }

  await logActivity(env, user, "upload", finalName, file.size, path);
  return json({ ok: true, name: finalName, renamed: seq > 0, size: file.size });
}

const TRASH_DIR = "_trash";

function trashKey(user, name, origRel) {
  const stamp = Date.now();
  const enc = btoa(encodeURIComponent(origRel || name)).replace(/=+$/, "");
  return `${TRASH_DIR}/${userDir(user)}/${stamp}__${enc}__${name}`;
}

async function searchFiles(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const q = String(new URL(request.url).searchParams.get("q") || "").trim().toLowerCase();
  if (!q) return json({ ok: true, items: [] });

  const base = userDir(user);
  const files = await walkFiles(env, settings, base);

  const items = files
    .filter((f) => f.toLowerCase().includes(q))
    .slice(0, 200)
    .map((f) => {
      const rel = f.slice(base.length + 1);
      return {
        name: rel.split("/").pop(),
        path: rel,
        fullPath: f,
        type: "file",
        size: 0,
        kind: "repo",
      };
    });

  return json({ ok: true, items, total: items.length });
}

async function listTrash(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const base = `${TRASH_DIR}/${userDir(user)}`;
  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, base), {
    headers: githubHeaders(settings.token),
  });
  if (res.status === 404) return json({ ok: true, items: [] });
  if (!res.ok) return json({ error: "github_error" }, 502);

  const data = await res.json();
  const items = (Array.isArray(data) ? data : [data])
    .filter((it) => it.type === "file")
    .map((it) => {
      const parts = it.name.split("__");
      const stamp = Number(parts[0]) || 0;
      let orig = "";
      try {
        orig = decodeURIComponent(atob(parts[1] || ""));
      } catch {
        orig = "";
      }
      const name = parts.slice(2).join("__");
      return {
        trashPath: it.path,
        name,
        orig,
        size: it.size || 0,
        deletedAt: new Date(stamp).toISOString(),
      };
    })
    .sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));

  return json({ ok: true, items });
}

async function restoreTrash(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const trashPath = String(body?.trashPath || "");
  if (!trashPath.startsWith(`${TRASH_DIR}/${userDir(user)}/`)) {
    return json({ error: "forbidden" }, 403);
  }

  const parts = trashPath.split("/").pop().split("__");
  let orig = "";
  try {
    orig = decodeURIComponent(atob(parts[1] || ""));
  } catch {
    orig = "";
  }
  const name = parts.slice(2).join("__");
  const target = `${userDir(user)}/${orig || name}`;

  const ok = await moveFile(env, settings, trashPath, target);
  if (!ok) return json({ error: "restore_failed" }, 502);
  return json({ ok: true, path: orig || name });
}

async function purgeTrash(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const base = `${TRASH_DIR}/${userDir(user)}`;

  if (body?.all) {
    const files = await walkFiles(env, settings, base);
    for (const f of files) await deletePath(env, settings, f, "purge trash");
    return json({ ok: true, deleted: files.length });
  }

  const trashPath = String(body?.trashPath || "");
  if (!trashPath.startsWith(base + "/")) return json({ error: "forbidden" }, 403);
  const ok = await deletePath(env, settings, trashPath, "purge");
  if (!ok) return json({ error: "purge_failed" }, 502);
  return json({ ok: true });
}

async function deleteFile(request, env) {
  __relAssetsCache = null;
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  const body = await request.json().catch(() => null);
  const r = repoFor(settings, body?.repo === "backup");

  if (!r.owner || !r.token) return json({ error: "no_write" }, 400);

  const rel = safeRelPath(body?.path || body?.name || "");
  const name = safeName(rel.split("/").pop() || "");
  if (!rel || !name) return json({ error: "bad_name" }, 400);

  if (body?.kind === "multipart" || body?.kind === "release-multipart") {
    const base = `${userDir(user)}/${rel}`;

    if (body?.kind === "release-multipart") {
      const encRel = rel.split("/").join("@@");
      // 分片在 Releases 里，按名字清
      const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`).bind().first();
      if (cached && cached.value) {
        const listRes = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
            settings.name
          )}/releases/${cached.value}/assets?per_page=100`,
          { headers: githubHeaders(settings.token) }
        );
        if (listRes.ok) {
          const assets = await listRes.json();
          const prefix = `${userDir(user)}__${encRel}`;
          for (const a of Array.isArray(assets) ? assets : []) {
            if (a.name.startsWith(prefix + ".hxp") || a.name === prefix + ".hxm.json") {
              await fetch(
                `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
                  settings.name
                )}/releases/assets/${a.id}`,
                { method: "DELETE", headers: githubHeaders(settings.token) }
              );
            }
          }
        }
      }
      __relAssetsCache = null;
      return json({ ok: true, cleaned: true });
    }

    const parts = Number(body?.parts) || 0;
    for (let i = 1; i <= parts; i++) {
      await deletePath(env, { ...settings, ...r }, `${base}.hxp${String(i).padStart(3, "0")}`, `delete part ${i} ${rel}`);
    }
    await deletePath(env, { ...settings, ...r }, `${base}.hxm.json`, `delete manifest ${rel}`);
    return json({ ok: true });
  }

  if (body?.kind === "release") {
    let assetId = Number(body?.asset_id) || 0;

    // id 丢了就按名字找
    if (!assetId) {
      const hit = await findReleaseAssetByName(env, settings, userDir(user), rel.split("/").pop());
      if (hit) assetId = hit.id;
    }
    if (!assetId) return json({ error: "not_found", message: "文件不存在" }, 404);

    const del = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(
        r.name
      )}/releases/assets/${assetId}`,
      { method: "DELETE", headers: githubHeaders(r.token) }
    );
    if (body?.assetName) await dropFileMeta(env, String(body.assetName));
    __relAssetsCache = null;
    if (!del.ok) return json({ error: "delete_failed", status: del.status }, 502);
    return json({ ok: true });
  }

  const path = `${userDir(user)}/${rel}`;
  const branch = r.branch;

  const head = await fetch(githubContentsUrl(r.owner, r.name, branch, path), {
    headers: githubHeaders(r.token),
  });
  if (!head.ok) return json({ error: "not_found", message: "文件不存在" }, 404);
  const meta = await head.json();

  // 目录：递归删掉里面所有文件
  if (Array.isArray(meta)) {
    const files = await walkFiles(env, { ...settings, ...r }, path);
    let deleted = 0;
    for (const f of files) {
      if (await deletePath(env, { ...settings, ...r }, f, `delete dir file`)) deleted++;
    }
    return json({ ok: true, directory: true, deleted });
  }

  const to = trashKey(user, name, body?.orig || name);
  const ok = await moveFile(env, settings, path, to);
  if (!ok) return json({ error: "delete_failed", message: "删除失败" }, 502);

  __relAssetsCache = null;
  __settingsCache = null;
  return json({ ok: true, trashed: true });
}

async function createShare(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  const daysRaw = Number(body?.days);
  const days = Number.isFinite(daysRaw) ? Math.min(Math.max(daysRaw, 0), 3650) : 7;
  if (!name) return json({ error: "bad_name" }, 400);

  const kind =
    body?.kind === "multi"
      ? "multi"
      : body?.kind === "release"
      ? "release"
      : body?.kind === "release-multipart"
      ? "release-multipart"
      : body?.kind === "folder"
      ? "folder"
      : "repo";
  let path = "";
  let size = 0;
  let assetId = null;
  let shareName = name;

  if (kind === "multi") {
    const items = Array.isArray(body?.items) ? body.items.slice(0, 200) : [];
    if (!items.length) return json({ error: "no_items", message: "没选文件" }, 400);
    const base = userDir(user);
    const clean = items.map((it) => ({
      name: safeName(it?.name || "file"),
      path: String(it?.path || "").slice(0, 300),
      kind: it?.kind === "release" ? "release" : it?.kind === "multipart" ? "multipart" : "repo",
      asset_id: it?.asset_id || null,
      size: Number(it?.size) || 0,
    }));
    path = JSON.stringify(clean);
    shareName = clean.length === 1 ? clean[0].name : clean.length + " 个文件";
    size = clean.reduce((n, x) => n + (x.size || 0), 0);
  } else if (kind === "folder") {
    const rel = safeRelPath(body?.dir || "");
    path = rel ? `${userDir(user)}/${rel}` : userDir(user);
    shareName = rel.split("/").pop() || "我的文件";
    const head = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, path), {
      headers: githubHeaders(settings.token),
    });
    if (!head.ok) return json({ error: "not_found", message: "文件夹不存在" }, 404);
  } else if (kind === "release-multipart") {
    path = name;
    size = Number(body?.size) || 0;
  } else if (kind === "release") {
    assetId = Number(body?.asset_id);
    if (!assetId) return json({ error: "bad_asset" }, 400);
    size = Number(body?.size) || 0;
  } else {
    path = `${userDir(user)}/${name}`;
    const head = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, path), {
      headers: githubHeaders(settings.token),
    });
    if (!head.ok) return json({ error: "not_found", message: "文件不存在" }, 404);
    const meta = await head.json();
    size = meta.size || 0;
  }

  const code = String(body?.code || "").trim().slice(0, 8);
  const note = String(body?.note || "").trim().slice(0, 100);
  const token = randomHex(9);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO shares (token, user_id, path, name, size, created_at, expires_at, kind, asset_id, code, note)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
  )
    .bind(
      token, user.id, path, shareName, size,
      new Date(now).toISOString(),
      days > 0 ? new Date(now + days * 86400000).toISOString() : null,
      kind,
      assetId,
      code || null,
      note || null
    )
    .run();

  return json({ ok: true, token, url: `/s/${token}`, days, code: code || null });
}

function sharePageHtml(row, dir, items, code) {
  const codeQs = code ? "&code=" + encodeURIComponent(code) : "";
  const base = `/s/${row.token}`;
  const title = escapeHtml(row.name || "分享");
  const expireText = row.expires_at
    ? new Date(row.expires_at).toLocaleDateString("zh-CN")
    : "长期";

  const crumbParts = dir ? dir.split("/").filter(Boolean) : [];
  let acc = "";
  const crumbs = crumbParts
    .map((part) => {
      acc = acc ? acc + "/" + part : part;
      return `<a href="${base}?dir=${encodeURIComponent(acc)}">${escapeHtml(part)}</a>`;
    })
    .join('<span class="sep">/</span>');

  const rows = items
    .map((it) => {
      const isDir = it.type === "dir";
      const inline = /\.(png|jpe?g|gif|webp|svg|bmp|avif|mp4|webm|mov|m4v)$/i.test(it.name);
      const href = isDir
        ? `${base}?dir=${encodeURIComponent(dir ? dir + "/" + it.name : it.name)}`
        : `${base}?dir=${encodeURIComponent(dir)}&f=${encodeURIComponent(it.name)}${inline ? "&v=1" : ""}`;
      const badge = isDir ? "DIR" : (it.name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
      const meta = isDir ? "文件夹" : humanSize(it.size);
      return `<a class="item" href="${href}">
        <span class="badge">${escapeHtml(badge)}</span>
        <span class="info"><b>${escapeHtml(it.name)}</b><i>${meta}</i></span>
        <span class="act">${isDir ? "打开" : "下载"}</span>
      </a>`;
    })
    .join("");

  const empty = `<div class="empty">这个文件夹是空的</div>`;

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${title} · 幻想分享</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#fbfbfd;color:#12121a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;line-height:1.6;-webkit-font-smoothing:antialiased}
body::before{content:"";position:fixed;inset:-30% -20% auto -20%;height:80vh;pointer-events:none;background:radial-gradient(40vw 40vw at 20% 0%,rgba(99,102,241,.12),transparent 62%),radial-gradient(34vw 34vw at 85% 8%,rgba(6,182,212,.1),transparent 62%)}
.wrap{position:relative;max-width:720px;margin:0 auto;padding:28px 16px 60px}
.brand{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:.92rem;letter-spacing:.04em;color:#0e7490}
.mark{width:26px;height:26px;border-radius:8px;background:linear-gradient(120deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-size:.76rem}
h1{font-size:1.5rem;margin:20px 0 6px;letter-spacing:-.02em;word-break:break-all}
.sub{margin:0 0 20px;color:#8a8a9e;font-size:.84rem}
.crumbs{font-size:.84rem;color:#8a8a9e;margin-bottom:12px}
.crumbs a{color:#0e7490;text-decoration:none}
.crumbs .sep{margin:0 6px;opacity:.5}
.list{background:#fff;border:1px solid #e8e8f0;border-radius:16px;overflow:hidden;box-shadow:0 4px 12px -2px rgba(16,16,40,.06)}
.item{display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid #e8e8f0;text-decoration:none;color:inherit;transition:background .15s}
.item:last-child{border-bottom:0}
.item:hover{background:#fafaff}
.badge{flex:none;width:38px;height:38px;border-radius:10px;background:linear-gradient(135deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-size:.56rem;font-weight:800;letter-spacing:.03em}
.info{flex:1;min-width:0;display:flex;flex-direction:column}
.info b{font-size:.92rem;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.info i{font-size:.74rem;color:#8a8a9e;font-style:normal;margin-top:1px}
.act{flex:none;font-size:.82rem;color:#0e7490;font-weight:600}
.empty{padding:50px 20px;text-align:center;color:#8a8a9e;font-size:.88rem}
.foot{margin-top:22px;text-align:center;color:#b4b4c4;font-size:.74rem}
.zip-btn{display:block;margin:18px auto 0;max-width:280px;padding:13px;border-radius:12px;background:linear-gradient(135deg,#0891b2,#14b8a6);color:#fff;text-align:center;text-decoration:none;font-size:.92rem;font-weight:600;box-shadow:0 10px 24px -12px rgba(8,145,178,.7)}
</style></head>
<body><div class="wrap">
  <div class="brand"><span class="mark">幻</span>幻想 · 分享</div>
  <h1>${title}</h1>
  <p class="sub">共 ${items.length} 项 · 有效期至 ${expireText}</p>
  ${dir ? `<div class="crumbs"><a href="${base}">全部文件</a><span class="sep">/</span>${crumbs}</div>` : ""}
  <div class="list">${rows || empty}</div>
  <a class="zip-btn" href="?zip=1${codeQs}">当前文件夹打包下载</a>
  <div class="foot">由幻想分享 · 点条目直接下载</div>
</div></body></html>`;
}

async function renderFolderShare(env, settings, row, dir, code) {
  const codeQs = code ? "&code=" + encodeURIComponent(code) : "";
  const target = dir ? `${row.path}/${dir}` : row.path;
  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, target), {
    headers: githubHeaders(settings.token),
  });

  let items = [];
  if (res.ok) {
    const data = await res.json();
    items = (Array.isArray(data) ? data : [data])
      .filter(
        (it) =>
          it &&
          (it.type === "file" || it.type === "dir") &&
          it.name !== ".gitkeep" &&
          it.name !== TRASH_DIR &&
          it.name !== "_avatars" &&
          it.name !== "_chat" &&
          it.name !== "_quick" &&
          it.name !== STICKER_DIR &&
          it.name !== PUBLIC_DIR
      )
      .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, "zh-CN") : a.type === "dir" ? -1 : 1));
  }

  return new Response(sharePageHtml(row, dir, items, code), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function uploadAvatar(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) {
    return json({ error: "no_write", message: "站长还没配置可写仓库" }, 400);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "no_file" }, 400);
  if (file.size > 2 * 1024 * 1024) {
    return json({ error: "too_large", message: "头像最大 2MB" }, 413);
  }

  const ext = (String(file.name || "png").split(".").pop() || "png")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 5) || "png";
  const path = `_avatars/u_${user.id}.${ext}`;
  const content = await toBase64(file);
  const res = await putContent(env, settings, path, content, `avatar ${user.username}`);
  if (!res.ok) return json({ error: "upload_failed", status: res.status }, 502);

  return json({ ok: true, url: `/api/avatar?id=${user.id}&v=${Date.now()}` });
}

async function getAvatar(request, env) {
  const me = await currentUser(request, env);
  if (!me) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  if (!id) return json({ error: "bad_id" }, 400);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const dir = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, "_avatars"), {
    headers: githubHeaders(settings.token),
  });
  if (!dir.ok) return json({ error: "not_found" }, 404);

  const list = await dir.json();
  const target = (Array.isArray(list) ? list : []).find((f) => f.name.startsWith(`u_${id}.`));
  if (!target) return json({ error: "not_found" }, 404);

  const raw = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, target.path), {
    headers: githubHeaders(settings.token),
  });
  if (!raw.ok) return json({ error: "fetch_failed" }, 502);

  const type = /\.png$/i.test(target.name)
    ? "image/png"
    : /\.jpe?g$/i.test(target.name)
    ? "image/jpeg"
    : /\.gif$/i.test(target.name)
    ? "image/gif"
    : /\.webp$/i.test(target.name)
    ? "image/webp"
    : "image/png";

  return new Response(raw.body, {
    headers: { "Content-Type": type, "Cache-Control": "public, max-age=3600" },
  });
}

const QUICK_MAX_BYTES = 50 * 1024 * 1024;
const QUICK_PER_HOUR = 6;

/* ---------- 聊天室 ---------- */

const CHAT_PATH = "_chat/messages.json";
const CHAT_MAX = 500;

function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToUtf8(b64) {
  const raw = atob(String(b64 || "").replace(/\n/g, ""));
  return new TextDecoder("utf-8").decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}

async function readChatFile(env, settings) {
  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, CHAT_PATH), {
    headers: githubHeaders(settings.token),
  });
  if (res.status === 404) return { items: [], sha: null };
  if (!res.ok) throw new Error("read_failed_" + res.status);

  const meta = await res.json();
  let text = "";

  // Contents API 对 >1MB 的文件不返回 content，改从 raw 取
  if (typeof meta.content === "string" && meta.content.length) {
    text = base64ToUtf8(meta.content);
  } else {
    const raw = await fetch(
      githubRawUrl(settings.owner, settings.name, settings.branch, CHAT_PATH) + "?t=" + Date.now(),
      { headers: githubHeaders(settings.token) }
    );
    if (raw.ok) text = await raw.text();
  }

  try {
    const data = JSON.parse(text || "{}");
    return { items: Array.isArray(data.items) ? data.items : [], sha: meta.sha };
  } catch {
    return { items: [], sha: meta.sha };
  }
}

async function writeChatFile(env, settings, items, sha) {
  const body = {
    message: "chat update",
    content: utf8ToBase64(JSON.stringify({ items })),
    branch: settings.branch,
  };

  return fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${CHAT_PATH.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "PUT",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
}

async function chatList(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since")) || 0;
  const before = Number(url.searchParams.get("before")) || 0;
  const q = String(url.searchParams.get("q") || "").trim().toLowerCase();

  let all = [];
  try {
    const data = await readChatFile(env, settings);
    all = data.items;
  } catch {
    return json({ error: "read_failed", message: "聊天记录读取失败" }, 502);
  }

  // 搜索
  if (q) {
    const hits = all
      .filter((m) => String(m.content || "").toLowerCase().includes(q) && !String(m.content).startsWith("[file]") && !String(m.content).startsWith("[sticker]"))
      .slice(-100)
      .reverse();
    return json({ ok: true, items: hits, lastId: since, hasMore: false, search: true });
  }

  // 翻历史：取 before 之前最近 50 条
  if (before) {
    const older = all.filter((m) => Number(m.id) < before).slice(-50);
    return json({ ok: true, items: older, lastId: since, hasMore: all.some((m) => Number(m.id) < (older[0]?.id || before)) });
  }

  // 增量
  const items = all.filter((m) => Number(m.id) > since).slice(0, 100);
  return json({
    ok: true,
    items,
    lastId: items.length ? items[items.length - 1].id : since,
    hasMore: all.length > items.length,
  });
}

async function chatWait(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const since = Number(new URL(request.url).searchParams.get("since")) || 0;

  async function onlineCount() {
    try {
      const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const row = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM users WHERE last_seen > ?1 AND banned = 0`
      )
        .bind(fiveMinAgo)
        .first();
      return Number(row?.n) || 0;
    } catch {
      return 0;
    }
  }

  // 直接读文件返回（chat_meta 不可用时的降级路径）
  async function readAndReturn() {
    const data = await readChatFile(env, settings);
    const items = data.items.filter((m) => Number(m.id) > since).slice(0, 100);
    return json({
      ok: true,
      items,
      lastId: items.length ? Number(items[items.length - 1].id) : since,
      online: await onlineCount(),
      fallback: true,
    });
  }

  // 先确认 chat_meta 可用且有记录
  let metaOk = false;
  let cachedLastId = 0;
  try {
    const meta = await env.DB.prepare(`SELECT last_id FROM chat_meta WHERE id = 1`).first();
    if (meta) {
      metaOk = true;
      cachedLastId = Number(meta.last_id) || 0;
    }
  } catch {
    metaOk = false;
  }

  // 没有索引就用降级路径，立刻返回，不让前端干等
  if (!metaOk) {
    try {
      return await readAndReturn();
    } catch {
      return json({ error: "read_failed", message: "聊天记录读取失败" }, 502);
    }
  }

  if (cachedLastId > since) {
    try {
      return await readAndReturn();
    } catch {
      return json({ error: "read_failed", message: "聊天记录读取失败" }, 502);
    }
  }

  // 有索引且没有新消息 → 挂起等待
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));

    let lastId = cachedLastId;
    try {
      const meta = await env.DB.prepare(`SELECT last_id FROM chat_meta WHERE id = 1`).first();
      lastId = Number(meta?.last_id) || 0;
    } catch {
      /* 忽略 */
    }

    if (lastId > since) {
      try {
        return await readAndReturn();
      } catch {
        return json({ error: "read_failed" }, 502);
      }
    }
  }

  return json({ ok: true, items: [], lastId: since, timeout: true, online: await onlineCount() });
}

async function chatOnline(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM users WHERE last_seen > ?1 AND banned = 0`
  )
    .bind(fiveMinAgo)
    .first();

  return json({ ok: true, online: Number(row?.n) || 0 });
}

async function chatUsers(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const { results } = await env.DB.prepare(
    `SELECT username FROM users WHERE banned = 0 ORDER BY username ASC LIMIT 50`
  ).all();

  return json({ ok: true, users: (results || []).map((r) => r.username) });
}

async function chatSend(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const body = await request.json().catch(() => null);
  const content = String(body?.content || "").trim().slice(0, 500);
  if (!content) return json({ error: "empty", message: "说点什么" }, 400);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const created_at = new Date().toISOString();

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const { items, sha } = await readChatFile(env, settings);

      // 10 秒内最多 3 条（按仓库里的聊天记录算）
      const cutoff = Date.now() - 10000;
      const recentCount = items.filter(
        (m) => m.username === user.username && new Date(m.created_at).getTime() > cutoff
      ).length;
      if (recentCount >= 3) {
        return json({ error: "rate_limited", message: "发太快了，歇一下" }, 429);
      }

      const nextId = items.length ? Number(items[items.length - 1].id) + 1 : 1;
      const msg = { id: nextId, username: user.username, content, created_at };
      const next = items.concat(msg).slice(-CHAT_MAX);

      const put = await writeChatFile(env, settings, next, sha);
      if (!put.ok) {
        if (put.status === 409 || put.status === 422) continue;
        return json({ error: "write_failed", status: put.status }, 502);
      }

      try {
        await env.DB.prepare(
          `INSERT INTO chat_meta (id, last_id) VALUES (1, ?1)
           ON CONFLICT(id) DO UPDATE SET last_id = excluded.last_id`
        )
          .bind(nextId)
          .run();
      } catch {
        /* 索引失败不影响发送 */
      }

      return json({ ok: true, ...msg }, 201);
    } catch {
      if (attempt === 1) return json({ error: "write_failed" }, 502);
    }
  }

  return json({ error: "write_failed", message: "发送失败，重试一下" }, 502);
}

const STICKER_DIR = "_stickers";

async function uploadSticker(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "no_file" }, 400);
  if (file.size > 512 * 1024) return json({ error: "too_large", message: "表情最大 512KB" }, 413);

  const ext = (String(file.name || "png").split(".").pop() || "png")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 4) || "png";
  const name = `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const path = `${STICKER_DIR}/${userDir(user)}/${name}`;

  const content = await toBase64(file);
  const put = await putContent(env, settings, path, content, `sticker ${name}`);
  if (!put.ok) return json({ error: "upload_failed", status: put.status }, 502);

  return json({ ok: true, name }, 201);
}

async function listStickers(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ ok: true, items: [] });

  const dir = `${STICKER_DIR}/${userDir(user)}`;
  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, dir), {
    headers: githubHeaders(settings.token),
  });

  if (res.status === 404) return json({ ok: true, items: [] });
  if (!res.ok) return json({ ok: true, items: [] });

  const list = await res.json();
  const items = (Array.isArray(list) ? list : [])
    .filter((f) => f.type === "file")
    .map((f) => ({ name: f.name }));

  return json({ ok: true, items });
}

async function getSticker(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const name = safeName(new URL(request.url).searchParams.get("name") || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const path = `${STICKER_DIR}/${userDir(user)}/${name}`;
  const raw = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (!raw.ok) return json({ error: "not_found" }, 404);

  return new Response(raw.body, {
    headers: {
      "Content-Type": guessMime(name, "image/png"),
      "Cache-Control": "private, max-age=3600",
    },
  });
}

async function chatDelete(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!id) return json({ error: "bad_id" }, 400);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  try {
    const { items, sha } = await readChatFile(env, settings);
    const target = items.find((m) => Number(m.id) === id);
    if (!target) return json({ error: "not_found", message: "消息不存在" }, 404);

    const mine = target.username === user.username;
    if (!mine && !isAdmin(user)) {
      return json({ error: "forbidden", message: "只能撤回自己的消息" }, 403);
    }

    const next = items.filter((m) => Number(m.id) !== id);
    const put = await writeChatFile(env, settings, next, sha);
    if (!put.ok) return json({ error: "write_failed" }, 502);
    return json({ ok: true });
  } catch {
    return json({ error: "delete_failed" }, 502);
  }
}

/* ---------- 博客 ---------- */

async function postList(request, env) {
  const { results } = await env.DB.prepare(
    `SELECT id, title, author, created_at FROM posts ORDER BY id DESC LIMIT 50`
  ).all();
  return json({ ok: true, items: results || [] });
}

async function postGet(request, env) {
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!id) return json({ error: "bad_id" }, 400);

  const row = await env.DB.prepare(
    `SELECT id, title, content, author, created_at, updated_at FROM posts WHERE id = ?1`
  )
    .bind(id)
    .first();

  if (!row) return json({ error: "not_found", message: "文章不存在" }, 404);
  return json({ ok: true, post: row });
}

async function postSave(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden", message: "只有站长能写文章" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id) || 0;
  const title = String(body?.title || "").trim().slice(0, 120);
  const content = String(body?.content || "").slice(0, 50000);
  if (!title || !content) return json({ error: "empty", message: "标题和正文都要填" }, 400);

  const now = new Date().toISOString();

  if (id) {
    await env.DB.prepare(
      `UPDATE posts SET title = ?1, content = ?2, updated_at = ?3 WHERE id = ?4`
    )
      .bind(title, content, now, id)
      .run();
    return json({ ok: true, id });
  }

  const res = await env.DB.prepare(
    `INSERT INTO posts (title, content, author, created_at) VALUES (?1, ?2, ?3, ?4)`
  )
    .bind(title, content, user.username, now)
    .run();

  return json({ ok: true, id: res.meta.last_row_id }, 201);
}

async function postDelete(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!id) return json({ error: "bad_id" }, 400);

  await env.DB.prepare(`DELETE FROM posts WHERE id = ?1`).bind(id).run();
  return json({ ok: true });
}

const QUICK_STORAGE_LIMIT = 200 * 1024 * 1024; // 200MB 上限
const QUICK_MAX_COUNT = 120;

async function cleanupQuick(env, settings) {
  try {
    // 1. 删已过期的
    const now = new Date().toISOString();
    const { results: expired } = await env.DB.prepare(
      `SELECT token, path FROM shares WHERE kind = 'quick' AND expires_at < ?1 LIMIT 50`
    )
      .bind(now)
      .all();

    for (const r of expired || []) {
      await deletePath(env, settings, r.path, "cleanup expired");
      await env.DB.prepare(`DELETE FROM shares WHERE token = ?1`).bind(r.token).run();
    }

    // 2. 数量超限时删最旧的
    const count = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM shares WHERE kind = 'quick'`
    ).first();

    const total = Number(count?.n) || 0;
    if (total <= QUICK_MAX_COUNT) return;

    const { results: old } = await env.DB.prepare(
      `SELECT token, path FROM shares WHERE kind = 'quick' ORDER BY id ASC LIMIT 40`
    ).all();

    for (const r of old || []) {
      await deletePath(env, settings, r.path, "cleanup old");
      await env.DB.prepare(`DELETE FROM shares WHERE token = ?1`).bind(r.token).run();
    }
  } catch {
    /* 清理失败不影响上传 */
  }
}


/* ---------- ZIP 流式打包 ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n) { return [n & 0xff, (n >>> 8) & 0xff]; }
function u32(n) { return [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]; }

function buildZip(entries) {
  // entries: [{ name: Uint8Array, data: Uint8Array }]
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;

  for (const e of entries) {
    const name = e.name;
    const data = e.data;
    const crc = crc32(data);

    const local = new Uint8Array([
      ...u32(0x04034b50),
      ...u16(20), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length),
      ...u16(name.length), ...u16(0),
    ]);

    parts.push(local, name, data);

    const cen = new Uint8Array([
      ...u32(0x02014b50),
      ...u16(20), ...u16(20), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length),
      ...u16(name.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0),
      ...u32(offset),
    ]);

    central.push(cen, name);
    offset += local.length + name.length + data.length;
  }

  let centralSize = 0;
  for (const c of central) centralSize += c.length;

  const eocd = new Uint8Array([
    ...u32(0x06054b50),
    ...u16(0), ...u16(0),
    ...u16(entries.length), ...u16(entries.length),
    ...u32(centralSize), ...u32(offset),
    ...u16(0),
  ]);

  return [...parts, ...central, eocd];
}

/* ---------- 共享网盘 ---------- */

const PUBLIC_DIR = "_public";

async function publicFiles(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const sub = safeRelPath(new URL(request.url).searchParams.get("path") || "");
  const target = sub ? `${PUBLIC_DIR}/${sub}` : PUBLIC_DIR;

  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, target), {
    headers: githubHeaders(settings.token),
  });
  if (res.status === 404) return json({ ok: true, path: sub, items: [] });
  if (!res.ok) return json({ error: "github_error" }, 502);

  const data = await res.json();
  const items = (Array.isArray(data) ? data : [data])
    .filter((it) => it && (it.type === "file" || it.type === "dir"))
    .map((it) => ({
      name: it.name,
      path: sub ? `${sub}/${it.name}` : it.name,
      fullPath: it.path,
      type: it.type,
      size: it.size || 0,
      sha: it.sha,
      kind: "public",
      uploader: it.name.includes("__") ? it.name.split("__")[0] : "",
    }));

  return json({ ok: true, path: sub, items });
}

async function publicUpload(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "no_file" }, 400);
  if (file.size > MAX_RELEASE_UPLOAD) {
    return json({ error: "too_large", message: "共享网盘单文件最大 90MB" }, 413);
  }

  const name = `${user.username}__${safeName(file.name)}`;
  const path = `${PUBLIC_DIR}/${name}`;

  if (file.size > RELEASE_THRESHOLD) {
    try {
      const asset = await uploadToRelease(file, user, `public__${safeName(file.name)}`, env, settings);
      return json({ ok: true, name: safeName(file.name), size: asset.size, kind: "release" });
    } catch (err) {
      return json({ error: "upload_failed", message: String(err).slice(0, 160) }, 502);
    }
  }

  const content = await toBase64(file);
  const res = await putContent(env, settings, path, content, `public upload ${name}`);
  if (!res.ok) return json({ error: "upload_failed", status: res.status }, 502);

  await logActivity(env, user, "public-upload", name, file.size, path);
  return json({ ok: true, name: safeName(file.name), size: file.size, kind: "public" });
}

async function publicCopy(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const rel = safeRelPath(body?.path || "");
  const name = safeName(body?.name || "");
  if (!rel || !name) return json({ error: "bad_path" }, 400);

  const source = `${userDir(user)}/${rel}`;
  const target = `${PUBLIC_DIR}/${user.username}__${name}`;

  const raw = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, source), {
    headers: githubHeaders(settings.token),
  });
  if (!raw.ok) return json({ error: "source_not_found" }, 404);

  const buf = await raw.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  const content = btoa(binary);

  const res = await putContent(env, settings, target, content, `public copy ${name}`);
  if (!res.ok) return json({ error: "copy_failed", status: res.status }, 502);

  await logActivity(env, user, "public-copy", name, buf.byteLength, target);
  return json({ ok: true, name, size: buf.byteLength });
}

async function publicDownload(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const name = safeName(new URL(request.url).searchParams.get("name") || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const path = `${PUBLIC_DIR}/${name}`;
  const raw = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (!raw.ok) return json({ error: "not_found" }, 404);

  return new Response(raw.body, {
    headers: {
      "Content-Type": guessMime(name, "application/octet-stream"),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name.replace(/^[^_]+__/, ""))}`,
      "Cache-Control": "private, no-store",
    },
  });
}

async function deleteVirtualFolder(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const folder = safeRelPath(body?.folder || "");
  if (!folder) return json({ error: "bad_folder" }, 400);

  await ensureFileMeta(env);

  // 找出这个文件夹（含子目录）里的所有文件
  let rows = [];
  try {
    const { results } = await env.DB.prepare(
      `SELECT asset_name, folder FROM file_meta WHERE user_id = ?1`
    )
      .bind(user.id)
      .all();
    rows = (results || []).filter(
      (r) => r.folder === folder || String(r.folder || "").startsWith(folder + "/")
    );
  } catch {
    rows = [];
  }

  // 按 asset 名字去 Releases 里删
  const releaseId = await getReleaseId(env, settings);
  const assets = await releaseAssetList(env, settings, releaseId);
  const wanted = new Set(rows.map((r) => r.asset_name));

  let deleted = 0;
  for (const a of assets) {
    const base = a.name.replace(/\.hxp\d+$/, "").replace(/\.hxm\.json$/, "");
    if (wanted.has(a.name) || wanted.has(base)) {
      await deleteReleaseAsset(env, settings, a.id);
      deleted++;
    }
  }

  for (const r of rows) {
    await dropFileMeta(env, r.asset_name);
  }

  __relAssetsCache = null;
  return json({ ok: true, deleted, files: rows.length });
}

async function publicReport(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  const reason = String(body?.reason || "").trim().slice(0, 200);
  if (!name) return json({ error: "bad_name" }, 400);

  // 同一人同一文件 24 小时内只报一次
  const dayAgo = new Date(Date.now() - 86400e3).toISOString();
  try {
    const dup = await env.DB.prepare(
      `SELECT id FROM reports WHERE name = ?1 AND reporter = ?2 AND created_at > ?3`
    )
      .bind(name, user.username, dayAgo)
      .first();
    if (dup) return json({ ok: true, duplicate: true, message: "已经举报过了，站长会处理" });
  } catch {
    /* 表不存在就继续 */
  }

  await env.DB.prepare(
    `INSERT INTO reports (name, reason, reporter, created_at, handled) VALUES (?1, ?2, ?3, ?4, 0)`
  )
    .bind(name, reason || "未填原因", user.username, new Date().toISOString())
    .run();

  return json({ ok: true, message: "已提交举报，站长会处理" });
}

async function adminReleaseDebug(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const settings = await getSettings(env);
  const repoBase = `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
    settings.name
  )}`;

  const out = {
    ok: true,
    repo: settings.owner + "/" + settings.name,
    tokenSet: Boolean(settings.token),
    userId: user.id,
    userDir: userDir(user),
    releases: [],
    totalAssets: 0,
    mineAssets: [],
    parsedCount: 0,
    parsed: [],
  };

  try {
    const rels = await fetch(`${repoBase}/releases?per_page=20`, { headers: githubHeaders(settings.token) });
    out.releasesStatus = rels.status;
    if (rels.ok) {
      const list = await rels.json();
      for (const r of Array.isArray(list) ? list : []) {
        const ares = await fetch(`${repoBase}/releases/${r.id}/assets?per_page=100`, {
          headers: githubHeaders(settings.token),
        });
        let names = [];
        if (ares.ok) {
          const chunk = await ares.json();
          names = (Array.isArray(chunk) ? chunk : []).map((a) => a.name);
        }
        out.releases.push({ id: r.id, tag: r.tag_name, assetCount: names.length });
        out.totalAssets += names.length;
        out.mineAssets = out.mineAssets.concat(names.filter((n) => n.startsWith(userDir(user) + "__")).slice(0, 20));
      }
    }
  } catch (e) {
    out.releaseError = String(e);
  }

  try {
    const parsed = await listReleaseAssets(env, settings, user);
    out.parsedCount = parsed.length;
    out.parsed = parsed.slice(0, 20);
  } catch (e) {
    out.parseError = String(e);
  }

  return json(out);
}

async function adminReports(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const { results } = await env.DB.prepare(
    `SELECT id, name, reason, reporter, created_at, handled FROM reports
      WHERE handled = 0 ORDER BY id DESC LIMIT 100`
  ).all();

  return json({ ok: true, items: results || [] });
}

async function adminReportDone(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!id) return json({ error: "bad_id" }, 400);

  await env.DB.prepare(`UPDATE reports SET handled = 1 WHERE id = ?1`).bind(id).run();
  return json({ ok: true });
}

async function publicDelete(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const path = `${PUBLIC_DIR}/${name}`;
  const mine = name.startsWith(user.username + "__");
  if (!mine && !isAdmin(user)) {
    return json({ error: "forbidden", message: "只能删自己传的" }, 403);
  }

  const ok = await deletePath(env, settings, path, `public delete ${name}`);
  if (!ok) return json({ error: "delete_failed" }, 502);
  return json({ ok: true });
}

async function quickShare(request, env) {
  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) {
    return json({ error: "no_write", message: "站长还没配置可写仓库" }, 400);
  }

  const clientIp = await ipHash(request);
  const oneHourAgo = new Date(Date.now() - 3600e3).toISOString();
  const recent = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM quick_log WHERE ip_hash = ?1 AND created_at > ?2`
  )
    .bind(clientIp, oneHourAgo)
    .first();

  if ((Number(recent?.n) || 0) >= QUICK_PER_HOUR) {
    return json({ error: "rate_limited", message: "每小时最多 " + QUICK_PER_HOUR + " 次，稍后再试" }, 429);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "bad_form" }, 400);
  }

  const file = form.get("file");
  if (!file || typeof file === "string") return json({ error: "no_file" }, 400);
  if (file.size > QUICK_MAX_BYTES) {
    return json({ error: "too_large", message: "免登录单文件最大 50MB" }, 413);
  }
  if (!file.size) return json({ error: "empty_file" }, 400);

  await cleanupQuick(env, settings);

  const days = Math.min(Math.max(Number(form.get("days")) || 7, 1), 365);
  const note = String(form.get("note") || "").trim().slice(0, 100);
  const name = safeName(file.name || "file");
  const token = randomHex(9);
  const ownerKey = String(form.get("key") || "").trim().slice(0, 64) || randomHex(16);
  const path = `_quick/${token}/${name}`;

  const content = await toBase64(file);
  const put = await putContent(env, settings, path, content, `quick share ${name}`);
  if (!put.ok) return json({ error: "upload_failed", status: put.status }, 502);

  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO shares (token, user_id, path, name, size, created_at, expires_at, kind, asset_id, code, note, owner_key)
     VALUES (?1, 0, ?2, ?3, ?4, ?5, ?6, 'quick', NULL, NULL, ?7, ?8)`
  )
    .bind(
      token, path, name, file.size,
      new Date(now).toISOString(),
      new Date(now + days * 86400e3).toISOString(),
      note || null,
      ownerKey
    )
    .run();

  await env.DB.prepare(`INSERT INTO quick_log (ip_hash, created_at) VALUES (?1, ?2)`)
    .bind(clientIp, new Date(now).toISOString())
    .run();

  return json({
    ok: true,
    token,
    url: `/s/${token}`,
    key: ownerKey,
    name,
    size: file.size,
    days,
  }, 201);
}

async function quickHistory(request, env) {
  const key = String(new URL(request.url).searchParams.get("key") || "").trim();
  if (!key) return json({ error: "bad_key" }, 400);

  const { results } = await env.DB.prepare(
    `SELECT token, name, size, created_at, expires_at, note
       FROM shares WHERE owner_key = ?1 ORDER BY id DESC LIMIT 100`
  )
    .bind(key)
    .all();

  const now = Date.now();
  const items = (results || []).map((r) => ({
    token: r.token,
    name: r.name,
    size: r.size,
    note: r.note,
    created_at: r.created_at,
    expires_at: r.expires_at,
    expired: r.expires_at ? new Date(r.expires_at).getTime() < now : false,
  }));

  return json({ ok: true, items });
}

async function listMyShares(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const { results } = await env.DB.prepare(
    `SELECT token, path, name, size, created_at, expires_at, kind, note, views, code
       FROM shares WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 200`
  )
    .bind(user.id)
    .all();

  return json({ ok: true, shares: results || [] });
}

async function deleteMyShare(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const body = await request.json().catch(() => null);
  const token = String(body?.token || "");
  if (!token) return json({ error: "bad_token" }, 400);

  const row = await env.DB.prepare(`SELECT user_id FROM shares WHERE token = ?1`).bind(token).first();
  if (!row) return json({ error: "not_found" }, 404);
  if (Number(row.user_id) !== Number(user.id)) return json({ error: "forbidden" }, 403);

  await env.DB.prepare(`DELETE FROM shares WHERE token = ?1`).bind(token).run();
  return json({ ok: true });
}

async function setShareNote(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const body = await request.json().catch(() => null);
  const token = String(body?.token || "");
  const note = String(body?.note || "").slice(0, 100);
  if (!token) return json({ error: "bad_token" }, 400);

  const row = await env.DB.prepare(`SELECT user_id FROM shares WHERE token = ?1`).bind(token).first();
  if (!row) return json({ error: "not_found" }, 404);
  if (Number(row.user_id) !== Number(user.id)) return json({ error: "forbidden" }, 403);

  await env.DB.prepare(`UPDATE shares SET note = ?1 WHERE token = ?2`).bind(note, token).run();
  return json({ ok: true, note });
}

function shareCodePage(row, error) {
  const title = escapeHtml(row.name || "分享");
  const err = error ? `<p class="err">${escapeHtml(error)}</p>` : "";
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${title} · 幻想分享</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fbfbfd;color:#12121a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif}
body::before{content:"";position:fixed;inset:-30% -20% auto -20%;height:80vh;pointer-events:none;background:radial-gradient(40vw 40vw at 20% 0%,rgba(99,102,241,.12),transparent 62%),radial-gradient(34vw 34vw at 85% 8%,rgba(6,182,212,.1),transparent 62%)}
.card{position:relative;width:min(380px,calc(100vw - 32px));background:#fff;border:1px solid #e8e8f0;border-radius:20px;padding:28px 24px;box-shadow:0 24px 60px -24px rgba(16,16,40,.22);text-align:center}
.mark{width:44px;height:44px;border-radius:13px;margin:0 auto 16px;background:linear-gradient(120deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-weight:800}
h1{font-size:1.1rem;margin:0 0 6px;word-break:break-all}
p.sub{margin:0 0 18px;color:#8a8a9e;font-size:.84rem}
input{width:100%;padding:12px 14px;border:1px solid #dcdce8;border-radius:12px;font-size:1rem;text-align:center;letter-spacing:.2em;outline:none;background:#fcfcfe}
input:focus{border-color:#0e7490;box-shadow:0 0 0 3px rgba(79,70,229,.14)}
button{width:100%;margin-top:12px;padding:12px;border:0;border-radius:12px;background:#0e7490;color:#fff;font-size:.95rem;font-weight:600;cursor:pointer}
.err{color:#dc2626;font-size:.84rem;margin:0 0 12px}
</style></head>
<body><div class="card">
  <div class="mark">幻</div>
  <h1>${title}</h1>
  <p class="sub">这个分享需要提取码</p>
  ${err}
  <form method="get">
    <input name="code" placeholder="输入提取码" autocomplete="off" autofocus maxlength="8">
    <button type="submit">打开</button>
  </form>
</div></body></html>`;
}

function multiSharePage(row, items, code) {
  const codeQs = code ? "&code=" + encodeURIComponent(code) : "";
  const title = escapeHtml(row.name || "分享");
  const expireText = row.expires_at ? new Date(row.expires_at).toLocaleDateString("zh-CN") : "永久";

  const rows = items
    .map((it, i) => {
      const badge = (it.name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
      return `<a class="item" href="?f=${i}&dl=1${codeQs}">
        <span class="badge">${escapeHtml(badge)}</span>
        <span class="info"><b>${escapeHtml(it.name)}</b><i>${humanSize(it.size || 0)}</i></span>
        <span class="act">下载</span>
      </a>`;
    })
    .join("");

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${title} · 幻想分享</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#fbfbfd;color:#12121a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;line-height:1.6}
body::before{content:"";position:fixed;inset:-30% -20% auto -20%;height:80vh;pointer-events:none;background:radial-gradient(40vw 40vw at 20% 0%,rgba(99,102,241,.12),transparent 62%),radial-gradient(34vw 34vw at 85% 8%,rgba(6,182,212,.1),transparent 62%)}
.wrap{position:relative;max-width:720px;margin:0 auto;padding:28px 16px 60px}
.brand{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:.92rem;letter-spacing:.04em;color:#0e7490}
.mark{width:26px;height:26px;border-radius:8px;background:linear-gradient(120deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-size:.76rem}
h1{font-size:1.4rem;margin:18px 0 6px;letter-spacing:-.02em}
.sub{margin:0 0 18px;color:#8a8a9e;font-size:.84rem}
.list{background:#fff;border:1px solid #e8e8f0;border-radius:16px;overflow:hidden;box-shadow:0 4px 12px -2px rgba(16,16,40,.06)}
.item{display:flex;align-items:center;gap:12px;padding:13px 16px;border-bottom:1px solid #e8e8f0;text-decoration:none;color:inherit}
.item:last-child{border-bottom:0}
.item:hover{background:#fafaff}
.badge{flex:none;width:38px;height:38px;border-radius:10px;background:linear-gradient(135deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-size:.56rem;font-weight:800}
.info{flex:1;min-width:0;display:flex;flex-direction:column}
.info b{font-size:.92rem;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.info i{font-size:.74rem;color:#8a8a9e;font-style:normal}
.act{flex:none;font-size:.82rem;color:#0e7490;font-weight:600}
.foot{margin-top:22px;text-align:center;color:#b4b4c4;font-size:.74rem}
.zip-btn{display:block;margin:18px auto 0;max-width:280px;padding:13px;border-radius:12px;background:linear-gradient(135deg,#0891b2,#14b8a6);color:#fff;text-align:center;text-decoration:none;font-size:.92rem;font-weight:600;box-shadow:0 10px 24px -12px rgba(8,145,178,.7)}
</style></head>
<body><div class="wrap">
  <div class="brand"><span class="mark">幻</span>幻想 · 分享</div>
  <h1>${title}</h1>
  <p class="sub">共 ${items.length} 个文件 · 有效期至 ${expireText}</p>
  <div class="list">${rows}</div>
  <div class="foot">由幻想分享 · 点条目下载</div>
</div></body></html>`;
}

async function fileSharePage(env, settings, row, code) {
  const name = row.name || "文件";
  const codeQs = code ? "&code=" + encodeURIComponent(code) : "";
  const isImg = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(name);
  const isVid = /\.(mp4|webm|mov|m4v)$/i.test(name);
  const isTxt = /\.(txt|md|json|js|css|html|htm|xml|csv|log|yml|yaml|ini|conf|sh|py|ts)$/i.test(name);
  const isZip = /\.(zip|7z|rar|tar|gz|tgz|bz2|xz)$/i.test(name);
  const isAud = /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i.test(name);

  let preview = "";
  if (isZip) {
    preview = `<div class="zip-preview" id="zipPreview" style="display:none"></div><div class="zip-box" id="zipBox">正在读取压缩包…</div>
    <script type="module">
    (async function(){
      var box = document.getElementById('zipBox');
      try {
        var mod = await import('/libarchive.js');
        mod.Archive.init({ workerUrl: '/worker-bundle.js' });
        var res = await fetch('?raw=1${codeQs}');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var blob = await res.blob();
        var archive = await mod.Archive.open(new File([blob], 'archive'));
        var entries = await archive.getFilesArray();
        var files = (entries || []).filter(function(e){ return e && e.file; });

        if (!files.length) { box.textContent = '压缩包是空的'; return; }
        box.innerHTML = '';

        var pv = document.getElementById('zipPreview');
        function showPreview(kind, src, text){
          pv.style.display = 'block';
          pv.innerHTML = '';
          var head = document.createElement('div');
          head.className = 'zip-pv-head';
          var t = document.createElement('span');
          t.textContent = kind === 'text' ? '文件内容' : (kind === 'img' ? '图片预览' : '视频预览');
          var close = document.createElement('button');
          close.className = 'zip-btn';
          close.textContent = '关闭';
          close.onclick = function(){ pv.style.display = 'none'; pv.innerHTML = ''; };
          head.append(t, close);
          pv.append(head);
          if (kind === 'img') {
            var img = document.createElement('img');
            img.src = src;
            img.style.cssText = 'display:block;width:100%;max-height:50vh;object-fit:contain;background:#000;border-radius:10px';
            pv.append(img);
          } else if (kind === 'video') {
            var vd = document.createElement('video');
            vd.src = src; vd.controls = true; vd.playsInline = true;
            vd.style.cssText = 'display:block;width:100%;max-height:50vh;background:#000;border-radius:10px';
            pv.append(vd);
          } else {
            var pre = document.createElement('pre');
            pre.textContent = text;
            pre.style.cssText = 'margin:0;padding:12px;background:#f7f7fb;border-radius:10px;font-size:.78rem;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:50vh;overflow:auto';
            pv.append(pre);
          }
        }

        var head2 = document.createElement('p');
        head2.className = 'zip-head';
        head2.textContent = '共 ' + files.length + ' 个文件 · 点文件名预览，右边下载';
        box.append(head2);

        files.slice(0, 300).forEach(function(f){
          var full = (f.path || '') + (f.file.name || '');
          var row = document.createElement('div');
          row.className = 'zip-row';
          var nm = document.createElement('span');
          nm.className = 'zip-name';
          nm.textContent = full;
          nm.style.cursor = 'pointer';
          nm.onclick = async function(){
            var ext = (full.split('.').pop() || '').toLowerCase();
            try {
              if (/^(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(ext)) {
                showPreview('img', URL.createObjectURL(await f.file.extract()));
              } else if (/^(mp4|webm|mov|m4v)$/.test(ext)) {
                showPreview('video', URL.createObjectURL(await f.file.extract()));
              } else if (/^(txt|md|json|js|css|html|csv|log|xml|yml|yaml)$/.test(ext)) {
                var file = await f.file.extract();
                var txt = await file.text();
                if (txt.length > 200000) txt = txt.slice(0, 200000) + '\n\n…（只显示前 200KB）';
                showPreview('text', null, txt);
              } else {
                nm.title = '这个类型不支持预览，点右边下载';
              }
            } catch (err) {
              alert('读取失败：' + (err.message || ''));
            }
          };
          var btn = document.createElement('button');
          btn.className = 'zip-btn';
          btn.textContent = '下载';
          btn.onclick = async function(){
            try {
              var file = await f.file.extract();
              var url = URL.createObjectURL(file);
              var a = document.createElement('a');
              a.href = url;
              a.download = f.file.name || 'file';
              a.click();
              setTimeout(function(){ URL.revokeObjectURL(url); }, 30000);
            } catch (err) { alert('提取失败'); }
          };
          row.append(nm, btn);
          box.append(row);
        });
      } catch (e) {
        box.textContent = '读取失败：' + (e.message || '压缩包可能损坏、加密或格式不支持');
      }
    })();
    </script>`;
  } else if (isAud) {
    preview = `<div class="audio-box">
      <div class="ap-icon">♪</div>
      <div class="ap-info">
        <div class="ap-name">${escapeHtml(name)}</div>
        <div class="ap-loading" id="apLoad">正在加载音频…</div>
        <audio id="pvAudio" controls preload="metadata" style="display:none"></audio>
      </div>
    </div>
    <script>
    (async function(){
      var a = document.getElementById('pvAudio');
      var l = document.getElementById('apLoad');
      try {
        var res = await fetch('?raw=1${codeQs}');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var blob = await res.blob();
        a.src = URL.createObjectURL(blob);
        a.style.display = 'block';
        if (l) l.style.display = 'none';
        a.play().catch(function(){});
      } catch (e) {
        if (l) { l.textContent = '加载失败：' + (e.message || '网络错误'); l.className = 'ap-loading err'; }
      }
    })();
    </script>`;
  } else if (isImg) {
    preview = `<img class="pv" src="?raw=1${codeQs}" alt="">`;
  } else if (isVid) {
    preview = `<div class="player" id="player">
      <video id="pvVideo" playsinline preload="metadata"></video>
      <div class="p-loading" id="pvLoading">
        <div class="p-bar"><span id="pvBar"></span></div>
        <p class="p-text" id="pvText">正在加载视频 0%</p>
        <p class="p-hint">加载完自动播放，别关页面</p>
      </div>
      <button class="p-big" id="pBig" type="button" aria-label="播放">
        <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
      </button>
      <div class="p-ctrl" id="pCtrl">
        <button class="p-btn" id="pPlay" type="button" aria-label="播放">
          <svg viewBox="0 0 24 24" fill="currentColor" id="pPlayIcon"><path d="M8 5v14l11-7z"/></svg>
        </button>
        <div class="p-track" id="pTrack"><span id="pFill"></span><i id="pDot"></i></div>
        <span class="p-time" id="pTime">0:00 / 0:00</span>
        <button class="p-btn" id="pFull" type="button" aria-label="全屏">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>
        </button>
      </div>
    </div>
    <script>
    (function(){
      var v = document.getElementById('pvVideo');
      var box = document.getElementById('player');
      var load = document.getElementById('pvLoading');
      var bar = document.getElementById('pvBar');
      var txt = document.getElementById('pvText');
      var big = document.getElementById('pBig');
      var ctrl = document.getElementById('pCtrl');
      var play = document.getElementById('pPlay');
      var icon = document.getElementById('pPlayIcon');
      var track = document.getElementById('pTrack');
      var fill = document.getElementById('pFill');
      var dot = document.getElementById('pDot');
      var time = document.getElementById('pTime');
      var full = document.getElementById('pFull');

      var ICON_PLAY = 'M8 5v14l11-7z';
      var ICON_PAUSE = 'M6 5h4v14H6zM14 5h4v14h-4z';

      function fmt(t){
        if (!isFinite(t)) t = 0;
        var m = Math.floor(t / 60);
        var sec = Math.floor(t % 60);
        return m + ':' + (sec < 10 ? '0' : '') + sec;
      }

      function setPlayIcon(playing){
        icon.innerHTML = '<path d="' + (playing ? ICON_PAUSE : ICON_PLAY) + '"/>';
        big.style.display = playing ? 'none' : 'grid';
      }

      function fail(msg){
        load.style.display = 'flex';
        load.className = 'p-loading err';
        txt.textContent = msg;
        bar.parentNode.style.display = 'none';
      }

      (async function(){
        try {
          var res = await fetch('?raw=1${codeQs}');
          if (!res.ok) throw new Error('HTTP ' + res.status);
          var total = Number(res.headers.get('content-length')) || 0;
          var chunks = [];
          var loaded = 0;

          if (res.body && res.body.getReader) {
            var reader = res.body.getReader();
            while (true) {
              var r = await reader.read();
              if (r.done) break;
              chunks.push(r.value);
              loaded += r.value.length;
              var pct = total ? Math.round(loaded / total * 100) : 0;
              if (total) bar.style.width = pct + '%';
              txt.textContent = total ? '正在加载视频 ' + pct + '%' : '已加载 ' + (loaded / 1048576).toFixed(1) + ' MB';
            }
          } else {
            chunks.push(await res.arrayBuffer());
          }

          v.src = URL.createObjectURL(new Blob(chunks, { type: 'video/mp4' }));
          load.style.display = 'none';
          v.play().catch(function(){});
        } catch (e) {
          fail('加载失败：' + (e.message || '网络错误') + '。点下面「下载文件」用本地播放器看。');
        }
      })();

      v.addEventListener('play', function(){ setPlayIcon(true); });
      v.addEventListener('pause', function(){ setPlayIcon(false); });
      v.addEventListener('ended', function(){ setPlayIcon(false); });
      v.addEventListener('timeupdate', function(){
        var d = v.duration || 0;
        var p = d ? (v.currentTime / d) * 100 : 0;
        fill.style.width = p + '%';
        dot.style.left = p + '%';
        time.textContent = fmt(v.currentTime) + ' / ' + fmt(d);
      });
      v.addEventListener('error', function(){
        fail('解码失败：这个视频编码浏览器不支持，转成 H.264 再传。');
      });

      function toggle(){
        if (v.paused) v.play().catch(function(){}); else v.pause();
      }
      big.addEventListener('click', toggle);
      play.addEventListener('click', toggle);
      v.addEventListener('click', toggle);

      var dragging = false;
      function seekTo(clientX){
        var r = track.getBoundingClientRect();
        var ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
        if (v.duration) v.currentTime = ratio * v.duration;
      }
      track.addEventListener('pointerdown', function(e){
        dragging = true;
        try { track.setPointerCapture(e.pointerId); } catch (err) {}
        seekTo(e.clientX);
        e.preventDefault();
      });
      track.addEventListener('pointermove', function(e){
        if (dragging) seekTo(e.clientX);
      });
      track.addEventListener('pointerup', function(){ dragging = false; });
      track.addEventListener('pointercancel', function(){ dragging = false; });

      full.addEventListener('click', function(){
        if (document.fullscreenElement) document.exitFullscreen();
        else if (box.requestFullscreen) box.requestFullscreen();
        else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
      });

      var hideTimer = null;
      function showCtrl(){
        ctrl.classList.add('on');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(function(){
          if (!v.paused) ctrl.classList.remove('on');
        }, 2600);
      }
      box.addEventListener('mousemove', showCtrl);
      box.addEventListener('touchstart', showCtrl, { passive: true });
      showCtrl();
    })();
    </script>`;
  } else if (isTxt && row.kind !== "release" && row.kind !== "multipart") {
    try {
      const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, row.path), {
        headers: githubHeaders(settings.token),
      });
      if (res.ok) {
        const meta = await res.json();
        if ((meta.size || 0) < 200 * 1024) {
          const raw = atob(String(meta.content || "").replace(/\n/g, ""));
          const text = new TextDecoder("utf-8").decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
          preview = `<pre class="pv">${escapeHtml(text)}</pre>`;
        }
      }
    } catch {
      /* 读不出就只给下载 */
    }
  }

  const sizeText = row.size ? humanSize(row.size) : "";
  const expireText = row.expires_at ? new Date(row.expires_at).toLocaleDateString("zh-CN") : "永久";

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${escapeHtml(name)} · 幻想分享</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#fbfbfd;color:#12121a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;line-height:1.6}
body::before{content:"";position:fixed;inset:-30% -20% auto -20%;height:80vh;pointer-events:none;background:radial-gradient(40vw 40vw at 20% 0%,rgba(99,102,241,.12),transparent 62%),radial-gradient(34vw 34vw at 85% 8%,rgba(6,182,212,.1),transparent 62%)}
.wrap{position:relative;max-width:760px;margin:0 auto;padding:28px 16px 60px}
.brand{display:inline-flex;align-items:center;gap:8px;font-weight:800;font-size:.92rem;letter-spacing:.04em;color:#0e7490}
.mark{width:26px;height:26px;border-radius:8px;background:linear-gradient(120deg,#0891b2,#06b6d4);color:#fff;display:grid;place-items:center;font-size:.76rem}
h1{font-size:1.35rem;margin:18px 0 6px;letter-spacing:-.02em;word-break:break-all}
.sub{margin:0 0 18px;color:#8a8a9e;font-size:.84rem}
.card{background:#fff;border:1px solid #e8e8f0;border-radius:16px;overflow:hidden;box-shadow:0 4px 12px -2px rgba(16,16,40,.06)}
.player{position:relative;background:#000;overflow:hidden;user-select:none}
.player video{display:block;width:100%;max-width:100%;height:auto;max-height:70vh;object-fit:contain;background:#000}
@media(max-width:560px){.player video{max-height:58vh}}

.p-big{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:64px;height:64px;border-radius:50%;border:0;background:rgba(255,255,255,.92);color:#111;display:grid;place-items:center;cursor:pointer;box-shadow:0 8px 30px rgba(0,0,0,.4);transition:transform .2s,opacity .2s;z-index:3}
.p-big:hover{transform:translate(-50%,-50%) scale(1.06)}
.p-big svg{width:26px;height:26px;margin-left:3px}

.p-ctrl{position:absolute;left:0;right:0;bottom:0;display:flex;align-items:center;gap:10px;padding:10px 12px 12px;background:linear-gradient(to top,rgba(0,0,0,.82),rgba(0,0,0,0));opacity:0;transition:opacity .25s;z-index:4}
.p-ctrl.on{opacity:1}
.p-btn{flex:none;width:32px;height:32px;border:0;border-radius:8px;background:transparent;color:#fff;display:grid;place-items:center;cursor:pointer;opacity:.9}
.p-btn:hover{opacity:1;background:rgba(255,255,255,.14)}
.p-btn svg{width:17px;height:17px}

.p-track{position:relative;flex:1;height:22px;display:flex;align-items:center;cursor:pointer}
.p-track::before{content:"";position:absolute;left:0;right:0;height:4px;border-radius:2px;background:rgba(255,255,255,.24)}
.p-track span{position:absolute;left:0;height:4px;width:0;border-radius:2px;background:linear-gradient(90deg,#818cf8,#22d3ee)}
.p-track i{position:absolute;left:0;width:11px;height:11px;border-radius:50%;background:#fff;transform:translateX(-50%);box-shadow:0 0 0 3px rgba(255,255,255,.2);transition:left .1s linear}

.p-time{flex:none;font-size:.74rem;color:rgba(255,255,255,.85);font-variant-numeric:tabular-nums;letter-spacing:.02em}

.p-loading{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;color:#fff;padding:24px;text-align:center;background:rgba(0,0,0,.82);z-index:5}
.p-loading.err{color:#fca5a5}
.p-bar{width:min(320px,70%);height:5px;border-radius:3px;background:rgba(255,255,255,.22);overflow:hidden}
.p-bar span{display:block;height:100%;width:0;background:linear-gradient(90deg,#818cf8,#22d3ee);transition:width .2s linear}
.p-text{margin:0;font-size:.88rem}
.p-hint{margin:0;font-size:.72rem;opacity:.6}
pre.pv{padding:16px;font-size:.82rem;line-height:1.7;white-space:pre-wrap;word-break:break-word;max-height:70vh;overflow:auto;text-align:left}
.actions{padding:16px;display:flex;gap:10px}
.btn{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;padding:13px;border-radius:12px;text-decoration:none;font-size:.92rem;font-weight:600}
.btn-main{background:#0e7490;color:#fff}
.btn-ghost{background:#f3f3f9;color:#4b4b5c}
.foot{margin-top:20px;text-align:center;color:#b4b4c4;font-size:.74rem}
</style></head>
<body><div class="wrap">
  <div class="brand"><span class="mark">幻</span>幻想 · 分享</div>
  <h1>${escapeHtml(name)}</h1>
  <p class="sub">${sizeText ? sizeText + " · " : ""}有效期至 ${expireText}</p>
  <div class="card">
    ${preview}
    <div class="actions">
      <a class="btn btn-main" href="?dl=1${codeQs}">下载文件</a>
      ${preview && isTxt ? '<a class="btn btn-ghost" href="?raw=1${codeQs}" target="_blank">在新页打开</a>' : ""}
    </div>
  </div>
  <div class="foot">由幻想分享</div>
</div></body></html>`;
}

async function getShare(token, rest, request, env) {
  const row = await env.DB.prepare(
    `SELECT token, user_id, path, name, size, expires_at, kind, asset_id, code FROM shares WHERE token = ?1`
  )
    .bind(token)
    .first();

  if (!row) return json({ error: "not_found", message: "链接不存在" }, 404);
  if (row.expires_at && row.expires_at < new Date().toISOString()) {
    return json({ error: "expired", message: "这个链接过期了" }, 410);
  }

  // 访问计数节流：同一 IP + 同一分享 5 分钟内只算一次
  try {
    const ip = await ipHash(request);
    const key = token + "|" + ip;
    const now = Date.now();
    const last = __viewThrottle.get(key) || 0;
    if (now - last > 5 * 60 * 1000) {
      __viewThrottle.set(key, now);
      if (__viewThrottle.size > 5000) __viewThrottle.clear();
      await env.DB.prepare(`UPDATE shares SET views = COALESCE(views, 0) + 1 WHERE token = ?1`)
        .bind(token)
        .run();
    }
  } catch {
    /* 计数失败不影响下载 */
  }

  const query = new URL(request.url).searchParams;

  // 提取码：通过后写一个 cookie，后续下载不用再带 code
  const scCookie = "hx_sc_" + token.slice(0, 8);
  const cookieOk = readCookie(request, scCookie) === "1";

  if (row.code && !cookieOk) {
    const given = String(query.get("code") || "").trim();
    if (given !== row.code) {
      return new Response(shareCodePage(row, given ? "提取码不对" : ""), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
  }

  const setCodeCookie = row.code
    ? {
        "Set-Cookie": `${scCookie}=1; Path=/s/${token}; HttpOnly; SameSite=Lax; Secure; Max-Age=86400`,
      }
    : {};

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const dir = safeRelPath(query.get("dir") || "");
  const fileRaw = query.get("f") || "";
  const file = fileRaw ? safeName(fileRaw) : "";

  if (row.kind === "release-multipart") {
    const parts = await releaseMultipartAssets(env, settings, { id: row.user_id }, row.path);
    if (!parts.length) return json({ error: "not_found", message: "文件不存在" }, 404);

    // 单片下载（分享页逐片合并用）
    if (query.get("part")) {
      const partNo = Number(query.get("part"));
      const target = parts.find(
        (p) => p.rawName === `${encodeRel(row.path)}.hxp${String(partNo).padStart(3, "0")}`
      );
      if (!target) return json({ error: "not_found" }, 404);

      const one = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
          settings.name
        )}/releases/assets/${target.id}`,
        { headers: { ...githubHeaders(settings.token), Accept: "application/octet-stream" } }
      );
      if (!one.ok) return json({ error: "fetch_failed" }, 502);
      return new Response(one.body, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Cache-Control": "public, max-age=86400, immutable",
          "CDN-Cache-Control": "max-age=86400",
        },
      });
    }

    // 默认打开分享页（不直接下载）
    if (query.get("dl") !== "1") {
      return new Response(multipartSharePage(row, parts.length), {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", ...setCodeCookie },
      });
    }

    const stream = new ReadableStream({
      async start(controller) {
        try {
          for (const part of parts) {
            const res = await fetch(
              `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
                settings.name
              )}/releases/assets/${part.id}`,
              { headers: { ...githubHeaders(settings.token), Accept: "application/octet-stream" } }
            );
            if (!res.ok || !res.body) continue;
            const reader = res.body.getReader();
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              controller.enqueue(value);
            }
          }
        } catch {
          /* 中断结束 */
        }
        controller.close();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": guessMime(row.name, "application/octet-stream"),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
        "Cache-Control": "private, no-store",
      },
    });
  }


  if (row.kind === "multi") {
    let items = [];
    try {
      items = JSON.parse(row.path || "[]");
    } catch {
      items = [];
    }
    const idx = query.get("f");
    if (idx !== null && (query.get("dl") === "1" || query.get("raw") === "1")) {
      const it = items[Number(idx)];
      if (!it) return json({ error: "not_found" }, 404);
      const full = `${userDir({ id: row.user_id })}/${it.path}`;
      let res;
      if (it.kind === "release" && it.asset_id) {
        res = await fetchReleaseAsset(env, settings, it.asset_id);
      } else {
        res = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, full), {
          headers: githubHeaders(settings.token),
        });
      }
      if (!res.ok) return json({ error: "fetch_failed" }, 502);
      return new Response(res.body, {
        headers: {
          "Content-Type": guessMime(it.name, res.headers.get("Content-Type")),
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(it.name)}`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    const codeParam = String(query.get("code") || "");
    return new Response(multiSharePage(row, items, codeParam), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  if (row.kind === "folder") {
    if (file) {
      const target = `${row.path}${dir ? "/" + dir : ""}/${file}`;
      const dl = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, target), {
        headers: githubHeaders(settings.token),
      });
      if (!dl.ok) return json({ error: "not_found" }, 404);
      const inline = query.get("v") === "1";
      const headers = {
        "Content-Type": guessMime(file, dl.headers.get("Content-Type")),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      };
      const cr = dl.headers.get("Content-Range");
      if (cr) headers["Content-Range"] = cr;
      if (!inline) {
        headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(file)}`;
      }
      return new Response(dl.body, { status: dl.status, headers });
    }
    return renderFolderShare(env, settings, row, dir, String(query.get("code") || ""));
  }

  const wantRaw = query.get("raw") === "1";
  const wantDl = query.get("dl") === "1";

  if (!wantRaw && !wantDl) {
    return new Response(await fileSharePage(env, settings, row, String(query.get("code") || "")), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  const upstream = githubHeaders(settings.token);
  const range = request.headers.get("Range");
  if (range) upstream.Range = range;

  let res;
  if (row.kind === "release") {
    if (row.asset_id) {
      res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
          settings.name
        )}/releases/assets/${row.asset_id}`,
        { headers: { ...upstream, Accept: "application/octet-stream" } }
      );
    }

    // asset 被替换或删除时按名字重新找
    if (!res || (!res.ok && res.status !== 206)) {
      const hit = await findReleaseAssetByName(env, settings, userDir({ id: row.user_id }), row.name);
      if (hit) {
        res = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
            settings.name
          )}/releases/assets/${hit.id}`,
          { headers: { ...upstream, Accept: "application/octet-stream" } }
        );
      }
    }

    if (!res) return json({ error: "not_found", message: "文件不存在" }, 404);
  } else {
    res = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, row.path), {
      headers: upstream,
    });
  }
  if (!res.ok && res.status !== 206) return json({ error: "fetch_failed", status: res.status }, 502);

  const headers = {
    "Content-Type": guessMime(row.name, res.headers.get("Content-Type")),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };
  const cr = res.headers.get("Content-Range");
  if (cr) headers["Content-Range"] = cr;
  if (wantDl) {
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`;
  }
  return new Response(res.body, { status: res.status, headers });
}

async function proxyRaw(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  const url = new URL(request.url);
  const r = repoFor(settings, url.searchParams.get("repo") === "backup");
  if (!r.owner) return json({ error: "no_repo" }, 400);

  const rel = safeRelPath(url.searchParams.get("path") || "");
  if (!rel) return json({ error: "bad_path" }, 400);

  const path = `${userDir(user)}/${rel}`;
  const inline = url.searchParams.get("inline") === "1";

  const upstream = githubHeaders(r.token);
  const range = request.headers.get("Range");
  if (range) upstream.Range = range;

  const res = await fetch(githubRawUrl(r.owner, r.name, r.branch, path), {
    headers: upstream,
    cf: range ? undefined : { cacheEverything: true, cacheTtl: 3600 },
  });
  if (!res.ok && res.status !== 206) {
    return json({ error: "fetch_failed", status: res.status }, 502);
  }

  const filename = path.split("/").pop() || "download";
  const headers = {
    "Content-Type": guessMime(filename, res.headers.get("Content-Type")),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };
  const contentRange = res.headers.get("Content-Range");
  if (contentRange) headers["Content-Range"] = contentRange;
  if (!inline) {
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  return new Response(res.body, { status: res.status, headers });
}

/* ---------- 管理 ---------- */

async function adminUsers(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden", message: "只有站长能看" }, 403);
  const { results } = await env.DB.prepare(
    `SELECT id, username, role, created_at, banned, ip, last_seen, qq, resume_enabled
       FROM users ORDER BY id ASC`
  ).all();
  return json({ ok: true, users: results || [] });
}

async function adminDelete(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!id) return json({ error: "bad_id" }, 400);
  if (id === user.id) return json({ error: "self", message: "不能删自己" }, 400);

  const target = await env.DB.prepare(`SELECT role FROM users WHERE id = ?1`).bind(id).first();
  if (!target) return json({ error: "not_found" }, 404);

  await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1`).bind(id).run();
  await env.DB.prepare(`DELETE FROM users WHERE id = ?1`).bind(id).run();
  return json({ ok: true });
}

async function adminPassword(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  const password = String(body?.password || "");
  if (!id) return json({ error: "bad_id" }, 400);
  if (password.length < 6 || password.length > 72) {
    return json({ error: "bad_password", message: "密码至少 6 位" }, 400);
  }

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  await env.DB.prepare(`UPDATE users SET salt = ?1, hash = ?2 WHERE id = ?3`)
    .bind(salt, hash, id)
    .run();
  await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1`).bind(id).run();
  return json({ ok: true });
}

async function repoUsage(settings, useBackup) {
  const r = repoFor(settings, useBackup);
  if (!r.owner) return { bytes: 0, files: 0, releases: 0, releaseFiles: 0 };

  let bytes = 0;
  try {
    const info = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}`,
      { headers: githubHeaders(r.token) }
    );
    if (info.ok) {
      const d = await info.json();
      bytes = (Number(d.size) || 0) * 1024;
    }
  } catch {
    /* 忽略 */
  }

  let releases = 0;
  let releaseFiles = 0;
  try {
    const rel = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(r.name)}/releases?per_page=20`,
      { headers: githubHeaders(r.token) }
    );
    if (rel.ok) {
      const list = await rel.json();
      for (const item of Array.isArray(list) ? list : []) {
        for (const a of item.assets || []) {
          releases += Number(a.size) || 0;
          releaseFiles++;
        }
      }
    }
  } catch {
    /* 忽略 */
  }

  return { bytes, releases, releaseFiles };
}

async function adminStats(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users`).first();
  const admins = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin'`).first();
  const settings = await getSettings(env);
  return json({
    ok: true,
    users: Number(total?.n) || 0,
    admins: Number(admins?.n) || 0,
    repo: publicRepo(settings),
    repo2: settings.owner2
      ? { owner: settings.owner2, name: settings.name2, branch: settings.branch2 }
      : null,
    usage: {
      main: await repoUsage(settings, false),
      backup: settings.owner2 ? await repoUsage(settings, true) : null,
    },
  });
}

function encodeRel(rel) {
  return String(rel || "").split("/").join("@@");
}

async function releaseMultipartAssets(env, settings, user, name) {
  const encName = encodeRel(name);
  const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`).bind().first();
  if (!cached || !cached.value) return [];

  let releaseId = Number(cached.value);

  // 缓存的 release 可能已被删除，重新解析
  let assets = [];
  for (let page = 1; page <= 5; page++) {
    const res = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/${releaseId}/assets?per_page=100&page=${page}`,
      { headers: githubHeaders(settings.token) }
    );
    if (res.status === 404 && page === 1) {
      try {
        releaseId = await getReleaseId(env, settings);
        const retry = await fetch(
          `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
            settings.name
          )}/releases/${releaseId}/assets?per_page=100&page=1`,
          { headers: githubHeaders(settings.token) }
        );
        if (retry.ok) {
          const chunk0 = await retry.json();
          if (Array.isArray(chunk0) && chunk0.length) {
            assets = assets.concat(chunk0);
            if (chunk0.length < 100) break;
            continue;
          }
        }
      } catch {
        /* 忽略 */
      }
      break;
    }
    if (!res.ok) break;
    const chunk = await res.json();
    if (!Array.isArray(chunk) || !chunk.length) break;
    assets = assets.concat(chunk);
    if (chunk.length < 100) break;
  }
  const prefix = `${userDir(user)}__`;
  return (Array.isArray(assets) ? assets : [])
    .filter((a) => a.name.startsWith(prefix))
    .map((a) => ({ id: a.id, rawName: a.name.slice(prefix.length), size: a.size }))
    .filter((a) => a.rawName.startsWith(encName + ".hxp"))
    .sort((a, b) => a.rawName.localeCompare(b.rawName));
}

function multipartSharePage(row, parts) {
  const name = escapeHtml(row.name || "文件");
  const size = humanSize(row.size || 0);
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex,nofollow">
<title>${name} · 幻想分享</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fbfbfd;color:#12121a;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif}
.card{width:min(400px,calc(100vw - 32px));background:#fff;border:1px solid #e8e8f0;border-radius:20px;padding:30px 24px;box-shadow:0 24px 60px -24px rgba(16,16,40,.22);text-align:center}
h1{font-size:1.05rem;margin:0 0 8px;word-break:break-all}
.sub{color:#8a8a9e;font-size:.84rem;margin:0 0 20px}
.bar{height:6px;border-radius:3px;background:#ededf5;overflow:hidden;margin-bottom:10px}
.bar span{display:block;height:100%;width:0;background:linear-gradient(90deg,#0891b2,#14b8a6);transition:width .2s}
.pct{font-size:.78rem;color:#8a8a9e}
button{width:100%;margin-top:16px;padding:13px;border:0;border-radius:12px;background:#0e7490;color:#fff;font-size:.95rem;font-weight:600;cursor:pointer}
button:disabled{opacity:.5}
</style></head>
<body><div class="card">
  <h1>${name}</h1>
  <p class="sub">${parts} 片 · ${size}</p>
  <div class="bar"><span id="bar"></span></div>
  <p class="pct" id="pct">准备下载</p>
  <button id="go">开始下载</button>
</div>
<script>
var parts = ${parts};
var name = ${JSON.stringify(row.name || "file")};
var qs = location.search;
document.getElementById("go").onclick = async function(){
  var btn = document.getElementById("go");
  btn.disabled = true;
  var bar = document.getElementById("bar");
  var pct = document.getElementById("pct");
  var chunks = new Array(parts);
  var done = 0;
  var codeParam = encodeURIComponent(new URLSearchParams(qs).get("code") || "");
  try {
    var next = 1;
    async function worker() {
      while (true) {
        var i = next++;
        if (i > parts) return;
        for (var attempt = 0; attempt < 3; attempt++) {
          try {
            var res = await fetch("?part=" + i + "&code=" + codeParam);
            if (!res.ok) throw new Error("第 " + i + " 片失败");
            chunks[i - 1] = await res.blob();
            done++;
            var p = Math.round(done / parts * 100);
            bar.style.width = p + "%";
            pct.textContent = "下载中 " + p + "%（" + done + "/" + parts + "）";
            break;
          } catch (e) {
            if (attempt === 2) throw e;
            await new Promise(function(r){ setTimeout(r, 600 * (attempt + 1)); });
          }
        }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()]);
    var blob = new Blob(chunks, { type: "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 60000);
    pct.textContent = "下载完成";
  } catch (e) {
    pct.textContent = "失败：" + e.message;
    btn.disabled = false;
  }
};
</script></body></html>`;
}

async function downloadReleaseMultipart(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const url = new URL(request.url);
  const name = safeName(url.searchParams.get("name") || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const parts = await releaseMultipartAssets(env, settings, user, name);
  if (!parts.length) return json({ error: "not_found" }, 404);

  // 单片下载（前端逐片合并，避免 Worker 超时）
  const partNo = Number(url.searchParams.get("part"));
  if (partNo) {
    const target = parts.find(
      (p) => p.rawName === `${encodeRel(name)}.hxp${String(partNo).padStart(3, "0")}`
    );
    if (!target) return json({ error: "not_found" }, 404);

    const one = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/assets/${target.id}`,
      { headers: { ...githubHeaders(settings.token), Accept: "application/octet-stream" } }
    );
    if (!one.ok) return json({ error: "fetch_failed" }, 502);
    return new Response(one.body, {
      headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store" },
    });
  }

  const stream = new ReadableStream({
    async start(controller) {
      try {
        for (const part of parts) {
          const res = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
              settings.name
            )}/releases/assets/${part.id}`,
            { headers: { ...githubHeaders(settings.token), Accept: "application/octet-stream" } }
          );
          if (!res.ok || !res.body) continue;
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        }
      } catch {
        /* 中断就结束 */
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": guessMime(name, "application/octet-stream"),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

async function deleteReleaseMultipart(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  if (!name) return json({ error: "bad_name" }, 400);

  const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`).bind().first();
  if (!cached || !cached.value) return json({ error: "no_release" }, 400);

  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/releases/${cached.value}/assets?per_page=100`,
    { headers: githubHeaders(settings.token) }
  );
  if (!res.ok) return json({ error: "list_failed" }, 502);

  const assets = await res.json();
  const prefix = `${userDir(user)}__`;
  const targets = (Array.isArray(assets) ? assets : [])
    .filter((a) => a.name.startsWith(prefix))
    .filter((a) => {
      const raw = a.name.slice(prefix.length);
      return raw.startsWith(name + ".hxp") || raw === name + ".hxm.json";
    });

  let deleted = 0;
  for (const a of targets) {
    const del = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/assets/${a.id}`,
      { method: "DELETE", headers: githubHeaders(settings.token) }
    );
    if (del.ok) deleted++;
  }

  return json({ ok: true, deleted });
}

async function getAsset(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  const r = repoFor(settings, false);
  if (!r.owner) return json({ error: "no_repo" }, 400);

  const url = new URL(request.url);
  let id = Number(url.searchParams.get("id")) || 0;
  const name = safeName(url.searchParams.get("name") || "download");
  const wantDl = url.searchParams.get("dl") === "1";

  // id 缺失或失效时，按名字在 Releases 里找
  if (!id && name) {
    try {
      const relId = await getReleaseId(env, settings);
      const listRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
          settings.name
        )}/releases/${relId}/assets?per_page=100`,
        { headers: githubHeaders(settings.token) }
      );
      if (listRes.ok) {
        const list = await listRes.json();
        const hit = (Array.isArray(list) ? list : []).find(
          (a) => a.name === `${userDir(user)}__${name}` || a.name.endsWith("__" + name)
        );
        if (hit) id = hit.id;
      }
    } catch {
      /* 忽略 */
    }
  }

  if (!id) return json({ error: "not_found", message: "文件不存在" }, 404);

  const upstream = { ...githubHeaders(r.token), Accept: "application/octet-stream" };
  const range = request.headers.get("Range");
  if (range) upstream.Range = range;

  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(r.owner)}/${encodeURIComponent(
      r.name
    )}/releases/assets/${id}`,
    { headers: upstream, cf: range ? undefined : { cacheEverything: true, cacheTtl: 3600 } }
  );
  if (!res.ok && res.status !== 206) {
    return json({ error: "fetch_failed", status: res.status }, 502);
  }

  const headers = {
    "Content-Type": guessMime(name, res.headers.get("Content-Type")),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };
  const cr = res.headers.get("Content-Range");
  if (cr) headers["Content-Range"] = cr;
  if (wantDl) {
    headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  return new Response(res.body, { status: res.status, headers });
}

async function previewFile(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const rel = safeRelPath(new URL(request.url).searchParams.get("path") || "");
  if (!rel) return json({ error: "bad_path" }, 400);

  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, `${userDir(user)}/${rel}`), {
    headers: githubHeaders(settings.token),
  });
  if (!res.ok) return json({ error: "not_found" }, 404);

  const meta = await res.json();
  if (meta.size > 200 * 1024) return json({ error: "too_large", message: "文件超过 200KB，预览不了" }, 413);

  const raw = atob(String(meta.content || "").replace(/\n/g, ""));
  const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
  const text = new TextDecoder("utf-8").decode(bytes);

  return json({ ok: true, name: meta.name, size: meta.size, content: text });
}

async function myQuota(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  return json({ ok: true, ...(await getQuota(env, user)) });
}

async function takeQuota(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);
  const res = await consumeQuota(env, user);
  if (!res.ok) {
    return json(
      {
        error: "quota_exceeded",
        message: `本月 ${res.limit} 次改名额度已用完，下个月 1 号重置。需要更多请到主页联系站长`,
        ...res,
      },
      429
    );
  }
  return json({ ok: true, ...res });
}

async function adminBan(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  const action = body?.action === "unban" ? "unban" : "ban";
  const target = body?.target === "ip" ? "ip" : "user";
  if (!id) return json({ error: "bad_id" }, 400);
  if (id === user.id) return json({ error: "self", message: "不能封自己" }, 400);

  const row = await env.DB.prepare(`SELECT id, username, ip_hash FROM users WHERE id = ?1`)
    .bind(id)
    .first();
  if (!row) return json({ error: "not_found" }, 404);

  if (target === "user") {
    await env.DB.prepare(`UPDATE users SET banned = ?1 WHERE id = ?2`)
      .bind(action === "ban" ? 1 : 0, id)
      .run();
    if (action === "ban") {
      await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1`).bind(id).run();
    }
    return json({ ok: true, target, action, id });
  }

  if (!row.ip_hash) return json({ error: "no_ip", message: "这个账号没记录 IP" }, 400);
  const key = "ip:" + row.ip_hash;
  if (action === "ban") {
    await env.DB.prepare(
      `INSERT INTO bans (key, reason, created_at) VALUES (?1, ?2, ?3)
       ON CONFLICT(key) DO NOTHING`
    )
      .bind(key, "封禁用户 " + row.username, new Date().toISOString())
      .run();
    await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?1`).bind(id).run();
  } else {
    await env.DB.prepare(`DELETE FROM bans WHERE key = ?1`).bind(key).run();
  }
  return json({ ok: true, target, action, id });
}

async function adminBans(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);
  const { results } = await env.DB.prepare(
    `SELECT key, reason, created_at FROM bans ORDER BY created_at DESC LIMIT 200`
  ).all();
  return json({ ok: true, bans: results || [] });
}

async function adminFiles(request, env) {
  const admin = await currentUser(request, env);
  if (!isAdmin(admin)) return json({ error: "forbidden" }, 403);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const url = new URL(request.url);
  const userId = Number(url.searchParams.get("id"));
  const path = safeRelPath(url.searchParams.get("path") || "");
  if (!userId) return json({ error: "bad_id" }, 400);

  const base = `u_${userId}`;
  const target = path ? `${base}/${path}` : base;

  const res = await fetch(githubContentsUrl(settings.owner, settings.name, settings.branch, target), {
    headers: githubHeaders(settings.token),
  });

  if (res.status === 404) return json({ ok: true, items: [] });
  if (!res.ok) return json({ error: "github_error", status: res.status }, 502);

  const data = await res.json();
  const items = (Array.isArray(data) ? data : [data])
    .filter((it) => it && (it.type === "file" || it.type === "dir") && it.name !== ".gitkeep")
    .map((it) => ({
      name: it.name,
      path: it.path.slice(base.length + 1),
      fullPath: it.path,
      type: it.type,
      size: it.size || 0,
      kind: "repo",
    }));

  return json({ ok: true, items });
}

async function adminRaw(request, env) {
  const admin = await currentUser(request, env);
  if (!isAdmin(admin)) return json({ error: "forbidden" }, 403);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const url = new URL(request.url);
  const userId = Number(url.searchParams.get("id"));
  const path = safeRelPath(url.searchParams.get("path") || "");
  if (!userId || !path) return json({ error: "bad_request" }, 400);

  const full = `u_${userId}/${path}`;
  const upstream = githubHeaders(settings.token);
  const range = request.headers.get("Range");
  if (range) upstream.Range = range;

  const res = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, full), {
    headers: upstream,
  });
  if (!res.ok && res.status !== 206) return json({ error: "fetch_failed" }, 502);

  const filename = path.split("/").pop() || "download";
  const headers = {
    "Content-Type": guessMime(filename, res.headers.get("Content-Type")),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
  };
  const cr = res.headers.get("Content-Range");
  if (cr) headers["Content-Range"] = cr;
  headers["Content-Disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;

  return new Response(res.body, { status: res.status, headers });
}

async function adminResume(request, env) {
  const admin = await currentUser(request, env);
  if (!isAdmin(admin)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const enable = body?.enable ? 1 : 0;
  const ids = Array.isArray(body?.ids)
    ? body.ids.map(Number).filter((n) => n > 0)
    : body?.id
    ? [Number(body.id)]
    : [];

  if (!ids.length) return json({ error: "bad_ids" }, 400);

  for (const id of ids) {
    await env.DB.prepare(`UPDATE users SET resume_enabled = ?1 WHERE id = ?2`)
      .bind(enable, id)
      .run();
  }

  return json({ ok: true, updated: ids.length, enable: Boolean(enable) });
}

async function adminActivity(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const { results } = await env.DB.prepare(
    `SELECT a.id, a.action, a.name, a.size, a.created_at, u.username
       FROM activity a
       LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.id DESC
      LIMIT 300`
  ).all();

  return json({ ok: true, items: results || [] });
}

async function adminQuota(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const period = monthKey();
  const fallback = await getDefaultQuota(env);
  const { results: users } = await env.DB.prepare(
    `SELECT id, username, role FROM users ORDER BY id ASC`
  ).all();
  const { results: rows } = await env.DB.prepare(
    `SELECT user_id, used, limit_n FROM quotas WHERE period = ?1`
  )
    .bind(period)
    .all();

  const map = new Map((rows || []).map((r) => [r.user_id, r]));
  const list = (users || []).map((u) => {
    const r = map.get(u.id);
    const used = Number(r?.used) || 0;
    const limit = r?.limit_n === null || r?.limit_n === undefined ? fallback : Number(r.limit_n);
    return { id: u.id, username: u.username, role: u.role, used, limit, remaining: Math.max(0, limit - used) };
  });

  return json({ ok: true, period, defaultLimit: fallback, users: list });
}

async function adminSetQuota(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden" }, 403);

  const body = await request.json().catch(() => null);
  const period = monthKey();

  if (body?.scope === "default") {
    const n = Math.max(0, Math.min(9999, Number(body?.limit) || 0));
    await setSetting(env, "rename_quota", String(n));
    return json({ ok: true, defaultLimit: n });
  }

  const id = Number(body?.id);
  const limit = Math.max(0, Math.min(9999, Number(body?.limit) || 0));
  if (!id) return json({ error: "bad_id" }, 400);

  await env.DB.prepare(
    `INSERT INTO quotas (user_id, period, used, limit_n) VALUES (?1, ?2, 0, ?3)
     ON CONFLICT(user_id, period) DO UPDATE SET limit_n = excluded.limit_n`
  )
    .bind(id, period, limit)
    .run();

  return json({ ok: true, id, limit });
}

async function health(_request, env) {
  return json({
    ok: true,
    service: "huanxiang",
    db: Boolean(env.DB),
    turnstile: turnstileOn(env),
    turnstileKey: turnstileKey(env),
    time: new Date().toISOString(),
  });
}
/* ---------- router ---------- */

const ROUTES = {
  "POST register": register,
  "POST login": login,
  "POST logout": logout,
  "GET me": me,
  "GET boot": boot,
  "GET site": getSite,
  "POST site": saveSite,
  "GET files": listFiles,
  "POST mkdir": makeDir,
  "POST folder-delete": deleteVirtualFolder,
  "POST upload": uploadFile,
  "POST part": uploadPart,
  "POST rmdir": deleteDir,
  "POST rename": renameItem,
  "GET dirs": listDirs,
  "POST move": moveItem,
  "POST delete": deleteFile,
  "GET search": searchFiles,
  "GET chat": chatList,
  "GET chat/wait": chatWait,
  "GET chat/online": chatOnline,
  "GET chat/users": chatUsers,
  "POST chat": chatSend,
  "POST chat/delete": chatDelete,
  "POST sticker": uploadSticker,
  "GET stickers": listStickers,
  "GET sticker": getSticker,
  "GET posts": postList,
  "GET post": postGet,
  "POST post": postSave,
  "POST post/delete": postDelete,
  "GET public/files": publicFiles,
  "POST public/upload": publicUpload,
  "POST public/copy": publicCopy,
  "POST public/delete": publicDelete,
  "GET public/download": publicDownload,
  "POST public/report": publicReport,
  "GET admin/reports": adminReports,
  "GET admin/release-debug": adminReleaseDebug,
  "POST admin/report-done": adminReportDone,
  "POST quick": quickShare,
  "GET quick/history": quickHistory,
  "POST avatar": uploadAvatar,
  "GET avatar": getAvatar,
  "GET trash": listTrash,
  "POST trash/restore": restoreTrash,
  "POST trash/purge": purgeTrash,
  "POST share": createShare,
  "GET shares": listMyShares,
  "POST share/delete": deleteMyShare,
  "POST share/note": setShareNote,
  "GET raw": proxyRaw,
  "GET preview": previewFile,
  "GET quota": myQuota,
  "POST quota": takeQuota,
  "GET admin/quota": adminQuota,
  "GET admin/activity": adminActivity,
  "POST admin/resume": adminResume,
  "GET parts": listParts,
  "GET admin/files": adminFiles,
  "GET admin/raw": adminRaw,
  "POST admin/ban": adminBan,
  "GET admin/bans": adminBans,
  "POST admin/quota": adminSetQuota,
  "GET asset": getAsset,
  "GET release-multipart": downloadReleaseMultipart,
  "POST release-multipart/delete": deleteReleaseMultipart,
  "GET admin/users": adminUsers,
  "POST admin/delete": adminDelete,
  "POST admin/password": adminPassword,
  "GET admin/stats": adminStats,
  "GET health": health,
};

async function handleApi(request, env) {
  const { pathname } = new URL(request.url);

  if (pathname.startsWith("/s/")) {
    const parts = pathname.slice(3).split("/");
    const token = parts[0];
    if (!env.DB) return json({ error: "no_db" }, 503);
    try {
      return await getShare(token, parts.slice(1).join("/"), request, env);
    } catch (err) {
      return json({ error: "server_error", message: String(err) }, 500);
    }
  }

  const path = pathname.replace(/^\/api\/?/, "").replace(/\/+$/, "");

  // 保留原有探针
  if (path === "hello") return Response.json({ message: "Hello from the API" });

  // 部署自检：只报告变量是否存在，不返回值
  if (path === "diag") {
    let users = -1;
    if (env.DB) {
      try {
        const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users`).first();
        users = Number(row?.n) || 0;
      } catch (err) {
        users = -2;
      }
    }
    return json({
      db: Boolean(env.DB),
      admin_user_set: Boolean(env.ADMIN_USER),
      admin_pass_set: Boolean(env.ADMIN_PASSWORD),
      admin_user: env.ADMIN_USER || null,
      users,
      now: new Date().toISOString(),
    });
  }

  const clientIp = await ipHash(request);
  if (env.DB) {
    const ipBan = await env.DB.prepare(`SELECT 1 AS x FROM bans WHERE key = ?1`)
      .bind("ip:" + clientIp)
      .first();
    if (ipBan) {
      const who = await currentUser(request, env);
      if (!isAdmin(who)) return json({ error: "banned", message: "该 IP 已被封禁" }, 403);
    }
  }

  if (!env.DB && path !== "health") {
    return json({ error: "no_db", message: "还没绑定 D1 数据库" }, 503);
  }

  const handler = ROUTES[`${request.method} ${path}`];
  if (!handler) return json({ error: "not_found", path }, 404);

  try {
    if (env.DB) await ensureAdmin(env);
    return await handler(request, env);
  } catch (err) {
    return json({ error: "server_error", message: String(err), detail: String(err) }, 500);
  }
}

export default {
  async fetch(request, env) {
    const parsed = new URL(request.url);

    if (LEGACY_HOSTS.includes(parsed.hostname)) {
      return Response.redirect(
        `https://${CANONICAL_HOST}${parsed.pathname}${parsed.search}`,
        301
      );
    }

    const { pathname } = parsed;

    // robots.txt：不让爬虫进接口和分享
    if (pathname === "/robots.txt") {
      return withSecurityHeaders(
        new Response(
          "User-agent: *\nDisallow: /api/\nDisallow: /s/\nDisallow: /admin.html\nAllow: /\n",
          { headers: { "Content-Type": "text/plain; charset=utf-8" } }
        )
      );
    }

    if (pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/s/")) {
      return withSecurityHeaders(await handleApi(request, env));
    }

    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get("Content-Type") || "";

    // HTML / JS / CSS：每次都回源校验（no-cache），保证改完立刻生效
    if (type.includes("text/html") || /\.(js|css)$/.test(pathname)) {
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "no-cache, must-revalidate");
      return withSecurityHeaders(new Response(res.body, { status: res.status, headers }));
    }

    // 图片 / 字体 / wasm：长缓存（内容变了才换文件名，这里是固定资源）
    if (/\.(png|jpe?g|gif|webp|svg|ico|woff2?|ttf|wasm)$/i.test(pathname)) {
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "public, max-age=604800, immutable");
      return withSecurityHeaders(new Response(res.body, { status: res.status, headers }));
    }

    return withSecurityHeaders(res);
  },
};
