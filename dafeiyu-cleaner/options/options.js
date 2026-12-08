/* 独立选项页逻辑（参考 BilibiliSponsorBlock options.ts） */
(async function () {
  const DFY = globalThis.DFY;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
    $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  }
  $('eye').innerHTML = DFY.icon('eye', 16, 2);

  let S = await DFY.store.get(['settings', 'blocklist', 'whitelist', 'seen']);
  const save = () => DFY.store.set({ settings: S.settings });

  /* ---------- 浮动提示 ---------- */
  let toastTimer = 0;
  function toast(msg, isErr = false) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.className = ''), 2600);
  }

  /* ---------- 左侧标签导航（支持 URL #hash） ---------- */
  const VALID_TABS = new Set(['behavior', 'deepseek', 'lists', 'backup']);
  function showTab(id, updateHash = true) {
    const target = VALID_TABS.has(id) ? id : 'behavior';
    for (const btn of document.querySelectorAll('.tab-heading')) {
      btn.classList.toggle('selected', btn.dataset.for === target);
    }
    for (const grp of document.querySelectorAll('.option-group')) {
      grp.classList.toggle('hidden', grp.id !== target);
    }
    if (updateHash && location.hash !== '#' + target) {
      history.replaceState(null, '', '#' + target);
    }
  }
  $('navigation').onclick = (e) => {
    const btn = e.target.closest('.tab-heading');
    if (btn) showTab(btn.dataset.for);
  };
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1), false));
  showTab(location.hash.slice(1) || 'behavior', false);

  /* ---------- 主题 ---------- */
  function applyTheme(theme) {
    if (theme === 'light') document.documentElement.setAttribute('data-theme', 'light');
    else document.documentElement.removeAttribute('data-theme');
  }

  const MODE_HINT = {
    mark: '在评论旁显示 AI 特征标签与操作按钮，不自动隐藏评论。',
    fold: '将已识别的 AI 评论自动折叠为单行提示，点击「展开」可查看原内容。',
    auto: '直接隐藏已识别的 AI 评论，并在评论区顶部保留一行汇总提示支持一键恢复。',
  };

  const TOGGLES = ['enabled', 'hideAtFish', 'spaceAutoInspect', 'llmEnabled', 'llmAuto', 'llmVision'];
  function renderSettings() {
    const s = S.settings;
    for (const id of TOGGLES) $(id).checked = !!s[id];
    $('lightTheme').checked = s.theme === 'light';
    applyTheme(s.theme);
    $('threshold').value = s.threshold;
    $('th-val').textContent = s.threshold + '%';
    $('th-hint').textContent = `综合评分 ≥ ${s.threshold}% 判为 AI 账号，≥ ${Math.max(25, s.threshold - 25)}% 标记为疑似 AI。`;
    $('llmKey').value = s.llmKey || '';
    $('llmModel').value = s.llmModel;
    for (const b of $('mode').children) b.classList.toggle('on', b.dataset.v === s.mode);
    $('mode-hint').textContent = MODE_HINT[s.mode] || MODE_HINT.mark;
    $('ds-body').classList.toggle('off', !s.llmEnabled);
  }

  function renderSeen() {
    $('seen-n').textContent = Object.keys(S.seen || {}).length;
  }

  function renderBlocklist() {
    const all = Object.entries(S.blocklist || {}).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
    const q = $('bl-q').value.trim().toLowerCase();
    const bl = q ? all.filter(([mid, v]) => mid.includes(q) || String(v.n || '').toLowerCase().includes(q)) : all;
    $('bl-n').textContent = all.length;
    $('bl').innerHTML = bl.length
      ? bl
          .slice(0, 500)
          .map(
            ([mid, v]) =>
              `<li>${v.a ? `<img src="${esc(v.a.replace(/^http:/, 'https:'))}@52w_52h.webp" referrerpolicy="no-referrer" alt="">` : '<img alt="">'}<a class="n" href="https://space.bilibili.com/${esc(mid)}" target="_blank" rel="noreferrer">${esc(v.n || mid)}</a><span class="d">UID ${esc(mid)} · ${v.t ? new Date(v.t).toLocaleDateString() : '导入'}</span><button data-un="${esc(mid)}">移出</button></li>`
          )
          .join('')
      : `<li class="empty">${q ? '未找到匹配账号' : '屏蔽名单为空'}</li>`;
  }

  function renderWhitelist() {
    const wl = Object.entries(S.whitelist || {}).sort((a, b) => (b[1].t || 0) - (a[1].t || 0));
    $('wl-n').textContent = wl.length;
    $('wl').innerHTML = wl.length
      ? wl
          .map(
            ([mid, v]) =>
              `<li><a class="n" href="https://space.bilibili.com/${esc(mid)}" target="_blank" rel="noreferrer">${esc(v.n || mid)}</a><span class="d">UID ${esc(mid)}</span><button data-unw="${esc(mid)}">移除</button></li>`
          )
          .join('')
      : '<li class="empty">白名单为空</li>';
  }

  function renderLists() {
    renderBlocklist();
    renderWhitelist();
  }

  /* ---------- 设置交互 ---------- */
  function askConsent() {
    try {
      if (!chrome.runtime.getURL('').startsWith('moz-extension:')) return null;
      return chrome.permissions.request({ data_collection: ['websiteContent'] });
    } catch (e) {
      return null;
    }
  }

  for (const id of TOGGLES) {
    $(id).onchange = () => {
      S.settings[id] = $(id).checked;
      save();
      renderSettings();
      if (id === 'llmEnabled' && S.settings.llmEnabled && !S.settings.llmKey) {
        toast('请填写 DeepSeek API Key');
      }
      const consent = id === 'llmEnabled' && S.settings.llmEnabled && askConsent();
      if (consent) {
        consent.then(
          (ok) => {
            if (ok) return;
            S.settings.llmEnabled = false;
            $(id).checked = false;
            save();
            renderSettings();
            toast('未授予数据发送权限，将继续仅使用本地离线规则', true);
          },
          () => {}
        );
      }
    };
  }

  $('lightTheme').onchange = () => {
    S.settings.theme = $('lightTheme').checked ? 'light' : 'dark';
    save();
    applyTheme(S.settings.theme);
  };

  $('threshold').oninput = () => {
    const t = +$('threshold').value;
    S.settings.threshold = t;
    $('th-val').textContent = t + '%';
    $('th-hint').textContent = `综合评分 ≥ ${t}% 判为 AI 账号，≥ ${Math.max(25, t - 25)}% 标记为疑似 AI。`;
  };
  $('threshold').onchange = save;

  $('mode').onclick = (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    S.settings.mode = v;
    save();
    renderSettings();
  };

  $('llmKey').onchange = () => {
    S.settings.llmKey = $('llmKey').value.trim();
    save();
  };
  $('llmModel').onchange = () => {
    S.settings.llmModel = $('llmModel').value;
    save();
  };
  $('eye').onclick = () => ($('llmKey').type = $('llmKey').type === 'password' ? 'text' : 'password');

  $('test').onclick = async () => {
    const key = $('llmKey').value.trim();
    const r = $('test-res');
    if (!key) {
      r.className = 'err';
      r.textContent = '请先输入 API Key';
      return;
    }
    S.settings.llmKey = key;
    save();
    $('test').disabled = true;
    r.className = '';
    r.textContent = '正在测试连接...';
    const res = await new Promise((ok) =>
      chrome.runtime.sendMessage({ type: 'llm-test', key, model: S.settings.llmModel }, (resp) => {
        void chrome.runtime.lastError;
        ok(resp || null);
      })
    );
    $('test').disabled = false;
    if (res && res.ok) {
      r.className = 'ok';
      r.innerHTML = `${DFY.icon('check', 15, 2.4)}${esc(res.message || '连接成功')}（${(res.ms / 1000).toFixed(1)}s）`;
    } else {
      r.className = 'err';
      r.innerHTML = DFY.icon('close', 15, 2.4) + esc((res && res.error) || '连接失败，请稍后重试');
    }
  };

  /* ---------- 名单与危险操作二次确认 ---------- */
  document.addEventListener('click', async (e) => {
    const un = e.target.dataset && e.target.dataset.un;
    const unw = e.target.dataset && e.target.dataset.unw;
    if (un) {
      delete S.blocklist[un];
      await DFY.store.set({ blocklist: S.blocklist });
      renderLists();
      toast('已移出屏蔽名单');
    }
    if (unw) {
      delete S.whitelist[unw];
      await DFY.store.set({ whitelist: S.whitelist });
      renderLists();
      toast('已移出白名单');
    }
  });

  function confirm2(btn, fn) {
    const label = btn.textContent;
    btn.onclick = async () => {
      if (!btn.classList.contains('armed')) {
        btn.classList.add('armed');
        btn.textContent = '再次点击确认';
        clearTimeout(btn._t);
        btn._t = setTimeout(() => {
          btn.classList.remove('armed');
          btn.textContent = label;
        }, 2800);
        return;
      }
      clearTimeout(btn._t);
      btn.classList.remove('armed');
      btn.textContent = label;
      await fn();
    };
  }

  confirm2($('bl-clear'), async () => {
    S.blocklist = {};
    await DFY.store.set({ blocklist: {} });
    renderLists();
    toast('已清空屏蔽名单');
  });
  confirm2($('wl-clear'), async () => {
    S.whitelist = {};
    await DFY.store.set({ whitelist: {} });
    renderLists();
    toast('已清空白名单');
  });
  confirm2($('seen-clear'), async () => {
    S.seen = {};
    await DFY.store.set({ seen: {}, llmCache: {} });
    renderSeen();
    toast('已清空跨页历史记录与复核缓存');
  });
  confirm2($('reset-settings'), async () => {
    S.settings = JSON.parse(JSON.stringify(DFY.DEFAULTS.settings));
    await save();
    renderSettings();
    toast('已恢复默认设置');
  });
  $('bl').addEventListener(
    'error',
    (e) => {
      if (e.target && e.target.tagName === 'IMG') e.target.style.visibility = 'hidden';
    },
    true
  );

  let blSearchTimer = 0;
  $('bl-q').oninput = () => {
    clearTimeout(blSearchTimer);
    blSearchTimer = setTimeout(renderBlocklist, 150);
  };

  /* ---------- 导入 / 导出 ---------- */
  $('io-export').onclick = () => {
    const data = { app: 'dafeiyu-cleaner', v: 2, exported: new Date().toISOString(), blocklist: S.blocklist, whitelist: S.whitelist };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `bilibili-ai-filter-lists-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast(`已导出 ${Object.keys(S.blocklist).length} 条屏蔽记录`);
  };

  function normalizeList(x) {
    const out = {};
    const put = (mid, v) => {
      mid = String(mid || '').trim();
      if (!/^\d{1,20}$/.test(mid)) return;
      out[mid] = typeof v === 'object' && v ? { n: String(v.n || v.name || v.uname || ''), a: String(v.a || v.avatar || ''), t: +v.t || Date.now() } : { n: typeof v === 'string' ? v : '', t: Date.now() };
    };
    if (Array.isArray(x)) for (const it of x) typeof it === 'object' && it ? put(it.mid || it.id, it) : put(it, '');
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) put(k, v);
    return out;
  }

  $('io-import').onchange = async () => {
    const f = $('io-import').files[0];
    $('io-import').value = '';
    if (!f) return;
    let j;
    try {
      j = JSON.parse(await f.text());
    } catch (e) {
      return toast('导入失败：文件不是有效的 JSON 格式', true);
    }
    const bl = normalizeList(j && (j.blocklist || (j.whitelist ? null : j)));
    const wl = normalizeList(j && j.whitelist);
    let nb = 0, nw = 0;
    for (const [mid, v] of Object.entries(wl)) if (!S.whitelist[mid]) (S.whitelist[mid] = v), nw++;
    for (const [mid, v] of Object.entries(bl)) if (!S.blocklist[mid] && !S.whitelist[mid]) (S.blocklist[mid] = v), nb++;
    await DFY.store.set({ blocklist: S.blocklist, whitelist: S.whitelist });
    renderLists();
    toast(nb || nw ? `已导入 ${nb} 条屏蔽记录${nw ? `、${nw} 条白名单` : ''}` : '名单中无新增条目');
  };

  DFY.store.onChange((ch) => {
    if (ch.settings) {
      S.settings = Object.assign({}, DFY.DEFAULTS.settings, ch.settings);
      renderSettings();
    }
    if (ch.blocklist) S.blocklist = ch.blocklist || {};
    if (ch.whitelist) S.whitelist = ch.whitelist || {};
    if ('seen' in ch) S.seen = ch.seen || {};
    if (ch.blocklist || ch.whitelist) renderLists();
    if ('seen' in ch) renderSeen();
  });

  renderSettings();
  renderLists();
  renderSeen();
})();
