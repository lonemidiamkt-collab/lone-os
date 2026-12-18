// Service worker do Lone OS. Não guarda páginas, números nem arquivos do app e NÃO intercepta nenhuma abertura:
// toda navegação (o painel do time e o Painel de Resultados do cliente, /portal/*) vai direto do navegador à rede.
//
// v3 (11/12/2026). Até a v2 ele buscava a abertura do portal com fetch() e, se esse fetch falhasse por qualquer
// motivo, mostrava a tela "Sem conexão" (public/portal-offline.html) — e no iPhone ela aparecia COM internet: desde
// 09/12 o link sem hífens passava por um 307 dentro desse fetch, e o WebKit trata mal redirect dentro do service
// worker. Agora o navegador abre o link do jeito nativo (redirect incluído) e, sem internet, mostra a tela dele.
// A versão nova faz os aparelhos trocarem o SW velho e apagarem o cache da v2.
const VERSAO = "lone-os-v3";

self.addEventListener("install", (event) => {
  // Nada a guardar: só assume o lugar do SW velho sem esperar as abas fecharem.
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  // Purga QUALQUER cache de versões passadas do SW (a v2 guardava a tela "sem conexão"). Depois assume as abas.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSAO).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Ouvinte vazio de propósito: sem respondWith, o navegador busca tudo sozinho, como se não houvesse SW. Fica só
// para o app continuar instalável na tela inicial (navegadores mais antigos exigem um ouvinte de "fetch").
self.addEventListener("fetch", () => {});
