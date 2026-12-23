// 띄어쓰기 고치기. 메모를 인터넷으로 보내지 않고 기기 안에서 한글 맞춤법(국립국어원)의 띄어쓰기 원칙대로 고친다.
// 빈칸만 넣거나 뺀다. 글자가 하나라도 달라지는 결과는 check가 버리므로 틀린 맞춤법이나 입말도 그대로 남는다(사용자 요청).
(function (root) {
  'use strict';
  const jong = ch => { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c < 11172 ? c % 28 : -1; }; // 받침 번호. 0은 받침 없음, 8은 ㄹ, -1은 한글 아님
  const START = '(^|[^가-힣])', END = '(?=[^가-힣]|$)';
  const RULES = [];
  // 규칙: [찾을 식, 바꿀 말(문자열 또는 함수)]. 함수가 null을 돌려주면 고치지 않는다.
  const rule = (re, to) => RULES.push([new RegExp(re, 'g'), to]);
  // 낱말이 시작하는 자리에서만 고칠 것(다른 낱말의 가운데와 겹칠 수 있는 것): '고칠말>띄어_쓴_말'
  const heads = list => list.trim().split(/\s+/).forEach(w => { const [a, b] = w.split('>'); rule(START + a, (m, p) => p + b.replace(/_/g, ' ')); });

  // 글자 a의 받침이 ㄴ(4)이나 ㄹ(8)이면 꾸미는 말(간, 할)로 본다. 같은 모양의 다른 낱말은 not에 적어 뺀다.
  const after = (jongs, not) => a => jongs.includes(jong(a)) && !not.includes(a);
  const apart = (tail, jongs, not, word) => { const good = after(jongs, not); rule('([가-힣])' + tail, (m, a) => (good(a) ? a + ' ' + word : null)); };
  rule('([가-힣])수(\\s?)(?=있|없)', (m, a) => (jong(a) === 8 && !/[실홀철필술절별물불골길말칠팔]/.test(a) ? a + ' 수 ' : null));
  rule('([가-힣]) ?수([도가는])(?=[있없])', (m, a, b) => (jong(a) === 8 && !/[실홀철필술절별물불골길말칠팔]/.test(a) ? a + ' 수' + b + ' ' : null));
  apart('수(?=[도가는] ?[있없])', [8], '실홀철필술절별물불골길말칠팔', '수');
  rule('([가-힣]) ?수 ?밖에', (m, a) => (jong(a) === 8 ? a + ' 수밖에' : null));
  apart('것', [4, 8], '날들별탈헌', '것');
  rule('([는은던])것', '$1 것');
  rule('([는은던])거(?=야|예요|에요|지|고|니|냐|라|같|임|면|다|네|를|도|만|[^가-힣]|$)', '$1 거');
  apart('거(?=야|예요|에요|지|고|니|냐|같|임|면|다|라)', [8], '불물말별', '거');
  apart('거(?=야|예요|에요|같|임|네|냐)', [4], '근선전', '거');
  rule('([이그저]런|어떤)거', '$1 거');
  rule('([는은던])게' + END, '$1 게');
  rule('([는던])건(?=[^가-힣]|$|지|데|가)', '$1 건');
  apart('건데', [8], '물', '건데');
  apart('줄(?= ?[알몰])', [4, 8], '', '줄');
  rule('는줄(?= ?[알몰])', '는 줄');
  apart('때(?=[^가-힣]|$|는|도|마다|까지|부터|만|의|가|를|에|면)', [8], '물', '때');
  rule('([^마가노고\\s])을만큼', '$1을 만큼');
  rule('(할|될|갈|볼|하는|되는|있는|없는)(만큼|대로)', '$1 $2');
  rule('(할|될|했을|었을|있을|없을|좋을)뿐', '$1 뿐');
  rule('그럴 ?듯 하|그럴 듯하', '그럴듯하');
  apart('듯(?=[^가-힣]|$|하|한|이|했|싶)', [4, 8], '반번럴', '듯');
  rule('는듯', '는 듯');
  apart('적(?=[이도은]? ?[있없])', [4], '인흔전진선면근', '적');
  rule('([가-힣][가-힣])지 ?(?=\\d|몇|오래|얼마|벌써|꽤)', (m, a) => (jong(a[1]) === 4 && !/[먼반편번관단잔전]/.test(a[1]) ? a + ' 지 ' : null));
  rule('([가-힣])때문(?=에|이)', '$1 때문');
  rule('([가-힣])같(?=은|아|다|네|았)', (m, a) => (/[똑결쪽꿈불신악굴목석벽령]/.test(a) ? null : a + ' 같'));
  rule('고(있|싶)', '고 $1');
  rule('고나서', '고 나서');
  rule('([아어여해])있(?=는|다|었|어|을|지|고|네|던|으|습)', '$1 있');
  rule('([가-힣])지(않|못)', '$1지 $2');
  rule('(하|가|오|보|울|웃|먹|죽|잊|믿)지(마|말)', '$1지 $2');
  rule('([해가봐돼어아여])야(할|될|돼|된|한|하는|되는|하나|했|됐)', '$1야 $2');
  rule('밖에없', '밖에 없');
  rule(START + '안(먹|갔|갈|가요|가네|가면|봤|봐|왔|와요|와서|했|해' + END + '|해[요도서]|하[고면는네지니려던겠]|한다|한대|할[래게거]|들려|들었|들어|듣|좋[다아은]|믿|죽|울[어었]|줘|줬|만나|괜찮|아프|아파|보여|보이|보면|보내)', '$1안 $2');
  rule(START + '못(먹|갔|갈|봤|봐|왔|듣|들었|들어|믿|잊|참|잤|이기|이겨|알아)', '$1못 $2');
  rule(START + '잘(먹|봤|있|들었|들려|자(?=요?([^가-힣]|$)))', '$1잘 $2');
  heads('더이상>더_이상 좀더>좀_더 한번더>한_번_더 다시한번>다시_한번 아무말>아무_말 왜그래>왜_그래 그러고보니>그러고_보니 우리집>우리_집');
  rule(START + '한번 더', '$1한 번 더');
  rule(START + '(첫|두|세|네|몇|다섯|여섯|일곱|여덟|아홉|열)번(?=째)', '$1$2 번');
  rule(START + '(한|두|세|네|몇)(명|개|시간|달|마리|권)(?=[^가-힣]|$|[이을은만의도가를]([^가-힣]|$))', '$1$2 $3');
  rule(START + '([이그]) 때(?!문)', '$1$2때');
  rule(START + '그 동안', '$1그동안');
  rule('([가-힣]) (는|를|에서|에게|한테|까지|처럼|으로)(?=\\s)', '$1$2');
  rule('([가-힣])([.,!?])(?=[가-힣])', '$1$2 ');
  rule('뿐만아니라', '뿐만 아니라');
  rule(START + '안(되|돼|됩니|된다)', '$1안 $2');
  apart('꺼(?=야|예요|에요|지|고|니|라|같|임|면|다)', [8], '불물', '꺼');
  rule(START + '(내|네|니|제|누구)(꺼|것)' + END, '$1$2 $3');
  rule('([^\\s]) {2,}(?=\\S)', '$1 ');

  // 고칠 곳을 앞에서부터 돌려준다: [{ at, from, to }]. 겹치면 먼저 나온 것 하나만.
  function check(text) {
    const found = [];
    RULES.forEach(([re, to], order) => {
      re.lastIndex = 0;
      for (let m; (m = re.exec(text));) {
        if (!m[0]) { re.lastIndex++; continue; }
        const next = typeof to === 'function' ? to(...m) : to.replace(/\$(\d)/g, (x, n) => m[n] || '');
        if (next === null || next === m[0] || next.replace(/\s/g, '') !== m[0].replace(/\s/g, '')) continue;
        // 앞에 딸려 온 글자(줄바꿈, 따옴표)는 뺀다.
        let skip = 0;
        while (skip < m[0].length && m[0][skip] === next[skip] && !/[가-힣]/.test(m[0][skip])) skip++;
        found.push({ at: m.index + skip, from: m[0].slice(skip), to: next.slice(skip), order });
      }
    });
    found.sort((a, b) => a.at - b.at || a.order - b.order);
    const out = [];
    let end = 0;
    for (const f of found) {
      if (f.at < end) continue;
      out.push({ at: f.at, from: f.from, to: f.to });
      end = f.at + f.from.length;
    }
    return out;
  }
  const fix = (text, f) => text.slice(0, f.at) + f.to + text.slice(f.at + f.from.length);
  // 모두 고친다. 고치고 나서 새로 드러나는 것(할수도있어 → 할 수도있어 → 할 수도 있어)까지 몇 번 더 본다.
  function fixAll(text) {
    let count = 0;
    for (let i = 0; i < 4; i++) {
      const list = check(text);
      if (!list.length) break;
      if (!i) count = list.length;
      for (const f of list.reverse()) text = fix(text, f);
    }
    return { text, count };
  }

  // ---- 모델 ----
  // 규칙만으로는 통째로 붙여 쓴 글(오늘은날씨가좋다)을 못 나눈다. 글자마다 뒤에 빈칸이 올 확률을 내는 작은 신경망(spellmodel.js, 1.2MB)을 함께 쓴다.
  // 층: 글자 → 64칸 벡터 → 합성곱(5칸) → [벡터 + 앞 결과] 합성곱(11칸) → 합성곱(3칸) → 확률
  const REACH = 8;    // 한 글자의 확률에 영향을 주는 앞뒤 글자 수(2 + 5 + 1)
  const PIECE = 80;   // 한 번에 계산하는 글자 수. 사이사이 화면이 멈추지 않게 쉰다.
  const LONG = 8;     // 빈칸 없이 이만큼 이어지면 붙여 쓴 글로 보고 과감하게 나눈다
  const SURE = 0.75;  // 이미 띄어 쓴 글에서는 확실한 곳만 넣는다
  const WRONG = 0.003; // 빈칸이 있는데 확률이 이보다 낮으면 잘못 넣은 빈칸으로 본다
  const KEEP = /폴더|앨범아트|스크린샷|재생목록|북마크|오디오북|플레이어/g; // 모델이 잘 가르는 낱말. 가운데에는 넣지 않는다.
  let model = null;
  function unpack(src) {
    const bin = atob(src.data), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    let at = 0;
    const floats = n => { const a = new Float32Array(bytes.buffer.slice(at, at + n * 4)); at += n * 4; return a; };
    const weights = (n, out) => { // 출력 칸마다 배율 하나 + int8
      const scale = floats(out), q = new Int8Array(bytes.buffer, at, n), a = new Float32Array(n);
      at += n;
      for (let i = 0; i < n; i++) a[i] = q[i] * scale[i % out];
      return a;
    };
    const conv = (size, inp, out) => ({ size, inp, out, k: weights(size * inp * out, out), b: floats(out) });
    const chars = new Map(Array.from(src.chars).map((c, i) => [c, i + 2])); // 0은 빈자리, 1은 모르는 글자
    return { chars, embed: weights((chars.size + 2) * 64, 64), a: conv(5, 64, 256), b: conv(11, 320, 256), c: conv(3, 256, 1) };
  }
  function convolve(x, len, { size, inp, out, k, b }, relu) {
    const y = new Float32Array(len * out), pad = (size - 1) >> 1;
    for (let t = 0; t < len; t++) {
      const row = y.subarray(t * out, t * out + out);
      row.set(b);
      for (let q = Math.max(0, pad - t); q < size && t + q - pad < len; q++) {
        const from = (t + q - pad) * inp;
        for (let i = 0; i < inp; i++) {
          const v = x[from + i];
          if (!v) continue;
          const w = (q * inp + i) * out;
          for (let c = 0; c < out; c++) row[c] += v * k[w + c];
        }
      }
      if (relu) for (let c = 0; c < out; c++) if (row[c] < 0) row[c] = 0;
    }
    return y;
  }
  function infer(chars) {
    const len = chars.length, e = new Float32Array(len * 64), both = new Float32Array(len * 320);
    chars.forEach((c, t) => { const i = (model.chars.get(c) || 1) * 64; e.set(model.embed.subarray(i, i + 64), t * 64); });
    const h = convolve(e, len, model.a, true);
    for (let t = 0; t < len; t++) { both.set(e.subarray(t * 64, t * 64 + 64), t * 320); both.set(h.subarray(t * 256, t * 256 + 256), t * 320 + 64); }
    return convolve(convolve(both, len, model.b, true), len, model.c, false).map(v => 1 / (1 + Math.exp(-v)));
  }
  const rest = () => new Promise(r => setTimeout(r, 0));
  async function chances(chars) {
    const p = new Float32Array(chars.length);
    for (let i = 0; i < chars.length; i += PIECE) {
      const from = Math.max(0, i - REACH), part = infer(chars.slice(from, i + PIECE + REACH));
      p.set(part.subarray(i - from, i - from + Math.min(PIECE, chars.length - i)), i);
      if (i + PIECE < chars.length) await rest();
    }
    return p;
  }
  const HANGUL = /[가-힣]/, WORD = /[가-힣0-9A-Za-z]/;
  async function splitLine(line) {
    let chars = Array.from(line);
    if (!chars.some(c => HANGUL.test(c))) return line;
    // 1) 낱말 가운데에 잘못 들어간 빈칸(날 씨가)을 뺀다. 빈칸을 모두 뺀 글로 봐야 원래 빈칸에 끌려가지 않는다.
    if (/[가-힣] [가-힣]/.test(line)) {
      const p = await chances(chars.filter(c => c !== ' '));
      let n = 0;
      chars = chars.filter((c, i) => {
        if (c !== ' ') { n++; return true; }
        // 한쪽이 한 글자로 떨어져 나온 것만 본다(그날 들은 → 그날들은을 막는다).
        const lone = !HANGUL.test(chars[i - 2] || '') || !HANGUL.test(chars[i + 2] || '');
        return !(n && lone && p[n - 1] < WRONG && HANGUL.test(chars[i - 1] || '') && HANGUL.test(chars[i + 1] || ''));
      });
    }
    // 2) 빈칸을 넣는다.
    const p = await chances(chars), run = [];
    for (let i = 0; i < chars.length;) { // run[i]: 이 글자가 든 덩어리의 한글 수
      let j = i, n = 0;
      while (j < chars.length && chars[j] !== ' ') if (HANGUL.test(chars[j++])) n++;
      for (; i < j; i++) run[i] = n;
      i++;
    }
    const keep = new Set(), flat = chars.map(c => (c.length > 1 ? '?' : c)).join('');
    flat.replace(KEEP, (w, at) => { for (let i = 0; i < w.length - 1; i++) keep.add(at + i); return w; });
    return chars.map((c, i) => {
      const next = chars[i + 1];
      if (c === ' ' || !next || keep.has(i) || !WORD.test(next) || !(HANGUL.test(c) || HANGUL.test(next))) return c;
      return p[i] > (run[i] >= LONG ? 0.5 : run[i] > 3 ? SURE : 0.95) ? c + ' ' : c;
    }).join('');
  }
  let loading = null;
  function load() {
    if (!loading) {
      loading = (root.SPELL_MODEL ? Promise.resolve() : new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = 'spellmodel.js';
        s.onload = ok;
        s.onerror = () => { s.remove(); fail(new Error('spellmodel.js')); };
        document.head.appendChild(s);
      })).then(() => { model = unpack(root.SPELL_MODEL); root.SPELL_MODEL = null; });
      loading.catch(() => { loading = null; });
    }
    return loading;
  }
  const spaces = text => { const at = new Set(); let n = 0; for (const c of text) { if (c === ' ') at.add(n); else n++; } return at; };
  // 규칙 → 모델 → 규칙 순서로 고친다. 모델을 못 읽으면 규칙만 쓴다.
  async function space(text) {
    let out = fixAll(text).text;
    try {
      await load();
      const lines = out.split('\n');
      for (let i = 0; i < lines.length; i++) lines[i] = await splitLine(lines[i]);
      out = fixAll(lines.join('\n')).text;
    } catch (e) { console.warn('띄어쓰기 모델을 읽지 못해 규칙만 씀', e); }
    if (out.replace(/\s/g, '') !== text.replace(/\s/g, '')) return { text, count: 0 }; // 글자는 절대 바꾸지 않는다
    const a = spaces(text), b = spaces(out);
    let count = 0;
    for (const x of b) if (!a.has(x)) count++;
    for (const x of a) if (!b.has(x)) count++;
    return { text: out, count: count || (out === text ? 0 : 1) };
  }
  root.Spell = { check, fix, fixAll, space };
  if (typeof module !== 'undefined') module.exports = root.Spell;
})(typeof window !== 'undefined' ? window : globalThis);
