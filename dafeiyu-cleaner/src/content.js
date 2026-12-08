/* 内容脚本入口：加载配置、按需挂载轻量级 UI、管理启停与 SPA 路由生命周期 */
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

  function syncMainWorldState(on) {
    window.postMessage({ source: 'dfy-iso', type: 'state', enabled: !!on }, '*');
  }

  let lastMid = '';
  let routeBound = false;

  function checkRoute() {
    if (!DFY.settings.enabled) return;
    // 视频/动态 SPA 切页：重置评论区状态并触发重新扫描
    if (DFY.comments.onRouteChange()) {
      window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
    }
    // 空间主页 SPA 切页：重新检测 UP 主
    const mid = DFY.space.midFromUrl();
    if (mid && mid !== lastMid) {
      lastMid = mid;
      if (DFY.settings.spaceAutoInspect) setTimeout(() => DFY.settings.enabled && DFY.space.run(), 700);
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
      setInterval(() => {
        if (!document.hidden && DFY.settings.enabled) checkRoute();
      }, 2000);
    }
  }

  function activate() {
    DFY.ui.mount();
    syncMainWorldState(true);
    window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
    bindRouteWatcher();
    checkRoute();
  }

  function deactivate() {
    syncMainWorldState(false);
    DFY.comments.teardown();
    if (DFY.space.teardown) DFY.space.teardown();
    lastMid = '';
  }

  function diffKeys(prevObj, nextObj) {
    const changed = new Set();
    for (const k in prevObj) if (!(k in nextObj)) changed.add(k);
    for (const k in nextObj) if (!(k in prevObj)) changed.add(k);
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
        if (['threshold', 'mode', 'llmEnabled', 'hideAtFish'].some((k) => prev[k] !== DFY.settings[k])) {
          DFY.comments.rejudgeAll();
        }
        if (!prev.spaceAutoInspect && DFY.settings.spaceAutoInspect && isSpace()) {
          DFY.space.run();
        }
      }
    }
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

  // 响应工具栏面板与快捷键消息
  if (hasRuntime) {
    chrome.runtime.onMessage.addListener((msg, sender, send) => {
      if (!msg || !msg.dfy) return;
      const C = DFY.comments;
      if (msg.dfy === 'status') {
        send({
          enabled: DFY.settings.enabled,
          comments: C.hasComments(),
          space: isSpace(),
          spaceAutoInspect: !!DFY.settings.spaceAutoInspect,
          llmReady: !!(DFY.settings.llmEnabled && DFY.settings.llmKey),
          ...C.stats(),
        });
      } else if (!DFY.settings.enabled) {
        send({ ok: false, disabled: true });
      } else if (msg.dfy === 'clean' || msg.dfy === 'snap') {
        C.clean();
        send({ ok: true });
      } else if (msg.dfy === 'rescan') {
        C.rescan();
        send({ ok: true });
      } else if (msg.dfy === 'llm') {
        C.llmPage();
        send({ ok: true });
      } else if (msg.dfy === 'report') {
        DFY.ui.mount();
        DFY.space.show();
        send({ ok: true });
      }
    });
  }

  if (DFY.settings.enabled) {
    activate();
  } else {
    syncMainWorldState(false);
  }
})();
