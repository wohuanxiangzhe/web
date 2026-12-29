// 临时自测：用内存 D1 mock 跑一遍核心流程（跑完删除）
import crypto from "node:crypto";

const src = (await import("node:fs")).readFileSync("./worker.js", "utf8");
const patched = src + "\nexport { handleApi, licenseState, applyUpdate };\n";
(await import("node:fs")).writeFileSync("./w_under_test.mjs", patched);
const mod = await import("./w_under_test.mjs");

/* ---------- 内存 D1 mock ---------- */
function norm(s) {
  return String(s).replace(/\s+/g, " ").trim();
}

function makeState() {
  return { licenses: [], devices: [], logs: [], rate: new Map(), seq: 100 };
}

function first(q, a, st) {
  if (q.startsWith("SELECT COUNT(*) AS n FROM logs WHERE action = ?1 AND ip = ?2 AND created_at > ?3")) {
    const n = st.logs.filter((l) => l.action === a[0] && l.ip === a[1] && l.created_at > a[2]).length;
    return { n };
  }
  if (q.includes("FROM licenses WHERE key_flat = ?1")) {
    return st.licenses.find((l) => l.key_flat === a[0]) || null;
  }
  if (q.includes("FROM rate_limits WHERE bucket = ?1 AND ip = ?2")) {
    return st.rate.get(a[0] + "|" + a[1]) || null;
  }
  if (q === "SELECT id FROM devices WHERE key_flat = ?1 AND device = ?2") {
    return st.devices.find((d) => d.key_flat === a[0] && d.device === a[1]) || null;
  }
  throw new Error("mock first 未处理: " + q);
}

function all(q, a, st) {
  if (q.startsWith("SELECT device, first_seen, last_seen, ip, ua FROM devices WHERE key_flat = ?1")) {
    return st.devices.filter((d) => d.key_flat === a[0]);
  }
  throw new Error("mock all 未处理: " + q);
}

function run(q, a, st) {
  if (q.startsWith("INSERT INTO rate_limits")) {
    const [bucket, ip, win] = a;
    const k = bucket + "|" + ip;
    const cur = st.rate.get(k);
    if (!cur) st.rate.set(k, { bucket, ip, window_start: win, count: 1 });
    else if (cur.window_start === win) cur.count++;
    else { cur.window_start = win; cur.count = 1; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("DELETE FROM rate_limits")) {
    for (const [k, v] of st.rate) if (v.window_start < a[0]) st.rate.delete(k);
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("INSERT INTO logs")) {
    st.logs.push({ key: a[0], device: a[1], action: a[2], code: a[3], ip: a[4], created_at: a[5] });
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET activated_at = ?1, expires_at = ?2 WHERE id = ?3")) {
    const l = st.licenses.find((x) => x.id === a[2]);
    if (l) { l.activated_at = a[0]; l.expires_at = a[1]; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE devices SET last_seen = ?1, ip = ?2 WHERE key_flat = ?3 AND device = ?4")) {
    const d = st.devices.find((x) => x.key_flat === a[2] && x.device === a[3]);
    if (d) { d.last_seen = a[0]; d.ip = a[1]; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE devices SET last_seen = ?1, ip = ?2 WHERE id = ?3")) {
    const d = st.devices.find((x) => x.id === a[2]);
    if (d) { d.last_seen = a[0]; d.ip = a[1]; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("INSERT INTO devices")) {
    st.devices.push({
      key_flat: a[0], device: a[1], first_seen: a[2], last_seen: a[3], ip: a[4], ua: a[5], id: st.seq++,
    });
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET used_count = COALESCE(used_count, 0) + 1, last_used_at = ?1 WHERE id = ?2")) {
    const l = st.licenses.find((x) => x.id === a[1]);
    if (l) { l.used_count = (l.used_count || 0) + 1; l.last_used_at = a[0]; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET expires_at = ?1, days = ?2, status = 1 WHERE key_flat = ?3")) {
    const l = st.licenses.find((x) => x.key_flat === a[2]);
    if (l) { l.expires_at = a[0]; l.days = a[1]; l.status = 1; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET days = ?1, status = 1 WHERE key_flat = ?2")) {
    const l = st.licenses.find((x) => x.key_flat === a[1]);
    if (l) { l.days = a[0]; l.status = 1; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET expires_at = NULL, days = 0, status = 1 WHERE key_flat = ?1")
    || q.startsWith("UPDATE licenses SET days = 0, expires_at = NULL, status = 1 WHERE key_flat = ?1")) {
    const l = st.licenses.find((x) => x.key_flat === a[0]);
    if (l) { l.expires_at = null; l.days = 0; l.status = 1; }
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("UPDATE licenses SET status = ?1 WHERE key_flat = ?2")) {
    const l = st.licenses.find((x) => x.key_flat === a[1]);
    if (l) l.status = a[0];
    return { meta: { changes: 1 } };
  }
  if (q.startsWith("DELETE FROM devices WHERE key_flat = ?1 AND device = ?2")) {
    const before = st.devices.length;
    st.devices = st.devices.filter((d) => !(d.key_flat === a[0] && d.device === a[1]));
    return { meta: { changes: before - st.devices.length } };
  }
  throw new Error("mock run 未处理: " + q);
}

function makeEnv(state, extra = {}) {
  return {
    DB: {
      prepare(sql) {
        const q = norm(sql);
        let args = [];
        const stmt = {
          bind(...a) { args = a; return stmt; },
          async first() { return first(q, args, state); },
          async all() { const r = all(q, args, state); return { results: r }; },
          async run() { return run(q, args, state); },
        };
        return stmt;
      },
    },
    ...extra,
  };
}

function req(path, { method = "GET", ip = "1.1.1.1", body = null } = {}) {
  const headers = { "CF-Connecting-IP": ip, "User-Agent": "test-agent" };
  if (body) headers["Content-Type"] = "application/json";
  return new Request("https://verify.test" + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function call(env, path, opts) {
  const res = await mod.handleApi(req(path, opts), env);
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { status: res.status, data, headers: res.headers };
}

/* ---------- 造数据 ---------- */
const state = makeState();
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const mk = (o) => ({
  id: state.seq++, key: o.key, key_flat: o.key.replace(/-/g, ""), status: 1, type: o.type || null,
  batch: o.batch || null, days: o.days ?? 0, start_mode: o.start_mode || "created",
  created_at: iso(now), activated_at: o.activated_at ?? null, expires_at: o.expires_at ?? null,
  max_devices: o.max_devices ?? 1, note: o.note || null, used_count: 0, last_used_at: null,
});

state.licenses.push(
  mk({ key: "AAAA-BBBB-CCCC-DDDD", days: 30, expires_at: iso(now + 30 * 86400000), max_devices: 1, type: "月卡" }),
  mk({ key: "EEEE-FFFF-GGGG-HHHH", days: 7, start_mode: "activation", expires_at: null, max_devices: 2 }),
  mk({ key: "IIII-JJJJ-KKKK-LLLL", days: 30, expires_at: iso(now - 86400000) }),
  mk({ key: "MMMM-NNNN-OOOO-PPPP", days: 30, expires_at: iso(now + 30 * 86400000), max_devices: 1 }),
  mk({ key: "QQQQ-RRRR-SSSS-TTTT", days: 10, start_mode: "activation", expires_at: null, max_devices: 1 })
);
state.licenses[3].status = 0; // banned

let pass = 0, fail = 0;
function check(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓", name); }
  else { fail++; console.log("  ✗", name, extra); }
}

const env = makeEnv(state);

/* ---------- 1. 基本验证 ---------- */
console.log("\n[1] 创建时计时卡");
{
  const r1 = await call(env, "/api/verify", { method: "POST", ip: "10.0.0.1", body: { key: "AAAA-BBBB-CCCC-DDDD", device: "d1" } });
  check("首次验证 ok", r1.status === 200 && r1.data.ok === true, JSON.stringify(r1.data));
  check("返回类型/天数/设备", r1.data.type === "月卡" && r1.data.days === 30 && r1.data.devices === 1 && r1.data.max_devices === 1, JSON.stringify(r1.data));

  const r2 = await call(env, "/api/verify", { method: "POST", ip: "10.0.0.1", body: { key: "AAAA-BBBB-CCCC-DDDD", device: "d1" } });
  check("同设备再次验证 ok", r2.status === 200 && r2.data.ok === true);

  const r3 = await call(env, "/api/verify", { method: "POST", ip: "10.0.0.2", body: { key: "AAAA-BBBB-CCCC-DDDD", device: "d2" } });
  check("超设备数 403 device_limit", r3.status === 403 && r3.data.code === "device_limit", JSON.stringify(r3.data));

  check("验证次数计数 2", state.licenses[0].used_count === 2, "got " + state.licenses[0].used_count);
}

/* ---------- 2. 首次使用计时 ---------- */
console.log("\n[2] 首次使用计时卡");
{
  const r1 = await call(env, "/api/verify", { method: "POST", ip: "10.1.0.1", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a1" } });
  check("首次验证激活 ok", r1.status === 200 && r1.data.ok === true, JSON.stringify(r1.data));
  check("写入了 activated_at", Boolean(state.licenses[1].activated_at));
  check("到期时间 ≈ 7 天后", r1.data.expire && Math.abs(new Date(r1.data.expire).getTime() - (now + 7 * 86400000)) < 5000, r1.data.expire);
  check("days_left = 7", r1.data.days_left === 7, "got " + r1.data.days_left);

  const r2 = await call(env, "/api/verify", { method: "POST", ip: "10.1.0.1", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a2" } });
  check("第二台设备 ok（上限 2）", r2.status === 200 && r2.data.ok === true);
  const r3 = await call(env, "/api/verify", { method: "POST", ip: "10.1.0.1", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a3" } });
  check("第三台设备 device_limit", r3.status === 403 && r3.data.code === "device_limit");
}

/* ---------- 3. 过期 / 禁用 / 不存在 / 格式 ---------- */
console.log("\n[3] 异常情况");
{
  const r1 = await call(env, "/api/verify", { method: "POST", ip: "10.2.0.1", body: { key: "IIII-JJJJ-KKKK-LLLL", device: "x" } });
  check("过期 403 expired", r1.status === 403 && r1.data.code === "expired", JSON.stringify(r1.data));
  const r2 = await call(env, "/api/verify", { method: "POST", ip: "10.2.0.1", body: { key: "MMMM-NNNN-OOOO-PPPP", device: "x" } });
  check("禁用 403 banned", r2.status === 403 && r2.data.code === "banned");
  const r3 = await call(env, "/api/verify", { method: "POST", ip: "10.2.0.1", body: { key: "ZZZZ-ZZZZ-ZZZZ-ZZZZ", device: "x" } });
  check("不存在 403 invalid", r3.status === 403 && r3.data.code === "invalid");
  const r4 = await call(env, "/api/verify", { method: "POST", ip: "10.2.0.1", body: { key: "abc", device: "x" } });
  check("格式错 400 invalid_format", r4.status === 400 && r4.data.code === "invalid_format");
  const r5 = await call(env, "/api/verify", { method: "POST", ip: "10.2.0.1", body: { key: "AAAA-BBBB-CCCC-DDDD" } });
  check("缺 device 403 no_device", r5.status === 403 && r5.data.code === "no_device", JSON.stringify(r5.data));
}

/* ---------- 4. 心跳 ---------- */
console.log("\n[4] 心跳");
{
  const r1 = await call(env, "/api/heartbeat", { method: "POST", ip: "10.3.0.1", body: { key: "AAAA-BBBB-CCCC-DDDD", device: "d1" } });
  check("已绑定设备心跳 ok", r1.status === 200 && r1.data.ok === true, JSON.stringify(r1.data));
  const r2 = await call(env, "/api/heartbeat", { method: "POST", ip: "10.3.0.1", body: { key: "AAAA-BBBB-CCCC-DDDD", device: "nope" } });
  check("未绑定设备 not_bound", r2.status === 403 && r2.data.code === "not_bound");
  const r3 = await call(env, "/api/heartbeat", { method: "POST", ip: "10.3.0.1", body: { key: "QQQQ-RRRR-SSSS-TTTT", device: "q1" } });
  check("未激活卡 not_activated", r3.status === 403 && r3.data.code === "not_activated");
  const r4 = await call(env, "/api/heartbeat", { method: "POST", ip: "10.3.0.1", body: { key: "IIII-JJJJ-KKKK-LLLL", device: "d1" } });
  check("过期卡心跳 expired", r4.status === 403 && r4.data.code === "expired");
}

/* ---------- 5. 查询 ---------- */
console.log("\n[5] 查询状态");
{
  const q1 = await call(env, "/api/query?key=EEEE-FFFF-GGGG-HHHH", { ip: "10.4.0.1" });
  check("已激活卡 state=valid", q1.status === 200 && q1.data.state === "valid" && q1.data.devices === 2, JSON.stringify(q1.data));
  const q2 = await call(env, "/api/query?key=QQQQ-RRRR-SSSS-TTTT", { ip: "10.4.0.1" });
  check("未激活卡 state=pending", q2.status === 200 && q2.data.state === "pending" && q2.data.days === 10, JSON.stringify(q2.data));
  const q3 = await call(env, "/api/query?key=IIII-JJJJ-KKKK-LLLL", { ip: "10.4.0.1" });
  check("过期卡 state=expired", q3.status === 200 && q3.data.state === "expired");
  const q4 = await call(env, "/api/query?key=ZZZZ-ZZZZ-ZZZZ-ZZZZ", { ip: "10.4.0.1" });
  check("不存在 404", q4.status === 404 && q4.data.code === "invalid");
}

/* ---------- 6. 延长 / 永久 ---------- */
console.log("\n[6] 管理操作（直接调 applyUpdate）");
{
  const e1 = await mod.applyUpdate(env, "AAAABBBBCCCCDDDD", "extend", { days: 30 });
  check("有效卡 +30 天", e1.ok === true && e1.days === 60, JSON.stringify(e1));
  const e2 = await mod.applyUpdate(env, "QQQQRRRRSSSSTTTT", "extend", { days: 5 });
  check("未激活卡延长只加时长", e2.ok === true && e2.pending === true && state.licenses[4].days === 15 && state.licenses[4].expires_at === null, JSON.stringify(e2));
  const e3 = await mod.applyUpdate(env, "AAAABBBBCCCCDDDD", "permanent", {});
  check("设为永久", e3.ok === true && state.licenses[0].expires_at === null && state.licenses[0].days === 0);
  const e4 = await mod.applyUpdate(env, "AAAABBBBCCCCDDDD", "extend", { days: 30 });
  check("永久卡延长不变", e4.ok === true && e4.unchanged === true && state.licenses[0].expires_at === null);
}

/* ---------- 7. HMAC 签名 ---------- */
console.log("\n[7] HMAC 签名");
{
  const envH = makeEnv(state, { HMAC_SECRET: "topsecret" });
  const r = await call(envH, "/api/verify", { method: "POST", ip: "10.5.0.1", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a1" } });
  check("带 ts 和 signature", typeof r.data.ts === "number" && typeof r.data.signature === "string", JSON.stringify(r.data));
  const msg = [r.data.key, "a1", "1", r.data.code, r.data.expire || "", r.data.ts].join("|");
  const want = crypto.createHmac("sha256", "topsecret").update(msg).digest("hex");
  check("签名可被客户端复算", want === r.data.signature, "\n want=" + want + "\n got =" + r.data.signature);

  const envNo = makeEnv(state, {});
  const r2 = await call(envNo, "/api/verify", { method: "POST", ip: "10.5.0.2", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a1" } });
  check("未设密钥时不带签名", r2.data.signature === undefined && r2.data.ts === undefined);
}

/* ---------- 8. 每分钟限流 ---------- */
console.log("\n[8] 每分钟限流（40/min）");
{
  const ip = "10.9.9.9";
  let okCount = 0, limited = 0, first429 = null;
  for (let i = 0; i < 45; i++) {
    const r = await call(env, "/api/verify", { method: "POST", ip, body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a1" } });
    if (r.status === 200) okCount++;
    else if (r.status === 429) { limited++; if (!first429) first429 = r; }
  }
  check("前 40 次通过", okCount === 40, "ok=" + okCount);
  check("之后 5 次被 429 拦截", limited === 5, "limited=" + limited);
  check("429 带 Retry-After", first429 && first429.headers.get("Retry-After") && first429.data.retry_after >= 1, first429 ? JSON.stringify(first429.data) : "no 429");

  // 其他 IP 不受影响
  const other = await call(env, "/api/verify", { method: "POST", ip: "10.9.9.10", body: { key: "EEEE-FFFF-GGGG-HHHH", device: "a1" } });
  check("其他 IP 正常", other.status === 200);
  // 其他接口独立计数
  const q = await call(env, "/api/query?key=EEEE-FFFF-GGGG-HHHH", { ip });
  check("同一 IP 的 query 不受 verify 限流影响", q.status === 200);
}

/* ---------- 9. 健康检查 ---------- */
console.log("\n[9] health");
{
  const h = await mod.handleApi(req("/api/health", { ip: "10.8.8.8" }), env);
  const d = await h.json();
  check("health ok", h.status === 200 && d.ok === true && d.service === "verify");
}

console.log(`\n===== 结果: ${pass} 通过, ${fail} 失败 =====`);
(await import("node:fs")).unlinkSync("./w_under_test.mjs");
process.exit(fail ? 1 : 0);
