/* 幻想 · 前端逻辑（按 body[data-page] 分发） */
(() => {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const page = document.body.dataset.page;

  /* ---------- 公共 ---------- */

  function toast(msg) {
    const el = $("#toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  async function api(path, options = {}) {
    const init = { credentials: "same-origin", ...options };
    const isForm = options.body instanceof FormData;
    if (options.body && typeof options.body !== "string" && !isForm) {
      init.body = JSON.stringify(options.body);
    }
    if (init.body && !isForm) {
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
      const err = new Error(data.message || data.error || "请求失败（" + res.status + "）");
      err.code = data.error;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function initNav() {
    const nav = $("#nav");
    if (!nav) return;
    const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  function askInput(title, value = "", placeholder = "") {
    return new Promise((resolve) => {
      const modal = $("#inputModal");
      $("#inputTitle").textContent = title;
      const field = $("#inputField");
      field.value = value;
      field.placeholder = placeholder;
      modal.hidden = false;
      setTimeout(() => field.focus(), 50);

      const finish = (val) => {
        modal.hidden = true;
        $("#inputOk").onclick = null;
        $("#inputCancel").onclick = null;
        field.onkeydown = null;
        resolve(val);
      };

      $("#inputOk").onclick = () => finish(field.value);
      $("#inputCancel").onclick = () => finish(null);
      field.onkeydown = (e) => {
        if (e.key === "Enter") finish(field.value);
        if (e.key === "Escape") finish(null);
      };
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /* ---------- 文件类型 ---------- */

  const TYPES = {
    html: ["HTML", "#0891b2,#06b6d4"], htm: ["HTML", "#0891b2,#06b6d4"],
    css: ["CSS", "#0ea5e9,#0891b2"], js: ["JS", "#f59e0b,#ec4899"],
    json: ["JSON", "#22c55e,#06b6d4"], md: ["MD", "#64748b,#94a3b8"],
    txt: ["TXT", "#64748b,#94a3b8"], pdf: ["PDF", "#ef4444,#f59e0b"],
    png: ["PNG", "#ec4899,#0d9488"], jpg: ["JPG", "#ec4899,#0d9488"],
    jpeg: ["JPG", "#ec4899,#0d9488"], gif: ["GIF", "#ec4899,#0d9488"],
    webp: ["WEBP", "#ec4899,#0d9488"], svg: ["SVG", "#06b6d4,#0891b2"],
    zip: ["ZIP", "#f59e0b,#ef4444"], "7z": ["7Z", "#f59e0b,#ef4444"],
    rar: ["RAR", "#f59e0b,#ef4444"], gz: ["GZ", "#f59e0b,#ef4444"],
    tar: ["TAR", "#f59e0b,#ef4444"], mp4: ["MP4", "#0ea5e9,#0d9488"],
    mp3: ["MP3", "#22c55e,#0ea5e9"], apk: ["APK", "#22c55e,#06b6d4"],
    exe: ["EXE", "#0891b2,#0ea5e9"], doc: ["DOC", "#2563eb,#0891b2"],
    docx: ["DOC", "#2563eb,#0891b2"], xls: ["XLS", "#16a34a,#22c55e"],
    xlsx: ["XLS", "#16a34a,#22c55e"], ppt: ["PPT", "#ef4444,#f59e0b"],
    pptx: ["PPT", "#ef4444,#f59e0b"],
  };

  const ext = (name) => {
    const i = name.lastIndexOf(".");
    return i > 0 ? name.slice(i + 1).toLowerCase() : "";
  };

  function mediaMime(name) {
    const ext = (String(name || "").split(".").pop() || "").toLowerCase();
    const map = {
      mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime",
      mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", ogg: "audio/ogg",
      flac: "audio/flac", aac: "audio/aac", opus: "audio/ogg",
    };
    return map[ext] || "application/octet-stream";
  }

  function humanSize(bytes) {
    if (!bytes) return "";
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < u.length - 1) {
      n /= 1024;
      i++;
    }
    return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + " " + u[i];
  }

  /* ---------- 主页 ---------- */

  function initQuickShare() {
    const fileInput = $("#qsFile");
    const noteInput = $("#qsNote");
    let selectedDays = "7";

    const daysBtn = $("#qsDaysBtn");
    const daysMenu = $("#qsDaysMenu");
    if (daysBtn && daysMenu) {
      const LABELS = { 1: "1 天", 7: "7 天", 30: "30 天", 90: "90 天", 365: "1 年" };
      daysBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        daysMenu.hidden = !daysMenu.hidden;
      });
      daysMenu.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-v]");
        if (!b) return;
        selectedDays = b.dataset.v;
        daysBtn.innerHTML = (LABELS[selectedDays] || "7 天") + ' <span class="caret">▾</span>';
        [...daysMenu.children].forEach((x) => x.classList.toggle("on", x === b));
        daysMenu.hidden = true;
      });
      document.addEventListener("click", () => { daysMenu.hidden = true; });
    }
    const goBtn = $("#qsGo");
    const result = $("#qsResult");
    const history = $("#qsHistory");
    if (!goBtn) return;

    let ownerKey = localStorage.getItem("qs.key");
    if (!ownerKey) {
      ownerKey = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem("qs.key", ownerKey);
    }

    async function loadHistory() {
      try {
        const data = await api("quick/history?key=" + encodeURIComponent(ownerKey));
        const items = data.items || [];
        history.textContent = "";
        if (!items.length) return;

        const head = document.createElement("p");
        head.className = "zip-head";
        head.textContent = "我分享过的";
        history.append(head);

        items.forEach((it) => {
          const row = document.createElement("div");
          row.className = "qs-item" + (it.expired ? " dead" : "");

          const nm = document.createElement("span");
          nm.className = "qi-name";
          nm.textContent = it.name;

          const meta = document.createElement("span");
          meta.className = "qi-meta";
          meta.textContent = it.expired
            ? "已失效"
            : it.expires_at
            ? "至 " + new Date(it.expires_at).toLocaleDateString("zh-CN")
            : "";

          const copy = document.createElement("button");
          copy.className = "btn btn-ghost btn-sm";
          copy.type = "button";
          copy.textContent = it.expired ? "失效" : "复制";
          copy.disabled = it.expired;
          copy.addEventListener("click", async () => {
            const link = location.origin + "/s/" + it.token;
            const ok = await copyText(link);
            toast(ok ? "链接已复制" : "复制失败");
          });

          row.append(nm, meta, copy);
          history.append(row);
        });
      } catch {
        /* 历史读不到就算了 */
      }
    }

    goBtn.addEventListener("click", async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return toast("先选个文件");
      if (file.size > 50 * 1024 * 1024) return toast("单文件最大 50MB");

      goBtn.disabled = true;
      goBtn.textContent = "上传中…";
      result.hidden = true;

      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("days", selectedDays);
        fd.append("note", noteInput.value);
        fd.append("key", ownerKey);

        const data = await api("quick", { method: "POST", body: fd });
        const link = location.origin + data.url;

        result.hidden = false;
        result.innerHTML =
          "链接：<a href=\"" + data.url + "\" target=\"_blank\" rel=\"noopener\">" + link + "</a><br>有效期 " + data.days + " 天";

        const ok = await copyText(link);
        toast(ok ? "链接已复制" : "生成成功");

        fileInput.value = "";
        noteInput.value = "";
        loadHistory();
      } catch (err) {
        toast(err.message || "上传失败");
      } finally {
        goBtn.disabled = false;
        goBtn.textContent = "上传并生成链接";
      }
    });

    loadHistory();
  }

  async function initHome() {
    try {
      const { user } = await api("me");
      if (!user) return;
      const cta = $("#navCta");
      if (cta) {
        cta.textContent = "进入资源库";
        cta.href = "/pan.html";
      }
    } catch {
      /* 接口不可用时保持默认文案 */
    }
  }

  /* ---------- 登录 / 注册 ---------- */

  async function getFingerprint() {
    try {
      const raw = [
        navigator.userAgent,
        navigator.language,
        screen.width,
        screen.height,
        screen.colorDepth,
        new Date().getTimezoneOffset(),
        navigator.hardwareConcurrency || 0,
      ].join("|");
      const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
    } catch {
      return "";
    }
  }

  function loadTurnstileScript() {
    if (window.turnstile) return Promise.resolve();
    return new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.append(s);
    });
  }

  function initAuth() {
    const form = $("#authForm");
    if (!form) return;

    const tabLogin = $("#tabLogin");
    const tabRegister = $("#tabRegister");
    const title = $("#authTitle");
    const sub = $("#authSub");
    const submit = $("#submitBtn");
    const confirmField = $("#confirmField");
    const alertBox = $("#alert");
    const foot = $("#authFoot");
    let mode = new URLSearchParams(location.search).get("mode") === "register" ? "register" : "login";
    let tsOn = false;
    let tsKey = "";
    let tsWidget = null;

    function setMode(next) {
      mode = next;
      const isReg = mode === "register";
      tabLogin.classList.toggle("active", !isReg);
      tabRegister.classList.toggle("active", isReg);
      title.textContent = isReg ? "创建账号" : "欢迎回来";
      sub.textContent = isReg ? "注册后直接进入资源库" : "登录后进入资源库";
      submit.textContent = isReg ? "注册并进入" : "登录";
      confirmField.hidden = !isReg;
      const agreeField = $("#agreeField");
      if (agreeField) agreeField.hidden = !isReg;
      const qqField = $("#qqField");
      if (qqField) qqField.hidden = !isReg;

      const tsField = $("#turnstileField");
      if (tsField) {
        tsField.hidden = !(isReg && tsOn);
        if (isReg && tsOn) renderTurnstile();
      }
      $("#password").autocomplete = isReg ? "new-password" : "current-password";
      foot.innerHTML = isReg
        ? '已经有账号了？<a href="#" id="switchLink" style="color:var(--brand);font-weight:600">去登录</a>'
        : '还没有账号？<a href="#" id="switchLink" style="color:var(--brand);font-weight:600">去注册</a>';
      foot.querySelector("#switchLink").addEventListener("click", (e) => {
        e.preventDefault();
        setMode(isReg ? "login" : "register");
      });
      hideAlert();
    }

    function showAlert(msg, kind = "error") {
      alertBox.textContent = msg;
      alertBox.className = "alert show " + kind;
    }
    function hideAlert() {
      alertBox.className = "alert";
    }

    tabLogin.addEventListener("click", () => setMode("login"));
    tabRegister.addEventListener("click", () => setMode("register"));
    foot.querySelector("#switchLink").addEventListener("click", (e) => {
      e.preventDefault();
      setMode("login");
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      hideAlert();

      const username = $("#username").value.trim();
      const password = $("#password").value;

      if (username.length < 2) return showAlert("用户名至少 2 个字符");
      if (password.length < 6) return showAlert("密码至少 6 位");
      if (mode === "register" && $("#confirm").value !== password) return showAlert("两次输入的密码不一样");
      if (mode === "register") {
        const agree = $("#agree");
        if (agree && !agree.checked) return showAlert("请先勾选承诺");
        if (tsOn) {
          const tk = window.turnstile ? window.turnstile.getResponse(tsWidget || undefined) : "";
          if (!tk) return showAlert("先完成人机验证");
        }
      }

      submit.disabled = true;
      const label = submit.textContent;
      submit.textContent = mode === "register" ? "注册中…" : "登录中…";

      try {
        const payload = { username, password };
        if (mode === "register") {
          payload.fingerprint = await getFingerprint();
          if ($("#qq")) payload.qq = $("#qq").value.trim();
          if (tsOn) {
            payload.turnstile = window.turnstile ? window.turnstile.getResponse(tsWidget || undefined) : "";
          }
        }
        await api(mode === "register" ? "register" : "login", { method: "POST", body: payload });
        location.href = "/pan.html";
      } catch (err) {
        showAlert(err.message || "出错了，再试一次");
        submit.disabled = false;
        submit.textContent = label;
      }
    });

    let tsRendered = false;
    function renderTurnstile() {
      if (tsRendered || !tsKey) return;
      tsRendered = true;
      loadTurnstileScript().then(() => {
        if (!window.turnstile) return;
        tsWidget = window.turnstile.render("#turnstileBox", {
          sitekey: tsKey,
          theme: "light",
          action: "signup",
        });
      });
    }

    api("health")
      .then((d) => {
        tsOn = Boolean(d.turnstile);
        tsKey = d.turnstileKey || "";
        setMode(mode);
      })
      .catch(() => {});

    setMode(mode);
  }

  /* ---------- 网盘 ---------- */

  const selected = new Set();

  function updateBulkBar() {
    const bar = $("#bulkBar");
    if (!bar) return;
    bar.hidden = selected.size === 0;
    $("#bulkCount").textContent = `已选 ${selected.size} 项`;
  }

  async function bulkShare() {
    const items = pan.items.filter((it) => selected.has(it.path));
    if (!items.length) return;
    const code = await askInput("提取码（留空表示不需要）", "", "可选，最多 8 位");
    if (code === null) return;
    const note = await askInput("备注（留空表示不需要）", "", "比如：给朋友的资料");
    if (note === null) return;

    try {
      const data = await api("share", {
        method: "POST",
        body: {
          kind: "multi",
          days: 7,
          code: (code || "").trim(),
          note: (note || "").trim(),
          items: items.map((it) => ({
            name: it.name,
            path: it.path,
            kind: it.kind || "repo",
            asset_id: it.asset_id,
            size: it.size,
          })),
        },
      });
      const link = location.origin + data.url;
      const text = data.code ? `链接：${link}\n提取码：${data.code}` : link;
      const ok = await copyText(text);
      toast(ok ? "批量分享链接已复制" : "生成成功，复制失败");
      selected.clear();
      updateBulkBar();
      loadFiles(pan.path);
    } catch (err) {
      toast(err.message || "批量分享失败");
    }
  }

  async function bulkDelete() {
    const items = pan.items.filter((it) => selected.has(it.path));
    if (!items.length) return;
    if (!window.confirm(`删除选中的 ${items.length} 项？删了就找不回来。`)) return;

    let done = 0;
    for (const it of items) {
      try {
        if (it.type === "dir") {
          await api("rmdir", { method: "POST", body: { path: it.path } });
        } else {
          await api("delete", {
            method: "POST",
            body: {
              name: it.name,
              path: it.path,
              kind: it.kind || "repo",
              asset_id: it.asset_id,
              parts: it.parts,
              repo: it.repo || "main",
            },
          });
        }
        done++;
      } catch {
        /* 跳过失败的 */
      }
    }
    toast(`已删除 ${done} / ${items.length} 项`);
    selected.clear();
    updateBulkBar();
    loadFiles(pan.path);
  }

  const pan = {
    view: localStorage.getItem("pan.view") || "list",
    user: null,
    admin: false,
    repo: null,
    path: "",
    items: [],
    loading: false,
    error: null,
  };

  function initPan() {
    if (!$("#panState")) return;

    $("#btnLogout").addEventListener("click", async () => {
      try { await api("logout", { method: "POST" }); } catch { /* 忽略 */ }
      location.href = "/";
    });

    $("#btnRefresh").addEventListener("click", () => loadFiles(pan.path));

    const viewBtn = $("#btnView");
    if (viewBtn) {
      viewBtn.textContent = pan.view === "grid" ? "列表" : "网格";
      viewBtn.addEventListener("click", () => {
        pan.view = pan.view === "grid" ? "list" : "grid";
        localStorage.setItem("pan.view", pan.view);
        viewBtn.textContent = pan.view === "grid" ? "列表" : "网格";
        renderFiles();
      });
    }
    const sortBtn = $("#sortBtn");
    const sortMenu = $("#sortMenu");
    if (sortBtn && sortMenu) {
      const LABELS = { name: "名称", size: "大小", new: "倒序" };
      const applySort = (v) => {
        localStorage.setItem("pan.sort", v);
        sortBtn.innerHTML = (LABELS[v] || "名称") + ' <span class="caret">▾</span>';
        [...sortMenu.children].forEach((b) => b.classList.toggle("on", b.dataset.v === v));
        renderFiles();
      };

      applySort(localStorage.getItem("pan.sort") || "name");

      sortBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        sortMenu.hidden = !sortMenu.hidden;
      });

      sortMenu.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-v]");
        if (!btn) return;
        applySort(btn.dataset.v);
        sortMenu.hidden = true;
      });

      document.addEventListener("click", () => { sortMenu.hidden = true; });
    }
    $("#btnMkdir").addEventListener("click", makeFolder);
    $("#bulkShare").addEventListener("click", bulkShare);
    $("#bulkDelete").addEventListener("click", bulkDelete);

    const bulkMoveBtn = $("#bulkMove");
    if (bulkMoveBtn) {
      bulkMoveBtn.addEventListener("click", async () => {
        if (!selected.size) return;
        const items = pan.items.filter((it) => selected.has(it.path));
        if (!items.length) return;
        await openMove(items);
      });
    }
    $("#bulkClear").addEventListener("click", () => {
      selected.clear();
      updateBulkBar();
      loadFiles(pan.path);
    });

    const dropZone = $("#panState");
    if (dropZone) {
      dropZone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropZone.classList.add("dragging");
      });
      dropZone.addEventListener("dragleave", (e) => {
        if (!dropZone.contains(e.relatedTarget)) dropZone.classList.remove("dragging");
      });
      dropZone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropZone.classList.remove("dragging");
        const files = Array.from(e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files : []);
        if (files.length) uploadFiles(files);
      });
    }

    const input = $("#fileInput");
    if (input) {
      input.addEventListener("change", () => {
        if (input.files && input.files.length) {
          uploadFiles(Array.from(input.files));
          input.value = "";
        }
      });
    }

    $("#repoForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const alertBox = $("#repoAlert");
      alertBox.className = "alert";

      const owner = $("#repoOwner").value.trim();
      const name = $("#repoName").value.trim();
      const branch = $("#repoBranch").value.trim() || "main";
      const token = $("#repoToken").value.trim();

      if (!owner || !name) {
        alertBox.textContent = "仓库用户名和仓库名都要填";
        alertBox.className = "alert show error";
        return;
      }

      const btn = $("#repoSubmit");
      btn.disabled = true;
      btn.textContent = "验证中…";
      try {
        const data = await api("site", {
          method: "POST",
          body: {
            owner, name, branch, token,
            owner2: $("#repo2Owner") ? $("#repo2Owner").value.trim() : "",
            name2: $("#repo2Name") ? $("#repo2Name").value.trim() : "",
            token2: $("#repo2Token") ? $("#repo2Token").value.trim() : "",
          },
        });
        pan.repo = data.repo;
        pan.path = "";
        showPan();
        loadFiles("");
        toast("资源库已设置");
      } catch (err) {
        alertBox.textContent = err.message || "设置失败";
        alertBox.className = "alert show error";
        btn.disabled = false;
        btn.textContent = "保存并开始";
      }
    });

    let timer = 0;
    $("#q").addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(renderFiles, 120);
    });

    initModals();
    initPrefs();
    boot();
  }

  async function boot() {
    try {
      // 一次请求拿到用户和站点配置
      const data = await api("boot");
      const user = data.user;
      if (!user) return showGuest();

      pan.user = user;
      pan.admin = Boolean(user.admin);
      setUserChip(user.username, user);

      pan.repo = data.site ? data.site.repo : null;

      if (pan.repo) {
        showPan();
        loadFiles("");
      } else if (pan.admin) {
        showAdmin();
      } else {
        showNoRepo();
      }
    } catch {
      showGuest();
    }
  }

  function hideAll() {
    ["loadingState", "guestState", "noRepoState", "adminState", "panState"].forEach((id) => {
      const el = $("#" + id);
      if (el) el.hidden = true;
    });
  }

  function syncAdminLinks(user) {
    const isAdmin = Boolean(user && user.admin);
    document.querySelectorAll(".admin-only").forEach((el) => {
      el.hidden = !isAdmin;
    });
  }

  function setUserChip(username, user) {
    syncAdminLinks(user);
    $("#userChip").hidden = false;
    $("#userName").textContent = username;
    const ava = $("#userAva");
    if (user && user.avatar && user.id) {
      const v = localStorage.getItem("pan.avatarVer") || "0";
      ava.innerHTML = '<img src="/api/avatar?id=' + user.id + "&v=" + v + '" alt="">';
      ava.classList.add("has-img");
    } else {
      ava.innerHTML = '<img src="/avatar.webp" alt="">';
      ava.classList.add("has-img");
    }
    $("#btnLogout").hidden = false;
    const loginBtn = $("#btnLogin");
    if (loginBtn) loginBtn.hidden = true;
  }

  function showGuest() {
    hideAll();
    $("#guestState").hidden = false;
    $("#btnLogin").hidden = false;
  }

  function showNoRepo() {
    hideAll();
    $("#noRepoState").hidden = false;
  }

  function showAdmin() {
    hideAll();
    $("#adminState").hidden = false;
    $("#repoSubmit").disabled = false;
    $("#repoSubmit").textContent = "保存并开始";
    if (pan.repo) {
      $("#repoOwner").value = pan.repo.owner || "";
      $("#repoName").value = pan.repo.name || "";
      $("#repoBranch").value = pan.repo.branch || "main";
      $("#repoToken").value = "";
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function showPan() {
    hideAll();
    $("#panState").hidden = false;

    const repo = pan.repo;
    $("#repoLabel").textContent = repo ? repo.owner + " / " + repo.name : "幻想";
    $("#repoAva").textContent = (repo && repo.name ? repo.name : "幻").charAt(0).toUpperCase();

    const up = $("#btnUpload");
    if (up) up.hidden = false;

    const adminPage = $("#btnAdminPage");
    if (adminPage) adminPage.hidden = !pan.admin;
  }

  const MAX_UPLOAD = 90 * 1024 * 1024;
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const CHUNK_SIZE = IS_MOBILE ? 6 * 1024 * 1024 : 12 * 1024 * 1024;
  // 分片上传上限：受 GitHub 仓库容量（建议 1GB）约束，不是技术上不能更大
  const MAX_MULTIPART = IS_MOBILE ? 512 * 1024 * 1024 : 1024 * 1024 * 1024;

  async function compressImage(file, limit) {
    if (!file.type.startsWith("image/") || file.size <= 2 * 1024 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file);
      let scale = 1;
      const maxSide = 2400;
      if (Math.max(bmp.width, bmp.height) > maxSide) {
        scale = maxSide / Math.max(bmp.width, bmp.height);
      }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      let quality = 0.88;

      for (let i = 0; i < 9; i++) {
        canvas.width = Math.max(1, Math.round(bmp.width * scale));
        canvas.height = Math.max(1, Math.round(bmp.height * scale));
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((r) => canvas.toBlob(r, "image/jpeg", quality));
        if (!blob) break;
        if (blob.size <= limit) {
          const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
          return new File([blob], name, { type: "image/jpeg" });
        }
        quality = Math.max(0.42, quality - 0.1);
        if (quality <= 0.45) scale *= 0.78;
      }
    } catch {
      /* 压不了就原样传 */
    }
    return file;
  }

  function uploadOne(file, dir, onProgress, job) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      if (job) job.abort = () => { try { xhr.abort(); } catch {} reject(new Error("已取消")); };
      xhr.open("POST", "/api/upload");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch { data = {}; }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject(new Error(data.message || data.error || "上传失败"));
      };
      xhr.onerror = () => reject(new Error("网络中断"));
      const fd = new FormData();
      fd.append("file", file);
      fd.append("dir", dir || "");
      xhr.send(fd);
    });
  }

  async function makeFolder() {
    const name = await askInput("新建文件夹", "", "文件夹名字");
    if (!name || !name.trim()) return;
    try {
      await api("mkdir", { method: "POST", body: { name: name.trim(), dir: pan.path } });
      toast("文件夹已创建");
      loadFiles(pan.path);
    } catch (err) {
      toast(err.message || "创建失败");
    }
  }


  function uploadChunked(file, dir, onProgress, job) {
    const total = Math.ceil(file.size / CHUNK_SIZE);
    return new Promise(async (resolve, reject) => {
      try {
        // 断点续传：站长开通后才查已传分片
        let done = new Set();
        if (pan.user && pan.user.resume) {
          try {
            const r = await api("parts?name=" + encodeURIComponent(file.name));
            done = new Set(r.parts || []);
            if (done.size) toast(`已传 ${done.size} 片，接着传`);
          } catch {
            /* 查询失败就当全新上传 */
          }
        } else if (pan.user) {
          toast("断点续传未开通，需要找站长开启");
        }

        for (let i = 1; i <= total; i++) {
          if (done.has(i)) {
            onProgress(i / total);
            continue;
          }
          if (job && job.status === "canceled") throw new Error("已取消");
          const start = (i - 1) * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const blob = file.slice(start, end);

          await new Promise((res2, rej2) => {
            const xhr = new XMLHttpRequest();
            xhr.open("POST", "/api/part");
            xhr.upload.onprogress = (e) => {
              const ratio = e.lengthComputable ? e.loaded / e.total : 0.5;
              onProgress(((i - 1) + ratio) / total, i, total);
            };
            xhr.onload = () => {
              let d = {};
              try { d = JSON.parse(xhr.responseText); } catch { d = {}; }
              if (xhr.status >= 200 && xhr.status < 300) {
                onProgress(i / total, i, total);
                res2(d);
              } else {
                rej2(new Error(d.message || `第 ${i} 片失败`));
              }
            };
            xhr.onerror = () => rej2(new Error("网络中断"));
            const fd = new FormData();
            fd.append("file", blob, "part");
            fd.append("name", file.name);
            fd.append("part", String(i));
            fd.append("total", String(total));
            fd.append("size", String(file.size));
            fd.append("mime", file.type || "application/octet-stream");
            fd.append("dir", dir || "");
            xhr.send(fd);
          });
        }
        resolve({ name: file.name, size: file.size, kind: "multipart" });
      } catch (err) {
        reject(err);
      }
    });
  }

  // 单文件并发 Range 下载（多连接提速）
  async function smartDownload(url, name, hintSize) {
    const box = $("#uploadProgress");
    box.hidden = false;
    $("#upName").textContent = "准备下载 " + name;
    $("#upBar").style.width = "0%";

    try {
      // 先探测大小和是否支持 Range
      let total = Number(hintSize) || 0;
      let ranges = false;
      try {
        const head = await fetch(url, { method: "HEAD" });
        if (head.ok) {
          total = Number(head.headers.get("Content-Length")) || total;
          ranges = String(head.headers.get("Accept-Ranges") || "").toLowerCase().includes("bytes");
        }
      } catch {
        /* 探测失败就直接单线程下 */
      }

      const CONCURRENCY = 4;
      const CHUNK = 4 * 1024 * 1024;

      if (!ranges || total < CHUNK * 2) {
        const res = await fetch(url);
        if (!res.ok) throw new Error("下载失败");
        const blob = await res.blob();
        const u = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = u; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(u), 60000);
        toast("下载完成");
        return;
      }

      const chunks = [];
      let next = 0;
      let doneBytes = 0;
      const startedAt = Date.now();

      const update = () => {
        const pct = total ? Math.round((doneBytes / total) * 100) : 0;
        $("#upBar").style.width = pct + "%";
        const secs = (Date.now() - startedAt) / 1000;
        const speed = secs > 0 ? doneBytes / secs : 0;
        const speedText =
          speed > 1048576 ? (speed / 1048576).toFixed(1) + " MB/s" : Math.round(speed / 1024) + " KB/s";
        $("#upName").textContent = `下载 ${name} · ${pct}% · ${speedText}`;
      };

      const worker = async () => {
        while (true) {
          const start = next * CHUNK;
          if (start >= total) return;
          const end = Math.min(start + CHUNK - 1, total - 1);
          next++;

          let got = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` } });
              if (res.status === 206 || res.ok) {
                got = await res.blob();
                break;
              }
            } catch {
              /* 重试 */
            }
            await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
          }
          if (!got) throw new Error("第 " + next + " 段下载失败");

          chunks.push({ start, blob: got });
          doneBytes += got.size;
          update();
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, Math.ceil(total / CHUNK)) }, () => worker())
      );

      chunks.sort((a, b) => a.start - b.start);
      const blob = new Blob(chunks.map((c) => c.blob), { type: "application/octet-stream" });
      const u = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = u; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
      toast("下载完成");
    } catch (err) {
      toast(err.message || "下载失败，重试一下");
    } finally {
      setTimeout(() => { box.hidden = true; }, 800);
    }
  }

  async function downloadMultipart(item) {
    const box = $("#uploadProgress");
    box.hidden = false;
    $("#upName").textContent = `正在下载 ${item.name}`;
    $("#upBar").style.width = "0%";

    const totalParts = item.parts || 0;
    const CONCURRENCY = 4;
    const parts = new Array(totalParts);
    let doneCount = 0;
    let doneBytes = 0;
    let startedAt = Date.now();

    const setProgress = () => {
      const pct = totalParts ? Math.round((doneCount / totalParts) * 100) : 0;
      $("#upBar").style.width = pct + "%";
      const secs = (Date.now() - startedAt) / 1000;
      const speed = secs > 0 ? doneBytes / secs : 0;
      const speedText =
        speed > 1048576 ? (speed / 1048576).toFixed(1) + " MB/s" : Math.round(speed / 1024) + " KB/s";
      $("#upName").textContent = `下载 ${item.name} · ${pct}% · ${speedText}`;
    };

    const fetchPart = async (i) => {
      const url =
        item.kind === "release-multipart"
          ? "/api/release-multipart?name=" + encodeURIComponent(item.name) + "&part=" + i
          : "/api/raw?path=" + encodeURIComponent(`${item.path}.hxp${String(i).padStart(3, "0")}`) + "&inline=1";

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`第 ${i} 片失败`);
          const blob = await res.blob();
          parts[i - 1] = blob;
          doneCount++;
          doneBytes += blob.size;
          setProgress();
          return;
        } catch (err) {
          if (attempt === 2) throw err;
          await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
      }
    };

    try {
      let next = 1;
      const workers = Array.from({ length: Math.min(CONCURRENCY, totalParts) }, async () => {
        while (true) {
          const i = next++;
          if (i > totalParts) break;
          await fetchPart(i);
        }
      });
      await Promise.all(workers);

      const blob = new Blob(parts, { type: item.mime || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      toast("下载完成");
    } catch (err) {
      toast(err.message || "下载失败，重试一下");
    } finally {
      setTimeout(() => { box.hidden = true; }, 800);
    }
  }

  const uploadQueue = [];
  let activeUploads = 0;
  const MAX_CONCURRENT = 2;

  function formatSpeed(bps) {
    if (!bps || !isFinite(bps)) return "";
    if (bps >= 1048576) return (bps / 1048576).toFixed(1) + " MB/s";
    if (bps >= 1024) return Math.round(bps / 1024) + " KB/s";
    return Math.round(bps) + " B/s";
  }

  function formatEta(sec) {
    if (!sec || !isFinite(sec) || sec <= 0) return "";
    if (sec < 60) return Math.round(sec) + " 秒";
    const m = Math.floor(sec / 60);
    const s2 = Math.round(sec % 60);
    return m + " 分 " + s2 + " 秒";
  }

  function renderQueue() {
    const box = $("#uploadQueue");
    if (!box) return;

    const jobs = uploadQueue.filter((j) => j.status !== "done" && j.status !== "canceled");
    box.hidden = jobs.length === 0;
    box.textContent = "";

    jobs.forEach((job) => {
      const row = document.createElement("div");
      row.className = "uq-item";

      const nm = document.createElement("span");
      nm.className = "uq-name";
      nm.textContent = job.file.name;

      const pct = document.createElement("span");
      pct.className = "uq-pct";
      if (job.status === "waiting") {
        pct.textContent = "排队中";
      } else if (job.status === "failed") {
        pct.textContent = "失败：" + (job.error || "点重试");
        pct.classList.add("err");
      } else {
        const bits = [Math.round(job.progress * 100) + "%"];
        if (job.speed) bits.push(formatSpeed(job.speed));
        if (job.eta) bits.push("剩余 " + formatEta(job.eta));
        pct.textContent = bits.join(" · ");
      }

      const cancel = document.createElement("button");
      cancel.type = "button";
      if (job.status === "failed") {
        cancel.className = "uq-retry";
        cancel.textContent = "重试";
        cancel.addEventListener("click", () => {
          job.status = "waiting";
          job.progress = 0;
          job.speed = 0;
          job.eta = 0;
          job.error = "";
          job.abort = null;
          job.startedAt = 0;
          renderQueue();
          pumpQueue();
        });
      } else {
        cancel.className = "uq-cancel";
        cancel.textContent = "×";
        cancel.title = "取消";
        cancel.addEventListener("click", () => {
          job.status = "canceled";
          if (job.abort) job.abort();
          renderQueue();
        });
      }

      const bar = document.createElement("div");
      bar.className = "uq-bar";
      const fill = document.createElement("span");
      fill.style.width = Math.round(job.progress * 100) + "%";
      bar.append(fill);

      row.append(nm, pct, cancel, bar);
      box.append(row);
    });
  }

  function pumpQueue() {
    while (activeUploads < MAX_CONCURRENT) {
      const job = uploadQueue.find((j) => j.status === "waiting");
      if (!job) break;
      startUploadJob(job);
    }
  }

  async function startUploadJob(job) {
    job.status = "active";
    activeUploads++;
    renderQueue();

    try {
      let file = job.file;
      if (file.type.startsWith("image/")) {
        file = await compressImage(file, 8 * 1024 * 1024);
      }

      if (file.size > MAX_MULTIPART) {
        throw new Error("超过 " + Math.round(MAX_MULTIPART / 1048576) + "MB 上限");
      }

      const onProgress = (ratio) => {
        const now = Date.now();
        if (!job.startedAt) {
          job.startedAt = now;
          job.lastTime = now;
          job.lastBytes = 0;
        }
        const dt = (now - job.lastTime) / 1000;
        const bytes = file.size * ratio;

        if (dt >= 0.6) {
          const delta = bytes - job.lastBytes;
          if (delta > 0) {
            job.speed = delta / dt;
            job.eta = job.speed > 0 ? (file.size - bytes) / job.speed : 0;
          }
          job.lastTime = now;
          job.lastBytes = bytes;
        }

        job.progress = ratio;
        renderQueue();
      };

      let res;
      if (file.size > MAX_UPLOAD) {
        res = await uploadChunked(file, job.dir, onProgress, job);
      } else {
        res = await uploadOne(file, job.dir, onProgress, job);
      }

      job.status = "done";
      job.progress = 1;
      toast(res.renamed ? `同名文件已存在，存为「${res.name}」` : res.name + " 上传完成");
    } catch (err) {
      if (job.status === "canceled") {
        job.status = "done";
        toast(job.file.name + " 已取消");
      } else {
        job.status = "failed";
        const msg = String(err && err.message ? err.message : "");

        if (/network|中断|failed to fetch|NetworkError|timeout|abort/i.test(msg)) {
          job.error = "网络中断，点重试";
        } else if (/413|too_large|超过/i.test(msg)) {
          job.error = "文件太大，超过上限";
        } else if (/401|unauthorized|登录/i.test(msg)) {
          job.error = "登录过期，刷新页面重登";
        } else if (/403|forbidden/i.test(msg)) {
          job.error = "没有上传权限";
        } else if (/422|release_upload_failed/i.test(msg)) {
          job.error = "服务器拒绝，点重试";
        } else if (/sha|size_mismatch|不完整/i.test(msg)) {
          job.error = "上传不完整，点重试";
        } else {
          job.error = msg || "上传失败，点重试";
        }

        toast(job.file.name + " 上传失败：" + job.error);
      }
    } finally {
      activeUploads--;
      renderQueue();
      loadFiles(pan.path);
      pumpQueue();
    }
  }

  async function uploadFiles(files) {
    for (const file of files) {
      uploadQueue.push({ file, dir: pan.path, status: "waiting", progress: 0, abort: null });
    }
    renderQueue();
    pumpQueue();
  }


  function releasePreviewBlob() {
    if (previewBlobUrl) {
      URL.revokeObjectURL(previewBlobUrl);
      previewBlobUrl = null;
    }
  }

  const ZIP_RE = /\.zip$/i;
  const SEVEN_RE = /\.7z$/i;
  const IMG_RE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
  const VID_RE = /\.(mp4|webm|mov|m4v)$/i;
  const AUD_RE = /\.(mp3|wav|m4a|ogg|flac|aac|opus)$/i;
  const TXT_RE = /\.(txt|md|json|js|css|html|htm|xml|csv|log|yml|yaml|ini|conf|sh|py|ts)$/i;

  function cdnUrl(item) {
    const repo = pan.repo;
    const full = item.fullPath || item.path;
    return (
      "https://cdn.jsdelivr.net/gh/" +
      repo.owner + "/" + repo.name + "@" + encodeURIComponent(repo.branch || "main") +
      "/" + full.split("/").map(encodeURIComponent).join("/")
    );
  }

  function proxyUrl(item, inline) {
    return (
      "/api/raw?path=" + encodeURIComponent(item.path) +
      (inline ? "&inline=1" : "") +
      (item.repo === "backup" ? "&repo=backup" : "")
    );
  }

  function inlineUrl(item) {
    const repo = pan.repo;
    if (item.kind === "release" && item.asset_id) {
      return "/api/asset?id=" + encodeURIComponent(item.asset_id) + "&name=" + encodeURIComponent(item.name);
    }
    if (repo.private) return proxyUrl(item, true);
    const full = item.fullPath || item.path;
    return (
      "https://cdn.jsdelivr.net/gh/" +
      repo.owner + "/" + repo.name + "@" + encodeURIComponent(repo.branch || "main") +
      "/" + full.split("/").map(encodeURIComponent).join("/")
    );
  }

  async function loadJSZip() {
    if (window.JSZip) return window.JSZip;
    await new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "/jszip.min.js";
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.append(sc);
    });
    return window.JSZip;
  }

  let laPromise = null;
  function loadLibArchive() {
    if (!laPromise) {
      laPromise = (async () => {
        const mod = await import("/libarchive.js");
        mod.Archive.init({ workerUrl: "/worker-bundle.js" });
        return mod.Archive;
      })().catch((err) => {
        laPromise = null;
        throw err;
      });
    }
    return laPromise;
  }

  const ARCHIVE_RE = /\.(zip|7z|rar|tar|gz|tgz|bz2|xz)$/i;

  async function openArchive(item, box) {
    box.textContent = "正在读取压缩包…";
    try {
      const Archive = await loadLibArchive();

      let res = await fetch(inlineUrl(item)).catch(() => null);
      if ((!res || !res.ok) && item.kind !== "release") {
        res = await fetch(proxyUrl(item, true));
      }
      if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "0"));

      const blob = await res.blob();
      box.textContent = "正在解析…";

      const archive = await Archive.open(new File([blob], item.name));
      const entries = await archive.getFilesArray();

      const files = (entries || []).filter((e) => e && e.file && e.path !== undefined);

      box.textContent = "";
      if (!files.length) {
        box.textContent = "压缩包是空的";
        return;
      }

      const pv = document.createElement("div");
      pv.className = "zip-preview";
      pv.hidden = true;

      const showPreview = (kind, src, text) => {
        pv.hidden = false;
        pv.textContent = "";

        const head = document.createElement("div");
        head.className = "zip-pv-head";
        const label = document.createElement("span");
        label.textContent = kind === "text" ? "文件内容" : kind === "img" ? "图片预览" : "视频预览";
        const close = document.createElement("button");
        close.className = "btn btn-ghost btn-sm";
        close.type = "button";
        close.textContent = "关闭";
        close.addEventListener("click", () => {
          pv.hidden = true;
          pv.textContent = "";
        });
        head.append(label, close);
        pv.append(head);

        if (kind === "img") {
          const img = document.createElement("img");
          img.src = src;
          pv.append(img);
        } else if (kind === "video") {
          const vd = document.createElement("video");
          vd.src = src;
          vd.controls = true;
          vd.playsInline = true;
          pv.append(vd);
        } else {
          const pre = document.createElement("pre");
          pre.textContent = text;
          pv.append(pre);
        }
      };

      const list = document.createElement("div");
      list.className = "zip-list";

      const head = document.createElement("p");
      head.className = "zip-head";
      head.textContent = "共 " + files.length + " 个文件 · 点文件名预览，右边下载";
      list.append(head);

      files.slice(0, 300).forEach((f) => {
        const fullPath = (f.path || "") + (f.file.name || "");
        const row = document.createElement("div");
        row.className = "zip-row";

        const nm = document.createElement("span");
        nm.className = "zip-name";
        nm.textContent = fullPath;
        nm.style.cursor = "pointer";

        nm.addEventListener("click", async () => {
          const ext = (fullPath.split(".").pop() || "").toLowerCase();
          try {
            if (/^(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(ext)) {
              const file = await f.file.extract();
              showPreview("img", URL.createObjectURL(file));
            } else if (/^(mp4|webm|mov|m4v)$/.test(ext)) {
              const file = await f.file.extract();
              showPreview("video", URL.createObjectURL(file));
            } else if (/^(txt|md|json|js|css|html|htm|csv|log|xml|yml|yaml)$/.test(ext)) {
              const file = await f.file.extract();
              let txt = await file.text();
              if (txt.length > 200000) txt = txt.slice(0, 200000) + "\n\n…（只显示前 200KB）";
              showPreview("text", null, txt);
            } else {
              toast("这个类型预览不了，点右边下载");
            }
          } catch (err) {
            toast("读取失败：" + (err.message || ""));
          }
        });

        const btn = document.createElement("button");
        btn.className = "btn btn-ghost btn-sm";
        btn.type = "button";
        btn.textContent = "下载";
        btn.addEventListener("click", async () => {
          try {
            const file = await f.file.extract();
            const url = URL.createObjectURL(file);
            const a = document.createElement("a");
            a.href = url;
            a.download = f.file.name || "file";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 30000);
          } catch {
            toast("提取失败");
          }
        });

        row.append(nm, btn);
        list.append(row);
      });

      box.append(pv, list);
    } catch (err) {
      box.textContent = "读取失败：" + (err.message || "压缩包可能损坏、加密或格式不支持");
    }
  }

  async function openPreview(item) {
    if (item.kind === "release-multipart") {
      const box = $("#pvBody");
      box.textContent = "";
      $("#previewModal").hidden = false;

      const tip = document.createElement("div");
      tip.className = "state";
      tip.style.padding = "40px 20px";
      tip.innerHTML =
        "<b>" + escapeHtml(item.name) + "</b><br>分片文件 · 共 " + (item.parts || 0) + " 片 · " + humanSize(item.size || 0) +
        '<div class="hint" style="margin-top:14px"><a class="btn btn-primary" href="' +
        downloadUrl(item) + '">下载完整文件</a></div>';
      box.append(tip);
      return;
    }

    if (item.kind === "multipart") {
      toast("分片文件不支持预览，直接下载吧");
      return;
    }
    const box = $("#pvBody");
    box.textContent = "";
    // 先弹出来，再慢慢加载，别让用户觉得点了没反应
    $("#previewModal").hidden = false;

    if (IMG_RE.test(item.name)) {
      const img = document.createElement("img");
      img.alt = item.name;
      img.src = inlineUrl(item);
      img.addEventListener("error", () => {
        if (img.dataset.fb) {
          box.textContent = "图片加载失败：文件可能刚上传还没缓存，或者已被删除。";
          return;
        }
        img.dataset.fb = "1";
        img.src = proxyUrl(item, true) + "&t=" + Date.now();
      });
      box.append(img);
    } else if (VID_RE.test(item.name)) {
      const player = document.createElement("div");
      player.className = "player";
      player.innerHTML =
        '<video id="pvVideo" playsinline></video>' +
        '<div class="p-loading" id="pvLoading">' +
          '<div class="p-bar"><span id="pvBar"></span></div>' +
          '<p class="p-text" id="pvText">正在加载视频 0%</p>' +
          '<p class="p-hint">加载完自动播放</p>' +
        '</div>' +
        '<button class="p-big" id="pBig" type="button" aria-label="播放">' +
          '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' +
        '</button>' +
        '<div class="p-ctrl on" id="pCtrl">' +
          '<button class="p-btn" id="pPlay" type="button" aria-label="播放">' +
            '<svg viewBox="0 0 24 24" fill="currentColor" id="pPlayIcon"><path d="M8 5v14l11-7z"/></svg>' +
          '</button>' +
          '<div class="p-track" id="pTrack"><span id="pFill"></span><i id="pDot"></i></div>' +
          '<span class="p-time" id="pTime">0:00 / 0:00</span>' +
          '<button class="p-btn" id="pFull" type="button" aria-label="全屏">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>' +
          '</button>' +
        '</div>';

      box.textContent = "";
      box.append(player);

      const v = player.querySelector("#pvVideo");
      const loadBox = player.querySelector("#pvLoading");
      const bar = player.querySelector("#pvBar");
      const txt = player.querySelector("#pvText");
      const big = player.querySelector("#pBig");
      const ctrl = player.querySelector("#pCtrl");
      const playBtn = player.querySelector("#pPlay");
      const icon = player.querySelector("#pPlayIcon");
      const track = player.querySelector("#pTrack");
      const fill = player.querySelector("#pFill");
      const dot = player.querySelector("#pDot");
      const timeEl = player.querySelector("#pTime");
      const fullBtn = player.querySelector("#pFull");

      const ICON_PLAY = "M8 5v14l11-7z";
      const ICON_PAUSE = "M6 5h4v14H6zM14 5h4v14h-4z";

      const fmt = (t) => {
        if (!isFinite(t)) t = 0;
        const m = Math.floor(t / 60);
        const s2 = Math.floor(t % 60);
        return m + ":" + (s2 < 10 ? "0" : "") + s2;
      };

      const setIcon = (playing) => {
        icon.innerHTML = '<path d="' + (playing ? ICON_PAUSE : ICON_PLAY) + '"/>';
        big.style.display = playing ? "none" : "grid";
      };

      const fail = (msg) => {
        loadBox.style.display = "flex";
        loadBox.className = "p-loading err";
        txt.textContent = msg;
        bar.parentNode.style.display = "none";
      };

      try {
        let res = await fetch(inlineUrl(item)).catch(() => null);
        if ((!res || !res.ok) && item.kind !== "release") {
          res = await fetch(proxyUrl(item, true));
        }
        if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "0"));

        const total = Number(res.headers.get("content-length")) || 0;
        const chunks = [];
        let loaded = 0;

        if (res.body && res.body.getReader) {
          const reader = res.body.getReader();
          while (true) {
            const r = await reader.read();
            if (r.done) break;
            chunks.push(r.value);
            loaded += r.value.length;
            const pct = total ? Math.round((loaded / total) * 100) : 0;
            if (total) bar.style.width = pct + "%";
            txt.textContent = total
              ? "正在加载视频 " + pct + "%"
              : "已加载 " + (loaded / 1048576).toFixed(1) + " MB";
          }
        } else {
          chunks.push(await res.arrayBuffer());
        }

        releasePreviewBlob();
        previewBlobUrl = URL.createObjectURL(new Blob(chunks, { type: mediaMime(item.name) }));
        v.src = previewBlobUrl;
        loadBox.style.display = "none";
        v.play().catch(() => {});
      } catch (err) {
        fail("加载失败：" + (err.message || "网络错误"));
      }

      v.addEventListener("play", () => setIcon(true));
      v.addEventListener("pause", () => setIcon(false));
      v.addEventListener("ended", () => setIcon(false));
      v.addEventListener("error", () => fail("解码失败：这个视频编码浏览器不支持，转成 H.264 再传。"));
      v.addEventListener("timeupdate", () => {
        const d = v.duration || 0;
        const pct = d ? (v.currentTime / d) * 100 : 0;
        fill.style.width = pct + "%";
        dot.style.left = pct + "%";
        timeEl.textContent = fmt(v.currentTime) + " / " + fmt(d);
      });

      const toggle = () => {
        if (v.paused) v.play().catch(() => {});
        else v.pause();
      };
      big.addEventListener("click", toggle);
      playBtn.addEventListener("click", toggle);
      v.addEventListener("click", toggle);

      let dragging = false;
      const seekTo = (clientX) => {
        const r = track.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
        if (v.duration) v.currentTime = ratio * v.duration;
      };
      track.addEventListener("pointerdown", (e) => {
        dragging = true;
        try { track.setPointerCapture(e.pointerId); } catch {}
        seekTo(e.clientX);
        e.preventDefault();
      });
      track.addEventListener("pointermove", (e) => {
        if (dragging) seekTo(e.clientX);
      });
      track.addEventListener("pointerup", () => { dragging = false; });
      track.addEventListener("pointercancel", () => { dragging = false; });

      fullBtn.addEventListener("click", () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (player.requestFullscreen) player.requestFullscreen();
        else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
      });

      let hideTimer = null;
      const showCtrl = () => {
        ctrl.classList.add("on");
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => {
          if (!v.paused) ctrl.classList.remove("on");
        }, 2600);
      };
      player.addEventListener("mousemove", showCtrl);
      player.addEventListener("touchstart", showCtrl, { passive: true });
    } else if (ARCHIVE_RE.test(item.name)) {
      await openArchive(item, box);
    } else if (AUD_RE.test(item.name)) {
      const wrap = document.createElement("div");
      wrap.className = "audio-box";
      wrap.innerHTML =
        '<div class="ap-icon">♪</div>' +
        '<div class="ap-info">' +
          '<div class="ap-name"></div>' +
          '<div class="ap-loading">正在加载音频…</div>' +
        '</div>';
      wrap.querySelector(".ap-name").textContent = item.name;
      box.textContent = "";
      box.append(wrap);

      try {
        let res = await fetch(inlineUrl(item)).catch(() => null);
        if ((!res || !res.ok) && item.kind !== "release") {
          res = await fetch(proxyUrl(item, true));
        }
        if (!res || !res.ok) throw new Error("HTTP " + (res ? res.status : "0"));

        const blob = await res.blob();
        const audio = document.createElement("audio");
        audio.controls = true;
        audio.preload = "metadata";
        audio.src = URL.createObjectURL(new Blob([blob], { type: mediaMime(item.name) }));
        wrap.querySelector(".ap-loading").remove();
        wrap.querySelector(".ap-info").append(audio);
        audio.play().catch(() => {});
      } catch (err) {
        wrap.querySelector(".ap-loading").textContent = "加载失败：" + (err.message || "网络错误");
      }
    } else if (TXT_RE.test(item.name)) {
      box.textContent = "加载中…";
      try {
        const data = await api("preview?path=" + encodeURIComponent(item.path));
        const pre = document.createElement("pre");
        pre.textContent = data.content;
        box.textContent = "";
        box.append(pre);
      } catch (err) {
        box.textContent = err.message || "读不出来";
      }
    } else {
      $("#previewModal").hidden = true;
      toast("这个类型预览不了，直接下载吧");
    }
  }

  let shareItem = null;

  function openShare(item) {
    shareItem = item;
    $("#shareTitle").textContent = item.type === "dir" ? "分享文件夹" : "分享文件";
    $("#shareName").textContent = item.name;
    if ($("#shareNote")) $("#shareNote").value = "";
    if ($("#shareCode")) $("#shareCode").value = "";
    $("#shareModal").hidden = false;
  }

  async function doShare(days) {
    const item = shareItem;
    if (!item) return;
    const code = ($("#shareCode").value || "").trim();
    const note = ($("#shareNote") ? $("#shareNote").value : "").trim();
    const body =
      item.type === "dir"
        ? { kind: "folder", dir: item.path, days, code, note }
        : { name: item.name, kind: item.kind || "repo", asset_id: item.asset_id, size: item.size, days, code, note };

    try {
      const data = await api("share", { method: "POST", body });
      const link = location.origin + data.url;
      const text = data.code ? `链接：${link}\n提取码：${data.code}` : link;
      const ok = await copyText(text);
      $("#shareModal").hidden = true;

      const qrEnabled = localStorage.getItem("pan.qrShare") !== "0";
      if (qrEnabled) {
        await showShareResult(link, data.code || "");
      } else {
        toast(ok ? (data.code ? "链接和提取码已复制" : "链接已复制") : "复制失败");
      }
    } catch (err) {
      toast(err.message || "生成失败");
    }
  }

  async function openTrash() {
    const modal = $("#trashModal");
    const list = $("#trashList");
    modal.hidden = false;
    list.textContent = "加载中…";

    try {
      const data = await api("trash");
      const items = data.items || [];
      $("#trashSub").textContent = items.length ? "共 " + items.length + " 项，30 天内可恢复" : "空的";
      list.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "26px 10px";
        empty.textContent = "回收站是空的";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "trash-row";

        const nm = document.createElement("div");
        nm.className = "trash-name";
        nm.textContent = it.name;
        const sub = document.createElement("div");
        sub.className = "trash-sub";
        const when = it.deletedAt ? new Date(it.deletedAt).toLocaleString("zh-CN") : "";
        sub.textContent = humanSize(it.size) + (when ? " · " + when : "");
        nm.append(sub);

        const acts = document.createElement("div");
        acts.className = "trash-acts";

        const restore = document.createElement("button");
        restore.className = "btn btn-ghost btn-sm";
        restore.type = "button";
        restore.textContent = "恢复";
        restore.addEventListener("click", async () => {
          try {
            await api("trash/restore", { method: "POST", body: { trashPath: it.trashPath } });
            toast("已恢复");
            openTrash();
            loadFiles(pan.path);
          } catch (err) {
            toast(err.message || "恢复失败");
          }
        });

        const purge = document.createElement("button");
        purge.className = "btn btn-ghost btn-sm";
        purge.type = "button";
        purge.textContent = "彻底删除";
        purge.addEventListener("click", async () => {
          if (!window.confirm("彻底删除「" + it.name + "」？删了就没了。")) return;
          try {
            await api("trash/purge", { method: "POST", body: { trashPath: it.trashPath } });
            toast("已彻底删除");
            openTrash();
          } catch (err) {
            toast(err.message || "删除失败");
          }
        });

        acts.append(restore, purge);
        row.append(nm, acts);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  let qrLoaded = null;
  function loadQRCode() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    if (qrLoaded) return qrLoaded;
    qrLoaded = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/qrcode.js";
      s.onload = () => resolve(window.qrcode);
      s.onerror = () => reject(new Error("二维码库加载失败"));
      document.head.append(s);
    });
    return qrLoaded;
  }

  async function showShareResult(link, code) {
    const modal = $("#qrModal");
    if (!modal) return;

    $("#qrUrl").textContent = link + (code ? "  提取码 " + code : "");
    const box = $("#qrBox");
    box.textContent = "生成中…";
    modal.hidden = false;

    try {
      const qrcode = await loadQRCode();
      const qr = qrcode(0, "M");
      qr.addData(link);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
    } catch (err) {
      box.textContent = "生成失败：" + (err.message || "");
    }
  }

  async function showQrCode(url) {
    const modal = $("#qrModal");
    if (!modal) return;
    $("#qrUrl").textContent = url;
    const box = $("#qrBox");
    box.textContent = "生成中…";
    modal.hidden = false;

    try {
      const qrcode = await loadQRCode();
      const qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2 });
    } catch (err) {
      box.textContent = "生成失败：" + (err.message || "");
    }
  }

  async function openPublicDisk() {
    const modal = $("#publicModal");
    const list = $("#pubList");
    modal.hidden = false;
    list.textContent = "加载中…";

    try {
      const data = await api("public/files");
      const items = data.items || [];
      $("#pubSub").textContent = items.length ? "共 " + items.length + " 个文件，所有人可见" : "还没有人上传";
      list.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "30px 10px";
        empty.textContent = "共享网盘是空的，传第一个吧";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "pub-item";

        const nm = document.createElement("span");
        nm.className = "pi-name";
        nm.textContent = it.name;

        const meta = document.createElement("span");
        meta.className = "pi-meta";
        meta.textContent = humanSize(it.size);

        const dl = document.createElement("a");
        dl.className = "btn btn-ghost btn-sm";
        dl.textContent = "下载";
        dl.href = "/api/public/download?name=" + encodeURIComponent(it.name);
        dl.target = "_blank";
        dl.rel = "noopener";

        row.append(nm, meta, dl);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  function initPublic() {
    if (!$("#pubBody")) return;

    const list = $("#pubList");

    let allItems = [];
    let meIsAdmin = false;
    let meName = "";

    function render() {
      const q = ($("#pubSearch").value || "").trim().toLowerCase();
      const items = q
        ? allItems.filter((it) => it.name.toLowerCase().includes(q))
        : allItems;

      list.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "40px 10px";
        empty.textContent = q ? "没找到匹配的文件" : "共享网盘是空的";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "pub-item";

        const badge = document.createElement("span");
        badge.className = "pi-badge";
        badge.textContent = (it.name.split(".").pop() || "F").slice(0, 4).toUpperCase();

        const nm = document.createElement("span");
        nm.className = "pi-name";
        nm.textContent = it.name.replace(/^[^_]+__/, "");

        const uploader = it.name.includes("__") ? it.name.split("__")[0] : "";
        const who = document.createElement("span");
        who.className = "pi-meta";
        who.textContent = uploader + " · " + humanSize(it.size);

        const dl = document.createElement("a");
        dl.className = "btn btn-ghost btn-sm";
        dl.textContent = "下载";
        dl.href = "/api/public/download?name=" + encodeURIComponent(it.name);
        dl.target = "_blank";
        dl.rel = "noopener";

        row.append(badge, nm, who, dl);

        // 自己传的或管理员：可删
        if (meIsAdmin || (uploader && uploader === meName)) {
          const del = document.createElement("button");
          del.className = "btn btn-ghost btn-sm";
          del.type = "button";
          del.textContent = "删除";
          del.addEventListener("click", async () => {
            if (!window.confirm("删除「" + it.name.replace(/^[^_]+__/, "") + "」？")) return;
            try {
              await api("public/delete", { method: "POST", body: { name: it.name } });
              toast("已删除");
              load();
            } catch (err) {
              toast(err.message || "删除失败");
            }
          });
          row.append(del);
        }

        // 别人的文件：可举报
        if (uploader && uploader !== meName) {
          const rep = document.createElement("button");
          rep.className = "pub-report";
          rep.type = "button";
          rep.title = "举报这个文件";
          rep.textContent = "举报";
          rep.addEventListener("click", async () => {
            const reason = await askInput("举报原因（可选）", "", "比如：违规内容");
            if (reason === null) return;
            try {
              const r = await api("public/report", { method: "POST", body: { name: it.name, reason } });
              toast(r.message || "已举报");
            } catch (err) {
              toast(err.message || "举报失败");
            }
          });
          row.append(rep);
        }

        list.append(row);
      });
    }

    async function load() {
      list.textContent = "加载中…";
      try {
        const data = await api("public/files");
        const items = data.items || [];
        allItems = items;
        $("#pubSub").textContent = items.length
          ? "共 " + items.length + " 个文件，所有人可见"
          : "还没有人上传，传第一个吧";
        render();
      } catch (err) {
        list.textContent = err.message || "读取失败";
      }
    }

    $("#pubRefresh").addEventListener("click", load);
    $("#pubSearch").addEventListener("input", render);

    const fileInput = $("#pubFile");
    $("#pubUpload").addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file) return;
      if (file.size > 90 * 1024 * 1024) return toast("共享网盘单文件最大 90MB");
      toast("上传中…");
      try {
        const fd = new FormData();
        fd.append("file", file);
        await api("public/upload", { method: "POST", body: fd });
        toast("已传到共享网盘");
        load();
      } catch (err) {
        toast(err.message || "上传失败");
      }
    });

    // 从我的网盘选：可视化浏览
    let minePicked = null;
    let minePath = "";

    function setMinePicked(it) {
      minePicked = it;
      const btn = $("#mineSend");
      if (!btn) return;
      if (it) {
        btn.disabled = false;
        btn.textContent = "复制「" + it.name + "」到共享";
      } else {
        btn.disabled = true;
        btn.textContent = "复制到共享网盘";
      }
    }

    async function browseMine(path) {
      const cur = path || "";
      minePath = cur;
      const modal = $("#mineModal");
      const box = $("#mineList");
      modal.hidden = false;
      box.textContent = "加载中…";
      setMinePicked(null);

      try {
        const data = await api("files?path=" + encodeURIComponent(cur));
        const items = data.items || [];
        box.textContent = "";

        if (cur) {
          const back = document.createElement("div");
          back.className = "move-item";
          back.textContent = "← 返回上级";
          back.addEventListener("click", () => {
            const parts = cur.split("/");
            parts.pop();
            browseMine(parts.join("/"));
          });
          box.append(back);
        }

        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "state";
          empty.style.padding = "26px 10px";
          empty.textContent = cur ? "这个文件夹是空的" : "网盘根目录是空的";
          box.append(empty);
          return;
        }

        $("#mineSub").textContent = cur || "根目录";

        items.forEach((it) => {
          const row = document.createElement("div");
          row.className = "move-item";

          const nm = document.createElement("span");
          nm.style.flex = "1";
          nm.textContent = (it.type === "dir" ? "📁 " : "📄 ") + it.name;

          const sz = document.createElement("span");
          sz.style.cssText = "font-size:.72rem;color:var(--ink-3)";
          sz.textContent = it.type === "dir" ? "文件夹" : humanSize(it.size);

          row.append(nm, sz);

          if (it.type === "dir") {
            row.addEventListener("click", () => browseMine(it.path));
          } else {
            row.addEventListener("click", () => {
              box.querySelectorAll(".move-item.on").forEach((el) => el.classList.remove("on"));
              row.classList.add("on");
              setMinePicked(it);
            });
          }
          box.append(row);
        });
      } catch (err) {
        box.textContent = err.message || "读取失败";
      }
    }

    if ($("#mineModal")) {
      $("#mineClose").addEventListener("click", () => { $("#mineModal").hidden = true; });
      $("#mineCancel").addEventListener("click", () => { $("#mineModal").hidden = true; });
      $("#mineModal").addEventListener("click", (e) => {
        if (e.target === $("#mineModal")) $("#mineModal").hidden = true;
      });

      $("#mineSend").addEventListener("click", async () => {
        if (!minePicked) return;
        const file = minePicked;
        $("#mineModal").hidden = true;
        toast("复制中…");
        try {
          await api("public/copy", { method: "POST", body: { path: file.path, name: file.name } });
          toast("已复制到共享网盘");
          load();
        } catch (err) {
          toast(err.message || "复制失败");
        }
      });
    }

    $("#pubFromMine").addEventListener("click", () => browseMine(""));

    (async () => {
      try {
        const data = await api("boot");
        const user = data.user;
        if (!user) {
          $("#pubGuest").hidden = false;
          return;
        }
        $("#pubBody").hidden = false;
        meName = user.username;
        meIsAdmin = Boolean(user.admin);
        setUserChip(user.username, user);
        load();
      } catch {
        $("#pubGuest").hidden = false;
      }
    })();
  }

  function initPrefs() {
    const modal = $("#prefsModal");
    if (!modal) return;
    const chk = $("#prefReleaseWarn");

    $("#btnPrefs").addEventListener("click", () => {
      chk.checked = !prefs.get().hideReleaseRenameWarn;
      modal.hidden = false;
    });
    $("#prefsClose").addEventListener("click", () => { modal.hidden = true; });
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.hidden = true; });
    chk.addEventListener("change", () => {
      prefs.set({ hideReleaseRenameWarn: !chk.checked });
      toast(chk.checked ? "已开启提示" : "已关闭提示");
    });

    const avatarBtn = $("#btnAvatar");
    const avatarInput = $("#avatarInput");
    if (avatarBtn && avatarInput) {
      avatarBtn.addEventListener("click", () => avatarInput.click());
      avatarInput.addEventListener("change", async () => {
        const file = avatarInput.files && avatarInput.files[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
          toast("头像最大 2MB");
          return;
        }
        avatarBtn.disabled = true;
        avatarBtn.textContent = "上传中…";
        try {
          const fd = new FormData();
          fd.append("file", file);
          const data = await api("avatar", { method: "POST", body: fd });
          localStorage.setItem("pan.avatarVer", String(Date.now()));
          const ava = $("#userAva");
          ava.innerHTML = '<img src="' + data.url + '" alt="">';
          ava.classList.add("has-img");
          toast("头像已更新");
        } catch (err) {
          toast(err.message || "上传失败");
        } finally {
          avatarBtn.disabled = false;
          avatarBtn.textContent = "上传头像";
          avatarInput.value = "";
        }
      });
    }

    const qrShare = $("#prefQrShare");
    if (qrShare) {
      qrShare.checked = localStorage.getItem("pan.qrShare") !== "0";
      qrShare.addEventListener("change", () => {
        localStorage.setItem("pan.qrShare", qrShare.checked ? "1" : "0");
        toast(qrShare.checked ? "分享后显示二维码" : "已关闭二维码");
      });
    }

    const dark = $("#prefDark");
    if (dark) {
      dark.checked = localStorage.getItem("pan.dark") === "1";
      dark.addEventListener("change", () => {
        document.body.classList.toggle("dark", dark.checked);
        localStorage.setItem("pan.dark", dark.checked ? "1" : "0");
        toast(dark.checked ? "深色模式" : "浅色模式");
      });
    }
  }

  async function openShares() {
    const modal = $("#sharesModal");
    const box = $("#sharesList");
    modal.hidden = false;
    box.textContent = "加载中…";

    try {
      const data = await api("shares");
      const list = data.shares || [];
      const now = Date.now();
      const totalViews = list.reduce((n, sh) => n + (Number(sh.views) || 0), 0);
      const alive = list.filter((sh) => !sh.expires_at || new Date(sh.expires_at).getTime() > now).length;
      $("#sharesCount").textContent =
        `共 ${list.length} 条 · 有效 ${alive} 条 · 累计访问 ${totalViews} 次`;
      box.textContent = "";

      if (!list.length) {
        box.innerHTML = '<div class="state" style="padding:30px 10px"><b>还没有分享</b>点文件的分享按钮生成一条。</div>';
        return;
      }

      list.forEach((sh) => {
        const item = document.createElement("div");
        item.className = "share-item";

        const top = document.createElement("div");
        top.className = "si-top";
        const nm = document.createElement("div");
        nm.className = "si-name";
        nm.textContent = sh.name || "未命名";
        top.append(nm);

        const meta = document.createElement("div");
        meta.className = "si-meta";
        const exp = sh.expires_at ? new Date(sh.expires_at).toLocaleDateString("zh-CN") : "永久";
        meta.textContent = `${sh.kind === "folder" ? "文件夹" : "文件"} · 访问 ${sh.views || 0} 次 · 到期 ${exp}`;

        const note = document.createElement("div");
        note.className = "si-note";
        note.textContent = sh.note ? "备注：" + sh.note : "（没有备注）";

        const acts = document.createElement("div");
        acts.className = "si-acts";

        const qrBtn = document.createElement("button");
        qrBtn.className = "btn btn-ghost";
        qrBtn.type = "button";
        qrBtn.textContent = "二维码";
        qrBtn.addEventListener("click", () => {
          showQrCode(location.origin + "/s/" + sh.token);
        });

        const copy = document.createElement("button");
        copy.className = "btn btn-ghost";
        copy.type = "button";
        copy.textContent = "复制链接";
        copy.addEventListener("click", async () => {
          const link = location.origin + "/s/" + sh.token;
          const ok = await copyText(link);
          toast(ok ? "链接已复制" : "复制失败，长按选择链接");
        });

        const edit = document.createElement("button");
        edit.className = "btn btn-ghost";
        edit.type = "button";
        edit.textContent = "改备注";
        edit.addEventListener("click", async () => {
          const next = await askInput("备注（最多 100 字）", sh.note || "");
          if (next === null) return;
          try {
            await api("share/note", { method: "POST", body: { token: sh.token, note: next } });
            toast("备注已保存");
            openShares();
          } catch (err) {
            toast(err.message || "保存失败");
          }
        });

        const del = document.createElement("button");
        del.className = "btn btn-ghost";
        del.type = "button";
        del.textContent = "删除";
        del.addEventListener("click", async () => {
          if (!window.confirm("删除这条分享？链接会立刻失效。")) return;
          try {
            await api("share/delete", { method: "POST", body: { token: sh.token } });
            toast("已删除");
            openShares();
          } catch (err) {
            toast(err.message || "删除失败");
          }
        });

        acts.append(qrBtn, copy, edit, del);
        item.append(top, meta, note, acts);
        box.append(item);
      });
    } catch (err) {
      box.textContent = err.message || "读取失败";
    }
  }

  function initModals() {
    const pv = $("#previewModal");
    const sh = $("#shareModal");
    if (!pv || !sh) return;

    const closePreview = () => {
      pv.hidden = true;
      $("#pvBody").textContent = "";
      releasePreviewBlob();
    };
    $("#pvClose").addEventListener("click", closePreview);
    pv.addEventListener("click", (e) => { if (e.target === pv) closePreview(); });

    $("#shareCancel").addEventListener("click", () => { sh.hidden = true; });

    const mm = $("#moveModal");
    if (mm) {
      $("#moveClose").addEventListener("click", () => { mm.hidden = true; });
      mm.addEventListener("click", (e) => { if (e.target === mm) mm.hidden = true; });
    }

    const pubBtn = $("#btnPublic");
    if (pubBtn) {
      pubBtn.addEventListener("click", openPublicDisk);

      $("#pubClose").addEventListener("click", () => { $("#publicModal").hidden = true; });
      $("#publicModal").addEventListener("click", (e) => {
        if (e.target === $("#publicModal")) $("#publicModal").hidden = true;
      });

      const pubFile = $("#pubFile");
      $("#pubUpload").addEventListener("click", () => pubFile.click());
      pubFile.addEventListener("change", async () => {
        const file = pubFile.files && pubFile.files[0];
        pubFile.value = "";
        if (!file) return;
        if (file.size > 90 * 1024 * 1024) return toast("共享网盘单文件最大 90MB");
        toast("上传中…");
        try {
          const fd = new FormData();
          fd.append("file", file);
          await api("public/upload", { method: "POST", body: fd });
          toast("已传到共享网盘");
          openPublicDisk();
        } catch (err) {
          toast(err.message || "上传失败");
        }
      });

      $("#pubFromMine").addEventListener("click", async () => {
        // 从自己网盘选一个文件复制
        try {
          const data = await api("files?path=");
          const files = (data.items || []).filter((it) => it.type === "file");
          if (!files.length) return toast("你的网盘根目录没有文件");

          const name = await askInput(
            "输入要复制的文件名（根目录）：",
            files[0].name
          );
          if (name === null) return;
          const target = files.find((f) => f.name === name);
          if (!target) return toast("没找到这个文件");

          toast("复制中…");
          await api("public/copy", { method: "POST", body: { path: target.path, name: target.name } });
          toast("已复制到共享网盘");
          openPublicDisk();
        } catch (err) {
          toast(err.message || "复制失败");
        }
      });
    }

    const qrModal = $("#qrModal");
    if (qrModal) {
      $("#qrClose").addEventListener("click", () => { qrModal.hidden = true; });
      qrModal.addEventListener("click", (e) => { if (e.target === qrModal) qrModal.hidden = true; });
      $("#qrCopy").addEventListener("click", async () => {
        const ok = await copyText($("#qrUrl").textContent);
        toast(ok ? "已复制" : "复制失败");
      });
    }

    const tm = $("#trashModal");
    if (tm) {
      $("#btnTrash").addEventListener("click", openTrash);
      $("#trashClose").addEventListener("click", () => { tm.hidden = true; });
      tm.addEventListener("click", (e) => { if (e.target === tm) tm.hidden = true; });
      $("#trashEmpty").addEventListener("click", async () => {
        if (!window.confirm("清空回收站？里面的东西就找不回来了。")) return;
        try {
          const r = await api("trash/purge", { method: "POST", body: { all: true } });
          toast("已清空 " + (r.deleted || 0) + " 项");
          openTrash();
        } catch (err) {
          toast(err.message || "清空失败");
        }
      });
    }

    const sm = $("#sharesModal");
    $("#btnShares").addEventListener("click", openShares);
    $("#sharesClose").addEventListener("click", () => { sm.hidden = true; });
    sm.addEventListener("click", (e) => { if (e.target === sm) sm.hidden = true; });
    sh.addEventListener("click", (e) => { if (e.target === sh) sh.hidden = true; });

    $("#shareOpts").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-days]");
      if (!btn) return;
      [...$("#shareOpts").children].forEach((b) => b.classList.remove("on"));
      btn.classList.add("on");
    });

    $("#shareGo").addEventListener("click", () => {
      const active = $("#shareOpts .on");
      const days = active ? Number(active.dataset.days) : 7;
      doShare(days);
    });
  }

  async function removeFile(item) {
    if (item.kind === "release-multipart" || item.kind === "multipart") {
      if (!window.confirm("删除「" + item.name + "」？会清掉所有分片。")) return;
      try {
        await api("delete", {
          method: "POST",
          body: {
            name: item.name,
            path: item.path,
            kind: item.kind,
            parts: item.parts,
            repo: item.repo || "main",
          },
        });
        toast("已删除");
        loadFiles(pan.path);
      } catch (err) {
        toast(err.message || "删除失败");
      }
      return;
    }

    const isDir = item.type === "dir";
    const warn = isDir
      ? `删除文件夹「${item.name}」和里面全部文件？删了就找不回来。`
      : `删除 ${item.name}？删了就找不回来。`;
    if (!window.confirm(warn)) return;

    try {
      if (isDir) {
        await api("rmdir", { method: "POST", body: { path: item.path } });
      } else {
        await api("delete", {
          method: "POST",
          body: {
          name: item.name,
          path: item.path,
          kind: item.kind || "repo",
          type: item.type,
          asset_id: item.asset_id,
          assetName: item.assetName,
          folder: item.folder,
          parts: item.parts,
          repo: item.repo || "main",
        },
        });
      }
      toast("已删除");
      loadFiles(pan.path);
    } catch (err) {
      toast(err.message || "删除失败");
    }
  }

  const prefs = {
    get() {
      try { return JSON.parse(localStorage.getItem("pan.prefs") || "{}"); } catch { return {}; }
    },
    set(patch) {
      const cur = prefs.get();
      localStorage.setItem("pan.prefs", JSON.stringify({ ...cur, ...patch }));
    },
  };

  async function renameRelease(item) {
    let quota = null;
    try {
      quota = await api("quota");
    } catch {
      /* 拿不到配额就按没限制处理 */
    }
    if (quota && quota.remaining <= 0) {
      toast(`本月改名次数已用完（${quota.limit} 次），下个月重置，需要更多找站长`);
      return;
    }

    const next = await askInput(
      quota ? `改名 · 本月还剩 ${quota.remaining} 次` : "改名",
      item.name
    );
    if (!next || !next.trim() || next.trim() === item.name) return;

    try {
      await api("quota", { method: "POST" });
    } catch (err) {
      toast(err.message || "本月改名次数已用完");
      return;
    }

    const box = $("#uploadProgress");
    box.hidden = false;
    $("#upName").textContent = `正在搬移 ${item.name}`;
    $("#upBar").style.width = "0%";

    try {
      const res = await fetch("/api/asset?id=" + encodeURIComponent(item.asset_id));
      if (!res.ok) throw new Error("下载失败");
      $("#upBar").style.width = "50%";

      const blob = await res.blob();
      const file = new File([blob], next.trim(), { type: item.mime || "application/octet-stream" });

      const fd = new FormData();
      fd.append("file", file);
      fd.append("dir", pan.path);
      await api("upload", { method: "POST", body: fd });
      $("#upBar").style.width = "85%";

      await api("delete", {
        method: "POST",
        body: { name: item.name, kind: "release", asset_id: item.asset_id },
      });
      $("#upBar").style.width = "100%";
      toast("改名完成");
      loadFiles(pan.path);
    } catch (err) {
      toast(err.message || "改名失败");
    } finally {
      setTimeout(() => { box.hidden = true; }, 500);
    }
  }

  let moveItemTarget = null;

  async function openMove(item) {
    moveItemTarget = item;
    $("#moveName").textContent = item.name;
    $("#moveModal").hidden = false;
    const list = $("#moveList");
    list.textContent = "加载中…";

    try {
      const data = await api("dirs");
      list.textContent = "";

      const root = document.createElement("div");
      root.className = "move-item";
      root.innerHTML = '<span class="mi-icon">⌂</span><span>根目录</span>';
      root.addEventListener("click", () => doMove(""));
      list.append(root);

      (data.dirs || []).forEach((d) => {
        if (item.type === "dir" && (d === item.path || d.startsWith(item.path + "/"))) return;
        const el = document.createElement("div");
        el.className = "move-item";
        el.innerHTML = '<span class="mi-icon">▸</span><span></span>';
        el.lastElementChild.textContent = d;
        el.addEventListener("click", () => doMove(d));
        list.append(el);
      });

      if (!data.dirs || !data.dirs.length) {
        const empty = document.createElement("p");
        empty.className = "modal-sub";
        empty.style.marginTop = "10px";
        empty.textContent = "还没有子文件夹，先新建一个。";
        list.append(empty);
      }
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  async function doMove(toDir) {
    const raw = moveItemTarget;
    if (!raw) return;

    const items = Array.isArray(raw) ? raw : [raw];
    let ok = 0;
    let lastErr = "";

    for (const item of items) {
      try {
        await api("move", {
          method: "POST",
          body: {
            path: item.path,
            type: item.type,
            kind: item.kind || "repo",
            assetName: item.assetName,
            toDir,
          },
        });
        ok++;
      } catch (err) {
        lastErr = err.message || "移动失败";
      }
    }

    $("#moveModal").hidden = true;
    if (items.length > 1) {
      toast(ok === items.length ? "已移动 " + ok + " 个" : "移动了 " + ok + " / " + items.length + (lastErr ? "：" + lastErr : ""));
    } else {
      toast(ok ? "已移动" : lastErr || "移动失败");
    }
    loadFiles(pan.path);
  }

  async function renameItem(item) {
    const next = await askInput("改名", item.name);
    if (!next || !next.trim() || next.trim() === item.name) return;

    try {
      await api("rename", {
        method: "POST",
        body: {
          path: item.path,
          name: next.trim(),
          type: item.type === "dir" ? "dir" : "file",
          kind: item.kind || "repo",
          assetName: item.assetName,
          folder: item.folder,
        },
      });
      toast("已改名");
      loadFiles(pan.path);
    } catch (err) {
      toast(err.message || "改名失败");
    }
  }

  async function loadFiles(path) {
    selected.clear();
    updateBulkBar();
    pan.path = path || "";
    pan.loading = true;
    pan.error = null;
    renderFiles();
    try {
      const data = await api("files?path=" + encodeURIComponent(pan.path) + "&t=" + Date.now());
      pan.items = data.items || [];
    } catch (err) {
      pan.items = [];
      pan.error = err.message || "读取失败";
    } finally {
      pan.loading = false;
      renderFiles();
    }
  }

  function downloadUrl(item) {
    if (item.kind === "release-multipart") {
      return "/api/release-multipart?name=" + encodeURIComponent(item.name);
    }
    const repo = pan.repo;
    if (item.kind === "release") {
      return (
        "/api/asset?id=" + encodeURIComponent(item.asset_id || "") +
        "&dl=1&name=" + encodeURIComponent(item.name)
      );
    }
    const full = item.fullPath || item.path;
    const big = (item.size || 0) > 5 * 1024 * 1024;
    if (repo.private || big) {
      return (
        "/api/raw?path=" + encodeURIComponent(item.path) +
        (item.repo === "backup" ? "&repo=backup" : "")
      );
    }
    return cdnUrl(item);
  }

  function renderFiles() {
    const panel = $("#panel");
    const crumbs = $("#crumbs");
    if (!panel) return;

    renderCrumbs(crumbs);

    if (pan.loading) {
      panel.innerHTML = '<div class="state"><b>读取中</b>正在拉取目录。</div>';
      return;
    }
    if (pan.error) {
      panel.innerHTML =
        '<div class="state"><b>读取失败</b>' +
        escapeHtml(pan.error) +
        '<div class="hint"><button class="btn btn-ghost btn-sm" id="retryBtn" type="button">重试</button></div></div>';
      const retry = $("#retryBtn");
      if (retry) retry.addEventListener("click", () => loadFiles(pan.path));
      return;
    }

    const q = ($("#q").value || "").trim().toLowerCase();
    const sortBy = localStorage.getItem("pan.sort") || "name";

    const items = pan.items
      .filter((it) => !q || it.name.toLowerCase().includes(q))
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
        if (sortBy === "size") return (b.size || 0) - (a.size || 0);
        if (sortBy === "new") return (b.name || "").localeCompare(a.name || "", "zh-CN");
        return a.name.localeCompare(b.name, "zh-CN");
      });

    if (!items.length) {
      if (q) {
        panel.innerHTML =
          '<div class="state"><b>当前目录没有匹配</b>换个关键词，或者搜全部文件。<div class="hint"><button class="btn btn-primary btn-sm" id="btnGlobalSearch" type="button">搜索全部文件</button></div></div>';
        const gs = $("#btnGlobalSearch");
        if (gs) {
          gs.addEventListener("click", async () => {
            panel.innerHTML = '<div class="state"><b>搜索中</b>正在翻所有目录…</div>';
            try {
              const data = await api("search?q=" + encodeURIComponent(q));
              const found = data.items || [];
              if (!found.length) {
                panel.innerHTML = '<div class="state"><b>没找到</b>换个关键词试试。</div>';
                return;
              }
              panel.className = "panel";
              panel.textContent = "";
              const head = document.createElement("p");
              head.className = "zip-head";
              head.textContent = "全部目录里找到 " + found.length + " 个";
              panel.append(head);
              found.forEach((it) => {
                const row = document.createElement("div");
                row.className = "row";
                const meta = document.createElement("div");
                meta.className = "meta";
                const nm = document.createElement("div");
                nm.className = "name";
                nm.textContent = it.name;
                const sub = document.createElement("div");
                sub.className = "sub";
                sub.textContent = it.path;
                meta.append(nm, sub);
                const dl = document.createElement("a");
                dl.className = "act";
                dl.href = downloadUrl(it);
                dl.target = "_blank";
                dl.rel = "noopener";
                dl.innerHTML =
                  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>';
                row.append(meta, dl);
                panel.append(row);
              });
            } catch (err) {
              panel.innerHTML = '<div class="state">搜索失败：' + escapeHtml(err.message) + "</div>";
            }
          });
        }
      } else {
        panel.innerHTML = '<div class="state"><b>这里还是空的</b>文件放进来之后，刷新就能看到。</div>';
      }
      return;
    }

    panel.textContent = "";
    panel.className = pan.view === "grid" ? "panel grid-view" : "panel";
    items.forEach((it) => {
      try {
        panel.append(pan.view === "grid" ? gridCell(it) : fileRow(it));
      } catch (err) {
        console.error("render item failed", it, err);
        const row = document.createElement("div");
        row.className = "row";
        row.textContent = (it && it.name ? it.name : "未知文件") + "（渲染失败）";
        panel.append(row);
      }
    });
  }

  function gridCell(item) {
    const cell = document.createElement("div");
    cell.className = "cell";

    if (item.type === "dir") {
      const ph = document.createElement("div");
      ph.className = "cell-ph dir";
      ph.textContent = "DIR";
      cell.append(ph);
    } else if (IMG_RE.test(item.name) && item.kind !== "multipart") {
      const img = document.createElement("img");
      img.src = inlineUrl(item);
      img.loading = "lazy";
      img.alt = item.name;
      cell.append(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "cell-ph";
      ph.textContent = (item.name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
      cell.append(ph);
    }

    const nm = document.createElement("span");
    nm.className = "cell-name";
    nm.textContent = item.name;
    cell.append(nm);

    cell.addEventListener("click", () => {
      if (item.type === "dir") loadFiles(item.path);
      else openPreview(item);
    });
    return cell;
  }

  function fileRow(item) {
    const isDir = item.type === "dir";
    const e = ext(item.name);
    const [label, colors] = TYPES[e] || ["FILE", "#94a3b8,#64748b"];

    const row = document.createElement("div");
    row.className = "row" + (isDir ? " dir" : "");

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.className = "sel";
    cb.checked = selected.has(item.path);
    cb.addEventListener("click", (e) => e.stopPropagation());
    cb.addEventListener("change", () => {
      if (cb.checked) selected.add(item.path);
      else selected.delete(item.path);
      updateBulkBar();
    });

    const badge = document.createElement("div");
    badge.className = "badge";
    badge.textContent = isDir ? "DIR" : label;
    badge.style.background = isDir
      ? "linear-gradient(135deg,#0891b2,#06b6d4)"
      : "linear-gradient(135deg," + colors + ")";

    if (!isDir && IMG_RE.test(item.name) && item.kind !== "multipart") {
      badge.textContent = "";
      badge.style.background = "#f1f1f8";
      badge.style.overflow = "hidden";
      const thumb = document.createElement("img");
      thumb.src = inlineUrl(item);
      thumb.loading = "lazy";
      thumb.alt = "";
      thumb.style.cssText = "width:100%;height:100%;object-fit:cover;display:block";
      thumb.addEventListener("error", () => {
        if (!thumb.dataset.fb) {
          thumb.dataset.fb = "1";
          thumb.src = proxyUrl(item, true) + "&t=" + Date.now();
          return;
        }
        badge.textContent = label;
        badge.style.background = "linear-gradient(135deg," + colors + ")";
      });
      badge.append(thumb);
    }

    const meta = document.createElement("div");
    meta.className = "meta";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = item.name;
    if (item.type !== "dir") {
      name.style.cursor = "pointer";
      name.title = "点击预览";
      name.addEventListener("click", (e) => {
        e.stopPropagation();
        openPreview(item);
      });
    }
    const sub = document.createElement("div");
    sub.className = "sub";
    sub.textContent = isDir ? "文件夹" : humanSize(item.size);
    meta.append(name, sub);
    row.append(cb, badge, meta);

    if (isDir) {
      const actions = document.createElement("div");
      actions.className = "actions";

      const sh = document.createElement("button");
      sh.className = "act";
      sh.type = "button";
      sh.title = "分享整个文件夹";
      sh.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.6 6.8-4.2M8.6 13.4l6.8 4.2"/></svg>';
      sh.addEventListener("click", (e) => {
        e.stopPropagation();
        openShare(item);
      });

      const rn = document.createElement("button");
      rn.className = "act";
      rn.type = "button";
      rn.title = "改名";
      rn.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="m14 6 4 4"/></svg>';
      rn.addEventListener("click", (e) => {
        e.stopPropagation();
        renameItem(item);
      });

      const rm = document.createElement("button");
      rm.className = "act";
      rm.type = "button";
      rm.title = "删除文件夹";
      rm.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>';
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        removeFile(item);
      });

      const mv = document.createElement("button");
      mv.className = "act";
      mv.type = "button";
      mv.title = "移动文件夹";
      mv.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m12 11 0 5M9.5 13.5 12 11l2.5 2.5"/></svg>';
      mv.addEventListener("click", (e) => {
        e.stopPropagation();
        openMove(item);
      });

      // 虚拟文件夹（Releases 里归类出来的）不支持分享/改名/删除
      if (item.kind === "virtual-dir") {
        actions.textContent = "";
        const tag = document.createElement("span");
        tag.className = "pill-role user";
        tag.textContent = "文件夹";

        const del = document.createElement("button");
        del.className = "act";
        del.type = "button";
        del.title = "删除这个文件夹和里面的文件";
        del.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/></svg>';
        del.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (!window.confirm("删除文件夹「" + item.name + "」和里面的所有文件？")) return;
          try {
            const r = await api("folder-delete", { method: "POST", body: { folder: item.path } });
            toast("已删除 " + (r.files || 0) + " 个文件");
            loadFiles(pan.path);
          } catch (err) {
            toast(err.message || "删除失败");
          }
        });

        actions.append(tag, del);
      } else {
        actions.append(sh, rn, mv, rm);
      }
      row.append(actions);

      row.addEventListener("click", () => {
        loadFiles(item.path);
      });
      return row;
    }

    const actions = document.createElement("div");
    actions.className = "actions";

    const dl = document.createElement("a");
    dl.className = "act";
    dl.title = "下载";
    dl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>';
    if (item.broken) {
      dl.href = "javascript:void(0)";
      dl.title = "分片不完整";
      dl.addEventListener("click", (e) => {
        e.preventDefault();
        toast("这个文件的分片不完整，建议删除后重传");
      });
    } else if (item.kind === "multipart" || item.kind === "release-multipart") {
      dl.href = "javascript:void(0)";
      dl.addEventListener("click", (e) => {
        e.preventDefault();
        downloadMultipart(item);
      });
    } else if ((item.size || 0) > 4 * 1024 * 1024) {
      // 大文件走并发分段下载
      dl.href = "javascript:void(0)";
      dl.addEventListener("click", (e) => {
        e.preventDefault();
        smartDownload(downloadUrl(item), item.name, item.size);
      });
    } else {
      dl.href = downloadUrl(item);
      dl.target = "_blank";
      dl.rel = "noopener";
    }

    const cp = document.createElement("button");
    cp.className = "act";
    cp.type = "button";
    cp.title = "复制下载链接";
    cp.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>';
    cp.addEventListener("click", async () => {
      const link = new URL(downloadUrl(item), location.origin).href;
      try {
        await navigator.clipboard.writeText(link);
        toast("链接已复制");
      } catch {
        window.prompt("复制这个链接：", link);
      }
    });

    const sh = document.createElement("button");
    sh.className = "act";
    sh.type = "button";
    sh.title = "生成分享链接";
    sh.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.6 6.8-4.2M8.6 13.4l6.8 4.2"/></svg>';
    sh.addEventListener("click", () => openShare(item));

    const del = document.createElement("button");
    del.className = "act";
    del.type = "button";
    del.title = "删除";
    del.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>';
    del.addEventListener("click", () => removeFile(item));

    const rn = document.createElement("button");
    rn.className = "act";
    rn.type = "button";
    rn.title = "改名";
    rn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 20h4l10-10-4-4L4 16v4Z"/><path d="m14 6 4 4"/></svg>';
    rn.addEventListener("click", () => renameItem(item));

    const mv = document.createElement("button");
    mv.className = "act";
    mv.type = "button";
    mv.title = "移动到文件夹";
    mv.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m12 11 0 5M9.5 13.5 12 11l2.5 2.5"/></svg>';
    mv.addEventListener("click", () => openMove(item));

    actions.append(dl, cp, sh, rn, mv, del);
    row.append(actions);
    return row;
  }

  function renderCrumbs(box) {
    if (!box) return;
    box.textContent = "";

    // 上传目标提示
    const target = $("#uploadTarget");
    if (target) target.textContent = "→ " + (pan.path || "根目录");

    const home = document.createElement("button");
    home.type = "button";
    home.textContent = "全部文件";
    home.addEventListener("click", () => loadFiles(""));
    box.append(home);

    if (!pan.path) return;
    let acc = "";
    pan.path.split("/").forEach((part) => {
      const sep = document.createElement("span");
      sep.className = "sep";
      sep.textContent = "/";
      box.append(sep);
      acc = acc ? acc + "/" + part : part;
      const target = acc;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = part;
      b.addEventListener("click", () => loadFiles(target));
      box.append(b);
    });
  }

  /* ---------- 管理 ---------- */

  function initAdmin() {
    if (!$("#adminBody")) return;

    $("#btnLogout").addEventListener("click", async () => {
      try { await api("logout", { method: "POST" }); } catch { /* 忽略 */ }
      location.href = "/";
    });

    $("#btnReloadUsers").addEventListener("click", () => loadUsers());

    const afm = $("#adminFilesModal");
    if (afm) {
      $("#afClose").addEventListener("click", () => { afm.hidden = true; });
      afm.addEventListener("click", (e) => { if (e.target === afm) afm.hidden = true; });
    }
    $("#btnReloadQuota").addEventListener("click", () => loadQuota());
    // 手机端把导航挪到 body 下，fixed 定位不受任何祖先影响
    const adminNav = document.querySelector(".admin-nav");
    function relocateNav() {
      if (!adminNav) return;
      const mobile = window.matchMedia("(max-width: 860px)").matches;
      if (mobile) {
        if (adminNav.parentElement !== document.body) document.body.appendChild(adminNav);
      } else {
        const layout = document.querySelector(".admin-layout");
        if (layout && adminNav.parentElement !== layout) {
          layout.insertBefore(adminNav, layout.firstChild);
        }
      }
    }
    relocateNav();
    window.addEventListener("resize", relocateNav);

    if (adminNav) {
      const switchTab = (name) => {
        const target = adminNav.querySelector('button[data-tab="' + name + '"]');
        if (!target) return;
        [...adminNav.children].forEach((b) => b.classList.toggle("on", b === target));
        document.querySelectorAll(".admin-tab").forEach((tab) => {
          tab.hidden = tab.id !== "tab-" + name;
        });
      };

      adminNav.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tab]");
        if (!btn) return;
        switchTab(btn.dataset.tab);
      });

      // 内容区左右滑动切换标签
      const content = document.querySelector(".admin-content");
      if (content) {
        let startX = 0;
        let startY = 0;
        content.addEventListener("touchstart", (e) => {
          startX = e.touches[0].clientX;
          startY = e.touches[0].clientY;
        }, { passive: true });

        content.addEventListener("touchend", (e) => {
          const dx = e.changedTouches[0].clientX - startX;
          const dy = e.changedTouches[0].clientY - startY;
          if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.6) return;

          const tabs = [...adminNav.children].map((b) => b.dataset.tab);
          const active = adminNav.querySelector("button.on");
          const idx = tabs.indexOf(active ? active.dataset.tab : tabs[0]);
          const next = dx < 0 ? idx + 1 : idx - 1;
          if (next >= 0 && next < tabs.length) switchTab(tabs[next]);
        }, { passive: true });
      }
    }

    const bindBulk = (id, action) => {
      const el = $("#" + id);
      if (el) el.addEventListener("click", () => runBulk(action));
    };
    bindBulk("abResumeOn", "resumeOn");
    bindBulk("abResumeOff", "resumeOff");
    bindBulk("abBan", "ban");
    bindBulk("abUnban", "unban");
    bindBulk("abDelete", "delete");
    const abClear = $("#abClear");
    if (abClear) {
      abClear.addEventListener("click", () => {
        adminSelected.clear();
        updateAdminBulk();
        loadUsers();
      });
    }

    const resumeAll = $("#btnResumeAll");
    if (resumeAll) {
      resumeAll.addEventListener("click", async () => {
        if (!window.confirm("给所有用户开通断点续传？")) return;
        try {
          const data = await api("admin/users");
          const ids = (data.users || []).map((u) => u.id);
          await api("admin/resume", { method: "POST", body: { ids, enable: true } });
          toast("已开通 " + ids.length + " 个账号");
          loadUsers();
        } catch (err) {
          toast(err.message || "操作失败");
        }
      });
    }

    const reloadReports = $("#btnReloadReports");
    if (reloadReports) reloadReports.addEventListener("click", () => loadReports());

    const reloadAct = $("#btnReloadActivity");
    if (reloadAct) reloadAct.addEventListener("click", () => loadActivity());
    $("#btnQuotaDefault").addEventListener("click", async () => {
      const n = Number($("#quotaDefault").value);
      if (!Number.isFinite(n) || n < 0) return toast("填个 0 以上的数字");
      try {
        await api("admin/quota", { method: "POST", body: { scope: "default", limit: n } });
        toast("默认配额已保存");
        loadQuota();
      } catch (err) {
        toast(err.message || "保存失败");
      }
    });

    $("#repoForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const alertBox = $("#repoAlert");
      alertBox.className = "alert";

      const owner = $("#repoOwner").value.trim();
      const name = $("#repoName").value.trim();
      const branch = $("#repoBranch").value.trim() || "main";
      const token = $("#repoToken").value.trim();

      if (!owner || !name) {
        alertBox.textContent = "仓库用户名和仓库名都要填";
        alertBox.className = "alert show error";
        return;
      }

      const btn = $("#repoSubmit");
      btn.disabled = true;
      btn.textContent = "验证中…";
      try {
        const data = await api("site", {
          method: "POST",
          body: {
            owner, name, branch, token,
            owner2: $("#repo2Owner") ? $("#repo2Owner").value.trim() : "",
            name2: $("#repo2Name") ? $("#repo2Name").value.trim() : "",
            token2: $("#repo2Token") ? $("#repo2Token").value.trim() : "",
          },
        });
        $("#statRepo").textContent = data.repo.owner + " / " + data.repo.name;
        toast("资源库已保存");
      } catch (err) {
        alertBox.textContent = err.message || "保存失败";
        alertBox.className = "alert show error";
      } finally {
        btn.disabled = false;
        btn.textContent = "保存资源库";
      }
    });

    bootAdmin();
  }

  async function bootAdmin() {
    try {
      const { user } = await api("me");
      if (!user || !user.admin) return denyAdmin();
      setUserChip(user.username);
      $("#loadingState").hidden = true;
      $("#adminBody").hidden = false;
      await Promise.all([loadStats(), loadUsers(), loadQuota(), loadActivity(), loadReports()]);
    } catch {
      denyAdmin();
    }
  }

  function denyAdmin() {
    const loading = $("#loadingState");
    const body = $("#adminBody");
    if (loading) loading.hidden = true;
    if (body) body.hidden = true;
    $("#denyState").hidden = false;
  }

  async function loadStats() {
    const data = await api("admin/stats");
    $("#statUsers").textContent = data.users;
    $("#statAdmins").textContent = data.admins;
    $("#statRepo").textContent = data.repo ? data.repo.owner + " / " + data.repo.name : "还没设置";

    const fmt = (bytes) => {
      if (!bytes) return "0 B";
      const u = ["B", "KB", "MB", "GB"];
      let n = bytes;
      let i = 0;
      while (n >= 1024 && i < u.length - 1) {
        n /= 1024;
        i++;
      }
      return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + " " + u[i];
    };

    const usage = data.usage || {};
    const main = usage.main || { bytes: 0, releases: 0, releaseFiles: 0 };
    const mainPct = Math.min(100, Math.round((main.bytes / (1024 * 1024 * 1024)) * 100));
    $("#statMainRepo").textContent = fmt(main.bytes) + " / 1 GB · " + mainPct + "%";

    if (usage.backup) {
      const bPct = Math.min(100, Math.round((usage.backup.bytes / (1024 * 1024 * 1024)) * 100));
      $("#statBackupRepo").textContent = fmt(usage.backup.bytes) + " / 1 GB · " + bPct + "%";
    } else {
      $("#statBackupRepo").textContent = "未配置";
    }

    $("#statReleases").textContent = fmt(main.releases) + " · " + (main.releaseFiles || 0) + " 个";
    if (data.repo) {
      $("#repoOwner").value = data.repo.owner;
      $("#repoName").value = data.repo.name;
      $("#repoBranch").value = data.repo.branch || "main";
    }
    if (data.repo2 && $("#repo2Owner")) {
      $("#repo2Owner").value = data.repo2.owner || "";
      $("#repo2Name").value = data.repo2.name || "";
    }
  }

  const af = { userId: null, username: "", path: "" };

  async function openAdminFiles(u) {
    af.userId = u.id;
    af.username = u.username;
    af.path = "";
    $("#afTitle").textContent = u.username + " 的文件";
    $("#adminFilesModal").hidden = false;
    await loadAdminFiles("");
  }

  async function loadAdminFiles(path) {
    af.path = path || "";
    const list = $("#afList");
    const crumbs = $("#afCrumbs");
    list.textContent = "加载中…";
    crumbs.textContent = "";

    const home = document.createElement("button");
    home.type = "button";
    home.textContent = "根目录";
    home.addEventListener("click", () => loadAdminFiles(""));
    crumbs.append(home);

    if (af.path) {
      let acc = "";
      af.path.split("/").forEach((part) => {
        const sep = document.createElement("span");
        sep.className = "sep";
        sep.textContent = "/";
        crumbs.append(sep);
        acc = acc ? acc + "/" + part : part;
        const target = acc;
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = part;
        b.addEventListener("click", () => loadAdminFiles(target));
        crumbs.append(b);
      });
    }

    try {
      const data = await api(
        `admin/files?id=${af.userId}&path=${encodeURIComponent(af.path)}`
      );
      list.textContent = "";
      const items = data.items || [];
      $("#afSub").textContent = items.length ? `${items.length} 项` : "空目录";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "30px 10px";
        empty.textContent = "这个目录是空的";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "row" + (it.type === "dir" ? " dir" : "");

        const badge = document.createElement("div");
        badge.className = "badge";
        badge.textContent = it.type === "dir" ? "DIR" : (it.name.split(".").pop() || "F").slice(0, 4).toUpperCase();

        const meta = document.createElement("div");
        meta.className = "meta";
        const nm = document.createElement("div");
        nm.className = "name";
        nm.textContent = it.name;
        const sub = document.createElement("div");
        sub.className = "sub";
        sub.textContent = it.type === "dir" ? "文件夹" : humanSize(it.size);
        meta.append(nm, sub);
        row.append(badge, meta);

        if (it.type === "dir") {
          row.addEventListener("click", () => loadAdminFiles(it.path));
        } else {
          const dl = document.createElement("a");
          dl.className = "act";
          dl.title = "下载";
          dl.href = `/api/admin/raw?id=${af.userId}&path=${encodeURIComponent(it.path)}`;
          dl.target = "_blank";
          dl.rel = "noopener";
          dl.innerHTML =
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>';
          row.append(dl);
        }
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  async function loadReports() {
    const list = $("#reportList");
    if (!list) return;
    list.textContent = "加载中…";

    try {
      const data = await api("admin/reports");
      const items = data.items || [];
      $("#reportSub").textContent = items.length ? "待处理 " + items.length + " 条" : "没有待处理的举报";
      list.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "26px 10px";
        empty.textContent = "没有举报";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "user-row";

        const meta = document.createElement("div");
        meta.className = "meta";
        const nm = document.createElement("div");
        nm.className = "u-name";
        nm.textContent = it.name;
        const sub = document.createElement("div");
        sub.className = "u-sub";
        sub.textContent =
          it.reporter + " 举报 · " + (it.reason || "无原因") + " · " +
          new Date(it.created_at).toLocaleString("zh-CN");
        meta.append(nm, sub);

        const acts = document.createElement("div");
        acts.className = "actions";

        const del = document.createElement("button");
        del.className = "btn btn-ghost btn-sm";
        del.type = "button";
        del.textContent = "删文件";
        del.addEventListener("click", async () => {
          if (!window.confirm("删除被举报的文件「" + it.name + "」？")) return;
          try {
            await api("public/delete", { method: "POST", body: { name: it.name } });
            await api("admin/report-done", { method: "POST", body: { id: it.id } });
            toast("已删除并处理");
            loadReports();
          } catch (err) {
            toast(err.message || "失败");
          }
        });

        const ok = document.createElement("button");
        ok.className = "btn btn-ghost btn-sm";
        ok.type = "button";
        ok.textContent = "忽略";
        ok.addEventListener("click", async () => {
          try {
            await api("admin/report-done", { method: "POST", body: { id: it.id } });
            toast("已忽略");
            loadReports();
          } catch (err) {
            toast(err.message || "失败");
          }
        });

        acts.append(del, ok);
        row.append(meta, acts);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  async function loadActivity() {
    const list = $("#activityList");
    if (!list) return;
    list.textContent = "加载中…";

    try {
      const data = await api("admin/activity");
      const items = data.items || [];
      $("#activitySub").textContent = items.length ? "共 " + items.length + " 条" : "还没有记录";
      list.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.style.padding = "24px 10px";
        empty.textContent = "还没有上传记录";
        list.append(empty);
        return;
      }

      items.forEach((it) => {
        const row = document.createElement("div");
        row.className = "user-row";

        const meta = document.createElement("div");
        meta.className = "meta";
        const nm = document.createElement("div");
        nm.className = "u-name";
        nm.textContent = (it.username || "已删除用户") + " 上传了 " + (it.name || "文件");
        const sub = document.createElement("div");
        sub.className = "u-sub";
        sub.textContent =
          humanSize(it.size || 0) + " · " + new Date(it.created_at).toLocaleString("zh-CN");
        meta.append(nm, sub);

        row.append(meta);
        list.append(row);
      });
    } catch (err) {
      list.textContent = err.message || "读取失败";
    }
  }

  async function loadQuota() {
    const data = await api("admin/quota");
    $("#quotaPeriod").textContent = data.period + " · 默认 " + data.defaultLimit + " 次";
    if (!$("#quotaDefault").value) $("#quotaDefault").value = String(data.defaultLimit);

    const box = $("#quotaList");
    box.textContent = "";
    (data.users || []).forEach((u) => {
      const row = document.createElement("div");
      row.className = "user-row";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sel";
      cb.checked = adminSelected.has(u.id);
      cb.addEventListener("change", () => {
        if (cb.checked) adminSelected.add(u.id);
        else adminSelected.delete(u.id);
        updateAdminBulk();
      });

      const meta = document.createElement("div");
      meta.className = "meta";
      const nm = document.createElement("div");
      nm.className = "u-name";
      nm.textContent = u.username;
      const sub = document.createElement("div");
      sub.className = "u-sub";
      sub.textContent = `已用 ${u.used} / ${u.limit} 次 · 剩余 ${u.remaining}`;
      meta.append(nm, sub);

      const btn = document.createElement("button");
      btn.className = "btn btn-ghost btn-sm";
      btn.type = "button";
      btn.textContent = "改额度";
      btn.addEventListener("click", async () => {
        const next = window.prompt(`给 ${u.username} 设置本月可改次数`, String(u.limit));
        if (next === null) return;
        const n = Number(next);
        if (!Number.isFinite(n) || n < 0) return toast("填个 0 以上的数字");
        try {
          await api("admin/quota", { method: "POST", body: { id: u.id, limit: n } });
          toast("已更新");
          loadQuota();
        } catch (err) {
          toast(err.message || "更新失败");
        }
      });

      row.append(meta, btn);
      box.append(row);
    });
  }

  const adminSelected = new Set();

  function updateAdminBulk() {
    const bar = $("#adminBulkBar");
    if (!bar) return;
    bar.hidden = adminSelected.size === 0;
    const c = $("#adminBulkCount");
    if (c) c.textContent = "已选 " + adminSelected.size + " 项";
  }

  async function runBulk(action) {
    const ids = [...adminSelected];
    if (!ids.length) return;

    try {
      if (action === "resumeOn" || action === "resumeOff") {
        await api("admin/resume", { method: "POST", body: { ids, enable: action === "resumeOn" } });
        toast((action === "resumeOn" ? "已开通 " : "已关闭 ") + ids.length + " 个");
      } else if (action === "ban" || action === "unban") {
        if (action === "ban" && !window.confirm("封禁选中的 " + ids.length + " 个账号？")) return;
        for (const id of ids) {
          await api("admin/ban", { method: "POST", body: { id, action: action === "ban" ? "ban" : "unban", target: "user" } });
        }
        toast("已处理 " + ids.length + " 个");
      } else if (action === "delete") {
        if (!window.confirm("删除选中的 " + ids.length + " 个账号？不可恢复。")) return;
        let ok = 0;
        for (const id of ids) {
          try {
            await api("admin/delete", { method: "POST", body: { id } });
            ok++;
          } catch {}
        }
        toast("已删除 " + ok + " / " + ids.length);
      }
      adminSelected.clear();
      updateAdminBulk();
      loadUsers();
    } catch (err) {
      toast(err.message || "操作失败");
    }
  }

  async function loadUsers() {
    const data = await api("admin/users");
    if (adminSelected.size) updateAdminBulk();
    const box = $("#userList");
    box.textContent = "";
    $("#userCount").textContent = (data.users || []).length + " 个账号";

    (data.users || []).forEach((u) => {
      const row = document.createElement("div");
      row.className = "user-row";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "sel";
      cb.checked = adminSelected.has(u.id);
      cb.addEventListener("change", () => {
        if (cb.checked) adminSelected.add(u.id);
        else adminSelected.delete(u.id);
        updateAdminBulk();
      });

      const meta = document.createElement("div");
      meta.className = "meta";
      const nm = document.createElement("div");
      nm.className = "u-name";
      nm.textContent = u.username;
      const sub = document.createElement("div");
      sub.className = "u-sub";
      const when = u.created_at ? new Date(u.created_at).toLocaleDateString("zh-CN") : "";
      const lastMs = u.last_seen ? new Date(u.last_seen).getTime() : 0;
      const online = lastMs && Date.now() - lastMs < 5 * 60 * 1000;
      const ipText = u.ip ? " · " + u.ip : "";
      const qqText = u.qq ? " · QQ " + u.qq : "";
      sub.textContent =
        (u.role === "admin" ? "管理员" : "普通用户") +
        (when ? " · 注册 " + when : "") +
        ipText +
        qqText +
        (Number(u.resume_enabled) === 1 ? " · 续传已开" : "") +
        (online ? " · 在线" : lastMs ? " · " + new Date(lastMs).toLocaleString("zh-CN") : " · 未登录过");

      if (online) {
        const dot = document.createElement("i");
        dot.className = "online-dot";
        nm.append(dot);
      }
      meta.append(nm, sub);

      const role = document.createElement("span");
      role.className = "pill-role " + (u.role === "admin" ? "admin" : "user");
      role.textContent = u.role === "admin" ? "站长" : "用户";

      const actions = document.createElement("div");
      actions.className = "actions";

      const pw = document.createElement("button");
      pw.className = "btn btn-ghost btn-sm";
      pw.type = "button";
      pw.textContent = "改密码";
      pw.addEventListener("click", async () => {
        const next = window.prompt("给 " + u.username + " 设置新密码（至少 6 位）");
        if (!next) return;
        try {
          await api("admin/password", { method: "POST", body: { id: u.id, password: next } });
          toast("密码已改，对方需要重新登录");
        } catch (err) {
          toast(err.message || "改密码失败");
        }
      });

      const del = document.createElement("button");
      del.className = "btn btn-ghost btn-sm";
      del.type = "button";
      del.textContent = "删除";
      del.addEventListener("click", async () => {
        if (!window.confirm("确定删除 " + u.username + " 吗？这个操作不可恢复。")) return;
        try {
          await api("admin/delete", { method: "POST", body: { id: u.id } });
          toast("已删除");
          loadUsers();
          loadStats();
        } catch (err) {
          toast(err.message || "删除失败");
        }
      });

      const ban = document.createElement("button");
      ban.className = "btn btn-ghost btn-sm";
      ban.type = "button";
      ban.textContent = Number(u.banned) === 1 ? "解封" : "封禁";
      ban.addEventListener("click", async () => {
        const banning = Number(u.banned) !== 1;
        if (banning && !window.confirm(`封禁 ${u.username}？他会立刻掉线，无法再登录。`)) return;
        try {
          await api("admin/ban", {
            method: "POST",
            body: { id: u.id, action: banning ? "ban" : "unban", target: "user" },
          });
          toast(banning ? "已封禁" : "已解封");
          loadUsers();
        } catch (err) {
          toast(err.message || "操作失败");
        }
      });

      const banIp = document.createElement("button");
      banIp.className = "btn btn-ghost btn-sm";
      banIp.type = "button";
      banIp.textContent = "封IP";
      banIp.addEventListener("click", async () => {
        if (!window.confirm(`封禁 ${u.username} 当前使用的 IP？这个 IP 下所有人都进不来。`)) return;
        try {
          await api("admin/ban", { method: "POST", body: { id: u.id, action: "ban", target: "ip" } });
          toast("IP 已封禁");
          loadUsers();
        } catch (err) {
          toast(err.message || "封禁失败");
        }
      });

      const files = document.createElement("button");
      files.className = "btn btn-ghost btn-sm";
      files.type = "button";
      files.textContent = "看文件";
      files.addEventListener("click", () => openAdminFiles(u));

      const resume = document.createElement("button");
      resume.className = "btn btn-ghost btn-sm";
      resume.type = "button";
      resume.textContent = Number(u.resume_enabled) === 1 ? "关续传" : "开续传";
      resume.addEventListener("click", async () => {
        const enable = Number(u.resume_enabled) !== 1;
        try {
          await api("admin/resume", { method: "POST", body: { id: u.id, enable } });
          toast(enable ? "已开通断点续传" : "已关闭");
          loadUsers();
        } catch (err) {
          toast(err.message || "操作失败");
        }
      });

      actions.append(pw, files, resume, ban, banIp, del);
      row.append(cb, meta, role, actions);
      box.append(row);
    });
  }

  /* ---------- 聊天室 ---------- */

  function initChat() {
    if (!$("#chatBody")) return;

    let lastId = 0;
    let timer = null;
    let myName = "";
    let isAdminUser = false;
    let editingId = 0;
    const rendered = new Set();

    const list = $("#chatList");
    const input = $("#chatInput");
    const send = $("#chatSend");

    function append(item, atTop) {
      const key = String(item.id);
      if (rendered.has(key)) return;
      rendered.add(key);

      const mine = item.username === myName;

      const row = document.createElement("div");
      row.className = "msg" + (mine ? " mine" : "");
      row.dataset.id = key;

      const ava = document.createElement("span");
      ava.className = "msg-ava";
      ava.textContent = (item.username || "?").charAt(0).toUpperCase();

      const body = document.createElement("div");
      body.className = "msg-body";

      const top = document.createElement("div");
      top.className = "msg-top";
      const name = document.createElement("b");
      name.textContent = item.username;
      const time = document.createElement("span");
      time.textContent = new Date(item.created_at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });

      if (mine || isAdminUser) {
        const recall = document.createElement("button");
        recall.className = "msg-recall";
        recall.type = "button";
        recall.textContent = "撤回";
        recall.addEventListener("click", async () => {
          try {
            await api("chat/delete", { method: "POST", body: { id: item.id } });
            rendered.delete(key);
            row.remove();
            toast("已撤回");
          } catch (err) {
            toast(err.message || "撤回失败");
          }
        });
        top.append(name, time, recall);
      } else {
        top.append(name, time);
      }

      let text;
      if (String(item.content).startsWith("[sticker]")) {
        text = document.createElement("div");
        text.className = "msg-sticker";
        const img = document.createElement("img");
        img.src = "/api/sticker?name=" + encodeURIComponent(item.content.slice(9));
        img.alt = "表情";
        text.append(img);
      } else if (String(item.content).startsWith("[file]")) {
        let f = null;
        try { f = JSON.parse(item.content.slice(6)); } catch { f = null; }
        if (f && f.name) {
          const ext = (f.name.split(".").pop() || "").toLowerCase();
          const rawUrl =
            "/api/raw?path=" + encodeURIComponent(f.path) +
            (f.kind === "backup" ? "&repo=backup" : "") + "&inline=1";

          if (/^(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(ext)) {
            // 图片直接显示，点击看大图
            text = document.createElement("div");
            text.className = "msg-img";
            const pic = document.createElement("img");
            pic.src = rawUrl;
            pic.alt = f.name;
            pic.loading = "lazy";
            pic.addEventListener("click", () => previewChatFile(f));
            text.append(pic);
          } else if (/^(mp4|webm|mov|m4v)$/.test(ext)) {
            text = document.createElement("div");
            text.className = "msg-vid";
            const vd = document.createElement("video");
            vd.src = rawUrl;
            vd.preload = "metadata";
            vd.playsInline = true;
            vd.addEventListener("click", () => previewChatFile(f));
            text.append(vd);
          } else {
            text = document.createElement("div");
            text.className = "msg-file";
            const icon = document.createElement("span");
            icon.className = "mf-icon";
            icon.textContent = (ext || "F").slice(0, 4).toUpperCase();
            const nm = document.createElement("span");
            nm.className = "mf-name";
            nm.textContent = f.name;
            const sz = document.createElement("span");
            sz.className = "mf-size";
            sz.textContent = humanSize(f.size || 0);
            const dl = document.createElement("a");
            dl.className = "mf-dl";
            dl.textContent = "下载";
            dl.href = rawUrl.replace("&inline=1", "&dl=1");
            dl.target = "_blank";
            dl.rel = "noopener";
            text.append(icon, nm, sz, dl);
            text.addEventListener("click", (e) => {
              if (e.target === dl) return;
              previewChatFile(f);
            });
            text.style.cursor = "pointer";
          }
        }
      }

      if (!text) {
        text = document.createElement("p");
        text.className = "msg-text";
        text.textContent = item.content;
      }

      body.append(top, text);
      row.append(ava, body);

      if (atTop && list.firstChild) list.insertBefore(row, list.firstChild);
      else list.append(row);
    }

    let stopped = false;

    function setStatus(text) {
      const el = $("#chatStatus");
      if (el) el.textContent = text;
    }

    async function pollOnce() {
      const data = await api("chat/wait?since=" + lastId);
      const items = data.items || [];
      if (items.length) {
        const empty = list.querySelector(".chat-empty");
        if (empty) empty.remove();

        const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
        items.forEach(append);
        lastId = data.lastId || lastId;
        if (nearBottom) list.scrollTop = list.scrollHeight;
      }

      if (typeof data.online === "number") {
        $("#chatOnline").textContent = data.online + " 人在线";
      }
      setStatus("在线");
    }

    let useSimplePoll = false;

    async function pollSimple() {
      try {
        const data = await api("chat?since=" + lastId);
        const items = data.items || [];
        if (items.length) {
          const empty = list.querySelector(".chat-empty");
          if (empty) empty.remove();
          const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
          items.forEach(append);
          lastId = data.lastId || lastId;
          if (nearBottom) list.scrollTop = list.scrollHeight;
        }
        setStatus("在线 · 每 3 秒刷新");
      } catch (err) {
        setStatus("连接失败：" + (err.message || ""));
      }
    }

    async function pollLoop() {
      if (stopped) return;

      if (document.hidden) {
        setTimeout(pollLoop, 3000);
        return;
      }

      // 已降级：走普通轮询，不再发长轮询
      if (useSimplePoll) {
        await pollSimple();
        setTimeout(pollLoop, 3000);
        return;
      }

      try {
        await pollOnce();
        setTimeout(pollLoop, 200);
      } catch (err) {
        useSimplePoll = true;
        setStatus("已切换普通模式");
        await pollSimple();
        setTimeout(pollLoop, 3000);
      }
    }

    async function sendMsg() {
      const content = input.value.trim();
      if (!content) return;

      send.disabled = true;
      send.textContent = "…";
      try {
        const msg = await api("chat", { method: "POST", body: { content } });
        input.value = "";
        if (msg && msg.id) {
          append({ id: msg.id, username: msg.username, content: msg.content, created_at: msg.created_at });
          lastId = Math.max(lastId, Number(msg.id));
          const empty = list.querySelector(".chat-empty");
          if (empty) empty.remove();
          list.scrollTop = list.scrollHeight;
          setStatus("已发送");
        }
      } catch (err) {
        toast(err.message || "发送失败，检查网络后重试");
        setStatus("发送失败");
      } finally {
        send.disabled = false;
        send.textContent = "发送";
        input.focus();
      }
    }

    send.addEventListener("click", sendMsg);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") sendMsg();
    });

    // 加载更早
    const moreBtn = $("#chatMore");
    if (moreBtn) {
      moreBtn.addEventListener("click", async () => {
        const first = list.querySelector(".msg");
        const firstId = first ? Number(first.dataset.id) : 0;
        if (!firstId) return;
        try {
          const data = await api("chat?before=" + firstId);
          const older = data.items || [];
          if (!older.length) {
            moreBtn.hidden = true;
            return;
          }
          const prevHeight = list.scrollHeight;
          older.reverse().forEach((m) => append(m, true));
          list.scrollTop = list.scrollHeight - prevHeight;
          if (!data.hasMore) moreBtn.hidden = true;
        } catch (err) {
          toast(err.message || "加载失败");
        }
      });
    }

    // 搜索
    const searchBtn = $("#btnChatSearch");
    const searchBar = $("#chatSearchBar");
    const searchInput = $("#chatSearchInput");
    if (searchBtn && searchBar) {
      searchBtn.addEventListener("click", () => {
        searchBar.hidden = !searchBar.hidden;
        if (!searchBar.hidden) searchInput.focus();
      });
      $("#chatSearchClose").addEventListener("click", () => {
        searchBar.hidden = true;
        searchInput.value = "";
      });
      searchInput.addEventListener("keydown", async (e) => {
        if (e.key !== "Enter") return;
        const q = searchInput.value.trim();
        if (!q) return;
        try {
          const data = await api("chat?q=" + encodeURIComponent(q));
          const hits = data.items || [];
          list.textContent = "";
          rendered.clear();
          if (!hits.length) {
            const empty = document.createElement("div");
            empty.className = "chat-empty";
            empty.textContent = "没找到包含「" + q + "」的消息";
            list.append(empty);
            return;
          }
          hits.slice().reverse().forEach((m) => append(m));
          toast("找到 " + hits.length + " 条");
        } catch (err) {
          toast(err.message || "搜索失败");
        }
      });
    }

    // @ 提醒
    const atPanel = $("#atPanel");
    let atUsers = [];
    if (atPanel) {
      input.addEventListener("input", () => {
        const val = input.value;
        const atIdx = val.lastIndexOf("@");
        if (atIdx < 0 || atIdx < val.length - 12) {
          atPanel.hidden = true;
          return;
        }
        const kw = val.slice(atIdx + 1).toLowerCase();
        if (kw.includes(" ")) {
          atPanel.hidden = true;
          return;
        }
        if (!atUsers.length) {
          api("chat/users").then((d) => { atUsers = d.users || []; }).catch(() => {});
        }
        const matches = atUsers.filter((u) => u.toLowerCase().includes(kw)).slice(0, 8);
        if (!matches.length) {
          atPanel.hidden = true;
          return;
        }
        atPanel.textContent = "";
        matches.forEach((u) => {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = "@" + u;
          b.addEventListener("click", () => {
            input.value = val.slice(0, atIdx) + "@" + u + " ";
            atPanel.hidden = true;
            input.focus();
          });
          atPanel.append(b);
        });
        atPanel.hidden = false;
      });
    }

    // 发网盘文件
    const fileBtn = $("#btnFile");
    const fileModal = $("#chatFileModal");
    const fileList = $("#cfList");

    let pickedFile = null;

    function setPicked(it) {
      pickedFile = it;
      const box = $("#cfPicked");
      const name = $("#cfPickedName");
      const sendBtn = $("#cfSend");
      if (!box || !name || !sendBtn) return;

      if (it) {
        box.hidden = false;
        name.textContent = (it.type === "dir" ? "📁 " : "📄 ") + it.name + "  ·  " + humanSize(it.size || 0);
        sendBtn.disabled = false;
        sendBtn.textContent = "发送「" + it.name + "」";
      } else {
        box.hidden = true;
        sendBtn.disabled = true;
        sendBtn.textContent = "发送";
      }
    }

    async function openFilePicker(path) {
      const cur = path || "";
      fileModal.hidden = false;
      fileList.textContent = "加载中…";
      setPicked(null);

      try {
        const data = await api("files?path=" + encodeURIComponent(cur));
        const items = data.items || [];
        fileList.textContent = "";

        if (cur) {
          const back = document.createElement("div");
          back.className = "move-item";
          back.textContent = "← 返回上级";
          back.addEventListener("click", () => {
            const parts = cur.split("/");
            parts.pop();
            openFilePicker(parts.join("/"));
          });
          fileList.append(back);
        }

        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "state";
          empty.style.padding = "26px 10px";
          empty.textContent = cur ? "这个文件夹是空的" : "网盘根目录是空的";
          fileList.append(empty);
          return;
        }

        $("#cfSub").textContent = cur ? cur : "根目录";

        items.forEach((it) => {
          const row = document.createElement("div");
          row.className = "move-item";

          const nm = document.createElement("span");
          nm.style.flex = "1";
          nm.textContent = (it.type === "dir" ? "📁 " : "") + it.name;

          const sz = document.createElement("span");
          sz.style.cssText = "font-size:.72rem;color:var(--ink-3)";
          sz.textContent = it.type === "dir" ? "文件夹" : humanSize(it.size);

          row.append(nm, sz);

          if (it.type === "dir") {
            row.addEventListener("click", () => openFilePicker(it.path));
          } else {
            row.style.cursor = "pointer";
            row.addEventListener("click", () => {
              fileList.querySelectorAll(".move-item.on").forEach((el) => el.classList.remove("on"));
              row.classList.add("on");
              setPicked(it);
            });
          }
          fileList.append(row);
        });
      } catch (err) {
        fileList.textContent = err.message || "读取失败";
      }
    }

    function chatRawUrl(f) {
      return (
        "/api/raw?path=" + encodeURIComponent(f.path) +
        (f.kind === "backup" ? "&repo=backup" : "") +
        "&inline=1"
      );
    }

    async function previewChatFile(f) {
      const modal = $("#chatPreview");
      const title = $("#cpTitle");
      const body = $("#cpBody");
      if (!modal || !body) return;

      modal.hidden = false;
      title.textContent = f.name;
      body.textContent = "加载中…";

      const ext = (f.name.split(".").pop() || "").toLowerCase();
      const url = chatRawUrl(f);

      if (/^(png|jpe?g|gif|webp|svg|bmp|avif)$/.test(ext)) {
        body.textContent = "";
        const img = document.createElement("img");
        img.className = "cp-img";
        img.src = url;
        img.alt = f.name;
        body.append(img);
      } else if (/^(mp4|webm|mov|m4v)$/.test(ext)) {
        body.textContent = "";
        const vd = document.createElement("video");
        vd.className = "cp-video";
        vd.src = url;
        vd.controls = true;
        vd.playsInline = true;
        body.append(vd);
      } else if (/^(mp3|wav|m4a|ogg|flac|aac|opus)$/.test(ext)) {
        body.textContent = "";
        const au = document.createElement("audio");
        au.controls = true;
        au.src = url;
        body.append(au);
      } else if (/^(zip|7z|rar|tar|gz|tgz|bz2|xz)$/.test(ext)) {
        body.textContent = "正在解析压缩包…";
        try {
          const Archive = await loadLibArchive();
          const res = await fetch(url);
          if (!res.ok) throw new Error("HTTP " + res.status);
          const blob = await res.blob();
          const archive = await Archive.open(new File([blob], f.name));
          const entries = await archive.getFilesArray();
          const files = (entries || []).filter((e) => e && e.file);

          body.textContent = "";
          const head = document.createElement("p");
          head.className = "zip-head";
          head.textContent = "共 " + files.length + " 个文件";
          body.append(head);

          files.slice(0, 100).forEach((entry) => {
            const row = document.createElement("div");
            row.className = "zip-row";
            const nm = document.createElement("span");
            nm.className = "zip-name";
            nm.textContent = (entry.path || "") + (entry.file.name || "");
            row.append(nm);
            body.append(row);
          });
        } catch (err) {
          body.textContent = "解析失败：" + (err.message || "压缩包可能损坏或加密");
        }
      } else if (/^(txt|md|json|js|css|html|csv|log|xml|yml|yaml)$/.test(ext)) {
        body.textContent = "加载中…";
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error("HTTP " + res.status);
          let txt = await res.text();
          if (txt.length > 100000) txt = txt.slice(0, 100000) + "\n\n…（只显示前 100KB）";
          body.textContent = "";
          const pre = document.createElement("pre");
          pre.className = "cp-text";
          pre.textContent = txt;
          body.append(pre);
        } catch (err) {
          body.textContent = "读取失败：" + (err.message || "");
        }
      } else {
        body.textContent = "这个类型没法在线预览，点下面的下载按钮。";
        const dl = document.createElement("a");
        dl.className = "btn btn-primary";
        dl.textContent = "下载";
        dl.href = url.replace("&inline=1", "&dl=1");
        dl.style.marginTop = "12px";
        body.append(document.createElement("br"), dl);
      }

      // 所有类型都加一个下载入口
      if (!body.querySelector(".cp-dl")) {
        const bar = document.createElement("div");
        bar.className = "cp-bar";
        const dlBtn = document.createElement("a");
        dlBtn.className = "btn btn-ghost btn-sm cp-dl";
        dlBtn.textContent = "下载原文件";
        dlBtn.href = url.replace("&inline=1", "&dl=1");
        dlBtn.setAttribute("download", f.name);
        bar.append(dlBtn);
        body.append(bar);
      }
    }

    async function sendFileMessage(it) {
      const payload = "[file]" + JSON.stringify({
        name: it.name,
        path: it.path,
        size: it.size,
        kind: it.kind || "repo",
      });
      try {
        const msg = await api("chat", { method: "POST", body: { content: payload } });
        if (msg && msg.id) {
          append({ id: msg.id, username: msg.username, content: msg.content, created_at: msg.created_at });
          lastId = Math.max(lastId, Number(msg.id));
          list.scrollTop = list.scrollHeight;
        }
        toast("已发送");
      } catch (err) {
        toast(err.message || "发送失败");
      }
    }

    const mediaBtn = $("#btnMedia");
    const mediaInput = $("#chatMediaInput");

    async function sendMediaFile(file) {
      if (!file) return;
      if (file.size > 50 * 1024 * 1024) {
        toast("聊天室图片/视频最大 50MB，更大的走资源库");
        return;
      }

      // 图片压一下，视频原样
      if (file.type.startsWith("image/")) {
        try {
          file = await compressImage(file, 1024 * 1024);
        } catch {
          /* 压缩失败就原样传 */
        }
      }

      toast("上传中…");
      try {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("dir", "");

        const up = await api("upload", { method: "POST", body: fd });
        const payload = "[file]" + JSON.stringify({
          name: up.name || file.name,
          path: up.name || file.name,
          size: up.size || file.size,
          kind: "repo",
        });

        const msg = await api("chat", { method: "POST", body: { content: payload } });
        if (msg && msg.id) {
          append({ id: msg.id, username: msg.username, content: msg.content, created_at: msg.created_at });
          lastId = Math.max(lastId, Number(msg.id));
          list.scrollTop = list.scrollHeight;
        }
        toast("已发送");
      } catch (err) {
        toast(err.message || "发送失败");
      }
    }

    // 电脑拖拽发送
    let dragDepth = 0;
    const chatBody = $("#chatBody");

    if (chatBody) {
      document.addEventListener("dragenter", (e) => {
        if (!e.dataTransfer || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth++;
        chatBody.classList.add("dragging");
      });

      document.addEventListener("dragover", (e) => {
        if (!e.dataTransfer || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      });

      document.addEventListener("dragleave", (e) => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (!dragDepth) chatBody.classList.remove("dragging");
      });

      document.addEventListener("drop", async (e) => {
        if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
        e.preventDefault();
        dragDepth = 0;
        chatBody.classList.remove("dragging");

        const files = Array.from(e.dataTransfer.files);
        for (const f of files) {
          if (f.type.startsWith("image/") || f.type.startsWith("video/")) {
            await sendMediaFile(f);
          } else {
            toast("只能拖图片或视频，其他文件点 📎 从网盘发");
          }
        }
      });
    }

    if (mediaBtn && mediaInput) {
      mediaBtn.addEventListener("click", () => mediaInput.click());
      mediaInput.addEventListener("change", async () => {
        const file = mediaInput.files && mediaInput.files[0];
        mediaInput.value = "";
        await sendMediaFile(file);
      });
    }

    const cpModal = $("#chatPreview");
    if (cpModal) {
      const closeCp = () => {
        cpModal.hidden = true;
        const b = $("#cpBody");
        if (b) b.textContent = "";
      };
      $("#cpClose").addEventListener("click", closeCp);
      cpModal.addEventListener("click", (e) => { if (e.target === cpModal) closeCp(); });
    }

    if (fileBtn && fileModal) {
      fileBtn.addEventListener("click", () => openFilePicker(""));

      const closePicker = () => {
        fileModal.hidden = true;
        setPicked(null);
      };

      $("#cfClose").addEventListener("click", closePicker);
      $("#cfCancel").addEventListener("click", closePicker);
      $("#cfClear").addEventListener("click", () => {
        fileList.querySelectorAll(".move-item.on").forEach((el) => el.classList.remove("on"));
        setPicked(null);
      });
      fileModal.addEventListener("click", (e) => { if (e.target === fileModal) closePicker(); });

      $("#cfSend").addEventListener("click", async () => {
        if (!pickedFile) return;
        const file = pickedFile;
        closePicker();
        await sendFileMessage(file);
      });
    }

    const EMOJIS = ["😀","😂","🤣","😊","😍","🤔","😅","😭","😡","👍","👎","🙏","🎉","🔥","💯","❤️","✨","😴","🤯","🥳","😎","🤝","👀","💡","✅","❌","⚡","🌙","☀️","🍀"];
    const panel = $("#emojiPanel");
    if (panel) {
      EMOJIS.forEach((em) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = em;
        b.addEventListener("click", () => {
          input.value += em;
          input.focus();
        });
        panel.append(b);
      });

      const btnEmoji = $("#btnEmoji");
      if (btnEmoji) {
        btnEmoji.addEventListener("click", async (e) => {
          e.stopPropagation();
          panel.hidden = !panel.hidden;
          if (!panel.hidden) await loadStickers();
        });
        document.addEventListener("click", (e) => {
          if (!panel.contains(e.target) && e.target !== btnEmoji) panel.hidden = true;
        });
      }

      // 自定义表情
      async function loadStickers() {
        panel.querySelectorAll(".sticker-item, .sticker-add").forEach((el) => el.remove());
        try {
          const data = await api("stickers");
          (data.items || []).forEach((it) => {
            const img = document.createElement("button");
            img.type = "button";
            img.className = "sticker-item";
            const pic = document.createElement("img");
            pic.src = "/api/sticker?name=" + encodeURIComponent(it.name);
            pic.alt = "表情";
            img.append(pic);
            img.addEventListener("click", async () => {
              panel.hidden = true;
              try {
                const msg = await api("chat", { method: "POST", body: { content: "[sticker]" + it.name } });
                if (msg && msg.id) {
                  append({ id: msg.id, username: msg.username, content: msg.content, created_at: msg.created_at });
                  lastId = Math.max(lastId, Number(msg.id));
                  list.scrollTop = list.scrollHeight;
                }
              } catch (err) {
                toast(err.message || "发送失败");
              }
            });
            panel.append(img);
          });

          const add = document.createElement("button");
          add.type = "button";
          add.className = "sticker-add";
          add.textContent = "+";
          add.title = "上传表情";
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.hidden = true;
          add.addEventListener("click", () => input.click());
          input.addEventListener("change", async () => {
            const file = input.files && input.files[0];
            input.value = "";
            if (!file) return;
            if (file.size > 512 * 1024) return toast("表情最大 512KB");
            try {
              const fd = new FormData();
              fd.append("file", file);
              await api("sticker", { method: "POST", body: fd });
              toast("表情已添加");
              await loadStickers();
            } catch (err) {
              toast(err.message || "上传失败");
            }
          });
          panel.append(add, input);
        } catch {
          /* 读不到就算了 */
        }
      }
    }

    (async () => {
      try {
        const data = await api("boot");
        const user = data.user;

        if (!user) {
          $("#chatGuest").hidden = false;
          setStatus("未登录");
          return;
        }

        myName = user.username;
        isAdminUser = Boolean(user.admin);
        $("#chatGuest").hidden = true;
        $("#chatBody").hidden = false;
        setUserChip(user.username, user);

        const empty = document.createElement("div");
        empty.className = "chat-empty";
        empty.textContent = "还没有人说话，发第一条吧";
        list.append(empty);

        await pollOnce();
        pollLoop();
      } catch {
        $("#chatGuest").hidden = false;
      }
    })();

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pollLoop();
    });

    window.addEventListener("beforeunload", () => {
      stopped = true;
    });
  }

  /* ---------- 博客 ---------- */

  function simpleMarkdown(text) {
    const esc = (t) =>
      String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    const lines = String(text || "").split("\n");
    let html = "";
    let inList = false;
    let inCode = false;

    for (const raw of lines) {
      const line = raw;

      if (/^```/.test(line.trim())) {
        if (inCode) {
          html += "</code></pre>";
          inCode = false;
        } else {
          html += "<pre><code>";
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        html += esc(line) + "\n";
        continue;
      }

      const h = line.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        if (inList) { html += "</ul>"; inList = false; }
        const lvl = h[1].length;
        html += "<h" + (lvl + 1) + ">" + inline(h[2]) + "</h" + (lvl + 1) + ">";
        continue;
      }

      const li = line.match(/^\s*[-*]\s+(.*)$/);
      if (li) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += "<li>" + inline(li[1]) + "</li>";
        continue;
      }

      if (inList) { html += "</ul>"; inList = false; }

      if (!line.trim()) {
        html += "";
        continue;
      }

      html += "<p>" + inline(line) + "</p>";
    }

    if (inList) html += "</ul>";
    if (inCode) html += "</code></pre>";

    return html;
  }

  function inline(t) {
    let s = String(t)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    return s;
  }

  function initBlog() {
    if (!$("#blogListBox")) return;

    let isAdminUser = false;
    let editingId = 0;

    function showList() {
      $("#blogPostBox").hidden = true;
      $("#blogEditor").hidden = true;
      $("#blogListBox").hidden = false;
    }

    function renderList(items) {
      const box = $("#blogList");
      box.textContent = "";

      if (!items.length) {
        const empty = document.createElement("div");
        empty.className = "state";
        empty.innerHTML = "<b>还没有文章</b>站长写了会出现在这里。";
        box.append(empty);
        return;
      }

      items.forEach((it) => {
        const card = document.createElement("div");
        card.className = "post-card";

        const title = document.createElement("h3");
        title.textContent = it.title;

        const meta = document.createElement("p");
        meta.className = "post-meta";
        meta.textContent =
          (it.author || "站长") + " · " + new Date(it.created_at).toLocaleDateString("zh-CN");

        card.append(title, meta);

        if (isAdminUser) {
          const acts = document.createElement("div");
          acts.className = "post-acts";

          const edit = document.createElement("button");
          edit.className = "btn btn-ghost btn-sm";
          edit.type = "button";
          edit.textContent = "编辑";
          edit.addEventListener("click", async (e) => {
            e.stopPropagation();
            await openPost(it.id);
            $("#blogPostBox").hidden = true;
            $("#blogEditor").hidden = false;
            $("#editTitle").value = $("#postTitle").textContent;
            $("#editBody").value = $("#postBody").textContent;
            editingId = it.id;
            window.scrollTo({ top: 0, behavior: "smooth" });
          });

          const del = document.createElement("button");
          del.className = "btn btn-ghost btn-sm";
          del.type = "button";
          del.textContent = "删除";
          del.addEventListener("click", async (e) => {
            e.stopPropagation();
            if (!window.confirm("删除《" + it.title + "》？")) return;
            try {
              await api("post/delete", { method: "POST", body: { id: it.id } });
              toast("已删除");
              loadList();
            } catch (err) {
              toast(err.message || "删除失败");
            }
          });

          acts.append(edit, del);
          card.append(acts);
        }

        card.addEventListener("click", () => openPost(it.id));
        box.append(card);
      });
    }

    async function openPost(id) {
      $("#blogListBox").hidden = true;
      $("#blogEditor").hidden = true;
      $("#blogPostBox").hidden = false;

      try {
        const data = await api("post?id=" + id);
        const p = data.post;
        $("#postTitle").textContent = p.title;
        $("#postMeta").textContent =
          (p.author || "站长") + " · " + new Date(p.created_at).toLocaleString("zh-CN");
        const body = $("#postBody");
        body.innerHTML = simpleMarkdown(p.content);
      } catch (err) {
        toast(err.message || "读取失败");
      }
    }

    async function loadList() {
      try {
        const data = await api("posts");
        $("#blogLoading").hidden = true;
        $("#blogListBox").hidden = false;
        renderList(data.items || []);
      } catch (err) {
        $("#blogLoading").textContent = "加载失败：" + (err.message || "");
      }
    }

    $("#btnBackList").addEventListener("click", showList);
    $("#btnCancelPost").addEventListener("click", showList);

    $("#btnNewPost").addEventListener("click", () => {
      $("#blogListBox").hidden = true;
      $("#blogPostBox").hidden = true;
      $("#blogEditor").hidden = false;
      $("#editTitle").value = "";
      $("#editBody").value = "";
      editingId = 0;
      $("#editTitle").focus();
    });

    $("#btnSavePost").addEventListener("click", async () => {
      const title = $("#editTitle").value.trim();
      const content = $("#editBody").value.trim();
      if (!title || !content) return toast("标题和正文都要填");

      const btn = $("#btnSavePost");
      btn.disabled = true;
      btn.textContent = "发布中…";
      try {
        await api("post", { method: "POST", body: { title, content, id: editingId || undefined } });
        toast(editingId ? "已更新" : "已发布");
        editingId = 0;
        showList();
        await loadList();
      } catch (err) {
        toast(err.message || "发布失败");
      } finally {
        btn.disabled = false;
        btn.textContent = "发布";
      }
    });

    (async () => {
      try {
        const data = await api("boot");
        const user = data.user;
        if (user) {
          setUserChip(user.username, user);
          isAdminUser = Boolean(user.admin);
          if (isAdminUser) $("#btnNewPost").hidden = false;
        }
      } catch {
        /* 未登录也能看博客 */
      }
      loadList();
    })();
  }

  /* ---------- 启动 ---------- */

  document.addEventListener("DOMContentLoaded", () => {
    if (localStorage.getItem("pan.dark") === "1") document.body.classList.add("dark");
    initNav();
    if (page === "home") {
      initHome();
      initQuickShare();
    }
    if (page === "public") initPublic();
    if (page === "chat") initChat();
    if (page === "blog") initBlog();
    if (page === "auth") initAuth();
    if (page === "pan") initPan();
    if (page === "admin") initAdmin();
  });
})();
