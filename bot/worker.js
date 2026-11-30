// Обработчик Telegram-бота «Ипотечное вкладбище» для Cloudflare Workers.
// Секреты и привязки задаются в настройках Worker (в коде их нет):
//   BOT_TOKEN      — токен бота от @BotFather (Secret)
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

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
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

export default {
  async fetch(request, env) {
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
