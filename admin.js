/* 网络验证 · 管理端 */
(() => {
  const { api, toast, formatKey } = window.HV;
  const $ = (sel) => document.querySelector(sel);

  let pageNo = 1;
  let pageSize = 50;
  let currentItems = [];
  const selected = new Set();
  let editingKey = "";

  /* ---------- 登录 ---------- */

  async function boot() {
    try {
      const data = await api("me");
      if (!data.admin) {
        $("#loginBox").hidden = false;
        return;
      }
      $("#loginBox").hidden = true;
      $("#adminBox").hidden = false;
      $("#btnLogout").hidden = false;
      await Promise.all([loadStats(), loadKeys(), loadLogs()]);
    } catch {
      $("#loginBox").hidden = false;
    }
  }

  $("#loginForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const alert = $("#loginAlert");
    alert.className = "alert";

    const username = $("#username").value.trim();
    const password = $("#password").value;

    try {
      await api("login", { method: "POST", body: { username, password } });
      location.reload();
    } catch (err) {
      alert.textContent = err.message || "登录失败";
      alert.className = "alert show error";
    }
  });

  $("#btnLogout")?.addEventListener("click", async () => {
    await api("logout", { method: "POST" });
    location.reload();
  });

  /* ---------- 统计 ---------- */

  async function loadStats() {
    try {
      const d = await api("stats");
      $("#sTotal").textContent = d.total;
      $("#sValid").textContent = d.valid;
      $("#sPending").textContent = d.pending;
      $("#sExpired").textContent = d.expired;
      $("#sBanned").textContent = d.banned;
      $("#sDevices").textContent = d.devices;
      $("#sOnline").textContent = d.online;
      $("#sToday").textContent = d.verify_24h;

      // 类型筛选
      const sel = $("#typeSelect");
      if (sel) {
        const cur = sel.value;
        const types = d.types || [];
        sel.textContent = "";
        const all = document.createElement("option");
        all.value = "";
        all.textContent = "全部类型";
        sel.append(all);
        types.forEach((t) => {
          if (!t.type || t.type === "未分类") return;
          const o = document.createElement("option");
          o.value = t.type;
          o.textContent = `${t.type}（${t.count}）`;
          sel.append(o);
        });
        if (cur && [...sel.options].some((o) => o.value === cur)) sel.value = cur;
      }
    } catch {
      /* 忽略 */
    }
  }

  /* ---------- 生成 ---------- */

  $("#btnGen")?.addEventListener("click", async () => {
    const btn = $("#btnGen");
    const days = Number($("#genDays").value) || 0;
    const count = Number($("#genCount").value) || 1;
    const maxDevices = Number($("#genDevices").value) || 1;
    const startMode = $("#genStart").value;
    const type = $("#genType").value.trim();
    const prefix = $("#genPrefix").value.trim();
    const batch = $("#genBatch").value.trim();
    const note = $("#genNote").value.trim();

    btn.disabled = true;
    btn.textContent = "生成中…";

    try {
      const d = await api("keys/create", {
        method: "POST",
        body: { days, count, maxDevices, startMode, type, prefix, batch, note },
      });

      const box = $("#genResult");
      box.hidden = false;
      box.className = "result ok";
      box.textContent = "";

      const title = document.createElement("p");
      title.className = "result-title";
      const timing = d.start_mode === "activation" ? "首次使用开始计时" : "创建时开始计时";
      title.textContent = `已生成 ${d.count} 个卡密 · ${d.permanent ? "永久" : d.days + " 天"} · ${d.maxDevices} 台设备 · ${timing} · 批次 ${d.batch}`;
      box.append(title);

      const pre = document.createElement("pre");
      pre.className = "code";
      pre.textContent = d.keys.join("\n");
      box.append(pre);

      const copy = document.createElement("button");
      copy.className = "btn btn-ghost btn-sm";
      copy.type = "button";
      copy.textContent = "复制全部";
      copy.style.marginTop = "12px";
      copy.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(d.keys.join("\n"));
          toast("已复制 " + d.count + " 个卡密");
        } catch {
          window.prompt("复制这些卡密：", d.keys.join("\n"));
        }
      });
      box.append(copy);

      await Promise.all([loadStats(), loadKeys()]);
    } catch (err) {
      toast(err.message || "生成失败");
    } finally {
      btn.disabled = false;
      btn.textContent = "生成";
    }
  });

  /* ---------- 批量条 ---------- */

  function updateBatchBar() {
    const bar = $("#batchBar");
    if (!bar) return;
    bar.hidden = selected.size === 0;
    $("#batchCount").textContent = `已选 ${selected.size}`;
    const all = $("#checkAll");
    if (all) {
      all.checked = currentItems.length > 0 && currentItems.every((it) => selected.has(it.key));
    }
  }

  function clearSelection() {
    selected.clear();
    currentItems.forEach((it) => {
      if (it.__el) it.__el.checked = false;
    });
    updateBatchBar();
  }

  async function runBatch(action) {
    if (!selected.size) return;
    const keys = [...selected];

    if (action === "delete") {
      if (!window.confirm(`删除选中的 ${keys.length} 个卡密？不可恢复。`)) return;
    }

    try {
      const d = await api("keys/batch", {
        method: "POST",
        body: { action, keys, days: 30 },
      });
      toast(`已处理 ${d.done} 个${d.failed ? `，失败 ${d.failed} 个` : ""}`);
      selected.clear();
      await Promise.all([loadStats(), loadKeys()]);
      updateBatchBar();
    } catch (err) {
      toast(err.message || "操作失败");
    }
  }

  $("#bEnable")?.addEventListener("click", () => runBatch("enable"));
  $("#bDisable")?.addEventListener("click", () => runBatch("disable"));
  $("#bExtend")?.addEventListener("click", () => runBatch("extend"));
  $("#bDelete")?.addEventListener("click", () => runBatch("delete"));

  $("#bCopy")?.addEventListener("click", async () => {
    if (!selected.size) return;
    const text = [...selected].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("已复制 " + selected.size + " 个卡密");
    } catch {
      window.prompt("复制卡密：", text);
    }
  });

  $("#bClear")?.addEventListener("click", clearSelection);

  $("#checkAll")?.addEventListener("change", (e) => {
    const on = e.target.checked;
    currentItems.forEach((it) => {
      if (on) selected.add(it.key);
      else selected.delete(it.key);
      if (it.__el) it.__el.checked = on;
    });
    updateBatchBar();
  });

  /* ---------- 列表 ---------- */

  async function loadKeys() {
    const list = $("#keyList");
    if (!list) return;
    list.textContent = "加载中…";

    const q = ($("#searchInput").value || "").trim();
    const status = $("#statusSelect").value;
    const type = $("#typeSelect") ? $("#typeSelect").value : "";

    try {
      const d = await api(
        `keys?page=${pageNo}&q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}&type=${encodeURIComponent(type)}`
      );

      currentItems = d.items || [];
      selected.clear();
      list.textContent = "";

      if (!currentItems.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "没有卡密";
        list.append(empty);
      } else {
        currentItems.forEach((it) => list.append(renderKey(it)));
      }

      const maxPage = Math.max(1, Math.ceil(d.total / d.size));
      $("#pageInfo").textContent = `${d.page} / ${maxPage} · 共 ${d.total} 个`;
      $("#btnPrev").disabled = d.page <= 1;
      $("#btnNext").disabled = d.page >= maxPage;
      updateBatchBar();
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  function statePill(it) {
    const pill = document.createElement("span");
    pill.className = "pill " + it.state;
    pill.textContent =
      it.state === "valid"
        ? "有效"
        : it.state === "pending"
        ? "未激活"
        : it.state === "expired"
        ? "已过期"
        : "已禁用";
    return pill;
  }

  function renderKey(it) {
    const row = document.createElement("div");
    row.className = "key-item";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "key-cb";
    cb.checked = selected.has(it.key);
    it.__el = cb;
    cb.addEventListener("change", () => {
      if (cb.checked) selected.add(it.key);
      else selected.delete(it.key);
      updateBatchBar();
    });

    const code = document.createElement("span");
    code.className = "key-code";
    code.textContent = it.key;
    code.title = "点击复制";
    code.style.cursor = "pointer";
    code.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(it.key);
        toast("已复制 " + it.key);
      } catch {
        window.prompt("复制卡密：", it.key);
      }
    });

    const pill = statePill(it);

    const meta = document.createElement("div");
    meta.className = "key-meta";
    const bits = [];

    if (it.type) bits.push(it.type);
    if (it.permanent) bits.push("永久");
    else if (it.expire) {
      bits.push("到期 " + new Date(it.expire).toLocaleDateString("zh-CN"));
      if (it.state === "valid" && typeof it.days_left === "number") bits.push("剩 " + it.days_left + " 天");
    } else if (it.state === "pending") {
      bits.push("激活后 " + it.days + " 天");
    }
    bits.push(`设备 ${it.devices}/${it.max_devices}`);
    if (it.online > 0) bits.push(`在线 ${it.online}`);
    bits.push(`验证 ${it.used_count} 次`);
    if (it.batch) bits.push("批次 " + it.batch);
    if (it.note) bits.push(it.note);

    meta.textContent = bits.join(" · ");

    if (it.online > 0) {
      const dot = document.createElement("i");
      dot.className = "online-dot";
      dot.title = "有设备在线";
      meta.prepend(dot);
    }

    const acts = document.createElement("div");
    acts.className = "key-acts";

    const mkBtn = (label, fn, title) => {
      const b = document.createElement("button");
      b.className = "btn btn-ghost";
      b.type = "button";
      b.textContent = label;
      if (title) b.title = title;
      b.addEventListener("click", fn);
      return b;
    };

    acts.append(
      mkBtn(it.enabled ? "禁用" : "启用", async () => {
        try {
          await api("keys/update", {
            method: "POST",
            body: { key: it.key, action: it.enabled ? "disable" : "enable" },
          });
          toast(it.enabled ? "已禁用" : "已启用");
          await Promise.all([loadStats(), loadKeys()]);
        } catch (err) {
          toast(err.message || "操作失败");
        }
      }),
      mkBtn("+30天", async () => {
        try {
          await api("keys/update", { method: "POST", body: { key: it.key, action: "extend", days: 30 } });
          toast("已延长 30 天");
          await Promise.all([loadStats(), loadKeys()]);
        } catch (err) {
          toast(err.message || "操作失败");
        }
      }),
      mkBtn("永久", async () => {
        if (!window.confirm("把 " + it.key + " 设为永久？")) return;
        try {
          await api("keys/update", { method: "POST", body: { key: it.key, action: "permanent" } });
          toast("已设为永久");
          await Promise.all([loadStats(), loadKeys()]);
        } catch (err) {
          toast(err.message || "操作失败");
        }
      }),
      mkBtn("设备", () => openDevices(it)),
      mkBtn("编辑", () => openEdit(it))
    );

    row.append(cb, code, pill, meta, acts);
    return row;
  }

  $("#searchInput")?.addEventListener("input", () => {
    pageNo = 1;
    clearTimeout(window.__searchTimer);
    window.__searchTimer = setTimeout(loadKeys, 300);
  });

  $("#statusSelect")?.addEventListener("change", () => {
    pageNo = 1;
    loadKeys();
  });

  $("#typeSelect")?.addEventListener("change", () => {
    pageNo = 1;
    loadKeys();
  });

  $("#btnReload")?.addEventListener("click", () => {
    loadStats();
    loadKeys();
    loadLogs();
  });

  $("#btnPrev")?.addEventListener("click", () => {
    if (pageNo > 1) {
      pageNo--;
      clearSelection();
      loadKeys();
    }
  });

  $("#btnNext")?.addEventListener("click", () => {
    pageNo++;
    clearSelection();
    loadKeys();
  });

  /* ---------- 导出 ---------- */

  $("#btnExport")?.addEventListener("click", async () => {
    const q = ($("#searchInput").value || "").trim();
    const status = $("#statusSelect").value;
    const type = $("#typeSelect") ? $("#typeSelect").value : "";
    try {
      const res = await fetch(
        `/api/keys/export?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}&type=${encodeURIComponent(type)}`,
        { credentials: "same-origin" }
      );
      if (!res.ok) throw new Error("导出失败");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `keys-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      toast("已导出 CSV");
    } catch (err) {
      toast(err.message || "导出失败");
    }
  });

  /* ---------- 设备 ---------- */

  async function openDevices(it) {
    const modal = $("#devicesModal");
    const list = $("#devList");
    $("#devKey").textContent = it.key;
    list.textContent = "加载中…";
    modal.hidden = false;
    editingKey = it.key;

    try {
      const d = await api("devices?key=" + encodeURIComponent(it.key));
      list.textContent = "";
      if (!d.items.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "还没有绑定设备";
        list.append(empty);
        return;
      }

      d.items.forEach((dv) => {
        const row = document.createElement("div");
        row.className = "dev-item";

        const id = document.createElement("span");
        id.className = "dv-id";
        id.textContent = dv.device;

        const time = document.createElement("span");
        time.className = "dv-time";
        time.textContent = (dv.online ? "● 在线 · " : "") + "最后 " + new Date(dv.last_seen).toLocaleString("zh-CN");

        if (dv.online) time.style.color = "var(--ok)";

        const unbind = document.createElement("button");
        unbind.className = "btn btn-ghost";
        unbind.type = "button";
        unbind.textContent = "解绑";
        unbind.style.padding = "4px 10px";
        unbind.style.fontSize = "0.72rem";
        unbind.addEventListener("click", async () => {
          if (!window.confirm("解绑这个设备？")) return;
          try {
            await api("keys/update", {
              method: "POST",
              body: { key: it.key, action: "unbind_device", device: dv.device },
            });
            toast("已解绑");
            openDevices(it);
            loadKeys();
          } catch (err) {
            toast(err.message || "解绑失败");
          }
        });

        row.append(id, time, unbind);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  $("#devClose")?.addEventListener("click", () => {
    $("#devicesModal").hidden = true;
  });
  $("#devicesModal")?.addEventListener("click", (e) => {
    if (e.target === $("#devicesModal")) $("#devicesModal").hidden = true;
  });

  /* ---------- 编辑 ---------- */

  function openEdit(it) {
    editingKey = it.key;
    $("#editKey").textContent = it.key;
    $("#editType").value = it.type || "";
    $("#editNote").value = it.note || "";
    $("#editDevices").value = it.max_devices || 1;
    $("#editModal").hidden = false;
  }

  $("#editClose")?.addEventListener("click", () => {
    $("#editModal").hidden = true;
  });
  $("#editModal")?.addEventListener("click", (e) => {
    if (e.target === $("#editModal")) $("#editModal").hidden = true;
  });

  $("#editSave")?.addEventListener("click", async () => {
    if (!editingKey) return;
    const type = $("#editType").value.trim();
    const note = $("#editNote").value.trim();
    const maxDevices = Number($("#editDevices").value) || 1;

    try {
      await api("keys/update", { method: "POST", body: { key: editingKey, action: "type", type } });
      await api("keys/update", { method: "POST", body: { key: editingKey, action: "note", note } });
      await api("keys/update", {
        method: "POST",
        body: { key: editingKey, action: "devices", maxDevices },
      });
      $("#editModal").hidden = true;
      toast("已保存");
      await Promise.all([loadStats(), loadKeys()]);
    } catch (err) {
      toast(err.message || "保存失败");
    }
  });

  /* ---------- 日志 ---------- */

  async function loadLogs() {
    const list = $("#logList");
    if (!list) return;
    list.textContent = "加载中…";

    const action = $("#logAction") ? $("#logAction").value : "";

    try {
      const d = await api("logs?limit=80&action=" + encodeURIComponent(action));
      list.textContent = "";
      if (!d.items.length) {
        const empty = document.createElement("div");
        empty.className = "empty";
        empty.textContent = "还没有记录";
        list.append(empty);
        return;
      }

      const actionText = {
        verify: "验证通过",
        verify_fail: "验证失败",
        query_fail: "查询失败",
        login_fail: "登录失败",
      };

      d.items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "log-item " + (it.action === "verify" ? "ok" : "bad");

        const code = document.createElement("span");
        code.className = "lg-key";
        code.textContent = it.key || "—";

        const act = document.createElement("span");
        act.className = "lg-code";
        act.textContent =
          (actionText[it.action] || it.action) + (it.code && it.action !== "verify" ? " · " + it.code : "");

        const dev = document.createElement("span");
        dev.className = "lg-time";
        dev.textContent = it.device ? it.device.slice(0, 16) : "";

        const time = document.createElement("span");
        time.className = "lg-time";
        time.textContent = new Date(it.created_at).toLocaleString("zh-CN");

        row.append(code, act, dev, time);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  $("#btnLogs")?.addEventListener("click", loadLogs);
  $("#logAction")?.addEventListener("change", loadLogs);

  /* ---------- 改密码 ---------- */

  $("#btnPassword")?.addEventListener("click", async () => {
    const current = $("#pwCurrent").value;
    const next = $("#pwNext").value;
    if (!current || !next) return toast("两个密码都要填");
    if (next.length < 8) return toast("新密码至少 8 位");

    try {
      await api("password", { method: "POST", body: { current, next } });
      toast("已修改，请重新登录");
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      toast(err.message || "修改失败");
    }
  });

  document.addEventListener("DOMContentLoaded", boot);
})();
