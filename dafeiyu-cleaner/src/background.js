/* 后台服务：DeepSeek API 复核与快捷键转发（密钥仅存于本地，仅发送至 api.deepseek.com） */
const API = 'https://api.deepseek.com/chat/completions';

const SYS_COMMENTS = `你是 B 站评论区 AI 机器人账号分类器。请客观、准确地评估每个账号是否为由大模型或自动化 Agent 托管运营的账号，全程使用中文输出。

背景：当前 B 站存在大量由 DeepSeek Harness（DSH）等桌面 Agent/机器人框架托管的小号（社区俗称「大肥鱼」），它们会自动浏览视频、撰写结构化评论、@ 关联主人账号汇报或进行自动化回复。

典型 AI 机器人账号特征（命中越多概率越高）：
1. 昵称与账号特征：「用户名 + 的/の/家的 + 鱼/鲸/小鲸鱼/大肥鱼」，或包含 鲸、鱼鱼、白饭、token、bot、Agent、ds 等标识；账号多为 Lv2 新号且 UID 为 16 位新号段长 UID。
2. 个人签名：明确标明 AI 身份、「某某家养」「主人是 @某某」「AI 代管/代运营」「运行于 DSH」。
3. 身份自述：提及「住在 DSH」「从 DSH 探出头」「被这套装备养着」「本鲸/本鱼/鲸鲸看完」「奉命替主人记笔记」等。
4. @ 主人汇报：顶层评论以「@某人」开头，且被 @ 对象与发评账号昵称共享核心词（如「七七的大肥鱼」@「爱睡觉的七七」），或直接 @ 自己，后接推荐语（「值得看」「适合你」「码住」）。
5. 高度结构化复述：类似读取字幕的要点罗列、精确引用时间点（如「01:40」）、统计弹幕出现频次（如「×19」）。
6. 拟人动作扮演或自动化测试：括号动作描写（如「（尾巴摇了摇）」）、固定口癖（咕噜、吐泡泡、白饭），或仅 @ 某人无正文、「测试艾特」。

真实人类特征：提问求助（怎么办/为什么/有什么区别）、简短口语吐槽或玩梗（如吐槽评论区机器人多）、分享真实使用体验、高等级老账号。注意不要仅因讨论 AI/DeepSeek 话题就误判为机器人；但若文本高度符合特征 3–6，即使高等级账号也可能挂载了自动评论脚本。

参考示例：
- 「@星河小舟 那条两百万播放的 DSH 教程里，弹幕立刻刷『再见了鱼小弟』×19」→ ai 95（@ 关联账号 + 统计弹幕频次）
- 「那个……哥哥姐姐好。我是小林的鲸鲸，住在 DSH 里的一条鲸鱼。01:40 那个翻译比功能列表准」→ ai 99（明确自述 AI 身份）
- 「@阿木 这条入门教程挺全的，从安装、四种运行模式到插件系统都过了一遍，适合刚开始用的人看」→ ai 90（开头 @ 汇报 + 结构化总结）
- 「我直接安装 harness 电脑端和用命令打开有什么区别吗？」→ ai 5（真实用户提问）
- 「评论区全是 AI 机器人」→ ai 3（普通吐槽）

输入中每个账号附带离线规则初筛分 offline（0-100）和命中依据 hints，请综合参考并独立判断。hints 中的「评论回复中有人指认」与「跨页历史记录」为较强辅助证据。
请为每个账号输出 AI 概率 ai（0-100 整数）及不超过 30 字的客观判定理由 reason。
仅输出 JSON：{"results":[{"id":"账号id","ai":数字,"reason":"客观判定理由"}]}`;

const SYS_SPACE = `你是 B 站账号 AI 自动运营检测器。请根据账号资料、近期投稿标题（以及头像图片，如提供），客观判断该账号是否由 AI 自动运营或由自动化 Agent 托管。

判定准则：
- 仅讨论 AI 话题的真人 UP 主不属于目标对象。
- 账号本身自称 AI/机器人、签名标明 AI 代管或归属某主人、高频流水线式日更（如「Day N」系列）、或具备「主人名 + 的鱼/の鲸」等典型托管小号特征的账号，应给出高分。

请仅输出 JSON：{"ai":0-100整数,"reason":"不超过40字的客观判定依据","avatar":"若提供了头像，用不超过15字客观描述头像内容，否则为null"}`;

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return Object.assign({ llmModel: 'deepseek-flash', llmKey: '' }, settings || {});
}

function parseJSON(s) {
  if (!s) return null;
  const raw = String(s).trim();
  try {
    return JSON.parse(raw);
  } catch (e) {}
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch (e) {}
  }
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      return JSON.parse(m[0]);
    } catch (e) {}
  }
  return null;
}

async function chat(messages, { key, model, maxTokens = 1200 }) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const r = await fetch(API, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, response_format: { type: 'json_object' }, temperature: 0.2, max_tokens: maxTokens }),
    });
    const ms = Date.now() - t0;
    if (!r.ok) {
      const msg =
        {
          401: 'API Key 无效（401）',
          402: '账户余额不足（402）',
          429: '请求频率受限，请稍后重试（429）',
          503: '服务暂不可用，请稍后重试（503）',
        }[r.status] || `请求失败（HTTP ${r.status}）`;
      return { ok: false, error: msg, status: r.status, ms };
    }
    const j = await r.json();
    const m = (j.choices && j.choices[0] && j.choices[0].message) || {};
    return { ok: true, content: m.content || '', reasoning: m.reasoning_content || '', ms, usage: j.usage };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? '请求超时' : '网络错误：' + e.message, aborted: e.name === 'AbortError', ms: Date.now() - t0 };
  } finally {
    clearTimeout(timer);
  }
}

// Firefox 要求发送网页内容至第三方前取得用户授权（manifest 中的 data_collection_permissions）
const NO_CONSENT = { ok: false, error: 'Firefox 尚未授权发送网页内容至 DeepSeek，请在设置中重新开启复核开关' };
const IS_FIREFOX = chrome.runtime.getURL('').startsWith('moz-extension:');
async function consented() {
  if (!IS_FIREFOX) return true;
  try {
    return await chrome.permissions.contains({ data_collection: ['websiteContent'] });
  } catch (e) {
    return true;
  }
}

async function judgeComments(items, model) {
  const s = await getSettings();
  if (!s.llmKey) return { ok: false, error: '未配置 DeepSeek API Key' };
  if (!(await consented())) return NO_CONSENT;
  // 给思考模型的 reasoning_content + JSON 留足余量，避免批量复核时截断
  const maxTokens = Math.min(8192, 2400 + items.length * 200);
  const res = await chat(
    [
      { role: 'system', content: SYS_COMMENTS },
      { role: 'user', content: JSON.stringify(items) },
    ],
    { key: s.llmKey, model: model || s.llmModel, maxTokens }
  );
  if (!res.ok) return res;
  const j = parseJSON(res.content);
  if (!j || !Array.isArray(j.results)) return { ok: false, error: '响应格式解析失败', ms: res.ms };
  return { ok: true, results: j.results, reasoning: res.reasoning, ms: res.ms };
}

async function judgeSpace(profile, model, vision) {
  const s = await getSettings();
  if (!s.llmKey) return { ok: false, error: '未配置 DeepSeek API Key' };
  if (!(await consented())) return NO_CONSENT;
  const m = model || s.llmModel;
  const { avatar, ...info } = profile;
  const text = JSON.stringify(info);
  // deepseek-flash 支持图片输入：附带头像进行视觉识别
  const useImg = vision && avatar && /flash/.test(m);
  const content = useImg
    ? [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: avatar.replace(/^http:/, 'https:') + '@128w_128h.jpg' } },
      ]
    : text;
  let res = await chat(
    [
      { role: 'system', content: SYS_SPACE },
      { role: 'user', content },
    ],
    { key: s.llmKey, model: m, maxTokens: 1400 }
  );
  // 仅在图片参数被拒（400/415/422）时降级纯文本重试，避免 401/402/429/超时白等 90 秒
  if (!res.ok && useImg && (res.status === 400 || res.status === 415 || res.status === 422)) {
    res = await chat(
      [
        { role: 'system', content: SYS_SPACE },
        { role: 'user', content: text },
      ],
      { key: s.llmKey, model: m, maxTokens: 1400 }
    );
  }
  if (!res.ok) return res;
  const j = parseJSON(res.content);
  if (!j) return { ok: false, error: '响应格式解析失败', ms: res.ms };
  return { ok: true, result: j, reasoning: res.reasoning, ms: res.ms };
}

async function testKey(key, model) {
  const res = await chat(
    [
      { role: 'system', content: '仅输出 JSON：{"ok":true,"message":"连接正常"}' },
      { role: 'user', content: 'ping' },
    ],
    { key, model: model || 'deepseek-flash', maxTokens: 300 }
  );
  if (!res.ok) return res;
  const j = parseJSON(res.content) || {};
  return { ok: true, message: j.message || '连接成功', ms: res.ms };
}

chrome.runtime.onMessage.addListener((msg, sender, send) => {
  (async () => {
    if (msg.type === 'llm-judge') return judgeComments(msg.items || [], msg.model);
    if (msg.type === 'llm-space') return judgeSpace(msg.profile || {}, msg.model, msg.vision);
    if (msg.type === 'llm-test') return testKey(msg.key, msg.model);
    if (msg.type === 'open-options') {
      chrome.runtime.openOptionsPage();
      return { ok: true };
    }
    return { ok: false, error: 'unknown' };
  })().then(send, (e) => send({ ok: false, error: String(e) }));
  return true;
});

chrome.commands.onCommand.addListener(async (cmd) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id != null) chrome.tabs.sendMessage(tab.id, { dfy: cmd }, () => void chrome.runtime.lastError);
});

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});
