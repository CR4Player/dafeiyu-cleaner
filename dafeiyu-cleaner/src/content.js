/* 入口：读取设置、按需挂载鲸鱼娘、按页面类型启动对应模块并管理启停与 SPA 路由生命周期 */
(async function () {
  const DFY = globalThis.DFY;
  if (DFY.booted) return;
  DFY.booted = true;

  const hasRuntime = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  DFY.canLLM = !!hasRuntime;
  DFY.callBg = function (msg) {
    if (!hasRuntime) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          void chrome.runtime.lastError;
          resolve(res || null);
        });
      } catch (e) {
        resolve(null);
      }
    });
  };

  const [st] = await Promise.all([DFY.store.get(['settings', 'blocklist', 'whitelist']), DFY.memory.load()]);
  DFY.settings = st.settings;
  DFY.lists = { block: st.blocklist, white: st.whitelist };

  if (window.top !== window) return;

  const isSpace = () => !!DFY.space.midFromUrl();
  const showMascot = (s) => s.enabled && s.showMascot && !s.quiet;

  function syncMainWorldState(on) {
    window.postMessage({ source: 'dfy-iso', type: 'state', enabled: !!on }, '*');
  }

  function ensureFont() {
    if (!hasRuntime || document.getElementById('dfy-font')) return;
    const f = document.createElement('style');
    f.id = 'dfy-font';
    f.textContent = `@font-face{font-family:"DFY Display";src:url("${chrome.runtime.getURL('assets/dfy-display.woff2')}") format("woff2");font-display:swap}`;
    (document.head || document.documentElement).appendChild(f);
  }

  let uiMounted = false;
  function ensureUI() {
    if (uiMounted) return;
    uiMounted = true;
    ensureFont();
    DFY.ui.mount();
    DFY.store.get('customMascot').then((u) => u && DFY.ui.setCustom(u));
    DFY.ui.look(DFY.settings);
    DFY.ui.show(showMascot(DFY.settings));
  }

  let lastMid = '';
  let routeBound = false;
  let routeTimer = 0;

  function checkRoute() {
    if (!DFY.settings.enabled) return;
    // 视频/动态 SPA 切页：重置评论区状态并触发重新扫描
    if (DFY.comments.onRouteChange()) {
      window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
    }
    // 空间主页 SPA 切页：重新鉴定 UP 主
    const mid = DFY.space.midFromUrl();
    if (mid && mid !== lastMid) {
      lastMid = mid;
      if (!DFY.settings.quiet) setTimeout(() => DFY.settings.enabled && DFY.space.run(), 900);
    } else if (!mid && lastMid) {
      lastMid = '';
      DFY.space.teardown && DFY.space.teardown();
    }
  }

  function bindRouteWatcher() {
    if (routeBound) return;
    routeBound = true;
    if (typeof navigation !== 'undefined' && navigation.addEventListener) {
      navigation.addEventListener('navigatesuccess', () => checkRoute());
    } else {
      addEventListener('popstate', () => checkRoute());
      // Firefox 等不支持 Navigation API 的浏览器使用低频兜底（页面隐藏时跳过）
      routeTimer = setInterval(() => {
        if (!document.hidden && DFY.settings.enabled) checkRoute();
      }, 2000);
    }
  }

  let greeted = false;
  function activate() {
    ensureUI();
    DFY.ui.look(DFY.settings);
    DFY.ui.show(showMascot(DFY.settings));
    syncMainWorldState(true);
    window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
    bindRouteWatcher();
    checkRoute();
    if (!greeted) {
      greeted = true;
      setTimeout(() => {
        if (DFY.settings.enabled && !isSpace()) DFY.ui.say(DFY.say('hello'), { face: 'happy', ms: 2600 });
      }, 1200);
    }
  }

  function deactivate() {
    syncMainWorldState(false);
    DFY.comments.teardown();
    if (DFY.space.teardown) DFY.space.teardown();
    lastMid = '';
    if (uiMounted) {
      if (DFY.ui.cannonOn) DFY.ui.cannon(false);
      DFY.ui.show(false);
    }
  }

  /** 计算新旧名单对象的变更 mid，用于增量重判 */
  function diffKeys(prevObj, nextObj) {
    const changed = new Set();
    for (const k in prevObj) {
      if (!(k in nextObj)) changed.add(k);
    }
    for (const k in nextObj) {
      if (!(k in prevObj)) changed.add(k);
    }
    return changed;
  }

  DFY.store.onChange((ch) => {
    if (ch.settings) {
      const prev = DFY.settings;
      DFY.settings = Object.assign({}, DFY.DEFAULTS.settings, ch.settings);
      if (!prev.enabled && DFY.settings.enabled) {
        activate();
      } else if (prev.enabled && !DFY.settings.enabled) {
        deactivate();
      } else if (DFY.settings.enabled) {
        ensureUI();
        DFY.ui.look(DFY.settings);
        DFY.ui.show(showMascot(DFY.settings));
        if (['threshold', 'mode', 'llmEnabled', 'quiet', 'hideAtFish'].some((k) => prev[k] !== DFY.settings[k])) {
          DFY.comments.rejudgeAll();
        }
      }
    }
    if ('customMascot' in ch && uiMounted) DFY.ui.setCustom(ch.customMascot || '');
    const changedMids = new Set();
    if (ch.blocklist) {
      const next = ch.blocklist || {};
      for (const k of diffKeys(DFY.lists.block, next)) changedMids.add(k);
      DFY.lists.block = next;
    }
    if (ch.whitelist) {
      const next = ch.whitelist || {};
      for (const k of diffKeys(DFY.lists.white, next)) changedMids.add(k);
      DFY.lists.white = next;
    }
    if ('seen' in ch) DFY.memory.seen = ch.seen || {};
    if ('llmCache' in ch) DFY.memory.llm = ch.llmCache || {};
    if (DFY.settings.enabled && (ch.blocklist || ch.whitelist)) {
      if (changedMids.size) DFY.comments.rejudgeMids(changedMids);
      else if (DFY.settings.hideAtFish) {
        DFY.comments.invalidateAtCache();
        DFY.comments.render();
      }
    }
  });

  // 插件面板查询本页状态 / 快捷键
  if (hasRuntime)
    chrome.runtime.onMessage.addListener((msg, sender, send) => {
      if (!msg || !msg.dfy) return;
      const C = DFY.comments;
      if (msg.dfy === 'status') send({ enabled: DFY.settings.enabled, comments: C.hasComments(), space: isSpace(), ...C.stats() });
      else if (!DFY.settings.enabled) send({ ok: false, disabled: true });
      else if (msg.dfy === 'snap') C.snap(), send({ ok: true });
      else if (msg.dfy === 'cannon') ensureUI(), DFY.ui.cannon(true), send({ ok: true });
      else if (msg.dfy === 'rescan') C.rescan(), send({ ok: true });
      else if (msg.dfy === 'llm') C.llmPage(), send({ ok: true });
      else if (msg.dfy === 'report') ensureUI(), DFY.space.show(), send({ ok: true });
    });

  const I = (n) => DFY.icon(n, 17, 2.2);
  DFY.menuItems = function () {
    const n = DFY.comments.fishCount || 0;
    const s = DFY.settings;
    const items = [];
    if (n) items.push({ label: `${I('snap')}响指清场 <span class="n">${n}</span>`, primary: true, run: () => DFY.comments.snap() });
    if (isSpace()) items.push({ label: I('report') + '鉴定报告', primary: !n, run: () => DFY.space.show() });
    items.push({ label: I('bubble') + '泡泡大炮', run: () => DFY.ui.cannon(true) });
    if (DFY.comments.hasComments())
      items.push({
        label: I('bolt') + (s.mode === 'auto' ? '自动清场：已开启' : '进页面自动清场'),
        run: async () => {
          const next = s.mode === 'auto' ? 'mark' : 'auto';
          await DFY.store.patch('settings', (st) => {
            st.mode = next;
          });
          DFY.settings.mode = next;
          DFY.ui.say(next === 'auto' ? '好！以后一进页面本鲸就先清场' : '自动清场关掉啦，等你下令', { face: next === 'auto' ? 'smug' : 'happy' });
          if (next === 'auto') DFY.comments.snap({ auto: true });
        },
      });
    if (DFY.comments.hasComments()) items.push({ label: I('search') + '重新巡逻', run: () => DFY.comments.rescan() });
    if (s.llmEnabled && s.llmKey) {
      if (DFY.comments.hasComments()) items.push({ label: I('brain') + 'DeepSeek 精判本页', run: () => DFY.comments.llmPage() });
    } else items.push({ label: I('brain') + '开启 DeepSeek 精判', run: () => DFY.callBg({ type: 'open-options' }) });
    items.push({ label: I('hide') + '先藏起来', run: () => DFY.ui.minimize() });
    items.push({ label: I('gear') + '设置', run: () => DFY.callBg({ type: 'open-options' }) });
    return items;
  };

  if (DFY.settings.enabled) {
    activate();
  } else {
    // 禁用状态不挂载 UI、不分配 Canvas、不扫描评论区，零开销待命
    syncMainWorldState(false);
  }
})();
