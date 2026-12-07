/* 扩展弹出面板（参考 BilibiliSponsorBlock Popup 交互） */
(async function () {
  const DFY = globalThis.DFY;
  const $ = (id) => document.getElementById(id);

  $('btn-refresh').innerHTML = DFY.icon('refresh', 17, 2);
  $('opt-icon').innerHTML = DFY.icon('gear', 22, 1.9);

  let S = await DFY.store.get(['settings', 'stats', 'blocklist', 'whitelist']);
  const save = () => DFY.store.set({ settings: S.settings });

  const MODES = ['mark', 'fold', 'auto'];
  const MODE_META = {
    mark: { label: '模式：仅标记', icon: 'search' },
    fold: { label: '模式：折叠', icon: 'minus' },
    auto: { label: '模式：自动隐藏', icon: 'hide' },
  };

  function renderControls() {
    const s = S.settings;
    $('enabled').checked = !!s.enabled;
    $('enabled-label').textContent = s.enabled ? '已启用' : '已停用';
    const meta = MODE_META[s.mode] || MODE_META.mark;
    $('mode-icon').innerHTML = DFY.icon(meta.icon, 22, 1.9);
    $('mode-label').textContent = meta.label;
  }

  function renderStats() {
    const st = S.stats;
    const d = new Date();
    const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    $('s-today').textContent = st.day === today ? st.today : 0;
    $('s-total').textContent = st.total;
    $('s-chars').textContent = st.chars >= 10000 ? (st.chars / 10000).toFixed(1) + '万' : st.chars;
    const bl = Object.keys(S.blocklist || {}).length;
    const wl = Object.keys(S.whitelist || {}).length;
    $('list-summary').textContent = `屏蔽名单 ${bl} · 白名单 ${wl} · 快捷键 Alt+Shift+S`;
  }

  function openOptions(hash) {
    const url = chrome.runtime.getURL('options/options.html' + (hash ? '#' + hash : ''));
    chrome.tabs.create({ url });
    window.close();
  }

  /* ---------- 当前标签页状态 ---------- */
  async function activeTab() {
    try {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      return t;
    } catch (e) {
      return null;
    }
  }
  const ask = (tabId, msg) =>
    new Promise((ok) => {
      try {
        chrome.tabs.sendMessage(tabId, msg, (r) => {
          void chrome.runtime.lastError;
          ok(r || null);
        });
      } catch (e) {
        ok(null);
      }
    });

  let hereTab = null;
  let hereSig = '';

  async function renderHere() {
    const tab = await activeTab();
    const st = tab && tab.id != null ? await ask(tab.id, { dfy: 'status' }) : null;
    hereTab = tab;

    let t, s, cls = '', showRefresh = false;
    const btns = [];

    if (!st) {
      t = '当前不在 B 站页面';
      s = '打开 B 站视频或空间主页后将自动开始检测';
      btns.push(['open', '打开 B 站', 'secondary']);
    } else if (!st.enabled) {
      t = '扩展已停用';
      s = '开启下方总开关以恢复评论区和空间检测';
    } else if (st.fish) {
      cls = 'fish';
      showRefresh = true;
      t = `检测到 ${st.fish} 条 AI 评论`;
      s = `已分析 ${st.accounts} 个账号 · 疑似 ${st.suspect} · 已隐藏 ${st.hidden || 0}${st.atHidden ? ` · @关联 ${st.atHidden}` : ''}`;
      btns.push(['clean', '一键隐藏', '']);
      if (st.llmReady) btns.push(['llm', 'DeepSeek 复核', 'secondary']);
    } else if (st.comments && st.accounts) {
      showRefresh = true;
      t = '当前评论区无待处理项';
      s = `已分析 ${st.accounts} 个账号 · 疑似 ${st.suspect} · 已隐藏 ${st.hidden || 0}${st.atHidden ? ` · @关联 ${st.atHidden}` : ''}`;
      if (st.llmReady) btns.push(['llm', 'DeepSeek 复核', 'secondary']);
    } else if (st.space) {
      t = 'UP 主空间主页';
      s = st.spaceAutoInspect ? '空间检测面板位于页面右上角' : '自动检测已关闭，可手动打开检测报告';
      btns.push(['report', '查看检测报告', '']);
    } else {
      t = '未检测到评论区';
      s = '滚动至评论区加载完成后将自动进行分析';
    }

    const sig = JSON.stringify([t, s, cls, showRefresh, btns]);
    if (sig === hereSig) return;
    hereSig = sig;

    $('hereBox').className = 'cardBox ' + cls;
    $('here-t').textContent = t;
    $('here-s').textContent = s;
    $('btn-refresh').hidden = !showRefresh;
    $('here-btns').innerHTML = btns
      .map(([act, label, style]) => `<button class="sbMediumButton ${style}" data-here="${act}">${label}</button>`)
      .join('');
  }

  $('here-btns').onclick = async (e) => {
    const a = e.target.closest('[data-here]')?.dataset.here;
    if (!a) return;
    if (a === 'open') return chrome.tabs.create({ url: 'https://www.bilibili.com/' });
    if (!hereTab) return;
    await ask(hereTab.id, { dfy: a });
    window.close();
  };

  $('btn-refresh').onclick = async () => {
    if (!hereTab) return;
    await ask(hereTab.id, { dfy: 'rescan' });
    setTimeout(renderHere, 500);
  };

  $('enabled').onchange = async () => {
    S.settings.enabled = $('enabled').checked;
    await save();
    renderControls();
    setTimeout(renderHere, 200);
  };

  $('btn-mode').onclick = async () => {
    const i = MODES.indexOf(S.settings.mode);
    S.settings.mode = MODES[(i + 1) % MODES.length];
    await save();
    renderControls();
  };

  $('btn-options').onclick = () => openOptions('behavior');

  $('sbFooter').onclick = (e) => {
    const tab = e.target.closest('[data-opt]')?.dataset.opt;
    if (tab) openOptions(tab);
  };

  DFY.store.onChange((ch) => {
    if (ch.settings) S.settings = Object.assign({}, DFY.DEFAULTS.settings, ch.settings);
    if (ch.stats) S.stats = Object.assign({}, DFY.DEFAULTS.stats, ch.stats);
    if (ch.blocklist) S.blocklist = ch.blocklist || {};
    if (ch.whitelist) S.whitelist = ch.whitelist || {};
    renderControls();
    renderStats();
  });

  renderControls();
  renderStats();
  renderHere();
  setInterval(renderHere, 1500);
})();
