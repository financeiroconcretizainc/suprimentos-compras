// Guarda a "casca" do app para abrir rápido; os dados sempre vêm do servidor.
const VERSAO = 'suprimentos-v2';
const CASCA = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/lib.js', 'js/config.js', 'js/vendor/supabase.js',
  'js/pages/inicio.js', 'js/pages/requisicoes.js', 'js/pages/compras.js', 'js/pages/receber.js', 'js/pages/notas.js',
  'js/pages/relatorios.js', 'js/pages/cadastros.js', 'js/pages/contratacoes.js', 'js/xlsx.js', 'js/estrutura.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(CASCA))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // API do Supabase nunca passa pelo cache
  // Rede primeiro (versão nova sempre que houver internet); cache só sem conexão
  e.respondWith(fetch(e.request).then((r) => { const copia = r.clone(); caches.open(VERSAO).then((c) => c.put(e.request, copia)); return r; })
    .catch(() => caches.match(e.request)));
});
