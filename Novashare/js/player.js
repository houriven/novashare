/* ============================================================
   光影社区 · 通用播放器
   用法：FramePlayer.open(workId, WORKS)
   ============================================================ */
(function () {
  "use strict";

  let els = null;
  let current = null;

  function cache() {
    if (els) return els;
    els = {
      modal:     document.getElementById("playerModal"),
      video:     document.getElementById("playerVideo"),
      poster:    document.getElementById("playerPoster"),
      posterArt: document.getElementById("posterArt"),
      bigPlay:   document.getElementById("bigPlay"),
      close:     document.getElementById("playerClose"),
      loading:   document.getElementById("playerLoading"),
      title:     document.getElementById("playerTitle"),
      meta:      document.getElementById("playerMeta"),
      desc:      document.getElementById("playerDesc")
    };
    if (els.modal) bind();
    return els;
  }

  function fmt(sec) {
    if (!sec || !isFinite(sec) || sec <= 0) return "--:--";
    sec = Math.round(sec);
    const m = Math.floor(sec / 60), s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function bind() {
    const { modal, video, poster, bigPlay, close, loading } = els;

    bigPlay.addEventListener("click", (e) => {
      e.stopPropagation();
      start();
    });

    poster.addEventListener("click", start);
    close.addEventListener("click", closeModal);

    modal.addEventListener("click", (e) => {
      if (e.target.closest("[data-close]")) closeModal();
    });

    video.addEventListener("playing", () => {
      loading.hidden = true;
      poster.classList.add("is-hidden");
    });
    video.addEventListener("canplay", () => { loading.hidden = true; });
    video.addEventListener("waiting", () => {
      if (poster.classList.contains("is-hidden")) loading.hidden = false;
    });

    video.addEventListener("error", () => {
      if (!video.getAttribute("src")) return;
      loading.hidden = true;
      els.desc.innerHTML =
        '<span style="color:#e88a70">这部片子还没有片源。</span><br>' +
        "作者上传了信息，但文件还没放到位置上。";
    });

    document.addEventListener("keydown", (e) => {
      if (!modal.classList.contains("is-open")) return;

      if (e.key === "Escape") { closeModal(); return; }

      const tag = document.activeElement.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      switch (e.key.toLowerCase()) {
        case " ":
        case "k":
          e.preventDefault();
          video.paused ? start() : video.pause();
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
          else if (video.requestFullscreen) video.requestFullscreen();
          break;
      }
    });
  }

  function start() {
    cache();
    els.poster.classList.add("is-hidden");
    els.loading.hidden = false;
    const p = els.video.play();
    if (p && p.catch) p.catch(() => { els.loading.hidden = true; });
  }

  function open(id, works) {
    cache();
    if (!els.modal) return;

    const w = (works || []).find((x) => x.id === id);
    if (!w) return;

    current = w;

    els.title.textContent = w.title;
    els.meta.textContent = [
      w.en, w.category, w.author ? "作者 " + w.author : null, w.year
    ].filter(Boolean).join("  ·  ");
    els.desc.textContent = w.desc;

    const [a, b] = w.palette || ["rgba(212,73,42,.5)", "rgba(28,78,70,.5)"];
    els.posterArt.style.setProperty("--pa-a", a);
    els.posterArt.style.setProperty("--pa-b", b);

    // 重置
    els.video.pause();
    els.video.removeAttribute("src");
    els.video.load();
    els.poster.classList.remove("is-hidden");
    els.loading.hidden = true;

    els.modal.classList.add("is-open");
    els.modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("is-locked");
    els.close.focus({ preventScroll: true });

    if (w.src) {
      els.video.src = w.src;
      els.video.load();
    }
  }

  function closeModal() {
    if (!els) return;
    els.video.pause();
    els.video.removeAttribute("src");
    els.video.load();
    els.modal.classList.remove("is-open");
    els.modal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("is-locked");
    els.loading.hidden = true;
    current = null;
  }

  window.FramePlayer = { open, close: closeModal, current: () => current };
})();
