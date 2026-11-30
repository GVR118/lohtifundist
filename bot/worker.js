// Обработчик Telegram-бота «Ипотечное вкладбище» для Cloudflare Workers.
// Секреты и привязки задаются в настройках Worker (в коде их нет):
//   BOT_TOKEN      — токен бота от @BotFather (Secret). Если не задан — берётся из KV (ключ cfg:bot_token),
//                    куда его один раз сохраняет страница /setup?k=<WEBHOOK_SECRET>
//   WEBHOOK_SECRET — любая длинная случайная строка (Secret), её же передаём в setWebhook
//   ADMIN_ID       — ваш числовой Telegram ID (Variable), только ему доступна /stats
//   USERS          — KV namespace для подсчёта уникальных пользователей (Binding, необязательно)

const GAME_URL = 'https://gvr118.github.io/lohtifundist/';
const VIDEO_URL = 'https://gvr118.github.io/lohtifundist/assets/kak_igrat.mp4';

const WELCOME =
  '<b>Ипотечное вкладбище</b> — симулятор успешных инвестиций 🏚💸\n\n' +
  'Барабан выбирает, когда вы купили и когда продали. Угадайте, что заработало больше: ' +
  'квартира с арендой или скучный вклад. Реальные цены Москвы и ставки ЦБ за 20 лет.\n\n' +
  'Режим HARD: квартира, вклад, ипотека и доллары — расставьте по местам.\n\n' +
  'Радио 118 FM · @radio118FM';

const KEYBOARD = {
  inline_keyboard: [
    [{ text: '▶ Играть', web_app: { url: GAME_URL } }],
    [{ text: '🎬 Как играть (видео)', callback_data: 'howto' }],
  ],
};

async function botToken(env) {
  if (env.BOT_TOKEN) return env.BOT_TOKEN;
  if (!env.USERS) return '';
  if (env._tok === undefined) env._tok = (await env.USERS.get('cfg:bot_token')) || '';
  return env._tok;
}

async function tg(env, method, body, token) {
  const t = token || (await botToken(env));
  const r = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function remember(env, user) {
  if (!env.USERS || !user) return;
  const key = 'u:' + user.id;
  if (await env.USERS.get(key)) return;
  await env.USERS.put(key, JSON.stringify({ t: Date.now(), lang: user.language_code || '' }));
  const n = parseInt((await env.USERS.get('count')) || '0', 10) + 1;
  await env.USERS.put('count', String(n));
}

async function sendHowto(env, chatId) {
  await tg(env, 'sendVideo', {
    chat_id: chatId,
    video: VIDEO_URL,
    caption: 'Как играть — за минуту. Жмите «Играть», когда будете готовы 👇',
    reply_markup: { inline_keyboard: [[{ text: '▶ Играть', web_app: { url: GAME_URL } }]] },
  });
}

const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function page(body, status = 200) {
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Настройка бота</title><style>body{font:16px system-ui,sans-serif;max-width:560px;margin:40px auto;padding:0 16px}' +
      'input,button{font:inherit;padding:10px;width:100%;box-sizing:border-box;margin:6px 0}</style>' + body,
    { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } }
  );
}

function sameSecret(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// Одноразовая страница: GET показывает форму, POST проверяет токен (getMe), сохраняет в KV и ставит вебхук.
async function setup(request, env, url) {
  if (!env.WEBHOOK_SECRET || !sameSecret(url.searchParams.get('k') || '', env.WEBHOOK_SECRET))
    return new Response('not found', { status: 404 });
  if (!env.USERS) return page('<p>KV USERS не привязан.</p>', 500);
  if (await env.USERS.get('cfg:bot_token')) return page('<p>Бот уже настроен. Страница больше не работает.</p>', 410);

  if (request.method !== 'POST')
    return page(
      '<h2>Подключение бота</h2><form method="post"><label>Токен от @BotFather<input name="token" ' +
        'autocomplete="off" placeholder="123456:ABC..." required></label><button>Сохранить</button></form>'
    );

  const token = String((await request.formData()).get('token') || '').trim();
  if (!/^\d+:[\w-]{30,}$/.test(token)) return page('<p>Это не похоже на токен бота.</p><p><a href="">Назад</a></p>', 400);
  const me = await tg(env, 'getMe', {}, token);
  if (!me.ok) return page('<p>Telegram отклонил токен: ' + esc(me.description || 'ошибка') + '</p><p><a href="">Назад</a></p>', 400);

  const hook = await tg(env, 'setWebhook', {
    url: url.origin + '/',
    secret_token: env.WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'],
    drop_pending_updates: true,
  }, token);
  if (!hook.ok) return page('<p>setWebhook не удался: ' + esc(hook.description || 'ошибка') + '</p>', 502);

  await env.USERS.put('cfg:bot_token', token);
  return page('<h2>Готово ✅</h2><p>Бот @' + esc(me.result.username) + ' подключён, вебхук установлен. ' +
    'Напишите ему /start.</p><p>Эта страница отключена.</p>');
}

// Служебная проверка без раскрытия токена: getMe + getWebhookInfo; с &ping=1 шлёт приветствие админу.
async function status(env, url) {
  if (!env.WEBHOOK_SECRET || !sameSecret(url.searchParams.get('k') || '', env.WEBHOOK_SECRET))
    return new Response('not found', { status: 404 });
  if (!(await botToken(env))) return Response.json({ configured: false });
  const me = await tg(env, 'getMe', {});
  const wh = await tg(env, 'getWebhookInfo', {});
  const out = { configured: true, bot: me.result && me.result.username, webhook: wh.result };
  if (url.searchParams.get('ping') && env.ADMIN_ID) {
    const r = await tg(env, 'sendMessage', { chat_id: env.ADMIN_ID, text: WELCOME, parse_mode: 'HTML', reply_markup: KEYBOARD });
    out.ping = r.ok ? 'sent' : r.description;
  }
  return Response.json(out);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/setup') return setup(request, env, url);
    if (url.pathname === '/status') return status(env, url);
    if (request.method !== 'POST') return new Response('ok');
    if (env.WEBHOOK_SECRET && request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET)
      return new Response('forbidden', { status: 403 });

    const update = await request.json().catch(() => ({}));
    try {
      const msg = update.message;
      if (msg && msg.text) {
        const chatId = msg.chat.id;
        const text = msg.text.trim();
        await remember(env, msg.from);
        if (text.startsWith('/start')) {
          await tg(env, 'sendMessage', { chat_id: chatId, text: WELCOME, parse_mode: 'HTML', reply_markup: KEYBOARD });
        } else if (text.startsWith('/howto') || text.startsWith('/help')) {
          await sendHowto(env, chatId);
        } else if (text.startsWith('/stats') && String(msg.from.id) === String(env.ADMIN_ID)) {
          const n = env.USERS ? (await env.USERS.get('count')) || '0' : 'KV не подключён';
          await tg(env, 'sendMessage', { chat_id: chatId, text: `Уникальных пользователей бота: ${n}` });
        } else {
          await tg(env, 'sendMessage', { chat_id: chatId, text: 'Жмите «Играть» 👇', reply_markup: KEYBOARD });
        }
      }
      const cb = update.callback_query;
      if (cb) {
        await remember(env, cb.from);
        await tg(env, 'answerCallbackQuery', { callback_query_id: cb.id });
        if (cb.data === 'howto' && cb.message) await sendHowto(env, cb.message.chat.id);
      }
    } catch (e) {
      // Telegram повторяет запрос при ошибке — отвечаем 200, чтобы не зациклиться
    }
    return new Response('ok');
  },
};
