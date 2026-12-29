// 북마크 연동. 폰과 PC가 같은 파일을 쓴다(PC는 npm run port로 복사한다).
// 사용자 본인의 구글 드라이브에 있는 앱 전용 칸(appDataFolder)에 기기마다 파일을 하나씩 두고, 모두 읽어 합친다.
// 기기마다 자기 파일만 쓰므로 동시에 저장해도 덮어쓰지 않는다. 같은 북마크를 양쪽에서 고치면 나중에 고친 쪽이 남는다.
(function (root) {
  const PREFIX = 'marks-', SLACK_MS = 1500, BATCH = 40;
  const text = v => (typeof v === 'string' ? v : '');
  const sig = m => JSON.stringify([Math.round(m.position), text(m.memo)]);
  const flat = s => text(s).replace(/\s+/g, ' ').trim();
  const nameKey = s => text(s).normalize('NFC').toLowerCase().trim();
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  /**
   * env: { load(key, 기본값), save(key, 값), marks(), saveMarks(목록), audioIds(uris) → {uri: 지문}, placeOf(m) → 폴더 이름,
   *        drive: { list() → [{id, name, stamp}], read(id), write(id 또는 null, name, text) → id, remove(id) }, now() }
   */
  function createSync(env) {
    const now = env.now || Date.now;
    let doc = env.load('sync.doc', null) || { marks: {}, alias: [] }; // 지금까지 본 모든 기기의 북마크. 지운 것은 { del, at }만 남는다.
    let base = env.load('sync.base', null) || {}; // 이 기기의 북마크를 마지막으로 맞췄을 때의 모습. 여기 있는데 목록에 없으면 지운 것이다.
    let seen = env.load('sync.seen', null) || {};
    let linked = env.load('sync.linked', null) || {}; // 지문 → 이 기기의 트랙. 한 번 가져온 트랙은 다음부터 자동으로 붙는다.
    const unreadable = new Set();
    let running = null, again = false;

    const persist = () => { env.save('sync.doc', doc); env.save('sync.base', base); env.save('sync.seen', seen); env.save('sync.linked', linked); };
    const device = () => { let d = env.load('sync.device', ''); if (!d) env.save('sync.device', d = newId()); return d; };

    // 소리가 다른 파일을 사용자가 같은 트랙이라고 이어 준 것. 이어진 지문은 모두 하나로 본다.
    let roots = null;
    function canon(fp) {
      if (!fp) return '';
      if (!roots) {
        roots = new Map();
        const top = x => { while (roots.has(x)) x = roots.get(x); return x; };
        for (const edge of [...doc.alias].sort()) {
          const [a, b] = edge.split('|').map(top);
          if (a !== b) roots.set(a > b ? a : b, a > b ? b : a);
        }
      }
      while (roots.has(fp)) fp = roots.get(fp);
      return fp;
    }

    const bump = item => Math.max(now(), item ? item.at + 1 : 0);
    const toItem = (m, at) => ({ fp: text(m.fp), title: m.title, place: text(env.placeOf(m)), position: Math.round(m.position), memo: text(m.memo), duration: Math.round(m.duration) || 0, at });

    /** 이 기기에서 바뀐 것을 모은다. 고친 시각이 정확하도록 북마크를 저장할 때마다 부른다(통신하지 않는다). */
    function collect() {
      const here = new Set();
      let changed = false;
      for (const m of env.marks()) {
        here.add(m.id);
        const item = doc.marks[m.id], was = base[m.id];
        if (was === undefined && item && !item.del) { base[m.id] = sig(m); changed = true; continue; } // 다시 연결한 기기: 드라이브 쪽을 따른다
        if (was !== sig(m)) { doc.marks[m.id] = toItem({ ...m, fp: m.fp || (item && item.fp) }, bump(item)); base[m.id] = sig(m); changed = true; }
        else if (m.fp && item && !item.del && !item.fp) { item.fp = m.fp; item.at = bump(item); changed = true; }
      }
      for (const id of Object.keys(base)) {
        if (here.has(id)) continue;
        doc.marks[id] = { del: 1, at: bump(doc.marks[id]) };
        delete base[id];
        changed = true;
      }
      if (changed) persist();
      return changed;
    }

    function merge(other) {
      if (!other || other.type !== 'daa-marks' || !other.marks || typeof other.marks !== 'object') return;
      for (const [id, r] of Object.entries(other.marks)) {
        if (!r || !Number.isFinite(r.at)) continue;
        if (!r.del && !(text(r.title) && Number.isFinite(r.position) && r.position >= 0)) continue;
        const mine = doc.marks[id];
        const clean = r.del ? { del: 1, at: r.at } : { fp: text(r.fp), title: r.title, place: text(r.place), position: r.position, memo: text(r.memo), duration: Number(r.duration) || 0, at: r.at };
        if (!mine || clean.at > mine.at || (clean.at === mine.at && JSON.stringify(clean) > JSON.stringify(mine))) doc.marks[id] = clean;
      }
      for (const e of Array.isArray(other.alias) ? other.alias : []) if (typeof e === 'string' && /^[^|]+\|[^|]+$/.test(e) && !doc.alias.includes(e)) { doc.alias.push(e); roots = null; }
    }

    async function pull() {
      const mine = PREFIX + device() + '.json';
      let own = null;
      for (const f of await env.drive.list()) {
        if (f.name === mine) { own = f; continue; }
        if (!f.name.startsWith(PREFIX) || seen[f.id] === f.stamp) continue;
        let data = null;
        try { data = JSON.parse(await env.drive.read(f.id)); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
        merge(data);
        seen[f.id] = f.stamp;
      }
      return own;
    }

    async function fingerprint() {
      const list = env.marks().filter(m => !m.fp && m.uri && !unreadable.has(m.uri)), uris = [...new Set(list.map(m => m.uri))];
      if (!uris.length) return;
      const got = {};
      for (let i = 0; i < uris.length; i += BATCH) Object.assign(got, await env.audioIds(uris.slice(i, i + BATCH)).catch(() => ({})));
      for (const u of uris) if (!got[u]) unreadable.add(u);
      const all = env.marks(); // 읽는 동안 바뀌었을 수 있어 다시 읽는다
      let hit = false;
      for (const m of all) if (!m.fp && got[m.uri]) { m.fp = got[m.uri]; hit = true; }
      if (hit) env.saveMarks(all);
    }

    // 예전에 파일로 옮겨 둔 같은 북마크는 기기마다 번호가 다르다. 모든 기기가 같은 쪽(번호가 앞선 것)을 남긴다.
    function dedupe() {
      const first = new Map(), renamed = new Map();
      for (const id of Object.keys(doc.marks).sort()) {
        const x = doc.marks[id];
        if (x.del || !x.fp) continue;
        const key = [canon(x.fp), Math.round(x.position / 1000), flat(x.memo)].join('\u0000');
        if (!first.has(key)) { first.set(key, id); continue; }
        renamed.set(id, first.get(key));
        doc.marks[id] = { del: 1, at: bump(x) };
      }
      if (!renamed.size) return;
      const all = env.marks(), ids = new Set(all.map(m => m.id)), out = [];
      for (const m of all) {
        const to = renamed.get(m.id);
        if (to) {
          delete base[m.id];
          if (ids.has(to)) continue;
          ids.add(to);
          m.id = to;
          base[to] = sig(m);
        }
        out.push(m);
      }
      env.saveMarks(out);
    }

    /** 다른 기기에서 고치거나 지운 것을 이 기기에 반영하고, 이어진 트랙의 새 북마크를 붙인다. */
    function apply() {
      const all = env.marks(), out = [];
      let updated = 0, removed = 0, added = 0;
      for (const m of all) {
        const item = doc.marks[m.id];
        if (base[m.id] === undefined || !item) { out.push(m); continue; }
        if (item.del) { delete base[m.id]; removed++; continue; }
        if (sig(item) !== sig(m)) { m.position = item.position; m.memo = item.memo; updated++; }
        if (item.fp && !m.fp) m.fp = item.fp;
        base[m.id] = sig(m);
        out.push(m);
      }
      const targets = new Map(Object.entries(linked).map(([fp, t]) => [canon(fp), t]));
      for (const m of all) if (m.fp && m.uri) targets.set(canon(m.fp), { folder: m.folder, label: m.label, uri: m.uri, title: m.title, duration: m.duration });
      for (const [id, x] of waiting()) {
        const t = x.fp && targets.get(canon(x.fp));
        if (!t) continue;
        out.push(local(id, x, t));
        added++;
      }
      if (updated || removed || added) env.saveMarks(out);
      return { updated, removed, added };
    }
    function local(id, x, t) {
      const m = { id, folder: t.folder, uri: t.uri, title: t.title, position: x.position, memo: x.memo, duration: t.duration || x.duration };
      if (t.label) m.label = t.label;
      if (x.fp) m.fp = x.fp;
      base[id] = sig(m);
      return m;
    }
    const waiting = () => Object.entries(doc.marks).filter(([id, x]) => !x.del && base[id] === undefined);

    async function push(own) {
      const body = JSON.stringify({ marks: doc.marks, alias: doc.alias });
      if (own && env.load('sync.pushed', '') === hash(body)) return;
      await env.drive.write(own ? own.id : null, PREFIX + device() + '.json', JSON.stringify({ app: 'DIV AUDIO APP', type: 'daa-marks', version: 1, marks: doc.marks, alias: doc.alias }));
      env.save('sync.pushed', hash(body));
    }

    async function once() {
      collect();
      const own = await pull();
      collect();
      persist();
      await fingerprint();
      collect();
      dedupe();
      const result = apply();
      persist();
      await push(own);
      return { ...result, waiting: waiting().length };
    }
    /** 이미 맞추는 중이면 끝난 뒤 한 번 더 한다. */
    function sync() {
      if (running) { again = true; return running; }
      running = (async () => {
        let total = null;
        do {
          again = false;
          const r = await once();
          total = total ? { updated: total.updated + r.updated, removed: total.removed + r.removed, added: total.added + r.added, waiting: r.waiting } : r;
        } while (again);
        return total;
      })().finally(() => { running = null; });
      return running;
    }

    /**
     * 아직 이 기기에 없는 북마크를 트랙별로 묶는다. tracks: [{uri, title, duration, fp}]
     * how: 'sound' 소리가 같음, 'name' 이름과 길이가 같음(사용자가 확인해야 한다), '' 못 찾음
     */
    function offers(tracks) {
      const bySound = new Map(), groups = new Map();
      for (const t of tracks) if (t.fp && !bySound.has(canon(t.fp))) bySound.set(canon(t.fp), t);
      for (const [id, x] of waiting()) {
        const key = canon(x.fp) || `${nameKey(x.title)}|${x.duration}`;
        const g = groups.get(key) || { key, title: x.title, place: x.place, duration: x.duration, items: [], track: null, how: '' };
        g.items.push({ id, ...x });
        groups.set(key, g);
      }
      for (const g of groups.values()) {
        g.items.sort((a, b) => a.position - b.position);
        const t = bySound.get(g.key);
        if (t) { g.track = t; g.how = 'sound'; continue; }
        const same = tracks.filter(x => nameKey(x.title) === nameKey(g.title) && g.duration && x.duration && Math.abs(x.duration - g.duration) <= SLACK_MS);
        if (same.length === 1) { g.track = same[0]; g.how = 'name'; }
      }
      const rank = { sound: 0, name: 1, '': 2 };
      return [...groups.values()].sort((a, b) => rank[a.how] - rank[b.how] || a.place.localeCompare(b.place, 'ko') || a.title.localeCompare(b.title, 'ko', { numeric: true }));
    }

    /** picks: [{ group, track: {uri, title, duration, folder, fp} }]. 붙인 북마크 수를 돌려준다. */
    function take(picks) {
      const all = env.marks();
      let n = 0;
      for (const { group, track } of picks) {
        for (const g of group.items) {
          const x = doc.marks[g.id];
          if (!x || x.del || base[g.id] !== undefined) continue;
          if (x.fp && track.fp && canon(x.fp) !== canon(track.fp)) { doc.alias.push([x.fp, track.fp].sort().join('|')); roots = null; }
          if (!x.fp && track.fp) { x.fp = track.fp; x.at = bump(x); }
          if (x.fp) linked[x.fp] = { folder: track.folder, uri: track.uri, title: track.title, duration: track.duration };
          all.push(local(g.id, x, track));
          n++;
        }
      }
      persist();
      if (n) env.saveMarks(all);
      return n;
    }

    /** 이 기기의 연결만 끊는다. 북마크와 드라이브의 파일은 그대로다. */
    function forget() {
      doc = { marks: {}, alias: [] }; base = {}; seen = {}; linked = {}; roots = null;
      persist();
      env.save('sync.pushed', '');
    }
    async function wipe() {
      for (const f of await env.drive.list()) if (f.name.startsWith(PREFIX)) await env.drive.remove(f.id);
      forget();
    }

    return { sync, collect, offers, take, forget, wipe, canon, count: () => Object.values(doc.marks).filter(x => !x.del).length, waiting: () => waiting().length };
  }

  function hash(s) {
    let a = 5381, b = 52711;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; }
    return `${s.length}-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
  }

  /** request({ method, path, type, body }) → { status, text }. path는 https://www.googleapis.com 뒤의 주소다. */
  function createDrive(request) {
    async function call(method, path, type, body) {
      const r = await request({ method, path, type, body });
      if (r.status >= 200 && r.status < 300) return r.text;
      const e = new Error(r.status === 401 ? 'login' : r.status === 403 && /storageQuota/i.test(r.text) ? 'full' : 'drive ' + r.status);
      e.status = r.status;
      throw e;
    }
    const FILES = '/drive/v3/files', id = encodeURIComponent;
    return {
      async list() {
        const out = [];
        let page = '';
        do {
          const r = JSON.parse(await call('GET', `${FILES}?spaces=appDataFolder&pageSize=100&fields=${id('nextPageToken,files(id,name,md5Checksum,modifiedTime)')}${page ? '&pageToken=' + id(page) : ''}`));
          for (const f of r.files || []) out.push({ id: f.id, name: f.name, stamp: f.md5Checksum || f.modifiedTime });
          page = r.nextPageToken || '';
        } while (page);
        return out;
      },
      read: file => call('GET', `${FILES}/${id(file)}?alt=media`),
      async write(file, name, content) {
        if (file) { await call('PATCH', `/upload${FILES}/${id(file)}?uploadType=media`, 'application/json; charset=UTF-8', content); return file; }
        const cut = 'daa' + newId();
        const body = `--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ['appDataFolder'] })}\r\n--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${cut}--`;
        return JSON.parse(await call('POST', `/upload${FILES}?uploadType=multipart&fields=id`, `multipart/related; boundary=${cut}`, body)).id;
      },
      remove: file => call('DELETE', `${FILES}/${id(file)}`),
      account: async () => (JSON.parse(await call('GET', '/drive/v3/about?fields=user(emailAddress)')).user || {}).emailAddress || '',
    };
  }

  const out = { createSync, createDrive };
  if (typeof module !== 'undefined' && module.exports) module.exports = out; else root.MarkSync = out;
})(typeof window !== 'undefined' ? window : globalThis);
