/* 内容脚本入口：加载配置、挂载轻量级 UI、响应面板指令与路由变化 */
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
  DFY.ui.mount();

  DFY.store.onChange((ch) => {
    if (ch.settings) {
      const prev = DFY.settings;
      DFY.settings = Object.assign({}, DFY.DEFAULTS.settings, ch.settings);
      if (!prev.enabled && DFY.settings.enabled) {
        window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
      }
      if (['threshold', 'mode', 'llmEnabled', 'enabled', 'hideAtFish'].some((k) => prev[k] !== DFY.settings[k])) {
        DFY.comments.rejudgeAll();
      }
    }
    if (ch.blocklist) DFY.lists.block = ch.blocklist || {};
    if (ch.whitelist) DFY.lists.white = ch.whitelist || {};
    if ('seen' in ch) DFY.memory.seen = ch.seen || {};
    if ('llmCache' in ch) DFY.memory.llm = ch.llmCache || {};
    if (ch.blocklist || ch.whitelist) DFY.comments.rejudgeAll();
  });

  const isSpace = () => !!DFY.space.midFromUrl();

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
        DFY.space.show();
        send({ ok: true });
      }
    });
  }

  if (!DFY.settings.enabled) return;
  // 若设置加载前主世界已推送过评论数据，触发重新扫描
  window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');

  // 空间主页路由监听（SPA 页面）
  let lastMid = '';
  const checkRoute = () => {
    const mid = DFY.space.midFromUrl();
    if (mid && mid !== lastMid) {
      lastMid = mid;
      if (DFY.settings.spaceAutoInspect) setTimeout(() => DFY.space.run(), 700);
    }
  };
  checkRoute();
  setInterval(checkRoute, 1000);
})();
