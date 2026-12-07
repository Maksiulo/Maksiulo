/* Демо-режим Glint: та же игра без сервера, данные — в браузере.
   Включается, когда приложение открыто не из бота (например, по ссылке GitHub Pages). */
(function () {
  const C = window.GLINT, KEY = 'glint.demo.v2';
  const rint = n => Math.floor(Math.random() * n);
  const wroll = arr => { let r = Math.random() * arr.reduce((s, x) => s + x.w, 0); for (let i = 0; i < arr.length; i++) if ((r -= arr[i].w) < 0) return i; return 0; };
  const id = () => Math.random().toString(36).slice(2, 10);
  const today = () => new Date().toISOString().slice(0, 10);
  const level = xp => Math.min(C.PASS_REWARDS.length, 1 + Math.floor(xp / C.XP_PER_LEVEL));
  const err = (m, status = 400) => { const e = new Error(m); e.status = status; throw e; };
  let num = 100;
  const mint = (model, tier) => ({ id: id(), model, tier, skin: wroll(C.SKINS), bd: wroll(C.BACKDROPS), sym: wroll(C.SYMBOLS), num: ++num + rint(900), status: 'owned' });
  const SELLERS = ['Алина', 'Kirill', 'Даша', 'max_k', 'Тимур', 'Sofia', 'Егор', 'nika'];
  function fresh() {
    const market = Array.from({ length: 12 }, () => {
      const g = mint(rint(8), wroll([{ w: 40 }, { w: 30 }, { w: 18 }, { w: 9 }, { w: 3 }]));
      g.price = Math.round(C.TIERS[g.tier].value * (0.8 + Math.random() * 0.6)); g.seller = SELLERS[rint(SELLERS.length)]; g.status = 'listed';
      return g;
    });
    return { balance: 1000, xp: 0, pass: false, passClaimed: [], streak: 0, last: null, q: { d: today(), claimed: [] }, items: [mint(rint(8), 0), mint(rint(8), 0), mint(rint(8), 0)], market,
      drop: { id: 1, title: 'Nova Orb Genesis', model: 0, tier: 1, price: 250, supply: 5000, minted: 1248, endsAt: new Date(Date.now() + 5 * 864e5).toISOString() }, volume: 184300 };
  }
  let S; try { S = JSON.parse(localStorage.getItem(KEY)) || fresh(); } catch (e) { S = fresh(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const q = () => (S.q.d === today() ? S.q : (S.q = { d: today(), claimed: [] }));
  const spend = n => { if (S.balance < n) err('Не хватает звёзд', 402); S.balance -= n; };
  const own = (gid, status = 'owned') => { const g = S.items.find(x => x.id === gid); if (!g) err('Это не твой подарок', 403); if (g.status !== status) err('Подарок сейчас недоступен'); return g; };
  const bump = k => { q()[k] = (q()[k] || 0) + 1; };
  const ar = () => (S.ar = S.ar || { coins: C.ARCADE.START, won: 0, bonus: null, wheel: null, run: null });
  const adsDay = () => (S.ar.ads && S.ar.ads.d === today() ? S.ar.ads : (S.ar.ads = { d: today(), n: 0 }));
  const arBet = v => { const b = Math.floor(Number(v)); if (!(b >= C.ARCADE.MIN_BET && b <= C.ARCADE.MAX_BET)) err(`Ставка от ${C.ARCADE.MIN_BET} до ${C.ARCADE.MAX_BET}`); if (b > S.ar.coins) err('Не хватает монет', 402); return b; };

  const routes = {
    'GET /api/me': () => ({
      user: { id: 'demo', name: 'Демо', balance: S.balance, xp: S.xp, level: level(S.xp), pass: S.pass, passClaimed: S.passClaimed, streak: S.streak, checkedToday: S.last === today(), starter: !S.starter, firstPurchase: !S.paid, rank: C.rankOf(S.xp), rankClaimed: S.rankClaimed || 0 },
      sets: C.SETS.map(x => ({ ...x, p: Math.min(x.n, C.setProgress(x.k, S.items)), claimed: (S.sets || []).includes(x.k) })),
      quests: C.QUESTS.map(x => ({ ...x, p: Math.min(q()[x.k] || 0, x.n), claimed: q().claimed.includes(x.k) })),
      items: [...S.items].sort((a, b) => b.tier - a.tier), drop: S.drop, volume24h: S.volume, season: 1, bot: '', payments: true, demo: true,
    }),
    'POST /api/checkin': () => {
      if (S.last === today()) err('Сегодня награда уже получена');
      const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      const day = S.last === y ? (S.streak % 7) + 1 : 1; S.streak = day; S.last = today();
      const rw = C.checkinReward(day); let gift = null;
      if (rw.stars) S.balance += rw.stars; if (rw.gift !== undefined) S.items.push(gift = mint(rint(8), rw.gift));
      S.xp += 20; return { day, stars: rw.stars || 0, gift };
    },
    'POST /api/quest': b => {
      const d = C.QUESTS.find(x => x.k === b.k); if (q().claimed.includes(b.k)) err('Уже получено'); if ((q()[b.k] || 0) < d.n) err('Сначала выполни задание');
      q().claimed.push(b.k); S.balance += d.r; S.xp += 60;
      const all = C.QUESTS.every(x => q().claimed.includes(x.k)); if (all) { ar(); S.ar.extra = (S.ar.extra || 0) + C.QUESTS_ALL_SPINS; }
      return { stars: d.r, spins: all ? C.QUESTS_ALL_SPINS : 0 };
    },
    'POST /api/drop/mint': () => {
      if (S.drop.minted >= S.drop.supply) err('Дроп закончился'); spend(S.drop.price); S.drop.minted++;
      const g = mint(S.drop.model, S.drop.tier); S.items.push(g); S.xp += 40; bump('mint'); return { gift: g };
    },
    'POST /api/forge': b => {
      const gs = (b.ids || []).map(x => own(x)); if (gs.length !== 3 || new Set(b.ids).size !== 3) err('Нужно ровно 3 разных подарка');
      const t = gs[0].tier; if (gs.some(g => g.tier !== t) || t >= 4) err('Подарки должны быть одной редкости');
      spend(C.FORGE_FEE[t]); S.items = S.items.filter(g => !b.ids.includes(g.id));
      const g = mint(rint(8), t + 1); S.items.push(g); S.xp += 80; bump('forge'); return { gift: g };
    },
    'GET /api/market': (b, url) => {
      const sort = new URLSearchParams(url.split('?')[1] || '').get('sort');
      const mine = S.items.filter(g => g.status === 'listed').map(g => ({ ...g, seller: 'Ты', mine: true }));
      return [...mine, ...S.market].sort((a, b) => sort === 'cheap' ? a.price - b.price : sort === 'rare' ? b.tier - a.tier || b.price - a.price : 0);
    },
    'POST /api/market/list': b => {
      const g = own(b.id), p = Math.floor(b.price); if (!(p >= 10)) err('Цена от 10 ★'); g.status = 'listed'; g.price = p;
      // В демо покупатель находится сам через 15 секунд
      setTimeout(() => { const x = S.items.find(y => y.id === g.id && y.status === 'listed'); if (!x) return; S.items = S.items.filter(y => y.id !== g.id); S.balance += x.price - Math.ceil(x.price * C.MARKET_FEE); S.volume += x.price; save(); window.GlintDemo.onEvent && window.GlintDemo.onEvent(`💰 ${SELLERS[rint(SELLERS.length)]} купил(а) твой лот за ★ ${x.price}`); }, 15000);
      return { ok: true };
    },
    'POST /api/market/unlist': b => { const g = own(b.id, 'listed'); g.status = 'owned'; delete g.price; return { ok: true }; },
    'POST /api/market/buy': b => {
      const i = S.market.findIndex(g => g.id === b.id); if (i < 0) err('Лот уже продан', 409);
      const g = S.market[i]; spend(g.price); S.market.splice(i, 1); S.volume += g.price;
      const n = { ...g, status: 'owned' }; delete n.price; delete n.seller; S.items.push(n); S.xp += 30; bump('buy'); return { gift: n };
    },
    'POST /api/gift/link': b => { const g = own(b.id); g.status = 'gifting'; S.xp += 50; bump('send'); return { code: id(), url: location.href.split('?')[0] }; },
    'POST /api/gift/cancel': b => { own(b.id, 'gifting').status = 'owned'; return { ok: true }; },
    'POST /api/gift/claim': () => err('В демо подарки по ссылке не принимаются'),
    'POST /api/set/claim': b => {
      const d = C.SETS.find(x => x.k === b.k) || err('Нет такой коллекции'); S.sets = S.sets || [];
      if (S.sets.includes(d.k)) err('Уже получено'); if (C.setProgress(d.k, S.items) < d.n) err('Коллекция ещё не собрана');
      S.sets.push(d.k); if (d.r.stars) S.balance += d.r.stars; if (d.r.spins) { ar(); S.ar.extra = (S.ar.extra || 0) + d.r.spins; } S.xp += 100;
      return { stars: d.r.stars || 0, spins: d.r.spins || 0 };
    },
    'POST /api/arcade/tourney/claim': () => err('Призов за прошлую неделю нет'),
    'POST /api/rank/claim': () => {
      const r = C.rankOf(S.xp), was = S.rankClaimed || 0; if (r <= was) err('Новых наград за ранг пока нет');
      const spins = C.RANKS.slice(was + 1, r + 1).reduce((s, x) => s + x.spins, 0); S.rankClaimed = r; ar(); S.ar.extra = (S.ar.extra || 0) + spins; return { rank: r, spins };
    },
    'POST /api/pass/buy': () => { if (S.pass) err('Пропуск уже активен'); spend(C.PASS_PRICE); S.pass = true; return { ok: true }; },
    'POST /api/pass/claim': b => {
      const r = C.PASS_REWARDS.find(x => x.lvl === b.lvl); if (!r || level(S.xp) < r.lvl || (r.prem && !S.pass) || S.passClaimed.includes(r.lvl)) err('Награда недоступна');
      S.passClaimed.push(r.lvl); let gift = null; if (r.stars) S.balance += r.stars; if (r.gift) S.items.push(gift = mint(r.gift.model, r.gift.tier));
      return { stars: r.stars || 0, gift };
    },
    'GET /api/arcade': () => { ar(); const ads = adsDay(); return { coins: S.ar.coins, won: S.ar.won, rank: S.ar.won ? 4 : null, bonusReady: S.ar.bonus !== today(), wheelReady: S.ar.wheel !== today() || S.ar.extra > 0,
      wheelDaily: S.ar.wheel !== today(), wheelExtra: S.ar.extra || 0, adBlock: 'demo', adsLeft: C.ADS.SPINS_PER_DAY - ads.n,
      endsAt: new Date(Date.parse(C.weekKey()) + 7 * 864e5).toISOString(), prize: null,
      top: [{ name: 'Kirill', won: 48200 }, { name: 'Алина', won: 31500 }, { name: 'nika', won: 12900 }, ...(S.ar.won ? [{ name: 'Ты', won: S.ar.won, me: true }] : [])], chicken: S.ar.run }; },
    'POST /api/arcade/bonus': () => { ar(); if (S.ar.bonus === today()) err('Бонус уже получен'); S.ar.bonus = today(); S.ar.coins += C.ARCADE.DAILY; return { coins: S.ar.coins, got: C.ARCADE.DAILY }; },
    'POST /api/arcade/ad/start': () => { ar(); if (adsDay().n >= C.ADS.SPINS_PER_DAY) err('На сегодня рекламные спины закончились'); return { ok: true }; },
    'POST /api/arcade/ad/reward': () => { ar(); const a = adsDay(); if (a.n >= C.ADS.SPINS_PER_DAY) err('На сегодня рекламные спины закончились'); a.n++; S.ar.extra = (S.ar.extra || 0) + 1; return { wheelExtra: S.ar.extra, adsLeft: C.ADS.SPINS_PER_DAY - a.n }; },
    'POST /api/arcade/wheel': () => { ar(); if (S.ar.wheel === today()) { if (!(S.ar.extra > 0)) err('Колесо уже крутили сегодня'); S.ar.extra--; } else S.ar.wheel = today(); const i = wroll(C.ARCADE.WHEEL); S.ar.coins += C.ARCADE.WHEEL[i].coins; return { index: i, got: C.ARCADE.WHEEL[i].coins, coins: S.ar.coins }; },
    'POST /api/arcade/plinko': b => {
      ar(); const bet = arBet(b.bet), t = C.ARCADE.PLINKO[b.risk] || err('Неверный риск');
      const path = Array.from({ length: C.ARCADE.PLINKO_ROWS }, () => rint(2)), slot = path.reduce((s, x) => s + x, 0), win = Math.floor(bet * t[slot]);
      S.ar.coins += win - bet; S.ar.won += Math.max(0, win - bet); return { path, slot, mult: t[slot], win, coins: S.ar.coins };
    },
    'POST /api/arcade/chicken/start': b => { ar(); if (S.ar.run) err('Сначала закончи текущий забег'); const bet = arBet(b.bet); if (!C.ARCADE.CHICKEN.risk[b.risk]) err('Неверная сложность'); S.ar.coins -= bet; S.ar.run = { id: id(), bet, risk: b.risk, step: 0 }; return { ...S.ar.run, coins: S.ar.coins }; },
    'POST /api/arcade/chicken/step': () => {
      ar(); const g = S.ar.run || err('Нет активного забега'), p = C.ARCADE.CHICKEN.risk[g.risk];
      if (Math.random() >= p) { S.ar.run = null; return { crashed: true, step: g.step + 1, win: 0 }; }
      g.step++;
      if (g.step >= C.ARCADE.CHICKEN.lanes) { const win = Math.floor(g.bet * C.chickenMult(g.step, p)); S.ar.coins += win; S.ar.won += win - g.bet; S.ar.run = null; return { crashed: false, step: g.step, finished: true, win, coins: S.ar.coins }; }
      return { crashed: false, step: g.step, mult: C.chickenMult(g.step, p) };
    },
    'POST /api/arcade/chicken/cash': () => {
      ar(); const g = S.ar.run || err('Нет активного забега'); if (!g.step) err('Сделай хотя бы один шаг');
      const win = Math.floor(g.bet * C.chickenMult(g.step, C.ARCADE.CHICKEN.risk[g.risk])); S.ar.coins += win; S.ar.won += Math.max(0, win - g.bet); S.ar.run = null; return { win, step: g.step, coins: S.ar.coins };
    },
    'POST /api/invoice': b => {
      if (b.pack === 'starter') {
        if (S.starter) err('Стартовый набор уже куплен'); S.starter = true; S.balance += C.STARTER.balance;
        const g = { ...mint(0, 0), ...C.STARTER.gift }; S.items.push(g); return { demoCredited: C.STARTER.balance, gift: g };
      }
      const p = C.PACKS.find(x => x.id === b.pack), x2 = S.paid ? 0 : p.stars; S.paid = true; S.balance += p.stars + p.bonus + x2; return { demoCredited: p.stars + p.bonus + x2 };
    },
  };

  window.GlintDemo = {
    async api(path, body) {
      await new Promise(r => setTimeout(r, 120));
      const key = `${body ? 'POST' : 'GET'} ${path.split('?')[0]}`;
      const fn = routes[key] || (() => err('Не найдено', 404));
      const out = fn(body || {}, path); save(); return JSON.parse(JSON.stringify(out));
    },
    reset() { S = fresh(); save(); },
  };
})();
