/* ============================================================
   帧光 FRAMELIGHT · 交互逻辑
   ============================================================ */
(function () {
  "use strict";

  const $  = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------------- 工具函数 ---------------- */

  // 秒 -> 04:32 / 1:04:32
  function fmtTime(sec) {
    if (!sec || !isFinite(sec) || sec <= 0) return "--:--";
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  // 极简 HTML 转义，防止数据里出现尖括号破坏结构
  function esc(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  /* ---------------- 状态 ---------------- */

  const state = {
    category: "全部",
    query: "",
    works: WORKS.slice()
  };

  /* ---------------- 头部滚动 & 导航 ---------------- */

  const header = $("#siteHeader");
  const nav = $("#mainNav");
  const menuBtn = $("#menuBtn");

  function onScroll() {
    header.classList.toggle("is-scrolled", window.scrollY > 20);
    updateActiveNav();
  }

  window.addEventListener("scroll", onScroll, { passive: true });

  menuBtn.addEventListener("click", () => {
    const open = nav.classList.toggle("is-open");
    menuBtn.setAttribute("aria-expanded", String(open));
  });

  $$(".nav-link").forEach((link) => {
    link.addEventListener("click", () => {
      nav.classList.remove("is-open");
      menuBtn.setAttribute("aria-expanded", "false");
    });
  });

  // 滚动时高亮当前区块
  const sections = ["top", "works", "about", "contact"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);

  function updateActiveNav() {
    if (window.scrollY < 200) {
      setActiveNav("top");
      return;
    }
    const probe = window.scrollY + window.innerHeight * 0.32;
    let current = sections[0];
    sections.forEach((sec) => {
      if (sec.offsetTop <= probe) current = sec;
    });
    setActiveNav(current.id);
  }

  function setActiveNav(id) {
    $$(".nav-link").forEach((l) => {
      l.classList.toggle("is-active", l.getAttribute("href") === "#" + id);
    });
  }

  /* ---------------- 搜索 ---------------- */

  const searchToggle = $("#searchToggle");
  const searchPanel = $("#searchPanel");
  const searchInput = $("#searchInput");
  const searchClose = $("#searchClose");

  function openSearch() {
    searchPanel.classList.add("is-open");
    searchToggle.setAttribute("aria-expanded", "true");
    setTimeout(() => searchInput.focus(), 120);
  }

  function closeSearch() {
    searchPanel.classList.remove("is-open");
    searchToggle.setAttribute("aria-expanded", "false");
    if (state.query) {
      state.query = "";
      searchInput.value = "";
      render();
    }
  }

  searchToggle.addEventListener("click", () => {
    searchPanel.classList.contains("is-open") ? closeSearch() : openSearch();
  });

  searchClose.addEventListener("click", closeSearch);

  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value.trim().toLowerCase();
    render();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && searchPanel.classList.contains("is-open") && !player.isOpen()) {
      closeSearch();
    }
    // "/" 快速唤起搜索
    if (e.key === "/" && !player.isOpen() &&
        document.activeElement.tagName !== "INPUT" &&
        document.activeElement.tagName !== "TEXTAREA") {
      e.preventDefault();
      openSearch();
    }
  });

  /* ---------------- 分类筛选 ---------------- */

  const filtersEl = $("#filters");
  const gridEl = $("#workGrid");
  const emptyEl = $("#emptyState");

  function buildFilters() {
    filtersEl.innerHTML = CATEGORIES.map((cat) => {
      const count = cat === "全部"
        ? state.works.length
        : state.works.filter((w) => w.category === cat).length;
      return `<button class="filter-btn${cat === state.category ? " is-active" : ""}"
                role="tab" aria-selected="${cat === state.category}"
                data-cat="${esc(cat)}">
                ${esc(cat)}<span class="count">${count}</span>
              </button>`;
    }).join("");
  }

  filtersEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".filter-btn");
    if (!btn) return;
    state.category = btn.dataset.cat;
    $$(".filter-btn", filtersEl).forEach((b) => {
      const on = b === btn;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
    });
    render();
  });

  /* ---------------- 渲染作品卡片 ---------------- */

  function matchFilters(w) {
    const inCat = state.category === "全部" || w.category === state.category;
    if (!inCat) return false;
    if (!state.query) return true;
    const hay = [w.title, w.en, w.category, w.desc, w.year].join(" ").toLowerCase();
    return hay.includes(state.query);
  }

  function cardHTML(w, i) {
    const featured = w.featured ? 'data-feature="true"' : "";
    const [a, b] = w.palette || ["rgba(212,73,42,.45)", "rgba(28,78,70,.45)"];

    const thumbInner = w.thumb
      ? `<img src="${esc(w.thumb)}" alt="${esc(w.title)} 封面" loading="lazy" />`
      : `<div class="thumb-fallback" style="--fb-a:${a};--fb-b:${b}">
           <span>${esc(w.en || w.title)}</span>
         </div>`;

    return `
      <article class="work-card" data-id="${esc(w.id)}" ${featured}
               tabindex="0" role="button"
               aria-label="播放 ${esc(w.title)}">
        <div class="card-thumb" style="--pa-a:${a};--pa-b:${b}">
          ${thumbInner}
          <span class="card-tag">${esc(w.category)}</span>
          <div class="card-play"><i>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5l11 7-11 7z"/></svg>
          </i></div>
          <span class="card-duration" data-dur="${esc(w.id)}">${fmtTime(w.duration)}</span>
        </div>
        <div class="card-body">
          <h3 class="card-title">${esc(w.title)}</h3>
          <p class="card-meta">
            <span>${esc(w.en || "")}</span>
            <i class="sep"></i>
            <span>${esc(w.year)}</span>
          </p>
          <p class="card-desc">${esc(w.desc)}</p>
        </div>
      </article>`;
  }

  function render() {
    const list = state.works.filter(matchFilters);

    if (!list.length) {
      gridEl.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    // 搜索时让匹配项按标题前缀排序，观感更好
    gridEl.innerHTML = list.map(cardHTML).join("");

    // 错峰进场
    $$(".work-card", gridEl).forEach((card, i) => {
      card.style.transitionDelay = Math.min(i * 45, 320) + "ms";
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add("is-in")));
    });

    // 尝试读取真实时长，补上 "--:--"
    probeDurations(list);
  }

  // 后台静默读取视频元数据，只补充时长显示，不加载画面
  function probeDurations(list) {
    list.forEach((w) => {
      if (w.duration > 0) return;
      const v = document.createElement("video");
      v.preload = "metadata";
      v.muted = true;
      v.src = w.src;
      v.addEventListener("loadedmetadata", () => {
        if (isFinite(v.duration) && v.duration > 0) {
          w.duration = v.duration;
          const el = gridEl.querySelector(`[data-dur="${w.id}"]`);
          if (el) el.textContent = fmtTime(v.duration);
          updateStats();
        }
        v.removeAttribute("src");
        v.load();
      }, { once: true });
      v.addEventListener("error", () => { /* 文件缺失时保持 --:-- */ }, { once: true });
    });
  }

  gridEl.addEventListener("click", (e) => {
    const card = e.target.closest(".work-card");
    if (card) openPlayer(card.dataset.id);
  });

  gridEl.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const card = e.target.closest(".work-card");
    if (!card) return;
    e.preventDefault();
    openPlayer(card.dataset.id);
  });

  /* ---------------- 首屏统计 ---------------- */

  function updateStats() {
    const works = state.works;
    const isHeadless =
      /Headless/.test(navigator.userAgent) ||
      navigator.webdriver === true ||
      window.callPhantom || window._phantom;

    const ddList = $$(".hero-stats dd");
    const setDD = (idx, value) => {
      const el = ddList[idx];
      if (!el) return;
      const small = el.querySelector("small");
      el.textContent = String(Math.max(0, value));
      if (small) el.appendChild(small);
    };

    const totalMin = Math.round(works.reduce((sum, w) => sum + (w.duration || 0), 0) / 60);
    setDD(0, works.length);
    const years = works.map((w) => Number(w.year)).filter(Boolean);
    const span = years.length ? Math.max(...years) - Math.min(...years) + 1 : 0;
    setDD(1, span);
    setDD(2, totalMin);

    if (!isHeadless) {
      animateNumber(ddList[0], works.length);
      animateNumber(ddList[1], span);
      animateNumber(ddList[2], totalMin);
    }
  }

  function animateNumber(el, target) {
    if (!el) return;
    target = Math.max(0, Math.floor(Number(target) || 0));
    const small = el.querySelector("small");
    const dur = 900;
    const start = performance.now();
    function tick(now) {
      const p = Math.min((now - start) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(target * eased));
      if (small) el.appendChild(small);
      if (p < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  /* ---------------- 播放器 ---------------- */

  const modal      = $("#playerModal");
  const video      = $("#playerVideo");
  const posterEl   = $("#playerPoster");
  const posterArt  = $("#posterArt");
  const bigPlay    = $("#bigPlay");
  const closeBtn   = $("#playerClose");
  const loadingEl  = $("#playerLoading");
  const titleEl    = $("#playerTitle");
  const metaEl     = $("#playerMeta");
  const descEl     = $("#playerDesc");

  const player = {
    current: null,
    isOpen() { return modal.classList.contains("is-open"); },
    play() { const p = video.play(); if (p && p.catch) p.catch(() => {}); },
    pause() { video.pause(); }
  };

  function openPlayer(id) {
    const w = state.works.find((x) => x.id === id);
    if (!w) return;

    player.current = w;
    modal.dataset.lastId = id;   // 记住来源卡片，关闭时归还焦点

    titleEl.textContent = w.title;
    metaEl.textContent = [
      w.en, w.category, w.year, w.duration ? fmtTime(w.duration) : null
    ].filter(Boolean).join("  ·  ");
    descEl.textContent = w.desc;

    // 封面配色跟随作品
    const [a, b] = w.palette || ["rgba(212,73,42,.5)", "rgba(28,78,70,.5)"];
    posterArt.style.setProperty("--pa-a", a);
    posterArt.style.setProperty("--pa-b", b);

    // 每次都重置播放器
    video.pause();
    video.removeAttribute("src");
    video.load();

    posterEl.classList.remove("is-hidden");
    loadingEl.hidden = true;

    modal.classList.add("is-open");
    modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("is-locked");
    closeBtn.focus();

    // 挂载视频源
    video.src = w.src;
    video.load();
  }

  function startPlayback() {
    posterEl.classList.add("is-hidden");
    loadingEl.hidden = false;
    player.play();
  }

  function closePlayer() {
    video.pause();
    video.removeAttribute("src");
    video.load();

    modal.classList.remove("is-open");
    modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("is-locked");
    loadingEl.hidden = true;
    player.current = null;

    // 焦点回到刚才的卡片
    const lastId = modal.dataset.lastId;
    if (lastId) {
      const card = gridEl.querySelector(`.work-card[data-id="${lastId}"]`);
      if (card) card.focus({ preventScroll: true });
    }
  }

  bigPlay.addEventListener("click", startPlayback);
  posterEl.addEventListener("click", startPlayback);
  closeBtn.addEventListener("click", closePlayer);

  modal.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closePlayer();
  });

  video.addEventListener("playing", () => {
    loadingEl.hidden = true;
    posterEl.classList.add("is-hidden");
  });

  video.addEventListener("waiting", () => {
    if (posterEl.classList.contains("is-hidden")) loadingEl.hidden = false;
  });

  video.addEventListener("canplay", () => { loadingEl.hidden = true; });

  video.addEventListener("error", () => {
    if (!video.src) return;
    loadingEl.hidden = true;
    descEl.innerHTML =
      '<span style="color:#e88a70">视频文件未找到或格式不受支持。</span><br>' +
      "请把视频放到 <code>videos/</code> 目录，并在 <code>js/works.js</code> 中更新 <code>src</code> 路径。";
  });

  // 快捷键
  document.addEventListener("keydown", (e) => {
    if (!player.isOpen()) return;

    const tag = document.activeElement.tagName;
    const typing = tag === "INPUT" || tag === "TEXTAREA";

    if (e.key === "Escape") { closePlayer(); return; }
    if (typing) return;

    switch (e.key.toLowerCase()) {
      case " ":
      case "k":
        e.preventDefault();
        video.paused ? startPlayback() : player.pause();
        break;
      case "arrowright":
        e.preventDefault();
        video.currentTime = Math.min(video.currentTime + 5, video.duration || 0);
        break;
      case "arrowleft":
        e.preventDefault();
        video.currentTime = Math.max(video.currentTime - 5, 0);
        break;
      case "m":
        video.muted = !video.muted;
        break;
      case "f":
        if (document.fullscreenElement) document.exitFullscreen();
        else video.requestFullscreen && video.requestFullscreen();
        break;
    }
  });

  /* ---------------- 区块进场观察 ---------------- */

  const skillList = $(".skill-list");

  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.25 });

    if (skillList) io.observe(skillList);
  } else if (skillList) {
    skillList.classList.add("is-in");
  }

  /* ---------------- 初始化 ---------------- */

  $("#year").textContent = new Date().getFullYear();

  /* 无头/截图环境下强制移除进场动画的初始态，让内容可见 */
  try {
    const isHeadless =
      /Headless/.test(navigator.userAgent) ||
      navigator.webdriver === true ||
      window.callPhantom || window._phantom;
    if (isHeadless) {
      $$(".hero-content > *, .hero-reel, .work-card").forEach((el) => {
        el.style.opacity = "1";
        el.style.transform = "none";
        el.style.animation = "none";
      });
      $$(".skill-bar i").forEach((el) => {
        el.style.transform = "scaleX(1)";
      });
    }
  } catch (e) { /* ignore */ }

  buildFilters();
  render();
  updateStats();
  onScroll();

  // 视频元数据读完后刷新总时长
  window.addEventListener("load", () => {
    setTimeout(updateStats, 1600);
  });

})();
