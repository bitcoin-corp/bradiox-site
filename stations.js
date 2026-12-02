/* The Stations section and its player (owner, 2 Dec 2026: bRadioX carries the Scam City Radio stations alongside the
   Lounge, as one radio app). The data comes only from stations-feed.js (BRXStationsFeed.load()).

   Listen plays the station in this page at its live point (now - started_at), so it's the same song at the same moment
   as the players hear it in the game. One station at a time (one <audio>); a bar at the foot of the screen stays while
   you scroll, with Stop. When a track ends, the feed is asked again and the station carries on with what's on next.
   A check each second pulls the music back if it drifts more than 3 s from the station's clock.
   No feed: the section stays hidden. */
(() => {
  const Feed = window.BRXStationsFeed;
  const sec = document.getElementById('stations');
  const grid = sec && sec.querySelector('[data-sx-grid]');
  const bar = document.querySelector('[data-sx-bar]');
  if (!Feed || !sec || !grid || !bar) return;

  const DRIFT = 3; // s
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let data = null; // the last good load()
  let offset = 0; // the feed's clock minus ours (ms)
  const nowMs = () => Date.now() + offset;
  let playing = null; // station id
  let track = null; // the station's `now` we are playing
  let waitingNext = false;
  let refreshTimer = 0, waitTimer = 0, failures = 0;
  const cards = new Map(); // id -> { el, parts }
  const audio = new Audio();
  audio.preload = 'none';

  const mmss = (s) => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const eq = () => { const e = el('span', 'sx-eq'); e.setAttribute('aria-hidden', 'true'); for (let k = 0; k < 4; k++) e.appendChild(el('i')); return e; };
  const byId = (id) => (data ? data.stations.find((s) => s.id === id) : null);
  /** Seconds into the track on now. */
  const liveAt = (t) => (nowMs() - t.startedAt) / 1000;
  const ended = (t) => nowMs() >= t.startedAt + t.durationMs - 250;

  // ---------------------------------------------------------------- cards
  function build(s) {
    const c = el('article', 'sx-card');
    c.dataset.id = s.id;
    c.style.setProperty('--ac', s.accent);
    const top = el('div', 'sx-top');
    const art = el('img', 'sx-art');
    art.alt = ''; art.width = 64; art.height = 64; art.loading = 'lazy'; art.decoding = 'async';
    art.addEventListener('error', () => art.classList.add('none'));
    const id = el('div', 'sx-id');
    const name = el('h3', 'sx-name', s.name);
    const tag = el('p', 'sx-tag');
    id.append(name, tag);
    top.append(art, id);

    const now = el('div', 'sx-now');
    const np = el('div', 'sx-np');
    const lbl = el('span', 'sx-lbl', 'Now playing');
    const title = el('b', 'sx-title');
    const artist = el('span', 'sx-artist');
    np.append(lbl, title, artist);
    now.append(eq(), np);

    const prog = el('div', 'sx-prog');
    const fill = el('i');
    prog.appendChild(fill);
    prog.setAttribute('aria-hidden', 'true');
    const times = el('div', 'sx-times');
    const tAt = el('span'), tDur = el('span');
    times.append(tAt, tDur);
    const next = el('p', 'sx-next');

    const act = el('div', 'sx-act');
    const listen = el('button', 'btn btn-gold sx-listen');
    listen.type = 'button';
    listen.addEventListener('click', () => (playing === s.id ? stop() : listenTo(s.id)));
    const open = el('a', 'sx-open');
    open.target = '_blank'; open.rel = 'noopener';
    open.append('Open in Scam City', el('span', 'sx-arr', '↗'));
    act.append(listen, open);

    c.append(top, now, prog, times, next, act);
    grid.appendChild(c);
    return { el: c, parts: { art, name, tag, title, artist, lbl, fill, tAt, tDur, next, listen, open } };
  }

  function paint() {
    if (!data) return;
    const seen = new Set();
    for (const s of data.stations) {
      seen.add(s.id);
      let c = cards.get(s.id);
      if (!c) { c = build(s); cards.set(s.id, c); }
      const p = c.parts;
      c.el.style.setProperty('--ac', s.accent);
      p.name.textContent = s.name;
      p.tag.textContent = s.tagline;
      const artUrl = s.art || (s.now && s.now.art) || '';
      if (artUrl && p.art.getAttribute('src') !== artUrl) { p.art.classList.remove('none'); p.art.src = artUrl; }
      if (!artUrl) p.art.classList.add('none');
      p.open.href = s.pageUrl;
      p.open.setAttribute('aria-label', 'Open ' + s.name + ' in Scam City (new tab)');
      const on = !!s.now && !ended(s.now);
      c.el.classList.toggle('off', !on);
      p.lbl.textContent = on ? 'Now playing' : 'Between tracks';
      p.title.textContent = s.now ? s.now.title || 'Untitled' : 'Off air right now';
      p.artist.textContent = s.now ? s.now.artist : '';
      p.next.textContent = s.next ? 'Next: ' + s.next.title + (s.next.artist ? ' · ' + s.next.artist : '') : '';
      p.next.hidden = !s.next;
      p.listen.disabled = !s.now;
      const isOn = playing === s.id;
      c.el.classList.toggle('playing', isOn);
      p.listen.classList.toggle('btn-gold', !isOn);
      p.listen.classList.toggle('btn-ghost', isOn);
      p.listen.textContent = '';
      p.listen.append(el('span', 'sx-ic', isOn ? '■' : '▶'), isOn ? 'Stop' : 'Listen');
      p.listen.setAttribute('aria-label', (isOn ? 'Stop ' : 'Listen to ') + s.name);
      p.listen.setAttribute('aria-pressed', String(isOn));
    }
    for (const [id, c] of cards) if (!seen.has(id)) { c.el.remove(); cards.delete(id); }
    tick();
  }

  /** Each second: the progress bars and times, the bar, the drift check. */
  function tick() {
    if (!data) return;
    for (const s of data.stations) {
      const c = cards.get(s.id);
      if (!c) continue;
      const p = c.parts;
      if (s.now) {
        const d = s.now.durationMs / 1000, at = Math.min(d, liveAt(s.now));
        p.fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, at / d)).toFixed(4) + ')';
        p.tAt.textContent = mmss(at);
        p.tDur.textContent = mmss(d);
      } else {
        p.fill.style.transform = 'scaleX(0)';
        p.tAt.textContent = p.tDur.textContent = '';
      }
    }
    if (playing && track) {
      const d = track.durationMs / 1000, at = Math.min(d, liveAt(track));
      bar.querySelector('.sx-bar-prog i').style.transform = 'scaleX(' + Math.max(0, Math.min(1, at / d)).toFixed(4) + ')';
      // drift: pull it back to the station's clock
      if (!waitingNext && !audio.paused && !audio.seeking && audio.readyState >= 2) {
        const want = liveAt(track);
        const fileDur = Number.isFinite(audio.duration) ? audio.duration : d;
        if (want < fileDur - 0.5 && Math.abs(audio.currentTime - want) > DRIFT) audio.currentTime = want;
      }
    }
  }

  // ---------------------------------------------------------------- the feed
  async function refresh() {
    clearTimeout(refreshTimer);
    const got = await Feed.load();
    if (got) {
      failures = 0;
      data = got;
      offset = got.offsetMs || 0;
      sec.hidden = false;
      document.querySelectorAll('[data-sx-show]').forEach((e) => (e.hidden = false));
      sec.querySelector('[data-sx-fixture]').hidden = got.source !== 'fixture';
      const st = document.querySelector('[data-sx-status]');
      if (st && got.source === 'feed') { st.className = 'tag live'; st.textContent = 'Live'; }
      paint();
      // next ask: just after the soonest track ends (5 s to 60 s)
      const ends = data.stations.filter((s) => s.now).map((s) => s.now.startedAt + s.now.durationMs - nowMs());
      const soon = ends.length ? Math.min(...ends.filter((x) => x > 0), 60000) : 60000;
      refreshTimer = setTimeout(refresh, Math.max(5000, Math.min(60000, soon + 1200)));
    } else {
      failures++;
      // Never had it: stay hidden. Had it: keep the last cards a while, then hide (no stale "now playing").
      if (data && failures >= 4) { data = null; stop(); sec.hidden = true; document.querySelectorAll('[data-sx-show]').forEach((e) => (e.hidden = true)); }
      if (data || failures < 4) refreshTimer = setTimeout(refresh, 15000);
    }
    return got;
  }

  // ---------------------------------------------------------------- the player
  function setBar(s, t) {
    bar.hidden = false;
    document.body.classList.add('sx-has-bar');
    bar.style.setProperty('--ac', s.accent);
    const img = bar.querySelector('.sx-bar-art');
    const src = (t && t.art) || s.art;
    img.classList.toggle('none', !src);
    if (src && img.getAttribute('src') !== src) img.src = src;
    bar.querySelector('[data-sx-bar-station]').textContent = s.name;
    bar.querySelector('[data-sx-bar-title]').textContent = waitingNext ? 'Up next…' : t ? [t.title, t.artist].filter(Boolean).join(' · ') : '';
    bar.querySelector('.sx-bar-open').href = s.pageUrl;
    if ('mediaSession' in navigator && t && window.MediaMetadata) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: t.title || s.name, artist: t.artist || s.name, album: s.name + ' · bRadioX', artwork: src ? [{ src, sizes: '512x512' }] : [] });
      } catch {}
    }
  }

  /** Play station `id` from its live point (play() runs in the tap itself: iOS wants that the first time). */
  function listenTo(id) {
    const s = byId(id);
    if (!s || !s.now) return;
    clearTimeout(waitTimer);
    playing = id;
    if (ended(s.now)) { waitingNext = true; setBar(s, null); paint(); return awaitNext(id, s.now.startedAt); }
    waitingNext = false;
    track = s.now;
    const at = Math.max(0, liveAt(track));
    // #t= starts it near the live point in the first request; the seek on loadedmetadata makes it exact
    audio.src = track.audio + (track.audio.includes('#') ? '' : '#t=' + at.toFixed(1));
    const p = audio.play();
    if (p && p.catch) p.catch((e) => { if (e && e.name === 'NotAllowedError') stop(); });
    setBar(s, track);
    paint();
  }

  audio.addEventListener('loadedmetadata', () => {
    if (!track) return;
    const want = liveAt(track);
    if (Number.isFinite(audio.duration) && want >= audio.duration - 0.5) return onEnded();
    if (Math.abs(audio.currentTime - want) > 0.4) audio.currentTime = Math.max(0, want);
  });
  audio.addEventListener('ended', () => onEnded());
  audio.addEventListener('playing', () => bar.classList.remove('loading'));
  audio.addEventListener('waiting', () => bar.classList.add('loading'));
  audio.addEventListener('error', () => {
    if (!playing || !audio.getAttribute('src')) return;
    // one more go from a fresh answer; then stop
    const id = playing, was = track;
    refresh().then(() => { const s = byId(id); if (playing === id && s && s.now && (!was || s.now.audio !== was.audio)) listenTo(id); else if (playing === id) { stop(); flash('Couldn’t play ' + (s ? s.name : 'that station') + ' just now.'); } });
  });

  /** The track's over: ask the feed what's on now and carry on. */
  function onEnded() {
    if (!playing || !track) return;
    const id = playing, last = track.startedAt;
    waitingNext = true;
    const s = byId(id);
    if (s) setBar(s, null);
    awaitNext(id, last);
  }

  /** Ask until the station has moved on from the track that began at `lastStart` (up to ~1 min), then play it. */
  function awaitNext(id, lastStart, tries = 0) {
    clearTimeout(waitTimer);
    refresh().then(() => {
      if (playing !== id) return;
      const s = byId(id);
      if (s && s.now && s.now.startedAt !== lastStart && !ended(s.now)) return listenTo(id);
      if (tries >= 12 || !s) { stop(); return flash('That station has gone quiet for now.'); }
      const left = s && s.now ? s.now.startedAt + s.now.durationMs - nowMs() : 0;
      waitTimer = setTimeout(() => awaitNext(id, lastStart, tries + 1), Math.max(1500, Math.min(10000, left + 800)));
    });
  }

  function stop() {
    clearTimeout(waitTimer);
    playing = null; track = null; waitingNext = false;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    bar.hidden = true;
    bar.classList.remove('loading');
    document.body.classList.remove('sx-has-bar');
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null;
    paint();
  }

  let flashTimer = 0;
  function flash(msg) {
    const f = document.querySelector('[data-sx-flash]');
    if (!f) return;
    f.textContent = msg; f.hidden = false;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => (f.hidden = true), 5000);
  }

  bar.querySelector('.sx-stop').addEventListener('click', stop);
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('stop', stop);
      navigator.mediaSession.setActionHandler('pause', stop);
      navigator.mediaSession.setActionHandler('play', () => { if (data && data.stations[0]) listenTo(playing || data.stations[0].id); });
    } catch {}
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && data) refresh(); });
  if (reduced) sec.classList.add('still');

  setInterval(tick, 1000);
  refresh();
})();
