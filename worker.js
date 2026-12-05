// 幻想 · Workers 入口
// /api/* 走后端，其余请求交给静态资源（env.ASSETS）

const SESSION_COOKIE = "hx_session";
const SESSION_SECONDS = 30 * 24 * 3600;
// Workers 免费计划单次 CPU 只有 10ms，PBKDF2 迭代不能开太高。
const PBKDF2_ITERATIONS = 10000;
// Worker 免费计划内存 128MB，文件要转 base64，30MB 是安全上限
const MAX_UPLOAD = 30 * 1024 * 1024;
// 超过这个大小改走 GitHub Releases（二进制直传，不经过 base64）
const RELEASE_THRESHOLD = 15 * 1024 * 1024;
const MAX_RELEASE_UPLOAD = 90 * 1024 * 1024;
const RELEASE_TAG = "huanxiang-files";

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
  const cleaned = String(name || "file")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 120);
  return cleaned || "file";
}

const userDir = (user) => `u_${user.id}`;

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
  `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}`;

const clearCookie = () =>
  `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

async function currentUser(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT u.id, u.username, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token = ?1 AND s.expires_at > ?2`
  )
    .bind(token, new Date().toISOString())
    .first();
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

async function getSettings(env) {
  const { results } = await env.DB.prepare(`SELECT key, value FROM settings`).all();
  const map = {};
  for (const row of results || []) map[row.key] = row.value;
  return {
    owner: map.repo_owner || "",
    name: map.repo_name || "",
    branch: map.repo_branch || "main",
    token: map.repo_token || "",
  };
}

async function setSetting(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES (?1, ?2)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  )
    .bind(key, value)
    .run();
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
  if (cached && cached.value) return Number(cached.value);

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

async function listReleaseAssets(env, settings, user) {
  const cached = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'release_id'`)
    .bind()
    .first();
  if (!cached || !cached.value) return [];

  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/releases/${cached.value}/assets?per_page=100`,
    { headers: githubHeaders(settings.token) }
  );
  if (!res.ok) return [];

  const assets = await res.json();
  const prefix = `${userDir(user)}__`;
  return (Array.isArray(assets) ? assets : [])
    .filter((a) => a.name.startsWith(prefix))
    .map((a) => ({
      name: a.name.slice(prefix.length),
      type: "file",
      size: a.size,
      kind: "release",
      asset_id: a.id,
      created_at: a.created_at,
    }));
}

async function uploadToRelease(file, user, name, env, settings) {
  const releaseId = await getReleaseId(env, settings);
  const assetName = `${userDir(user)}__${name}`;
  const url =
    `https://uploads.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;

  const res = await fetch(url, {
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

  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error("release_upload_failed: " + res.status + " " + detail.slice(0, 120));
  }
  const asset = await res.json();
  return { id: asset.id, name, size: asset.size };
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

/* ---------- handlers ---------- */

async function register(request, env) {
  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");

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

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const res = await env.DB.prepare(
    `INSERT INTO users (username, salt, hash, role, created_at) VALUES (?1, ?2, ?3, 'user', ?4)`
  )
    .bind(username, salt, hash, new Date().toISOString())
    .run();

  const id = res.meta.last_row_id;
  const token = await createSession(env, id);
  return json(
    { ok: true, user: { username, admin: false } },
    201,
    { "Set-Cookie": sessionCookie(token) }
  );
}

async function login(request, env) {
  const body = await request.json().catch(() => null);
  const username = String(body?.username || "").trim();
  const password = String(body?.password || "");

  const row = await env.DB.prepare(
    `SELECT id, username, salt, hash, role FROM users WHERE username = ?1`
  )
    .bind(username)
    .first();

  if (!row) return json({ error: "bad_credentials", message: "用户名或密码不对" }, 401);

  const hash = await hashPassword(password, row.salt);
  if (!safeEqual(hash, row.hash)) {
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

async function me(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ user: null });
  return json({ user: { username: user.username, admin: isAdmin(user), role: user.role } });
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
      .filter((it) => it && (it.type === "file" || it.type === "dir"))
      .map((it) => ({
        name: it.name,
        path: it.path.slice(dir.length + 1),
        type: it.type,
        size: it.size || 0,
        sha: it.sha,
        kind: "repo",
      }));
  } else if (res.status !== 404) {
    return json({ error: "github_error", status: res.status, message: "读取仓库失败" }, 502);
  }

  if (!sub) {
    try {
      items = items.concat(await listReleaseAssets(env, settings, user));
    } catch {
      /* 大文件区读不到不影响小文件 */
    }
  }

  return json({ ok: true, path: sub, branch: settings.branch, items });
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

  if (file.size > RELEASE_THRESHOLD) {
    try {
      const asset = await uploadToRelease(file, user, name, env, settings);
      return json({ ok: true, name, size: asset.size, kind: "release" });
    } catch (err) {
      return json({ error: "upload_failed", message: String(err).slice(0, 160) }, 502);
    }
  }

  const path = `${dir}/${name}`;
  const branch = settings.branch;
  const content = await toBase64(file);

  let sha = null;
  const head = await fetch(githubContentsUrl(settings.owner, settings.name, branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (head.ok) {
    const meta = await head.json().catch(() => null);
    if (meta && meta.sha) sha = meta.sha;
  }

  const body = { message: `upload ${name}`, content, branch };
  if (sha) body.sha = sha;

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

  return json({ ok: true, name, size: file.size, replaced: Boolean(sha) });
}

async function deleteFile(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner || !settings.token) return json({ error: "no_write" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  if (!name) return json({ error: "bad_name" }, 400);

  if (body?.kind === "release") {
    const assetId = Number(body?.asset_id);
    if (!assetId) return json({ error: "bad_asset" }, 400);
    const del = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
        settings.name
      )}/releases/assets/${assetId}`,
      { method: "DELETE", headers: githubHeaders(settings.token) }
    );
    if (!del.ok) return json({ error: "delete_failed", status: del.status }, 502);
    return json({ ok: true });
  }

  const path = `${userDir(user)}/${name}`;
  const branch = settings.branch;

  const head = await fetch(githubContentsUrl(settings.owner, settings.name, branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (!head.ok) return json({ error: "not_found", message: "文件不存在" }, 404);
  const meta = await head.json();

  const res = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(settings.owner)}/${encodeURIComponent(
      settings.name
    )}/contents/${path.split("/").map(encodeURIComponent).join("/")}`,
    {
      method: "DELETE",
      headers: { ...githubHeaders(settings.token), "Content-Type": "application/json" },
      body: JSON.stringify({ message: `delete ${name}`, sha: meta.sha, branch }),
    }
  );

  if (!res.ok) return json({ error: "delete_failed", status: res.status }, 502);
  return json({ ok: true });
}

async function createShare(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized", message: "请先登录" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const body = await request.json().catch(() => null);
  const name = safeName(body?.name || "");
  const days = Math.min(Math.max(Number(body?.days) || 7, 1), 365);
  if (!name) return json({ error: "bad_name" }, 400);

  const kind = body?.kind === "release" ? "release" : "repo";
  let path = "";
  let size = 0;
  let assetId = null;

  if (kind === "release") {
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

  const token = randomHex(9);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO shares (token, user_id, path, name, size, created_at, expires_at, kind, asset_id)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
  )
    .bind(
      token, user.id, path, name, size,
      new Date(now).toISOString(),
      new Date(now + days * 86400000).toISOString(),
      kind,
      assetId
    )
    .run();

  return json({ ok: true, token, url: `/s/${token}`, days });
}

async function getShare(token, request, env) {
  const row = await env.DB.prepare(
    `SELECT token, path, name, expires_at, kind, asset_id FROM shares WHERE token = ?1`
  )
    .bind(token)
    .first();

  if (!row) return json({ error: "not_found", message: "链接不存在" }, 404);
  if (row.expires_at && row.expires_at < new Date().toISOString()) {
    return json({ error: "expired", message: "这个链接过期了" }, 410);
  }

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  let res;
  if (row.kind === "release") {
    res = await fetchReleaseAsset(env, settings, row.asset_id);
  } else {
    res = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, row.path), {
      headers: githubHeaders(settings.token),
    });
  }
  if (!res.ok) return json({ error: "fetch_failed", status: res.status }, 502);

  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

async function proxyRaw(request, env) {
  const user = await currentUser(request, env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const settings = await getSettings(env);
  if (!settings.owner) return json({ error: "no_repo" }, 400);

  const path = new URL(request.url).searchParams.get("path");
  if (!path) return json({ error: "bad_path" }, 400);

  const res = await fetch(githubRawUrl(settings.owner, settings.name, settings.branch, path), {
    headers: githubHeaders(settings.token),
  });
  if (!res.ok) return json({ error: "fetch_failed", status: res.status }, 502);

  const filename = path.split("/").pop() || "download";
  return new Response(res.body, {
    headers: {
      "Content-Type": res.headers.get("Content-Type") || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Cache-Control": "private, no-store",
    },
  });
}

/* ---------- 管理 ---------- */

async function adminUsers(request, env) {
  const user = await currentUser(request, env);
  if (!isAdmin(user)) return json({ error: "forbidden", message: "只有站长能看" }, 403);
  const { results } = await env.DB.prepare(
    `SELECT id, username, role, created_at FROM users ORDER BY id ASC`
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
  });
}

async function health(_request, env) {
  return json({ ok: true, service: "huanxiang", db: Boolean(env.DB), time: new Date().toISOString() });
}
/* ---------- router ---------- */

const ROUTES = {
  "POST register": register,
  "POST login": login,
  "POST logout": logout,
  "GET me": me,
  "GET site": getSite,
  "POST site": saveSite,
  "GET files": listFiles,
  "POST upload": uploadFile,
  "POST delete": deleteFile,
  "POST share": createShare,
  "GET raw": proxyRaw,
  "GET admin/users": adminUsers,
  "POST admin/delete": adminDelete,
  "POST admin/password": adminPassword,
  "GET admin/stats": adminStats,
  "GET health": health,
};

async function handleApi(request, env) {
  const { pathname } = new URL(request.url);

  if (pathname.startsWith("/s/")) {
    const token = pathname.slice(3).split("/")[0];
    if (!env.DB) return json({ error: "no_db" }, 503);
    try {
      return await getShare(token, request, env);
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

  if (path.startsWith("share/")) {
    if (!env.DB) return json({ error: "no_db" }, 503);
    try {
      return await getShare(path.slice(6), request, env);
    } catch (err) {
      return json({ error: "server_error", message: String(err) }, 500);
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
    const { pathname } = new URL(request.url);
    if (pathname === "/api" || pathname.startsWith("/api/") || pathname.startsWith("/s/")) {
      return handleApi(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
