/* 页面轻量级 UI 容器：参考 BilibiliSponsorBlock 深色半透明提示风格 */
(function () {
  const DFY = (globalThis.DFY = globalThis.DFY || {});
  const ui = (DFY.ui = {});
  const $ = (sel, root) => (root || ui.root).querySelector(sel);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  DFY.esc = esc;

  const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.wrap{
  --bg:rgba(28,28,28,.94);
  --bg-solid:#222222;
  --surface:#2e2e2e;
  --surface-hover:#3d3d3d;
  --border:#3e3e3e;
  --text:#f0f0f0;
  --text2:#cccccc;
  --muted:#999999;
  --brand:#00a1d6;
  --brand-hover:#00b5e5;
  --red:#f25d64;
  --amber:#e6a23c;
  --green:#52c77a;
  --shadow:0 6px 24px rgba(0,0,0,.38);
  font-family:"PingFang SC","HarmonyOS_Regular","Helvetica Neue","Microsoft YaHei",system-ui,sans-serif;
  color:var(--text);font-size:13px;line-height:1.5;
  -webkit-font-smoothing:antialiased
}
.dfy-ic{display:inline-block;vertical-align:-.16em;flex:none}

/* 页内通知（参考 BSB SkipNotice 样式） */
.toasts{position:fixed;bottom:24px;right:20px;max-width:360px;display:flex;flex-direction:column;gap:8px;z-index:6;pointer-events:none}
.toast{display:flex;align-items:center;gap:10px;background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:9px 12px;box-shadow:var(--shadow);min-width:250px;pointer-events:auto;animation:dfy-in .18s ease-out}
.toast .ic{width:26px;height:26px;display:grid;place-items:center;color:var(--brand);flex:none}
.toast.danger .ic{color:var(--red)}
.toast.ok .ic{color:var(--green)}
.toast .body{min-width:0;flex:1}
.toast .t1{font-weight:600;font-size:13px;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.toast .t2{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.toast .act{all:unset;cursor:pointer;flex:none;display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:3px 9px;border-left:1px solid #555;margin-left:2px;padding-left:10px;color:#ebebeb;border-radius:4px;transition:background .15s}
.toast .act:hover{background:rgba(235,235,235,.16);color:#fff}
@keyframes dfy-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}

/* 悬停检测依据卡 */
.tip{position:fixed;z-index:7;width:304px;background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:12px 14px;box-shadow:var(--shadow);font-size:12.5px;pointer-events:none;display:none}
.tip.show{display:block;animation:dfy-in .12s ease-out}
.tip h4{margin:0 0 2px;font-size:14px;font-weight:600;display:flex;align-items:center;gap:6px}
.tip h4.fish{color:var(--red)}.tip h4.suspect{color:var(--amber)}.tip h4.human{color:var(--green)}
.tip .who{color:var(--muted);font-size:12px;margin-bottom:8px}
.tip ul{margin:0;padding:0;list-style:none}
.tip li{display:flex;justify-content:space-between;gap:12px;padding:4px 0;border-bottom:1px solid rgba(255,255,255,.08);color:var(--text2)}
.tip li:last-child{border-bottom:none}
.tip li b{font-weight:600;color:var(--red);white-space:nowrap;font-variant-numeric:tabular-nums}
.tip li b.neg{color:var(--green)}
.tip .llm{margin-top:8px;padding:8px 10px;background:rgba(0,161,214,.14);border:1px solid rgba(0,161,214,.35);border-radius:6px;color:#dbeafe;font-size:12px}
.tip .llm i{font-style:normal;font-weight:600;color:#38bdf8;display:flex;align-items:center;gap:5px;margin-bottom:2px}

/* 通用按钮 */
.btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:6px 12px;border-radius:6px;font-size:12.5px;font-weight:500;color:var(--text);background:var(--surface);border:1px solid var(--border);transition:background .15s,border-color .15s}
.btn:hover{background:var(--surface-hover)}
.btn.primary{background:var(--brand);border-color:var(--brand);color:#fff}
.btn.primary:hover{background:var(--brand-hover);border-color:var(--brand-hover)}
.btn.danger{background:#c93b42;border-color:#c93b42;color:#fff}
.btn.danger:hover{background:#dc4c53;border-color:#dc4c53}
.btn.ghost{background:transparent;color:var(--text2);border-color:var(--border)}
.btn.ghost:hover{background:var(--surface);color:#fff}
.btn[disabled]{opacity:.5;pointer-events:none}

/* 空间主页检测面板 */
.verdict{position:fixed;top:76px;right:20px;width:356px;z-index:6;pointer-events:auto;background:var(--bg-solid);border:1px solid var(--border);border-radius:8px;box-shadow:var(--shadow);overflow:hidden;animation:dfy-in .18s ease-out}
.verdict .top{padding:10px 14px;background:#1a1a1a;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px}
.verdict .top-title{display:flex;flex-direction:column;min-width:0}
.verdict .top b{font-weight:600;font-size:14px;color:#fff;display:flex;align-items:center;gap:6px}
.verdict .top b .dfy-ic{color:var(--brand)}
.verdict .top small{color:var(--muted);font-size:11.5px;margin-top:1px}
.verdict .top-acts{display:flex;gap:4px}
.verdict .top button{all:unset;cursor:pointer;width:26px;height:26px;display:grid;place-items:center;border-radius:5px;color:var(--muted)}
.verdict .top button:hover{background:var(--surface);color:#fff}
.verdict .body{padding:14px}
.verdict .notice{display:flex;align-items:center;gap:6px;background:rgba(242,93,100,.14);color:#fca5a5;border:1px solid rgba(242,93,100,.35);border-radius:6px;padding:7px 10px;font-size:12px;margin-bottom:12px}
.verdict .who{display:flex;gap:12px;align-items:center}
.verdict .ava{width:50px;height:50px;border-radius:50%;object-fit:cover;background:var(--surface);border:1px solid var(--border);flex:none}
.verdict .who-info{min-width:0;flex:1}
.verdict .name-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.verdict .name{font-size:15px;font-weight:600;color:#fff;word-break:break-all;line-height:1.3}
.verdict .meta{font-size:12px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.verdict .status-tag{display:inline-flex;align-items:center;padding:1px 7px;border-radius:10px;font-size:11px;font-weight:600;white-space:nowrap;border:1px solid currentColor}
.verdict .status-tag.fish{color:var(--red);background:rgba(242,93,100,.12)}
.verdict .status-tag.suspect{color:var(--amber);background:rgba(230,162,60,.12)}
.verdict .status-tag.human{color:var(--green);background:rgba(82,199,122,.12)}
.verdict .gauge-wrap{margin:14px 0 10px}
.verdict .gauge-head{display:flex;justify-content:space-between;font-size:12px;color:var(--text2);margin-bottom:5px}
.verdict .gauge-head b{font-weight:600;color:#fff;font-variant-numeric:tabular-nums}
.verdict .gauge{height:7px;border-radius:999px;background:#333;overflow:hidden}
.verdict .gauge i{display:block;height:100%;width:0;background:var(--brand);border-radius:999px;transition:width .4s ease}
.verdict.fish .gauge i{background:var(--red)}
.verdict.suspect .gauge i{background:var(--amber)}
.verdict.human .gauge i{background:var(--green)}
.verdict .ev{list-style:none;padding:0;margin:8px 0 0;font-size:12.5px;max-height:170px;overflow:auto;border-top:1px solid var(--border)}
.verdict .ev li{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.06);color:var(--text2)}
.verdict .ev li:last-child{border-bottom:none}
.verdict .ev li b{font-weight:600;font-size:12.5px;color:var(--red);white-space:nowrap;font-variant-numeric:tabular-nums}
.verdict .ev li b.neg{color:var(--green)}
.verdict .llm{margin-top:10px;padding:9px 11px;background:rgba(0,161,214,.14);border:1px solid rgba(0,161,214,.35);border-radius:6px;font-size:12px;color:#dbeafe}
.verdict .llm .t{font-weight:600;color:#38bdf8;margin-bottom:3px;display:flex;align-items:center;gap:5px}
.verdict .btns{display:flex;gap:8px;margin-top:12px;flex-wrap:wrap}
.pill{position:fixed;top:76px;right:20px;z-index:6;pointer-events:auto;background:var(--bg);border:1px solid var(--border);color:#fff;box-shadow:var(--shadow)}
.pill .dfy-ic{color:var(--brand)}
`;

  ui.mount = function () {
    if (ui.host) return;
    const host = document.createElement('dfy-host');
    host.setAttribute('style', 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646;display:block');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>
<div class="wrap">
  <div class="toasts"></div>
  <div class="tip"></div>
</div>`;
    (document.documentElement || document.body).appendChild(host);
    ui.host = host;
    ui.root = root;
  };

  ui.toast = function ({ icon = 'shield', tone = '', title = '', desc = '', ms = 3600, action = null }) {
    if (!ui.root) ui.mount();
    const d = document.createElement('div');
    d.className = 'toast' + (tone ? ' ' + tone : '');
    d.innerHTML = `<div class="ic">${DFY.icon(icon, 17, 2)}</div><div class="body"><div class="t1">${esc(title)}</div>${desc ? `<div class="t2">${esc(desc)}</div>` : ''}</div>`;
    if (action) {
      const b = document.createElement('button');
      b.className = 'act';
      b.innerHTML = DFY.icon('undo', 13, 2.2) + esc(action.label);
      b.onclick = () => {
        b.disabled = true;
        d.remove();
        action.run();
      };
      d.appendChild(b);
    }
    const box = $('.toasts');
    box.appendChild(d);
    setTimeout(() => {
      if (!d.isConnected) return;
      d.animate([{ opacity: 1 }, { opacity: 0, transform: 'translateY(6px)' }], { duration: 180 }).onfinish = () => d.remove();
    }, ms);
  };

  ui.tip = function (show, x, y, html) {
    if (!ui.root) return;
    const t = $('.tip');
    if (!show) return t.classList.remove('show');
    t.innerHTML = html;
    t.classList.add('show');
    const r = t.getBoundingClientRect();
    t.style.left = Math.min(innerWidth - r.width - 10, Math.max(10, x)) + 'px';
    t.style.top = (y + r.height + 14 > innerHeight ? Math.max(10, y - r.height - 10) : y + 14) + 'px';
  };
})();
