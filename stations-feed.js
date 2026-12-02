/* The Scam City Radio stations feed: fetching and parsing, all in this one file, so a change to the feed's shape is a
   change here only. stations.js (the cards and the player) reads only what load() returns.

   The feed (Scam City's, read-only, public):
     GET https://radio.scammerscartel.com/api/radio/stations
       { v:1, now:<epoch ms>, stations:[{ id, name, tagline, art, accent, page_url, offsite?, now_playing:{ title,
         artist, art, audio_url, started_at, duration_ms }, next:{ title, artist, starts_at } }] }
   bradiox.com asks /api/radio/stations, which vercel.json passes to that address, so the browser needs no CORS from it.

   Each station is a broadcast on Scam City's clock: the track on now (audio_url) began at started_at, so the live point
   is (now - started_at). `now` is the feed's own clock; we keep its offset from ours (half the round trip taken off), so
   a phone with its clock a few seconds out still joins at the same moment as the players in the game.

   When the feed isn't there: on bradiox.com, load() returns null and the Stations section stays hidden (never fake
   data). With ?fixture=1, or on localhost when the feed is missing, it reads fixtures/radio-stations.fixture.json, and
   says so (source: 'fixture') so the page can label it. */
(() => {
  const FEED = '/api/radio/stations';
  const UPSTREAM = 'https://radio.scammerscartel.com/';
  const FIXTURE = '/fixtures/radio-stations.fixture.json';
  const GOLD = '#ffd24d';

  const q = new URLSearchParams(location.search);
  const forceFixture = q.get('fixture') === '1';
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|)$/.test(location.hostname) || location.hostname.endsWith('.local');

  // ---- small, strict readers (the feed is ours, but nothing from it reaches the page unchecked) ----
  /** The first of `keys` that `o` has (snake_case as proposed, camelCase if they rename). */
  const pick = (o, ...keys) => { if (!o || typeof o !== 'object') return undefined; for (const k of keys) if (o[k] != null) return o[k]; return undefined; };
  const str = (v, max = 160) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : null);
  /** An epoch time in ms (a value under 1e11 is taken as seconds, as Treechat's own API sends). */
  const ms = (v) => { const n = num(v); return n == null ? null : n < 1e11 ? n * 1000 : n; };
  /** An https address (a relative one is taken as on radio.scammerscartel.com), else ''. */
  const url = (v) => { const s = str(v, 2000); if (!s) return ''; try { const u = new URL(s, UPSTREAM); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };
  const colour = (v) => { const s = str(v, 9); return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s : GOLD; };

  function track(t) {
    if (!t || typeof t !== 'object') return null;
    return { title: str(pick(t, 'title')), artist: str(pick(t, 'artist')), art: url(pick(t, 'art')) };
  }

  function station(s) {
    if (!s || typeof s !== 'object') return null;
    if (pick(s, 'offsite') === false) return null; // the game's own; not for other sites
    const id = str(pick(s, 'id'), 64), name = str(pick(s, 'name'), 80);
    if (!id || !name) return null;
    const np = pick(s, 'now_playing', 'nowPlaying');
    let now = null;
    if (np && typeof np === 'object') {
      const base = track(np);
      const audio = url(pick(np, 'audio_url', 'audioUrl', 'url'));
      const startedAt = ms(pick(np, 'started_at', 'startedAt'));
      const dur = num(pick(np, 'duration_ms', 'durationMs'));
      if (audio && startedAt != null && dur != null && dur > 0) now = { ...base, audio, startedAt, durationMs: dur };
    }
    const nx = pick(s, 'next');
    const next = nx && typeof nx === 'object' ? { ...track(nx), startsAt: ms(pick(nx, 'starts_at', 'startsAt')) } : null;
    return {
      id, name,
      tagline: str(pick(s, 'tagline'), 200),
      art: url(pick(s, 'art')),
      accent: colour(pick(s, 'accent')),
      pageUrl: url(pick(s, 'page_url', 'pageUrl')) || UPSTREAM,
      now,
      next: next && next.title ? next : null,
    };
  }

  /** The feed's answer as the page uses it, or null if it isn't one. */
  function parse(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.stations)) return null;
    const v = num(raw.v);
    if (v != null && v !== 1) return null; // a new version we don't read yet: hide rather than guess
    const stations = raw.stations.map(station).filter(Boolean).slice(0, 24);
    return stations.length ? { now: ms(raw.now), stations } : null;
  }

  // ---- the fixture: moved to the present once per visit, each track looping, so it plays like the real thing ----
  let fixtureShift = null;
  function liveFixture(raw) {
    const t = Date.now();
    if (fixtureShift == null) fixtureShift = t - (num(raw.now) || t);
    const shift = (x) => (num(x) == null ? x : num(x) + fixtureShift);
    raw.now = t;
    for (const s of raw.stations || []) {
      const np = s.now_playing;
      if (!np) continue;
      np.started_at = shift(np.started_at);
      const d = num(np.duration_ms) || 1;
      while (np.started_at + d <= t) np.started_at += d; // looped: the same track again
      if (s.next) s.next.starts_at = np.started_at + d;
    }
    return raw;
  }

  async function get(path) {
    const t0 = Date.now();
    const r = await fetch(path, { cache: 'no-store', headers: { accept: 'application/json' } });
    if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
    const raw = await r.json();
    return { raw, t0, t1: Date.now(), age: num(r.headers.get('age')) || 0 };
  }

  /**
   * The stations now: { source:'feed'|'fixture', offsetMs, stations:[{ id, name, tagline, art, accent, pageUrl,
   * now:{ title, artist, art, audio, startedAt, durationMs }|null, next:{ title, artist, art, startsAt }|null }] },
   * or null (no feed: hide the section). offsetMs: the feed's clock minus ours.
   */
  async function load() {
    if (!forceFixture) {
      try {
        const { raw, t0, t1, age } = await get(FEED);
        const data = parse(raw);
        if (data) {
          // (a cached answer's `now` is old: keep our own clock then)
          const offsetMs = data.now != null && !age && t1 - t0 < 4000 ? data.now - (t0 + t1) / 2 : 0;
          return { source: 'feed', offsetMs: Math.abs(offsetMs) < 250 ? 0 : offsetMs, stations: data.stations };
        }
        if (!local) return null;
      } catch (e) {
        if (!local) return null;
      }
    }
    try {
      const { raw } = await get(FIXTURE);
      const data = parse(liveFixture(raw));
      return data ? { source: 'fixture', offsetMs: 0, stations: data.stations } : null;
    } catch {
      return null;
    }
  }

  window.BRXStationsFeed = { load, parse };
})();
