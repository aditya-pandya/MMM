(function runWorker({ base, build, precache, pages, artwork, offlineHtml }) {
  const scope = new URL(base);
  const prefix = 'mmm-pwa:' + scope.pathname + ':';
  const cacheName = prefix + build;
  const mediaName = prefix + 'artwork';
  const publicPages = new Set(pages);
  const allowedArtwork = new Set(artwork);
  const core = new Map(precache);
  const markup = '<meta name="mmm-build" content="' + build + '">';
  const offline = new URL('offline.html', scope).href;

  const live = self.registration.scope === scope.href;
  function eligible(response) {
    return response.status === 200 && response.type === 'basic' && !response.redirected
      && !/\b(private|no-store|no-cache)\b/i.test(response.headers.get('Cache-Control') || '');
  }

  async function save(cache, key, response) {
    try {
      await cache.put(key, response.clone());
    } catch {
      // Private browsing or a full cache must not interrupt the reader.
    }
  }

  function publicPage(url) {
    if (url.origin !== scope.origin || url.search) return '';
    let href = url.href.replace(/\/index\.html$/, '/');
    if (!href.endsWith('/')) href += '/';
    return publicPages.has(href) ? href : '';
  }

  async function published(response) {
    return eligible(response) && /^text\/html\b/i.test(response.headers.get('Content-Type') || '')
      && (await response.clone().text()).includes(markup);
  }

  async function matchesAsset(response, digest) {
    if (!eligible(response)) return false;
    const bytes = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
    const actual = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
    return actual === digest;
  }

  self.addEventListener('install', (event) => {
    if (!live) return;
    event.waitUntil((async () => {
      const cache = await caches.open(cacheName);
      // Fetch all scripts, styles and fonts together. Keep the old worker if
      // a deploy is in flight or any member of the new shell is missing.
      const resources = [...core, [base, null]];
      const archive = new URL('archive/', scope).href;
      if (publicPages.has(archive)) resources.push([archive, null]);
      await Promise.all(resources.map(async ([url, digest]) => {
        const response = await fetch(url, { cache: 'reload', credentials: 'omit' });
        const expected = digest ? await matchesAsset(response, digest) : await published(response);
        if (!expected) throw new Error('MMM app shell is unavailable: ' + url);
        await cache.put(url, response);
      }));

      // Revisit previously saved public pages against the new build before
      // activation. Carry the visits forward without mixing HTML and bundles.
      const previous = (await caches.keys()).filter((name) =>
        name.startsWith(prefix) && name !== cacheName && name !== mediaName
      );
      const seen = new Set();
      for (const name of previous) {
        const oldCache = await caches.open(name);
        for (const request of await oldCache.keys()) {
          if (publicPages.has(request.url) && request.url !== base && request.url !== archive) seen.add(request.url);
        }
      }
      const visited = Array.from(seen);
      for (let index = 0; index < visited.length; index += 8) {
        await Promise.all(visited.slice(index, index + 8).map(async (url) => {
          const response = await fetch(url, { cache: 'reload', credentials: 'omit' });
          if (response.status === 404 || response.status === 410) return;
          if (!(await published(response))) throw new Error('MMM update is incomplete: ' + url);
          await cache.put(url, response);
        }));
      }
    })());
  });

  self.addEventListener('activate', (event) => {
    if (!live) return;
    event.waitUntil((async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(prefix) && name !== cacheName && name !== mediaName) await caches.delete(name);
      }
      await self.clients.claim();
    })());
  });

  async function servePage(request, key, navigating) {
    let response;
    try {
      response = await fetch(request, { cache: 'no-store', credentials: 'omit' });
    } catch {
      const cache = await caches.open(cacheName);
      const cached = await cache.match(key);
      if (cached) {
        if (navigating && !new URL(request.url).pathname.endsWith('/') && !request.url.endsWith('/index.html')) {
          return Response.redirect(key);
        }
        return cached;
      }
      if (navigating) return Response.redirect(offline);
      return Response.error();
    }
    try {
      const cache = await caches.open(cacheName);
      if (await published(response)) await save(cache, key, response);
      if (response.status === 404 || response.status === 410) await cache.delete(key);
    } catch {
      // The successful network response is still usable.
    }
    return response;
  }

  async function serveArtwork(request) {
    try {
      const response = await fetch(request, { credentials: 'omit' });
      try {
        if (eligible(response) && /^image\//i.test(response.headers.get('Content-Type') || '')) {
          await save(await caches.open(mediaName), request.url, response);
        } else if (response.status === 404 || response.status === 410) {
          await (await caches.open(mediaName)).delete(request.url);
        }
      } catch {}
      return response;
    } catch {
      return (await (await caches.open(mediaName)).match(request.url)) || Response.error();
    }
  }

  self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (!live || request.method !== 'GET' || request.headers.has('Range')
      || request.headers.has('Authorization')) return;
    const url = new URL(request.url);
    const navigating = request.mode === 'navigate';
    if (navigating || request.headers.get('X-Requested-With') === 'pjax') {
      const key = publicPage(url);
      if (key) {
        event.respondWith(servePage(request, key, navigating));
        return;
      }
    }
    // The CDN adds a per-request link to HTML. Ship this small, static
    // fallback in the worker so its integrity never depends on that rewrite.
    if (url.href === offline) {
      event.respondWith(new Response(offlineHtml, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }));
    } else if (core.has(url.href)) {
      event.respondWith(caches.open(cacheName).then(async (cache) =>
        (await cache.match(url.href)) || fetch(request)
      ));
    } else if (request.destination === 'image' && allowedArtwork.has(url.href)) {
      event.respondWith(serveArtwork(request));
    }
  });

  self.addEventListener('message', (event) => {
    if (!live || event.data?.type !== 'MMM_SAVE_CURRENT_PAGE' || event.source?.type !== 'window') return;
    const url = new URL(event.source.url);
    const key = publicPage(url);
    if (!key) return;
    const images = Array.isArray(event.data.images) ? event.data.images : [];
    event.waitUntil(Promise.all([
      servePage(new Request(key), key, false),
      ...images.slice(0, 48).filter((href) => allowedArtwork.has(href))
        .map((href) => serveArtwork(new Request(href))),
    ]));
  });
})({"base":"https://mondaymusicmix.adityapandya.com/","build":"3a7cc94f53d90f6ffe03","precache":[["https://mondaymusicmix.adityapandya.com/assets/experience.css?v=fe15a67deb","fce2dc417afc95c408649c21e63404282c6de631a291bc7571fc3f6e7b8a4a3f"],["https://mondaymusicmix.adityapandya.com/assets/experience.js?v=fe15a67deb","06c4d82c93506531a46439b96cd6d55f3010321ac1fcec6b8671d963659f4285"],["https://mondaymusicmix.adityapandya.com/assets/records.js?v=dcc2cdd356","9fc475c486c07162b356b1e84f58b7b9a8a87614752c74d66cb87263edf29a4a"],["https://mondaymusicmix.adityapandya.com/assets/rough.js?v=fe15a67deb","43644f1f811edff6cbffd5b6f108c4fc9523d4f2f973cd6cf44ed3d0a529d319"],["https://mondaymusicmix.adityapandya.com/assets/site.css?v=fe15a67deb","228ee77983e28200abaad90277768766cefcb235bb173b9f666b43546e84fe88"],["https://mondaymusicmix.adityapandya.com/assets/site.js?v=fe15a67deb","b5453619a243526334cf1e791f1f0c6d71c7158f2fcd42347f4b05a1d70deb97"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/architects-daughter-400.woff2","6f925fb5efb364273edaac21c54c387b71e3a1e3d275f2fb20709a7f225e6fb1"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/architects-daughter-400.woff2?v=fe15a67deb","6f925fb5efb364273edaac21c54c387b71e3a1e3d275f2fb20709a7f225e6fb1"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/gochi-hand-400.woff2","65da857e1941e9856da139e5b4c955cdd49492819565df6ac6e80866bbf92773"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/gochi-hand-400.woff2?v=fe15a67deb","65da857e1941e9856da139e5b4c955cdd49492819565df6ac6e80866bbf92773"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/indie-flower-400.woff2","7b7dd13c9e06c4873246b4b2eab52bb98b1a269022b11946b88cc746d61f7403"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/indie-flower-400.woff2?v=fe15a67deb","7b7dd13c9e06c4873246b4b2eab52bb98b1a269022b11946b88cc746d61f7403"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/just-another-hand-400.woff2","306505b5334bc790ab1aac3489707c82ecf626dc5e06c658baaa5ee1d9166543"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/just-another-hand-400.woff2?v=fe15a67deb","306505b5334bc790ab1aac3489707c82ecf626dc5e06c658baaa5ee1d9166543"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/kalam-400.woff2","257f0129d54c60cda0f8856ad1de05e760a219c9365fb19cd50b0cc8fdb2c9d1"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/kalam-400.woff2?v=fe15a67deb","257f0129d54c60cda0f8856ad1de05e760a219c9365fb19cd50b0cc8fdb2c9d1"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/patrick-hand-400.woff2","42156e008dd5fc3000679ff4e9ba9cbd3f417b6317c6dcbe11a12e9c87a09b28"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/patrick-hand-400.woff2?v=fe15a67deb","42156e008dd5fc3000679ff4e9ba9cbd3f417b6317c6dcbe11a12e9c87a09b28"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/permanent-marker-400.woff2","37202f2915830dbf5ca57d32ee0a2a9e8dc876e92720214ddef1e0c4bfe8bb98"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/permanent-marker-400.woff2?v=fe15a67deb","37202f2915830dbf5ca57d32ee0a2a9e8dc876e92720214ddef1e0c4bfe8bb98"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/reenie-beanie-400.woff2","aa3901be682af0f1faac8436a1f25438b0cc541b6ad2ece5668ae4c0ea70594a"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/reenie-beanie-400.woff2?v=fe15a67deb","aa3901be682af0f1faac8436a1f25438b0cc541b6ad2ece5668ae4c0ea70594a"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/rock-salt-400.woff2","4db33f33d887ad22d9bc8069cebe80986f26d8fbef533aa7d96c19466746a498"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/rock-salt-400.woff2?v=fe15a67deb","4db33f33d887ad22d9bc8069cebe80986f26d8fbef533aa7d96c19466746a498"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/sedgwick-ave-400.woff2","b10446b5b2e7512681c7a27f1521a3cc653c0a9413f6ea74b185c3d6b834b245"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/sedgwick-ave-400.woff2?v=fe15a67deb","b10446b5b2e7512681c7a27f1521a3cc653c0a9413f6ea74b185c3d6b834b245"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/shadows-into-light-two-400.woff2","bfc2f877e1a93fedf41fbaa9edc45b58c6e3d5d45299eb08b09cba87dda98544"],["https://mondaymusicmix.adityapandya.com/assets/vinyl-fonts/shadows-into-light-two-400.woff2?v=fe15a67deb","bfc2f877e1a93fedf41fbaa9edc45b58c6e3d5d45299eb08b09cba87dda98544"],["https://mondaymusicmix.adityapandya.com/assets/vinyl.js?v=fe15a67deb","6b1946e989d4446162eb28c7c347eb8104034b8a416151826bfe88701d812283"],["https://mondaymusicmix.adityapandya.com/record-192.png","2480a66e8cdd072289f927ede33e9eeff2dca108895ae1181ba0057bc85ee736"],["https://mondaymusicmix.adityapandya.com/record-512.png","1e2b063470819a09e2e486a460a4b4f7517c3d4e694b4a16e3f02a719f91af80"],["https://mondaymusicmix.adityapandya.com/record-apple.png","9ae0312bc230b656c8c172f1cdc0eb17c1b2a8ad9d9b575b809780c1a5234d8c"],["https://mondaymusicmix.adityapandya.com/record-maskable.png","d36434d6dcd5dcc98ec514ee56648d66b4485d11cf1513a06e724774a16c8249"]],"offlineHtml":"<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\n<title>Offline · Monday Music Mix</title>\n<style>body{background:#20191b;color:#f6e6d5;font:1rem/1.6 system-ui;padding:clamp(1.5rem,8vw,5rem)}a{color:#f2ad81}</style>\n</head><body><main><h1>You’re offline</h1>\n<p>Open this issue when you’re connected to keep it available for later.</p>\n<p><a href=\"./\">Monday Music Mix home</a></p></main></body></html>","pages":["https://mondaymusicmix.adityapandya.com/about/","https://mondaymusicmix.adityapandya.com/archive/","https://mondaymusicmix.adityapandya.com/","https://mondaymusicmix.adityapandya.com/mixes/mix-001-first/","https://mondaymusicmix.adityapandya.com/mixes/mix-002-second/","https://mondaymusicmix.adityapandya.com/mixes/mix-003-third/","https://mondaymusicmix.adityapandya.com/mixes/mix-004-fourth/","https://mondaymusicmix.adityapandya.com/mixes/mix-005-fifth/","https://mondaymusicmix.adityapandya.com/mixes/mix-006-sixth/","https://mondaymusicmix.adityapandya.com/mixes/mix-007-seventh/","https://mondaymusicmix.adityapandya.com/mixes/mix-008-eighth/","https://mondaymusicmix.adityapandya.com/mixes/mix-009-ninth/","https://mondaymusicmix.adityapandya.com/mixes/mix-010-tenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-011-eleventh/","https://mondaymusicmix.adityapandya.com/mixes/mix-012-twelfth/","https://mondaymusicmix.adityapandya.com/mixes/mix-013-thirteenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-014-fourteenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-015-fifteenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-016-sixteenth-the-covers-edition/","https://mondaymusicmix.adityapandya.com/mixes/mix-017-seventeenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-018-eighteenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-019-nineteenth/","https://mondaymusicmix.adityapandya.com/mixes/mix-020-twentieth/","https://mondaymusicmix.adityapandya.com/mixes/mix-021-twentyfirst/","https://mondaymusicmix.adityapandya.com/mixes/mix-022-twentysecond/","https://mondaymusicmix.adityapandya.com/mixes/mix-023-twentythird/","https://mondaymusicmix.adityapandya.com/mixes/mix-024-twentyfourth/","https://mondaymusicmix.adityapandya.com/mixes/mix-025-twentyfifth/","https://mondaymusicmix.adityapandya.com/mixes/mix-026-twentysixth/","https://mondaymusicmix.adityapandya.com/mixes/mix-027-twentyseventh/","https://mondaymusicmix.adityapandya.com/mixes/mix-028-twentyeighth/","https://mondaymusicmix.adityapandya.com/mixes/mix-029-twentyninth/","https://mondaymusicmix.adityapandya.com/mixes/mix-030-thirtieth/","https://mondaymusicmix.adityapandya.com/mixes/mix-031-thirtyfirst/","https://mondaymusicmix.adityapandya.com/mixes/mix-032-thirtysecond/","https://mondaymusicmix.adityapandya.com/mixes/mix-033-thirtythird/","https://mondaymusicmix.adityapandya.com/mixes/mix-034-thirtyfourth/","https://mondaymusicmix.adityapandya.com/mixes/mix-035-thirtyfifth/","https://mondaymusicmix.adityapandya.com/mixes/mix-036-thirtysixth/","https://mondaymusicmix.adityapandya.com/radio/"],"artwork":["https://mondaymusicmix.adityapandya.com/media/thumbs/mix-001-first/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-001-first/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-001-first/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-002-second/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-002-second/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-002-second/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-003-third/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-003-third/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-003-third/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-004-fourth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-004-fourth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-004-fourth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-005-fifth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-005-fifth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-005-fifth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-006-sixth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-006-sixth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-006-sixth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-007-seventh/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-007-seventh/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-007-seventh/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-008-eighth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-008-eighth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-008-eighth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-009-ninth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-009-ninth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-009-ninth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-010-tenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-010-tenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-010-tenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-011-eleventh/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-011-eleventh/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-011-eleventh/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-012-twelfth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-012-twelfth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-012-twelfth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-013-thirteenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-013-thirteenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-013-thirteenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-014-fourteenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-014-fourteenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-014-fourteenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-015-fifteenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-015-fifteenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-015-fifteenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-016-sixteenth-the-covers-edition/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-016-sixteenth-the-covers-edition/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-016-sixteenth-the-covers-edition/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-017-seventeenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-017-seventeenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-017-seventeenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-018-eighteenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-018-eighteenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-018-eighteenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-019-nineteenth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-019-nineteenth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-019-nineteenth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-020-twentieth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-020-twentieth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-020-twentieth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-021-twentyfirst/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-021-twentyfirst/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-021-twentyfirst/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-022-twentysecond/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-022-twentysecond/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-022-twentysecond/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-023-twentythird/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-023-twentythird/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-023-twentythird/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-024-twentyfourth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-024-twentyfourth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-024-twentyfourth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-025-twentyfifth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-025-twentyfifth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-025-twentyfifth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-026-twentysixth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-026-twentysixth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-026-twentysixth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-027-twentyseventh/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-027-twentyseventh/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-027-twentyseventh/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-028-twentyeighth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-028-twentyeighth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-028-twentyeighth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-029-twentyninth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-029-twentyninth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-029-twentyninth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-030-thirtieth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-030-thirtieth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-030-thirtieth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-031-thirtyfirst/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-031-thirtyfirst/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-031-thirtyfirst/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-032-thirtysecond/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-032-thirtysecond/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-032-thirtysecond/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-033-thirtythird/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-033-thirtythird/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-033-thirtythird/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-034-thirtyfourth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-034-thirtyfourth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-034-thirtyfourth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-035-thirtyfifth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-035-thirtyfifth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-035-thirtyfifth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-036-thirtysixth/w240.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-036-thirtysixth/w400.jpg","https://mondaymusicmix.adityapandya.com/media/thumbs/mix-036-thirtysixth/w64.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-001-first/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-002-second/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-003-third/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-004-fourth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-005-fifth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-006-sixth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-007-seventh/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-008-eighth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-009-ninth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-010-tenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-011-eleventh/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-012-twelfth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-013-thirteenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-014-fourteenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-015-fifteenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-016-sixteenth-the-covers-edition/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-017-seventeenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-018-eighteenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-019-nineteenth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-020-twentieth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-021-twentyfirst/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-022-twentysecond/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-023-twentythird/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-024-twentyfourth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-025-twentyfifth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-026-twentysixth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-027-twentyseventh/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-028-twentyeighth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-029-twentyninth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-030-thirtieth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-031-thirtyfirst/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-032-thirtysecond/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-033-thirtythird/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-034-thirtyfourth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-035-thirtyfifth/cover.jpg","https://mondaymusicmix.adityapandya.com/media/tumblr/mix-036-thirtysixth/cover.jpg"]});
