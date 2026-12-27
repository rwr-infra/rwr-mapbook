/*
 * 站内点击不选中文本：中文没有空格，点两下提示框标题会把整句甚至整片选中。
 * 单击、双击（含已有的选区）一概不留下选中文字；按住拖动去框选复制仍照常，
 * 表单输入框与编辑模式的可编辑块不受影响。
 */
(function () {
  var SKIP = "input, textarea, select, [contenteditable='true']";
  var down = null;

  function skip(e) {
    return e.target && e.target.closest && !!e.target.closest(SKIP);
  }

  document.addEventListener("mousedown", function (e) {
    if (skip(e)) { down = null; return; }
    // 第二次按下不给浏览器选词机会（detail >= 2）
    if (e.button === 0 && e.detail >= 2) e.preventDefault();
    down = { x: e.clientX, y: e.clientY, moved: false };
  }, true);

  document.addEventListener("mousemove", function (e) {
    if (down && (Math.abs(e.clientX - down.x) > 4 || Math.abs(e.clientY - down.y) > 4)) {
      down.moved = true;
    }
  }, true);

  document.addEventListener("dblclick", function (e) {
    if (!skip(e)) e.preventDefault();
  }, true);

  document.addEventListener("mouseup", function (e) {
    if (!down) return;
    var wasClick = !down.moved;
    down = null;
    // 单击/双击收尾时清掉选区；拖动过（主动框选）则不动
    if (wasClick && !skip(e)) {
      var sel = window.getSelection();
      if (sel && !sel.isCollapsed) sel.removeAllRanges();
    }
  }, true);
})();
