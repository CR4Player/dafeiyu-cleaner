/* 空间主页检测：账号资料 + 投稿频率 + 头像色相 +（可选）DeepSeek 复核 */
(function () {
  const DFY = (globalThis.DFY = globalThis.DFY || {});
  const S = (DFY.space = {});
  const esc = (s) => DFY.esc(s);

  S.midFromUrl = function (u) {
    try {
      const url = new URL(u || location.href);
      if (url.hostname !== 'space.bilibili.com') return '';
      const m = url.pathname.match(/\/(\d{2,})(?:\/|$)/);
      return m ? m[1] : '';
    } catch (e) {
      return '';
    }
  };

  async function getJSON(url) {
    try {
      const r = await fetch(url, { credentials: 'include' });
      return await r.json();
    } catch (e) {
      return null;
    }
  }

  function daysAgo(t) {
    const d = Math.floor((Date.now() - t) / 86400000);
    return d <= 0 ? '今天' : d === 1 ? '昨天' : `${d} 天前`;
  }

  function fmtNum(n) {
    n = +n || 0;
    return n >= 10000 ? (n / 10000).toFixed(1) + '万' : String(n);
  }

  /** 拉取空间公开资料并进行离线检测 */
  S.inspect = async function (mid) {
    const [card, arc] = await Promise.all([
      getJSON(`https://api.bilibili.com/x/web-interface/card?mid=${mid}&photo=false`),
      getJSON(`https://api.bilibili.com/x/series/recArchivesByKeywords?mid=${mid}&keywords=&ps=30&pn=1&orderby=pubdate`),
    ]);
    const c = card && card.code === 0 && card.data ? card.data.card : null;
    if (!c) return null;
    const prof = {
      mid,
      uname: c.name,
      avatar: c.face,
      sign: c.sign || '',
      level: (c.level_info && c.level_info.current_level) || 0,
      verify: c.official_verify ? c.official_verify.type : -1,
      verifyDesc: (c.official_verify && c.official_verify.desc) || '',
      fans: card.data.follower || c.fans || 0,
      archives: card.data.archive_count || 0,
      videos: ((arc && arc.code === 0 && arc.data && arc.data.archives) || []).map((v) => ({ title: v.title, t: v.pubdate || v.ctime })),
    };
    prof.avatarBlue = await DFY.avatarBlue(prof.avatar);
    const base = DFY.scoreAccount(prof);
    let s = base.score;
    const reasons = base.reasons.slice();
    const now = Date.now() / 1000;
    const recent = prof.videos.filter((v) => now - v.t < 14 * 86400);
    if (recent.length) {
      const first = Math.min(...recent.map((v) => v.t));
      const days = Math.max(1, (now - first) / 86400);
      const perDay = recent.length / days;
      if (perDay >= 3) {
        s += 25;
        reasons.push({ w: 25, why: `近期投稿频率异常高（日均 ${perDay.toFixed(1)} 条）` });
      } else if (perDay >= 0.9 && recent.length >= 4) {
        s += 12;
        reasons.push({ w: 12, why: `近两周发布 ${recent.length} 条投稿，更新频次较高` });
      }
    }
    if (prof.videos.length >= 3) {
      const aiTitles = prof.videos.filter((v) => /deep\s*seek|鲸鱼娘|大肥鱼|白饭|\bAI\b|AIGC|大模型|本鲸/i.test(v.title)).length;
      const ratio = aiTitles / prof.videos.length;
      if (ratio >= 0.4) {
        s += 12;
        reasons.push({ w: 12, why: `${Math.round(ratio * 100)}% 的投稿标题含 AI 相关关键词` });
      }
      const series = prof.videos.filter((v) => /【?Day\s*\d+|第\s*\d+\s*天|\bD\d+\b/i.test(v.title)).length;
      if (series >= 3) {
        s += 8;
        reasons.push({ w: 8, why: '存在「Day N」系列化日更模式' });
      }
    }
    if (prof.level <= 2 && prof.fans >= 10000) {
      s += 6;
      reasons.push({ w: 6, why: `低等级账号（Lv${prof.level}）但粉丝数达 ${fmtNum(prof.fans)}` });
    }
    if (prof.verify === 0 || prof.verify === 1) reasons.push({ w: 0, why: `官方认证：${prof.verifyDesc}` });
    const score = Math.max(0, Math.min(99, Math.round(s)));
    return { prof, score, offline: score, reasons: reasons.filter((r) => r.w !== 0 || r.why.startsWith('官方认证')).sort((a, b) => b.w - a.w) };
  };

  /* ---------------- 检测报告卡片 ---------------- */
  let card = null, pill = null, current = null, currentState = {}, expanded = false;
  let spaceGen = 0;

  S.teardown = function () {
    spaceGen++;
    if (card) {
      card.remove();
      card = null;
    }
    if (pill) {
      pill.remove();
      pill = null;
    }
    current = null;
    currentState = {};
    expanded = false;
  };

  function levelInfo(score) {
    const lv = DFY.levelOf(score, DFY.settings.threshold);
    return {
      lv,
      label: lv === 'fish' ? '高概率 AI 账号' : lv === 'suspect' ? '疑似 AI 账号' : '正常账号',
    };
  }

  function render(r, state = {}) {
    const p = r.prof;
    const info = levelInfo(r.score);
    const blocked = DFY.lists.block[p.mid];
    const white = DFY.lists.white[p.mid];
    const ev = r.reasons
      .slice(0, 8)
      .map((x) => `<li><span>${esc(x.why)}</span><b class="${x.w < 0 ? 'neg' : ''}">${x.w ? (x.w > 0 ? '+' : '') + x.w : ''}</b></li>`)
      .join('');
    const canLLM = DFY.settings.llmEnabled && DFY.settings.llmKey && DFY.canLLM;
    const llm = r.llm
      ? `<div class="llm"><div class="t">${DFY.icon('brain', 13)}DeepSeek 复核 · AI 概率 ${r.llm.ai}%</div>${esc(r.llm.reason)}</div>`
      : state.llmLoading
        ? `<div class="llm"><div class="t">${DFY.icon('brain', 13)}DeepSeek 复核中...</div>正在分析账号资料与近期投稿</div>`
        : '';
    const btns = [];
    if (blocked) btns.push('<button class="btn ghost" data-a="unblock">' + DFY.icon('undo', 13) + '移出屏蔽名单</button>');
    else if (info.lv !== 'human') btns.push('<button class="btn danger" data-a="block">' + DFY.icon('hide', 13) + '加入屏蔽名单</button>');
    if (canLLM && !r.llm && !state.llmLoading) btns.push('<button class="btn primary" data-a="llm">' + DFY.icon('brain', 13) + 'DeepSeek 复核</button>');
    if (!canLLM) btns.push('<button class="btn ghost" data-a="cfg">' + DFY.icon('brain', 13) + '配置复核</button>');
    if (!white && info.lv !== 'human') btns.push('<button class="btn ghost" data-a="white">' + DFY.icon('check', 13) + '标记人类</button>');
    if (info.lv === 'human' && !blocked) btns.push('<button class="btn ghost" data-a="block">' + DFY.icon('hide', 13) + '手动屏蔽</button>');

    const statusCls = blocked ? 'fish' : info.lv;
    const statusText = blocked ? '已屏蔽' : info.label;

    return `
<div class="top">
  <div class="top-title"><b>${DFY.icon('shield', 15, 2.2)}账号 AI 特征检测</b><small>UID ${esc(p.mid)}</small></div>
  <div class="top-acts"><button data-a="min" title="收起">${DFY.icon('minus', 14, 2.2)}</button><button data-a="close" title="关闭">${DFY.icon('close', 14, 2.2)}</button></div>
</div>
<div class="body">
  ${blocked ? `<div class="notice">${DFY.icon('hide', 14)}已于 ${daysAgo(blocked.t)} 加入屏蔽名单，其评论将自动处理</div>` : ''}
  <div class="who">
    <img class="ava" src="${esc((p.avatar || '').replace(/^http:/, 'https:'))}@132w_132h.webp" referrerpolicy="no-referrer" alt="">
    <div class="who-info">
      <div class="name-row"><span class="name">${esc(p.uname)}</span><span class="status-tag ${statusCls}">${statusText}</span></div>
      <div class="meta">Lv${p.level} · ${fmtNum(p.fans)} 粉丝 · ${p.archives} 投稿</div>
      <div class="meta" title="${esc(p.sign)}">${esc(p.sign || '无个人签名')}</div>
    </div>
  </div>
  <div class="gauge-wrap">
    <div class="gauge-head"><span>综合 AI 特征评分</span><b>${r.score}%</b></div>
    <div class="gauge"><i style="width:${r.score}%"></i></div>
  </div>
  <ul class="ev">${ev || '<li><span>未命中明显 AI 特征</span></li>'}</ul>
  ${llm}
  <div class="btns">${btns.join('')}</div>
</div>`;
  }

  function mountCard(r, state) {
    if (!DFY.ui.root) DFY.ui.mount();
    if (!card) {
      card = document.createElement('div');
      card.className = 'verdict';
      DFY.ui.root.querySelector('.wrap').appendChild(card);
      card.addEventListener('click', onClick);
    }
    const lv = DFY.lists.block[r.prof.mid] ? 'fish' : levelInfo(r.score).lv;
    card.className = 'verdict ' + lv;
    card.style.display = '';
    card.innerHTML = render(r, state);
    if (pill) pill.style.display = 'none';
  }

  function showPill(r, state = {}) {
    if (!DFY.ui.root) DFY.ui.mount();
    if (!pill) {
      pill = document.createElement('button');
      pill.className = 'btn pill';
      pill.title = '点击展开账号 AI 特征检测面板';
      DFY.ui.root.querySelector('.wrap').appendChild(pill);
      pill.onclick = () => {
        if (!current) return;
        expanded = true;
        mountCard(current, currentState);
      };
    }
    const blocked = DFY.lists.block[r.prof.mid];
    const info = levelInfo(r.score);
    pill.innerHTML = `${DFY.icon('shield', 14, 2.2)}${blocked ? '已屏蔽' : info.label} · ${r.score}%${state.llmLoading ? ' · 复核中' : ''}`;
    pill.style.display = '';
    if (card) card.style.display = 'none';
  }

  function syncView(r, state = {}) {
    currentState = state;
    if (expanded) mountCard(r, state);
    else showPill(r, state);
  }

  async function onClick(e) {
    const a = e.target.closest('[data-a]');
    if (!a || !current) return;
    const act = a.dataset.a;
    const p = current.prof;
    if (act === 'close' || act === 'min') {
      expanded = false;
      syncView(current, currentState);
    } else if (act === 'block') {
      await DFY.store.patch('blocklist', (b) => {
        b[p.mid] = { n: p.uname, a: p.avatar, t: Date.now(), s: current.score };
      });
      await DFY.store.patch('whitelist', (w) => {
        delete w[p.mid];
      });
      DFY.lists.block[p.mid] = { n: p.uname, a: p.avatar, t: Date.now(), s: current.score };
      delete DFY.lists.white[p.mid];
      await DFY.recordHide(1, 0);
      current.score = Math.max(current.score, 99);
      syncView(current, {});
      DFY.ui.toast({ icon: 'hide', title: `已将 @${p.uname} 加入屏蔽名单`, desc: '其在评论区的发言将自动处理' });
    } else if (act === 'unblock') {
      await DFY.store.patch('blocklist', (b) => {
        delete b[p.mid];
      });
      delete DFY.lists.block[p.mid];
      current.score = current.offline;
      syncView(current, {});
      DFY.ui.toast({ icon: 'undo', title: `已将 @${p.uname} 移出屏蔽名单` });
    } else if (act === 'white') {
      await DFY.store.patch('whitelist', (w) => {
        w[p.mid] = { n: p.uname, t: Date.now() };
      });
      await DFY.store.patch('blocklist', (b) => {
        delete b[p.mid];
      });
      DFY.lists.white[p.mid] = { n: p.uname };
      delete DFY.lists.block[p.mid];
      current.score = 0;
      current.reasons.unshift({ w: -99, why: '已加入白名单' });
      syncView(current, {});
      DFY.ui.toast({ icon: 'check', tone: 'ok', title: `已将 @${p.uname} 加入白名单` });
    } else if (act === 'llm') {
      S.llm(current);
    } else if (act === 'cfg') {
      DFY.callBg({ type: 'open-options' });
    }
  }

  S.llm = async function (r) {
    const gen = spaceGen;
    if (current !== r) return;
    syncView(r, { llmLoading: true });
    const res = await DFY.callBg({
      type: 'llm-space',
      model: DFY.settings.llmModel,
      vision: DFY.settings.llmVision,
      profile: {
        name: r.prof.uname,
        level: r.prof.level,
        sign: r.prof.sign,
        fans: r.prof.fans,
        archives: r.prof.archives,
        verify: r.prof.verifyDesc,
        recentTitles: r.prof.videos.slice(0, 12).map((v) => v.title),
        avatar: r.prof.avatar,
      },
    });
    if (gen !== spaceGen || current !== r) return;
    if (!res || !res.ok) {
      if (expanded) {
        DFY.ui.toast({ icon: 'alert', tone: 'danger', title: 'DeepSeek 复核失败', desc: (res && res.error) || '请稍后重试' });
      }
      syncView(r, {});
      return;
    }
    const j = res.result || {};
    r.llm = { ai: Math.max(0, Math.min(100, +j.ai || 0)), reason: j.reason || '' };
    if (j.avatar != null) r.reasons.push({ w: 0, why: `头像分析：${j.avatar}` });
    r.score = DFY.lists.white[r.prof.mid] ? 0 : Math.round(r.offline * 0.3 + r.llm.ai * 0.7);
    DFY.bump('llmCalls');
    syncView(r, {});
  };

  S.run = async function (force, expand = false) {
    const mid = S.midFromUrl();
    if (!mid) return;
    if (!force && current && current.prof.mid === mid) return;
    const gen = ++spaceGen;
    expanded = !!expand;
    if (card) {
      card.remove();
      card = null;
    }
    if (pill) pill.style.display = 'none';
    const r = await S.inspect(mid);
    if (!r || gen !== spaceGen) return;
    if (DFY.lists.white[mid]) {
      r.score = 0;
      r.reasons.unshift({ w: -99, why: '已加入白名单' });
    }
    current = r;
    syncView(r, {});
    DFY.bump('verdicts');
    const s = DFY.settings;
    if (s.llmEnabled && s.llmKey && s.llmAuto && DFY.canLLM && r.score >= 20 && r.score < 85 && !DFY.lists.white[mid]) {
      S.llm(r);
    }
  };

  S.show = function () {
    const mid = S.midFromUrl();
    expanded = true;
    if (current && current.prof.mid === mid) {
      syncView(current, currentState);
    } else {
      S.run(true, true);
    }
  };
})();
