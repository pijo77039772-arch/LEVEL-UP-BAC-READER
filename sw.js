/* LEVEL UP BAC – Lecteur : fonctionnement hors connexion.
   Garde en cache l'application et ses bibliothèques pour qu'elle
   s'ouvre même sans internet (les livres, eux, sont dans le téléphone). */
const CACHE = 'lub-reader-v7';
const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './notif-logo.png',
  './notif-badge.png',
];
const CDN = [
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(CORE);
    await Promise.all(CDN.map(async (url) => {
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (res.ok) await cache.put(url, res);
      } catch (e) { /* sera mis en cache au premier usage */ }
    }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE && k !== 'lub-state').map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Pages de l'application : réseau d'abord (pour les mises à jour), cache sinon.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        const cache = await caches.open(CACHE);
        cache.put('./index.html', res.clone());
        return res;
      } catch (e) {
        return (await caches.match('./index.html')) || (await caches.match('./'));
      }
    })());
    return;
  }

  // Bibliothèques et fichiers de l'application : cache d'abord.
  const isCdn = CDN.includes(req.url);
  const isOwn = url.origin === self.location.origin;
  if (isCdn || isOwn) {
    event.respondWith((async () => {
      const cached = await caches.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch (e) {
        return cached || Response.error();
      }
    })());
  }
});


/* ---- Rappels de révision ----
   Le téléphone réveille l'application de temps en temps. Le soir (18 h – 22 h),
   si aucune révision n'est notée aujourd'hui, on envoie un rappel (une fois par jour). */
const MSGS = [
  ["Ta flamme va s'éteindre 🔥", "Tu n'as pas encore révisé aujourd'hui. 10 minutes suffisent !"],
  ['Petit rappel LEVEL UP BAC 📚', "Une page aujourd'hui, une mention demain. On s'y met ?"],
  ['Le Bac approche ⏳', "Tu n'as pas ouvert ton livre aujourd'hui. Juste un exercice ?"],
];
async function maybeRemind() {
  const c = await caches.open('lub-state');
  const res = await c.match('/__lub_state');
  if (!res) return;
  const st = await res.json();
  if (!st.on) return;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const h = now.getHours();
  if (h < 17 || h > 22) return;
  const sentRes = await c.match('/__lub_sent');
  const sent = sentRes ? await sentRes.json().catch(() => ({})) : {};
  const notify = async (key, title, body) => {
    if (sent[key] === today) return false;
    await self.registration.showNotification(title, { body, icon: 'notif-logo.png', badge: 'notif-badge.png', tag: key, renotify: true });
    sent[key] = today; await c.put('/__lub_sent', new Response(JSON.stringify(sent)));
    return true;
  };
  const days = (iso) => Math.round((new Date(iso + 'T00:00:00') - new Date(today + 'T00:00:00')) / 86400000);
  // 1) Devoirs / interros de demain (et du jour même s'il est encore tôt le soir).
  for (const d of (st.deadlines || [])) {
    const n = days(d.date);
    if (n === 1) await notify('dl-' + d.id, `${d.type} de ${d.subj} demain 📚`, d.note ? `Révise : ${d.note}. Ouvre ton livre 15 minutes ce soir !` : 'Ouvre ton livre et révise 15 minutes ce soir !');
  }
  // 2) Paliers avant le Bac.
  if (st.bac) {
    const n = days(st.bac);
    if ([100, 60, 30, 14, 7, 3, 1].includes(n)) await notify('bac-' + n, n === 1 ? 'Le Bac, c\'est demain ! 🍀' : `J-${n} avant le Bac ⏳`, n === 1 ? 'Repose-toi bien. Tu es prêt, on croit en toi !' : 'Chaque jour de révision compte. On ouvre un livre ?');
  }
  // 3) Pas encore révisé aujourd'hui (à partir de 18 h).
  if (h >= 18 && !(st.days || []).includes(today)) {
    const m = MSGS[now.getDate() % MSGS.length];
    await notify('rappel', m[0], st.streak > 1 ? `${m[1]} (série de ${st.streak} jours en jeu)` : m[1]);
  }
}
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'lub-rappel') event.waitUntil(maybeRemind());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of all) { if ('focus' in w) return w.focus(); }
    return self.clients.openWindow('./');
  })());
});
