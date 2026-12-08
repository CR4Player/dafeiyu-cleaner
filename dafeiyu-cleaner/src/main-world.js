/* 运行在页面主世界：读取 B 站评论 Web Component 上的 .data，增量转交给插件（隔离世界） */
(function () {
  if (window.__dfyMainWorld) return;
  window.__dfyMainWorld = true;

  const ATTR = 'data-dfy-rpid';
  let enabled = true;
  const dirty = new Set();

  function pick(d, isReply) {
    const m = d.member || {};
    return {
      rpid: String(d.rpid_str || d.rpid),
      root: String(d.root_str || d.root || 0),
      mid: String(m.mid || d.mid_str || d.mid),
      uname: m.uname || '',
      avatar: m.avatar || '',
      sign: m.sign || '',
      level: (m.level_info && m.level_info.current_level) || 0,
      verify: m.official_verify ? m.official_verify.type : -1,
      vip: (m.vip && m.vip.vipStatus) || 0,
      text: (d.content && d.content.message) || '',
      ats: atsOf(d.content),
      ctime: d.ctime || 0,
      like: d.like || 0,
      isReply: !!isReply,
    };
  }

  // 评论里 @ 到的人：[{n: 昵称, m: mid}]
  function atsOf(c) {
    const out = [];
    if (!c) return out;
    const map = c.at_name_to_mid || {};
    for (const n in map) out.push({ n, m: String(map[n]) });
    for (const m of c.members || []) if (m && m.uname && !(m.uname in map)) out.push({ n: m.uname, m: String(m.mid) });
    return out;
  }

  function upMidFromDom() {
    try {
      const a = document.querySelector(
        '.up-info-container a[href*="space.bilibili.com/"], .up-detail a[href*="space.bilibili.com/"], .up-info_right a[href*="space.bilibili.com/"], .bili-dyn-item__author[href*="space.bilibili.com/"]'
      );
      const href = a && a.getAttribute('href');
      const m = href && href.match(/space\.bilibili\.com\/(\d+)/);
      return m ? m[1] : '';
    } catch (e) {
      return '';
    }
  }

  function upMid() {
    try {
      const s = window.__INITIAL_STATE__;
      if (s) {
        const bvid = s.videoData && s.videoData.bvid;
        // 若 SPA 切换了视频导致 __INITIAL_STATE__ 过期，优先从当前页面 DOM 获取 UP 主 mid
        if (bvid && !location.pathname.includes(bvid)) {
          const domMid = upMidFromDom();
          if (domMid) return domMid;
        }
        const stMid = String(
          (s.videoData && s.videoData.owner && s.videoData.owner.mid) ||
            (s.upInfo && s.upInfo.mid) ||
            (s.mediaInfo && s.mediaInfo.up_info && s.mediaInfo.up_info.mid) ||
            ''
        );
        if (stMid) return stMid;
      }
    } catch (e) {}
    return upMidFromDom();
  }

  function visit(el, isReply, out) {
    if (!el || !el.isConnected) return;
    const d = el.data;
    if (!d || !d.member) return;
    const id = String(d.rpid_str || d.rpid);
    if (el.getAttribute(ATTR) === id) return;
    el.setAttribute(ATTR, id);
    out.push(pick(d, isReply));
  }

  function emit(out) {
    if (!out.length) return;
    window.postMessage({ source: 'dfy-main', type: 'comments', items: out, upMid: upMid(), url: location.href }, '*');
  }

  /** 增量扫描：只读取本轮新挂载/更新的组件实例，复杂度 O(Δ) */
  function flushDirty() {
    if (!enabled || !dirty.size) {
      dirty.clear();
      return;
    }
    const out = [];
    for (const el of dirty) {
      if (!el.isConnected) continue;
      if (el.tagName === 'BILI-COMMENT-REPLY-RENDERER') {
        visit(el, true, out);
      } else if (el.tagName === 'BILI-COMMENT-THREAD-RENDERER') {
        visit(el, false, out);
        const rep = el.shadowRoot && el.shadowRoot.querySelector('bili-comment-replies-renderer');
        if (rep && rep.shadowRoot) {
          for (const r of rep.shadowRoot.querySelectorAll('bili-comment-reply-renderer')) visit(r, true, out);
        }
      }
    }
    dirty.clear();
    emit(out);
  }

  /** 全量扫描兜底（仅在存在 bili-comments 时遍历） */
  function scanFull() {
    if (!enabled) return;
    const hosts = document.querySelectorAll('bili-comments');
    if (!hosts.length) return;
    const out = [];
    for (const bc of hosts) {
      const root = bc.shadowRoot;
      if (!root) continue;
      for (const th of root.querySelectorAll('bili-comment-thread-renderer')) {
        visit(th, false, out);
        const rep = th.shadowRoot && th.shadowRoot.querySelector('bili-comment-replies-renderer');
        if (rep && rep.shadowRoot) {
          for (const r of rep.shadowRoot.querySelectorAll('bili-comment-reply-renderer')) visit(r, true, out);
        }
      }
    }
    dirty.clear();
    emit(out);
  }

  let dirtyTimer = 0;
  function scheduleDirty() {
    if (!enabled || dirtyTimer) return;
    dirtyTimer = setTimeout(() => {
      dirtyTimer = 0;
      try {
        flushDirty();
      } catch (e) {}
    }, 45);
  }

  let fullTimer = 0;
  function scheduleFull(delay = 300) {
    if (!enabled || fullTimer) return;
    const wait = typeof delay === 'number' && delay >= 0 ? delay : 300;
    fullTimer = setTimeout(() => {
      fullTimer = 0;
      try {
        scanFull();
      } catch (e) {}
    }, wait);
  }

  // 低频兜底轮询：页面隐藏、扩展关闭或无评论区时零开销跳过
  setInterval(() => {
    if (!enabled || document.hidden) return;
    if (document.querySelector('bili-comments')) scheduleFull(250);
  }, 3000);

  // 评论组件挂载 / 更新时加入脏队列做增量扫描，不再每次全树 querySelectorAll
  function enqueue(el, tag) {
    if (!enabled) return;
    if (tag === 'bili-comment-renderer') {
      const root = el.getRootNode && el.getRootNode();
      const host = root && root.host;
      if (host && host.tagName === 'BILI-COMMENT-THREAD-RENDERER') dirty.add(host);
    } else {
      dirty.add(el);
    }
    scheduleDirty();
  }

  for (const tag of ['bili-comment-thread-renderer', 'bili-comment-reply-renderer', 'bili-comment-renderer']) {
    customElements.whenDefined(tag).then(() => {
      const ctor = customElements.get(tag);
      const proto = ctor && ctor.prototype;
      if (!proto) return;
      for (const fn of ['connectedCallback', 'updated']) {
        const orig = proto[fn];
        if (typeof orig !== 'function' || orig.__dfy) continue;
        const wrapped = function () {
          const r = orig.apply(this, arguments);
          enqueue(this, tag);
          return r;
        };
        wrapped.__dfy = true;
        proto[fn] = wrapped;
      }
    });
  }

  // 修复：不再直接传入 schedule 导致 Event 对象覆盖 delay 变成 0ms，也不再 capture 页面内所有局部滚动
  window.addEventListener(
    'scroll',
    () => {
      if (enabled && document.querySelector('bili-comments')) scheduleFull(300);
    },
    { passive: true }
  );

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'dfy-iso') return;
    if (e.data.type === 'state') {
      enabled = !!e.data.enabled;
      if (!enabled) {
        dirty.clear();
        clearTimeout(dirtyTimer);
        clearTimeout(fullTimer);
        dirtyTimer = 0;
        fullTimer = 0;
      }
      return;
    }
    if (e.data.type === 'rescan') {
      enabled = true;
      dirty.clear();
      for (const bc of document.querySelectorAll('bili-comments')) {
        if (!bc.shadowRoot) continue;
        for (const el of bc.shadowRoot.querySelectorAll('bili-comment-thread-renderer')) {
          el.removeAttribute(ATTR);
          const rep = el.shadowRoot && el.shadowRoot.querySelector('bili-comment-replies-renderer');
          if (rep && rep.shadowRoot) for (const r of rep.shadowRoot.querySelectorAll('bili-comment-reply-renderer')) r.removeAttribute(ATTR);
        }
      }
      scheduleFull(40);
    }
  });
})();
