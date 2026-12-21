'use strict';
/* CheckNote: a permanent all-time song ranking. Data lives on this device. */

/* =============== utilities =============== */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const r2 = n => Math.round(n * 100) / 100;
const key2 = n => Math.round(n * 100);
const fmt = n => (Math.round(n * 100) / 100).toFixed(2);

function norm(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
}
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}
function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' & ' + names[names.length - 1];
}
function thumb(url, px = 150) {
  if (!url) return '';
  if (/coverartarchive\.org/.test(url)) return url.replace(/front-\d+/, px <= 150 ? 'front-250' : 'front-500');
  if (/dzcdn\.net/.test(url)) return url.replace(/\/\d+x\d+-/, px <= 150 ? '/250x250-' : '/500x500-');
  return url.replace(/\/\d+x\d+bb\./, `/${px}x${px}bb.`);
}
function debounce(fn, ms) {
  let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}
function localDate(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/* =============== storage =============== */
const Store = {
  db: null,
  open() {
    return new Promise((res) => {
      try {
        const r = indexedDB.open('checknote', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { this.db = r.result; res(); };
        r.onerror = () => res();
      } catch (e) { res(); }
    });
  },
  get(k) {
    return new Promise(res => {
      if (!this.db) return res(null);
      const tx = this.db.transaction('kv', 'readonly').objectStore('kv').get(k);
      tx.onsuccess = () => res(tx.result || null);
      tx.onerror = () => res(null);
    });
  },
  put(k, v) {
    return new Promise(res => {
      if (!this.db) return res(false);
      const tx = this.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, k);
      tx.oncomplete = () => res(true);
      tx.onerror = () => res(false);
    });
  }
};

const S = { songs: [] };
let saveTimer = null;
function save(now) {
  clearTimeout(saveTimer);
  const run = () => {
    const data = { v: 1, saved: new Date().toISOString(), songs: S.songs };
    Store.put('state', data);
    try { localStorage.setItem('checknote-backup', JSON.stringify(data)); } catch (e) {}
  };
  if (now) run(); else saveTimer = setTimeout(run, 120);
}
async function load() {
  await Store.open();
  let data = await Store.get('state');
  if (!data) {
    try { data = JSON.parse(localStorage.getItem('checknote-backup') || 'null'); } catch (e) {}
  }
  S.songs = (data && Array.isArray(data.songs)) ? data.songs.map(cleanSong).filter(Boolean) : [];
  sortStable();
}

/* =============== model =============== */
function cleanSong(s) {
  if (!s || typeof s !== 'object') return null;
  const title = String(s.title || '').trim();
  const score = Number(s.score);
  if (!title || !isFinite(score)) return null;
  const artists = Array.isArray(s.artists)
    ? s.artists.map(a => ({ name: String(a.name || '').trim(), credit: a.credit ? String(a.credit).trim() : '' })).filter(a => a.name)
    : [];
  const y = parseInt(s.year, 10);
  return {
    id: String(s.id || uid()),
    title,
    artists: artists.length ? artists : [{ name: 'Unknown', credit: '' }],
    album: String(s.album || '').trim(),
    year: (y >= 1000 && y <= 2999) ? y : null,
    genres: Array.isArray(s.genres) ? s.genres.map(g => String(g).trim()).filter(Boolean) : [],
    score: Math.min(10, Math.max(0, r2(score))),
    art: s.art ? String(s.art) : '',
    artChecked: !!s.artChecked,
    vk: s.vk ? String(s.vk) : '',
    am: s.am ? String(s.am) : ''
  };
}
function sortStable() {
  const idx = new Map(S.songs.map((s, i) => [s, i]));
  S.songs.sort((a, b) => (key2(b.score) - key2(a.score)) || (idx.get(a) - idx.get(b)));
}
const credits = s => {
  const seen = new Set(), out = [];
  s.artists.forEach(a => { const c = (a.credit || a.name).trim(); const k = norm(c); if (k && !seen.has(k)) { seen.add(k); out.push(c); } });
  return out;
};
const displayArtists = s => joinNames(s.artists.map(a => a.name));
const songKey = s => norm(s.title) + '|' + credits(s).map(norm).sort().join('+');
function tieBounds(score, list = S.songs) {
  const k = key2(score);
  let start = list.findIndex(s => key2(s.score) <= k);
  if (start < 0) start = list.length;
  let end = start;
  while (end < list.length && key2(list[end].score) === k) end++;
  return [start, end];
}
function insertSong(song, tieIndex) {
  const [start, end] = tieBounds(song.score);
  const at = tieIndex == null ? end : Math.min(start + tieIndex, end);
  S.songs.splice(at, 0, song);
  return at;
}
const rankOf = id => S.songs.findIndex(s => s.id === id) + 1;

/* library lookups for autocomplete */
function libArtists() {
  const map = new Map();
  S.songs.forEach(s => s.artists.forEach(a => {
    const k = norm(a.name);
    if (!map.has(k)) map.set(k, { name: a.name, credit: a.credit || '', n: 0 });
    map.get(k).n++;
  }));
  // credited names that only appear as credits
  S.songs.forEach(s => s.artists.forEach(a => {
    if (a.credit && !map.has(norm(a.credit))) map.set(norm(a.credit), { name: a.credit, credit: '', n: 0 });
  }));
  return Array.from(map.values()).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
function libGenres() {
  const map = new Map();
  S.songs.forEach(s => s.genres.forEach(g => { const k = norm(g); if (!map.has(k)) map.set(k, { name: g, n: 0 }); map.get(k).n++; }));
  return Array.from(map.values()).sort((a, b) => b.n - a.n);
}
function libAlbums(creditNames) {
  const want = new Set(creditNames.map(norm));
  const map = new Map();
  S.songs.forEach(s => {
    if (!s.album) return;
    const cs = credits(s).map(norm);
    if (want.size && !cs.some(c => want.has(c))) return;
    const k = norm(s.album);
    if (!map.has(k)) map.set(k, { name: s.album, year: s.year, genres: new Set(), art: '', n: 0 });
    const m = map.get(k);
    m.n++; if (!m.year && s.year) m.year = s.year; if (!m.art && s.art) m.art = s.art;
    s.genres.forEach(g => m.genres.add(g));
  });
  return Array.from(map.values());
}

/* =============== group rankings (Bayesian shrink + depth bonus) =============== */
const SHRINK = 2, DEPTH = 0.25;
function groupRank(list, keyFn) {
  const map = new Map();
  let total = 0;
  list.forEach(s => {
    total += s.score;
    keyFn(s).forEach(({ k, label, sub }) => {
      if (!map.has(k)) map.set(k, { key: k, name: label, sub: sub || '', total: 0, n: 0, songs: [], art: '' });
      const g = map.get(k);
      g.total += s.score; g.n++; g.songs.push(s);
      if (!g.art && s.art) g.art = s.art;
    });
  });
  const mean = list.length ? total / list.length : 0;
  const rows = Array.from(map.values()).map(g => {
    g.avg = g.total / g.n;
    g.rating = (g.n * g.avg + SHRINK * mean) / (g.n + SHRINK) + DEPTH * Math.log2(g.n);
    g.shown = Math.min(10, g.rating);
    return g;
  });
  rows.sort((a, b) => (b.rating - a.rating) || (b.n - a.n) || a.name.localeCompare(b.name));
  return rows;
}
const artistKeys = s => credits(s).map(c => ({ k: norm(c), label: c }));
const albumKeys = s => s.album ? [{ k: norm(s.album) + '|' + norm(credits(s)[0]), label: s.album, sub: credits(s)[0] }] : [];

/* =============== legacy + file normalization =============== */
function parseOldArtist(raw) {
  raw = String(raw || '').trim();
  const one = p => {
    const m = p.match(/^(.*)\[(.*)\]\s*$/);
    return m ? { name: m[1].trim(), credit: m[2].trim() } : { name: p.trim(), credit: '' };
  };
  if (!raw.startsWith('"')) return [one(raw)];
  return raw.split(/"\s*,\s*"/).map(p => p.replace(/^"+|"+$/g, '').trim()).filter(Boolean).map(one);
}
function songsFromFile(data) {
  let list = null;
  if (Array.isArray(data)) list = data;
  else if (data && Array.isArray(data.songs)) list = data.songs;
  if (!list) return null;
  const out = [];
  list.forEach(r => {
    if (!r || typeof r !== 'object') return;
    const s = Object.assign({}, r);
    if (!Array.isArray(s.artists)) s.artists = parseOldArtist(s.artist);
    if (!Array.isArray(s.genres)) s.genres = s.genre ? [s.genre] : [];
    const c = cleanSong(s);
    if (c) out.push(c);
  });
  // keep the file's own ranking order (array order carries tie order)
  const idx = new Map(out.map((s, i) => [s, i]));
  out.sort((a, b) => (key2(b.score) - key2(a.score)) || (idx.get(a) - idx.get(b)));
  return out;
}

/* =============== catalog (iTunes Search) =============== */
/* Apple allows roughly 20 searches a minute per network and blocks for a while after that.
   Every lookup goes through this gate: background work stays well under the cap, typing gets
   the remaining headroom, results are cached, and a block pauses everything instead of
   hammering Apple (which only extends the block). */
const APP_VERSION = 13;
const Catalog = {
  times: [], cache: new Map(), cooldownUntil: 0, lastOk: 0, lastError: '', lastErrorAt: 0,
  BG_CAP: 12, FG_CAP: 18, offUntil: 0,
  slotWait(cap) {
    const now = Date.now();
    this.times = this.times.filter(t => now - t < 60000);
    return this.times.length < cap ? 0 : 60000 - (now - this.times[0]) + 50;
  },
  blocks: 0,
  fail(msg, block) {
    this.lastError = msg; this.lastErrorAt = Date.now();
    if (block) { this.blocks++; this.cooldownUntil = Date.now() + Math.min(90000 * 2 ** (this.blocks - 1), 900000); }
    Backfill.emit();
  }
};
class LookupBlocked extends Error {}
async function catalogSearch(term, limit = 8, background = false) {
  const key = limit + '|' + term.toLowerCase();
  if (Catalog.cache.has(key)) return Catalog.cache.get(key);
  if (Date.now() < Catalog.offUntil || Date.now() < Catalog.cooldownUntil) throw new LookupBlocked('off');
  let wait = Catalog.slotWait(background ? Catalog.BG_CAP : Catalog.FG_CAP);
  if (wait) {
    if (!background && wait > 4000) throw new LookupBlocked('busy');
    await sleep(wait);
    if (Date.now() < Catalog.cooldownUntil) throw new LookupBlocked('cooldown');
  }
  Catalog.times.push(Date.now());
  const q = `https://itunes.apple.com/search?media=music&entity=song&country=US&limit=${limit}&term=${encodeURIComponent(term)}`;
  let results;
  try {
    const r = await fetch(q, { cache: 'no-store' });
    if (r.status === 403 || r.status === 429) { Catalog.offUntil = Date.now() + 15 * 60000; Catalog.fail('Apple Music is limiting this network, so lookups use Deezer and MusicBrainz', false); throw new LookupBlocked('rate'); }
    if (!r.ok) { Catalog.fail(`Apple returned ${r.status}`, false); throw new Error('http ' + r.status); }
    results = (await r.json()).results || [];
  } catch (e) {
    if (e instanceof LookupBlocked || /^http/.test(e.message)) throw e;
    // Network-level failure. A blocked request from Apple carries no CORS header, so it lands
    // here too. Try the script-tag route once; if that also fails, treat it as a block.
    try {
      Catalog.times.push(Date.now());
      results = await new Promise((res, rej) => {
        const cb = 'cn' + uid().replace(/\W/g, '');
        const el = document.createElement('script');
        const done = () => { clearTimeout(t); delete window[cb]; el.remove(); };
        const t = setTimeout(() => { done(); rej(new Error('timeout')); }, 9000);
        window[cb] = d => { done(); res((d && d.results) || []); };
        el.onerror = () => { done(); rej(new Error('script')); };
        el.src = q + '&callback=' + cb;
        document.head.appendChild(el);
      });
    } catch (e2) {
      if (!navigator.onLine) { Catalog.fail('No internet connection', false); throw new LookupBlocked('offline'); }
      // Apple refuses some networks outright (iCloud Private Relay, shared Wi-Fi). Stop asking.
      Catalog.offUntil = Date.now() + 30 * 60000;
      Catalog.fail('Apple Music isn’t reachable on this network, so lookups use Deezer and MusicBrainz', false);
      throw new LookupBlocked('rate');
    }
  }
  Catalog.lastOk = Date.now(); Catalog.lastError = ''; Catalog.blocks = 0;
  Catalog.cache.set(key, results);
  if (Catalog.cache.size > 400) Catalog.cache.delete(Catalog.cache.keys().next().value);
  return results;
}
/* Deezer: a second catalog with a far looser limit (about 50 requests per 5 seconds).
   Reached through JSONP because it sends no CORS headers. Results are reshaped to look
   like Apple's so the same matching code handles both. */
const Deezer = {
  times: [], cache: new Map(), albums: new Map(), lastOk: 0, lastError: '',
  async gate() {
    const now = Date.now();
    this.times = this.times.filter(t => now - t < 5000);
    if (this.times.length >= 20) await sleep(5000 - (now - this.times[0]) + 50);
    this.times.push(Date.now());
  },
  call(path) {
    return new Promise((res, rej) => {
      const cb = 'dz' + uid().replace(/\W/g, '');
      const el = document.createElement('script');
      const done = () => { clearTimeout(t); delete window[cb]; el.remove(); };
      const t = setTimeout(() => { done(); rej(new Error('timeout')); }, 9000);
      window[cb] = d => {
        done();
        if (d && d.error) rej(new Error(d.error.message || d.error.type || 'error'));
        else res(d || {});
      };
      el.onerror = () => { done(); rej(new Error('network')); };
      el.src = `https://api.deezer.com/${path}${path.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
      document.head.appendChild(el);
    });
  },
  async search(term, limit = 15) {
    const key = limit + '|' + term.toLowerCase();
    if (this.cache.has(key)) return this.cache.get(key);
    await this.gate();
    try {
      const d = await this.call(`search?limit=${limit}&q=${encodeURIComponent(term)}`);
      const out = (d.data || []).map(x => ({
        trackName: x.title || '', artistName: (x.artist && x.artist.name) || '',
        collectionName: (x.album && x.album.title) || '', releaseDate: '', primaryGenreName: '',
        art: (x.album && (x.album.cover_xl || x.album.cover_big)) || '', _dzAlbum: x.album && x.album.id
      }));
      this.lastOk = Date.now(); this.lastError = '';
      this.cache.set(key, out);
      return out;
    } catch (e) { this.lastError = e.message; Backfill.emit(); throw e; }
  },
  async album(id) {
    if (!id) return null;
    if (this.albums.has(id)) return this.albums.get(id);
    await this.gate();
    const d = await this.call(`album/${id}`);
    const out = {
      year: d.release_date ? parseInt(d.release_date.slice(0, 4), 10) || null : null,
      genres: ((d.genres && d.genres.data) || []).map(g => g.name).filter(g => g && g !== 'All'),
      art: d.cover_xl || d.cover_big || ''
    };
    this.albums.set(id, out);
    return out;
  }
};
/* fill year/genres for a Deezer match from its album record */
async function completeMatch(m) {
  if (!m || !m._dzAlbum || (m.year && m.genres.length)) return m;
  try {
    const a = await Deezer.album(m._dzAlbum);
    if (a) { if (!m.year) m.year = a.year; if (!m.genres.length) m.genres = a.genres; if (!m.art) m.art = a.art; }
  } catch (e) {}
  return m;
}
/* MusicBrainz: release history with types and dates, used to find a song's original album.
   Their public limit is one request per second. */
const MB = {
  last: 0, cache: new Map(), lastError: '',
  async gate() {
    const w = this.last + 1150 - Date.now();
    if (w > 0) await sleep(w);
    this.last = Date.now();
  },
  async recordings(title, artist) {
    const clean = x => String(x).replace(/["\\]/g, ' ').replace(/[\u201C\u201D]/g, ' ').trim();
    const key = norm(title) + '|' + norm(artist);
    if (this.cache.has(key)) return this.cache.get(key);
    await this.gate();
    const q = `recording:"${clean(title)}" AND artist:"${clean(artist)}"`;
    let r;
    try {
      r = await fetch(`https://musicbrainz.org/ws/2/recording?fmt=json&limit=100&query=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
    } catch (e) { this.lastError = 'unreachable'; Backfill.emit(); throw e; }
    if (r.status === 503 || r.status === 429) { this.lastError = 'busy, slowing down'; this.last = Date.now() + 5000; Backfill.emit(); throw new Error('mb busy'); }
    if (!r.ok) { this.lastError = 'returned ' + r.status; Backfill.emit(); throw new Error('mb ' + r.status); }
    const d = await r.json();
    this.lastError = '';
    const out = d.recordings || [];
    this.cache.set(key, out);
    if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    return out;
  }
};
const VERSIONISH = /\b(live|demo|remix|mix|instrumental|acoustic|karaoke|edit|mono|version|session|rehearsal|take)\b/;
const COMPILATION = /\b(greatest hits|best of|the best|hits|collection|anthology|essentials?|very best|gold|platinum|singles|retrospective|definitive|ultimate|playlist|karaoke|tribute|now thats what i call|in concert|unplugged|live at|live in|bbc sessions|box set|remixes|rarities|b sides)\b/;
const plainTitle = t => String(t).replace(/\s*[\(\[](?:feat\.?|ft\.?|featuring|with)\s[^\)\]]*[\)\]]/i, '').replace(/^["\u201C](.*)["\u201D]$/, '$1').trim();
function sameArtist(song, name) {
  const n = norm(name);
  return song.artists.flatMap(a => [a.name, a.credit]).filter(Boolean).map(norm).some(x => x && (n.includes(x) || x.includes(n)));
}
/* MusicBrainz release history for a song: the earliest official studio album that carries
   this recording (then soundtrack, EP, single), plus the year the recording first appeared
   anywhere, which is used to cross-check. Compilations, live and remix records, and releases
   credited to other artists ("Various Artists" soundtracks, tributes) are ignored. */
async function earliestAlbum(song) {
  const who = credits(song)[0] || '';
  const title = plainTitle(song.title);
  const recs = await MB.recordings(title, who);
  const want = baseTitle(title);
  const songIsVersion = VERSIONISH.test(norm(song.title));
  const cands = [];
  let firstYear = null;
  recs.forEach(r => {
    if ((r.score || 0) < 70) return;
    if (baseTitle(r.title || '') !== want) return;
    const ac = (r['artist-credit'] || []).map(c => (c.name || '') + ' ' + ((c.artist && c.artist.name) || '')).join(' ');
    if (!sameArtist(song, ac)) return;
    if (!songIsVersion && (VERSIONISH.test(norm(r.disambiguation || '')) || VERSIONISH.test(norm(String(r.title || '').replace(/[\(\[][^\)\]]*[\)\]]/g, m => m))) && baseTitle(r.title) !== norm(r.title))) return;
    const fy = parseInt(String(r['first-release-date'] || '').slice(0, 4), 10);
    if (fy && (!firstYear || fy < firstYear)) firstYear = fy;
    (r.releases || []).forEach(rel => {
      const rg = rel['release-group'] || {};
      const date = rel.date || '';
      const year = parseInt(date.slice(0, 4), 10);
      if (!year) return;
      if (rel.status && rel.status !== 'Official') return;
      if (rel['artist-credit'] && !sameArtist(song, rel['artist-credit'].map(c => (c.name || '') + ' ' + ((c.artist && c.artist.name) || '')).join(' '))) return;
      const sec = (rg['secondary-types'] || []).map(x => x.toLowerCase());
      if (sec.some(x => ['compilation', 'live', 'remix', 'dj-mix', 'demo', 'mixtape/street', 'interview', 'spokenword'].includes(x))) return;
      const rgTitle = rg.title || rel.title || '';
      if (COMPILATION.test(norm(rgTitle))) return;
      const prim = (rg['primary-type'] || '').toLowerCase();
      let tier = 9;
      if (prim === 'album' && !sec.length) tier = 0;
      else if (prim === 'album' && sec.every(x => x === 'soundtrack')) tier = 1;
      else if (prim === 'ep') tier = 2;
      else if (prim === 'single') tier = 3;
      if (tier === 9) return;
      cands.push({ title: rgTitle.trim(), rgid: rg.id || '', tier, date: date.padEnd(10, '9'), year });
    });
  });
  if (!cands.length) return null;
  cands.sort((a, b) => a.tier - b.tier || a.date.localeCompare(b.date));
  const b = cands[0];
  // a release group can contain reissues; its year is that of its earliest release
  const year = Math.min(...cands.filter(c => c.rgid === b.rgid).map(c => c.year));
  return { album: b.title, year, rgid: b.rgid, tier: b.tier, firstYear };
}

/* one lookup for the UI: Deezer first (reliable on phones), Apple only if Deezer has nothing */
async function uiSearch(term, limit) {
  try {
    const r = await Deezer.search(term, limit);
    if (r.length) return r;
  } catch (e) {}
  return catalogSearch(term, limit);
}

function splitArtistString(str, extra = []) {
  const known = new Set(libArtists().map(a => norm(a.name)));
  if (known.has(norm(str))) return [str];
  const parts = [];
  str.split(/\s*,\s*/).forEach(seg => {
    if (known.has(norm(seg))) { parts.push(seg); return; }
    const amp = seg.split(/\s+&\s+/);
    if (amp.length === 2 && /^the\s/i.test(amp[1])) parts.push(seg);
    else amp.forEach(a => parts.push(a));
  });
  extra.forEach(e => parts.push(e));
  const seen = new Set();
  return parts.map(p => p.trim()).filter(p => p && !seen.has(norm(p)) && seen.add(norm(p)));
}
function cleanAlbum(a) {
  let prev;
  do {
    prev = a;
    a = a.replace(/\s+-\s+(Single|EP)$/i, '')
      .replace(/\s*[\(\[][^\)\]]*\b(deluxe|expanded|edition|remaster(ed)?|anniversary|bonus|version|reissue|special|legacy)\b[^\)\]]*[\)\]]\s*$/i, '')
      .trim();
  } while (a !== prev);
  return a;
}
function fromCatalog(r) {
  let title = r.trackName || '';
  const feats = [];
  title = title.replace(/\s*[\(\[](?:feat\.?|ft\.?|featuring|with)\s+([^\)\]]+)[\)\]]/i, (m, who) => {
    who.split(/\s*,\s*|\s+&\s+/).forEach(w => feats.push(w));
    return '';
  }).trim();
  // drop reissue tags that aren't part of the song's name
  title = title.replace(/\s*[\(\[][^\)\]]*\b(remaster(ed)?|mono|stereo|deluxe|single version|album version|radio edit|\d{4} mix)\b[^\)\]]*[\)\]]/gi, '')
    .replace(/\s+-\s+[^-]*\b(remaster(ed)?|mono|stereo|single version|album version|radio edit)\b.*$/i, '').trim();
  const year = r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : null;
  return {
    title,
    artists: splitArtistString(r.artistName || '', feats).map(n => ({ name: n, credit: '' })),
    album: cleanAlbum(r.collectionName || ''),
    year,
    genres: r.primaryGenreName && r.primaryGenreName !== 'Music' ? [r.primaryGenreName] : [],
    art: r.art || (r.artworkUrl100 ? r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : ''),
    _dzAlbum: r._dzAlbum || null,
    am: r.trackViewUrl || ''
  };
}
const baseTitle = t => norm(String(t).replace(/[\(\[][^\)\]]*[\)\]]/g, ' ').replace(/\s-\s.*$/, ''));
function bestMatch(song, results) {
  const want = baseTitle(song.title);
  const names = song.artists.flatMap(a => [a.name, a.credit]).filter(Boolean).map(norm);
  let best = null;
  results.forEach(r => {
    const t = baseTitle(r.trackName || '');
    const an = norm(r.artistName || '');
    let ts = t === want ? 3 : (t.startsWith(want) || want.startsWith(t)) ? 2 : 0;
    let as = names.some(n => n && (an.includes(n) || n.includes(an))) ? 3 : 0;
    if (ts < 2 || as < 3) return;
    let sc = ts + as;
    const col = norm(r.collectionName || '');
    if (/\b(live|karaoke|tribute|greatest hits|best of|the best|hits|anthology|collection|essentials?|gold|years|playlist|instrumental)\b/.test(col)) sc -= 1.5;
    if (/\b(live|remix|acoustic|demo|karaoke|instrumental)\b/.test(norm(r.trackName || '')) && !/\b(live|remix|acoustic|demo)\b/.test(norm(song.title))) sc -= 2;
    const y = r.releaseDate ? parseInt(r.releaseDate.slice(0, 4), 10) : 9999;
    if (!best || sc > best.sc || (sc === best.sc && y < best.y)) best = { sc, y, r };
  });
  return best ? fromCatalog(best.r) : null;
}

/* =============== details pipeline ===============
   One pass per song: find versions on Deezer, find the release history on MusicBrainz,
   cross-check the two, then fill blanks that are confirmed and queue any correction for
   review. Results are remembered, so a song is only looked up once. */
const missing = s => !s.art || !s.album || !s.year || !s.genres.length;
const vkey = s => norm(s.title) + '|' + credits(s).map(norm).join('+') + '|' + norm(s.album) + '|' + (s.year || '');
const LOOKUP_V = 3;
const Lookups = {
  map: {},
  async load() { const d = await Store.get('lookups'); this.map = d && d.v === LOOKUP_V ? d.map : {}; },
  save: debounce(() => Store.put('lookups', { v: LOOKUP_V, map: Lookups.map }), 1500),
  key: s => norm(plainTitle(s.title)) + '|' + norm(credits(s)[0] || '')
};
function trackMatches(song, r) {
  const want = baseTitle(plainTitle(song.title)), t = baseTitle(r.trackName || '');
  if (!(t === want || (want.length > 4 && (t.startsWith(want + ' ') || want.startsWith(t + ' '))))) return false;
  if (!sameArtist(song, r.artistName || '')) return false;
  const extra = norm(r.trackName || '').replace(t, '');
  if (!VERSIONISH.test(norm(song.title)) && VERSIONISH.test(extra)) return false;
  return true;
}
async function dzVersions(song) {
  const who = credits(song)[0] || '', t = plainTitle(song.title).replace(/"/g, '');
  let hits = (await Deezer.search(`artist:"${who}" track:"${t}"`, 25)).filter(r => trackMatches(song, r));
  if (hits.length < 2) hits = hits.concat((await Deezer.search(`${t} ${who}`, 25)).filter(r => trackMatches(song, r)));
  return hits;
}
async function dzAlbumFind(album, artist, knownId) {
  let id = knownId;
  if (!id) {
    const d = await Deezer.call(`search/album?limit=15&q=${encodeURIComponent(`artist:"${artist}" album:"${cleanAlbum(album).replace(/"/g, '')}"`)}`).catch(() => ({}));
    const want = baseTitle(cleanAlbum(album));
    const hit = (d.data || []).find(a => baseTitle(cleanAlbum(a.title || '')) === want && norm((a.artist && a.artist.name) || '').includes(norm(artist)));
    id = hit && hit.id;
  }
  if (!id) return null;
  return Deezer.album(id);
}
const caa = rgid => `https://coverartarchive.org/release-group/${rgid}/front-500`;
async function resolveSong(song) {
  const k = Lookups.key(song);
  const cached = Lookups.map[k];
  if (cached && Date.now() - cached.at < 60 * 864e5) return cached.r;
  const who = credits(song)[0] || '';
  let dz = [], mb = null, dzErr = false, mbErr = false;
  await Promise.all([
    dzVersions(song).then(v => { dz = v; }, () => { dzErr = true; }),
    earliestAlbum(song).then(v => { mb = v; }, () => { mbErr = true; })
  ]);
  if (dzErr && mbErr) throw new Error('both catalogs unreachable');
  const r = { album: '', year: null, genres: [], art: '', albumOK: false, yearOK: false, why: '' };
  const dzByAlbum = new Map();
  dz.forEach(t => { const n = baseTitle(cleanAlbum(t.collectionName)); if (!dzByAlbum.has(n)) dzByAlbum.set(n, t); });
  if (mb) {
    const onDz = dzByAlbum.get(baseTitle(cleanAlbum(mb.album)));
    let alb = null;
    try { alb = await dzAlbumFind(mb.album, who, onDz && onDz._dzAlbum); } catch (e) {}
    r.album = mb.album; r.year = mb.year;
    // album: Deezer also has this song on that album, or at least has that album by the artist
    r.albumOK = !!onDz || (!!alb && mb.tier <= 1);
    // year: the album came out when the recording first appeared, or Deezer dates it the same
    r.yearOK = (mb.firstYear != null && mb.year - mb.firstYear <= 1) || (!!alb && alb.year === mb.year);
    r.why = r.albumOK && r.yearOK ? 'MusicBrainz and Deezer agree'
      : r.albumOK ? 'Album confirmed; year only from MusicBrainz'
      : r.yearOK ? 'Year confirmed; album only from MusicBrainz' : 'Only MusicBrainz';
    r.art = (alb && alb.art) || (onDz && onDz.art) || (mb.rgid ? caa(mb.rgid) : '');
    r.genres = (alb && alb.genres) || [];
  } else if (dz.length) {
    // no release history: prefer a non-compilation Deezer version, but never auto-apply it
    const pickT = dz.find(t => !COMPILATION.test(norm(t.collectionName))) || dz[0];
    let alb = null;
    try { alb = await Deezer.album(pickT._dzAlbum); } catch (e) {}
    r.album = cleanAlbum(pickT.collectionName); r.year = alb && alb.year;
    r.art = (alb && alb.art) || pickT.art; r.genres = (alb && alb.genres) || [];
    r.why = 'Only Deezer';
  }
  if (!r.genres.length && dz.length) {
    try { const a = await Deezer.album(dz[0]._dzAlbum); r.genres = a.genres; if (!r.art) r.art = a.art; } catch (e) {}
  }
  if (!r.art && dz.length) r.art = dz[0].art;
  if (!mbErr || mb) { Lookups.map[k] = { at: Date.now(), r }; Lookups.save(); }
  return r;
}

const Details = {
  running: false, paused: false, job: null, workers: 0,
  listeners: new Set(),
  proposals: (() => { try { return JSON.parse(localStorage.getItem('checknote-proposals') || '{}'); } catch (e) { return {}; } })(),
  dismissed: (() => { try { return new Set(JSON.parse(localStorage.getItem('checknote-dismissed') || '[]')); } catch (e) { return new Set(); } })(),
  emit() { this.listeners.forEach(f => { try { f(); } catch (e) {} }); },
  persist() {
    try {
      localStorage.setItem('checknote-proposals', JSON.stringify(this.proposals));
      localStorage.setItem('checknote-dismissed', JSON.stringify([...this.dismissed].slice(-3000)));
    } catch (e) {}
  },
  needs: s => s.vk !== vkey(s),
  pending() { return S.songs.filter(this.needs).length; },
  count() { return Object.keys(this.proposals).filter(id => S.songs.some(s => s.id === id)).length; },
  recheckAll() { S.songs.forEach(s => { s.vk = ''; }); Lookups.map = {}; Lookups.save(); save(); this.paused = false; this.run(); },
  pause() { this.paused = true; this.emit(); },
  run() {
    this.paused = false;
    if (this.running) { this.emit(); return; }
    const queue = S.songs.filter(this.needs).map(s => s.id);
    if (!queue.length) { this.emit(); return; }
    this.running = true;
    this.job = { total: queue.length, done: 0, filled: 0, found: 0 };
    this.emit();
    const worker = async () => {
      while (queue.length && !this.paused) {
        if (document.hidden || !navigator.onLine) { await sleep(3000); continue; }
        const id = queue.shift();
        const s = S.songs.find(x => x.id === id);
        if (!s || !this.needs(s)) { this.job.done++; continue; }
        try {
          const r = await resolveSong(s);
          const live = S.songs.find(x => x.id === id);
          if (live) this.applyResult(live, r);
          if (live && !live.am && Date.now() >= Catalog.offUntil && Date.now() >= Catalog.cooldownUntil) {
            try {
              const hit = (await catalogSearch(`${plainTitle(live.title)} ${credits(live)[0] || ''}`, 10, true)).find(x => trackMatches(live, x) && x.trackViewUrl);
              if (hit) { live.am = hit.trackViewUrl; save(); }
            } catch (e) {}
          }
        } catch (e) {
          queue.push(id);
          await sleep(5000);
          continue;
        }
        this.job.done++;
        this.emit();
      }
    };
    Promise.all([worker(), worker()]).then(() => {
      const j = this.job;
      this.running = false; this.job = null;
      if (j && !this.paused && j.done) toast(`Details updated for ${j.filled.toLocaleString()} ${j.filled === 1 ? 'song' : 'songs'}${j.found ? `, ${j.found} ${j.found === 1 ? 'suggestion' : 'suggestions'} to review` : ''}`);
      this.emit();
    });
  },
  applyResult(s, r) {
    let changed = false;
    const p = {};
    const sameAlbum = r.album && norm(cleanAlbum(r.album)) === norm(cleanAlbum(s.album));
    // blanks: fill only what is confirmed; unconfirmed goes to review
    if (!s.album && r.album) { if (r.albumOK) { s.album = r.album; changed = true; } else p.album = ['', r.album]; }
    else if (s.album && r.album && !sameAlbum && (r.albumOK || r.yearOK)) p.album = [s.album, r.album];
    if (!s.year && r.year) {
      if (r.yearOK && (sameAlbum || r.albumOK || !r.album)) { s.year = r.year; changed = true; } else p.year = [null, r.year];
    } else if (s.year && r.year && r.year !== s.year && (r.yearOK || r.albumOK)) p.year = [s.year, r.year];
    if (!s.genres.length && r.genres.length) { s.genres = r.genres.slice(); changed = true; }
    const albumNow = norm(cleanAlbum(s.album)) === norm(cleanAlbum(r.album));
    if (!s.art && r.art && (albumNow || !s.album)) { s.art = r.art; changed = true; }
    if (p.album || p.year) {
      const sig = `${s.id}|${r.album}|${r.year}`;
      if (!this.dismissed.has(sig)) {
        p.sig = sig; p.why = r.why; p.tick = r.albumOK && r.yearOK;
        if (p.album) p.art = r.art;
        if (!this.proposals[s.id]) this.job && this.job.found++;
        this.proposals[s.id] = p;
        this.persist();
      }
    }
    s.vk = vkey(s);
    s.artChecked = true;
    if (changed) { this.job && this.job.filled++; refreshRowArt(s); }
    save();
  },
  apply(ids) {
    let n = 0;
    ids.forEach(id => {
      const p = this.proposals[id], s = S.songs.find(x => x.id === id);
      if (!p || !s) return;
      if (p.album) { s.album = p.album[1]; if (p.art) s.art = p.art; }
      if (p.year) s.year = p.year[1];
      s.vk = vkey(s);
      n++;
    });
    Object.keys(this.proposals).forEach(id => {
      if (!ids.includes(id) && this.proposals[id].sig) this.dismissed.add(this.proposals[id].sig);
      delete this.proposals[id];
    });
    this.persist();
    save(true);
    return n;
  }
};
const Backfill = Details; // older call sites

/* =============== search =============== */
function haystack(s) {
  return ' ' + norm([s.title, ...s.artists.flatMap(a => [a.name, a.credit]), s.album, ...s.genres, s.year || ''].join(' ')) + ' ';
}
function tokenize(q) {
  const out = [];
  q.replace(/"([^"]+)"|(\S+)/g, (m, a, b) => { out.push(a ? { phrase: a } : { word: b }); });
  return out;
}
function makeFilter(q) {
  const tests = tokenize(q.trim()).map(tok => {
    if (tok.phrase) { const n = norm(tok.phrase); return s => haystack(s).includes(n); }
    const w = tok.word.toLowerCase();
    let m;
    if ((m = w.match(/^score:(\d+(?:\.\d+)?)$/))) {
      const v = m[1];
      if (v.includes('.')) { const t = Math.round(parseFloat(v) * 10); return s => Math.floor(s.score * 10 + 1e-6) === t; }
      const i = parseInt(v, 10); return s => Math.floor(s.score + 1e-6) === i;
    }
    if ((m = w.match(/^(?:score:)?([<>]=?)(\d+(?:\.\d+)?)$/))) {
      const v = parseFloat(m[2]), op = m[1];
      return s => op === '>' ? s.score > v : op === '>=' ? s.score >= v : op === '<' ? s.score < v : s.score <= v;
    }
    if ((m = w.match(/^(\d+(?:\.\d+)?)\+$/))) { const v = parseFloat(m[1]); return s => s.score >= v; }
    if ((m = w.match(/^'?(\d{2}|\d{4})s$/))) {
      let d = parseInt(m[1], 10);
      if (d < 100) d = d < 30 ? 2000 + d : 1900 + d;
      d = Math.floor(d / 10) * 10;
      return s => s.year && s.year >= d && s.year < d + 10;
    }
    if ((m = w.match(/^(\d{4})-(\d{4})$/))) { const a = +m[1], b = +m[2]; return s => s.year && s.year >= a && s.year <= b; }
    if (/^\d{4}$/.test(w)) { const y = +w; return s => s.year === y || haystack(s).includes(' ' + w + ' ') || norm(s.title).includes(w); }
    const n = norm(w);
    if (!n) return () => true;
    return s => {
      const h = haystack(s);
      if (h.includes(n)) return true;
      if (n.length < 5) return false;
      return h.split(' ').some(x => x && Math.abs(x.length - n.length) <= 1 && lev(x, n) <= 1);
    };
  });
  return s => tests.every(t => t(s));
}

/* =============== UI state =============== */
const UI = {
  tab: 'songs',
  query: '',
  detail: { artists: null, albums: null },
  scroll: {}
};
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STANDALONE = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

const ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" fill="none"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};

/* =============== rendering: shell =============== */
function setupViews() {
  $('#views').innerHTML = ['songs', 'artists', 'albums', 'discover', 'stats'].map(t => `<section class="view" id="v-${t}"></section>`).join('');
  $$('#tabs button').forEach(b => b.addEventListener('click', () => {
    const t = b.dataset.tab;
    if (t === UI.tab) {
      if (UI.detail[t]) { UI.detail[t] = null; renderTab(t); }
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    showTab(t);
  }));
}
function showTab(t) {
  UI.scroll[UI.tab] = window.scrollY;
  UI.tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + t));
  renderTab(t);
  window.scrollTo(0, UI.scroll[t] || 0);
}
function renderTab(t) {
  if (t === 'songs') renderSongs();
  else if (t === 'artists') renderGroups('artists');
  else if (t === 'albums') renderGroups('albums');
  else if (t === 'discover') renderDiscover();
  else renderStats();
}
function rerenderCurrent() { renderTab(UI.tab); }

/* =============== song list =============== */
function artHTML(url, cls = 'art') {
  return url
    ? `<img class="${cls}" src="${esc(thumb(url))}" alt="" loading="lazy" decoding="async">`
    : `<div class="${cls} none" aria-hidden="true"></div>`;
}
function rowHTML(s, rank) {
  return `<li class="row-wrap" data-id="${esc(s.id)}">
    <div class="row-actions"><button class="edit" data-act="edit">Edit</button><button class="del" data-act="del">Delete</button></div>
    <div class="row">
      <span class="rank">${rank}</span>
      ${artHTML(s.art)}
      <div class="meta"><div class="t">${esc(s.title)}</div><div class="a">${esc(displayArtists(s))}</div></div>
      <span class="score">${fmt(s.score)}</span>
    </div>
  </li>`;
}
function mountList(ul, list, upTo = 0) {
  const ranks = new Map(S.songs.map((s, i) => [s.id, i + 1]));
  const CHUNK = 80;
  let shown = 0;
  ul.innerHTML = '';
  const sentinel = document.createElement('li');
  sentinel.className = 'more-sentinel';
  const more = () => {
    const next = list.slice(shown, shown + CHUNK);
    sentinel.insertAdjacentHTML('beforebegin', next.map(s => rowHTML(s, ranks.get(s.id))).join(''));
    shown += next.length;
    if (shown >= list.length) io.disconnect();
  };
  ul.appendChild(sentinel);
  const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) more(); }, { rootMargin: '800px' });
  more();
  while (shown < Math.min(upTo, list.length)) more();
  if (shown < list.length) io.observe(sentinel);
  bindSwipe(ul);
}
function refreshRowArt(s) {
  $$(`.row-wrap[data-id="${CSS.escape(s.id)}"] .art`).forEach(el => {
    if (!s.art) return;
    const img = document.createElement('img');
    img.className = 'art'; img.alt = ''; img.loading = 'lazy'; img.src = thumb(s.art);
    el.replaceWith(img);
  });
}

function renderSongs(focusId) {
  const v = $('#v-songs');
  const n = S.songs.length;
  if (!v.dataset.built) {
    v.dataset.built = '1';
    v.innerHTML = `
      <header class="head">
        <div class="head-row">
          <h1 class="title">Songs<small class="num" id="song-count"></small></h1>
          <button class="icon-btn" id="btn-undo" aria-label="Undo" hidden>${ICON.undo}</button>
          <button class="icon-btn" id="btn-export" aria-label="Library">${ICON.more}</button>
          <button class="icon-btn" id="btn-add" aria-label="Add song">${ICON.plus}</button>
        </div>
        ${IS_IOS && !STANDALONE ? (/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent)
          ? `<div class="banner"><b>Open this page in Safari to install it.</b> Apps added from Chrome open as a Chrome tab. In Safari, tap Share, then Add to Home Screen, and keep Open as Web App switched on.</div>`
          : `<div class="banner"><b>Install before adding songs.</b> Tap Share, then Add to Home Screen, keep Open as Web App switched on, and open CheckNote from the icon. The installed app keeps its own copy of your list.</div>`) : ''}
        <div class="search" id="search"><input type="search" id="q" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><button class="clear" aria-label="Clear search">${ICON.x}</button></div>
        <div class="head-rule"></div>
      </header>
      <ul class="list" id="song-list"></ul>
      <div id="song-empty"></div>`;
    const q = $('#q', v);
    q.value = UI.query;
    const run = debounce(() => { UI.query = q.value; renderSongs(); }, 120);
    q.addEventListener('input', () => { $('#search').classList.toggle('has', !!q.value); run(); });
    $('.clear', v).addEventListener('click', () => { q.value = ''; UI.query = ''; $('#search').classList.remove('has'); renderSongs(); q.blur(); });
    $('#btn-add', v).addEventListener('click', () => openEditor());
    $('#btn-export', v).addEventListener('click', openExport);
    $('#btn-undo', v).addEventListener('click', () => History.undo());
    paintUndo();
  }
  $('#song-count').textContent = n ? n.toLocaleString() : '';
  const q = $('#q', v);
  if (q.value !== UI.query) q.value = UI.query;
  $('#search').classList.toggle('has', !!UI.query);
  q.placeholder = n ? `Search ${n.toLocaleString()} songs` : 'Search';
  const list = UI.query.trim() ? S.songs.filter(makeFilter(UI.query)) : S.songs;
  const ul = $('#song-list', v);
  const upTo = focusId ? list.findIndex(s => s.id === focusId) + 20 : 0;
  mountList(ul, list, upTo);
  const empty = $('#song-empty', v);
  if (!n) {
    empty.innerHTML = `<div class="empty"><strong>No songs yet</strong>Tap + to add your first song.</div>`;
  } else if (!list.length) {
    empty.innerHTML = `<div class="empty">Nothing matches “${esc(UI.query)}”.</div>`;
  } else empty.innerHTML = '';
  if (focusId) {
    const el = $(`.row-wrap[data-id="${CSS.escape(focusId)}"] .row`, v);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.animate([{ background: 'var(--fill)' }, { background: 'var(--bg)' }], { duration: 1400, easing: 'ease-out' });
    }
  }
}

/* swipe to reveal Edit / Delete */
let openRow = null;
const REVEAL = 152;
function closeOpenRow() {
  if (!openRow) return;
  openRow.classList.add('anim');
  openRow.style.transform = '';
  openRow = null;
}
function bindSwipe(ul) {
  if (ul.dataset.swipe) return;
  ul.dataset.swipe = '1';
  let st = null;
  ul.addEventListener('pointerdown', e => {
    const row = e.target.closest('.row');
    if (!row || e.button) return;
    st = { row, x: e.clientX, y: e.clientY, base: row === openRow ? -REVEAL : 0, mode: null, id: e.pointerId, onArt: !!e.target.closest('.art') };
  });
  ul.addEventListener('pointermove', e => {
    if (!st || e.pointerId !== st.id) return;
    const dx = e.clientX - st.x, dy = e.clientY - st.y;
    if (!st.mode) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        st.mode = 'swipe';
        if (openRow && openRow !== st.row) closeOpenRow();
        st.row.classList.remove('anim');
        try { st.row.setPointerCapture(e.pointerId); } catch (_) {}
      } else if (Math.abs(dy) > 8) { st.mode = 'scroll'; }
    }
    if (st.mode === 'swipe') {
      const x = Math.max(-REVEAL - 30, Math.min(0, st.base + dx));
      st.row.style.transform = `translateX(${x}px)`;
      st.cur = x;
    }
  });
  const end = e => {
    if (!st || e.pointerId !== st.id) return;
    const s = st; st = null;
    if (s.mode === 'swipe') {
      s.row.classList.add('anim');
      if ((s.cur || 0) < -60) { s.row.style.transform = `translateX(${-REVEAL}px)`; openRow = s.row; }
      else { s.row.style.transform = ''; if (openRow === s.row) openRow = null; }
    } else if (!s.mode && e.type === 'pointerup') {
      if (openRow) { closeOpenRow(); return; }
      const id = s.row.closest('.row-wrap').dataset.id;
      const song = S.songs.find(x => x.id === id);
      if (song && s.onArt) openMusic(song);
      else if (song) openEditor(song);
    }
  };
  ul.addEventListener('pointerup', end);
  ul.addEventListener('pointercancel', end);
  ul.addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('.row-wrap').dataset.id;
    const song = S.songs.find(x => x.id === id);
    closeOpenRow();
    if (!song) return;
    if (b.dataset.act === 'edit') openEditor(song);
    else deleteSong(song);
  });
}
document.addEventListener('scroll', () => { if (openRow) closeOpenRow(); }, { passive: true });

function deleteSong(song) {
  const at = S.songs.indexOf(song);
  if (at < 0) return;
  History.push(`Deleted “${song.title}”`);
  S.songs.splice(at, 1);
  save();
  rerenderCurrent();
  toast(`Deleted “${song.title}”`, 'Undo', () => History.undo());
}

/* =============== artists / albums =============== */
function renderGroups(kind) {
  const v = $('#v-' + kind);
  const label = kind === 'artists' ? 'Artists' : 'Albums';
  const rows = groupRank(S.songs, kind === 'artists' ? artistKeys : albumKeys);
  const det = UI.detail[kind] && rows.find(r => r.key === UI.detail[kind]);
  if (det) { v.dataset.mode = 'detail'; return renderDetail(v, kind, det, rows.indexOf(det) + 1); }
  UI.detail[kind] = null;
  UI.gq = UI.gq || {};
  if (v.dataset.mode !== 'list') {
    v.dataset.mode = 'list';
    v.innerHTML = `
      <header class="head">
        <div class="head-row"><h1 class="title">${label}<small class="num" data-count></small></h1></div>
        <div class="search" data-search><input type="search" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><button class="clear" aria-label="Clear search">${ICON.x}</button></div>
        <div class="head-rule"></div>
      </header>
      <div class="list" data-list></div>
      <div data-empty></div>`;
    const inp = $('[data-search] input', v);
    inp.value = UI.gq[kind] || '';
    const run = debounce(() => { UI.gq[kind] = inp.value; renderGroups(kind); }, 120);
    inp.addEventListener('input', () => { $('[data-search]', v).classList.toggle('has', !!inp.value); run(); });
    $('[data-search] .clear', v).addEventListener('click', () => { inp.value = ''; UI.gq[kind] = ''; $('[data-search]', v).classList.remove('has'); renderGroups(kind); inp.blur(); });
    $('[data-list]', v).addEventListener('click', e => {
      const b = e.target.closest('.grow');
      if (!b) return;
      UI.scroll[kind + '-list'] = window.scrollY;
      UI.detail[kind] = b.dataset.key;
      renderGroups(kind);
      window.scrollTo(0, 0);
    });
  }
  const withArt = kind === 'albums';
  const q = UI.gq[kind] || '';
  const inp = $('[data-search] input', v);
  if (inp.value !== q) inp.value = q;
  $('[data-search]', v).classList.toggle('has', !!q);
  inp.placeholder = rows.length ? `Search ${rows.length.toLocaleString()} ${label.toLowerCase()}` : 'Search';
  $('[data-count]', v).textContent = rows.length ? rows.length.toLocaleString() : '';
  // match name, album artist, year and genres; every word must match
  const words = norm(q).split(' ').filter(Boolean);
  const hay = g => {
    if (!g._hay) {
      const info = withArt ? albumInfo(g.songs) : null;
      g._hay = ' ' + norm([g.name, g.sub, info && info.year, ...(info ? info.genres : [])].join(' ')) + ' ';
    }
    return g._hay;
  };
  const shown = words.length ? rows.map((g, i) => ({ g, i })).filter(({ g }) => words.every(w => hay(g).includes(w))) : rows.map((g, i) => ({ g, i }));
  $('[data-list]', v).innerHTML = shown.map(({ g, i }) => {
    const info = withArt ? albumInfo(g.songs) : null;
    return `<button class="grow ${withArt ? 'grow-art' : ''}" data-key="${esc(g.key)}">
        <span class="rank">${i + 1}</span>
        ${withArt ? artHTML(g.art) : ''}
        <div class="meta"><div class="t">${esc(g.name)}</div>
          <div class="a">${withArt ? esc(g.sub) + ', ' + (info.year ? info.year + ', ' : '') : ''}${g.n} ${g.n === 1 ? 'song' : 'songs'}, average ${fmt(g.avg)}</div></div>
        <span class="score">${fmt(g.shown)}</span>
      </button>`;
  }).join('');
  $('[data-empty]', v).innerHTML = !rows.length
    ? `<div class="empty">${kind === 'albums' ? 'Albums appear once songs have an album.' : 'Artists appear once you add songs.'}</div>`
    : !shown.length ? `<div class="empty">Nothing matches “${esc(q)}”.</div>` : '';
}
function renderDetail(v, kind, g, rank) {
  const label = kind === 'artists' ? 'Artists' : 'Albums';
  const songs = S.songs.filter(s => g.songs.includes(s));
  const isAlbum = kind === 'albums';
  const info = isAlbum ? albumInfo(songs) : null;
  v.innerHTML = `
    <header class="head">
      <div class="head-row"><button class="back" id="det-back">${ICON.back}${label}</button><span style="flex:1"></span><button class="head-text" id="det-edit">Edit</button></div>
      <h1 class="title" style="font-size:${g.name.length > 22 ? 24 : 30}px">${esc(g.name)}</h1>
      ${g.sub ? `<div class="hint" style="font-size:15px">${esc(g.sub)}${info && info.year ? ', ' + info.year : ''}</div>` : ''}
      ${info && info.genres.length ? `<div class="hint">${esc(info.genres.join(', '))}</div>` : ''}
      <div class="facts">
        <div><b>${rank}</b>Rank</div>
        <div><b>${fmt(g.shown)}</b>Rating</div>
        <div><b>${fmt(g.avg)}</b>Average</div>
        <div><b>${g.n}</b>${g.n === 1 ? 'Song' : 'Songs'}</div>
      </div>
      <div class="head-rule"></div>
    </header>
    <div id="det-body"></div>`;
  const body = $('#det-body', v);
  if (isAlbum) {
    body.innerHTML = '<ul class="list"></ul>';
    mountList($('ul', body), songs);
  } else {
    // an artist's songs grouped under their albums, best-rated album first
    const albRows = new Map(groupRank(S.songs, albumKeys).map(r => [r.key, r]));
    const groups = new Map();
    songs.forEach(s => {
      const k = s.album ? albumKeys(s)[0].k : '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    });
    const order = [...groups.keys()].sort((a, b) => {
      if (!a) return 1; if (!b) return -1;
      return (albRows.get(b) ? albRows.get(b).rating : 0) - (albRows.get(a) ? albRows.get(a).rating : 0);
    });
    body.innerHTML = order.map((k, i) => {
      const r = albRows.get(k), list = groups.get(k), info = albumInfo(list);
      return `<div class="sec-head">${k
        ? `<button class="sec-link" data-alb="${esc(k)}"><span class="t">${esc(list[0].album)}</span><span class="a">${info.year ? info.year + ', ' : ''}${list.length} ${list.length === 1 ? 'song' : 'songs'}</span></button><span class="score">${r ? fmt(r.shown) : ''}</span>`
        : `<span class="sec-plain">No album</span>`}</div><ul class="list" data-sec="${i}"></ul>`;
    }).join('');
    order.forEach((k, i) => mountList($(`[data-sec="${i}"]`, body), groups.get(k)));
    $$('.sec-link', body).forEach(b => b.addEventListener('click', () => {
      UI.detail.albums = b.dataset.alb;
      $('#v-albums').dataset.mode = '';
      showTab('albums');
      window.scrollTo(0, 0);
    }));
  }
  $('#det-edit', v).addEventListener('click', () => isAlbum ? openAlbumEditor(g, songs) : openArtistEditor(g, songs));
  $('#det-back', v).addEventListener('click', () => {
    UI.detail[kind] = null;
    renderGroups(kind);
    window.scrollTo(0, UI.scroll[kind + '-list'] || 0);
  });
}

/* most common year and genres across an album's songs */
function albumInfo(songs) {
  const yc = new Map(), gc = new Map();
  songs.forEach(s => {
    if (s.year) yc.set(s.year, (yc.get(s.year) || 0) + 1);
    s.genres.forEach(x => { const k = norm(x); if (!gc.has(k)) gc.set(k, { name: x, n: 0 }); gc.get(k).n++; });
  });
  const year = [...yc.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  return {
    year: year ? year[0] : null,
    mixedYears: yc.size > 1,
    genres: [...gc.values()].sort((a, b) => b.n - a.n).map(x => x.name)
  };
}
function openAlbumEditor(g, songs) {
  const info = albumInfo(songs);
  const genres = info.genres.slice();
  const who = credits(songs[0])[0] || '';
  const covers = [...new Set(songs.map(s => s.art).filter(Boolean))];
  let pickedArt = null;
  const el = openSheet(`
    <div class="sheet-bar"><button id="al-cancel">Cancel</button><h3>Edit album</h3><button class="primary" id="al-save">Save</button></div>
    <div class="sheet-body">
      <p class="ties-intro">Changes apply to all ${songs.length} ${songs.length === 1 ? 'song' : 'songs'} on this album${g.sub ? ' by ' + esc(g.sub) : ''}.</p>
      <div class="field"><label for="al-title">Title</label>
        <input class="plain" id="al-title" autocomplete="off" spellcheck="false" value="${esc(g.name)}">
        <div class="hint" id="al-merge" hidden></div>
      </div>
      <div class="field"><label for="al-year">Year</label>
        <input class="plain num" id="al-year" inputmode="numeric" maxlength="4" placeholder="Year" value="${info.year || ''}">
        ${info.mixedYears ? `<div class="hint">These songs currently have different years. Saving sets them all to this one.</div>` : ''}
      </div>
      <div class="field"><label>Genres</label><div id="al-genres"></div></div>
      <div class="field"><label>Cover</label><div class="cover-status" id="al-cover-status">Tap a cover to use it for every song.</div><div class="cover-opts" id="al-covers"></div></div>
    </div>`);
  const title = $('#al-title', el), year = $('#al-year', el);
  const paintCovers = list => {
    const box = $('#al-covers', el);
    box.innerHTML = list.map((u, i) => `<button type="button" data-i="${i}" class="${(pickedArt || covers[0]) === u ? 'on' : ''}"><img src="${esc(thumb(u, 150))}" alt=""></button>`).join('');
    $$('button', box).forEach(b => b.addEventListener('click', () => {
      pickedArt = list[+b.dataset.i];
      $$('button', box).forEach(x => x.classList.toggle('on', x === b));
    }));
  };
  paintCovers(covers);
  // more covers for this album from Deezer
  Deezer.call(`search/album?limit=12&q=${encodeURIComponent(`artist:"${who}" album:"${cleanAlbum(g.name).replace(/"/g, '')}"`)}`).then(d => {
    const extra = (d.data || []).filter(a => norm((a.artist && a.artist.name) || '').includes(norm(who))).map(a => a.cover_xl || a.cover_big).filter(Boolean);
    const all = [...new Set([...covers, ...extra])].slice(0, 10);
    if (all.length) paintCovers(all);
    else $('#al-cover-status', el).textContent = 'No covers found for this album.';
  }).catch(() => {});
  title.addEventListener('input', () => {
    const k = norm(title.value) + '|' + norm(who);
    const other = groupRank(S.songs, albumKeys).find(r => r.key === k && r.key !== g.key);
    const m = $('#al-merge', el);
    m.hidden = !other;
    if (other) m.textContent = `You already have “${other.name}” by ${other.sub} (${other.n} ${other.n === 1 ? 'song' : 'songs'}). Saving merges the two.`;
  });
  year.addEventListener('input', () => { year.value = year.value.replace(/\D/g, '').slice(0, 4); });
  const box = chipInput($('#al-genres', el), {
    items: genres, placeholder: 'Add genre', label: x => x, make: v => v,
    suggest: (q, items) => {
      const n = norm(q); if (!n) return [];
      const have = new Set(items.map(norm));
      return libGenres().filter(x => !have.has(norm(x.name)) && norm(x.name).includes(n)).map(x => ({ text: x.name, item: x.name }));
    },
    onChange: () => {},
    onChipTap: i => { genres.splice(i, 1); box.render(); }
  });
  $('#al-cancel', el).addEventListener('click', () => closeSheet());
  $('#al-save', el).addEventListener('click', () => {
    const newTitle = title.value.trim();
    if (!newTitle) { title.focus(); return; }
    const pend = box.pending();
    if (pend && !genres.some(x => norm(x) === norm(pend))) genres.push(pend);
    const y = parseInt(year.value, 10);
    if (year.value && !(y >= 1000 && y <= 2999)) { year.focus(); return; }
    History.push(`Edited album “${g.name}”`);
    songs.forEach(s => {
      const live = S.songs.find(x => x.id === s.id);
      if (!live) return;
      live.album = newTitle;
      live.year = year.value ? y : null;
      live.genres = genres.slice();
      if (pickedArt) live.art = pickedArt;
      live.vk = vkey(live);  // your edit wins over future lookups
      delete Details.proposals[live.id];
    });
    Details.persist();
    save(true);
    closeSheet();
    UI.detail.albums = norm(newTitle) + '|' + norm(who);
    renderGroups('albums');
    toast(`Updated ${songs.length} ${songs.length === 1 ? 'song' : 'songs'}`, 'Undo', () => History.undo());
  });
}

/* rename or merge an artist, and set who their songs count toward */
function openArtistEditor(g, songs) {
  const key = g.key;
  const direct = [];
  songs.forEach(s => s.artists.forEach(a => { if (norm(a.name) === key) direct.push(a); }));
  const credit = direct.map(a => a.credit).find(Boolean) || '';
  const el = openSheet(`
    <div class="sheet-bar"><button id="ar-cancel">Cancel</button><h3>Edit artist</h3><button class="primary" id="ar-save">Save</button></div>
    <div class="sheet-body">
      <p class="ties-intro">Changes apply to all ${songs.length} ${songs.length === 1 ? 'song' : 'songs'} credited to ${esc(g.name)}.</p>
      <div class="field"><label for="ar-name">Name</label>
        <input class="plain" id="ar-name" autocomplete="off" spellcheck="false" value="${esc(g.name)}">
        <div class="hint" id="ar-merge" hidden></div>
      </div>
      ${direct.length ? `<div class="field"><label for="ar-credit">Counts toward</label>
        <input class="plain" id="ar-credit" autocomplete="off" spellcheck="false" placeholder="Themselves" value="${esc(credit)}">
        <div class="hint">For a band name that should count toward one person, like Prince &amp; The Revolution toward Prince.</div>
      </div>` : ''}
    </div>`);
  const name = $('#ar-name', el), cr = $('#ar-credit', el);
  const others = groupRank(S.songs, artistKeys);
  name.addEventListener('input', () => {
    const other = others.find(r => r.key === norm(name.value) && r.key !== key);
    const m = $('#ar-merge', el);
    m.hidden = !other;
    if (other) m.textContent = `You already have ${other.name} (${other.n} ${other.n === 1 ? 'song' : 'songs'}). Saving merges the two.`;
  });
  $('#ar-cancel', el).addEventListener('click', () => closeSheet());
  $('#ar-save', el).addEventListener('click', () => {
    const newName = name.value.trim();
    if (!newName) { name.focus(); return; }
    const existing = others.find(r => r.key === norm(newName));
    const finalName = existing ? existing.name : newName;  // merging adopts the existing spelling
    const newCredit = cr ? cr.value.trim() : null;
    History.push(`Edited artist “${g.name}”`);
    songs.forEach(s => {
      const live = S.songs.find(x => x.id === s.id);
      if (!live) return;
      live.artists.forEach(a => {
        if (norm(a.name) === key) {
          a.name = finalName;
          if (newCredit !== null) a.credit = newCredit && norm(newCredit) !== norm(finalName) ? newCredit : '';
        } else if (norm(a.credit) === key) {
          a.credit = norm(a.name) === norm(finalName) ? '' : finalName;
        }
      });
      // a merge can leave the same artist twice on one song
      const seen = new Set();
      live.artists = live.artists.filter(a => { const k = norm(a.name); if (seen.has(k)) return false; seen.add(k); return true; });
      live.vk = vkey(live);
    });
    save(true);
    closeSheet();
    const first = songs[0] && S.songs.find(x => x.id === songs[0].id);
    const a = first && first.artists.find(x => norm(x.name) === norm(finalName) || norm(x.credit) === norm(finalName));
    UI.detail.artists = a ? norm(a.credit || a.name) : norm(finalName);
    renderGroups('artists');
    toast(`Updated ${songs.length} ${songs.length === 1 ? 'song' : 'songs'}`, 'Undo', () => History.undo());
  });
}

/* =============== stats =============== */
const statOpen = new Set();
function renderStats() {
  const v = $('#v-stats');
  const songs = S.songs;
  const n = songs.length;
  if (!n) {
    v.innerHTML = `<header class="head"><div class="head-row"><h1 class="title">Stats</h1></div><div class="head-rule"></div></header><div class="empty">Stats appear once you add songs.</div>`;
    return;
  }
  const scores = songs.map(s => s.score).sort((a, b) => a - b);
  const mean = scores.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? scores[(n - 1) / 2] : (scores[n / 2 - 1] + scores[n / 2]) / 2;
  const artists = groupRank(songs, artistKeys).length;

  const groups = (keyFn, sortFn) => {
    const m = new Map();
    songs.forEach(s => keyFn(s).forEach(k => {
      if (!m.has(k)) m.set(k, { k, n: 0, t: 0 });
      const g = m.get(k); g.n++; g.t += s.score;
    }));
    return Array.from(m.values()).sort(sortFn);
  };
  const bars = (rows, max, opts) => rows.map(r => {
    const open = opts.expand && statOpen.has(opts.id + r.k);
    const subs = open ? opts.expand(r.k) : [];
    const subMax = subs.reduce((a, b) => Math.max(a, b.n), 0);
    return `<button class="bar-row" data-stat="${opts.id}" data-k="${esc(r.k)}">
        <span class="lbl">${esc(opts.label(r.k))}</span><span class="bar"><i style="width:${(r.n / max * 100).toFixed(1)}%"></i></span>
        <span class="n">${r.n}</span><span class="avg">${fmt(r.t / r.n)}</span></button>` +
      subs.map(sr => `<button class="bar-row sub" data-filter="${esc(opts.filter(sr.k))}">
        <span class="lbl">${esc(opts.subLabel(sr.k))}</span><span class="bar"><i style="width:${(sr.n / subMax * 100).toFixed(1)}%"></i></span>
        <span class="n">${sr.n}</span><span class="avg">${fmt(sr.t / sr.n)}</span></button>`).join('');
  }).join('');
  const cols = first => `<div class="cols"><span>${first}</span><span></span><span>Songs</span><span>Avg</span></div>`;

  const dist = groups(s => [String(Math.floor(s.score + 1e-6))], (a, b) => b.k - a.k);
  const distMax = Math.max(...dist.map(r => r.n));
  const subDist = k => groups(s => Math.floor(s.score + 1e-6) === +k ? [(Math.floor(s.score * 10 + 1e-6) / 10).toFixed(1)] : [], (a, b) => b.k - a.k);

  const dec = groups(s => s.year ? [String(Math.floor(s.year / 10) * 10)] : [], (a, b) => b.k - a.k);
  const noYear = songs.filter(s => !s.year).length;
  const decMax = Math.max(1, ...dec.map(r => r.n));
  const subDec = k => groups(s => s.year && Math.floor(s.year / 10) * 10 === +k ? [String(s.year)] : [], (a, b) => b.k - a.k);

  const gen = groups(s => s.genres.map(g => g), (a, b) => b.n - a.n || a.k.localeCompare(b.k));
  const noGenre = songs.filter(s => !s.genres.length).length;
  const genMax = Math.max(1, ...gen.map(r => r.n));

  v.innerHTML = `
    <header class="head"><div class="head-row"><h1 class="title">Stats</h1></div><div class="head-rule"></div></header>
    <div class="totals">
      <div><b>${n.toLocaleString()}</b>Songs</div>
      <div><b>${artists.toLocaleString()}</b>Artists</div>
      <div><b>${fmt(mean)}</b>Average</div>
      <div><b>${fmt(median)}</b>Median</div>
    </div>
    <div class="section"><h2>Scores</h2>${cols('Score')}
      ${bars(dist, distMax, { id: 'd', label: k => k === '10' ? '10.00' : `${k}.00 to ${k}.99`, expand: subDist, subLabel: k => k, filter: k => 'score:' + k })}
    </div>
    <div class="section"><h2>Decades</h2>${dec.length ? cols('Decade') : ''}
      ${bars(dec, decMax, { id: 'y', label: k => k + 's', expand: subDec, subLabel: k => k, filter: k => k })}
      ${noYear ? `<div class="hint">${noYear.toLocaleString()} ${noYear === 1 ? 'song has' : 'songs have'} no year.</div>` : ''}
    </div>
    <div class="section"><h2>Genres</h2>${gen.length ? cols('Genre') : ''}
      ${gen.map(r => `<button class="bar-row" data-filter="${esc('"' + r.k + '"')}">
        <span class="lbl">${esc(r.k)}</span><span class="bar"><i style="width:${(r.n / genMax * 100).toFixed(1)}%"></i></span>
        <span class="n">${r.n}</span><span class="avg">${fmt(r.t / r.n)}</span></button>`).join('')}
      ${noGenre ? `<div class="hint">${noGenre.toLocaleString()} ${noGenre === 1 ? 'song has' : 'songs have'} no genre.</div>` : ''}
    </div>
    ${Details.job ? `<div class="section fine">Looking up albums, years, genres and covers: ${Details.job.done.toLocaleString()} of ${Details.job.total.toLocaleString()}. This runs while the app is open.</div>` : ''}
    <div style="height:24px"></div>`;
  $$('[data-stat]', v).forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.stat + b.dataset.k;
    statOpen.has(id) ? statOpen.delete(id) : statOpen.add(id);
    const y = window.scrollY; renderStats(); window.scrollTo(0, y);
  }));
  $$('[data-filter]', v).forEach(b => b.addEventListener('click', () => {
    UI.query = b.dataset.filter;
    showTab('songs');
    window.scrollTo(0, 0);
  }));
}

/* =============== sheets =============== */
let sheetEl = null;
function openSheet(html, { small = false, onClose } = {}) {
  closeSheet(true);
  const root = $('#sheet-root');
  root.innerHTML = `<div class="sheet-scrim"></div><div class="sheet ${small ? 'small' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  sheetEl = $('.sheet', root);
  sheetEl._onClose = onClose;
  $('.sheet-scrim', root).addEventListener('click', () => closeSheet());
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('open')));
  document.body.style.overflow = 'hidden';
  return sheetEl;
}
function closeSheet(instant) {
  const root = $('#sheet-root');
  if (!sheetEl) return;
  const el = sheetEl; sheetEl = null;
  if (el._onClose) el._onClose();
  document.body.style.overflow = '';
  if (instant) { root.innerHTML = ''; root.classList.remove('open'); return; }
  root.classList.remove('open');
  setTimeout(() => { if (!sheetEl) root.innerHTML = ''; }, 320);
}

let toastTimer = null;
function toast(msg, actLabel, act) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${actLabel ? `<button>${esc(actLabel)}</button>` : ''}`;
  if (actLabel) $('button', t).addEventListener('click', () => { t.classList.remove('on'); act(); });
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), actLabel ? 6000 : 3000);
}

/* chip input: artists and genres */
function chipInput(host, { items, placeholder, label, suggest, onChange, onChipTap, selected, make = v => ({ name: v, credit: '' }) }) {
  const render = () => {
    host.innerHTML = `<div class="chips">${items.map((it, i) =>
      `<button type="button" class="chip ${selected && selected() === i ? 'sel' : ''}" data-i="${i}">${esc(label(it))}${it.credit ? `<span class="via">for ${esc(it.credit)}</span>` : ''}</button>`).join('')}
      <input type="text" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="${items.length ? '' : esc(placeholder)}"></div>
      <ul class="suggest text" hidden></ul>`;
    const inp = $('input', host), sug = $('.suggest', host);
    $$('.chip', host).forEach(c => c.addEventListener('click', () => onChipTap(+c.dataset.i)));
    const add = it => {
      if (!it || !label(it).trim()) return;
      if (items.some(x => norm(label(x)) === norm(label(it)))) { inp.value = ''; return; }
      items.push(it); onChange(); render(); $('input', host).focus();
    };
    const showSug = () => {
      const opts = suggest(inp.value, items).slice(0, 6);
      sug.hidden = !opts.length || !inp.value.trim();
      sug.innerHTML = opts.map((o, i) => `<li><button type="button" data-i="${i}">${esc(o.text)}${o.note ? `<span>${esc(o.note)}</span>` : ''}</button></li>`).join('');
      $$('button', sug).forEach(b => b.addEventListener('pointerdown', e => { e.preventDefault(); add(opts[+b.dataset.i].item); }));
    };
    inp.addEventListener('input', () => {
      if (/,$/.test(inp.value)) { const v = inp.value.slice(0, -1).trim(); inp.value = ''; addTyped(v); return; }
      showSug();
    });
    const addTyped = v => {
      if (!v) return;
      const exact = suggest(v, items).find(o => norm(o.text) === norm(v));
      add(exact ? exact.item : make(v));
    };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); const v = inp.value.trim(); inp.value = ''; sug.hidden = true; addTyped(v); }
      else if (e.key === 'Backspace' && !inp.value && items.length) { items.pop(); onChange(); render(); $('input', host).focus(); }
    });
    inp.addEventListener('blur', () => { const v = inp.value.trim(); sug.hidden = true; if (v) { inp.value = ''; addTyped(v); } });
  };
  render();
  return { render, pending: () => $('input', host).value.trim() };
}

/* =============== add / edit sheet =============== */
function openEditor(song, prefill) {
  const editing = !!song;
  const d = song
    ? { title: song.title, artists: song.artists.map(a => ({ ...a })), album: song.album, year: song.year || '', genres: song.genres.slice(), art: song.art, score: fmt(song.score), am: song.am || '' }
    : { title: '', artists: [], album: '', year: '', genres: [], art: '', score: '', am: '', ...(prefill || {}) };
  let selChip = -1;
  let coverKey = '';

  const el = openSheet(`
    <div class="sheet-bar"><button id="ed-cancel">Cancel</button><h3>${editing ? 'Edit song' : 'Add song'}</h3><button class="primary" id="ed-save" disabled>${editing ? 'Save' : 'Add'}</button></div>
    <div class="sheet-body" id="ed-body">
      <div id="ed-form">
        ${editing ? '' : `<div class="paste-row"><button type="button" class="wide-btn ghost" id="ed-paste">Paste from Apple Music</button><button type="button" class="textbtn" id="ed-paste-help">How</button></div>`}
        <div class="field"><label for="ed-title">Title</label>
          <input class="plain" id="ed-title" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Song title" value="${esc(d.title)}">
          <ul class="suggest" id="ed-cat" hidden></ul>
          <div class="warn" id="ed-dupe" hidden></div>
        </div>
        <div class="field"><label>Artists</label><div id="ed-artists"></div><div id="ed-chip-panel"></div></div>
        <div class="field row2">
          <div><label for="ed-album">Album</label><input class="plain" id="ed-album" autocomplete="off" spellcheck="false" placeholder="Optional" value="${esc(d.album)}"></div>
          <div><label for="ed-year">Year</label><input class="plain num" id="ed-year" inputmode="numeric" maxlength="4" placeholder="Year" value="${esc(d.year)}"></div>
        </div>
        <ul class="suggest text" id="ed-albums" hidden></ul>
        <div class="hint" id="ed-orig" hidden></div>
        <div class="field"><label>Genres</label><div id="ed-genres"></div></div>
        <div class="field"><label>Cover</label>
          <div class="cover"><div id="ed-art"></div><div><div class="cover-status" id="ed-cover-status"></div><div class="cover-opts" id="ed-cover-opts"></div></div></div>
          <div class="am-row"><button type="button" class="textbtn" id="ed-am">Open in Apple Music</button><span class="hint" id="ed-am-state"></span><button type="button" class="textbtn" id="ed-am-paste">Paste song link</button></div>
        </div>
        <div class="field score-field"><label for="ed-score">Score</label>
          <input class="big" id="ed-score" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${esc(d.score)}">
          <div class="hint" id="ed-place"></div>
        </div>
      </div>
      <div id="ed-ties" hidden></div>
    </div>`);

  const title = $('#ed-title', el), album = $('#ed-album', el), year = $('#ed-year', el), score = $('#ed-score', el);
  const saveBtn = $('#ed-save', el);
  $('#ed-cancel', el).addEventListener('click', () => closeSheet());
  $('#ed-am', el).addEventListener('click', () => openMusic({ title: d.title, artists: d.artists, am: d.am }));
  const paintAm = () => { $('#ed-am-state', el).textContent = d.am ? 'Exact song linked' : 'Opens a search'; };
  paintAm();
  const readClip = async () => { try { return await navigator.clipboard.readText(); } catch (e) { toast('Couldn’t read the clipboard. Long-press the title field and paste instead.'); return ''; } };
  $('#ed-am-paste', el).addEventListener('click', async () => {
    const o = parseShared(await readClip());
    if (!o || !o.am) { toast('No Apple Music song link on the clipboard'); return; }
    d.am = o.am; paintAm(); toast('Linked to the exact song');
  });
  async function applyShared(raw) {
    const o = parseShared(raw);
    if (!o) return false;
    const box = $('#ed-orig', el);
    box.hidden = false; box.textContent = 'Reading the song…';
    const dr = await sharedToDraft(o);
    if (!dr || dr.unresolved) {
      if (dr && dr.am) { d.am = dr.am; paintAm(); }
      box.textContent = 'Linked to the song in Apple Music, but Apple didn’t send its details here. Type the title and artist, or use the Shortcut (tap How).';
      title.focus();
      return true;
    }
    d.title = dr.title; title.value = dr.title;
    d.artists.splice(0, d.artists.length, ...dr.artists);
    if (dr.album) { d.album = dr.album; album.value = dr.album; }
    if (dr.year) { d.year = dr.year; year.value = dr.year; }
    if (dr.genres && dr.genres.length) d.genres.splice(0, d.genres.length, ...dr.genres);
    if (dr.art) d.art = dr.art;
    if (dr.am) d.am = dr.am;
    artistsBox.render(); genresBox.render(); renderArt(); paintAm(); validate();
    checkOriginal(); maybeCover();
    score.focus();
    return true;
  }
  if (!editing) {
    $('#ed-paste', el).addEventListener('click', async () => {
      const raw = await readClip();
      if (!raw) return;
      if (!(await applyShared(raw))) toast('No Apple Music song on the clipboard');
    });
    $('#ed-paste-help', el).addEventListener('click', openShareHelp);
  }

  const others = () => S.songs.filter(s => s !== song);
  const parsedScore = () => {
    const v = score.value.trim().replace(',', '.');
    if (!/^\d{1,2}(\.\d{0,2})?$/.test(v)) return null;
    const n = parseFloat(v);
    return n >= 0 && n <= 10 ? r2(n) : null;
  };
  const credNames = () => d.artists.map(a => a.credit || a.name);

  function validate() {
    const ok = d.title.trim() && d.artists.length && parsedScore() != null;
    saveBtn.disabled = !ok;
    // placement preview
    const sc = parsedScore();
    const place = $('#ed-place', el);
    if (sc == null) { place.textContent = score.value.trim() ? 'Use a score from 0.00 to 10.00.' : ''; }
    else {
      const o = others();
      const above = o.filter(s => key2(s.score) > key2(sc)).length;
      const ties = o.filter(s => key2(s.score) === key2(sc)).length;
      const keep = editing && key2(sc) === key2(song.score);
      if (keep) place.textContent = `Stays at #${rankOf(song.id)} of ${S.songs.length.toLocaleString()}.`;
      else if (ties) place.textContent = `Ties ${ties} ${ties === 1 ? 'song' : 'songs'} at ${fmt(sc)}. You’ll pick its place next.`;
      else place.textContent = `Lands at #${above + 1} of ${(o.length + 1).toLocaleString()}.`;
    }
    // duplicate warning
    const dupe = $('#ed-dupe', el);
    const t = norm(d.title), cs = credNames().map(norm);
    const hit = t && others().find(s => {
      const st = norm(s.title);
      const same = st === t || (t.length >= 6 && lev(st, t) <= 1);
      if (!same) return false;
      return !cs.length || credits(s).map(norm).some(c => cs.includes(c));
    });
    dupe.hidden = !hit;
    if (hit) dupe.textContent = `Already ranked: #${rankOf(hit.id)} ${hit.title} by ${displayArtists(hit)}`;
  }

  /* artists */
  const artistsBox = chipInput($('#ed-artists', el), {
    items: d.artists,
    placeholder: 'Add artist',
    label: a => a.name,
    selected: () => selChip,
    suggest: (q, items) => {
      const n = norm(q); if (!n) return [];
      const have = new Set(items.map(i => norm(i.name)));
      return libArtists().filter(a => !have.has(norm(a.name)) && norm(a.name).includes(n))
        .sort((a, b) => (norm(b.name).startsWith(n) - norm(a.name).startsWith(n)) || b.n - a.n)
        .map(a => ({ text: a.name, note: a.credit ? `for ${a.credit}` : '', item: { name: a.name, credit: a.credit } }));
    },
    onChange: () => { selChip = -1; renderChipPanel(); validate(); maybeCover(); },
    onChipTap: i => { selChip = selChip === i ? -1 : i; artistsBox.render(); renderChipPanel(); }
  });
  function renderChipPanel() {
    const p = $('#ed-chip-panel', el);
    const a = d.artists[selChip];
    if (!a) { p.innerHTML = ''; return; }
    p.innerHTML = `<div class="chip-panel">
      <label for="ed-credit">Counts toward</label>
      <input id="ed-credit" autocomplete="off" spellcheck="false" placeholder="${esc(a.name)}" value="${esc(a.credit)}">
      <div class="acts"><button type="button" class="rm">Remove ${esc(a.name)}</button><button type="button" class="ok">Done</button></div></div>`;
    const ci = $('#ed-credit', p);
    const commit = () => { a.credit = ci.value.trim() && norm(ci.value) !== norm(a.name) ? ci.value.trim() : ''; };
    ci.addEventListener('input', commit);
    $('.rm', p).addEventListener('click', () => { d.artists.splice(selChip, 1); selChip = -1; artistsBox.render(); renderChipPanel(); validate(); });
    $('.ok', p).addEventListener('click', () => { commit(); selChip = -1; artistsBox.render(); renderChipPanel(); validate(); });
  }

  /* genres */
  const genresBox = chipInput($('#ed-genres', el), {
    items: d.genres,
    placeholder: 'Add genre',
    label: g => g,
    suggest: (q, items) => {
      const n = norm(q); if (!n) return [];
      const have = new Set(items.map(norm));
      return libGenres().filter(g => !have.has(norm(g.name)) && norm(g.name).includes(n)).map(g => ({ text: g.name, item: g.name }));
    },
    make: v => v,
    onChange: () => {},
    onChipTap: i => { d.genres.splice(i, 1); genresBox.render(); }
  });
  // genre chips store plain strings
  const fixGenres = () => { for (let i = 0; i < d.genres.length; i++) if (typeof d.genres[i] === 'object') d.genres[i] = d.genres[i].name; };

  /* title + catalog suggestions */
  const cat = $('#ed-cat', el);
  let catSeq = 0;
  const lookup = debounce(async () => {
    const q = title.value.trim();
    if (q.length < 2 || document.activeElement !== title) { cat.hidden = true; return; }
    const seq = ++catSeq;
    try {
      const res = await uiSearch(q + (d.artists[0] ? ' ' + d.artists[0].name : ''), 8);
      if (seq !== catSeq || document.activeElement !== title) return;
      const opts = res.map(fromCatalog).filter((o, i, a) => a.findIndex(x => norm(x.title + x.artists.map(z => z.name).join()) === norm(o.title + o.artists.map(z => z.name).join())) === i).slice(0, 6);
      cat.innerHTML = opts.map((o, i) => `<li><button type="button" data-i="${i}">${artHTML(o.art)}<div><div class="t">${esc(o.title)}</div><div class="a">${esc(joinNames(o.artists.map(a => a.name)))}${o.album ? ', ' + esc(o.album) : ''}${o.year ? ' (' + o.year + ')' : ''}</div></div></button></li>`).join('');
      cat.hidden = !opts.length;
      $$('button', cat).forEach(b => b.addEventListener('pointerdown', e => {
        e.preventDefault();
        applyCatalog(opts[+b.dataset.i]);
      }));
    } catch (e) { cat.hidden = true; }
  }, 350);
  function applyCatalog(o) {
    d.title = o.title; title.value = o.title;
    // match catalog names to names already in the library (keeps credits consistent)
    const lib = libArtists();
    d.artists.splice(0, d.artists.length, ...o.artists.map(a => lib.find(x => norm(x.name) === norm(a.name)) || a).map(a => ({ name: a.name, credit: a.credit || '' })));
    if (o.album) { d.album = o.album; album.value = o.album; }
    if (o.year) { d.year = o.year; year.value = o.year; }
    if (o.genres.length) { const libG = libGenres(); d.genres.splice(0, d.genres.length, ...o.genres.map(g => (libG.find(x => norm(x.name) === norm(g)) || { name: g }).name)); }
    if (o.art) { d.art = o.art; }
    if (o.am) d.am = o.am;
    checkOriginal();
    cat.hidden = true;
    artistsBox.render(); genresBox.render(); renderArt();
    coverKey = norm(d.title + '|' + (d.artists[0] && d.artists[0].name));
    $('#ed-cover-status', el).textContent = '';
    $('#ed-cover-opts', el).innerHTML = '';
    validate();
    title.blur();
    if (!score.value) score.focus();
  }
  let origSeq = 0;
  async function checkOriginal() {
    const box = $('#ed-orig', el);
    if (!d.title.trim() || !d.artists.length) return;
    const seq = ++origSeq;
    box.hidden = false; box.textContent = 'Checking the original release…';
    try {
      const r = await resolveSong({ title: d.title, artists: d.artists.map(a => ({ ...a })), album: '', year: null, genres: [] });
      if (seq !== origSeq) return;
      if (!d.genres.length && r.genres.length) { d.genres.push(...r.genres); genresBox.render(); }
      if (!r.album) { box.hidden = true; return; }
      const differs = norm(cleanAlbum(r.album)) !== norm(cleanAlbum(d.album)) || (r.year && r.year !== +d.year);
      const use = () => {
        d.album = r.album; album.value = r.album;
        if (r.year) { d.year = r.year; year.value = r.year; }
        if (r.art) { d.art = r.art; renderArt(); }
        box.textContent = `Original release: ${r.album}${r.year ? ' (' + r.year + ')' : ''}. ${r.why}.`;
      };
      if (!differs) { box.textContent = `Original release confirmed. ${r.why}.`; return; }
      if (r.albumOK && r.yearOK) use();
      else {
        box.innerHTML = `Possibly first released on ${esc(r.album)}${r.year ? ' (' + r.year + ')' : ''}. ${esc(r.why)}. <button type="button" class="textbtn" id="ed-use">Use this</button>`;
        $('#ed-use', el).addEventListener('click', use);
      }
    } catch (e) { if (seq === origSeq) box.hidden = true; }
  }
  title.addEventListener('paste', e => {
    const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (/music\.apple\.com|\|.*\|.*\|/.test(t)) { e.preventDefault(); applyShared(t); }
  });
  title.addEventListener('input', () => { d.title = title.value; validate(); lookup(); });
  title.addEventListener('blur', () => { setTimeout(() => { cat.hidden = true; if (!d.album && d.artists.length) checkOriginal(); }, 200); maybeCover(); });

  /* album suggestions */
  const albSug = $('#ed-albums', el);
  const showAlbums = () => {
    const n = norm(album.value);
    const opts = libAlbums(credNames()).filter(a => !n || norm(a.name).includes(n)).filter(a => norm(a.name) !== n).slice(0, 6);
    albSug.hidden = !opts.length || document.activeElement !== album;
    albSug.innerHTML = opts.map((a, i) => `<li><button type="button" data-i="${i}">${esc(a.name)}${a.year ? `<span>${a.year}</span>` : ''}</button></li>`).join('');
    $$('button', albSug).forEach(b => b.addEventListener('pointerdown', e => {
      e.preventDefault();
      const a = opts[+b.dataset.i];
      d.album = a.name; album.value = a.name;
      if (a.year) { d.year = a.year; year.value = a.year; }
      if (a.genres.size) { d.genres.splice(0, d.genres.length, ...a.genres); genresBox.render(); }
      if (!d.art && a.art) { d.art = a.art; renderArt(); }
      albSug.hidden = true; album.blur();
    }));
  };
  album.addEventListener('focus', showAlbums);
  album.addEventListener('input', () => { d.album = album.value; showAlbums(); });
  album.addEventListener('blur', () => setTimeout(() => { albSug.hidden = true; }, 150));
  year.addEventListener('input', () => { year.value = year.value.replace(/\D/g, '').slice(0, 4); d.year = year.value; });
  score.addEventListener('input', validate);
  score.addEventListener('keydown', e => { if (e.key === 'Enter' && !saveBtn.disabled) saveBtn.click(); });

  /* cover: matches are offered, never applied without a tap */
  function renderArt() {
    $('#ed-art', el).innerHTML = artHTML(d.art);
  }
  async function findCovers(force) {
    const first = d.artists[0];
    if (!d.title.trim() || !first) {
      $('#ed-cover-status', el).textContent = 'Add a title and artist to look up covers.';
      return;
    }
    const k = norm(d.title + '|' + first.name);
    if (!force && k === coverKey) return;
    coverKey = k;
    const status = $('#ed-cover-status', el), opts = $('#ed-cover-opts', el);
    status.textContent = 'Looking up covers…';
    opts.innerHTML = '';
    try {
      const res = await uiSearch(`${d.title} ${first.credit || first.name}`, 15);
      if (k !== coverKey) return;
      const seen = new Set();
      const arts = res.map(fromCatalog).filter(o => o.art && !seen.has(o.art) && seen.add(o.art)).slice(0, 8);
      if (!arts.length) { status.textContent = 'No covers found.'; return; }
      status.textContent = d.art ? 'Tap to change the cover.' : 'Tap the right cover.';
      opts.innerHTML = arts.map((o, i) => `<button type="button" data-i="${i}" class="${o.art === d.art ? 'on' : ''}" aria-label="${esc(o.album || o.title)}"><img src="${esc(thumb(o.art, 150))}" alt=""></button>`).join('') +
        `<button type="button" class="none-opt ${d.art ? '' : 'on'}" data-i="-1">None</button>`;
      $$('button', opts).forEach(b => b.addEventListener('click', () => {
        const i = +b.dataset.i;
        d.art = i < 0 ? '' : arts[i].art;
        $$('button', opts).forEach(x => x.classList.toggle('on', x === b));
        renderArt();
      }));
    } catch (e) {
      coverKey = '';
      const wait = Math.ceil((Catalog.cooldownUntil - Date.now()) / 1000);
      status.innerHTML = (wait > 0 ? `Apple is limiting lookups. Try again in ${wait}s. ` : `Couldn’t reach the catalog. `) + `<button type="button" class="textbtn" id="ed-retry">Try again</button>`;
      $('#ed-retry', el).addEventListener('click', () => findCovers(true));
    }
  }
  function maybeCover() {
    if (d.art || !d.title.trim() || !d.artists.length) {
      if (!$('#ed-cover-opts', el).children.length && !d.art) $('#ed-cover-status', el).textContent = 'Add a title and artist to look up covers.';
      if (d.art && !$('#ed-cover-opts', el).children.length) {
        $('#ed-cover-status', el).innerHTML = `<button type="button" class="textbtn" id="ed-change">Change cover</button>`;
        $('#ed-change', el).addEventListener('click', () => findCovers(true));
      }
      return;
    }
    findCovers(false);
  }
  renderArt();
  maybeCover();
  validate();
  if (prefill) { setTimeout(() => { checkOriginal(); score.focus(); }, 350); }
  else if (!editing) setTimeout(() => title.focus(), 320);

  /* save */
  saveBtn.addEventListener('click', () => {
    const pend = artistsBox.pending();
    if (pend) { d.artists.push({ name: pend, credit: '' }); }
    const gp = genresBox.pending();
    if (gp && !d.genres.some(g => norm(g) === norm(gp))) d.genres.push(gp);
    fixGenres();
    const sc = parsedScore();
    if (!d.title.trim() || !d.artists.length || sc == null) return;
    const scoreChanged = !editing || key2(sc) !== key2(song.score);
    const tied = others().filter(s => key2(s.score) === key2(sc));
    if (scoreChanged && tied.length) showTies(tied, sc);
    else commit(sc, null);
  });

  function showTies(tied, sc) {
    const form = $('#ed-form', el), box = $('#ed-ties', el);
    form.hidden = true; box.hidden = false;
    $('#ed-body', el).scrollTop = 0;
    const bar = $('.sheet-bar', el);
    const oldBar = bar.innerHTML;
    bar.innerHTML = `<button id="ti-back">Back</button><h3>Place it</h3><span></span>`;
    const others_ = others();
    const startRank = others_.indexOf(tied[0]) + 1;
    const slot = i => `<button type="button" class="slot" data-i="${i}"><span>#${startRank + i} here</span></button>`;
    box.innerHTML = `<p class="ties-intro"><b>${esc(d.title)}</b> ties ${tied.length} ${tied.length === 1 ? 'song' : 'songs'} at ${fmt(sc)}. Tap where it belongs.</p>` +
      slot(0) + tied.map((s, i) => `<div class="tie-song"><span class="rank">${startRank + i}</span>${artHTML(s.art)}<div class="meta"><div class="t">${esc(s.title)}</div><div class="a">${esc(displayArtists(s))}</div></div></div>${slot(i + 1)}`).join('');
    $$('.slot', box).forEach(b => b.addEventListener('click', () => commit(sc, +b.dataset.i)));
    $('#ti-back', el).addEventListener('click', () => {
      bar.innerHTML = oldBar;
      box.hidden = true; form.hidden = false;
      $('#ed-cancel', el).addEventListener('click', () => closeSheet());
      $('#ed-save', el).replaceWith(saveBtn);
    });
  }

  function commit(sc, tieIndex) {
    History.push(editing ? `Edited “${d.title}”` : `Added “${d.title}”`);
    const data = cleanSong({
      id: editing ? song.id : uid(),
      title: d.title, artists: d.artists, album: d.album, year: d.year, genres: d.genres,
      score: sc, art: d.art, artChecked: true, vk: '', am: d.am || ''
    });
    if (editing) {
      const at = S.songs.indexOf(song);
      if (key2(sc) === key2(song.score) && at >= 0) {
        S.songs[at] = data;
      } else {
        if (at >= 0) S.songs.splice(at, 1);
        insertSong(data, tieIndex);
      }
    } else {
      insertSong(data, tieIndex);
    }
    const saved = S.songs.find(x => x.id === data.id);
    if (saved && saved.album && saved.year) saved.vk = vkey(saved);
    save(true);
    closeSheet();
    setTimeout(() => Details.run(), 800);
    if (UI.tab === 'songs') {
      if (UI.query && !makeFilter(UI.query)(data)) UI.query = '';
      renderSongs(data.id);
    } else rerenderCurrent();
  }
}

/* =============== export =============== */
function openExport() {
  const n = S.songs.length;
  let scope = n > 250 ? 'all' : 'all';
  const el = openSheet(`
    <div class="sheet-bar"><button id="ex-cancel">Cancel</button><h3>Library</h3><span></span></div>
    <div class="menu-body">
      <h4>PDF includes</h4>
      <div class="seg" id="ex-seg">
        <button data-s="50">Top 50</button><button data-s="100">Top 100</button><button data-s="250">Top 250</button><button data-s="all" class="on">All</button>
      </div>
      <p class="fine">You get one zip, dated today, with a PDF of your chart and a data file. The data file always holds all ${n.toLocaleString()} songs.</p>
      <button class="wide-btn" id="ex-go" ${n ? '' : 'disabled'}>Export</button>
      <h4 style="margin-top:26px">Share</h4>
      <button class="wide-btn ghost" id="ex-share" ${n ? '' : 'disabled'}>Share my top 10 as an image</button>
      <h4 style="margin-top:26px">Clean up</h4>
      <button class="wide-btn ghost" id="ex-dupes" ${n > 1 ? '' : 'disabled'}>Find duplicates</button>
      <h4 style="margin-top:26px">Song details</h4>
      <p class="fine" id="ex-det" style="margin-top:0"></p>
      <button class="wide-btn ghost" id="ex-review" hidden></button>
      ${Awake.supported ? `<label class="toggle-row"><span>Keep the screen on while lookups run<small>The phone can’t look songs up while the app is closed or locked. Plug it in and leave the app open.</small></span><input type="checkbox" id="ex-awake" ${Awake.wanted ? 'checked' : ''}></label>` : ''}
      <div class="quiet-row"><button class="quiet-link" id="ex-restore">Restore from a file</button><button class="quiet-link" id="ex-recheck">Recheck every song</button></div>
      <p class="fine" style="color:var(--faint)">Version ${APP_VERSION}</p>
    </div>`, { small: true, onClose: () => Backfill.listeners.delete(paintAll) });
  const paintAll = () => {
    const st = $('#ex-det', el), rv = $('#ex-review', el);
    if (!st) return;
    const j = Details.job, pend = Details.pending(), n = Details.count();
    const notes = [Catalog.lastError, MB.lastError && 'MusicBrainz: ' + MB.lastError, Deezer.lastError && 'Deezer: ' + Deezer.lastError].filter(Boolean);
    const extra = notes.length ? `<br><span style="color:var(--faint)">${notes.map(esc).join('. ')}.</span>` : '';
    if (j && !Details.paused) {
      st.innerHTML = `Looking up albums, years, genres and covers: ${j.done.toLocaleString()} of ${j.total.toLocaleString()}. ${j.filled.toLocaleString()} updated, ${j.found.toLocaleString()} to review. Runs while the app is open${Awake.lock ? '; the screen stays on until it finishes' : ''}. <button type="button" class="textbtn" id="ex-pause">Pause</button>${extra}`;
      $('#ex-pause', el).onclick = () => Details.pause();
    } else if (pend) {
      st.innerHTML = `${pend.toLocaleString()} ${pend === 1 ? 'song needs' : 'songs need'} a lookup. <button type="button" class="textbtn" id="ex-go-det">${Details.paused ? 'Resume' : 'Look up now'}</button>${extra}`;
      $('#ex-go-det', el).onclick = () => Details.run();
    } else {
      st.innerHTML = `Every song has been looked up. Albums and years are checked against original releases on MusicBrainz and confirmed on Deezer before they’re filled in.${extra}`;
    }
    rv.hidden = !n;
    rv.textContent = `Review ${n.toLocaleString()} ${n === 1 ? 'suggestion' : 'suggestions'}`;
  };
  Details.listeners.add(paintAll);
  paintAll();
  $('#ex-review', el).addEventListener('click', openReview);
  const aw = $('#ex-awake', el);
  if (aw) aw.addEventListener('change', () => { Awake.wanted = aw.checked; });
  $('#ex-recheck', el).addEventListener('click', () => {
    const b = $('#ex-recheck', el);
    if (b.dataset.armed) { Details.recheckAll(); b.textContent = 'Rechecking'; b.disabled = true; return; }
    b.dataset.armed = '1'; b.textContent = 'Tap again to recheck all';
  });
  $('#ex-cancel', el).addEventListener('click', () => closeSheet());
  $$('#ex-seg button', el).forEach(b => b.addEventListener('click', () => {
    scope = b.dataset.s;
    $$('#ex-seg button', el).forEach(x => x.classList.toggle('on', x === b));
  }));
  $('#ex-go', el).addEventListener('click', async () => {
    const btn = $('#ex-go', el);
    btn.disabled = true; btn.textContent = 'Preparing…';
    try { await doExport(scope); closeSheet(); }
    catch (e) { btn.disabled = false; btn.textContent = 'Export'; toast('Export failed. Try again.'); console.error(e); }
  });
  $('#ex-restore', el).addEventListener('click', openRestore);
  $('#ex-dupes', el).addEventListener('click', openDuplicates);
  $('#ex-share', el).addEventListener('click', async () => {
    const b = $('#ex-share', el); b.disabled = true; b.textContent = 'Making image…';
    try { await shareTop10(); } catch (e) { toast('Couldn’t make the image. Try again.'); }
    b.disabled = false; b.textContent = 'Share my top 10 as an image';
  });
}

function openReview() {
  const items = S.songs.filter(s => Details.proposals[s.id]).map(s => ({ s, p: Details.proposals[s.id] }));
  items.sort((a, b) => (b.p.tick ? 1 : 0) - (a.p.tick ? 1 : 0));
  const on = new Set(items.filter(i => i.p.tick !== false).map(i => i.s.id));
  const el = openSheet(`
    <div class="sheet-bar"><button id="rv-cancel">Later</button><h3>Suggestions</h3><button class="primary" id="rv-apply">Apply</button></div>
    <div class="sheet-body">
      <p class="ties-intro">The earliest album each song appeared on, and that album’s year. Ticked ones were confirmed by both MusicBrainz and Deezer. Unticked ones were found by only one source, so check them first. Anything you leave unticked won’t be suggested again.</p>
      <ul class="review">${items.map(({ s, p }) => `
        <li><button type="button" class="rv-row ${on.has(s.id) ? 'on' : ''}" data-id="${esc(s.id)}">
          <span class="tick" aria-hidden="true"></span>
          ${artHTML(p.art || s.art)}
          <div class="meta"><div class="t">${esc(s.title)}</div><div class="a">${esc(displayArtists(s))}</div>
            ${p.album ? `<div class="chg"><span>${esc(p.album[0] || 'No album')}</span> to <b>${esc(p.album[1])}</b></div>` : ''}
            ${p.year ? `<div class="chg"><span>${esc(p.year[0] || 'No year')}</span> to <b>${p.year[1]}</b></div>` : ''}
            ${p.why ? `<div class="why">${esc(p.why)}</div>` : ''}
          </div></button></li>`).join('')}</ul>
    </div>`);
  const paint = () => { $('#rv-apply', el).textContent = on.size ? `Apply ${on.size}` : 'Dismiss all'; };
  $$('.rv-row', el).forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.id;
    on.has(id) ? on.delete(id) : on.add(id);
    b.classList.toggle('on', on.has(id));
    paint();
  }));
  paint();
  $('#rv-cancel', el).addEventListener('click', () => closeSheet());
  $('#rv-apply', el).addEventListener('click', () => {
    if (on.size) History.push(`Applied ${on.size} ${on.size === 1 ? 'suggestion' : 'suggestions'}`);
    const n = Details.apply([...on]);
    closeSheet();
    rerenderCurrent();
    if (n) toast(`Updated ${n} ${n === 1 ? 'song' : 'songs'}`);
  });
}

async function doExport(scope) {
  const now = new Date();
  const day = localDate(now);
  const base = `checknote-${day}`;
  const all = S.songs;
  const top = scope === 'all' ? all : all.slice(0, parseInt(scope, 10));
  const data = {
    format: 'checknote', version: 1,
    exported: now.toISOString(),
    exportedLocal: now.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }),
    count: all.length,
    songs: all.map((s, i) => ({ rank: i + 1, ...s }))
  };
  const json = new TextEncoder().encode(JSON.stringify(data, null, 1));
  const pdf = await buildPDF(top, all.length, now, scope);
  const zip = makeZip([{ name: base + '.json', bytes: json, date: now }, { name: base + '.pdf', bytes: pdf, date: now }]);
  const file = new File([zip], base + '.zip', { type: 'application/zip' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: base }); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.jspdf) return res();
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = rej;
    document.head.appendChild(s);
  });
}
function pdfText(s) {
  return String(s || '')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'").replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, '-').replace(/\u2026/g, '...').replace(/\u00A0/g, ' ')
    .split('').map(c => {
      if (c.charCodeAt(0) < 256) return c;
      const d = c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      return d && d.charCodeAt(0) < 256 ? d : '?';
    }).join('');
}
async function buildPDF(list, total, now, scope) {
  await loadScript('lib/jspdf.umd.min.js');
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const W = 612, H = 792, M = 54;
  const right = W - M;
  let y = M;
  const fit = (t, max) => {
    t = pdfText(t);
    if (doc.getTextWidth(t) <= max) return t;
    while (t.length > 1 && doc.getTextWidth(t + '...') > max) t = t.slice(0, -1);
    return t + '...';
  };
  let page = 1;
  const footer = () => { doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150); doc.text(String(page), right, H - 30, { align: 'right' }); };
  const need = h => { if (y + h > H - 50) { footer(); doc.addPage(); page++; y = M; } };

  doc.setFont('helvetica', 'bold'); doc.setFontSize(22); doc.setTextColor(0);
  doc.text('CheckNote', M, y + 8); y += 28;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110);
  doc.text(pdfText(`Exported ${now.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' })}`), M, y); y += 14;
  doc.text(scope === 'all' ? `All ${total} songs` : `Top ${list.length} of ${total} songs`, M, y); y += 24;
  doc.setDrawColor(0); doc.setLineWidth(1); doc.line(M, y, right, y); y += 18;

  list.forEach((s, i) => {
    need(30);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(120);
    doc.text(String(i + 1), M + 22, y, { align: 'right' });
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(0);
    doc.text(fit(s.title, right - M - 90), M + 34, y);
    doc.text(fmt(s.score), right, y, { align: 'right' });
    const meta = [displayArtists(s), s.album && (s.album + (s.year ? ` (${s.year})` : '')), !s.album && s.year ? String(s.year) : ''].filter(Boolean).join(', ');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(110);
    doc.text(fit(meta, right - M - 90), M + 34, y + 11);
    y += 27;
  });

  const rows = groupRank(list, artistKeys);
  need(70);
  y += 12;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(0);
  doc.text('Artist ranking', M, y); y += 10;
  doc.setLineWidth(1); doc.line(M, y, right, y); y += 16;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(140);
  doc.text('Songs', right - 120, y, { align: 'right' }); doc.text('Average', right - 60, y, { align: 'right' }); doc.text('Rating', right, y, { align: 'right' });
  y += 14;
  rows.forEach((g, i) => {
    need(18);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(120);
    doc.text(String(i + 1), M + 22, y, { align: 'right' });
    doc.setTextColor(0);
    doc.text(fit(g.name, right - M - 200), M + 34, y);
    doc.setTextColor(110);
    doc.text(String(g.n), right - 120, y, { align: 'right' });
    doc.text(fmt(g.avg), right - 60, y, { align: 'right' });
    doc.setFont('helvetica', 'bold'); doc.setTextColor(0);
    doc.text(fmt(g.shown), right, y, { align: 'right' });
    y += 16;
  });
  footer();
  return new Uint8Array(doc.output('arraybuffer'));
}

/* =============== zip =============== */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  files.forEach(f => {
    const name = enc.encode(f.name), d = f.date || new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const crc = crc32(f.bytes), size = f.bytes.length;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(new Uint8Array(lh.buffer), name, f.bytes);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true);
    ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), name);
    offset += 30 + name.length + size;
  });
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}
async function readZipJSON(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  let e = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('Not a zip file');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  for (let n = 0; n < count; n++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!/\.json$/i.test(name) || /^__MACOSX/.test(name)) continue;
    const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    const raw = b.subarray(start, start + csize);
    if (method === 0) return new TextDecoder().decode(raw);
    if (method === 8) {
      const ds = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(ds).text();
    }
    throw new Error('Unsupported zip compression');
  }
  throw new Error('No data file in the zip');
}

/* =============== restore (adds only, never changes or removes) =============== */
function openRestore() {
  const el = openSheet(`
    <div class="sheet-bar"><button id="rs-cancel">Cancel</button><h3>Restore</h3><span></span></div>
    <div class="menu-body" id="rs-body">
      <p class="fine" style="margin-top:6px">Choose a CheckNote export, or an export from your old song chart. Songs already in your list stay exactly as they are; only songs you don’t have yet are added.</p>
      <button class="wide-btn" id="rs-pick">Choose file</button>
      <input type="file" id="rs-file" accept=".zip,.json,application/zip,application/json,application/x-zip-compressed,application/octet-stream" hidden>
    </div>`, { small: true });
  $('#rs-cancel', el).addEventListener('click', () => closeSheet());
  const file = $('#rs-file', el);
  $('#rs-pick', el).addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0];
    if (!f) return;
    const body = $('#rs-body', el);
    try {
      const buf = await f.arrayBuffer();
      const head = new Uint8Array(buf.slice(0, 2));
      const text = head[0] === 0x50 && head[1] === 0x4b ? await readZipJSON(buf) : new TextDecoder().decode(buf);
      const incoming = songsFromFile(JSON.parse(text));
      if (!incoming) throw new Error('That file doesn’t contain a song list.');
      const have = new Set(S.songs.map(songKey));
      const fresh = [];
      let dupes = 0;
      incoming.forEach(s => { const k = songKey(s); if (have.has(k)) { dupes++; return; } have.add(k); fresh.push(s); });
      body.innerHTML = `
        <p class="fine" style="margin-top:6px;color:var(--ink);font-size:15px">${esc(f.name)}</p>
        <p class="fine">${incoming.length.toLocaleString()} songs in this file. ${fresh.length.toLocaleString()} new ${fresh.length === 1 ? 'song' : 'songs'} will be added${dupes ? `; ${dupes.toLocaleString()} you already have will be left alone` : ''}.</p>
        <button class="wide-btn" id="rs-go" ${fresh.length ? '' : 'disabled'}>${fresh.length ? `Add ${fresh.length.toLocaleString()} ${fresh.length === 1 ? 'song' : 'songs'}` : 'Nothing new to add'}</button>`;
      $('#rs-go', el) && $('#rs-go', el).addEventListener('click', () => {
        History.push(`Restored ${fresh.length} songs`);
        const ids = new Set(S.songs.map(s => s.id));
        fresh.forEach(s => {
          if (ids.has(s.id)) s.id = uid();
          ids.add(s.id);
          insertSong(s, null);
        });
        save(true);
        closeSheet();
        UI.query = '';
        showTab('songs');
        toast(`Added ${fresh.length.toLocaleString()} ${fresh.length === 1 ? 'song' : 'songs'}`);
        Backfill.run();
      });
    } catch (e) {
      body.insertAdjacentHTML('beforeend', `<p class="warn">${esc(e.message || 'Couldn’t read that file.')}</p>`);
    }
  });
}

/* =============== keep the screen on while lookups run =============== */
// iPhone web apps can't run while closed, so the next best thing is not letting the phone lock.
const Awake = {
  lock: null,
  get wanted() { try { return localStorage.getItem('checknote-awake') !== 'off'; } catch (e) { return true; } },
  set wanted(v) { try { localStorage.setItem('checknote-awake', v ? 'on' : 'off'); } catch (e) {} this.sync(); },
  supported: 'wakeLock' in navigator,
  async sync() {
    const need = this.supported && this.wanted && !!Details.job && !Details.paused && !document.hidden;
    if (need && !this.lock) {
      try {
        this.lock = await navigator.wakeLock.request('screen');
        this.lock.addEventListener('release', () => { this.lock = null; });
      } catch (e) { this.lock = null; }
    } else if (!need && this.lock) {
      try { await this.lock.release(); } catch (e) {}
      this.lock = null;
    }
  }
};
Details.listeners.add(() => Awake.sync());
document.addEventListener('visibilitychange', () => Awake.sync());

/* =============== undo (20 steps, this session) =============== */
const History = {
  stack: [],
  push(label) {
    this.stack.push({ label, data: JSON.stringify(S.songs) });
    if (this.stack.length > 20) this.stack.shift();
    paintUndo();
  },
  undo() {
    const h = this.stack.pop();
    if (!h) return;
    S.songs = JSON.parse(h.data).map(cleanSong).filter(Boolean);
    save(true);
    $$('.view').forEach(v => { if (v.id !== 'v-songs') v.dataset.mode = ''; });
    rerenderCurrent();
    paintUndo();
    toast(`Undid: ${h.label}`);
  }
};
function paintUndo() {
  const b = $('#btn-undo');
  if (b) { b.hidden = !History.stack.length; b.setAttribute('aria-label', History.stack.length ? `Undo ${History.stack[History.stack.length - 1].label}` : 'Undo'); }
}

/* =============== Apple Music =============== */
function openMusic(song) {
  const who = (song.artists && song.artists[0] && (song.artists[0].credit || song.artists[0].name)) || '';
  // music:// goes straight to the Music app instead of a web preview
  const url = song.am
    ? song.am.replace(/^https?:\/\//, 'music://')
    : `music://music.apple.com/us/search?term=${encodeURIComponent(plainTitle(song.title || '') + ' ' + who)}`;
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
}
const amId = url => { const m = String(url || '').match(/[?&]i=(\d+)/) || String(url || '').match(/\/song\/[^/?]+\/(\d+)/); return m ? m[1] : ''; };
/* Apple catalog record for one track ID (user-initiated, so it ignores the background pause) */
async function appleLookup(id) {
  const q = `https://itunes.apple.com/lookup?country=US&entity=song&id=${encodeURIComponent(id)}`;
  try {
    const r = await fetch(q, { cache: 'no-store' });
    if (r.ok) return ((await r.json()).results || []).find(x => x.wrapperType === 'track') || null;
  } catch (e) {}
  try {
    const d = await new Promise((res, rej) => {
      const cb = 'lk' + uid().replace(/\W/g, '');
      const el = document.createElement('script');
      const done = () => { clearTimeout(t); delete window[cb]; el.remove(); };
      const t = setTimeout(() => { done(); rej(new Error('timeout')); }, 8000);
      window[cb] = x => { done(); res(x); };
      el.onerror = () => { done(); rej(new Error('script')); };
      el.src = q + '&callback=' + cb;
      document.head.appendChild(el);
    });
    return ((d && d.results) || []).find(x => x.wrapperType === 'track') || null;
  } catch (e) { return null; }
}
/* what the "Add to CheckNote" Shortcut copies: Title|Artist|Album|Genre|Release Date|Apple Music link,
   or just a copied Apple Music song link */
function parseShared(text) {
  text = String(text || '').trim();
  if (!text) return null;
  const link = (text.match(/https?:\/\/music\.apple\.com\/[^\s|]+/) || [])[0] || '';
  const p = text.split(/\r?\n/)[0].split('|').map(x => x.trim());
  if (p.length >= 6 && p[0]) {
    const last = p[p.length - 1];
    const ym = p[p.length - 2].match(/\b(1[89]\d\d|20\d\d)\b/);
    return { title: p.slice(0, p.length - 5).join('|'), artist: p[p.length - 5], album: p[p.length - 4], genre: p[p.length - 3], year: ym ? +ym[1] : null, am: /^https?:/.test(last) ? last : link };
  }
  if (link) return { am: link, id: amId(link) };
  return null;
}
async function sharedToDraft(o) {
  if (!o) return null;
  if (!o.title && o.id) {
    const r = await appleLookup(o.id);
    if (r) {
      const c = fromCatalog(r);
      return { ...c, am: r.trackViewUrl || o.am };
    }
    return { am: o.am, unresolved: true };
  }
  const lib = libArtists();
  return {
    title: o.title,
    artists: splitArtistString(o.artist || '').map(n => { const k = lib.find(a => norm(a.name) === norm(n)); return k ? { name: k.name, credit: k.credit } : { name: n, credit: '' }; }),
    album: cleanAlbum(o.album || ''), year: o.year || null, genres: o.genre ? [o.genre] : [], art: '', am: o.am || ''
  };
}
function openShareHelp() {
  const el = openSheet(`
    <div class="sheet-bar"><button id="sh-close">Done</button><h3>Add from Apple Music</h3><span></span></div>
    <div class="sheet-body">
      <p class="ties-intro"><b>Quick way:</b> in Apple Music, tap ••• on a song, then Share, then Copy. Open CheckNote, tap +, then Paste from Apple Music. If Apple won’t give CheckNote the song’s details on your network, set up the Shortcut below once; it reads them for you.</p>
      <ol class="steps">
        <li>In Shortcuts, tap <b>+</b> and name it <b>Add to CheckNote</b>. Open its settings and turn on <b>Show in Share Sheet</b>, receiving <b>URLs</b>.</li>
        <li>Add <b>Match Text</b> on the Shortcut Input with this pattern: <code>(?&lt;=i=)\\d+|(?&lt;=/)\\d+(?=$|\\?)</code></li>
        <li>Add <b>Get Item from List</b> and set it to <b>Last Item</b>.</li>
        <li>Add <b>Get Contents of URL</b> with the address <code>https://itunes.apple.com/lookup?country=us&amp;id=</code> followed by the <b>Item from List</b> variable.</li>
        <li>Add <b>Get Dictionary Value</b> for the key <b>results</b>, then <b>Get Item from List</b> set to <b>First Item</b>.</li>
        <li>Add <b>Text</b> with six values from that item, separated by <b>|</b>: trackName, artistName, collectionName, primaryGenreName, releaseDate, trackViewUrl. Insert the item, tap it, and choose <b>Get Value for Key</b> for each.</li>
        <li>Add <b>Copy to Clipboard</b>.</li>
      </ol>
      <p class="fine">Then in Apple Music: ••• on a song, Share, Add to CheckNote. Open CheckNote, tap +, and tap Paste from Apple Music. The song arrives filled in with its exact Apple Music link, ready to score.</p>
    </div>`);
  $('#sh-close', el).addEventListener('click', () => closeSheet());
}

/* =============== duplicates =============== */
const NotDupes = {
  set: (() => { try { return new Set(JSON.parse(localStorage.getItem('checknote-notdupes') || '[]')); } catch (e) { return new Set(); } })(),
  key: (a, b) => [a.id, b.id].sort().join('|'),
  add(a, b) { this.set.add(this.key(a, b)); try { localStorage.setItem('checknote-notdupes', JSON.stringify([...this.set])); } catch (e) {} }
};
function findDuplicates() {
  const info = S.songs.map(s => ({ s, t: baseTitle(plainTitle(s.title)), c: new Set(credits(s).map(norm)) }));
  const pairs = [];
  for (let i = 0; i < info.length; i++) for (let j = i + 1; j < info.length; j++) {
    const a = info[i], b = info[j];
    if (![...a.c].some(x => b.c.has(x))) continue;
    // near-identical titles count, unless they differ in a number (Pt. 1 and Pt. 2 are different songs)
    const same = a.t === b.t || (a.t.length >= 5 && Math.abs(a.t.length - b.t.length) <= 2 && lev(a.t, b.t) <= 1 && a.t.replace(/\D/g, '') === b.t.replace(/\D/g, ''));
    if (!same || NotDupes.set.has(NotDupes.key(a.s, b.s))) continue;
    pairs.push([a.s, b.s]);
  }
  return pairs;
}
function openDuplicates() {
  const pairs = findDuplicates();
  const card = s => `<button type="button" class="dupe-card" data-id="${esc(s.id)}">
      ${artHTML(s.art)}<div class="t">${esc(s.title)}</div><div class="a">${esc(displayArtists(s))}</div>
      <div class="a">${esc([s.album, s.year].filter(Boolean).join(', ') || 'No album')}</div>
      <div class="dupe-score"><span class="rank">#${rankOf(s.id)}</span> <span class="score">${fmt(s.score)}</span></div></button>`;
  const el = openSheet(`
    <div class="sheet-bar"><button id="du-close">Done</button><h3>Duplicates</h3><span></span></div>
    <div class="sheet-body">
      ${pairs.length ? `<p class="ties-intro">Tap the one to keep. The other is deleted, and any album, year, genres or cover the kept one is missing are copied over first.</p>` : `<p class="ties-intro">No likely duplicates found.</p>`}
      ${pairs.map((p, i) => `<div class="dupe" data-pair="${i}"><div class="dupe-row">${card(p[0])}${card(p[1])}</div><button type="button" class="textbtn dupe-no">Not duplicates</button></div>`).join('')}
    </div>`);
  $('#du-close', el).addEventListener('click', () => closeSheet());
  $$('.dupe', el).forEach(box => {
    const [a, b] = pairs[+box.dataset.pair];
    const done = msg => { box.innerHTML = `<p class="hint">${esc(msg)}</p>`; };
    $('.dupe-no', box).addEventListener('click', () => { NotDupes.add(a, b); done('Kept both.'); });
    $$('.dupe-card', box).forEach(c => c.addEventListener('click', () => {
      const keep = S.songs.find(x => x.id === c.dataset.id), drop = S.songs.find(x => x.id === (c.dataset.id === a.id ? b.id : a.id));
      if (!keep || !drop) return;
      History.push(`Merged “${keep.title}”`);
      if (!keep.album && drop.album) keep.album = drop.album;
      if (!keep.year && drop.year) keep.year = drop.year;
      if (!keep.genres.length && drop.genres.length) keep.genres = drop.genres.slice();
      if (!keep.art && drop.art) keep.art = drop.art;
      if (!keep.am && drop.am) keep.am = drop.am;
      S.songs.splice(S.songs.indexOf(drop), 1);
      delete Details.proposals[drop.id];
      save(true);
      rerenderCurrent();
      done(`Kept #${rankOf(keep.id)} ${keep.title}.`);
    }));
  });
}

/* =============== share image: top 10 with covers =============== */
function loadImage(url) {
  return new Promise(res => {
    if (!url) return res(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const t = setTimeout(() => res(null), 7000);
    img.onload = () => { clearTimeout(t); res(img); };
    img.onerror = () => { clearTimeout(t); res(null); };
    img.src = thumb(url, 500);
  });
}
async function shareTop10() {
  const top = S.songs.slice(0, 10);
  if (!top.length) return;
  const css = getComputedStyle(document.documentElement);
  const C = { bg: css.getPropertyValue('--bg').trim() || '#fff', ink: css.getPropertyValue('--ink').trim() || '#000', sub: css.getPropertyValue('--sub').trim() || '#6e6e6e', line: css.getPropertyValue('--line').trim() || '#e4e4e4', fill: css.getPropertyValue('--fill').trim() || '#f3f3f3' };
  await Promise.all(['700 40px Archivo', '550 40px Archivo', '400 40px Archivo', '300 40px Archivo'].map(f => document.fonts.load(f).catch(() => {})));
  const imgs = await Promise.all(top.map(s => loadImage(s.art)));
  const W = 1080, H = 1920, P = 84;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const x = cv.getContext('2d');
  const stretch = v => { try { x.fontStretch = v; } catch (e) {} };
  const fit = (t, max) => { if (x.measureText(t).width <= max) return t; while (t.length > 1 && x.measureText(t + '…').width > max) t = t.slice(0, -1); return t + '…'; };
  x.fillStyle = C.bg; x.fillRect(0, 0, W, H);
  x.fillStyle = C.ink; stretch('expanded'); x.font = '750 expanded 104px Archivo'; x.textBaseline = 'alphabetic';
  x.fillText('My top 10', P, 250);
  stretch('normal'); x.font = '400 34px Archivo'; x.fillStyle = C.sub;
  x.fillText(new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), P, 312);
  const top0 = 380, rowH = 134, art = 104;
  top.forEach((s, i) => {
    const y = top0 + i * rowH;
    stretch('extra-condensed'); x.font = '300 extra-condensed 60px Archivo'; x.fillStyle = C.sub; x.textAlign = 'right';
    x.fillText(String(i + 1), P + 66, y + 76);
    x.textAlign = 'left'; stretch('normal');
    const ax = P + 96, ay = y + 16;
    x.save(); x.beginPath();
    if (x.roundRect) x.roundRect(ax, ay, art, art, 10); else x.rect(ax, ay, art, art);
    x.clip();
    if (imgs[i]) x.drawImage(imgs[i], ax, ay, art, art); else { x.fillStyle = C.fill; x.fillRect(ax, ay, art, art); }
    x.restore();
    const tx = ax + art + 34, max = W - P - tx;
    x.fillStyle = C.ink; x.font = '550 44px Archivo'; x.fillText(fit(s.title, max), tx, y + 64);
    x.fillStyle = C.sub; x.font = '400 32px Archivo'; x.fillText(fit(displayArtists(s), max), tx, y + 108);
    if (i < top.length - 1) { x.fillStyle = C.line; x.fillRect(tx, y + rowH - 1, W - P - tx, 2); }
  });
  stretch('expanded'); x.font = '700 expanded 30px Archivo'; x.fillStyle = C.sub;
  x.fillText('CheckNote', P, H - 78);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], 'checknote-top-10.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* =============== Discover: unranked songs from your library, most played first =============== */
const Lib = {
  items: [], at: 0,
  hidden: (() => { try { return new Set(JSON.parse(localStorage.getItem('checknote-libhidden') || '[]')); } catch (e) { return new Set(); } })(),
  async load() { const d = await Store.get('library'); if (d) { this.items = d.items || []; this.at = d.at || 0; } },
  set(items) { this.items = items; this.at = Date.now(); Store.put('library', { items, at: this.at }); },
  hide(it) { this.hidden.add(it.k); try { localStorage.setItem('checknote-libhidden', JSON.stringify([...this.hidden])); } catch (e) {} }
};
/* one song per line: Name|Artist|Album|Genre|Release Date|Play Count (title may contain "|") */
function parseLibrary(text) {
  const out = new Map();
  String(text).split(/\r?\n/).forEach(line => {
    const p = line.split('|').map(x => x.trim());
    if (p.length < 6) return;
    const plays = parseInt(p[p.length - 1].replace(/\D/g, ''), 10) || 0;
    const ym = p[p.length - 2].match(/\b(1[89]\d\d|20\d\d)\b/);
    const it = {
      title: p.slice(0, p.length - 5).join('|'), artist: p[p.length - 5], album: p[p.length - 4],
      genre: p[p.length - 3], year: ym ? +ym[1] : null, plays
    };
    if (!it.title || !it.artist || /^name$/i.test(it.title)) return;
    it.k = norm(plainTitle(it.title)) + '|' + norm(it.artist);
    const prev = out.get(it.k);
    if (!prev || prev.plays < it.plays) out.set(it.k, it);
  });
  return [...out.values()].sort((a, b) => b.plays - a.plays);
}
function isRanked(it, ranked) {
  const t = baseTitle(plainTitle(it.title));
  return splitArtistString(it.artist).concat([it.artist]).some(a => ranked.has(t + '|' + norm(a)));
}
function discoverList() {
  const ranked = new Set();
  S.songs.forEach(s => { const t = baseTitle(plainTitle(s.title)); s.artists.forEach(a => { ranked.add(t + '|' + norm(a.name)); if (a.credit) ranked.add(t + '|' + norm(a.credit)); }); });
  return Lib.items.filter(it => !Lib.hidden.has(it.k) && !isRanked(it, ranked));
}
function renderDiscover() {
  const v = $('#v-discover');
  const list = discoverList();
  UI.dq = UI.dq || '';
  if (v.dataset.mode !== 'list') {
    v.dataset.mode = 'list';
    v.innerHTML = `
      <header class="head">
        <div class="head-row"><h1 class="title">Discover<small class="num" data-count></small></h1><button class="head-text" id="dc-update">Update</button></div>
        <div class="search" data-search><input type="search" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><button class="clear" aria-label="Clear search">${ICON.x}</button></div>
        <div class="head-rule"></div>
      </header>
      <div data-note></div>
      <ul class="list" data-list></ul>`;
    const inp = $('[data-search] input', v);
    inp.value = UI.dq;
    const run = debounce(() => { UI.dq = inp.value; renderDiscover(); }, 120);
    inp.addEventListener('input', () => { $('[data-search]', v).classList.toggle('has', !!inp.value); run(); });
    $('[data-search] .clear', v).addEventListener('click', () => { inp.value = ''; UI.dq = ''; $('[data-search]', v).classList.remove('has'); renderDiscover(); });
    $('#dc-update', v).addEventListener('click', openLibraryLoader);
    $('[data-list]', v).addEventListener('click', e => {
      const row = e.target.closest('[data-k]');
      if (!row) return;
      const it = Lib.items.find(x => x.k === row.dataset.k);
      if (!it) return;
      if (e.target.closest('.dc-hide')) { Lib.hide(it); renderDiscover(); return; }
      openEditor(null, {
        title: it.title,
        artists: splitArtistString(it.artist).map(n => { const known = libArtists().find(a => norm(a.name) === norm(n)); return known ? { name: known.name, credit: known.credit } : { name: n, credit: '' }; }),
        album: cleanAlbum(it.album || ''), year: it.year || '', genres: it.genre ? [it.genre] : []
      });
    });
  }
  const q = norm(UI.dq);
  const shown = q ? list.filter(it => norm([it.title, it.artist, it.album, it.genre, it.year].join(' ')).includes(q)) : list;
  $('[data-search]', v).hidden = !Lib.items.length;
  $('[data-search] input', v).placeholder = `Search ${list.length.toLocaleString()} songs`;
  $('[data-count]', v).textContent = list.length ? list.length.toLocaleString() : '';
  $('#dc-update', v).hidden = !Lib.items.length;
  $('[data-note]', v).innerHTML = !Lib.items.length
    ? `<div class="empty"><strong>Songs you play but haven’t ranked</strong>A Shortcut on your iPhone reads your Apple Music library with play counts. Load its list here and CheckNote shows every song you haven’t ranked yet, most played first.<br><br><button class="wide-btn" id="dc-start">Set up</button></div>`
    : `<p class="fine" style="padding:10px var(--pad) 4px;margin:0">Most played first. Tap a song to rank it. Library list from ${new Date(Lib.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.</p>`;
  const st = $('#dc-start', v); if (st) st.addEventListener('click', openLibraryLoader);
  $('[data-list]', v).innerHTML = shown.slice(0, 400).map(it => `
    <li class="dc-row" data-k="${esc(it.k)}">
      <span class="rank">${it.plays.toLocaleString()}</span>
      <div class="meta"><div class="t">${esc(it.title)}</div><div class="a">${esc(it.artist)}${it.album ? ', ' + esc(it.album) : ''}</div></div>
      <button type="button" class="dc-hide" aria-label="Hide ${esc(it.title)}">${ICON.x}</button>
    </li>`).join('') + (Lib.items.length && !shown.length ? `<div class="empty">${q ? 'Nothing matches.' : 'You’ve ranked everything in this list.'}</div>` : '');
}
function openLibraryLoader() {
  const el = openSheet(`
    <div class="sheet-bar"><button id="lb-cancel">Cancel</button><h3>Your library</h3><span></span></div>
    <div class="sheet-body">
      <ol class="steps">
        <li>In the Shortcuts app, tap <b>+</b> and name the shortcut <b>CheckNote Library</b>.</li>
        <li>Add <b>Find Music</b>. Set <b>Sort by</b> to Play Count, <b>Order</b> to Biggest First, and turn on <b>Limit</b> with 1000.</li>
        <li>Add <b>Repeat with Each</b>, so it repeats over the Music.</li>
        <li>Inside the repeat, add <b>Text</b> and fill it with six variables separated by a vertical bar <b>|</b>, in this order: <b>Repeat Item</b> (Name), <b>Artist</b>, <b>Album</b>, <b>Genre</b>, <b>Release Date</b>, <b>Play Count</b>. Tap Repeat Item after inserting it to pick each detail.</li>
        <li>After <b>End Repeat</b>, add <b>Combine Text</b> with <b>New Lines</b>.</li>
        <li>Add <b>Copy to Clipboard</b>. Run the shortcut, then come back here.</li>
      </ol>
      <button class="wide-btn" id="lb-paste">Paste from clipboard</button>
      <textarea id="lb-text" class="lb-text" placeholder="Or paste the list here" rows="4"></textarea>
      <button class="wide-btn ghost" id="lb-use" hidden>Use pasted list</button>
      <p class="fine" id="lb-msg"></p>
    </div>`);
  const ta = $('#lb-text', el), msg = $('#lb-msg', el);
  const use = text => {
    const items = parseLibrary(text);
    if (!items.length) { msg.textContent = 'That list didn’t have any songs in the expected format. Each line should look like: Title|Artist|Album|Genre|Release Date|Play Count.'; return; }
    Lib.set(items);
    closeSheet();
    $('#v-discover').dataset.mode = '';
    showTab('discover');
    toast(`Loaded ${items.length.toLocaleString()} library songs`);
  };
  $('#lb-cancel', el).addEventListener('click', () => closeSheet());
  ta.addEventListener('input', () => { $('#lb-use', el).hidden = !ta.value.trim(); });
  $('#lb-use', el).addEventListener('click', () => use(ta.value));
  $('#lb-paste', el).addEventListener('click', async () => {
    try { use(await navigator.clipboard.readText()); }
    catch (e) { msg.textContent = 'Couldn’t read the clipboard. Long-press the box below and choose Paste instead.'; ta.focus(); }
  });
}

/* =============== boot =============== */
document.addEventListener('error', e => {
  const t = e.target;
  if (t && t.tagName === 'IMG' && t.classList.contains('art')) {
    const d = document.createElement('div');
    d.className = 'art none'; d.setAttribute('aria-hidden', 'true');
    t.replaceWith(d);
  }
}, true);
async function boot() {
  await load();
  await Lookups.load();
  await Lib.load();
  setupViews();
  showTab('songs');
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); });
  window.addEventListener('online', () => Backfill.run());
  setTimeout(() => Backfill.run(), 1500);
}
boot();
