/* ============================================================
   光影社区 · 核心共享库
   ------------------------------------------------------------
   所有页面都先加载这个文件，再加载各自的页面脚本。

   暴露在 window.FL 上的东西：
     FL.esc / FL.fmtDur / FL.fmtCount / FL.relTime / FL.colorOf
     FL.me()                当前身份 { nickname, color, initial }
     FL.rename(name)        改名
     FL.Store               持久层（现在写 localStorage）
     FL.toast(msg)
     FL.mountNav(active)    渲染顶部导航 + 身份徽章
     FL.contentHTML(item)   内容卡片
     FL.threadHTML(t)       帖子卡片
     FL.kindIcon(kind)      内容形态图标
     FL.getContent(id) / FL.getThread(id)

   ── 关于数据存哪里 ──────────────────────────────────────
   现在 Store 把用户产生的数据（发的内容、发的帖、回复）
   写进浏览器 localStorage。这意味着：只有你这台设备的
   这个浏览器能看到。

   Store 的每个方法都是 async 的，就是为了将来换成真后端
   时，调用方一行都不用改 —— 只要把下面那个 ADAPTER 对象
   换成真实的 HTTP 请求即可。接口在文件末尾有说明。
   ============================================================ */
(function (global) {
  "use strict";

  /* ============================================================
     一、基础工具
     ============================================================ */

  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  const fmtDur = (sec) => {
    if (!sec || !isFinite(sec) || sec <= 0) return "--:--";
    sec = Math.round(sec);
    const m = Math.floor(sec / 60), s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const fmtCount = (n) => {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1) + "亿";
    if (n >= 10000) return (n / 10000).toFixed(1) + "万";
    return String(n);
  };

  const fmtReadMin = (m) => (m ? `约 ${m} 分钟` : "");

  function relTime(iso) {
    const t = new Date(iso).getTime();
    if (!t) return "";
    const diff = Date.now() - t;
    const min = Math.floor(diff / 60000);
    if (min < 1) return "刚刚";
    if (min < 60) return `${min} 分钟前`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} 小时前`;
    const day = Math.floor(hr / 24);
    if (day < 30) return `${day} 天前`;
    const d = new Date(iso);
    return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, "0")}.${String(d.getDate()).padStart(2, "0")}`;
  }

  const AVATAR_COLORS = [
    "#d4492a", "#1c4e46", "#7a4a8f", "#2a5d8f",
    "#a8842a", "#8f3a4a", "#3a7a5f", "#5a5a7a"
  ];

  function colorOf(str) {
    let h = 0;
    str = String(str || "");
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }

  const $ = (s, c = document) => c.querySelector(s);
  const $$ = (s, c = document) => Array.from(c.querySelectorAll(s));

  /* ============================================================
     二、身份
     ------------------------------------------------------------
     只是显示名。真正的账号体系接后端后才有。
     ============================================================ */

  // Account identity comes from Supabase, never from a local nickname.
  const IDENTITY_KEY = "framelight.nickname"; // legacy API compatibility
  let _nick = "访客";
  function me() {
    return { nickname: _nick, color: colorOf(_nick), initial: Array.from(_nick)[0] || "人" };
  }
  function rename() { return false; } // use the authenticated profile editor

  /* ============================================================
     三、Store —— 持久层
     ------------------------------------------------------------
     所有写操作都先写到 localStorage，读的时候做一次合并：
     内置数据 + 用户产生的数据。

     ⚠ 换后端时：把 ADAPTER 里每个方法改成 fetch 请求即可，
       调用方的代码不用动。
     ============================================================ */

  const K_CREATED = "framelight.created";   // 用户发布的内容
  const K_THREADS = "framelight.threads";   // 用户发的话题
  const K_REPLIES = "framelight.replies";   // 用户发的回复
  const K_STARS   = "framelight.stars";     // 收藏

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  }

  const uid = (prefix) =>
    prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Cloud records take priority over older local copies of the same video.
  let cloudVideos = [];
  let cloudImages = [];
  let cloudArticles = [];
  let cloudLoad = null;
  function contentKey(item) {
    if(item.article) return "article:"+item.id;
    if(item.kind === "image") return "image:" + item.id;
    const bv = String(item.src || "").match(/BV[a-zA-Z0-9]{10}/);
    return bv ? "bilibili:" + bv[0] : (item.src ? item.kind + ":" + item.src : "id:" + item.id);
  }
  async function refreshCloud() {
    if (typeof loadCloudVideos !== "function") return;
    if (!cloudLoad) {
      cloudLoad = (async () => {
        try {
          const rows = await loadCloudVideos();
          cloudVideos = rows.map(row => ({ ...row, kind: "video", category: row.category || "其他", tags: Array.isArray(row.tags) ? row.tags : [], at: row.created_at }));
          if(typeof loadCloudImages === "function") { try { cloudImages=await loadCloudImages(); } catch(e) { console.warn("Image library unavailable",e?.message);cloudImages=[]; } }
        if(typeof loadCloudArticles === "function") {try{cloudArticles=await loadCloudArticles();}catch(e){console.warn("Article library unavailable",e?.message);cloudArticles=[];}}
        } finally { cloudLoad = null; }
      })();
    }
    await cloudLoad;
  }

  const ADAPTER = {
    /* --- 内容 --- */
    async listContent() {
      await refreshCloud();
      return allContentSync();
    },
    async getContent(id) {
      await refreshCloud();
      return getContentSync(id);
    },
    async createContent(item) {
      const created = readJSON(K_CREATED, []);
      const row = Object.assign({}, item, {
        id: uid("u"),
        at: new Date().toISOString(),
        views: 0,
        mine: true
      });
      created.unshift(row);
      if (!writeJSON(K_CREATED, created)) {
        throw new Error("浏览器存储已满或被禁用，保存失败。");
      }
      return row;
    },

    /* --- 话题 --- */
    async listThreads() {
      const created = readJSON(K_THREADS, []);
      const replies = readJSON(K_REPLIES, []);
      const merged = THREADS.map((t) => Object.assign({}, t, {
        replies: t.replies.concat(replies.filter((r) => r.threadId === t.id))
      }));
      const mine = created.map((t) => Object.assign({}, t, {
        replies: replies.filter((r) => r.threadId === t.id)
      }));
      return mine.concat(merged);
    },
    async getThread(id) {
      const all = await ADAPTER.listThreads();
      return all.find((t) => t.id === id) || null;
    },
    async createThread(item) {
      const created = readJSON(K_THREADS, []);
      const row = Object.assign({}, item, {
        id: uid("d"),
        at: new Date().toISOString(),
        replies: [],
        mine: true
      });
      created.unshift(row);
      if (!writeJSON(K_THREADS, created)) {
        throw new Error("浏览器存储已满或被禁用，保存失败。");
      }
      return row;
    },
    async createReply(threadId, body) {
      const replies = readJSON(K_REPLIES, []);
      const row = {
        id: uid("r"),
        threadId,
        author: me().nickname,
        at: new Date().toISOString(),
        body,
        mine: true
      };
      replies.push(row);
      if (!writeJSON(K_REPLIES, replies)) {
        throw new Error("浏览器存储已满或被禁用，保存失败。");
      }
      return row;
    },

    /* --- 收藏 --- */
    async listStars() {
      return readJSON(K_STARS, []);
    },
    async toggleStar(id) {
      const stars = readJSON(K_STARS, []);
      const i = stars.indexOf(id);
      if (i >= 0) stars.splice(i, 1);
      else stars.push(id);
      writeJSON(K_STARS, stars);
      return stars.indexOf(id) >= 0;
    },

    /* --- 清空（设置页用） --- */
    clearAll() {
      [K_CREATED, K_THREADS, K_REPLIES, K_STARS].forEach((k) => {
        try { localStorage.removeItem(k); } catch (e) { /* ignore */ }
      });
    },

    /* --- 统计 --- */
    counts() {
      return {
        content: readJSON(K_CREATED, []).length,
        threads: readJSON(K_THREADS, []).length,
        replies: readJSON(K_REPLIES, []).length
      };
    }
  };

  /* ============================================================
     四、Toast
     ============================================================ */

  let toastTimer = null;
  function toast(msg, ms = 3200) {
    let el = $("#toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("is-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-show"), ms);
  }

  /* ============================================================
     五、导航
     ============================================================ */

  const NAV_ITEMS = [
    { key: "home",    href: "index.html",   label: "开始" },
    { key: "browse",  href: "browse.html",  label: "浏览" },
    { key: "discuss", href: "discuss.html", label: "讨论" },
    { key: "create",  href: "create.html",  label: "发布" }
  ];

  function mountNav(active) {
    const host = $("#siteHead");
    if (!host) return;

    const links = NAV_ITEMS.map((n) =>
      `<a href="${n.href}" class="${n.key === active ? "is-active" : ""}">${n.label}</a>`
    ).join("");

    host.innerHTML = `
      <div class="head-inner">
        <a class="brand" href="index.html" aria-label="YORIVUE 首页">
          <span class="brand-mark">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <rect x="2" y="7" width="20" height="18" rx="3" fill="currentColor" opacity=".9"/>
              <rect x="19" y="4" width="5" height="5" rx="1.2" fill="currentColor" opacity=".45"/>
              <rect x="9" y="12" width="5" height="5" rx="1.2" fill="#fff" opacity=".85"/>
              <circle cx="7" cy="9" r="1.3" fill="#fff" opacity=".6"/>
            </svg>
          </span>
          <span class="brand-text">YORIVUE</span>
        </a>

        <nav class="site-nav" aria-label="主导航">${links}</nav>

        <div class="head-user">
          <a href="messages.html" id="nsMessageNav" title="消息" aria-label="消息" style="display:inline-flex;align-items:center;gap:4px;margin-right:8px;color:var(--ink)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M20 11a8 8 0 0 1-8 8H4l2-4a8 8 0 1 1 14-4Z"/></svg><span hidden></span></a>
          <a class="identity-pill" id="identityBtn" href="account.html" title="登录" aria-label="登录" style="visibility:hidden" aria-busy="true">
            <span class="avatar" style="background:var(--accent)">人</span>
            <span class="identity-name">登录</span>
          </a>
        </div>
      </div>`;

    _nick = "访客";
    const btn = $("#identityBtn", host);
    if (!btn) return;
    const reveal = () => {
      if (!btn.isConnected) return;
      btn.style.visibility = "visible";
      btn.removeAttribute("aria-busy");
    };
    const unavailable = () => {
      if (!btn.isConnected) return;
      btn.title = "账号状态暂时无法读取";
      btn.setAttribute("aria-label", btn.title);
      btn.querySelector(".identity-name").textContent = "账号";
    };
    if (typeof db === "undefined") {
      unavailable();
      reveal();
      return;
    }
    (async () => {
      const {data, error} = await db.auth.getSession();
      const user = data?.session?.user;
      if (error) throw error;
      if (!user || user.is_anonymous || !btn.isConnected) return;
      btn.href = "profile.html";
      const messageNav=host.querySelector('#nsMessageNav');
      const updateUnread=async()=>{try{if(!messageNav?.isConnected)return;const r=await db.from('ns_messages').select('id',{count:'exact',head:true}).eq('recipient_id',user.id).is('read_at',null);if(!r.error&&messageNav.isConnected){const n=messageNav.querySelector('span');n.hidden=!r.count;n.textContent=r.count>99?'99+':String(r.count||'');}}catch{}};
      void updateUnread();const messageTimer=setInterval(()=>{if(!messageNav?.isConnected)clearInterval(messageTimer);else if(!document.hidden)void updateUnread();},30000);
      const result = await db.from("profiles").select("nickname").eq("id", user.id).maybeSingle();
      if (!btn.isConnected) return;
      const name = result.data?.nickname || "新成员";
      _nick = name;
      btn.title = name + " · 个人主页";
      btn.setAttribute("aria-label", btn.title);
      btn.querySelector(".avatar").textContent = Array.from(name)[0] || "人";
      btn.querySelector(".avatar").style.background = colorOf(name);
      btn.querySelector(".identity-name").textContent = name;
      const menu = document.createElement("div");
      menu.hidden = true;
      menu.style.cssText = "position:absolute;right:0;top:calc(100% + 8px);min-width:170px;padding:8px;background:var(--surface,#fff);border:1px solid var(--line,#ddd);border-radius:12px;box-shadow:0 8px 24px #0002;z-index:1000";
      const parent = btn.parentElement;
      parent.style.position = "relative";
      for (const [label, href] of [["个人主页","profile.html"],["观看历史","profile.html#historyPanel"],["账号设置","profile.html#edit"]]) {
        const a = document.createElement("a");
        a.href = href; a.textContent = label;
        a.style.cssText = "display:block;padding:9px 12px;border-radius:6px;white-space:nowrap;color:var(--ink,#222)";
        menu.append(a);
      }
      const logout = document.createElement("button");
      logout.type = "button"; logout.textContent = "退出登录";
      logout.style.cssText = "display:block;width:100%;text-align:left;padding:9px 12px;border:0;border-top:1px solid var(--line,#ddd);background:none;color:var(--accent,#d4492a);cursor:pointer;font:inherit";
      logout.addEventListener("click", async () => {
        logout.disabled = true;
        try { const {error} = await db.auth.signOut(); if (error) throw error; window.location.href = "account.html"; }
        catch (e) { logout.disabled = false; toast("退出失败，请重试。"); }
      });
      menu.append(logout); parent.append(menu);
      btn.setAttribute("aria-expanded", "false");
      btn.addEventListener("click", e => { e.preventDefault(); menu.hidden = !menu.hidden; btn.setAttribute("aria-expanded", String(!menu.hidden)); });
      parent.addEventListener("focusout", e => { if (!parent.contains(e.relatedTarget)) { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); } });
      parent.addEventListener("keydown", e => { if (e.key === "Escape") { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); btn.focus(); } });
    })().catch(error => {
      console.error(error);
      unavailable();
    }).finally(reveal);
  }

  /* ============================================================
     六、图标
     ============================================================ */

  const ICONS = {
    play: '<path d="M8 5l11 7-11 7z" fill="currentColor" stroke="none"/>',
    text: '<path d="M5 7h14M5 12h14M5 17h9"/>',
    book: '<path d="M4 5.5A1.5 1.5 0 015.5 4H11v16H5.5A1.5 1.5 0 014 18.5zM20 5.5A1.5 1.5 0 0018.5 4H13v16h5.5A1.5 1.5 0 0020 18.5z"/>',
    reply: '<path d="M20 14a2 2 0 01-2 2H8l-4 3V6a2 2 0 012-2h12a2 2 0 012 2z"/>',
    star: '<path d="M12 4l2.4 5.1 5.6.7-4.1 3.8 1.1 5.5L12 16.4 7 19.1l1.1-5.5L4 9.8l5.6-.7z"/>'
  };

  function kindIcon(kind, cls = "") {
    const ico = (KINDS[kind] && KINDS[kind].ico) || "text";
    return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[ico]}</svg>`;
  }

  /* ============================================================
     七、内容卡片
     ============================================================ */

  function thumbHTML(item, alt) {
    const [a, b] = item.palette || ["rgba(212,73,42,.45)", "rgba(28,78,70,.45)"];

    if (item.thumb) {
        return `<img src="${esc(item.thumb)}" alt="${esc(alt || item.title)}" loading="lazy" referrerpolicy="no-referrer" />`;
    }

    return `<div class="thumb-fallback" style="--fb-a:${a};--fb-b:${b}">
              <span>${esc(item.en || item.title)}</span>
            </div>`;
  }

  const CONTENT_HREF = {
    video: "watch.html",
    image: "image.html",
    essay: "read.html",
    theory: "read.html"
  };

  function isOriginal(item) { return item.kind === "video" ? !!item.original_owner_id : (item.kind === "image" || item.article === true) && item.mode === "original"; }

  function contentHTML(item, opts) {
    opts = opts || {};
    if(item.article) {const href="article.html?id="+encodeURIComponent(item.id);const thumb=item.thumb?`<img src="${esc(item.thumb)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer">`:`<span class="image-link-placeholder">${item.mode==='original'?'原创文章':'文章分享'}</span>`;return `<article class="work-card" data-kind="essay" data-id="${esc(item.id)}" data-href="${esc(href)}" tabindex="0" role="link" aria-label="${esc(item.title)}"><div class="card-thumb">${thumb}<span class="card-kind kind-video">${kindIcon("essay")}文章</span></div><div class="card-body"><h3 class="card-title">${esc(item.title)}</h3><p class="card-meta">${esc(item.author)} · ${esc(item.source)}</p><p class="card-desc">${esc(item.desc)}</p></div></article>`;}
    if(item.kind==="image") {
      const href="image.html?id="+encodeURIComponent(item.id);
      const thumb=item.thumb ? `<img src="${esc(item.thumb)}" alt="${esc(item.title)}" loading="lazy" referrerpolicy="no-referrer">` : `<span class="image-link-placeholder">图片作品 · 查看来源</span>`;
      return `<article class="work-card image-card" data-kind="image" data-id="${esc(item.id)}" data-href="${esc(href)}" tabindex="0" role="link" aria-label="${esc(item.title)}"><div class="card-thumb image-thumb">${thumb}<span class="card-kind image-preview-label">图片预览</span></div></article>`;
    }
    const [a, b] = item.palette || ["rgba(212,73,42,.45)", "rgba(28,78,70,.45)"];
    const k = KINDS[item.kind] || KINDS.essay;
    const href = `${CONTENT_HREF[item.kind] || "read.html"}?id=${encodeURIComponent(item.id)}`;

    const hitTags = opts.hitTags || [];
    const tagHTML = hitTags.length
      ? `<div class="card-hits">${hitTags.slice(0, 3)
          .map((t) => `<span class="hit">${esc(t)}</span>`).join("")}</div>`
      : "";

    let corner = "";
    if (item.kind === "video") {
      corner = `<span class="card-duration" data-dur="${esc(item.id)}">${fmtDur(item.duration)}</span>`;
    } else {
      corner = `<span class="card-duration">${esc(fmtReadMin(item.readMin))}</span>`;
    }

    const badge = `<span class="card-kind kind-${esc(item.kind)}">${kindIcon(item.kind)}${isOriginal(item) ? "原创视频" : k.label}</span>`;

    return `
      <article class="work-card" data-id="${esc(item.id)}" data-kind="${esc(item.kind)}"
               data-href="${esc(href)}" tabindex="0" role="link"
               aria-label="${esc(k.label)}：${esc(item.title)}">
        <div class="card-thumb" style="--pa-a:${a};--pa-b:${b}">
          ${thumbHTML(item)}
          <span class="card-tag">${esc(item.category)}</span>
          ${badge}
          <div class="card-play"><i>${kindIcon(item.kind)}</i></div>
          ${corner}
        </div>
        <div class="card-body">
          <h3 class="card-title">${esc(item.title)}</h3>
          <p class="card-meta">
            <span>${esc(item.author || "佚名")}${item.source ? " · " + esc(item.source) : ""}</span>
            <i class="sep"></i>
            <span>${item.kind === "video" ? (Number(item.views)>0 ? fmtCount(item.views) + " 次原平台播放" : "播放量暂无") : fmtCount(item.views) + " 次" + esc(k.meta)}</span>
          </p>
          <p class="card-desc">${esc(item.desc)}</p>
          ${tagHTML}
        </div>
      </article>`;
  }

  /* ============================================================
     八、帖子卡片
     ============================================================ */

  function threadHTML(t, opts) {
    opts = opts || {};
    const m = { color: colorOf(t.author), initial: String(t.author || "?").slice(0, 1) };
    const replyCount = (t.replies || []).length;
    const refItem = t.ref ? getContentSync(t.ref) : null;

    const refHTML = refItem ? `
      <a class="thread-ref" href="${refItem.article?"article.html":CONTENT_HREF[refItem.kind]}?id=${encodeURIComponent(refItem.id)}">
        ${kindIcon(refItem.kind)}
        <span>${esc(refItem.title)}</span>
      </a>` : "";

    return `
      <article class="thread-card" data-id="${esc(t.id)}">
        <a class="thread-link" href="thread.html?id=${encodeURIComponent(t.id)}">
          <div class="thread-head">
            <span class="avatar avatar-s" style="background:${m.color}">${esc(m.initial)}</span>
            <span class="thread-author">${esc(t.author)}</span>
            <i class="sep"></i>
            <span class="thread-time">${esc(relTime(t.at))}</span>
          </div>
          <h3 class="thread-title">${esc(t.title)}</h3>
          <p class="thread-excerpt">${esc(opts.excerpt || String(t.body || "").slice(0, 90))}</p>
          ${refHTML}
        </a>
        <div class="thread-foot">
          <span class="thread-topic">${esc(topicLabel(t.topic))}</span>
          <span class="thread-count">
            ${replyCount ? `<b>${replyCount}</b> 条回复` : "还没有人回复"}
          </span>
        </div>
      </article>`;
  }

  function topicLabel(key) {
    const t = TOPICS.find((x) => x.key === key);
    return t ? t.label : key;
  }

  /* ============================================================
     九、同步读取（渲染时用，避免到处 await）
     ============================================================ */

  const allContentSync = () => {
    const seen = new Set();
    return cloudVideos.concat(cloudImages,cloudArticles, readJSON(K_CREATED, []), CONTENT).filter(item => {
      const key = contentKey(item);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  function getContentSync(id) {
    return allContentSync().find((c) => c.id === id) || readJSON(K_CREATED, []).concat(CONTENT).find(c => c.id === id) || null;
  }
  function getThreadSync(id) {
    const created = readJSON(K_THREADS, []);
    const replies = readJSON(K_REPLIES, []);
    const base = created.find((t) => t.id === id) || THREADS.find((t) => t.id === id);
    if (!base) return null;
    return Object.assign({}, base, {
      replies: (base.replies || []).concat(replies.filter((r) => r.threadId === id))
    });
  }

  /* ============================================================
     十、卡片点击跳转
     ============================================================ */

  function bindCards(root) {
    if (!root) return;
    root.addEventListener("click", (e) => {
      const card = e.target.closest(".work-card");
      if (!card) return;
      const href = card.dataset.href;
      if (href) window.location.href = href;
    });
    root.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const card = e.target.closest(".work-card");
      if (!card) return;
      e.preventDefault();
      if (card.dataset.href) window.location.href = card.dataset.href;
    });
  }

  /* ============================================================
     十一、小工具
     ============================================================ */

  function qs(key) {
    try {
      return new URLSearchParams(window.location.search).get(key) || "";
    } catch (e) {
      return "";
    }
  }

  function paragraphs(text) {
    return String(text || "")
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${esc(p)}</p>`)
      .join("");
  }

  /* ============================================================
     十二、导出
     ============================================================ */

  global.FL = {
    $, $$, esc, fmtDur, fmtCount, fmtReadMin, relTime, colorOf,
    me, rename,
    Store: ADAPTER,
    toast,
    mountNav, bindCards, qs, paragraphs,
    kindIcon, topicLabel,
    contentHTML, threadHTML, isOriginal,
    getContent: getContentSync,
    getThread: getThreadSync,
    allContent: allContentSync,
    IDENTITY_KEY
  };

})(window);


// Cloudflare Web Analytics
(() => {
    if (location.hostname !== 'yorivue.com') return;

    if (document.querySelector('script[data-cf-beacon]')) return;

    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    script.setAttribute('data-cf-beacon', JSON.stringify({
        token: 'd21b1272f488484a928de9de29b6adf6'
    }));
    document.head.appendChild(script);
})();
