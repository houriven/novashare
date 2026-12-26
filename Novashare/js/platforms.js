(function (global) {
  "use strict";
  function parse(value) {
    try {
      const u = new URL(String(value || "").trim());
      if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
      const h = u.hostname, path = u.pathname;
      let m;
      if (["www.nicovideo.jp", "nicovideo.jp"].includes(h)) m = /^\/watch\/((?:sm|so|nm)\d+)\/?$/.exec(path);
      else if (h === "nico.ms") m = /^\/((?:sm|so|nm)\d+)\/?$/.exec(path);
      if (m) return {source:"Niconico", id:m[1], src:"https://www.nicovideo.jp/watch/"+m[1], embed:"https://embed.nicovideo.jp/watch/"+m[1]};
      if (["www.douyin.com", "douyin.com"].includes(h)) {
        m = /^\/video\/(\d{10,25})\/?$/.exec(path);
        const id = m?.[1] || u.searchParams.get("modal_id");
        if (/^\d{10,25}$/.test(id || "")) return {source:"抖音", id:id, src:"https://www.douyin.com/video/"+id, embed:"https://open.douyin.com/player/video?vid="+id+"&autoplay=0", api:"https://open.douyin.com/api/douyin/v1/video/get_iframe_by_video?video_id="+id};
      }
    } catch {}
    return null;
  }
  global.NovaPlatforms = Object.freeze({parse});
})(window);
