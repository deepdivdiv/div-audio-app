// 움짤(GIF, 움직이는 WebP) 읽기와 GIF 만들기. 북마크 발췌 이미지의 배경에 쓴다.
// 프레임을 모두 펼쳐 두면 메모리를 많이 쓰므로, 파일만 들고 있다가 필요한 프레임을 한 장씩 푼다.
(function () {
  const pause = () => new Promise(r => setTimeout(r));
  // 브라우저와 같은 규칙: 10ms 이하로 적힌 프레임은 100ms로 본다.
  const fixDelay = ms => (ms <= 10 ? 100 : ms);

  // ---- 읽기 ----

  /** 움직이는 그림이면 { width, height, count, delays, frame(i) }, 아니면 null. frame은 그릴 수 있는 그림(또는 그 Promise)을 돌려준다. */
  async function open(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    const tag = (at, n) => String.fromCharCode(...b.subarray(at, at + n));
    try {
      if (tag(0, 3) === 'GIF') return openGif(b);
      if (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') return await openWebp(b);
    } catch (e) { /* 깨진 파일은 멈춘 그림으로 쓴다 */ }
    return null;
  }

  function openGif(b) {
    const u16 = at => b[at] | b[at + 1] << 8;
    const width = u16(6), height = u16(8);
    const table = (at, n) => {
      const t = new Uint32Array(256);
      for (let i = 0; i < n; i++) t[i] = (255 << 24 | b[at + i * 3 + 2] << 16 | b[at + i * 3 + 1] << 8 | b[at + i * 3]) >>> 0;
      return t;
    };
    let at = 13, global = null, delay = 0, clear = -1, dispose = 0;
    if (b[10] & 0x80) { const n = 2 << (b[10] & 7); global = table(at, n); at += n * 3; }
    const skip = p => { while (b[p]) p += b[p] + 1; return p + 1; };
    const list = [];
    while (at < b.length && b[at] !== 0x3B) {
      if (b[at] === 0x21) {
        if (b[at + 1] === 0xF9) {
          dispose = b[at + 3] >> 2 & 7;
          delay = u16(at + 4) * 10;
          clear = b[at + 3] & 1 ? b[at + 6] : -1;
        }
        at = skip(at + 2);
      } else if (b[at] === 0x2C) {
        const f = { x: u16(at + 1), y: u16(at + 3), w: u16(at + 5), h: u16(at + 7), colors: global, lace: !!(b[at + 9] & 0x40), delay: fixDelay(delay), clear, dispose };
        const flags = b[at + 9];
        at += 10;
        if (flags & 0x80) { const n = 2 << (flags & 7); f.colors = table(at, n); at += n * 3; }
        f.data = at;
        at = skip(at + 1);
        if (at > b.length) break; // 잘린 마지막 프레임
        if (f.colors) list.push(f);
        delay = 0; clear = -1; dispose = 0;
      } else break;
    }
    if (list.length < 2 || !width || !height) return null;

    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d'), image = ctx.createImageData(width, height), px = new Uint32Array(image.data.buffer);
    let done = -1, before = null;
    function step(i) {
      const last = list[i - 1];
      if (last && last.dispose === 2) {
        for (let y = last.y; y < Math.min(height, last.y + last.h); y++) px.fill(0, y * width + last.x, y * width + Math.min(width, last.x + last.w));
      } else if (last && last.dispose === 3 && before) px.set(before);
      const f = list[i];
      before = f.dispose === 3 ? px.slice() : null;
      const idx = unpack(b, f.data, f.w * f.h);
      let row = 0;
      const put = y => {
        if (f.y + y < height) {
          for (let x = 0, s = row * f.w, d = (f.y + y) * width + f.x; x < f.w && f.x + x < width; x++, s++, d++) if (idx[s] !== f.clear) px[d] = f.colors[idx[s]];
        }
        row++;
      };
      if (f.lace) for (const [from, by] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = from; y < f.h; y += by) put(y);
      else for (let y = 0; y < f.h; y++) put(y);
    }
    return {
      width, height, count: list.length, delays: list.map(f => f.delay),
      frame(i) {
        if (i < done) { px.fill(0); done = -1; before = null; }
        while (done < i) step(++done);
        ctx.putImageData(image, 0, 0);
        return canvas;
      },
    };
  }

  /** GIF의 LZW 압축을 푼다. */
  function unpack(b, at, size) {
    const out = new Uint8Array(size), min = b[at++], clear = 1 << min;
    const prefix = new Uint16Array(4096), suffix = new Uint8Array(4096), stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) suffix[i] = i;
    let bits = 0, have = 0, left = 0, width = min + 1, next = clear + 2, prev = -1, first = 0, n = 0;
    while (n < size) {
      while (have < width) {
        if (!left) { left = b[at++]; if (!left) return out; }
        bits |= b[at++] << have; have += 8; left--;
      }
      const code = bits & (1 << width) - 1;
      bits >>>= width; have -= width;
      if (code === clear) { width = min + 1; next = clear + 2; prev = -1; continue; }
      if (code === clear + 1) break;
      if (prev < 0) { first = code; out[n++] = code; prev = code; continue; }
      if (code > next) break; // 깨진 데이터
      let c = code, top = 0;
      if (code === next) { stack[top++] = first; c = prev; }
      while (c >= clear) { stack[top++] = suffix[c]; c = prefix[c]; }
      first = c; stack[top++] = c;
      while (top && n < size) out[n++] = stack[--top];
      if (next < 4096) {
        prefix[next] = prev; suffix[next] = first; next++;
        if (next === 1 << width && width < 12) width++;
      }
      prev = code;
    }
    return out;
  }

  // 움직이는 WebP는 브라우저의 ImageDecoder로 푼다. 없는 브라우저에서는 멈춘 그림이 된다.
  async function openWebp(b) {
    if (!window.ImageDecoder) return null;
    const delays = [];
    for (let at = 12; at + 8 <= b.length;) {
      const size = (b[at + 4] | b[at + 5] << 8 | b[at + 6] << 16 | b[at + 7] << 24) >>> 0;
      if (String.fromCharCode(...b.subarray(at, at + 4)) === 'ANMF') delays.push(fixDelay(b[at + 20] | b[at + 21] << 8 | b[at + 22] << 16));
      at += 8 + size + (size & 1);
    }
    if (delays.length < 2) return null;
    const dec = new ImageDecoder({ data: b, type: 'image/webp' });
    const frame = i => dec.decode({ frameIndex: i }).then(r => r.image);
    const one = await frame(0), width = one.displayWidth, height = one.displayHeight;
    one.close();
    return { width, height, count: delays.length, delays, frame, close: () => dec.close() };
  }

  // ---- 만들기 ----

  /** 너무 촘촘하거나 긴 움짤은 프레임을 건너뛴다. 건너뛴 시간은 앞 프레임에 더해 전체 길이와 속도는 그대로다. */
  function plan(delays, most = 150) {
    const total = delays.reduce((a, d) => a + d, 0), gap = Math.max(50, total / most);
    const out = [];
    let t = 0;
    delays.forEach((d, i) => {
      if (!out.length || t - out[out.length - 1].at >= gap * 0.9) out.push({ i, at: t });
      t += d;
    });
    // GIF의 시간 단위는 10ms다. 반올림 오차가 쌓이지 않게 시작 시각끼리 뺀다.
    return out.map((f, k) => ({ i: f.i, delay: Math.max(2, Math.round((k + 1 < out.length ? out[k + 1].at : total) / 10) - Math.round(f.at / 10)) }));
  }

  /** 프레임이 많을수록 작게 만들어 메신저로 보낼 만한 크기를 지킨다. */
  const sideFor = n => (n <= 40 ? 640 : n <= 80 ? 540 : 480);

  /** 표본 프레임들에서 자주 쓰인 색 247개를 고르고, 글자가 깨끗하도록 회색 8단계를 더한다. 255번은 '앞 프레임과 같음'이다. */
  function palette(samples) {
    const N = 1 << 18, count = new Uint32Array(N), sum = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
    for (const d of samples) {
      for (let p = 0; p < d.length; p += 12) {
        const k = d[p] >> 2 << 12 | d[p + 1] >> 2 << 6 | d[p + 2] >> 2;
        count[k]++; sum[0][k] += d[p]; sum[1][k] += d[p + 1]; sum[2][k] += d[p + 2];
      }
    }
    const used = [];
    for (let k = 0; k < N; k++) if (count[k]) used.push(k);
    const part = (k, c) => k >> (12 - c * 6) & 63;
    const box = keys => {
      let n = 0, wide = 0, axis = 0;
      for (const k of keys) n += count[k];
      for (let c = 0; c < 3; c++) {
        let lo = 63, hi = 0;
        for (const k of keys) { const v = part(k, c); if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > wide) { wide = hi - lo; axis = c; }
      }
      return { keys, n, axis, weight: wide * Math.sqrt(n) };
    };
    const boxes = [box(used)];
    while (boxes.length < 247) {
      let best = 0;
      for (let i = 1; i < boxes.length; i++) if (boxes[i].weight > boxes[best].weight) best = i;
      const b = boxes[best];
      if (!b.weight) break;
      b.keys.sort((x, y) => part(x, b.axis) - part(y, b.axis));
      let half = 0, cut = 0;
      while (cut < b.keys.length - 1 && half < b.n / 2) half += count[b.keys[cut++]];
      boxes.splice(best, 1, box(b.keys.slice(0, cut)), box(b.keys.slice(cut)));
    }
    const pal = new Uint8Array(768);
    let n = 0;
    for (const b of boxes) {
      for (let c = 0; c < 3; c++) { let s = 0; for (const k of b.keys) s += sum[c][k]; pal[n * 3 + c] = Math.round(s / b.n); }
      n++;
    }
    for (let g = 0; g < 8; g++) pal.fill(Math.round(g * 255 / 7), (n + g) * 3, (n + g) * 3 + 3);
    return { pal, size: n + 8 };
  }

  const SAME = 255;
  // 같은 자리에 늘 같은 무늬를 얹어 색 띠를 줄인다. 프레임끼리 무늬가 흔들리지 않아 크기도 늘지 않는다.
  const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v - 7.5) / 3);

  class Bytes {
    constructor() { this.parts = []; this.buf = new Uint8Array(65536); this.n = 0; }
    put(v) { if (this.n === this.buf.length) { this.parts.push(this.buf); this.buf = new Uint8Array(65536); this.n = 0; } this.buf[this.n++] = v; }
    u16(v) { this.put(v & 255); this.put(v >> 8 & 255); }
    all(a) { for (const v of a) this.put(v); }
    blob() { return new Blob([...this.parts, this.buf.subarray(0, this.n)], { type: 'image/gif' }); }
  }

  const codes = { table: null, age: 0 };
  function pack(out, idx) {
    // 표를 비우는 대신 나이를 올려서, 지난 나이의 칸은 없는 것으로 본다.
    if (!codes.table) codes.table = new Uint32Array(1 << 20);
    const table = codes.table;
    const grow = () => { if (++codes.age >= 1 << 20) { table.fill(0); codes.age = 1; } };
    const block = new Uint8Array(255);
    let len = 0, bits = 0, have = 0, width = 9, next = 258;
    const flush = () => { out.put(len); for (let i = 0; i < len; i++) out.put(block[i]); len = 0; };
    const emit = code => {
      bits |= code << have; have += width;
      while (have >= 8) { block[len++] = bits & 255; bits >>>= 8; have -= 8; if (len === 255) flush(); }
    };
    out.put(8);
    grow();
    emit(256);
    let cur = idx[0];
    for (let i = 1; i < idx.length; i++) {
      const key = cur << 8 | idx[i], hit = table[key];
      if (hit >>> 12 === codes.age) { cur = hit & 4095; continue; }
      emit(cur);
      if (next < 4096) {
        table[key] = (codes.age << 12 | next) >>> 0;
        if (next === 1 << width) width++;
        next++;
      } else { emit(256); grow(); width = 9; next = 258; }
      cur = idx[i];
    }
    emit(cur);
    // 푸는 쪽은 방금 코드 뒤에 칸을 하나 더 만든다. 폭이 늘 차례면 마지막 코드도 늘어난 폭으로 쓴다.
    if (next === 1 << width && width < 12) width++;
    emit(257);
    if (have) { block[len++] = bits & 255; }
    if (len) flush();
    out.put(0);
  }

  /**
   * frames: plan()의 결과, paint(ctx, i): i번 프레임을 size×size로 그린다.
   * onStep(0~1)이 false를 돌려주면 그만두고 null을 돌려준다.
   */
  async function encode({ size, frames, paint, onStep }) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const grab = async i => { await paint(ctx, i); return ctx.getImageData(0, 0, size, size).data; };
    const samples = [], take = Math.min(8, frames.length);
    for (let k = 0; k < take; k++) {
      samples.push(await grab(frames[Math.floor(k * frames.length / take)].i));
      if (onStep(0.1 * (k + 1) / take) === false) return null;
      await pause();
    }
    const { pal, size: colors } = palette(samples);
    samples.length = 0;
    const near = new Uint8Array(1 << 18).fill(SAME);
    const find = (r, g, b) => {
      const k = r >> 2 << 12 | g >> 2 << 6 | b >> 2;
      if (near[k] !== SAME) return near[k];
      let best = 0, min = Infinity;
      for (let c = 0; c < colors; c++) {
        const x = pal[c * 3] - r, y = pal[c * 3 + 1] - g, z = pal[c * 3 + 2] - b, d = 2 * x * x + 4 * y * y + 3 * z * z;
        if (d < min) { min = d; best = c; }
      }
      return near[k] = best;
    };
    const clamp = v => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

    const out = new Bytes();
    out.all([71, 73, 70, 56, 57, 97]); // GIF89a
    out.u16(size); out.u16(size);
    out.all([0xF7, 0, 0]); out.all(pal);
    out.all([0x21, 0xFF, 11, ...[...'NETSCAPE2.0'].map(c => c.charCodeAt(0)), 3, 1, 0, 0, 0]); // 계속 반복
    const shown = new Uint8Array(size * size).fill(SAME);
    for (let k = 0; k < frames.length; k++) {
      const d = await grab(frames[k].i), now = new Uint8Array(size * size);
      let x0 = size, x1 = -1, y0 = size, y1 = -1;
      for (let y = 0, n = 0; y < size; y++) {
        for (let x = 0; x < size; x++, n++) {
          const p = n * 4, was = shown[n];
          // 눈에 안 띄는 차이는 앞 프레임의 점을 그대로 둔다. 파일이 크게 줄고 배경이 덜 자글거린다.
          if (was !== SAME && Math.abs(pal[was * 3] - d[p]) + Math.abs(pal[was * 3 + 1] - d[p + 1]) + Math.abs(pal[was * 3 + 2] - d[p + 2]) <= 12) { now[n] = SAME; continue; }
          const t = DITHER[(y & 3) << 2 | x & 3], c = find(clamp(d[p] + t), clamp(d[p + 1] + t), clamp(d[p + 2] + t));
          if (c === was) { now[n] = SAME; continue; }
          now[n] = shown[n] = c;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          y1 = y;
        }
      }
      if (x1 < 0) x0 = x1 = y0 = y1 = 0; // 앞 프레임과 똑같다
      const w = x1 - x0 + 1, h = y1 - y0 + 1, idx = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) idx.set(now.subarray((y0 + y) * size + x0, (y0 + y) * size + x0 + w), y * w);
      out.all([0x21, 0xF9, 4, 0x05]); out.u16(frames[k].delay); out.all([SAME, 0]);
      out.put(0x2C); out.u16(x0); out.u16(y0); out.u16(w); out.u16(h); out.put(0);
      pack(out, idx);
      if (onStep(0.1 + 0.9 * (k + 1) / frames.length) === false) return null;
      await pause();
    }
    out.put(0x3B);
    return out.blob();
  }

  window.Gif = { open, plan, sideFor, encode };
})();
