/* 网络验证 · 前端（首页 + 共用） */
(() => {
  const $ = (sel) => document.querySelector(sel);
  const page = document.body.dataset.page;

  async function api(path, options = {}) {
    const init = { credentials: "same-origin", ...options };
    if (options.body && typeof options.body !== "string") {
      init.body = JSON.stringify(options.body);
      init.headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    }
    const res = await fetch("/api/" + path, init);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.message || data.error || "请求失败 (" + res.status + ")");
      err.code = data.error;
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  let toastTimer = null;
  function toast(text) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function normalizeKey(v) {
    return String(v || "")
      .toUpperCase()
      .replace(/[^0-9A-Z]/g, "")
      .slice(0, 16);
  }

  function formatKey(flat) {
    return flat.replace(/(.{4})(?=.)/g, "$1-");
  }

  /* ---------- 首页验证 ---------- */

  function initHome() {
    const form = $("#verifyForm");
    const input = $("#keyInput");
    const result = $("#result");
    if (!form) return;

    // 输入时自动加横线
    input.addEventListener("input", () => {
      const flat = normalizeKey(input.value);
      input.value = flat.length > 4 ? formatKey(flat) : flat;
    });

    const render = (data, mode) => {
      result.hidden = false;
      result.className = "result " + mode;
      result.textContent = "";

      const title = document.createElement("p");
      title.className = "result-title";
      title.textContent = data.title || "";
      result.append(title);

      const rows = document.createElement("div");
      rows.className = "result-rows";

      const addRow = (label, value) => {
        if (value === undefined || value === null || value === "") return;
        const row = document.createElement("div");
        row.className = "result-row";
        const a = document.createElement("span");
        a.textContent = label;
        const b = document.createElement("span");
        b.textContent = value;
        row.append(a, b);
        rows.append(row);
      };

      addRow("卡密", data.key);
      if (data.type) addRow("类型", data.type);
      if (data.state === "pending") {
        addRow("时长", data.days + " 天");
        addRow("状态", "首次验证后开始计时");
      } else if (data.permanent) {
        addRow("有效期", "永久");
      } else if (data.expire) {
        const d = new Date(data.expire);
        addRow("到期", d.toLocaleDateString("zh-CN"));
        if (typeof data.days_left === "number") addRow("剩余", data.days_left + " 天");
      }
      if (data.activated_at) {
        addRow("激活时间", new Date(data.activated_at).toLocaleString("zh-CN"));
      }
      if (typeof data.devices === "number") {
        addRow("设备", data.devices + " / " + (data.max_devices || 1));
      }
      if (data.note) addRow("备注", data.note);
      if (data.used_count !== undefined) addRow("验证次数", String(data.used_count));

      result.append(rows);
    };

    const run = async (e) => {
      if (e) e.preventDefault();
      const flat = normalizeKey(input.value);
      if (flat.length !== 16) {
        render({ title: "卡密格式不对", key: formatKey(flat) }, "bad");
        return;
      }

      const btn = $("#verifyBtn");
      btn.disabled = true;
      btn.textContent = "验证中…";

      try {
        const data = await api("query?key=" + encodeURIComponent(formatKey(flat)));
        const state = data.state || data.status;

        if (state === "valid") {
          render({ ...data, title: "卡密有效" }, "ok");
        } else if (state === "pending") {
          render({ ...data, title: "卡密未激活" }, "warn");
        } else if (state === "expired") {
          render({ ...data, title: "卡密已过期" }, "warn");
        } else {
          render({ ...data, title: "卡密已禁用" }, "bad");
        }
      } catch (err) {
        if (err.status === 404) {
          render({ title: "卡密不存在", key: formatKey(flat) }, "bad");
        } else {
          render({ title: err.message || "验证失败" }, "bad");
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "验证";
      }
    };

    form.addEventListener("submit", run);

    // 从 URL 带 key 进入时自动验证
    const fromUrl = new URLSearchParams(location.search).get("key");
    if (fromUrl) {
      const flat = normalizeKey(fromUrl);
      input.value = flat.length > 4 ? formatKey(flat) : flat;
      run();
    }
  }

  window.HV = { api, toast, normalizeKey, formatKey };

  document.addEventListener("DOMContentLoaded", () => {
    if (page === "home") initHome();
  });
})();
