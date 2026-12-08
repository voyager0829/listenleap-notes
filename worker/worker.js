// Cloudflare Worker：替網頁呼叫 Claude，API key 只存在 Cloudflare，不會出現在網頁或 GitHub。
//
// 在 Cloudflare 後台 → 這個 Worker → Settings → Variables and Secrets 設定：
//   ANTHROPIC_API_KEY  (Secret)  Anthropic API key
//   FIREBASE_API_KEY   (Text)    config.js 裡的 apiKey
//   ALLOWED_EMAILS     (Secret)  允許使用的 Gmail，用逗號分隔，例如 a@gmail.com,b@gmail.com
//   ALLOWED_ORIGINS    (Text)    https://你的帳號.github.io
//   MODEL              (Text，選填) 預設 claude-haiku-5-5

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const origins = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': origins.includes(origin) ? origin : (origins[0] || ''),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Vary': 'Origin'
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'method' }, 405, cors);

    // 1. 確認是允許名單裡的 Google 帳號（用 Firebase 登入憑證向 Google 查詢）
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'no token' }, 401, cors);
    const lookup = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token })
    });
    if (!lookup.ok) return json({ error: 'bad token' }, 401, cors);
    const user = (await lookup.json()).users?.[0];
    const allowed = (env.ALLOWED_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    if (!user || !user.emailVerified || !allowed.includes(String(user.email || '').toLowerCase())) return json({ error: 'forbidden' }, 403, cors);

    // 2. 整理輸入
    const body = await req.json().catch(() => ({}));
    const sentence = String(body.sentence || '').trim().slice(0, 600);
    if (!sentence) return json({ error: 'empty' }, 400, cors);
    const src = String(body.src || '未提供').slice(0, 100);
    const context = String(body.context || '日常生活或工作').slice(0, 40);

    const prompt = `你是英文聽力老師，學生是台灣人，正在用英文 Podcast 做精聽。請分析下面這句英文，只用繁體中文（台灣用語）回答，絕對不要用簡體字。
句子：${sentence}
出處：${src}
只回傳一個 JSON 物件，不要其他文字，鍵如下：
"zh": 自然的中文意思（一句）
"sounds": 這句裡容易聽不出來的連音、弱讀、吞音，用「原本 → 實際聽起來」列出，最多 4 項，用「；」分隔；沒有就給空字串
"phrase": 句中值得記的片語或用法與簡短解釋，最多 2 項；沒有就給空字串
"mine": 一個用到同樣片語或句型的英文例句，情境是「${context}」，後面括號附中文翻譯`;

    // 3. 呼叫 Claude
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.MODEL || 'claude-haiku-5-5', max_tokens: 900, messages: [{ role: 'user', content: prompt }] })
    });
    if (!r.ok) return json({ error: 'upstream', status: r.status }, 502, cors);
    const data = await r.json();
    const text = (data.content || []).map(c => c.text || '').join('');
    const m = text.match(/\{[\s\S]*\}/);
    try {
      const out = JSON.parse(m ? m[0] : text);
      const pick = k => (typeof out[k] === 'string' ? out[k] : Array.isArray(out[k]) ? out[k].join('；') : '');
      return json({ zh: pick('zh'), sounds: pick('sounds'), phrase: pick('phrase'), mine: pick('mine') }, 200, cors);
    } catch (e) {
      return json({ error: 'parse' }, 502, cors);
    }
  }
};

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}
