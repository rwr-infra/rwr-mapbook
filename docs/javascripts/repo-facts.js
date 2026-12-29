/* 两个 GitHub 仓库入口（桌面端在页眉右上角、手机端在左侧展开栏）的版本 / 星标 / 复刻数。
 *
 * 与主题原本的 partials/source.html + bundle 里 Sc() 行为一致：
 * 向 GitHub 公开 API 读 /repos/<owner>/<repo> 与 /releases/latest，
 * 把结果渲染成主题同款 <ul class="md-source__facts">，复用主题的
 * .md-source__fact--version / --stars / --forks 图标样式。
 *
 * 与主题那版的差别：主题把结果缓存在一个全局 __source 键里，页眉和抽屉
 * 同时出现两个 source 时会串数据；这里按 slug 分别缓存到 sessionStorage，
 * 两个仓库各显各的数字，互不干扰。请求失败时静默跳过，不留占位。
 */
(function () {
  function render(a, data) {
    var box = a.querySelector(".md-source__repository");
    if (!box || box.querySelector(".md-source__facts")) return;
    var ul = document.createElement("ul");
    ul.className = "md-source__facts";
    ["version", "stars", "forks"].forEach(function (k) {
      if (data[k] === undefined || data[k] === null) return;
      var li = document.createElement("li");
      li.className = "md-source__fact md-source__fact--" + k;
      li.textContent = typeof data[k] === "number" ? data[k].toLocaleString() : String(data[k]);
      ul.appendChild(li);
    });
    if (ul.children.length) {
      box.appendChild(ul);
      box.classList.add("md-source__repository--active");
    }
  }

  function api(url) {
    return fetch(url, { headers: { Accept: "application/vnd.github+json" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  function load(a) {
    var m = (a.getAttribute("href") || "").match(/github\.com\/([^/]+)\/([^/?#]+)/i);
    if (!m) return;
    var slug = m[1] + "/" + m[2];
    var key = "__rwr_repo_facts_" + slug;
    try {
      var cached = sessionStorage.getItem(key);
      if (cached) { render(a, JSON.parse(cached)); return; }
    } catch (e) { /* 隐私模式下 sessionStorage 可能不可用，直接请求 */ }

    var base = "https://api.github.com/repos/" + slug;
    Promise.all([api(base), api(base + "/releases/latest")]).then(function (res) {
      var info = res[0], rel = res[1], data = {};
      if (rel && rel.tag_name) data.version = rel.tag_name;
      if (info && typeof info.stargazers_count === "number") {
        data.stars = info.stargazers_count;
        data.forks = info.forks_count;
      }
      if (!Object.keys(data).length) return;
      try { sessionStorage.setItem(key, JSON.stringify(data)); } catch (e) {}
      render(a, data);
    });
  }

  function init() {
    var chips = document.querySelectorAll("[data-repo-facts]");
    for (var i = 0; i < chips.length; i++) load(chips[i]);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
