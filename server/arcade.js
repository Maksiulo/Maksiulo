/* Аркада на бесплатных монетах: плинко, курочка, колесо дня, лидеры.
   Монеты не покупаются и не обмениваются на звёзды или подарки — это не азартная игра на деньги. */
const crypto = require('crypto');
const C = require('../gifts/catalog.js');
const { pool, tx } = require('./db');
const { GameError } = require('./game');

const A = C.ARCADE;
const fail = (m, s) => { throw new GameError(m, s); };
const today = () => new Date().toISOString().slice(0, 10);
const rand = () => crypto.randomInt(0, 2 ** 32) / 2 ** 32;
function betOf(v) {
  const b = Number(v);
  if (!Number.isSafeInteger(b) || b < A.MIN_BET || b > A.MAX_BET) fail(`Ставка от ${A.MIN_BET} до ${A.MAX_BET} монет`);
  return b;
}
async function lock(c, uid) {
  const r = await c.query('SELECT * FROM users WHERE id = $1 FOR UPDATE', [uid]);
  if (!r.rowCount) fail('Пользователь не найден', 404);
  return r.rows[0];
}
async function coins(c, uid, delta, won = 0) {
  const r = await c.query('UPDATE users SET coins = coins + $2, coins_won = coins_won + $3 WHERE id = $1 AND coins + $2 >= 0 RETURNING coins', [uid, delta, won]);
  if (!r.rowCount) fail('Не хватает монет — забери бонус дня или крутани колесо', 402);
  if (won > 0) await c.query(`INSERT INTO arcade_week(week, user_id, won) VALUES ($1,$2,$3)
    ON CONFLICT (week, user_id) DO UPDATE SET won = arcade_week.won + EXCLUDED.won`, [C.weekKey(), uid, won]);
  return Number(r.rows[0].coins);
}
/* XP за игры с дневным лимитом, чтобы пропуск нельзя было «нафармить» */
async function gameXP(c, u) {
  const x = u.arcade_xp && u.arcade_xp.d === today() ? u.arcade_xp : { d: today(), n: 0 };
  if (x.n >= A.XP_DAY_CAP) return;
  x.n += A.XP_PER_GAME;
  await c.query('UPDATE users SET xp = xp + $2, arcade_xp = $3 WHERE id = $1', [u.id, A.XP_PER_GAME, x]);
}

/* Место игрока в турнире недели (1..), null если не играл */
async function placeOf(c, week, uid) {
  const me = (await c.query('SELECT won, prize_claimed FROM arcade_week WHERE week = $1 AND user_id = $2', [week, uid])).rows[0];
  if (!me || Number(me.won) <= 0) return { place: null, row: me };
  const r = await c.query('SELECT count(*) + 1 AS p FROM arcade_week WHERE week = $1 AND won > $2', [week, me.won]);
  return { place: Number(r.rows[0].p), row: me };
}
const prevWeek = () => C.weekKey(Date.now() - 7 * 864e5);

async function info(uid) {
  const week = C.weekKey();
  const [u, top, live, cur, prev] = await Promise.all([
    pool.query('SELECT id, coins, coins_won, coins_bonus, wheel_day, wheel_extra, ads FROM users WHERE id = $1', [uid]).then(r => r.rows[0]),
    pool.query(`SELECT u.id, u.first_name, w.won FROM arcade_week w JOIN users u ON u.id = w.user_id
                WHERE w.week = $1 AND w.won > 0 ORDER BY w.won DESC, w.user_id LIMIT 10`, [week]).then(r => r.rows),
    pool.query(`SELECT id, bet, risk, step FROM chicken WHERE user_id = $1 AND status = 'live'`, [uid]).then(r => r.rows[0]),
    placeOf(pool, week, uid),
    placeOf(pool, prevWeek(), uid),
  ]);
  const ends = new Date(week + 'T00:00:00Z').getTime() + 7 * 864e5;
  const prize = prev.place && prev.place <= C.TOURNEY_SPINS.length && !prev.row.prize_claimed ? { place: prev.place, spins: C.TOURNEY_SPINS[prev.place - 1] } : null;
  return {
    coins: Number(u.coins), won: cur.row ? Number(cur.row.won) : 0, rank: cur.place, endsAt: new Date(ends).toISOString(), prize,
    bonusReady: u.coins_bonus !== today(), wheelReady: u.wheel_day !== today() || u.wheel_extra > 0, wheelDaily: u.wheel_day !== today(),
    wheelExtra: u.wheel_extra, adBlock: AD_BLOCK || null, adsLeft: AD_BLOCK ? Math.max(0, C.ADS.SPINS_PER_DAY - adsToday(u).n) : 0,
    top: top.map(t => ({ name: t.first_name, won: Number(t.won), me: String(t.id) === String(uid) })),
    chicken: live ? { id: live.id, bet: Number(live.bet), risk: live.risk, step: live.step } : null,
  };
}
/* Приз за прошлую неделю: только спины колеса, один раз */
async function tourneyClaim(uid) {
  return tx(async c => {
    await lock(c, uid);
    const week = prevWeek(), p = await placeOf(c, week, uid);
    if (!p.place || p.place > C.TOURNEY_SPINS.length) fail('Призов за прошлую неделю нет');
    const r = await c.query('UPDATE arcade_week SET prize_claimed = true WHERE week = $1 AND user_id = $2 AND NOT prize_claimed', [week, uid]);
    if (!r.rowCount) fail('Приз уже получен');
    const spins = C.TOURNEY_SPINS[p.place - 1];
    await c.query('UPDATE users SET wheel_extra = wheel_extra + $2 WHERE id = $1', [uid, spins]);
    return { place: p.place, spins };
  });
}

async function bonus(uid) {
  return tx(async c => {
    const u = await lock(c, uid);
    if (u.coins_bonus === today()) fail('Бонус уже получен — приходи завтра');
    await c.query('UPDATE users SET coins_bonus = $2 WHERE id = $1', [uid, today()]);
    return { coins: await coins(c, uid, A.DAILY), got: A.DAILY };
  });
}

async function wheel(uid) {
  return tx(async c => {
    const u = await lock(c, uid);
    const daily = u.wheel_day !== today();
    if (!daily && u.wheel_extra < 1) fail('Колесо уже крутили сегодня');
    const total = A.WHEEL.reduce((s, x) => s + x.w, 0);
    let r = crypto.randomInt(total), i = 0;
    for (; i < A.WHEEL.length; i++) if ((r -= A.WHEEL[i].w) < 0) break;
    const seg = A.WHEEL[i];
    if (daily) await c.query('UPDATE users SET wheel_day = $2 WHERE id = $1', [uid, today()]);
    else await c.query('UPDATE users SET wheel_extra = wheel_extra - 1 WHERE id = $1', [uid]);
    return { index: i, got: seg.coins, coins: await coins(c, uid, seg.coins) };
  });
}

/* ---------- реклама за награду ----------
   ADSGRAM_BLOCK_ID — id блока «Reward» в кабинете AdsGram. Без него кнопка рекламы не показывается.
   Сервер выдаёт награду только после start → reward, не раньше MIN_WATCH_MS и не больше SPINS_PER_DAY в сутки:
   так спин нельзя «накрутить» запросами, даже если подделать ответ SDK. */
const AD_BLOCK = process.env.ADSGRAM_BLOCK_ID || '';
const MIN_WATCH_MS = Number(process.env.ADS_MIN_WATCH_MS || C.ADS.MIN_WATCH_MS);
const adsToday = u => (u.ads && u.ads.d === today() ? u.ads : { d: today(), n: 0 });
async function adStart(uid) {
  if (!AD_BLOCK) fail('Реклама не настроена', 404);
  return tx(async c => {
    const u = await lock(c, uid), a = adsToday(u);
    if (a.n >= C.ADS.SPINS_PER_DAY) fail('На сегодня рекламные спины закончились');
    await c.query('UPDATE users SET ads = $2 WHERE id = $1', [uid, { ...a, t: Date.now() }]);
    return { ok: true, left: C.ADS.SPINS_PER_DAY - a.n };
  });
}
async function adReward(uid) {
  if (!AD_BLOCK) fail('Реклама не настроена', 404);
  return tx(async c => {
    const u = await lock(c, uid), a = adsToday(u);
    if (!a.t || Date.now() - a.t < MIN_WATCH_MS) fail('Досмотри рекламу до конца');
    if (a.n >= C.ADS.SPINS_PER_DAY) fail('На сегодня рекламные спины закончились');
    const n = a.n + 1;
    const r = await c.query('UPDATE users SET ads = $2, wheel_extra = wheel_extra + 1 WHERE id = $1 RETURNING wheel_extra', [uid, { d: a.d, n }]);
    return { wheelExtra: r.rows[0].wheel_extra, adsLeft: C.ADS.SPINS_PER_DAY - n };
  });
}

async function plinko(uid, betIn, risk) {
  const table = A.PLINKO[risk] || fail('Неверный риск');
  const bet = betOf(betIn);
  return tx(async c => {
    const u = await lock(c, uid);
    await coins(c, uid, -bet);
    const path = Array.from({ length: A.PLINKO_ROWS }, () => crypto.randomInt(2));
    const slot = path.reduce((s, x) => s + x, 0), mult = table[slot];
    const win = Math.floor(bet * mult);
    const bal = await coins(c, uid, win, Math.max(0, win - bet));
    await gameXP(c, u);
    return { path, slot, mult, win, coins: bal };
  });
}

async function chickenStart(uid, betIn, risk) {
  if (!A.CHICKEN.risk[risk]) fail('Неверная сложность');
  const bet = betOf(betIn);
  return tx(async c => {
    const u = await lock(c, uid);
    const live = await c.query(`SELECT 1 FROM chicken WHERE user_id = $1 AND status = 'live'`, [uid]);
    if (live.rowCount) fail('Сначала закончи текущий забег');
    const bal = await coins(c, uid, -bet);
    const id = crypto.randomBytes(8).toString('hex');
    await c.query('INSERT INTO chicken(id, user_id, bet, risk) VALUES ($1,$2,$3,$4)', [id, uid, bet, risk]);
    await gameXP(c, u);
    return { id, bet, risk, step: 0, coins: bal };
  });
}
async function liveRun(c, uid) {
  const g = (await c.query(`SELECT * FROM chicken WHERE user_id = $1 AND status = 'live' FOR UPDATE`, [uid])).rows[0];
  if (!g) fail('Нет активного забега');
  return g;
}
async function chickenStep(uid) {
  return tx(async c => {
    const g = await liveRun(c, uid), p = A.CHICKEN.risk[g.risk];
    if (rand() >= p) {
      await c.query(`UPDATE chicken SET status = 'lost', step = step + 1 WHERE id = $1`, [g.id]);
      return { crashed: true, step: g.step + 1, win: 0 };
    }
    const step = g.step + 1;
    if (step >= A.CHICKEN.lanes) {
      const win = Math.floor(Number(g.bet) * C.chickenMult(step, p));
      await c.query(`UPDATE chicken SET status = 'won', step = $2 WHERE id = $1`, [g.id, step]);
      const bal = await coins(c, uid, win, Math.max(0, win - Number(g.bet)));
      return { crashed: false, step, finished: true, win, coins: bal };
    }
    await c.query('UPDATE chicken SET step = $2 WHERE id = $1', [g.id, step]);
    return { crashed: false, step, mult: C.chickenMult(step, p) };
  });
}
async function chickenCash(uid) {
  return tx(async c => {
    const g = await liveRun(c, uid);
    if (g.step === 0) fail('Сделай хотя бы один шаг');
    const win = Math.floor(Number(g.bet) * C.chickenMult(g.step, A.CHICKEN.risk[g.risk]));
    await c.query(`UPDATE chicken SET status = 'won' WHERE id = $1`, [g.id]);
    const bal = await coins(c, uid, win, Math.max(0, win - Number(g.bet)));
    return { win, step: g.step, coins: bal };
  });
}

module.exports = { info, tourneyClaim, bonus, wheel, adStart, adReward, plinko, chickenStart, chickenStep, chickenCash };
