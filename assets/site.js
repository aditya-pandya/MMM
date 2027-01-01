/* ==========================================================================
   Monday Music Mix: client runtime
   - The player: a small card that follows YouTube's playlist, with a
     single-video fallback when the playlist can't load a requested song.
   - pjax router: swaps <main> so the player keeps going between pages
   - Discovery search/filter, the wall of Mondays, the record sleeve
   - Keyboard shortcuts, track deep links (#t=N)
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Utilities
   * ------------------------------------------------------------------ */

  function normalizeDiscoveryText(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\bflorence\s*\+\s*the\s+machine\b/g, 'florence and the machine')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      // An artist's spaced and unspaced names refer to the same artist.
      .replace(/\balunageorge\b/g, 'aluna george')
      .trim();
  }

  function readPipeSet(value) {
    return new Set(
      String(value || '')
        .split('|')
        .map((item) => item.trim().toLowerCase())
        .filter(Boolean)
    );
  }

  const runtimeScript = document.currentScript || document.querySelector('script[src*="site."][src*=".js"]');
  // Resolve to an absolute URL once, at boot: the raw attribute is relative to
  // the page that loaded the script, and pjax changes the page under it.
  const runtimeScriptSrc = (() => {
    try {
      return new URL(runtimeScript?.getAttribute('src') || 'assets/site.js', document.baseURI).href;
    } catch {
      return 'assets/site.js';
    }
  })();
  const fingerprint = /site\.([a-f0-9]{10})\.js(?:\?.*)?$/.exec(runtimeScriptSrc)?.[1];
  const assetBase = runtimeScriptSrc.replace(/site(?:\.[a-f0-9]{10})?\.js(?:\?.*)?$/, '');
  const assetVersion = (() => {
    if (fingerprint) return fingerprint;
    try {
      return new URL(runtimeScriptSrc, window.location.href).searchParams.get('v') || '';
    } catch {
      const match = /[?&]v=([^&]+)/.exec(runtimeScriptSrc);
      return match ? match[1] : '';
    }
  })();

  function assetHref(path) {
    if (fingerprint) return assetBase + path.replace(/(\.[^.]+)$/, `.${fingerprint}$1`);
    return `${assetBase}${path}${assetVersion ? `?v=${encodeURIComponent(assetVersion)}` : ''}`;
  }

  function readJsonScript(scope, selector) {
    const script = (scope || document).querySelector(selector);
    if (!script) return null;
    try {
      return JSON.parse(script.textContent);
    } catch {
      return null;
    }
  }

  /* ------------------------------------------------------------------ *
   * YouTube IFrame API loader
   * ------------------------------------------------------------------ */

  let youtubeApiPromise = null;
  const PLAYER_LOAD_MS = 15000;

  function loadYoutubeIframeApi() {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (youtubeApiPromise) return youtubeApiPromise;

    youtubeApiPromise = new Promise((resolve, reject) => {
      const previousReady = window.onYouTubeIframeAPIReady;
      const selector = 'script[src="https://www.youtube.com/iframe_api"]';
      const existing = document.querySelector(selector);
      const script = existing || document.createElement('script');
      const done = (error) => {
        window.clearTimeout(timer);
        script.removeEventListener?.('error', fail);
        if (window.onYouTubeIframeAPIReady === ready) window.onYouTubeIframeAPIReady = previousReady;
        if (error) {
          script.remove?.();
          reject(error);
        } else resolve(window.YT);
      };
      const fail = () => done(new Error('Failed to load the YouTube IFrame Player API.'));
      const ready = () => {
        if (window.YT?.Player) done();
        else fail();
        if (typeof previousReady === 'function') previousReady();
      };
      const timer = window.setTimeout(fail, PLAYER_LOAD_MS);
      window.onYouTubeIframeAPIReady = ready;
      script.addEventListener?.('error', fail);
      if (!existing) {
        script.src = 'https://www.youtube.com/iframe_api';
        script.async = true;
        document.head.append(script);
      }
    }).catch((error) => {
      youtubeApiPromise = null;
      throw error;
    });

    return youtubeApiPromise;
  }

  /* ------------------------------------------------------------------ *
   * The player
   * ------------------------------------------------------------------ */

  // YouTube's embed policy: the player stays visible and at least 200x200
  // while it plays. The screen is sized for that in site.css; minimising the
  // player always pauses it first.
  const SKIP_UNPLAYABLE_MS = 1600;
  // After this many songs in a row refuse to play, stop skipping: YouTube is
  // refusing this page, not one song (a LAN address does that).
  const GIVE_UP_AFTER_FAILURES = 3;
  const POLL_MS = 500;
  // Give buffering and prerolls time to settle. A timeout can offer a retry,
  // but cannot establish that a song is unavailable.
  const STALL_MS = 75000;
  const playbackHealth = [];

  const tv = {
    root: null,
    els: {},
    yt: null,
    ready: false,
    queue: null, // normalizeQueue() shape
    index: 0,
    state: -1,
    playing: false,
    ended: false,
    blocked: false,
    // { index, refused } while a song that won't play is being skipped.
    error: null,
    loadFailed: false,
    failStreak: 0,
    tucked: false,
    pollTimer: 0,
    skipTimer: 0,
    watchdog: 0,
    pending: null,
    confirmedIndex: -1,
    seek: null,
    sample: null,
    wantsPlay: false,
    // Paused after YouTube was told to start, and it hasn't said it stopped.
    // The id of the advert when that is all that stopped.
    holding: false,
    tapToPlay: false,
    stalled: false,
    generation: 0,
    single: false,
    creating: null,
  };

  function recordHealth(type, detail = {}) {
    playbackHealth.push({ at: Date.now(), type, slug: tv.queue?.slug ?? null, index: tv.index, ...detail });
    if (playbackHealth.length > 50) playbackHealth.shift();
  }

  function ytState(name) {
    return window.YT?.PlayerState?.[name];
  }

  function clampIndex(index) {
    if (!tv.queue) return 0;
    return Math.min(Math.max(Math.floor(Number(index) || 0), 0), tv.queue.videoIds.length - 1);
  }

  function absolutize(href) {
    try {
      return href ? new URL(href, document.baseURI).href : '';
    } catch {
      return href || '';
    }
  }

  // The queue holds only the songs that are on YouTube. rows[i] is the
  // tracklist row (and the groove on the record) of queued song i; with
  // nothing missing, it is just i.
  function queueRows(payload) {
    const count = Array.isArray(payload?.videoIds) ? payload.videoIds.length : 0;
    const rows = Array.isArray(payload?.rows) ? payload.rows.map((value) => Number(value)) : [];
    return rows.length === count && rows.every((value) => Number.isInteger(value) && value >= 0)
      ? rows
      : Array.from({ length: count }, (_, index) => index);
  }

  // Which queued song a tracklist row or a groove is: -1 for a song that
  // isn't on YouTube.
  function songForRow(payload, row) {
    return queueRows(payload).indexOf(Number(row));
  }

  function rowForSong(index) {
    const row = tv.queue?.rows?.[index];
    return Number.isInteger(row) ? row : index;
  }

  // Payload URLs are relative to the page that rendered them; the player
  // outlives that page, so pin them down the moment a mix is tuned in.
  function normalizeQueue(payload) {
    if (!payload || !Array.isArray(payload.videoIds)) return null;
    const videoIds = payload.videoIds.map((value) => String(value || '').trim()).filter(Boolean);
    if (!videoIds.length) return null;
    return {
      rows: queueRows({ videoIds, rows: payload.rows }),
      songCount: Math.max(Number(payload.songCount) || 0, videoIds.length),
      slug: String(payload.slug || ''),
      title: String(payload.title || 'Mix'),
      number: String(payload.number || ''),
      url: absolutize(payload.url),
      videoIds,
      keepIds: Array.isArray(payload.keepIds) ? payload.keepIds : [],
      labels: Array.isArray(payload.labels) ? payload.labels.map((value) => String(value || '').trim()) : [],
      tracks: Array.isArray(payload.tracks)
        ? payload.tracks.map((track) => ({ title: String(track?.title || '').trim(), artist: String(track?.artist || '').trim() }))
        : [],
      durations: Array.isArray(payload.durations) ? payload.durations.map((value) => Math.max(0, Number(value) || 0)) : [],
      cover: absolutize(payload.cover),
      playlistId: String(payload.playlistId || ''),
      watchUrl: String(payload.watchUrl || ''),
      musicUrl: String(payload.musicUrl || ''),
      theme: payload.theme && typeof payload.theme === 'object' ? payload.theme : null,
    };
  }

  function trackParts(index) {
    const track = tv.queue?.tracks[index];
    if (track?.title) return track;
    return { title: tv.queue?.labels[index] || `Song ${index + 1}`, artist: '' };
  }

  function trackLabel(index) {
    const { title, artist } = trackParts(index);
    return artist ? `${title} by ${artist}` : title;
  }

  // Each segment of the song bar is one song, as wide as the song is long.
  function segmentWeights(queue) {
    const known = queue.durations.filter((value) => value > 0);
    const fallback = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : 1;
    return queue.videoIds.map((_, index) => (queue.durations[index] > 0 ? queue.durations[index] : fallback));
  }

  function bindTvElements() {
    const root = document.querySelector('[data-tv]');
    if (!root) return false;
    tv.root = root;
    tv.els = {
      screen: root.querySelector('[data-tv-screen]'),
      host: root.querySelector('[data-tv-host]'),
      cover: root.querySelector('[data-tv-cover]'),
      caption: root.querySelector('[data-tv-caption]'),
      bar: root.querySelector('[data-tv-ticks]'),
      mix: root.querySelector('[data-tv-mix]'),
      track: root.querySelector('[data-tv-track]'),
      artist: root.querySelector('[data-tv-artist]'),
      count: root.querySelector('[data-tv-count]'),
      prev: root.querySelector('[data-tv-prev]'),
      toggle: root.querySelector('[data-tv-toggle]'),
      toggleIcon: root.querySelector('[data-tv-toggle-icon]'),
      next: root.querySelector('[data-tv-next]'),
      external: root.querySelector('[data-tv-external]'),
      tuck: root.querySelector('[data-tv-tuck]'),
      power: root.querySelector('[data-tv-power]'),
      puck: root.querySelector('[data-tv-puck]'),
      puckLabel: root.querySelector('[data-tv-puck-label]'),
    };
    return true;
  }

  function buildBar() {
    const { bar } = tv.els;
    if (!bar || !tv.queue) return;
    bar.replaceChildren(
      ...segmentWeights(tv.queue).map((weight, index) => {
        const segment = document.createElement('button');
        segment.type = 'button';
        segment.className = 'tv__seg';
        segment.dataset.tvTick = String(index);
        segment.style.flexGrow = String(weight);
        segment.tabIndex = index === tv.index ? 0 : -1;
        segment.setAttribute('aria-label', `Song ${index + 1}: ${trackLabel(index)}`);
        const fill = document.createElement('span');
        fill.className = 'tv__seg-fill';
        segment.append(fill);
        return segment;
      })
    );
  }

  function currentFraction() {
    if (tv.ended && !tv.error) return 1;
    if (tv.pending !== null || !tv.queue) return 0;
    const sample = tv.playing || tv.state === ytState('PAUSED') ? contentSample() || tv.sample : tv.sample;
    return sample ? Math.min(1, sample.time / sample.duration) : 0;
  }

  function setBar(index, fraction) {
    if (tv.queue) {
      // Sweep from the outer groove to the label, then lift back onto the rest.
      const turn = tv.ended || tv.blocked ? 0 : 9 + 27 * (index + fraction) / tv.queue.videoIds.length;
      const angle = turn.toFixed(2) + 'deg';
      if (room.open && room.platter) room.platter.parentElement.style.setProperty('--arm-angle', angle);
      tv.els.mix?.closest?.('.tv__now')?.style.setProperty('--arm-angle', angle);
    }
    for (const segment of tv.els.bar?.children || []) {
      const position = Number(segment.dataset.tvTick);
      const current = position === index && !tv.ended;
      segment.classList.toggle('is-current', current);
      segment.classList.toggle('is-done', position < index || tv.ended);
      segment.tabIndex = position === index ? 0 : -1;
      if (current) {
        segment.setAttribute('aria-current', 'true');
        segment.style.setProperty('--progress', String(fraction));
      } else {
        segment.removeAttribute('aria-current');
        segment.style.removeProperty('--progress');
      }
    }
  }

  const THEME_VARS = {
    bg: '--tv-bg',
    raised: '--tv-raised',
    text: '--tv-text',
    textDim: '--tv-dim',
    accent: '--tv-accent',
    onAccent: '--tv-on-accent',
    line: '--tv-line',
  };

  // The player wears its own mix's colours, wherever you browse.
  function paintSet() {
    const { root, els, queue } = tv;
    if (!root || !queue) return;
    for (const [key, name] of Object.entries(THEME_VARS)) {
      if (queue.theme?.[key]) root.style.setProperty(name, queue.theme[key]);
      else root.style.removeProperty(name);
    }
    root.style.colorScheme = queue.theme?.scheme || '';
    if (els.cover) {
      if (queue.cover) els.cover.src = queue.cover;
      else els.cover.removeAttribute('src');
    }
    if (els.mix) {
      els.mix.textContent = queue.number ? `No.${queue.number} · ${queue.title}` : queue.title;
      els.mix.href = queue.url || '#';
    }
  }

  function externalHref() {
    const queue = tv.queue;
    if (!queue) return '#';
    const videoId = queue.videoIds[tv.index];
    if (queue.playlistId && videoId) {
      return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(queue.playlistId)}&index=${tv.index + 1}`;
    }
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  function syncTvUi() {
    const { root, els, queue } = tv;
    if (!root) return;
    const live = Boolean(queue);
    root.hidden = !live;
    syncRoom();
    document.body.classList.toggle('has-tv', live && !tv.tucked);
    if (!live) return;

    root.classList.toggle('is-ready', tv.ready && !tv.blocked);
    root.classList.toggle('is-loading', !tv.ready && tv.wantsPlay);
    root.classList.toggle('is-playing', tv.playing);
    root.classList.toggle('is-ended', tv.ended);
    root.classList.toggle('is-blocked', tv.blocked);
    root.classList.toggle('is-tucked', tv.tucked);

    setBar(tv.index, currentFraction());
    const { title, artist } = trackParts(tv.index);
    if (els.track) els.track.textContent = tv.ended && !tv.error ? "That's the mix." : title;
    if (els.artist) els.artist.textContent = playbackStatus() || artist;
    if (els.count) els.count.textContent = `Song ${rowForSong(tv.index) + 1} of ${queue.songCount || queue.videoIds.length}`;
    // Whenever YouTube can't play, the cover and a short note sit over its
    // error screen.
    root.classList.toggle('is-erroring', Boolean(tv.error || tv.blocked || tv.loadFailed || tv.stalled));
    renderCaption();
    if (els.toggle) {
      const label = playbackLabel();
      els.toggle.setAttribute('aria-label', label);
      els.toggle.title = label;
    }
    setIcon(els.toggleIcon, tv.playing || tv.wantsPlay ? 'pause' : 'play');
    if (els.next) els.next.disabled = nextSongIndex() < 0;
    if (els.external) els.external.href = externalHref();
    if (els.puck) els.puck.hidden = !tv.tucked;
    if (els.puckLabel) els.puckLabel.textContent = `${queue.number ? `No.${queue.number}` : queue.title} · paused`;
  }

  // Icons are <svg><use href="#icon-name"> from the page's sprite.
  function setIcon(svg, name) {
    svg?.querySelector('use')?.setAttribute('href', `#icon-${name}`);
  }

  const SMALL_NUMBERS = ['zero', 'one', 'two', 'three', 'four'];

  // Songs are numbered as the tracklist numbers them, skipped songs included.
  function songNumber(index) {
    const number = rowForSong(index) + 1;
    return number < SMALL_NUMBERS.length ? SMALL_NUMBERS[number] : String(number);
  }

  function youtubeLink(label, href) {
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = label;
    return link;
  }

  function playbackLabel() {
    if (tv.loadFailed || tv.blocked || tv.error || tv.stalled) return 'Retry playback';
    if (tv.ended) return 'Play the mix again';
    return tv.playing || tv.wantsPlay ? 'Pause' : 'Play';
  }

  function playbackStatus() {
    if (tv.loadFailed) return "YouTube player didn’t load. Press play to retry.";
    if (tv.blocked) return 'Playback failed here. Retry or open on YouTube.';
    if (tv.stalled) return 'Playback stalled. Press play to retry.';
    if (tv.error) return tv.skipTimer ? 'Moving on to the next song.' : 'Press play to retry this song.';
    if (tv.tapToPlay) return 'Tap play again';
    if (tv.ended) return 'Press play to hear it again.';
    if (tv.wantsPlay && !tv.playing) return tv.state === ytState('BUFFERING') ? 'Buffering…' : 'Waiting for playback…';
    return '';
  }

  // The note on the cover: two lines at most, with a way out to YouTube when
  // YouTube is the only place a song (or the mix) will play.
  function renderCaption() {
    const caption = tv.els.caption;
    if (!caption || !tv.queue) return;
    if (tv.loadFailed) {
      caption.replaceChildren('Press play to retry or open on ', youtubeLink('YouTube', externalHref()), '.');
    } else if (tv.blocked) {
      caption.replaceChildren('Playback failed here. Open on ', youtubeLink('YouTube', externalHref()), '.');
    } else if (tv.stalled) {
      caption.replaceChildren('Playback stopped responding. Open on ', youtubeLink('YouTube', externalHref()), '.');
    } else if (tv.error) {
      const id = tv.queue.videoIds[tv.error.index];
      const watch = id ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}` : externalHref();
      if (tv.error.refused) {
        caption.replaceChildren(`Song ${songNumber(tv.error.index)} only plays on `, youtubeLink('YouTube', watch), '.');
      } else {
        caption.replaceChildren(`Song ${songNumber(tv.error.index)} won't play right now.`);
      }
    } else {
      caption.textContent = tv.ended ? "That's the mix." : playbackStatus() || (tv.playing ? '' : 'Paused. Press play to start.');
    }
  }

  // After a play button is pressed, make sure the player card that opens
  // doesn't sit on top of it (on a phone it docks along the bottom).
  function keepClearOfPlayer(element) {
    if (!element) return;
    window.setTimeout(() => {
      const card = tv.root?.querySelector('.tv__card');
      if (!card || tv.root.hidden || tv.tucked || !document.documentElement.contains(element)) return;
      const box = card.getBoundingClientRect();
      const rect = element.getBoundingClientRect();
      const overlap = rect.bottom + 16 - box.top;
      if (overlap > 0 && rect.right > box.left && rect.left < box.right) {
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollBy({ top: overlap, behavior: still ? 'auto' : 'smooth' });
      }
    }, 520);
  }

  function syncPlayButtons() {
    for (const button of document.querySelectorAll('[data-play-mix]')) {
      const slug = button.dataset.playMixSlug || '';
      const live = Boolean(slug && tv.queue && tv.queue.slug === slug);
      const playing = live && playbackLabel() === 'Pause';
      button.setAttribute('aria-pressed', playing ? 'true' : 'false');
      button.classList.toggle('is-on', live);
      setIcon(button.querySelector('.btn__icon'), playing ? 'pause' : 'play');
      const label = button.querySelector('.btn__label');
      if (label && live && tv.tapToPlay) {
        label.dataset.original ||= label.textContent;
        label.textContent = 'Tap again to play';
      } else if (label?.dataset?.original) {
        label.textContent = label.dataset.original;
        delete label.dataset.original;
      }
      const title = button.dataset.playMixTitle || 'this mix';
      button.setAttribute('aria-label', playing ? `Pause ${title}` : live ? `Resume ${title}` : `Play ${title}`);
    }
  }

  function syncTracklistUi() {
    const list = document.querySelector('[data-tracklist]');
    if (list) {
      const matches = Boolean(tv.queue && list.dataset.tracklist === tv.queue.slug);
      const activeRow = matches ? rowForSong(tv.index) : -1;
      let activeItem = null;
      for (const item of list.querySelectorAll('[data-track-index]')) {
        const active = matches && Number(item.dataset.trackIndex) === activeRow && !tv.ended;
        item.classList.toggle('is-active', active);
        item.classList.toggle('is-paused', active && !tv.playing);
        item.querySelector('.tracklist__row')?.setAttribute('aria-current', active ? 'true' : 'false');
        if (active) activeItem = item;
      }
      placeNowNote(list, activeItem);
    }
    syncPlayButtons();
    syncVinylPlayback();
  }

  // The handwritten "It's on now." (built once per mix page) follows the song
  // that's playing, just after its artist, and its arrow is drawn again each
  // time it moves.
  function placeNowNote(list, item) {
    const note = list.closest('section')?.querySelector('[data-track-now]');
    if (!note) return;
    const artist = item?.querySelector('.tracklist__artist');
    const slot = artist || item?.querySelector('.tracklist__end');
    if (!slot) {
      note.hidden = true;
      return;
    }
    if (note.parentElement === slot && !note.hidden) return;
    if (artist) slot.append(note);
    else slot.prepend(note);
    note.hidden = false;
    const words = note.querySelector('.hand-note');
    if (words) playNoteGroup(words, 0);
  }

  function syncAll() {
    syncTvUi();
    syncTracklistUi();
    window.MMMShelf?.sync(tv);
  }

  // Which song is on, by video id. YouTube's own list position can drift
  // from ours when it drops a song it won't play, so ids are the truth.
  function currentVideoId() {
    const data = tv.yt?.getVideoData?.();
    if (data?.video_id) return String(data.video_id);
    const match = /[?&]v=([^&#]+)/.exec(String(tv.yt?.getVideoUrl?.() || ''));
    return match ? match[1] : '';
  }

  function playerIndex() {
    if (!tv.queue || !tv.yt) return -1;
    const id = currentVideoId();
    if (id) {
      const position = tv.yt.getPlaylistIndex?.();
      const occurrence = tv.queue.videoIds[position] === id ? position : tv.queue.videoIds.indexOf(id);
      return Number(occurrence);
    }
    if (tv.single) return -1;
    const position = Number(tv.yt.getPlaylistIndex?.());
    const list = tv.yt.getPlaylist?.();
    if (Array.isArray(list) && list.length) return tv.queue.videoIds.indexOf(list[position]);
    return !tv.yt.getVideoUrl && Number.isInteger(position) && position >= 0 && position < tv.queue.videoIds.length
      ? position : -1;
  }

  function contentSample() {
    if (tv.pending !== null || currentVideoId() !== tv.queue?.videoIds[tv.index]) return null;
    const duration = Number(tv.yt?.getDuration?.());
    const time = Number(tv.yt?.getCurrentTime?.());
    if (!(duration > 0) || !Number.isFinite(duration) || !(time >= 0) || !Number.isFinite(time)) return null;
    // A short preroll may report a duration before the song's own metadata.
    const expected = tv.queue.durations[tv.index];
    if (expected > 60 && duration < expected / 2) return null;
    return { duration, time };
  }

  function sameDuration(a, b) {
    return Math.abs(a - b) <= Math.max(2, a * 0.03);
  }

  function samplePlayback() {
    const sample = contentSample();
    if (!sample) return;
    if (tv.sample && !sameDuration(tv.sample.duration, sample.duration)) tv.sample = null;
    if (sample.time > (tv.sample?.time ?? 0) + 0.05) {
      clearWatchdog();
      armWatchdog();
      tv.failStreak = 0;
    }
    tv.sample = sample;
  }

  function confirmedEnd() {
    // Players without timing methods can only report the state event.
    if (!tv.yt?.getDuration || !tv.yt?.getCurrentTime) return tv.confirmedIndex === tv.index;
    if (tv.confirmedIndex !== tv.index || tv.pending !== null || tv.seek || tv.error || tv.tapToPlay || tv.stalled) return false;
    const before = tv.sample;
    const now = contentSample();
    if (!before || !now || !sameDuration(before.duration, now.duration)) return false;
    const margin = Math.min(2, now.duration * 0.05);
    return now.time >= now.duration - margin &&
      (now.time >= before.time || before.time >= before.duration - margin);
  }

  function playAtSong(index, exact = false) {
    const list = tv.yt?.getPlaylist?.();
    const hasList = Array.isArray(list) && list.length;
    let next = index;
    let position = hasList ? list.indexOf(tv.queue.videoIds[index], index) : index;
    if (hasList && position < 0) position = list.indexOf(tv.queue.videoIds[index]);
    const useSingle = tv.single || (position < 0 && exact) ||
      (tv.failStreak > 0 && (tv.queue.slug.startsWith('session-') || (tv.yt?.getPlaylist && !hasList)));
    if (useSingle && tv.yt?.loadVideoById) {
      tv.single = true;
      tv.yt.loadVideoById(tv.queue.videoIds[index]);
      return;
    }
    while (position < 0 && !exact && ++next < tv.queue.videoIds.length) {
      position = list.indexOf(tv.queue.videoIds[next]);
    }
    if (position < 0 || !tv.yt?.playVideoAt) return;
    if (next !== index) {
      tv.index = tv.pending = next;
      recordHealth('playlist-omitted-song', { requestedIndex: index });
    }
    tv.yt.playVideoAt(position);
  }

  function applyPendingSeek() {
    if (!tv.seek || tv.seek.index !== tv.index || !tv.yt?.seekTo || tv.stalled || tv.error) return;
    if (!tv.playing && tv.state !== ytState('PAUSED')) return;
    const sample = contentSample();
    if (!sample) return;
    if (tv.seek.awaitingTrack && (!tv.seek.duration || !sameDuration(tv.seek.duration, sample.duration))) {
      tv.seek.duration = sample.duration;
      return;
    }
    const target = Math.min(sample.duration * tv.seek.fraction, Math.max(0, sample.duration - 0.25));
    tv.seek = null;
    // Hold the requested position while the iframe buffers the new segment.
    tv.sample = { duration: sample.duration, time: target };
    tv.yt.seekTo(target, true);
  }

  function acceptPlayback(index) {
    if (index < 0 && !tv.yt?.getDuration) index = tv.index;
    if (index < 0 || (tv.pending !== null && index !== tv.pending)) return false;
    if (index !== tv.confirmedIndex) tv.sample = null;
    if (index !== tv.index) {
      if (tv.seek?.index !== index) tv.seek = null;
      tv.index = index;
    }
    tv.pending = null;
    tv.confirmedIndex = index;
    return true;
  }

  function startPolling() {
    if (tv.pollTimer) return;
    tv.pollTimer = window.setInterval(() => {
      if (!tv.yt || !tv.ready || !tv.queue) return;
      const before = tv.index;
      if (tv.playing) {
        acceptPlayback(playerIndex());
        samplePlayback();
        applyPendingSeek();
      }
      if (before !== tv.index) syncAll();
      else {
        window.MMMShelf?.sync(tv);
        setBar(tv.index, currentFraction());
        syncVinylPlayback();
      }
    }, POLL_MS);
  }

  function stopPolling() {
    window.clearInterval(tv.pollTimer);
    tv.pollTimer = 0;
  }

  function queueArgs(queue, index) {
    return queue.playlistId
      ? [{ listType: 'playlist', list: queue.playlistId, index }]
      : [queue.videoIds, index];
  }

  function loadQueue(index, autoplay) {
    if (!tv.yt || !tv.queue) return;
    const method = autoplay ? 'loadPlaylist' : 'cuePlaylist';
    tv.yt[method](...queueArgs(tv.queue, index));
  }

  function onTvState(event) {
    if (!tv.queue || (event?.target && event.target !== tv.yt)) return;
    const state = Number(event?.data);
    const index = playerIndex();
    if (state === ytState('PLAYING')) {
      // Paused during an ad, which then went on: the person let it.
      if (typeof tv.holding === 'string' && tv.holding === currentVideoId()) {
        tv.holding = false;
        tv.wantsPlay = true;
        syncAll();
      }
      if (tv.holding) {
        acceptPlayback(index);
        tv.yt.pauseVideo?.();
        return;
      }
      if (!acceptPlayback(index)) {
        if (tv.tucked) {
          tv.tucked = false;
          syncAll();
        }
        return;
      }
      clearPendingSkip();
      tv.wantsPlay = true;
      tv.tapToPlay = tv.stalled = tv.blocked = tv.ended = false;
      tv.playing = true;
      tv.state = state;
      if (!tv.yt?.getDuration) tv.failStreak = 0;
      if (tv.tucked) tv.tucked = false;
      tv.root?.classList.add('has-played');
      samplePlayback();
      applyPendingSeek();
      armWatchdog();
      startPolling();
    } else if (state === ytState('ENDED')) {
      if (tv.ended || tv.error || tv.blocked || tv.tucked) return;
      // Bare playlist adapters provide positions and events without timing.
      if (!tv.yt?.getDuration && index >= 0) acceptPlayback(index);
      if (index >= 0 && index !== tv.index) return;
      const complete = confirmedEnd();
      const changed = tv.state !== state;
      tv.playing = false;
      tv.state = state;
      stopPolling();
      if (!complete) {
        if (changed) recordHealth('ignored-ended');
        armWatchdog();
      } else {
        const last = tv.queue.videoIds.length - 1;
        clearWatchdog();
        recordHealth('song-ended');
        if (tv.single && tv.index < last) {
          playIndex(tv.index + 1);
          return;
        }
        if (tv.index === last) {
          tv.ended = true;
          tv.wantsPlay = false;
        } else {
          armWatchdog();
        }
      }
    } else {
      if (index >= 0 && index !== tv.index && tv.pending !== null) return;
      tv.state = state;
      tv.playing = false;
      if (state === ytState('PAUSED') && tv.holding) {
        tv.holding = index === tv.index ? false : currentVideoId();
      }
      stopPolling();
      if (state === ytState('PAUSED') && tv.pending === null && index === tv.confirmedIndex) {
        if (tv.sample || tv.tucked || !tv.wantsPlay) {
          tv.wantsPlay = false;
          clearWatchdog();
        }
        applyPendingSeek();
      } else if (state === ytState('BUFFERING')) {
        armWatchdog();
      }
    }
    syncAll();
  }

  function clearWatchdog() {
    window.clearTimeout(tv.watchdog);
    tv.watchdog = 0;
  }

  function clearPendingSkip() {
    window.clearTimeout(tv.skipTimer);
    tv.skipTimer = 0;
    tv.error = null;
  }

  function onTvError(event) {
    if (!tv.queue || (event?.target && event.target !== tv.yt) || tv.blocked || tv.ended) return;
    const code = Number(event?.data);
    const failed = tv.index;
    const observed = playerIndex();
    const legacy = !tv.yt?.getVideoUrl && !tv.yt?.getVideoData;
    if (observed >= 0 && observed !== failed) return;
    if ((tv.error || tv.stalled) && !legacy) return;
    tv.playing = false;
    stopPolling();
    clearWatchdog();
    clearPendingSkip();
    recordHealth('player-error', { code });
    const refused = code === 101 || code === 150;
    const unavailable = refused || code === 100;
    if (!unavailable && !(legacy && event?.data === 'stalled')) {
      tv.error = { index: failed, refused: false };
      tv.blocked = code === 153;
      tv.wantsPlay = false;
      syncAll();
      return;
    }
    tv.failStreak += 1;
    tv.error = { index: failed, refused };
    if (tv.failStreak >= GIVE_UP_AFTER_FAILURES) {
      tv.wantsPlay = false;
      tv.blocked = true;
      syncAll();
      return;
    }
    const last = tv.queue.videoIds.length - 1;
    const error = tv.error;
    // Moving on is for someone who is listening, not for a paused player.
    if (tv.wantsPlay && (failed < last || legacy)) {
      tv.skipTimer = window.setTimeout(() => {
        if (tv.error !== error || tv.tucked || !tv.queue) return;
        tv.skipTimer = 0;
        if (failed < last) {
          startTrack(failed + 1, { automatic: true });
        } else {
          tv.ended = true;
          syncAll();
        }
      }, SKIP_UNPLAYABLE_MS);
    }
    syncAll();
  }

  function armWatchdog() {
    if (tv.watchdog || !tv.wantsPlay || tv.tucked || tv.tapToPlay || tv.ended || tv.blocked) return;
    const generation = tv.generation;
    tv.watchdog = window.setTimeout(() => {
      tv.watchdog = 0;
      if (!tv.queue || generation !== tv.generation || !tv.wantsPlay) return;
      if (!tv.yt?.getVideoUrl && !tv.yt?.getVideoData && !Number(tv.yt?.getDuration?.())) {
        onTvError({ data: 'stalled' });
        return;
      }
      tv.wantsPlay = false;
      tv.stalled = true;
      tv.playing = false;
      stopPolling();
      recordHealth('stalled', { state: tv.state });
      tv.yt?.pauseVideo?.();
      syncAll();
    }, STALL_MS);
  }

  // The mix goes into the embed URL itself (first video plus the rest as its
  // playlist, or the real playlist id), so the player holds the songs even
  // when the API's postMessage commands can't reach it, as from a plain-http
  // LAN address. Track N is always playlist index N.
  function embedVars(queue, index, autoplay) {
    const base = { playsinline: 1, rel: 0, iv_load_policy: 3, autoplay: autoplay ? 1 : 0 };
    // Only the initial embed URL uses one-based numbering. The IFrame
    // API's playVideoAt and loadPlaylist methods take zero-based positions.
    if (queue.playlistId) return { videoId: undefined, playerVars: { ...base, listType: 'playlist', list: queue.playlistId, index: index + 1 } };
    // `playlist` must list every song, the first included: through the API,
    // YouTube treats it as the whole list and drops a starting video not in it.
    return { videoId: queue.videoIds[0], playerVars: { ...base, playlist: queue.videoIds.join(',') } };
  }

  function onAutoplayBlocked() {
    if (!tv.queue || tv.playing || !tv.wantsPlay || tv.error) return;
    clearWatchdog();
    tv.tapToPlay = true;
    tv.wantsPlay = false;
    recordHealth('autoplay-blocked');
    syncAll();
  }

  // Local review pages have no published playlist. WebKit needs a ready
  // player so the first playVideo call runs inside the listener's tap.
  // Preparing the iframe must never start audio or replace a live queue.
  async function preparePreview(payload, scope) {
    if (payload?.playlistId || !payload?.videoIds?.length || !tv.els.host ||
        !['localhost', '127.0.0.1', '[::1]'].includes(window.location?.hostname)) return;
    const idle = () => !tv.queue && !tv.creating && !tv.yt && scope.isConnected;
    if (!idle()) return;
    const controls = [...scope.querySelectorAll('[data-play-mix]:enabled, [data-track-play]:enabled')];
    const label = scope.querySelector('[data-play-mix] .btn__label');
    const original = label?.textContent;
    controls.forEach(button => { button.disabled = true; });
    if (label) label.textContent = 'Preparing player…';
    const release = () => {
      controls.forEach(button => { button.disabled = false; });
      if (label?.textContent === 'Preparing player…') label.textContent = original;
    };
    const timeout = setTimeout(release, 4000);
    try {
      const YT = await loadYoutubeIframeApi();
      if (idle()) await createPlayer(YT, payload);
    } catch {
      // A click still gets the regular load and retry path.
    } finally {
      clearTimeout(timeout);
      release();
    }
  }

  function createPlayer(YT, prepared = null) {
    if (tv.creating) return tv.creating.promise;
    const mount = document.createElement('div');
    tv.els.host.replaceChildren(mount);
    const queue = prepared || tv.queue;
    const generation = tv.generation;
    const { videoId, playerVars } = embedVars(queue, prepared ? 0 : tv.index, !prepared && tv.wantsPlay);
    const attempt = {};
    tv.creating = attempt;
    attempt.promise = new Promise((resolve, reject) => {
      const finish = () => {
        window.clearTimeout(timer);
        if (tv.creating === attempt) tv.creating = null;
      };
      attempt.cancel = () => {
        finish();
        resolve();
      };
      const timer = window.setTimeout(() => {
        finish();
        discardPlayer();
        reject(new Error('The YouTube player did not become ready.'));
      }, PLAYER_LOAD_MS);
      try {
        tv.yt = new YT.Player(mount, {
          width: '100%',
          height: '100%',
          ...(videoId ? { videoId } : {}),
          playerVars,
          events: {
            onReady: (event) => {
              if (tv.creating !== attempt || (event?.target && event.target !== tv.yt)) return;
              tv.ready = true;
              finish();
              if (!tv.queue) {
                tv.prepared = queue.slug;
                resolve();
                return;
              }
              const start = tv.index;
              if (generation !== tv.generation || (!queue.playlistId && start > 0)) {
                loadQueue(start, tv.wantsPlay);
              } else if (tv.wantsPlay) {
                tv.yt.playVideo?.();
              }
              armWatchdog();
              syncAll();
              resolve();
            },
            onStateChange: onTvState,
            onError: (event) => {
              if (tv.ready) onTvError(event);
            },
            onAutoplayBlocked: (event) => {
              if (event?.target === tv.yt) onAutoplayBlocked();
            },
          },
        });
      } catch (error) {
        finish();
        reject(error);
      }
    });
    return attempt.promise;
  }

  function beginTrack(index, autoplay, automatic = false) {
    tv.generation += 1;
    clearPendingSkip();
    clearWatchdog();
    stopPolling();
    tv.index = tv.pending = index;
    tv.confirmedIndex = -1;
    tv.state = -1;
    tv.sample = tv.seek = null;
    tv.wantsPlay = autoplay;
    tv.holding = false;
    tv.playing = tv.ended = tv.blocked = tv.loadFailed = tv.stalled = tv.tapToPlay = false;
    if (!automatic) tv.failStreak = 0;
    recordHealth(automatic ? 'skip-unavailable' : 'load-song');
  }

  async function tuneIn(payload, startIndex = 0, { autoplay = true } = {}) {
    const queue = normalizeQueue(payload);
    if (!queue) return;
    const sameMix = Boolean(tv.queue && tv.queue.slug === queue.slug);
    tv.queue = queue;
    beginTrack(clampIndex(startIndex), autoplay);
    tv.tucked = false;
    if (!sameMix) {
      tv.single = false;
      buildBar();
      paintSet();
    }
    syncAll();

    if (tv.yt && tv.ready) {
      const prepared = tv.prepared === queue.slug;
      tv.prepared = null;
      if (prepared && autoplay && tv.index === 0) tv.yt.playVideo();
      else if (prepared && autoplay) playAtSong(tv.index, true);
      else if (sameMix && autoplay) playAtSong(tv.index);
      else loadQueue(tv.index, autoplay);
      armWatchdog();
      return;
    }
    const generation = tv.generation;
    try {
      const YT = await loadYoutubeIframeApi();
      if (!tv.queue || tv.generation !== generation) return;
      await createPlayer(YT);
    } catch {
      if (tv.generation !== generation) return;
      tv.wantsPlay = false;
      tv.loadFailed = true;
      recordHealth('load-failed');
      syncAll();
    }
  }

  function startTrack(index, { automatic = false, seek = null } = {}) {
    if (seek) seek = { index, fraction: seek.fraction, awaitingTrack: true };
    if (tv.yt && tv.ready) {
      beginTrack(index, true, automatic);
      tv.seek = seek;
      if (!automatic) tv.tucked = false;
      playAtSong(index, Boolean(seek));
      armWatchdog();
      syncAll();
    } else {
      tuneIn(tv.queue, index);
      tv.seek = seek;
    }
  }

  function playIndex(index) {
    if (tv.queue) startTrack(clampIndex(index));
  }

  function nextSongIndex() {
    const next = tv.index + 1;
    return tv.queue && !tv.ended && next < tv.queue.videoIds.length ? next : -1;
  }

  function playNextSong() {
    const next = nextSongIndex();
    if (next >= 0) playIndex(next);
  }

  function retryPlayback() {
    const seek = tv.seek;
    recordHealth('retry');
    if (tv.loadFailed || !tv.ready) {
      tuneIn(tv.queue, tv.index);
      tv.seek = seek;
    } else {
      startTrack(tv.index, { seek });
    }
  }

  function holdPlayback() {
    const starting = tv.wantsPlay && !tv.playing && !tv.error;
    tv.wantsPlay = false;
    clearWatchdog();
    if (starting && !tv.ready) {
      // Autoplay is in the embed's own address, so a player that is still
      // loading would start by itself. Take it away. Play loads it again.
      tv.generation += 1;
      discardPlayer();
    } else {
      tv.holding ||= starting;
      tv.yt?.pauseVideo?.();
    }
  }

  function togglePlayback() {
    if (!tv.queue) return;
    if (tv.tucked) untuck();
    if (tv.loadFailed || tv.stalled || tv.blocked || tv.error) {
      retryPlayback();
    } else if (tv.ended) {
      playIndex(0);
    } else if (tv.playing || tv.wantsPlay) {
      holdPlayback();
      syncAll();
    } else if (!tv.ready) {
      retryPlayback();
    } else {
      tv.holding = false;
      tv.tapToPlay = false;
      tv.wantsPlay = true;
      tv.yt.playVideo?.();
      armWatchdog();
      syncAll();
    }
  }

  function seekFraction(index, fraction) {
    if (!tv.queue || !Number.isInteger(index) || index < 0 || index >= tv.queue.videoIds.length ||
        !Number.isFinite(fraction)) return false;
    const seek = { index, fraction: Math.max(0, Math.min(1, fraction)) };
    if (index === tv.index && tv.pending === index && tv.wantsPlay && !tv.error) {
      tv.seek = { ...seek, awaitingTrack: true };
    } else if (index === tv.index && tv.pending === null && !tv.ended && !tv.error && !tv.stalled &&
               (tv.playing || tv.state === ytState('PAUSED'))) {
      tv.seek = seek;
      applyPendingSeek();
    } else {
      startTrack(index, { seek });
    }
    return true;
  }

  function tuck() {
    if (!tv.queue) return;
    if (tv.skipTimer) {
      window.clearTimeout(tv.skipTimer);
      tv.skipTimer = 0;
    }
    holdPlayback();
    tv.playing = false;
    tv.tucked = true;
    stopPolling();
    syncAll();
    tv.els.puck?.focus();
  }

  function untuck({ resume = false } = {}) {
    tv.tucked = false;
    syncAll();
    if (resume) togglePlayback();
    tv.els.toggle?.focus();
  }

  function discardPlayer() {
    tv.creating?.cancel();
    const player = tv.yt;
    tv.yt = null;
    tv.prepared = null;
    tv.ready = false;
    try {
      player?.destroy?.();
    } catch {}
    tv.els.host?.replaceChildren();
  }

  function powerOff() {
    stopPolling();
    clearPendingSkip();
    clearWatchdog();
    tv.generation += 1;
    tv.queue = null;
    discardPlayer();
    tv.single = tv.playing = tv.ended = tv.blocked = tv.loadFailed = false;
    tv.stalled = tv.tapToPlay = tv.wantsPlay = false;
    tv.seek = tv.sample = tv.pending = null;
    tv.confirmedIndex = -1;
    tv.failStreak = 0;
    tv.tucked = false;
    tv.state = -1;
    tv.root?.classList.remove('has-played', 'is-ready', 'is-loading', 'is-playing', 'is-ended', 'is-tucked');
    syncAll();
  }

  /* The song bar: click a segment to play that song; arrow keys move along it. */

  function bindBar() {
    const { bar } = tv.els;
    if (!bar) return;
    bar.addEventListener('click', (event) => {
      const segment = event.target instanceof Element ? event.target.closest('[data-tv-tick]') : null;
      if (segment) playIndex(Number(segment.dataset.tvTick));
    });
    bar.addEventListener('keydown', (event) => {
      const segments = Array.from(bar.children);
      const at = segments.indexOf(document.activeElement);
      if (at < 0) return;
      const target = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: segments.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      const next = segments[Math.max(0, Math.min(segments.length - 1, target))];
      for (const segment of segments) segment.tabIndex = segment === next ? 0 : -1;
      next.focus();
    });
  }

  /* ------------------------------------------------------------------ *
   * The listening room
   * The same player, opened out to fill the window: the record (the mix's
   * cover on its label), the video, and every song in order. Nothing is
   * moved in the page: the room is a class on the player, and its extra
   * parts are added beside the screen, so YouTube's iframe never reloads.
   * bindRoom() runs once from bindTvControls(); syncRoom() from syncTvUi().
   * ------------------------------------------------------------------ */

  const ROOM_SVG_NS = 'http://www.w3.org/2000/svg';
  // Drawn here: the page's icon sprite has no "open out" glyph.
  const ROOM_ICON_PATHS = {
    open: 'M160 48h48v48M96 208H48v-48M208 160v48h-48M48 96V48h48',
    close: 'M208 96h-48V48M48 160h48v48M160 208v-48h48M96 48v48H48',
  };

  const room = {
    open: false,
    button: null,
    fullscreen: null,
    fullscreenUnavailable: false,
    icon: null,
    deck: null,
    platter: null,
    angle: 0, // where the platter is, in degrees
    speed: 0, // how fast it is turning, in degrees a second
    pressed: false, // a finger is on the record
    spinFrame: 0,
    art: [],
    next: null,
    nextTitle: null,
    list: null,
    queueKey: '',
    index: -1,
    held: [], // what the room made inert, to give back on the way out
  };

  function roomElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function roomIcon() {
    const svg = document.createElementNS(ROOM_SVG_NS, 'svg');
    svg.setAttribute('class', 'icon room-icon');
    svg.setAttribute('viewBox', '0 0 256 256');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const path = document.createElementNS(ROOM_SVG_NS, 'path');
    path.setAttribute('d', ROOM_ICON_PATHS.open);
    svg.append(path);
    return svg;
  }

  function roomTime(seconds) {
    const total = Math.round(Number(seconds) || 0);
    if (total <= 0) return '';
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  function buildRoomList() {
    const { queue } = tv;
    if (!room.list || !queue) return;
    room.list.replaceChildren(
      ...queue.videoIds.map((_, index) => {
        const { title, artist } = trackParts(index);
        const item = roomElement('li', 'room__item');
        const row = roomElement('button', 'room__song');
        row.type = 'button';
        row.dataset.roomSong = String(index);
        row.setAttribute('aria-label', `Play song ${rowForSong(index) + 1}: ${trackLabel(index)}`);
        const number = roomElement('span', 'room__no');
        number.append(roomElement('span', 'room__no-text', String(rowForSong(index) + 1).padStart(2, '0')));
        const bars = roomElement('span', 'room__bars');
        bars.setAttribute('aria-hidden', 'true');
        bars.append(roomElement('i'), roomElement('i'), roomElement('i'));
        number.append(bars);
        const words = roomElement('span', 'room__words');
        words.append(roomElement('span', 'room__title', title));
        if (artist) words.append(roomElement('span', 'room__artist', artist));
        row.append(number, words);
        const time = roomTime(queue.durations[index]);
        if (time) row.append(roomElement('span', 'room__time', time));
        item.append(row);
        if (window.MMMShelf) item.append(window.MMMShelf.queueHeart(queue,index,title));
        return item;
      })
    );
  }

  function paintRoom() {
    const { queue, root } = tv;
    for (const image of room.art) {
      if (queue.cover) image.src = queue.cover;
      else image.removeAttribute('src');
    }
    if (queue.cover) root.style.setProperty('--room-art', `url(${JSON.stringify(queue.cover)})`);
    else root.style.removeProperty('--room-art');
    room.list?.setAttribute('aria-label', `Songs in ${queue.title}, in order`);
  }

  function roomStill() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // The platter has weight. It runs up to speed when the music starts, coasts
  // down when it stops, and brakes under a finger held on the record. The
  // loop only runs while the room is open and the platter is moving (or
  // about to); with reduced motion the record stays still.
  const ROOM_SPIN_SPEED = 100; // degrees a second, one turn in 3.6s

  function spinRoom() {
    if (room.spinFrame || !room.open || !room.platter || roomStill()) return;
    let last = 0;
    const step = (now) => {
      room.spinFrame = 0;
      if (!room.open || roomStill()) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      const target = tv.playing && !room.pressed ? ROOM_SPIN_SPEED : 0;
      const settle = room.pressed ? 0.14 : target ? 0.6 : 1.1;
      room.speed += (target - room.speed) * (1 - Math.exp(-dt / settle));
      if (!target && room.speed < 0.6) {
        room.speed = 0;
        return;
      }
      room.angle = (room.angle + room.speed * dt) % 360;
      room.platter.style.transform = `rotate(${room.angle.toFixed(2)}deg)`;
      room.spinFrame = window.requestAnimationFrame(step);
    };
    room.spinFrame = window.requestAnimationFrame(step);
  }

  function showRoomSong(index) {
    if (!room.open) return;
    const row = room.list?.querySelector(`[data-room-song="${index}"]`);
    row?.scrollIntoView({ block: 'nearest', behavior: roomStill() ? 'auto' : 'smooth' });
  }

  function setRoomButton() {
    const { button } = room;
    if (!button) return;
    const label = room.open ? 'Leave the listening room' : 'Open the listening room';
    button.setAttribute('aria-label', label);
    button.title = room.open ? 'Leave the listening room (Esc)' : 'Listening room';
    button.setAttribute('aria-expanded', room.open ? 'true' : 'false');
    room.icon?.querySelector('path')?.setAttribute('d', room.open ? ROOM_ICON_PATHS.close : ROOM_ICON_PATHS.open);
    syncRoomFullscreen();
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement;
  }

  function syncRoomFullscreen() {
    const { fullscreen } = room;
    if (!fullscreen) return;
    const active = fullscreenElement() === tv.root;
    const available = (document.fullscreenEnabled && tv.root.requestFullscreen) ||
      (document.webkitFullscreenEnabled && tv.root.webkitRequestFullscreen);
    fullscreen.hidden = !room.open || (!active && (!available || room.fullscreenUnavailable));
    const label = active ? 'Exit fullscreen' : 'Enter fullscreen';
    fullscreen.title = label;
    fullscreen.setAttribute('aria-label', label);
    fullscreen.setAttribute('aria-pressed', String(active));
    fullscreen.querySelector('path')?.setAttribute('d', active ? ROOM_ICON_PATHS.close : ROOM_ICON_PATHS.open);
  }

  async function exitRoomFullscreen() {
    if (fullscreenElement() !== tv.root) return;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try { await exit?.call(document); } catch {}
  }

  async function toggleRoomFullscreen() {
    if (!room.open || room.fullscreen?.hidden) return;
    if (fullscreenElement() === tv.root) {
      await exitRoomFullscreen();
      return;
    }
    const request = (document.fullscreenEnabled && tv.root.requestFullscreen) || tv.root.webkitRequestFullscreen;
    try {
      await request.call(tv.root);
      if (!room.open) await exitRoomFullscreen();
    } catch {
      room.fullscreenUnavailable = true;
      syncRoomFullscreen();
      room.button?.focus({ preventScroll: true });
    }
  }

  function openRoom() {
    if (room.open || !tv.queue || !tv.root) return;
    if (tv.tucked) untuck();
    room.open = true;
    const { root } = tv;
    // Everything behind the room is out of reach until it closes.
    room.held = Array.from(document.body.children).filter(
      (element) => element !== root && !element.inert && !/^(script|style|link|svg)$/i.test(element.tagName)
    );
    for (const element of room.held) element.inert = true;
    document.documentElement.classList.add('room-open');
    root.classList.add('is-room');
    wakeRoom();
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', `Listening room: ${tv.queue.title}`);
    setRoomButton();
    syncRoom();
    room.button?.focus({ preventScroll: true });
    showRoomSong(tv.index);
  }

  // `focus` says where the keyboard goes: back to the room's button, onto the
  // page (the player has gone), or nowhere (someone else is placing it).
  function closeRoom(focus = 'button') {
    if (!room.open) return;
    room.open = false;
    exitRoomFullscreen();
    room.speed = 0;
    room.pressed = false;
    const { root } = tv;
    for (const element of room.held) element.inert = false;
    room.held = [];
    document.documentElement.classList.remove('room-open');
    window.clearTimeout(room.idle);
    root.classList.remove('is-room','room-still');
    root.removeAttribute('role');
    root.removeAttribute('aria-modal');
    root.setAttribute('aria-label', 'Now playing');
    setRoomButton();
    if (focus === 'button') room.button?.focus({ preventScroll: true });
    else if (focus === 'page') document.querySelector('[data-pjax-root]')?.focus({ preventScroll: true });
  }

  function syncRoom() {
    if (!room.button) return;
    const { queue } = tv;
    if (room.open && !queue) closeRoom('page');
    else if (room.open && tv.tucked) closeRoom('none');
    if (!queue) {
      room.queueKey = '';
      room.index = -1;
      return;
    }

    const key = `${queue.slug}|${queue.videoIds.join(',')}`;
    if (key !== room.queueKey) {
      room.queueKey = key;
      room.index = -1;
      buildRoomList();
      paintRoom();
    }

    const active = tv.ended ? -1 : tv.index;
    for (const row of room.list?.querySelectorAll('[data-room-song]') || []) {
      const on = Number(row.dataset.roomSong) === active;
      row.classList.toggle('is-active', on);
      row.classList.toggle('is-done', tv.ended || Number(row.dataset.roomSong) < tv.index);
      if (on) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    if (active !== room.index) {
      room.index = active;
      if (active >= 0) showRoomSong(active);
    }

    const upcoming = nextSongIndex();
    const hasNext = upcoming >= 0;
    if (room.next) {
      const moveFocus = room.open && !hasNext && document.activeElement === room.next;
      room.next.hidden = !hasNext;
      if (hasNext) {
        room.next.dataset.roomNext = String(upcoming);
        room.next.setAttribute('aria-label', `Next up: ${trackLabel(upcoming)}. Play it now`);
        const { title, artist } = trackParts(upcoming);
        if (room.nextTitle) room.nextTitle.textContent = artist ? `${title} · ${artist}` : title;
      } else {
        delete room.next.dataset.roomNext;
        if (moveFocus) tv.els.toggle?.focus({ preventScroll: true });
      }
    }

    tv.root.classList.toggle('is-spinning', tv.playing);
    spinRoom();
    if (room.deck) {
      room.deck.setAttribute('aria-label', `${playbackLabel()} (the record)`);
    }
  }

  function wakeRoom() {
    if (!room.open) return;
    tv.root.classList.remove('room-still');
    window.clearTimeout(room.idle);
    room.idle = window.setTimeout(() => tv.root?.classList.add('room-still'), 4800);
  }

  function bindRoom() {
    const root = tv.root;
    const card = root?.querySelector('.tv__card');
    const tools = root?.querySelector('.tv__tools');
    if (!card || !tools || room.button) return;
    for (const event of ['pointermove','pointerdown','keydown','focusin']) root.addEventListener(event,wakeRoom);

    const button = roomElement('button', 'tv__tool tv__tool--room');
    button.type = 'button';
    button.dataset.tvRoom = '';
    room.icon = roomIcon();
    button.append(room.icon);
    tools.insertBefore(button, tv.els.tuck && tv.els.tuck.parentElement === tools ? tv.els.tuck : tools.firstChild);
    room.button = button;

    const fullscreen = roomElement('button', 'tv__tool tv__tool--fullscreen');
    fullscreen.type = 'button';
    fullscreen.dataset.roomFullscreen = '';
    fullscreen.append(roomIcon());
    tools.insertBefore(fullscreen, button);
    room.fullscreen = fullscreen;
    setRoomButton();

    // The record: the sleeve, and the disc sliding out of it with the cover
    // on its label. Press it to play or pause.
    const stage = roomElement('div', 'room__stage');
    const deck = roomElement('button', 'room__deck');
    deck.type = 'button';
    const disc = roomElement('span', 'room__disc');
    const platter = roomElement('span', 'room__platter');
    const label = roomElement('span', 'room__label');
    const labelArt = roomElement('img', 'room__art');
    const sleeve = roomElement('span', 'room__sleeve');
    const sleeveArt = roomElement('img', 'room__art');
    for (const image of [labelArt, sleeveArt]) {
      image.alt = '';
      image.decoding = 'async';
      image.draggable = false;
    }
    label.append(labelArt);
    platter.append(label);
    disc.append(platter);
    sleeve.append(sleeveArt);
    deck.append(disc, sleeve);
    stage.append(deck);
    room.deck = deck;
    room.platter = platter;
    room.art = [labelArt, sleeveArt];

    const next = roomElement('button', 'room__next');
    next.type = 'button';
    next.hidden = true;
    room.nextTitle = roomElement('span', 'room__next-title');
    next.append(roomElement('span', 'room__next-kicker', 'Next up'), room.nextTitle);
    room.next = next;

    const list = roomElement('ol', 'room__list');
    room.list = list;

    card.append(stage, next, list);

    button.addEventListener('click', () => (room.open ? closeRoom() : openRoom()));
    fullscreen.addEventListener('click', toggleRoomFullscreen);
    for (const event of ['fullscreenchange', 'webkitfullscreenchange']) {
      document.addEventListener(event, syncRoomFullscreen);
    }
    deck.addEventListener('click', togglePlayback);
    // A finger held on the record slows it; letting go lets it run again.
    deck.addEventListener('pointerdown', (event) => {
      if (event.button) return;
      room.pressed = true;
      spinRoom();
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) {
      deck.addEventListener(type, () => {
        if (!room.pressed) return;
        room.pressed = false;
        spinRoom();
      });
    }
    next.addEventListener('click', playNextSong);
    list.addEventListener('click', (event) => {
      const row = event.target instanceof Element ? event.target.closest('[data-room-song]') : null;
      if (row) playIndex(Number(row.dataset.roomSong));
    });
    list.addEventListener('keydown', (event) => {
      const rows = Array.from(list.querySelectorAll('[data-room-song]'));
      const at = rows.indexOf(document.activeElement);
      if (at < 0) return;
      const target = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      rows[Math.max(0, Math.min(rows.length - 1, target))].focus();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !room.open || event.defaultPrevented || fullscreenElement()) return;
      event.preventDefault();
      closeRoom();
    });
    // Leaving for another page (the mix's link, back, forward) leaves the room.
    tv.els.mix?.addEventListener('click', () => closeRoom('none'));
    window.addEventListener('popstate', () => closeRoom('none'));
  }


  function bindTvControls() {
    const { els } = tv;
    els.toggle?.addEventListener('click', togglePlayback);
    els.prev?.addEventListener('click', () => playIndex(tv.index - 1));
    els.next?.addEventListener('click', playNextSong);
    els.tuck?.addEventListener('click', tuck);
    els.puck?.addEventListener('click', () => untuck({ resume: true }));
    els.power?.addEventListener('click', powerOff);
    els.external?.addEventListener('click', () => tv.yt?.pauseVideo?.());
    bindBar();
    bindRoom();
  }

  /* Keyboard: space plays and pauses, shift+arrows change tracks, arrows seek. */

  function isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    const tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  function isControlTarget(target) {
    return target instanceof Element && Boolean(target.closest('button, a, summary, [role="slider"]'));
  }

  function bindKeyboard() {
    document.addEventListener('keydown', (event) => {
      if (isTypingTarget(event.target) || !tv.queue) return;
      if (event.code === 'Space') {
        // A control in focus, the turning record included, has its own use for it.
        if (event.defaultPrevented || isControlTarget(event.target)) return;
        event.preventDefault();
        togglePlayback();
      } else if (!tv.ready) {
        return;
      } else if (event.key === 'ArrowRight' && event.shiftKey) {
        event.preventDefault();
        playNextSong();
      } else if (event.key === 'ArrowLeft' && event.shiftKey) {
        event.preventDefault();
        playIndex(tv.index - 1);
      } else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && !isControlTarget(event.target)) {
        event.preventDefault();
        const sample = contentSample();
        if (sample) seekFraction(tv.index, (sample.time + (event.key === 'ArrowRight' ? 10 : -10)) / sample.duration);
      }
    });
  }


  /* ------------------------------------------------------------------ *
   * The record
   * ------------------------------------------------------------------ */

  let vinylScriptPromise = null;
  let activeVinyl = null;
  let vinylResizeTimer = 0;

  const VINYL_FONT_FACES = [
    ['Permanent Marker', 'permanent-marker-400.woff2'],
    ['Rock Salt', 'rock-salt-400.woff2'],
    ['Sedgwick Ave', 'sedgwick-ave-400.woff2'],
    ['Gochi Hand', 'gochi-hand-400.woff2'],
    ['Architects Daughter', 'architects-daughter-400.woff2'],
    ['Indie Flower', 'indie-flower-400.woff2'],
    ['Shadows Into Light Two', 'shadows-into-light-two-400.woff2'],
    ['Reenie Beanie', 'reenie-beanie-400.woff2'],
    ['Patrick Hand', 'patrick-hand-400.woff2'],
    ['Kalam', 'kalam-400.woff2'],
    ['Just Another Hand', 'just-another-hand-400.woff2'],
  ];

  function vinylFontCss(families) {
    const selected = Array.isArray(families) && families.length
      ? VINYL_FONT_FACES.filter(([family]) => families.includes(family))
      : VINYL_FONT_FACES;
    return selected
      .map(([family, file]) => `@font-face{font-family:"${family}";src:url("${assetBase}vinyl-fonts/${file}${assetVersion ? `?v=${encodeURIComponent(assetVersion)}` : ''}") format("woff2");font-weight:400;font-style:normal;font-display:block;}`)
      .join('\n');
  }

  function loadVinylScript() {
    if (window.MMMVinyl) return Promise.resolve(window.MMMVinyl);
    if (vinylScriptPromise) return vinylScriptPromise;
    vinylScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = assetHref('vinyl.js');
      script.async = true;
      script.onload = () => resolve(window.MMMVinyl);
      script.onerror = () => reject(new Error('Failed to load vinyl.js'));
      document.head.append(script);
    });
    vinylScriptPromise.catch(() => {
      vinylScriptPromise = null;
    });
    return vinylScriptPromise;
  }

  function syncVinylPlayback() {
    if (!activeVinyl?.handle?.setPlaying) return;
    const live = Boolean(tv.queue && tv.queue.slug === activeVinyl.slug && !tv.ended);
    activeVinyl.handle.setPlaying(live && tv.playing);
    // The needle: which groove band is playing, and how far into it. There
    // is a band for every song, the ones that aren't on YouTube included.
    if (typeof activeVinyl.handle.setProgress === 'function') {
      const duration = Number(tv.yt?.getDuration?.() || 0);
      const current = Number(tv.yt?.getCurrentTime?.() || 0);
      const index = live ? rowForSong(tv.index) : -1;
      const fraction = index >= 0 && duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0;
      activeVinyl.handle.setProgress(index, fraction);
    }
  }

  // Picking the groove of a song that isn't on YouTube: "Not on YouTube" for
  // a moment, just above where it was clicked, or over the middle of the
  // record from the keyboard. Screen readers hear the song's name with it.
  const VINYL_NOTE_MS = 2200;
  let vinylNoteTimer = 0;

  function showVinylNote(art, point, title) {
    const note = art?.parentElement?.querySelector('[data-vinyl-note]');
    if (!note) return;
    const box = art.getBoundingClientRect();
    let x = point?.x;
    let y = point?.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      const frame = stageFrame(art);
      x = ((frame.x + 1) / 2) * box.width;
      y = ((1 - frame.y) / 2) * box.height;
    }
    note.style.setProperty('--note-x', `${Math.round(Math.min(Math.max(x, 80), box.width - 80))}px`);
    note.style.setProperty('--note-y', `${Math.round(Math.max(y, 48))}px`);
    const name = document.createElement('span');
    name.className = 'sr-only';
    name.textContent = title ? `${title}. ` : '';
    note.replaceChildren(name, 'Not on YouTube');
    note.classList.remove('is-shown');
    void note.offsetWidth;
    note.classList.add('is-shown');
    window.clearTimeout(vinylNoteTimer);
    vinylNoteTimer = window.setTimeout(() => {
      note.classList.remove('is-shown');
      // Empty once it has faded, so a screen reader doesn't find it later.
      vinylNoteTimer = window.setTimeout(() => {
        vinylNoteTimer = 0;
        note.replaceChildren();
      }, 400);
    }, VINYL_NOTE_MS);
  }

  // Tracklist rows and record bands mirror each other's hover.
  function markGrooveHover(index) {
    for (const item of document.querySelectorAll('[data-tracklist] [data-track-index]')) {
      item.classList.toggle('is-groove-hover', Number(item.dataset.trackIndex) === index);
    }
  }

  function bindTracklistToVinyl(scope) {
    const list = scope.querySelector('[data-tracklist]');
    if (!list || list.dataset.vinylBound) return;
    list.dataset.vinylBound = 'true';
    const highlight = (index) => activeVinyl?.handle?.setHighlight?.(index);
    list.addEventListener('pointerover', (event) => {
      const item = event.target instanceof Element ? event.target.closest('[data-track-index]') : null;
      if (item) highlight(Number(item.dataset.trackIndex));
    });
    list.addEventListener('pointerleave', () => highlight(-1));
    list.addEventListener('focusin', (event) => {
      const item = event.target instanceof Element ? event.target.closest('[data-track-index]') : null;
      if (item) highlight(Number(item.dataset.trackIndex));
    });
    list.addEventListener('focusout', () => highlight(-1));
  }

  function teardownVinyl() {
    window.clearTimeout(vinylResizeTimer);
    vinylResizeTimer = 0;
    if (activeVinyl?.resizeHandler) {
      window.removeEventListener('resize', activeVinyl.resizeHandler);
      window.removeEventListener('orientationchange', activeVinyl.resizeHandler);
    }
    try {
      activeVinyl?.handle?.destroy?.();
    } catch {}
    activeVinyl = null;
  }

  // On a mix page the record and its sleeve fill a box on the stage: beside
  // the words on wide or short-and-wide screens, above them on narrow ones.
  // The box is measured, not guessed, so the record never runs under the
  // words, the header or the player card. It is worked out in page
  // coordinates against the first screenful, and handed to the renderer in
  // the canvas's own NDC: centre x/y and half-extents w/h.
  function stageFrame(art = document.querySelector('.mix-hero--stage .mix-hero__art')) {
    const fallback = window.matchMedia('(min-width: 961px)').matches ? { x: 0.4, y: -0.1 } : { x: 0, y: 0.04 };
    const rect = art?.getBoundingClientRect();
    if (!rect || rect.width < 40 || rect.height < 40) return fallback;
    const scrollY = window.scrollY || 0;
    const box = { left: rect.left, right: rect.right, top: rect.top + scrollY, bottom: rect.bottom + scrollY, width: rect.width, height: rect.height };
    const body = art.closest('.mix-hero--stage')?.querySelector('.mix-hero__body');
    const beside = window.matchMedia('(min-width: 961px), (orientation: landscape) and (max-height: 520px)').matches;
    const headerHeight = document.querySelector('.site-header')?.offsetHeight || 0;
    const pad = Math.round(Math.min(36, Math.max(12, box.width * 0.022)));
    let left = box.left + pad;
    let right = box.right - pad;
    let top = Math.max(box.top, headerHeight) + pad;
    let bottom = Math.min(box.bottom, Math.max(box.top + 160, window.innerHeight)) - pad;
    if (body && beside) {
      left = Math.max(left, body.getBoundingClientRect().right + Math.max(24, pad));
    } else if (body) {
      // The words start a little over the record's lower edge, under the wash.
      const first = body.firstElementChild?.getBoundingClientRect();
      if (first) bottom = Math.min(bottom, first.top + scrollY + Math.min(90, box.height * 0.12));
    }
    // An open player card is fixed to the bottom right of the window: give it
    // up whichever strip of the box costs less.
    const tv = document.querySelector('[data-tv]');
    const card = tv && !tv.hidden && !tv.classList.contains('is-tucked') ? tv.querySelector('.tv__card') : null;
    const c = card?.getBoundingClientRect();
    if (c && c.width && c.left < right && c.right > left && c.top < bottom && c.bottom > top) {
      const gap = 16;
      const keepAbove = (bottom - top) > 0 ? (Math.min(bottom, c.top - gap) - top) * (right - left) : 0;
      const keepLeft = (Math.min(right, c.left - gap) - left) * (bottom - top);
      if (keepAbove >= keepLeft) bottom = Math.min(bottom, c.top - gap);
      else right = Math.min(right, c.left - gap);
    }
    if (right - left < 80 || bottom - top < 80) return fallback;
    return {
      x: (((left + right) / 2 - box.left) / box.width) * 2 - 1,
      y: 1 - (((top + bottom) / 2 - box.top) / box.height) * 2,
      w: (right - left) / box.width,
      h: (bottom - top) / box.height,
    };
  }

  // Where the flat cover sits, as fractions of the art box, so the WebGL
  // sleeve can take over on exactly that rectangle.
  function coverStartRect(art) {
    const cover = art?.querySelector('.mix-hero__cover');
    const a = art?.getBoundingClientRect();
    const c = cover?.getBoundingClientRect();
    if (!a || !c || !a.width || !a.height || !c.width) return null;
    return { x: (c.left - a.left) / a.width, y: (c.top - a.top) / a.height, w: c.width / a.width, h: c.height / a.height };
  }

  // A CSS pressing keeps the original cover in place if the GPU is unavailable.
  function flatVinyl(mount, payload) {
    if (!mount.isConnected) return;
    const cover = mount.parentElement.querySelector('.mix-hero__cover');
    mount.closest('.mix-hero__art')?.classList.remove('is-vinyl-mounted', 'is-vinyl-pending');
    const image = cover?.querySelector('img');
    if (!image || cover.classList.contains('lp-fallback')) return;
    teardownVinyl();
    const disc = document.createElement('span');
    disc.className = 'lp-disc';
    disc.setAttribute('aria-hidden', 'true');
    const label = new Image();
    label.src = image.currentSrc || image.src;
    label.alt = '';
    label.className = 's-art';
    disc.append(label);
    cover.classList.add('lp-fallback');
    cover.prepend(disc);
    activeVinyl = {
      slug: payload?.slug,
      handle: {
        setPlaying: (on) => cover.classList.toggle('is-turning', on),
        destroy() {
          disc.remove();
          cover.classList.remove('lp-fallback', 'is-turning');
        },
      },
    };
    syncVinylPlayback();
  }

  async function initVinyl(scope, mixPayload) {
    const vinylPayload = readJsonScript(scope, '[data-vinyl-payload]');
    const mount = scope.querySelector('[data-vinyl-mount]');
    if (!vinylPayload || !mount) return;
    if (new URLSearchParams(location.search).get('vinyl') === 'lite') return flatVinyl(mount, mixPayload);
    try {
      const MMMVinyl = await loadVinylScript();
      // The first WebGL call of a page blocks until the browser's GPU side
      // is up. Straight after load that was a 230 to 270ms task on a cold
      // start; once the page has painted and gone idle it costs a few ms.
      // The flat cover holds the stage meanwhile.
      await new Promise((resolve) => {
        if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 600 });
        else window.setTimeout(resolve, 200);
      });
      if (!document.documentElement.contains(mount)) return;
      if (!MMMVinyl?.isSupported?.()) return flatVinyl(mount, mixPayload);

      teardownVinyl();
      const vinylKey = vinylPayload.key || vinylPayload.title || 'mount';
      const fontFamilies = typeof MMMVinyl.facesFor === 'function'
        ? MMMVinyl.facesFor(vinylKey)
        : [];
      const art = mount.closest('.mix-hero__art');
      const onStage = Boolean(mount.closest('.mix-hero--stage'));
      // Where a groove was picked, for the note; null from the keyboard.
      let pickPoint = null;
      if (art) {
        art.addEventListener('pointerdown', (event) => {
          const box = art.getBoundingClientRect();
          pickPoint = { x: event.clientX - box.left, y: event.clientY - box.top };
        }, { capture: true });
        art.addEventListener('keydown', () => {
          pickPoint = null;
        }, { capture: true });
      }
      const resizeHandler = () => {
        window.clearTimeout(vinylResizeTimer);
        vinylResizeTimer = window.setTimeout(() => {
          if (onStage) activeVinyl?.handle?.setFrame?.(stageFrame(art));
          activeVinyl?.handle?.resize?.();
        }, 120);
      };
      const number = String(vinylPayload.number || '').padStart(3, '0');
      let paintTimeout;
      function expectPaint(renderer) {
        if (activeVinyl?.handle !== renderer) return;
        art?.classList.remove('is-vinyl-mounted');
        art?.classList.add('is-vinyl-pending');
        window.clearTimeout(paintTimeout);
        paintTimeout = window.setTimeout(() => {
          if (activeVinyl?.handle === renderer) flatVinyl(mount, mixPayload);
        }, 2500);
      }
      const handle = MMMVinyl.mount(mount, {
        ...vinylPayload,
        imageAlt: `${vinylPayload.title}, Mix No.${number}. The record in front of its sleeve.`,
        describedBy: vinylPayload.describedBy || vinylPayload.hintId,
        // The page has already fetched and decoded the cover for the flat
        // <img>; the renderer paints its sleeve from that instead of fetching
        // it a second time.
        coverImage: art?.querySelector('.mix-hero__cover img') || null,
        intro: true,
        ...(onStage ? { layout: 'stack', frame: stageFrame(), startRect: coverStartRect(art) } : {}),
        reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        // The faces are declared once, in site.css; the renderer only loads
        // the ones this mix uses. Injecting a second set here, with ?v, made
        // every face download twice.
        fontFamilies,
        onTrackHover: (index) => markGrooveHover(index),
        // A groove is a tracklist row. One whose song isn't on YouTube plays
        // nothing: a small note says so instead.
        onTrackPick: (row) => {
          if (!mixPayload || !Number.isInteger(row) || row < 0) return;
          const index = songForRow(mixPayload, row);
          if (index < 0) {
            showVinylNote(art, pickPoint, vinylPayload.tracks?.[row]?.title);
            return;
          }
          playFromPage(mixPayload, index);
        },
        onReady: (readyHandle) => {
          if (activeVinyl?.handle !== readyHandle || readyHandle.error) return;
          if (Array.isArray(vinylPayload.durations) && vinylPayload.durations.length) {
            readyHandle.setTracks?.(vinylPayload.durations);
            if (mixPayload) {
              const queued = new Set(queueRows(mixPayload));
              readyHandle.setUnplayable?.(vinylPayload.durations.map((_, row) => row).filter((row) => !queued.has(row)));
            }
          }
          syncVinylPlayback();
        },
        onFirstPaint: (renderer) => {
          if (activeVinyl?.handle !== renderer || renderer.error) return;
          window.clearTimeout(paintTimeout);
          art?.classList.replace('is-vinyl-pending', 'is-vinyl-mounted');
        },
        onError: (_, renderer) => {
          if (activeVinyl?.handle === renderer) flatVinyl(mount, mixPayload);
        },
        onContextLost: expectPaint,
        onContextRestored: expectPaint,
      });
      activeVinyl = {
        handle,
        slug: String(mixPayload?.slug || ''),
        resizeHandler,
      };
      expectPaint(handle);
      const dispose = handle.destroy;
      handle.destroy = () => {
        window.clearTimeout(paintTimeout);
        dispose();
      };
      window.addEventListener('resize', resizeHandler);
      window.addEventListener('orientationchange', resizeHandler);
      if (onStage) {
        // Reframe when the player card opens, closes or tucks away, so the
        // spinning record and its label stay clear of the card.
        const tvRoot = document.querySelector('[data-tv]');
        let reframeQueued = 0;
        const reframe = () => {
          if (reframeQueued) return;
          reframeQueued = window.requestAnimationFrame(() => {
            reframeQueued = 0;
            if (activeVinyl?.handle === handle) handle.setFrame?.(stageFrame(art));
          });
        };
        const watcher = new MutationObserver(reframe);
        if (tvRoot) watcher.observe(tvRoot, { attributes: true, attributeFilter: ['hidden', 'class'] });
        watcher.observe(document.body, { attributes: true, attributeFilter: ['class'] });
        const destroyHandle = handle.destroy;
        handle.destroy = () => {
          watcher.disconnect();
          if (reframeQueued) window.cancelAnimationFrame(reframeQueued);
          destroyHandle();
        };
      }
      bindTracklistToVinyl(scope);
      syncVinylPlayback();
    } catch {
      flatVinyl(mount, mixPayload);
    }
  }

  /* ------------------------------------------------------------------ *
   * Discovery (search + filter)
   * ------------------------------------------------------------------ */

  /* ------------------------------------------------------------------ *
   * Discovery (search + filter)
   * ------------------------------------------------------------------ */

  // A chip's value ("texture:covers", "state:has-highlights", "tag:indie") is
  // stored as-is in each card's data-discovery-filters, so test that first.
  // Anything unrecognised matches nothing rather than everything.
  function matchesFilter(item, filterValue) {
    if (!filterValue || filterValue === 'all') return true;
    if (readPipeSet(item.dataset.discoveryFilters).has(filterValue.trim().toLowerCase())) return true;
    const [kind, ...rest] = filterValue.split(':');
    const value = normalizeDiscoveryText(rest.join(':')).replace(/\s+/g, '-');
    if (kind === 'tag') return readPipeSet(item.dataset.discoveryTags).has(value);
    if (kind === 'state') return readPipeSet(item.dataset.discoveryStates).has(value);
    return false;
  }

  // "One mix matches.", "Three mixes match.", "12 mixes match."
  const DISCOVERY_NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four'];

  function discoveryCountLine(count, singular, plural) {
    const number = count < DISCOVERY_NUMBER_WORDS.length ? DISCOVERY_NUMBER_WORDS[count] : String(count);
    return `${number} ${count === 1 ? singular : plural} ${count === 1 ? 'matches' : 'match'}.`;
  }

  function songSearchText(song) {
    return song ? [song[0], song[1], song[3]].filter(Boolean).join(' ') : '';
  }

  function matchesQuery(item, query, rows, tracks) {
    if (!query) return true;
    const selected = rows ? rows.map(i => songSearchText(tracks[i])).join(' ')
      : [item.dataset.trackSearch || '', ...(tracks || []).map(songSearchText)].join(' ');
    const haystack = normalizeDiscoveryText(item.dataset.discoverySearch + ' ' + selected);
    return query.split(' ').filter(Boolean).every((term) => haystack.includes(term));
  }

  // "No.034", "no 34", "mix 34", "034" and "34" all name the same mix. Null
  // for anything else, a year or a title with a number in it included.
  function mixNumberIn(query) {
    const match = /^(?:(?:mix )?(?:no ?|number )|mix )?0*(\d{1,3})$/.exec(query);
    return match ? Number(match[1]) : null;
  }

  // A number can name a mix and a song on a different mix. Apply the
  // filter to both searches, then count all the songs before clipping the list.
  function discoveryResults(items, query, filterValue) {
    const number = mixNumberIn(query);
    const byNumber = number !== null && items.some(item => Number(item.dataset.discoveryNumber) === number);
    const searchSongs = byNumber ? /^\d+$/.test(query) : query.length >= 2;
    const terms = query ? query.split(' ') : [];
    const visible = new Set();
    const songs = [];
    for (const item of items) {
      if (!matchesFilter(item, filterValue)) continue;
      const tracks = query && item.dataset.songs ? JSON.parse(item.dataset.songs) : null;
      const rows = tracks && item.dataset.songRows && filterValue !== 'all'
        ? JSON.parse(item.dataset.songRows)[filterValue] : null;
      if (byNumber ? Number(item.dataset.discoveryNumber) === number : matchesQuery(item, query, rows, tracks)) visible.add(item);
      if (!searchSongs || !tracks || (!byNumber && !visible.has(item))) continue;
      for (const [row, song] of tracks.entries()) {
        if (!song || (rows && !rows.includes(row))) continue;
        const text = normalizeDiscoveryText(songSearchText(song));
        if (byNumber ? text.split(' ').includes(query) : terms.every(term => text.includes(term))) {
          songs.push({ card: item, song, row });
        }
      }
    }
    return { visible, songs, byNumber, terms, searchSongs, empty: !visible.size && !songs.length };
  }

  // Fold only for comparison. Keep the original spelling and punctuation,
  // and never interpolate a query or a track title into HTML.
  function markMatches(node, terms, wholeWord = false) {
    const text = node.textContent;
    const parts = [];
    let start = 0;
    if (terms.length) {
      for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+|&/gu)) {
        const word = normalizeDiscoveryText(match[0]);
        if (!terms.some(term => wholeWord ? word === term : word.includes(term))) continue;
        const mark = document.createElement('mark');
        mark.textContent = match[0];
        parts.push(text.slice(start, match.index), mark);
        start = match.index + match[0].length;
      }
    }
    if (parts.length || node.querySelector('mark')) node.replaceChildren(...parts, text.slice(start));
  }

  function showSongResults(matches, { songs, terms, byNumber }, expanded) {
    const links = matches.querySelector('[data-song-links]');
    const toggle = matches.querySelector('[data-song-toggle]');
    const limit = 6;
    matches.hidden = !songs.length;
    toggle.hidden = songs.length <= limit;
    function render(all) {
      toggle.setAttribute('aria-expanded', String(all));
      toggle.textContent = all ? 'Show fewer songs' : `Show all ${songs.length} songs`;
      links.replaceChildren();
      for (const { card, song, row } of all ? songs : songs.slice(0, limit)) {
        const link = document.createElement('a');
        link.href = archiveTrackHref(card, song, row);
        const title = document.createElement('span');
        title.textContent = song.slice(0, 2).filter(Boolean).join(' — ');
        markMatches(title, terms, byNumber);
        const note = document.createElement('span');
        note.textContent = archiveTrackNote(song, row);
        markMatches(note, terms, byNumber);
        title.append(note);
        const issue = document.createElement('small');
        issue.textContent = card.querySelector('.mix-no')?.textContent || card.querySelector('.mix-card__title').textContent;
        link.append(title, issue);
        links.append(link);
      }
    }
    render(expanded && !toggle.hidden);
    toggle.onclick = () => {
      const expand = toggle.getAttribute('aria-expanded') !== 'true';
      render(expand);
      if (expand) links.children[limit].focus();
      else toggle.scrollIntoView({ block: 'nearest' });
    };
  }

  function updateDiscovery(root, expanded = false) {
    const items = Array.from(root.parentElement.querySelectorAll('[data-discovery-item]'));
    const input = root.querySelector('[data-discovery-input]');
    const summary = root.querySelector('[data-discovery-summary]');
    const emptyState = root.parentElement.querySelector('[data-discovery-empty]');
    const buttons = Array.from(root.querySelectorAll('[data-discovery-filter]'));
    const activeButton = buttons.find((button) => button.getAttribute('aria-pressed') === 'true');
    const filterValue = activeButton?.dataset.discoveryFilter || 'all';
    const query = normalizeDiscoveryText(input?.value || '');
    const matches = root.parentElement.querySelector('[data-song-finds]');
    const results = discoveryResults(items, query, filterValue);
    const { visible, songs, terms, byNumber, empty } = results;
    const visibleCount = visible.size;

    for (const item of items) {
      item.hidden = !visible.has(item);
      if (item.parentElement?.hasAttribute('data-archive-row')) item.parentElement.hidden = item.hidden;
      if (!matches || item.hidden) continue;
      const sub = item.querySelector('.mix-card__sub');
      const credit = item.dataset.coverCredit;
      if (sub && credit) {
        sub.dataset.excerpt ??= sub.textContent;
        const visibleText = normalizeDiscoveryText(item.querySelector('.mix-card__title').textContent + ' ' + sub.dataset.excerpt);
        const creditText = normalizeDiscoveryText(credit);
        const showCredit = !byNumber && query.length >= 2 && terms.every(term => creditText.includes(term))
          && terms.some(term => !visibleText.includes(term));
        const excerpt = showCredit ? credit : sub.dataset.excerpt;
        if (sub.textContent !== excerpt) sub.textContent = excerpt;
      }
      for (const field of item.querySelectorAll('.mix-card__date, .mix-card__title, .mix-card__sub')) {
        markMatches(field, byNumber ? [] : terms);
      }
      const issue = item.querySelector('.mix-no');
      if (issue) markMatches(issue, byNumber ? [item.dataset.discoveryNumber] : []);
    }

    if (matches) showSongResults(matches, results, expanded);
    if (summary) {
      const singular = root.dataset.itemLabelSingular || 'item';
      const plural = root.dataset.itemLabelPlural || 'items';
      let line = query || filterValue !== 'all'
        ? discoveryCountLine(visibleCount, singular, plural)
        : `Showing all ${visibleCount} ${visibleCount === 1 ? singular : plural}.`;
      if (matches && results.searchSongs) {
        line = `${songs.length} ${songs.length === 1 ? 'song' : 'songs'} · ${visibleCount} ${visibleCount === 1 ? singular : plural}`;
      }
      if (matches && empty && filterValue !== 'all') {
        line = `No matches in ${activeButton.firstChild.textContent.trim()}.`;
      }
      // Setting the same text again would make a screen reader repeat it.
      if (summary.textContent.trim() !== line) summary.textContent = line;
    }
    const clear = root.querySelector('[data-discovery-clear]');
    if (clear) clear.hidden = !input?.value && visibleCount !== 0;

    if (emptyState) emptyState.hidden = !empty;
    if (matches && emptyState && empty) {
      emptyState.querySelector('p').hidden = filterValue !== 'all';
      emptyState.querySelector('[data-search-all]').hidden = filterValue === 'all';
    }
  }

  /* Artist index: an A–Z drawer under the search, built from the cards'
     data-songs. Nothing is read until it is first opened, and only one
     letter's artists and one artist's songs are ever in the DOM. */

  const ARTIST_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#';

  // Keep original track positions. A listing can have a destination without
  // being in the player queue, including a verified external alternative.
  function archiveTrackHref(card, song, row) {
    return card.href + (song[2] ? '#track-' : '#t=') + (row + 1);
  }

  function archiveTrackNote(song, row) {
    if (song[3]) return ' · YouTube · ' + song[3];
    return song[2] ? ' · Track ' + (row + 1) + ' · ' + song[2] : '';
  }

  function readArtistIndex(cards) {
    const artists = new Map();
    for (const card of cards) {
      let songs;
      try {
        songs = JSON.parse(card.dataset.songs);
      } catch {
        continue;
      }
      if (!Array.isArray(songs)) continue;
      const mix = card.querySelector('.mix-no')?.textContent || card.querySelector('.mix-card__title')?.textContent || '';
      songs.forEach((song, row) => {
        // A null row is a song with no details; it still holds its number.
        const name = Array.isArray(song) ? String(song[0] || '').trim() : '';
        if (!name) return;
        const key = normalizeDiscoveryText(name) || name.toLowerCase();
        if (!artists.has(key)) {
          const sort = key.replace(/^the /, '');
          const initial = sort.charAt(0).toUpperCase();
          // Use one navigational name while leaving original song credits intact.
          const displayName = key === 'aluna george' ? 'AlunaGeorge' : key === 'florence and the machine' ? 'Florence + the Machine' : name;
          artists.set(key, { name: displayName, sort, letter: /[A-Z]/.test(initial) ? initial : '#', songs: [] });
        }
        const title = String(song[1] || '').trim() || 'Untitled';
        artists.get(key).songs.push({ title: title + archiveTrackNote(song, row), href: archiveTrackHref(card, song, row), mix });
      });
    }
    const byLetter = new Map();
    for (const artist of [...artists.values()].sort((a, b) => a.sort.localeCompare(b.sort))) {
      if (!byLetter.has(artist.letter)) byLetter.set(artist.letter, []);
      byLetter.get(artist.letter).push(artist);
    }
    return byLetter;
  }

  function initArtistIndex(root) {
    const scope = root.parentElement;
    const cards = Array.from(scope.querySelectorAll('[data-discovery-item][data-songs]'));
    if (!cards.length || scope.querySelector('.artist-index')) return;

    const make = (tag, className, text) => {
      const element = document.createElement(tag);
      if (className) element.className = className;
      if (text) element.textContent = text;
      return element;
    };
    const drawer = make('details', 'artist-index');
    const summary = make('summary', 'artist-index__summary');
    summary.textContent = 'Artists A–Z';
    const body = make('div', 'artist-index__body');
    const letters = make('div', 'artist-index__letters');
    letters.setAttribute('role', 'group');
    letters.setAttribute('aria-label', 'Artists by first letter');
    const names = make('div', 'artist-index__names');
    names.setAttribute('role', 'group');
    const songs = make('div', 'artist-index__songs song-finds');
    songs.setAttribute('aria-live', 'polite');
    body.append(letters, names, songs);
    drawer.append(summary, body);
    const explore = scope.querySelector('.archive-explore');
    if (explore) explore.prepend(drawer);
    else root.after(drawer);

    let index = null;
    const press = (group, chosen) => {
      for (const button of group.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', button === chosen ? 'true' : 'false');
      }
    };

    function showArtist(artist, button) {
      press(names, button);
      const heading = make('p', 'artist-index__artist', artist.name);
      heading.append(make('small', '', `${artist.songs.length} ${artist.songs.length === 1 ? 'song' : 'songs'}`));
      songs.replaceChildren(heading, ...artist.songs.map((song) => {
        const link = make('a', '', song.title);
        link.href = song.href;
        link.append(make('small', '', song.mix));
        return link;
      }));
    }

    function showLetter(letter, button) {
      press(letters, button);
      // One tab stop for the row; the arrow keys move along it.
      for (const candidate of letters.querySelectorAll('button')) candidate.tabIndex = candidate === button ? 0 : -1;
      names.setAttribute('aria-label', letter === '#' ? 'Artists starting with a number or symbol' : `Artists starting with ${letter}`);
      songs.replaceChildren();
      names.replaceChildren(...index.get(letter).map((artist) => {
        const choice = make('button', 'artist-index__name', artist.name);
        choice.type = 'button';
        choice.setAttribute('aria-pressed', 'false');
        choice.addEventListener('click', () => showArtist(artist, choice));
        return choice;
      }));
    }

    function populate(saved) {
      if (!drawer.open || index) return;
      index = readArtistIndex(cards);
      for (const letter of ARTIST_LETTERS) {
        const button = make('button', 'artist-index__letter', letter);
        button.type = 'button';
        button.tabIndex = -1;
        button.setAttribute('aria-pressed', 'false');
        if (letter === '#') button.setAttribute('aria-label', 'Numbers and symbols');
        if (index.has(letter)) button.addEventListener('click', () => showLetter(letter, button));
        else button.disabled = true;
        letters.append(button);
      }
      const first = Array.from(letters.children).find(b => !b.disabled && b.textContent === saved?.letter)
        || letters.querySelector('button:not(:disabled)');
      if (first) showLetter(first.textContent, first);
      if (saved?.artist) Array.from(names.children).find(b => b.textContent === saved.artist)?.click();
    }

    drawer.addEventListener('toggle', () => populate());
    // Restore before the router restores scroll, while the drawer can still affect page height.
    if (window.history.state?.artistIndex) {
      drawer.open = true;
      populate(window.history.state.artistIndex);
    }

    letters.addEventListener('keydown', (event) => {
      const live = Array.from(letters.querySelectorAll('button:not(:disabled)'));
      const at = live.indexOf(document.activeElement);
      const to = {
        ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: live.length - 1,
      }[event.key];
      if (at < 0 || to === undefined) return;
      event.preventDefault();
      const next = live[(to + live.length) % live.length];
      next.focus();
      next.click();
    });
  }

  // Only the public search and the selected chip belong in a shared link.
  // Keep tag: namespaced so a tag named "covers" can't select the Covers chip.
  const archiveFilters = new Map([
    ['all', ''],
    ['state:has-highlights', 'starred'],
    ['state:has-listening', 'playable'],
    ['texture:covers', 'covers'],
    ['texture:remixes', 'remixes'],
  ]);

  function archiveLink(href, query, filter) {
    const url = new URL(href);
    const key = archiveFilters.get(filter) ?? filter;
    if (query.trim()) url.searchParams.set('q', query.trim());
    else url.searchParams.delete('q');
    if (key) url.searchParams.set('filter', key);
    else url.searchParams.delete('filter');
    return url.href;
  }

  function archiveSelection(href, filters) {
    const params = new URL(href).searchParams;
    const key = params.get('filter');
    return {
      query: params.get('q') || '',
      filter: filters.find(value => (archiveFilters.get(value) ?? value) === key) || 'all',
    };
  }

  function selectFilter(buttons, filter) {
    for (const candidate of buttons) {
      const active = candidate.dataset.discoveryFilter === filter;
      candidate.classList.toggle('is-active', active);
      candidate.setAttribute('aria-pressed', String(active));
    }
  }

  function restoreArchive(root) {
    const buttons = Array.from(root.querySelectorAll('[data-discovery-filter]'));
    const { query, filter } = archiveSelection(window.location.href, buttons.map(b => b.dataset.discoveryFilter));
    root.querySelector('[data-discovery-input]').value = query;
    selectFilter(buttons, filter);
    updateDiscovery(root, history.state?.archiveSearch?.allSongs);
  }

  function initDiscovery(root) {
    initArtistIndex(root);
    const input = root.querySelector('[data-discovery-input]');
    const buttons = Array.from(root.querySelectorAll('[data-discovery-filter]'));
    const archive = root.classList.contains('discovery-panel--archive');

    // Coalesce rapid typing to stay within the browser's history write limit.
    // Results update immediately. Commit the last word before a click or Enter.
    let pending = 0;
    let lastWrite = 0;
    function writeAddress(filter) {
      window.clearTimeout(pending);
      pending = 0;
      const selected = buttons.find(b => b.getAttribute('aria-pressed') === 'true')?.dataset.discoveryFilter;
      const href = archiveLink(window.location.href, input.value, filter || selected);
      if (href === window.location.href) return;
      navigationId++;
      if (filter) rememberScroll();
      const state = { ...history.state, archiveSearch: null };
      if (filter) history.pushState(state, '', href);
      else history.replaceState(state, '', href);
      currentPageUrl = window.location.href;
      lastWrite = Date.now();
    }

    input?.addEventListener('input', () => {
      updateDiscovery(root);
      if (!archive) return;
      const wait = lastWrite + 160 - Date.now();
      if (wait <= 0 || !input.value) return writeAddress();
      window.clearTimeout(pending);
      const from = window.location.href;
      pending = window.setTimeout(() => {
        if (root.isConnected && window.location.href === from) writeAddress();
      }, wait);
    });
    input?.addEventListener('change', () => {
      if (pending) writeAddress();
    });

    function refresh(filter) {
      if (archive) writeAddress(filter);
      if (filter) selectFilter(buttons, filter);
      updateDiscovery(root);
    }
    for (const button of buttons) {
      button.addEventListener('click', () => refresh(button.dataset.discoveryFilter));
    }

    root.parentElement.querySelector('[data-search-all]')?.addEventListener('click', () => {
      refresh('all');
      input?.focus();
    });
    root.querySelector('[data-discovery-clear]')?.addEventListener('click', () => {
      if (input) input.value = '';
      refresh(archive ? undefined : 'all');
      input?.focus();
    });

    if (archive) restoreArchive(root);
    else updateDiscovery(root);
  }

  /* ------------------------------------------------------------------ *
   * Page wiring (runs on initial load and after every pjax swap)
   * ------------------------------------------------------------------ */

  function readMixPayload(scope) {
    return readJsonScript(scope, '[data-mix-payload]');
  }

  function parseTrackHash() {
    const match = /(?:^|[#&])t=(\d+)/.exec(window.location.hash || '');
    if (!match) return null;
    const oneBased = Number(match[1]);
    return Number.isInteger(oneBased) && oneBased >= 1 ? oneBased - 1 : null;
  }

  /* Hand marks and notes, in pencil (handMark() and handNote() in build.js).
     A mark's SVG is its box and its shape. rough.js (assets/rough.js, loaded
     just before this file) redraws it as two sketchy graphite passes along
     the same paths, at the box's measured size, seeded per mark so it looks
     the same on every visit, and draws it again when the window resizes. A
     star is drawn as a doodled one. Notes get a small seeded tilt per word
     and are written on in a line wipe at a steady pen speed.
     Marks are only drawn once they come near the screen, so the work stays
     off the first paint, and are written on in order as they come into
     view: a note's own arrow follows its words, or leads them when it comes
     first. With reduced motion everything is simply there. Without rough.js
     the clean SVG paths draw on instead (sizeHandMarks keeps their pen even). */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PENCIL = { bowing: 1.2, msChar: 30, jitter: 1.3, lineGap: 140 };
  // Per kind: how many points of the mark's path the pencil follows (rough.js
  // bends its own line between them), how rough it goes, and how far a pass
  // may stray in pixels. rough.js strays up to 2px by default, which turns a
  // 30px arrow into string, so small marks stray less. An arrowhead is
  // three points, drawn a little steadier.
  const PENCIL_KINDS = {
    underline: { points: 8, roughness: 1, offset: 1.4 },
    circle: { points: 16, roughness: 0.9, offset: 1 },
    bracket: { points: 12, roughness: 0.8, offset: 0.6 },
    arrow: { points: 5, roughness: 0.9, offset: 0.8 },
    hook: { points: 6, roughness: 0.9, offset: 0.7 },
    star: { points: 0, roughness: 0.9, offset: 0.7 },
    reach: { points: 12, roughness: 1, offset: 1.2 },
    drop: { points: 12, roughness: 1, offset: 1.2 },
    scribble: { points: 24, roughness: 0.8, offset: 0.8 },
  };
  const PENCIL_HEAD = { points: 3, roughness: 0.6, offset: 0.5 };
  const PENCIL_EASE = 'cubic-bezier(0.65, 0.05, 0.36, 1)';
  const HAND_MARK_FIRST_SCREEN_MS = 600;
  const HAND_MARK_LATE_DELAY_MS = 150;
  let handMarkObserver = null;
  let pencilNearObserver = null;
  let handMarkResizeTimer = 0;
  let handMarkResizeBound = false;
  let handMarksShownAt = 0;
  let pencilProbe = null;
  // How many marks were drawn and how long it took, for checking the cost.
  const pencilStats = { marks: 0, ms: 0 };

  // A star as people doodle it (in the star mark's 44 x 42 box): one line,
  // five points, crossing itself, started bottom left and not quite closed.
  const DOODLE_STAR = (() => {
    const P = [0, 1, 2, 3, 4].map((k) => {
      const a = ((-90 + k * 72) * Math.PI) / 180;
      return [22 + 19.5 * Math.cos(a), 22.5 + 19.5 * Math.sin(a)];
    });
    return [
      [P[3][0] - 0.6, P[3][1] + 0.8],
      [P[0][0] + 0.8, P[0][1] - 0.4],
      [P[2][0] + 0.4, P[2][1] + 0.6],
      [P[4][0] - 0.8, P[4][1] + 0.6],
      [P[1][0] + 0.9, P[1][1] - 0.3],
      [P[3][0] + 2.4, P[3][1] - 2.2],
    ];
  })();

  function pencilHash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function pencilRandom(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pencilStill() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function pencilCanDraw() {
    return typeof window.rough?.svg === 'function';
  }

  // A time from a custom property ("650ms", "1.2s"), or the fallback.
  function msVar(element, name, fallback) {
    const value = window.getComputedStyle(element).getPropertyValue(name).trim();
    const number = parseFloat(value);
    if (!Number.isFinite(number)) return fallback;
    return value.endsWith('ms') ? number : value.endsWith('s') ? number * 1000 : number;
  }

  function sizeHandMarks(scope) {
    for (const svg of scope.querySelectorAll('[data-hand-mark]:not(.is-pencil)')) {
      const box = svg.viewBox?.baseVal;
      const rect = svg.getBoundingClientRect();
      if (!box?.width || !box.height || !rect.width || !rect.height) continue;
      // The narrower axis sets the pen; the other reads as pressure.
      const scale = Math.min(rect.width / box.width, rect.height / box.height);
      const pen = parseFloat(window.getComputedStyle(svg).getPropertyValue('--pen')) || 2;
      svg.style.strokeWidth = (pen / scale).toFixed(3);
    }
  }

  // The mark's own paths, sampled once in its viewBox units.
  function pencilSource(svg) {
    if (svg._pencil) return svg._pencil;
    if (!pencilProbe) {
      pencilProbe = document.createElementNS(SVG_NS, 'svg');
      pencilProbe.setAttribute('aria-hidden', 'true');
      pencilProbe.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
      document.body.append(pencilProbe);
    }
    const box = svg.viewBox.baseVal;
    const kind = (/hand-mark--(\w+)/.exec(svg.getAttribute('class') || '') || [])[1] || '';
    const strokes = [...svg.querySelectorAll(':scope > path')].map((path) => {
      const probe = document.createElementNS(SVG_NS, 'path');
      probe.setAttribute('d', path.getAttribute('d'));
      pencilProbe.append(probe);
      const length = probe.getTotalLength();
      const points = [];
      for (let i = 0; i <= 32; i += 1) {
        const point = probe.getPointAtLength((length * i) / 32);
        points.push([point.x, point.y]);
      }
      probe.remove();
      return points;
    });
    const index = [...document.querySelectorAll('[data-hand-mark]')].indexOf(svg);
    svg._pencil = {
      kind,
      vw: box.width,
      vh: box.height,
      stretch: svg.getAttribute('preserveAspectRatio') === 'none',
      strokes,
      seed: pencilHash(`${window.location.pathname}|${kind}|${index}`),
    };
    return svg._pencil;
  }

  function pencilThin(points, count) {
    if (points.length <= count) return points;
    return Array.from({ length: count }, (_, i) => points[Math.round((i * (points.length - 1)) / (count - 1))]);
  }

  function pencilParts(svg) {
    return [...svg.querySelectorAll(':scope > .pencil path')];
  }

  function hidePencil(svg) {
    for (const path of pencilParts(svg)) {
      const length = path.getTotalLength() + 4;
      path._length = length;
      path.style.strokeDasharray = `${length} ${length}`;
      path.style.strokeDashoffset = `${length}`;
    }
  }

  // Draws (or draws again) a mark in pencil at its box's size. Stretchy marks
  // fill the box; the others keep their shape, centred. Returns false while
  // the box has no size yet (a note that's still hidden).
  function drawPencilMark(svg) {
    const started = performance.now();
    const style = window.getComputedStyle(svg);
    const w = parseFloat(style.width);
    const h = parseFloat(style.height);
    if (!(w > 0 && h > 0)) return false;
    const src = pencilSource(svg);
    const pen = parseFloat(style.getPropertyValue('--pen')) || 2;
    let sx;
    let sy;
    let ox = 0;
    let oy = 0;
    if (src.stretch) {
      sx = w / src.vw;
      sy = h / src.vh;
    } else {
      const s = Math.min(w / src.vw, h / src.vh);
      sx = s;
      sy = s;
      ox = (w - src.vw * s) / 2;
      oy = (h - src.vh * s) / 2;
    }
    const map = ([x, y]) => [ox + x * sx, oy + y * sy];
    const rc = window.rough.svg(svg);
    const kind = PENCIL_KINDS[src.kind] || PENCIL_KINDS.scribble;
    const options = (spec) => ({
      stroke: 'currentColor',
      strokeWidth: Number((pen * (src.kind === 'underline' ? 1.05 : 0.85)).toFixed(2)),
      roughness: spec.roughness,
      maxRandomnessOffset: spec.offset,
      bowing: PENCIL.bowing,
      seed: (src.seed % 10000) + 1,
      disableMultiStroke: false,
    });
    const nodes = src.kind === 'star'
      ? [rc.linearPath(DOODLE_STAR.map(map), options(kind))]
      : src.strokes.map((stroke, i) => {
          const spec = i === 0 ? kind : PENCIL_HEAD;
          const points = pencilThin(stroke, spec.points).map(map);
          return i === 0 ? rc.curve(points, options(spec)) : rc.linearPath(points, options(spec));
        });
    svg.querySelector(':scope > .pencil')?.remove();
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'pencil');
    nodes.forEach((node, i) => {
      for (const path of node.querySelectorAll('path')) {
        path.setAttribute('fill', 'none');
        if (i > 0) path.dataset.head = '';
      }
      group.append(node);
    });
    svg.setAttribute('viewBox', `0 0 ${w.toFixed(2)} ${h.toFixed(2)}`);
    svg.append(group);
    svg.classList.add('is-pencil');
    svg._pencilSize = `${w}x${h}`;
    if (!svg._pencilShown) hidePencil(svg);
    pencilStats.marks += 1;
    pencilStats.ms += performance.now() - started;
    return true;
  }

  // Writes a mark on: its main stroke (both passes) over `duration`, then any
  // head. Without rough.js the clean paths draw on through their CSS.
  function playPencilMark(svg, delay, duration) {
    const drawn = svg.classList.contains('is-pencil') || (pencilCanDraw() && drawPencilMark(svg));
    if (!drawn) {
      sizeHandMarks(svg.parentElement || document);
      svg.style.setProperty('--draw-delay', `${delay}ms`);
      svg.style.setProperty('--draw-duration', `${duration}ms`);
      svg.classList.remove('is-drawn');
      void svg.getBoundingClientRect();
      svg.classList.add('is-drawn');
      return;
    }
    svg._pencilShown = true;
    const parts = pencilParts(svg);
    if (pencilStill()) {
      for (const path of parts) {
        path.style.strokeDasharray = '';
        path.style.strokeDashoffset = '';
      }
      return;
    }
    hidePencil(svg);
    const run = (path, start, length, easing) => {
      for (const old of path.getAnimations()) old.cancel();
      const animation = path.animate([{ strokeDashoffset: path._length }, { strokeDashoffset: 0 }], {
        duration: length,
        delay: start,
        easing,
        fill: 'both',
      });
      animation.onfinish = () => {
        path.style.strokeDasharray = '';
        path.style.strokeDashoffset = '';
        animation.cancel();
      };
    };
    const main = parts.filter((path) => !('head' in path.dataset));
    const heads = parts.filter((path) => 'head' in path.dataset);
    const each = main.length ? duration / main.length : duration;
    main.forEach((path, i) => run(path, delay + i * each * 0.92, each, PENCIL_EASE));
    heads.forEach((path, i) => run(path, delay + duration - 40 + i * 120, 240, 'ease-out'));
  }

  // Each word sits a little off, the way handwriting does: a tilt, a lift and
  // a size, seeded by the note's words so it's the same on every visit.
  function wordJitter(text) {
    const random = pencilRandom(pencilHash(`${text}pencil`));
    return text.split(' ').map((word) => ({
      word,
      r: `${((random() - 0.5) * 2.4 * PENCIL.jitter).toFixed(2)}deg`,
      y: `${((random() - 0.5) * 0.1 * PENCIL.jitter).toFixed(3)}em`,
      s: (1 + (random() - 0.5) * 0.07 * PENCIL.jitter).toFixed(3),
    }));
  }

  function prepNote(note) {
    if (note.dataset.pencil !== undefined) return;
    const text = note.textContent.replace(/\s+/g, ' ').trim();
    note.dataset.pencil = '';
    if (!text) return;
    const words = wordJitter(text);
    note.textContent = '';
    words.forEach(({ word, r, y, s }, i) => {
      const span = document.createElement('span');
      span.className = 'hw';
      span.textContent = word;
      span.style.setProperty('--r', r);
      span.style.setProperty('--y', y);
      span.style.setProperty('--s', s);
      note.append(span);
      if (i < words.length - 1) note.append(' ');
    });
  }

  // Writes a note on, a word at a time, at a steady pen speed, with a small
  // pause at each new line. Returns how long that takes.
  function writeNote(note, delay) {
    prepNote(note);
    note.classList.remove('is-unwritten');
    const words = [...note.querySelectorAll(':scope > .hw')];
    if (pencilStill() || !words.length) return 0;
    let at = 0;
    let lastTop = null;
    for (const word of words) {
      const top = word.offsetTop;
      if (lastTop !== null && top > lastTop + 4) at += PENCIL.lineGap;
      lastTop = top;
      const duration = Math.max(60, word.textContent.length * PENCIL.msChar);
      for (const old of word.getAnimations()) old.cancel();
      word.classList.add('is-writing');
      const animation = word.animate(
        [
          { maskPosition: '100% 0', webkitMaskPosition: '100% 0' },
          { maskPosition: '0% 0', webkitMaskPosition: '0% 0' },
        ],
        { duration, delay: delay + at, easing: 'linear', fill: 'both' }
      );
      animation.onfinish = () => {
        word.classList.remove('is-writing');
        animation.cancel();
      };
      at += duration + PENCIL.msChar * 0.9;
    }
    return at;
  }

  // The marks that belong to a note: an arrow beside it, in the same wrapper.
  function noteMarks(note) {
    return [...(note.parentElement?.children || [])].filter((child) => child !== note && child.matches('[data-hand-mark]'));
  }

  // A note and its arrow play in the order they sit: an arrow that comes
  // first leads the words, one that comes after follows them.
  function playNoteGroup(note, delay) {
    const marks = noteMarks(note);
    const before = marks.filter((mark) => mark.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING);
    const after = marks.filter((mark) => !before.includes(mark));
    let start = delay;
    for (const mark of before) {
      const duration = msVar(mark, '--draw-duration', 420);
      playPencilMark(mark, start, duration);
      start += duration * 0.75;
    }
    const length = writeNote(note, start);
    for (const mark of after) playPencilMark(mark, start + length + 60, msVar(mark, '--draw-duration', 480));
  }

  // After a resize (or once the fonts arrive) a box can change size; draw
  // those marks again, as they stand.
  function redrawPencil(root) {
    if (!pencilCanDraw()) {
      sizeHandMarks(root);
      return;
    }
    for (const svg of root.querySelectorAll('.hand-mark.is-pencil')) {
      const style = window.getComputedStyle(svg);
      if (`${parseFloat(style.width)}x${parseFloat(style.height)}` === svg._pencilSize) continue;
      if (svg.getAnimations({ subtree: true }).some((animation) => animation.playState === 'running')) continue;
      drawPencilMark(svg);
    }
  }

  function whenIdle(work) {
    if ('requestIdleCallback' in window) window.requestIdleCallback(work, { timeout: 1500 });
    else window.setTimeout(work, 200);
  }

  function initHandMarks(scope) {
    const marks = [...scope.querySelectorAll('[data-hand-mark]')];
    const notes = [...scope.querySelectorAll('.hand-note')];
    if (!marks.length && !notes.length) return;
    const canDraw = pencilCanDraw();
    document.documentElement.classList.toggle('has-pencil', canDraw);
    if (!canDraw) sizeHandMarks(scope);
    if (!handMarkResizeBound) {
      handMarkResizeBound = true;
      window.addEventListener('resize', () => {
        window.clearTimeout(handMarkResizeTimer);
        handMarkResizeTimer = window.setTimeout(() => redrawPencil(document), 180);
      });
      document.fonts?.ready?.then(() => redrawPencil(document));
    }

    // Captions on the home wall only show under the pointer: they take their
    // tilt when the page is idle and are never written on. "It's on now."
    // is written each time site.js moves it (placeNowNote).
    const captions = notes.filter((note) => note.classList.contains('home-wall__caption'));
    const written = notes.filter((note) => !captions.includes(note) && !note.closest('[data-track-now]'));
    if (captions.length) whenIdle(() => captions.forEach(prepNote));
    written.forEach(prepNote);
    const owned = new Set(notes.flatMap(noteMarks));
    const standalone = marks.filter((mark) => !owned.has(mark));

    const still = pencilStill();
    const watching = 'IntersectionObserver' in window && window.innerHeight > 0;
    if (!watching) {
      for (const mark of marks) {
        mark._pencilShown = true;
        if (!(canDraw && drawPencilMark(mark))) mark.classList.add('is-drawn');
      }
      return;
    }

    // Near the screen: draw (hidden until it's written on, unless still).
    if (canDraw) {
      pencilNearObserver?.disconnect();
      pencilNearObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            if (still) entry.target._pencilShown = true;
            if (drawPencilMark(entry.target)) pencilNearObserver.unobserve(entry.target);
          }
        },
        { rootMargin: '320px 0px' }
      );
      for (const mark of marks) pencilNearObserver.observe(mark);
    }
    if (still) {
      if (!canDraw) for (const mark of marks) mark.classList.add('is-drawn');
      return;
    }

    // In view: write on. A delay times a mark or note against the first
    // screen; one that only comes into view later starts almost at once.
    for (const note of written) note.classList.add('is-unwritten');
    handMarksShownAt = performance.now();
    handMarkObserver?.disconnect();
    handMarkObserver = new IntersectionObserver(
      (entries) => {
        const late = performance.now() - handMarksShownAt > HAND_MARK_FIRST_SCREEN_MS;
        const timed = (delay) => (late ? Math.min(delay, HAND_MARK_LATE_DELAY_MS) : delay);
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const target = entry.target;
          handMarkObserver.unobserve(target);
          if (target.classList.contains('hand-note')) {
            playNoteGroup(target, timed(msVar(target, '--note-delay', 0)));
          } else {
            playPencilMark(target, timed(msVar(target, '--draw-delay', 0)), msVar(target, '--draw-duration', 850));
          }
        }
      },
      { threshold: 0.5 }
    );
    for (const target of [...standalone, ...written]) handMarkObserver.observe(target);
  }

  function animateCount(element, target) {
    const duration = 1400;
    const start = performance.now();
    const step = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = String(Math.round(target * eased));
      if (progress < 1) window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
  }

  function initCountUps(scope) {
    const values = scope.querySelectorAll('[data-count]');
    if (!values.length) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!('IntersectionObserver' in window) || !window.innerHeight) return;

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = Number(entry.target.dataset.count);
        if (Number.isFinite(target)) {
          entry.target.textContent = '0';
          animateCount(entry.target, target);
        }
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.4 });

    for (const value of values) observer.observe(value);
  }

  // Home: the wall of covers only drifts while some of it is on screen.
  let homeWallObserver = null;

  function initHomeWall(scope) {
    homeWallObserver?.disconnect();
    homeWallObserver = null;
    const wall = scope.querySelector('[data-home-wall]');
    if (!wall || !('IntersectionObserver' in window)) return;
    homeWallObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) wall.classList.toggle('is-still', !entry.isIntersecting);
    });
    homeWallObserver.observe(wall);
  }

  // About: the floating covers, the scroll cue and the drifting rows only
  // move while they're on screen and the tab is in view (.is-still pauses
  // them, the same way as the home wall).
  let stillAwayObserver = null;
  let stillAwayBound = false;

  function syncStillAway() {
    const away = document.visibilityState === 'hidden';
    for (const element of document.querySelectorAll('[data-still-away]')) {
      element.classList.toggle('is-still', away || element.dataset.offscreen === 'true');
    }
  }

  function initStillAway(scope) {
    stillAwayObserver?.disconnect();
    stillAwayObserver = null;
    const elements = scope.querySelectorAll('[data-still-away]');
    if (!elements.length || !('IntersectionObserver' in window)) return;
    stillAwayObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) entry.target.dataset.offscreen = entry.isIntersecting ? 'false' : 'true';
      syncStillAway();
    });
    for (const element of elements) stillAwayObserver.observe(element);
    if (!stillAwayBound) {
      stillAwayBound = true;
      document.addEventListener('visibilitychange', syncStillAway);
    }
  }

  /* ------------------------------------------------------------------ *
   * Small handmade bits: the on-air lamp, the wall, the record sleeve
   * ------------------------------------------------------------------ */

  function localIsoDay(date) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  let wallNotesResizeBound = false;

  // The build knows which Mondays had mixes; only the reader knows what today is.
  function initMondaysWall(scope) {
    const wall = scope.querySelector('[data-mondays-wall]');
    if (!wall) return;
    const today = localIsoDay(new Date());
    let next = null;
    for (const cell of wall.querySelectorAll('[data-monday]')) {
      const day = cell.dataset.monday;
      cell.classList.toggle('is-future', day > today);
      cell.classList.remove('is-next');
      if (!next && day >= today) next = cell;
    }
    if (next && !next.classList.contains('wall__cell--mix')) {
      next.classList.add('is-next');
      next.setAttribute('aria-label', 'Next Monday');
    } else {
      next = null;
    }
    // The build wrote "The next one goes here." on its own next Monday; move it
    // if the reader's is a different one, and drop it if there isn't one.
    const note = wall.querySelector('[data-wall-note="next"]');
    if (note) {
      if (next && note.parentElement !== next) {
        note.parentElement.classList.remove('has-note');
        next.append(note);
        next.classList.add('has-note');
      }
      note.hidden = !next;
    }
    const timeline = wall.closest('.archive-timeline');
    if (timeline) {
      timeline.open = window.history.state?.archiveTimeline === true;
      timeline.addEventListener('toggle', () => {
        if (timeline.open) fitWallNotes(wall);
      });
    }
    fitWallNotes(wall);
    // The notes' width depends on the pencil font, so fit again once it's in.
    document.fonts?.ready?.then(() => {
      if (wall.isConnected) fitWallNotes(wall);
    });
    if (!wallNotesResizeBound) {
      wallNotesResizeBound = true;
      window.addEventListener('resize', () => {
        const current = document.querySelector('[data-mondays-wall]');
        if (current) fitWallNotes(current);
      });
    }
  }

  // Each margin note leans toward the open side of the wall, so one near the
  // right edge reads leftward. The wall wraps on phones, so this is measured.
  function fitWallNotes(wall) {
    const box = wall.querySelector('.wall__grid')?.getBoundingClientRect();
    if (!box?.width) return;
    const notes = [...wall.querySelectorAll('[data-wall-note]')].filter((note) => !note.hidden);
    for (const note of notes) {
      const words = note.querySelector('.hand-note');
      note.removeAttribute('data-crowded');
      words?.style.removeProperty('--shift');
      const cell = note.parentElement.getBoundingClientRect();
      const preferred = cell.left + cell.width / 2 > box.left + box.width / 2 ? 'west' : 'east';
      // The note's width decides in the end: if it spills past the wall on
      // the open side, the other side wins when it spills less.
      const spill = (side) => {
        note.dataset.side = side;
        const rect = note.getBoundingClientRect();
        return Math.max(0, box.left - rect.left) + Math.max(0, rect.right - box.right);
      };
      const first = spill(preferred);
      if (first > 0 && spill(preferred === 'west' ? 'east' : 'west') >= first) note.dataset.side = preferred;
      // A note that hangs under its square (on a phone) keeps its arrow on
      // the square and slides its words inside the wall.
      if (words && window.getComputedStyle(note).flexDirection.startsWith('column')) {
        const rect = words.getBoundingClientRect();
        const shift = Math.max(0, box.left - rect.left) - Math.max(0, rect.right - box.right);
        if (shift) words.style.setProperty('--shift', `${Math.round(shift)}px`);
      }
    }
    // Two notes that would land on each other (the comeback and next Monday
    // side by side on a phone): the later one steps aside.
    const taken = [];
    for (const note of notes) {
      const rect = note.querySelector('.hand-note')?.getBoundingClientRect();
      if (!rect) continue;
      const clash = taken.some((other) => rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top);
      if (clash) note.setAttribute('data-crowded', '');
      else taken.push(rect);
    }
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('copy failed');
  }

  function initTakeHome(scope) {
    const section = scope.querySelector('[data-take-home]');
    if (!section) return;
    const status = section.querySelector('[data-copy-status]');
    section.querySelector('[data-print-inlay]')?.addEventListener('click', () => window.print());
    section.querySelector('[data-copy-tracklist]')?.addEventListener('click', async () => {
      const text = readJsonScript(section, '[data-tracklist-text]');
      if (typeof text !== 'string') return;
      try {
        await copyText(text);
        if (status) status.textContent = 'Copied. Paste it into your music app, or send it to a friend.';
      } catch {
        if (status) status.textContent = "Couldn't copy that. The full list is on the record sleeve.";
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * Page wiring (runs on initial load and after every pjax swap)
   * ------------------------------------------------------------------ */

  // A play request from the page: same mix just changes track or toggles,
  // a different mix retunes the set.
  function playFromPage(payload, index = null) {
    const sameMix = Boolean(tv.queue && payload && tv.queue.slug === payload.slug);
    if (sameMix && index === null) {
      togglePlayback();
    } else if (sameMix) {
      playIndex(index);
    } else {
      tuneIn(payload, index ?? 0);
    }
  }

  function initPage(main) {
    const scope = main || document;

    if (window.location.hash === '#follow') {
      const menu = scope.querySelector('details.mmm-follow');
      if (menu) menu.open = true;
    }
    initHandMarks(scope);
    initCountUps(scope);
    initHomeWall(scope);
    const pick = scope.querySelector('[data-pick-mix]');
    if (pick) {
      const choices = [...new Set(Array.from(scope.querySelectorAll('[data-home-wall] a[href], .home-more__item'), a => a.href))];
      pick.hidden = choices.length < 2;
      pick.addEventListener('click', () => navigateTo(choices[Math.floor(Math.random() * choices.length)]));
    }
    // A cached edge error on a derivative should never leave a blank sleeve.
    for (const img of scope.querySelectorAll('img[data-cover-backup]')) {
      const recover = () => {
        const backup = img.currentSrc.endsWith(img.dataset.coverBackup.split('/').pop()) ? img.src : img.dataset.coverBackup;
        img.removeAttribute('srcset');
        img.src = backup;
      };
      if (img.complete && !img.naturalWidth) recover();
      else img.addEventListener('error', recover, { once: true });
    }
    initStillAway(scope);
    initMondaysWall(scope);
    initTakeHome(scope);

    for (const root of scope.querySelectorAll('[data-discovery]')) {
      initDiscovery(root);
    }

    // The mix stage is lit by its own cover (see .mix-hero--stage::before).
    // img.src is already absolute and already loaded: no second request.
    const stage = scope.querySelector('.mix-hero--stage');
    const stageCover = stage?.querySelector('.mix-hero__cover img');
    if (stageCover?.src) stage.style.setProperty('--hero-art', `url(${JSON.stringify(stageCover.src)})`);

    const payload = readMixPayload(scope);
    preparePreview(payload, scope);
    initVinyl(scope, payload);
    window.MMMShelf?.init(scope, payload, { tuneIn, playIndex, tv });

    // #t=N is row N of the tracklist. A song that isn't on YouTube can't be cued.
    const deepLinkRow = parseTrackHash();
    const deepLinkSong = payload && deepLinkRow !== null ? songForRow(payload, deepLinkRow) : -1;
    const cued = deepLinkSong >= 0 ? deepLinkSong : null;

    for (const button of scope.querySelectorAll('[data-play-mix]')) {
      if (payload?.slug) {
        button.dataset.playMixSlug = payload.slug;
        button.dataset.playMixTitle = payload.title || '';
      }
      // Warm the YouTube API up while the pointer is on its way to the button.
      button.addEventListener('pointerenter', () => loadYoutubeIframeApi().catch(() => {}), { once: true });
      button.addEventListener('click', () => {
        if (!payload) return;
        const liveHere = tv.queue && tv.queue.slug === payload.slug;
        playFromPage(payload, liveHere ? null : cued);
        keepClearOfPlayer(button.closest('[data-keep-clear]') || button);
      });
    }

    // A row's play button carries its row; the queue may be shorter than the
    // tracklist when a song isn't on YouTube.
    for (const button of scope.querySelectorAll('[data-track-play]')) {
      button.addEventListener('click', () => {
        const row = Number(button.dataset.trackPlay);
        const index = payload && Number.isInteger(row) ? songForRow(payload, row) : -1;
        if (index < 0) return;
        playFromPage(payload, index);
        keepClearOfPlayer(button);
        try {
          history.replaceState(history.state, '', `#t=${row + 1}`);
        } catch {}
      });
    }

    if (cued !== null) {
      const row = scope.querySelector(`[data-track-index="${deepLinkRow}"]`);
      row?.classList.add('is-cued');
      row?.scrollIntoView({ block: 'center' });
    }

    syncTracklistUi();
  }

  /* ------------------------------------------------------------------ *
   * pjax router: swap <main>, keep the set playing
   * ------------------------------------------------------------------ */

  const prefetchCache = new Map();
  const PREFETCH_LIMIT = 24;

  function isRoutableLink(anchor, event) {
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return false;
    if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return false;
    const href = anchor.getAttribute('href') || '';
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return false;
    let url;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return false;
    }
    if (url.origin !== window.location.origin) return false;
    if (url.pathname === window.location.pathname && url.hash) return false;
    if (/\.(png|jpe?g|gif|webp|svg|pdf|zip|mp3|json|xml)$/i.test(url.pathname)) return false;
    return true;
  }

  async function fetchPage(url) {
    // Every search uses the same static archive. Keep the terms out of pjax requests.
    const page = new URL(url, window.location.href);
    page.hash = '';
    const key = /\/archive\/(?:index\.html)?$/.test(page.pathname)
      ? archiveLink(page.href, '', 'all') : page.href;
    if (prefetchCache.has(key)) return prefetchCache.get(key);
    const promise = fetch(key, { headers: { 'X-Requested-With': 'pjax' } }).then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    });
    prefetchCache.set(key, promise);
    promise.catch(() => prefetchCache.delete(key));
    if (prefetchCache.size > PREFETCH_LIMIT) {
      prefetchCache.delete(prefetchCache.keys().next().value);
    }
    return promise;
  }

  function applyDocumentChrome(newDoc) {
    document.title = newDoc.title;

    const headSelectors = [
      'meta[name="description"]',
      'meta[property="og:title"]',
      'meta[property="og:description"]',
      'meta[property="og:type"]',
      'meta[property="og:url"]',
      'meta[property="og:site_name"]',
      'meta[property="og:image"]',
      'meta[property="og:image:alt"]',
      'meta[name="twitter:card"]',
      'link[rel="canonical"]',
    ];
    for (const selector of headSelectors) {
      const currentNode = document.querySelector(selector);
      const newNode = newDoc.querySelector(selector);
      if (!newNode) {
        currentNode?.remove();
      } else if (currentNode) {
        currentNode.replaceWith(document.importNode(newNode, true));
      } else {
        document.head.append(document.importNode(newNode, true));
      }
    }

    const newStyle = newDoc.documentElement.getAttribute('style') || '';
    document.documentElement.setAttribute('style', newStyle);

    const newTheme = newDoc.querySelector('meta[name="theme-color"]')?.getAttribute('content') || '';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', newTheme);

    // Header and footer links are relative to the page that rendered them, so
    // a page at another depth needs its own (otherwise Home from a mix page
    // could point at /mixes/).
    for (const selector of ['.site-header', '.site-footer']) {
      const current = document.querySelector(selector);
      const next = newDoc.querySelector(selector);
      if (current && next) current.replaceWith(document.importNode(next, true));
    }

    const navCurrent = newDoc.querySelector('[data-pjax-root]')?.dataset.navCurrent || '';
    for (const link of document.querySelectorAll('.site-nav__link')) {
      link.classList.toggle('is-active', link.dataset.navKey === navCurrent);
    }
  }

  function swapMain(newDoc) {
    const currentMain = document.querySelector('[data-pjax-root]');
    const newMain = newDoc.querySelector('[data-pjax-root]');
    if (!currentMain || !newMain) return false;
    const adopted = document.importNode(newMain, true);
    teardownVinyl();
    currentMain.replaceWith(adopted);
    adopted.classList.add('pjax-enter');
    applyDocumentChrome(newDoc);
    initPage(adopted);
    return true;
  }

  function countPjaxPageview(url) {
    if (typeof window.goatcounter?.count !== 'function') return;
    try {
      const destination = new URL(url, window.location.href);
      if (document.querySelector('.discovery-panel--archive')) destination.searchParams.delete('q');
      window.goatcounter.count({
        path: `${destination.pathname}${destination.search}`,
        title: document.title,
      });
    } catch {}
  }

  /* Shared-element morph: the cover you click flies into the mix hero, and the
     hero flies back into its card on the way out. Only one element per side
     carries the name, and only for the duration of the transition. */
  const COVER_TRANSITION_NAME = 'mix-cover';
  let currentPageUrl = window.location?.href || '';
  let navigationId = 0;

  function mixSlugFromUrl(url) {
    try {
      const match = /\/mixes\/([^/]+)\/?$/.exec(new URL(url, window.location.href).pathname);
      return match ? decodeURIComponent(match[1]) : '';
    } catch {
      return '';
    }
  }

  function heroCoverIn(root) {
    const art = root?.querySelector('.mix-hero__art');
    if (!art) return null;
    // A full-width record stage doesn't morph into a small card cover.
    if (art.classList.contains('is-vinyl-mounted')) {
      return art.closest('.mix-hero--stage') ? null : art.querySelector('.mix-hero__vinyl');
    }
    return art.querySelector('.mix-hero__cover') || art;
  }

  function cardCoverIn(root, slug, preferred) {
    if (!root || !slug) return null;
    const pick = (anchor) => anchor?.querySelector('.mix-card__frame, .hero-grid__art img, img') || null;
    if (preferred && mixSlugFromUrl(preferred.href) === slug) {
      const own = preferred.matches('.hero-grid__art') ? preferred : pick(preferred);
      if (own) return own;
    }
    for (const anchor of root.querySelectorAll('a[href]')) {
      if (anchor.closest('.site-header, .tv')) continue;
      if (mixSlugFromUrl(anchor.href) !== slug) continue;
      const target = anchor.matches('.hero-grid__art') ? anchor : pick(anchor);
      if (target) return target;
    }
    return null;
  }

  function inViewport(element) {
    const rect = element?.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return false;
    return rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
  }

  function nameForTransition(element) {
    if (!element) return null;
    element.style.viewTransitionName = COVER_TRANSITION_NAME;
    return element;
  }

  // Each history entry remembers how far down the page was, so Back and
  // Forward land where the reader left off.
  const returnLinks = [
    '[data-song-links] a', '.artist-index a', '.archive-timeline a', 'a[data-discovery-item]',
    '.home-story__covers a', '.home-more__item', '.home-now__actions a',
  ];

  function rememberScroll(source) {
    try {
      const drawer = document.querySelector('.artist-index[open]');
      const artistIndex = drawer ? {
        letter: drawer.querySelector('.artist-index__letter[aria-pressed="true"]')?.textContent,
        artist: drawer.querySelector('.artist-index__name[aria-pressed="true"]')?.textContent,
      } : null;
      const archiveTimeline = Boolean(document.querySelector('.archive-timeline[open]'));
      const archive = document.querySelector('.discovery-panel--archive');
      const group = source && source === document.activeElement && returnLinks.find(selector => source.matches(selector));
      const archiveSearch = archive ? {
        allSongs: document.querySelector('[data-song-toggle]')?.getAttribute('aria-expanded') === 'true',
      } : null;
      const state = { ...history.state, pjax: true, scrollY: window.scrollY, artistIndex, archiveTimeline, archiveSearch };
      state.returnLink = group ? { group, href: source.href, top: pageTop(source) - window.scrollY } : null;
      if (source?.matches('a[href^="#"]') && source === document.activeElement) state.jumpFrom = source.hash;
      history.replaceState(state, '');
    } catch {}
  }

  // Bring the element a URL's hash names into view, honouring its
  // scroll-margin-top. False when there's no such element (#t=3 on a mix page
  // is a song cue, which initPage handles).
  function targetForHash(hash) {
    try {
      const id = decodeURIComponent(String(hash || '').replace(/^#/, ''));
      return id ? document.getElementById(id) : null;
    } catch {
      return null;
    }
  }

  function pageTop(target) {
    let top = 0;
    for (let node = target; node; node = node.offsetParent) top += node.offsetTop;
    return top;
  }

  function scrollToTarget(target, behavior) {
    if (target.matches('details.mmm-follow')) target.open = true;
    const margin = parseFloat(window.getComputedStyle(target).scrollMarginTop) || 0;
    window.scrollTo({ top: Math.max(0, pageTop(target) - margin), behavior });
  }

  function scrollToHash(hash, behavior = 'instant') {
    const target = targetForHash(hash);
    if (!target) return false;
    scrollToTarget(target, behavior);
    return true;
  }

  // A link to an anchor on this same page: move there, and give it its own
  // history entry so Back returns to where the reader was.
  function followSamePageHash(anchor, event) {
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return false;
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return false;
    let url;
    try {
      url = new URL(anchor.href, window.location.href);
    } catch {
      return false;
    }
    if (url.origin !== window.location.origin || !samePage(url.href, window.location.href)) return false;
    const target = targetForHash(url.hash);
    if (!target) return false;
    event.preventDefault();
    navigationId++;
    rememberScroll(anchor);
    history.pushState({ pjax: true }, '', url.href);
    currentPageUrl = window.location.href;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scrollToTarget(target, still ? 'instant' : 'smooth');
    // pushState skips native fragment focus. The next Tab belongs at the destination.
    target.focus({ preventScroll: true });
    return true;
  }

  // Late layout (a font swapping in) can nudge the target after the jump, so
  // line it up again shortly after, unless the reader has scrolled since.
  function holdOnHash(hash) {
    let expected = window.scrollY;
    const realign = () => {
      if (Math.abs(window.scrollY - expected) > 3) return;
      scrollToHash(hash);
      expected = window.scrollY;
    };
    window.setTimeout(realign, 300);
    window.setTimeout(realign, 900);
  }

  function samePage(a, b) {
    try {
      const x = new URL(a, window.location.href);
      const y = new URL(b, window.location.href);
      return x.pathname === y.pathname && x.search === y.search;
    } catch {
      return false;
    }
  }

  async function navigateTo(url, { push = true, source = null, scrollY = null } = {}) {
    // A slower first request must not replace a later choice, even on failure
    // or when a view transition postpones the swap.
    const id = ++navigationId;
    let html;
    try {
      html = await fetchPage(url);
    } catch {
      if (id === navigationId) window.location.assign(url);
      return;
    }
    if (id !== navigationId) return;

    const newDoc = new DOMParser().parseFromString(html, 'text/html');
    const canMorph = Boolean(document.startViewTransition) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fromSlug = mixSlugFromUrl(currentPageUrl);
    const toSlug = mixSlugFromUrl(url);
    const named = [];
    let resolveIncoming = null;

    if (canMorph && toSlug && toSlug !== fromSlug) {
      const outgoing = cardCoverIn(document.querySelector('[data-pjax-root]'), toSlug, source);
      if (inViewport(outgoing)) {
        named.push(nameForTransition(outgoing));
        resolveIncoming = (main) => heroCoverIn(main);
      }
    } else if (canMorph && fromSlug && !toSlug) {
      const outgoing = heroCoverIn(document.querySelector('[data-pjax-root]'));
      if (inViewport(outgoing)) {
        named.push(nameForTransition(outgoing));
        resolveIncoming = (main) => {
          const target = cardCoverIn(main, fromSlug);
          if (!inViewport(target)) return null;
          return target;
        };
      }
    }

    const doSwap = () => {
      if (id !== navigationId) return;
      // Page setup reads the destination's song hash and relative media URLs.
      if (push) {
        rememberScroll(source);
        history.pushState({ pjax: true, scrollY: 0 }, '', url);
      }
      if (!swapMain(newDoc)) {
        window.location.assign(url);
        return;
      }
      currentPageUrl = window.location.href;
      countPjaxPageview(url);
      const hash = new URL(url, window.location.href).hash;
      if (Number.isFinite(scrollY)) {
        // The same song or cover can appear in several places on the page.
        const focus = history.state?.returnLink;
        const link = focus && returnLinks.includes(focus.group)
          ? Array.from(document.querySelectorAll(focus.group)).find(a => a.href === focus.href && a.getClientRects().length)
          : null;
        // Content above the timeline may change height. Return to the cover
        // in place, without smooth-scrolling through the whole archive.
        const top = link && Number.isFinite(focus.top) ? pageTop(link) - focus.top : scrollY;
        window.scrollTo({ top, behavior: 'instant' });
        link?.focus({ preventScroll: true });
      } else if (!hash) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else if (scrollToHash(hash)) {
        // pushState doesn't focus the destination. Move focus once, never on
        // a delayed layout correction after the reader has moved on.
        const row = targetForHash(hash);
        if (row?.matches('.tracklist__item--unavailable[id]')) row.focus({ preventScroll: true });
        holdOnHash(hash);
      } else if (!document.querySelector('[data-pjax-root] .is-cued')) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
      if (resolveIncoming) {
        const incoming = resolveIncoming(document.querySelector('[data-pjax-root]'));
        if (incoming) named.push(nameForTransition(incoming));
      }
    };

    // Only take a page snapshot when there is a cover to carry across.
    if (resolveIncoming) {
      const transition = document.startViewTransition(doSwap);
      // An interrupted transition (a second click, a hidden tab) rejects these;
      // the swap itself still ran, so there is nothing to recover.
      transition.ready?.catch(() => {});
      transition.finished
        ?.catch(() => {})
        .then(() => {
          for (const element of named) element.style.viewTransitionName = '';
        });
    } else {
      doSwap();
    }
  }

  function bindRouter() {
    document.addEventListener('click', (event) => {
      const anchor = event.target instanceof Element ? event.target.closest('a') : null;
      if (followSamePageHash(anchor, event)) return;
      if (!isRoutableLink(anchor, event)) return;
      event.preventDefault();
      navigateTo(anchor.href, { source: anchor });
    });

    document.addEventListener('mouseover', (event) => {
      const anchor = event.target instanceof Element ? event.target.closest('a') : null;
      if (!isRoutableLink(anchor, null)) return;
      fetchPage(anchor.href).catch(() => {});
    });

    let scrollTimer = 0;
    window.addEventListener('popstate', (event) => {
      navigationId++;
      // A save still waiting from the page we're leaving must not land on this entry.
      window.clearTimeout(scrollTimer);
      const saved = Number(event.state?.scrollY);
      const scrollY = Number.isFinite(saved) ? saved : null;
      // Archive filters operate on the grid already here, even offline.
      const archive = document.querySelector('.discovery-panel--archive');
      const same = samePage(window.location.href, currentPageUrl);
      if (same || (archive && new URL(currentPageUrl).pathname === window.location.pathname)) {
        const previousHash = new URL(currentPageUrl).hash;
        if (!same) restoreArchive(archive);
        currentPageUrl = window.location.href;
        if (scrollY !== null) {
          window.scrollTo({ top: scrollY, behavior: 'instant' });
        } else if (!scrollToHash(window.location.hash)) {
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        if (same && previousHash !== window.location.hash) {
          const jump = previousHash === event.state?.jumpFrom
            ? Array.from(document.querySelectorAll('a[href^="#"]')).find(a => a.hash === previousHash)
            : targetForHash(window.location.hash);
          jump?.focus({ preventScroll: true });
        }
        return;
      }
      navigateTo(window.location.href, { push: false, scrollY });
    });

    // The router puts the page back itself, after the new content is in.
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    history.replaceState({ ...(history.state || {}), pjax: true, scrollY: window.scrollY }, '', window.location.href);
    window.addEventListener('scroll', () => {
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(rememberScroll, 150);
    }, { passive: true });
  }

  /* ------------------------------------------------------------------ *
   * Boot
   * ------------------------------------------------------------------ */

  document.addEventListener('DOMContentLoaded', () => {
    if (bindTvElements()) {
      bindTvControls();
      bindKeyboard();
      bindRouter();
    }
    initPage(document.querySelector('[data-pjax-root]'));
  });

  window.addEventListener?.('pagehide', () => {
    teardownVinyl();
  });

  window.MMMDeck = {
    seekFraction,
    getState: () => ({
      slug: tv.queue?.slug ?? null,
      index: tv.queue ? tv.index : -1,
      fraction: currentFraction(),
      playing: tv.playing,
    }),
  };

  window.MMMPlaybackHealth = {
    getEvents: () => playbackHealth.map((event) => ({ ...event })),
  };

  // Internal hooks for automated tests and console debugging only.
  window.__MMM__ = {
    tv,
    tuneIn,
    playIndex,
    togglePlayback,
    tuck,
    untuck,
    powerOff,
    onTvState,
    onTvError,
    onAutoplayBlocked,
    bindKeyboard,
    playbackLabel,
    normalizeQueue,
    songForRow,
    segmentWeights,
    embedVars,
    syncAll,
    teardownVinyl,
    readArtistIndex,
    matchesFilter,
    mixNumberIn,
    archiveLink,
    archiveSelection,
    discoveryResults,
    normalizeDiscoveryText,
    discoveryCountLine,
    pencilStats,
    wordJitter,
    SKIP_UNPLAYABLE_MS,
    STALL_MS,
  };
})();

;
(() => {
  'use strict';

  const OUTER = .4834;
  const INNER = .1821;
  const RANGE_MAX = 1000;
  const clamp = (value, max = 1) => Math.min(max, Math.max(0, value));

  // Also available in the independently loaded WebGL renderer.
  function pressingTint(palette = {}) {
    const source = palette.coverRgb || palette.rgb || palette.accentRgb || palette.accent;
    const hex = typeof source === 'string' && /^#[0-9a-f]{6}$/i.test(source);
    const values = hex ? [1, 3, 5].map(i => parseInt(source.slice(i, i + 2), 16)) : source;
    const rgb = Array.isArray(values) && values.length === 3 && values.every(Number.isFinite)
      ? values : [158, 147, 138];
    const mid = (Math.min(...rgb) + Math.max(...rgb)) / 2;
    return rgb.map(channel => Math.round(Math.max(62, Math.min(213, 138 + (channel - mid) * .8 + (mid - 128) * .27))));
  }

  function readPayload(scope, selector) {
    try {
      return JSON.parse(scope.querySelector(selector)?.textContent || 'null');
    } catch {
      return null;
    }
  }

  function programFor(vinyl, queue) {
    const rows = queue.rows?.length === queue.videoIds.length
      ? queue.rows : queue.videoIds.map((_, index) => index);
    const durations = vinyl.tracks.map((_, row) => Number(vinyl.durations?.[row]));
    const known = durations.filter(duration => Number.isFinite(duration) && duration > 0);
    const average = known.length ? known.reduce((sum, duration) => sum + duration, 0) / known.length : 1;
    let total = 0;
    const tracks = vinyl.tracks.map((track, row) => {
      const index = rows.indexOf(row);
      const seconds = durations[row] > 0 && Number.isFinite(durations[row]) ? durations[row] : 0;
      const weight = seconds || average;
      const start = total;
      total += weight;
      return { ...track, row, index, seconds, start, weight };
    });
    return {
      at(position) {
        const elapsed = position * total;
        const track = tracks.find(item => elapsed < item.start + item.weight) || tracks.at(-1);
        return { ...track, fraction: clamp((elapsed - track.start) / track.weight) };
      },
      position(index, fraction) {
        const track = tracks.find(item => item.index === index);
        return track && index >= 0 ? (track.start + clamp(Number(fraction) || 0) * track.weight) / total : 0;
      },
    };
  }

  function create(tag, className, label) {
    const node = document.createElement(tag);
    node.className = className;
    if (label) node.textContent = label;
    return node;
  }

  // The needle tip traces an arc of constant length around its pivot.
  function tipAt(position) {
    const radius = OUTER - (OUTER - INNER) * position;
    const distance = Math.hypot(.43, .46);
    const angle = Math.atan2(.46, .43) - Math.acos((distance ** 2 + radius ** 2 - .50 ** 2) / (2 * distance * radius));
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  }

  function makeSleeveBack(cover, vinyl) {
    const back = create('div', 'turntable-sleeve-back');
    back.setAttribute('aria-hidden', 'true');
    const list = create('ol', 'turntable-sleeve-back__tracks');
    for (const track of vinyl.tracks) {
      const item = create('li', '', track.title);
      if (track.artist) item.append(create('small', '', track.artist));
      list.append(item);
    }
    back.append(create('strong', '', vinyl.title), list);
    cover.append(back);
  }

  function init() {
    const scope = document.querySelector('[data-pjax-root]') || document;
    const mount = scope.querySelector('.mix-hero--stage [data-vinyl-mount]');
    if (active?.mount === mount) return;
    active?.destroy();
    active = null;
    if (!mount) return;
    const vinyl = readPayload(scope, '[data-vinyl-payload]');
    const queue = readPayload(scope, '[data-mix-payload]');
    const art = mount.closest('.mix-hero__art');
    const cover = art?.querySelector('.mix-hero__cover');
    const body = mount.closest('.mix-hero--stage')?.querySelector('.mix-hero__body');
    if (!vinyl || !art || !cover || !body) return;

    art.style.setProperty('--mmm-vinyl-rgb', pressingTint(vinyl.palette).join(' '));
    const controls = create('div', 'turntable-controls');
    const sleeve = create('button', 'turntable-control', 'Flip sleeve');
    const side = create('button', 'turntable-control turntable-control--side', 'Turn to side B');
    sleeve.type = side.type = 'button';
    sleeve.setAttribute('aria-pressed', 'false');
    controls.append(sleeve, side);
    body.append(controls);
    makeSleeveBack(cover, { ...vinyl, tracks: vinyl.tracks || [] });

    let showingBack = false;
    let showingSide = 'A';
    let renderer = null;
    let updateNeedle = () => {};
    let playhead = 0;
    let interval;
    const listeners = new AbortController();
    const on = (node, type, handler, options = {}) =>
      node.addEventListener(type, handler, { ...options, signal: listeners.signal });

    function syncRenderer() {
      const next = mount.mmmVinyl?.ready ? mount.mmmVinyl : null;
      if (next === renderer) return;
      if (renderer?.onFrame === updateNeedle) renderer.onFrame = null;
      renderer = next;
      if (!renderer) return;
      renderer.onFrame = updateNeedle;
      if (showingBack) renderer.setSleeveBack(true);
      if (showingSide === 'B') renderer.setSide('B');
    }

    on(sleeve, 'click', () => {
      showingBack = !showingBack;
      art.classList.toggle('turntable-back', showingBack);
      sleeve.setAttribute('aria-pressed', String(showingBack));
      sleeve.textContent = showingBack ? 'Flip to cover' : 'Flip sleeve';
      renderer?.setSleeveBack(showingBack);
      updateNeedle();
    });
    function turnTo(next) {
      if (showingSide === next) return;
      showingSide = next;
      art.dataset.turntableSide = showingSide;
      side.textContent = 'Turn to side ' + (showingSide === 'A' ? 'B' : 'A');
      renderer?.setSide(showingSide);
      if (!renderer && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        cover.querySelector('.lp-disc')?.animate([
          { scale: '1 1' }, { scale: '1 .42', offset: .49 }, { scale: '1 1' },
        ], { duration: 600, easing: 'ease-in-out' });
      }
    }
    on(side, 'click', () => turnTo(showingSide === 'A' ? 'B' : 'A'));

    let arm;
    if (queue?.videoIds?.length && vinyl.tracks?.length) {
      const program = programFor(vinyl, queue);
      const cue = create('div', 'turntable-cue');
      const range = create('input', 'turntable-range');
      range.type = 'range';
      range.min = '0';
      range.max = String(RANGE_MAX);
      range.value = '0';
      range.setAttribute('aria-label', 'Seek through the record');
      const readout = create('span', 'turntable-readout');
      readout.setAttribute('aria-hidden', 'true');
      const status = create('span', 'sr-only');
      status.setAttribute('role', 'status');
      cue.append(range, readout, status);
      controls.prepend(cue);

      arm = create('div', 'turntable-arm');
      arm.hidden = true;
      const pivot = create('span', 'turntable-pivot');
      const tube = create('span', 'turntable-tube');
      const head = create('span', 'turntable-head');
      head.title = 'Drag the needle to preview a track';
      arm.setAttribute('aria-hidden', 'true');
      arm.append(tube, pivot, head);
      art.append(arm);
      let preview = null;
      let awaiting = null;
      let pointer = null;
      let frame = null;

      function previewText(track) {
        const seconds = Math.floor(track.seconds * track.fraction);
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        const title = String(track.row + 1).padStart(2, '0') + ' · ' + (track.title || 'Track');
        if (track.index < 0) return title + ' · Unavailable';
        return title + (track.seconds ? ' · ' + time : '');
      }

      function updateReadout(position) {
        const text = previewText(program.at(position));
        if (readout.textContent !== text) {
          readout.textContent = text;
          range.setAttribute('aria-valuetext', text);
        }
      }

      function geometry() {
        if (showingBack) return null;
        if (art.classList.contains('is-vinyl-mounted')) return renderer?.cueGeometry();
        const disc = cover.querySelector('.lp-disc');
        if (!disc) return null;
        const rect = disc.getBoundingClientRect();
        const bounds = art.getBoundingClientRect();
        return {
          project: (x, y) => [
            rect.left - bounds.left + rect.width * (.5 + x),
            rect.top - bounds.top + rect.height * (.5 - y),
          ],
        };
      }

      updateNeedle = () => {
        frame = geometry();
        const position = preview ?? playhead;
        updateReadout(position);
        arm.hidden = !frame;
        if (!frame) return;
        const [x, y] = frame.project(.43, .46);
        const [tx, ty] = frame.project(...tipAt(position));
        const angle = Math.atan2(ty - y, tx - x);
        arm.style.left = x + 'px';
        arm.style.top = y + 'px';
        arm.style.setProperty('--arm-angle', angle + 'rad');
        arm.style.setProperty('--arm-length', Math.hypot(tx - x, ty - y) + 'px');
      };

      function setPreview(position) {
        preview = clamp(position);
        range.value = String(Math.round(preview * RANGE_MAX));
        cue.classList.add('is-previewing');
        updateNeedle();
      }

      function finish(commit) {
        if (preview === null) return;
        if (commit) {
          const target = program.at(preview);
          const deck = window.MMMDeck;
          if (target.index < 0) {
            status.textContent = previewText(target);
          } else if (deck) {
            // The row's existing handler selects the issue synchronously from idle
            // or when another issue is playing. The deck handles the actual seek.
            if (deck.getState()?.slug !== queue.slug) {
              scope.querySelector('[data-track-play="' + target.row + '"]')?.click();
            }
            if (deck.getState()?.slug === queue.slug && deck.seekFraction(target.index, target.fraction)) {
              playhead = preview;
              awaiting = { index: target.index, fraction: target.fraction, until: Date.now() + 2400 };
              status.textContent = 'Cued ' + previewText(target);
            }
          }
        }
        preview = null;
        cue.classList.remove('is-previewing');
        range.value = String(Math.round(playhead * RANGE_MAX));
        updateNeedle();
      }

      on(range, 'input', () => setPreview(Number(range.value) / RANGE_MAX));
      on(range, 'change', () => finish(true));
      on(range, 'pointercancel', () => finish(false));
      on(range, 'keydown', event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          finish(false);
        }
      });
      on(head, 'pointerdown', event => {
        if (event.pointerType === 'touch' || event.button !== 0 || !frame || pointer) return;
        const from = frame.project(...tipAt(0));
        const to = frame.project(...tipAt(1));
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        const length2 = dx * dx + dy * dy;
        if (length2 < 1) return;
        event.preventDefault();
        pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dx, dy, length2, start: preview ?? playhead };
        head.setPointerCapture(event.pointerId);
        arm.classList.add('is-lifted');
        setPreview(pointer.start);
      });
      on(head, 'pointermove', event => {
        if (pointer?.id !== event.pointerId) return;
        const { x, y, dx, dy, length2, start } = pointer;
        const travel = ((event.clientX - x) * dx + (event.clientY - y) * dy) / length2;
        setPreview(start + travel);
      });
      for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        on(head, eventName, event => {
          if (pointer?.id !== event.pointerId) return;
          pointer = null;
          arm.classList.remove('is-lifted');
          finish(event.type === 'pointerup');
        });
      }
      on(art, 'contextmenu', event => {
        if (event.target === head) event.preventDefault();
      });

      let lastSide;
      interval = window.setInterval(() => {
        syncRenderer();
        const state = window.MMMDeck?.getState();
        const local = state?.slug === queue.slug && state.index >= 0;
        if (local && state.playing) {
          const row = queue.rows?.[state.index] ?? state.index;
          const currentSide = row < Math.ceil(vinyl.tracks.length / 2) ? 'A' : 'B';
          if (currentSide !== lastSide) turnTo(currentSide);
          lastSide = currentSide;
        }
        if (awaiting && (!local || Date.now() >= awaiting.until ||
          (state.index === awaiting.index && Math.abs(state.fraction - awaiting.fraction) < .04))) awaiting = null;
        if (preview === null && !awaiting) {
          playhead = local ? program.position(state.index, state.fraction) : 0;
          range.value = String(Math.round(playhead * RANGE_MAX));
        }
        updateNeedle();
      }, 180);
      updateNeedle();
    } else {
      interval = window.setInterval(syncRenderer, 240);
    }
    syncRenderer();
    active = {
      mount,
      destroy() {
        listeners.abort();
        window.clearInterval(interval);
        if (renderer?.onFrame === updateNeedle) renderer.onFrame = null;
        controls.remove();
        arm?.remove();
        cover.querySelector('.turntable-sleeve-back')?.remove();
      },
    };
  }

  let active = null;
  window.MMMTurntable = { pressingTint };
  document.addEventListener('mmm:page', init);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

;
(() => {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const configuredScope = document.querySelector('meta[name="mmm-app-scope"]')?.content;
  if (!configuredScope || !window.isSecureContext || !('serviceWorker' in navigator)) return;
  const scope = new URL(configuredScope);
  if (location.origin !== scope.origin || !location.pathname.startsWith(scope.pathname)) return;

  const serviceWorker = navigator.serviceWorker;
  const displayMode = window.matchMedia('(display-mode: standalone)');
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferredPrompt;
  let installed = false;
  let status;

  function render() {
    const standalone = installed || displayMode.matches || navigator.standalone;
    for (const panel of document.querySelectorAll('[data-mmm-install]')) {
      panel.hidden = Boolean(standalone);
      panel.querySelector('[data-mmm-install-button]').hidden = !deferredPrompt;
      panel.querySelector('[data-mmm-install-help]').hidden = Boolean(deferredPrompt);
      if (ios) {
        panel.querySelector('[data-mmm-install-instructions]').textContent =
          'In Safari, open Share, then choose Add to Home Screen.';
      }
    }
    if (status) status.textContent = navigator.onLine ? '' : 'Offline. Listening needs an internet connection.';
  }

  function saveCurrentPage() {
    if (!navigator.onLine || !serviceWorker.controller) return;
    const images = [...document.images]
      .filter((image) => image.complete && image.naturalWidth && image.currentSrc.startsWith(scope.href))
      .map((image) => image.currentSrc);
    serviceWorker.controller.postMessage({
      type: 'MMM_SAVE_CURRENT_PAGE',
      images: [...new Set(images)].slice(0, 48),
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    render();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferredPrompt = null;
    render();
  });
  displayMode.addEventListener?.('change', render);
  window.addEventListener('online', render);
  window.addEventListener('offline', render);
  document.addEventListener('mmm:page', render);
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return;
    const install = event.target.closest('[data-mmm-install-button]');
    if (install && deferredPrompt) {
      const prompt = deferredPrompt;
      deferredPrompt = null;
      prompt.prompt().catch(() => {}).finally(render);
      return;
    }
    // Avoid opening a YouTube player that cannot load while offline.
    if (!navigator.onLine && event.target.closest(
      '[data-play-mix], [data-track-play], [data-tv-toggle], [data-tv-prev], [data-tv-next], [data-tv-tick], [data-room-song], .s-play, .crate-cut, [data-receiver] .primary'
    )) {
      event.preventDefault();
      event.stopImmediatePropagation();
      render();
    }
  }, true);

  function boot() {
    status = document.createElement('p');
    status.className = 'mmm-offline-status';
    status.setAttribute('role', 'status');
    document.body.append(status);
    render();
    if (!serviceWorker.controller) {
      serviceWorker.addEventListener('controllerchange', () => {
        if (document.readyState === 'complete') saveCurrentPage();
        else window.addEventListener('load', saveCurrentPage, { once: true });
      }, { once: true });
    }
    // The CDN can retain an unversioned worker for hours after a release.
    const worker = new URL('sw.js', scope);
    const build = document.querySelector('meta[name="mmm-build"]')?.content;
    if (build) worker.searchParams.set('v', build);
    serviceWorker.register(worker, {
      scope: scope.pathname,
      updateViaCache: 'none',
    }).catch(() => {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
