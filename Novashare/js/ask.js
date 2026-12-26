/* ============================================================
   光影社区 · 首页
   ------------------------------------------------------------
   一句话 → 拆成条件 → 在视频 / 文章 / 理论里混合打分 → 展示
   ============================================================ */
(function () {
  "use strict";

  const { $, $$, esc, toast, qs } = FL;

  /* ============================================================
     一、把一句话拆成「条件」
     ------------------------------------------------------------
       时长   十分钟以内 / 半小时以上 / 三十秒
       形态   视频 / 文章 / 理论 / 长文
       分类   纪录片 / 剧情片 / 评论 / 手记 …
       情绪   安静 / 孤独 / 温暖 …
       主题   海边 / 长镜头 / 声音 / 器材 …
     ============================================================ */

  const NUM = {
    一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6,
    七: 7, 八: 8, 九: 9, 十: 10, 十五: 15, 二十: 20,
    三十: 30, 四十: 40, 四十五: 45, 六十: 60
  };

  function parseDuration(text) {
    const patterns = [
      { re: /(半小时|半个小时)/, sec: 1800 },
      { re: /([0-9]+)\s*(分钟|分)/, sec: (m) => parseInt(m[1], 10) * 60 },
      { re: /([一二两三四五六七八九十]+)\s*分钟/, sec: (m) => (NUM[m[1]] || 0) * 60 },
      { re: /([0-9]+)\s*秒/, sec: (m) => parseInt(m[1], 10) }
    ];

    for (const p of patterns) {
      const hit = text.match(p.re);
      if (!hit) continue;
      const seconds = typeof p.sec === "function" ? p.sec(hit) : p.sec;
      if (!seconds) continue;

      const lower = /以内|以下|不到|短|几分钟/.test(text);
      const upper = /以上|不止|长|超过|多分钟/.test(text);
      if (lower) return { max: seconds };
      if (upper) return { min: seconds };
      return { min: seconds * 0.5, max: seconds * 1.6 };
    }
    return null;
  }

  /* 形态提示词 → kind */
  const KIND_HINTS = {
    image: ["图片", "插画", "摄影", "绘画", "美术"],
    video: ["视频", "片子", "影片", "短片", "看片", "播放", "影像"],
    essay: ["文章", "短文", "帖子", "博客", "读"],
    theory: ["理论", "长文", "深度", "论文", "译介", "研究"]
  };

  function parseKinds(text) {
    const hits = new Set();
    Object.keys(KIND_HINTS).forEach((k) => {
      if (KIND_HINTS[k].some((w) => text.includes(w))) hits.add(k);
    });
    return hits.size ? hits : null;
  }

  const SYNONYMS = {
    海: ["海边", "海", "渔民", "潮", "浪"],
    夜: ["夜晚", "夜", "深夜", "凌晨"],
    城市: ["城市", "街道", "公交", "公寓", "地铁"],
    安静: ["安静", "静", "无人声", "慢", "极简"],
    治愈: ["温暖", "治愈", "温柔", "日常", "家庭"],
    纪录片: ["纪录片", "真实", "纪实"],
    剧情: ["剧情", "故事", "短片"],
    实验: ["实验", "抽象"],
    广告: ["广告", "商业", "品牌"],
    幕后: ["幕后", "花絮", "拍摄"],
    理论: ["理论", "长镜头", "场面调度", "画外音", "作者论"],
    声音: ["声音", "画外音", "录音", "环境音"],
    评论: ["评论", "观察", "观点"],
    短: ["十分钟以内", "三十秒", "五分钟"],
    长: ["十分钟以上", "长镜头", "长片"]
  };

  function tokenize(raw, pool) {
    const text = String(raw || "").toLowerCase().trim();
    if (!text) return [];

    const tokens = new Set();

    text.split(/[\s,，、。;；!！?？+＋/|]+/).filter(Boolean).forEach((p) => {
      if (p.length >= 2) tokens.add(p);
    });

    const known = new Set();
    pool.forEach((w) => {
      (w.tags || []).forEach((t) => known.add(t.toLowerCase()));
      if (w.category) known.add(w.category.toLowerCase());
    });
    known.forEach((k) => {
      if (k.length >= 2 && text.includes(k)) tokens.add(k);
    });

    Object.keys(SYNONYMS).forEach((key) => {
      if (!text.includes(key.toLowerCase())) return;
      SYNONYMS[key].forEach((s) => {
        if (text.includes(s.toLowerCase())) tokens.add(s.toLowerCase());
      });
    });

    return Array.from(tokens).filter((t) => t.length >= 2);
  }

  /* ============================================================
     二、打分
     ============================================================ */

  function scoreItem(item, tokens, durCond, kinds) {
    if (kinds && !kinds.has(item.kind)) return { score: -999, matched: [] };

    let score = kinds && kinds.has(item.kind) && tokens.every(t=>Object.values(KIND_HINTS).flat().includes(t)) ? 1 : 0;
    const matched = [];

    if (!tokens.length && !durCond) return { score: 0, matched };

    const hay = [
      item.title, item.en, item.category, item.desc, item.author,
      String(item.year), (item.tags || []).join(" ")
    ].join(" ").toLowerCase();

    tokens.forEach((t) => {
      const tags = item.tags || [];

      if (tags.some((tag) => tag.toLowerCase() === t)) {
        score += 10; matched.push(t); return;
      }
      if (tags.some((tag) => {
        const tl = tag.toLowerCase();
        return tl.includes(t) || t.includes(tl);
      })) {
        score += 6; matched.push(t); return;
      }
      if (String(item.category || "其他").toLowerCase().includes(t) || t.includes(String(item.category || "其他").toLowerCase())) {
        score += 7; matched.push(t); return;
      }
      if (hay.includes(t)) {
        score += 3; matched.push(t);
      }
    });

    if (durCond) {
      /* 视频用真实时长；文章按每分钟 400 字折算成「阅读时长」近似比较 */
      const d = item.kind === "video"
        ? item.duration
        : (item.readMin ? item.readMin * 60 : 0);

      if (d > 0) {
        const okMin = !durCond.min || d >= durCond.min;
        const okMax = !durCond.max || d <= durCond.max;
        if (okMin && okMax) {
          score += 8;
          matched.push(item.kind === "video" ? "时长" : "阅读时长");
        } else {
          score -= 4;
        }
      }
    }

    if (matched.length >= 2) score += matched.length * 1.5;

    return { score, matched };
  }

  function search(query, pool) {
    const q = String(query || "").trim();
    if (!q) return { list: [], tokens: [], durCond: null, kinds: null };

    const tokens = tokenize(q, pool);
    const durCond = parseDuration(q);
    const kinds = parseKinds(q);

    const list = pool
      .map((w) => {
        const r = scoreItem(w, tokens, durCond, kinds);
        return { work: w, score: r.score, matched: r.matched };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || (b.work.views || 0) - (a.work.views || 0));

    return { list, tokens, durCond, kinds };
  }

  /* ============================================================
     三、渲染
     ============================================================ */

  function renderChips() {
    const box = $("#askChips");
    if (!box || typeof SUGGESTED_CHIPS === "undefined") return;

    SUGGESTED_CHIPS.forEach((label) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = label;
      b.addEventListener("click", () => {
        $("#askInput").value = label;
        runSearch(label, { scroll: true });
      });
      box.appendChild(b);
    });
  }

  function renderFeed(pool) {
    const rail = $("#feedRail");
    if (!rail) return;

    const sorted = pool.slice().sort((a, b) => (b.year || 0) - (a.year || 0)).slice(0, 8);
    rail.innerHTML = sorted.map((w) => FL.contentHTML(w)).join("");
  }

  function renderTalk() {
    const grid = $("#talkGrid");
    if (!grid) return;

    FL.Store.listThreads().then((threads) => {
      const sorted = threads.slice().sort((a, b) => {
        const an = (a.replies || []).length;
        const bn = (b.replies || []).length;
        if (bn !== an) return bn - an;
        return new Date(b.at) - new Date(a.at);
      }).slice(0, 4);

      grid.innerHTML = sorted.map((t) => FL.threadHTML(t)).join("");
    });
  }

  function summarize(list, tokens, durCond) {
    const total = list.length;
    if (!total) return "";

    const byKind = { video: 0, essay: 0, theory: 0, image: 0 };
    list.forEach((x) => { byKind[x.work.kind] = (byKind[x.work.kind] || 0) + 1; });

    const bits = [];
    if (byKind.image) bits.push(`${byKind.image} 张图片`);
    if (byKind.video) bits.push(`${byKind.video} 个视频`);
    if (byKind.essay) bits.push(`${byKind.essay} 篇文章`);
    if (byKind.theory) bits.push(`${byKind.theory} 篇理论`);

    const parts = [`找到 <b>${total}</b> 条：${bits.join("、")}`];

    if (durCond) {
      const fmt = (s) => (s >= 60 ? `${Math.round(s / 60)} 分钟` : `${Math.round(s)} 秒`);
      if (durCond.max && !durCond.min) parts.push(`时长 ${fmt(durCond.max)} 以内`);
      else if (durCond.min && !durCond.max) parts.push(`时长 ${fmt(durCond.min)} 以上`);
    }

    if (tokens.length) {
      parts.push(`对的词：${tokens.slice(0, 4).map((t) => `<b>${esc(t)}</b>`).join("、")}`);
    }

    return parts.join("　·　");
  }

  let searchSequence = 0;
  async function runSearch(query, opts) {
    opts = opts || {};

    const resultSec = $("#askResult");
    const grid = $("#resultGrid");
    const emptyEl = $("#resultEmpty");
    const sequence = ++searchSequence;
    let pool;
    try {
      pool = await FL.Store.listContent();
    } catch (error) {
      if (sequence !== searchSequence) return;
      console.error(error);
      toast("云端视频读取失败，暂时显示本地内容。");
      pool = FL.allContent();
    }
    if (sequence !== searchSequence) return;

    const q = String(query || "").trim();

    let list, tokens = [], durCond = null;
    if (!q) {
      list = pool.slice()
        .sort((a, b) => (b.views || 0) - (a.views || 0))
        .map((w) => ({ work: w, score: 0, matched: [] }));
    } else {
      ({ list, tokens, durCond } = search(q, pool));
    }

    grid.innerHTML = list
      .map((x) => FL.contentHTML(x.work, { hitTags: (x.matched || []).slice(0, 3) }))
      .join("");

    $("#resultQuery").textContent = q || "看看大家都在看什么";
    $("#resultSummary").innerHTML =
      summarize(list, tokens, durCond) || "这里是社区里的全部内容。";
    emptyEl.hidden = list.length > 0;
    grid.hidden = list.length === 0;

    resultSec.hidden = false;
    resultSec.classList.remove("is-revealing");
    void resultSec.offsetWidth;
    resultSec.classList.add("is-revealing");

    if (opts.scroll) {
      resultSec.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    try {
      const url = new URL(window.location.href);
      if (q) url.searchParams.set("q", q);
      else url.searchParams.delete("q");
      history.replaceState(null, "", url);
    } catch (e) { /* ignore */ }
  }

  /* ============================================================
     四、事件
     ============================================================ */

  $("#askForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("#askInput").value.trim();
    if (!q) {
      $("#askInput").focus();
      toast("先写一句想找什么，比如「安静的、关于海边的」");
      return;
    }
    runSearch(q, { scroll: true });
  });

  $$(".intent").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.intent;
      if (kind === "watch") {
        window.location.href = "browse.html";
        return;
      }
      if (kind === "publish") { window.location.href = "create.html"; return; }
      if (kind === "discuss") { window.location.href = "discuss.html"; }
    });
  });

  /* ============================================================
     五、初始化
     ============================================================ */

  $("#year").textContent = new Date().getFullYear();

  FL.mountNav("home");
  FL.bindCards($("#resultGrid"));
  FL.bindCards($("#feedRail"));

  renderChips();
  renderTalk();
  FL.Store.listContent().then(renderFeed).catch(error => {
    console.error(error);
    toast("云端视频读取失败，暂时显示本地内容。");
    renderFeed(FL.allContent());
  });

  const initialQ = qs("q");
  if (initialQ) {
    $("#askInput").value = initialQ;
    runSearch(initialQ, { scroll: false });
  }

  if (window.matchMedia("(min-width: 900px)").matches && !initialQ) {
    setTimeout(() => {
      const el = $("#askInput");
      if (el) el.focus({ preventScroll: true });
    }, 600);
  }

  /* 用户在别的页面改了身份，回来时刷新导航 */
  document.addEventListener("fl:identity", () => FL.mountNav("home"));
})();
