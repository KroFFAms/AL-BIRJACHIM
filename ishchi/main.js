// AL-BIRJACHIM Ishchi — 1-bosqich (lotlarni yig'ish) + 2-bosqich (taklif navbati)
// Firmalar bir marta ulanadi (har biri o'z alohida sessiyasida), keyin dastur ularning
// kabinetlaridan lotlarni o'zi yig'adi va AL-BIRJACHIM bazasiga yozadi.
// FAQAT O'QIYDI: taklif bermaydi, hech narsani tasdiqlamaydi.
const { app, BrowserWindow, ipcMain, Tray, Menu, nativeImage, net, dialog, Notification, safeStorage } = require('electron');
const { spawn } = require('child_process');
let autoUpdater = null; try { ({ autoUpdater } = require('electron-updater')); } catch (_) { /* dev rejimda yo'q bo'lishi mumkin */ }
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const zlib = require('zlib');

const BASE = 'https://kroffams.github.io/AL-BIRJACHIM/';
const PLAT = {
  xarid: { nom: 'xarid.uzex.uz', start: 'https://xarid.uzex.uz/provider/shop/rival-lots/0', host: /(^|\.)xarid\.uzex\.uz$/, ichi: /\/provider\//, js: 'yigish.js', st: '__BIRJA' },
  didox: { nom: 'didox.uz', start: 'https://didox.uz/documents/new?tab=all&page=1&limit=200', host: /^didox\.uz$/, ichi: /\/documents/, js: 'didox.js', st: '__DIDOX' },
  koop: { nom: 'cooperation.uz', start: 'https://cabinet.cooperation.uz/corporate/provider/e-shop/requests', host: /^cabinet\.cooperation\.uz$/, ichi: /e-shop\/requests/, js: 'koop.js', st: '__KOOP' },
};
// Brauzer sifatida ko'rinish (ba'zi saytlar "Electron" ni tanimaydi)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

// ---------- Sozlamalar ----------
let CFG_FILE;
let cfg = { firmalar: [], ses: '', har: 60, avto: true, autostart: true, akAvto: true, akVaqt: '09:00', akKun: 10, akOxirgi: '' };
function yukla() { try { cfg = Object.assign(cfg, JSON.parse(fs.readFileSync(CFG_FILE, 'utf8'))); } catch (_) { /* birinchi ishga tushish */ } }
function saqla() { try { fs.writeFileSync(CFG_FILE, JSON.stringify(cfg, null, 2)); } catch (e) { log('Sozlama saqlanmadi: ' + e.message); } }

// ---------- Jurnal ----------
const JURNAL = [];
function log(m) {
  const q = new Date().toLocaleString('ru-RU') + '  ' + m;
  JURNAL.push(q); if (JURNAL.length > 300) JURNAL.shift();
  send('jurnal', q);
}

let win = null, tray = null, ishlayapti = false, keyingi = 0, taymer = null, akIsh = false, akToxta = false, yangilaQol = false;
function send(ch, d) { try { if (win && !win.isDestroyed()) win.webContents.send(ch, d); } catch (_) { /* */ } }
function holatYubor() { send('holat', { versiya: app.getVersion(), firmalar: cfg.firmalar, ses: !!cfg.ses, har: cfg.har, avto: cfg.avto, autostart: cfg.autostart, ishlayapti, keyingi, akAvto: cfg.akAvto, akVaqt: cfg.akVaqt, akKun: cfg.akKun, akMass: !!cfg.akMass, bot: !!cfg.botToken, botChat: !!cfg.botChat, bux: !!(cfg.bux && cfg.bux.url && cfg.buxPw), buxEmail: (cfg.bux || {}).email || '', buxUrl: (cfg.bux || {}).url || '', kunlikYoq: !!cfg.kunlikYoq, kunlikVaqt: cfg.kunlikVaqt || '08:30', bankPapka: cfg.bankPapka || '', bankKorxona: cfg.bankKorxona || '', zaxJoy: cfg.zaxJoy || '', zaxManba: cfg.zaxManba || '', zaxVaqt: cfg.zaxVaqt || '22:00', zaxSon: +cfg.zaxSon || 7, zaxYoq: !!cfg.zaxYoq, zaxOxirgi: cfg.zaxOxirgi || '', akOxirgi: cfg.akOxirgi, akIsh, eimzo: Object.keys(cfg.eimzo || {}) }); }
function firma(id) { return cfg.firmalar.find((f) => f.id === id); }
function yangila(f, o) { Object.assign(f, o); saqla(); holatYubor(); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Sahifa qotib qolsa (masalan sayt alert oynasini chiqarsa) kutish cheksiz bo'lmasligi uchun — har so'rovga muddat
const kutib = (pr, ms, nom) => Promise.race([pr, new Promise((_, rj) => setTimeout(() => rj(new Error(nom)), ms))]);

// ---------- Firma oynasi (har firma — alohida sessiya: persist:<id>) ----------
const OYNA = {};
function firmaOynasi(f, korsat) {
  let w = OYNA[f.id];
  if (!w || w.isDestroyed()) {
    w = new BrowserWindow({
      width: 1300, height: 860, show: false, title: (f.nom || 'Firma') + ' — ' + PLAT[f.platforma].nom,
      autoHideMenuBar: true,
      webPreferences: { partition: 'persist:' + f.id, backgroundThrottling: false, contextIsolation: true, sandbox: true },
    });
    w.webContents.setUserAgent(UA);
    // Sayt alert/confirm oynasi chiqarsa, oyna butunlay qotib qoladi va robot javob kutib to'xtab qoladi —
    // shuning uchun har sahifada ular o'chiriladi, «sahifadan chiqasizmi?» so'rovi esa avtomatik tasdiqlanadi.
    w.webContents.on('dom-ready', () => { w.webContents.executeJavaScript('window.alert=function(){};window.confirm=function(){return true};window.prompt=function(){return null};1').catch(() => {}); });
    w.webContents.on('will-prevent-unload', (e) => e.preventDefault());
    w.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); w.hide(); } });
    OYNA[f.id] = w;
  }
  if (korsat) { w.show(); w.focus(); }
  return w;
}
async function ochish(w, url) {
  try { await kutib(w.loadURL(url), 60e3, 'sahifa yuklanmadi'); } catch (_) { /* sahifa yo'naltirsa yoki qotsa ham davom etamiz */ }
  await sleep(2500);
}
function ichkaridami(f, w) {
  try { const u = new URL(w.webContents.getURL()); const p = PLAT[f.platforma]; return p.host.test(u.host) && p.ichi.test(u.pathname) && !/login|auth|signin/i.test(u.href); } catch (_) { return false; }
}

// ---------- 🤖 Avtomatik kirish: id.uzex.uz sahifasida firmaning kalitini ro'yxatdan tanlab «Кириш» bosadi ----------
// E-IMZO parolini parolBoshla() yozuvchisi kiritadi (saqlangan bo'lsa). Kalit firma nomi bo'yicha tanlanadi.
// Kirish sahifasida ishlaydigan funksiya (firma oynasiga matn sifatida yuboriladi). Kalitlar ro'yxati virtual (ekranda 2–3 tasi),
// shuning uchun oxirigacha aylantirib hammasi o'qiladi. Tanlash: muddati o'tmagan «Юридическое лицо» kaliti —
// MChJ uchun «Организация» nomi bo'yicha, YaTT uchun egasining F.I.Sh. bo'yicha. Ikki xil kalit teng mos kelsa — tanlanmaydi.
async function __kalitTanla(nom, inn) {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms)); const vis = (e) => e && e.offsetParent !== null;
  // Didox kirish sahifasi: kalit ro'yxati boshqacha ko'rinishda (certs-trigger)
  const dinn = String(inn || '').replace(/\D/g, '');
  const cert = [...document.querySelectorAll('[class*=certs-trigger]')].find(vis);
  if (cert) {
    if (!dinn) return 'INN_YOQ (didox uchun INN kerak)';
    cert.click(); await sl(2000);
    let el = null;
    for (let i = 0; i < 20 && !el; i++) {
      el = [...document.querySelectorAll('li,div,button,a,[class*=option],[class*=item],[class*=cert]')]
        .filter((e) => vis(e) && e.children.length <= 4 && e.textContent.replace(/\s/g, '').includes(dinn) && e.textContent.length < 400)
        .sort((a, b) => a.textContent.length - b.textContent.length)[0];
      if (!el) await sl(1000);
    }
    if (!el) return 'INN_MOS_YOQ: ' + dinn + ' — didox kalitlari ro\'yxatida topilmadi';
    const nat = el.textContent.replace(/\s+/g, ' ').trim().slice(0, 70);
    el.click(); await sl(1500);
    let b = null;
    for (let i = 0; i < 10 && !b; i++) { b = [...document.querySelectorAll('button,a')].find((x) => vis(x) && !x.disabled && /^(Кириш|Kirish|Войти|Вход|Login)$/i.test(x.textContent.trim())); if (!b) await sl(500); }
    if (!b) return 'TUGMA_YOQ';
    b.click(); return 'OK: ' + nat + ' (didox, INN ' + dinn + ')';
  }
  // Kalit ro'yxati: avval «ключ» yozuvi bor ro'yxat qidiriladi; topilmasa sahifadagi har qanday ro'yxat sinab ko'riladi
  const royxatlar = () => {
    const a = [...document.querySelectorAll('nz-select')].filter((n) => vis(n) && /ключ|kalit|key|сертификат/i.test(n.textContent));
    const b = [...document.querySelectorAll('nz-select,.ant-select')].filter((n) => vis(n) && !a.includes(n));
    return a.concat(b);
  };
  const ochilganmi = () => [...document.querySelectorAll('.ant-select-item-option')].some((o) => /сертификат|ИНН|ПИНФЛ|СТИР|ЖШШИР|STIR|JSHSHIR/i.test(o.textContent));
  let ns = null, vp = null;
  for (let i = 0; i < 25 && !ns; i++) { // sahifa sekin ochilsa ham ~60 soniya kutamiz
    for (const n of royxatlar().slice(0, 4)) {
      const sl2 = n.querySelector('.ant-select-selector') || n;
      sl2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); sl2.click();
      for (let k = 0; k < 4; k++) { await sl(300); if (ochilganmi()) break; }
      if (ochilganmi()) { ns = n; break; }
      sl2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); // noto'g'ri ro'yxat — yopamiz
    }
    if (!ns) await sl(500);
  }
  if (!ns) { // sabab aniq bo'lishi uchun sahifaning holatini qaytaramiz
    const n1 = document.querySelectorAll('nz-select').length, n2 = document.querySelectorAll('.ant-select').length;
    return 'SELECT_YOQ | ' + location.host + location.pathname + ' | nz-select:' + n1 + ' ant-select:' + n2 + ' | ' + document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  for (let i = 0; i < 30 && !vp; i++) { await sl(300); vp = document.querySelector('.cdk-virtual-scroll-viewport'); }
  const norm = (s) => String(s).toUpperCase().replace(/["'«»“”‘’ʻʼ`]/g, '').replace(/\s+/g, ' ').trim();
  const q = norm(nom).split(' ').filter((x) => x.length > 2 && !/^\d+$/.test(x));
  inn = String(inn || '').replace(/\D/g, '');
  if (!q.length && !inn) return 'NOM_YOQ';
  const K = new Map();
  const bugun = +(new Date().getFullYear() + String(new Date().getMonth() + 1).padStart(2, '0') + String(new Date().getDate()).padStart(2, '0'));
  // Kalit yozuvi ikki xil bo'lishi mumkin: eski («№ сертификата: ABC … Организация: … Тип: …») va yangi id.uzex.uz
  // ko'rinishi («1. F.I.SH. Юридик шахс СТИР 123456789 · ЖШШИР … Сертификат № 12AB34 · 01.01.2026 – 01.01.2028»).
  const yig = () => {
    for (const o of document.querySelectorAll('.ant-select-item-option')) {
      const t = o.textContent.replace(/\s+/g, ' ').trim(); if (t.length < 12) continue;
      let ser = (t.match(/сертификата:\s*([0-9A-Fa-f]+)/i) || t.match(/№\s*([0-9A-Za-z-]{3,})/) || [])[1];
      if (!ser) { if (!/ИНН|ПИНФЛ|СТИР|ЖШШИР/i.test(t)) continue; ser = 'T' + t.slice(0, 60); }
      if (K.has(ser)) continue;
      const kunlar = t.match(/\d{2}\.\d{2}\.\d{4}/g) || [];
      const ox = kunlar[kunlar.length - 1] || '';
      const sana = ox ? +(ox.slice(6) + ox.slice(3, 5) + ox.slice(0, 2)) : 0;
      const eskirgan = /истек|тугаган|expired|muddati tugagan/i.test(t) || (!!sana && sana < bugun);
      // raqamlar: STIR (9) yoki PINFL (14) — sertifikat raqami va sanalar olib tashlanadi
      const raq = t.replace(/сертификата:\s*[0-9A-Fa-f]+/i, ' ').replace(/№\s*[0-9A-Za-z-]+/g, ' ').replace(/\d{2}\.\d{2}\.\d{4}/g, ' ');
      const rq = raq.match(/\d{14}|\d{9}/g) || [];
      const yur = /Юридическое|Юридик/i.test(t) || rq.some((x) => x.length === 9);
      const eskiOrg = norm((t.match(/Организация:(.*?)Тип:/) || [])[1] || '');
      const ism = norm(t.replace(/^\d+[.)]\s*/, '').split(/Жисмоний|Юридик|Физическое|Юридическое|ИНН:?|ПИНФЛ:?|СТИР|ЖШШИР/i)[0]);
      const toliq = norm(t.replace(/\d/g, ' '));
      K.set(ser, { ser, rq, eskirgan, yur, yakka: !yur, sana, top: vp ? vp.scrollTop : 0,
        sOrg: q.filter((x) => (eskiOrg || toliq).includes(x)).length,
        sIsm: q.filter((x) => ism.includes(x)).length,
        qisqa: t.replace(/^\d+[.)]\s*/, '').slice(0, 50) });
    }
  };
  // Ro'yxat E-IMZO'dan asta-sekin to'ladi: soni o'zgarmay qolguncha (yoki kerakli kalit chiqquncha) qayta-qayta oxirigacha o'qiladi
  const oqi = async () => { yig(); if (vp) for (let y = 0; y < 30000; y += 100) { vp.scrollTop = y; vp.dispatchEvent(new Event('scroll')); await sl(90); yig(); if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 2) break; } };
  // Ro'yxat bo'sh bo'lsa — E-IMZO hali kalitlarni bermagan: uzoqroq kutamiz (60 soniyagacha)
  for (let u = 0, oldin = -1; u < 24; u++) { await oqi(); if (K.size && K.size === oldin) break; oldin = K.size; await sl(K.size ? 1200 : 2500); }
  // Ro'yxat bo'sh chiqsa — ro'yxatni yopib-ochib yana 2 marta urinamiz (E-IMZO ba'zan kechikib javob beradi)
  for (let q2 = 0; q2 < 2 && !K.size; q2++) {
    const sl3 = ns.querySelector('.ant-select-selector') || ns;
    sl3.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await sl(600);
    sl3.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); sl3.click(); await sl(1500);
    for (let i = 0; i < 20 && !vp; i++) { await sl(300); vp = document.querySelector('.cdk-virtual-scroll-viewport'); }
    for (let u = 0, oldin = -1; u < 10; u++) { await oqi(); if (K.size && K.size === oldin) break; oldin = K.size; await sl(K.size ? 1200 : 2500); }
  }
  const yaroqli = [...K.values()].filter((k) => !k.eskirgan);
  const teng = (L, m) => L.length > 1 && L[0][m] === L[1][m] && L[0].qisqa !== L[1].qisqa;
  // INN (yoki PINFL) saqlangan bo'lsa — kalit shu raqam bo'yicha olinadi (nom yozilishiga bog'liq emas); bir nechta bo'lsa — yuridik va eng yangisi
  let nomz = inn ? [...K.values()].filter((k) => !k.eskirgan && k.rq.includes(inn)).sort((a, b) => (b.yur - a.yur) || b.sana - a.sana) : [], m = 'inn';
  if (inn && !nomz.length) return 'INN_MOS_YOQ: ' + inn + ' raqamli amaldagi kalit yo\'q (' + K.size + ' ta kalit ko\'rildi)';
  if (!nomz.length) { nomz = yaroqli.filter((k) => k.sOrg >= Math.min(2, q.length)).sort((a, b) => b.sOrg - a.sOrg || (b.yur - a.yur) || b.sana - a.sana); m = 'sOrg'; }
  if (!nomz.length) { nomz = yaroqli.filter((k) => k.sIsm >= 2).sort((a, b) => b.sIsm - a.sIsm || b.sana - a.sana); m = 'sIsm'; }
  if (!nomz.length) return 'MOS_YOQ (' + K.size + ' ta kalit ko\'rildi' + (K.size ? '' : ' — E-IMZO ro\'yxati bo\'sh') + ')';
  if (m !== 'inn' && teng(nomz, m)) return 'IKKI_MOS: ' + nomz.slice(0, 3).map((k) => k.qisqa).join(' | ');
  const b = nomz[0]; let el = null;
  for (const y of [b.top, b.top - 150, b.top + 150, b.top - 300, b.top + 300]) {
    if (vp) { vp.scrollTop = Math.max(0, y); vp.dispatchEvent(new Event('scroll')); } await sl(250);
    el = [...document.querySelectorAll('.ant-select-item-option')].find((o) => o.textContent.includes(b.ser)); if (el) break;
  }
  if (!el) return 'ELEMENT_YOQ: ' + b.qisqa;
  el.click(); await sl(800);
  let btn = null; for (let i = 0; i < 10 && !btn; i++) { btn = [...document.querySelectorAll('button')].find((x) => vis(x) && !x.disabled && /^(Кириш|Kirish|Войти|Вход|Login)$/i.test(x.textContent.trim())); if (!btn) await sl(300); }
  if (!btn) return 'TUGMA_YOQ';
  btn.click(); return 'OK: ' + b.qisqa + ' (' + (m === 'inn' ? 'INN bo\'yicha, ' : '') + 'sertifikat ' + b.ser + ', amal muddati ' + String(b.sana).replace(/(\d{4})(\d{2})(\d{2})/, '$3.$2.$1') + ' gacha; ' + K.size + ' ta kalitdan)';
}
// Didox: kalit bilan kirgandan keyin «Тизимга кириш — корхоналардан бирини танланг» oynasi chiqadi
async function __didoxKorxona(inn) {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms)); const vis = (e) => e && e.offsetParent !== null;
  const matn = (document.body.innerText || '');
  // Faqat «korxonalardan birini tanlang» oynasida ishlaymiz (oddiy kirish sahifasida emas)
  if (!/корхоналардан бирини танланг|одну из организаций|выберите организацию/i.test(matn)) return 'YOQ';
  const d = String(inn || '').replace(/\D/g, '');
  const blok = [...document.querySelectorAll('label,li,tr,button,div')].filter((e) => {
    if (!vis(e)) return false;
    const t = e.innerText || ''; if (!t || t.length > 300) return false;
    return /\d{9}|\d{14}/.test(t.replace(/\s/g, ''));
  }).sort((a, b) => (a.innerText || '').length - (b.innerText || '').length);
  if (!blok.length) return 'QATOR_YOQ';
  let el = d ? blok.find((e) => e.innerText.replace(/\s/g, '').includes(d)) : null;
  if (!el) el = blok.find((e) => e.querySelector('input[type=radio],[class*=radio],[role=radio]')) || blok[0];
  const nat = el.innerText.replace(/\s+/g, ' ').trim().slice(0, 70);
  const r = el.querySelector('input[type=radio]');
  if (r) { if (!r.checked) r.click(); } else el.click();
  await sl(800);
  let b = null;
  for (let i = 0; i < 12 && !b; i++) { b = [...document.querySelectorAll('button,a')].find((x) => vis(x) && !x.disabled && /^(Кириш|Kirish|Войти|Вход|Login)$/i.test((x.innerText || '').trim())); if (!b) await sl(400); }
  if (!b) return 'TUGMA_YOQ: ' + nat;
  b.click(); return 'OK: ' + nat;
}
// Parol kiritilgach sayt «Выбор роли» oynasini chiqaradi — robot «Поставщик» (yetkazib beruvchi) rolini, INN bo'yicha tashkilotni tanlaydi
async function __rolTanla(inn) {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms)); const vis = (e) => e && e.offsetParent !== null;
  const tx = (e) => e.textContent.replace(/\s+/g, ' ').trim();
  const POST = /(Поставщик|Yetkazib beruvchi|Таъминотчи|Етказиб берувчи)/i;
  const BUY = /(Корпоративный заказчик|Korporativ buyurtmachi|Буюртмачи)/i;
  const hamma = () => [...document.querySelectorAll('div,span,button,li,a,p,td,h1,h2,h3,h4,h5')].filter(vis);
  if (!hamma().some((e) => /Выбор роли|Выберите роль|Rolni tanlang|Rol tanlang/i.test(tx(e)))) return 'YOQ';
  const eng = (L) => L.sort((a, b) => tx(a).length - tx(b).length)[0];
  let nat = '';
  // 1) INN va «Поставщик» bitta kartada bo'lsa — o'sha karta
  let n = inn ? eng(hamma().filter((e) => POST.test(tx(e)) && tx(e).includes(inn) && !BUY.test(tx(e)) && tx(e).length < 400)) : null;
  // 2) bo'lmasa — «Поставщик» yozuvi (bo'lim/tugma)
  if (!n) n = eng(hamma().filter((e) => POST.test(tx(e)) && !BUY.test(tx(e)) && tx(e).length < 60));
  if (!n) return 'POSTAVSHIK_YOQ';
  nat = tx(n).slice(0, 70); n.click(); await sl(1500);
  // 3) rol ichida tashkilot ro'yxati chiqsa — INN bo'yicha tanlanadi
  if (inn) {
    const k = eng(hamma().filter((e) => e !== n && tx(e).includes(inn) && !BUY.test(tx(e)) && tx(e).length < 400));
    if (k) { nat += ' / ' + tx(k).slice(0, 60); k.click(); await sl(1500); }
  }
  // 4) tasdiqlash tugmasi bo'lsa — bosiladi
  const b = hamma().filter((e) => /^(Кириш|Kirish|Войти|Вход|Davom|Продолжить|Tanlash|Выбрать|OK)$/i.test(tx(e)) && /^(BUTTON|A)$/.test(e.tagName) && !e.disabled)[0];
  if (b) { b.click(); await sl(800); }
  return 'OK: ' + nat;
}
function kirishSahifasimi(w) { try { const u = new URL(w.webContents.getURL()); return /id\.uzex\.uz/.test(u.host) || /login|auth|signin/i.test(u.pathname); } catch (_) { return false; } }
async function avtoKirish(f, w) {
  // Kalitni robot o'zi tanlaydi (sozlamada avtoKirish:false qilinsa — o'chadi: xodim kalitni tanlaydi, parolni robot yozadi).
  if (cfg.avtoKirish === false || !eimzoParol(f) || !kirishSahifasimi(w)) return 'yoq';
  const nom = kalit(f.nom || '');
  // INN kiritilmagan bo'lsa — firma nomidagi STIR (9 raqam) yoki PINFL (14 raqam) o'zi olinadi
  const inn = String(f.inn || '').replace(/\D/g, '') || (String(f.nom || '').match(/(?:^|\D)(\d{14}|\d{9})(?:\D|$)/) || [])[1] || '';
  if (!nom && !inn) return 'nom yoq';
  const js = '(' + __kalitTanla.toString() + ')(' + JSON.stringify(nom) + ',' + JSON.stringify(inn) + ')';
  let r = '';
  try { r = String(await kutib(w.webContents.executeJavaScript(js), 240e3, 'kalit tanlash javob bermadi')); } catch (e) { r = 'XATO: ' + e.message; }
  if (/^OK/.test(r)) log((f.nom || f.id) + ': 🤖 kalit tanlandi, kirilmoqda — ' + r.slice(4, 520));
  else log((f.nom || f.id) + ': avtomatik kirish bo\'lmadi (' + r.slice(0, 160) + ') — qo\'lda kiring');
  return r;
}
// Kirish sahifasida bo'lsa — avtomatik urinib, kabinetga kirishini 2 daqiqagacha kutadi
async function kirishUrin(f, w, start) {
  if (ichkaridami(f, w)) return true;
  const r = await avtoKirish(f, w);
  if (!/^OK/.test(r)) return false;
  let rol = false, dxOxirgi = '';
  for (let i = 0; i < 60 && !w.isDestroyed(); i++) {
    await sleep(2000);
    if (ichkaridami(f, w)) return true;
    if (f.platforma === 'didox') { // Didox: «korxonani tanlang» oynasi chiqsa — INN bo'yicha tanlab «Кириш» bosiladi
      try {
        const di = String(f.inn || '').replace(/\D/g, '') || (String(f.nom || '').match(/(?:^|\D)(\d{14}|\d{9})(?:\D|$)/) || [])[1] || '';
        const dr = String(await kutib(w.webContents.executeJavaScript('(' + __didoxKorxona.toString() + ')(' + JSON.stringify(di) + ')'), 60e3, 'korxona tanlash javob bermadi'));
        if (/^OK/.test(dr)) { if (dxOxirgi !== dr) log((f.nom || f.id) + ': 🏢 korxona tanlandi — ' + dr.slice(4, 160)); dxOxirgi = dr; }
        else if (dr !== 'YOQ' && dxOxirgi !== dr) { log((f.nom || f.id) + ': korxona tanlanmadi (' + dr.slice(0, 120) + ')'); dxOxirgi = dr; }
      } catch (_) { /* */ }
    }
    if (!rol && kirishSahifasimi(w)) { // «Выбор роли» oynasi chiqqan bo'lsa — «Поставщик» tanlanadi
      try {
        const rr = String(await kutib(w.webContents.executeJavaScript('(' + __rolTanla.toString() + ')(' + JSON.stringify(f.inn || '') + ')'), 60e3, 'rol oynasi javob bermadi'));
        if (/^OK/.test(rr)) { rol = true; log((f.nom || f.id) + ': 🧭 rol tanlandi — ' + rr.slice(4, 200)); }
        else if (rr !== 'YOQ') log((f.nom || f.id) + ': rol tanlanmadi (' + rr + ')');
      } catch (_) { /* */ }
    }
    try { const u = new URL(w.webContents.getURL()); if (PLAT.xarid.host.test(u.host) && !/login|auth|signin|redirect/i.test(u.href) && !/\/provider\//.test(u.pathname) && i % 5 === 4) await ochish(w, start); } catch (_) { /* */ }
  }
  if (ichkaridami(f, w)) return true;
  // Kirish o'tmadi — sahifa qayerda to'xtaganini jurnalga yozamiz (sababini bilish uchun; parol/kalit yozilmaydi)
  try {
    const d = await kutib(w.webContents.executeJavaScript('(()=>{const q=(s)=>[...document.querySelectorAll(s)].map((e)=>e.innerText.replace(/\\s+/g," ").trim()).filter(Boolean).join(" / ");return location.host+location.pathname+" | xabar: "+(q(".ant-notification,.ant-message,.ant-alert,.ant-modal,.ant-form-item-explain,[class*=error],[class*=toast]").slice(0,300)||"yo\'q")+" | sahifa: "+document.body.innerText.replace(/\\s+/g," ").trim().slice(0,260)})()'), 30e3, 'sahifa javob bermadi');
    log((f.nom || f.id) + ': 🔎 kirish o\'tmadi, sahifa holati — ' + String(d).slice(0, 700));
  } catch (e) { log((f.nom || f.id) + ': 🔎 kirish o\'tmadi, sahifani o\'qib bo\'lmadi — ' + e.message); }
  return false;
}

// ---------- Kirish (foydalanuvchi E-IMZO bilan o'zi kiradi) ----------
async function kirish(id) {
  const f = firma(id); if (!f) return;
  const p = PLAT[f.platforma];
  const w = firmaOynasi(f, true);
  yangila(f, { holat: 'kirilmoqda' });
  await ochish(w, p.start);
  log((f.nom || 'Yangi firma') + ': kirish oynasi ochildi — kalitni tanlab, parolni kiriting');
  // Parol saqlangan bo'lsa — robot o'zi kiradi (kalit tanlash + parol)
  const toxtaP = parolBoshla(f);
  try { await sleep(2500); await kirishUrin(f, w, p.start); } catch (_) { /* */ }
  // 10 daqiqagacha kutamiz: foydalanuvchi kabinetga kirsa — davom
  for (let i = 0; i < 300; i++) {
    if (w.isDestroyed()) return;
    if (ichkaridami(f, w)) {
      log((f.nom || 'Yangi firma') + ': kabinetga kirildi');
      toxtaP();
      w.hide();
      yangila(f, { holat: 'tayyor' });
      await yigish(id); // birinchi yig'ish firma nomini ham aniqlaydi
      return;
    }
    // kabinetga kirgandan keyin bosh sahifaga tushsa — kerakli sahifaga o'tamiz
    try { const u = new URL(w.webContents.getURL()); if (p.host.test(u.host) && !/login|auth|signin|redirect/i.test(u.href) && !p.ichi.test(u.pathname) && i % 5 === 4) await ochish(w, p.start); } catch (_) { /* */ }
    await sleep(2000);
  }
  toxtaP();
  yangila(f, { holat: 'kirish kerak' });
}

// ---------- Yig'ish (mavjud AL-BIRJACHIM yig'uvchisi: yigish.js / koop.js) ----------
async function skriptOl(nom) {
  const r = await kutib(net.fetch(BASE + nom + '?t=' + Date.now(), { cache: 'no-store' }), 45e3, nom + ' yuklanmadi — tarmoq javob bermadi');
  if (!r.ok) throw new Error(nom + ' yuklanmadi: HTTP ' + r.status);
  return await r.text();
}
async function yigish(id) {
  const f = firma(id); if (!f) return;
  const p = PLAT[f.platforma];
  const w = firmaOynasi(f, false);
  yangila(f, { holat: 'yig\'ilmoqda', bosqich: '' });
  try {
    await ochish(w, p.start);
    if (!ichkaridami(f, w) && eimzoParol(f)) { // sessiya tugagan — robot o'zi kirishga urinadi (birja ham, didox ham)
      log((f.nom || f.id) + ': sessiya tugagan — robot o\'zi kirmoqda…');
      const tp = parolBoshla(f); try { await kirishUrin(f, w, p.start); } finally { tp(); }
      if (ichkaridami(f, w)) await ochish(w, p.start);
    }
    if (!ichkaridami(f, w)) { yangila(f, { holat: 'kirish kerak' }); log((f.nom || f.id) + ': sessiya tugagan — "Kirish" ni bosing'); return; }
    if (cfg.ses) await kutib(w.webContents.executeJavaScript('document.documentElement.dataset.birjachiSessiya=' + JSON.stringify(cfg.ses) + ';1'), 30e3, 'sahifa javob bermadi');
    const js = await skriptOl(p.js);
    await kutib(w.webContents.executeJavaScript('window.' + p.st + '=undefined;' + js + '\n;1'), 60e3, 'yig\'uvchi ishga tushmadi — sahifa javob bermadi');
    const t0 = Date.now();
    let S = null;
    while (Date.now() - t0 < 12 * 60e3) {
      await sleep(3000);
      if (w.isDestroyed()) throw new Error('oyna yopildi');
      S = JSON.parse(await kutib(w.webContents.executeJavaScript('JSON.stringify(window.' + p.st + '||null)'), 90e3, 'sahifa javob bermadi (oyna qotgan)'));
      if (S && S.korxona && f.nom !== S.korxona) yangila(f, { nom: S.korxona });
      if (S && S.bosqich && S.bosqich !== f.bosqich) yangila(f, { bosqich: String(S.bosqich).slice(0, 60) });
      if (S && S.holat && S.holat !== 'ISHLAYAPTI') break;
    }
    if (!S || S.holat === 'ISHLAYAPTI') throw new Error('12 daqiqada tugamadi — o\'tkazib yuborildi');
    if (S.holat === 'KIRISH_KERAK') { yangila(f, { holat: 'kirish kerak' }); log((f.nom || f.id) + ': kirish kerak'); return; }
    if (S.holat === 'XATO') throw new Error(S.xato || 'noma\'lum xato');
    if (f.platforma === 'didox') { try { await didoxImzoRo(f, w); } catch (_) { /* */ } }
    if (f.platforma === 'didox' && Array.isArray(S.hujjatlar)) {
      try { // kiruvchining keyingi sahifalari + chiquvchi hujjatlar (alohida sahifada turadi)
        if (S.hujjatlar.length >= 200) {
          const dav = await didoxHammaSahifa(f, w, js, '', null, true);
          if (dav.length) { S.hujjatlar = S.hujjatlar.concat(dav); log((f.nom || f.id) + ': Didox — yana ' + dav.length + ' ta kiruvchi hujjat (keyingi sahifalar)'); }
        }
        const ch = await didoxHammaSahifa(f, w, js, '/outgoing', false, null);
        if (ch.length) { S.hujjatlar = S.hujjatlar.concat(ch); log((f.nom || f.id) + ': Didox — ' + ch.length + ' ta chiquvchi hujjat o\'qildi'); }
      } catch (e) { log((f.nom || f.id) + ': hujjatlarni to\'liq o\'qib bo\'lmadi — ' + (e && e.message || e)); }
      try { await didoxXabar(f, S.hujjatlar, w); } catch (e) { log((f.nom || f.id) + ': Didox xabari — ' + (e && e.message || e)); }
      try { await ochish(w, p.start); } catch (_) { /* */ }
    }
    const n = S.edokon_soni ?? S.soni ?? (S.natija && S.natija.edokon) ?? '';
    yangila(f, { holat: 'tayyor', oxirgi: new Date().toISOString(), xato: '', bosqich: '' });
    log((f.nom || f.id) + ': yig\'ildi' + (n !== '' ? ' (' + n + ' ta lot)' : ''));
  } catch (e) {
    yangila(f, { holat: 'xato', xato: String(e && e.message || e).slice(0, 200), bosqich: '' });
    log((f.nom || f.id) + ': XATO — ' + (e && e.message || e));
  }
}
// Didox: bitta ro'yxat sahifasini o'qiydi (bir sahifada 200 tagacha hujjat)
async function didoxSahifa(f, w, js, url) {
  await ochish(w, url);
  await sleep(2500);
  await kutib(w.webContents.executeJavaScript('window.__DIDOX=undefined;' + js + '\n;1'), 60e3, 'didox sahifasi javob bermadi');
  const t0 = Date.now(); let R = null;
  while (Date.now() - t0 < 4 * 60e3) {
    await sleep(3000);
    if (w.isDestroyed()) return [];
    R = JSON.parse(await kutib(w.webContents.executeJavaScript('JSON.stringify(window.__DIDOX||null)'), 60e3, 'didox sahifasi javob bermadi'));
    if (R && R.holat && R.holat !== 'ISHLAYAPTI') break;
  }
  return (R && Array.isArray(R.hujjatlar)) ? R.hujjatlar : [];
}
// Hujjat ko'p bo'lsa — keyingi sahifalar ham o'qiladi (1000 tagacha)
async function didoxHammaSahifa(f, w, js, yol, kiruvchi, bor) {
  const out = [];
  for (let sah = bor === null ? 1 : 2; sah <= 5; sah++) {
    const h = await didoxSahifa(f, w, js, 'https://didox.uz/documents/new' + yol + '?tab=all&page=' + sah + '&limit=200');
    if (!h.length) break;
    for (const x of h) out.push(kiruvchi === null ? x : { ...x, kiruvchi });
    if (h.length < 200) break;
  }
  return out;
}
const DIDOX_TOVAR_JS = `(() => {
  const mat = (e) => e.innerText.replace(/\\s+/g, ' ').trim();
  const T = [...document.querySelectorAll('table')].find((t) => /Маҳсулот номи|Наименование товара|Mahsulot nomi/i.test(t.innerText));
  const t0 = [...document.querySelectorAll('table')][0];
  const bosh = t0 ? mat(t0) : '';
  const yet = bosh.match(/(?:Етказиб берувчи|Поставщик|Yetkazib beruvchi)\\s*:?\\s*(.+?)\\s*(?:Манзил|Адрес|Manzil)/);
  const stir = bosh.match(/(?:СТИР|ИНН|STIR)\\s*\\)?\\s*:?\\s*(\\d{9})/);
  if (!T) return JSON.stringify({ yetkazib: yet ? yet[1] : '', stir: stir ? stir[1] : '', tovarlar: [] });
  const rows = [...T.querySelectorAll('tr')].map((r) => [...r.children].map((c) => mat(c)));
  const dat = rows.filter((r) => r.length >= 9 && /^\\d+$/.test(r[0]) && r[1] && !/^\\d+$/.test(r[1]));
  return JSON.stringify({
    yetkazib: yet ? yet[1] : '', stir: stir ? stir[1] : '',
    tovarlar: dat.map((r) => ({ nom: r[1], ikpu: String(r[2] || '').split(' - ')[0], birlik: r[3], miqdor: r[4], narx: r[5], summa: r[6], qqs: r[7], qqsSumma: r[8], jami: r[9] || '' })),
  });
})()`;
// Yangi hujjatlarni birma-bir ochib, tovarlar ro'yxatini o'qiydi
async function didoxTovarlar(f, w, yangi) {
  const out = [];
  for (const h of yangi.slice(0, 40)) {
    if (!h.havola || !/didox\.uz\/documents\//.test(h.havola)) continue;
    try {
      await ochish(w, h.havola);
      const r = JSON.parse(await kutib(w.webContents.executeJavaScript(DIDOX_TOVAR_JS), 45e3, 'hujjat javob bermadi'));
      for (const t of (r.tovarlar || [])) out.push({ sana: h.sana || '', hujjat: h.raqam || '', tur: h.tur || '', yetkazib: r.yetkazib || h.kim || '', stir: r.stir || '', ...t });
    } catch (e) { log((f.nom || f.id) + ': hujjat o\'qilmadi (' + (h.raqam || '') + ') — ' + (e && e.message || e)); }
  }
  return out;
}
// Tovarlarni Excel ochadigan faylga yozadi: Hujjatlar/AL-BIRJACHIM Didox/<korxona> — <oy>.csv
function didoxCsv(f, satrlar) {
  if (!satrlar.length) return '';
  const dir = path.join(app.getPath('documents'), 'AL-BIRJACHIM Didox');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) { /* */ }
  const oy = new Date().toISOString().slice(0, 7);
  const nomF = String(f.nom || f.id).replace(/[\\/:*?"<>|]/g, '').slice(0, 40).trim();
  const fayl = path.join(dir, nomF + ' - ' + oy + '.csv');
  const bosh = 'Sana;Hujjat;Turi;Yetkazib beruvchi;STIR;Tovar;IKPU;Birlik;Miqdor;Narx;Summa;QQS;QQS summa;Jami\n';
  const q = (x) => '"' + String(x == null ? '' : x).replace(/"/g, '""') + '"';
  const matn = satrlar.map((s) => [s.sana, s.hujjat, s.tur, s.yetkazib, s.stir, s.nom, s.ikpu, s.birlik, s.miqdor, s.narx, s.summa, s.qqs, s.qqsSumma, s.jami].map(q).join(';')).join('\n') + '\n';
  try {
    if (!fs.existsSync(fayl)) fs.writeFileSync(fayl, '\ufeff' + bosh, 'utf8');
    fs.appendFileSync(fayl, matn, 'utf8');
    return fayl;
  } catch (e) { log('Tovarlar fayli yozilmadi: ' + (e && e.message || e)); return ''; }
}
// ---------- ✍️ Didox: imzo kutayotgan hujjatlar ----------
const DIDOX_RO_JS = `(() => {
  const mat = (e) => e.innerText.replace(/\\s+/g, ' ').trim();
  const tr0 = document.querySelector('table tr');
  const h = tr0 ? [...tr0.children].map((c) => mat(c).toUpperCase()) : [];
  const top = (re) => h.findIndex((x) => re.test(x));
  const U = { tur: top(/ТУРИ|ТИП|TURI/), kim: top(/КОНТРАГЕНТ/), raqam: top(/ҲУЖЖАТ РАҚАМИ|НОМЕР ДОКУМ/), sana: top(/ЯНГИЛАНГАН|ОБНОВЛ/), summa: top(/ҚҚС БИЛАН СУММА|СУММА С НДС/) };
  const out = [];
  for (const tr of [...document.querySelectorAll('table tr')].slice(1)) {
    const td = [...tr.children]; if (td.length < 4) continue;
    const q = (i) => (i >= 0 && td[i] ? mat(td[i]) : '');
    const tur = q(U.tur); if (!tur) continue;
    const a = tr.querySelector('a[href]');
    out.push({ tur, kim: q(U.kim), raqam: q(U.raqam), sana: q(U.sana), summa: q(U.summa), havola: a ? a.href : '' });
  }
  return JSON.stringify({ hujjatlar: out });
})()`;
// Hujjat sahifasida «Имзолаш» tugmasini bosadi (E-IMZO parolini yozuvchi kiritadi)
const DIDOX_IMZO_JS = `(async () => {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms));
  const vis = (e) => e && e.offsetParent !== null;
  const top = (re) => [...document.querySelectorAll('button,a')].find((e) => vis(e) && re.test(e.textContent.replace(/\\s+/g, ' ').trim()));
  let b = null;
  for (let i = 0; i < 20 && !b; i++) { b = top(/^(Имзолаш|Подписать|Imzolash)$/i); if (!b) await sl(500); }
  if (!b) return 'TUGMA_YOQ';
  b.click(); await sl(2500);
  // Oyna chiqsa — tasdiqlash tugmasi bosiladi (kalit tanlashni E-IMZO o'zi so'raydi)
  const t = top(/^(Имзолаш|Подписать|Тасдиқлаш|Подтвердить|Давом этиш|ОК|OK)$/i);
  if (t && t !== b) { t.click(); await sl(1500); }
  return 'BOSILDI';
})()`;
// Imzo kutayotganlar ro'yxatini o'qiydi (yig'ishdan keyin)
async function didoxImzoRo(f, w) {
  try {
    await ochish(w, 'https://didox.uz/documents/new?tab=waiting_your_signature&page=1&limit=50');
    const r = JSON.parse(await kutib(w.webContents.executeJavaScript(DIDOX_RO_JS), 45e3, 'ro\'yxat javob bermadi'));
    cfg.didoxImzo = cfg.didoxImzo || {};
    cfg.didoxImzo[f.id] = (r.hujjatlar || []).slice(0, 60);
    saqla();
    return cfg.didoxImzo[f.id].length;
  } catch (e) { log((f.nom || f.id) + ': imzo ro\'yxati o\'qilmadi — ' + (e && e.message || e)); return -1; }
}
// Botga ro'yxatni raqamlab yuboradi; imzolash faqat shu raqamlar bo'yicha, foydalanuvchi buyrug'i bilan
function didoxImzoMatn() {
  const flat = [];
  for (const f of cfg.firmalar) {
    if (f.platforma !== 'didox') continue;
    for (const h of ((cfg.didoxImzo || {})[f.id] || [])) flat.push({ fid: f.id, fnom: f.nom || f.id, ...h });
  }
  cfg.didoxImzoRo = flat; saqla();
  if (!flat.length) return '✍️ Imzo kutayotgan hujjat yo\'q.';
  const q = flat.slice(0, 40).map((h, i) => (i + 1) + '. ' + h.fnom + ' · ' + String(h.tur).replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.kim || '') + (h.summa ? ' · ' + h.summa : '') + (h.raqam ? ' · ' + h.raqam : ''));
  return '✍️ Imzo kutmoqda — ' + flat.length + ' ta\n' + q.join('\n') +
    (flat.length > 40 ? '\n… va yana ' + (flat.length - 40) + ' ta' : '') +
    '\n\nKo\'rish: /kor 2 — hujjat ichini (tovarlari bilan) ko\'rsatadi\nQabul qilish: /imzo 1,3,5\nRad etish: /rad 2 sabab\nRobot faqat siz yozgan raqamlarni imzolaydi yoki rad etadi.';
}
// Faqat foydalanuvchi buyurgan raqamlarni imzolaydi
// Didox: hujjatni rad etish (sabab yozib, tasdiqlanadi — imzo kabi E-IMZO so'raydi)
const DIDOX_RAD_JS = (sabab) => `(async () => {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms));
  const vis = (e) => e && e.offsetParent !== null;
  const tug = (re) => [...document.querySelectorAll('button,a')].find((e) => vis(e) && re.test(e.textContent.replace(/\\s+/g, ' ').trim()));
  let b = null;
  for (let i = 0; i < 20 && !b; i++) { b = tug(/^(Рад этиш|Рад қилиш|Rad etish|Отклонить|Отказать|Bekor qilish|Бекор қилиш)$/i); if (!b) await sl(500); }
  if (!b) return 'RAD_TUGMA_YOQ';
  b.click(); await sl(2500);
  const ta = [...document.querySelectorAll('textarea,input[type=text]')].find(vis);
  if (ta) {
    const d = Object.getOwnPropertyDescriptor(ta.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype, 'value');
    d.set.call(ta, ${JSON.stringify(sabab)}); ta.dispatchEvent(new Event('input', { bubbles: true })); await sl(600);
  }
  const t = tug(/^(Рад этиш|Рад қилиш|Юбориш|Отправить|Подтвердить|Тасдиқлаш|Имзолаш|Подписать|OK|ОК)$/i);
  if (t) { t.click(); await sl(1500); }
  return 'BOSILDI';
})()`;
async function didoxRad(raqamlar, sabab) {
  const sb = String(sabab || '').trim() || 'Hujjat qabul qilinmadi';
  const nat = [];
  for (const n of raqamlar.slice(0, 10)) {
    const h = hujjatOl(n);
    if (!h) { nat.push(n + ': hujjat topilmadi — ✍️ Imzo tugmasini bosing'); continue; }
    const f = firma(h.fid);
    if (!f) { nat.push(n + ': firma topilmadi'); continue; }
    if (!h.havola || !/didox\.uz\/documents\//.test(h.havola)) { nat.push(n + ': havola yo\'q'); continue; }
    const w = firmaOynasi(f, false);
    const tp = parolBoshla(f);
    try {
      await ochish(w, h.havola);
      const r = String(await kutib(w.webContents.executeJavaScript(DIDOX_RAD_JS(sb)), 90e3, 'sahifa javob bermadi'));
      if (r !== 'BOSILDI') { nat.push(n + ': ' + r); break; }
      let ok = false;
      for (let i = 0; i < 30 && !ok; i++) {
        await sleep(2000);
        try { ok = JSON.parse(await kutib(w.webContents.executeJavaScript('JSON.stringify({i:/РАД ЭТИЛГАН|РАД ҚИЛИНГАН|ОТКЛОНЕН|Rad etilgan/i.test(document.body.innerText)})'), 20e3, 'javob yo\'q')).i; } catch (_) { /* */ }
      }
      nat.push(n + '. ' + (h.raqam || '') + ': ' + (ok ? 'rad etildi ⛔' : 'rad etish tasdiqlanmadi ⚠️'));
      log((f.nom || f.id) + ': Didox rad etish — ' + (h.raqam || '') + ' — ' + (ok ? 'rad etildi' : 'tasdiqlanmadi') + ' (sabab: ' + sb + ')');
      if (!ok) break;
    } catch (e) { nat.push(n + ': xato — ' + (e && e.message || e)); break; }
    finally { tp(); }
  }
  return '⛔ Rad etish natijasi (sabab: ' + sb + '):\n' + nat.join('\n');
}
// Hujjatni ochib, mazmunini ko'rsatadi (tovarlari bilan)
async function didoxKor(n) {
  const ro = cfg.didoxImzoRo || [];
  const h = ro[n - 1];
  if (!h) return 'Bunday raqam yo\'q. Avval /imzo yozing.';
  const f = firma(h.fid);
  if (!f || !h.havola) return 'Hujjat havolasi yo\'q';
  const w = firmaOynasi(f, false);
  let r = { tovarlar: [] };
  try { await ochish(w, h.havola); r = JSON.parse(await kutib(w.webContents.executeJavaScript(DIDOX_TOVAR_JS), 60e3, 'hujjat javob bermadi')); } catch (e) { return 'Hujjat o\'qilmadi — ' + (e && e.message || e); }
  const tv = (r.tovarlar || []).slice(0, 20).map((t, i) => (i + 1) + ') ' + t.nom + ' · ' + t.miqdor + ' ' + t.birlik + ' × ' + t.narx + ' = ' + (t.jami || t.summa));
  return '📄 ' + (h.fnom || '') + '\n' + String(h.tur || '').replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.raqam || '') + ' · ' + (h.sana || '') +
    '\nKimdan: ' + (r.yetkazib || h.kim || '') + (r.stir ? ' (STIR ' + r.stir + ')' : '') +
    '\nSumma: ' + (h.summa || '') +
    (tv.length ? '\n\nTovarlar:\n' + tv.join('\n') + ((r.tovarlar || []).length > 20 ? '\n… va yana ' + (r.tovarlar.length - 20) + ' ta' : '') : '\n\n(tovarlar jadvali topilmadi)') +
    '\n\nQabul qilish: /imzo ' + n + '   ·   Rad etish: /rad ' + n + ' sabab';
}
// Har bir hujjatga o'zgarmas belgi beriladi — tugma bosilganda aynan o'sha hujjat olinadi
// (ro'yxat yangilansa ham raqam adashmaydi)
function imzoBelgi(h) {
  cfg.didoxBelgi = cfg.didoxBelgi || {};
  cfg.didoxNo = (cfg.didoxNo || 0) + 1;
  const id = 'b' + cfg.didoxNo;
  cfg.didoxBelgi[id] = { fid: h.fid, fnom: h.fnom || '', tur: h.tur || '', raqam: h.raqam || '', kim: h.kim || '', summa: h.summa || '', sana: h.sana || '', havola: h.havola || '' };
  const k = Object.keys(cfg.didoxBelgi);
  if (k.length > 400) for (const x of k.slice(0, k.length - 400)) delete cfg.didoxBelgi[x];
  saqla();
  return id;
}
// Tugma yoki raqam bo'yicha hujjatni topadi
function hujjatOl(x) {
  const t = String(x);
  if (/^b\d+$/.test(t)) return (cfg.didoxBelgi || {})[t] || null;
  const n = Number(t); return n > 0 ? ((cfg.didoxImzoRo || [])[n - 1] || null) : null;
}
// Hujjatni ko'rish uchun vaqtinchalik oyna (yig'ish ketayotgan bo'lsa, asosiy oynaga xalaqit bermaydi)
function vaqtliOyna(f) {
  const w = new BrowserWindow({
    width: 1280, height: 1700, show: false, title: 'hujjat', autoHideMenuBar: true,
    webPreferences: { partition: 'persist:' + f.id, backgroundThrottling: false, contextIsolation: true, sandbox: true },
  });
  w.webContents.setUserAgent(UA);
  w.webContents.on('dom-ready', () => { w.webContents.executeJavaScript('window.alert=function(){};window.confirm=function(){return true};window.prompt=function(){return null};1').catch(() => {}); });
  return w;
}
// Hujjat sahifasining rasmini oladi (oyna ko'rinmasa ham). capturePage ba'zan javob bermaydi — vaqt chegarasi qo'yilgan
async function didoxSurat(w) {
  try {
    await sleep(800);
    let img = await kutib(w.webContents.capturePage(), 20e3, 'rasm olinmadi');
    if (!img) return null;
    // Rasm kichraytiriladi va JPEG qilinadi — Telegramga tez yuboriladi
    try { if (img.getSize && img.getSize().width > 1000) img = img.resize({ width: 1000 }); } catch (_) { /* */ }
    const b = img.toJPEG ? img.toJPEG(72) : (img.toPNG ? img.toPNG() : null);
    return (b && b.length > 2000) ? b : null;
  } catch (e) { log('Hujjat rasmi olinmadi — ' + (e && e.message || e)); return null; }
}
// Botga hujjatni rasmi bilan ko'rsatadi va «Qabul / Rad» tugmalarini beradi
async function didoxKorsat(bel) {
  const h = hujjatOl(bel);
  if (!h) return botYubor('Hujjat topilmadi. ✍️ Imzo tugmasini bosing — ro\'yxat yangilansin.');
  const f = firma(h.fid);
  if (!f || !h.havola) return botYubor('Hujjat havolasi yo\'q');
  await botYubor('📄 Hujjat ochilmoqda…');
  const w = vaqtliOyna(f);
  let r = { tovarlar: [] }, png = null, xato = '';
  try {
    await kutib(ochish(w, h.havola), 90e3, 'sahifa ochilmadi');
    // rasm va tovarlar jadvali bir vaqtda o'qiladi — tezroq bo'ladi
    const [p1, r1] = await Promise.all([
      didoxSurat(w),
      kutib(w.webContents.executeJavaScript(DIDOX_TOVAR_JS), 45e3, 'hujjat javob bermadi').then((x) => JSON.parse(x)).catch((e2) => { xato = String(e2 && e2.message || e2); return null; }),
    ]);
    png = p1; if (r1) r = r1;
  } catch (e) { xato = String(e && e.message || e); log('Didox hujjati o\'qilmadi — ' + xato); }
  finally { try { w.destroy(); } catch (_) { /* */ } }
  const tv = (r.tovarlar || []).slice(0, 12).map((t, i) => (i + 1) + ') ' + t.nom + ' · ' + t.miqdor + ' ' + t.birlik + ' × ' + t.narx + ' = ' + (t.jami || t.summa));
  const matn = '📄 ' + (h.fnom || '') + '\n' + String(h.tur || '').replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.raqam || '') + ' · ' + (h.sana || '') +
    '\nKimdan: ' + (r.yetkazib || h.kim || '') + (r.stir ? ' (STIR ' + r.stir + ')' : '') + '\nSumma: ' + (h.summa || '') +
    (tv.length ? '\n\n' + tv.join('\n') : (xato ? '\n\n(ichini o\'qib bo\'lmadi: ' + xato.slice(0, 80) + ')' : ''));
  const tug = { inline_keyboard: [[{ text: '✅ Qabul qilish', callback_data: 'q:' + bel }, { text: '⛔ Rad etish', callback_data: 'r:' + bel }]] };
  if (png) { const ok = await botRasm(png, matn, tug); if (ok) return true; }
  return botTugmali(matn, tug);
}
// Imzo kutayotgan hujjatlarni tugmalar bilan ro'yxat qilib yuboradi
async function didoxImzoTugma() {
  didoxImzoMatn(); // ro'yxatni yangilaydi (cfg.didoxImzoRo)
  const ro = cfg.didoxImzoRo || [];
  if (!ro.length) return botYubor('✍️ Imzo kutayotgan hujjat yo\'q.');
  await botYubor('✍️ Imzo kutmoqda — ' + ro.length + ' ta. Quyidagilardan birini tanlang:');
  for (let i = 0; i < Math.min(ro.length, 10); i++) {
    const h = ro[i], bel = imzoBelgi(h);
    const matn = (i + 1) + '. ' + h.fnom + '\n' + String(h.tur).replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.kim || '') + '\n' + (h.summa ? h.summa + ' so\'m · ' : '') + (h.raqam || '');
    await botTugmali(matn, { inline_keyboard: [[{ text: '👁 Ko\'rish', callback_data: 'k:' + bel }, { text: '✅ Qabul', callback_data: 'q:' + bel }, { text: '⛔ Rad', callback_data: 'r:' + bel }]] });
  }
  if (ro.length > 10) await botYubor('… yana ' + (ro.length - 10) + ' ta bor. Raqami bo\'yicha: /kor 12, /imzo 12, /rad 12 sabab');
  return true;
}
async function didoxImzola(raqamlar) {
  const nat = [];
  for (const n of raqamlar.slice(0, 15)) {
    const h = hujjatOl(n);
    if (!h) { nat.push(n + ': hujjat topilmadi — ✍️ Imzo tugmasini bosing'); continue; }
    const f = firma(h.fid);
    if (!f) { nat.push(n + ': firma topilmadi'); continue; }
    if (!h.havola || !/didox\.uz\/documents\//.test(h.havola)) { nat.push(n + ': havola yo\'q'); continue; }
    const w = firmaOynasi(f, false);
    const tp = parolBoshla(f);
    try {
      await ochish(w, h.havola);
      const r = String(await kutib(w.webContents.executeJavaScript(DIDOX_IMZO_JS), 90e3, 'sahifa javob bermadi'));
      if (r !== 'BOSILDI') { nat.push(n + ': ' + r); break; }
      let ok = false;
      for (let i = 0; i < 30 && !ok; i++) {
        await sleep(2000);
        try { ok = JSON.parse(await kutib(w.webContents.executeJavaScript('JSON.stringify({i:/ИМЗОЛАНГАН|ПОДПИСАН|Imzolangan/i.test(document.body.innerText)})'), 20e3, 'javob yo\'q')).i; } catch (_) { /* */ }
      }
      nat.push(n + '. ' + (h.raqam || '') + ': ' + (ok ? 'imzolandi ✅' : 'imzo tasdiqlanmadi ⚠️'));
      log((f.nom || f.id) + ': Didox imzo — ' + (h.raqam || '') + ' — ' + (ok ? 'imzolandi' : 'tasdiqlanmadi'));
      if (!ok) break;
    } catch (e) { nat.push(n + ': xato — ' + (e && e.message || e)); break; }
    finally { tp(); }
  }
  return '✍️ Imzolash natijasi:\n' + nat.join('\n');
}

// ---------- AL Buxgalter paneliga yuborish ----------
// Didox hujjatlari va tovarlari panelning Supabase bazasiga yoziladi (rows jadvali).
// Parol faqat shu kompyuterda, shifrlangan holda saqlanadi.
let buxSess = null;
function buxParol() {
  try { const b = cfg.buxPw; if (!b || !safeStorage.isEncryptionAvailable()) return ''; return safeStorage.decryptString(Buffer.from(b, 'base64')); } catch (_) { return ''; }
}
function buxBor() { const c = cfg.bux || {}; return !!(c.url && c.key && c.email && cfg.buxPw); }
async function buxKirish() {
  if (buxSess && Date.now() < buxSess.exp) return buxSess.at;
  const c = cfg.bux || {};
  const r = await kutib(net.fetch(c.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: c.email, password: buxParol() }) }), 30e3, 'Buxgalter paneli javob bermadi');
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('panelga kirilmadi (' + (j.error_description || j.msg || j.message || r.status) + ')');
  buxSess = { at: j.access_token, exp: Date.now() + ((+j.expires_in || 3600) * 1000) - 60000 };
  return buxSess.at;
}
async function buxYubor(satrlar) {
  if (!buxBor() || !satrlar.length) return 0;
  // Bir xil (co,kind,id) qatorlar bo'lsa — bazaga yuborishda xato beradi, shuning uchun takrorlarni olib tashlaymiz
  const xar = new Map();
  for (const q of satrlar) xar.set(q.co + '|' + q.kind + '|' + q.id, q);
  satrlar = [...xar.values()];
  const c = cfg.bux; const at = await buxKirish(); let n = 0;
  for (let i = 0; i < satrlar.length; i += 200) {
    const qism = satrlar.slice(i, i + 200);
    const r = await kutib(net.fetch(c.url + '/rest/v1/rows?on_conflict=co,kind,id', { method: 'POST', headers: { apikey: c.key, Authorization: 'Bearer ' + at, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' } , body: JSON.stringify(qism) }), 60e3, 'Buxgalter paneli javob bermadi');
    if (!r.ok) { const t = await r.text().catch(() => ''); buxSess = null; throw new Error('panel xatosi ' + r.status + ' ' + String(t).slice(0, 120)); }
    n += qism.length;
  }
  return n;
}
const buxId = (s) => crypto.createHash('md5').update(String(s)).digest('hex').slice(0, 20);
async function buxDidox(f, hujjatlar, tovarlar) {
  if (!buxBor()) return;
  const co = String(f.nom || f.id).slice(0, 60);
  // korxonaning STIR/PINFL raqami — panel hujjatni qaysi korxonaga qo'shishni shundan biladi
  const kstir = String(f.inn || '').replace(/\D/g, '') || (String(f.nom || '').match(/(?:^|\D)(\d{9}|\d{14})(?:\D|$)/) || [])[1] || '';
  const kutyapti = new Set((((cfg.didoxImzo || {})[f.id]) || []).map((h) => String(h.raqam || '')).filter(Boolean));
  const ts = Date.now(); const satr = [];
  // Hujjat bo'yicha QQS va QQSsiz summa — tovarlar jadvalidan yig'iladi (ro'yxatda alohida ustun yo'q)
  const son = (v) => { const n = parseFloat(String(v == null ? '' : v).replace(/[\s\u00a0]/g, '').replace(',', '.')); return isNaN(n) ? 0 : n; };
  const pul = {};
  for (const t of (tovarlar || [])) {
    const k = String(t.hujjat || ''); if (!k) continue;
    pul[k] = pul[k] || { summa: 0, qqs: 0 };
    pul[k].summa += son(t.summa); pul[k].qqs += son(t.qqsSumma);
  }
  for (const h of (hujjatlar || [])) {
    if (!h || !h.tur) continue;
    const m = pul[String(h.raqam || '')] || null;
    satr.push({ co, kind: 'didox', id: buxId(co + '|' + (h.tur || '') + '|' + (h.raqam || '') + '|' + (h.kim || '')), deleted: false, ts,
      data: { tur: h.tur || '', raqam: h.raqam || '', sana: h.sana || '', kim: h.kim || '', holat: h.holat || '', jami: h.summa || '', summa: m ? m.summa : '', qqs: m ? m.qqs : '', yon: h.kiruvchi ? 'kirim' : 'chiqim', kstir, imzo: kutyapti.has(String(h.raqam || '')), havola: h.havola || '' } });
  }
  (tovarlar || []).forEach((t, i) => {
    satr.push({ co, kind: 'dtov', id: buxId(co + '|' + (t.hujjat || '') + '|' + (t.nom || '') + '|' + i), deleted: false, ts,
      data: { hujjat: t.hujjat || '', sana: t.sana || '', kim: t.yetkazib || '', stir: t.stir || '', tovar: t.nom || '', ikpu: t.ikpu || '', birlik: t.birlik || '', miqdor: t.miqdor || '', narx: t.narx || '', summa: t.summa || '', qqs: t.qqs || '', qqssumma: t.qqsSumma || '', jami: t.jami || '' } });
  });
  const n = await buxYubor(satr);
  if (n) log((f.nom || f.id) + ': Buxgalter paneliga ' + n + ' ta qator yuborildi');
}


// ---------- Bank ko'chirmasi: papkani kuzatib, panelga yuboradi ----------
// .xlsx ni qo'shimcha kutubxonasiz o'qiymiz: xlsx — bu ichida XML bo'lgan zip fayl.
function zipOchish(buf) {
  const out = {};
  let e = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 66000; i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('fayl zip emas');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16);
  for (let k = 0; k < n; k++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const usul = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28),
      el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const nom = buf.toString('utf8', p + 46, p + 46 + nl);
    const lnl = buf.readUInt16LE(lho + 26), lel = buf.readUInt16LE(lho + 28);
    const b = buf.slice(lho + 30 + lnl + lel, lho + 30 + lnl + lel + csize);
    try { out[nom] = usul === 0 ? b : zlib.inflateRawSync(b); } catch (_) { /* o'tkazamiz */ }
    p += 46 + nl + el + cl;
  }
  return out;
}
const xmlMatn = (x) => String(x).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const ustunRaqam = (r) => { const m = String(r).match(/^([A-Z]+)/); if (!m) return 0; let n = 0; for (const c of m[1]) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };
// Excel sanasi raqam bo'lib keladi: 1899-12-30 dan boshlab kunlar soni
function excelSana(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
  const p = (x) => String(x).padStart(2, '0');
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}
function xlsxQatorlar(buf) {
  const z = zipOchish(buf);
  const sh = Object.keys(z).find((k) => /^xl\/worksheets\/sheet1\.xml$/.test(k)) || Object.keys(z).find((k) => /^xl\/worksheets\/.*\.xml$/.test(k));
  if (!sh) throw new Error('varaq topilmadi');
  let ss = [];
  if (z['xl/sharedStrings.xml']) ss = (z['xl/sharedStrings.xml'].toString('utf8').match(/<si[\s>][\s\S]*?<\/si>|<si\/>/g) || []).map((x) => xmlMatn((x.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).join('')));
  const xml = z[sh].toString('utf8'), out = [];
  for (const tr of (xml.match(/<row[\s>][\s\S]*?<\/row>|<row[^>]*\/>/g) || [])) {
    const qator = [];
    for (const td of (tr.match(/<c[\s>][\s\S]*?<\/c>|<c[^>]*\/>/g) || [])) {
      const r = (td.match(/\sr="([A-Z]+\d+)"/) || [])[1] || '', t = (td.match(/\st="(\w+)"/) || [])[1] || '';
      const v = (td.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      const isx = (td.match(/<is>[\s\S]*?<\/is>/) || [])[0];
      let q = '';
      if (t === 's' && v != null) q = ss[+v] || '';
      else if (isx) q = xmlMatn(isx);
      else if (v != null) q = xmlMatn(v);
      qator[r ? ustunRaqam(r) : qator.length] = q;
    }
    out.push(qator);
  }
  return out;
}
function csvQatorlar(matn) {
  const satr = matn.split(/\r?\n/).filter((x) => x.trim());
  if (!satr.length) return [];
  const aj = [';', '\t', ',', '|'].map((c) => [c, satr.slice(0, 20).reduce((a, l) => a + (l.split(c).length - 1), 0)]).sort((a, b) => b[1] - a[1])[0][0];
  const out = [];
  for (const l of satr) {
    const q = []; let cur = '', ich = false;
    for (let i = 0; i < l.length; i++) {
      const c = l[i];
      if (ich) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else ich = false; } else cur += c; }
      else if (c === '"' && !cur) ich = true;
      else if (c === aj) { q.push(cur.trim()); cur = ''; }
      else cur += c;
    }
    q.push(cur.trim()); out.push(q);
  }
  return out;
}
function bankSana(v) {
  if (v == null || v === '') return '';
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4})/); if (m) return m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
  const n = parseFloat(s);
  if (!isNaN(n) && n > 20000 && n < 80000 && /^\d+(\.\d+)?$/.test(s)) return excelSana(n);
  return '';
}
function bankSon(v) {
  if (v == null) return NaN;
  let s = String(v).replace(/[\s\u00a0]/g, ''); if (!s) return NaN;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}
// Ustunlarni sarlavha so'zidan, topilmasa — ma'lumotning o'zidan topamiz
function bankUstunlar(qatorlar) {
  const bosh = qatorlar.slice(0, 15), en = Math.max(0, ...bosh.map((r) => r.length));
  let sana = -1, izoh = -1, kirim = -1, chiqim = -1;
  for (const r of bosh) {
    for (let i = 0; i < r.length; i++) {
      const t = String(r[i] || '').toLowerCase();
      if (!t) continue;
      if (sana < 0 && /^(sana|дата|date)/.test(t)) sana = i;
      if (izoh < 0 && /(izoh|назначени|наименование платежа|to.?lov|maqsad|описание|содержан|izohi)/.test(t)) izoh = i;
      if (kirim < 0 && /(kirim|приход|кредит|credit|поступлени)/.test(t)) kirim = i;
      if (chiqim < 0 && /(chiqim|расход|дебет|debet|debit|списан)/.test(t)) chiqim = i;
    }
    if (sana >= 0 && (kirim >= 0 || chiqim >= 0)) break;
  }
  if (sana < 0 || izoh < 0 || (kirim < 0 && chiqim < 0)) {
    const ds = [], ns = [], ts = [];
    for (let i = 0; i < en; i++) {
      let d = 0, n = 0, t = 0, c = 0, mx = 0;
      for (const r of qatorlar.slice(0, 200)) {
        const v = r[i]; if (v === '' || v == null) continue; c++;
        if (bankSana(v)) d++; else if (!isNaN(bankSon(v))) { n++; mx = Math.max(mx, Math.abs(bankSon(v))); } else t += String(v).length;
      }
      ds[i] = d; ns[i] = (n >= 2 && mx >= 1000) ? n : 0; ts[i] = c ? t / c : 0;
    }
    if (sana < 0) sana = ds.indexOf(Math.max(...ds));
    if (izoh < 0 && Math.max(...ts) > 0) izoh = ts.indexOf(Math.max(...ts));
    const pul = []; ns.forEach((x, i) => { if (i !== sana && x > 0) pul.push(i); });
    if (kirim < 0 && chiqim < 0) { kirim = pul[0] != null ? pul[0] : -1; chiqim = pul[1] != null ? pul[1] : -1; }
  }
  return { sana, izoh, kirim, chiqim };
}
function bankOqish(qatorlar) {
  const U = bankUstunlar(qatorlar); const out = [];
  if (U.sana < 0) return { satrlar: out, U };
  for (const r of qatorlar) {
    const dt = bankSana(r[U.sana]); if (!dt) continue;
    const k = U.kirim >= 0 ? bankSon(r[U.kirim]) : NaN, c = U.chiqim >= 0 ? bankSon(r[U.chiqim]) : NaN;
    let yon = '', summa = 0;
    if (U.kirim >= 0 && U.chiqim >= 0) { if (k > 0) { yon = 'in'; summa = k; } else if (c > 0) { yon = 'out'; summa = c; } else continue; }
    else { const v = isNaN(k) ? c : k; if (isNaN(v) || v === 0) continue; yon = v < 0 ? 'out' : 'in'; summa = Math.abs(v); }
    out.push({ date: dt, desc: String(U.izoh >= 0 ? (r[U.izoh] || '') : '').slice(0, 160), sum: summa, dir: yon });
  }
  return { satrlar: out, U };
}
// Panelga bank harakatlarini yuboradi (kind: bank)
async function bankPanelga(korxona, satrlar) {
  if (!buxBor() || !satrlar.length) return 0;
  const ts = Date.now();
  const qator = satrlar.map((b) => {
    const id = buxId(korxona + '|' + b.date + '|' + b.desc + '|' + b.sum + '|' + b.dir);
    return { co: korxona, kind: 'bank', id, deleted: false, ts, data: { id, date: b.date, desc: b.desc, sum: b.sum, dir: b.dir } };
  });
  return buxYubor(qator);
}
// Papkadagi yangi ko'chirma fayllarini o'qiydi
async function bankTekshir() {
  try {
    const dir = cfg.bankPapka, co = (cfg.bankKorxona || '').trim();
    if (!dir || !co || !buxBor()) return;
    if (!fs.existsSync(dir)) { if (!cfg.bankOgoh) { cfg.bankOgoh = 1; saqla(); log('Bank papkasi topilmadi: ' + dir); } return; }
    cfg.bankOgoh = 0;
    cfg.bankFayl = cfg.bankFayl || {};
    const fayllar = fs.readdirSync(dir).filter((x) => /\.(xlsx|csv|txt)$/i.test(x)).slice(0, 200);
    for (const nom of fayllar) {
      const yoli = path.join(dir, nom);
      let st; try { st = fs.statSync(yoli); } catch (_) { continue; }
      const belgi = String(Math.round(st.mtimeMs)) + ':' + st.size;
      if (cfg.bankFayl[nom] === belgi) continue;
      let qatorlar = [];
      try {
        const buf = fs.readFileSync(yoli);
        if (/\.xlsx$/i.test(nom)) qatorlar = xlsxQatorlar(buf);
        else { let t = buf.toString('utf8'); if (/\ufffd/.test(t)) t = buf.toString('latin1'); qatorlar = csvQatorlar(t); }
      } catch (e) { cfg.bankFayl[nom] = belgi; saqla(); log('Bank fayli o\'qilmadi (' + nom + '): ' + (e && e.message || e)); continue; }
      const r = bankOqish(qatorlar);
      cfg.bankFayl[nom] = belgi; saqla();
      if (!r.satrlar.length) { log('Bank fayli: ' + nom + ' — harakat topilmadi (ustunlar tanilmadi)'); await botYubor('🏦 ' + nom + ' o\'qildi, lekin harakat topilmadi. Ko\'chirmani boshqa ko\'rinishda saqlab ko\'ring.'); continue; }
      let yub = 0;
      try { yub = await bankPanelga(co, r.satrlar); }
      catch (e) { log('Bank harakatlari panelga yuborilmadi: ' + (e && e.message || e)); continue; }
      const kir = r.satrlar.filter((x) => x.dir === 'in'), chi = r.satrlar.filter((x) => x.dir === 'out');
      const jam = (a) => a.reduce((t, x) => t + x.sum, 0);
      log('🏦 ' + nom + ': ' + yub + ' ta harakat panelga yuborildi (' + co + ')');
      await botYubor('🏦 Bank ko\'chirmasi o\'qildi — ' + co + '\nFayl: ' + nom + '\nKirim: ' + kir.length + ' ta · ' + botPul(jam(kir)) + '\nChiqim: ' + chi.length + ' ta · ' + botPul(jam(chi)) + '\nPanelning «Bank» bo\'limida ko\'rinadi.');
    }
    const bor = new Set(fayllar);
    for (const k of Object.keys(cfg.bankFayl)) if (!bor.has(k)) delete cfg.bankFayl[k];
    saqla();
  } catch (e) { log('Bank papkasi: ' + (e && e.message || e)); }
}

// ---------- Zaxira: 1C bazasi, panel ma'lumoti va sozlamalar nusxasi ----------
function olcham(p) {
  let n = 0;
  const yur = (x) => {
    let st; try { st = fs.statSync(x); } catch (_) { return; }
    if (st.isDirectory()) { for (const q of fs.readdirSync(x)) yur(path.join(x, q)); } else n += st.size;
  };
  yur(p); return n;
}
const mb = (n) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB';
// Panel ma'lumotini (hamma qatorlar) JSON qilib oladi
async function panelNusxa() {
  if (!buxBor()) return null;
  const c = cfg.bux, at = await buxKirish(), hammasi = [];
  for (let sahifa = 0; sahifa < 60; sahifa++) {
    const r = await kutib(net.fetch(c.url + '/rest/v1/rows?select=*&order=ts.asc&limit=1000&offset=' + (sahifa * 1000),
      { headers: { apikey: c.key, Authorization: 'Bearer ' + at } }), 60e3, 'panel javob bermadi');
    if (!r.ok) throw new Error('panel xatosi ' + r.status);
    const q = await r.json();
    hammasi.push(...q);
    if (q.length < 1000) break;
  }
  return hammasi;
}
async function zaxiraQil(qolda) {
  const joy = cfg.zaxJoy;
  if (!joy) { if (qolda) log('Zaxira papkasi tanlanmagan'); return ''; }
  if (!fs.existsSync(joy)) throw new Error('zaxira papkasi topilmadi: ' + joy);
  const d = new Date(), p2 = (x) => String(x).padStart(2, '0');
  const nom = 'zaxira-' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes());
  const dir = path.join(joy, nom);
  fs.mkdirSync(dir, { recursive: true });
  const hisobot = [];
  // 1C bazasi
  if (cfg.zaxManba) {
    if (!fs.existsSync(cfg.zaxManba)) hisobot.push('1C bazasi topilmadi');
    else {
      fs.cpSync(cfg.zaxManba, path.join(dir, '1C'), { recursive: true, force: true });
      hisobot.push('1C bazasi ' + mb(olcham(path.join(dir, '1C'))));
    }
  }
  // robot sozlamalari
  try { fs.copyFileSync(CFG_FILE, path.join(dir, 'robot-sozlama.json')); hisobot.push('robot sozlamalari'); } catch (_) { /* */ }
  // panel ma'lumoti
  try {
    const q = await panelNusxa();
    if (q) { fs.writeFileSync(path.join(dir, 'panel.json'), JSON.stringify(q), 'utf8'); hisobot.push('panel ' + q.length + ' qator'); }
  } catch (e) { hisobot.push('panel olinmadi (' + String(e && e.message || e).slice(0, 60) + ')'); }
  // eski nusxalarni tozalash
  const son = Math.max(2, Math.min(60, +cfg.zaxSon || 7));
  try {
    const bor = fs.readdirSync(joy).filter((x) => /^zaxira-\d{4}-\d{2}-\d{2}-\d{4}$/.test(x)).sort();
    for (const eski of bor.slice(0, Math.max(0, bor.length - son))) {
      try { fs.rmSync(path.join(joy, eski), { recursive: true, force: true }); } catch (_) { /* */ }
    }
  } catch (_) { /* */ }
  log('💾 Zaxira saqlandi: ' + dir + ' — ' + hisobot.join(', '));
  return dir + '\n' + hisobot.join('\n');
}
async function zaxTekshir(qolda) {
  try {
    if (!qolda && (cfg.zaxYoq || !cfg.zaxJoy)) return;
    const vaqt = /^\d{2}:\d{2}$/.test(cfg.zaxVaqt || '') ? cfg.zaxVaqt : '22:00';
    const d = new Date(), p2 = (x) => String(x).padStart(2, '0');
    const kod = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    if (!qolda) {
      if (cfg.zaxOxirgi === kod) return;
      if (p2(d.getHours()) + ':' + p2(d.getMinutes()) < vaqt) return;
      if (ishlayapti || akIsh) return; // ish tugaguncha kutamiz
    }
    const nat = await zaxiraQil(qolda);
    if (!nat) return;
    cfg.zaxOxirgi = kod; cfg.zaxXato = 0; saqla();
    await botYubor('💾 Zaxira saqlandi\n' + nat);
  } catch (e) {
    cfg.zaxXato = (+cfg.zaxXato || 0) + 1; saqla();
    log('Zaxira saqlanmadi: ' + (e && e.message || e));
    if (cfg.zaxXato >= 2) await botYubor('⚠️ Zaxira ' + cfg.zaxXato + ' marta ketma-ket saqlanmadi: ' + String(e && e.message || e).slice(0, 120) + '\nPapka joyidami, diskda joy bormi — tekshiring.');
  }
}
// ---------- Didox: ertalabki yig'ma xabar ----------
function didoxBugunSana() { const d = new Date(); const p = (x) => String(x).padStart(2, '0'); return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear(); }
function didoxKunlikMatn() {
  const bugun = didoxBugunSana();
  const dd = cfg.firmalar.filter((f) => f.platforma === 'didox');
  if (!dd.length) return '';
  const q = []; let jk = 0, jc = 0, ji = 0, sk = 0, sc = 0;
  for (const f of dd) {
    const kir = ((cfg.didoxOxirgi || {})[f.id] || []).filter((h) => String(h.sana || '').includes(bugun));
    const chi = ((cfg.didoxChiq || {})[f.id] || []).filter((h) => String(h.sana || '').includes(bugun));
    const im = ((cfg.didoxImzo || {})[f.id] || []).length;
    const s1 = kir.reduce((a, h) => a + botSon(h.summa), 0);
    const s2 = chi.reduce((a, h) => a + botSon(h.summa), 0);
    jk += kir.length; jc += chi.length; ji += im; sk += s1; sc += s2;
    if (!kir.length && !chi.length && !im) continue;
    q.push('• ' + (f.nom || f.id) + ': kirim ' + kir.length + (s1 ? ' (' + botPul(s1) + ')' : '') +
      ' · chiqim ' + chi.length + (s2 ? ' (' + botPul(s2) + ')' : '') + (im ? ' · imzo kutmoqda ' + im : ''));
  }
  return '📅 Didox — kunlik yig\'ma (' + bugun + ')\n' +
    'Kirim: ' + jk + ' ta' + (sk ? ' · ' + botPul(sk) : '') + '\n' +
    'Chiqim: ' + jc + ' ta' + (sc ? ' · ' + botPul(sc) : '') + '\n' +
    'Imzo kutmoqda: ' + ji + ' ta\n' + (q.length ? '\n' + q.join('\n') : '\nBugun yangi hujjat yo\'q.');
}
// Belgilangan vaqtdan keyin kuniga bir marta yuboriladi (kompyuter o'chiq bo'lsa — yoqilgach)
async function didoxKunlikTekshir() {
  try {
    if (cfg.kunlikYoq) return;
    if (!botToken() || !cfg.botChat) return;
    const vaqt = /^\d{2}:\d{2}$/.test(cfg.kunlikVaqt || '') ? cfg.kunlikVaqt : '08:30';
    const d = new Date(); const p = (x) => String(x).padStart(2, '0');
    const kod = d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    if (cfg.kunlikOxirgi === kod) return;
    if (p(d.getHours()) + ':' + p(d.getMinutes()) < vaqt) return;
    const m = didoxKunlikMatn(); if (!m) return;
    cfg.kunlikOxirgi = kod; saqla();
    if (await botYubor(m)) log('Didox kunlik yig\'ma xabari yuborildi');
  } catch (e) { log('Kunlik yig\'ma: ' + (e && e.message || e)); }
}
async function buxUrin(f, hujjatlar, tovarlar) {
  if (!buxBor()) return;
  try { await buxDidox(f, hujjatlar, tovarlar); }
  catch (e) { log((f.nom || f.id) + ': Buxgalter paneliga yuborilmadi — ' + (e && e.message || e)); }
}
// Didox: yangi kiruvchi hujjatlar haqida Telegram xabari. Har hujjat bir marta aytiladi; birinchi yig'ishda faqat ro'yxat saqlanadi.
async function didoxXabar(f, hujjatlar, w) {
  cfg.didox = cfg.didox || {};
  const birinchi = !cfg.didox[f.id];
  const korilgan = new Set(cfg.didox[f.id] || []);
  const kalit = (h) => (h.tur || '') + '|' + (h.raqam || '') + '|' + (h.kim || '');
  const kir = hujjatlar.filter((h) => h && h.kiruvchi);
  const yangi = kir.filter((h) => !korilgan.has(kalit(h)));
  for (const h of kir) korilgan.add(kalit(h));
  cfg.didox[f.id] = [...korilgan].slice(-800);
  cfg.didoxOxirgi = cfg.didoxOxirgi || {}; cfg.didoxOxirgi[f.id] = kir.slice(0, 60);
  cfg.didoxChiq = cfg.didoxChiq || {}; cfg.didoxChiq[f.id] = hujjatlar.filter((h) => h && h.tur && !h.kiruvchi).slice(0, 60);
  cfg.didoxVaqt = Date.now();
  saqla();
  if (birinchi) { log((f.nom || f.id) + ': Didox — ' + kir.length + ' ta kiruvchi hujjat ro\'yxatga olindi (birinchi marta, xabar yuborilmadi)'); await buxUrin(f, hujjatlar, []); return; }
  if (!yangi.length) { log((f.nom || f.id) + ': Didox — yangi hujjat yo\'q'); await buxUrin(f, hujjatlar, []); return; }
  log((f.nom || f.id) + ': Didox — ' + yangi.length + ' ta YANGI kiruvchi hujjat');
  let fayl = '', tv = [];
  if (w) { tv = await didoxTovarlar(f, w, yangi); fayl = didoxCsv(f, tv); if (fayl) log((f.nom || f.id) + ': ' + tv.length + ' ta tovar jadvalga yozildi — ' + fayl); }
  await buxUrin(f, hujjatlar, tv);
  // Har bir yangi hujjat alohida xabar bo'lib keladi — ostida «Ko'rish / Qabul / Rad» tugmalari bilan
  const bosh = '📥 Didox — yangi hujjat\n' + (f.nom || f.id) + ' — ' + yangi.length + ' ta' + (fayl ? '\n📄 Tovarlar jadvali: ' + fayl : '');
  if (!(await botYubor(bosh))) { log('Didox xabari yuborilmadi: bot tokeni yoki chat yo\'q («🤖 Bot» tugmasi)'); return; }
  log('📨 Didox xabari botga yuborildi');
  for (const h of yangi.slice(0, 10)) {
    const bel = imzoBelgi({ fid: f.id, fnom: f.nom || f.id, tur: h.tur, raqam: h.raqam, kim: h.kim, summa: h.summa, sana: h.sana, havola: h.havola });
    const matn = String(h.tur || '').replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + '\n' + (h.kim || '') + '\n' + (h.summa ? h.summa + ' so\'m' : '') + (h.raqam ? ' · ' + h.raqam : '') + (h.sana ? ' · ' + h.sana : '');
    await botTugmali(matn, { inline_keyboard: [[{ text: '👁 Ko\'rish', callback_data: 'k:' + bel }, { text: '✅ Qabul', callback_data: 'q:' + bel }, { text: '⛔ Rad', callback_data: 'r:' + bel }]] });
  }
  if (yangi.length > 10) await botYubor('… yana ' + (yangi.length - 10) + ' ta yangi hujjat bor — ✍️ Imzo tugmasidan ko\'ring');
}
async function hammasi() {
  if (ishlayapti) return;
  if (akIsh) { keyingi = Date.now() + 10 * 60e3; clearTimeout(taymer); taymer = setTimeout(hammasi, 10 * 60e3); holatYubor(); return; }
  ishlayapti = true; holatYubor();
  log('Hamma firmalar yig\'ilmoqda…');
  // Har firmaga umumiy chegara: biror qadam (sahifa, tarmoq, sayt javobi) qotib qolsa — tashlab, keyingisiga o'tamiz
  for (const f of cfg.firmalar) {
    if (f.ochiq === false) continue;
    try { await kutib(yigish(f.id), 14 * 60e3, 'yig\'ish 14 daqiqada tugamadi — o\'tkazib yuborildi'); }
    catch (e) { yangila(f, { holat: 'xato', xato: String(e && e.message || e).slice(0, 200), bosqich: '' }); log((f.nom || f.id) + ': ' + (e && e.message || e)); }
  }
  ishlayapti = false;
  rejala();
  log('Tayyor. Keyingi yig\'ish: ' + (cfg.avto ? new Date(keyingi).toLocaleTimeString('ru-RU') : 'avtomatik o\'chiq'));
}
function rejala() {
  clearTimeout(taymer);
  if (!cfg.avto) { keyingi = 0; holatYubor(); return; }
  const ms = Math.max(15, +cfg.har || 60) * 60e3;
  keyingi = Date.now() + ms; holatYubor();
  taymer = setTimeout(hammasi, ms);
}

// ---------- 📝 Taklif navbati (2-bosqich) ----------
// Saytda narx belgilanadi → bu yerda chiqadi → "Ochish va to'ldirish": lot sahifasi ochiladi, "Taklif berish" bosiladi,
// narx yoziladi. Hisob raqamini tanlash, "Yuborish" va E-IMZO tasdig'ini XODIMNING O'ZI qiladi.
const API = 'https://dbdtnujcospnsuwwazbs.supabase.co/functions/v1/birja';
let NAVBAT = [];
async function api(q, o = {}) {
  const r = await net.fetch(API + q, { method: o.method || 'GET', headers: { 'Content-Type': 'application/json', 'x-sessiya': cfg.ses || '' }, body: o.body ? JSON.stringify(o.body) : undefined });
  let j = {}; try { j = await r.json(); } catch (_) { /* */ }
  if (!r.ok || j.ok === false) throw new Error(j.xato || ('HTTP ' + r.status));
  return j;
}
const kalit = (n) => String(n || '').toUpperCase().replace(/\.{2,}|…/g, '').replace(/["'«»“”‘’`ʻʼ]/g, '').replace(/(^|\s)(MCHJ|МЧЖ|OOO|ООО|XK|AJ|QK|YATT|YTT)(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
function firmaTop(korxona) {
  const a = kalit(korxona);
  return cfg.firmalar.find((f) => { const b = kalit(f.nom); if (!a || !b) return false; if (a === b) return true; const [q, w] = a.length < b.length ? [a, b] : [b, a]; return q.length >= 10 && w.startsWith(q); });
}
async function navbatOl() {
  if (!cfg.ses) return;
  try {
    const j = await api('?navbat=1&holat=kutilmoqda,ochildi,xato');
    NAVBAT = (j.navbat || []).filter((r) => !r.tugash || new Date(r.tugash).getTime() > Date.now()).map((r) => { const f = firmaTop(r.korxona); return { ...r, fid: f ? f.id : null, fnom: f ? f.nom : '' }; });
    send('navbat', NAVBAT);
  } catch (e) {
    send('navbat', NAVBAT);
    // Sayt sessiyasi tugagan bo'lsa — darhol ko'rsatamiz (aks holda navbat ham, Telegram hisobot ham jim qoladi)
    if (/kirish kerak/i.test(e.message || '') && cfg.ses) { cfg.ses = ''; saqla(); holatYubor(); log('❗ AL-BIRJACHIM sayt sessiyasi tugagan — «🔗 Ulash» ni qayta bosing'); bildir('AL-BIRJACHIM Ishchi', 'Sayt sessiyasi tugagan — «🔗 Ulash» ni bosing'); }
  }
}
function toldirishSkripti(narx) {
  return `(async()=>{const sl=ms=>new Promise(r=>setTimeout(r,ms));
  let b=null;for(let i=0;i<40&&!b;i++){b=[...document.querySelectorAll('button')].find(x=>/^\\s*Taklif berish\\s*$/i.test(x.textContent)&&x.offsetParent);if(!b)await sl(500);}
  if(!b)return 'TUGMA_YOQ';
  b.click();
  let inp=null;for(let i=0;i<25&&!inp;i++){await sl(400);const m=[...document.querySelectorAll('[role=dialog],.modal-content,.modal')].find(x=>x.offsetParent&&/Taklif shakli/i.test(x.textContent));
    if(m)inp=[...m.querySelectorAll('input')].find(x=>x.offsetParent&&x.type!=='hidden'&&x.type!=='checkbox'&&!x.readOnly&&!x.closest('ng-select,.ng-select'));}
  if(!inp)return 'FORMA_YOQ';
  const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
  inp.focus();set.call(inp,${JSON.stringify(String(narx))});
  ['input','change','keyup','blur'].forEach(t=>inp.dispatchEvent(new Event(t,{bubbles:true})));
  inp.style.outline='3px solid #22a35a';
  return 'OK:'+inp.value;})()`;
}
async function tkOch(id) {
  const r = NAVBAT.find((x) => x.id === id); if (!r) return { xato: 'Vazifa topilmadi — ro\'yxatni yangilang' };
  const f = r.fid && firma(r.fid);
  if (!f) return { xato: '"' + r.korxona + '" firmasi bu dasturga ulanmagan — avval «Firma qo\'shish»' };
  const w = firmaOynasi(f, true);
  await ochish(w, 'https://xarid.uzex.uz/shop/lot-details/' + encodeURIComponent(r.lot_id || String(r.lot).slice(-7)));
  let n = '';
  try { n = await w.webContents.executeJavaScript(toldirishSkripti(Math.round(+r.narx * 100) / 100)); } catch (e) { n = 'XATO:' + e.message; }
  if (!String(n).startsWith('OK')) {
    const sabab = n === 'TUGMA_YOQ' ? '"Taklif berish" tugmasi yo\'q — firma sessiyasi tugagan bo\'lishi mumkin («Kirish») yoki lot yopilgan' : n === 'FORMA_YOQ' ? 'Taklif oynasi ochilmadi' : String(n);
    log((f.nom || f.id) + ': ' + r.lot + ' — ' + sabab);
    return { xato: sabab };
  }
  try { await api('?navbat_holat=1', { method: 'POST', body: { id, holat: 'ochildi' } }); } catch (_) { /* */ }
  log((f.nom || f.id) + ': ' + r.lot + ' ochildi, narx ' + r.narx + ' yozildi — hisob raqamini tanlab, "Yuborish" ni bosing va E-IMZO bilan tasdiqlang');
  navbatOl();
  return { ok: true };
}

// ---------- 🔑 E-IMZO paroli (Avtopilotdek): robot E-IMZO oynasi chiqqanda parolni o'zi yozadi ----------
// Parol faqat shu kompyuterda, Windows (DPAPI) bilan shifrlangan holda sozlama.json ichida saqlanadi; hech qayerga yuborilmaydi.
// Yozish — Windows'ning o'zi orqali (PowerShell + SendKeys): E-IMZO'ning parol oynasi topilganda parol + Enter yuboriladi.
const EIMZO_PS = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class BJW {
  public delegate bool EP(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EP p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  public static string Cls(IntPtr h) { var sb = new StringBuilder(256); GetClassName(h, sb, 256); return sb.ToString(); }
  public static List<long[]> Top() {
    var r = new List<long[]>();
    EnumWindows((h, l) => { if (IsWindowVisible(h)) { uint pid; GetWindowThreadProcessId(h, out pid); r.Add(new long[] { (long)h, pid }); } return true; }, IntPtr.Zero);
    return r;
  }
  public static string Title(IntPtr h) { var sb = new StringBuilder(512); GetWindowText(h, sb, 512); return sb.ToString(); }
}
"@
if (-not ('BJW' -as [type])) { Write-Output 'TIP_YOQ'; exit }
Write-Output 'TAYYOR'
$parol = [Console]::In.ReadLine()
$fRuxsat = ([Console]::In.ReadLine() -eq 'F')
$fVaqt = [DateTime]::MinValue
$yoz = -join ($parol.ToCharArray() | ForEach-Object { if ('+^%~(){}[]'.Contains([string]$_)) { '{' + $_ + '}' } else { [string]$_ } })
$korilgan = @{}
$nomlar = @{}
$korgan = @{}
$yozuvlar = @()
$sh = New-Object -ComObject WScript.Shell
foreach ($w in [BJW]::Top()) { $korgan[[string]$w[0]] = 1 }
while ($true) {
  $hozir = @{}
  foreach ($w in [BJW]::Top()) {
    $h = [IntPtr]$w[0]; $pi = $w[1]
    if (-not $nomlar.ContainsKey($pi)) { $p = Get-Process -Id $pi -ErrorAction SilentlyContinue; if ($p) { $nomlar[$pi] = $p.ProcessName } else { $nomlar[$pi] = '' } }
    $t = [BJW]::Title($h)
    $cls = [BJW]::Cls($h)
    $kk = [string]$w[0]
    if (-not $korgan.ContainsKey($kk)) { $korgan[$kk] = 1; Write-Output ('OYNA ' + $nomlar[$pi] + ' | ' + $cls + ' | ' + $t) }
    if ($t -eq '' -and $cls -notmatch 'SunAwt') { continue }
    $bu = ($t -match 'E-?IMZO') -or ($nomlar[$pi] -match 'E-?IMZO') -or ($cls -match 'SunAwtDialog') -or (($nomlar[$pi] -match 'javaw?$') -and ($t -match 'парол|parol|password|ключ|kalit'))
    if (-not $bu) { continue }
    $k = [string]$w[0]
    $hozir[$k] = 1
    if ($korilgan.ContainsKey($k)) {
      if ($korilgan[$k] -ne [DateTime]::MinValue -and ((Get-Date) - $korilgan[$k]).TotalSeconds -gt 10) { Write-Output ('XATO ' + $t); $korilgan[$k] = [DateTime]::MinValue }
      continue
    }
    Start-Sleep -Milliseconds 500
    # Klaviaturasiz usul oldingi safar ishlamagan bo'lsa (parol oynasi 40 soniya ichida qayta chiqdi) — butunlay o'chiriladi
    if ($fRuxsat -and $fVaqt -ne [DateTime]::MinValue -and ((Get-Date) - $fVaqt).TotalSeconds -lt 40) { $fRuxsat = $false; Write-Output 'FOKUSSIZ_YOQ' }
    $oldin = [BJW]::GetForegroundWindow()
    $fOk = $false
    if ($fRuxsat -and $oldin -ne $h) {
      # 1) Klaviaturasiz: parol to'g'ridan-to'g'ri E-IMZO oynasiga xabar qilib yuboriladi — foydalanuvchi ishlayotgan oynaga tegilmaydi
      [BJW]::PostMessage($h, 0x0006, [IntPtr]1, [IntPtr]::Zero) | Out-Null
      [BJW]::PostMessage($h, 0x0007, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
      Start-Sleep -Milliseconds 300
      foreach ($c in $parol.ToCharArray()) { [BJW]::PostMessage($h, 0x0102, [IntPtr][int]$c, [IntPtr]1) | Out-Null; Start-Sleep -Milliseconds 15 }
      Start-Sleep -Milliseconds 150
      [BJW]::PostMessage($h, 0x0100, [IntPtr]13, [IntPtr]0x001C0001) | Out-Null
      [BJW]::PostMessage($h, 0x0102, [IntPtr]13, [IntPtr]0x001C0001) | Out-Null
      [BJW]::PostMessage($h, 0x0101, [IntPtr]13, [IntPtr]0x001C0001) | Out-Null
      for ($i = 0; $i -lt 12; $i++) { Start-Sleep -Milliseconds 250; if (-not [BJW]::IsWindowVisible($h)) { $fOk = $true; break } }
      if ($fOk) { $fVaqt = Get-Date; Write-Output 'FOKUSSIZ_OK' }
    }
    if (-not $fOk) {
      # 2) Klaviatura orqali (eski usul): oyna oldinga olinadi, maydon tozalanib parol yoziladi, keyin oldingi oyna qaytariladi
      [BJW]::ShowWindow($h, 9) | Out-Null
      [BJW]::SetForegroundWindow($h) | Out-Null
      Start-Sleep -Milliseconds 250
      if ([BJW]::GetForegroundWindow() -ne $h) { $sh.AppActivate([int]$pi) | Out-Null; [System.Windows.Forms.SendKeys]::SendWait('%'); [BJW]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 250 }
      if ([BJW]::GetForegroundWindow() -ne $h) { Write-Output ('FOKUS ' + $t); $korilgan[$k] = Get-Date; continue }
      [System.Windows.Forms.SendKeys]::SendWait('^a{DEL}' + $yoz + '{ENTER}')
      Start-Sleep -Milliseconds 400
      if ($oldin -ne [IntPtr]::Zero -and $oldin -ne $h) { [BJW]::SetForegroundWindow($oldin) | Out-Null }
    }
    $korilgan[$k] = Get-Date
    Write-Output ('YOZILDI ' + $t)
    # Himoya: 40 soniyada 3 martadan ko'p so'ralsa — parol qabul qilinmayapti; yozishni to'xtatamiz (takror yozmaslik uchun)
    $yozuvlar = @($yozuvlar | Where-Object { ((Get-Date) - $_).TotalSeconds -lt 40 }) + (Get-Date)
    if ($yozuvlar.Count -ge 3) {
      if ($fRuxsat) { $fRuxsat = $false; $yozuvlar = @(); Write-Output 'FOKUSSIZ_YOQ' }  # avval klaviatura usuliga qaytamiz
      else { Write-Output 'TAKROR'; exit }
    }
  }
  foreach ($k in @($korilgan.Keys)) { if (-not $hozir.ContainsKey($k)) { $korilgan.Remove($k) } }
  Start-Sleep -Milliseconds 500
}
`;
function eimzoParol(f) {
  try {
    const b = (cfg.eimzo || {})[f.id] || (cfg.eimzo || {})['*']; // firma paroli, bo'lmasa — hamma firmalar uchun umumiy
    if (!b || !safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(b, 'base64'));
  } catch (_) { return ''; }
}
// Parol yozuvchini ishga tushiradi; qaytgan funksiya uni to'xtatadi
function parolBoshla(f) {
  const parol = eimzoParol(f);
  if (!parol || process.platform !== 'win32') return () => {};
  let p = null;
  try {
    const ps1 = path.join(app.getPath('userData'), 'eimzo.ps1');
    fs.writeFileSync(ps1, EIMZO_PS, 'utf8');
    p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ps1], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    p.stdin.write(parol + '\r\n' + (cfg.eimzoFokussiz === false ? 'K' : 'F') + '\r\n');
    let fAyt = false;
    let n = 0, oy = 0; const t0 = Date.now();
    p.stdout.on('data', (d) => {
      for (const q of String(d).split(/\r?\n/).filter(Boolean)) {
        if (/^YOZILDI/.test(q)) { n++; if (n <= 3 || n % 10 === 0) log((f.nom || f.id) + ': 🔑 E-IMZO paroli avtomatik kiritildi (' + n + ')'); }
        else if (/^XATO/.test(q)) { log((f.nom || f.id) + ': ❗ E-IMZO oynasi parol kiritilgach yopilmadi — parol noto\'g\'ri bo\'lishi mumkin, Ishchi\'da «🔑 E-IMZO» ni qayta kiriting'); bildir('AL-BIRJACHIM — ' + (f.nom || 'firma'), 'E-IMZO paroli qabul qilinmadi — tekshiring'); }
        else if (/^FOKUSSIZ_OK/.test(q)) { if (!fAyt) { fAyt = true; log((f.nom || f.id) + ': 🔑 parol klaviaturasiz kiritilmoqda — kompyuterda bemalol ishlash mumkin'); } }
        else if (/^FOKUSSIZ_YOQ/.test(q)) { cfg.eimzoFokussiz = false; saqla(); log((f.nom || f.id) + ': klaviaturasiz parol kiritish bu kompyuterda ishlamadi — eski usulga (klaviatura orqali) qaytildi'); }
        else if (/^FOKUS /.test(q)) log((f.nom || f.id) + ': E-IMZO oynasiga fokus berilmadi — qo\'lda kiriting');
        else if (/^TAKROR/.test(q)) { log((f.nom || f.id) + ': ❗ E-IMZO parolni qayta-qayta so\'rayapti — parol shu kalitga mos emas yoki noto\'g\'ri kalit tanlangan. Robot yozishni TO\'XTATDI, qo\'lda kiriting va «🔑 E-IMZO» parolini tekshiring'); bildir('AL-BIRJACHIM — ' + (f.nom || 'firma'), 'E-IMZO paroli qabul qilinmayapti — robot yozishni to\'xtatdi'); }
        else if (/^TAYYOR/.test(q)) log((f.nom || f.id) + ': E-IMZO yozuvchi tayyor — oynani kutmoqda');
        else if (/^TIP_YOQ/.test(q)) log((f.nom || f.id) + ': ❗ E-IMZO yozuvchi ishga tushmadi (Windows .NET komponenti yuklanmadi)');
        else if (/^OYNA/.test(q)) { oy++; } // diagnostika — jurnalga yozilmaydi
      }
    });
    p.stderr.on('data', (d) => { const s = String(d).trim(); if (s) log('E-IMZO yozuvchi: ' + s.slice(0, 160)); });
    p.on('error', (e) => log('E-IMZO yozuvchi ishga tushmadi: ' + e.message));
    log((f.nom || f.id) + ': 🔑 E-IMZO parolini robot o\'zi kiritadi');
  } catch (e) { log('E-IMZO yozuvchi: ' + e.message); }
  return () => { try { if (p && !p.killed) p.kill(); } catch (_) { /* */ } };
}
// Firma INN (YaTT uchun PINFL) — bir marta saqlanadi (sozlama fayli yangilanishda o'chmaydi); kalit shu raqam bo'yicha tanlanadi
ipcMain.handle('inn', (_e, id, inn) => {
  const f = firma(id); if (!f) return { xato: 'firma topilmadi' };
  const r = String(inn || '').replace(/\D/g, '');
  if (r && r.length !== 9 && r.length !== 14) return { xato: 'INN 9 xonali, PINFL 14 xonali bo\'ladi' };
  yangila(f, { inn: r || undefined }); log((f.nom || id) + ': INN ' + (r ? 'saqlandi (' + r + ')' : 'o\'chirildi'));
  return { ok: true };
});
ipcMain.handle('eimzo', (_e, id, parol) => {
  const f = id === '*' ? { nom: 'Hamma firmalar' } : firma(id); if (!f) return { xato: 'firma topilmadi' };
  cfg.eimzo = cfg.eimzo || {};
  if (!parol) { delete cfg.eimzo[id]; saqla(); holatYubor(); log((f.nom || id) + ': E-IMZO paroli o\'chirildi'); return { ok: true }; }
  if (!safeStorage.isEncryptionAvailable()) return { xato: 'Windows shifrlash mavjud emas — parol saqlanmadi' };
  try { cfg.eimzo[id] = safeStorage.encryptString(String(parol)).toString('base64'); } catch (e) { return { xato: e.message }; }
  saqla(); holatYubor(); log((f.nom || id) + ': 🔑 E-IMZO paroli saqlandi (shifrlangan, faqat shu kompyuterda)');
  return { ok: true };
});

// ---------- ♻️ Ofertalarni aktiv qilish (har kuni, hamma xarid firmalari) ----------
// «Mening mahsulotlarim → Срок истек» dagi tovarlarni saytning o'z «Продлить» anketasi orqali qayta joylaydi
// (birjachi.js dagi mantiq). E-IMZO paroli — E-IMZO oynasida, xodim kiritadi («Запомнить на 6 час.»).
function bildir(t, m) { try { new Notification({ title: t, body: m }).show(); } catch (_) { /* */ } }
const bugun = () => new Date().toLocaleDateString('sv-SE');
async function aktivFirma(f) {
  const toxta = parolBoshla(f); // 🔑 E-IMZO parolini (saqlangan bo'lsa) robot o'zi yozadi — kirishda ham, imzolashda ham
  try { return await aktivFirmaIch(f); } finally { toxta(); }
}
async function aktivFirmaIch(f) {
  const w = firmaOynasi(f, false); // oyna ko'rsatilmaydi — fonda ishlaydi (faqat qo'lda kirish kerak bo'lsa ochiladi)
  yangila(f, { akHolat: 'aktiv qilinmoqda…' });
  await ochish(w, 'https://xarid.uzex.uz/provider/shop/offer-list/8');
  if (!ichkaridami(f, w)) {
    // Sessiya tugagan — kirish oynasini ko'rsatib, xodimni 10 daqiqagacha kutamiz (E-IMZO bilan o'zi kiradi)
    yangila(f, { holat: 'kirilmoqda', akHolat: 'kirish kutilmoqda…' });
    let kirdi = false;
    try { kirdi = await kirishUrin(f, w, 'https://xarid.uzex.uz/provider/shop/offer-list/8'); } catch (_) { /* */ }
    if (!kirdi) {
      log((f.nom || f.id) + ': sessiya tugagan — kirish oynasi ochildi, kalitni tanlab parolni kiriting');
      bildir('AL-BIRJACHIM — ' + (f.nom || 'firma'), 'Xarid kabinetiga kiring (E-IMZO) — robot kutmoqda');
      w.show(); w.focus();
    }
    for (let i = 0; i < 300 && !w.isDestroyed() && !akToxta && !kirdi; i++) {
      if (ichkaridami(f, w)) { kirdi = true; break; }
      try { const u = new URL(w.webContents.getURL()); if (PLAT.xarid.host.test(u.host) && !/login|auth|signin|redirect/i.test(u.href) && !/\/provider\//.test(u.pathname) && i % 5 === 4) await ochish(w, 'https://xarid.uzex.uz/provider/shop/offer-list/8'); } catch (_) { /* */ }
      await sleep(2000);
    }
    if (!kirdi) { yangila(f, { holat: 'kirish kerak', akHolat: 'kirish kerak' }); log((f.nom || f.id) + ': 10 daqiqada kirilmadi — o\'tkazib yuborildi'); return 'kirish kerak'; }
    yangila(f, { holat: 'tayyor' });
    await ochish(w, 'https://xarid.uzex.uz/provider/shop/offer-list/8');
    if (!ichkaridami(f, w)) { yangila(f, { akHolat: 'kirish kerak' }); return 'kirish kerak'; }
  }
  await sleep(2000);
  const js = await skriptOl('birjachi.js');
  const kun = String(Math.max(5, +cfg.akKun || 10));
  // __BJ_MASS=false — «bitta imzo» (SetRepublishMass) urinishi o'tkazib yuboriladi, to'g'ridan-to'g'ri birma-bir anketa orqali
  // alert() ham bosiladi — saytning modal xabari (masalan E-IMZO WebSocket xatosi) robotni to'xtatib qo'ymasin
  await w.webContents.executeJavaScript('window.__BJ_AKTIV=null;window.__BJ_MASS=' + (cfg.akMass ? 'true' : 'false') + ';window.confirm=()=>true;window.prompt=()=>' + JSON.stringify(kun) + ';window.alert=(m)=>{window.__BJ_ALERT=String(m);};window.__BJ_SES=' + JSON.stringify(cfg.ses || '') + ';window.__BJ_AI=' + (cfg.akAI === false ? 'false' : 'true') + ';' + js + '\n;1');
  const t0 = Date.now(); let nat = '';
  await sleep(3000);
  while (Date.now() - t0 < 3 * 3600e3) {
    if (w.isDestroyed()) return 'oyna yopildi';
    let r = null;
    try { r = JSON.parse(await kutib(w.webContents.executeJavaScript('JSON.stringify({ish:!!window.__BJ_AKTIV,m:(document.getElementById("bjAkM")||{}).innerText||""})'), 90e3, 'javob yo\'q')); } catch (_) { /* sahifa band */ }
    if (r) { nat = r.m; if (!r.ish) break; const q = /(\d+)\/(\d+)/.exec(r.m); yangila(f, { akHolat: q ? q[0] + ' …' : 'aktiv qilinmoqda…' }); }
    if (akToxta) { try { await w.webContents.executeJavaScript('window.__BJ_AKTIV&&(window.__BJ_AKTIV.stop=true);1'); } catch (_) { /* */ } await sleep(6000); yangila(f, { akHolat: 'to\'xtatildi' }); try { w.hide(); } catch (_) { /* */ } return 'to\'xtatildi'; }
    await sleep(4000);
  }
  const ok = (/(\d+)\s*ta qayta joylandi/.exec(nat) || [])[1] || '0';
  const xa = (/(\d+)\s*ta o.tmadi/.exec(nat) || [])[1] || '0';
  const qisqa = /topilmadi/.test(nat) ? 'muddati o\'tgan tovar yo\'q' : '✅ ' + ok + (xa !== '0' ? ' · ⚠️ ' + xa : '');
  yangila(f, { akHolat: qisqa, akSana: new Date().toISOString(), akIzoh: nat.slice(0, 1500) });
  log((f.nom || f.id) + ': aktiv qilish — ' + qisqa + (xa !== '0' ? '\n' + nat.split('\n').slice(2, 160).join('\n') : ''));
  try { w.hide(); } catch (_) { /* */ }
  return qisqa;
}
// ---------- 🤖 Didox boti: alohida Telegram bot (birjadan mustaqil, serversiz) ----------
// Token faqat shu kompyuterda, Windows bilan shifrlangan holda saqlanadi. Robot Telegram bilan to'g'ridan-to'g'ri gaplashadi.
function botToken() {
  try { const b = cfg.botToken; if (!b || !safeStorage.isEncryptionAvailable()) return ''; return safeStorage.decryptString(Buffer.from(b, 'base64')); } catch (_) { return ''; }
}
// Telegramga rasm (hujjat ko'rinishi) yuborish
async function botRasm(png, izoh, tugma) {
  const tk = botToken(); if (!tk || !cfg.botChat || !png || !png.length) return false;
  try {
    const fd = new FormData();
    fd.append('chat_id', String(cfg.botChat));
    fd.append('caption', String(izoh || '').slice(0, 1000));
    if (tugma) fd.append('reply_markup', JSON.stringify(tugma));
    fd.append('photo', new Blob([png], { type: 'image/jpeg' }), 'hujjat.jpg');
    const r = await kutib(net.fetch('https://api.telegram.org/bot' + tk + '/sendPhoto', { method: 'POST', body: fd }), 90e3, 'Telegram javob bermadi');
    const j = await r.json(); if (!(j && j.ok)) log('🤖 Rasm yuborilmadi — ' + ((j && j.description) || 'javob yo\'q'));
    return !!(j && j.ok);
  } catch (e) { log('🤖 Rasm yuborilmadi — ' + (e && e.message || e)); return false; }
}
// Tugmali xabar (inline tugmalar)
async function botTugmali(matn, tugma) {
  const tk = botToken(); if (!tk || !cfg.botChat) return false;
  try {
    const r = await kutib(net.fetch('https://api.telegram.org/bot' + tk + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.botChat, text: String(matn).slice(0, 3900), disable_web_page_preview: true, reply_markup: tugma }) }), 30e3, 'Telegram javob bermadi');
    const j = await r.json(); return !!(j && j.ok);
  } catch (_) { return false; }
}
async function botYubor(matn) {
  const tk = botToken(); if (!tk || !cfg.botChat) return false;
  try {
    await kutib(net.fetch('https://api.telegram.org/bot' + tk + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: cfg.botChat, text: String(matn).slice(0, 3900), disable_web_page_preview: true, reply_markup: BOT_TUGMA }) }), 30e3, 'Telegram javob bermadi');
    return true;
  } catch (e) { log('Bot: xabar yuborilmadi — ' + (e && e.message || e)); return false; }
}
// ---------- 💬 Botga erkin savol: robot o'z ma'lumotidan javob beradi (AI'siz, bepul) ----------
function botSon(s) { const n = parseFloat(String(s || '').replace(/[^\d.,-]/g, '').replace(/\s/g, '').replace(',', '.')); return isFinite(n) ? n : 0; }
function botPul(n) { return Math.round(n).toLocaleString('ru-RU') + ' so\'m'; }
function botFirmaTop(t) {
  let eng = null, ball = 0;
  for (const f of cfg.firmalar) {
    const so = String(f.nom || '').toLowerCase().replace(/["'«»]/g, '').split(/[\s,.-]+/).filter((x) => x.length > 2);
    const b = so.filter((x) => t.includes(x)).length;
    if (b > ball) { ball = b; eng = f; }
  }
  return ball ? eng : null;
}
function botSavol(matn) {
  const t = String(matn).toLowerCase().replace(/[^a-zа-яё0-9'\s]/gi, ' ').replace(/\s+/g, ' ').trim();
  const f0 = botFirmaTop(t);
  const dd = cfg.firmalar.filter((f) => f.platforma === 'didox' && (!f0 || f.id === f0.id));
  const oxirgi = (f) => ((cfg.didoxOxirgi || {})[f.id] || []);
  const imzo = (f) => ((cfg.didoxImzo || {})[f.id] || []);
  if (/imzo|подпис|imzola/.test(t)) {
    const q = dd.map((f) => '• ' + (f.nom || f.id) + ' — ' + imzo(f).length + ' ta').filter(Boolean);
    const jami = dd.reduce((s, f) => s + imzo(f).length, 0);
    return '✍️ Imzo kutmoqda — jami ' + jami + ' ta\n' + q.join('\n') + '\n\nRo\'yxat uchun: ✍️ Imzo tugmasi';
  }
  if (/summa|qancha|сумм|skolko|pul|нарх/.test(t)) {
    let jami = 0; const q = [];
    for (const f of dd) { const s = oxirgi(f).reduce((a, h) => a + botSon(h.summa), 0); jami += s; if (s) q.push('• ' + (f.nom || f.id) + ' — ' + botPul(s)); }
    if (!jami) return 'Hozircha summa ma\'lumoti yo\'q — robot hali hujjatlarni o\'qimagan.';
    return '💰 Oxirgi o\'qilgan kiruvchi hujjatlar summasi: ' + botPul(jami) + '\n' + q.join('\n');
  }
  if (/tovar|mahsulot|excel|jadval|fayl|товар|файл/.test(t)) {
    return '📄 Tovarlar jadvali shu papkada:\n' + path.join(app.getPath('documents'), 'AL-BIRJACHIM Didox') +
      '\nHar korxona va har oy uchun alohida fayl, Excel\'da ochiladi.';
  }
  if (/hujjat|faktura|kirim|yangi|keldi|документ|счет|приход|nima bor/.test(t)) {
    const q = [];
    let jami = 0;
    for (const f of dd) {
      const o = oxirgi(f); jami += o.length;
      if (!o.length) continue;
      q.push('• ' + (f.nom || f.id) + ' — ' + o.length + ' ta');
      for (const h of o.slice(0, 5)) q.push('   · ' + String(h.tur || '').replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.kim || '') + (h.summa ? ' · ' + h.summa : ''));
    }
    if (!jami) return 'Hozircha hujjat yo\'q — robot hali o\'qimagan yoki kiruvchi hujjat kelmagan.';
    return '📥 Oxirgi o\'qilgan kiruvchi hujjatlar — jami ' + jami + ' ta' + (cfg.didoxVaqt ? ' (' + new Date(cfg.didoxVaqt).toLocaleString('ru-RU') + ')' : '') + '\n' + q.join('\n');
  }
  if (f0) {
    return '📋 ' + (f0.nom || f0.id) + ' — holati: ' + (f0.holat || '') + (f0.oxirgi ? ', oxirgi: ' + new Date(f0.oxirgi).toLocaleString('ru-RU') : '') +
      (f0.platforma === 'didox' ? '\nKiruvchi hujjatlar: ' + oxirgi(f0).length + ' ta · imzo kutmoqda: ' + imzo(f0).length + ' ta' : '');
  }
  return '';
}
// Telegram'dagi doimiy tugmalar — buyruqni yozib o'tirmaslik uchun
const BOT_TUGMA = { keyboard: [[{ text: '📋 Holat' }, { text: '📥 Didox' }], [{ text: '🔄 Yig\'ish' }, { text: '♻️ Aktiv qilish' }], [{ text: '✍️ Imzo' }, { text: '⏹ To\'xtat' }], [{ text: '💾 Zaxira' }, { text: '🏦 Bank' }]], resize_keyboard: true };
function botHolat() {
  const q = cfg.firmalar.map((f) => '• ' + (f.nom || f.id) + ' — ' + (f.holat || '') + (f.oxirgi ? ' · oxirgi: ' + new Date(f.oxirgi).toLocaleString('ru-RU') : ''));
  return '📋 Holat (' + new Date().toLocaleString('ru-RU') + ')\nDastur: ' + app.getVersion() + '\n' + (q.join('\n') || 'Firma yo\'q') +
    '\n\nYig\'ish: ' + (ishlayapti ? 'ketyapti' : 'bo\'sh') + ' · Aktiv qilish: ' + (akIsh ? 'ketyapti' : 'bo\'sh') +
    '\nPanel: ' + (buxBor() ? 'ulangan' : 'ulanmagan') + ' · Bank papkasi: ' + (cfg.bankPapka ? 'kuzatilmoqda' : 'yo\'q') +
    '\nZaxira: ' + (cfg.zaxJoy ? (cfg.zaxOxirgi ? 'oxirgi ' + cfg.zaxOxirgi : 'hali saqlanmagan') : 'sozlanmagan');
}
async function botBuyruq(matn) {
  const t = String(matn).toLowerCase().replace(/[^a-z\u0430-\u044f\u0451'\/\s]/gi, ' ').replace(/\s+/g, ' ').trim().replace(/^\//, '');
  if (/^(start|yordam|help|buyruq)/.test(t)) return botYubor('🤖 Buyruqlar:\n/holat — firmalar holati\n/didox — Didox\'ni hozir tekshir\n/imzo — imzo kutayotgan hujjatlar ro\'yxati\n/imzo 1,3 — shu raqamlarni imzolash (qabul qilish)\n/kor 2 — hujjatni ochib ko\'rsatish (tovarlari bilan)\n/rad 2 sabab — hujjatni rad etish\n/yigish — hamma firmani hozir yig\'\n/aktiv — ofertalarni qayta joyla\n/toxta — ketayotgan ishni to\'xtat');
  if (/^(kor|ko.r|hujjat|ochib)\s*$/.test(t) || /^(kor|ko.r|hujjat)\s/.test(t)) {
    const n = Number((String(matn).match(/\d+/) || [])[0] || 0);
    if (!n) return botYubor('Raqam yozing, masalan: /kor 3');
    botYubor('📄 Hujjat ochilmoqda…'); return botYubor(await didoxKor(n));
  }
  if (/^rad|rad etish/.test(t)) {
    const raq = (String(matn).match(/\d+/g) || []).map(Number).filter((x) => x > 0);
    if (!raq.length) return botYubor('Raqam yozing, masalan: /rad 3 sifati mos emas');
    const sb = String(matn).replace(/^\/?\s*rad/i, '').replace(/[\d,\s]+/, ' ').trim();
    botYubor('⛔ Rad etilmoqda: ' + raq.join(', ') + ' — tugagach yozaman');
    return botYubor(await didoxRad(raq, sb));
  }
  if (/^imzo\s*\d/.test(t) || /^\/?imzo\s*\d/.test(t)) { const r = String(matn).replace(/^\/?\s*imzo/i, '').split(/[^0-9]+/).filter(Boolean).map(Number).filter((x) => x > 0); if (!r.length) return botYubor('Raqam yozing, masalan: /imzo 1,3'); botYubor('✍️ Imzolanmoqda: ' + r.join(', ') + ' — tugagach yozaman'); return botYubor(await didoxImzola(r)); }
  if (/imzo/.test(t)) return didoxImzoTugma();
  if (/zaxira|nusxa/.test(t)) { botYubor('💾 Zaxira saqlanmoqda…'); await zaxTekshir(true); return; }
  if (/holat/.test(t)) return botYubor(botHolat());
  if (/to.?xta/.test(t)) { if (akIsh) { akToxta = true; return botYubor('⏹ To\'xtatilmoqda (joriy tovar tugagach)'); } return botYubor('Hozir aktiv qilish ketmayapti'); }
  if (/aktiv/.test(t)) { if (akIsh) return botYubor('Aktiv qilish allaqachon ketyapti'); aktivHammasi(); return botYubor('♻️ Aktiv qilish boshlandi — tugagach yozaman'); }
  if (/yig/.test(t)) { if (ishlayapti) return botYubor('Yig\'ish allaqachon ketyapti'); hammasi(); return botYubor('🔄 Yig\'ish boshlandi'); }
  if (/didox/.test(t)) {
    const dd = cfg.firmalar.filter((f) => f.platforma === 'didox' && f.ochiq !== false);
    if (!dd.length) return botYubor('Didox firmasi qo\'shilmagan');
    if (ishlayapti || akIsh) return botYubor('Robot band — tugagach qayta yozing');
    botYubor('📥 Didox tekshirilmoqda (' + dd.length + ' ta korxona)…');
    for (const f of dd) { try { await kutib(yigish(f.id), 10 * 60e3, 'vaqt tugadi'); } catch (e) { log((f.nom || f.id) + ': ' + (e && e.message || e)); } }
    return botYubor('✅ Didox tekshirildi');
  }
  const j = botSavol(matn);
  if (j) return botYubor(j);
  return botYubor('Tushunmadim. Savol berib ko\'ring: «nechta imzo kutyapti», «bugun nima keldi», «summa qancha», «tovarlar fayli qayerda».\n/yordam — buyruqlar ro\'yxati');
}
let botBand = false, botXato = false, botTayyor = false;
// Inline tugma bosilganda
async function botTugmaBosildi(cb) {
  const tk = botToken(); if (!tk) return;
  const dat = String(cb.data || ''); const chat = cb.message && cb.message.chat ? cb.message.chat.id : 0;
  if (cfg.botChat && String(chat) !== String(cfg.botChat)) return;
  const javob = async (x) => { try { await kutib(net.fetch('https://api.telegram.org/bot' + tk + '/answerCallbackQuery', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ callback_query_id: cb.id, text: x || '' }) }), 20e3, 'javob yo\'q'); } catch (_) { /* */ } };
  const n = (dat.split(':')[1] || '').trim();
  log('🤖 Bot tugmasi: ' + dat);
  if (/^k:/.test(dat)) { await javob('Ochilmoqda…'); await didoxKorsat(n); return; }
  const atama = (x) => { const h = hujjatOl(x); return h ? ((h.tur || '').replace(/\s*\((кирув|входящ)[^)]*\)/i, '') + ' · ' + (h.kim || '') + (h.raqam ? ' · ' + h.raqam : '')) : String(x); };
  if (/^q:/.test(dat)) { await javob(); return botTugmali('✅ Shu hujjat imzolansinmi?\n' + atama(n) + '\nImzolangach ortga qaytarib bo\'lmaydi.', { inline_keyboard: [[{ text: '✅ Ha, imzola', callback_data: 'Q:' + n }, { text: '✖️ Yo\'q', callback_data: 'x:0' }]] }); }
  if (/^r:/.test(dat)) { await javob(); return botTugmali('⛔ Shu hujjat rad etilsinmi?\n' + atama(n) + '\nSabab: «Hujjat qabul qilinmadi». Boshqa sabab kerak bo\'lsa: ✍️ Imzo → /rad raqam sabab', { inline_keyboard: [[{ text: '⛔ Ha, rad et', callback_data: 'R:' + n }, { text: '✖️ Yo\'q', callback_data: 'x:0' }]] }); }
  if (/^Q:/.test(dat)) { await javob('Imzolanmoqda…'); return botYubor(await didoxImzola([n])); }
  if (/^R:/.test(dat)) { await javob('Rad etilmoqda…'); return botYubor(await didoxRad([n], '')); }
  await javob('Bekor qilindi');
}
async function botNavbat() {
  const tk = botToken(); if (!tk || botBand) return;
  botBand = true;
  try {
    const r = await kutib(net.fetch('https://api.telegram.org/bot' + tk + '/getUpdates?timeout=0&limit=10&offset=' + ((cfg.botOffset || 0) + 1)), 30e3, 'javob yo\'q');
    const j = await r.json();
    if (!j || !j.ok) { if (!botXato) { botXato = true; log('🤖 Bot: Telegram rad etdi — ' + ((j && (j.description || j.error_code)) || 'javob yo\'q') + ' (token to\'g\'rimi?)'); } return; }
    if (!botTayyor) { botTayyor = true; botXato = false; log('🤖 Bot ishlayapti — Telegram bilan aloqa bor' + (cfg.botChat ? '' : ', endi botga «/start» deb yozing')); }
    if (!Array.isArray(j.result) || !j.result.length) return;
    for (const u of j.result) {
      cfg.botOffset = u.update_id;
      if (u.callback_query) { try { await botTugmaBosildi(u.callback_query); } catch (e) { log('Tugma ishlamadi: ' + (e && e.message || e)); } continue; }
      const m = u.message || u.edited_message; if (!m || !m.text || !m.chat) continue;
      if (!cfg.botChat) { cfg.botChat = m.chat.id; saqla(); log('🤖 Bot ulandi — endi buyruqlar shu chatdan qabul qilinadi'); }
      if (String(m.chat.id) !== String(cfg.botChat)) continue; // begona chatdan buyruq olinmaydi
      log('🤖 Bot buyrug\'i: ' + String(m.text).slice(0, 40));
      try { await botBuyruq(m.text); } catch (e) { log('Bot buyrug\'i bajarilmadi: ' + (e && e.message || e)); }
    }
    saqla();
  } catch (e) { if (!botXato) { botXato = true; log('🤖 Bot: Telegram javob bermadi — ' + (e && e.message || e)); } }
  finally { botBand = false; }
}
async function aktivHammasi() {
  if (akIsh) return;
  // Qulf DARHOL qo'yiladi — aks holda yig'ish tugashini kutayotganda tugma qayta-qayta bosilsa, bir nechta parallel ishga tushib ketadi
  akIsh = true; akToxta = false; holatYubor();
  if (ishlayapti) log('♻️ Aktiv qilish navbatda — yig\'ish tugashini kutmoqda…');
  for (let i = 0; i < 90 && ishlayapti && !akToxta; i++) await sleep(20e3); // yig'ish tugashini kutamiz
  if (akToxta) { akIsh = false; holatYubor(); log('⏹ Aktiv qilish bekor qilindi'); return; }
  log('♻️ Ofertalarni aktiv qilish boshlandi. E-IMZO parol so\'rasa — kiriting va «Запомнить на 6 час.» ni belgilang.');
  bildir('AL-BIRJACHIM', 'Ofertalarni aktiv qilish boshlandi — E-IMZO parol so\'rasa, kiriting');
  const N = [];
  for (const f of cfg.firmalar) {
    if (f.ochiq === false || f.platforma !== 'xarid') continue;
    if (akToxta) { N.push((f.nom || f.id) + ': to\'xtatildi'); continue; }
    try { N.push((f.nom || f.id) + ': ' + await aktivFirma(f)); } catch (e) { yangila(f, { akHolat: 'xato' }); N.push((f.nom || f.id) + ': xato — ' + e.message); log((f.nom || f.id) + ': aktiv qilish XATO — ' + e.message); }
  }
  cfg.akOxirgi = bugun(); saqla();
  akIsh = false; holatYubor();
  log('♻️ Tayyor:\n' + N.join('\n'));
  bildir('AL-BIRJACHIM — ofertalar', N.join('\n').slice(0, 250));
  // Telegram'ga hisobot: har firma natijasi + qo'lda qilinadiganlar
  try {
    const qolda = [];
    for (const f of cfg.firmalar) {
      if (f.platforma !== 'xarid' || !f.akIzoh || String(f.akSana || '').slice(0, 10) !== bugun()) continue; // faqat bugungi natija
      const q = String(f.akIzoh).split('\n').filter((x) => /faol emas|qo.lda|o.tmadi|xato|javob kelmadi|AI|olib tashlandi/i.test(x) && !/ta o.tmadi/.test(x)).slice(0, 12);
      if (q.length) qolda.push('• ' + (f.nom || f.id) + ':\n  ' + q.join('\n  '));
    }
    const matn = '♻️ Ofertalarni aktiv qilish — ' + new Date().toLocaleString('ru-RU') + '\n\n' + N.join('\n') + (qolda.length ? '\n\n✋ Qo\'lda qilish kerak (yangi oferta / to\'ldirish):\n' + qolda.join('\n') : '');
    if (!cfg.ses) { log('Telegram hisobot yuborilmadi: dastur AL-BIRJACHIM akkauntiga ulanmagan («🔗 Ulash»)'); return; }
    let xato = '';
    for (let u = 0; u < 3; u++) { // 3 marta urinamiz (internet/sayt vaqtincha javob bermasa)
      try { await api('?robot_xabar=1', { method: 'POST', body: { matn } }); log('📨 Telegram hisoboti yuborildi'); xato = ''; break; } catch (e) { xato = e.message; await sleep(30e3); }
    }
    if (xato) { log('❗ Telegram hisobot yuborilmadi: ' + xato + (/kirish kerak|401/.test(xato) ? ' — sayt sessiyasi tugagan, «🔗 Ulash» ni qayta bosing' : '')); bildir('AL-BIRJACHIM', 'Telegram hisoboti yuborilmadi: ' + xato); }
  } catch (e) { log('Telegram hisobot yuborilmadi: ' + e.message); }
}
function akTekshir() {
  if (!cfg.akAvto || akIsh || cfg.akOxirgi === bugun()) return;
  const [hh, mm] = String(cfg.akVaqt || '09:00').split(':').map(Number);
  const n = new Date();
  if (n.getHours() * 60 + n.getMinutes() >= (hh || 0) * 60 + (mm || 0)) aktivHammasi();
}

// ---------- AL-BIRJACHIM akkauntiga ulash (sayt sessiyasi — lotlar sizning akkauntingizga bog'lanadi) ----------
async function saytgaUlash() {
  const w = new BrowserWindow({ width: 1100, height: 800, title: 'AL-BIRJACHIM — kirish', autoHideMenuBar: true, webPreferences: { partition: 'persist:sayt', contextIsolation: true, sandbox: true } });
  w.webContents.setUserAgent(UA);
  await ochish(w, BASE);
  log('AL-BIRJACHIM saytiga kiring (login/PIN yoki Telegram)');
  for (let i = 0; i < 300 && !w.isDestroyed(); i++) {
    try {
      const t = await w.webContents.executeJavaScript("localStorage.getItem('birjachim_sessiya')||''");
      if (t && t.length > 20) { cfg.ses = t; saqla(); holatYubor(); log('AL-BIRJACHIM akkauntiga ulandi'); w.destroy(); navbatOl(); return; }
    } catch (_) { /* */ }
    await sleep(2000);
  }
}

// ---------- Oyna, tray, IPC ----------
function oyna() {
  win = new BrowserWindow({
    width: 980, height: 720, title: 'AL-BIRJACHIM Ishchi', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  win.on('close', (e) => { if (!app.isQuitting) { e.preventDefault(); win.hide(); } });
}
function trayQur() {
  const ic = nativeImage.createFromDataURL('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAQElEQVR4nO3OoQ0AIBRDQRZhNtZjS/AIBIKfNNfk6V7rY67KGgBAJOAcQCbgdgIAkAN4PQEAAADIAfwIAKAcsAEf+OCAiQDE/gAAAABJRU5ErkJggg==');
  tray = new Tray(ic);
  tray.setToolTip('AL-BIRJACHIM Ishchi');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ochish', click: () => { win.show(); win.focus(); } },
    { label: 'Hozir yig\'ish', click: () => hammasi() },
    { label: 'Ofertalarni aktiv qilish', click: () => aktivHammasi() },
    { type: 'separator' },
    { label: 'Chiqish', click: () => { app.isQuitting = true; app.quit(); } },
  ]));
  tray.on('click', () => { win.show(); win.focus(); });
}

ipcMain.handle('holat', () => { holatYubor(); return JURNAL.slice(-80); });
ipcMain.handle('qosh', async (_e, platforma) => {
  if (!PLAT[platforma]) return;
  const f = { id: 'f' + Date.now(), platforma, nom: '', holat: 'yangi', ochiq: true };
  cfg.firmalar.push(f); saqla(); holatYubor();
  kirish(f.id);
});
ipcMain.handle('kirish', (_e, id) => { kirish(id); });
ipcMain.handle('yigish', async (_e, id) => { if (!ishlayapti && !akIsh) await yigish(id); });
ipcMain.handle('hammasi', () => { hammasi(); });
ipcMain.handle('korsat', (_e, id) => { const f = firma(id); if (f) firmaOynasi(f, true); });
ipcMain.handle('ochiq', (_e, id, v) => { const f = firma(id); if (f) yangila(f, { ochiq: !!v }); });
ipcMain.handle('ochir', async (_e, id) => {
  const f = firma(id); if (!f) return;
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Bekor', 'O\'chirish'], defaultId: 0, message: '"' + (f.nom || 'Firma') + '" dasturdan olib tashlansinmi?', detail: 'Faqat shu dasturdagi ulanish o\'chadi. AL-BIRJACHIM saytidagi ma\'lumotlar o\'zgarmaydi.' });
  if (r.response !== 1) return;
  try { if (OYNA[f.id]) OYNA[f.id].destroy(); } catch (_) { /* */ }
  cfg.firmalar = cfg.firmalar.filter((x) => x.id !== id); saqla(); holatYubor();
});
ipcMain.handle('sayt', () => { saytgaUlash(); });
// Didox boti tokeni (faqat shu kompyuterda, shifrlangan)
ipcMain.handle('zaxpapka', async (_e, tur) => {
  const r = await dialog.showOpenDialog(win, { title: tur === 'manba' ? '1C bazasi turgan papkani tanlang' : 'Zaxira saqlanadigan papkani tanlang', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  if (tur === 'manba') cfg.zaxManba = r.filePaths[0]; else cfg.zaxJoy = r.filePaths[0];
  saqla(); holatYubor(); log('Zaxira papkasi: ' + r.filePaths[0]);
  return { ok: true };
});
ipcMain.handle('zaxhozir', async () => { await zaxTekshir(true); return { ok: true }; });
ipcMain.handle('bankpapka', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Bank ko\'chirmasi tushadigan papkani tanlang', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  cfg.bankPapka = r.filePaths[0]; cfg.bankFayl = {}; saqla(); holatYubor();
  log('Bank papkasi tanlandi: ' + cfg.bankPapka);
  setTimeout(bankTekshir, 1500);
  return { ok: true, papka: cfg.bankPapka };
});
ipcMain.handle('bux', (_e, o) => {
  if (!o) { delete cfg.bux; delete cfg.buxPw; buxSess = null; saqla(); holatYubor(); log('Buxgalter paneli ulanishi o\'chirildi'); return { ok: true }; }
  const url = String(o.url || '').trim().replace(/\/+$/, ''), key = String(o.key || '').replace(/\s+/g, ''), email = String(o.email || '').trim(), parol = String(o.parol || '');
  if (!/^https:\/\//.test(url) || !key || !email || !parol) return { xato: 'URL, kalit, email va parolni to\'ldiring' };
  if (!safeStorage.isEncryptionAvailable()) return { xato: 'Windows shifrlash mavjud emas — parol saqlanmadi' };
  try { cfg.buxPw = safeStorage.encryptString(parol).toString('base64'); } catch (e) { return { xato: e.message }; }
  cfg.bux = { url, key, email }; buxSess = null; saqla(); holatYubor();
  log('Buxgalter paneli ulandi — Didox hujjatlari shu panelga yuboriladi');
  return { ok: true };
});
ipcMain.handle('bot', (_e, token) => {
  if (!token) { delete cfg.botToken; delete cfg.botChat; delete cfg.botOffset; saqla(); holatYubor(); log('🤖 Bot tokeni o\'chirildi'); return { ok: true }; }
  try { cfg.botToken = safeStorage.encryptString(String(token).trim()).toString('base64'); } catch (e) { return { xato: e.message }; }
  delete cfg.botChat; delete cfg.botOffset; saqla(); holatYubor();
  log('🤖 Bot tokeni saqlandi — endi botga Telegram\'da «/start» deb yozing');
  botXato = false; botTayyor = false; setTimeout(botNavbat, 2000); setTimeout(botNavbat, 8000);
  return { ok: true };
});
ipcMain.handle('aktiv', () => { aktivHammasi(); });
ipcMain.handle('aktiv_toxta', () => { if (akIsh) { akToxta = true; log('⏹ Aktiv qilish to\'xtatilmoqda (joriy tovar tugagach)…'); } });
// «🔄 Yangilash» tugmasi: hozir tekshiradi, yangisi bo'lsa yuklab, darhol o'rnatib qayta ochadi
ipcMain.handle('yangila', async () => {
  if (!autoUpdater) return { xato: 'Yangilash moduli yo\'q' };
  // Robot band bo'lsa ham yangilanadi: aks holda qotib qolgan yig'ish uni tuzatadigan versiyani o'rnatishga to'sqinlik qiladi
  if (akIsh || ishlayapti) log('Yangilash: robot band edi — joriy ish to\'xtatilib yangilanadi');
  yangilaQol = true; log('🔄 Yangilanish tekshirilmoqda… (hozirgi: ' + app.getVersion() + ')');
  try { await autoUpdater.checkForUpdates(); } catch (e) { yangilaQol = false; return { xato: e.message }; }
  return { ok: true };
});
ipcMain.handle('navbat', async () => { await navbatOl(); return NAVBAT; });
ipcMain.handle('tk_och', (_e, id) => tkOch(id));
ipcMain.handle('tk_holat', async (_e, id, holat) => {
  try { await api('?navbat_holat=1', { method: 'POST', body: { id, holat } }); const r = NAVBAT.find((x) => x.id === id); log((r ? (r.fnom || r.korxona) + ': ' + r.lot : '#' + id) + ' — ' + holat); } catch (e) { log('Holat saqlanmadi: ' + e.message); }
  await navbatOl();
});
ipcMain.handle('sozla', (_e, o) => {
  if (o.har != null) cfg.har = Math.max(15, Math.min(720, +o.har || 60));
  if (o.avto != null) cfg.avto = !!o.avto;
  if (o.akAvto != null) cfg.akAvto = !!o.akAvto;
  if (o.akVaqt != null && /^\d{1,2}:\d{2}$/.test(o.akVaqt)) cfg.akVaqt = o.akVaqt;
  if (o.akKun != null) cfg.akKun = Math.max(5, Math.min(90, +o.akKun || 10));
  if (o.akMass != null) cfg.akMass = !!o.akMass;
  if (o.kunlikYoq != null) cfg.kunlikYoq = !!o.kunlikYoq;
  if (o.bankKorxona != null) cfg.bankKorxona = String(o.bankKorxona).slice(0, 60);
  if (o.zaxYoq != null) cfg.zaxYoq = !!o.zaxYoq;
  if (o.zaxVaqt != null && /^\d{2}:\d{2}$/.test(o.zaxVaqt)) cfg.zaxVaqt = o.zaxVaqt;
  if (o.zaxSon != null) cfg.zaxSon = Math.max(2, Math.min(60, +o.zaxSon || 7));
  if (o.bankYoq != null) { cfg.bankYoq = !!o.bankYoq; if (cfg.bankYoq) { cfg.bankPapka = ''; cfg.bankFayl = {}; } }
  if (o.kunlikVaqt != null && /^\d{2}:\d{2}$/.test(o.kunlikVaqt)) cfg.kunlikVaqt = o.kunlikVaqt;
  if (o.autostart != null) { cfg.autostart = !!o.autostart; try { app.setLoginItemSettings({ openAtLogin: cfg.autostart }); } catch (_) { /* */ } }
  saqla(); rejala();
});

// E-IMZO (127.0.0.1:64443) sertifikati — faqat shu lokal manzil uchun ruxsat
app.on('certificate-error', (e, _wc, url, _err, _cert, cb) => {
  try { const u = new URL(url); if ((u.hostname === '127.0.0.1' || u.hostname === 'localhost') && u.port === '64443') { e.preventDefault(); cb(true); return; } } catch (_) { /* */ }
  cb(false);
});

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    CFG_FILE = path.join(app.getPath('userData'), 'sozlama.json');
    yukla();
    try { app.setLoginItemSettings({ openAtLogin: cfg.autostart }); } catch (_) { /* */ }
    oyna(); trayQur();
    log('AL-BIRJACHIM Ishchi ishga tushdi. Firmalar: ' + cfg.firmalar.length);
    // Ishga tushgandan 1 daqiqa keyin birinchi yig'ish
    if (cfg.avto && cfg.firmalar.length) { keyingi = Date.now() + 60e3; taymer = setTimeout(hammasi, 60e3); }
    navbatOl(); setInterval(navbatOl, 60e3); // taklif navbati har daqiqada
    // O'z-o'zini yangilash: GitHub Releases'dagi yangi versiyani yuklab, keyingi ochilishda o'rnatadi
    if (autoUpdater) {
      try {
        autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true;
        autoUpdater.on('update-available', (i) => log('🆕 Yangi versiya topildi: ' + i.version + ' — yuklanmoqda…'));
        autoUpdater.on('update-downloaded', (i) => {
          log('✅ ' + i.version + ' yuklandi');
          if (yangilaQol) { log('♻️ Yangi versiya o\'rnatilmoqda, dastur qayta ochiladi…'); app.isQuitting = true; setTimeout(() => autoUpdater.quitAndInstall(false, true), 800); return; }
          if (cfg.avtoYangi === false) { bildir('AL-BIRJACHIM Ishchi', 'Yangi versiya ' + i.version + ' tayyor — dasturni yopib qayta oching'); return; }
          // O'zi o'rnatadi: ish ketayotgan bo'lsa, tugashini kutadi
          let urin = 0;
          const ornat = () => {
            if (ishlayapti || akIsh) { if (++urin < 180) { setTimeout(ornat, 60e3); return; } }
            log('♻️ ' + i.version + ' o\'zi o\'rnatilmoqda, dastur qayta ochiladi…');
            app.isQuitting = true; setTimeout(() => autoUpdater.quitAndInstall(false, true), 800);
          };
          bildir('AL-BIRJACHIM Ishchi', 'Yangi versiya ' + i.version + ' o\'rnatilmoqda');
          setTimeout(ornat, 20e3);
        });
        autoUpdater.on('update-not-available', () => { if (yangilaQol) { log('✔ Eng yangi versiya o\'rnatilgan: ' + app.getVersion()); yangilaQol = false; } });
        autoUpdater.on('error', (e) => log('Yangilash: ' + String(e && e.message || e).slice(0, 120)));
        const tek = () => { if (!akIsh && !ishlayapti) autoUpdater.checkForUpdates().catch(() => {}); };
        setTimeout(tek, 90e3); setInterval(tek, 6 * 3600e3);
      } catch (e) { log('Yangilash sozlanmadi: ' + e.message); }
    }
    setInterval(botNavbat, 45e3); setTimeout(botNavbat, 15e3); // Didox boti buyruqlarini kutadi
    setInterval(didoxKunlikTekshir, 60e3); setTimeout(didoxKunlikTekshir, 40e3); // kunlik yig'ma xabar
    setInterval(bankTekshir, 2 * 60e3); setTimeout(bankTekshir, 50e3); // bank papkasini kuzatish
    setInterval(() => zaxTekshir(false), 5 * 60e3); setTimeout(() => zaxTekshir(false), 3 * 60e3); // kunlik zaxira
    setTimeout(akTekshir, 3 * 60e3); setInterval(akTekshir, 60e3); // ofertalarni aktiv qilish — kuniga bir marta
    holatYubor();
  });
  app.on('window-all-closed', (e) => e.preventDefault());
}
