(function () {
  const $ = id => document.getElementById(id);
  const B = window.Bridge;
  const PLAY = 'M7 4l13 8-13 8z', PAUSE = 'M6 4h4.5v16H6zM13.5 4H18v16h-4.5z';

  let browsing = null, folder = null, index = 0, position = 0, duration = 0, playing = false;
  // 버튼을 누르면 이 단계로 넘기고, 좌우로 밀면 0.05씩 세밀하게 바꾼다.
  const SPEEDS = [1, 1.25, 1.5, 1.75, 2], SPEED_MIN = 0.5, SPEED_MAX = 2, SPEED_STEP = 0.05;
  const roundSpeed = v => Math.round(v * 100) / 100;
  const speedText = v => roundSpeed(v) + "x";
  const isIOS = !!(window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform() === 'ios');
  const SAVED_TEXT = B.web ? '저장했습니다.' : isIOS ?'파일 앱 > DIV AUDIO APP > 내보내기에 저장했습니다.' : 'Download 폴더에 저장했습니다.';
  let storeMode = false, sheetColl = null, systemFontLoaded = false;
  let speed = 1, busyTimer = 0, toastTimer = 0, infoToken = null, lastExport = null;
  let dragging = false, sheetMode = null, editing = null, artToken = 0, currentArt = null;
  let sleepUntil = 0, sleepEnd = false;

  // ---- 저장 ----
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const CAR_KEYS = ['playlists', 'favorites', 'albumFavs', 'albumCovers']; // 차 화면(안드로이드 오토)에도 보이는 것
  let carTimer = 0;
  const save = (k, v) => {
    localStorage.setItem(k, JSON.stringify(v));
    if (k === 'bookmarks') marksSaved();
    if (CAR_KEYS.includes(k) && B.syncCar) { clearTimeout(carTimer); carTimer = setTimeout(sendCar, 1000); }
  };
  // 차에서는 앱 화면 없이 재생 서비스만 켜질 수 있어서, 화면에만 저장된 것을 네이티브에 넘겨 둔다.
  function sendCar() {
    if (!B.syncCar) return;
    B.syncCar({
      playlists: playlists().map(p => ({ id: p.id, name: p.name, tracks: p.tracks.map(t => ({ uri: t.uri, title: t.title, tag: t.tag || '', duration: t.duration || 0 })) })),
      favorites: favs().map(f => ({ path: f.path, name: f.name })),
      albumFavs: load('albumFavs', []),
      albumCovers: load('albumCovers', {}),
    }).catch(() => {});
  }
  // 앨범아트가 없는 트랙에 보여 줄 그림(설정에서 고른 이미지, data URL). 없으면 음표 그림.
  let noArtImage = load('noArtImage', null);
  // 다이얼 테마: 파형(트랙마다 한 번 재서 저장), 표지에서 뽑은 빛 색, 끌고 있는 위치
  const DIAL_POINTS = 150, DIAL_KEEP = 200;
  const dial = { waves: load('waves', {}), asked: new Set(), acc: 'hsl(35 14% 78%)', held: null, heldAll: null, drawn: '', knob: false, raw: null, uri: null, marks: [] };
  const marks = () => load('bookmarks', []);
  // 북마크 연동(아래 '북마크 연동')이 켜져 있을 때만 쓴다. 트랙 주소 → 소리 지문
  let markSync = null, marksSaved = () => {};
  const soundOf = new Map(Object.entries(load('sync.sounds', {})));
  const sameSound = (t, m) => !!m.fp && !!markSync && soundOf.has(t.uri) && markSync.canon(soundOf.get(t.uri)) === markSync.canon(m.fp);

  // ---- 시간 ----
  const pad = n => String(n).padStart(2, '0');
  function fmt(ms) {
    const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return (h ? h + ':' + pad(m) : pad(m)) + ':' + pad(s % 60);
  }
  function parseTime(t) {
    const p = t.trim().split(':'), last = p.length - 1;
    if (p.length < 2 || p.length > 3 || !p.every((x, i) => (i === last ? /^\d+(\.\d{1,3})?$/ : /^\d+$/).test(x))) return null;
    return Math.round(p.reduce((a, x) => a * 60 + Number(x), 0) * 1000);
  }
  // 북마크 입력용: 0.1초까지 보여 준다.
  const fmtFine = ms => fmt(ms) + '.' + Math.floor(Math.max(0, ms) % 1000 / 100);
  // 네이티브는 0.5초마다 위치를 알려 준다. 그 사이에 흐른 만큼 더해 지금 들리는 위치를 구한다.
  let positionAt = 0;
  const livePosition = () => Math.min(duration || Infinity, position + (playing ? Math.min(1500, performance.now() - positionAt) * (speed || 1) : 0));

  // ---- 폴더 계산 ----
  const track = () => folder && folder.tracks[index];
  const folderTotal = () => folder.tracks.reduce((a, t) => a + t.duration, 0);
  const folderPos = () => folder.tracks.slice(0, index).reduce((a, t) => a + t.duration, 0) + position;
  function locate(ms) {
    let left = ms;
    for (let i = 0; i < folder.tracks.length; i++) {
      if (left < folder.tracks[i].duration) return { index: i, position: left };
      left -= folder.tracks[i].duration;
    }
    const last = folder.tracks.length - 1;
    return { index: last, position: folder.tracks[last].duration };
  }

  // ---- 화면 전환 ----
  const BOTTOM_SHEETS = { info: () => closeInfo() };
  function closeBottom(id) { (BOTTOM_SHEETS[id] || (() => { $(id).hidden = true; }))(); }
  function show(id) {
    if (id === 'player') rememberReturn();
    for (const s of ['folders', 'player', 'sheet', 'settings']) $(s).hidden = s !== id;
    rememberUi();
    renderDial();
  }
  // 재생 화면에 들어오기 직전에 보던 목록. 재생 화면에서 나가면 그 목록으로 돌아간다.
  // 재생 화면에서 연 파일·북마크 리스트는 재생 화면의 일부라서 기억하지 않는다.
  let returnTo = null;
  function rememberReturn() {
    if (!uiReady) return;
    if (!$('folders').hidden) {
      returnTo = { screen: 'folders', scroll: { browseList: $('browseList').scrollTop, libList: $('libList').scrollTop } };
    } else if (!$('sheet').hidden && (sheetMode === 'coll' || sheetMode === 'collMarks') && sheetColl) {
      returnTo = { screen: 'sheet', mode: sheetMode, coll: sheetColl, scroll: $('sheetList').scrollTop };
    }
  }

  // ---- 보던 화면 기억 ----
  // 플립을 접거나 펴면 시스템이 앱 화면을 다시 만들어 페이지가 새로 뜬다. 그때 보던 화면으로 돌아가려고 남긴다.
  const savedUi = load('ui', null);
  let uiTimer = 0, uiReady = false; // 시작해서 복원을 마치기 전에는 덮어쓰지 않는다.
  function rememberUi() {
    if (!uiReady) return;
    clearTimeout(uiTimer);
    uiTimer = setTimeout(() => {
      const screen = ['folders', 'player', 'sheet', 'settings'].find(s => !$(s).hidden);
      save('ui', {
        screen, sheetMode, coll: (sheetMode === 'coll' || sheetMode === 'collMarks') && sheetColl ? sheetColl.path : null,
        path: browsing ? browsing.path : null,
        scroll: { browseList: $('browseList').scrollTop, libList: $('libList').scrollTop },
      });
    }, 150);
  }
  for (const id of ['browseList', 'libList']) $(id).addEventListener('scroll', rememberUi, { passive: true });
  async function restoreUi(ui) {
    if (!ui || ui.screen === 'player') return;
    if (ui.screen === 'settings') { openSettings(); return; }
    if (ui.screen === 'sheet' && (ui.sheetMode === 'coll' || ui.sheetMode === 'collMarks') && ui.coll) {
      const coll = await collectionByPath(ui.coll).catch(() => null);
      if (coll) { openCollection(coll); if (ui.sheetMode === 'collMarks') openSheet('collMarks'); return; }
    }
    if (ui.screen === 'sheet' && ui.sheetMode === 'archive') { openArchive(); return; }
    if (ui.screen === 'sheet' && ui.sheetMode && ui.sheetMode !== 'coll' && ui.sheetMode !== 'collMarks' && folder) { openSheet(ui.sheetMode); return; }
    if (libTab === 'folder') {
      if (!(await browse(ui.path || '')) && ui.path) await browse('');
    } else await renderLibrary();
    const sc = ui.scroll || {};
    requestAnimationFrame(() => {
      if (sc.browseList) $('browseList').scrollTop = sc.browseList;
      if (sc.libList) $('libList').scrollTop = sc.libList;
    });
  }
  const pathText = f => (f.crumbs || []).map(c => c.name).join(' › ');
  function setSeek(el, ratio) { el.value = Math.round(ratio * 1000); el.style.setProperty('--p', ratio * 100 + '%'); }

  function renderProgress() {
    if (!folder) return;
    const total = folderTotal(), fr = total ? folderPos() / total : 0, tr = duration ? position / duration : 0;
    $('folderPct').textContent = Math.floor(fr * 100) + '%';
    if (!dragging) {
      setSeek($('folderSeek'), fr); setSeek($('trackSeek'), tr);
      // 누르면 '들은 시간 / 전체' ↔ '들은 시간 / -남은 시간'(배속 반영)
      $('folderTime').textContent = `${fmt(folderPos())} / ${prefs.showFolderLeft ? '-' + fmt(Math.max(0, total - folderPos()) / (speed || 1)) : fmt(total)}`;
      $('folderTime').classList.toggle('left', !!prefs.showFolderLeft);
      $('timeCur').textContent = fmt(position);
    }
    // 오른쪽 시간을 누르면 전체 길이 ↔ 남은 시간. 남은 시간은 배속을 반영한 실제로 걸리는 시간이다.
    const left = Math.max(0, duration - position) / (speed || 1);
    $('timeDur').textContent = prefs.showLeft ? '-' + fmt(left) : fmt(duration);
    $('timeDur').classList.toggle('left', !!prefs.showLeft);
    $('playIcon').setAttribute('d', playing ? PAUSE : PLAY);
    renderMini();
    liveProgress();
    renderDial();
  }
  // 같은 앨범의 곡으로 넘어갈 때 깜빡이지 않도록 결과가 온 뒤에만 교체한다.
  let realArt = null; // 트랙에 실제로 들어 있는 앨범아트(없으면 null)
  function setArt(url) {
    realArt = url || null;
    url = url || noArtImage;
    if (url === currentArt) return;
    currentArt = url;
    $('art').hidden = !url;
    for (const box of [$('art').parentElement, $('art').parentElement.parentElement]) { box.classList.toggle('hasArt', !!url); box.classList.toggle('noArt', !url); }
    if (url) $('art').src = url;
    // 배경에는 트랙에 든 앨범아트만 쓴다. '앨범아트가 없을 때' 그림은 배경으로 깔지 않는다.
    $('bgArt').classList.toggle('on', !!realArt);
    $('bgWave').classList.toggle('on', !!realArt);
    if (realArt) $('bgArt').src = realArt;
    tintFromArt(realArt);
  }
  // LP 소리골: 진하기가 제각각인 가는 원호를 한 번만 그려 둔다. 검은 선은 곱하기처럼 표지를 어둡게, 흰 선은 살짝 밝게 한다.
  // 원을 다 잇지 않고 군데군데 끊어서, 판이 돌 때 결이 도는 것이 보인다.
  (function drawGrooves() {
    const cv = $('grooves'), cx = cv.getContext('2d'), c = cv.width / 2, R = c * .955;
    const line = (r, from, len, rgb, a, w) => {
      cx.beginPath(); cx.arc(c, c, r, from, from + len);
      cx.strokeStyle = `rgba(${rgb},${a.toFixed(3)})`; cx.lineWidth = w; cx.stroke();
    };
    const rnd = Math.random, TAU = Math.PI * 2;
    // 진하고 또렷한 선은 금이 간 것처럼 보이므로 쓰지 않는다. 넓고 옅은 띠로 결의 흐름을 만들고 그 위에 가는 결을 얹는다.
    for (let r = c * .12; r < R; r += 5) line(r, rnd() * TAU, 2.5 + rnd() * 3.5, rnd() < .6 ? '0,0,0' : '255,255,255', .005 + rnd() * .013, 4 + rnd() * 9);
    for (let r = c * .12; r < R; r += 1.6) {
      line(r, 0, TAU, '0,0,0', .02 + rnd() * .06, .9);
      line(r + .8, rnd() * TAU, 1.5 + rnd() * 2.5, rnd() < .55 ? '0,0,0' : '255,255,255', .02 + rnd() * .045, .8);
    }
    // 아주 옅은 입자. 판과 함께 돈다.
    const g = document.createElement('canvas'); g.width = g.height = cv.width;
    const gx = g.getContext('2d'), im = gx.createImageData(g.width, g.width), d = im.data;
    for (let i = 0; i < d.length; i += 4) { d[i] = d[i + 1] = d[i + 2] = rnd() < .5 ? 0 : 255; d[i + 3] = rnd() * rnd() * 30; }
    gx.putImageData(im, 0, 0);
    cx.beginPath(); cx.arc(c, c, R, 0, TAU); cx.clip();
    cx.drawImage(g, 0, 0);
  })();
  // LP 광택: 결을 따라 부채꼴로 번지는 빛. 가장자리가 서서히 사라지고(날카로우면 촌스럽다), 가운데로 갈수록 옅어진다.
  (function drawSheen() {
    const cv = $('sheen'), cx = cv.getContext('2d'), c = cv.width / 2, R = c * .955, TAU = Math.PI * 2;
    if (!cx.createConicGradient) return;
    const cone = cx.createConicGradient(0, c, c);
    const glow = (d, at, k) => { // 각도 차이에 따라 매끄럽게 줄어드는 빛. 줄기(9도)와 번짐(20·42도)을 겹친다. 줄기만 세면 쏠려 보이고 번짐만 있으면 광택이 사라진다
      const x = Math.abs(((d - at + 540) % 360) - 180);
      return k * (.32 * Math.exp(-((x / 9) ** 2)) + .24 * Math.exp(-((x / 20) ** 2)) + .13 * Math.exp(-((x / 42) ** 2)));
    };
    for (let d = 0; d <= 360; d += 3) cone.addColorStop(d / 360, `rgba(255,255,255,${(.02 + glow(d, 225, 1) + glow(d, 45, .92)).toFixed(3)})`);
    cx.fillStyle = cone;
    cx.beginPath(); cx.arc(c, c, R, 0, TAU); cx.fill();
    // 결: 빛을 군데군데 덜어 내서 만든다. 빛이 없는 곳에는 아무것도 보이지 않는다.
    cx.globalCompositeOperation = 'destination-out';
    for (let r = c * .08; r < R; r += 1.7) {
      cx.beginPath(); cx.arc(c, c, r, 0, TAU);
      cx.strokeStyle = `rgba(0,0,0,${(Math.random() * .42).toFixed(3)})`; cx.lineWidth = 1.3; cx.stroke();
    }
    cx.globalCompositeOperation = 'destination-in';
    const fade = cx.createRadialGradient(c, c, 0, c, c, R);
    for (const [at, a] of [[0, 0], [.08, .3], [.25, .8], [.45, 1], [.9, 1], [1, .8]]) fade.addColorStop(at, `rgba(0,0,0,${a})`);
    cx.fillStyle = fade; cx.fillRect(0, 0, cv.width, cv.width);
  })();
  // ---- 일렁이는 배경 ----
  // 흐린 앨범아트를 아주 작은 그림(가로 60칸)으로 한 번만 만들어 두고, 재생 중에 그 그림을 물에 비친 것처럼 휘었다 폈다 하며 크게 늘려 깐다.
  // 큰 그림을 매번 다시 흐리지 않아서 가볍다. 밝은 테마와 앨범아트가 없을 때는 색 번짐(#bg::before)이 천천히 늘었다 줄었다 한다.
  const WAVE_W = 60, WAVE_PAD = 12;
  const wave = { im: null, dim: 1, w: 0, h: 0, to: null, from: null, mix: 1, out: null, cx: null, time: 0, fade: 0 };
  const waveOk = 'filter' in CanvasRenderingContext2D.prototype; // 없으면 예전처럼 흐린 <img>를 그대로 깐다.
  if (waveOk) $('bg').classList.add('waves');
  function setWave(im, dim) {
    if (!waveOk) return;
    const W = WAVE_W, H = Math.max(20, Math.round(W * window.innerHeight / window.innerWidth)), P = WAVE_PAD;
    const cv = document.createElement('canvas'), w = cv.width = W + P * 2, h = cv.height = H + P * 2;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    // 가장자리까지 꽉 차게(cover) 깔고 미리 흐리게·어둡게 한다. 값은 theme.css의 #bg img와 같다.
    // 화면 밖 여유(WAVE_PAD)는 더 크게 깐 같은 그림으로 채우고, 그 위에 제 크기로 덮는다.
    cx.filter = `blur(${(20 * W / window.innerWidth).toFixed(2)}px) brightness(${dim}) saturate(1.45)`;
    for (const [bw, bh] of [[w * 1.1, h * 1.1], [W * 1.14, H * 1.14]]) {
      const k = Math.max(bw / im.naturalWidth, bh / im.naturalHeight), iw = im.naturalWidth * k, ih = im.naturalHeight * k;
      cx.drawImage(im, (w - iw) / 2, (h - ih) / 2, iw, ih);
    }
    const to = cx.getImageData(0, 0, w, h).data, same = wave.to && wave.w === W && wave.h === H;
    if (!same) {
      const out = $('bgWave');
      out.width = W; out.height = H;
      wave.cx = out.getContext('2d');
      wave.out = wave.cx.createImageData(W, H);
      wave.out.data.fill(255);
    }
    wave.from = same ? waveNow() : null;
    Object.assign(wave, { im, dim, w: W, h: H, to, mix: same ? 0 : 1 });
    drawWave();
    // 트랙이 바뀌면 앞 그림에서 부드럽게 넘어간다. 멈춰 있을 때도 넘어가는 동안만 그린다.
    clearInterval(wave.fade);
    if (!same) return;
    wave.fade = setInterval(() => {
      wave.mix = Math.min(1, wave.mix + .06);
      drawWave();
      if (wave.mix >= 1) { wave.from = null; clearInterval(wave.fade); }
    }, 50);
  }
  // 넘어가는 중이면 지금 섞인 그림, 아니면 다 바뀐 그림
  function waveNow() {
    if (!wave.from || wave.mix >= 1) return wave.to;
    const a = wave.from, b = wave.to, m = wave.mix, r = new Uint8ClampedArray(b.length);
    for (let i = 0; i < b.length; i++) r[i] = a[i] + (b[i] - a[i]) * m;
    return r;
  }
  function drawWave() {
    if (!wave.to) return;
    const { w, h, time: t } = wave, src = waveNow(), row = (w + WAVE_PAD * 2) * 4, d = wave.out.data, sin = Math.sin;
    // 제자리에서 휘는 물결: 자리마다 휘는 방향은 정해져 있고(sin(자리)), 그 세기만 시간에 따라 왔다 갔다 한다(sin(시간), 8~13초).
    // sin(자리 + 시간)으로 하면 그림이 한쪽으로 흘러가는 것처럼 보인다. 움직이는 폭은 WAVE_PAD를 넘지 않는다.
    const a1 = 5.6 * sin(t * .8), a2 = 4.4 * sin(t * .57 + 1), b1 = 5.6 * sin(t * .68 + 2), b2 = 4.8 * sin(t * .5 + .7);
    const colX = [], colY = [];
    for (let x = 0; x < w; x++) { colX[x] = x + WAVE_PAD + a2 * sin(x * .15 + 1.3); colY[x] = b1 * sin(x * .13 + .8); }
    for (let y = 0, o = 0; y < h; y++) {
      const rowX = a1 * sin(y * .12), rowY = y + WAVE_PAD + b2 * sin(y * .11 + .4);
      for (let x = 0; x < w; x++, o += 4) {
        const sx = colX[x] + rowX, sy = rowY + colY[x];
        const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, i = y0 * row + x0 * 4;
        const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, e = fx * fy;
        for (let n = 0; n < 3; n++) d[o + n] = src[i + n] * a + src[i + 4 + n] * b + src[i + row + n] * c + src[i + row + 4 + n] * e + .5;
      }
    }
    wave.cx.putImageData(wave.out, 0, 0);
  }
  function tickWave(dt) {
    if (document.hidden) return;
    wave.time += dt / 1000;
    const root = document.documentElement, t = wave.time;
    if (waveOk && realArt && root.classList.contains('artTint') && !root.classList.contains('light')) { if (wave.mix >= 1) drawWave(); return; }
    // 색 번짐은 가운데를 잡고 늘었다 줄었다 비틀린다(옮겨 가지 않는다).
    $('bg').style.setProperty('--drift', `skew(${(Math.sin(t * .5) * 5).toFixed(2)}deg) scale(${(1.35 + Math.sin(t * .68) * .13).toFixed(3)}, ${(1.22 + Math.sin(t * .57 + 1.5) * .12).toFixed(3)})`);
  }
  window.addEventListener('resize', () => { if (wave.im && realArt) { wave.to = null; setWave(wave.im, wave.dim); } }); // 폴드·회전으로 화면 비율이 바뀐다.
  // 블랙 테마 배경: 앨범아트를 흐리게 깔고, 표지가 밝을수록 더 어둡게 해서 흰 글자가 늘 읽히게 한다.
  // 흐린 아트만 깔면 회색·살색이 섞여 탁해지므로, 대표 색 3가지를 뽑아 채도·밝기를 맞춰 옅게 덧씌운다.
  function tintFromArt(url) {
    const root = document.documentElement;
    if (!url) { root.classList.remove('artTint'); setDialColor(null); return; }
    const im = new Image();
    im.onload = () => {
      if (url !== realArt) return;
      let px;
      try {
        const N = 40, cv = document.createElement('canvas'); cv.width = cv.height = N;
        const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0, N, N);
        px = cx.getImageData(0, 0, N, N).data;
      } catch { root.classList.remove('artTint'); return; } // 다른 출처 이미지면 기존 흐린 아트 배경을 쓴다.
      $('bg').style.setProperty('--artDim', artDim(px));
      const colors = artPalette(px);
      colors.forEach((c, i) => $('bg').style.setProperty('--art' + (i + 1), c));
      setDialColor(colors);
      root.classList.add('artTint');
      setWave(im, artDim(px));
    };
    im.onerror = () => root.classList.remove('artTint');
    im.src = url;
  }
  // 흐려진 뒤에도 밝게 남을 자리를 찾는다: 40x40을 5x5칸으로 뭉갠 것 가운데 가장 밝은 칸을 기준으로 어둡게 한다.
  function artDim(px) {
    const cells = new Array(25).fill(0);
    for (let i = 0; i < px.length; i += 4) {
      const n = i / 4, cell = Math.floor(n / 40 / 8) * 5 + Math.floor((n % 40) / 8);
      cells[cell] += (.2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]) / 255 / 64;
    }
    return Math.min(.95, .5 / Math.max(.01, ...cells)).toFixed(2);
  }
  function artPalette(px) {
    // 색을 4비트씩 묶어 많이 쓰인 색 무리를 찾는다. 너무 검거나 흰 칸은 덜 친다.
    const box = new Map();
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const k = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
      const e = box.get(k) || { n: 0, r: 0, g: 0, b: 0 }; e.n++; e.r += r; e.g += g; e.b += b; box.set(k, e);
    }
    const list = [...box.values()].map(e => {
      const h = rgbHsl(e.r / e.n, e.g / e.n, e.b / e.n);
      const w = (h[2] < .08 || h[2] > .94) ? .15 : 1;
      return { h, score: e.n * w * (.08 + h[1]) * (.08 + h[1]) }; // 넓게 깔린 회색보다 적더라도 색이 있는 부분을 고른다.
    }).sort((x, y) => y.score - x.score);
    const pick = [];
    for (const c of list) {
      if (pick.every(p => hueGap(p.h, c.h) > 28 || Math.abs(p.h[2] - c.h[2]) > .25)) pick.push(c);
      if (pick.length === 3) break;
    }
    while (pick.length < 3) pick.push(pick[pick.length - 1] || { h: [0, 0, .3] });
    // 어두운 배경 위에서 색이 살도록: 채도는 조금 올리고, 밝기는 중간 아래로 맞춘다.
    return pick.map(({ h: [hh, ss, ll] }) => {
      // 흐릿한 색(회색에 가까운 살색·하늘색 등)도 어두운 배경에서 보이게 채도를 최소 40%로 올린다. 완전한 회색만 그대로 둔다.
      const S = Math.round((ss < .05 ? ss : Math.min(.85, Math.max(.4, ss * 1.4))) * 100), L = Math.round(Math.min(.48, Math.max(.34, ll * .75)) * 100);
      return 'hsl(' + Math.round(hh) + ' ' + S + '% ' + L + '% / .85)';
    });
  }
  // 다이얼의 빛 색: 블랙·화이트 테마는 표지 대표 색 가운데 색이 있는 첫 번째(네온처럼 튀지 않게 채도를 누른다. 흑백 표지면 회색), 핑크·연블루는 테마 색.
  function setDialColor(colors) {
    if (colors !== undefined) dial.hsl = (colors || []).map(c => c.match(/[\d.]+/g).map(Number)).find(c => c[1] >= 30) || null;
    const root = document.documentElement, light = root.classList.contains('light'), own = { pink: [332, 54, 50], blue: [212, 65, 47] }[root.dataset.theme];
    const [h, s, l] = own || (dial.hsl ? [dial.hsl[0], Math.min(60, dial.hsl[1]), light ? 42 : 66] : light ? [225, 6, 36] : [35, 14, 78]);
    dial.acc = `hsl(${h} ${s}% ${l}%)`;
    root.style.setProperty('--dialAcc', dial.acc);
    root.style.setProperty('--dialGlow', `hsl(${h} ${s}% 50% / ${light ? .12 : .17})`);
    renderDial();
  }
  function hueGap(a, b) {
    if (a[1] < .12 || b[1] < .12) return a[1] < .12 && b[1] < .12 ? 0 : 180;
    const d = Math.abs(a[0] - b[0]) % 360; return Math.min(d, 360 - d);
  }
  function rgbHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return [0, 0, l];
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [(h * 60 + 360) % 360, s, l];
  }
  function renderTrack() {
    const t = track(); if (!t) return;
    $('folderName').textContent = folder.name;
    $('trackTitle').textContent = t.title;
    // 제목 아래 줄: 아티스트만. 태그를 읽기 전에는 목록에 있던 정보로 먼저 채운다. 아티스트가 없으면 비워 둔다.
    $('trackAlbum').textContent = t.artist || '';
    nowArtist = t.artist || '';
    renderMini();
    const token = ++artToken;
    B.getArt(t.uri).catch(() => null).then(url => { if (token === artToken) setArt(url); });
    tagsOf(t.uri).then(info => {
      const tag = label => { const x = info && info.tags.find(y => y.label === label); return x && x.value ? x.value : ''; };
      if (token === artToken) {
        $('trackAlbum').textContent = tag('아티스트') || t.artist || '';
        nowArtist = tag('아티스트') || t.artist || '';
        renderMini();
      }
      tagLog(t.uri, info);
    });
  }

  // ---- 리스트 공통 ----
  // 음표 하나. 목록·달력·재생 화면·정산 이미지에서 같이 쓴다. (위젯은 res/drawable/wg_note.xml)
  const NOTE = 'M10.9 2.4a1 1 0 0 1 2 0V19.3h-2zM3.3 19.3a4.8 3.4 0 1 1 9.6 0a4.8 3.4 0 1 1 -9.6 0zM11.5 1.9c.9 2.6 3.2 3.8 5.4 5.2c2.3 1.5 3.5 3.8 3.1 6.4c-.3 1.8-1.2 3.3-2.1 4.3c-.5.6-1.5.4-1.6-.4c0-.3.1-.6.3-.8c.8-1 1.3-2.3 1.1-3.5c-.4-2.1-2.4-3.6-5.2-3.8z';
  const ICONS = {
    cloud: '<svg viewBox="0 0 24 24"><path d="M7 18.5a4.2 4.2 0 0 1-.6-8.36A5.8 5.8 0 0 1 17.6 9.3a4.6 4.6 0 0 1 .4 9.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="M12 12v8M9 17l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    // 유리 폴더: 뒷판(fdB) · CD(fdP) · 반투명한 앞판(fdF). 평소에는 닫혀 있고, 누르는 중·재생 중·선택됨이면 앞판이 앞으로 열리고 CD가 올라온다(theme.css '유리 폴더').
    folder: '<svg viewBox="0 0 48 48"><path class="fdB" d="M5 12.5A5.5 5.5 0 0 1 10.5 7h8.2c1.7 0 3.3.7 4.5 1.9l1.5 1.5c1 1 2.3 1.6 3.8 1.6h9A5.5 5.5 0 0 1 43 17.5V35.5A5.5 5.5 0 0 1 37.5 41h-27A5.5 5.5 0 0 1 5 35.5z" fill="url(#fdBack)"/><g class="fdP"><g class="fdSpin"><circle cx="25" cy="17.5" r="13" fill="url(#fdDisc)"/><g clip-path="url(#fdClip)"><image class="fdArt" x="12" y="4.5" width="26" height="26" preserveAspectRatio="xMidYMid slice"/></g></g><path d="M25 17.5L29.02 5.14A13 13 0 0 1 33.70 7.84z" fill="#fff" opacity="0.6"/><path d="M25 17.5L12.78 21.95A13 13 0 0 1 12.03 16.59z" fill="#fff" opacity="0.5"/><circle cx="25" cy="17.5" r="12.6" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width=".8"/><circle cx="25" cy="17.5" r="4.6" fill="#fff" fill-opacity=".75"/><circle cx="25" cy="17.5" r="2.1" fill="#6d7688"/></g><path class="fdF" d="M5 21.5C5 18.48 7.47 16 10.5 16L37.5 16C40.52 16 43 18.48 43 21.5L43 35.5C43 38.52 40.52 41 37.5 41L10.5 41C7.47 41 5 38.52 5 35.5Z" fill="url(#fdFront)" stroke="url(#fdEdge)" stroke-width="1"/></svg>',
    zip: '<svg viewBox="0 0 24 24"><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M10 4v2h2v2h-2v2h2v2h-2v3h2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
    track: `<svg viewBox="0 0 24 24"><path d="${NOTE}" fill="currentColor"/></svg>`,
    // 살짝 통통한 별: 꼭짓점을 둥글게 다듬는다.
    star: '<svg viewBox="0 0 24 24"><path d="M12 4.2l2.35 4.76 5.25.77-3.8 3.7.9 5.23L12 16.2l-4.7 2.46.9-5.23-3.8-3.7 5.25-.77z" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/></svg>',
    starOn: '<svg viewBox="0 0 24 24"><path d="M12 4.2l2.35 4.76 5.25.77-3.8 3.7.9 5.23L12 16.2l-4.7 2.46.9-5.23-3.8-3.7 5.25-.77z" fill="currentColor" stroke="currentColor" stroke-width="2.3" stroke-linejoin="round"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 11v6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.3" fill="currentColor"/></svg>',
    more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="19" cy="12" r="1.9" fill="currentColor"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',

    playlist: '<svg viewBox="0 0 24 24"><path d="M3 6h12M3 11h12M3 16h6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M15 12.5 21.5 16 15 19.5z" fill="currentColor"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    listAdd: '<svg viewBox="0 0 24 24"><path d="M3 5h11M3 10h11M3 15h6M17.5 11v8M13.5 15h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    // 끌기 손잡이: 점 6개(2줄 × 3칸)
    grip: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>',
    trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  };
  const CHEVRON = '<svg class="chev" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  // 화면에 보이는 항목만 작은 앨범아트를 불러온다.
  // 같은 앨범의 트랙은 그림 글자열(data URL)이 똑같으므로 하나만 두고 함께 쓴다. 긴 목록에서 같은 그림이 트랙 수만큼 쌓이지 않는다.
  // 서로 다른 그림이 THUMB_LIMIT(글자 수)보다 많아지면 비운다. 네이티브가 파일로 저장해 두므로 다시 읽어도 빠르다.
  const thumbCache = new Map(), thumbPool = new Map(), THUMB_LIMIT = 16e6;
  let thumbChars = 0;
  function clearThumbs() { thumbCache.clear(); thumbPool.clear(); thumbChars = 0; }
  function keepThumb(key, url) {
    if (url && !thumbPool.has(url)) {
      if (thumbChars + url.length > THUMB_LIMIT) clearThumbs();
      thumbPool.set(url, url);
      thumbChars += url.length;
    }
    const kept = url ? thumbPool.get(url) : url;
    thumbCache.set(key, kept);
    return kept;
  }
  const thumbWatcher = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      thumbWatcher.unobserve(e.target);
      const { uri, size } = e.target.dataset;
      B.getThumb(uri, size ? Number(size) : undefined).catch(() => null).then(url => {
        showThumb(e.target, keepThumb(uri + '|' + size, url));
      });
    }
  }, { rootMargin: '200px' });
  function showThumb(tileEl, url) {
    url = url || noArtImage;
    if (!url) return;
    const img = el('img');
    img.alt = ''; img.src = url;
    tileEl.textContent = '';
    tileEl.append(img);
  }
  function watchThumb(tileEl, uri, size) {
    const key = uri + '|' + (size || '');
    if (thumbCache.has(key)) { showThumb(tileEl, thumbCache.get(key)); return; }
    tileEl.dataset.uri = uri;
    tileEl.dataset.size = size || '';
    thumbWatcher.observe(tileEl);
  }

  // tile: 아이콘 이름 또는 { text, cls }. thumb를 주면 앨범아트가 있을 때 아이콘을 대신한다.
  function row({ tile, name, sub, memo, onTap, chevron, thumb }) {
    const li = el('li'), b = el('button', 'main');
    b.onclick = onTap;
    const t = el('span', 'tile ' + (tile.cls || tile));
    if (tile.text !== undefined) t.textContent = tile.text; else t.innerHTML = ICONS[tile];
    if (thumb) watchThumb(t, thumb);
    const text = el('span', 'text');
    text.append(el('div', 'name ellipsis', name));
    if (sub) text.append(el('div', 'sub ellipsis', sub));
    if (memo) text.append(el('div', 'memo', memo));
    b.append(t, text);
    if (chevron) b.insertAdjacentHTML('beforeend', CHEVRON);
    li.append(b);
    return li;
  }
  function action(icon, label, onTap) {
    const b = el('button', 'act'); b.innerHTML = ICONS[icon]; b.setAttribute('aria-label', label); b.onclick = onTap;
    return b;
  }
  // ---- 트랙별 들은 만큼 ----
  // 재생 서비스가 저장한 이어듣기 위치와 '끝까지 들음' 표시로 계산한다. 다 들은 곡은 위치가 지워지므로 따로 표시해 둔다.
  // 목록을 그릴 때 trackProg로 표시해 두면 다음 프레임에 한꺼번에 읽어서 막대와 퍼센트를 붙인다.
  // 같은 파일도 폴더 탭과 앨범 탭에서 주소가 다르다. 네이티브가 알려 준 실제 파일 경로(keys)로 묶어 어디서나 같은 진행률을 보여 준다.
  const progPos = new Map(), progDone = new Set(), progKeys = new Map();
  const pk = uri => progKeys.get(uri) || uri;
  async function loadProgress(list) {
    if (!list.length) return;
    const now = track(), uris = now && !progKeys.has(now.uri) && !list.includes(now.uri) ? [...list, now.uri] : list;
    const r = await B.getResume('', uris).catch(() => null);
    if (!r) return;
    for (const [u, key] of Object.entries(r.keys || {})) progKeys.set(u, key);
    const cur = track(), done = new Set(r.done || []);
    for (const u of uris) {
      const key = pk(u);
      if (cur && key === pk(cur.uri) && progPos.has(key)) continue; // 재생 중인 곡은 화면의 위치가 더 새롭다.
      progPos.set(key, (r.positions || {})[u] || 0);
      if (done.has(u)) progDone.add(key); else progDone.delete(key);
    }
  }
  // 들은 시간(ms). 다시 듣는 중이면 그 위치를, 아니면 끝까지 들었을 때 전체 길이를.
  function heardOf(t) {
    const dur = t.duration || 0, p = progPos.get(pk(t.uri)) || 0;
    if (p > 0) return dur ? Math.min(p, dur) : p;
    return progDone.has(pk(t.uri)) ? dur : 0;
  }
  const pctOf = (h, total) => (!total || h <= 0 ? 0 : h >= total ? 100 : Math.min(99, Math.max(1, Math.floor(h / total * 100))));
  function progLine(host, ratio, label, done) {
    let line = host.querySelector(':scope > .progLine');
    if (!line) {
      line = el('div', 'progLine');
      const bar = el('span', 'progBar');
      bar.append(el('i'));
      line.append(bar, el('span', 'progTxt'));
      host.append(line);
    }
    line.hidden = label === null;
    line.classList.toggle('done', !!done);
    line.firstChild.firstChild.style.width = Math.min(100, Math.max(0, ratio) * 100) + '%';
    line.lastChild.textContent = label || '';
  }
  function paintTrack(li) {
    const t = { uri: li.dataset.prog, duration: Number(li.dataset.dur) || 0 }, h = heardOf(t);
    const done = progDone.has(pk(t.uri)) && !(progPos.get(pk(t.uri)) > 0);
    const text = li.querySelector('.text');
    if (!text) return;
    if (done) progLine(text, 1, '100%', true);
    else progLine(text, t.duration ? h / t.duration : 0, h > 0 ? pctOf(h, t.duration) + '%' : null, false);
  }
  function trackProg(li, t) {
    li.dataset.prog = t.uri;
    li.dataset.dur = t.duration || 0;
    scheduleProg();
    return li;
  }
  let progFrame = 0;
  function scheduleProg() {
    if (progFrame) return;
    progFrame = requestAnimationFrame(async () => {
      progFrame = 0;
      const rows = [...document.querySelectorAll('li[data-prog]:not([data-pp])')];
      if (!rows.length) return;
      for (const li of rows) li.dataset.pp = '1';
      await loadProgress([...new Set(rows.map(li => li.dataset.prog))]);
      for (const li of rows) { li.dataset.pk = pk(li.dataset.prog); paintTrack(li); }
      paintCollHeader();
    });
  }
  const progRows = uri => document.querySelectorAll(`li[data-pk="${CSS.escape(pk(uri))}"]`);
  // 재생 중인 곡의 위치를 목록에 바로 반영한다. 끝 가까이에서 다음 곡으로 넘어가면 다 들은 것으로 본다.
  let liveUri = null, liveAt = 0;
  function liveProgress() {
    const cur = track();
    if (liveUri && (!cur || cur.uri !== liveUri)) {
      const prev = liveUri;
      liveUri = null;
      for (const li of progRows(prev)) paintTrack(li);
    }
    if (!cur || !folder) return;
    const dur = duration || cur.duration || 0;
    if (dur && position >= dur - 3000) { progPos.set(pk(cur.uri), 0); progDone.add(pk(cur.uri)); }
    else if (position > 0) progPos.set(pk(cur.uri), position);
    liveUri = cur.uri;
    const now = Date.now();
    if (now - liveAt < 900) return;
    liveAt = now;
    for (const li of progRows(cur.uri)) paintTrack(li);
    paintCollHeader();
    if (browsing && browsing.path === folder.path) { headLast = { path: folder.path, uri: cur.uri }; paintFolderHead(); }
    liveDirRows();
  }
  // 재생목록: '들은 분량 | 전체 분량 (%)'
  function heardLabel(tracks) {
    const total = tracks.reduce((a, t) => a + (t.duration || 0), 0), h = tracks.reduce((a, t) => a + heardOf(t), 0);
    return { total, h, text: `${fmt(h)} | ${fmt(total)} (${pctOf(h, total)}%)` };
  }
  function paintCollHeader() {
    if ($('sheet').hidden || sheetMode !== 'coll' || !sheetColl || !sheetColl.playlist) return;
    const { total, h, text } = heardLabel(sheetColl.tracks);
    let box = $('sheetProg');
    if (!box) { box = el('div', 'sheetProg'); box.id = 'sheetProg'; $('sheetPath').after(box); }
    box.hidden = !sheetColl.tracks.length;
    progLine(box, total ? h / total : 0, text, total > 0 && h >= total);
  }

  // 연 폴더의 위쪽: 이 폴더를 들은 만큼 막대와 퍼센트, 그 아래에 마지막으로 들은 트랙
  let headLast = null; // { path, uri }
  function paintFolderHead() {
    const r = browsing, box = $('folderProg');
    if (!r || !r.tracks.length || $('folderHead').hidden || libTab !== 'folder') { box.hidden = true; return; }
    const total = r.tracks.reduce((a, t) => a + (t.duration || 0), 0), h = r.tracks.reduce((a, t) => a + heardOf(t), 0);
    const pct = pctOf(h, total);
    box.hidden = false;
    progLine(box, total ? h / total : 0, pct + '%', pct >= 100);
    const last = headLast && headLast.path === r.path ? r.tracks.find(t => t.uri === headLast.uri) : null;
    $('folderLast').hidden = !last;
    $('folderLast').textContent = last ? '마지막으로 들은 트랙 · ' + last.title : '';
  }
  async function refreshFolderHead() {
    const r = browsing;
    if (!r || !r.tracks.length) { paintFolderHead(); return; }
    if (headLast && headLast.path !== r.path) headLast = null;
    paintFolderHead();
    const [saved] = await Promise.all([B.getResume(r.path, []).catch(() => null), loadProgress(r.tracks.map(t => t.uri))]);
    if (browsing !== r) return;
    const cur = track();
    const uri = folder && folder.path === r.path && cur ? cur.uri : saved && saved.uri;
    if (uri) headLast = { path: r.path, uri };
    paintFolderHead();
  }

  // ---- 폴더 즐겨찾기 ----
  const favs = () => load('favorites', []);
  const isFav = path => favs().some(f => f.path === path);
  function toggleFav(item) {
    const list = favs();
    save('favorites', isFav(item.path) ? list.filter(f => f.path !== item.path) : [...list, item]);
  }
  function starButton(item) {
    const b = action(isFav(item.path) ? 'starOn' : 'star', '즐겨찾기', () => {
      toggleFav(item);
      const on = isFav(item.path);
      b.innerHTML = ICONS[on ? 'starOn' : 'star'];
      b.classList.toggle('on', on);
    });
    b.classList.add('star');
    b.classList.toggle('on', isFav(item.path));
    return b;
  }
  function closeSheet() {
    markQuery = $('markSearch').value = ''; markPick = null;
    // 재생목록의 북마크 리스트는 그 재생목록으로 돌아간다.
    if (sheetMode === 'collMarks' && sheetColl) { sheetMode = 'coll'; renderSheet(); rememberUi(); return; }
    if (sheetMode === 'coll' && collBack === 'favs') { collBack = null; openSheet('favs'); return; }
    if (sheetMode === 'coll' && collBack === 'archive') { collBack = null; openSheet('archive'); $('sheetList').scrollTop = arch.top; return; }
    if (sheetMode === 'archive') { show('folders'); if (libTab !== 'history' || $('histWrap').hidden) setTab('history'); return; }
    if (sheetMode === 'coll') {
      show('folders');
      if (playlistsShown()) { const keep = $('libList').scrollTop; renderPlaylists(); $('libList').scrollTop = keep; }
      return;
    }
    if (sheetMode === 'favs') {
      if (browsing && libTab === 'folder') renderBrowser();
      show('folders');
      // 즐겨찾기에서 별을 뺐을 수 있으니 앨범 목록의 별을 맞춘다.
      if (libTab === 'albums' && !libQuery) {
        const set = albumFavs();
        for (const li of $('libList').querySelectorAll('li.albumItem')) {
          const b = li.querySelector('.albumStar'), on = set.has(li.dataset.fav);
          b.innerHTML = ICONS[on ? 'starOn' : 'star'];
          b.classList.toggle('on', on);
        }
      }
    } else show('player');
  }
  function fmtSize(n) {
    if (n >= 1073741824) return (n / 1073741824).toFixed(1) + 'GB';
    if (n >= 1048576) return Math.round(n / 1048576) + 'MB';
    return Math.max(1, Math.round(n / 1024)) + 'KB';
  }

  // ---- 파일 탐색 ----
  function toast(text, actionLabel, onAction) {
    clearTimeout(toastTimer);
    const box = $('toast');
    box.textContent = '';
    box.append(el('span', '', text));
    if (actionLabel) {
      const b = el('button', '', actionLabel);
      b.onclick = () => { box.hidden = true; onAction(); };
      box.append(b);
    }
    box.hidden = false;
    toastTimer = setTimeout(() => { box.hidden = true; }, actionLabel ? 5000 : 3000);
  }
  function hideBusy() { clearTimeout(busyTimer); $('busy').hidden = true; }
  // 폴더를 읽는 동안 오래 걸리면(트랙 길이 계산, ZIP 풀기) 네이티브가 알려 와서 '불러오는 중'을 띄운다.
  // 읽기가 모두 끝나면 반드시 닫는다. quiet: 뒤에서 몰래 읽을 때는 창을 띄우지 않는다.
  let listingLoud = 0;
  function listDir(path, quiet) {
    if (!quiet) listingLoud++;
    return B.listDir(path).finally(() => { if (!quiet && --listingLoud === 0) hideBusy(); });
  }
  async function browse(path) {
    if (picking && (!browsing || path !== browsing.path)) { picking = null; renderPickBar(); }
    if (libTab !== 'folder') setTab('folder', true);
    try {
      browsing = await listDir(path);
    } catch (e) {
      hideBusy();
      alert(e.message || '폴더를 열지 못했습니다.');
      if (!browsing) browsing = await listDir('');
      return null;
    }
    hideBusy();
    renderBrowser();
    show('folders');
    return browsing;
  }
  function renderBrowser() {
    const r = browsing, ul = $('browseList');
    $('access').hidden = true;
    $('browseList').hidden = false;
    $('folderHead').hidden = false;
    $('btnUp').hidden = r.parent == null;
    $('browseTitle').textContent = r.name;
    const nav = $('crumbs'); nav.textContent = '';
    r.crumbs.forEach((c, i) => {
      if (i) nav.append(el('i', '', '›'));
      const b = el('button', '', c.name);
      b.onclick = () => browse(c.path);
      nav.append(b);
    });
    nav.scrollLeft = nav.scrollWidth;

    const total = r.tracks.reduce((s, t) => s + t.duration, 0);
    const parts = [];
    if (r.dirs.length) parts.push('폴더 ' + r.dirs.length);
    if (r.zips.length) parts.push('ZIP ' + r.zips.length);
    if (r.tracks.length) parts.push(`트랙 ${r.tracks.length}개 · ${fmt(total)}`);
    $('browseInfo').textContent = parts.join('  ·  ');
    // 북마크 내보내기는 트랙이 있는 폴더 안에서만. 폴더만 늘어놓은 바깥 목록에는 두지 않는다.
    $('btnExportFolder').hidden = !r.tracks.length || !marks().some(m => inScope(m, { path: r.path, name: r.name }, 'here'));
    const here = folder && folder.path === r.path;
    $('btnResume').hidden = !r.tracks.length;
    $('btnConnect').hidden = !(storeMode && r.isRoot);
    $('btnResume').textContent = here ? '재생 화면' : '이어듣기';

    ul.textContent = '';
    ul.classList.toggle('picking', !!picking);
    renderPickBar();
    if (!picking && r.tracks.length) cloudRow(ul, r);
    for (const d of r.dirs) {
      const li = row({ tile: 'folder', name: d.name, sub: d.count ? `트랙 ${d.count}개` : '', onTap: () => (picking ? togglePick(d, li) : browse(d.path)) });
      if (picking) {
        const mark = el('span', 'pickMark');
        mark.innerHTML = ICONS.check;
        li.append(mark);
        li.classList.toggle('picked', picking.has(d.path));
        li.classList.add('pickable');
      } else if (d.tree) {
        li.append(action('trash', '연결 해제', () => disconnect(d)));
        // 웹앱에서 가져온 폴더는 앱 안에서 보이는 이름을 바꿀 수 있다.
        if (canRenameFolder) manageable(li, { kind: 'dir', tile: 'folder', path: d.path, name: d.name, tree: d.tree, sub: d.count ? `트랙 ${d.count}개` : '폴더' });
      } else {
        li.append(starButton({ path: d.path, name: d.name, where: pathText(r) }));
        manageable(li, { kind: 'dir', tile: 'folder', path: d.path, name: d.name, sub: d.count ? `트랙 ${d.count}개` : '폴더' });
      }
      if (!picking) li.dataset.dir = d.path;
      ul.append(li);
    }
    for (const z of r.zips) {
      const li = row({ tile: 'zip', name: z.name, sub: `ZIP · ${fmtSize(z.size)}`, onTap: () => browse(z.path) });
      li.append(starButton({ path: z.path, name: z.name, zip: true, where: pathText(r) }));
      if (!r.zip) manageable(li, { kind: 'zip', tile: 'zip', path: z.path, name: z.name, sub: `ZIP · ${fmtSize(z.size)}` });
      ul.append(li);
    }
    for (const g of r.eggs) {
      const li = row({ tile: 'zip', name: g.name, sub: `EGG · ${fmtSize(g.size)} · 열 수 없음`, onTap: () => alert('EGG 형식은 아직 지원하지 않습니다.\n알집이나 반디집에서 ZIP으로 변환해 주세요.') });
      li.classList.add('off');
      manageable(li, { kind: 'file', tile: 'zip', path: g.path, name: g.name, sub: `EGG · ${fmtSize(g.size)}` });
      ul.append(li);
    }
    for (const u of r.unplayable || []) {
      const kind = u.name.split('.').pop().toUpperCase();
      const li = row({ tile: 'track', name: u.name, sub: `${kind} · ${fmtSize(u.size)} · 재생 불가`, onTap: () => toast(`${kind} 형식은 재생할 수 없습니다.`) });
      li.classList.add('off');
      manageable(li, { kind: 'file', tile: 'track', path: u.path, name: u.name, sub: `${kind} · ${fmtSize(u.size)}` });
      ul.append(li);
    }
    r.tracks.forEach((t, i) => {
      const li = trackProg(row({ tile: 'track', thumb: t.uri, name: t.title, sub: fmt(t.duration), onTap: () => playFrom(r, i) }), t);
      li.append(action('info', '자세히 보기', () => openInfo(t)));
      if (!r.zip) manageable(li, { kind: 'track', tile: 'track', thumb: t.uri, path: t.uri, name: t.title, sub: fmt(t.duration), track: t });
      if (here && i === index) li.classList.add('on');
      ul.append(li);
    });
    $('browseEmpty').hidden = ul.childElementCount > 0;
    refreshFolderHead();
    paintDirRows(r);
    renderMini();
  }
  // ---- 폴더 줄: 재생 중 표시와 들은 만큼 ----
  // 한 번이라도 들은 폴더만 안을 읽는다. 폴더 줄에는 '음악 N개 · 34%'와 얇은 막대를,
  // 바로 아래 하위 줄에는 재생 중이거나 마지막으로 들은 트랙을 두고, 누르면 그 트랙으로 간다.
  // 읽은 폴더는 앱을 쓰는 동안 기억한다.
  const dirInfo = new Map();
  const playingIn = p => !!(folder && !folder.virtual && (folder.path === p || folder.path.startsWith(p + '/')));
  // 재생 중: 막대 세 개가 박자를 달리해 차례로 오르내린다(이퀄라이저). 움직임은 tickDirs가 맡는다.
  const EQ_ICON = '<svg viewBox="0 0 24 24"><rect class="eq1" x="4" y="4" width="4" height="16" rx="1.2"/><rect class="eq2" x="10" y="4" width="4" height="16" rx="1.2"/><rect class="eq3" x="16" y="4" width="4" height="16" rx="1.2"/></svg>';
  const PLAY_ICON = '<svg viewBox="0 0 24 24"><path d="' + PLAY + '" fill="currentColor"/></svg>';
  function markPlayingDirs() {
    for (const li of $('browseList').querySelectorAll('li[data-dir]')) {
      const on = playingIn(li.dataset.dir);
      li.classList.toggle('on', on);
      if (li._child) li._child.classList.toggle('on', on);
      discArt(li, on && track() ? track().uri : null);
    }
  }
  // 재생 중인 폴더의 CD 회전과 이퀄라이저 막대를 1초에 20번만 움직인다.
  // CSS 애니메이션은 작은 그림 하나 때문에 화면 전체를 1초에 120번 다시 그려서 CPU를 많이 썼다. 안 보이거나 멈추면 쉰다.
  const DISC_MS = 9000, EQ_MS = 1400;
  let discAngle = 0, dirTimer = 0, dirTickAt = 0;
  function tickDirs() {
    const now = performance.now(), dt = Math.min(200, now - dirTickAt);
    dirTickAt = now;
    tickWave(dt); // 배경도 같은 박자로 움직여야 화면을 한 번만 다시 그린다.
    const list = $('browseList');
    if (document.hidden || !list.offsetParent) return;
    const seen = node => { const r = node.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; };
    discAngle = (discAngle + dt / DISC_MS * 360) % 360;
    for (const g of list.querySelectorAll('li.on .fdSpin')) if (seen(g)) g.style.transform = `rotate(${discAngle.toFixed(1)}deg)`;
    const t = now % EQ_MS / EQ_MS, peak = t < .5 ? t * 4 : 4 - t * 4; // 0 → 2 → 0
    for (const icon of list.querySelectorAll('.dtIcon.live')) {
      if (!seen(icon)) continue;
      icon.querySelectorAll('rect').forEach((r, i) => {
        const near = Math.max(0, 1 - Math.abs(peak - i));
        r.style.transform = `scaleY(${(.3 + .7 * near * near * (3 - 2 * near)).toFixed(2)})`;
      });
    }
  }
  function moveDirs(on) {
    clearInterval(dirTimer);
    dirTimer = 0;
    if (!on || still()) return;
    dirTickAt = performance.now();
    dirTimer = setInterval(tickDirs, 50);
  }
  // 재생 중인 폴더의 CD에는 지금 트랙의 앨범아트를 입힌다. 없으면 무지갯빛 CD 그대로 둔다('없을 때 그림' 설정은 쓰지 않는다).
  async function discArt(li, uri) {
    const tile = li.querySelector('.tile.folder'), img = tile && tile.querySelector('.fdArt');
    if (!img) return;
    if (uri) tile.querySelector('.fdSpin').style.transform = `rotate(${discAngle.toFixed(1)}deg)`; // 목록을 다시 그려도 돌던 자리에서 잇는다.
    if (li._discUri === uri) return;
    li._discUri = uri;
    const key = uri + '|';
    const url = !uri ? null : thumbCache.has(key) ? thumbCache.get(key) : keepThumb(key, await B.getThumb(uri).catch(() => null));
    if (li._discUri !== uri) return; // 그사이 트랙이 바뀌었다.
    if (url) img.setAttribute('href', url); else img.removeAttribute('href');
    tile.classList.toggle('withArt', !!url);
  }
  function paintDirRow(li) {
    const g = li._prog, text = li.querySelector('.text');
    if (!g || !text) return;
    const tracks = g.dir.tracks;
    const total = tracks.reduce((a, t) => a + (t.duration || 0), 0), h = tracks.reduce((a, t) => a + heardOf(t), 0);
    const pct = pctOf(h, total);
    let sub = text.querySelector('.sub');
    if (!sub) { sub = el('div', 'sub ellipsis'); text.append(sub); }
    if (li._baseSub === undefined) li._baseSub = sub.textContent;
    sub.textContent = (li._baseSub ? li._baseSub + ' · ' : '') + pct + '%';
    let bar = text.querySelector(':scope > .dirBar');
    if (!bar) { bar = el('span', 'progBar dirBar'); bar.append(el('i')); text.append(bar); }
    bar.firstChild.style.width = (total ? Math.min(100, h / total * 100) : 0) + '%';
    bar.classList.toggle('done', pct >= 100);

    const i = tracks.findIndex(t => t.uri === g.lastUri), now = !!(folder && folder.path === li.dataset.dir);
    let c = li._child;
    if (!c) {
      c = el('li', 'dirTrack');
      const b = el('button', 'main');
      b.append(el('span', 'dtIcon'), el('span', 'dtTag'), el('span', 'dtName ellipsis'));
      b.insertAdjacentHTML('beforeend', CHEVRON);
      c.append(b);
      li.after(c);
      li._child = c;
    }
    c.hidden = i < 0;
    li.classList.toggle('grouped', i >= 0);
    if (i < 0) return;
    const b = c.firstChild;
    // 상태가 바뀔 때만 아이콘을 갈아 끼운다. 매번 바꾸면 막대 움직임이 처음으로 되돌아간다.
    const icon = b.children[0], live = !!(now && playing);
    if (icon.dataset.live !== String(live)) { icon.innerHTML = live ? EQ_ICON : PLAY_ICON; icon.dataset.live = live; }
    icon.classList.toggle('live', live);
    b.children[1].textContent = now ? '재생 중' : '이어듣기';
    b.children[2].textContent = tracks[i].title;
    b.setAttribute('aria-label', (now ? '재생 중인 트랙으로 가기: ' : '이어듣기: ') + tracks[i].title);
    b.onclick = () => (now ? show('player') : playFrom(g.dir, i));
    c.classList.toggle('on', li.classList.contains('on'));
  }
  async function paintDirRows(r) {
    markPlayingDirs();
    for (const li of [...$('browseList').querySelectorAll('li[data-dir]')]) {
      if (browsing !== r) return;
      const p = li.dataset.dir, here = folder && folder.path === p;
      const saved = here ? null : await B.getResume(p, []).catch(() => null);
      const lastUri = here && track() ? track().uri : saved && saved.uri;
      if (!lastUri) continue;
      let dir = here ? folder : dirInfo.get(p);
      if (!dir) {
        dir = await B.listDir(p).catch(() => null);
        dirInfo.set(p, dir || { path: p, tracks: [] });
      }
      if (!dir || !dir.tracks.length) continue;
      await loadProgress(dir.tracks.map(t => t.uri));
      if (browsing !== r || !li.isConnected) return;
      li._prog = { dir, lastUri };
      paintDirRow(li);
    }
  }
  // 재생 상태가 바뀌면 폴더 줄의 강조와 하위 줄을 맞춘다.
  function liveDirRows() {
    if (!browsing || $('browseList').hidden) return;
    markPlayingDirs();
    const cur = track();
    for (const li of $('browseList').querySelectorAll('li[data-dir]')) {
      if (folder && cur && li.dataset.dir === folder.path) li._prog = { dir: folder, lastUri: cur.uri };
      if (li._prog) paintDirRow(li);
    }
  }
  // ---- 여러 폴더 골라서 태그 편집 ----
  // 폴더를 누를 때마다 고르고 풀고, 아래 막대에서 한꺼번에 편집한다. 다른 폴더로 옮기면 고르기를 끝낸다.
  let picking = null; // 고른 폴더: Map(경로 → 폴더)
  function startPicking(first) {
    picking = new Map();
    if (first) picking.set(first.path, { path: first.path, name: first.name });
    renderBrowser();
  }
  function stopPicking() {
    if (!picking) return;
    picking = null;
    if (browsing && libTab === 'folder') renderBrowser(); else renderPickBar();
  }
  function togglePick(d, li) {
    if (picking.has(d.path)) picking.delete(d.path); else picking.set(d.path, { path: d.path, name: d.name });
    li.classList.toggle('picked', picking.has(d.path));
    renderPickBar();
  }
  function renderPickBar() {
    $('pickBar').hidden = !picking;
    if (!picking) return;
    const dirs = browsing ? browsing.dirs.filter(d => !d.tree) : [];
    $('pickCount').textContent = picking.size ? `폴더 ${picking.size}개 선택` : '태그를 고칠 폴더를 누르세요';
    $('pickGo').disabled = !picking.size;
    $('pickAll').textContent = dirs.length && dirs.every(d => picking.has(d.path)) ? '선택 해제' : '모두 선택';
  }
  $('pickCancel').onclick = stopPicking;
  $('pickAll').onclick = () => {
    const dirs = browsing.dirs.filter(d => !d.tree);
    const all = dirs.every(d => picking.has(d.path));
    picking.clear();
    if (!all) for (const d of dirs) picking.set(d.path, { path: d.path, name: d.name });
    renderBrowser();
  };
  $('pickGo').onclick = () => {
    const dirs = [...picking.values()];
    stopPicking();
    editFoldersTags(dirs);
  };
  let nowArtist = ''; // 재생 중인 트랙의 아티스트(태그)
  function renderMini() {
    const t = track();
    $('mini').hidden = !t;
    if (!t) return;
    const total = folderTotal();
    $('miniTitle').textContent = t.title;
    // 아랫줄: 아티스트명. 없으면 트랙이 들어 있는 폴더 이름(모르면 재생 중인 목록 이름)
    const dirName = (t.dir || '').split('/').filter(Boolean).pop();
    $('miniFolder').textContent = nowArtist || (folder.virtual ? dirName : folder.name) || folder.name;
    $('miniBar').style.width = (total ? folderPos() / total * 100 : 0) + '%';
    $('miniIcon').setAttribute('d', playing ? PAUSE : PLAY);
  }
  // ---- 파일 관리 (길게 누르기) ----
  // 안드로이드만 파일을 바꿀 수 있다. iOS·웹앱에서는 메뉴를 붙이지 않는다.
  const canManage = typeof B.deleteItem === 'function';
  $('gestureManage').hidden = !canManage;
  // 웹앱: 파일은 못 바꾸지만 가져온 폴더의 이름은 바꿀 수 있다.
  const canRenameFolder = typeof B.renameFolder === 'function';
  $('gestureRename').hidden = !canRenameFolder;
  const under = (child, parent) => !!child && !!parent && (child === parent || child.startsWith(parent + '/') || child.startsWith(parent + '%2F'));
  // 웹에서는 꾹 눌렀다 떼는 순간에도 click이 와서, 방금 연 메뉴의 바깥을 누른 것이 되어 닫힌다. 그 click 한 번만 버린다.
  function dropReleaseClick() {
    const eat = e => { e.stopPropagation(); e.preventDefault(); off(); };
    const up = () => setTimeout(off, 400);
    const ends = ['pointerup', 'pointercancel'];
    function off() {
      window.removeEventListener('click', eat, true);
      window.removeEventListener('pointerdown', off, true);
      for (const t of ends) window.removeEventListener(t, up, true);
    }
    window.addEventListener('click', eat, true);
    window.addEventListener('pointerdown', off, true);
    for (const t of ends) window.addEventListener(t, up, true);
  }
  // 길게 누르면 handler를 부른다. 손가락이 움직이면 스크롤로 보고 취소한다.
  function onLongPress(li, handler) {
    let timer = 0, sx = 0, sy = 0, fired = false, down = false;
    const cancel = () => { clearTimeout(timer); timer = 0; li.classList.remove('pressing'); };
    const fire = () => { cancel(); fired = true; if (down) dropReleaseClick(); if (navigator.vibrate) navigator.vibrate(12); handler(); };
    li.addEventListener('pointerdown', e => {
      if (e.button > 0 || e.target.closest('.act')) return;
      fired = false; down = true; sx = e.clientX; sy = e.clientY;
      clearTimeout(timer);
      li.classList.add('pressing');
      timer = setTimeout(fire, 500);
    });
    li.addEventListener('pointermove', e => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
    for (const t of ['pointerup', 'pointercancel', 'pointerleave']) li.addEventListener(t, () => { down = false; cancel(); });
    // 안드로이드 WebView는 길게 누르면 contextmenu도 보낸다. 시스템 메뉴 대신 우리 메뉴를 띄운다.
    li.addEventListener('contextmenu', e => { e.preventDefault(); if (!fired && !e.target.closest('.act')) fire(); });
    li.addEventListener('click', e => { if (fired) { fired = false; e.stopPropagation(); e.preventDefault(); } }, true);
  }
  // kind: dir, zip, track, file(EGG·재생 불가 파일)
  // 꾹 누르면 메뉴. 파일을 고칠 수 없는 환경에서도 폴더는 '청취 기록 초기화'가 있어서 메뉴를 연다.
  function manageable(li, item) {
    if ((canManage || item.kind === 'dir') && item.path) onLongPress(li, () => { if (!picking) openItemMenu(item); });
  }

  // 지금 재생 중인 곡이나 폴더를 건드리는지
  function affectsPlaying(item) {
    if (!folder) return false;
    if (item.kind === 'track') return !!track() && track().uri === item.path;
    if (item.kind === 'dir') return under(folder.zip ? folder.parent : folder.path, item.path);
    if (item.kind === 'zip') return !!folder.zip && folder.parent === browsing.path && (folder.name === item.name || folder.name === item.name.replace(/\.zip$/i, ''));
    return false;
  }
  function blockedByPlayback(item) {
    if (!playing || !affectsPlaying(item)) return false;
    toast('재생 중인 파일입니다. 일시정지한 뒤 다시 해 주세요.');
    return true;
  }
  async function refreshBrowser() {
    if (!browsing) return;
    try { browsing = await listDir(browsing.path); } catch (e) { browsing = await listDir(browsing.parent || '').catch(() => browsing); }
    renderBrowser();
  }

  // 예전 버전에서 연결한 폴더는 읽기 권한만 있다. 그 자리에서 쓰기 권한을 다시 받고 한 번 더 해 본다.
  async function writable(path, op) {
    try { return await op(); } catch (e) {
      if (e.code !== 'READ_ONLY' || !B.grantWrite) throw e;
      const deny = text => Object.assign(new Error(text), { denied: true });
      if (!confirm("이 폴더는 예전 버전에서 읽기 권한만 받아 연결되어 있어 파일을 바꿀 수 없습니다.\n\n다음 화면에서 같은 폴더가 열리면 아래의 '이 폴더 사용'을 누르고 '허용'을 눌러 주세요.")) throw deny('쓰기 권한이 없어 저장하지 않았습니다.');
      const r = await B.grantWrite(path).catch(() => ({}));
      if (!r.granted) throw deny(r.other ? '다른 폴더를 골랐습니다. 처음 연결한 폴더를 그대로 골라 주세요.' : '쓰기 권한을 받지 못했습니다.');
      return await op();
    }
  }

  let menuItem = null;
  function openItemMenu(item) {
    menuItem = item;
    const tile = $('itemMenuTile');
    tile.className = 'tile ' + item.tile;
    tile.innerHTML = ICONS[item.tile];
    if (item.thumb) watchThumb(tile, item.thumb);
    $('itemMenuTitle').textContent = item.name;
    $('itemMenuSub').textContent = item.sub || '';
    const list = $('itemMenuList');
    list.textContent = '';
    const add = (label, fn, danger) => {
      const b = el('button', danger ? 'danger' : '', label);
      b.onclick = () => { $('itemMenu').hidden = true; fn(); };
      list.append(b);
    };
    if (item.kind === 'track') {
      add('태그 편집', () => openTagEditor([item.track]));
      if (browsing.tracks.length > 1) add(`이 폴더 전체 태그 편집 (트랙 ${browsing.tracks.length}개)`, () => openTagEditor(browsing.tracks.slice(), browsing.name));
      add('재생목록에 추가', () => addToPlaylist([snapTrack(item.track, browsing)]));
      const t = snapTrack(item.track, browsing);
      if (hasMarks(t)) add('이 트랙의 북마크 내보내기', () => exportTrack(t));
      add('자세히 보기', () => openInfo(item.track));
    }
    if (item.kind === 'dir') {
      add('청취 기록 초기화', () => resetListening(item));
      if (canManage) {
        add('폴더 안 트랙 태그 편집', () => editFolderTags(item));
        if (browsing.dirs.filter(d => !d.tree).length > 1) add('여러 폴더 골라서 태그 편집', () => startPicking(item));
      }
    }
    if (item.tree && canRenameFolder) add('이름 바꾸기', () => renameFolder(item));
    if (canManage) {
      add('이름 바꾸기', () => openRename(item));
      add(item.kind === 'dir' ? '폴더 삭제' : '삭제', () => removeItem(item), true);
    }
    $('itemMenu').hidden = false;
  }

  // ---- 폴더 청취 기록 초기화 ----
  // 폴더 안 트랙의 들은 위치·다 들음 표시와 마지막 트랙을 지워 진행률을 0%로 되돌린다. 북마크와 기록 탭(달력)은 그대로 둔다.
  async function resetListening(item) {
    const isCurrent = !!(folder && folder.path === item.path);
    if (isCurrent && playing) { toast('재생 중인 폴더입니다. 일시정지한 뒤 다시 해 주세요.'); return; }
    const dir = isCurrent ? folder : await B.listDir(item.path).catch(() => null);
    if (!dir || !dir.tracks.length) { toast('이 폴더에는 트랙이 없습니다.'); return; }
    if (!confirm(`'${item.name}'의 청취 기록을 초기화할까요?\n들은 위치와 진행률이 처음으로 돌아갑니다.\n북마크는 지워지지 않습니다.`)) return;
    const uris = dir.tracks.map(t => t.uri);
    try { await B.resetResume(item.path, uris); } catch (e) { toast('초기화하지 못했습니다.'); return; }
    for (const u of uris) { progPos.set(pk(u), 0); progDone.delete(pk(u)); }
    if (headLast && headLast.path === item.path) headLast = null;
    // 지금 대기열에 올라 있는 폴더면 첫 트랙 처음으로 돌려놓는다.
    if (isCurrent) { await B.skipTo(0, 0); index = 0; position = 0; renderTrack(); renderProgress(); }
    if (browsing) renderBrowser();
    toast(`'${item.name}'의 청취 기록을 초기화했습니다.`);
  }

  // ---- 삭제 ----
  async function removeItem(item) {
    if (blockedByPlayback(item)) return;
    const what = item.kind === 'dir' ? `'${item.name}' 폴더와 그 안의 모든 파일` : `'${item.name}'`;
    if (!confirm(`${what}을(를) 삭제할까요?\n삭제한 파일은 되돌릴 수 없습니다.`)) return;
    try {
      await writable(item.path, () => B.deleteItem(item.path));
    } catch (e) {
      alert(e.message || '삭제하지 못했습니다.');
      return;
    }
    if (item.kind === 'dir' || item.kind === 'zip') save('favorites', favs().filter(f => !under(f.path, item.path)));
    tagCache.delete(item.path);
    await refreshBrowser();
    toast('삭제했습니다.');
  }

  // ---- 이름 바꾸기 ----
  let renaming = null, nameJob = null;
  function openRename(item) {
    if (blockedByPlayback(item)) return;
    renaming = item; nameJob = null;
    $('nameTitle').textContent = '이름 바꾸기';
    $('nameOk').textContent = '바꾸기';
    $('nameFrom').hidden = false;
    $('nameLabel').textContent = '새 이름';
    $('nameFrom').textContent = item.kind === 'track' ? item.name + ' (확장자는 그대로 둡니다)' : item.name;
    const input = $('nameInput');
    input.value = item.name;
    $('nameError').hidden = true;
    $('nameDialog').hidden = false;
    input.focus();
    // 파일은 확장자 앞까지만 골라 둔다.
    const dot = item.kind === 'zip' || item.kind === 'file' ? item.name.lastIndexOf('.') : -1;
    input.setSelectionRange(0, dot > 0 ? dot : item.name.length);
  }
  // 파일이 아닌 이름(재생목록 등)을 받는다.
  function askName(title, value, okText, onSave) {
    renaming = null; nameJob = onSave;
    $('nameTitle').textContent = title;
    $('nameOk').textContent = okText;
    $('nameFrom').hidden = true;
    $('nameLabel').textContent = '이름';
    const input = $('nameInput');
    input.value = value;
    $('nameError').hidden = true;
    $('nameDialog').hidden = false;
    input.focus();
    input.select();
  }
  function nameError(text) { $('nameError').textContent = text; $('nameError').hidden = false; }
  $('nameCancel').onclick = () => { $('nameDialog').hidden = true; };
  $('nameDialog').onclick = e => { if (e.target === $('nameDialog')) $('nameDialog').hidden = true; };
  $('nameInput').oninput = () => { $('nameError').hidden = true; };
  $('nameForm').onsubmit = async e => {
    e.preventDefault();
    const item = renaming, name = $('nameInput').value.trim();
    if (nameJob) {
      if (!name) { nameError('이름을 입력해 주세요.'); return; }
      const job = nameJob;
      nameJob = null;
      $('nameDialog').hidden = true;
      job(name);
      return;
    }
    if (!item) return;
    if (!name || name === item.name) { $('nameDialog').hidden = true; return; }
    if (/[\\/:*?"<>|]/.test(name)) { nameError('이름에 \\ / : * ? " < > | 는 쓸 수 없습니다.'); return; }
    if (name.startsWith('.')) { nameError('점(.)으로 시작하면 숨김 파일이 되어 목록에서 보이지 않습니다.'); return; }
    let to;
    try {
      to = await writable(item.path, () => B.renameItem(item.path, name, item.kind === 'track'));
    } catch (err) {
      nameError(err.message || '이름을 바꾸지 못했습니다.');
      return;
    }
    $('nameDialog').hidden = true;
    moveRefs(item, to, name);
    await refreshBrowser();
    // 곡 이름이 바뀌면 북마크가 새 파일을 가리키게 한다.
    if (item.kind === 'track') {
      const t = browsing.tracks.find(x => x.title === name);
      if (t) save('bookmarks', marks().map(m => (m.uri === item.path || (m.title === item.name && belongsTo(m, browsing)) ? { ...m, uri: t.uri, title: t.title } : m)));
    }
    toast('이름을 바꿨습니다.');
  }
  // 웹앱에서 가져온 폴더 이름 바꾸기. 경로는 그대로라서 북마크와 이어 듣기는 옮길 것이 없다.
  function renameFolder(item) {
    askName('폴더 이름 바꾸기', item.name, '바꾸기', async name => {
      if (name === item.name) return;
      try { await B.renameFolder(item.tree, name); } catch (e) { toast('이름을 바꾸지 못했습니다.'); return; }
      // 즐겨찾기에 적어 둔 위치('내 트랙 › 폴더')도 새 이름으로 맞춘다.
      save('favorites', favs().map(f => {
        if (!under(f.path, item.path) || !f.where) return f;
        const where = f.where.split(' › ');
        if (where[1] === item.name) where[1] = name;
        return { ...f, where: where.join(' › ') };
      }));
      library = null; // 앨범 태그가 없는 트랙은 폴더 이름이 앨범 이름이다.
      if (folder && folder.path === item.path) { folder.name = name; renderTrack(); renderMini(); }
      await refreshBrowser();
      toast('이름을 바꿨습니다.');
    });
  }
  // 폴더 이름이 바뀌면 그 안을 가리키던 북마크와 즐겨찾기 경로를 옮긴다.
  function moveRefs(item, to, name) {
    if (!to || to === item.path) return;
    if (item.kind === 'dir') {
      const move = p => (under(p, item.path) ? to + p.slice(item.path.length) : p);
      save('bookmarks', marks().map(m => ({ ...m, folder: move(m.folder), uri: move(m.uri) })));
      save('favorites', favs().map(f => ({ ...f, path: move(f.path), name: f.path === item.path ? name : f.name })));
    } else if (item.kind === 'zip') {
      save('favorites', favs().map(f => (f.path === item.path ? { ...f, path: to, name } : f)));
    }
  }

  // ---- 태그 편집 ----
  // [키, 이름, 넓게, 여러 줄]. 키는 네이티브 FileOps.KEYS와 같다.
  const TAG_FIELDS = [
    ['title', '제목', true], ['artist', '아티스트'], ['albumArtist', '앨범 아티스트'], ['album', '앨범', true],
    ['genre', '장르'], ['year', '연도'], ['track', '트랙 (3 또는 3/12)'], ['disc', '디스크'],
    ['composer', '작곡가'], ['lyricist', '작사가'], ['comment', '코멘트', true, true],
  ];
  let tagJob = null;
  function buildTagFields(batch) {
    const box = $('tagFields');
    box.textContent = '';
    for (const [key, label, wide, multi] of TAG_FIELDS) {
      if (batch && (key === 'title' || key === 'track')) continue; // 여러 트랙은 아래 선택지로 채운다.
      const l = el('label', wide ? 'wide' : '', label);
      const input = el(multi ? 'textarea' : 'input');
      if (multi) input.rows = 2;
      input.dataset.key = key;
      input.spellcheck = false;
      if (key === 'year' || key === 'track' || key === 'disc') input.inputMode = 'numeric';
      if (batch) { input.placeholder = '읽는 중…'; input.disabled = true; }
      input.oninput = () => { input.dataset.dirty = '1'; input.classList.add('changed'); $('tagError').hidden = true; };
      l.append(input);
      box.append(l);
    }
  }
  // 여러 트랙의 지금 태그를 읽는다. 파일 앞부분만 읽는 빠른 방법(getTags)을 쓴다.
  const TAG_KEY_OF = { '제목': 'title', '아티스트': 'artist', '앨범 아티스트': 'albumArtist', '앨범': 'album', '장르': 'genre', '연도': 'year', '트랙': 'track', '디스크': 'disc', '작곡가': 'composer', '작사가': 'lyricist', '코멘트': 'comment' };
  async function readBatchTags(job) {
    const n = job.tracks.length, out = job.tracks.map(() => ({}));
    let next = 0, done = 0;
    const work = async () => {
      while (next < n && tagJob === job) {
        const i = next++;
        const info = await tagsOf(job.tracks[i].uri);
        for (const p of (info ? info.tags : [])) {
          const k = TAG_KEY_OF[p.label];
          if (k && !(k in out[i])) out[i][k] = String(p.value || '').trim();
        }
        done++;
        if (tagJob === job) $('tagSave').textContent = `태그 읽는 중 ${done}/${n}`;
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, n) }, work));
    return out;
  }
  // 여러 트랙 편집: 값이 모두 같으면 그 값을 보여 주고, 다르면 고를 수 있게 목록으로 바꾼다. 모두 비어 있으면 빈칸.
  const KEEP = '#daa-keep#', CUSTOM = '#daa-custom#';
  function fillBatchFields(job, values) {
    for (const input of $('tagFields').querySelectorAll('[data-key]')) {
      const key = input.dataset.key, counts = new Map();
      for (const v of values) counts.set(v[key] || '', (counts.get(v[key] || '') || 0) + 1);
      input.disabled = false;
      input.placeholder = '';
      if (counts.size <= 1) {
        const only = counts.size ? [...counts.keys()][0] : '';
        input.value = job.original[key] = only;
        continue;
      }
      const sel = el('select', 'tagPick');
      const opt = (value, text) => { const o = el('option', '', text); o.value = value; sel.append(o); };
      opt(KEEP, `그대로 두기 (${counts.size}가지)`);
      for (const [v, c] of [...counts.entries()].sort((a, b) => b[1] - a[1])) opt(v, `${v || '(비어 있음)'} · 트랙 ${c}개`);
      opt(CUSTOM, '직접 입력…');
      input.hidden = true;
      input.placeholder = '모든 트랙에 넣을 값';
      sel.onchange = () => {
        const custom = sel.value === CUSTOM;
        input.hidden = !custom;
        sel.classList.toggle('changed', sel.value !== KEEP);
        $('tagError').hidden = true;
        if (custom) input.focus();
      };
      input.picker = sel;
      input.before(sel);
    }
  }
  // urls에 둘을 주면 반씩 나눠 보여 준다. null은 앨범아트 없음 칸이다.
  function showTagArt(url, second) {
    const box = $('tagArtBox');
    box.textContent = '';
    const split = second !== undefined;
    box.classList.toggle('split', split);
    const cell = u => {
      if (u) { const img = el('img'); img.alt = ''; img.src = u; return img; }
      const d = el('div', 'noArt'); d.innerHTML = ICONS.track; return d;
    };
    if (split) box.append(cell(url), cell(second));
    else if (url) box.append(cell(url));
    else box.innerHTML = ICONS.track;
  }
  // 여러 곡을 고치면 지금 들어 있는 앨범아트를 훑어 본다. 같은 그림은 같은 작은 그림으로 나온다.
  async function loadBatchArt(job) {
    const n = job.tracks.length;
    $('tagArtNote').textContent = '앨범아트 확인 중…';
    const urls = await Promise.all(job.tracks.map(t => B.getThumb(t.uri, 360).catch(() => null)));
    if (tagJob !== job || job.art || job.removeArt) return;
    const have = urls.filter(Boolean), kinds = [...new Set(have)];
    const tail = ' 넣은 그림은 모든 트랙에 들어갑니다.';
    $('tagArtRemove').hidden = !have.length;
    if (!have.length) { showTagArt(null); $('tagArtNote').textContent = '앨범아트가 없습니다.' + tail; return; }
    if (kinds.length === 1 && have.length === n) { showTagArt(kinds[0]); $('tagArtNote').textContent = '모든 트랙에 같은 앨범아트가 있습니다.' + tail; return; }
    if (kinds.length === 1) { showTagArt(kinds[0], null); $('tagArtNote').textContent = `트랙 ${n}개 중 ${have.length}개에만 앨범아트가 있습니다.` + tail; return; }
    showTagArt(kinds[0], kinds[1]);
    $('tagArtNote').textContent = `트랙마다 앨범아트가 다릅니다 (${kinds.length}종${have.length < n ? `, ${n - have.length}개는 없음` : ''}).` + tail;
  }
  function tagError(text) { $('tagError').textContent = text; $('tagError').hidden = false; }
  async function editFolderTags(item) {
    let r;
    try { r = await listDir(item.path); } catch (e) { toast(e.message || '폴더를 열지 못했습니다.'); return; }
    if (!r.tracks.length) { toast('이 폴더에는 트랙이 없습니다.'); return; }
    openTagEditor(r.tracks, r.name);
  }
  // 고른 폴더 여러 개의 트랙을 한꺼번에 편집한다. 트랙 번호는 폴더마다 1부터 매긴다.
  async function editFoldersTags(dirs) {
    const tracks = [], numbers = [];
    let used = 0;
    for (const d of dirs) {
      let r;
      try { r = await listDir(d.path); } catch (e) { toast(`'${d.name}'을(를) 열지 못했습니다.`); return; }
      if (!r.tracks.length) continue;
      used++;
      r.tracks.forEach((t, i) => { tracks.push(t); numbers.push([i + 1, r.tracks.length]); });
    }
    if (!tracks.length) { toast('고른 폴더에 트랙이 없습니다.'); return; }
    if (tracks.length === 1) { openTagEditor(tracks); return; }
    openTagEditor(tracks, used > 1 ? `폴더 ${used}개` : dirs.find(d => d).name, used > 1 ? numbers : null);
  }
  async function openTagEditor(tracks, folderName, numbers) {
    const batch = tracks.length > 1;
    const job = tagJob = { tracks, batch, numbers: numbers || null, original: {}, art: null, artUrl: null, removeArt: false, lib: libTagEdit };
    libTagEdit = false;
    buildTagFields(batch);
    $('tagTitle').textContent = batch ? '여러 트랙 태그 편집' : '태그 편집';
    $('tagSub').textContent = batch ? `${folderName} · 트랙 ${tracks.length}개` : tracks[0].title;
    $('tagBatch').hidden = !batch;
    $('tagNumber').checked = $('tagFromName').checked = false;
    $('tagError').hidden = true;
    $('tagArtNote').textContent = batch ? '넣은 그림은 모든 트랙에 들어갑니다.' : '';
    $('tagArtRemove').hidden = false;
    showTagArt(null);
    $('tagNumberText').textContent = job.numbers ? '트랙 번호를 폴더마다 파일 순서대로 매기기 (1/N, 2/N…)' : '트랙 번호를 파일 순서대로 매기기 (1/N, 2/N…)';
    $('tagSave').disabled = true;
    $('tagSave').textContent = '저장';
    $('tagEditor').hidden = false;
    $('tagForm').querySelector('.tagBody').scrollTop = 0;
    if (batch) {
      loadBatchArt(job);
      const values = await readBatchTags(job);
      if (tagJob !== job) return;
      fillBatchFields(job, values);
      $('tagSave').disabled = false;
      $('tagSave').textContent = '저장';
      return;
    }
    try {
      const r = await B.readTags(tracks[0].uri);
      if (tagJob !== job) return;
      job.original = r.fields || {};
      for (const input of $('tagFields').querySelectorAll('[data-key]')) input.value = job.original[input.dataset.key] || '';
      if (!job.art && !job.removeArt) showTagArt(r.art || null);
      $('tagArtRemove').hidden = !r.art;
      $('tagSub').textContent = `${tracks[0].title} · ${r.format}`;
      $('tagSave').disabled = false;
    } catch (e) {
      if (tagJob === job) tagError(e.message || '태그를 읽지 못했습니다.');
    }
  }
  function closeTagEditor() { tagJob = null; $('tagEditor').hidden = true; }
  BOTTOM_SHEETS.tagEditor = closeTagEditor;
  $('tagCancel').onclick = closeTagEditor;
  // 큰 그림은 앨범아트로 쓰기 알맞은 크기(1000px, JPEG)로 줄인다.
  function shrinkImage(file, max) {
    return new Promise((resolve, reject) => {
      const src = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(src);
        const url = c.toDataURL('image/jpeg', 0.9);
        resolve({ url, data: url.slice(url.indexOf(',') + 1) });
      };
      img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('그림을 읽지 못했습니다.')); };
      img.src = src;
    });
  }
  $('tagArtPick').onclick = () => $('tagArtFile').click();
  $('tagArtFile').onchange = async () => {
    const file = $('tagArtFile').files[0];
    $('tagArtFile').value = '';
    if (!file || !tagJob) return;
    try {
      const { url, data } = await shrinkImage(file, 1000);
      tagJob.art = data; tagJob.removeArt = false;
      showTagArt(url);
      $('tagArtRemove').hidden = false;
      $('tagArtNote').textContent = '저장하면 새 앨범아트가 들어갑니다.';
    } catch (e) { toast(e.message); }
  };
  $('tagArtRemove').onclick = () => {
    if (!tagJob) return;
    tagJob.art = null; tagJob.removeArt = true;
    showTagArt(null);
    $('tagArtNote').textContent = tagJob.batch ? '저장하면 모든 트랙의 앨범아트를 지웁니다.' : '저장하면 앨범아트를 지웁니다.';
  };
  $('tagForm').onsubmit = async e => {
    e.preventDefault();
    const job = tagJob;
    if (!job || $('tagSave').disabled) return;
    const fields = {};
    for (const input of $('tagFields').querySelectorAll('[data-key]')) {
      const k = input.dataset.key, v = input.value.trim(), pick = input.picker;
      if (pick) { // 트랙마다 값이 다른 칸: 고른 값이나 직접 입력한 값을 모든 트랙에 넣는다.
        if (pick.value === CUSTOM) fields[k] = v;
        else if (pick.value !== KEEP) fields[k] = pick.value;
      } else if (v !== (job.original[k] || '').trim()) fields[k] = v;
    }
    for (const k of ['track', 'disc']) {
      if (fields[k] && !/^\d+(\/\d+)?$/.test(fields[k])) { tagError('트랙·디스크 번호는 숫자로 입력해 주세요. (예: 3 또는 3/12)'); return; }
    }
    const numbering = job.batch && $('tagNumber').checked, fromName = job.batch && $('tagFromName').checked, libTag = job.lib;
    if (!Object.keys(fields).length && !job.art && !job.removeArt && !numbering && !fromName) { closeTagEditor(); return; }
    // 파일을 다시 쓰는 동안 재생 중인 곡은 잠깐 멈췄다가, 저장한 뒤 같은 자리에서 다시 불러온다.
    const cur = track(), touchesCur = !!cur && job.tracks.some(t => t.uri === cur.uri), resume = touchesCur && playing;
    if (resume) await B.pause().catch(() => {});
    $('tagSave').disabled = true;
    const failed = [];
    for (let i = 0; i < job.tracks.length; i++) {
      const t = job.tracks[i], f = { ...fields };
      if (numbering) f.track = job.numbers ? job.numbers[i].join('/') : `${i + 1}/${job.tracks.length}`;
      if (fromName) f.title = t.title;
      if (job.batch) $('tagSave').textContent = `저장 중 ${i + 1}/${job.tracks.length}`;
      try {
        await writable(t.uri, () => B.writeTags(t.uri, f, job.art, job.removeArt));
      } catch (err) {
        failed.push(err.message || '저장하지 못했습니다.');
        if (err.denied) { while (failed.length < job.tracks.length) failed.push(err.message); break; }
      }
      tagCache.delete(t.uri);
      for (const key of [...thumbCache.keys()]) if (key.startsWith(t.uri + '|')) thumbCache.delete(key);
    }
    $('tagSave').disabled = false;
    $('tagSave').textContent = '저장';
    if (failed.length === job.tracks.length) { if (resume) B.play().catch(() => {}); tagError(failed[0]); return; }
    closeTagEditor();
    toast(failed.length ? `트랙 ${job.tracks.length - failed.length}개 저장, ${failed.length}개 실패: ${failed[0]}` : '태그를 저장했습니다.');
    if (touchesCur && folder) {
      await B.setQueue(folder.tracks, index, position, resume, folder.path, folder.name).catch(() => {});
      renderTrack();
    }
    if (!$('folders').hidden && browsing && libTab === 'folder') renderBrowser();
    // 라이브러리는 안드로이드가 파일을 다시 읽은 뒤에야 바뀐다. 잠깐 기다렸다가 다시 불러온다.
    if (libTag) setTimeout(() => {
      forgetCaches();
      if (!$('folders').hidden && ['songs', 'albums', 'artists'].includes(libTab) && !libQuery) renderLibrary();
    }, 1500);
  };

  async function disconnect(d) {
    const note = B.web ? `'${d.name}'을(를) 앱에서 지울까요?\n'파일' 앱의 원본은 지워지지 않습니다.` : `'${d.name}' 폴더 연결을 해제할까요?\n폰의 파일은 지워지지 않습니다.`;
    if (!confirm(note)) return;
    const r = await B.removeFolder(d.tree);
    library = null; // 트랙·앨범 탭은 연결한 폴더 안의 파일만 보여 준다.
    if (r.granted) browse(''); else showAccess();
  }
  function showAccess() {
    browsing = null;
    show('folders');
    renderTabs();
    for (const id of ['btnUp', 'btnResume', 'btnConnect', 'btnExportFolder', 'browseEmpty', 'folderProg']) $(id).hidden = true;
    $('browseList').textContent = ''; $('crumbs').textContent = ''; $('browseInfo').textContent = '';
    $('browseList').hidden = true;
    $('browseTitle').textContent = 'DIV AUDIO APP';
    if (B.web) {
      $('accessTitle').textContent = '트랙을 가져와 주세요';
      $('accessText').textContent = "'파일' 앱에서 음원이나 ZIP을 고르면 앱 안에 저장됩니다. 폴더째 넣으려면 '파일' 앱에서 폴더를 길게 눌러 '압축'한 뒤 그 ZIP을 고르세요.";
      $('btnAccess').textContent = '트랙 가져오기';
    } else if (storeMode) {
      $('accessTitle').textContent = '트랙 폴더를 연결해 주세요';
      $('accessText').textContent = '트랙이 들어 있는 폴더를 고르면 하위 폴더와 ZIP까지 앱에서 볼 수 있습니다.';
      $('btnAccess').textContent = '트랙 폴더 연결';
    }
    $('access').hidden = false;
  }
  // 위치 저장은 재생 서비스가 맡는다. 화면이 꺼져 있어도 위치를 잃지 않게 하기 위해서다.
  async function savedPosition(path, uri) {
    const r = await B.getResume(path, [uri]).catch(() => null);
    return (r && r.positions[uri]) || 0;
  }
  // 리스트에서 곡을 고르면 들었던 곳부터 이어서 재생한다.
  async function playFrom(r, i) {
    const pos = await savedPosition(r.path, r.tracks[i].uri);
    if (folder && folder.path === r.path) { B.skipTo(i, pos); B.play(); show('player'); }
    else openFolder(r, i, pos, true);
  }
  // ---- 라이브러리: 트랙, 앨범, 아티스트, 재생목록 ----
  const L = window.LibUtil;
  const TABS = [['history', '기록'], ['folder', '폴더'], ['songs', '트랙'], ['albums', '앨범'], ['artists', '아티스트'], ['playlists', '재생목록']];
  const SORT_NAMES = { name: '이름순', added: '최근 추가순', year: '발매순', count: '트랙 많은순', fav: '즐겨찾기순' };
  const SORT_ORDER = { songs: ['name', 'added'], albums: ['name', 'added', 'year', 'fav'], artists: ['name', 'count'] };
  const CHUNK = 120;
  let libTab = load('libTab', 'folder');
  if (!TABS.some(t => t[0] === libTab)) libTab = 'playlists'; // 장르 탭은 재생목록으로 바뀌었다.
  let library = null, libDenied = false, libItems = [], libShown = 0, libRender = null, libQuery = '';

  async function loadLibrary() {
    if (library) return library;
    const r = await B.getLibrary().catch(() => ({ tracks: [] }));
    libDenied = !!r.denied;
    if (!r.denied) library = r.tracks;
    return library;
  }
  function renderTabs() {
    const box = $('tabs'); box.textContent = '';
    for (const [key, name] of TABS) {
      const b = el('button', key === libTab ? 'on' : '', name);
      b.onclick = () => slideTab(key);
      box.append(b);
    }
    const on = box.querySelector('.on');
    if (on) box.scrollLeft = on.offsetLeft - 60;
  }
  function libraryVisible(on) {
    $('histWrap').hidden = true;
    for (const id of ['folderHead', 'browseList']) $(id).hidden = on;
    if (on) {
      for (const id of ['browseEmpty', 'btnUp', 'btnResume', 'btnConnect', 'access']) $(id).hidden = true;
      $('browseTitle').textContent = '라이브러리';
    } else {
      for (const id of ['libBar', 'libWrap', 'libEmpty']) $(id).hidden = true;
    }
  }
  function setTab(key, quiet) {
    libTab = key;
    save('libTab', key);
    if (key !== 'folder') stopPicking();
    if (key !== 'playlists') stopPlPick();
    renderTabs();
    if (quiet) { libraryVisible(key !== 'folder'); return; }
    if (key === 'folder') {
      libraryVisible(false);
      if (browsing) renderBrowser(); else browse('');
      return;
    }
    renderLibrary();
  }
  const sortOf = tab => (load('libSorts', {})[tab]) || 'name';
  function makeCollection(kind, item) {
    return { path: `lib:${kind}:${item.key}`, name: item.name, tracks: item.tracks, virtual: true, tab: kind + 's', crumbs: [{ name: item.name }] };
  }
  const songCollection = list => ({ path: 'lib:songs', name: '트랙', tracks: list, virtual: true, tab: 'songs', crumbs: [{ name: '트랙' }] });
  async function collectionByPath(path) {
    if (path.startsWith('pl:')) { const p = playlists().find(x => plPath(x.id) === path); return p && p.tracks.length ? playlistCollection(p) : null; }
    const tracks = await loadLibrary();
    if (!tracks) return null;
    if (path === 'lib:songs') return songCollection(L.songs(tracks, sortOf('songs')));
    const m = path.match(/^lib:(album|artist|genre):(.*)$/);
    if (!m) return null;
    const list = m[1] === 'album' ? L.albums(tracks) : L.collection(tracks, m[1]);
    const item = list.find(x => x.key === m[2]) || (m[1] === 'album' && !m[2].includes('') ? list.find(x => x.key.startsWith(m[2] + '')) : null);
    return item ? makeCollection(m[1], item) : null;
  }
  function songRow(t, i, coll) {
    const li = trackProg(row({ tile: 'track', thumb: t.uri, name: L.shownName(t), sub: `${L.label(t.artist)} · ${L.label(t.album)}`, onTap: () => playFrom(coll, i) }), t);
    onLongPress(li, () => libMenu('song', t));
    li.append(action('info', '자세히 보기', () => openInfo(t)));
    li.dataset.uri = t.uri;
    if (track() && track().uri === t.uri) li.classList.add('on');
    return li;
  }
  // ---- 앨범 즐겨찾기 ----
  // 앨범 이름과 아티스트로 기억한다. 미디어 목록을 다시 만들어 앨범 번호가 바뀌어도 그대로 남는다.
  const albumFavKey = a => `${a.name}\u0001${a.artist}`;
  const albumFavs = () => new Set(load('albumFavs', []));
  function toggleAlbumFav(a) {
    const set = albumFavs(), k = albumFavKey(a);
    if (set.has(k)) set.delete(k); else set.add(k);
    save('albumFavs', [...set]);
    return set.has(k);
  }
  // ---- 앨범 표지 ----
  // 부마다 표지가 다른 앨범은 목록에 보일 표지를 고를 수 있다. 앨범 이름과 아티스트로 기억하고, 주소가 바뀌어도 폴더와 파일 이름으로 다시 찾는다.
  let covers = load('albumCovers', {});
  function coverUri(a) {
    const c = covers[albumFavKey(a)];
    const t = c && (a.tracks.find(x => x.uri === c.uri) || a.tracks.find(x => x.title === c.title && shortPath(x.dir || '') === shortPath(c.dir || '')));
    return (t || a.tracks[0]).uri;
  }
  let coverToken = 0;
  // 그림을 8×8로 줄여 비교한다. 같은 표지를 트랙마다 다르게 압축해 넣은 앨범이 있다.
  async function artPrint(url) {
    const img = await loadImage(url);
    if (!img) return null;
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 8, 8);
    return x.getImageData(0, 0, 8, 8).data;
  }
  const samePrint = (p, q) => { let d = 0; for (let i = 0; i < p.length; i++) d += Math.abs(p[i] - q[i]); return d / p.length < 5; };
  async function openCovers(a, onPick) {
    const token = ++coverToken, grid = $('coverGrid'), found = [], now = coverUri(a);
    grid.textContent = '';
    $('coverSub').textContent = a.name;
    $('coverNote').textContent = '표지를 찾는 중…';
    $('coverMenu').hidden = false;
    for (let i = 0; i < a.tracks.length; i += 4) {
      const part = a.tracks.slice(i, i + 4);
      const urls = await Promise.all(part.map(t => B.getThumb(t.uri, 360).catch(() => null)));
      for (let k = 0; k < part.length; k++) {
        const t = part[k], url = urls[k];
        let same = url && found.find(f => f.url === url), print = null;
        if (url && !same) { print = await artPrint(url); same = print && found.find(f => samePrint(f.print, print)); }
        if (token !== coverToken || $('coverMenu').hidden) return;
        if (same) { if (t.uri === now) same.cell.classList.add('on'); continue; }
        if (!url || !print) continue;
        const cell = el('button', 'coverCell' + (t.uri === now ? ' on' : '')), img = el('img');
        img.src = url; img.alt = '';
        const where = lastSeg(shortPath(t.dir || '')) || t.title;
        cell.append(img, el('span', 'ellipsis', where));
        cell.setAttribute('aria-label', where + ' 표지로 바꾸기');
        cell.onclick = () => {
          covers = load('albumCovers', {});
          covers[albumFavKey(a)] = { uri: t.uri, title: t.title, dir: t.dir || '' };
          save('albumCovers', covers);
          $('coverMenu').hidden = true;
          onPick();
          toast('앨범 표지를 바꿨습니다.');
        };
        found.push({ url, print, cell });
        grid.append(cell);
      }
    }
    $('coverNote').textContent = found.length > 1 ? '목록에 보일 표지를 누르세요. 파일은 바뀌지 않습니다.' : found.length ? '이 앨범에 들어 있는 표지는 하나뿐입니다.' : '이 앨범에는 표지가 없습니다.';
  }
  function albumCard(a, i, favSet) {
    const li = el('li', 'albumItem'), b = el('button', 'albumCard');
    li.dataset.fav = albumFavKey(a);
    const tile = el('span', 'tile track');
    tile.innerHTML = ICONS.track;
    watchThumb(tile, coverUri(a), 360);
    b.append(tile, el('div', 'name ellipsis', a.name), el('div', 'sub ellipsis', `${a.artist} · 트랙 ${a.tracks.length}개`));
    b.onclick = () => openCollection(makeCollection('album', a));
    // 앨범아트 오른쪽 아래(5시 방향)에 즐겨찾기 별
    const on = (favSet || albumFavs()).has(albumFavKey(a));
    const box = el('div', 'albumStarBox');
    const star = action(on ? 'starOn' : 'star', '앨범 즐겨찾기', e => {
      e.stopPropagation();
      const now = toggleAlbumFav(a);
      star.innerHTML = ICONS[now ? 'starOn' : 'star'];
      star.classList.toggle('on', now);
      toast(now ? `'${a.name}' 즐겨찾기에 추가했습니다.` : `'${a.name}' 즐겨찾기에서 뺐습니다.`);
    });
    star.classList.add('albumStar');
    star.classList.toggle('on', on);
    box.append(star);
    li.append(b, box);
    onLongPress(li, () => libMenu('album', a, () => {
      const on = albumFavs().has(albumFavKey(a));
      star.innerHTML = ICONS[on ? 'starOn' : 'star'];
      star.classList.toggle('on', on);
    }, () => watchThumb(tile, coverUri(a), 360)));
    return li;
  }
  function groupRow(kind, g) {
    const li = row({ tile: 'track', thumb: g.tracks[0].uri, name: g.name, sub: `앨범 ${g.albumCount}개 · 트랙 ${g.tracks.length}개`, onTap: () => openCollection(makeCollection(kind, g)) });
    onLongPress(li, () => libMenu(kind, g));
    return li;
  }

  // ---- 앨범·아티스트·트랙을 꾹 눌렀을 때 ----
  // 라이브러리 곡은 안드로이드 미디어 목록의 주소라서 그대로는 고칠 수 없다. 곡이 들어 있는 실제 폴더를 열어 같은 파일을 찾는다.
  // 스토어 버전은 연결한 폴더 안의 곡만 고칠 수 있다.
  async function realDir(dir) {
    if (!dir) return null;
    if (!storeMode) return listDir(dir, true).catch(() => null);
    const rel = shortPath(dir);
    const root = await listDir('', true).catch(() => null);
    for (const tree of root ? root.dirs : []) {
      const base = shortPath(tree.path);
      if (rel !== base && !rel.startsWith(base + '/')) continue;
      let r = await listDir(tree.path, true).catch(() => null);
      for (const seg of rel.slice(base.length).split('/').filter(Boolean)) {
        const d = r && r.dirs.find(x => x.name === seg);
        r = d ? await listDir(d.path, true).catch(() => null) : null;
      }
      if (r) return r;
    }
    return null;
  }
  // 라이브러리 곡 → 고칠 수 있는 폴더 속 같은 파일. 못 찾은 곡 수도 돌려준다.
  async function editableTracks(tracks) {
    const dirs = new Map(), out = [];
    let missing = 0;
    for (const t of tracks) {
      if (!dirs.has(t.dir)) dirs.set(t.dir, await realDir(t.dir));
      const r = dirs.get(t.dir), f = r && r.tracks.find(x => x.title === t.title);
      if (f) out.push({ ...f, album: t.album }); else missing++;
    }
    return { tracks: out, missing };
  }
  async function editLibraryTags(tracks, name, perAlbum) {
    clearTimeout(busyTimer);
    busyTimer = setTimeout(() => { $('busy').hidden = false; }, 300);
    const { tracks: found, missing } = await editableTracks(tracks);
    hideBusy();
    if (!found.length) {
      toast(storeMode ? '연결한 폴더 안의 파일만 태그를 고칠 수 있습니다.' : '파일을 찾지 못했습니다.');
      return;
    }
    if (missing) toast(`트랙 ${missing}개는 ${storeMode ? '연결한 폴더 밖에 있어' : '찾지 못해'} 빼고 엽니다.`);
    // 아티스트처럼 앨범이 여러 개면 트랙 번호를 앨범마다 1부터 매긴다.
    let numbers = null;
    if (perAlbum && found.length > 1) {
      const count = new Map(), seen = new Map();
      for (const t of found) count.set(t.album, (count.get(t.album) || 0) + 1);
      numbers = found.map(t => { const k = (seen.get(t.album) || 0) + 1; seen.set(t.album, k); return [k, count.get(t.album)]; });
    }
    libTagEdit = true;
    openTagEditor(found, name, numbers);
  }
  let libTagEdit = false; // 라이브러리에서 연 태그 편집: 저장하면 앨범·아티스트 목록을 다시 읽는다.
  function libMenu(kind, item, onFav, onCover) {
    const tracks = kind === 'song' ? [item] : item.tracks;
    const items = [];
    if (canManage) items.push([kind === 'song' ? '태그 편집' : `태그 편집 (트랙 ${tracks.length}개)`, () => editLibraryTags(tracks, kind === 'song' ? '' : item.name, kind === 'artist')]);
    items.push([kind === 'song' ? '재생목록에 추가' : `재생목록에 모두 추가 (트랙 ${tracks.length}개)`, () => addToPlaylist(tracks.map(t => snapTrack(t)))]);
    if (kind === 'album') {
      const on = albumFavs().has(albumFavKey(item));
      items.push([on ? '즐겨찾기 해제' : '즐겨찾기', () => { toggleAlbumFav(item); if (onFav) onFav(); }]);
      if (onCover && tracks.length > 1) items.push(['앨범 표지 고르기', () => openCovers(item, onCover)]);
    }
    if (kind === 'song' && hasMarks(item)) items.push(['이 트랙의 북마크 내보내기', () => exportTrack(item)]);
    if (kind === 'song') items.push(['자세히 보기', () => openInfo(item)]);
    const sub = kind === 'song' ? `${L.label(item.artist)} · ${L.label(item.album)}` : kind === 'album' ? `${item.artist} · 트랙 ${tracks.length}개` : `앨범 ${item.albumCount}개 · 트랙 ${tracks.length}개`;
    menuSheet({ tile: 'track', thumb: kind === 'album' ? coverUri(item) : tracks[0] && tracks[0].uri, title: kind === 'song' ? L.shownName(item) : item.name, sub }, items);
  }
  function showLibMessage(text, withButton) {
    $('libWrap').hidden = $('libBar').hidden = true;
    $('libEmpty').hidden = false;
    $('libEmptyText').textContent = text;
    $('btnLibAccess').hidden = !withButton;
  }
  // 곡이 많아도 빠르도록 나눠서 그리고, 스크롤이 내려가면 이어서 그린다.
  function fillList(upTo) {
    const ul = $('libList');
    const end = Math.min(upTo, libItems.length);
    for (; libShown < end; libShown++) ul.append(libRender(libItems[libShown], libShown));
  }
  async function renderLibrary() {
    if (libTab === 'history') { renderHistory(); return; }
    if (libTab === 'playlists') { renderPlaylists(); return; }
    libraryVisible(true);
    show('folders');
    const tracks = await loadLibrary();
    if (!tracks) { showLibMessage('앨범과 아티스트를 보려면 오디오 접근을 허용해 주세요.', true); return; }
    if (!tracks.length) { showLibMessage('폰에서 트랙을 찾지 못했습니다.'); return; }
    $('libEmpty').hidden = true;
    $('libWrap').hidden = $('libBar').hidden = false;
    shelfMode(false);
    const ul = $('libList'), tab = libTab, sort = sortOf(tab);
    ul.textContent = ''; ul.scrollTop = 0; libShown = 0;
    ul.className = 'list' + (tab === 'albums' ? ' grid' : '');
    let unit = '트랙';
    if (tab === 'songs') {
      libItems = L.songs(tracks, sort);
      const coll = songCollection(libItems);
      libRender = (t, i) => songRow(t, i, coll);
    } else if (tab === 'albums') {
      // 즐겨찾기순: 즐겨찾기한 앨범을 이름순으로 먼저, 나머지를 이름순으로 뒤에
      const favSet = albumFavs();
      libItems = L.albums(tracks, sort === 'fav' ? 'name' : sort); unit = '앨범';
      if (sort === 'fav') libItems = [...libItems.filter(a => favSet.has(albumFavKey(a))), ...libItems.filter(a => !favSet.has(albumFavKey(a)))];
      libRender = (a, i) => albumCard(a, i, favSet);
      $('libView').hidden = false;
      paintViewSeg();
      if (albumFlow()) {
        $('libCount').textContent = `앨범 ${libItems.length}개`;
        $('libSort').hidden = false;
        $('libSort').textContent = SORT_NAMES[sort];
        renderShelf(libItems);
        renderRail(sort === 'name');
        return;
      }
    } else {
      libItems = L.collection(tracks, 'artist', sort); unit = '아티스트';
      libRender = g => groupRow('artist', g);
    }
    $('libCount').textContent = `${unit} ${libItems.length}개`;
    $('libSort').hidden = false;
    $('libSort').textContent = SORT_NAMES[sort];
    fillList(CHUNK);
    renderRail(sort === 'name');
  }
  // ---- 앨범 탭 보기 방식: 격자 보기(여러 개를 한눈에) / 넘겨 보기(한 장씩 크게, 캐러셀) ----
  // 정렬 단추 옆의 두 아이콘으로 고른다. 디자인 테마와 상관없이 쓴다.
  const albumFlow = () => prefs.albumView === 'flow';
  function paintViewSeg() {
    for (const b of $('libView').children) b.classList.toggle('on', b.dataset.v === (albumFlow() ? 'flow' : 'grid'));
  }
  for (const b of $('libView').children) b.onclick = () => {
    if ((prefs.albumView || 'grid') === b.dataset.v) return;
    prefs.albumView = b.dataset.v; savePrefs();
    renderLibrary();
  };
  // ---- 넘겨 보기 ----
  // 가운데 앨범은 크게, 양옆은 작게 보인다. 가운데 앨범은 재킷 뒤에서 LP판이 오른쪽으로 빠져나온다.
  // 좌우로 밀면 넘어가고, 가운데 앨범을 누르면 연다. 옆 앨범을 누르면 그 앨범이 가운데로 온다.
  // 앨범이 많아도 가볍도록 가운데 둘레만 그린다.
  const shelf = { items: [], pos: 0, nodes: new Map(), shown: -1 };
  function shelfMode(on) {
    $('libWrap').classList.toggle('shelfMode', on);
    $('shelf').hidden = !on;
    if (!on) { $('shelfRow').textContent = ''; shelf.nodes.clear(); shelf.shown = -1; $('libView').hidden = true; }
  }
  function renderShelf(items) {
    const same = shelf.items.length === items.length && shelf.items.every((a, i) => a.key === items[i].key);
    // 처음 열 때는 지금 재생 중인 앨범을 가운데에 둔다.
    const keep = same ? shelfSel() : Math.max(0, items.findIndex(shelfHasNow));
    shelf.items = items;
    $('shelfRow').textContent = ''; shelf.nodes.clear(); shelf.shown = -1;
    shelfMode(true);
    $('libList').textContent = '';
    shelf.pos = keep;
    shelfLayout(false);
  }
  const shelfW = () => Math.round(Math.min(($('shelf').clientWidth || 360) * .46, 240));
  const shelfSel = () => Math.max(0, Math.min(shelf.items.length - 1, Math.round(shelf.pos)));
  function shelfGo(i) {
    shelf.pos = Math.max(0, Math.min(shelf.items.length - 1, Math.round(i)));
    shelfLayout(false);
  }
  function shelfCase(a, i) {
    const c = el('div', 'cd'); c.dataset.i = i;
    const vinyl = el('div', 'vinyl'), label = el('span', 'vinylLabel'), sleeve = el('span', 'sleeve');
    sleeve.innerHTML = ICONS.track;
    watchThumb(sleeve, coverUri(a), 360);
    watchThumb(label, coverUri(a), 360);
    vinyl.append(label);
    c.append(vinyl, sleeve);
    return c;
  }
  // d = 가운데에서 몇 칸 떨어졌는지(소수 가능). 가운데 1.0배, 한 칸 옆 0.5배, 그 너머는 더 작고 흐리게.
  function shelfPlace(node, d, w) {
    const a = Math.abs(d), s = Math.sign(d);
    // 가운데 재킷 오른쪽으로 LP가 나오므로 오른쪽 이웃을 조금 더 멀리 둔다.
    const k = s > 0 ? 1.0 : .82;
    const x = s * (a <= 1 ? a * w * k : w * k + (a - 1) * w * .42);
    const scale = a <= 1 ? 1 - a * .6 : Math.max(.24, .4 - (a - 1) * .08);
    const out = Math.max(0, 1 - a * 1.6); // LP가 빠져나온 정도: 가운데에서만
    node.style.transform = `translateX(${x}px) scale(${scale})`;
    node.style.zIndex = String(100 - Math.round(a * 10));
    node.style.opacity = String(a > 2.6 ? Math.max(0, 1 - (a - 2.6) * 1.5) : 1);
    node.style.setProperty('--out', out.toFixed(3));
  }
  function shelfLayout(instant) {
    const row = $('shelfRow'), n = shelf.items.length;
    if (!n) return;
    const sel = shelfSel(), w = shelfW();
    $('shelf').style.setProperty('--W', w + 'px');
    row.classList.toggle('instant', !!instant);
    const lo = Math.max(0, sel - 4), hi = Math.min(n - 1, sel + 4);
    for (const [i, node] of shelf.nodes) if (i < lo || i > hi) { node.remove(); shelf.nodes.delete(i); }
    for (let i = lo; i <= hi; i++) {
      let node = shelf.nodes.get(i);
      if (!node) {
        node = shelfCase(shelf.items[i], i); shelf.nodes.set(i, node);
        shelfPlace(node, i - shelf.pos, w); row.append(node); // 새로 생긴 것은 제자리에서 나타난다.
      }
      node.classList.toggle('sel', i === sel);
      node.classList.toggle('playing', shelfHasNow(shelf.items[i]));
      shelfPlace(node, i - shelf.pos, w);
    }
    if (sel !== shelf.shown) { shelf.shown = sel; paintShelfInfo(); }
  }
  // 지금 재생 중인 트랙이 든 앨범은 LP판이 돈다(멈추면 같이 멈춘다. 도는 건 CSS가 재생 상태를 보고 정한다).
  function shelfHasNow(a) {
    const t = track();
    return !!(t && a && a.tracks.some(x => x.uri === t.uri));
  }
  function shelfMarkPlaying() {
    if ($('shelf').hidden) return;
    for (const [i, node] of shelf.nodes) node.classList.toggle('playing', shelfHasNow(shelf.items[i]));
  }
  function paintShelfInfo() {
    const a = shelf.items[shelfSel()]; if (!a) return;
    $('shelfName').textContent = a.name;
    $('shelfSub').textContent = `${a.artist} · 트랙 ${a.tracks.length}개`;
    $('shelfIdx').textContent = `${shelfSel() + 1} / ${shelf.items.length}`;
    $('shelfPrev').disabled = shelfSel() === 0;
    $('shelfNext').disabled = shelfSel() === shelf.items.length - 1;
    const on = albumFavs().has(albumFavKey(a));
    $('shelfStar').innerHTML = ICONS[on ? 'starOn' : 'star'];
    $('shelfStar').classList.toggle('on', on);
  }
  const shelfOpen = () => { const a = shelf.items[shelfSel()]; if (a) openCollection(makeCollection('album', a)); };
  $('shelfName').onclick = shelfOpen;
  $('shelfPrev').onclick = () => shelfGo(shelfSel() - 1);
  $('shelfNext').onclick = () => shelfGo(shelfSel() + 1);
  $('shelfStar').onclick = () => {
    const a = shelf.items[shelfSel()]; if (!a) return;
    const now = toggleAlbumFav(a);
    paintShelfInfo();
    toast(now ? `'${a.name}' 즐겨찾기에 추가했습니다.` : `'${a.name}' 즐겨찾기에서 뺐습니다.`);
  };
  window.addEventListener('resize', () => { if (!$('shelf').hidden) shelfLayout(true); });
  (function shelfDrag() {
    const stage = $('shelfStage');
    let id = null, sx = 0, sy = 0, p0 = 0, moved = false, horiz = null, lastX = 0, lastT = 0, vel = 0, pressTimer = 0;
    const step = () => shelfW() * .9;
    stage.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      id = e.pointerId; sx = lastX = e.clientX; sy = e.clientY; lastT = e.timeStamp; p0 = shelf.pos; moved = false; horiz = null; vel = 0;
      clearTimeout(pressTimer);
      // 꾹 누르면 가운데 앨범 메뉴
      pressTimer = setTimeout(() => {
        if (moved || id === null) return;
        id = null;
        dropReleaseClick(); // 손을 떼며 방금 연 메뉴의 항목이 눌리지 않게
        if (navigator.vibrate) navigator.vibrate(12);
        const a = shelf.items[shelfSel()];
        if (a) libMenu('album', a, paintShelfInfo, () => { $('shelfRow').textContent = ''; shelf.nodes.clear(); shelfLayout(true); });
      }, 500);
    });
    stage.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (horiz === null && Math.hypot(dx, dy) > 8) { horiz = Math.abs(dx) >= Math.abs(dy); moved = true; clearTimeout(pressTimer); }
      if (!horiz) return;
      try { stage.setPointerCapture(id); } catch {}
      stage.classList.add('dragging');
      const n = shelf.items.length;
      let p = p0 - dx / step();
      if (p < 0) p *= 0.3; else if (p > n - 1) p = n - 1 + (p - n + 1) * 0.3; // 끝에서는 살짝만 끌린다.
      shelf.pos = p;
      vel = (e.clientX - lastX) / Math.max(1, e.timeStamp - lastT); lastX = e.clientX; lastT = e.timeStamp;
      shelfLayout(true);
    });
    const end = e => {
      if (e.pointerId !== id) return;
      clearTimeout(pressTimer);
      id = null;
      stage.classList.remove('dragging');
      if (horiz) { shelfGo(shelf.pos - Math.max(-2.5, Math.min(2.5, vel * 110 / step()))); return; } // 놓을 때 빠르면 조금 더(최대 두세 칸) 넘어간다.
      if (moved || e.type === 'pointercancel') return;
      const hit = e.target.closest && e.target.closest('.cd');
      if (!hit) return;
      const i = Number(hit.dataset.i);
      // 손을 떼는 순간 목록을 열면, 뒤따르는 click이 손가락 아래에 새로 뜬 트랙 줄을 눌러 그 트랙이 재생된다. 그 click을 버린다.
      if (i === shelfSel()) { dropReleaseClick(); shelfOpen(); } else shelfGo(i);
    };
    stage.addEventListener('pointerup', end);
    stage.addEventListener('pointercancel', end);
    stage.addEventListener('contextmenu', e => e.preventDefault());
  })();
  const itemName = it => (it.name !== undefined ? it.name : L.shownName(it));
  function renderRail(on) {
    const rail = $('rail'); rail.textContent = '';
    const letters = [...new Set(libItems.map(it => L.initialOf(itemName(it))))];
    rail.hidden = !on || letters.length < 2;
    $('libList').classList.toggle('noRail', rail.hidden);
    for (const c of letters) rail.append(el('span', '', c));
    rail.dataset.letters = letters.join('');
  }
  function jumpToLetter(letter) {
    const i = libItems.findIndex(it => L.initialOf(itemName(it)) === letter);
    if (i < 0) return;
    if (!$('shelf').hidden) { shelfGo(i); return; }
    fillList(Math.max(libShown, i + CHUNK));
    const target = $('libList').children[i];
    if (target) $('libList').scrollTop = target.offsetTop - $('libList').offsetTop;
  }
  function railAt(e) {
    const rail = $('rail'), r = rail.getBoundingClientRect();
    const letters = [...rail.dataset.letters];
    const i = Math.min(letters.length - 1, Math.max(0, Math.floor((e.clientY - r.top) / r.height * letters.length)));
    $('railHint').textContent = letters[i];
    $('railHint').hidden = false;
    jumpToLetter(letters[i]);
  }
  $('rail').onpointerdown = e => { $('rail').setPointerCapture(e.pointerId); railAt(e); };
  $('rail').onpointermove = e => { if ($('rail').hasPointerCapture(e.pointerId)) railAt(e); };
  $('rail').onpointerup = $('rail').onpointercancel = () => { $('railHint').hidden = true; };
  $('libList').addEventListener('scroll', () => {
    const ul = $('libList');
    if (ul.scrollTop + ul.clientHeight > ul.scrollHeight - 800) fillList(libShown + CHUNK);
  });
  $('libSort').onclick = () => {
    const order = SORT_ORDER[libTab], s = load('libSorts', {});
    s[libTab] = order[(order.indexOf(sortOf(libTab)) + 1) % order.length];
    save('libSorts', s);
    renderLibrary();
  };
  $('btnLibAccess').onclick = async () => {
    if (await B.requestAudio()) { library = null; renderLibrary(); }
    else toast('설정에서 오디오 접근을 허용해 주세요.');
  };
  let collBack = null; // 'favs': 즐겨찾기 목록에서 연 앨범이라 닫으면 즐겨찾기로 돌아간다.
  function openCollection(coll) {
    sheetColl = coll; sheetMode = 'coll'; collBack = null;
    renderSheet();
    show('sheet');
    $('sheetList').scrollTop = 0; // 목록 화면은 북마크 리스트 등과 함께 쓰여서, 직전에 보던 스크롤 위치가 남아 있다.
  }

  // ---- 재생목록 ----
  // 저장 형식: 'playlists' = [{ id, name, tracks: [트랙 정보] }]. 폴더·ZIP·라이브러리 트랙을 섞어 담을 수 있다.
  const playlists = () => load('playlists', []);
  const plPath = id => 'pl:' + id;
  function playlistCollection(p) {
    return { path: plPath(p.id), name: p.name, tracks: p.tracks, virtual: true, tab: 'playlists', playlist: p.id, crumbs: [{ name: p.name }] };
  }
  const plTotal = p => p.tracks.reduce((a, t) => a + (t.duration || 0), 0);
  // 재생목록에 저장된 트랙 정보에 아티스트를 채운다. 재생 대기열은 건드리지 않는다.
  function rememberArtist(uri, artist) {
    const list = playlists();
    let changed = false;
    for (const p of list) for (const t of p.tracks) if (t.uri === uri && !t.artist) { t.artist = artist; changed = true; }
    if (changed) save('playlists', list);
  }
  // 2.5.5에만 있던 '드라이브' 기능으로 넣은 트랙은 이제 열 수 없다. 재생목록과 즐겨찾기에서 한 번 빼고 알린다. 북마크는 메모가 있으니 둔다.
  function dropDriveTracks() {
    if (load('driveGone', 0)) return;
    save('driveGone', 1);
    const gone = uri => /^content:\/\//.test(uri || '') && !/^content:\/\/(media|com\.android\.(externalstorage|providers\.downloads|providers\.media|mtp)\.documents)\//.test(uri);
    const list = playlists();
    let n = 0;
    for (const p of list) { const keep = p.tracks.filter(t => !gone(t.uri)); n += p.tracks.length - keep.length; p.tracks = keep; }
    if (n) save('playlists', list);
    const kept = favs().filter(f => !gone((f.path || '').replace(/^zipfile:/, '')));
    if (kept.length !== favs().length) save('favorites', kept);
    localStorage.removeItem('teraTip');
    if (n) toast(`재생목록에서 드라이브 트랙 ${n}개를 뺐습니다.`);
  }
  // 재생목록에 넣을 트랙 정보. 북마크가 폴더를 찾을 수 있게 원래 폴더 경로를 dir에 남긴다.
  function snapTrack(t, from) {
    const dir = t.dir || (from && !from.virtual ? from.path : '');
    return { uri: t.uri, title: t.title, tag: t.tag || '', artist: t.artist || '', album: t.album || '', duration: t.duration || 0, dir };
  }
  const sourceOf = t => [folder, browsing, sheetColl].find(g => g && !g.virtual && g.tracks && g.tracks.some(x => x.uri === t.uri)) || null;

  function renderPlaylists() {
    libraryVisible(true);
    show('folders');
    $('libEmpty').hidden = true;
    $('libWrap').hidden = $('libBar').hidden = false; shelfMode(false);
    $('rail').hidden = true;
    $('libSort').hidden = true;
    const ul = $('libList'), list = playlists();
    ul.className = 'list noRail'; ul.textContent = ''; ul.scrollTop = 0;
    libItems = []; libShown = 0;
    if (plPick) for (const id of [...plPick]) if (!list.some(x => x.id === id)) plPick.delete(id);
    if (plPick && !list.length) plPick = null;
    ul.classList.toggle('picking', !!plPick);
    renderPlPickBar();
    $('libCount').textContent = `재생목록 ${list.length}개` + (plPick ? '' : list.length ? ' · 꾹 눌러 끌면 순서 변경, 떼면 선택' : '');
    const add = row({ tile: 'plus', name: '새 재생목록', onTap: () => createPlaylist(p => { renderPlaylists(); const c = playlistCollection(p); openCollection(c); openPicker(c); }) });
    add.classList.add('newRow');
    if (!plPick) ul.append(add);
    for (const p of list) {
      const li = row({ tile: 'playlist', thumb: p.tracks.length ? p.tracks[0].uri : null, name: p.name, sub: `트랙 ${p.tracks.length}개 · ${fmt(plTotal(p))}`, onTap: () => (plPick ? togglePlPick(p.id, li) : openCollection(playlistCollection(p))) });
      if (plPick) {
        // 고르는 중: 메뉴와 손잡이 대신 체크 표시
        const mark = el('span', 'pickMark');
        mark.innerHTML = ICONS.check;
        li.append(mark);
        li.classList.add('pickable');
        li.classList.toggle('picked', plPick.has(p.id));
        ul.append(li);
        continue;
      }
      li.classList.add('plRow');
      holdSort(li, 'libList', (from, to) => movePlaylist(p.id, to), () => { if (!plPick) startPlPick(p.id); });
      li.append(action('more', '재생목록 메뉴', () => openPlaylistMenu(p)));
      if (folder && folder.path === plPath(p.id)) li.classList.add('on');
      ul.append(li);
    }
    if (!list.length) ul.append(el('li', 'histNone', '아직 재생목록이 없습니다.'));
  }
  // ---- 재생목록 여러 개 골라서 삭제 ----
  // 재생목록을 꾹 누르면 고르기가 시작된다. 누를 때마다 고르고 풀고, 아래 막대에서 한꺼번에 지운다.
  let plPick = null; // 고른 재생목록 id: Set
  function startPlPick(first) {
    plPick = new Set(first ? [first] : []);
    const keep = $('libList').scrollTop;
    renderPlaylists();
    $('libList').scrollTop = keep;
  }
  function stopPlPick() {
    if (!plPick) return;
    plPick = null;
    if (playlistsShown()) { const keep = $('libList').scrollTop; renderPlaylists(); $('libList').scrollTop = keep; } else renderPlPickBar();
  }
  function togglePlPick(id, li) {
    if (plPick.has(id)) plPick.delete(id); else plPick.add(id);
    li.classList.toggle('picked', plPick.has(id));
    renderPlPickBar();
  }
  function renderPlPickBar() {
    $('plPickBar').hidden = !plPick;
    if (!plPick) return;
    const all = playlists();
    // 하나만 골랐으면 바로 이름을 바꿀 수 있다. 꾹 눌러서 이름 바꾸기까지 두 번이면 된다.
    const one = plPick.size === 1;
    $('plPickCount').textContent = plPick.size ? `${plPick.size}개 선택` : '재생목록을 누르세요';
    $('plPickRename').hidden = !one;
    $('plPickAll').hidden = one;
    $('plPickDelete').disabled = !plPick.size;
    $('plPickAll').textContent = all.length && all.every(p => plPick.has(p.id)) ? '선택 해제' : '모두 선택';
  }
  $('plPickCancel').onclick = stopPlPick;
  $('plPickRename').onclick = () => {
    const p = plPick && plPick.size === 1 && playlists().find(x => plPick.has(x.id));
    if (p) renamePlaylist(p, () => { plPick = null; });
  };
  $('plPickAll').onclick = () => {
    const all = playlists(), on = !all.every(p => plPick.has(p.id));
    plPick = new Set(on ? all.map(p => p.id) : []);
    for (const li of $('libList').querySelectorAll('li.pickable')) li.classList.toggle('picked', on);
    renderPlPickBar();
  };
  $('plPickDelete').onclick = () => {
    const before = playlists(), gone = before.filter(p => plPick.has(p.id));
    if (!gone.length) return;
    const names = gone.length === 1 ? `'${gone[0].name}' 재생목록을` : `재생목록 ${gone.length}개를`;
    if (!confirm(`${names} 삭제할까요?\n트랙 파일은 지워지지 않습니다.`)) return;
    save('playlists', before.filter(p => !plPick.has(p.id)));
    plPick = null;
    renderPlaylists();
    toast(`${names} 삭제했습니다.`, '되돌리기', () => { save('playlists', before); refreshPlaylistViews(); });
  };
  const playlistsShown = () => libTab === 'playlists' && !libQuery && !$('folders').hidden && !$('libWrap').hidden;

  function createPlaylist(then) {
    askName('새 재생목록', '', '만들기', name => {
      const p = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, tracks: [] };
      save('playlists', [...playlists(), p]);
      if (then) then(p);
    });
  }
  // 재생목록 하나를 고친다. 지금 재생 중인 목록이면 재생 대기열도 맞춘다.
  function updatePlaylist(id, change) {
    const list = playlists(), p = list.find(x => x.id === id);
    if (!p) return null;
    change(p);
    save('playlists', list);
    syncPlaying(p);
    if (sheetMode === 'coll' && sheetColl && sheetColl.playlist === id) sheetColl = playlistCollection(p);
    return p;
  }
  function syncPlaying(p) {
    if (!folder || folder.path !== plPath(p.id) || !p.tracks.length) return;
    const cur = track();
    let i = cur ? p.tracks.findIndex(t => t.uri === cur.uri) : -1;
    const keep = i >= 0;
    if (!keep) { i = Math.min(index, p.tracks.length - 1); position = 0; }
    folder = playlistCollection(p);
    index = i;
    duration = p.tracks[i].duration;
    B.setQueue(folder.tracks, i, position, playing, folder.path, folder.name);
    renderTrack(); renderProgress();
  }
  function movePlaylist(id, to) {
    const all = playlists(), from = all.findIndex(x => x.id === id);
    if (from < 0) return;
    const [m] = all.splice(from, 1);
    all.splice(Math.max(0, Math.min(all.length, to)), 0, m);
    save('playlists', all);
    refreshPlaylistViews();
  }
  function openPlaylistMenu(p) {
    const all = playlists(), at = all.findIndex(x => x.id === p.id), moves = [];
    if (at > 0) moves.push(['맨 위로', () => movePlaylist(p.id, 0)], ['위로 한 칸', () => movePlaylist(p.id, at - 1)]);
    if (at >= 0 && at < all.length - 1) moves.push(['아래로 한 칸', () => movePlaylist(p.id, at + 1)], ['맨 아래로', () => movePlaylist(p.id, all.length - 1)]);
    menuSheet({ tile: 'playlist', thumb: p.tracks.length ? p.tracks[0].uri : null, title: p.name, sub: `트랙 ${p.tracks.length}개 · ${fmt(plTotal(p))}` }, [
      ['이름 바꾸기', () => renamePlaylist(p)],
      ...moves,
      ['삭제', () => {
        if (!confirm(`'${p.name}' 재생목록을 삭제할까요?\n트랙 파일은 지워지지 않습니다.`)) return;
        const before = playlists();
        save('playlists', before.filter(x => x.id !== p.id));
        if (sheetMode === 'coll' && sheetColl && sheetColl.playlist === p.id) closeSheet();
        refreshPlaylistViews();
        toast('재생목록을 삭제했습니다.', '되돌리기', () => { save('playlists', before); refreshPlaylistViews(); });
      }, true],
    ]);
  }
  function renamePlaylist(p, done) {
    askName('재생목록 이름 바꾸기', p.name, '바꾸기', name => {
      updatePlaylist(p.id, x => { x.name = name; });
      if (folder && folder.path === plPath(p.id)) { folder.name = name; renderTrack(); renderMini(); }
      if (sheetColl && sheetColl.playlist === p.id) sheetColl = { ...sheetColl, name };
      if (done) done();
      refreshPlaylistViews();
    });
  }
  function refreshPlaylistViews() {
    if (playlistsShown()) renderPlaylists();
    if (!$('sheet').hidden && sheetMode === 'coll' && sheetColl && sheetColl.playlist) renderSheet();
  }
  // 트랙을 재생목록에 넣는다. 이미 들어 있는 트랙은 다시 넣지 않는다.
  function addToPlaylist(tracks) {
    const put = p => {
      let added = 0;
      updatePlaylist(p.id, x => {
        for (const t of tracks) if (!x.tracks.some(y => y.uri === t.uri)) { x.tracks.push(t); added++; }
      });
      refreshPlaylistViews();
      toast(added ? `'${p.name}'에 트랙 ${added}개를 추가했습니다.` : `이미 '${p.name}'에 들어 있습니다.`);
    };
    const list = playlists();
    const items = list.map(p => [`${p.name} (${p.tracks.length})`, () => put(p)]);
    items.push(['+ 새 재생목록 만들기', () => createPlaylist(put)]);
    menuSheet({ tile: 'playlist', title: '재생목록에 추가', sub: tracks.length > 1 ? `트랙 ${tracks.length}개` : tracks[0].title }, items);
  }
  function removeFromPlaylist(c, i) {
    const before = c.tracks.slice(), t = before[i];
    updatePlaylist(c.playlist, x => { x.tracks.splice(i, 1); });
    refreshPlaylistViews();
    toast(`'${L.shownName(t)}'를 뺐습니다.`, '되돌리기', () => { updatePlaylist(c.playlist, x => { x.tracks = before; }); refreshPlaylistViews(); });
  }
  // 손잡이를 끌어 순서를 바꾼다. 끄는 동안 다른 줄은 비켜 준다.
  // listId: 줄이 들어 있는 목록, onDrop(from, to): 놓았을 때 저장할 일
  function sortable(li, grip, listId, onDrop) {
    grip.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      grip.setPointerCapture(e.pointerId);
      const sort = startSort(li, listId, e.clientY, onDrop);
      const move = ev => sort.move(ev.clientY);
      const end = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', end);
        grip.removeEventListener('pointercancel', end);
        sort.end(true);
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', end);
      grip.addEventListener('pointercancel', end);
    });
  }
  function startSort(li, listId, startY, onDrop) {
    const ul = $(listId), rows = [...ul.querySelectorAll('li.plRow')], from = rows.indexOf(li);
    const step = li.getBoundingClientRect().height + 2, startScroll = ul.scrollTop;
    let to = from, raf = 0, lastY = startY;
    li.classList.add('dragging');
    const layout = () => {
      const dy = lastY - startY + ul.scrollTop - startScroll;
      to = Math.max(0, Math.min(rows.length - 1, from + Math.round(dy / step)));
      li.style.transform = `translateY(${dy}px)`;
      rows.forEach((r, k) => {
        if (r === li) return;
        r.style.transform = from < k && k <= to ? `translateY(${-step}px)` : to <= k && k < from ? `translateY(${step}px)` : '';
      });
    };
    // 목록 위아래 끝에 가까우면 저절로 스크롤한다. 아직 끌지 않았으면 끝에 있는 줄을 눌러도 움직이지 않는다.
    const edge = () => {
      const r = ul.getBoundingClientRect();
      const v = lastY === startY ? 0 : lastY < r.top + 48 ? -10 : lastY > r.bottom - 48 ? 10 : 0;
      if (v) { ul.scrollTop += v; layout(); }
      raf = requestAnimationFrame(edge);
    };
    raf = requestAnimationFrame(edge);
    return {
      move(y) { lastY = y; layout(); },
      end(drop) {
        cancelAnimationFrame(raf);
        li.classList.remove('dragging');
        for (const r of rows) r.style.transform = '';
        if (!drop || to === from) return;
        const keep = ul.scrollTop;
        onDrop(from, to);
        ul.scrollTop = keep;
      },
    };
  }
  // 줄을 꾹 눌러 끌면 순서를 바꾸고, 끌지 않고 떼면 onHold를 부른다. 누르기 전에 움직이면 스크롤이다.
  function holdSort(li, listId, onDrop, onHold) {
    let timer = 0, sort = null, id = null, sx = 0, sy = 0, moved = false;
    const wait = () => { clearTimeout(timer); timer = 0; li.classList.remove('pressing'); };
    const finish = ok => {
      wait();
      if (!sort) return;
      const s = sort; sort = null;
      s.end(ok && moved);
      if (ok && !moved && onHold) onHold();
    };
    li.addEventListener('pointerdown', e => {
      if (e.button > 0 || sort || e.target.closest('.act, .grip')) return;
      id = e.pointerId; sx = e.clientX; sy = e.clientY; moved = false;
      wait();
      li.classList.add('pressing');
      timer = setTimeout(() => {
        wait();
        dropReleaseClick();
        if (navigator.vibrate) navigator.vibrate(12);
        try { li.setPointerCapture(id); } catch (err) { /* 이미 끝난 터치 */ }
        sort = startSort(li, listId, sy, onDrop);
      }, 400);
    });
    li.addEventListener('pointermove', e => {
      if (e.pointerId !== id) return;
      if (!sort) { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) wait(); return; }
      e.stopPropagation(); // 끄는 동안 탭 넘기기나 뒤로 밀기가 함께 움직이지 않게 한다.
      if (!moved && Math.abs(e.clientY - sy) < 8) return;
      moved = true;
      sort.move(e.clientY);
    });
    li.addEventListener('pointerup', e => { if (e.pointerId === id) finish(true); });
    li.addEventListener('pointercancel', e => { if (e.pointerId === id) finish(false); });
    li.addEventListener('pointerleave', () => { if (!sort) wait(); });
    // 잡은 뒤에는 목록 스크롤과 당겨서 새로고침이 터치를 가져가지 않게 한다.
    li.addEventListener('touchmove', e => { if (sort) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); } }, { passive: false });
    // 폰의 길게 누르기 메뉴는 막고, 마우스 오른쪽 단추는 꾹 눌렀다 뗀 것과 같게 한다.
    li.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (!sort && !timer && onHold && e.pointerType !== 'touch' && !e.target.closest('.act')) onHold();
    });
  }
  // ---- 재생목록 안에서 찾아 넣기 ----
  // 폰의 음악 라이브러리에서 고른다. 검색어가 없으면 모든 트랙을 보여 준다.
  // 누를 때마다 고르고 풀고, 아래 '추가' 버튼으로 고른 트랙을 한꺼번에 넣는다. 앨범을 누르면 그 앨범 트랙을 모두 고른다.
  // 고른 트랙은 검색어를 바꿔도 남아 있어서, 여러 번 검색해 모아 넣을 수 있다.
  const PICK_CHUNK = 150;
  let pickFor = null, pickTimer = 0, pickSel = new Map(), pickSongs = [], pickShown = 0, pickHave = new Set();
  async function openPicker(c) {
    pickFor = c.playlist;
    pickSel = new Map();
    $('pickInput').value = '';
    $('pickMenu').hidden = false;
    renderPicker();
    await loadLibrary();
    if (pickFor === c.playlist) renderPicker();
  }
  function closePicker() {
    pickFor = null;
    pickSel = new Map();
    $('pickInput').blur();
    $('pickMenu').hidden = true;
    refreshPlaylistViews();
  }
  BOTTOM_SHEETS.pickMenu = closePicker;
  $('pickInput').oninput = () => { clearTimeout(pickTimer); pickTimer = setTimeout(renderPicker, 150); };
  const pickPlaylist = () => playlists().find(x => x.id === pickFor);
  function pickNote(text) { $('pickList').append(el('li', 'histNone', text)); }
  // 아래 막대: 고른 개수, 모두 선택, 추가
  function renderPickAddBar() {
    const n = pickSel.size, free = pickSongs.filter(t => !pickHave.has(t.uri));
    $('pickSelCount').textContent = n ? `트랙 ${n}개 선택` : '넣을 트랙을 누르세요';
    $('pickAdd').disabled = !n;
    $('pickAdd').textContent = n ? `${n}개 추가` : '추가';
    $('pickSelAll').disabled = !free.length;
    $('pickSelAll').textContent = free.length && free.every(t => pickSel.has(t.uri)) ? '선택 해제' : '모두 선택';
  }
  function pickMark(li, on) {
    li.classList.toggle('picked', on);
    const b = li.querySelector('.act');
    if (b) b.innerHTML = ICONS[on ? 'check' : 'plus'];
  }
  function pickSongRow(t) {
    const li = row({ tile: 'track', thumb: t.uri, name: L.shownName(t), sub: `${L.label(t.artist)} · ${L.label(t.album)} · ${fmt(t.duration)}`, onTap: () => {
      if (pickHave.has(t.uri)) { toast('이미 재생목록에 들어 있는 트랙입니다.'); return; }
      if (pickSel.has(t.uri)) pickSel.delete(t.uri); else pickSel.set(t.uri, t);
      pickMark(li, pickSel.has(t.uri));
      renderPickAddBar();
    } });
    li.dataset.uri = t.uri;
    const b = action('plus', '고르기', () => li.querySelector('.main').click());
    li.append(b);
    if (pickHave.has(t.uri)) { li.classList.add('inList'); b.innerHTML = ICONS.check; b.classList.add('added'); }
    else pickMark(li, pickSel.has(t.uri));
    return li;
  }
  function fillPicker(upTo) {
    const ul = $('pickList'), end = Math.min(upTo, pickSongs.length);
    for (; pickShown < end; pickShown++) ul.append(pickSongRow(pickSongs[pickShown]));
  }
  $('pickList').addEventListener('scroll', () => {
    const ul = $('pickList');
    if (ul.scrollTop + ul.clientHeight > ul.scrollHeight - 800) fillPicker(pickShown + PICK_CHUNK);
  }, { passive: true });
  function renderPicker() {
    const p = pickPlaylist(), ul = $('pickList');
    ul.textContent = ''; ul.scrollTop = 0;
    pickSongs = []; pickShown = 0;
    if (!p) return;
    pickHave = new Set(p.tracks.map(t => t.uri));
    $('pickSub').textContent = `${p.name} · 트랙 ${p.tracks.length}개`;
    const q = $('pickInput').value.trim();
    renderPickAddBar();
    if (!library) { pickNote(libDenied ? '오디오 접근을 허용해야 트랙을 고를 수 있습니다.' : '불러오는 중…'); return; }
    if (!q) {
      pickSongs = L.songs(library, 'name');
      if (!pickSongs.length) { pickNote('폰에서 트랙을 찾지 못했습니다.'); renderPickAddBar(); return; }
      ul.append(el('li', 'secTitle', `전체 트랙 ${pickSongs.length}`));
    } else {
      const found = L.search(library, q);
      if (!found.songs.length && !found.albums.length) { pickNote(`'${q}' 결과가 없습니다.`); renderPickAddBar(); return; }
      if (found.albums.length) {
        ul.append(el('li', 'secTitle', `앨범 ${found.albums.length}`));
        for (const a of found.albums.slice(0, 10)) {
          const free = a.tracks.filter(t => !pickHave.has(t.uri));
          const all = () => free.length > 0 && free.every(t => pickSel.has(t.uri));
          const li = row({ tile: 'track', thumb: coverUri(a), name: a.name, sub: `${a.artist} · 트랙 ${a.tracks.length}개 전체 고르기`, onTap: () => {
            if (!free.length) { toast('이 앨범의 트랙은 모두 들어 있습니다.'); return; }
            const on = !all();
            for (const t of free) { if (on) pickSel.set(t.uri, t); else pickSel.delete(t.uri); }
            pickMark(li, on);
            for (const r of ul.querySelectorAll('li[data-uri]')) if (free.some(t => t.uri === r.dataset.uri)) pickMark(r, on);
            renderPickAddBar();
          } });
          li.append(action('plus', '앨범 전체 고르기', () => li.querySelector('.main').click()));
          if (!free.length) { li.classList.add('inList'); li.lastChild.innerHTML = ICONS.check; li.lastChild.classList.add('added'); }
          else pickMark(li, all());
          ul.append(li);
        }
      }
      pickSongs = found.songs;
      if (pickSongs.length) ul.append(el('li', 'secTitle', `트랙 ${pickSongs.length}`));
    }
    fillPicker(PICK_CHUNK);
    renderPickAddBar();
    requestAnimationFrame(() => pickScrollBar());
  }
  $('pickSelAll').onclick = () => {
    const free = pickSongs.filter(t => !pickHave.has(t.uri)), on = !free.every(t => pickSel.has(t.uri));
    for (const t of free) { if (on) pickSel.set(t.uri, t); else pickSel.delete(t.uri); }
    for (const li of $('pickList').querySelectorAll('li[data-uri]')) if (!li.classList.contains('inList')) pickMark(li, pickSel.has(li.dataset.uri));
    renderPickAddBar();
  };
  $('pickAdd').onclick = () => {
    const p = pickPlaylist(), picked = [...pickSel.values()];
    if (!p || !picked.length) return;
    let added = 0;
    updatePlaylist(p.id, x => { for (const t of picked) if (!x.tracks.some(y => y.uri === t.uri)) { x.tracks.push(snapTrack(t)); added++; } });
    closePicker();
    toast(`'${p.name}'에 트랙 ${added}개를 추가했습니다.`);
  };

  // 아래에서 올라오는 선택 메뉴. items: [[글자, 할 일, 빨간 글씨]]
  function menuSheet(head, items) {
    const tile = $('itemMenuTile');
    tile.className = 'tile ' + head.tile;
    tile.innerHTML = ICONS[head.tile];
    if (head.thumb) watchThumb(tile, head.thumb);
    $('itemMenuTitle').textContent = head.title;
    $('itemMenuSub').textContent = head.sub || '';
    const list = $('itemMenuList');
    list.textContent = '';
    for (const [label, fn, danger] of items) {
      const b = el('button', danger ? 'danger' : '', label);
      b.onclick = () => { $('itemMenu').hidden = true; fn(); };
      list.append(b);
    }
    $('itemMenu').hidden = false;
    list.scrollTop = 0;
  }

  // ---- 재생 기록 ----
  // 재생 상태가 올 때마다 직전 상태부터 흐른 시간을 지금 곡에 더한다. 30초 넘게 들은 곡만 달력에 나온다.
  const P = window.PlayLog;
  const logMonths = {}, logDirty = new Set();
  const rec = { uri: null, at: 0, sec: 0, info: null };
  let logTimer = 0, histMonth = new Date(), histDay = null;
  const monthData = mk => logMonths[mk] || (logMonths[mk] = load('hist:' + mk, {}));
  function flushLog() {
    clearTimeout(logTimer); logTimer = 0;
    for (const mk of logDirty) {
      try { save('hist:' + mk, logMonths[mk]); } catch (e) { /* 저장 공간 부족 */ }
    }
    logDirty.clear();
  }
  // 안드로이드는 재생 서비스가 센 기록을 가져와 합친다. 화면은 꺼져 있으면 재생 상태를 못 받아서 시간이 빠지기 때문이다.
  const nativeLog = typeof B.takeListens === 'function';
  let pulling = null;
  function pullListens() {
    if (!nativeLog || pulling) return pulling;
    pulling = B.takeListens().then(r => {
      let changed = false;
      for (const [date, items] of Object.entries((r && r.days) || {})) {
        const [y, m, d] = date.split('-');
        const mk = `${y}-${m}`;
        for (const [uri, e] of Object.entries(items)) { P.merge(monthData(mk), d, uri, e); changed = true; }
        logDirty.add(mk);
      }
      flushLog();
      if (changed && historyShown()) renderHistory();
    }).catch(() => {}).finally(() => { pulling = null; });
    return pulling;
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) pullListens(); });
  setInterval(() => { if (!document.hidden && historyShown()) pullListens(); }, 30000);
  function logListen() {
    if (nativeLog) return;
    const t = track(), now = Date.now();
    if (!t) return;
    if (t.uri !== rec.uri) {
      rec.uri = t.uri; rec.sec = 0;
      rec.info = { t: L.shownName(t), al: t.album || (folder.virtual ? '' : folder.name), ar: t.artist || '', p: folder.path };
    } else if (rec.at) {
      const sec = Math.min(now - rec.at, 10000) / 1000; // 화면이 멈춰 있던 동안의 공백은 세지 않는다.
      const started = rec.sec < P.MIN_SEC && rec.sec + sec >= P.MIN_SEC;
      rec.sec += sec;
      const d = new Date(), mk = P.monthKey(d);
      P.add(monthData(mk), P.dayKey(d), t.uri, rec.info, sec, started);
      logDirty.add(mk);
      if (!logTimer) logTimer = setTimeout(flushLog, 15000);
      if (started && historyShown()) renderHistory();
    }
    rec.at = playing ? now : 0;
    if (!playing) flushLog();
  }
  // 폴더 재생은 곡 정보에 앨범이 없어서 태그를 읽은 뒤에 채운다.
  function tagLog(uri, info) {
    if (!info || uri !== rec.uri) return;
    const tag = label => (info.tags.find(x => x.label === label) || {}).value;
    if (tag('제목')) rec.info.t = tag('제목');
    if (tag('앨범')) rec.info.al = tag('앨범');
    if (tag('아티스트')) rec.info.ar = tag('아티스트');
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushLog(); });
  window.addEventListener('pagehide', flushLog);

  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const histKey = () => P.monthKey(histMonth);
  const monthNow = () => P.monthStats(monthData(histKey())); // 듣는 동안에도 늘어나므로 쓸 때마다 새로 센다.
  const historyShown = () => !$('histWrap').hidden && !$('folders').hidden;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && historyShown()) renderHistory(); });
  function renderHistory() {
    pullListens(); // 새 기록이 있으면 받은 뒤 다시 그린다.
    libraryVisible(true);
    for (const id of ['libBar', 'libWrap', 'libEmpty']) $(id).hidden = true;
    $('histWrap').hidden = false;
    show('folders');
    const y = histMonth.getFullYear(), m = histMonth.getMonth(), now = new Date();
    const st = monthNow();
    if (histDay && !st.days[histDay]) histDay = null;
    $('calTitle').textContent = `${y}년 ${m + 1}월`;
    $('calNext').disabled = histKey() >= P.monthKey(now);
    const grid = $('calGrid'); grid.textContent = '';
    for (let i = new Date(y, m, 1).getDay(); i > 0; i--) grid.append(el('span'));
    const last = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= last; d++) {
      const dd = P.dayKey(new Date(y, m, d)), day = st.days[dd];
      const b = el('button', 'calDay');
      b.dataset.day = dd;
      if (y === now.getFullYear() && m === now.getMonth() && d === now.getDate()) b.classList.add('today');
      if (day) {
        b.classList.add('has');
        const art = el('span', 'art');
        art.innerHTML = ICONS.track;
        watchThumb(art, day.cover.uri, 160);
        b.append(art);
        b.setAttribute('aria-label', `${m + 1}월 ${d}일, ${day.tracks[0].t || '제목 없음'} 등 트랙 ${day.tracks.length}개 들음`);
        b.onclick = () => { histDay = histDay === dd ? null : dd; renderHistList(monthNow()); };
      } else b.disabled = true;
      b.append(el('span', 'num', String(d)));
      grid.append(b);
    }
    renderHero(st);
    paintArchiveGo();
    renderHistTop(st);
    renderHistList(st);
    measureHero();
  }
  // 맨 위 정산 카드. 그 달에 가장 많이 들은 트랙의 앨범아트를 배경에 꽉 채운다.
  let heroUri = null, chartGrown = '';
  async function heroCover(uri) {
    if (heroUri === uri) return; // 듣는 동안 30초마다 다시 그려도 그림은 깜빡이지 않는다.
    heroUri = uri;
    const img = $('heroArt');
    img.classList.remove('on');
    const url = uri && await B.getThumb(uri, 900).catch(() => null);
    if (heroUri !== uri) return; // 그사이 달을 넘겼다.
    if (!url) { heroUri = null; img.removeAttribute('src'); return; }
    img.onload = () => img.classList.add('on');
    img.src = url;
  }
  function renderHero(st) {
    const m = histMonth.getMonth() + 1, top = st.songs[0];
    $('histHero').classList.toggle('none', !top);
    $('heroShare').hidden = $('heroTrack').hidden = !top;
    $('heroLabel').textContent = `${m}월 정산`;
    const time = $('heroTime'); time.textContent = '';
    // 숫자는 크게, 단위는 작게
    if (top) for (const [, n, unit] of P.duration(st.seconds).matchAll(/(\d+)(\D+)/g)) time.append(n, el('i', '', unit.trim()));
    $('heroLine').textContent = top ? `${st.dayCount}일 동안 트랙 ${st.songs.length}개를 들었습니다` : '이 달에는 들은 기록이 없습니다.';
    heroCover(top ? top.uri : null);
    if (!top) return;
    $('heroName').textContent = top.t || '제목 없음';
    $('heroSub').textContent = `${top.n}회 · ${P.duration(top.s)} · ${L.label(top.al)}`;
    $('heroTrack').onclick = () => playLogged(top);
  }
  // 배경(#heroBack)은 제목·탭 뒤에서 시작해 정산 글자와 함께 올라간다. 아래 끝이 탭에 닿으면 사라지고 제목이 원래 색으로 돌아온다.
  let heroH = 0, heroOver = false;
  function measureHero() {
    const back = $('heroBack'), shown = historyShown() && !document.documentElement.classList.contains('eink');
    if (shown) {
      const head = $('histWrap').getBoundingClientRect().top - $('folders').getBoundingClientRect().top;
      heroH = $('histHero').offsetHeight;
      back.style.height = head + heroH + 'px';
      $('folders').style.setProperty('--headH', head + 'px');
    }
    moveHero(shown);
  }
  function moveHero(shown = historyShown() && !document.documentElement.classList.contains('eink')) {
    const y = $('histWrap').scrollTop, over = shown && y < heroH - (document.documentElement.classList.contains('light') ? 6 : 66), f = $('folders');
    if (shown) $('heroBack').style.transform = `translateY(${-Math.min(y, heroH)}px)`;
    f.classList.toggle('scrolled', y > 4);
    if (over === heroOver) return;
    heroOver = over;
    f.classList.toggle('overArt', over);
    tellTheme();
  }
  $('histWrap').addEventListener('scroll', () => moveHero(), { passive: true });
  new ResizeObserver(measureHero).observe($('histHero'));
  new ResizeObserver(measureHero).observe($('histWrap'));
  for (const id of ['histWrap', 'folders']) new MutationObserver(measureHero).observe($(id), { attributes: true, attributeFilter: ['hidden'] });
  // 앨범아트가 상태바 뒤에 있는 동안에는 밝은 테마에서도 상태바 글자를 희게 한다.
  function tellTheme() {
    const theme = THEMES[document.documentElement.dataset.theme] || THEMES.black;
    B.setTheme(!!theme.dark, theme.bg, !!theme.dark || heroOver).catch(() => {});
  }
  $('heroShare').onclick = () => openRecap(monthNow(), histMonth.getFullYear(), histMonth.getMonth());
  // ---- 내 기록보관함(기록 탭의 정산 바로 아래에서 들어간다) ----
  // 지금까지 들은 작품을 모두 모은다. 들은 시간과 날짜는 재생 기록에서, 전체 중 들은 만큼은 이어 듣기 위치에서 계산한다.
  const arch = { show: 'all', sort: 'recent', top: 0 };
  const ARCH_SORTS = { recent: '최근 들은 순', long: '오래 들은 순', name: '이름순' };
  function archiveItems() {
    const map = new Map();
    for (const mk of new Set([...logKeys().map(k => k.slice(5)), ...Object.keys(logMonths)])) {
      const [y, m] = mk.split('-').map(Number);
      for (const [dd, day] of Object.entries(monthData(mk))) {
        for (const [uri, e] of Object.entries(day)) {
          if (e.s < P.MIN_SEC) continue;
          const name = L.label(e.al), at = new Date(y, m - 1, Number(dd)).getTime();
          const x = map.get(name) || { name, artist: e.ar, s: 0, uris: new Set(), first: at, last: at, seen: 0, best: null };
          x.s += e.s; x.uris.add(uri);
          x.first = Math.min(x.first, at); x.last = Math.max(x.last, at);
          x.seen = Math.max(x.seen, e.l || at);
          if (!x.best || e.s > x.best.s) x.best = { uri, ...e };
          map.set(name, x);
        }
      }
    }
    const items = [...map.values()];
    if (library) {
      // 기록에는 앨범 이름만 있다. 이름이 같은 앨범이 여럿이면 들은 트랙이 든 쪽, 그다음 아티스트가 같은 쪽을 고른다.
      const byName = new Map(), byTitle = new Map();
      for (const g of L.albums(library)) byName.set(g.name, [...(byName.get(g.name) || []), g]);
      for (const m of marks()) byTitle.set(m.title, [...(byTitle.get(m.title) || []), m]);
      for (const x of items) {
        const same = byName.get(x.name) || [];
        const g = x.g = same.find(g => g.tracks.some(t => x.uris.has(t.uri))) || same.find(g => g.artist === L.label(x.artist)) || same[0];
        if (!g) continue;
        x.total = g.tracks.reduce((n, t) => n + (t.duration || 0), 0);
        x.pct = pctOf(g.tracks.reduce((n, t) => n + heardOf(t), 0), x.total);
        x.marks = g.tracks.reduce((n, t) => n + (byTitle.get(t.title) || []).filter(m => sameTrack(t, m)).length, 0);
      }
    }
    return items.sort((p, q) => q.seen - p.seen);
  }
  // 정산 아래의 입구. 최근 들은 작품의 표지를 나란히 보여 준다. 듣는 동안 다시 그려도 같은 표지면 그대로 둔다.
  function paintArchiveGo() {
    const items = archiveItems(), box = $('archiveCovers'), shown = items.slice(0, 5);
    $('archiveGo').hidden = !items.length;
    if (!items.length) return;
    $('archiveSub').textContent = `지금까지 작품 ${items.length}개를 ${P.duration(items.reduce((n, x) => n + x.s, 0))} 들었습니다`;
    const uris = shown.map(x => (x.g ? coverUri(x.g) : x.best.uri)), key = uris.join('|');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.textContent = '';
    for (const uri of uris) {
      const t = el('span', 'tile track');
      t.innerHTML = ICONS.track;
      watchThumb(t, uri, 160);
      box.append(t);
    }
  }
  async function openArchive() {
    arch.top = 0;
    openSheet('archive');
    await pullListens();
    await loadLibrary();
    await loadProgress([...new Set(archiveItems().flatMap(x => (x.g ? x.g.tracks.map(t => t.uri) : [])))]);
    if (!$('sheet').hidden && sheetMode === 'archive') { const keep = $('sheetList').scrollTop; renderSheet(); $('sheetList').scrollTop = keep; }
  }
  $('archiveGo').onclick = openArchive;
  function archiveDates(x) {
    const now = new Date(), day = v => { const d = new Date(v); return `${d.getFullYear() === now.getFullYear() ? '' : d.getFullYear() + '년 '}${d.getMonth() + 1}월 ${d.getDate()}일`; };
    return x.first === x.last ? day(x.first) : `${day(x.first)} ~ ${day(x.last)}`;
  }
  function drawArchive() {
    const ul = $('sheetList'), all = archiveItems(), done = all.filter(x => x.pct === 100), going = all.filter(x => x.pct !== 100);
    $('sheetTitle').textContent = '내 기록보관함';
    $('sheetPath').textContent = all.length ? `들은 작품 ${all.length}개 · 모두 ${P.duration(all.reduce((n, x) => n + x.s, 0))}` : '';
    $('sheetEmpty').textContent = '아직 들은 작품이 없습니다. 30초 넘게 들으면 여기에 모입니다.';
    $('sheetEmpty').hidden = all.length > 0;
    if (!all.length) return;
    const bar = el('li', 'archBar'), seg = el('span', 'textSeg');
    for (const [key, name] of [['all', '전체'], ['going', `듣는 중 ${going.length}`], ['done', `다 들음 ${done.length}`]]) {
      const b = el('button', arch.show === key ? 'on' : '', name);
      b.setAttribute('aria-pressed', String(arch.show === key));
      b.onclick = () => { arch.show = key; renderSheet(); };
      seg.append(b);
    }
    const sort = el('button', 'archSort', ARCH_SORTS[arch.sort]);
    sort.onclick = () => { const k = Object.keys(ARCH_SORTS); arch.sort = k[(k.indexOf(arch.sort) + 1) % k.length]; renderSheet(); };
    bar.append(seg, sort); ul.append(bar);
    const list = arch.show === 'done' ? done : arch.show === 'going' ? going : all;
    if (arch.sort === 'long') list.sort((p, q) => q.s - p.s);
    if (arch.sort === 'name') list.sort((p, q) => L.byName(p.name, q.name));
    if (!list.length) ul.append(el('li', 'histNone', arch.show === 'done' ? '아직 끝까지 들은 작품이 없습니다.' : '듣는 중인 작품이 없습니다.'));
    for (const x of list) {
      const li = el('li', 'archItem'), b = el('button'), art = el('span', 'tile track'), text = el('span', 'text'), top = el('span', 'archTop'), line = el('span', 'heardBar');
      art.innerHTML = ICONS.track;
      watchThumb(art, x.g ? coverUri(x.g) : x.best.uri, 320);
      top.append(el('span', 'name ellipsis', x.name), el('b', '', x.pct === 100 ? '다 들음' : x.pct ? x.pct + '%' : ''));
      text.append(top, el('span', 'sub ellipsis', L.label(x.g ? x.g.artist : x.artist)));
      if (x.total) { line.append(el('i')); line.firstChild.style.width = x.pct + '%'; text.append(line); }
      text.append(el('span', 'archTime', `${P.duration(x.s)} 들음` + (x.total ? ` / 전체 ${P.duration(x.total / 1000)}` : '')));
      text.append(el('span', 'sub ellipsis', [archiveDates(x), `트랙 ${x.uris.size}개`, x.marks ? `북마크 ${x.marks}개` : ''].filter(Boolean).join(' · ')));
      b.append(art, text);
      b.onclick = () => {
        if (!x.g) { playLogged(x.best); return; } // 라이브러리에 없는 작품(폴더·ZIP)은 가장 오래 들은 트랙을 재생한다.
        arch.top = ul.scrollTop;
        openCollection(makeCollection('album', x.g)); collBack = 'archive';
      };
      li.append(b); ul.append(li);
    }
  }
  // 정산에서 이어지는 순위와 많이 들은 날. 1위는 맨 위에 크게 나오므로 2위부터 적는다. 달력 위에 둔다.
  let topOpen = false;
  function renderHistTop(st) {
    const ul = $('histTop'); ul.textContent = '';
    if (!st.dayCount) return;
    const m = histMonth.getMonth() + 1;
    const section = (text, note) => { const li = el('li', 'secTitle', text); if (note) li.append(el('small', '', note)); ul.append(li); };
    if (st.songs.length > 1) {
      section('이어서 많이 들은 트랙', '재생 횟수 순');
      st.songs.slice(1, topOpen ? 10 : 5).forEach((e, i) => {
        const li = row({ tile: 'track', thumb: e.uri, name: e.t || '제목 없음', sub: `${e.n}회 · ${P.duration(e.s)} · ${L.label(e.al)}`, onTap: () => playLogged(e) });
        li.querySelector('.tile').before(el('span', 'rank', String(i + 2)));
        ul.append(li);
      });
      if (st.songs.length > 5) {
        const li = el('li', 'moreRow'), b = el('button', '', topOpen ? '접기' : '10위까지 보기');
        b.onclick = () => { const keep = $('histWrap').scrollTop; topOpen = !topOpen; renderHistTop(monthNow()); $('histWrap').scrollTop = keep; };
        li.append(b); ul.append(li);
      }
    }
    // 많이 들은 날: 그날 가장 오래 들은 작품의 표지가 들은 시간만큼 차오르는 세로 그래프. 누르면 그날 들은 트랙 목록을 연다.
    section('많이 들은 날');
    const best = topDays(st).slice(0, 5), most = best[0];
    const chartLi = el('li', 'dayChart');
    for (const [dd, day] of best.slice().sort((x, y) => x[0] - y[0])) {
      const w = WEEK[new Date(histMonth.getFullYear(), m - 1, Number(dd)).getDay()];
      const b = el('button', 'dayCol' + (dd === most[0] ? ' top' : '')), tube = el('span', 'tube'), fill = el('span', 'fill');
      fill.style.height = (day.seconds / most[1].seconds * 200).toFixed(1) + 'px';
      fill.innerHTML = ICONS.track;
      watchThumb(fill, day.cover.uri, 320);
      tube.append(el('span', 'time', P.duration(day.seconds)), fill);
      b.append(tube, el('b', '', String(Number(dd))), el('small', '', w));
      b.setAttribute('aria-label', `${m}월 ${Number(dd)}일, ${P.duration(day.seconds)}, 트랙 ${day.tracks.length}개`);
      b.onclick = () => {
        histDay = dd; renderHistList(monthNow());
        const box = $('histWrap'); box.scrollTop += $('calCard').getBoundingClientRect().top - box.getBoundingClientRect().top;
      };
      chartLi.append(b);
    }
    // 처음 화면에 들어올 때 한 번만 차오른다(듣는 동안 다시 그려도 되풀이하지 않는다).
    if (chartGrown !== histKey()) {
      chartLi.classList.add('wait');
      const key = histKey(), io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect(); chartGrown = key; chartLi.classList.remove('wait');
      }, { threshold: 0.4 });
      io.observe(chartLi);
    }
    ul.append(chartLi);
  }
  function renderHistList(st) {
    for (const b of $('calGrid').querySelectorAll('.calDay')) b.classList.toggle('sel', b.dataset.day === histDay);
    const ul = $('histList'), stripAt = (ul.querySelector('.histStrip') || {}).scrollLeft || 0;
    ul.textContent = '';
    const m = histMonth.getMonth() + 1;
    const section = text => ul.append(el('li', 'secTitle', text));
    const logRow = (e, sub) => row({ tile: 'track', thumb: e.uri, name: e.t || '제목 없음', sub, onTap: () => playLogged(e) });
    if (histDay) {
      const day = st.days[histDay], w = WEEK[new Date(histMonth.getFullYear(), m - 1, Number(histDay)).getDay()];
      section(`${m}월 ${Number(histDay)}일 (${w}) · ${P.duration(day.seconds)}`);
      const mk = histKey(), dd = histDay, date = `${m}월 ${Number(dd)}일`;
      for (const e of day.tracks) {
        const li = logRow(e, `${L.label(e.al)} · ${P.duration(e.s)}`);
        li.append(action('trash', '이 트랙 기록 지우기', () => eraseLog(() => {
          const d = monthData(mk)[dd];
          delete d[e.uri];
          if (!Object.keys(d).length) delete monthData(mk)[dd];
          logDirty.add(mk);
        }, `'${e.t || '제목 없음'}' 기록을 지웠습니다.`)));
        ul.append(li);
      }
      histFoot(`${date} 기록 지우기`, () => eraseLog(() => { delete monthData(mk)[dd]; logDirty.add(mk); }, `${date} 기록을 지웠습니다.`));
      return;
    }
    // 연말 정산 기간에만 이번 달 화면 위에 작은 배너로 다시 보여 준다.
    const ry = histKey() === P.monthKey(new Date()) && seasonYear(), ys = ry && yearNow(ry);
    if (ys && ys.dayCount) {
      const li = el('li', 'yearBanner'), b = el('button');
      const t = el('span', 'trophy'); t.innerHTML = TROPHY;
      const tx = el('span', 'txt'); tx.append(el('small', '', `${ry} 연말 정산`), el('b', '', 'YEAR-END AWARDS'));
      b.append(t, tx, el('span', 'go', '보기'));
      b.onclick = () => openRecap(yearNow(ry), ry, null);
      li.append(b);
      ul.append(li);
    }
    // 최근 들은 트랙: 이번 달 화면에서만, 지난달 기록까지 합쳐 보여 준다. 정산 이미지에는 넣지 않는다.
    if (histKey() === P.monthKey(new Date())) {
      const prev = P.monthKey(new Date(histMonth.getFullYear(), histMonth.getMonth() - 1, 1));
      const recent = P.recent([[histKey(), monthData(histKey())], [prev, monthData(prev)]], 10);
      if (recent.length) {
        // 표지를 옆으로 넘겨 본다.
        section('최근 들은 트랙');
        const li = el('li', 'stripRow'), strip = el('div', 'histStrip');
        for (const e of recent) {
          const b = el('button', 'stripItem'), art = el('span', 'tile track');
          art.innerHTML = ICONS.track;
          watchThumb(art, e.uri, 320);
          b.append(art, el('span', 'name ellipsis', e.t || '제목 없음'), el('span', 'sub ellipsis', whenText(e.at)));
          b.onclick = () => playLogged(e);
          strip.append(b);
        }
        li.append(strip);
        ul.append(li);
        strip.scrollLeft = stripAt;
      }
    }
    if (!st.dayCount) return; // 기록이 없다는 말은 정산 카드에 나온다.
    const mk = histKey();
    histFoot(`${m}월 기록 모두 지우기`, () => {
      if (!confirm(`${m}월에 들은 기록을 모두 지울까요?`)) return;
      eraseLog(() => { logMonths[mk] = {}; logDirty.add(mk); }, `${m}월 기록을 지웠습니다.`);
    });
  }
  const topDays = st => Object.entries(st.days).sort((a, b) => b[1].seconds - a[1].seconds);
  // 오늘 14:05 / 어제 / 12월 3일
  function whenText(at) {
    const d = new Date(at), now = new Date();
    const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    if (days === 0) return `오늘 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (days === 1) return '어제';
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  // 한 해 기록. 없는 달은 만들지 않고 건너뛴다.
  function yearNow(y) {
    const months = {};
    for (let i = 1; i <= 12; i++) {
      const mm = String(i).padStart(2, '0'), mk = `${y}-${mm}`;
      if (logMonths[mk] || localStorage.getItem('hist:' + mk)) months[mm] = monthData(mk);
    }
    return P.yearStats(months);
  }
  // 연말 정산은 한 해를 마무리할 때 이벤트로 뜬다. 기간은 12월 24일 ~ 1월 10일(1월에는 지난해 정산).
  // 기간 중 처음 앱을 열면 한 번 띄우고, 기간 동안 기록 화면에 작은 배너를 둔다.
  function seasonYear(d = new Date()) {
    if (d.getMonth() === 11 && d.getDate() >= 24) return d.getFullYear();
    if (d.getMonth() === 0 && d.getDate() <= 10) return d.getFullYear() - 1;
    return null;
  }
  const TROPHY = '<svg viewBox="0 0 24 24"><defs><linearGradient id="ygold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0c2"/><stop offset=".45" stop-color="#e2b052"/><stop offset="1" stop-color="#8a5a18"/></linearGradient></defs><path d="M7 3.5h10v5.2a5 5 0 0 1-10 0z" fill="url(#ygold)"/><path d="M7 5.2H4.6v1.6A3.4 3.4 0 0 0 8 10.2M17 5.2h2.4v1.6A3.4 3.4 0 0 1 16 10.2" fill="none" stroke="url(#ygold)" stroke-width="1.5" stroke-linecap="round"/><path d="M11 13.4h2v3.2h-2z" fill="url(#ygold)"/><path d="M8.2 20.5c0-2.2 1.6-3.6 3.8-3.6s3.8 1.4 3.8 3.6z" fill="url(#ygold)"/><path d="M9.3 5.2v3.2" stroke="#fff8e0" stroke-width="1.1" stroke-linecap="round" opacity=".8"/></svg>';
  // 해마다 한 번만 띄운다.
  async function surpriseRecap() {
    const y = seasonYear();
    if (!y || load('yearRecapShown', 0) >= y) return;
    await pullListens();
    const st = yearNow(y);
    if (!st.dayCount) return;
    if ([...document.querySelectorAll('.dim')].some(e => !e.hidden)) return; // 다른 창이 떠 있으면 다음에
    save('yearRecapShown', y);
    await openRecap(st, y, null);
    toast(`${y}년 연말 정산이 도착했습니다.`);
  }
  function histFoot(text, onTap) {
    const li = el('li', 'histFoot'), b = el('button', 'linkBtn', text);
    b.onclick = onTap;
    li.append(b);
    $('histList').append(li);
  }
  // 기록 지우기. 지운 뒤 잠깐 되돌릴 수 있게 지우기 전 내용을 들고 있는다.
  const logKeys = () => Object.keys(localStorage).filter(k => k.startsWith('hist:'));
  function eraseLog(change, text) {
    flushLog();
    const before = logKeys().map(k => [k, localStorage.getItem(k)]);
    change();
    flushLog();
    for (const mk of Object.keys(logMonths)) if (!Object.keys(logMonths[mk]).length) { delete logMonths[mk]; localStorage.removeItem('hist:' + mk); }
    rec.sec = 0; // 지금 듣는 트랙도 처음부터 다시 센다.
    if (historyShown()) renderHistory();
    toast(text, '되돌리기', () => {
      clearTimeout(logTimer); logTimer = 0; logDirty.clear();
      for (const k of logKeys()) localStorage.removeItem(k);
      for (const mk of Object.keys(logMonths)) delete logMonths[mk];
      try { for (const [k, v] of before) localStorage.setItem(k, v); } catch (e) { /* 저장 공간 부족 */ }
      if (historyShown()) renderHistory();
    });
  }
  $('btnClearLog').onclick = () => {
    if (!logKeys().length && !Object.keys(logMonths).length) { toast('지울 재생 기록이 없습니다.'); return; }
    if (!confirm('지금까지의 재생 기록을 모두 지울까요?\n달력과 월말 정산이 비게 됩니다.')) return;
    eraseLog(() => { for (const mk of Object.keys(logMonths)) logMonths[mk] = {}; for (const k of logKeys()) localStorage.removeItem(k); }, '재생 기록을 모두 지웠습니다.');
  };
  // 기록에서 곡을 누르면 그 곡이 있던 목록을 다시 열어 재생한다.
  async function playLogged(e) {
    let coll = null;
    try {
      if (e.p && e.p.startsWith('lib:')) coll = await collectionByPath(e.p);
      else if (e.p) coll = await listDir(e.p);
    } catch (err) { coll = null; }
    let i = coll ? coll.tracks.findIndex(t => t.uri === e.uri) : -1;
    if (i < 0) {
      const tracks = await loadLibrary().catch(() => null);
      const list = tracks ? L.songs(tracks, 'name') : [];
      i = list.findIndex(t => t.uri === e.uri);
      if (i >= 0) coll = songCollection(list);
    }
    if (i < 0) { toast('파일을 찾을 수 없습니다. 옮기거나 지웠을 수 있어요.'); return; }
    playFrom(coll, i);
  }
  function moveMonth(step) {
    histMonth = new Date(histMonth.getFullYear(), histMonth.getMonth() + step, 1);
    histDay = null;
    renderHistory();
    $('histWrap').scrollTop = 0;
  }
  $('calPrev').onclick = () => moveMonth(-1);
  $('calNext').onclick = () => moveMonth(1);

  // ---- 월말 정산 이미지 ----
  // 스토리에 바로 올릴 수 있게 세로(9:16)로 그린다. 달력 칸마다 그날의 앨범아트를 넣는다.
  function roundPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function drawCover(ctx, img, x, y, w, h) {
    const s = Math.max(w / img.width, h / img.height);
    ctx.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s);
  }
  // 연말 정산용 빛망울: 크고 흐린 원 몇 개와 작은 반짝임. 해마다 같은 배치가 나오도록 연도로 난수를 정한다.
  function bokeh(ctx, w, h, seed) {
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    ctx.save();
    ctx.filter = 'blur(10px)';
    for (let i = 0; i < 9; i++) {
      const x = rnd() * w, y = 40 + rnd() * h, r = 18 + rnd() * 46;
      ctx.globalAlpha = 0.08 + rnd() * 0.14;
      ctx.fillStyle = i % 3 ? '#ffd58a' : '#ffc7e4';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.filter = 'none';
    for (let i = 0; i < 14; i++) { // 십자 모양 작은 반짝임
      const x = rnd() * w, y = 40 + rnd() * h, r = 5 + rnd() * 9;
      ctx.globalAlpha = 0.35 + rnd() * 0.5;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, '#fff8e6'); g.addColorStop(1, 'rgba(255,220,150,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(x, y, r, r * 0.12, 0, 0, Math.PI * 2); ctx.ellipse(x, y, r * 0.12, r, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  // 위에서 아래로 부채꼴처럼 퍼지는 부드러운 조명 빛줄기
  function stageLights(ctx, w, h) {
    ctx.save();
    ctx.filter = 'blur(22px)';
    ctx.globalCompositeOperation = 'lighter';
    for (const [sx, tx, a] of [[0.36, -0.08, 0.26], [0.45, 0.24, 0.2], [0.55, 0.76, 0.2], [0.64, 1.08, 0.26]]) {
      const g = ctx.createLinearGradient(w * sx, -40, w * tx, h);
      g.addColorStop(0, `rgba(255,214,140,${a})`); g.addColorStop(0.65, 'rgba(255,180,90,.07)'); g.addColorStop(1, 'rgba(255,180,90,0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(w * sx - 14, -40); ctx.lineTo(w * sx + 14, -40); ctx.lineTo(w * tx + 130, h); ctx.lineTo(w * tx - 130, h); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // 얇은 금색 선 ── ◆ ── 장식
  function ornament(ctx, cx, y, w) {
    ctx.save();
    for (const dir of [-1, 1]) {
      const g = ctx.createLinearGradient(cx, y, cx + dir * w / 2, y);
      g.addColorStop(0, 'rgba(242,199,119,.9)'); g.addColorStop(1, 'rgba(242,199,119,0)');
      ctx.fillStyle = g;
      ctx.fillRect(dir < 0 ? cx - w / 2 : cx + 14, y - 1, w / 2 - 14, 2);
    }
    ctx.fillStyle = '#f2c777';
    ctx.beginPath(); ctx.moveTo(cx, y - 7); ctx.lineTo(cx + 7, y); ctx.lineTo(cx, y + 7); ctx.lineTo(cx - 7, y); ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  function drawTile(ctx, img, x, y, s, r) {
    ctx.save();
    roundPath(ctx, x, y, s, s, r);
    ctx.clip();
    if (img) drawCover(ctx, img, x, y, s, s);
    else {
      ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.fillRect(x, y, s, s);
      const k = s * 0.42 / 24;
      ctx.translate(x + s / 2 - 12 * k, y + s / 2 - 12 * k);
      ctx.scale(k, k);
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.fill(new Path2D(NOTE));
    }
    ctx.restore();
  }
  // m이 null이면 한 해(연말 정산): 달력 대신 열두 달 칸을 그리고, 날짜 키는 'MM-DD'다.
  async function drawRecap(canvas, st, year, m) {
    const F = EXCERPT_FONTS.pretendard; // 정산 이미지는 늘 프리텐다드
    const isYear = m == null;
    // 기록 화면과 같은 목록(많이 들은 트랙 10, 많이 들은 날 5)이 다 들어가도록 세로 길이를 내용에 맞춘다.
    const top = st.songs.slice(0, 10), days = topDays(st).slice(0, 5);
    const PAD = 96, CW = canvas.width, W = CW - PAD * 2, gap = 12, cell = (W - gap * 6) / 7;
    const first = isYear ? 0 : new Date(year, m, 1).getDay(), last = isYear ? 0 : new Date(year, m + 1, 0).getDate();
    const mGap = 20, mCell = (W - mGap * 3) / 4, mRow = mCell + 64; // 열두 달 칸(4 × 3)
    const S = 96, STEP = S + 24; // 목록 한 줄
    const listH = n => (n ? 60 + n * STEP + 40 : 0);
    const midH = isYear ? 3 * mRow + 20 : 54 + Math.ceil((first + last) / 7) * (cell + gap) + 40;
    canvas.height = Math.max(1920, Math.ceil(PAD + (isYear ? 540 : 198) + 150 + midH + listH(top.length) + listH(days.length) + 60 + PAD));
    const ctx = canvas.getContext('2d'), CH = canvas.height;
    const covers = isYear ? Object.values(st.months).map(x => x.cover && x.cover.uri) : Object.values(st.days).map(d => d.cover.uri);
    const uris = [...new Set([...covers.filter(Boolean), ...top.map(a => a.uri), ...days.map(([, d]) => d.tracks[0].uri)])];
    const arts = {};
    await Promise.all(uris.map(async u => {
      const url = await B.getThumb(u, 360).catch(() => null);
      arts[u] = url ? await loadImage(url) : null;
    }));
    // 배경: 가장 많이 들은 트랙의 앨범아트를 흐리게 깐다. 연말은 검정에서 진홍으로 번지는 무대 조명.
    ctx.fillStyle = isYear ? '#0b0206' : '#0b0b10';
    ctx.fillRect(0, 0, CW, CH);
    const bg = top[0] && arts[top[0].uri];
    if (isYear) {
      // 검정 무대 위로 아래에서 금빛 조명이 올라온다.
      const spot = (x, y, r, stops) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); stops.forEach(([o, c]) => g.addColorStop(o, c)); ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH); };
      spot(CW / 2, 760, 760, [[0, 'rgba(255,170,60,.62)'], [0.35, 'rgba(210,110,20,.28)'], [1, 'rgba(120,60,10,0)']]);
      spot(CW / 2, CH + 120, CW * 0.9, [[0, 'rgba(255,150,40,.5)'], [0.5, 'rgba(180,80,10,.15)'], [1, 'rgba(120,60,10,0)']]);
    } else if (bg) {
      ctx.save();
      ctx.filter = 'blur(70px)';
      drawCover(ctx, bg, -200, -200, CW + 400, CH + 400);
      ctx.restore();
      ctx.fillStyle = isYear ? 'rgba(18,12,4,.46)' : 'rgba(0,0,0,.58)';
      ctx.fillRect(0, 0, CW, CH);
    }
    ctx.textBaseline = 'top';
    let y = PAD;
    if (isYear) {
      // 시상식 포스터: 위에서 비추는 조명 빛줄기, 흐린 빛망울, 가운데 무지갯빛 세리프 제목
      stageLights(ctx, CW, 760);
      bokeh(ctx, CW, 700, year);
      const SERIF = '"Noto Serif", "Noto Serif CJK KR", Georgia, serif';
      ctx.textAlign = 'center';
      [['YEAR-END', 112], ['AWARDS', 112], [String(year), 128]].forEach(([t, size], i) => {
        const ty = y + 20 + i * 132;
        ctx.font = `700 ${size}px ${SERIF}`;
        // 샴페인 골드 금속: 위는 밝고, 가운데에 진한 금 띠, 아래는 다시 밝게
        const g = ctx.createLinearGradient(0, ty + size * 0.08, 0, ty + size * 0.95);
        [['#fff8e4', 0], ['#f6dc9c', 0.32], ['#c99640', 0.52], ['#eccb80', 0.68], ['#fff3d2', 1]].forEach(([c, o]) => g.addColorStop(o, c));
        ctx.save();
        ctx.shadowColor = 'rgba(255,180,80,.45)'; ctx.shadowBlur = 26;
        ctx.fillStyle = g; ctx.fillText(t, CW / 2, ty);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(120,80,25,.55)'; ctx.lineWidth = 1.2; ctx.strokeText(t, CW / 2, ty);
        ctx.restore();
      });
      ornament(ctx, CW / 2, y + 418, 300);
      ctx.fillStyle = '#f2c777'; ctx.font = `600 34px ${F}`;
      ctx.fillText(`${year}년, 귀를 사로잡은 트랙들`, CW / 2, y + 446);
      ctx.textAlign = 'left';
      y += 540;
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.font = `700 40px ${F}`;
      ctx.fillText(`${year}년 ${m + 1}월`, PAD, y);
      y += 62;
      ctx.fillStyle = '#fff';
      ctx.font = `800 76px ${F}`;
      ctx.fillText(fitLine(ctx, `${m + 1}월에 들은 트랙`, W), PAD, y);
      y += 136;
    }
    // 숫자 요약
    const stats = [[P.duration(st.seconds), '들은 시간'], [`${st.dayCount}일`, '들은 날'], [`${st.songs.length}개`, '들은 트랙']];
    // 세 칸을 같은 너비로 나누고 칸 가운데에 맞춘다.
    ctx.textAlign = 'center';
    stats.forEach(([v, k], i) => {
      const x = PAD + (i + 0.5) * (W / 3);
      ctx.fillStyle = '#fff'; ctx.font = `800 54px ${F}`;
      ctx.fillText(fitLine(ctx, v, W / 3 - 16), x, y);
      ctx.fillStyle = isYear ? 'rgba(242,199,119,.85)' : 'rgba(255,255,255,.62)'; ctx.font = `500 30px ${F}`;
      ctx.fillText(k, x, y + 70);
    });
    ctx.textAlign = 'left';
    y += 150;
    if (isYear) {
      // 열두 달: 그 달 대표 앨범아트, 왼쪽 위에 'N월', 아래에 들은 시간
      for (let i = 0; i < 12; i++) {
        const x = PAD + (i % 4) * (mCell + mGap), cy = y + Math.floor(i / 4) * mRow;
        const mo = st.months[String(i + 1).padStart(2, '0')];
        if (mo) {
          drawTile(ctx, mo.cover && arts[mo.cover.uri], x, cy, mCell, 22);
          ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 8;
        } else {
          ctx.save(); roundPath(ctx, x, cy, mCell, mCell, 22); ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fill(); ctx.restore();
        }
        ctx.textAlign = 'left'; ctx.font = `800 30px ${F}`;
        ctx.fillStyle = mo ? '#fff' : 'rgba(255,255,255,.4)';
        ctx.fillText(`${i + 1}월`, x + 16, cy + 14);
        ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
        ctx.textAlign = 'center'; ctx.font = `600 26px ${F}`;
        ctx.fillStyle = mo ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.3)';
        ctx.fillText(mo ? P.duration(mo.seconds) : '-', x + mCell / 2, cy + mCell + 16);
      }
      ctx.textAlign = 'left';
      y += 3 * mRow + 20;
    } else {
    // 달력
    ctx.font = `600 28px ${F}`; ctx.textAlign = 'center';
    WEEK.forEach((w, i) => {
      ctx.fillStyle = i === 0 ? 'rgba(255,138,128,.9)' : 'rgba(255,255,255,.55)';
      ctx.fillText(w, PAD + i * (cell + gap) + cell / 2, y);
    });
    y += 54;
    for (let d = 1; d <= last; d++) {
      const k = first + d - 1, x = PAD + (k % 7) * (cell + gap), cy = y + Math.floor(k / 7) * (cell + gap);
      const day = st.days[P.dayKey(new Date(year, m, d))];
      if (day) {
        drawTile(ctx, arts[day.cover.uri], x, cy, cell, 18);
        ctx.textAlign = 'left'; ctx.font = `800 24px ${F}`;
        ctx.shadowColor = 'rgba(0,0,0,.8)'; ctx.shadowBlur = 6;
        ctx.fillStyle = '#fff';
        ctx.fillText(String(d), x + 10, cy + 8);
        ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
      } else {
        ctx.save(); roundPath(ctx, x, cy, cell, cell, 18); ctx.fillStyle = 'rgba(255,255,255,.05)'; ctx.fill(); ctx.restore();
        ctx.textAlign = 'center'; ctx.font = `500 30px ${F}`; ctx.fillStyle = 'rgba(255,255,255,.4)';
        ctx.fillText(String(d), x + cell / 2, cy + cell / 2 - 16);
      }
    }
    ctx.textAlign = 'left';
    y += Math.ceil((first + last) / 7) * (cell + gap) + 40;
    }
    // 순위, 앨범아트, 두 줄 글씨로 된 목록
    const list = (title, items) => {
      if (!items.length) return;
      ctx.fillStyle = 'rgba(255,255,255,.62)'; ctx.font = `700 32px ${F}`;
      ctx.fillText(title, PAD, y);
      y += 60;
      const X = PAD + S + 28, TW = W - S - 28, R = 20;
      items.forEach(([uri, name, sub], i) => {
        drawTile(ctx, arts[uri], PAD, y, S, 18);
        ctx.save(); // 순위 배지
        ctx.beginPath(); ctx.arc(PAD + R - 4, y + R - 4, R, 0, Math.PI * 2);
        // 연말에는 1·2·3위를 금·은·동 메달 색으로
        const medal = isYear && ['#f6cd6a', '#dfe3ea', '#dc9a62'][i];
        ctx.fillStyle = medal || 'rgba(0,0,0,.72)'; ctx.fill();
        ctx.fillStyle = medal ? '#2a1d05' : '#fff'; ctx.font = `800 ${i + 1 >= 10 ? 18 : 22}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(i + 1), PAD + R - 4, y + R - 3);
        ctx.restore();
        ctx.fillStyle = '#fff'; ctx.font = `700 36px ${F}`;
        ctx.fillText(fitLine(ctx, name, TW), X, y + 10);
        ctx.fillStyle = 'rgba(255,255,255,.62)'; ctx.font = `500 28px ${F}`;
        ctx.fillText(fitLine(ctx, sub, TW), X, y + 58);
        y += STEP;
      });
      y += 40;
    };
    list('많이 들은 트랙', top.map(a => [a.uri, a.t || '제목 없음', `${a.n}회 · ${P.duration(a.s)} · ${L.label(a.al)}`]));
    const dayName = key => {
      const [mo, dd] = isYear ? key.split('-').map(Number) : [m + 1, Number(key)];
      return `${mo}월 ${dd}일 (${WEEK[new Date(year, mo - 1, dd).getDay()]})`;
    };
    list('많이 들은 날', days.map(([dd, d]) => [d.tracks[0].uri, dayName(dd), `${P.duration(d.seconds)} · 트랙 ${d.tracks.length}개`]));
    ctx.fillStyle = isYear ? 'rgba(242,199,119,.7)' : 'rgba(255,255,255,.4)'; ctx.font = `600 28px ${F}`;
    ctx.fillText('DIV AUDIO APP', PAD, CH - PAD - 10);
  }
  let recapName = () => '';
  async function openRecap(st, year, m) {
    await loadPretendard();
    await drawRecap($('recapCanvas'), st, year, m);
    const isYear = m == null;
    $('recapTitle').textContent = isYear ? `${year} 연말 정산` : '월말 정산 이미지';
    const name = isYear ? `DAA_연말정산_${year}.jpg` : `DAA_월말정산_${year}-${String(m + 1).padStart(2, '0')}.jpg`;
    recapName = () => name;
    $('recapMenu').hidden = false;
  }
  const recapData = () => $('recapCanvas').toDataURL('image/jpeg', 0.92).split(',')[1];
  $('recapSave').onclick = async () => {
    try {
      await B.saveImage(recapName(), recapData());
      $('recapMenu').hidden = true;
      toast(isIOS ? '사진 앱에 저장했습니다.' : '갤러리의 DAA 앨범에 저장했습니다.');
    } catch (e) { toast(e.message || '이미지를 저장하지 못했습니다.'); }
  };
  $('recapShare').onclick = () => { B.shareFile(recapName(), 'image/jpeg', { data: recapData() }).catch(() => toast('공유하지 못했습니다.')); };

  // ---- 검색 ----
  function renderSearch() {
    const q = libQuery.trim();
    if (!q) { setTab(libTab); return; }
    libraryVisible(true);
    $('libEmpty').hidden = true;
    $('libWrap').hidden = false; $('libBar').hidden = false; shelfMode(false);
    $('rail').hidden = true;
    $('libSort').hidden = true;
    const ul = $('libList');
    ul.className = 'list noRail'; ul.textContent = ''; ul.scrollTop = 0;
    const found = L.search(library || [], q);
    const coll = { ...songCollection(found.songs), path: 'lib:search', name: '검색 결과', crumbs: [{ name: '검색 결과' }] };
    const section = (title, count) => { ul.append(el('li', 'secTitle', `${title} ${count}`)); };
    if (found.albums.length) {
      section('앨범', found.albums.length);
      for (const a of found.albums.slice(0, 20)) {
        ul.append(row({ tile: 'track', thumb: coverUri(a), name: a.name, sub: `${a.artist} · 트랙 ${a.tracks.length}개`, onTap: () => openCollection(makeCollection('album', a)) }));
      }
    }
    if (found.artists.length) {
      section('아티스트', found.artists.length);
      for (const g of found.artists.slice(0, 20)) ul.append(groupRow('artist', g));
    }
    const hit = L.matcher(q), noted = marks().filter(m => m.memo && hit(m.memo)); // 북마크 메모
    if (noted.length) {
      section('북마크', noted.length);
      for (const m of noted.slice(0, 50)) ul.append(row({ tile: { text: fmt(m.position), cls: 'time' }, name: m.title, sub: lastSeg(groupLabel(m.folder)), memo: m.memo, onTap: () => jumpAny(m) }));
    }
    if (found.songs.length) {
      section('트랙', found.songs.length);
      found.songs.slice(0, 200).forEach((t, i) => ul.append(songRow(t, i, coll)));
    }
    const total = found.albums.length + found.artists.length + found.songs.length + noted.length;
    $('libCount').textContent = total ? `'${q}' 검색 결과` : `'${q}' 결과가 없습니다.`;
  }
  $('btnSearch').onclick = async () => {
    stopPlPick();
    $('searchBar').hidden = false;
    $('tabs').hidden = true;
    $('searchInput').value = ''; libQuery = '';
    $('searchInput').focus();
    await loadLibrary();
    if (!library) { closeSearch(); setTab('songs'); }
  };
  function closeSearch() {
    $('searchBar').hidden = true;
    $('tabs').hidden = false;
    libQuery = '';
    setTab(libTab);
  }
  $('searchClose').onclick = closeSearch;
  $('searchInput').oninput = () => { libQuery = $('searchInput').value; renderSearch(); };

  // 지금 재생 중인 트랙에 밑줄(배경)을 옮긴다. 목록을 다시 그리지 않아서 스크롤이 그대로다.
  function markPlaying(ul) {
    const uri = track() && track().uri;
    for (const li of ul.querySelectorAll('li[data-uri]')) li.classList.toggle('on', li.dataset.uri === uri);
  }
  // 재생 화면에서 나가면 트랙을 고르기 직전에 보던 목록으로 돌아간다.
  // 그런 목록이 없으면(앱을 켜자마자 재생 화면이 열린 경우) 재생 중인 폴더나 라이브러리 탭을 연다.
  async function toList() {
    const r = returnTo;
    if (r && r.screen === 'sheet') {
      const coll = r.coll.playlist ? (p => p && playlistCollection(p))(playlists().find(x => x.id === r.coll.playlist)) : r.coll;
      if (coll) {
        sheetColl = coll; sheetMode = r.mode;
        renderSheet();
        show('sheet');
        $('sheetList').scrollTop = r.scroll || 0;
        sheetBar();
        return;
      }
    }
    if (r && r.screen === 'folders') {
      show('folders');
      const sc = r.scroll || {};
      if (!libQuery && libTab === 'folder' && browsing) renderBrowser();
      else if (playlistsShown()) renderPlaylists();
      else markPlaying($('libList'));
      $('browseList').scrollTop = sc.browseList || 0;
      $('libList').scrollTop = sc.libList || 0;
      return;
    }
    if (!folder.virtual) return browse(folder.path);
    if (libTab === 'folder') setTab(folder.tab); else { show('folders'); renderLibrary(); }
  }

  // 차 화면에서 다른 폴더나 앨범을 골랐으면 폰 화면도 그 목록으로 맞춘다. 재생은 건드리지 않는다.
  // open: 다른 앱이나 음성 비서가 찾아서 틀라고 했을 때. 찾은 목록의 재생 화면까지 보여 준다.
  let carSeen = 0, searchOpen = false;
  async function followCar(path, open) {
    const f = await (/^(lib|pl):/.test(path) ? collectionByPath(path) : listDir(path)).catch(() => null);
    if (f && f.tracks.length) await openFolder(f, undefined, undefined, false, !open);
    else if (open) toast('샘플 트랙을 재생합니다. 알림창에서 멈출 수 있습니다.');
  }
  // quiet: 보던 화면을 그대로 두고 재생 목록만 바꾼다.
  async function openFolder(f, startIndex, startPos, autoplay, quiet) {
    if (folder && folder.path === f.path && startIndex === undefined) { show('player'); return; }
    const uris = f.tracks.map(t => t.uri);
    const saved = await B.getResume(f.path, uris).catch(() => ({ positions: {} }));
    const old = load('resume', {})[f.path]; // 이전 버전이 저장한 위치
    const uri = saved.uri || (old && old.uri);
    const found = uri ? uris.indexOf(uri) : -1;
    folder = f;
    index = startIndex ?? Math.max(found, 0);
    position = startPos ?? (found < 0 ? 0 : saved.positions[uri] || (saved.uri ? 0 : old.position) || 0);
    duration = f.tracks[index].duration;
    save('lastFolder', f.path);
    renderTrack(); renderProgress();
    if (!quiet) show('player');
    await B.setQueue(f.tracks, index, position, !!autoplay, f.path, f.name);
    sendRepeat();
    adoptMarks();
    cloudLook();
  }

  // ---- 파일 / 북마크 리스트 ----
  // 다른 기기나 스토어 버전에서 가져온 북마크는 주소가 달라서 경로와 곡 이름으로도 찾는다.
  const sameTrack = (t, m) => t.uri === m.uri || (t.title === m.title && !!t.dir && shortPath(t.dir) === shortPath(m.folder)) || sameSound(t, m);
  function folderKeys(f) {
    const keys = [f.path, shortPath(f.path)];
    if (f.zip && f.parent != null) keys.push(shortPath(f.parent + '/' + f.name));
    return keys;
  }
  function belongsTo(m, f) {
    if (f.virtual) return f.tracks.some(t => sameTrack(t, m));
    const keys = folderKeys(f);
    return keys.includes(m.folder) || keys.includes(shortPath(m.folder)) || (!!m.label && keys.includes(m.label)) || (!!m.fp && !!markSync && f.tracks.some(t => sameSound(t, m)));
  }
  function trackIndexOf(m, g = folder) {
    const i = g.tracks.findIndex(t => sameTrack(t, m));
    return i >= 0 ? i : g.tracks.findIndex(t => t.title === m.title);
  }
  // g: 폴더나 재생목록. 북마크를 트랙 순서, 같은 트랙이면 시간 순서로 늘어놓는다.
  function folderMarks(g = folder) {
    return marks().filter(m => belongsTo(m, g)).sort((a, b) => (trackIndexOf(a, g) - trackIndexOf(b, g)) || a.position - b.position);
  }
  // 북마크 리스트가 보여 주는 목록: 재생목록에서 연 것이면 그 재생목록, 아니면 재생 중인 폴더
  const marksScope = () => (sheetMode === 'collMarks' && sheetColl ? sheetColl : folder);

  // ---- 파일 자세히 보기 ----
  const tagCache = new Map();
  async function tagsOf(uri) {
    if (!tagCache.has(uri)) {
      const info = await B.getTags(uri).catch(() => null);
      if (!info) return null;
      tagCache.set(uri, info);
    }
    return tagCache.get(uri);
  }
  function fillPairs(dl, pairs) {
    dl.textContent = '';
    for (const p of pairs) {
      const line = el('div');
      line.append(el('dt', '', p.label), el('dd', '', p.value));
      dl.append(line);
    }
  }
  // 자세히 보기에서 태그를 고칠 때 쓸 폴더. 라이브러리 묶음·ZIP은 한 폴더가 아니라서 곡 하나만 고친다.
  const tagEditable = t => canManage && /^(\/|file:|content:\/\/com\.android\.externalstorage\.documents\/)/.test(t.uri);
  function tagGroup(t) {
    for (const g of [folder, browsing]) {
      if (g && !g.zip && !g.virtual && g.tracks && !String(g.path || '').startsWith('lib:') && g.tracks.some(x => x.uri === t.uri)) return g;
    }
    return null;
  }
  let infoTrack = null;
  function editFromInfo() {
    const t = infoTrack;
    if (!t || !tagEditable(t)) return;
    const g = tagGroup(t);
    closeInfo();
    if (!g || g.tracks.length < 2) { openTagEditor([t]); return; }
    const tile = $('itemMenuTile');
    tile.className = 'tile track';
    tile.innerHTML = ICONS.track;
    watchThumb(tile, t.uri);
    $('itemMenuTitle').textContent = '태그 편집';
    $('itemMenuSub').textContent = t.title;
    const list = $('itemMenuList');
    list.textContent = '';
    const add = (label, fn) => { const b = el('button', '', label); b.onclick = () => { $('itemMenu').hidden = true; fn(); }; list.append(b); };
    add('이 트랙만 수정', () => openTagEditor([t]));
    add(`폴더 전체 수정 (트랙 ${g.tracks.length}개)`, () => openTagEditor(g.tracks.slice(), g.name));
    $('itemMenu').hidden = false;
  }
  $('infoEdit').onclick = editFromInfo;
  $('infoAddPl').onclick = () => { const t = infoTrack; if (!t) return; closeInfo(); addToPlaylist([snapTrack(t, sourceOf(t))]); };
  $('infoTagsBox').onclick = () => { if (!$('infoEdit').hidden) editFromInfo(); };

  async function openInfo(t) {
    infoToken = t.uri;
    infoTrack = t;
    $('infoEdit').hidden = !tagEditable(t);
    $('infoTagsBox').classList.toggle('editable', tagEditable(t));
    const tile = $('infoTile');
    tile.innerHTML = ICONS.track;
    $('infoTitle').textContent = t.title;
    $('infoAlbum').textContent = '';
    fillPairs($('infoTags'), []);
    fillPairs($('infoTech'), [{ label: '길이', value: fmt(t.duration) }]);
    $('infoEmpty').hidden = true;
    $('info').hidden = false;
    B.getThumb(t.uri).catch(() => null).then(url => { if (infoToken === t.uri) showThumb(tile, url); });
    const info = await tagsOf(t.uri);
    if (infoToken !== t.uri) return;
    const tags = info ? info.tags : [];
    const tech = [{ label: '길이', value: fmt(t.duration) }, ...(info ? info.tech : [])];
    if (info && info.size) tech.push({ label: '크기', value: fmtSize(info.size) });
    if (info && info.path) tech.push({ label: '경로', value: info.path });
    const album = tags.find(x => x.label === '앨범');
    $('infoAlbum').textContent = album ? album.value : '';
    fillPairs($('infoTags'), tags);
    fillPairs($('infoTech'), tech);
    $('infoEmpty').hidden = tags.length > 0;
  }
  function closeInfo() { infoToken = null; $('info').hidden = true; }

  // ---- 북마크 내보내기 ----
  // 한 줄에 하나: 파일명(확장자 제외) / 분:초 / 메모. 폴더가 여러 개면 [폴더] 제목으로 묶는다.
  const pad2 = n => String(n).padStart(2, '0');
  function stamp() {
    const d = new Date();
    return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  }
  const naturally = (x, y) => x.localeCompare(y, 'ko', { numeric: true });
  // 스토어 버전의 경로는 문서 주소라서 읽을 수 있는 경로로 바꿔 비교한다.
  // iOS는 'bm:연결id/폴더/하위' 형태라 연결 id를 떼어 낸다.
  const plainPath = p => (p.startsWith('content:') ? decodeURIComponent(p.split('/document/').pop()) : p.startsWith('bm:') ? p.replace(/^bm:[^/]+\//, '') : p);
  const shortPath = p => plainPath(p).replace(/^\/storage\/emulated\/0\/?/, '').replace(/^primary:/, '');
  // 내보낼 범위. 앨범·재생목록은 하위 폴더가 없고, 트랙 하나에서 열었으면 그 트랙과 전체만 고른다.
  const scopesOf = ({ base, track: t, trackLabel }) => [
    ...(t ? [['track', trackLabel]] : []),
    ...(base.only ? [] : [['here', base.virtual ? '이 목록' : '이 폴더']]),
    ...(base.virtual ? [] : [['tree', '하위 폴더 포함']]),
    ['all', '모든 폴더'],
  ];
  const zipInfo = new Map();
  let exporting = null;

  // ZIP 북마크는 'zip:id'로 저장되어 있어서 실제 위치를 물어봐야 한다.
  async function locateZips(list) {
    const todo = [...new Set(list.map(m => m.folder))];
    for (const path of todo) {
      if (!path.startsWith('zip:') || zipInfo.has(path)) continue;
      const r = await listDir(path).catch(() => null);
      if (!r) continue;
      zipInfo.set(path, { parent: r.parent == null ? null : plainPath(r.parent), name: r.name });
      if (r.parent) todo.push(r.parent); // ZIP 안의 ZIP이면 바깥 ZIP의 위치도 알아야 한다.
    }
    hideBusy();
  }
  function realPath(folderPath) {
    // 일반 폴더는 그대로, ZIP은 들어 있는 폴더 아래의 경로로 본다.
    const z = zipInfo.get(folderPath);
    if (!folderPath.startsWith('zip:')) return folderPath;
    const parent = z && z.parent != null ? realPath(z.parent) : null;
    return parent != null ? parent + '/' + z.name : null;
  }
  function inScope(m, base, scope) {
    if (scope === 'all') return true;
    if (scope === 'track') return sameTrack(exporting.track, m);
    // 앨범에서 만든 북마크는 폴더 주소의 모양이 달라서 글자 그대로 비교하지 않는다.
    if (belongsTo(m, base)) return true;
    if (base.virtual) return false;
    if (scope === 'here' || base.path.startsWith('zip:')) return false;
    const path = realPath(m.folder);
    return !!path && (!base.path || shortPath(path) === shortPath(base.path) || shortPath(path).startsWith(shortPath(base.path) + '/'));
  }
  function groupLabel(folderPath) {
    const path = realPath(folderPath);
    if (path) return shortPath(path) || folderPath;
    return (zipInfo.get(folderPath) || {}).name || '위치를 알 수 없는 ZIP';
  }
  // 메모의 줄바꿈은 살린다. 둘째 줄부터는 들여 써서, 다시 들여올 때 앞 메모에 이어지는 줄인 것을 안다.
  const MEMO_INDENT = '    ';
  function exportLine(m) {
    const memo = (m.memo || '').trim().split(/\r?\n/).map((l, i) => (i && l.trim() ? MEMO_INDENT : '') + l.trimEnd()).join('\n');
    return [m.title, fmt(m.position), ...(memo ? [memo] : [])].join(' / ');
  }
  // 폴더별로 묶어 폴더 이름순, 그 안은 파일명·시간순.
  // 같은 폴더라도 앨범에서 만든 북마크와 폴더에서 만든 북마크는 주소 모양이 달라서 읽을 수 있는 경로로 맞춰 묶는다.
  // coll: 앨범·재생목록에서 내보낼 때. 그 목록의 트랙 순서대로 늘어놓는다.
  function exportGroups(list, coll) {
    const groups = new Map();
    const nth = new Map(coll ? list.map(m => [m, trackIndexOf(m, coll)]) : []), at = m => nth.get(m) || 0;
    for (const m of list) {
      const real = realPath(m.folder), key = real === null ? m.folder : shortPath(real);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    return [...groups.entries()]
      .map(([path, items]) => ({ path, label: groupLabel(items[0].folder), items: items.sort((x, y) => at(x) - at(y) || naturally(x.title, y.title) || x.position - y.position) }))
      .sort((x, y) => at(x.items[0]) - at(y.items[0]) || naturally(x.label, y.label));
  }
  const exportColl = () => (exporting.base && exporting.base.virtual && exporting.scope === 'here' ? exporting.base : null);
  function buildExport(list) {
    const sorted = exportGroups(list, exportColl());
    if (sorted.length <= 1) return sorted.length ? sorted[0].items.map(exportLine).join('\n') + '\n' : '';
    return sorted.map(g => `[${g.label}]\n${g.items.map(exportLine).join('\n')}`).join('\n\n') + '\n';
  }
  function exportFileName() { return `북마크_${exportTitle()}_${stamp()}.txt`; }
  const exportTitle = () => (exporting.single ? exporting.single.title : exporting.scope === 'track' ? exporting.track.title : exporting.scope === 'all' || exporting.scope === 'picked' ? '전체' : exporting.base.name);
  function renderExport() {
    const { base, scope } = exporting, all = marks();
    const list = all.filter(m => inScope(m, base, scope));
    const box = $('exportScopes'); box.textContent = '';
    for (const [key, label] of scopesOf(exporting)) {
      const count = all.filter(m => inScope(m, base, key)).length;
      const b = el('button', 'chip' + (key === scope ? ' on' : ''), `${label} ${count}`);
      b.onclick = () => { exporting.scope = key; renderExport(); };
      box.append(b);
    }
    exporting.text = buildExport(list);
    $('exportCount').textContent = `${exportTitle()} · ${list.length}개`;
    $('exportPreview').textContent = exporting.text || '내보낼 북마크가 없습니다.';
    $('exportSave').disabled = $('exportShare').disabled = $('exportImage').disabled = !list.length;
    $('exportImage').hidden = false;
    $('exportSave').classList.add('ghost');
    exporting.list = list;
  }
  // t: '트랙' 범위로 고를 수 있는 트랙. 없으면 그 단추가 나오지 않는다.
  async function openExport(g, scope, t, trackLabel = '지금 트랙') {
    await locateZips(marks());
    const base = { path: g.path, name: g.name, virtual: g.virtual, tracks: g.tracks, zip: g.zip, parent: g.parent, only: g.only };
    exporting = { base, scope, track: t || null, trackLabel };
    renderExport();
    $('exportMenu').hidden = false;
  }
  const markTrack = m => ({ uri: m.uri, title: m.title, dir: m.folder, duration: m.duration });
  const hasMarks = t => marks().some(m => sameTrack(t, m));
  // 트랙 하나의 북마크만 내보내기(트랙 메뉴, 북마크 메뉴)
  const exportTrack = t => openExport({ path: '', name: t.title, virtual: true, only: true, tracks: [t] }, 'track', t, '이 트랙');
  // 지금 재생 중인 트랙이 g 안에 있으면 그 트랙
  const nowIn = g => { const t = track(); return t && folder && g.tracks && g.tracks.some(x => x.uri === t.uri) ? snapTrack(t, folder) : null; };
  $('btnExport').onclick = () => {
    const g = marksScope(), t = nowIn(g);
    openExport(g, t && prefs.markFilter === 'track' ? 'track' : 'here', t); // '지금 트랙'만 보고 있었으면 그대로 내보낸다.
  };
  $('btnExportFolder').onclick = () => openExport(browsing, 'here', nowIn(browsing));
  $('exportSave').onclick = async () => {
    try {
      const r = await B.saveText(exportFileName(), exporting.text);
      $('exportMenu').hidden = true;
      toast(SAVED_TEXT);
      lastExport = r.path;
    } catch (e) { toast('파일을 저장하지 못했습니다.'); }
  };
  $('exportShare').onclick = () => { B.shareText(`${exportTitle()} 북마크`, exporting.text).catch(() => toast('공유하지 못했습니다.')); };
  // 아래쪽 창은 닫기 버튼, 바깥 터치로 닫는다.
  for (const [id, closeId] of [['info', 'infoClose'], ['exportMenu', 'exportClose'], ['guideMenu', 'guideClose'], ['licenses', 'licensesClose'], ['sleepMenu', 'sleepClose'], ['markMenu', 'markMenuClose'], ['excerptMenu', 'excerptClose'], ['recapMenu', 'recapClose'], ['itemMenu', 'itemMenuClose'], ['tagEditor', 'tagClose'], ['speedMenu', 'speedClose'], ['pickMenu', 'pickClose'], ['coverMenu', 'coverClose'], ['cloudMenu', 'cloudClose']]) {
    $(closeId).onclick = () => closeBottom(id);
    $(id).onclick = e => { if (e.target === $(id)) closeBottom(id); };
  }
  BOTTOM_SHEETS.info = closeInfo;

  // ---- 북마크 하나 내보내기 ----
  let menuMark = null;
  function singleText(m) {
    const memo = (m.memo || '').trim();
    return [`[${fmt(m.position)}]`, ...(memo ? [memo] : []), m.title].join('\n') + '\n';
  }
  function openMarkMenu(m) {
    menuMark = m;
    $('markMenuTitle').textContent = m.title;
    $('markMenuSub').textContent = fmt(m.position) + (m.memo ? ' · ' + m.memo.split('\n')[0] : '');
    $('markMenu').hidden = false;
  }
  $('markText').onclick = () => {
    const m = menuMark;
    $('markMenu').hidden = true;
    exporting = { single: m, text: singleText(m) };
    $('exportScopes').textContent = '';
    $('exportCount').textContent = `${m.title} · ${fmt(m.position)}`;
    $('exportPreview').textContent = exporting.text;
    $('exportSave').disabled = $('exportShare').disabled = false;
    $('exportImage').hidden = true;
    $('exportSave').classList.remove('ghost'); // 이미지 버튼이 없으면 텍스트 저장이 주된 버튼
    $('exportMenu').hidden = false;
  };
  $('markTrack').onclick = () => { $('markMenu').hidden = true; exportTrack(markTrack(menuMark)); };
  $('markImage').onclick = () => { $('markMenu').hidden = true; openExcerpt(menuMark); };
  $('markEdit').onclick = () => { $('markMenu').hidden = true; openDialog(menuMark); };
  $('markDelete').onclick = () => { $('markMenu').hidden = true; removeMark(menuMark); };
  function removeMark(m) {
    save('bookmarks', marks().filter(x => x.id !== m.id));
    if (!$('sheet').hidden) renderSheet();
    toast('북마크를 삭제했습니다.', '되돌리기', () => { save('bookmarks', [...marks(), m]); if (!$('sheet').hidden) renderSheet(); });
  }

  // 글자 수에 맞춰 크기를 줄이고 한국어는 글자 단위로도 줄바꿈한다.
  function wrapText(ctx, text, width) {
    const lines = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/(\s+)/)) {
        if (ctx.measureText(line + word).width <= width) { line += word; continue; }
        if (line.trim()) { lines.push(line.trim()); line = ''; }
        for (const ch of word.trimStart()) {
          if (ctx.measureText(line + ch).width > width) { lines.push(line); line = ''; }
          line += ch;
        }
      }
      lines.push(line.trim());
    }
    return lines;
  }
  // 메모 줄바꿈. CSS text-wrap: balance처럼 문단마다 줄 수는 그대로 두고 모든 줄의 길이를 고르게 맞추되, 쉼표나 마침표 뒤에서 끊는 것을 먼저 고른다(breakCost).
  // 줄을 바꾸는 곳은 사용자가 넣은 줄바꿈과 폭이 모자란 곳뿐이다. 마침표가 있다고 새 줄로 내리지 않는다(사용자 요청).
  // maxLines를 넘으면 단어 단위로 자르고 '…'를 붙인 뒤, 남은 단어도 똑같이 고르게 나눈다.
  function wrapMemo(ctx, text, width, maxLines = Infinity) {
    const out = [];
    const paragraphs = text.split('\n');
    for (let p = 0; p < paragraphs.length; p++) {
      const left = maxLines - out.length;
      const words = paragraphs[p].trim().split(/\s+/).filter(Boolean);
      const base = wrapText(ctx, paragraphs[p], width);
      if (base.length <= left) {
        out.push(...(balanceWords(ctx, words, width, base.length) || base));
        // 다음 문단이 들어갈 자리가 없으면 여기서 끝을 줄인다.
        if (out.length >= maxLines && p < paragraphs.length - 1) out[out.length - 1] = fitLine(ctx, out[out.length - 1] + ' …', width);
        if (out.length >= maxLines) break;
        continue;
      }
      let c = words.length - 1;
      const cut = n => { const w = words.slice(0, n); w[n - 1] = w[n - 1].replace(/[\s,.·…]+$/, '') + '…'; return w; };
      while (c > 1 && wrapText(ctx, cut(c).join(' '), width).length > left) c--;
      const kept = cut(Math.max(1, c));
      const k = wrapText(ctx, kept.join(' '), width).length;
      out.push(...(k <= left && balanceWords(ctx, kept, width, k) || base.slice(0, left - 1).concat(fitLine(ctx, base.slice(left - 1).join(' ') + ' …', width))));
      break;
    }
    return out;
  }
  // 따옴표로 묶은 대사를 한 덩어리로 떼어 앞뒤에서 줄을 바꾼다("대사" 설명 → 두 줄). 사용자 요청.
  // 문장 가운데에 낀 따옴표(그는 "좋아" 하고, '천벌'이라는)는 떼지 않는다.
  function quoteBlocks(text) {
    return text.split('\n').map(p => {
      let out = '', at = 0;
      for (const m of p.matchAll(/"[^"]+"|“[^”]+”|'[^']+'|‘[^’]+’|「[^」]+」|『[^』]+』/g)) {
        const before = p.slice(at, m.index), after = p.slice(m.index + m[0].length), head = (out + before).trimEnd();
        const starts = !head || (/\s$/.test(before) || out.endsWith('\n') && !before) && /[.!?…~"”'’」』]$/.test(head);
        const ends = !after.trim() || /^\s/.test(after) && !LEANS.test(after.trim()) && !/^\s*(이?라[고며는면]|하[고며]|[은는이가을를도와과의](\s|$))/.test(after);
        out += (starts && head ? before.trimEnd() + (out.endsWith('\n') && !before.trim() ? '' : '\n') : before) + m[0];
        at = m.index + m[0].length;
        if (starts && ends && after.trim()) { out += '\n'; at += after.length - after.trimStart().length; }
      }
      return out + p.slice(at);
    }).join('\n');
  }
  // 줄을 끊기에 얼마나 나쁜 자리인지. 쉼표·마침표 뒤가 가장 좋고, 앞말에 기대는 말(그런 말 | 하면, 할 | 수) 앞은 가장 나쁘다.
  const LEANS = /^["'“‘(]?(하[다고는면며지니자게기려던]|한다|했|할|해[서도야요]?([^가-힣]|$)|되|된|될|돼|됐|있|없|않|못하|싶|같|수([가는도]|밖에)?([^가-힣]|$)|것|거([야지다]|예요|에요|[^가-힣]|$)|게([^가-힣]|$)|줄([은도]|[^가-힣]|$)|때문|만큼|뿐|듯|척|적[이도]?([^가-힣]|$)|버리|버려|버렸|주[고는면지]|줘|줬|마([^가-힣]|$)|말[고아]|봤|봐|아니|아닌|아닐)/;
  const LEADS = /^["'“‘(]?(이|그|저|내|네|제|한|두|세|몇|첫|안|못|더|다|잘|왜|참)$/; // 뒷말을 꾸미는 한 글자(그 | 죄책감)
  const breakCost = (before, after) => (/[,.!?…~]["'”’)]*$/.test(before) ? 0 : LEANS.test(after) || LEADS.test(before) ? 32 : 20);
  // 단어들을 K줄로 나눈다. 모든 줄이 (전체 길이 ÷ K)에 가까우면서 끊기 좋은 자리에서 끊기도록 고른다. 고를 수 없으면 null.
  function balanceWords(ctx, words, width, K) {
    const n = words.length;
    if (K <= 1 || n < 2) return [words.join(' ')];
    if (words.some(w => ctx.measureText(w).width > width)) return null;
    const lineW = new Map();
    const measure = (i, j) => {
      const key = i * 1000 + j;
      if (!lineW.has(key)) lineW.set(key, ctx.measureText(words.slice(i, j).join(' ')).width);
      return lineW.get(key);
    };
    const target = measure(0, n) / K;
    const cost = (i, j) => {
      const w = measure(i, j);
      if (w > width) return Infinity;
      const d = (w - target) / target;
      return d * d * 100 + (j < n ? breakCost(words[j - 1], words[j]) : 0);
    };
    // best[k][j]: 앞 j 단어를 k 줄로 나눈 최소 비용
    const best = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(Infinity));
    const from = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(-1));
    best[0][0] = 0;
    for (let k = 1; k <= K; k++) {
      for (let j = 1; j <= n; j++) {
        for (let i = j - 1; i >= 0; i--) {
          if (best[k - 1][i] === Infinity) continue;
          const c = cost(i, j);
          if (c === Infinity) break;
          if (best[k - 1][i] + c < best[k][j]) { best[k][j] = best[k - 1][i] + c; from[k][j] = i; }
        }
      }
    }
    if (best[K][n] === Infinity) return null;
    const lines = [];
    for (let k = K, j = n; k > 0; k--) { const i = from[k][j]; lines.unshift(words.slice(i, j).join(' ')); j = i; }
    return lines;
  }
  function fitLine(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text;
    let out = text;
    while (out && ctx.measureText(out + '…').width > width) out = out.slice(0, -1);
    return out.replace(/[\s,.·…]+$/, '') + '…';
  }
  const loadImage = url => new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  // 북마크 이미지 글꼴: 프리텐다드(가변, 굵기 자유)와 리디바탕(본문용 바탕체, 한 가지 굵기). 둘 다 SIL OFL 1.1로 앱에 넣어 두었다.
  // 아래 파일명·아티스트 줄은 늘 프리텐다드로 쓰고, 북마크 메모만 고른 글꼴로 쓴다.
  const EXCERPT_FONTS = { pretendard: '"DAA Pretendard", system-ui, sans-serif', ridi: '"DAA Ridi", "Noto Serif CJK KR", serif', system: '"DAA System", system-ui, sans-serif' };
  const fontReady = {};
  function loadFont(name, url, opts) {
    if (!fontReady[name]) {
      const face = new FontFace(name, url, opts);
      fontReady[name] = face.load().then(f => { document.fonts.add(f); }).catch(() => { fontReady[name] = null; });
    }
    return fontReady[name];
  }
  const loadPretendard = () => loadFont('DAA Pretendard', 'url("fonts/PretendardVariable.woff2") format("woff2")', { weight: '45 920' });
  const loadRidi = () => loadFont('DAA Ridi', 'url("fonts/RIDIBatang.woff") format("woff")', {});
  // 글자 크기 1~5단계(3이 기본)와 굵기. 북마크 메모에만 쓴다.
  const EXCERPT_SIZES = [0.7, 0.85, 1, 1.15, 1.3];
  const EXCERPT_WEIGHTS = [['얇게', 300], ['보통', 400], ['중간', 500], ['굵게', 600], ['아주 굵게', 800]];
  const EXCERPT_ALIGNS = [['왼쪽', 'left'], ['가운데', 'center'], ['오른쪽', 'right']];
  // 메모의 줄 간격(글자 크기의 배수). 3단계가 예전과 같은 1.5다.
  const EXCERPT_LINES = [['좁게', 1.2], ['조금 좁게', 1.35], ['보통', 1.5], ['조금 넓게', 1.7], ['넓게', 1.9]];
  const excerptWeightIndex = () => { const i = EXCERPT_WEIGHTS.findIndex(w => w[1] === prefs.excerptWeight); return i < 0 ? 3 : i; };
  const excerptLineIndex = () => { const i = EXCERPT_LINES.findIndex(l => l[1] === prefs.excerptLine); return i < 0 ? 2 : i; };
  // 예전 선택(기본/시스템 글꼴)은 프리텐다드로 시작한다.
  const excerptFont = () => (prefs.exFont === 'ridi' ? 'ridi' : prefs.exFont === 'system' && systemFontLoaded ? 'system' : 'pretendard');
  const excerptAlign = () => (EXCERPT_ALIGNS.some(a => a[1] === prefs.exAlign) ? prefs.exAlign : 'left');
  const excerptStyle = () => ({
    family: EXCERPT_FONTS[excerptFont()],
    // 리디바탕은 굵기가 하나뿐이라 보통 굵기로 쓴다.
    weight: excerptFont() === 'ridi' ? 400 : EXCERPT_WEIGHTS[excerptWeightIndex()][1],
    scale: EXCERPT_SIZES[(prefs.excerptSize || 3) - 1] || 1,
    align: excerptAlign(),
    line: EXCERPT_LINES[excerptLineIndex()][1],
  });

  // 구성(위에서 아래로): 북마크 메모(크게) → '파일명 | 00:00'(밝게) → 아티스트(흐리게). 묶음 전체를 세로 가운데에 둔다.
  // 배경: 그림을 가운데 맞춰 꽉 채우고 글자가 읽히게 어둡게 덮는다.
  function excerptBack(ctx, S, img, w, h) {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, S, S);
    if (!img) return;
    const scale = Math.max(S / w, S / h);
    ctx.drawImage(img, (S - w * scale) / 2, (S - h * scale) / 2, w * scale, h * scale);
    ctx.fillStyle = 'rgba(0,0,0,.62)';
    ctx.fillRect(0, 0, S, S);
  }
  // textOnly: 움짤 배경일 때 프레임마다 얹을 글자만 투명한 바탕에 그린다.
  async function drawExcerpt(canvas, m, artUrl, st, artist, textOnly) {
    const F = st.family, k = st.scale, wt = st.weight, SANS = EXCERPT_FONTS.pretendard;
    const ctx = canvas.getContext('2d'), S = canvas.width, P = 96, W = S - P * 2;
    if (textOnly) ctx.clearRect(0, 0, S, S);
    else {
      const img = artUrl ? await loadImage(artUrl) : null;
      excerptBack(ctx, S, img, img && img.width, img && img.height);
    }
    const x = st.align === 'center' ? S / 2 : st.align === 'right' ? S - P : P;
    ctx.textAlign = st.align;
    ctx.textBaseline = 'top';
    // 아래 두 줄의 크기. 미리보기(폭 약 370px)에서 15px쯤으로 보이는 크기다. 자간은 살짝 좁힌다.
    const metaSize = 44, subSize = 44, metaGap = 16, gap = 64, TIGHT = '-1px';
    const metaH = metaSize * 1.25 + (artist ? metaGap + subSize * 1.25 : 0);
    const raw = (m.memo || '').trim();
    let memo = quoteBlocks(raw);
    const room = S - P * 2 - metaH - gap;
    // 크기 단계가 글자 크기를 정한다. 메모가 길면 조금(85%까지)만 줄이고, 그래도 넘치면 끝을 말줄임한다.
    const maxSize = Math.round(70 * k), minSize = Math.round(maxSize * 0.85);
    const fit = text => { // 들어가는 가장 큰 글자 크기. 가장 작게 해도 넘치면 0
      for (let s = maxSize; ; s = Math.max(s - 4, minSize)) {
        ctx.font = `${wt} ${s}px ${F}`;
        if (!text || wrapText(ctx, text, W).length * s * st.line <= room) return s;
        if (s <= minSize) return 0;
      }
    };
    let size = fit(memo);
    if (!size) { memo = raw; size = fit(raw) || minSize; } // 대사를 떼어 넘치면 붙여서 다 보여 주는 쪽을 고른다
    ctx.font = `${wt} ${size}px ${F}`;
    const lineHeight = size * st.line, maxLines = Math.max(1, Math.floor(room / lineHeight));
    const lines = memo ? wrapMemo(ctx, memo, W, maxLines) : [];
    const block = (lines.length ? lines.length * lineHeight + gap : 0) + metaH;
    let y = (S - block) / 2;
    // 북마크 메모: 가장 진하게
    ctx.fillStyle = '#fff';
    for (const line of lines) { ctx.fillText(line, x, y); y += lineHeight; }
    if (lines.length) y += gap;
    // 파일명 │ 시간: 밝게, 보통보다 한 단계 굵게. 가운데 막대는 얇고 흐리게, 양옆에 여백을 둔다.
    ctx.letterSpacing = TIGHT;
    ctx.font = `500 ${metaSize}px ${SANS}`;
    ctx.textAlign = 'left';
    const time = fmt(m.position), barGap = 22, barW = 2;
    const timeW = ctx.measureText(time).width;
    const name = fitLine(ctx, m.title, W - timeW - barGap * 2 - barW);
    const nameW = ctx.measureText(name).width, total = nameW + barGap * 2 + barW + timeW;
    const lx = st.align === 'center' ? (S - total) / 2 : st.align === 'right' ? S - P - total : P;
    const tx = lx + nameW + barGap * 2 + barW;
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    ctx.fillText(name, lx, y);
    ctx.fillText(time, tx, y);
    // 막대는 글자가 실제로 그려진 범위의 가운데에 둔다. 글자 칸(em)으로 어림하면 숫자보다 아래로 처지고,
    // 자간 때문에 왼쪽 여백과 오른쪽 여백도 달라진다.
    const nm = ctx.measureText(name), tm = ctx.measureText(time);
    const top = -tm.actualBoundingBoxAscent, bottom = tm.actualBoundingBoxDescent; // 시간 숫자 기준. 이름의 _ 같은 글자는 아래로 내려가 기준으로 쓰지 않는다.
    const barH = bottom - top, barX = (lx + nm.actualBoundingBoxRight + tx - tm.actualBoundingBoxLeft) / 2 - barW / 2;
    ctx.fillStyle = 'rgba(255,255,255,.32)';
    ctx.fillRect(barX, y + (top + bottom) / 2 - barH / 2, barW, barH);
    y += metaSize * 1.25 + metaGap;
    // 아티스트: 흐리게, 얇게
    if (artist) {
      ctx.textAlign = st.align;
      ctx.fillStyle = 'rgba(255,255,255,.55)';
      ctx.font = `400 ${subSize}px ${SANS}`;
      ctx.fillText(fitLine(ctx, artist, W), x, y);
    }
    ctx.letterSpacing = '0px';
    ctx.textAlign = 'left';
  }
  // 배경은 앨범아트가 기본이고, 고른 이미지는 이번 내보내기에만 쓴다.
  let excerptMark = null, excerptArt = null, excerptImage = null, excerptArtist = '';
  // 움짤을 고르면 미리보기가 움직이고 GIF로 내보낸다. excerptText는 프레임마다 얹는 글자 그림이다.
  let excerptAnim = null, excerptRun = 0, excerptMaking = false;
  const excerptText = document.createElement('canvas');
  excerptText.width = excerptText.height = 1080;
  async function paintExcerptFrame(ctx, S, anim, i) {
    let img = anim.frame(i);
    if (img.then) img = await img;
    excerptBack(ctx, S, img, anim.width, anim.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(excerptText, 0, 0, S, S);
    if (img.close) img.close();
  }
  async function playExcerpt() {
    const run = ++excerptRun, anim = excerptAnim, canvas = $('excerptCanvas');
    const wait = ms => new Promise(r => setTimeout(r, ms));
    for (let i = 0; run === excerptRun; i = (i + 1) % anim.count) {
      if ($('excerptMenu').hidden) { setExcerptImage(null); return; } // 창을 닫으면 움짤을 놓는다
      const start = performance.now();
      try { await paintExcerptFrame(canvas.getContext('2d'), canvas.width, anim, i); } catch (e) { return; }
      await wait(Math.max(10, anim.delays[i] - (performance.now() - start)));
    }
  }
  // < 값 > 로 넘기는 단계 조절. 끝에 닿으면 그쪽 버튼을 끈다.
  function stepper(box, label, i, n, onStep) {
    const [down, val, up] = box.children;
    val.textContent = label;
    down.disabled = i <= 0; up.disabled = i >= n - 1;
    down.onclick = () => { if (i > 0) onStep(i - 1); };
    up.onclick = () => { if (i < n - 1) onStep(i + 1); };
  }
  function chipRow(box, items, current, onPick) {
    box.textContent = '';
    for (const [label, value] of items) {
      const b = el('button', 'chip' + (value === current ? ' on' : ''), label);
      b.onclick = () => onPick(value);
      box.append(b);
    }
    return box;
  }
  async function redrawExcerpt() {
    await Promise.all([loadPretendard(), loadRidi()]);
    if (excerptAnim) {
      await drawExcerpt(excerptText, excerptMark, null, excerptStyle(), excerptArtist, true);
      if (excerptAnim) playExcerpt();
    } else await drawExcerpt($('excerptCanvas'), excerptMark, excerptImage || excerptArt, excerptStyle(), excerptArtist);
    excerptButtons();
    // 글꼴 고르기. 시스템 글꼴은 폰 글꼴을 불러왔을 때만 고를 수 있다.
    const pick = $('excerptFont');
    pick.textContent = '';
    for (const [label, value] of [['프리텐다드', 'pretendard'], ['리디바탕', 'ridi'], [systemFontLoaded ? '시스템 글꼴' : '시스템 글꼴 (불러오지 못함)', 'system']]) {
      const o = el('option', '', label);
      o.value = value;
      o.disabled = value === 'system' && !systemFontLoaded;
      pick.append(o);
    }
    pick.value = excerptFont();
    pick.style.fontFamily = EXCERPT_FONTS[excerptFont()];
    pick.onchange = () => { prefs.exFont = pick.value; savePrefs(); redrawExcerpt(); };
    chipRow($('excerptAligns'), EXCERPT_ALIGNS, excerptAlign(), v => { prefs.exAlign = v; savePrefs(); redrawExcerpt(); });
    const size = prefs.excerptSize || 3, wi = excerptWeightIndex(), ridi = excerptFont() === 'ridi';
    stepper($('excerptSize'), String(size), size - 1, EXCERPT_SIZES.length, i => { prefs.excerptSize = i + 1; savePrefs(); redrawExcerpt(); });
    if (ridi) stepper($('excerptWeight'), '한 가지', 0, 1, () => {});
    else stepper($('excerptWeight'), EXCERPT_WEIGHTS[wi][0], wi, EXCERPT_WEIGHTS.length, i => { prefs.excerptWeight = EXCERPT_WEIGHTS[i][1]; savePrefs(); redrawExcerpt(); });
    const li = excerptLineIndex();
    stepper($('excerptLine'), EXCERPT_LINES[li][0], li, EXCERPT_LINES.length, i => { prefs.excerptLine = EXCERPT_LINES[i][1]; savePrefs(); redrawExcerpt(); });
    const bgs = $('excerptBgs'); bgs.textContent = '';
    const art = el('button', 'chip' + (excerptImage ? '' : ' on'), excerptArt ? '앨범아트' : '기본 배경');
    art.onclick = () => { setExcerptImage(null); redrawExcerpt(); };
    const mine = el('button', 'chip' + (excerptImage ? ' on' : ''), excerptImage ? '다른 이미지' : '이미지 선택');
    mine.onclick = () => $('excerptFile').click();
    bgs.append(art, mine);
  }
  function setExcerptImage(url, anim) {
    if (excerptImage) URL.revokeObjectURL(excerptImage);
    if (excerptAnim && excerptAnim.close) excerptAnim.close();
    excerptImage = url;
    excerptAnim = anim || null;
    excerptRun++;
  }
  function excerptButtons(progress) {
    $('excerptSave').textContent = progress !== undefined ? `움짤 만드는 중 ${Math.round(progress * 100)}%` : excerptAnim ? '움짤로 저장하기' : '저장하기';
    $('excerptShare').textContent = excerptAnim ? '움짤로 공유하기' : '공유하기';
  }
  $('excerptFile').onchange = async () => {
    const file = $('excerptFile').files[0];
    $('excerptFile').value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (!await loadImage(url)) { URL.revokeObjectURL(url); toast('이 이미지는 열 수 없습니다.'); return; }
    setExcerptImage(url, await Gif.open(file).catch(() => null));
    redrawExcerpt();
  };
  async function openExcerpt(m) {
    excerptMark = m;
    setExcerptImage(null);
    const g = marksScope(), i = g ? trackIndexOf(m, g) : -1, t = i >= 0 ? g.tracks[i] : null;
    excerptArt = t ? await B.getArt(t.uri).catch(() => null) : null;
    // 아티스트: 트랙 정보에 있으면 그것을, 없으면 태그에서 읽는다.
    excerptArtist = (t && t.artist) || '';
    if (t && !excerptArtist) {
      const info = await tagsOf(t.uri);
      const a = info && info.tags.find(x => x.label === '아티스트');
      excerptArtist = a ? a.value : '';
    }
    await redrawExcerpt();
    $('excerptMenu').hidden = false;
  }
  /** 내보낼 파일 { name, mime, data }. 움짤을 만드는 중에 창을 닫으면 null. */
  async function excerptFileOut() {
    const anim = excerptAnim, base = `북마크_${excerptMark.title}_${fmt(excerptMark.position).replace(/:/g, '-')}`;
    if (!anim) return { name: base + '.jpg', mime: 'image/jpeg', data: $('excerptCanvas').toDataURL('image/jpeg', 0.92).split(',')[1] };
    excerptRun++; // 만드는 동안 미리보기를 멈춘다
    const frames = Gif.plan(anim.delays), size = Gif.sideFor(frames.length);
    const blob = await Gif.encode({
      size, frames,
      paint: (ctx, i) => paintExcerptFrame(ctx, size, anim, i),
      onStep: p => { if ($('excerptMenu').hidden || anim !== excerptAnim) return false; excerptButtons(p); },
    });
    if (!blob) return null;
    const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = reject; r.readAsDataURL(blob); });
    return { name: base + '.gif', mime: 'image/gif', data: url.split(',')[1] };
  }
  // 움짤은 만드는 데 몇 초 걸린다. 그동안 설정을 바꾸거나 두 번 누르지 못하게 막고, 닫기는 된다.
  async function exportExcerpt(send, failText) {
    if (excerptMaking) return;
    excerptMaking = true;
    const controls = [...$('excerptMenu').querySelectorAll('button, select')].filter(b => b.id !== 'excerptClose' && !b.disabled);
    if (excerptAnim) for (const b of controls) b.disabled = true;
    try {
      const out = await excerptFileOut();
      if (out) await send(out);
    } catch (e) { toast(e.message || failText); }
    excerptMaking = false;
    for (const b of controls) b.disabled = false;
    excerptButtons();
    if ($('excerptMenu').hidden) setExcerptImage(null);
    else if (excerptAnim) playExcerpt();
  }
  $('excerptSave').onclick = () => exportExcerpt(async out => {
    await B.saveImage(out.name, out.data);
    $('excerptMenu').hidden = true;
    toast(isIOS ? '사진 앱에 저장했습니다.' : '갤러리의 DAA 앨범에 저장했습니다.');
  }, '이미지를 저장하지 못했습니다.');
  $('excerptShare').onclick = () => exportExcerpt(out => B.shareFile(out.name, out.mime, { data: out.data }), '공유하지 못했습니다.');

  // ---- 북마크 여러 개를 이미지로 (트랙 가이드처럼) ----
  // 순서: 제목(직접 입력) → 부(1부·2부… 폴더 이름) → 트랙 → '00:00  북마크 내용'. 파일 경로는 넣지 않는다.
  // 위쪽 탭: '전체'는 모든 부를 한 이미지에, '1부'·'2부'는 그 부만. 폴더가 하나면 '전체'만 있다.
  // 이미지 길이는 내용만큼 늘어나고, 아무리 길어도 탭마다 한 장이다(나누지 않는다).
  // 배경: 색상(하나면 단색, 둘이면 위에서 아래로 그라데이션) / 앨범아트(첫 북마크의 앨범아트) / 고른 이미지(이번 내보내기에만).
  const GUIDE_W = 1080, GUIDE_P = 88, GUIDE_LIMIT = 65000, GUIDE_IW = GUIDE_W - GUIDE_P * 2;
  const GUIDE_COLORS = ['#141418', '#1f2a44', '#3a2a4f', '#24402f', '#5a2330', '#f4efe6', '#ffd6e7', '#e3effb'];
  let guide = null; // { groups, title, tabs, tab, pages, page, bg, image, arts }
  const guideColor = () => (/^#[0-9a-f]{6}$/i.test(prefs.guideColor || '') ? prefs.guideColor : GUIDE_COLORS[0]);
  // 아래 색. 고르지 않았으면 null이고 단색이다.
  const guideColor2 = () => (/^#[0-9a-f]{6}$/i.test(prefs.guideColor2 || '') ? prefs.guideColor2 : null);
  let colorSlot = 'top'; // 색 동그라미를 누르면 바뀌는 칸
  const rgbOf = hex => { const n = parseInt(hex.slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; };
  const isLight = ([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
  const lastSeg = label => label.split('/').filter(Boolean).pop() || label;
  const gctx = document.createElement('canvas').getContext('2d');
  function gText(font, text, width, max) {
    gctx.font = font;
    let ls = wrapText(gctx, text, width).filter((l, i, a) => l || a.length === 1);
    if (max && ls.length > max) { ls = ls.slice(0, max); ls[max - 1] = fitLine(gctx, ls[max - 1] + '…', width); }
    return ls;
  }
  // 블록 = { h, items: [{ font, a(흐림), x, y, lines, lh } | { rule, x, y, w, a }] }. 줄은 블록 안의 y에서 시작한다.
  const trackCount = items => new Set(items.map(m => m.title)).size;
  // 맨 위: 직접 적은 제목과 '2부 · 트랙 12개 · 북마크 30개'
  function guideHead(tab) {
    const S = EXCERPT_FONTS.pretendard, items = [], all = tab.sections.flatMap(s => s.items);
    let y = 0;
    const t = gText(`800 66px ${S}`, guide.title || ' ', GUIDE_IW, 3);
    items.push({ font: `800 66px ${S}`, a: 1, x: GUIDE_P, y, lines: t, lh: 86, edit: { key: 'title', label: '제목', text: guide.title } }); y += t.length * 86 + 14;
    const count = guide.track ? '' : `트랙 ${trackCount(all)}개 · `;
    const parts = tab.sections.length > 1 ? `${tab.sections.length}부 · ` : '';
    items.push({ font: `400 32px ${S}`, a: 0.55, x: GUIDE_P, y, lines: [`${parts}${count}북마크 ${all.length}개`], lh: 44 }); y += 44 + 40;
    items.push({ rule: true, x: GUIDE_P, y, w: GUIDE_IW, a: 0.18 }); y += 10;
    return { h: y, items };
  }
  // 부 머리: 작은 '1부 · 트랙 5개' 아래에 폴더 이름(경로 없이 이름만)
  function guideSection(sec) {
    const S = EXCERPT_FONTS.pretendard, items = [];
    let y = 64;
    const tag = `${sec.no ? sec.no + '부 · ' : ''}트랙 ${trackCount(sec.items)}개`;
    items.push({ font: `700 30px ${S}`, a: 0.6, x: GUIDE_P, y, lines: [tag], lh: 40 }); y += 46;
    const lines = gText(`800 46px ${S}`, sec.name, GUIDE_IW, 2);
    items.push({ font: `800 46px ${S}`, a: 1, x: GUIDE_P, y, lines, lh: 60, edit: { key: sec.key, label: '폴더 이름', text: sec.name } }); y += lines.length * 60 + 16;
    items.push({ rule: true, x: GUIDE_P, y, w: GUIDE_IW, a: 0.12 });
    return { h: y + 10, items };
  }
  function guideTrack(title, first, key) {
    const S = EXCERPT_FONTS.pretendard, lines = gText(`700 38px ${S}`, title, GUIDE_IW, 2), y = first ? 40 : 56;
    return { h: y + lines.length * 52 + 16, items: [{ font: `700 38px ${S}`, a: 0.95, x: GUIDE_P, y, lines, lh: 52, edit: { key, label: '트랙 이름', text: title } }] };
  }
  function guideMark(m, tw) {
    const S = EXCERPT_FONTS.pretendard, memo = (m.memo || '').trim();
    const lines = memo ? gText(`400 34px ${S}`, memo, GUIDE_IW - tw) : [];
    return {
      h: Math.max(1, lines.length) * 51 + 14,
      items: [
        { font: `600 34px ${S}`, a: 0.62, x: GUIDE_P, y: 0, lines: [fmt(m.position)], lh: 51 },
        { font: `400 34px ${S}`, a: 1, x: GUIDE_P + tw, y: 0, lines, lh: 51 },
      ],
    };
  }
  function guideFoot() {
    const d = new Date();
    return { h: 64 + 36, items: [{ font: `500 26px ${EXCERPT_FONTS.pretendard}`, a: 0.35, x: GUIDE_P, y: 64, lines: [`DIV AUDIO APP · ${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`], lh: 36 }] };
  }
  // 탭 하나를 블록으로 쌓아 한 장으로 만든다.
  function paginate(tab) {
    const all = tab.sections.flatMap(s => s.items);
    gctx.font = `600 34px ${EXCERPT_FONTS.pretendard}`;
    const tw = Math.max(...all.map(m => gctx.measureText(fmt(m.position)).width)) + 36;
    const blocks = [guideHead(tab)];
    for (const sec of tab.sections) {
      // 폴더가 하나면 제목이 곧 폴더 이름이라 부 머리를 뺀다. 제목을 고쳐도 원래 이름이 아래에 다시 나오지 않는다.
      const head = guide.groups.length > 1;
      if (head) blocks.push(guideSection(sec));
      if (guide.track) blocks.push({ h: 34, items: [] }); // 트랙 이름 줄이 없는 만큼 선 아래를 띄운다.
      let last = guide.track ? sec.items[0].title : null, first = !head; // 트랙 하나만 내보내면 제목이 곧 트랙 이름이다.
      for (const m of sec.items) {
        if (m.title !== last) { const key = 't:' + sec.key + '/' + m.title; blocks.push(guideTrack(guide.names.get(key) || m.title, first, key)); last = m.title; first = false; }
        blocks.push(guideMark(m, tw));
      }
    }
    blocks.push(guideFoot());
    return [{ part: tab, blocks, height: Math.ceil(blocks.reduce((h, b) => h + b.h, 0) + GUIDE_P * 2) }];
  }
  // 탭: '전체'(모든 부) + 폴더가 둘 이상이면 '1부'·'2부'…
  function buildGuide() {
    const g = guide.groups, many = g.length > 1;
    const sections = g.map((x, i) => ({ no: many ? i + 1 : null, key: 's:' + x.path, name: guide.names.get('s:' + x.path) || lastSeg(x.label), items: x.items }));
    guide.tabs = [{ key: 'all', label: '전체', uri: g[0].items[0].uri, sections }];
    if (many) sections.forEach(s => guide.tabs.push({ key: 'p' + s.no, label: `${s.no}부`, uri: s.items[0].uri, sections: [s] }));
    if (!guide.tabs.some(t => t.key === guide.tab)) guide.tab = 'all';
    const tab = guide.tabs.find(t => t.key === guide.tab);
    guide.pages = paginate(tab);
    guide.page = Math.min(guide.page || 0, guide.pages.length - 1);
  }
  async function guideArts() {
    for (const p of guide.tabs) {
      if (!p.uri || guide.arts.has(p.uri)) continue;
      guide.arts.set(p.uri, await B.getArt(p.uri).catch(() => null));
    }
  }
  // 그리기 준비를 하고 { H, paint }를 돌려준다. paint는 top부터 rows줄을 scale배로 canvas에 그린다.
  async function guidePainter(page) {
    await loadPretendard();
    if (!guide) return null; // 글자를 고치다가 창을 닫은 경우
    const H = Math.max(GUIDE_W, page.height);
    const art = guide.bg === 'art' ? guide.arts.get(page.part.uri) : null, own = guide.bg === 'image' ? guide.images : {};
    const load = url => (url ? loadImage(url) : null);
    const top = await load(art || own.top), bottom = art ? top : await load(own.bottom);
    const back = top || bottom ? guideBack(top, bottom, H) : null, color = [guideColor(), guideColor2() || guideColor()];
    return { H, paint: (canvas, scale, top, rows) => paintGuide(canvas, page, H, back, color, scale, top, rows) };
  }
  // 배경 이미지: 폭에 맞춘 그림을 맨 위와 맨 아래에 하나씩 놓고, 가운데는 위 그림의 아래 끝 색에서 아래 그림의 위 끝 색으로 이어지는 그라데이션.
  // 사용자가 위·아래 그림을 따로 고른다. 한쪽만 고르면 그림을 폭에 꽉 채워 자르지 않고 다 보여 주고, 나머지는 끝 색으로 이어 채운다. 앨범아트는 위아래에 같은 그림을 쓴다.
  // 그림은 자기 끝 색으로 서서히 녹아들어 경계가 보이지 않는다. 같은 그림인데 내용이 그림보다 별로 길지 않으면 한 장으로 채운다.
  const mean = (img, y, h) => {
    const c = document.createElement('canvas'); c.width = 24; c.height = 8;
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, y, img.width, Math.max(1, h), 0, 0, 24, 8);
    const d = x.getImageData(0, 0, 24, 8).data, s = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) s[j] += d[i + j];
    return s.map(v => Math.round(v / (d.length / 4)));
  };
  function guideBack(top, bottom, H) {
    const tall = img => GUIDE_W * img.height / img.width;
    // 밝은 그림일수록 더 어둡게 덮어 흰 글자가 읽히게 한다. 둘 중 밝은 쪽에 맞춘다.
    const light = img => { const c = mean(img, 0, img.height); return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255; };
    const veil = 0.42 + 0.2 * Math.max(...[top, bottom].filter(Boolean).map(light));
    if (top === bottom && H <= tall(top) * 1.2) return { cover: top, veil };
    const part = (img, isTop) => {
      if (!img) return null;
      const h = Math.min(tall(img), top && bottom ? H * 0.45 : H), src = h * img.width / GUIDE_W, edge = Math.max(1, src * 0.06);
      return { img, h, src, color: mean(img, isTop ? src - edge : img.height - src, edge) };
    };
    return { veil, top: part(top, true), bottom: part(bottom, false), keep: top && bottom ? 0.4 : 0.7 }; // keep: 그림이 이만큼 지난 곳부터 녹아든다
  }
  function paintBack(ctx, b, H) {
    const W = GUIDE_W, { top, bottom } = b;
    if (b.cover) {
      const img = b.cover, s = Math.max(W / img.width, H / img.height), w = img.width * s, t = img.height * s;
      ctx.drawImage(img, (W - w) / 2, (H - t) / 2, w, t);
    } else {
      const mid = ctx.createLinearGradient(0, top ? top.h : 0, 0, H - (bottom ? bottom.h : 0));
      mid.addColorStop(0, `rgb(${(top || bottom).color})`); mid.addColorStop(1, `rgb(${(bottom || top).color})`);
      ctx.fillStyle = mid;
      ctx.fillRect(0, 0, W, H);
      if (top) ctx.drawImage(top.img, 0, 0, top.img.width, top.src, 0, 0, W, top.h);
      if (bottom) ctx.drawImage(bottom.img, 0, bottom.img.height - bottom.src, bottom.img.width, bottom.src, 0, H - bottom.h, W, bottom.h);
      // 안쪽(from)에서 끝(to)으로 갈수록 끝 색이 진해진다.
      const melt = (rgb, from, to) => {
        const g = ctx.createLinearGradient(0, from, 0, to);
        for (const [at, a] of [[0, 0], [0.25, 0.1], [0.5, 0.42], [0.75, 0.8], [0.92, 0.97], [1, 1]]) g.addColorStop(at, `rgba(${rgb},${a})`);
        ctx.fillStyle = g;
        ctx.fillRect(0, Math.min(from, to), W, Math.abs(to - from));
      };
      if (top && top.h < H) melt(top.color, top.h * b.keep, top.h + 1);
      if (bottom && bottom.h < H) melt(bottom.color, H - bottom.h * b.keep, H - bottom.h - 1);
    }
    ctx.fillStyle = `rgba(0,0,0,${b.veil})`;
    ctx.fillRect(0, 0, W, H);
  }
  function paintGuide(canvas, page, H, back, color, scale, top, rows) {
    canvas.width = Math.round(GUIDE_W * scale); canvas.height = Math.round(rows * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(canvas.width / GUIDE_W, canvas.height / rows);
    ctx.translate(0, -top);
    if (back) paintBack(ctx, back, H);
    else {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, color[0]); g.addColorStop(1, color[1]);
      ctx.fillStyle = g;
      ctx.fillRect(0, top, GUIDE_W, rows);
    }
    // 글자는 그 자리의 바탕이 밝으면 검게, 어두우면 희게. 어두운 색에서 밝은 색으로 이어져도 읽힌다.
    const [c0, c1] = color.map(rgbOf);
    const inkAt = at => (!back && isLight(c0.map((v, i) => v + (c1[i] - v) * at / H)) ? '28,28,32' : '255,255,255');
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.letterSpacing = '-0.5px';
    // 내용이 정사각형보다 짧으면 세로 가운데에 둔다.
    let y = GUIDE_P + Math.max(0, (H - page.height) / 2);
    for (const b of page.blocks) {
      if (y + b.h + 60 < top || y - 60 > top + rows) { y += b.h; continue; } // 이 조각에 안 보이는 줄
      const ink = inkAt(y + b.h / 2);
      for (const it of b.items) {
        ctx.fillStyle = `rgba(${ink},${it.a})`;
        if (it.rule) { ctx.fillRect(it.x, y + it.y, it.w, 2); continue; }
        ctx.font = it.font;
        it.lines.forEach((line, i) => ctx.fillText(line, it.x, y + it.y + i * it.lh));
      }
      y += b.h;
    }
    ctx.letterSpacing = '0px';
  }
  // 저장·공유할 한 장. JPG는 높이 65535px까지라 더 길면 줄이고, 기기가 그 크기를 못 만들면(아이폰은 한도가 작다) 될 때까지 조금씩 줄인다.
  async function drawGuide(canvas, page) {
    const p = await guidePainter(page);
    if (!p) return;
    let scale = Math.min(1, GUIDE_LIMIT / p.H);
    for (let i = 0; i < 9; i++, scale *= 0.8) {
      try {
        p.paint(canvas, scale, 0, p.H);
        canvas.jpeg = guideData(canvas);
        if (canvas.jpeg) return;
      } catch (e) { /* 줄여서 다시 */ }
    }
    throw new Error('이미지가 너무 길어 만들지 못했습니다.');
  }
  // 미리보기. 폰은 긴 캔버스 하나를 화면에 못 그리기도 해서 조각으로 나눠 이어 붙인다. 아주 길면 메모리를 아끼려고 조금 흐리게 그린다.
  let guideDraw = 0;
  async function previewGuide(page) {
    const mine = ++guideDraw, p = await guidePainter(page);
    if (!p || mine !== guideDraw) return;
    const scale = Math.min(1, Math.sqrt(16e6 / (GUIDE_W * p.H))), step = Math.floor(2000 / scale), box = $('guideCanvas'), tiles = [];
    for (let top = 0; top < p.H; top += step) {
      const c = el('canvas');
      p.paint(c, scale, top, Math.min(step, p.H - top));
      tiles.push(c);
    }
    box.textContent = '';
    box.append(...tiles);
  }
  const guideName = p => `북마크_${guide.title.trim() || exportTitle()}_${p.part.label}.jpg`.replace(/[\\/:*?"<>|]/g, '_');
  async function redrawGuide() {
    const pages = guide.pages, cur = pages[guide.page], tab = cur.part;
    $('guideCount').textContent = `${tab.label} · 이름을 눌러 고치기`;
    // 위쪽 탭: 전체 / 1부 / 2부…
    const chips = guide.tabs.map(t => [t.label, t.key]);
    const tabs = $('guidePages');
    chipRow(tabs, chips, guide.tab, key => {
      if (key !== guide.tab) { guide.tab = key; buildGuide(); }
      $('guideView').scrollTop = 0;
      redrawGuide();
    });
    tabs.hidden = chips.length < 2;
    const bgs = $('guideBgs'); bgs.textContent = '';
    for (const [label, value] of [['색상', 'color'], ['앨범아트', 'art'], ['이미지', 'image']]) {
      const b = el('button', 'chip' + (guide.bg === value ? ' on' : ''), label);
      b.onclick = async () => {
        guide.bg = value;
        if (value !== 'image') { prefs.guideBg = value; savePrefs(); } // 고른 이미지는 이번 내보내기에만 쓴다.
        if (value === 'art') await guideArts();
        redrawGuide();
      };
      bgs.append(b);
    }
    drawGuideSlots();
    const colors = $('guideColors'); colors.textContent = '';
    colors.hidden = guide.bg !== 'color';
    if (!guideColor2()) colorSlot = 'top';
    const picked = colorSlot === 'bottom' ? guideColor2() : guideColor();
    const choose = c => { prefs[colorSlot === 'bottom' ? 'guideColor2' : 'guideColor'] = c; savePrefs(); redrawGuide(); };
    for (const c of GUIDE_COLORS) {
      const b = el('button', 'swatch' + (c === picked ? ' on' : ''));
      b.style.background = c;
      b.setAttribute('aria-label', '배경색 ' + c);
      b.onclick = () => choose(c);
      colors.append(b);
    }
    // 직접 고르기: 무지개 동그라미를 누르면 색 고르기 창이 열린다.
    const own = el('label', 'swatch custom' + (GUIDE_COLORS.includes(picked) ? '' : ' on'));
    own.setAttribute('aria-label', '배경색 직접 고르기');
    if (!GUIDE_COLORS.includes(picked)) own.style.setProperty('--own', picked);
    const input = el('input');
    input.type = 'color'; input.value = picked;
    input.oninput = () => choose(input.value);
    own.append(input);
    colors.append(own);
    await previewGuide(cur);
    if (guide && guide.pages[guide.page] === cur) placeGuideEdits(cur);
  }
  // 위 / 아래 칸. 이미지는 누르면 고르고, 색은 누른 칸을 아래 동그라미로 바꾼다. X로 뺀다.
  let guideSlot = 'top';
  function setGuideImage(slot, url) {
    if (guide.images[slot]) URL.revokeObjectURL(guide.images[slot]);
    guide.images[slot] = url;
  }
  function drawGuideSlots() {
    const box = $('guideSlots'), colors = guide.bg === 'color'; box.textContent = '';
    box.hidden = guide.bg === 'art';
    if (!guideColor2()) colorSlot = 'top';
    for (const [slot, where] of [['top', '위'], ['bottom', '아래']]) {
      const label = where + (colors ? ' 색' : ' 이미지');
      const value = colors ? (slot === 'top' ? guideColor() : guideColor2()) : guide.images[slot];
      const droppable = value && !(colors && slot === 'top'); // 위 색은 늘 있다. 아래 색을 빼면 단색이 된다.
      const cell = el('div', 'guideSlot' + (droppable ? ' set' : '') + (colors && guideColor2() && slot === colorSlot ? ' now' : ''));
      const pick = el('button', 'guidePick'), pic = el('i', '', value ? '' : '+');
      if (value && colors) pic.style.backgroundColor = value;
      else if (value) pic.style.backgroundImage = `url("${value}")`;
      pick.append(pic, el('span', '', label));
      pick.setAttribute('aria-label', label + (value ? ' 바꾸기' : ' 고르기'));
      pick.onclick = () => {
        if (!colors) { guideSlot = slot; $('guideFile').click(); return; }
        colorSlot = slot;
        // 처음 더하면 바로 그라데이션이 보이게 다음 색을 넣어 둔다.
        if (!value) { prefs.guideColor2 = GUIDE_COLORS[(GUIDE_COLORS.indexOf(guideColor()) + 1) % GUIDE_COLORS.length]; savePrefs(); }
        redrawGuide();
      };
      cell.append(pick);
      if (droppable) {
        const drop = el('button', 'guideDrop');
        drop.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
        drop.setAttribute('aria-label', label + ' 빼기');
        drop.onclick = () => {
          if (colors) { prefs.guideColor2 = ''; savePrefs(); } else setGuideImage(slot, null);
          redrawGuide();
        };
        cell.append(drop);
      }
      box.append(cell);
    }
  }
  $('guideFile').onchange = async () => {
    const file = $('guideFile').files[0], slot = guideSlot;
    $('guideFile').value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    if (!await loadImage(url)) { URL.revokeObjectURL(url); toast('이 이미지는 열 수 없습니다.'); return; }
    if (!guide) { URL.revokeObjectURL(url); return; }
    setGuideImage(slot, url); guide.bg = 'image';
    redrawGuide();
  };
  async function openGuide() {
    if (!exporting || !exporting.list || !exporting.list.length) return;
    const bg = prefs.guideBg === 'art' ? 'art' : 'color';
    const groups = exportGroups(exporting.list, exportColl());
    // 제목 기본값: 폴더 하나면 그 이름, 앨범·재생목록·트랙이나 여러 폴더면 내보내기 범위 이름. 사용자가 바꿀 수 있다.
    const named = exporting.scope === 'track' || !!exportColl();
    const title = groups.length === 1 && !named ? lastSeg(groups[0].label) : exportTitle() === '전체' ? '북마크 모음' : exportTitle();
    guide = { groups, title, track: exporting.scope === 'track', tab: 'all', page: 0, bg, images: { top: null, bottom: null }, arts: new Map(), names: new Map() };
    $('guideTitle').value = title;
    await loadPretendard(); // 줄바꿈을 재기 전에 글꼴이 있어야 한다.
    buildGuide();
    if (bg === 'art') await guideArts();
    $('exportMenu').hidden = true;
    $('guideMenu').hidden = false;
    $('guideView').scrollTop = 0;
    await redrawGuide();
  }
  BOTTOM_SHEETS.guideMenu = () => {
    $('guideMenu').hidden = true;
    if (guide) for (const slot of ['top', 'bottom']) setGuideImage(slot, null);
    guide = null;
    $('guideCanvas').textContent = '';
  };
  $('exportImage').onclick = openGuide;
  // 제목을 고치면 줄바꿈이 달라지니 장을 다시 나누고 그린다. 타자 치는 동안은 잠깐 기다린다.
  let guideTitleTimer = 0;
  $('guideTitle').oninput = () => {
    if (!guide) return;
    guide.title = $('guideTitle').value;
    clearTimeout(guideTitleTimer);
    guideTitleTimer = setTimeout(() => { if (guide) { buildGuide(); redrawGuide(); } }, 180);
  };
  $('guideTitle').onkeydown = e => { if (e.key === 'Enter') $('guideTitle').blur(); };
  const guideData = canvas => canvas.toDataURL('image/jpeg', 0.9).split(',')[1]; // 너무 커서 못 만들면 빈 글자
  $('guideSave').onclick = async () => {
    const btn = $('guideSave'), canvas = document.createElement('canvas');
    btn.disabled = true;
    let saved = 0;
    try {
      for (const p of guide.pages) {
        btn.textContent = `저장 중 ${saved + 1}/${guide.pages.length}`;
        await drawGuide(canvas, p);
        await B.saveImage(guideName(p), canvas.jpeg);
        saved++;
      }
      toast(`이미지 ${saved}장을 ` + (isIOS ? '사진 앱에 저장했습니다.' : '갤러리의 DAA 앨범에 저장했습니다.'));
    } catch (e) {
      toast(saved ? `${saved}장까지 저장하고 멈췄습니다.` : e.message || '이미지를 저장하지 못했습니다.');
    } finally {
      btn.disabled = false;
      btn.textContent = '저장하기';
      canvas.width = canvas.height = 0;
    }
  };
  $('guideShare').onclick = async () => {
    const p = guide.pages[guide.page], name = guideName(p), canvas = document.createElement('canvas');
    try {
      await drawGuide(canvas, p);
      await B.shareFile(name, 'image/jpeg', { data: canvas.jpeg });
    } catch (e) { toast('공유하지 못했습니다.'); }
    canvas.width = canvas.height = 0;
  };

  // ---- 북마크 이미지의 글자 고치기 ----
  // 미리보기의 제목, 폴더 이름, 트랙 이름을 누르면 그 자리에서 고친다. 고친 이름은 이 이미지에만 쓰고 북마크와 파일은 그대로 둔다.
  // 미리보기는 폭에 맞춰 줄어들므로 자리는 %, 글자 크기는 cqw(미리보기 폭의 %)로 잡는다. 폰에서는 너무 작아지므로 고칠 때는 15px보다 작게 하지 않는다.
  let nextEdit = null; // 글자를 고치다가 바로 누른 다른 글자. 다시 그린 뒤 이어서 연다.
  function placeGuideEdits(page) {
    const layer = $('guideEdits'), H = Math.max(GUIDE_W, page.height), cqw = px => px / GUIDE_W * 100 + 'cqw';
    layer.textContent = '';
    let y = GUIDE_P + Math.max(0, (H - page.height) / 2);
    for (const b of page.blocks) {
      for (const it of b.items) {
        if (!it.edit) continue;
        const spot = el('button', 'guideEdit');
        spot.dataset.key = it.edit.key;
        spot.title = `${it.edit.label} 고치기`;
        spot.setAttribute('aria-label', `${spot.title}: ${it.edit.text}`);
        const [, weight, size] = /^(\d+) (\d+)px/.exec(it.font);
        Object.assign(spot.style, { left: it.x / GUIDE_W * 100 + '%', top: (y + it.y) / H * 100 + '%', width: GUIDE_IW / GUIDE_W * 100 + '%', height: it.lines.length * it.lh / H * 100 + '%' });
        spot.onclick = () => editGuideText(spot, it.edit, { fontWeight: weight, fontSize: `max(15px, ${cqw(size)})`, lineHeight: String(it.lh / size) });
        layer.append(spot);
      }
      y += b.h;
    }
    const next = [...layer.children].find(x => x.dataset.key === nextEdit);
    nextEdit = null;
    if (next) next.click();
  }
  $('guideEdits').onmousedown = e => {
    const spot = e.target.closest('.guideEdit'), open = $('guideEdits').querySelector('.guideEditBox');
    if (!spot) return;
    e.preventDefault(); // 새로 여는 입력 칸에서 초점을 빼앗지 않게 한다.
    if (open) { nextEdit = spot.dataset.key; open.blur(); } else spot.click();
  };
  // 키보드가 올라와 미리보기가 낮아져도 고치는 칸이 보이게 한다.
  window.addEventListener('resize', () => { const box = $('guideEdits').querySelector('.guideEditBox'); if (box) box.scrollIntoView({ block: 'nearest' }); });
  function editGuideText(spot, edit, font) {
    const box = el('textarea', 'guideEditBox');
    let done = false;
    const finish = keep => {
      if (done) return;
      done = true;
      if (!guide) return;
      const text = box.value.replace(/\s+/g, ' ').trim();
      if (!keep || text === edit.text.trim()) { placeGuideEdits(guide.pages[guide.page]); return; }
      if (edit.key === 'title') $('guideTitle').value = guide.title = text;
      else if (text) guide.names.set(edit.key, text);
      else guide.names.delete(edit.key); // 비우면 원래 이름으로 돌아간다.
      buildGuide();
      redrawGuide();
    };
    box.value = edit.text;
    box.rows = 1;
    box.enterKeyHint = 'done';
    box.spellcheck = false;
    box.setAttribute('aria-label', edit.label);
    Object.assign(box.style, { left: spot.style.left, top: spot.style.top, width: spot.style.width, minHeight: spot.style.height }, font);
    box.onkeydown = e => {
      if (e.isComposing) return; // 한글을 조합하는 중의 Enter
      if (e.key !== 'Enter' && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finish(e.key === 'Enter');
    };
    // 폰 키보드는 Enter를 keydown으로 알려 주지 않기도 해서 줄바꿈이 들어가려는 순간에도 끝낸다.
    box.onbeforeinput = e => { if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') { e.preventDefault(); finish(true); } };
    const grow = () => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 'px'; };
    box.oninput = grow;
    box.onblur = () => finish(true);
    spot.replaceWith(box);
    grow();
    box.focus();
    box.select();
  }

  // ---- 북마크 백업과 들여오기 ----
  async function backupText() {
    const list = marks();
    await locateZips(list);
    return JSON.stringify({
      app: 'DIV AUDIO APP', type: 'bookmarks', version: 1, exportedAt: new Date().toISOString(),
      bookmarks: list.map(m => ({ ...m, label: m.label || groupLabel(m.folder) })),
    }, null, 2);
  }
  const backupName = () => `DAA_북마크백업_${stamp()}.json`;
  if (isIOS || B.web) $('btnBackupSave').textContent = '전체 백업 파일 저장 (파일 앱)';
  $('btnBackupSave').onclick = async () => {
    if (!marks().length) { toast('저장된 북마크가 없습니다.'); return; }
    try {
      await B.saveText(backupName(), await backupText());
      toast(SAVED_TEXT);
    } catch (e) { toast('파일을 저장하지 못했습니다.'); }
  };
  $('btnBackupShare').onclick = async () => {
    if (!marks().length) { toast('저장된 북마크가 없습니다.'); return; }
    B.shareFile(backupName(), 'application/json', { text: await backupText() }).catch(() => toast('공유하지 못했습니다.'));
  };
  const clean = v => (typeof v === 'string' ? v : '');
  function fromBackup(data) {
    if (!data || data.type !== 'bookmarks' || !Array.isArray(data.bookmarks)) throw new Error('format');
    return data.bookmarks
      .filter(m => m && clean(m.title) && Number.isFinite(m.position) && m.position >= 0)
      .map(m => ({ folder: clean(m.folder) || clean(m.label), label: clean(m.label), uri: clean(m.uri), title: m.title, position: m.position, memo: clean(m.memo), duration: Number.isFinite(m.duration) ? m.duration : 0 }));
  }
  // 내보낸 텍스트: [폴더] 제목 아래에 '파일명 / 분:초 / 메모', 또는 한 건짜리 '[분:초] 메모 파일명'
  function fromText(text, currentFolder) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const first = lines.find(l => l.trim());
    const single = first && first.trim().match(/^\[(\d+(?::\d+){1,2})\]$/);
    if (single) {
      const body = lines.slice(lines.indexOf(first) + 1).join('\n').trim().split('\n').map(l => l.trimEnd());
      if (!body[0] || !currentFolder) throw new Error('folder');
      return [{ folder: currentFolder, label: '', uri: '', title: body[body.length - 1].trim(), position: parseTime(single[1]), memo: body.slice(0, -1).join('\n').trim() }];
    }
    const out = [];
    let group = null, blank = 0;
    // 메모의 둘째 줄부터. 사이에 있던 빈 줄도 되살린다.
    const more = text => { const last = out[out.length - 1]; last.memo += '\n'.repeat(last.memo ? blank + 1 : 0) + text; blank = 0; };
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) { blank++; continue; }
      if (out.length && raw.startsWith(MEMO_INDENT)) { more(raw.slice(MEMO_INDENT.length).trimEnd()); continue; }
      const header = line.match(/^\[(.+)\]$/);
      if (header) { group = header[1]; blank = 0; continue; }
      const m = line.match(/^(.+?) \/ (\d+(?::\d+){1,2})(?: \/ (.*))?$/);
      // 파일을 직접 고치며 엔터로 나눈 줄도 앞 메모에 잇는다. 첫 줄부터 형식이 다르면 북마크 파일이 아니다.
      if (!m && out.length) { more(line); continue; }
      if (!m) throw new Error('format');
      blank = 0;
      const home = group || currentFolder;
      if (!home) throw new Error('folder');
      out.push({ folder: home, label: group || '', uri: '', title: m[1], position: parseTime(m[2]), memo: m[3] || '' });
    }
    return out;
  }
  // 예전에 내보낸 텍스트는 메모의 줄바꿈이 빈칸으로 바뀌어 있다. 줄바꿈만 다른 메모는 같은 메모로 본다.
  const flatMemo = m => (m.memo || '').replace(/\s+/g, ' ').trim();
  const memoLines = m => (m.memo || '').trim().split('\n').length;
  // 돌려주는 값: added 새로 넣은 수, fixed 이미 있던 북마크에 줄바꿈을 되살린 수
  function mergeMarks(incoming) {
    const all = marks();
    const key = m => [shortPath(m.label || m.folder), m.title, Math.round(m.position / 1000), flatMemo(m)].join('\u0000');
    const seen = new Map(all.flatMap(m => [[key(m), m], [key({ ...m, label: '' }), m]]));
    let added = 0, fixed = 0;
    for (const m of incoming) {
      const have = seen.get(key(m)) || seen.get(key({ ...m, label: '' }));
      if (have) {
        if (memoLines(m) > memoLines(have)) { have.memo = m.memo; fixed++; }
        continue;
      }
      const fresh = { ...m, id: Date.now() + '-' + Math.random().toString(36).slice(2, 9) };
      seen.set(key(m), fresh);
      all.push(fresh);
      added++;
    }
    save('bookmarks', all);
    return { added, fixed };
  }
  // 경로가 다른 곳에서 만든 북마크는 지금 목록에 보이지 않는다. 사용자가 허락하면 시간과 메모만 살려 곡에 다시 붙인다.
  // 흔한 파일 이름이 다른 폴더의 곡에 잘못 붙을 수 있어서 자동으로 붙이지 않고 묻는다.
  function attachMark(all, m, t) {
    const same = x => x !== m && x.uri === t.uri && Math.round(x.position / 1000) === Math.round(m.position / 1000) && flatMemo(x) === flatMemo(m);
    if (all.some(same)) { all.splice(all.indexOf(m), 1); return; }
    Object.assign(m, { folder: t.dir || folder.path, label: '', uri: t.uri, title: t.title, duration: t.duration });
  }
  // 폴더 이름을 바꾸면 경로가 달라져 북마크가 보이지 않는다. 원래 자리에서 곡이 사라졌고 이름과 길이가 같은 곡이 있으면 그 곡으로 옮긴다.
  // 원본이 남아 있으면 복사본이므로 옮기지 않는다.
  const LENGTH_SLACK_MS = 1500;
  async function adoptMarks() {
    const opened = folder;
    if (!opened) return;
    const places = new Map();
    // 폴더에 남아 있는 트랙 이름들. 확인할 수 없는 폴더면 null이고, 그 북마크는 옮기지 않는다.
    // 앨범에서 만든 북마크는 폴더가 파일 경로라서 스토어판에서는 연결한 폴더 아래에서 찾아야 한다(그대로 열면 없는 폴더로 보인다).
    const look = async path => {
      const plain = storeMode && path.startsWith('/');
      const r = plain ? await realDir(path) : await listDir(path, true).catch(() => null);
      if (r) return new Set((r.tracks || []).map(t => t.title));
      if (!plain) return new Set();
      const root = await listDir('', true).catch(() => null), rel = shortPath(path) + '/';
      return root && root.dirs.some(d => rel.startsWith(shortPath(d.path) + '/')) ? new Set() : null;
    };
    const titlesAt = path => {
      if (!places.has(path)) places.set(path, look(path));
      return places.get(path);
    };
    const sameLength = (m, t) => !m.duration || !t.duration || Math.abs(m.duration - t.duration) <= LENGTH_SLACK_MS;
    const moved = [];
    for (const m of marks()) {
      // 같은 곡이 여럿이면 나중에 넣은 쪽이 옮겨진 폴더다.
      const t = [...opened.tracks].reverse().find(x => x.title === m.title && sameLength(m, x) && !(x.uri === m.uri && belongsTo(m, opened)));
      const left = t ? await titlesAt(m.folder) : null;
      if (left && !left.has(m.title)) moved.push([m.id, t]);
    }
    if (!moved.length || folder !== opened) return;
    const all = marks();
    for (const [id, t] of moved) {
      const m = all.find(x => x.id === id);
      if (m) attachMark(all, m, t);
    }
    save('bookmarks', all);
    toast(`폴더가 바뀐 북마크 ${moved.length}개를 새 위치로 옮겼습니다.`);
    if (!$('sheet').hidden) renderSheet();
  }
  const fitsIn = (m, t) => !t.duration || m.position <= t.duration;
  function relinkMarks(incoming) {
    if (!folder) return { linked: 0, tooLong: 0 };
    const key = m => [m.title, Math.round(m.position / 1000), flatMemo(m)].join('\u0000');
    const wanted = new Set(incoming.map(key)), all = marks();
    // 폴더 표시가 없는 파일은 지금 폴더 소속으로 들어오므로 곡까지 찾아야 찾은 것이다.
    const lost = all.filter(m => wanted.has(key(m)) && !(belongsTo(m, folder) && trackIndexOf(m) >= 0));
    const namesake = m => folder.tracks.find(t => t.title === m.title);
    const named = lost.filter(namesake), rest = lost.filter(m => !namesake(m));
    let linked = 0, tooLong = 0;
    const attachAll = (list, trackOf) => {
      for (const m of list) {
        const t = trackOf(m);
        if (fitsIn(m, t)) { attachMark(all, m, t); linked++; } else tooLong++;
      }
    };
    if (named.length && confirm(`경로가 달라 찾지 못한 북마크가 ${named.length}개 있습니다.\n파일 이름이 같은 트랙에 시간과 메모를 붙일까요?`)) attachAll(named, namesake);
    const now = track();
    if (rest.length && now && confirm(`파일 이름도 다른 북마크가 ${rest.length}개 있습니다.\n지금 트랙 '${now.title}'에 시간과 메모를 붙일까요?`)) attachAll(rest, () => now);
    save('bookmarks', all);
    return { linked, tooLong };
  }
  async function importMarks() {
    let picked;
    try { picked = await B.pickText(); } catch (e) { toast(e.message || '파일을 읽지 못했습니다.'); return; }
    if (picked.cancelled) return;
    const text = picked.text || '';
    try {
      const list = text.trim().startsWith('{') ? fromBackup(JSON.parse(text)) : fromText(text, folder && folder.path);
      if (!list.length) throw new Error('format');
      await locateZips(marks());
      const { added, fixed } = mergeMarks(list), skipped = list.length - added - fixed;
      const { linked, tooLong } = relinkMarks(list);
      toast(`북마크 ${added}개를 가져왔습니다.` + (skipped ? ` (중복 ${skipped}개 제외)` : '') + (fixed ? ` ${fixed}개는 메모의 줄바꿈을 되살렸습니다.` : '') + (linked ? ` ${linked}개는 트랙에 다시 연결했습니다.` : '') + (tooLong ? ` ${tooLong}개는 트랙 길이를 넘어서 연결하지 않았습니다.` : ''));
      if (!$('sheet').hidden) renderSheet();
      if (browsing && !$('folders').hidden) renderBrowser();
    } catch (e) {
      toast(e.message === 'folder' ? '폴더 표시가 없는 파일입니다. 해당 폴더의 트랙을 연 뒤 들여와 주세요.' : '북마크 파일이 아닙니다.');
    }
  }
  $('btnImport').onclick = importMarks;
  $('btnImportSheet').onclick = importMarks;

  // ---- 전체 내보내기와 들여오기 ----
  // 앱 저장소(재생 기록, 북마크, 재생목록, 설정)와 네이티브 이어 듣기 기록(위치, 다 들음, 폴더별 마지막 트랙)을 파일 하나로.
  // 원스토어판에서 Play판으로, 또는 새 폰으로 옮길 때 쓴다.
  const FULL_SKIP = k => k.startsWith('__') || k === 'waves' || k === 'lastAuto' || k.startsWith('sync.'); // 브라우저 미리보기·PWA의 이어 듣기는 exportResume이 따로 담는다.
  if (isIOS || B.web) $('btnFullExport').textContent = '전체 내보내기 (파일 앱)';
  $('btnFullExport').onclick = async () => {
    try {
      await B.saveText(`DAA_전체백업_${stamp()}.json`, await fullText());
      toast(SAVED_TEXT);
    } catch (e) { toast('파일을 저장하지 못했습니다.'); }
  };
  async function fullText() {
    await pullListens();
    flushLog();
    const storage = {};
    for (const k of Object.keys(localStorage)) if (!FULL_SKIP(k)) storage[k] = localStorage.getItem(k);
    const resume = typeof B.exportResume === 'function' ? await B.exportResume() : null;
    return JSON.stringify({ app: 'DIV AUDIO APP', type: 'full', version: 1, exportedAt: new Date().toISOString(), storage, resume });
  }
  // ---- 자동 백업 ----
  // 앱을 열 때 정한 간격이 지났으면 전체 내보내기와 같은 파일을 조용히 저장한다. 처음에는 꺼져 있다(남의 눈에 띄는 Download 폴더에 묻지 않고 쓰지 않는다).
  const AUTO = { off: '끄기', day: '매일', week: '매주' }, AUTO_MS = { day: 864e5, week: 7 * 864e5 };
  let autoBusy = false;
  function renderAuto() {
    $('autoBox').hidden = !B.autoBackup;
    if (!B.autoBackup) return;
    const now = prefs.autoBackup || 'off', last = load('lastAuto', null), box = $('autoChips');
    box.textContent = '';
    for (const [key, label] of Object.entries(AUTO)) {
      const b = el('button', 'chip' + (key === now ? ' on' : ''), label);
      b.onclick = () => { prefs.autoBackup = key; savePrefs(); renderAuto(); autoBackup(); };
      box.append(b);
    }
    const d = last && last.at ? new Date(last.at) : null;
    $('autoState').textContent = (last && last.fail ? '마지막 백업에 실패했습니다. 저장 공간이나 권한을 확인해 주세요. ' : '') + (d ? `마지막 백업: ${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '아직 백업한 적이 없습니다.');
  }
  async function autoBackup(force) {
    if (!B.autoBackup || autoBusy) return false;
    const every = AUTO_MS[prefs.autoBackup], last = load('lastAuto', {}) || {}, past = Date.now() - (last.at || 0);
    if (!force && (!every || (past >= 0 && past < every) || (last.fail && Math.abs(Date.now() - last.fail) < 36e5))) return false; // 실패하면 한 시간 뒤에 다시
    autoBusy = true;
    try {
      await B.autoBackup(`DAA_자동백업_${stamp()}.json`, 'DAA_자동백업_', await fullText(), 5);
      save('lastAuto', { at: Date.now() });
      return true;
    } catch (e) {
      save('lastAuto', { ...last, fail: Date.now() });
      return false;
    } finally { autoBusy = false; renderAuto(); }
  }
  $('autoNow').onclick = async () => { toast(await autoBackup(true) ? '백업했습니다. Download/DIV AUDIO APP 백업' : '백업하지 못했습니다.'); };
  // 북마크가 쌓였는데 백업을 모르고 있으면 한 번만 권한다.
  function suggestBackup() {
    if (!B.autoBackup || prefs.autoBackup || prefs.backupAsked || marks().length < 10) return;
    prefs.backupAsked = true; savePrefs();
    toast('북마크를 매주 자동으로 백업할까요?', '켜기', async () => { prefs.autoBackup = 'week'; savePrefs(); toast(await autoBackup() ? '자동 백업을 켰습니다. 설정에서 바꿀 수 있습니다.' : '백업하지 못했습니다. 설정에서 다시 해 주세요.'); });
  }
  // ---- 북마크 연동 ----
  // 사용자 본인의 구글 드라이브(앱 전용 칸)로 폰과 PC의 북마크를 오간다. 합치는 규칙은 sync.js에 있다.
  // 처음 보는 트랙의 북마크는 물어본 뒤 붙이고, 한 번 붙은 트랙은 추가·수정·삭제가 자동으로 오간다.
  const CLOUD_WAIT = 4000, CLOUD_EVERY = 60000, SOUNDS_KEEP = 3000;
  const CLOUD_TEXT = { login: '로그인이 풀렸습니다. 다시 로그인해 주세요.', offline: '인터넷에 연결되지 않아 맞추지 못했습니다. 연결되면 다시 맞춥니다.', full: '구글 드라이브의 공간이 부족합니다.', scope: '로그인 화면에서 드라이브 사용을 허용해 주세요.', unregistered: '이 앱의 구글 로그인이 아직 등록되지 않았습니다.' };
  let cloudInfo = load('sync.on', null), cloudReady = false, cloudBusy = false, cloudError = '', cloudTimer = 0, cloudLast = 0, lookTimer = 0;
  const cloudFound = new Map(), cloudAsked = new Set(); // 목록 경로 → 맞는 북마크 수, 이미 알린 트랙
  const cloudDrive = B.cloud && window.MarkSync ? window.MarkSync.createDrive(r => B.cloud.request(r)) : null;
  const cloudWhy = e => (navigator.onLine === false || /fetch|network|offline/i.test(e.message) ? 'offline' : CLOUD_TEXT[e.message] ? e.message : 'google');
  function openSync() {
    markSync = window.MarkSync.createSync({
      load, save: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
      marks, saveMarks: list => localStorage.setItem('bookmarks', JSON.stringify(list)),
      audioIds: uris => B.audioIds(uris), placeOf: m => lastSeg(m.label || groupLabel(m.folder)), drive: cloudDrive,
    });
    marksSaved = () => { markSync.collect(); clearTimeout(cloudTimer); cloudTimer = setTimeout(cloudSync, CLOUD_WAIT); };
  }
  function redrawAfterSync() {
    if (!$('sheet').hidden && isMarkSheet() && !markPick) redrawMarks();
    renderDial();
    if (track()) renderProgress();
  }
  async function cloudSync(loud) {
    if (!markSync || !cloudInfo) return false;
    cloudBusy = true; renderCloud();
    try {
      const r = await markSync.sync();
      cloudError = ''; cloudLast = Date.now();
      cloudInfo.at = cloudLast;
      save('sync.on', cloudInfo);
      if (r.added || r.updated || r.removed) {
        redrawAfterSync();
        if (r.added) toast(`다른 기기의 북마크 ${r.added}개를 가져왔습니다.`);
      } else if (loud === true) toast('북마크를 맞췄습니다.');
      cloudFound.clear();
      cloudLook();
      return true;
    } catch (e) {
      cloudError = cloudWhy(e); cloudLast = Date.now();
      if (loud === true) toast(CLOUD_TEXT[cloudError] || '맞추지 못했습니다. 잠시 뒤 다시 해 주세요.');
      return false;
    } finally { cloudBusy = false; renderCloud(); }
  }
  function renderCloud() {
    $('cloudBox').hidden = !cloudReady;
    if (!cloudReady) return;
    const on = !!cloudInfo, wait = on && markSync ? markSync.waiting() : 0, d = on && cloudInfo.at ? new Date(cloudInfo.at) : null;
    $('cloudLogin').hidden = on && cloudError !== 'login';
    $('cloudLogin').textContent = on ? '다시 로그인' : '구글 계정으로 로그인';
    $('cloudOn').hidden = !on;
    $('cloudWho').textContent = on ? cloudInfo.who || '' : '';
    $('cloudGet').hidden = !wait || !folder;
    $('cloudState').textContent = cloudBusy ? '맞추는 중…' : cloudError ? CLOUD_TEXT[cloudError] || '맞추지 못했습니다. 잠시 뒤 다시 맞춥니다.'
      : (d ? `마지막으로 맞춘 때: ${d.getMonth() + 1}월 ${d.getDate()}일 ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : '') + (on && markSync ? ` · 북마크 ${markSync.count()}개` : '') + (wait ? ` · 이 기기에 없는 것 ${wait}개` : '');
  }
  $('cloudLogin').onclick = async () => {
    $('cloudLogin').disabled = true;
    try {
      await B.cloud.connect();
      const who = await cloudDrive.account().catch(() => '');
      if (cloudInfo && cloudInfo.who !== who && markSync) markSync.forget(); // 다른 계정: 앞 계정의 기록으로 지우거나 고치지 않는다
      cloudInfo = { who, at: 0 };
      cloudError = '';
      save('sync.on', cloudInfo);
      openSync();
      await cloudSync(true);
    } catch (e) {
      if (e.message !== 'cancelled') toast(CLOUD_TEXT[cloudWhy(e)] || '로그인하지 못했습니다. 잠시 뒤 다시 해 주세요.');
    } finally { $('cloudLogin').disabled = false; renderCloud(); }
  };
  $('cloudNow').onclick = () => cloudSync(true);
  $('cloudGet').onclick = () => openCloudMenu(folder);
  function cloudStop() {
    clearTimeout(cloudTimer);
    B.cloud.disconnect().catch(() => {});
    cloudInfo = null; markSync = null; marksSaved = () => {}; cloudError = '';
    localStorage.removeItem('sync.on');
    cloudFound.clear(); cloudAsked.clear();
    renderCloud();
  }
  $('cloudOff').onclick = () => {
    if (!confirm('이 기기의 연결을 끊을까요?\n\n이 기기의 북마크와 드라이브에 올린 북마크는 그대로 남습니다.')) return;
    if (markSync) markSync.forget();
    cloudStop();
    toast('연결을 끊었습니다.');
  };
  $('cloudWipe').onclick = async () => {
    if (!confirm('드라이브에 올린 북마크를 모두 지우고 이 기기의 연결을 끊을까요?\n\n각 기기에 있는 북마크는 지워지지 않습니다. 다른 기기가 연결되어 있으면 그 기기의 북마크가 다시 올라갑니다.')) return;
    try { await markSync.wipe(); cloudStop(); toast('드라이브에서 지우고 연결을 끊었습니다.'); }
    catch (e) { toast(CLOUD_TEXT[cloudWhy(e)] || '지우지 못했습니다. 잠시 뒤 다시 해 주세요.'); }
  };

  // 목록의 트랙들이 어떤 소리인지 알아 둔다. 새로 알아낸 것이 있으면 true
  async function learnSounds(tracks) {
    const todo = [...new Set(tracks.map(t => t.uri))].filter(u => !soundOf.has(u));
    let hit = false;
    for (let i = 0; i < todo.length; i += 20) {
      const got = await B.audioIds(todo.slice(i, i + 20)).catch(() => ({}));
      for (const [u, id] of Object.entries(got)) { soundOf.set(u, id); hit = true; }
    }
    if (hit) {
      while (soundOf.size > SOUNDS_KEEP) soundOf.delete(soundOf.keys().next().value);
      try { save('sync.sounds', Object.fromEntries(soundOf)); } catch (e) { /* 공간이 없으면 다음에 다시 잰다 */ }
    }
    return hit;
  }
  const cloudOffers = g => markSync.offers(g.tracks.map(t => ({ uri: t.uri, title: t.title, duration: t.duration, folder: t.dir || g.path, fp: soundOf.get(t.uri) || '' })));
  const cloudCount = list => list.reduce((n, x) => n + x.items.length, 0);
  // 지금 목록에 맞는 다른 기기의 북마크가 있으면 알린다. 목록이 바뀔 때마다 부르므로 잠깐 모았다가 한 번 한다.
  function cloudLook() {
    if (!markSync) return;
    cloudFound.clear();
    clearTimeout(lookTimer);
    lookTimer = setTimeout(async () => {
      const g = folder;
      if (!g || !markSync || (!markSync.waiting() && !marks().some(m => m.fp))) return;
      const hit = await learnSounds(g.tracks);
      if (g !== folder || !markSync) return;
      if (hit) redrawAfterSync();
      const ready = cloudOffers(g).filter(x => x.how === 'sound'), fresh = ready.filter(x => !cloudAsked.has(x.key + x.items.length));
      if (!fresh.length) return;
      for (const x of ready) cloudAsked.add(x.key + x.items.length);
      toast(`다른 기기의 북마크 ${cloudCount(ready)}개가 있습니다.`, '가져오기', () => openCloudMenu(g));
    }, 1200);
  }
  // 폴더·앨범·북마크 리스트 맨 위의 한 줄. always: 맞는 트랙이 없어도 보인다(북마크 리스트)
  function cloudRow(ul, g, always) {
    if (!markSync || !markSync.waiting() || !g) return;
    const n = cloudFound.get(g.path);
    if (n === undefined) {
      cloudFound.set(g.path, 0);
      learnSounds(g.tracks).then(() => {
        if (!markSync) return;
        const found = cloudCount(cloudOffers(g).filter(x => x.how));
        cloudFound.set(g.path, found);
        if (!found) return;
        if (!$('sheet').hidden && (isMarkSheet() ? marksScope() === g : sheetColl === g)) redrawMarks();
        else if (!$('folders').hidden && browsing === g) { const keep = $('browseList').scrollTop; renderBrowser(); $('browseList').scrollTop = keep; }
      });
    }
    if (!n && !always) return;
    const li = row({ tile: 'cloud', name: '다른 기기의 북마크 가져오기', sub: n ? `이 목록에 맞는 북마크 ${n}개` : `맞는 트랙을 찾지 못한 북마크 ${markSync.waiting()}개`, onTap: () => openCloudMenu(g) });
    li.classList.add('pickable', 'cloudRow');
    ul.append(li);
  }
  let cloudPicks = null, cloudFor = null;
  async function openCloudMenu(g) {
    if (!markSync || !g) return;
    cloudFor = g; cloudPicks = new Map();
    $('cloudSub').textContent = g.name || '';
    $('cloudList').textContent = '';
    $('cloudList').append(el('p', 'setNote', '트랙을 맞춰 보는 중…'));
    $('cloudTake').disabled = true;
    $('cloudMenu').hidden = false;
    await learnSounds(g.tracks);
    if (cloudFor !== g || !markSync || $('cloudMenu').hidden) return;
    const list = cloudOffers(g), box = $('cloudList');
    box.textContent = '';
    const part = (how, title, note) => {
      const some = list.filter(x => x.how === how);
      if (!some.length) return;
      // 못 찾은 것은 대개 다른 작품의 북마크라서 접어 둔다. 이것뿐이면 펴 놓는다.
      const to = how ? box : el('details', 'cloudMore'), head = el(how ? 'h3' : 'summary', 'cloudHead', `${title} · 북마크 ${cloudCount(some)}개`);
      if (!how) { to.open = some.length === list.length; box.append(to); }
      to.append(head);
      if (note) to.append(el('p', 'setNote', note));
      for (const x of some) to.append(cloudItem(g, x));
    };
    part('sound', '소리가 같은 트랙');
    part('name', '이름과 길이가 같은 트랙', '소리 데이터는 다릅니다. 같은 작품이면 눌러서 고르세요. 다음부터는 자동으로 이어집니다.');
    part('', '못 찾은 트랙', '이 목록에 있는 트랙이면 직접 골라 주세요. 다른 목록에 있으면 그 목록을 연 뒤 가져오면 됩니다.');
    if (!list.length) box.append(el('p', 'setNote', '가져올 북마크가 없습니다.'));
    renderCloudTake();
  }
  function cloudItem(g, x) {
    const line = el('div', 'cloudItem'), info = el('div', 'text');
    info.append(el('div', 'name ellipsis', x.title));
    info.append(el('div', 'sub ellipsis', [x.place, `북마크 ${x.items.length}개`].filter(Boolean).join(' · ') + (x.track && x.track.title !== x.title ? ` → ${x.track.title}` : '')));
    line.append(info);
    if (x.how) {
      const b = el('button', 'switch');
      b.append(el('i'));
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-label', `${x.title}의 북마크 가져오기`);
      const set = on => { if (on) cloudPicks.set(x, x.track); else cloudPicks.delete(x); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); renderCloudTake(); };
      b.onclick = () => set(!cloudPicks.has(x));
      set(x.how === 'sound');
      line.append(b);
    } else {
      const s = el('select', 'cloudSelect');
      s.setAttribute('aria-label', `${x.title}의 북마크를 붙일 트랙`);
      s.append(new Option('트랙 고르기', ''));
      g.tracks.forEach((t, i) => s.append(new Option(t.title, i)));
      s.onchange = () => {
        const t = g.tracks[s.value];
        if (t) cloudPicks.set(x, { uri: t.uri, title: t.title, duration: t.duration, folder: t.dir || g.path, fp: soundOf.get(t.uri) || '' }); else cloudPicks.delete(x);
        renderCloudTake();
      };
      line.append(s);
    }
    return line;
  }
  function renderCloudTake() {
    const n = cloudCount([...cloudPicks.keys()]);
    $('cloudTake').disabled = !n;
    $('cloudTake').textContent = n ? `북마크 ${n}개 가져오기` : '가져오기';
  }
  $('cloudTake').onclick = () => {
    const n = markSync ? markSync.take([...cloudPicks].map(([group, t]) => ({ group, track: t }))) : 0;
    closeBottom('cloudMenu');
    toast(`북마크 ${n}개를 가져왔습니다.`);
    cloudFound.clear();
    redrawAfterSync();
    if (!$('sheet').hidden && !isMarkSheet()) redrawMarks();
    if (!$('folders').hidden && browsing) renderBrowser();
    renderCloud();
    cloudSync();
  };
  async function startCloud() {
    if (!cloudDrive) return;
    cloudReady = await B.cloud.ready().catch(() => false);
    if (cloudReady && cloudInfo) { openSync(); cloudSync(); }
    renderCloud();
  }
  setTimeout(startCloud, 1500);
  const cloudTick = () => { if (!document.hidden && !cloudBusy && Date.now() - cloudLast > CLOUD_EVERY && cloudError !== 'login') cloudSync(); };
  setInterval(cloudTick, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - cloudLast > 5000 && !cloudBusy && cloudError !== 'login') cloudSync(); });
  window.addEventListener('online', () => { if (!cloudBusy) cloudSync(); });

  // 같은 날 같은 트랙은 더 오래 들은 쪽을 남긴다. 같은 파일을 두 번 들여와도 시간이 두 배가 되지 않는다.
  function mergeMonth(cur, inc) {
    for (const [dd, day] of Object.entries(inc || {})) {
      const to = cur[dd] || (cur[dd] = {});
      for (const [uri, e] of Object.entries(day || {})) {
        const have = to[uri];
        if (!have || (Number(e.s) || 0) > (Number(have.s) || 0)) to[uri] = { ...e, n: Math.max(Number(e.n) || 0, have ? Number(have.n) || 0 : 0) };
      }
    }
    return cur;
  }
  $('btnFullImport').onclick = async () => {
    let picked;
    try { picked = await B.pickText(); } catch (e) { toast(e.message || '파일을 읽지 못했습니다.'); return; }
    if (picked.cancelled) return;
    let data;
    try { data = JSON.parse(picked.text || ''); } catch (e) { data = null; }
    if (!data || data.type !== 'full' || !data.storage || typeof data.storage !== 'object') {
      toast(data && data.type === 'bookmarks' ? '북마크 백업 파일입니다. 북마크 백업의 \'백업 파일 들여오기\'를 써 주세요.' : '전체 내보내기 파일이 아닙니다.');
      return;
    }
    const keys = Object.keys(data.storage), days = keys.filter(k => k.startsWith('hist:')).length;
    if (!confirm(`전체 내보내기 파일을 들여올까요?\n(${(data.exportedAt || '').slice(0, 10)} 저장, 재생 기록 ${days}개월)\n\n재생 기록과 북마크는 지금 것에 합치고, 설정과 재생목록은 파일 것으로 바뀝니다.`)) return;
    try {
      await pullListens();
      flushLog();
      clearTimeout(logTimer); logTimer = 0; logDirty.clear();
      let marksAdded = 0;
      for (const k of keys) {
        const v = data.storage[k];
        if (typeof v !== 'string' || FULL_SKIP(k)) continue;
        if (k.startsWith('hist:')) {
          const merged = mergeMonth(load(k, {}), JSON.parse(v));
          localStorage.setItem(k, JSON.stringify(merged));
          delete logMonths[k.slice(5)]; // 화면이 들고 있던 달 기록은 다시 읽는다.
        } else if (k === 'bookmarks') {
          marksAdded = mergeMarks(fromBackup({ type: 'bookmarks', bookmarks: JSON.parse(v) })).added;
        } else {
          localStorage.setItem(k, v);
        }
      }
      let resumed = 0;
      if (data.resume && typeof B.importResume === 'function') resumed = ((await B.importResume(data.resume)) || {}).added || 0;
      alert(`들여왔습니다.\n재생 기록 ${days}개월, 북마크 ${marksAdded}개, 이어 듣기 위치 ${resumed}개\n\n앱을 다시 불러옵니다.`);
      location.reload();
    } catch (e) {
      toast('들여오지 못했습니다. 저장 공간이 부족하거나 파일이 손상되었습니다.');
    }
  };

  // ---- 취침 예약 ----
  const SLEEP_CHOICES = [10, 15, 30, 45, 60, 90];
  function sleepText() {
    if (sleepEnd) return '트랙 끝';
    const left = sleepUntil - Date.now();
    return left > 0 ? fmt(left + 999) : '';
  }
  function renderSleepLabel() {
    const text = sleepText();
    $('sleepLabel').textContent = text || '취침';
    $('btnSleep').classList.toggle('on', !!text);
    if ($('sleepMenu').hidden) return;
    $('sleepStatus').textContent = sleepEnd ? '이 트랙이 끝나면 멈춥니다.' : text ? `${text} 뒤에 멈춥니다.` : '설정된 예약이 없습니다.';
  }
  setInterval(renderSleepLabel, 1000);
  function setSleep(minutes, endOfTrack) {
    B.setSleep(minutes * 60000, !!endOfTrack);
    $('sleepMenu').hidden = true;
    toast(endOfTrack ? '이 트랙이 끝나면 멈춥니다.' : minutes ? `${minutes}분 뒤에 멈춥니다.` : '취침 예약을 껐습니다.');
  }
  function openSleep() {
    const box = $('sleepChoices'); box.textContent = '';
    for (const min of SLEEP_CHOICES) {
      const b = el('button', 'chip', min + '분');
      b.onclick = () => setSleep(min);
      box.append(b);
    }
    const end = el('button', 'chip', '이 트랙 끝까지');
    end.onclick = () => setSleep(0, true);
    const custom = el('input', 'chip');
    custom.type = 'number'; custom.inputMode = 'numeric'; custom.placeholder = '직접(분)';
    custom.setAttribute('aria-label', '직접 입력(분)');
    custom.onchange = () => {
      const n = Math.round(Number(custom.value));
      if (n >= 1 && n <= 600) setSleep(n); else toast('1분에서 600분 사이로 입력해 주세요.');
    };
    const off = el('button', 'chip', '끄기');
    off.onclick = () => setSleep(0);
    box.append(end, custom, off);
    $('sleepMenu').hidden = false;
    renderSleepLabel();
  }
  $('btnSleep').onclick = openSleep;
  $('btnInfo').onclick = () => { if (track()) openInfo(track()); };

  function openSheet(mode) {
    if (mode !== sheetMode) { markQuery = $('markSearch').value = ''; markPick = null; }
    sheetMode = mode; renderSheet(); show('sheet');
    const ul = $('sheetList'), li = isMarkSheet() && ul.querySelector('li.on');
    ul.scrollTop = 0;
    // 북마크 리스트는 마지막에 골라 들은 북마크가 맨 위에 오게 연다.
    if (li) ul.scrollTop = li.getBoundingClientRect().top - ul.getBoundingClientRect().top;
    sheetBar();
  }
  // ---- 북마크 리스트 ----
  const isMarkSheet = () => sheetMode === 'marks' || sheetMode === 'collMarks';
  // 거르기: 목록 전체 / 지금 재생 중인 트랙. 지금 트랙이 이 목록에 없으면 단추 없이 전체를 보여 준다.
  function drawMarks(g, none) {
    const ul = $('sheetList'), all = folderMarks(g), t = track(), whole = marks(), q = markQuery.trim();
    const canFilter = all.length > 0 && !!t && g.tracks.some(x => x.uri === t.uri);
    const mine = canFilter ? all.filter(m => sameTrack(t, m)) : [];
    // 메모를 검색하거나 '모든 작품'을 고르면 다른 폴더의 북마크까지 작품별로 묶어 보여 준다.
    const every = !!q || prefs.markFilter === 'every';
    const only = !every && canFilter && prefs.markFilter === 'track';
    const box = $('markFilter');
    box.hidden = !!q || !whole.length;
    box.textContent = '';
    for (const [key, label] of [['all', `전체 ${all.length}`], ...(canFilter ? [['track', `지금 트랙 ${mine.length}`]] : []), ['every', `모든 작품 ${whole.length}`]]) {
      const b = el('button', 'chip' + (key === (every ? 'every' : only ? 'track' : 'all') ? ' on' : ''), label);
      b.onclick = () => { prefs.markFilter = key; savePrefs(); openSheet(sheetMode); };
      box.append(b);
    }
    let groups = [{ items: only ? mine : all }];
    if (every) {
      const hit = q ? L.matcher(q) : null;
      groups = exportGroups(q ? whole.filter(m => hit(m.memo) || hit(m.title) || hit(groupLabel(m.folder))) : whole);
      // ZIP은 이름을 물어봐야 안다. 처음 한 번 읽고 다시 그린다.
      if (whole.some(m => m.folder.startsWith('zip:') && !zipInfo.has(m.folder) && !zipAsked.has(m.folder))) {
        for (const m of whole) zipAsked.add(m.folder);
        locateZips(whole).then(() => { if (!$('sheet').hidden && isMarkSheet()) renderSheet(); });
      }
    }
    if (!markPick && !q) cloudRow(ul, g, true);
    const list = markShown = groups.flatMap(x => x.items);
    $('markTools').hidden = !whole.length;
    $('btnExport').hidden = !all.length || every || !!markPick;
    $('btnImportSheet').hidden = $('btnImportSheet').hidden || every || !!markPick;
    if (every) $('sheetPath').textContent = q ? `'${q}' 검색 결과 ${list.length}개` : '모든 작품의 북마크';
    $('sheetEmpty').textContent = q ? '메모나 트랙 이름에서 찾지 못했습니다.' : only ? '지금 트랙에 저장된 북마크가 없습니다.' : none;
    $('sheetEmpty').hidden = list.length > 0;
    ul.classList.toggle('picking', !!markPick);
    const last = load('lastMark', null);
    let left = markMax;
    for (const x of groups) {
      if (left <= 0) break;
      if (every) ul.append(el('li', 'secTitle pickable', `${lastSeg(x.label)} ${x.items.length}`));
      for (const m of x.items.slice(0, left)) {
        const li = row({ tile: { text: fmt(m.position), cls: 'time' }, name: m.title, memo: m.memo, onTap: () => (markPick ? toggleMarkPick(m, li) : jumpTo(m)) });
        li.classList.toggle('on', !markPick && m.id === last);
        li.dataset.mark = m.id;
        if (markPick) {
          const c = el('span', 'pickMark');
          c.innerHTML = ICONS.check;
          li.append(c);
          li.classList.add('pickable');
          li.classList.toggle('picked', markPick.has(m.id));
        } else {
          onLongPress(li, () => startMarkPick(m));
          li.append(action('more', '북마크 메뉴', () => openMarkMenu(m)));
          swipeToDelete(li, m);
        }
        ul.append(li);
      }
      left -= x.items.length;
    }
    if (list.length > markMax) {
      const li = row({ tile: 'more', name: `북마크 ${list.length - markMax}개 더 보기`, onTap: () => { markMax += 400; const keep = ul.scrollTop; renderSheet(); ul.scrollTop = keep; } });
      li.classList.add('pickable');
      ul.append(li);
    }
    renderMarkPickBar();
  }
  let markQuery = '', markShown = [], markMax = 400; // 북마크가 아주 많아도 화면이 느려지지 않게 400개씩 그린다.
  const zipAsked = new Set();
  let searchTimer = 0;
  $('markSearch').oninput = () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if ($('sheet').hidden || !isMarkSheet()) return;
      markQuery = $('markSearch').value; markMax = 400;
      renderSheet();
      $('sheetList').scrollTop = 0;
    }, 150);
  };
  $('markSearch').onkeydown = e => { if (e.key === 'Enter') $('markSearch').blur(); };

  // ---- 북마크 여러 개 골라 이미지로 내보내거나 삭제 ----
  // 꾹 누르거나 '선택'을 누르면 시작한다. 검색어나 거르기를 바꿔도 고른 것은 남아서 여러 작품에서 모을 수 있다.
  let markPick = null; // 고른 북마크 id: Set
  function redrawMarks() { const keep = $('sheetList').scrollTop; renderSheet(); $('sheetList').scrollTop = keep; }
  function startMarkPick(m) { markPick = new Set(m ? [m.id] : []); redrawMarks(); }
  function stopMarkPick() { markPick = null; redrawMarks(); }
  function toggleMarkPick(m, li) {
    if (markPick.has(m.id)) markPick.delete(m.id); else markPick.add(m.id);
    li.classList.toggle('picked', markPick.has(m.id));
    renderMarkPickBar();
  }
  const pickedAll = () => markShown.length > 0 && markShown.every(m => markPick.has(m.id));
  function renderMarkPickBar() {
    const on = !!markPick && isMarkSheet();
    $('markPickBar').hidden = !on;
    $('markPickOn').hidden = on;
    if (!on) return;
    $('markPickCount').textContent = `${markPick.size}개`;
    $('markPickGo').disabled = $('markPickDelete').disabled = !markPick.size;
    $('markPickAll').textContent = pickedAll() ? '선택 해제' : '모두 선택';
  }
  $('markPickOn').onclick = () => startMarkPick();
  $('markPickCancel').onclick = stopMarkPick;
  $('markPickAll').onclick = () => {
    const off = pickedAll();
    for (const m of markShown) if (off) markPick.delete(m.id); else markPick.add(m.id);
    redrawMarks();
  };
  $('markPickDelete').onclick = () => {
    const gone = marks().filter(m => markPick.has(m.id));
    if (!gone.length) return;
    // 거르기를 바꾸면 고른 것이 화면에 안 보일 수 있어서 함께 알린다.
    const shown = new Set(markShown.map(m => m.id)), unseen = gone.filter(m => !shown.has(m.id)).length;
    if (!confirm(`북마크 ${gone.length}개를 삭제할까요?` + (unseen ? `\n지금 화면에 보이지 않는 ${unseen}개도 함께 삭제됩니다.` : ''))) return;
    save('bookmarks', marks().filter(m => !markPick.has(m.id)));
    stopMarkPick();
    toast(`북마크 ${gone.length}개를 삭제했습니다.`, '되돌리기', () => { save('bookmarks', [...marks(), ...gone]); if (!$('sheet').hidden) renderSheet(); });
  };
  $('markPickGo').onclick = async () => {
    const list = marks().filter(m => markPick.has(m.id));
    if (!list.length) return;
    if (list.length === 1) { openExcerpt(list[0]); return; } // 하나면 글자가 큰 한 장짜리로
    await locateZips(list);
    exporting = { scope: 'picked', list };
    openGuide();
  };
  // 목록을 다시 그린 뒤 오른쪽 스크롤바 길이를 맞춘다. 화면에 붙은 뒤에 재야 해서 한 박자 늦춘다.
  function renderSheet() {
    drawSheet();
    requestAnimationFrame(() => sheetBar());
  }
  function drawSheet() {
    const ul = $('sheetList'); ul.textContent = '';
    if ($('sheetProg')) $('sheetProg').hidden = true;
    $('btnExport').hidden = $('btnImportSheet').hidden = $('btnPlayAll').hidden = $('btnAddAll').hidden = $('btnCollMarks').hidden = $('btnCollMenu').hidden = true;
    $('markFilter').hidden = $('markTools').hidden = $('markPickBar').hidden = true;
    ul.classList.remove('picking');
    if (sheetMode === 'collMarks') {
      const c = sheetColl;
      $('sheetTitle').textContent = '북마크 리스트';
      $('sheetPath').textContent = c.name;
      drawMarks(c, '이 재생목록의 트랙에 저장된 북마크가 없습니다.');
      return;
    }
    if (sheetMode === 'coll') {
      const c = sheetColl, total = c.tracks.reduce((s, t) => s + t.duration, 0);
      $('sheetTitle').textContent = c.name;
      // 재생목록은 아래 막대에 '들은 분량 | 전체 분량'을 보여 주므로 전체 길이를 빼고 쓴다.
      $('sheetPath').textContent = c.playlist ? `트랙 ${c.tracks.length}개` : `트랙 ${c.tracks.length}개 · ${fmt(total)}`;
      $('sheetEmpty').hidden = true;
      $('btnPlayAll').hidden = !c.tracks.length;
      // 재생목록: 손잡이를 끌어 순서를 바꾸고, 휴지통으로 뺀다.
      if (c.playlist) {
        $('btnCollMarks').hidden = $('btnCollMenu').hidden = false;
        if (c.tracks.length > 1) $('sheetPath').textContent += ' · 꾹 눌러 끌어서 순서 변경';
        $('sheetEmpty').textContent = '비어 있는 재생목록입니다.';
        const add = row({ tile: 'plus', name: '트랙 추가', sub: '검색해서 넣기', onTap: () => openPicker(c) });
        add.classList.add('newRow');
        ul.append(add);
        $('sheetEmpty').hidden = c.tracks.length > 0;
        c.tracks.forEach((t, i) => {
          const subText = artist => [artist, fmt(t.duration)].filter(Boolean).join(' · ');
          const li = trackProg(row({ tile: { text: i + 1, cls: 'num' }, thumb: t.uri, name: L.shownName(t), sub: subText(t.artist), onTap: () => playFrom(c, i) }), t);
          // 폴더에서 넣은 트랙은 아티스트를 모르고 들어온다. 태그를 읽어 채우고 재생목록에도 적어 둔다.
          if (!t.artist) tagsOf(t.uri).then(info => {
            const a = info && info.tags.find(x => x.label === '아티스트');
            if (!a || !a.value) return;
            const s = li.querySelector('.sub');
            if (s) s.textContent = subText(a.value);
            rememberArtist(t.uri, a.value);
          });
          li.classList.add('plRow');
          li.append(action('trash', '재생목록에서 빼기', () => removeFromPlaylist(c, i)));
          const grip = el('span', 'grip');
          grip.innerHTML = ICONS.grip;
          grip.setAttribute('aria-label', '끌어서 순서 바꾸기');
          li.append(grip);
          const drop = (from, to) => {
            updatePlaylist(c.playlist, x => { const [m] = x.tracks.splice(from, 1); x.tracks.splice(to, 0, m); });
            renderSheet();
          };
          sortable(li, grip, 'sheetList', drop);
          holdSort(li, 'sheetList', drop);
          if (folder && folder.path === c.path) li.dataset.uri = t.uri;
          if (folder && folder.path === c.path && track() && track().uri === t.uri) li.classList.add('on');
          ul.append(li);
        });
        return;
      }
      $('btnAddAll').hidden = false;
      cloudRow(ul, c);
      c.tracks.forEach((t, i) => {
        const li = trackProg(row({ tile: 'track', thumb: t.uri, name: L.shownName(t), sub: `${L.label(t.artist)} · ${fmt(t.duration)}`, onTap: () => playFrom(c, i) }), t);
        li.append(action('info', '자세히 보기', () => openInfo(t)));
        li.dataset.uri = t.uri;
        if (track() && track().uri === t.uri) li.classList.add('on');
        ul.append(li);
      });
      return;
    }
    if (sheetMode === 'archive') { drawArchive(); return; }
    if (sheetMode === 'favs') {
      // 앨범 즐겨찾기를 위에, 폴더 즐겨찾기를 아래에 둔다. 앨범은 음악 목록을 읽어야 알 수 있다.
      const list = favs(), favSet = albumFavs();
      if (favSet.size && !library && !libDenied) loadLibrary().then(() => { if (!$('sheet').hidden && sheetMode === 'favs') renderSheet(); });
      const albumList = library && favSet.size ? L.albums(library, 'name').filter(a => favSet.has(albumFavKey(a))) : [];
      $('sheetTitle').textContent = '즐겨찾기';
      $('sheetPath').textContent = '';
      $('sheetEmpty').textContent = '앨범아트나 폴더 옆의 별을 누르면 여기에 모입니다.';
      $('sheetEmpty').hidden = list.length + albumList.length > 0 || (favSet.size > 0 && !library && !libDenied);
      if (albumList.length) {
        ul.append(el('li', 'secTitle', `앨범 ${albumList.length}`));
        for (const a of albumList) {
          const li = row({ tile: 'track', thumb: coverUri(a), name: a.name, sub: `${a.artist} · 트랙 ${a.tracks.length}개`, onTap: () => { openCollection(makeCollection('album', a)); collBack = 'favs'; } });
          const star = action('starOn', '즐겨찾기 해제', () => { toggleAlbumFav(a); renderSheet(); });
          star.classList.add('star', 'on');
          li.append(star);
          ul.append(li);
        }
      }
      if (list.length && albumList.length) ul.append(el('li', 'secTitle', `폴더 ${list.length}`));
      for (const f of list) {
        const li = row({ tile: f.zip ? 'zip' : 'folder', name: f.name, sub: f.where, onTap: () => browse(f.path) });
        const star = action('starOn', '즐겨찾기 해제', () => { toggleFav(f); renderSheet(); });
        star.classList.add('star', 'on');
        li.append(star);
        ul.append(li);
      }
      return;
    }
    const files = sheetMode === 'files';
    $('sheetTitle').textContent = files ? '파일 리스트' : '북마크 리스트';
    $('sheetPath').textContent = pathText(folder);
    if (files) {
      $('btnAddAll').hidden = !!folder.playlist;
      folder.tracks.forEach((t, i) => {
        const li = trackProg(row({ tile: { text: i + 1, cls: 'num' }, thumb: t.uri, name: t.title, sub: fmt(t.duration), onTap: () => playFrom(folder, i) }), t);
        li.append(action('info', '자세히 보기', () => openInfo(t)));
        if (i === index) li.classList.add('on');
        ul.append(li);
      });
      $('sheetEmpty').hidden = true;
      return;
    }
    $('btnImportSheet').hidden = false;
    drawMarks(folder, '저장된 북마크가 없습니다.');
  }
  // 재생목록의 북마크는 그 재생목록을 열어 해당 트랙의 위치부터 재생한다.
  function jumpTo(m) {
    const g = marksScope();
    if (!g || !belongsTo(m, g)) { jumpAny(m); return; } // 다른 작품의 북마크
    const i = trackIndexOf(m, g);
    if (i < 0) { alert('파일을 찾을 수 없습니다.'); return; }
    jumpIn(g, i, m);
  }
  async function jumpIn(g, i, m) {
    save('lastMark', m.id);
    if (folder && folder.path === g.path) { const go = B.skipTo(i, m.position); B.play(); show('player'); await go; }
    else await openFolder(g, i, m.position, true);
  }
  // 폴더를 찾아 열고, 없으면 라이브러리에서 그 트랙이 든 앨범을 연다.
  async function jumpAny(m) {
    const at = g => (g ? g.tracks.findIndex(t => sameTrack(t, m)) : -1);
    let g = await (storeMode && !/^(content:|zip)/.test(m.folder) ? realDir(m.folder) : listDir(m.folder)).catch(() => null), i = at(g);
    if (i < 0) {
      const lib = await loadLibrary().catch(() => null), a = lib && L.albums(lib).find(x => at(x) >= 0);
      if (a) { g = makeCollection('album', a); i = at(g); }
    }
    if (i < 0) { toast('파일을 찾을 수 없습니다. 옮기거나 지웠을 수 있어요.'); return; }
    jumpIn(g, i, m);
  }

  $('timeDur').onclick = () => { prefs.showLeft = !prefs.showLeft; savePrefs(); renderProgress(); };
  $('folderTime').onclick = () => { prefs.showFolderLeft = !prefs.showFolderLeft; savePrefs(); renderProgress(); };
  $('btnCollMarks').onclick = () => { if (sheetColl && sheetColl.playlist) openSheet('collMarks'); };
  // 재생목록 메뉴(이름 바꾸기, 순서 변경, 삭제)는 목록의 … 버튼과 재생목록 안의 위쪽 바에 있다.
  $('btnCollMenu').innerHTML = ICONS.more;
  $('btnCollMenu').onclick = () => {
    const p = sheetColl && playlists().find(x => x.id === sheetColl.playlist);
    if (p) openPlaylistMenu(p);
  };

  // ---- 오른쪽 스크롤바 ----
  // 목록이 길면 오른쪽 끝에 막대를 띄운다. 스크롤하는 동안 보이고, 잡고 끌면 그 위치로 바로 간다.
  function fastScroll(list, bar) {
    const thumb = bar.firstElementChild;
    let hideTimer = 0, grab = 0, held = null;
    const update = () => {
      const max = list.scrollHeight - list.clientHeight;
      bar.hidden = !list.clientHeight || max < list.clientHeight * 0.5;
      if (bar.hidden) return;
      const h = bar.clientHeight, th = Math.max(36, h * list.clientHeight / list.scrollHeight);
      thumb.style.height = th + 'px';
      thumb.style.top = (max ? list.scrollTop / max : 0) * (h - th) + 'px';
    };
    const flash = () => {
      update();
      bar.classList.add('show');
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => bar.classList.remove('show'), 1500);
    };
    list.addEventListener('scroll', flash, { passive: true });
    const seek = e => {
      const r = bar.getBoundingClientRect(), th = thumb.offsetHeight;
      const ratio = Math.min(1, Math.max(0, (e.clientY - r.top - grab) / Math.max(1, r.height - th)));
      list.scrollTop = ratio * (list.scrollHeight - list.clientHeight);
    };
    bar.addEventListener('pointerdown', e => {
      if (e.button > 0) return;
      e.preventDefault(); e.stopPropagation();
      const t = thumb.getBoundingClientRect();
      grab = e.clientY >= t.top && e.clientY <= t.bottom ? e.clientY - t.top : t.height / 2;
      held = e.pointerId;
      try { bar.setPointerCapture(e.pointerId); } catch { /* 이미 끝난 터치 */ }
      bar.classList.add('drag');
      seek(e);
    });
    bar.addEventListener('pointermove', e => { if (e.pointerId === held) seek(e); });
    const end = e => { if (e.pointerId !== held) return; held = null; bar.classList.remove('drag'); flash(); };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    new ResizeObserver(update).observe(list);
    return update;
  }
  const sheetBar = fastScroll($('sheetList'), $('sheetScroll'));
  const pickScrollBar = fastScroll($('pickList'), $('pickScroll'));

  // ---- 북마크 입력 ----
  // 정확한 시각은 markMs에 ms로 들고 있고, 칸에는 0.1초까지 보여 준다. 칸을 직접 고치면 고친 값을 쓴다.
  let markMs = 0;
  const markLimit = () => (editing ? editing.duration : track() && track().duration) || Infinity;
  function setMarkMs(ms) {
    markMs = Math.round(Math.max(0, Math.min(markLimit(), ms)));
    $('markTime').value = fmtFine(markMs);
    $('markError').hidden = true;
  }
  const markValue = () => ($('markTime').value === fmtFine(markMs) ? markMs : parseTime($('markTime').value));
  for (const b of $('markSteps').querySelectorAll('[data-step]')) b.onclick = () => {
    setMarkMs((markValue() ?? markMs) + Number(b.dataset.step));
  };
  // 찍을 자리부터 바로 들어 본다.
  $('markListen').onclick = () => {
    const ms = markValue();
    if (ms === null || ms > markLimit()) { $('markError').hidden = false; return; }
    position = ms; positionAt = performance.now(); B.seekTo(ms); B.play();
  };
  function openDialog(m) {
    const now = livePosition();
    editing = m || null;
    const t = track();
    $('dialogTitle').textContent = m ? '북마크 수정' : '북마크 추가';
    $('dialogFile').textContent = m ? m.title : t.title;
    setMarkMs(m ? m.position : now);
    $('markListen').hidden = !!m && (!folder || trackIndexOf(m) !== index); // 다른 트랙의 북마크는 지금 듣는 것을 끊지 않는다
    $('markMemo').value = m ? m.memo : '';
    clearSpell();
    $('markError').hidden = true;
    $('dialog').hidden = false;
  }
  $('markTime').oninput = () => { $('markError').hidden = true; };
  // ---- 메모 띄어쓰기 고치기 ----
  // 누르면 설명이나 목록 없이 바로 고친다. spell.js가 기기 안에서 하고 메모를 밖으로 보내지 않는다. 되돌리기로 원래 글을 살린다.
  let memoBefore = null;
  function clearSpell(note) { $('spellNote').textContent = typeof note === 'string' ? note : ''; $('spellUndo').hidden = true; }
  $('markSpell').onclick = async () => {
    const memo = $('markMemo').value;
    if (!memo.trim()) { clearSpell('메모를 먼저 입력해 주세요.'); return; }
    clearSpell('고치는 중…');
    $('markSpell').disabled = true;
    const r = await Spell.space(memo).finally(() => { $('markSpell').disabled = false; });
    if ($('dialog').hidden || $('markMemo').value !== memo) return; // 그사이 창을 닫았거나 글을 고쳤으면 덮어쓰지 않는다
    if (r.text === memo) { clearSpell('고칠 곳을 찾지 못했습니다.'); return; }
    memoBefore = memo;
    $('markMemo').value = r.text;
    clearSpell(`${r.count}곳 고침`);
    $('spellUndo').hidden = false;
  };
  $('spellUndo').onclick = () => { $('markMemo').value = memoBefore; clearSpell('되돌렸습니다.'); };
  $('markMemo').oninput = clearSpell;
  $('markCancel').onclick = () => { $('dialog').hidden = true; };
  $('markForm').onsubmit = e => {
    e.preventDefault();
    const ref = editing ? (g => g && g.tracks[trackIndexOf(editing, g)])(marksScope()) : track();
    const ms = markValue();
    if (ms === null || (ref && ms > ref.duration)) { $('markError').hidden = false; return; }
    const all = marks(), memo = $('markMemo').value.trim();
    if (editing) {
      const m = all.find(x => x.id === editing.id);
      if (m) { m.position = ms; m.memo = memo; }
    } else {
      all.push({ id: Date.now() + '-' + Math.random().toString(36).slice(2, 7), folder: ref.dir || folder.path, uri: ref.uri, title: ref.title, position: ms, memo, duration: ref.duration });
    }
    save('bookmarks', all);
    $('dialog').hidden = true;
    if (!editing) suggestBackup();
    if (!$('sheet').hidden) renderSheet();
    renderDial();
  };

  // ---- 설정 ----
  const SKIP_CHOICES = [5, 10, 15, 20, 30, 60];
  const EQ_PRESETS = {
    '기본': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    '음성·강의': [-6, -4, -2, 0, 2, 4, 4, 2, 0, -2],
    '저음 강화': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    '고음 강화': [0, 0, 0, 0, 0, 1, 3, 4, 5, 6],
    '보컬': [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
    '록': [4, 3, 2, 0, -1, 0, 2, 3, 4, 4],
    '팝': [-1, 0, 2, 3, 3, 1, 0, 0, 1, 2],
    '재즈': [3, 2, 0, 1, -1, -1, 0, 1, 2, 3],
    '클래식': [3, 2, 1, 0, 0, 0, -1, 0, 2, 3],
  };
  const EQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];
  const EQ_RANGE = 12;
  const prefs = { gestures: true, skipBack: 10, skipFwd: 10, eqOn: false, eqPreset: '기본', eqGains: EQ_PRESETS['기본'].slice(), ...load('prefs', {}) };
  let settingsFrom = 'folders';

  function savePrefs() { save('prefs', prefs); }
  function applySkipLabels() {
    $('btnBack10').querySelector('b').textContent = prefs.skipBack;
    $('btnFwd10').querySelector('b').textContent = prefs.skipFwd;
    $('btnBack10').setAttribute('aria-label', prefs.skipBack + '초 뒤로');
    $('btnFwd10').setAttribute('aria-label', prefs.skipFwd + '초 앞으로');
  }
  function renderSkip(key, chipsId, valueId) {
    const box = $(chipsId), value = prefs[key];
    box.textContent = '';
    $(valueId).textContent = value + '초';
    for (const s of SKIP_CHOICES) {
      const b = el('button', 'chip' + (s === value ? ' on' : ''), s);
      b.onclick = () => setSkip(key, s, chipsId, valueId);
      box.append(b);
    }
    const custom = el('input', 'chip' + (SKIP_CHOICES.includes(value) ? '' : ' on'));
    custom.type = 'number'; custom.inputMode = 'numeric'; custom.min = 1; custom.max = 600;
    custom.placeholder = '직접';
    custom.setAttribute('aria-label', '직접 입력(초)');
    if (!SKIP_CHOICES.includes(value)) custom.value = value;
    custom.onchange = () => {
      const n = Math.round(Number(custom.value));
      if (n >= 1 && n <= 600) setSkip(key, n, chipsId, valueId);
      else { toast('1초에서 600초 사이로 입력해 주세요.'); renderSkip(key, chipsId, valueId); }
    };
    box.append(custom);
  }
  function setSkip(key, value, chipsId, valueId) {
    prefs[key] = value;
    savePrefs(); applySkipLabels(); renderSkip(key, chipsId, valueId); syncWidget();
  }
  // 홈 화면 위젯이 앱과 같은 테마 색과 건너뛰기 초를 쓰게 한다.
  function syncWidget() {
    if (B.widgetPrefs) B.widgetPrefs({ theme: prefs.theme, back: prefs.skipBack, fwd: prefs.skipFwd }).catch(() => {});
  }
  // 홈 화면에 놓을 위젯을 디자인별로 고른다(Android). LP는 레코드만, 다이얼은 다이얼만 나온다.
  const WIDGETS = [['lp', 'LP'], ['glow', '스노우볼'], ['dial', '다이얼'], ['small', '기본 1x1'], ['square', '기본 2x2'], ['wide', '기본 4x1'], ['large', '기본 4x2']];
  if (B.pinWidget) {
    $('widgetSec').hidden = $('widgetPanel').hidden = false;
    for (const [kind, name] of WIDGETS) {
      const b = el('button', 'chip', name);
      b.onclick = () => B.pinWidget(kind).catch(() => false).then(ok => { if (!ok) toast('홈 화면을 길게 눌러 위젯 목록에서 추가해 주세요.'); });
      $('widgetChips').append(b);
    }
  }
  // 위젯에서 누른 북마크를 가져와 합치고, 위젯의 재생 버튼으로 열렸으면 재생한다.
  async function takeWidget() {
    if (!B.takeWidget) return;
    const r = await B.takeWidget().catch(() => null);
    if (!r) return;
    const list = r.marks || [];
    if (list.length) {
      const all = marks();
      for (const w of list) {
        const t = folder && folder.tracks.find(x => x.uri === w.uri);
        all.push({
          id: w.at + '-' + Math.random().toString(36).slice(2, 7),
          folder: (t && t.dir) || w.folder || (folder && folder.path) || '',
          uri: w.uri, title: (t && t.title) || w.title, position: w.position, memo: '',
          duration: (t && t.duration) || w.duration || 0,
        });
      }
      save('bookmarks', all);
      toast(`위젯·알림창에서 추가한 북마크 ${list.length}개를 저장했습니다.`);
      if (!$('sheet').hidden) renderSheet();
    }
    if (r.search) searchOpen = true;
    if (r.play && folder && !playing) B.play();
    // 알림·퀵패널의 미디어 카드로 열었으면 재생 화면으로 간다.
    if (r.player && folder) {
      for (const id of ['guideMenu', 'excerptMenu', 'recapMenu', 'markMenu', 'sleepMenu', 'exportMenu', 'info', 'licenses', 'itemMenu', 'tagEditor', 'speedMenu', 'coverMenu', 'cloudMenu']) if (!$(id).hidden) closeBottom(id);
      $('dialog').hidden = $('nameDialog').hidden = true;
      show('player');
    }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && uiReady) { takeWidget(); autoBackup(); } });
  if (B.onMarksAdded) B.onMarksAdded(() => { if (uiReady && !document.hidden) takeWidget(); }); // 앱을 켜 둔 채 알림창에서 눌렀을 때
  window.addEventListener('daaLaunch', () => { if (uiReady) takeWidget(); });

  function applyEq() {
    B.setEq(prefs.eqOn, prefs.eqGains).catch(() => {});
    $('eqToggle').classList.toggle('on', prefs.eqOn);
    $('eqToggle').setAttribute('aria-checked', prefs.eqOn);
    $('eqPanel').classList.toggle('off', !prefs.eqOn);
    savePrefs();
  }
  function renderEqPresets() {
    const box = $('eqPresets'); box.textContent = '';
    for (const name of [...Object.keys(EQ_PRESETS), ...(prefs.eqPreset === '사용자' ? ['사용자'] : [])]) {
      const b = el('button', 'chip' + (name === prefs.eqPreset ? ' on' : ''), name);
      b.onclick = () => {
        if (name === '사용자' || !prefs.eqOn) return;
        prefs.eqPreset = name; prefs.eqGains = EQ_PRESETS[name].slice();
        renderEq();
      };
      box.append(b);
    }
  }
  function drawBand(i) {
    const band = $('eqBands').children[i], g = prefs.eqGains[i];
    const top = (EQ_RANGE - g) / (EQ_RANGE * 2) * 100;
    band.querySelector('.db').textContent = g > 0 ? '+' + g : g;
    band.querySelector('.knob').style.top = top + '%';
    const fill = band.querySelector('.fill');
    fill.style.top = Math.min(top, 50) + '%';
    fill.style.height = Math.abs(top - 50) + '%';
  }
  function renderEq() {
    const box = $('eqBands');
    if (!box.children.length) {
      EQ_LABELS.forEach((label, i) => {
        const band = el('div', 'band');
        band.append(el('div', 'db'));
        const track = el('div', 'track');
        track.append(el('div', 'fill'), el('div', 'knob'));
        band.append(track, el('div', 'hz', label));
        const move = e => {
          const r = track.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
          const g = Math.round(EQ_RANGE - ratio * EQ_RANGE * 2);
          if (g === prefs.eqGains[i]) return;
          prefs.eqGains[i] = g;
          if (prefs.eqPreset !== '사용자') { prefs.eqPreset = '사용자'; renderEqPresets(); }
          drawBand(i);
          applyEq();
        };
        // 꺼져 있으면 막대를 건드려도 아무 일도 하지 않는다. (스위치로 켠 뒤에 조절)
        band.onpointerdown = e => { if (!prefs.eqOn) return; band.setPointerCapture(e.pointerId); move(e); };
        band.onpointermove = e => { if (band.hasPointerCapture(e.pointerId)) move(e); };
        box.append(band);
      });
    }
    EQ_LABELS.forEach((_, i) => drawBand(i));
    renderEqPresets();
    applyEq();
  }
  function openSettings() {
    settingsFrom = $('player').hidden ? 'folders' : 'player';
    renderSkip('skipBack', 'skipBackChips', 'skipBackValue');
    renderSkip('skipFwd', 'skipFwdChips', 'skipFwdValue');
    renderEq();
    renderAuto();
    renderCloud();
    $('gestureToggle').classList.toggle('on', prefs.gestures);
    show('settings');
  }
  function closeSettings() { document.activeElement && document.activeElement.blur(); show(settingsFrom); }
  $('btnSettings').onclick = openSettings;
  $('btnLicenses').onclick = () => { $('licensesText').textContent = window.LICENSES; $('licenses').hidden = false; };
  $('btnSettings2').onclick = openSettings;
  $('btnSettingsClose').onclick = closeSettings;
  $('eqToggle').onclick = () => { prefs.eqOn = !prefs.eqOn; applyEq(); };
  $('gestureToggle').onclick = () => {
    prefs.gestures = !prefs.gestures;
    savePrefs();
    $('gestureToggle').classList.toggle('on', prefs.gestures);
  };
  $('eqReset').onclick = () => { if (!prefs.eqOn) return; prefs.eqPreset = '기본'; prefs.eqGains = EQ_PRESETS['기본'].slice(); renderEq(); };
  applySkipLabels();
  applyEq();

  // ---- 색상 테마 ----
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const THEMES = {
    white: { name: '화이트', bg: '#ffffff' }, black: { name: '블랙', bg: '#000000', dark: true },
    pink: { name: '핑크', bg: '#FFD6E7' }, blue: { name: '연블루', bg: '#eaf3fc' },
  };
  // 잠깐 있던 'CD' 색상 테마는 형태 설정으로 옮겼다.
  if (prefs.theme === 'cd') { prefs.theme = 'blue'; prefs.artShape = 'lp'; }
  if (prefs.artShape === 'cd') prefs.artShape = 'lp'; // CD 형태는 없앴다
  // ---- 디자인 테마: 기본(네모) / LP(턴테이블) / 다이얼 / 회전목마. 색상 테마와 따로 고른다. LP는 재생 중에만 돈다. ----
  const ART_SHAPES = [['square', '기본'], ['lp', 'LP'], ['dial', '다이얼'], ['carousel', '회전목마']];
  // 이북리더기 화면: 전자잉크 기기에서만 설정이 보이고, 끄지 않으면 켜져 있다. 일반 폰에서는 백업을 들여와도 켜지지 않는다(기기는 네이티브가 제조사를, 새 WebView는 화면이 느린지를 알려 준다).
  let einkDevice = matchMedia('(update: slow)').matches || matchMedia('(monochrome)').matches;
  const einkOn = () => einkDevice && prefs.eink !== false;
  const still = () => reduceMotion.matches || einkOn();
  // 지금 실제로 보여 줄 디자인 테마. 고른 값(prefs.artShape)은 그대로 둔다.
  const shapeNow = () => (einkOn() || (prefs.artShape === 'carousel' && window.__noCarousel) ? 'square' : prefs.artShape);
  function renderEink() {
    document.documentElement.classList.toggle('eink', einkOn());
    $('einkToggle').classList.toggle('on', einkOn());
    $('einkBox').hidden = !einkDevice;
    $('themeBox').hidden = einkOn();
    setArtShape(prefs.artShape);
    setTheme(prefs.theme);
    moveDirs(playing);
    renderCarousel();
  }
  $('einkToggle').onclick = () => { prefs.eink = !einkOn(); savePrefs(); renderEink(); };
  function setArtShape(wanted) {
    const key = ART_SHAPES.some(s => s[0] === wanted) ? wanted : 'square';
    prefs.artShape = key;
    savePrefs();
    document.documentElement.dataset.art = shapeNow();
    for (const b of $('artShapeChips').children) b.classList.toggle('on', b.dataset.shape === key);
    renderDial();
  }
  const dialTall = matchMedia('(min-height: 561px)');
  const dialOn = () => shapeNow() === 'dial' && dialTall.matches && !$('player').hidden;
  // 회전목마: 앨범아트가 담긴 스노우볼 둘레를 말이 돈다(carousel.js). 이 테마를 처음 켤 때 준비하고, 재생 화면이 보일 때만 움직인다.
  const carouselTall = matchMedia('(min-height: 641px)');
  let carousel = null;
  function renderCarousel() {
    const on = shapeNow() === 'carousel' && carouselTall.matches && !$('player').hidden && !document.hidden;
    if (!carousel && on) carousel = Carousel.create($('carousel')) || { update() {}, redraw() {}, drag() {} };
    if (carousel) carousel.update({ on, playing: playing && !still(), theme: prefs.theme, art: $('art').hidden ? '' : $('art').src, hide: prefs.hideArt });
  }
  document.addEventListener('visibilitychange', renderCarousel);
  new MutationObserver(renderCarousel).observe($('player'), { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(renderCarousel).observe($('art'), { attributes: true, attributeFilter: ['src', 'hidden'] });
  new ResizeObserver(() => { renderCarousel(); if (carousel) carousel.redraw(); }).observe($('carousel'));
  // 파형은 네이티브가 트랙의 여러 지점에서 소리 크기를 재어 준다. ZIP 트랙과 iOS·웹은 없어서 고른 눈금으로 나온다.
  function dialWave(t) {
    const text = dial.waves[t.uri];
    if (text) return [...text].map(c => parseInt(c, 36) / 35);
    if (B.scanWave && !dial.asked.has(t.uri)) {
      dial.asked.add(t.uri);
      B.scanWave(t.uri, DIAL_POINTS).then(r => {
        if (!r || !r.levels) { dial.asked.delete(t.uri); return; } // 재는 사이에 다른 트랙으로 넘어갔다.
        dial.waves[t.uri] = r.levels.map(v => Math.round(v * 35).toString(36)).join('');
        const keys = Object.keys(dial.waves);
        for (const k of keys.slice(0, Math.max(0, keys.length - DIAL_KEEP))) delete dial.waves[k];
        try { save('waves', dial.waves); } catch (e) { /* 저장 공간이 모자라면 이번에만 쓴다 */ }
        dial.drawn = '';
        renderDial();
      }, () => {});
    }
    return null;
  }
  function dialMarks(t) {
    const raw = localStorage.getItem('bookmarks');
    if (raw !== dial.raw || t.uri !== dial.uri) {
      dial.raw = raw; dial.uri = t.uri;
      dial.marks = folderMarks().filter(m => trackIndexOf(m) === index);
    }
    return dial.marks;
  }
  // 기본·LP 디자인: 재생 막대 안에 북마크 자리를 점으로 찍는다(다이얼은 파형 바깥에 직접 그린다).
  // 지나온 쪽은 막대가 진하므로 점을 반대 색으로 한다. 가로 자리는 손잡이(15px)가 그 시각에 있을 때의 가운데와 맞춘다.
  function renderSeekMarks(t) {
    const list = t && duration && !$('player').hidden ? dialMarks(t) : [], el = $('trackSeek'), now = el.value / 1000;
    const dots = list.map(m => {
      const f = Math.min(1, m.position / duration);
      return `radial-gradient(circle at calc(7.5px + (100% - 15px) * ${f.toFixed(4)}) 50%, ${f <= now ? 'var(--onSolid)' : 'var(--solid)'} 2px, transparent 2.5px)`;
    }).join(',') || 'none';
    if (dots === dial.seekDots) return;
    dial.seekDots = dots;
    el.style.setProperty('--marks', dots);
  }
  function renderDial() {
    renderCarousel();
    const t = track();
    renderSeekMarks(t);
    if (!t || !dialOn()) return;
    if (!dial.knob) {
      dial.knob = true;
      const css = getComputedStyle($('player')), root = document.documentElement;
      dial.ink = css.getPropertyValue('--ink'); dial.bg = css.getPropertyValue('--dialBg');
      window.Dial.knob($('dialKnob'), root.classList.contains('light'), { pink: [236, 130, 176], blue: [96, 160, 226] }[root.dataset.theme]);
    }
    const held = dial.held !== null, f = held ? dial.held : duration ? position / duration : 0, now = f * duration;
    const list = dialMarks(t), total = folderTotal();
    $('dialFolder').textContent = folder.name;
    const all = dial.heldAll, to = all === null ? null : locate(all * total); // 폴더 막대를 끄는 중이면 옮겨 갈 트랙과 폴더 시간을 보여 준다
    $('dialNo').textContent = `${(to ? to.index : index) + 1} / ${folder.tracks.length}`;
    if (to) { $('trackTitle').textContent = folder.tracks[to.index].title; $('timeCur').textContent = fmt(all * total); $('timeDur').textContent = fmt(total); }
    const past = list.filter(m => m.memo && m.position <= now + 300).pop(), q = $('dialQuote');
    // 5초 동안 보이고 흐려지며 사라진다(배속이면 그만큼 트랙이 더 흐른다). 흐려지는 동안만 잠깐 더 남겨 둔다.
    const age = past ? (now - past.position) / (speed || 1) : Infinity;
    q.hidden = age >= 5800;
    if (!q.hidden) {
      q.firstChild.textContent = past.memo; q.lastChild.textContent = '북마크 ' + fmt(past.position);
      q.classList.toggle('fresh', age < 5000);
    }
    const wave = dialWave(t), o = { f, folder: all !== null ? all : total ? folderPos() / total : null, grab: all !== null, wave, marks: duration ? list.map(m => m.position / duration) : [], acc: dial.acc, ink: dial.ink, bg: dial.bg };
    const key = [t.uri, f.toFixed(4), o.folder === null ? '' : o.folder.toFixed(4), o.grab, !!wave, o.marks.join(), o.acc, o.ink, $('dialRing').clientWidth].join('|');
    if (key === dial.drawn) return;
    dial.drawn = key;
    window.Dial.ring($('dialRing'), o);
  }
  // 파형을 끌면 트랙 안에서, 맨 바깥 줄을 끌면 폴더 전체에서 이동한다. 가운데 손잡이 면은 원래대로 넘기기·닫기 동작을 받는다.
  (function dialDrag() {
    const box = $('dial'); let id = null, all = false;
    const move = e => {
      const was = all ? dial.heldAll : dial.held;
      let f = window.Dial.hit(box, e).f;
      if (was !== null && Math.abs(f - was) > .5) f = was > .5 ? 1 : 0; // 아래쪽 빈 곳을 지나 반대쪽 끝으로 튀지 않게
      if (all) dial.heldAll = f; else { dial.held = f; $('timeCur').textContent = fmt(f * duration); }
      renderDial();
    };
    box.addEventListener('pointerdown', e => {
      const h = window.Dial.hit(box, e);
      if (id !== null || e.button > 0 || !h.inside || h.dist < .325 || h.dist > .56) return;
      all = h.dist > .435;
      if (!(all ? folderTotal() : duration)) return;
      e.stopPropagation();
      id = e.pointerId; dragging = true;
      try { box.setPointerCapture(id); } catch { /* 이미 끝난 터치 */ }
      move(e);
    });
    box.addEventListener('pointermove', e => { if (e.pointerId === id) move(e); });
    const end = (e, go) => {
      if (e.pointerId !== id) return;
      id = null; dragging = false;
      if (all) {
        const p = locate(dial.heldAll * folderTotal());
        dial.heldAll = null;
        if (go && p.index !== index) B.skipTo(p.index, p.position);
        else { $('trackTitle').textContent = track().title; if (go) { position = p.position; B.seekTo(position); } }
      } else if (go) { position = dial.held * duration; B.seekTo(position); }
      dial.held = null;
      renderProgress();
    };
    box.addEventListener('pointerup', e => end(e, true));
    box.addEventListener('pointercancel', e => end(e, false));
    $('dialQuote').onclick = () => $('btnMarks').click();
    window.addEventListener('resize', renderDial);
  })();
  for (const [key, name] of ART_SHAPES) {
    const b = el('button', 'chip', name);
    b.dataset.shape = key;
    b.hidden = key === 'carousel' && !!window.__noCarousel;
    b.onclick = () => setArtShape(key);
    $('artShapeChips').append(b);
  }
  setArtShape(prefs.artShape);
  // 앨범아트 숨기기: 남이 화면을 볼 때 표지가 드러나지 않게 흐리게 가린다. 모양은 theme.css의 html.hideArt.
  function setArtHidden(on) {
    prefs.hideArt = !!on;
    savePrefs();
    document.documentElement.classList.toggle('hideArt', prefs.hideArt);
    $('artHideToggle').classList.toggle('on', prefs.hideArt);
    // 알림·잠금화면 카드의 앨범아트도 함께 가린다. PC 프로그램의 브리지에는 아직 없다.
    if (Bridge.setHideArt) Bridge.setHideArt(prefs.hideArt).catch(() => {});
  }
  $('artHideToggle').onclick = () => setArtHidden(!prefs.hideArt);
  setArtHidden(prefs.hideArt);
  // 앨범아트 질감: 재생 화면의 앨범아트에 얹는 입자·빛·그늘(LP는 광택·소리골). 끄면 원본 그대로 보인다. 모양은 theme.css의 html.noArtFx.
  function setArtFx(on) {
    prefs.artFx = !!on;
    savePrefs();
    document.documentElement.classList.toggle('noArtFx', !prefs.artFx);
    $('artFxToggle').classList.toggle('on', prefs.artFx);
    $('artFxToggle').setAttribute('aria-checked', prefs.artFx);
  }
  $('artFxToggle').onclick = () => setArtFx(!prefs.artFx);
  setArtFx(prefs.artFx !== false);
  // 앨범아트가 없을 때 보여 줄 그림: 음표(기본) 또는 고른 이미지. 고른 이미지는 512px로 줄여 저장한다.
  function renderNoArtChips() {
    const box = $('noArtChips');
    box.textContent = '';
    const add = (label, on, tap) => { const b = el('button', 'chip' + (on ? ' on' : ''), label); b.onclick = tap; box.append(b); return b; };
    add('음표', !noArtImage, () => setNoArtImage(null));
    if (noArtImage) {
      const b = add('', true, () => $('noArtFile').click());
      b.classList.add('noArtPick');
      const img = el('img'); img.alt = ''; img.src = noArtImage;
      b.append(img, document.createTextNode('다른 이미지'));
    } else add('이미지 선택', false, () => $('noArtFile').click());
  }
  function setNoArtImage(url) {
    if (url) save('noArtImage', url); else localStorage.removeItem('noArtImage');
    noArtImage = url;
    renderNoArtChips();
    // 지금 보이는 화면에 바로 반영: 재생 화면은 다시 그리고, 목록 그림은 다시 불러온다.
    currentArt = undefined; setArt(realArt);
    clearThumbs();
    if (!$('folders').hidden && browsing) renderBrowser();
  }
  $('noArtFile').onchange = async () => {
    const file = $('noArtFile').files[0];
    $('noArtFile').value = '';
    if (!file) return;
    const src = URL.createObjectURL(file);
    const img = await loadImage(src);
    URL.revokeObjectURL(src);
    if (!img) { toast('이 이미지는 열 수 없습니다.'); return; }
    const n = 512, c = document.createElement('canvas');
    c.width = c.height = n;
    const k = Math.max(n / img.naturalWidth, n / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
    c.getContext('2d').drawImage(img, (n - w) / 2, (n - h) / 2, w, h); // 가운데를 정사각형으로 자른다.
    try { setNoArtImage(c.toDataURL('image/jpeg', .86)); } catch { toast('이미지를 저장할 공간이 부족합니다.'); }
  };
  renderNoArtChips();
  function setTheme(wanted) {
    const key = THEMES[wanted] ? wanted : 'black', shown = einkOn() ? 'white' : key, theme = THEMES[shown];
    prefs.theme = key;
    savePrefs();
    document.documentElement.dataset.theme = shown;
    document.documentElement.classList.toggle('light', !theme.dark);
    tellTheme();
    dial.knob = false; setDialColor();
    syncWidget();
    for (const b of $('themeChips').children) b.classList.toggle('on', b.dataset.theme === key);
  }
  for (const [key, theme] of Object.entries(THEMES)) {
    const b = el('button', 'chip themeChip', theme.name);
    b.dataset.theme = key;
    b.style.setProperty('--swatch', theme.bg);
    b.onclick = () => setTheme(key);
    $('themeChips').append(b);
  }
  renderEink();

  // ---- 조작 ----
  $('btnUp').onclick = () => { if (browsing && browsing.parent != null) browse(browsing.parent); };
  $('btnResume').onclick = () => openFolder(browsing, undefined, undefined, true);
  $('mini').onclick = () => show('player');
  // 작은 재생 막대와 알림창 카드의 이동은 재생 화면의 건너뛰기 설정과 따로 늘 30초다.
  const MINI_SKIP = 30000;
  const miniSkip = by => e => {
    e.stopPropagation();
    if (!folder) return;
    const to = Math.max(0, position + by);
    position = duration > 0 ? Math.min(to, duration) : to;
    B.seekTo(position); renderProgress();
  };
  $('miniBack').onclick = miniSkip(-MINI_SKIP);
  $('miniFwd').onclick = miniSkip(MINI_SKIP);
  $('miniPlay').onclick = e => { e.stopPropagation(); playing ? B.pause() : B.play(); };
  B.onZipBusy(() => {
    if (!listingLoud) return;
    clearTimeout(busyTimer);
    busyTimer = setTimeout(() => { if (listingLoud) $('busy').hidden = false; }, 250);
  });
  // 배속 창: 슬라이더를 좌우로 끌어 0.05 단위로 조정, -/+ 버튼, 자주 쓰는 배속 버튼
  const SPEED_PRESETS = [1, 1.5, 2];
  const presetText = v => (Number.isInteger(v) ? v.toFixed(1) : String(v)) + 'x';
  function setSpeedTo(v) {
    v = roundSpeed(Math.min(SPEED_MAX, Math.max(SPEED_MIN, v)));
    renderSpeedMenu(v);
    $('btnSpeed').textContent = speedText(v);
    $('btnSpeed').classList.toggle('on', v !== 1);
    if (v !== speed) { speed = v; B.setSpeed(v); }
  }
  function renderSpeedMenu(v) {
    if (v === undefined) v = speed;
    const s = $('speedSlider');
    s.value = v;
    s.style.setProperty('--p', (v - SPEED_MIN) / (SPEED_MAX - SPEED_MIN) * 100 + '%');
    $('speedValue').textContent = v.toFixed(2).replace(/0$/, '') + 'x';
    for (const b of $('speedPresets').children) b.classList.toggle('on', Number(b.dataset.v) === v);
  }
  for (const v of SPEED_PRESETS) {
    const b = el('button', 'chip', presetText(v));
    b.dataset.v = v;
    b.onclick = () => setSpeedTo(v);
    $('speedPresets').append(b);
  }
  $('speedSlider').addEventListener('input', () => setSpeedTo(Number($('speedSlider').value)));
  $('speedDown').onclick = () => setSpeedTo(speed - SPEED_STEP);
  $('speedUp').onclick = () => setSpeedTo(speed + SPEED_STEP);
  $('btnSpeed').onclick = () => { renderSpeedMenu(); $('speedMenu').hidden = false; };
  $('btnBack').onclick = () => toList();
  $('btnPlayAll').onclick = () => { if (sheetColl.tracks.length) openFolder(sheetColl, undefined, undefined, true); };
  // 앨범·폴더 전체를 재생목록에 넣는다.
  $('btnAddAll').onclick = () => {
    const g = sheetMode === 'coll' ? sheetColl : folder;
    if (g && g.tracks.length) addToPlaylist(g.tracks.map(t => snapTrack(t, g)));
  };
  $('btnFiles').onclick = () => openSheet('files');
  $('btnMarks').onclick = () => openSheet('marks');
  $('btnSheetClose').onclick = closeSheet;
  $('btnFavs').onclick = () => openSheet('favs');
  $('btnAddMark').onclick = () => openDialog();
  $('btnPlay').onclick = () => (playing ? B.pause() : B.play());
  const seekBack = () => { position = Math.max(0, position - prefs.skipBack * 1000); B.seekTo(position); };
  const seekForward = () => { position = Math.min(duration, position + prefs.skipFwd * 1000); B.seekTo(position); };
  const prevTrack = () => { if (index > 0) B.skipTo(index - 1, 0); else B.seekTo(0); };
  const nextTrack = () => {
    if (index < folder.tracks.length - 1) B.skipTo(index + 1, 0);
    else if (repeatMode === 'all' && folder.tracks.length > 1) B.skipTo(0, 0);
  };

  // ---- 반복 모드 ----
  // 버튼을 누를 때마다 순서대로 → 전체 반복 → 한 곡 반복 → 한 곡만 재생 순으로 바뀐다.
  const LOOP = 'M17 3l3 3-3 3M4 11V9a3 3 0 0 1 3-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 0 1-3 3H4';
  const REPEAT = {
    off: { label: '순서대로', icon: 'M4 12h14M14 7l5 5-5 5', toast: '목록 끝까지 차례로 재생합니다.' },
    all: { label: '전체 반복', icon: LOOP, toast: '목록 전체를 반복합니다.' },
    one: { label: '한 트랙 반복', icon: LOOP, toast: '지금 트랙을 반복합니다.' },
    single: { label: '한 트랙만', icon: 'M4 12h11M11 7l5 5-5 5M20 6v12', toast: '지금 트랙만 듣고 멈춥니다.' },
  };
  const REPEAT_ORDER = ['off', 'all', 'one', 'single'];
  let repeatMode = REPEAT[prefs.repeat] ? prefs.repeat : 'off';
  function renderRepeat() {
    const r = REPEAT[repeatMode];
    $('repeatLabel').textContent = r.label;
    $('repeatIcon').setAttribute('d', r.icon);
    $('btnRepeat').classList.toggle('on', repeatMode !== 'off');
  }
  // 재생 서비스에 알린다. 목록을 새로 넣을 때마다 다시 보낸다.
  function sendRepeat() { if (B.setRepeat && folder) B.setRepeat(repeatMode).catch(() => {}); }
  $('btnRepeat').onclick = () => {
    repeatMode = REPEAT_ORDER[(REPEAT_ORDER.indexOf(repeatMode) + 1) % REPEAT_ORDER.length];
    prefs.repeat = repeatMode;
    savePrefs();
    renderRepeat();
    sendRepeat();
    toast(REPEAT[repeatMode].toast);
  };
  renderRepeat();
  $('btnPrev').onclick = prevTrack;
  $('btnNext').onclick = nextTrack;
  $('btnBack10').onclick = seekBack;
  $('btnFwd10').onclick = seekForward;

  // ---- 터치 동작 ----
  const thumbEl = document.querySelector('.thumb');
  function animateTo(node, transform, done) {
    node.classList.add('snap');
    node.style.transform = transform;
    setTimeout(() => {
      node.classList.remove('snap');
      if (done) done();
    }, 200);
  }
  function showHint(text, side) {
    const h = $('gestureHint');
    h.hidden = true;
    h.className = 'gestureHint' + (side ? ' ' + side : '');
    h.textContent = text;
    void h.offsetWidth; // 같은 힌트를 연달아 띄워도 애니메이션이 다시 돌게 한다.
    h.hidden = false;
    clearTimeout(showHint.timer);
    showHint.timer = setTimeout(() => { h.hidden = true; }, 700);
  }
  // 한 번 터치는 두 번 터치인지 잠깐 기다린다. 건너뛴 직후의 터치는 바로 이어서 건너뛴다.
  const DOUBLE_TAP_MS = 260, KEEP_SKIPPING_MS = 700;
  let tapTimer = 0, lastTapSide = null, lastSkipAt = 0;
  function skipBySide(side) {
    if (side === 'left') { seekBack(); showHint(`-${prefs.skipBack}초`, 'left'); }
    else { seekForward(); showHint(`+${prefs.skipFwd}초`, 'right'); }
    lastSkipAt = performance.now();
  }
  function artTap(e) {
    const r = $('player').getBoundingClientRect();
    const side = e.clientX - r.left < r.width / 2 ? 'left' : 'right';
    if (performance.now() - lastSkipAt < KEEP_SKIPPING_MS && side === lastTapSide) { skipBySide(side); return; }
    if (tapTimer && side === lastTapSide) {
      clearTimeout(tapTimer); tapTimer = 0;
      skipBySide(side);
      return;
    }
    clearTimeout(tapTimer);
    lastTapSide = side;
    tapTimer = setTimeout(() => {
      tapTimer = 0;
      showHint(playing ? '일시정지' : '재생');
      $('btnPlay').click();
    }, DOUBLE_TAP_MS);
  }
  const onLastTrack = () => index >= folder.tracks.length - 1 && !(repeatMode === 'all' && folder.tracks.length > 1);
  window.Gesture.drag($('player'), {
    canStart: e => prefs.gestures && !!folder && !e.target.closest('button, input'),
    onMove({ dir, dx, dy }) {
      if (dir === 'x') {
        const stuck = (dx > 0 && index === 0) || (dx < 0 && onLastTrack());
        thumbEl.style.transform = `translateX(${stuck ? dx * 0.25 : dx}px)`;
        if (carousel) carousel.drag(stuck ? dx * 0.25 : dx);
      } else {
        $('player').style.transform = `translateY(${dy > 0 ? dy : dy * 0.25}px)`;
      }
    },
    onEnd({ dir, dx, dy, vx, vy, cancelled }) {
      const width = $('player').clientWidth;
      if (dir === 'x') {
        if (carousel) carousel.drag(null, vx);
        const go = !cancelled && (Math.abs(dx) > width * 0.25 || Math.abs(vx) > 0.6);
        const toNext = dx < 0;
        if (!go || (toNext ? onLastTrack() : index === 0)) { animateTo(thumbEl, '', null); return; }
        animateTo(thumbEl, `translateX(${toNext ? -width : width}px)`, () => {
          (toNext ? nextTrack : prevTrack)();
          thumbEl.style.transform = `translateX(${toNext ? width : -width}px)`;
          void thumbEl.offsetWidth;
          animateTo(thumbEl, '', null);
        });
        return;
      }
      const reset = () => { $('player').style.transform = ''; };
      if (!cancelled && (dy > 120 || vy > 0.7)) { animateTo($('player'), `translateY(${window.innerHeight}px)`, () => { toList().finally(reset); }); return; }
      if (!cancelled && (dy < -90 || vy < -0.7)) { reset(); openSheet('files'); return; }
      animateTo($('player'), '', null);
    },
    onTap: e => { if (e.target.closest('.artWrap')) artTap(e); },
  });

  // 목록 화면은 오른쪽으로 밀면 뒤로 간다.
  function swipeBack(id, canGoBack, goBack) {
    const node = $(id);
    window.Gesture.drag(node, {
      dirs: ['right'],
      canStart: e => prefs.gestures && canGoBack() && !e.target.closest('input, textarea, .band, .chips, .crumbs, .tabs, .fastScroll'),
      onMove: ({ dx }) => { node.style.transform = `translateX(${Math.max(0, dx)}px)`; },
      onEnd({ dx, vx, cancelled }) {
        if (!cancelled && (dx > node.clientWidth * 0.3 || vx > 0.7)) {
          animateTo(node, `translateX(${node.clientWidth}px)`, () => { goBack(); node.style.transform = ''; });
        } else animateTo(node, '', null);
      },
    });
  }
  // 목록 화면을 좌우로 밀면 탭을 차례로 바꾼다. 끝에서 밀면 처음 탭으로 돌아간다(기록 ↔ 재생목록).
  // 폴더 탭에서 하위 폴더에 있을 때 오른쪽으로 밀면 상위 폴더로 간다. 기록의 달력 위에서 밀면 달을 넘긴다.
  // 캐러셀: 지금 내용을 dir 쪽(-1 왼쪽, 1 오른쪽)으로 밀어내고, 바뀐 내용을 반대쪽에서 들여온다.
  // from: 손가락으로 끌던 위치에서 이어서 나간다. change가 프로미스면 끝날 때까지 기다렸다가 들여온다.
  let sliding = false;
  function slide(node, dir, change, from) {
    const w = node.clientWidth || window.innerWidth;
    sliding = true;
    if (from) { node.style.transform = `translateX(${from}px)`; void node.offsetWidth; }
    node.classList.add('glide');
    node.style.transform = `translateX(${dir * w}px)`;
    node.style.opacity = '0';
    setTimeout(() => {
      node.classList.remove('glide');
      const back = () => {
        node.style.transform = `translateX(${-dir * w * 0.5}px)`;
        void node.offsetWidth;
        node.classList.add('glide');
        node.style.transform = '';
        node.style.opacity = '';
        setTimeout(() => { node.classList.remove('glide'); sliding = false; }, 260);
      };
      let r;
      try { r = change(); } catch (e) { r = null; }
      if (r && r.then) Promise.race([r, new Promise(ok => setTimeout(ok, 600))]).catch(() => {}).finally(back); else back();
    }, 170);
  }
  // 끌다가 놓았는데 넘기지 않으면 제자리로 돌아온다.
  function slideBack(node) {
    node.classList.add('glide');
    node.style.transform = '';
    node.style.opacity = '';
    setTimeout(() => node.classList.remove('glide'), 260);
  }
  const tabKeys = () => TABS.map(t => t[0]);
  // 탭 이름을 눌러도 같은 방향으로 미끄러진다.
  function slideTab(key, dir, from) {
    if (key === libTab || sliding) { if (!sliding) setTab(key); return; }
    const keys = tabKeys();
    if (!dir) dir = keys.indexOf(key) > keys.indexOf(libTab) ? -1 : 1;
    slide($('pane'), dir, () => setTab(key), from);
  }
  // 목록 화면을 좌우로 밀면 탭을 차례로 바꾼다. 끝에서 밀면 처음 탭으로 돌아간다(기록 ↔ 재생목록).
  // 폴더 탭에서 하위 폴더에 있을 때 오른쪽으로 밀면 상위 폴더로 간다. 기록의 달력 위에서 밀면 달을 넘긴다.
  function stepTab(step, from) {
    const keys = tabKeys();
    slideTab(keys[(keys.indexOf(libTab) + step + keys.length) % keys.length], step > 0 ? -1 : 1, from);
  }
  (function listSwipe() {
    const pane = $('pane');
    let mode = null, target = null; // mode: up(상위 폴더), month(달력), tab
    window.Gesture.drag($('folders'), {
      dirs: ['left', 'right'],
      canStart: e => {
        if (!prefs.gestures || picking || plPick || sliding || libQuery || e.target.closest('input, textarea, .rail, .tabs, .crumbs, .grip, #mini, #pickBar, #plPickBar, #searchBar, #shelfStage, .histStrip')) return false;
        mode = e.target.closest('#histHero, #calCard') ? 'month' : 'tab';
        return true;
      },
      onStart: () => {
        target = mode === 'month' ? $('histWrap') : pane;
      },
      onMove({ dx }) {
        const w = target.clientWidth;
        if (mode !== 'month') mode = dx > 0 && libTab === 'folder' && !!browsing && browsing.parent != null && !$('browseList').hidden ? 'up' : 'tab';
        // 이번 달에서 다음 달로는 못 가므로 살짝만 끌린다.
        const stuck = mode === 'month' && dx < 0 && $('calNext').disabled;
        const x = stuck ? dx * 0.25 : dx;
        target.style.transform = `translateX(${x}px)`;
        target.style.opacity = String(1 - Math.min(1, Math.abs(x) / w) * 0.5);
      },
      onEnd({ dx, vx, cancelled }) {
        const w = target.clientWidth;
        const go = !cancelled && (Math.abs(dx) > w * 0.25 || (Math.abs(vx) > 0.5 && Math.abs(dx) > 30));
        const dir = dx < 0 ? -1 : 1;
        if (mode === 'month') {
          if (!go || (dir < 0 && $('calNext').disabled)) { slideBack(target); return; }
          slide(target, dir, () => moveMonth(dir < 0 ? 1 : -1), dx);
          return;
        }
        if (!go) { slideBack(target); return; }
        if (mode === 'up') { slide(target, 1, () => browse(browsing.parent), dx); return; }
        stepTab(dir < 0 ? 1 : -1, dx);
      },
    });
  })();

  // ---- 당겨서 새로고침 ----
  // 목록 맨 위에서 아래로 당기면 폴더·라이브러리·태그를 다시 읽는다. 태그를 고친 뒤 앱을 다시 켜지 않아도 된다.
  const PULL_AT = 64;
  function pullToRefresh(node, scrollerOf, refresh) {
    const ind = $('ptr');
    let box = null, sx = 0, sy = 0, pull = 0, active = false, running = false;
    const show = d => {
      ind.hidden = false;
      ind.style.transform = `translateY(${d - 20}px) rotate(${d * 4}deg)`;
      ind.style.opacity = Math.min(1, d / PULL_AT);
      ind.classList.toggle('ready', d >= PULL_AT);
    };
    const hide = () => { ind.hidden = true; ind.classList.remove('spin', 'ready'); };
    node.addEventListener('touchstart', e => {
      box = null;
      if (running || e.touches.length !== 1 || e.target.closest('input, textarea, .grip, .rail, .fastScroll, #mini, #pickBar, .band')) return;
      const b = scrollerOf(e.target);
      if (!b || b.scrollTop > 0) return;
      box = b; active = false; pull = 0;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
    }, { passive: true });
    node.addEventListener('touchmove', e => {
      if (!box) return;
      const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
      if (!active) {
        if (Math.hypot(dx, dy) < 10) return;
        if (dy <= 0 || Math.abs(dx) > dy || box.scrollTop > 0) { box = null; return; }
        active = true;
      }
      pull = Math.max(0, Math.min(130, dy * 0.5));
      show(pull);
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const end = () => {
      if (!box) return;
      box = null;
      if (!active) return;
      active = false;
      if (pull < PULL_AT) { hide(); return; }
      running = true;
      show(PULL_AT);
      ind.classList.add('spin');
      Promise.resolve().then(refresh).catch(() => {}).finally(() => { running = false; hide(); });
    };
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
  }
  function forgetCaches() {
    library = null;
    tagCache.clear();
    clearThumbs();
    heroUri = null;
    $('archiveCovers').dataset.key = '';
  }
  pullToRefresh($('folders'), t => t.closest('#browseList, #libList, #histWrap'), async () => {
    forgetCaches();
    if (libQuery) { await loadLibrary(); renderSearch(); }
    else if (libTab === 'folder') { if (browsing) await refreshBrowser(); else await browse(''); }
    else if (libTab === 'history') { await pullListens(); renderHistory(); }
    else await renderLibrary();
    toast('새로고침했습니다.');
  });
  pullToRefresh($('sheet'), t => t.closest('#sheetList'), async () => {
    forgetCaches();
    if (sheetMode === 'coll' && sheetColl && !sheetColl.playlist && sheetColl.path.startsWith('lib:')) {
      const c = await collectionByPath(sheetColl.path).catch(() => null);
      if (c) sheetColl = c;
    }
    renderSheet();
    toast('새로고침했습니다.');
  });
  swipeBack('sheet', () => true, closeSheet);
  swipeBack('settings', () => true, closeSettings);

  // 북마크는 왼쪽으로 밀면 삭제한다. 되돌리기가 있어서 바로 지운다.
  function swipeToDelete(li, m) {
    window.Gesture.drag(li, {
      dirs: ['left'],
      canStart: () => prefs.gestures,
      onStart: () => li.classList.add('swiping'),
      onMove: ({ dx }) => { li.style.transform = `translateX(${Math.min(0, dx)}px)`; },
      onEnd({ dx, vx, cancelled }) {
        li.classList.remove('swiping');
        if (!cancelled && (dx < -li.clientWidth * 0.4 || vx < -0.8)) {
          animateTo(li, `translateX(${-li.clientWidth}px)`, () => removeMark(m));
        } else animateTo(li, '', null);
      },
    });
  }

  // 미니 플레이어: 좌우로 곡 전환, 위로 재생 화면
  window.Gesture.drag($('mini'), {
    canStart: e => prefs.gestures && !e.target.closest('button'),
    onEnd({ dir, dx, dy, cancelled }) {
      if (cancelled || !folder) return;
      if (dir === 'x' && Math.abs(dx) > 50) (dx < 0 ? nextTrack : prevTrack)();
      if (dir === 'y' && dy < -30) show('player');
    },
  });

  // 배속 버튼은 좌우로 밀어서 0.05씩 세밀하게 바꾼다. (0.5x ~ 2x)
  (function speedDrag() {
    const PX = 9; // 0.05 한 칸에 손가락이 움직이는 거리
    let from = 1, last = 1;
    const btn = $('btnSpeed');
    window.Gesture.drag(btn, {
      dirs: ['left', 'right'],
      canStart: () => prefs.gestures,
      onStart: () => { from = last = speed; btn.classList.add('adjusting'); },
      onMove({ dx }) {
        const v = roundSpeed(Math.min(SPEED_MAX, Math.max(SPEED_MIN, from + Math.trunc(dx / PX) * SPEED_STEP)));
        if (v === last) return;
        last = v;
        btn.textContent = speedText(v);
        btn.classList.toggle('on', v !== 1);
        B.setSpeed(v);
      },
      onEnd() { btn.classList.remove('adjusting'); },
    });
  })();

  // 아래쪽 창은 위쪽을 잡고 내려서 닫는다.
  for (const id of ['info', 'exportMenu', 'guideMenu', 'licenses', 'sleepMenu', 'markMenu', 'excerptMenu', 'recapMenu', 'itemMenu', 'tagEditor', 'speedMenu', 'pickMenu', 'coverMenu', 'cloudMenu']) {
    const panel = $(id).querySelector('.infoPanel');
    window.Gesture.drag(panel, {
      dirs: ['down'],
      canStart: e => !!e.target.closest('.infoHead') && !e.target.closest('button'),
      onMove: ({ dy }) => { panel.style.transform = `translateY(${Math.max(0, dy)}px)`; },
      onEnd({ dy, vy, cancelled }) {
        if (!cancelled && (dy > 90 || vy > 0.7)) {
          animateTo(panel, `translateY(${panel.offsetHeight}px)`, () => { closeBottom(id); panel.style.transform = ''; });
        } else animateTo(panel, '', null);
      },
    });
  }

  function bindSeek(el, onCommit, onPreview) {
    el.addEventListener('input', () => { dragging = true; el.style.setProperty('--p', el.value / 10 + '%'); onPreview(el.value / 1000); });
    el.addEventListener('change', () => { dragging = false; onCommit(el.value / 1000); });
  }
  bindSeek($('trackSeek'), r => B.seekTo(r * duration), r => { $('timeCur').textContent = fmt(r * duration); renderSeekMarks(track()); });
  bindSeek($('folderSeek'), r => {
    const p = locate(r * folderTotal());
    if (p.index === index) B.seekTo(p.position); else B.skipTo(p.index, p.position);
  }, r => { $('folderTime').textContent = `${fmt(r * folderTotal())} / ${fmt(folderTotal())}`; });

  // ---- 앨범아트 숨기기(기본): 트랙 소리의 비트마다 음표 원 둘레에 잔물결 ----
  // 네이티브가 트랙 구간(30초씩)을 미리 풀어 비트 시각(ms)을 주면, 재생 위치가 그 시각을 지날 때 물결을 띄운다.
  // 재생 위치를 기준으로 하므로 배속·이동·블루투스 지연과 상관없이 맞는다. 비트를 못 구하면(압축 파일, iOS 등) 일정한 박자로 대신한다.
  const BEAT_WIN = 30000;
  const beat = { uri: null, from: 0, to: 0, times: [], power: [], loading: false, failed: false, raf: 0, pos: 0, at: 0, last: -1, req: 0 };
  const beatOn = () => prefs.hideArt && shapeNow() !== 'lp' && shapeNow() !== 'carousel' && playing && !$('player').hidden && !document.hidden && !!track() && !still();
  function beatLoad(from, len) {
    const uri = beat.uri, req = ++beat.req;
    const done = r => {
      if (req !== beat.req) return;
      beat.loading = false;
      const keep = beat.from <= from && from <= beat.to; // 이어지는 구간이면 붙이고, 아니면(이동) 새로 받는다.
      const cut = beat.pos - 2000;
      const old = keep ? beat.times.map((t, i) => [t, beat.power[i]]).filter(([t]) => t >= cut && t < r.from) : [];
      const add = r.times.map((t, i) => [t, r.power[i]]);
      beat.times = old.concat(add).map(x => x[0]); beat.power = old.concat(add).map(x => x[1]);
      beat.from = keep ? Math.max(beat.from, cut) : r.from; beat.to = Math.max(r.to, from + 1000);
    };
    beat.loading = true;
    if (beat.failed || !B.scanBeats) { done(beatGrid(from, from + len)); return; }
    B.scanBeats(uri, Math.round(from), Math.round(from + len)).then(done, () => { if (req === beat.req) { beat.failed = true; done(beatGrid(from, from + len)); } });
  }
  // 비트를 못 구할 때: 100BPM 둠-칫
  function beatGrid(from, to) {
    const times = [], power = [];
    for (let t = Math.ceil(from / 600) * 600; t <= to; t += 600) { times.push(t); power.push((t / 600) % 2 ? .45 : .85); }
    return { from, to, times, power };
  }
  function beatRipple(p) {
    const box = $('art').parentElement;
    if (box.querySelectorAll('.ripple').length > 5) return;
    const r = el('span', 'ripple');
    r.style.setProperty('--o', (.3 + .4 * p).toFixed(2));
    r.style.setProperty('--s', (1.7 + 1.1 * p).toFixed(2));
    r.style.setProperty('--d', `${(.9 + .5 * p).toFixed(2)}s`);
    r.addEventListener('animationend', () => r.remove());
    box.appendChild(r);
  }
  function beatTick(now) {
    beat.raf = 0;
    if (!beatOn()) { beat.last = -1; return; }
    const t = track();
    if (t.uri !== beat.uri) { beat.uri = t.uri; beat.failed = false; beat.times = []; beat.power = []; beat.from = beat.to = 0; beat.last = -1; beat.req++; beat.loading = false; }
    const pos = beat.pos + (now - beat.at) * speed;
    if (beat.last >= 0 && (pos < beat.last - 80 || pos > beat.last + 1500)) beat.last = -1; // 이동했으면 지난 비트를 한꺼번에 터뜨리지 않는다.
    if (beat.last >= 0) {
      let p = -1;
      for (let i = 0; i < beat.times.length; i++) if (beat.times[i] > beat.last && beat.times[i] <= pos) p = Math.max(p, beat.power[i]);
      if (p >= 0) beatRipple(p);
    }
    beat.last = pos;
    if (!beat.loading && (pos < beat.from || pos > beat.to - 8000)) {
      const ahead = pos >= beat.from && pos <= beat.to;
      beatLoad(ahead ? beat.to : Math.max(0, pos - 200), ahead ? BEAT_WIN : 12000); // 처음·이동 직후는 짧게 받아 빨리 시작한다.
    }
    beat.raf = requestAnimationFrame(beatTick);
  }
  function beatSync() {
    beat.pos = position; beat.at = performance.now();
    if (!beat.raf && beatOn()) beat.raf = requestAnimationFrame(beatTick);
  }

  B.onError(() => toast('이 파일은 재생할 수 없습니다.'));
  B.onState(s => {
    if (uiReady && s.car && s.car !== carSeen) {
      carSeen = s.car;
      const open = searchOpen; searchOpen = false;
      if (s.folder && (!folder || folder.path !== s.folder)) { followCar(s.folder, open); return; }
      if (open) show('player');
    }
    // 목록을 바꾸는 순간 이전 목록의 상태가 늦게 도착해도 새 폴더에 섞이지 않게 한다.
    if (folder && s.uri && (folder.tracks[s.index] || {}).uri !== s.uri) return;
    const changed = s.index !== index;
    sleepUntil = s.sleepLeft > 0 ? Date.now() + s.sleepLeft : 0;
    sleepEnd = !!s.sleepEnd;
    renderSleepLabel();
    index = s.index; position = s.position; playing = s.playing; positionAt = performance.now();
    document.documentElement.classList.toggle('isPlaying', !!playing); // CD 형태: 재생 중에만 돈다.
    if ((!!playing && !still()) !== !!dirTimer) moveDirs(playing);
    renderCarousel();
    if (s.speed && roundSpeed(s.speed) !== speed) {
      speed = roundSpeed(s.speed);
      $('btnSpeed').textContent = speedText(speed);
      $('btnSpeed').classList.toggle('on', speed !== 1);
      if (!$('speedMenu').hidden && document.activeElement !== $('speedSlider')) renderSpeedMenu();
    }
    duration = s.duration > 0 ? s.duration : (track() ? track().duration : 0);
    if (s.duration > 0 && track()) track().duration = s.duration;
    logListen();
    if (changed) {
      renderTrack();
      if (!$('sheet').hidden && (sheetMode === 'files' || isMarkSheet())) {
        renderSheet();
        if (isMarkSheet() && prefs.markFilter === 'track') $('sheetList').scrollTop = 0; // 다른 트랙의 북마크로 바뀌었다.
      }
      if (!$('sheet').hidden && sheetMode === 'coll') markPlaying($('sheetList'));
      if (!$('folders').hidden && browsing) renderBrowser();
      shelfMarkPlaying();
    }
    renderProgress();
    beatSync();
  });

  // 안드로이드 뒤로가기 버튼: 입력창 > 리스트 > 플레이어 > 폴더 순으로 닫고, 마지막엔 앱을 내린다.
  const nativeApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (nativeApp) nativeApp.addListener('backButton', () => {
    if (!$('nameDialog').hidden) { $('nameDialog').hidden = true; return; }
    const open = ['guideMenu', 'recapMenu', 'excerptMenu', 'markMenu', 'sleepMenu', 'licenses', 'info', 'exportMenu', 'itemMenu', 'tagEditor', 'speedMenu', 'pickMenu', 'coverMenu', 'cloudMenu'].find(id => !$(id).hidden);
    if (open) closeBottom(open);
    else if (!$('dialog').hidden) $('dialog').hidden = true;
    else if (!$('settings').hidden) closeSettings();
    else if (markPick) stopMarkPick();
    else if (!$('sheet').hidden) closeSheet();
    else if (!$('player').hidden) $('btnBack').click();
    else if (!$('searchBar').hidden) closeSearch();
    else if (picking) stopPicking();
    else if (plPick) stopPlPick();
    else if (libTab === 'folder' && browsing && browsing.parent != null) browse(browsing.parent);
    else nativeApp.minimizeApp();
  });

  // ---- 시스템 글꼴 ----
  // 삼성 글꼴 설정은 WebView에 적용되지 않아서, 폰이 쓰는 글꼴 파일을 직접 불러온다.
  async function applySystemFont() {
    let name = '';
    try {
      const r = await B.getSystemFonts();
      const faces = r.fonts.map(f => new FontFace('DAA System', `url("${f.url}")`, { weight: f.weight, unicodeRange: f.range || 'U+0-10FFFF' }));
      for (const face of await Promise.all(faces.map(f => f.load()))) document.fonts.add(face);
      if (faces.length) { name = r.name || ''; systemFontLoaded = true; }
    } catch (e) { name = ''; }
    $('appFont').textContent = `적용된 글꼴: ${name || '기기 기본 글꼴'}`;
  }
  applySystemFont();

  // ---- 시작 ----
  function migrateZipUris() {
    const fix = u => (u || '').replace(/^file:.*\/zips\/([0-9a-f]+)\/(\d+\.\w+)$/, 'zipentry://$1/$2');
    save('bookmarks', marks().map(m => ({ ...m, uri: fix(m.uri) })));
    const r = load('resume', {});
    for (const k in r) r[k].uri = fix(r[k].uri);
    save('resume', r);
  }
  async function start(restored) {
    try {
      await openLast();
      if (restored) await restoreUi(savedUi);
    } finally { uiReady = true; rememberUi(); }
    takeWidget();
    sendCar();
    setTimeout(() => surpriseRecap().catch(() => {}), 1200);
    setTimeout(() => autoBackup(), 5000);
  }
  async function openLast() {
    $('access').hidden = true;
    migrateZipUris();
    dropDriveTracks();
    B.requestNotifications().catch(() => {});
    const native = await B.getResume('', []).catch(() => ({}));
    const last = native.lastFolder || load('lastFolder', null);
    if (last) {
      try {
        if (last.startsWith('lib:') || last.startsWith('pl:')) {
          const coll = await collectionByPath(last);
          if (coll) { renderTabs(); await openFolder(coll); return; }
        } else {
          const r = await listDir(last);
          if (r.tracks.length) { browsing = r; if (libTab === 'folder') renderBrowser(); await openFolder(r); return; }
        }
      } catch (e) { /* 폴더가 사라졌으면 맨 위에서 시작한다 */ }
    }
    if (libTab === 'folder') await browse(''); else setTab(libTab);
  }
  // 폴더 고르는 화면(파일 앱)이 없는 기기에서는 네이티브가 이유를 알려 준다.
  const askAccess = () => B.requestAccess().catch(e => { alert(e.message || '폴더를 고르는 화면을 열지 못했습니다.'); return false; });
  async function connectFolder() { if (await askAccess()) { library = null; $('access').hidden = true; start(); } }
  $('btnAccess').onclick = connectFolder;
  $('btnConnect').onclick = async () => { await askAccess(); library = null; browse(''); };
  B.hasAccess().then(({ granted, store, version, restored, eink }) => {
    if (eink && !einkDevice) { einkDevice = true; renderEink(); }
    storeMode = !!store;
    if (B.web) $('btnConnect').textContent = '가져오기';
    $('appVersion').textContent = `DIV AUDIO APP 버전 ${version || ''}`;
    renderTabs();
    if (granted) { start(restored); return; }
    uiReady = true;
    if (libTab !== 'folder') setTab(libTab); else showAccess();
    takeWidget();
  });
})();
