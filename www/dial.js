// 다이얼 테마의 그림: 무광 금속 손잡이(한 번만 그린다)와 그 둘레의 파형 눈금(재생 위치가 바뀔 때 다시 그린다).
(function () {
  const SWEEP = 140; // 눈금은 위를 0도로 -140도~140도. 아래쪽 빈 곳에 이전/다음 버튼이 들어간다.
  const rad = a => (a - 90) * Math.PI / 180;

  // 손잡이: 고운 모래를 뿌려 마감한 짙은 알루미늄. 번쩍이는 줄 대신 왼쪽 위에서 넓게 번지는 빛과 고운 입자로 재질을 낸다.
  // light: 밝은 색상 테마용 은색. tint: 은색에 살짝 섞을 색 [r,g,b]
  function knob(cv, light_, tint) {
    const x = cv.getContext('2d', { willReadFrequently: true }), R = cv.width / 2, B = R * .925, light = -2.2;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, cv.width, cv.height);
    x.translate(R, R);
    const disc = r => { x.beginPath(); x.arc(0, 0, r, 0, 7); };
    // 옆면의 톱니
    disc(R - 1); x.fillStyle = light_ ? (tint ? `rgb(${tint.map(c => Math.round(c * .3 + 138))})` : '#b9bcc3') : '#101113'; x.fill();
    const n = 168;
    for (let i = 0; i < n; i++) {
      const a = i / n * 2 * Math.PI, lit = .5 + .5 * Math.cos(a - light), v = light_ ? 196 + 56 * lit * lit : 34 + 62 * lit * lit;
      x.strokeStyle = `rgb(${[v, v, v + 2].map((c, j) => Math.round(tint ? c * .9 + tint[j] * .1 : c))})`; x.lineWidth = 2 * Math.PI * R / n * .46;
      x.beginPath(); x.moveTo(Math.cos(a) * B, Math.sin(a) * B); x.lineTo(Math.cos(a) * (R - 3), Math.sin(a) * (R - 3)); x.stroke();
    }
    let g = x.createRadialGradient(0, 0, B, 0, 0, R);
    const sh = light_ ? .2 : 1; // 은색에서는 그늘을 옅게
    g.addColorStop(0, `rgba(0,0,0,${.7 * sh})`); g.addColorStop(.4, `rgba(0,0,0,${.05 * sh})`); g.addColorStop(.75, `rgba(0,0,0,${.1 * sh})`); g.addColorStop(1, `rgba(0,0,0,${.75 * sh})`);
    disc(R - 1); x.fillStyle = g; x.fill();
    // 윗면
    g = x.createLinearGradient(-B * .7, -B * .8, B * .6, B * .85);
    const face = light_ ? [[255, 255, 255], [248, 249, 251], [232, 234, 239]] : [[74, 75, 79], [49, 50, 53], [31, 32, 34]];
    [0, .45, 1].forEach((p, i) => g.addColorStop(p, `rgb(${face[i].map((v, j) => Math.round(tint ? v * .95 + tint[j] * .05 : v))})`));
    disc(B); x.fillStyle = g; x.fill();
    x.save(); x.clip();
    if (x.createConicGradient) { // Chrome 99 미만의 WebView에는 없다. 그때는 이 옅은 빛만 빠진다.
    const c = x.createConicGradient(light, 0, 0); // 깎은 면이라 빛이 아주 옅게 부채꼴로 번진다.
    [[0, .075], [.09, .03], [.2, 0], [.4, 0], [.5, .045], [.6, 0], [.8, 0], [.91, .03], [1, .075]].forEach(([p, a]) => c.addColorStop(p, `rgba(255,255,255,${light_ ? a * 5 : a})`));
    x.fillStyle = c; x.fillRect(-B, -B, 2 * B, 2 * B);
    }
    let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647;
    for (let i = 0; i < 1500; i++) { const a = rnd() * 7, r = rnd() * B; x.strokeStyle = rnd() > .5 ? `rgba(255,255,255,${rnd() * .035})` : `rgba(0,0,0,${rnd() * (light_ ? .03 : .07)})`; x.lineWidth = .9; x.beginPath(); x.arc(0, 0, r, a, a + .15 + rnd() * .7); x.stroke(); }
    // 가운데 버튼 둘레로 살짝 파인 자리
    g = x.createRadialGradient(0, 0, B * .33, 0, 0, B * .52); g.addColorStop(0, `rgba(0,0,0,${.42 * (light_ ? .14 : 1)})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(-B, -B, 2 * B, 2 * B);
    x.restore();
    // 모서리를 얇게 깎은 자리
    g = x.createLinearGradient(-B * .6, -B, B * .6, B); g.addColorStop(0, `rgba(255,255,255,${light_ ? .95 : .42})`); g.addColorStop(.4, 'rgba(255,255,255,.1)'); g.addColorStop(1, `rgba(0,0,0,${light_ ? .1 : .35})`);
    disc(B - 2); x.strokeStyle = g; x.lineWidth = 3; x.stroke();
    // 고운 입자
    const d = x.getImageData(0, 0, cv.width, cv.height), p = d.data;
    for (let i = 0; i < p.length; i += 4) if (p[i + 3] > 200) { const k = (rnd() - .5) * (light_ ? 6 : 15); p[i] += k; p[i + 1] += k; p[i + 2] += k; }
    x.putImageData(d, 0, 0);
  }

  // o: { f 트랙 진행, folder 폴더 진행, grab 폴더 줄을 끄는 중, wave 0~1 배열(없으면 고른 눈금), marks 북마크 위치 배열, acc 빛 색, ink 글자 색 'r,g,b', bg 배경 색 'r,g,b' }
  function ring(cv, o) {
    const ink = (o.ink || '255,255,255').trim(), bg = (o.bg || '10,10,12').trim(), up = ink === '255,255,255' ? 1 : 1.35; // 밝은 배경에서는 같은 투명도라도 옅어 보인다
    const D = cv.clientWidth, k = Math.min(3, window.devicePixelRatio || 1);
    if (!D) return;
    const px = Math.round(D * k);
    if (cv.width !== px) cv.width = cv.height = px;
    const x = cv.getContext('2d');
    x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, D, D);
    x.translate(D / 2, D / 2); x.lineCap = 'round';
    const at = f => rad(-SWEEP + 2 * SWEEP * Math.min(1, Math.max(0, f)));
    const arc = (r, from, to, color, w) => { x.beginPath(); x.arc(0, 0, r, at(from), at(to)); x.strokeStyle = color; x.lineWidth = w; x.stroke(); };
    // 바깥: 폴더 전체 막대. 끝의 동그라미를 끌어 옮긴다(끄는 동안 굵어진다).
    const ro = D * .48, w = o.grab ? 4 : 2.5;
    arc(ro, 0, 1, `rgba(${ink},${(o.grab ? .26 : .17) * up})`, w);
    if (o.folder > 0) arc(ro, 0, o.folder, `rgba(${ink},${o.grab ? .95 : .75})`, w);
    // 파형: 지난 자리는 표지에서 뽑은 색, 남은 자리는 옅은 회색
    const n = o.wave ? o.wave.length : 121, r0 = D * .348, h = D * .098;
    for (const played of [false, true]) {
      x.beginPath();
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1); if ((f <= o.f) !== played) continue;
        const a = at(f), len = o.wave ? D * .007 + o.wave[i] * h : D * (i % 10 ? .026 : .042);
        x.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); x.lineTo(Math.cos(a) * (r0 + len), Math.sin(a) * (r0 + len));
      }
      if (played) { x.strokeStyle = o.acc; x.globalAlpha = .16; x.lineWidth = 5.5; x.stroke(); x.globalAlpha = 1; }
      else x.strokeStyle = `rgba(${ink},${.27 * up})`;
      x.lineWidth = 1.9; x.stroke();
    }
    // 북마크: 트랙 안의 위치이므로 파형 바로 바깥에 찍는다
    const rm = D * .452;
    for (const m of o.marks) { const a = at(m); x.beginPath(); x.arc(Math.cos(a) * rm, Math.sin(a) * rm, 2.8, 0, 7); x.fillStyle = `rgb(${ink})`; x.strokeStyle = `rgba(${bg},.9)`; x.lineWidth = 3; x.stroke(); x.fill(); }
    // 지금 위치
    const a = at(o.f); x.beginPath(); x.moveTo(Math.cos(a) * D * .343, Math.sin(a) * D * .343); x.lineTo(Math.cos(a) * D * .452, Math.sin(a) * D * .452); x.strokeStyle = `rgb(${ink})`; x.lineWidth = 2.6; x.stroke();
    // 폴더 막대의 동그라미
    if (o.folder !== null) { const b = at(o.folder); x.beginPath(); x.arc(Math.cos(b) * ro, Math.sin(b) * ro, 5.2, 0, 7); x.fillStyle = `rgb(${ink})`; x.shadowColor = up === 1 ? 'rgba(0,0,0,.8)' : 'rgba(0,0,0,.3)'; x.shadowBlur = 5 * k; x.fill(); x.shadowBlur = 0; }
  }

  // 화면 좌표를 다이얼 안의 거리(지름에 대한 비율)와 진행률로 바꾼다.
  function hit(cv, e) {
    const r = cv.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    const a = Math.atan2(dx, -dy) * 180 / Math.PI;
    return { dist: Math.hypot(dx, dy) / r.width, angle: a, f: (Math.max(-SWEEP, Math.min(SWEEP, a)) + SWEEP) / (2 * SWEEP), inside: Math.abs(a) <= SWEEP + 6 };
  }

  window.Dial = { knob, ring, hit };
})();
