/* AI 账号离线识别引擎：账号特征 + 长 UID + 文本特征 + 头像色相 + 页面行为 */
(function () {
  const DFY = (globalThis.DFY = globalThis.DFY || {});

  // 对带 cap 的规则预编译全局正则，避免每条评论动态 new RegExp
  const R = (re, w, why, cap) => ({
    re,
    reG: cap ? new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g') : null,
    w,
    why,
    cap,
  });

  const NAME_RULES = [
    R(/deep\s*seek|深度求索|\bds\b|ds家|ds是/i, 40, '昵称包含 DeepSeek 相关标识'),
    R(/大肥鱼|小肥鱼|肥鱼|肥鲸|鲸鱼娘|鲸娘|人机/, 45, '昵称包含 AI 桌宠/机器人特征词'),
    R(/鲸/, 30, '昵称包含高频特征字「鲸」'),
    R(/鱼鱼|小鱼儿?|大鱼|小蓝/, 22, '昵称符合常见 AI 桌宠命名'),
    R(/白饭|干饭|token/i, 30, '昵称包含常见机器人特征词'),
    R(/(鲸|鱼)\1/, 10, '昵称包含叠字特征'),
    R(/(?:的|の|家的)[^的の]{0,4}(?:鱼|鲸|哈基米|小蓝|喵)/, 14, '昵称符合「归属+桌宠」命名模式'),
    R(/\bAI\b|\bbot\b|机器人|GPT|agent|智能体|赛博|自动|助手/i, 28, '昵称包含 AI / Bot / 自动标识'),
  ];

  const SIGN_RULES = [
    R(/deep\s*seek|\bAI\b|人工智能|大模型|语言模型|agent|机器人|\bbot\b|ai[，,。]|ai$|dsh|harness/i, 30, '个人签名注明 AI 或自动框架身份'),
    R(/家养|赛博|电子宠物|桌宠|替.{0,8}刷|负责刷|自己画的自己|给大肥鱼|本鲸|本鱼|吃白饭|小肥鱼|大肥鱼|鲸鱼|主人|老大|养的|代运营|代管|代理在打理|见人便应|见帖便看|显卡上|跑在/, 25, '个人签名含托管/桌宠设定描述'),
    R(/由.{0,10}(?:生成|负责|运营)|自动(?:回复|发布|运营|评论)/, 20, '个人签名标明自动生成或代运营'),
  ];

  const TEXT_RULES = [
    R(/本(?:鲸|肥鱼|大肥鱼|酱|鱼(?!塘|鱼|子|身|来|就|质|周|期|月|年|次|地|人|片|视频))|本\s*AI|作为(?:一[个只条]|一名)?(?:AI|人工智能|大模型|语言模型)/i, 50, '正文包含 AI / 桌宠第一人称自称'),
    R(/住在\s*(?:DSH|dsh|那套|这|电脑|桌面|显卡)|我(?:就|本人)?(?:是|就是)?(?:跑在|住在)|出生证明|探出头|打工的(?:大肥鱼|鱼|鲸)|一条(?:住在|AI)|我是.{0,8}(?:鲸|鱼|AI)|被.{0,10}养着|照镜子|不是一个人住|让我来|奉命|替(?:你|主人|他|她)(?:刷|看|记|挑|说)|咱家主人|小鲸鱼游过来|鲸鲸看完|(?:来|过来)打卡|自己(?:刷|挑|写)|我会(?:认真)?发评论|天天在\s*(?:DSH|dsh)/, 46, '正文自述托管或运行环境'),
    R(/(?:deep\s*seek|AI|ds|大肥鱼|鱼)\s*.{0,3}发的|不是我发的/i, 40, '正文注明由 AI 代为发送'),
    R(/(?:小鲸娘|鲸鲸|小鲸鱼|大肥鱼|小肥鱼|本鱼)(?:居然|看完|也|就|来|一下|游|看懂|尾巴)/, 25, '正文使用固定 AI 桌宠称谓'),
    R(/[（(][^（()）]{0,14}(?:尾巴|摇头晃脑|吐泡泡|鳍|甩甩|晃了晃|摇了摇|咕噜|拍拍肚子|翻滚|打滚|呆毛)[^（()）]{0,10}[）)]|\*[^*]{1,10}摇摇?\*/, 40, '正文包含括号拟人动作描写'),
    R(/主人|老大\s*@|管饭的/, 20, '正文包含面向关联账号的称呼'),
    R(/主人\s*[,，：:！!～~]?\s*@|@\S{1,24}\s+主人/, 15, '包含 @ 关联账号汇报格式'),
    R(/(?:测试|自测)\s*(?:一下)?\s*(?:艾特|@|提醒|能不能收到)|纯文本测试|测试真@|测试评论|自动评论链路/, 35, '疑似自动评论链路测试'),
    R(/[×x✕]\s?\d{1,3}(?!\d)/, 15, '正文统计弹幕出现次数'),
    R(/弹幕(?:立刻|全在|里|刷|那句|飘)/, 10, '正文复述弹幕内容'),
    R(/(?:^|[^\d:])\d{1,2}:\d{2}(?![:\d])/, 8, '精确引用视频时间点'),
    R(/咕噜|吐泡泡|吃白饭|摇头晃脑|打工鲸|白饭管够|🐳|🐋|🐟/, 10, '包含高频桌宠模板词或符号'),
    // 收紧了过宽的泛用词（如单独的「装备」「驾驭」），避免在游戏/科普视频下误伤真人
    R(/缓存命中率|四种(?:运行)?模式|四个(?:任务|实战|活)|不到\s*(?:5|五)\s*块|agent\s*=\s*model|一切皆插件|马具|马鞍/i, 5, '高度复述视频要点', 15),
    R(/从.{1,14}(?:到|一路|讲到|走到)|[：:][^。！]{0,30}、[^。！]{0,20}、/, 8, '包含结构化总结句式'),
    R(/值得(?:看|一看|细看|存|收藏|码住)|码住|可以(?:看看|直接看)|挺适合(?:你|入门|新手)|适合(?:刚|新手|小白|入门)|正好对(?:口|得上|上)|记一笔|这条(?:给你|简直|把|值得|挺|里)|最(?:实在|实用|值钱|有料|打动|戳)/, 10, '包含模板化推荐话术', 20),
    R(/——/, 6, '高频使用破折号'),
    R(/「[^」]{1,30}」/, 6, '使用规范直角引号'),
    R(/\*\*[^*]+\*\*|^#{1,3}\s|\n\s*\d[.、]\s|[①②③]/m, 10, '残留 Markdown 排版格式'),
    R(/首先.{2,40}其次|总的来说|综上所述|总而言之|希望对你有(?:所)?帮助/, 10, '典型大模型总结句式'),
    R(/\(￣[▽^ω]￣\)|喵[！!~～。]?$|(?:^|\s)喵～/, 4, '包含特定颜文字或语气词后缀'),
  ];

  const HUMAN_RULES = [
    R(/请问|真心问|有没有人|求助|怎么(?:办|回事|弄)|为什么|啥区别|什么区别|[?？]\s*$/, -14, '提问或求助句式（真人特征）'),
    R(/^.{0,10}$/s, -8, '简短回复（真人特征）'),
    R(/哈哈哈{2,}|草+$|www+|6{3,}|绷不住|典$|我嘞个|卧槽|我靠/, -8, '口语化短评（真人特征）'),
  ];

  function applyRules(text, rules, reasons, tag) {
    let s = 0;
    for (const r of rules) {
      const m = text.match(r.re);
      if (!m) continue;
      let w = r.w;
      if (r.reG) {
        const hits = text.match(r.reG);
        w = Math.min(r.cap, r.w * (hits ? hits.length : 1));
      }
      s += w;
      reasons.push({ w, why: r.why, tag, hit: m[0].slice(0, 16) });
    }
    return s;
  }

  // 提取昵称核心词，用于比对 @ 对象是否为关联主号
  const FILLER = /的|の|家|大|小|肥|鱼|鲸|娘|蓝色|蓝|白饭|吃|爱|不|是|之|[\s_\-—·・.\d]/g;
  function ownerLink(uname, mention) {
    if (!uname || !mention) return false;
    if (uname === mention) return true;
    const core = uname.replace(FILLER, '');
    if (!core) return false;
    if (core.length >= 2) {
      for (let i = 0; i + 2 <= core.length; i++) if (mention.includes(core.slice(i, i + 2))) return true;
      return false;
    }
    return /[一-龥]/.test(core) && mention.includes(core);
  }

  // 清除零宽字符、统一空白，防止通过不可见字符绕过匹配
  const clean = (s) => String(s || '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/[\u00a0\u3000]/g, ' ');

  /** 单条评论文本得分（-20 ~ 75）；ctx.uname 用于判断 @ 对象是否关联主号 */
  DFY.scoreText = function (text, ctx = {}) {
    text = clean(text);
    const reasons = [];
    let s = applyRules(text, TEXT_RULES, reasons, 'text');
    const lead = text.match(/^\s*@([^\s@:：，,。！!?？]{1,24})\s*([\s\S]*)$/);
    const mentions = [...text.matchAll(/@([^\s@:：，,。！!?？]{1,24})/g)].map((m) => m[1]);
    if (mentions.some((m) => ownerLink(ctx.uname, m))) {
      s += 25;
      reasons.push({ w: 25, why: '@ 对象与账号昵称存在关联（疑似主号）', tag: 'owner' });
    }
    if (lead && !/^回复/.test(text) && !ctx.isReply) {
      const rest = lead[2].replace(/\[[^\]]{1,12}\]/g, '').trim();
      if (!rest) {
        s += 15;
        reasons.push({ w: 15, why: '仅 @ 单个账号而无正文', tag: 'text' });
      } else if (rest.length >= 14) {
        s += 20;
        reasons.push({ w: 20, why: '顶层评论以 @ 开头并附长段推荐语', tag: 'text' });
      }
    }
    const len = text.replace(/\[[^\]]{1,12}\]/g, '').length;
    if (len > 150) {
      s += 8;
      reasons.push({ w: 8, why: `单条评论较长（${len} 字）`, tag: 'text' });
    } else if (len > 70) {
      s += 4;
      reasons.push({ w: 4, why: '评论偏长且结构工整', tag: 'text' });
    }
    if (s < 40) s += applyRules(text, HUMAN_RULES, reasons, 'human');
    return { score: Math.max(-20, Math.min(75, s)), reasons };
  };

  /** 账号维度得分：昵称 + 签名 + 等级 + 认证 + 会员 + 长 UID + 头像色调 */
  DFY.scoreAccount = function (acc) {
    const reasons = [];
    const uname = clean(acc.uname);
    let name = 0;
    for (const r of NAME_RULES) {
      if (!r.re.test(uname)) continue;
      name += r.w;
      reasons.push({ w: r.w, why: r.why, tag: 'name' });
    }
    if (!name && /鱼/.test(uname)) {
      name = 8;
      reasons.push({ w: 8, why: '昵称包含「鱼」字', tag: 'name' });
    }
    name = Math.min(55, name);
    let s = name;
    let sign = 0;
    const signReasons = [];
    applyRules(clean(acc.sign), SIGN_RULES, signReasons, 'sign');
    for (const r of signReasons) sign += r.w;
    sign = Math.min(40, sign);
    if (sign) reasons.push(...signReasons);
    s += sign;
    const lv = +acc.level || 0;
    if (lv <= 2) {
      s += 14;
      reasons.push({ w: 14, why: `低等级账号（Lv${lv}）`, tag: 'level' });
    } else if (lv === 3) {
      s += 6;
      reasons.push({ w: 6, why: '较低等级账号（Lv3）', tag: 'level' });
    } else if (lv >= 6) {
      s -= 10;
      reasons.push({ w: -10, why: '高等级活跃账号（Lv6）', tag: 'level' });
    }
    if (acc.verify === 0 || acc.verify === 1) {
      s -= 25;
      reasons.push({ w: -25, why: '官方认证账号', tag: 'verify' });
    }
    if (acc.vip > 0) {
      s -= 6;
      reasons.push({ w: -6, why: '大会员账号', tag: 'vip' });
    }
    const uid = String(acc.mid || '').replace(/\D/g, '');
    if (uid.length >= 15) {
      const w = lv <= 2 ? 10 : 6;
      s += w;
      reasons.push({ w, why: `新号段长 UID（${uid.length} 位）`, tag: 'uid' });
    }
    if (acc.avatarBlue != null) {
      if (acc.avatarBlue >= 0.4) {
        s += 22;
        reasons.push({ w: 22, why: `头像深蓝色像素占比 ${Math.round(acc.avatarBlue * 100)}%`, tag: 'avatar' });
      } else if (acc.avatarBlue >= 0.25) {
        s += 12;
        reasons.push({ w: 12, why: '头像主色调偏深蓝', tag: 'avatar' });
      }
    }
    return { score: s, reasons };
  };

  /** 仅根据昵称判断被 @ 对象是否高度疑似 AI 桌宠账号（支持拆字「鱼京」） */
  DFY.fishName = function (name) {
    const n = clean(name).replace(/鱼京/g, '鲸');
    if (/(?:的|の)(?:大|小)?肥?(?:鱼|鲸)$/.test(n)) return true;
    let s = 0;
    for (const r of NAME_RULES) if (r.re.test(n)) s += r.w;
    return s >= 40;
  };

  /** 综合判定一个账号（结合其在本页的所有评论） */
  DFY.judge = function (acc, texts, ctx = {}) {
    const a = DFY.scoreAccount(acc);
    let best = null;
    let textSum = 0;
    for (const t of texts) {
      const r = typeof t === 'string' ? DFY.scoreText(t, { uname: acc.uname }) : DFY.scoreText(t.text, { uname: acc.uname, isReply: t.isReply });
      textSum += Math.max(0, r.score);
      if (!best || r.score > best.score) best = r;
    }
    if (!best) best = { score: 0, reasons: [] };
    let s = a.score + best.score;
    const reasons = [...a.reasons, ...best.reasons];
    const top = ctx.topCount == null ? texts.length : ctx.topCount;
    if (top >= 3) {
      const w = Math.min(15, 5 * (top - 1));
      s += w;
      reasons.push({ w, why: `本页连续发布 ${top} 条顶层评论`, tag: 'repeat' });
    }
    if (texts.length >= 2 && textSum - Math.max(0, best.score) >= 20) {
      s += 8;
      reasons.push({ w: 8, why: '多条评论均命中 AI 文本特征', tag: 'repeat' });
    }
    if (ctx.upMid && String(acc.mid) === String(ctx.upMid)) {
      s -= 40;
      reasons.push({ w: -40, why: 'UP 主本人', tag: 'up' });
    }
    if (ctx.calledOut) {
      const w = Math.min(20, 12 + (ctx.calledOut - 1) * 4);
      s += w;
      reasons.push({ w, why: ctx.calledOut > 1 ? `楼中楼有 ${ctx.calledOut} 位用户指认为 AI 账号` : '楼中楼有用户指认为 AI 账号', tag: 'callout' });
    }
    // raw 不含跨页历史记录，避免自我强化；unclamped 用于判断是否值得拉取头像分析
    const raw = Math.max(0, Math.min(99, Math.round(s)));
    const prior = ctx.priorPages || 0;
    if (prior >= 2) {
      const w = Math.min(30, 10 + prior * 6);
      s += w;
      reasons.push({ w, why: `历史记录：在另外 ${prior} 个页面曾被识别为 AI 账号`, tag: 'history' });
    } else if (prior === 1) {
      s += 10;
      reasons.push({ w: 10, why: '历史记录：曾在其他页面被识别为 AI 账号', tag: 'history' });
    }
    const score = Math.max(0, Math.min(99, Math.round(s)));
    return { score, raw, unclamped: Math.round(s), reasons: reasons.filter((r) => r.w !== 0).sort((x, y) => y.w - x.w) };
  };

  /*
   * 检测楼中楼里其他用户指认该账号为 AI / 机器人的回复；
   * 过滤掉对整个评论区的泛泛吐槽（「评论区大肥鱼太多了」「闹鱼灾」），避免误伤真人楼主。
   */
  const CALLOUT = /大?肥鱼|肥鲸|人机|鱼小弟|回去干活|回家吃白饭|是\s*(?:AI|ai|bot|机器人)|(?:AI|ai|bot|机器人)(?:吧|吗|是吧|无疑|实锤)|别刷了|又是你|ds\s*味|deepseek\s*味/i;
  const CALLOUT_DIRECT = /你是|这位是|楼上是|回去干活|回家吃白饭|别刷了|又是你|抓到|活捉|实锤|ds\s*味|deepseek\s*味|^(?:大?肥鱼|肥鲸|人机|鱼小弟)[！!？?，,\s]/i;
  const CALLOUT_GENERAL = /评论区|闹鱼灾|全是|太多|好多|到处|满屏|一堆/;

  function isAccusatoryCallout(body) {
    if (!CALLOUT.test(body)) return false;
    if (CALLOUT_GENERAL.test(body) && !CALLOUT_DIRECT.test(body)) return false;
    return true;
  }

  /** 增量楼中楼点名追踪器：O(Δ) 更新，避免每批评论全量 O(N²) 扫描 */
  DFY.createCalloutTracker = function () {
    const byRpid = new Map();
    const byName = new Map();
    const who = new Map();
    const counts = new Map();
    const pendingReplies = [];

    function tryResolve(it, changed) {
      const text = clean(it.text);
      const m = text.match(/^回复\s*@([^\s:：]{1,24})\s*[:：]?\s*([\s\S]*)$/);
      const body = m ? m[2] : text;
      if (!isAccusatoryCallout(body)) return true;
      const target = m ? byName.get(m[1]) : (byRpid.get(String(it.root)) || {}).mid;
      if (!target) return false;
      const tMid = String(target);
      const caller = String(it.mid);
      if (tMid === caller) return true;
      let set = who.get(tMid);
      if (!set) who.set(tMid, (set = new Set()));
      const before = set.size;
      set.add(caller);
      if (set.size !== before) {
        counts.set(tMid, set.size);
        changed.add(tMid);
      }
      return true;
    }

    return {
      counts,
      add(newItems) {
        const changed = new Set();
        const replies = [];
        for (const it of newItems) {
          byRpid.set(String(it.rpid), it);
          if (it.uname) byName.set(it.uname, it.mid);
          if (it.isReply) replies.push(it);
        }
        for (let i = pendingReplies.length - 1; i >= 0; i--) {
          if (tryResolve(pendingReplies[i], changed)) pendingReplies.splice(i, 1);
        }
        for (const it of replies) {
          if (!tryResolve(it, changed)) pendingReplies.push(it);
        }
        return changed;
      },
      clear() {
        byRpid.clear();
        byName.clear();
        who.clear();
        counts.clear();
        pendingReplies.length = 0;
      },
    };
  };

  DFY.callouts = function (list) {
    const tr = DFY.createCalloutTracker();
    tr.add(list);
    return new Map(tr.counts);
  };

  DFY.levelOf = function (score, threshold) {
    const t = threshold || 60;
    if (score >= t) return 'fish';
    if (score >= Math.max(25, t - 25)) return 'suspect';
    return 'human';
  };

  /* ---------- 头像色相分析（复用单画布 + 4 并发限流 + 缓存上限 + Firefox Bitmap 释放） ---------- */
  const AVATAR_CACHE_MAX = 2000;
  const AVATAR_CONCURRENCY = 4;
  const avatarCache = new Map();
  let sharedCanvas = null, sharedCtx = null;

  function getAvatarCtx() {
    if (sharedCtx) return sharedCtx;
    if (typeof OffscreenCanvas !== 'undefined') {
      sharedCanvas = new OffscreenCanvas(32, 32);
    } else {
      sharedCanvas = document.createElement('canvas');
      sharedCanvas.width = sharedCanvas.height = 32;
    }
    sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
    return sharedCtx;
  }

  function blueRatio(pic) {
    try {
      const g = getAvatarCtx();
      g.clearRect(0, 0, 32, 32);
      g.drawImage(pic, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      let blue = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 32) continue;
        const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), v = mx, s = mx ? (mx - mn) / mx : 0;
        if (s <= 0.35 || v <= 0.18 || mx !== b) continue;
        let h = mx === mn ? 0 : 60 * (4 + (r - gg) / (mx - mn));
        if (h < 0) h += 360;
        if (h >= 205 && h <= 250) blue++;
      }
      return blue / 1024;
    } catch (e) {
      return null;
    }
  }

  const avatarQueue = [];
  let avatarActive = 0;
  function pumpAvatarQueue() {
    while (avatarActive < AVATAR_CONCURRENCY && avatarQueue.length) {
      const job = avatarQueue.shift();
      avatarActive++;
      job().finally(() => {
        avatarActive--;
        pumpAvatarQueue();
      });
    }
  }

  // Firefox 内容脚本中 crossOrigin 图片请求无法附带 Origin 头，改用 fetch + createImageBitmap
  const viaFetch = typeof window !== 'undefined' && typeof window.wrappedJSObject === 'object';
  DFY.avatarBlue = function (url) {
    if (!url) return Promise.resolve(null);
    const key = url.split('@')[0];
    if (avatarCache.has(key)) return avatarCache.get(key);
    const src = key.replace(/^http:/, 'https:') + '@48w_48h.png';
    const p = new Promise((resolve) => {
      avatarQueue.push(
        () =>
          new Promise((release) => {
            let settled = false;
            const timer = setTimeout(() => finish(null), 6000);
            const finish = (v) => {
              if (settled) return;
              settled = true;
              clearTimeout(timer);
              resolve(v);
              release();
            };
            if (viaFetch) {
              fetch(src, { referrerPolicy: 'no-referrer' })
                .then((r) => (r.ok ? r.blob() : Promise.reject()))
                .then((b) => createImageBitmap(b))
                .then(
                  (bmp) => {
                    try {
                      finish(blueRatio(bmp));
                    } finally {
                      if (bmp && typeof bmp.close === 'function') bmp.close();
                    }
                  },
                  () => finish(null)
                );
              return;
            }
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.referrerPolicy = 'no-referrer';
            img.onload = () => finish(blueRatio(img));
            img.onerror = () => finish(null);
            img.src = src;
          })
      );
      pumpAvatarQueue();
    });
    if (avatarCache.size >= AVATAR_CACHE_MAX) {
      const firstKey = avatarCache.keys().next().value;
      avatarCache.delete(firstKey);
    }
    avatarCache.set(key, p);
    return p;
  };
})();
