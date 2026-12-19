// AL-BIRJACHIM — Didox yig'uvchisi. Ishchi dasturi didox.uz kabinetida shu faylni ishga tushiradi.
// Vazifasi: hujjatlar jadvalini o'qib, KIRUVCHI hujjatlarni ro'yxat qilish (hamma turi: faktura, ishonchnoma, TTYu, akt...).
(() => {
  const S = { holat: 'ISHLAYAPTI', bosqich: '', korxona: '', hujjatlar: [], soni: 0, kiruvchi: 0, xato: '' };
  window.__DIDOX = S;
  const sl = (ms) => new Promise((r) => setTimeout(r, ms));
  const mat = (e) => (e ? e.innerText.replace(/\s+/g, ' ').trim() : '');
  const korxonaOl = () => {
    const n = document.querySelector('.company-info__name');
    const i = document.querySelector('.company-info__inn');
    return (mat(n) + (i ? ' ' + mat(i).replace(/\s/g, '') : '')).trim();
  };
  // Ustunlarni sarlavhadan topamiz — til yoki tartib o'zgarsa ham ishlaydi
  const ustunlar = () => {
    const tr = document.querySelector('table tr');
    const h = tr ? [...tr.children].map((c) => mat(c).toUpperCase()) : [];
    const top = (re) => h.findIndex((x) => re.test(x));
    return { holat: top(/ҲОЛАТИ|СОСТОЯНИ|STATUS/), tur: top(/ТУРИ|ТИП|TURI/), sana: top(/ЯНГИЛАНГАН|ОБНОВЛ/), kim: top(/КОНТРАГЕНТ/), raqam: top(/ҲУЖЖАТ РАҚАМИ|НОМЕР ДОКУМ/), summa: top(/ҚҚС БИЛАН СУММА|СУММА С НДС/), summa2: top(/ҚҚССИЗ СУММА|СУММА БЕЗ НДС/) };
  };
  const qatorlar = () => {
    const U = ustunlar(); const out = [];
    for (const tr of [...document.querySelectorAll('table tr')].slice(1)) {
      const td = [...tr.children]; if (td.length < 4) continue;
      const q = (i) => (i >= 0 && td[i] ? mat(td[i]) : '');
      const tur = q(U.tur); if (!tur) continue;
      const a = tr.querySelector('a[href]');
      out.push({ tur, kiruvchi: /кирув|входящ|kiruv/i.test(tur), holat: q(U.holat), kim: q(U.kim), raqam: q(U.raqam), sana: q(U.sana), summa: q(U.summa) || q(U.summa2), havola: a ? a.href : '' });
    }
    return out;
  };
  const kut = async (shart, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (shart()) return true; await sl(500); } return false; };
  (async () => {
    try {
      if (/login/i.test(location.pathname)) { S.holat = 'KIRISH_KERAK'; return; }
      S.bosqich = 'kabinet ochilmoqda';
      await kut(() => document.querySelector('table tr'), 40000);
      S.korxona = korxonaOl();
      if (!S.korxona) { S.holat = 'XATO'; S.xato = 'Korxona nomi topilmadi'; return; }
      S.bosqich = 'hujjatlar o\'qilmoqda';
      let h = [];
      for (let i = 0; i < 3; i++) { h = qatorlar(); if (h.length) break; await sl(2000); }
      S.hujjatlar = h; S.soni = h.length; S.kiruvchi = h.filter((x) => x.kiruvchi).length;
      S.holat = 'TAYYOR'; S.bosqich = '';
    } catch (e) { S.holat = 'XATO'; S.xato = String(e && e.message || e).slice(0, 200); }
  })();
})();
