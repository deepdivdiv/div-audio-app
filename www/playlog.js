// 재생 기록 계산. 하루에 들은 곡을 모아 두고, 달력과 월말 정산에 쓸 숫자를 만든다.
// 저장 형식: 달마다 'hist:YYYY-MM' = { 'DD': { [uri]: { t: 제목, al: 앨범, ar: 아티스트, p: 목록 경로, s: 들은 초, n: 재생 횟수 } } }
(function (root) {
  const MIN_SEC = 30; // 이만큼 들어야 '들은 곡'으로 친다.
  const pad = n => String(n).padStart(2, '0');
  const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  const dayKey = d => pad(d.getDate());

  // 곡 하나를 sec초 더 들었다고 적는다. started: 이번에 처음 30초를 넘겼으면 재생 횟수를 올린다.
  function add(month, day, uri, info, sec, started) {
    const d = month[day] || (month[day] = {});
    const e = d[uri] || (d[uri] = { t: info.t, al: info.al, ar: info.ar, p: info.p, s: 0, n: 0 });
    e.s += sec;
    if (started) e.n += 1;
    if (info.t) e.t = info.t;
    e.l = Date.now();
  }

  // 재생 서비스가 모아 둔 기록(e: { s, n, t, al, ar, p })을 그날 기록에 합친다. 태그 정보는 새 값으로 고친다.
  function merge(month, day, uri, e) {
    const d = month[day] || (month[day] = {});
    const cur = d[uri] || (d[uri] = { t: e.t || '', al: e.al || '', ar: e.ar || '', p: e.p || '', s: 0, n: 0 });
    cur.s += Number(e.s) || 0;
    cur.n += Number(e.n) || 0;
    for (const k of ['t', 'al', 'ar', 'p']) if (e[k]) cur[k] = e[k];
    if (Number(e.l) > (cur.l || 0)) cur.l = Number(e.l);
  }

  // 최근 들은 트랙. months = [[YYYY-MM, 그 달 기록]]. 시각(l)이 없는 예전 기록은 그날 정오로 본다.
  function recent(months, limit) {
    const map = new Map();
    for (const [mk, month] of months) {
      const [y, m] = mk.split('-').map(Number);
      for (const [dd, day] of Object.entries(month || {})) {
        const noon = new Date(y, m - 1, Number(dd), 12).getTime();
        for (const [uri, e] of Object.entries(day || {})) {
          if (e.s < MIN_SEC) continue;
          const at = e.l || noon, cur = map.get(uri);
          if (!cur || at > cur.at) map.set(uri, { uri, ...e, at });
        }
      }
    }
    return [...map.values()].sort((a, b) => b.at - a.at).slice(0, limit || 10);
  }

  const counted = day => Object.entries(day || {}).filter(([, e]) => e.s >= MIN_SEC).map(([uri, e]) => ({ uri, ...e }));

  // 앨범별로 모아 오래 들은 순으로. 앨범 대표 곡은 그 앨범에서 가장 오래 들은 곡이다.
  function byAlbum(items) {
    const map = new Map();
    for (const e of items) {
      const key = e.al || '';
      const a = map.get(key) || { name: e.al, artist: e.ar, s: 0, n: 0, uri: e.uri, top: 0 };
      a.s += e.s; a.n += e.n;
      if (e.s > a.top) { a.top = e.s; a.uri = e.uri; if (e.ar) a.artist = e.ar; }
      map.set(key, a);
    }
    return [...map.values()].sort((x, y) => y.s - x.s);
  }

  // 하루: 들은 곡(오래 들은 순), 총 시간, 대표 앨범
  function dayStats(day) {
    const tracks = counted(day).sort((a, b) => b.s - a.s);
    const albums = byAlbum(tracks);
    return { tracks, seconds: tracks.reduce((a, e) => a + e.s, 0), cover: albums[0] || null };
  }

  // 한 달: 날짜별 요약과 정산(총 시간, 들은 날, 많이 들은 앨범과 곡)
  function monthStats(month) {
    const days = {}, songs = new Map(), all = [];
    for (const [dd, day] of Object.entries(month || {})) {
      const st = dayStats(day);
      if (!st.tracks.length) continue;
      days[dd] = st;
      for (const e of st.tracks) {
        all.push(e);
        const s = songs.get(e.uri) || { ...e, s: 0, n: 0, days: 0 };
        s.s += e.s; s.n += e.n; s.days += 1;
        if (e.t) s.t = e.t;
        songs.set(e.uri, s);
      }
    }
    return {
      days,
      dayCount: Object.keys(days).length,
      seconds: all.reduce((a, e) => a + e.s, 0),
      albums: byAlbum(all),
      songs: [...songs.values()].sort((a, b) => (b.n - a.n) || (b.s - a.s)),
    };
  }

  // 한 해: months = { 'MM': 그 달 기록 }. 날짜 키를 'MM-DD'로 바꿔 한 달처럼 합산하고, 달마다 요약을 붙인다.
  function yearStats(months) {
    const all = {}, byMonth = {};
    for (const [mm, month] of Object.entries(months || {})) {
      for (const [dd, day] of Object.entries(month || {})) all[`${mm}-${dd}`] = day;
      const ms = monthStats(month);
      if (ms.dayCount) byMonth[mm] = { seconds: ms.seconds, dayCount: ms.dayCount, cover: ms.albums[0] || null };
    }
    return { ...monthStats(all), months: byMonth };
  }

  // 1시간 20분 / 12분 / 1분 미만
  function duration(sec) {
    const m = Math.floor(sec / 60), h = Math.floor(m / 60);
    if (h) return m % 60 ? `${h}시간 ${m % 60}분` : `${h}시간`;
    return m ? `${m}분` : '1분 미만';
  }

  const api = { MIN_SEC, monthKey, dayKey, add, merge, recent, dayStats, monthStats, yearStats, duration };
  root.PlayLog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
