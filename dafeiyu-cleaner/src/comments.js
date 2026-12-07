/* 评论区检测与过滤：标记、折叠、自动隐藏、批量清理与 DeepSeek 复核 */
(function () {
  const DFY = (globalThis.DFY = globalThis.DFY || {});
  const C = (DFY.comments = {});
  const esc = (s) => DFY.esc(s);

  const items = new Map(); // rpid -> item
  const accounts = new Map(); // mid -> {acc, rpids:Set, verdict, llm}
  const gone = new Set(); // 已隐藏的 rpid
  const peeked = new Set(); // 折叠后被用户手动展开的 rpid
  const spared = new Set(); // 本页被用户撤销隐藏的 mid，自动模式不再隐藏
  const byName = new Map(); // 本页昵称 -> mid
  const atHidden = new Set(); // 因 @ AI 账号而被隐藏的 rpid
  let atPeek = false; // 用户手动恢复后，本页不再隐藏 @ AI 账号的评论
  let upMid = '';

  /* ---------------- 数据接收 ---------------- */
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'dfy-main' || e.data.type !== 'comments') return;
    if (!DFY.settings || !DFY.lists || !DFY.settings.enabled) return;
    upMid = e.data.upMid || upMid;
    const fresh = [];
    for (const it of e.data.items) {
      if (!items.has(it.rpid)) fresh.push(it.mid);
      items.set(it.rpid, it);
      if (it.uname) byName.set(it.uname, it.mid);
      let a = accounts.get(it.mid);
      if (!a) {
        a = { acc: { mid: it.mid, uname: it.uname, avatar: it.avatar, sign: it.sign, level: it.level, verify: it.verify, vip: it.vip }, rpids: new Set(), verdict: null, llm: null };
        const cached = DFY.memory.llmGet(it.mid);
        if (cached && DFY.settings.llmEnabled) a.llm = { ai: cached.ai, reason: cached.r, cached: true };
        accounts.set(it.mid, a);
        DFY.avatarBlue(it.avatar).then((b) => {
          a.acc.avatarBlue = b;
          judge(a);
          C.render();
        });
      }
      a.rpids.add(it.rpid);
    }
    for (const mid of new Set([...fresh, ...refreshCallouts()])) judge(accounts.get(mid));
    C.render();
    queueLLM();
  });

  let callout = new Map();
  function refreshCallouts() {
    const next = DFY.callouts([...items.values()]);
    const changed = [...next].filter(([mid, n]) => callout.get(mid) !== n).map(([mid]) => mid);
    callout = next;
    return changed;
  }

  function textsOf(a) {
    return [...a.rpids].map((id) => items.get(id)).filter(Boolean);
  }

  function judge(a) {
    if (!a) return;
    const its = textsOf(a);
    const mid = a.acc.mid;
    if (DFY.lists.white[mid]) {
      a.verdict = { score: 0, level: 'human', reasons: [{ w: -99, why: '已加入白名单' }] };
      return;
    }
    const off = DFY.judge(
      a.acc,
      its.map((i) => ({ text: i.text, isReply: i.isReply })),
      { upMid, topCount: its.filter((i) => !i.isReply).length, priorPages: DFY.memory.prior(mid), calledOut: callout.get(String(mid)) || 0 }
    );
    let score = off.score;
    const reasons = off.reasons.slice();
    if (a.llm) score = Math.round(off.score * 0.45 + a.llm.ai * 0.55);
    if (DFY.lists.block[mid]) {
      score = Math.max(score, 99);
      reasons.unshift({ w: 99, why: '已在屏蔽名单中' });
    }
    a.verdict = { score, offline: off.score, level: DFY.levelOf(score, DFY.settings.threshold), reasons };
    // 仅在单页离线分达到阈值时记录历史，避免自我强化
    if (off.raw >= DFY.settings.threshold && (!a.llm || a.llm.ai >= 50)) DFY.memory.mark(mid, a.acc.uname);
  }
  C.rejudgeAll = function () {
    for (const a of accounts.values()) judge(a);
    C.render();
  };

  /* ---------------- @ AI 账号评论识别 ---------------- */
  function isFlaggedMid(mid) {
    if (DFY.lists.block[mid] || DFY.memory.prior(mid) > 0) return true;
    const a = accounts.get(String(mid));
    return !!(a && a.verdict && a.verdict.level === 'fish');
  }
  function atFlagged(it, blockedNames) {
    const ats = new Map();
    for (const x of it.ats || []) ats.set(x.n, x.m);
    for (const m of it.text.matchAll(/@([^\s@:：，,。！!?？]{1,24})/g)) if (!ats.has(m[1])) ats.set(m[1], byName.get(m[1]) || '');
    for (const [n, mid] of ats) {
      if (mid && DFY.lists.white[mid]) continue;
      if ((mid && isFlaggedMid(mid)) || blockedNames.has(n) || DFY.fishName(n)) return n;
    }
    return '';
  }
  function showAt(el) {
    delete el.dataset.dfyAt;
    el.style.display = '';
    atHidden.delete(el.getAttribute('data-dfy-rpid'));
  }

  function hideElement(el) {
    el.style.display = 'none';
    el.dataset.dfyGone = '1';
    const ph = el.previousElementSibling;
    if (ph && ph.classList && ph.classList.contains('dfy-fold')) ph.remove();
    delete el.dataset.dfyFolded;
  }

  /* ---------------- 评论区上方状态提示条 ---------------- */
  const note = {
    el: null,
    hiddenEls: [],
    added: [],
    chars: 0,
    addHidden(els, mids, chars) {
      this.hiddenEls.push(...els);
      this.added.push(...mids);
      this.chars += chars;
      this.render();
    },
    render() {
      const bc = document.querySelector('bili-comments');
      const n = this.hiddenEls.length, m = atHidden.size;
      if (!bc || (!n && !m)) {
        if (this.el) this.el.remove();
        this.el = null;
        return;
      }
      if (!this.el || !this.el.isConnected) {
        this.el = document.createElement('dfy-note');
        this.el.attachShadow({ mode: 'open' });
        bc.before(this.el);
      }
      const parts = [];
      if (n) parts.push(`${n} 条 AI 评论`);
      if (m) parts.push(`${m} 条 @ AI 账号的评论`);
      const sig = parts.join('、');
      if (this.el.dataset.sig === sig) return;
      this.el.dataset.sig = sig;
      this.el.shadowRoot.innerHTML = `<style>
:host{display:block;margin:6px 0 12px}
.n{display:flex;align-items:center;gap:6px;font:13px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--text3,#9499a0)}
button{all:unset;cursor:pointer;color:var(--brand_blue,#00aeec);margin-left:4px}
button:hover{text-decoration:underline}
</style><div class="n">${DFY.icon('hide', 14, 2)}<span>已隐藏 ${sig}</span><button>全部显示</button></div>`;
      this.el.shadowRoot.querySelector('button').onclick = () => this.undo();
    },
    async undo() {
      const els = this.hiddenEls, added = this.added, chars = this.chars;
      this.hiddenEls = [];
      this.added = [];
      this.chars = 0;
      for (const el of els) {
        const id = el.getAttribute('data-dfy-rpid');
        gone.delete(id);
        peeked.add(id);
        el.style.display = '';
        delete el.dataset.dfyGone;
        const it = items.get(id);
        if (it) spared.add(it.mid);
      }
      if (added.length) {
        await DFY.store.patch('blocklist', (b) => {
          for (const mid of added) delete b[mid];
        });
        for (const mid of added) delete DFY.lists.block[mid];
      }
      if (els.length) await DFY.recordHide(-els.length, -chars);
      atPeek = true;
      eachRenderer((el) => el.dataset.dfyAt && showAt(el));
      C.rejudgeAll();
    },
  };

  async function hideBatch(els, { recordNote = true } = {}) {
    const mids = new Set();
    let chars = 0;
    const processed = [];
    for (const el of els) {
      const id = el.getAttribute('data-dfy-rpid');
      if (!id || gone.has(id)) continue;
      gone.add(id);
      hideElement(el);
      processed.push(el);
      const it = items.get(id);
      if (it) {
        chars += it.text.length;
        mids.add(it.mid);
      }
    }
    if (!processed.length) return { count: 0, added: [], chars: 0 };
    const added = [];
    for (const mid of mids) {
      const a = accounts.get(mid);
      if (!a) continue;
      if (!DFY.lists.block[mid]) added.push(mid);
      await addBlock(a);
    }
    await DFY.recordHide(processed.length, chars);
    if (recordNote) note.addHidden(processed, added, chars);
    C.render();
    return { count: processed.length, added, chars, els: processed };
  }

  /* ---------------- DOM 遍历 ---------------- */
  function eachRenderer(cb) {
    for (const bc of document.querySelectorAll('bili-comments')) {
      if (!bc.shadowRoot) continue;
      for (const th of bc.shadowRoot.querySelectorAll('bili-comment-thread-renderer')) {
        cb(th, false);
        const rep = th.shadowRoot && th.shadowRoot.querySelector('bili-comment-replies-renderer');
        if (rep && rep.shadowRoot) for (const r of rep.shadowRoot.querySelectorAll('bili-comment-reply-renderer')) cb(r, true);
      }
    }
  }
  function partsOf(el, isReply) {
    if (isReply) return { root: el.shadowRoot, host: el };
    const cr = el.shadowRoot && el.shadowRoot.querySelector('bili-comment-renderer');
    return cr && cr.shadowRoot ? { root: cr.shadowRoot, host: cr } : null;
  }
  function accOfEl(el) {
    const id = el.getAttribute('data-dfy-rpid');
    const it = id && items.get(id);
    return it ? accounts.get(it.mid) : null;
  }
  DFY.isFishEl = (el) => {
    const a = accOfEl(el);
    return !!(a && a.verdict && a.verdict.level === 'fish');
  };

  const BADGE_CSS = `
.dfy-b{display:inline-flex;align-items:center;gap:5px;margin:0 6px 0 8px;vertical-align:middle;font-family:"PingFang SC","HarmonyOS_Regular","Microsoft YaHei",sans-serif}
.dfy-b svg{flex:none;display:block}
.dfy-tag{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:600;padding:0 7px;height:20px;border-radius:4px;cursor:help;white-space:nowrap;user-select:none;border:1px solid transparent}
.dfy-b[data-l="fish"] .dfy-tag{background:rgba(242,93,100,.12);color:#e04850;border-color:rgba(242,93,100,.35)}
.dfy-b[data-l="suspect"] .dfy-tag{background:rgba(230,162,60,.12);color:#c28118;border-color:rgba(230,162,60,.38)}
.dfy-b[data-l="human"] .dfy-tag{background:rgba(82,199,122,.12);color:#1f9954;border-color:rgba(82,199,122,.35)}
.dfy-tag .ai{font-size:10px;font-weight:700;background:#00a1d6;color:#fff;border-radius:3px;padding:0 3px;margin-left:2px;line-height:14px}
.dfy-btn{all:unset;display:inline-flex;align-items:center;gap:3px;cursor:pointer;font-size:11.5px;font-weight:500;height:20px;padding:0 7px;border:1px solid var(--line_regular,rgba(128,128,128,.28));border-radius:4px;white-space:nowrap;background:transparent;color:var(--text2,#61666d);transition:background .12s,border-color .12s,color .12s}
.dfy-btn:hover{background:var(--bg2,rgba(128,128,128,.12));color:var(--text1,#18191c)}
.dfy-hide{color:#e04850;border-color:rgba(242,93,100,.35)}
.dfy-hide:hover{background:rgba(242,93,100,.12);border-color:rgba(242,93,100,.55);color:#d0323a}
.dfy-llm{color:#00a1d6;border-color:rgba(0,161,214,.4)}
.dfy-llm:hover{background:rgba(0,161,214,.12);border-color:#00a1d6;color:#008fbe}
:host(:not([dfy-reply])[dfy-level="fish"]) #body{box-shadow:inset 3px 0 0 #e04850}
:host(:not([dfy-reply])[dfy-level="suspect"]) #body{box-shadow:inset 3px 0 0 #e6a23c}
`;

  function ensureStyle(root) {
    if (root.querySelector('style[data-dfy]')) return;
    const s = document.createElement('style');
    s.setAttribute('data-dfy', '');
    s.textContent = BADGE_CSS;
    root.appendChild(s);
  }

  const ICON = {
    get bot() { return DFY.icon('bot', 13, 2.2); },
    get hide() { return DFY.icon('hide', 12, 2.2); },
    get think() { return DFY.icon('question', 13, 2.2); },
    get ok() { return DFY.icon('check', 13, 2.4); },
    get brain() { return DFY.icon('brain', 12, 2.2); },
  };

  function badgeHTML(a) {
    const v = a.verdict;
    const label = v.level === 'fish' ? ICON.bot + 'AI 账号' : v.level === 'suspect' ? ICON.think + '疑似 AI' : ICON.ok + '已确认人类';
    const ai = a.llm ? '<span class="ai">DS</span>' : '';
    const llmBtn = v.level === 'suspect' && DFY.settings.llmEnabled && DFY.settings.llmKey && !a.llm ? '<button class="dfy-btn dfy-llm" data-act="llm">' + ICON.brain + '复核</button>' : '';
    const hideBtn = v.level !== 'human' ? '<button class="dfy-btn dfy-hide" data-act="hide">' + ICON.hide + '隐藏</button>' : '';
    const okBtn = v.level !== 'human' ? '<button class="dfy-btn dfy-ok" data-act="ok">标记人类</button>' : '';
    return `<span class="dfy-tag">${label} ${v.score}%${ai}</span>${hideBtn}${llmBtn}${okBtn}`;
  }

  function tipHTML(a) {
    const v = a.verdict;
    const title = v.level === 'fish' ? DFY.icon('bot', 16, 2) + 'AI 账号检测' : v.level === 'suspect' ? DFY.icon('question', 16, 2) + '疑似 AI 账号' : DFY.icon('check', 16, 2.2) + '人工确认 / 正常账号';
    const lis = v.reasons
      .slice(0, 7)
      .map((r) => `<li><span>${esc(r.why)}</span><b class="${r.w < 0 ? 'neg' : ''}">${r.w > 0 ? '+' : ''}${r.w}</b></li>`)
      .join('');
    const llm = a.llm ? `<div class="llm"><i>${DFY.icon('brain', 13)}DeepSeek 复核 · AI 概率 ${a.llm.ai}%${a.llm.cached ? '（缓存）' : ''}</i>${esc(a.llm.reason)}</div>` : '';
    return `<h4 class="${v.level}">${title} · ${v.score}%</h4><div class="who">@${esc(a.acc.uname)} · Lv${a.acc.level}${v.offline != null && a.llm ? ` · 离线 ${v.offline}%` : ''}</div><ul>${lis || '<li><span>未命中明显 AI 特征</span></li>'}</ul>${llm}`;
  }

  function decorate(el, isReply, a) {
    const p = partsOf(el, isReply);
    if (!p) return;
    const v = a.verdict;
    const show = v.level !== 'human' || (a.llm && DFY.settings.llmEnabled);
    p.host.setAttribute('dfy-level', v.level);
    p.host.toggleAttribute('dfy-reply', !!isReply);
    let b = p.root.querySelector('.dfy-b');
    if (!show) {
      if (b) b.remove();
      return;
    }
    ensureStyle(p.root);
    const sig = `${v.level}|${v.score}|${!!a.llm}|${DFY.settings.llmEnabled}`;
    if (b && b.dataset.sig === sig) return;
    if (!b) {
      const info = p.root.querySelector('bili-comment-user-info');
      if (!info) return;
      b = document.createElement('span');
      b.className = 'dfy-b';
      info.after(b);
      b.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]');
        if (!act) return;
        e.stopPropagation();
        e.preventDefault();
        const acc = accOfEl(el);
        if (act.dataset.act === 'hide') C.hide(el, acc);
        if (act.dataset.act === 'ok') C.markHuman(acc);
        if (act.dataset.act === 'llm') C.llmJudge([acc], true);
      });
      const tag = () => b.querySelector('.dfy-tag');
      b.addEventListener('mouseover', (e) => {
        if (!tag() || (e.target !== tag() && !tag().contains(e.target))) return;
        const r = tag().getBoundingClientRect();
        const acc = accOfEl(el);
        if (acc) DFY.ui.tip(true, r.left, r.bottom - 6, tipHTML(acc));
      });
      b.addEventListener('mouseout', () => DFY.ui.tip(false));
    }
    b.dataset.l = v.level;
    b.dataset.sig = sig;
    b.innerHTML = badgeHTML(a);
  }

  function foldBarOf(el) {
    const ph = el.previousElementSibling;
    return ph && ph.classList && ph.classList.contains('dfy-fold') ? ph : null;
  }

  function clearFold(el) {
    const ph = foldBarOf(el);
    if (ph) ph.remove();
    if (el.dataset.dfyFolded) {
      delete el.dataset.dfyFolded;
      if (!el.dataset.dfyAt && !el.dataset.dfyGone) el.style.display = '';
    }
  }

  function syncFoldBar(ph, el, a, collapsed) {
    const sig = `${collapsed ? 1 : 0}|${a.acc.uname}|${a.verdict.score}`;
    if (ph.dataset.sig === sig) return;
    ph.dataset.sig = sig;
    ph.innerHTML = `${collapsed ? '已折叠' : '已展开'} @${esc(a.acc.uname)} 的疑似 AI 评论（${a.verdict.score}%） <button style="all:unset;cursor:pointer;color:var(--brand_blue,#00aeec);margin-left:4px">${collapsed ? '展开' : '折叠'}</button>`;
    ph.querySelector('button').onclick = () => {
      const id = el.getAttribute('data-dfy-rpid');
      if (collapsed) {
        peeked.add(id);
        el.style.display = '';
        delete el.dataset.dfyFolded;
      } else {
        peeked.delete(id);
        el.dataset.dfyFolded = '1';
        el.style.display = 'none';
      }
      syncFoldBar(ph, el, a, !collapsed);
      C.render();
    };
  }

  function fold(el, a) {
    const id = el.getAttribute('data-dfy-rpid');
    const isExpanded = peeked.has(id);
    if (isExpanded) {
      if (el.dataset.dfyFolded) {
        el.style.display = '';
        delete el.dataset.dfyFolded;
      }
    } else if (!el.dataset.dfyFolded) {
      el.dataset.dfyFolded = '1';
      el.style.display = 'none';
    }
    let ph = foldBarOf(el);
    if (!ph) {
      ph = document.createElement('div');
      ph.className = 'dfy-fold';
      ph.setAttribute(
        'style',
        'margin:4px 0 4px ' + (el.tagName === 'BILI-COMMENT-REPLY-RENDERER' ? '0' : '80px') + ';font:13px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--text3,#9499a0)'
      );
      el.before(ph);
    }
    syncFoldBar(ph, el, a, !isExpanded);
  }

  /* ---------------- 渲染 ---------------- */
  let renderQueued = false;
  C.render = function () {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      doRender();
    });
  };
  let autoBusy = false;
  function doRender() {
    if (!DFY.settings || !DFY.settings.enabled) return;
    const s = DFY.settings;
    let fishEls = 0;
    const autoHide = [];
    const atOn = s.hideAtFish && !atPeek;
    const blockedNames = atOn ? new Set(Object.values(DFY.lists.block).map((b) => b.n)) : null;
    eachRenderer((el, isReply) => {
      const id = el.getAttribute('data-dfy-rpid');
      const it = id && items.get(id);
      if (!it) return;
      const a = accounts.get(it.mid);
      if (!a || !a.verdict) return;
      if (gone.has(id)) {
        if (el.style.display !== 'none') hideElement(el);
        return;
      }
      decorate(el, isReply, a);
      const at = atOn && a.verdict.level !== 'fish' ? atFlagged(it, blockedNames) : '';
      if (at && !el.dataset.dfyAt) {
        el.dataset.dfyAt = at;
        el.style.display = 'none';
        atHidden.add(id);
      } else if (!at && el.dataset.dfyAt) showAt(el);
      const shouldFold = a.verdict.level === 'fish' && !spared.has(it.mid) && s.mode !== 'auto' && (DFY.lists.block[it.mid] || s.mode === 'fold');
      if (shouldFold) fold(el, a);
      else clearFold(el);
      if (a.verdict.level === 'fish') {
        if (!el.dataset.dfyFolded) fishEls++;
        if (spared.has(it.mid)) return;
        if (s.mode === 'auto') autoHide.push(el);
      }
    });
    C.fishCount = fishEls;
    if (autoHide.length && !autoBusy) {
      autoBusy = true;
      hideBatch(autoHide, { recordNote: true }).finally(() => (autoBusy = false));
    }
    note.render();
  }

  /* ---------------- 操作 ---------------- */
  async function addBlock(a) {
    await DFY.store.patch('blocklist', (b) => {
      b[a.acc.mid] = { n: a.acc.uname, a: a.acc.avatar, t: Date.now(), s: a.verdict ? a.verdict.score : 0 };
    });
    DFY.lists.block[a.acc.mid] = { n: a.acc.uname, a: a.acc.avatar, t: Date.now(), s: a.verdict ? a.verdict.score : 0 };
  }

  /** 隐藏指定账号在本页的全部评论并加入屏蔽名单 */
  C.hide = async function (el, a) {
    if (!a) return;
    const id = el.getAttribute('data-dfy-rpid');
    if (gone.has(id)) return;
    DFY.ui.tip(false);
    const all = [];
    eachRenderer((e2) => {
      const id2 = e2.getAttribute('data-dfy-rpid');
      const it2 = id2 && items.get(id2);
      if (it2 && it2.mid === a.acc.mid && !gone.has(id2)) all.push(e2);
    });
    const targets = all.length ? all : [el];
    const wasBlocked = !!DFY.lists.block[a.acc.mid];
    const res = await hideBatch(targets, { recordNote: true });
    if (!res.count) return;
    DFY.ui.toast({
      icon: 'hide',
      title: res.count > 1 ? `已隐藏 @${a.acc.uname} 的 ${res.count} 条评论` : `已隐藏 @${a.acc.uname} 的评论`,
      desc: '已加入屏蔽名单，后续将自动折叠或隐藏',
      ms: 4500,
      action: { label: '撤销', run: () => restore(res.els, a, wasBlocked, res.chars) },
    });
  };
  C.kick = C.hide;

  async function restore(els, a, wasBlocked, chars) {
    spared.add(a.acc.mid);
    const elSet = new Set(els);
    note.hiddenEls = note.hiddenEls.filter((x) => !elSet.has(x));
    note.chars = Math.max(0, note.chars - chars);
    for (const e of els) {
      const id = e.getAttribute('data-dfy-rpid');
      gone.delete(id);
      peeked.add(id);
      e.style.display = '';
      delete e.dataset.dfyGone;
    }
    if (!wasBlocked) {
      await DFY.store.patch('blocklist', (b) => {
        delete b[a.acc.mid];
      });
      delete DFY.lists.block[a.acc.mid];
      note.added = note.added.filter((m) => m !== a.acc.mid);
    }
    await DFY.recordHide(-els.length, -chars);
    note.render();
    C.rejudgeAll();
  }

  C.markHuman = async function (a) {
    if (!a) return;
    await DFY.store.patch('whitelist', (w) => {
      w[a.acc.mid] = { n: a.acc.uname, t: Date.now() };
    });
    await DFY.store.patch('blocklist', (b) => {
      delete b[a.acc.mid];
    });
    DFY.lists.white[a.acc.mid] = { n: a.acc.uname };
    delete DFY.lists.block[a.acc.mid];
    judge(a);
    DFY.ui.tip(false);
    DFY.ui.toast({ icon: 'check', tone: 'ok', title: `已将 @${a.acc.uname} 加入白名单`, desc: '后续不再标记该账号' });
    C.render();
  };

  /** 一键隐藏当前页所有已识别的 AI 评论 */
  C.clean = async function (opt = {}) {
    const targets = [];
    eachRenderer((el) => {
      const id = el.getAttribute('data-dfy-rpid');
      if (!id || gone.has(id)) return;
      if (el.style.display === 'none' && !el.dataset.dfyFolded) return;
      if (!DFY.isFishEl(el)) return;
      const a = accOfEl(el);
      if (a && spared.has(a.acc.mid)) return;
      targets.push(el);
    });
    if (!targets.length) {
      if (!opt.auto) DFY.ui.toast({ icon: 'check', tone: 'ok', title: '当前页面无可隐藏的 AI 评论' });
      return;
    }
    const res = await hideBatch(targets, { recordNote: true });
    if (res.count) {
      await DFY.bump('cleans');
      DFY.ui.toast({
        icon: 'filter',
        title: `已隐藏 ${res.count} 条 AI 评论`,
        desc: '可在评论区上方点击「全部显示」撤销',
        ms: 3800,
      });
    }
  };
  C.snap = C.clean;

  C.rescan = function () {
    window.postMessage({ source: 'dfy-iso', type: 'rescan' }, '*');
    setTimeout(() => {
      C.rejudgeAll();
      const n = C.fishCount || 0;
      DFY.ui.toast({
        icon: 'refresh',
        tone: n ? '' : 'ok',
        title: n ? `扫描完成，发现 ${n} 条 AI 评论` : '扫描完成，未发现异常评论',
      });
    }, 600);
  };

  /* ---------------- DeepSeek 复核 ---------------- */
  let llmTimer = 0;
  const llmDone = new Set();
  function queueLLM() {
    const s = DFY.settings;
    if (!s.llmEnabled || !s.llmKey || !s.llmAuto || !DFY.canLLM) return;
    clearTimeout(llmTimer);
    llmTimer = setTimeout(() => {
      const list = [...accounts.values()].filter(
        (a) => a.verdict && !a.llm && !llmDone.has(a.acc.mid) && !DFY.lists.white[a.acc.mid] && !DFY.lists.block[a.acc.mid] && a.verdict.offline >= 20 && a.verdict.offline < 85
      );
      if (list.length) C.llmJudge(list.slice(0, 8), false);
    }, 1500);
  }

  C.llmJudge = async function (list, manual) {
    const s = DFY.settings;
    if (!s.llmEnabled || !s.llmKey || !DFY.canLLM) {
      if (manual) DFY.ui.toast({ icon: 'alert', tone: 'danger', title: '未配置 DeepSeek API Key', desc: '请在扩展设置中填写密钥并开启复核' });
      return;
    }
    list = list.filter(Boolean);
    if (!list.length) {
      if (manual) DFY.ui.toast({ icon: 'check', tone: 'ok', title: '当前页面没有需要复核的疑似账号' });
      return;
    }
    for (const a of list) llmDone.add(a.acc.mid);
    if (manual) DFY.ui.toast({ icon: 'brain', title: `正在调用 DeepSeek 复核 ${list.length} 个账号...`, ms: 2500 });
    const payload = list.map((a) => ({
      id: a.acc.mid,
      name: a.acc.uname,
      level: a.acc.level,
      sign: (a.acc.sign || '').slice(0, 80),
      offline: a.verdict ? a.verdict.offline : null,
      hints: a.verdict ? a.verdict.reasons.slice(0, 4).map((r) => r.why) : [],
      comments: textsOf(a)
        .slice(0, 3)
        .map((i) => i.text.slice(0, 220)),
    }));
    const res = await DFY.callBg({ type: 'llm-judge', items: payload, model: s.llmModel });
    if (!res || !res.ok) {
      if (manual) DFY.ui.toast({ icon: 'alert', tone: 'danger', title: 'DeepSeek 复核失败', desc: (res && res.error) || '请稍后重试' });
      return;
    }
    let flipped = 0;
    for (const r of res.results || []) {
      const a = accounts.get(String(r.id));
      if (!a) continue;
      const before = a.verdict && a.verdict.level;
      a.llm = { ai: Math.max(0, Math.min(100, +r.ai || 0)), reason: r.reason || '' };
      DFY.memory.llmPut(a.acc.mid, a.llm.ai, a.llm.reason);
      judge(a);
      if (before !== a.verdict.level) flipped++;
    }
    DFY.bump('llmCalls');
    C.render();
    if (manual) {
      DFY.ui.toast({
        icon: 'brain',
        tone: 'ok',
        title: `DeepSeek 复核完成（${list.length} 个账号）`,
        desc: flipped ? `其中 ${flipped} 个账号判定结果已更新` : '判定结果无变更',
      });
    }
  };

  C.llmPage = function () {
    const list = [...accounts.values()].filter((a) => a.verdict && !DFY.lists.white[a.acc.mid] && a.verdict.offline >= 15).sort((x, y) => y.verdict.offline - x.verdict.offline);
    C.llmJudge(list.slice(0, 15), true);
  };

  C.hasComments = () => !!document.querySelector('bili-comments');
  C.stats = () => {
    let suspect = 0;
    for (const a of accounts.values()) if (a.verdict && a.verdict.level === 'suspect') suspect++;
    return { accounts: accounts.size, items: items.size, fish: C.fishCount || 0, suspect, hidden: gone.size, atHidden: atHidden.size };
  };
})();
