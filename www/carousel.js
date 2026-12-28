// 회전목마 디자인 테마의 장면(WebGL). 천막 지붕, 장식판과 전구, 무대, 기둥에 매달린 말이 함께 돌고, 가운데에 앨범아트가 담긴 스노우볼이 놓인다.
// 길이 단위: 스노우볼의 가운데가 원점, 반지름이 BALL. 화면 크기와의 관계는 theme.css의 --cu와 같다.
(function () {
  const SIZE = { w: 3.9, h: 4.9, top: 2.8 };    // 캔버스 크기와, 원점에서 위쪽 끝까지(theme.css의 #carousel과 같은 값)
  const BALL = .93, ORBIT = 1.26, HORSES = 4, HORSE_SCALE = .52, HORSE_Y = -.63;
  const FLOOR = -1.15, RIM = 1.12, PANELS = 12, STRIPES = 16;
  const FRAME = 1000 / 40;                      // 그리는 간격. 천천히 도는 장면이라 이 정도면 부드럽다
  const TAU = Math.PI * 2;

  // 색상 테마마다 다른 값. 색은 0~1.
  //  horse: 말에 비치는 색(바탕 어두운 쪽, 밝은 쪽, 분홍 띠, 중간 띠, 짙은 띠, 가장 밝은 빛), gloss: 금속 느낌의 세기, mane 갈기, saddle 안장, hoof 발굽, eye 눈빛
  //  paint: 지붕 1·2, 장식판, 메달, 천장, 무대 옆면, 무대 단, 무대 바닥
  //  turn: 한 바퀴 도는 시간(초), gloom: 1이면 어둡고 낡은 회전목마(REAL_FRAG로 사진처럼 그리고, 전구가 깜빡이거나 꺼져 있다)
  const THEMES = {
    blue: {
      horse: [[.38, .52, .88], [.74, .84, 1], [.80, .78, 1], [.30, .46, .86], [.16, .28, .66], [1, 1, 1]], gloss: .85, mane: [.96, .97, 1], saddle: [.98, .70, .83], hoof: [.98, .86, .62], eye: [.12, .16, .36],
      paint: [[.52, .65, .95], [.90, .93, .99], [.60, .71, .97], [.97, .93, .97], [.66, .75, .97], [.56, .68, .96], [.82, .87, .99], [.86, .89, .99]],
      gold: [1, .87, .60], bulb: [1, .90, .64], warm: .13, shade: [.42, .50, .84], pile: [[1, 1, 1], [.62, .70, .90]], turn: 32, gloom: 0,
    },
    pink: {
      horse: [[.92, .50, .67], [1, .80, .87], [1, .80, .72], [.90, .40, .60], [.64, .18, .40], [1, 1, 1]], gloss: .8, mane: [1, .96, .95], saddle: [1, .88, .62], hoof: [1, .84, .62], eye: [.40, .10, .22],
      paint: [[.97, .58, .72], [.99, .92, .92], [.99, .70, .80], [1, .95, .89], [.98, .76, .83], [.97, .62, .74], [.99, .86, .90], [.99, .89, .91]],
      gold: [1, .84, .60], bulb: [1, .89, .66], warm: .13, shade: [.80, .42, .58], pile: [[1, 1, 1], [.92, .70, .80]], turn: 32, gloom: 0,
    },
    white: {
      horse: [[.64, .66, .74], [.97, .97, .99], [.96, .92, .90], [.60, .63, .73], [.38, .41, .52], [1, 1, 1]], gloss: .62, mane: [.96, .82, .55], saddle: [.66, .76, .92], hoof: [.95, .80, .52], eye: [.16, .16, .22],
      paint: [[.70, .74, .83], [.94, .935, .92], [.90, .89, .88], [.74, .81, .92], [.86, .85, .85], [.80, .81, .86], [.92, .915, .90], [.91, .91, .915]],
      gold: [.95, .80, .50], bulb: [1, .90, .66], warm: .11, shade: [.54, .57, .68], pile: [[1, 1, 1], [.74, .78, .88]], turn: 32, gloom: 0,
    },
    // 블랙은 REAL_FRAG로 따로 그린다. 아래 값은 화면 색이 아니라 재질의 반사율이다(어두울수록 빛을 덜 되비친다).
    black: {
      horse: [[.045, .04, .055], [.20, .20, .23], [.16, .13, .13], [.02, .018, .03], [0, 0, .005], [.60, .60, .64]], mane: [.030, .024, .022], saddle: [.115, .007, .009], hoof: [.060, .048, .038],
      paint: [[.125, .022, .022], [.105, .092, .076], [.070, .022, .022], [.085, .074, .060], [.075, .050, .036], [.070, .020, .020], [.050, .040, .034], [.115, .080, .056]],
      gold: [.42, .29, .15], bulb: [1, .56, .24], pile: [[.30, .285, .29], [.07, .065, .075]], turn: 46, gloom: 1,
    },
  };

  const COMMON = `#version 300 es
precision highp float;
uniform vec3 tone[6];
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.98, 78.2, 37.7))) * 43758.5); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
// 금속과 유리에 비치는 풍경: 밝은 하늘에 색 띠가 물처럼 휘어 있다.
vec3 env(vec3 d) {
  vec3 w = d;
  for (int i = 0; i < 3; i++) w += .20 * vec3(sin(w.y * 4.3 + w.z * 2.1 + 1.), sin(w.z * 3.7 + w.x * 2.9 + 2.), sin(w.x * 4.1 + w.y * 2.3));
  vec3 c = mix(tone[0], tone[1], smoothstep(-.9, .7, w.y));
  float v = sin(w.y * 6.2 + w.x * 2.4), u = sin(w.x * 5.1 - w.z * 3.1 + w.y * 2.);
  c = mix(c, tone[2], .80 * smoothstep(.35, .95, v));
  c = mix(c, tone[3], .80 * smoothstep(.62, .98, -v) * smoothstep(-.6, .6, u));
  c = mix(c, tone[4], .75 * smoothstep(.90, .995, -u));
  c = mix(c, tone[5], .95 * smoothstep(.72, .93, u));
  return mix(c, tone[5], smoothstep(.62, .80, d.y + .10 * sin(w.x * 5.)));
}
`;
  // 눈높이가 무대와 지붕 사이에 있어 무대는 위에서, 지붕 안쪽은 아래에서 보인다.
  const PLACE = `
vec4 place(vec3 p, out vec2 s) {
  float near = 11. / (11. - p.z);
  s = vec2(p.x, p.y + .35) * near - vec2(0., .35);
  s = vec2(s.x - lean * s.y, s.y + lean * s.x);
  return vec4(s * view.xy + view.zw, -p.z * .25, 1.);
}`;
  // 말의 걸음: 다리마다 관절 넷을 차례로 돌린다(limb는 관절마다 따라 움직이는 정도, leg는 어느 다리인지). 고개와 꼬리도 조금 흔든다.
  // 다리 순서: 앞 왼쪽, 앞 오른쪽, 뒤 왼쪽, 뒤 오른쪽. 자리는 말 모델의 (x, y)이고 앞이 -x다. 앞다리는 어깨·무릎·발목, 뒷다리는 엉덩이·무릎·뒤꿈치·발목.
  const LEGS = [
    { z: .155, joints: [[-.52, -.02], [-.90, -.21], [-1.17, -.43], [-1.29, -.50]], thick: [.155, .085, .07], mid: 38, swing: 31, at: .42 },
    { z: -.155, joints: [[-.50, -.04], [-.70, -.40], [-.83, -.70], [-.90, -.80]], thick: [.155, .085, .07], mid: 25, swing: 31, at: .30 },
    { z: .17, joints: [[.50, .04], [.33, -.24], [.50, -.49], [.27, -.68], [.17, -.76]], thick: [.20, .12, .075, .07], mid: 19, swing: 24, at: .12 },
    { z: -.17, joints: [[.52, .04], [.52, -.24], [.82, -.40], [.80, -.70], [.76, -.81]], thick: [.20, .12, .075, .07], mid: 11, swing: 24, at: 0 },
  ];
  const DEG = Math.PI / 180;
  // 마디마다 쉬는 자세의 각도(아래가 0, 앞으로 들수록 +)
  for (const l of LEGS) l.rest = l.joints.slice(1).map((b, i) => Math.atan2(l.joints[i][0] - b[0], l.joints[i][1] - b[1]));
  // beat일 때 관절마다 더 돌릴 각도. 다리를 앞으로 가져올 때는 접고, 땅을 디딜 때는 편다.
  function stride(beat) {
    return LEGS.flatMap(l => {
      const a = beat + l.at * TAU, fold = Math.pow(.5 - .5 * Math.sin(a), 1.6), top = l.mid + l.swing * Math.cos(a);
      let to;
      if (l.rest.length === 3) { const low = top - 7 - 62 * fold; to = [top, low, low + 14 - 40 * fold]; }
      else { const shin = top - 46 - 26 * fold, low = shin + 50 + 18 * fold; to = [top, shin, low, low + 12 - 40 * fold]; }
      let before = 0;
      const turn = to.map((d, i) => { const all = d * DEG - l.rest[i], own = all - before; before = all; return -own; });
      return turn.length === 3 ? [...turn, 0] : turn;
    });
  }
  // 점마다 다리 관절을 따라가는 정도. 마디에 가까운 점을 고른 뒤 이웃끼리 고르게 해 살이 부드럽게 이어지게 한다.
  function limbs(pos, index, n) {
    let w = new Float32Array(n * 4);
    const leg = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = pos[i * 3] / 32767 * 1.5, y = pos[i * 3 + 1] / 32767 * 1.5, z = pos[i * 3 + 2] / 32767 * 1.5;
      const k = (x < -.1 ? 0 : 2) + (z < 0 ? 1 : 0), l = LEGS[k];
      leg[i] = k;
      if (Math.abs(z) < .05 || x > .95) continue;
      let best = 9, seg = 0, along = 0;
      for (let s = 0; s < l.thick.length; s++) {
        const [ax, ay] = l.joints[s], dx = l.joints[s + 1][0] - ax, dy = l.joints[s + 1][1] - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
        const far = Math.hypot(x - ax - dx * t, y - ay - dy * t, z - l.z) / (l.thick[s] + ((l.thick[s + 1] || .07) - l.thick[s]) * t);
        if (far < best) { best = far; seg = s; along = t; }
      }
      if (best > 1.45 || seg === 0 && along < .34) continue;
      for (let s = 0; s <= seg; s++) w[i * 4 + s] = 1;
    }
    for (let turn = 0; turn < 26; turn++) {
      const sum = w.slice(), many = new Float32Array(n).fill(1);
      for (let t = 0; t < index.length; t += 3) for (let e = 0; e < 3; e++) {
        const a = index[t + e], b = index[t + (e + 1) % 3];
        many[a]++; many[b]++;
        for (let s = 0; s < 4; s++) { sum[a * 4 + s] += w[b * 4 + s]; sum[b * 4 + s] += w[a * 4 + s]; }
      }
      for (let i = 0; i < n; i++) for (let s = 0; s < 4; s++) sum[i * 4 + s] /= many[i];
      w = sum;
    }
    return { w, leg };
  }
  const GAIT = `
layout(location=4) in vec4 limb; layout(location=5) in float leg;
uniform vec4 stride[4]; uniform vec3 sway;
const vec2 JOINT[16] = vec2[16](${LEGS.flatMap(l => [0, 1, 2, 3].map(i => l.joints[Math.min(i, l.joints.length - 2)])).map(p => `vec2(${p.map(v => v.toFixed(3))})`)});
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
float gait(inout vec3 p, inout vec3 n) {   // 돌아간 각도를 돌려준다
  vec3 o = p;
  int k = int(leg + .5);
  vec4 a = stride[k] * limb;
  for (int i = 3; i >= 0; i--) { vec2 j = JOINT[k * 4 + i]; p.xy = rot(p.xy - j, a[i]) + j; n.xy = rot(n.xy, a[i]); }
  float nod = sway.x * smoothstep(-.35, -1., o.x) * smoothstep(.05, .45, o.y);
  p.xy = rot(p.xy - vec2(-.50, .22), nod) + vec2(-.50, .22); n.xy = rot(n.xy, nod);
  float tail = smoothstep(.84, 1.28, o.x) * smoothstep(-.50, -.30, o.y);
  p.xy = rot(p.xy - vec2(.80, .32), sway.y * tail) + vec2(.80, .32); p.z += sway.z * tail;
  return a.x + a.y + a.z + a.w + nod;
}`;
  const VERT = `#version 300 es
layout(location=0) in vec3 pos; layout(location=1) in vec4 nor; layout(location=2) in float mat; layout(location=3) in vec4 part;
uniform mat3 turn; uniform vec3 move; uniform float size, unpack, lean; uniform vec4 view;
out vec3 vObj, vNor, vPos; out vec4 vPart; out float vAo, vSpin; flat out float vMat;
${PLACE}
${GAIT}
void main() {
  vec3 p = pos * unpack, n = nor.xyz; vObj = p; vMat = mat; vPart = part; vAo = nor.w;
  vSpin = gait(p, n);
  vPos = turn * (p * size) + move;
  vNor = turn * n;
  vec2 s;
  gl_Position = place(vPos, s);
}`;
  // 말에 새긴 결: 갈기와 꼬리의 가닥, 누빈 안장 깔개와 가죽, 발굽의 테. 높이를 세 방향으로 조금씩 옮겨 읽어 법선을 기울인다.
  const CARVE = `
in vec3 vObj, vNor, vPos; in vec4 vPart; in float vAo, vSpin; flat in float vMat;
uniform mat3 turn;
float strand(vec3 o) {                       // 가닥을 가로지르는 자리
  float mane = o.x * .95 + o.y * .34 + abs(o.z) * .45 + .012 * sin(o.y * 19.);
  return o.x < .7 ? mane : mix(o.y * .9 + o.z * .5, o.x * .75 + o.z * .85 + .014 * sin(o.y * 17.), smoothstep(.96, 1.08, o.x));
}
float skin(vec3 o);                          // 몸통의 결은 테마마다 다르다
float carve(vec3 o, vec3 k) {
  float h = 0.;
  if (k.x > 0.) { float u = strand(o); h += k.x * (.0046 * sin(u * 118. + 3.5 * noise(o * 5.)) + .0026 * sin(u * 251. + 5. * noise(o * 8. + 3.))); }
  if (k.y > 0.) {
    float quilt = abs(sin((o.x + o.y) * 46.) * sin((o.x - o.y) * 46.)), pad = smoothstep(.16, .19, abs(o.x)) * smoothstep(.30, .27, abs(o.x)) + smoothstep(.06, .02, o.y) * step(abs(o.x), .27);
    h += k.y * (.0075 * sqrt(quilt) * min(pad, 1.) * step(-.12, o.y) + .0016 * noise(o * 85.) + .0016 * noise(o * 38.));
  }
  if (k.z > 0.) h += k.z * .0016 * sin(o.y * 170. + 4. * noise(o * 9.));
  float plain = 1. - max(k.x, max(k.y, k.z));
  if (plain > 0.) h += plain * skin(o);
  return h;
}
vec3 carved(vec3 n, vec3 k, out float h) {
  const float e = .0035; vec3 o = vObj;
  h = carve(o, k);
  vec3 g = (vec3(carve(o + vec3(e, 0., 0.), k), carve(o + vec3(0., e, 0.), k), carve(o + vec3(0., 0., e), k)) - h) / e;
  float c = cos(vSpin), s = sin(vSpin);
  g = turn * vec3(c * g.x - s * g.y, s * g.x + c * g.y, g.z);
  return normalize(n - (g - n * dot(g, n)));
}
`;
  const FRAG = `${COMMON}
${CARVE}
float skin(vec3 o) { return 0.; }
uniform vec3 paint[8], gold, bulb, shade, mane, saddle, hoof, eye;
uniform float gloss, warm, lit, clock;
out vec4 color;
float lamp(float id) { // 전구의 밝기. 번갈아 반짝인다.
  float a = .78 + .22 * sin(clock * 2.6 + id * 3.14159);
  return a * mix(.45, 1., lit);
}
void main() {
  vec3 n = normalize(vNor), L = normalize(vec3(-.5, .8, .6)), c;
  if (n.z < 0. && vMat > 9.) n = -n;             // 지붕과 장식판은 안쪽 면도 보인다
  // 전구 불빛: 천장 아래와 무대 위에 고인다
  float pool = lit * (.55 * smoothstep(.2, 1.3, vPos.y) + .35 * smoothstep(-.5, -1.2, vPos.y)) + .25;
  vec3 glow = bulb * warm * pool;
  if (vMat < .5) {                               // 말
    vec3 kind = smoothstep(.35, .65, vPart.xyz); float steel = kind.y * kind.z, cut;
    n = carved(n, vec3(kind.x, kind.y * (1. - steel) * .5, kind.z * (1. - steel)), cut);
    vec3 m = normalize(n + .16 * (vec3(noise(vObj * 4.5), noise(vObj * 4.5 + 7.), noise(vObj * 4.5 + 13.)) - .5));
    vec3 r = reflect(vec3(0., 0., -1.), m);
    // 화면의 한 점 안에서 반사가 많이 바뀌는 곳(다리, 갈기)은 여러 번 읽어 자글거리지 않게 한다.
    vec3 rx = dFdx(r) * .33, ry = dFdy(r) * .33;
    vec3 e = .2 * (env(r) + env(r + rx + ry) + env(r - rx - ry) + env(r + rx - ry) + env(r - rx + ry));
    vec3 soft = mix(tone[0], tone[1], .5 + .5 * dot(n, L));
    c = mix(soft, e, gloss);
    vec3 film = .5 + .5 * cos(6.283 * (vec3(0., .33, .67) + 1.1 * n.z + .3 * noise(vObj * 2.5)));
    c = mix(c, c * (.86 + .28 * film), .4 * gloss);
    float light = dot(c, vec3(.3, .5, .2)) * 1.12;
    c = mix(c, mane * (.30 + .85 * light), vPart.x * .86);
    c = mix(c, saddle * (.34 + .80 * light), vPart.y * .84);
    c = mix(c, hoof * (.34 + .80 * light), vPart.z * .85);
    c = mix(c, gold * (.35 + .95 * light), steel);
    c *= 1. - kind.x * smoothstep(.002, -.006, cut) * .34;
    c *= mix(tone[3] * .55 + .42, vec3(1.), smoothstep(.10, .46, vPart.w));                      // 골마다 색이 깊어진다
    c = mix(c, tone[5], .28 * smoothstep(.62, .95, vPart.w) * (1. - kind.y));                        // 모서리는 빛을 받는다
    c *= mix(tone[3] * .9 + .08, vec3(1.), vAo);
    c = mix(c, tone[5], .30 * pow(1. - max(n.z, 0.), 3.));
    c += tone[5] * .8 * pow(max(dot(r, L), 0.), 70.) + glow * (.25 + .5 * max(n.y, 0.));
    c = mix(c, eye, smoothstep(.034, .022, length(vec3(vObj.xy, abs(vObj.z)) - vec3(-1.048, .722, .10))) * step(.5, vPart.x + vPart.y + vPart.z + 1.));
  } else if (vMat < 3.5) {                       // 별과 보석
    n = normalize(n + vec3(vObj.xy * .8, 0.));
    vec3 r = reflect(vec3(0., 0., -1.), n);
    c = mix(env(r), gold * (.6 + .6 * max(dot(n, L), 0.)), vMat < 1.5 ? .62 : .0);
    if (vMat > 2.5) c = mix(c * paint[0] * 1.1, paint[0], .35);
    c += tone[5] * .7 * pow(max(dot(r, L), 0.), 40.);
  } else if (vMat < 4.5) {                       // 금장
    vec3 r = reflect(vec3(0., 0., -1.), n);
    float k = smoothstep(-.5, .9, r.y + .25 * sin(r.x * 5.));
    c = gold * mix(.48, 1.08, k) + tone[5] * .6 * pow(max(dot(r, L), 0.), 30.) + glow * .5;
  } else if (vMat < 19.) {                       // 칠한 나무와 천
    int i = int(vMat - 9.5);
    vec3 base = paint[i], r = reflect(vec3(0., 0., -1.), n);
    float side = .5 + .5 * dot(n, L);
    if (i == 7 && n.y > .5) {                    // 무대 바닥: 말 아래에 그림자가 진다
      float far = length(vObj.xz), dark = .5 * smoothstep(1.15, .55, far);
      for (int k = 0; k < ${HORSES}; k++) {
        float a = float(k) * ${(TAU / HORSES).toFixed(5)};
        vec2 d = vObj.xz - ${ORBIT} * vec2(sin(a), cos(a));
        vec2 q = vec2(dot(d, vec2(cos(a), -sin(a))), dot(d, vec2(sin(a), cos(a))));
        dark += .62 * exp(-q.x * q.x * 7. - q.y * q.y * 34.);
      }
      c = mix(base, base * shade, min(.8, dark)) + glow * .6;
    } else {
      c = base * mix(shade, vec3(1.), smoothstep(.05, 1., side)) + tone[5] * .12 * pow(max(dot(r, L), 0.), 18.);
      c = mix(c, env(r), .10 + .18 * pow(1. - max(n.z, 0.), 3.));
      c += base * glow * (i == 4 ? 1.5 : 1.1) + glow * (i == 4 ? .35 : .08);
    }
    c *= mix(shade, vec3(1.), vAo);
  } else {                                       // 전구
    float a = lamp(vMat - 20.);
    c = mix(bulb * .42, mix(bulb, vec3(1.), .55 * max(n.z, 0.)), a);
  }
  c = min(c, .78) + .22 * (1. - exp(-max(c - .78, 0.) / .26));  // 밝은 테마에서 흰색이 하얗게 날아가지 않게 끝을 둥글린다
  color = vec4(min(c, 1.), 1.);
}`;
  // ---- 블랙 테마: 사진처럼 보이게 빛을 실제로 계산한다(무광의 낡은 나무와 천, 변색된 놋쇠, 달빛의 그림자, 전구마다의 불빛) ----
  const LIGHT = `
const vec3 KEY = normalize(vec3(-.58, .50, .64)), KX = normalize(cross(vec3(0., 1., 0.), KEY)), KY = cross(KEY, KX);
vec3 inLight(vec3 p) { p.y -= .4; return vec3(dot(p, KX), dot(p, KY), -dot(p, KEY)) / 2.9; }`;
  const SHADOW_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 pos; uniform mat3 turn; uniform vec3 move; uniform float size, unpack;
${LIGHT}
${GAIT}
void main() { vec3 p = pos * unpack, n = p; gait(p, n); gl_Position = vec4(inLight(turn * (p * size) + move), 1.); }`;
  const SHADOW_FRAG = `#version 300 es
precision mediump float; void main() {}`;
  const REAL_FRAG = `${COMMON}
precision highp sampler2DShadow;
${CARVE}
uniform sampler2DShadow dark;
uniform vec4 bulbs[${PANELS}];            // 천장 전구: 자리와 밝기
uniform float lamps[${PANELS * 4}], clock, lit;
uniform vec3 paint[8], gold, bulb, mane, saddle, hoof;
out vec4 color;
${LIGHT}
float fbm(vec3 p) { return .55 * noise(p) + .29 * noise(p * 2.3 + 3.) + .16 * noise(p * 5.1 + 7.); }
vec3 bump(vec3 n, float h) {                 // 높이 h(장면의 길이 단위)만큼 울퉁불퉁한 면의 법선
  vec3 dx = dFdx(vPos), dy = dFdy(vPos), a = cross(dy, n), b = cross(n, dx);
  float det = dot(dx, a);
  return normalize(abs(det) * n - sign(det) * (dFdx(h) * a + dFdy(h) * b) + 1e-9);
}
vec3 shine(vec3 n, vec3 l, vec3 base, vec3 f0, float rough) {
  float nl = dot(n, l); if (nl <= 0.) return vec3(0.);
  vec3 h = normalize(l + vec3(0., 0., 1.));
  float a = rough * rough, nh = max(dot(n, h), 0.), nv = max(n.z, .05), t = nh * nh * (a * a - 1.) + 1., k = a * .5 + .1;
  float d = a * a / (t * t), g = .25 / ((nl * (1. - k) + k) * (nv * (1. - k) + k));
  return (base + (f0 + (1. - f0) * pow(1. - max(h.z, 0.), 5.)) * d * g) * nl;
}
float crackle(vec3 o) {                       // 오래된 칠의 실금
  float a = abs(noise(o * vec3(10., 19., 19.)) - .5), b = abs(noise(o * 33. + 5.) - .5);
  return max(1. - smoothstep(.0, .035, a), .7 - .7 * smoothstep(.0, .05, b)) * smoothstep(.38, .55, noise(o * 3.1 + 2.));
}
float skin(vec3 o) { return .0030 * noise(o * vec3(13., 24., 24.)) + .0012 * noise(o * vec3(22., 90., 90.)) - .0022 * crackle(o); }
float shade(vec3 p, vec3 n) {
  vec3 q = inLight(p + n * .022) * .5 + .5; q.z -= .0025;
  float turn = hash(vec3(gl_FragCoord.xy, 1.)) * 6.283, s = 0.;
  for (int i = 0; i < 6; i++) { float a = turn + float(i) * 2.4; s += texture(dark, vec3(q.xy + vec2(cos(a), sin(a)) * .0042 * sqrt(float(i) + .5), q.z)); }
  return s / 6.;
}
void main() {
  vec3 n = normalize(vNor), o = vObj, base, f0 = vec3(.04);
  if (n.z < 0. && vMat > 9.) n = -n;
  float rough = .8, ao = vAo, alpha = 1., height = 0.;
  vec3 self = vec3(0.);
  if (vMat < .5) {                           // 말: 칠이 바래고 군데군데 벗겨진 나무 조각
    vec3 kind = smoothstep(.35, .65, vPart.xyz); float steel = kind.y * kind.z, cut, bend = vPart.w * 2. - 1.;
    vec3 k = vec3(kind.x, kind.y * (1. - steel), kind.z * (1. - steel));
    n = carved(n, k, cut);
    ao = vAo * vAo * mix(.35, 1., smoothstep(-.55, .0, bend));
    float grain = noise(vec3(o.x * 7., o.y * 60., o.z * 60.)), patchy = fbm(o * 5.), fine = noise(o * 21.);
    float worn = smoothstep(.16, .46, bend + .34 * (fine - .5) + .22 * (patchy - .5));                   // 손이 닿는 모서리부터 칠이 닳는다
    float chip = smoothstep(.665, .70, fbm(o * 11. + 4.));
    base = mix(vec3(.0058, .0054, .0058), vec3(.0175, .0158, .0152), patchy);
    base = mix(base, vec3(.004, .0035, .003), crackle(o) * .8);
    vec3 wood = mix(vec3(.050, .032, .021), vec3(.135, .094, .062), grain);
    base = mix(base, wood, max(chip * .9, worn * .62));
    rough = mix(.52 + .25 * patchy, .90, max(chip, worn * .7));
    vec3 hair = mane * mix(.35, 1.9, smoothstep(-.006, .006, cut)) * (.6 + .8 * patchy);
    base = mix(base, mix(hair, wood, worn * .45), k.x); rough = mix(rough, .62, k.x); ao *= 1. - k.x * .55 * smoothstep(.001, -.006, cut);
    vec3 hide = saddle * (.55 + .75 * patchy) * mix(1., .6, smoothstep(.45, .7, fine)) * mix(1., .55, crackle(o * 1.3));
    base = mix(base, mix(hide, vec3(.052, .014, .012), worn * .35), k.y); rough = mix(rough, mix(.42, .74, patchy), k.y);
    base = mix(base, hoof * (.4 + fine), k.z);
    float tarnish = smoothstep(.35, .7, fbm(o * 14.));
    base = mix(base, mix(gold * .14, vec3(.028, .020, .014), tarnish), steel); f0 = mix(f0, mix(gold * .8, vec3(.06, .045, .03), tarnish), steel); rough = mix(rough, mix(.34, .8, tarnish), steel);
    float ball = length(vec3(o.xy, abs(o.z)) - vec3(-1.048, .722, .10));
    float e = smoothstep(.034, .026, ball) * step(.5, 1. - vPart.x);
    base = mix(base, vec3(.004), e); rough = mix(rough, .22, e); n = normalize(mix(n, normalize(vNor), e));  // 눈은 빛나지 않는 검은 유리알
  } else if (vMat < 3.5) {                   // 별과 보석
    float rust = fbm(o * 9.);
    base = vMat > 2.5 ? vec3(.030, .008, .010) : mix(vec3(.10, .075, .045), vec3(.045, .028, .018), rust);
    f0 = vMat > 2.5 ? vec3(.05) : vec3(.20, .15, .09) * (1. - .6 * rust); rough = .5 + .3 * rust; height = .006 * rust;
  } else if (vMat < 4.5) {                   // 변색된 놋쇠
    float rust = smoothstep(.28, .62, fbm(o * vec3(7., 9., 7.)) + .25 * (noise(o * 40.) - .5));
    base = mix(gold * .16, vec3(.030, .022, .016), rust);
    f0 = mix(gold * .75, vec3(.05, .04, .03), rust); rough = mix(.42, .85, rust); height = .004 * rust;
  } else if (vMat < 19.) {                   // 천과 칠한 나무
    int i = int(vMat - 9.5);
    base = paint[i];
    float r = length(o.xz), around = atan(o.x, o.z), dirt = fbm(o * 3.4), run = fbm(vec3(around * 26., o.y * 2.2, 3.));
    if (i < 2 && o.y > 1.) {                 // 천막: 올이 보이는 바랜 천, 빗물 자국
      float weave = noise(vec3(around * r * 95., o.y * 95., 0.));
      float mold = smoothstep(.50, .78, fbm(o * 9. + 2.));
      base *= (.36 + 1.25 * dirt) * (.66 + .7 * weave) * mix(1., .30, smoothstep(.45, .74, run)) * (1. - .55 * mold);
      height = .0065 * weave + .040 * fbm(vec3(around * 9., o.y * 3., 1.)) + .004 * mold; rough = .97; f0 = vec3(.02);
    } else if (i == 7 && n.y > .5) {         // 바닥 널빤지
      float plank = o.x * 6.5, id = floor(plank), edge = abs(fract(plank) - .5), g = noise(vec3(o.x * 70., o.z * 4. + id * 9., id));
      float gap = smoothstep(.455, .49, edge);
      base *= (.5 + .7 * hash(vec3(id, 2., 5.))) * (.55 + .8 * g) * (.6 + .8 * dirt);
      base = mix(base, vec3(.004), gap); height = .004 * g - .003 * gap; rough = .78;
      ao *= .35 + .65 * smoothstep(.62, 1.05, r);
      for (int k = 0; k < ${HORSES}; k++) { float a = float(k) * ${(TAU / HORSES).toFixed(5)}; vec2 d = o.xz - ${ORBIT} * vec2(sin(a), cos(a)), q = vec2(dot(d, vec2(cos(a), -sin(a))), dot(d, vec2(sin(a), cos(a)))); ao *= 1. - .6 * exp(-q.x * q.x * 7. - q.y * q.y * 34.); }
    } else {                                 // 칠한 나무: 때가 흘러내리고 칠이 일어났다
      float chip = smoothstep(.56, .59, fbm(vec3(around * 9., o.y * 7., r * 5.) + float(i) * 5.)), g = noise(vec3(around * 14., o.y * 80., r * 8.));
      float grime = smoothstep(.40, .80, fbm(o * 13. + 7.));
      base *= (.30 + 1.4 * dirt) * mix(1., .28, smoothstep(.42, .72, run)) * (.68 + .64 * g) * (1. - .5 * grime);
      base = mix(base, vec3(.060, .044, .032) * (.4 + .9 * g), chip);
      float crack = crackle(o * .8);
      base = mix(base, base * .25, crack);
      height = .010 * g * chip - .0065 * chip + .011 * dirt + .0030 * g - .0035 * crack + .003 * grime; rough = mix(.58, .95, max(chip, dirt));
      if (i == 4) ao *= .75;
    }
  } else if (vMat < 89.) {                   // 전구
    float a = lamps[int(vMat - 19.5)];
    base = vec3(.030, .024, .018); rough = .25;
    self = bulb * (a * (.5 + 2.0 * pow(max(n.z, 0.), 2.)));
  } else {                                   // 땅: 젖은 흙바닥. 멀어지면 어둠에 묻힌다
    float r = length(o.xz), d = fbm(o * 2.6), g = noise(o * 26.);
    base = vec3(.040, .034, .031) * (.4 + d) * (.7 + .5 * g); height = .03 * d + .006 * g; rough = mix(.95, .42, smoothstep(.52, .66, d));
    ao = smoothstep(1.50, 2.15, r) * .9 + .1;
    self = base * bulb * lit * 1.5 * smoothstep(1.55, 1.75, r) * smoothstep(2.6, 1.7, r);
    alpha = smoothstep(2.75, 1.75, r) * smoothstep(1.93, 1.35, abs(vPos.x) * 11. / (11. - vPos.z));
  }
  n = bump(n, height);
  // 위를 보는 면에 앉은 먼지
  if (vMat < 19.) { float dust = smoothstep(.35, .95, n.y) * smoothstep(.30, .62, fbm(o * 6. + 9.)) * .45; base = mix(base, vec3(.080, .072, .066), dust); rough = mix(rough, .97, dust); f0 = mix(f0, vec3(.03), dust); }
  // 빛: 왼쪽 앞의 찬 달빛, 하늘과 땅에서 번지는 약한 빛, 천장 전구 하나하나
  vec3 c = shine(n, KEY, base, f0, rough) * vec3(1.10, 1.28, 1.60) * .62 * shade(vPos, normalize(vNor)) * (.35 + .65 * ao);
  vec3 hemi = mix(vec3(.040, .030, .027), vec3(.060, .074, .100), .5 + .5 * n.y) * ao;
  vec3 r = reflect(vec3(0., 0., -1.), n);
  c += base * hemi + f0 * mix(vec3(.05, .035, .03), vec3(.30, .34, .42), smoothstep(-.5, .9, r.y - r.x * .4)) * ao * (1. - .6 * rough);
  c += base * vec3(.10, .13, .19) * pow(1. - max(n.z, 0.), 3.) * ao;
  for (int i = 0; i < ${PANELS}; i++) {
    vec3 d = bulbs[i].xyz - vPos; float q = dot(d, d);
    c += shine(n, d * inversesqrt(q), base, f0, rough) * bulb * (bulbs[i].w * 1.15 / (q + .05)) * (.25 + .75 * ao);
  }
  c += self;
  c = mix(c, vec3(.011, .010, .013), smoothstep(.6, -1.9, vPos.z) * .62);   // 뒤쪽은 공기에 묻힌다
  c *= 1.75;
  c = c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14);                  // 필름처럼 밝은 곳이 천천히 눕는다
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  c += (hash(vec3(gl_FragCoord.xy, fract(clock * 7.))) - .5) * .030;        // 필름 입자
  color = vec4(clamp(c, 0., 1.) * alpha, alpha);
}`;
  // ---- 스노우볼 ----
  const BALL_VERT = `#version 300 es
uniform vec4 view; uniform float lean; out vec2 q;
void main() {
  q = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2.04 - 1.02;
  gl_Position = vec4(q * ${BALL} * view.xy + view.zw, 0., 1.);
}`;
  const BALL_FRAG = `${COMMON}
in vec2 q; out vec4 color;
uniform sampler2D art, old; uniform float blend, clock, gloom, px; uniform vec3 pileHi, pileLo, bulb; uniform float lit; uniform vec4 bulbs[${PANELS}];
float lens(float p) { return p * (.90 + .10 * p * p); }  // 유리구슬의 굴절: 가운데가 아주 조금 커 보이는 정도
vec3 picture(vec2 u) { vec2 t = vec2(.5 + .5 * u.x, .5 - .5 * u.y); return mix(texture(old, t).rgb, texture(art, t).rgb, blend); }
float arc(float a, float at, float k) { return pow(max(cos(a - at), 0.), k); }
void main() {
  float p = length(q), edge = clamp((1. - p) / px + .5, 0., 1.);
  if (edge <= 0.) discard;
  float s = min(p, 1.), z = sqrt(max(0., 1. - s * s)), a = atan(q.y, q.x);
  gl_FragDepth = .5 - .125 * z * ${BALL};
  vec2 bend = q / max(s, 1e-4) * lens(s);
  float split = .010 * pow(s, 6.);
  vec3 c = vec3(picture(bend * (1. + split)).r, picture(bend).g, picture(bend * (1. - split)).b);
  if (gloom > .5) { float g = dot(c, vec3(.3, .55, .15)); c = mix(vec3(g), c, .68) * vec3(.66, .61, .60) * (.72 + .5 * smoothstep(-.6, .9, dot(q, vec2(-.35, .8)))); }
  c *= .66 + .4 * z;
  // 바닥에 쌓인 눈
  float top = -.67 + .03 * sin(q.x * 4. + 1.) + .2 * pow(abs(q.x), 2.6), deep = top - q.y;
  vec3 drift = mix(pileHi, pileLo, smoothstep(0., .36, deep)) + (hash(vec3(floor(q * 90.), 1.)) - .5) * .06;
  c = mix(c, drift, smoothstep(-.008, .012, deep) * .97);
  c += pileHi * .22 * exp(-abs(deep) * 26.) * smoothstep(1., .8, s);
  // 천장 전구가 켜지면 구슬 속 그림과 쌓인 눈이 위에서부터 따뜻하게 밝아지고, 유리에는 전구가 하나하나 비쳐 함께 돈다
  vec3 N = vec3(q, z), mirror = reflect(vec3(0., 0., -1.), N);
  float wash = 0., spark = 0., bloom = 0.;
  for (int i = 0; i < ${PANELS}; i++) {
    vec3 d = bulbs[i].xyz - N * ${BALL}; float far = dot(d, d), w = bulbs[i].w;
    d *= inversesqrt(far);
    wash += w * max(dot(N, d) * .75 + .25, 0.) / (far + .35);
    float m = max(dot(mirror, d), 0.);
    spark += w * smoothstep(.9965, .9988, m); bloom += w * pow(m, 60.);
  }
  wash *= mix(1., .45, smoothstep(.5, -.9, q.y));
  c *= mix(1., .80, gloom) + bulb * wash * mix(.22, .85, gloom);
  c += bulb * wash * mix(.050, .070, gloom);
  c += pileHi * bulb * smoothstep(-.008, .012, deep) * lit * mix(.06, .34, gloom) * smoothstep(.95, .1, abs(q.x));
  // 구의 그늘과 유리벽
  float side = length(q - vec2(-.25, .30));
  c *= 1. - mix(.50, .80, gloom) * smoothstep(.55, 1.28, side);
  c *= 1. - .22 * exp(-pow((s - .915) / .022, 2.));
  // 유리에 맺힌 빛
  vec3 hi = tone[5];
  float k = mix(1., .16, gloom);
  c += hi * k * (.34 * arc(a, -.78, 2.) * exp(-pow((s - .88) / .07, 2.)) + .60 * arc(a, -.78, 4.) * exp(-pow((s - .955) / .014, 2.)));
  c += hi * k * (.30 * arc(a, 2.3, 2.) * exp(-pow((s - .93) / .035, 2.)) + .55 * arc(a, 2.3, 2.) * exp(-pow((s - .982) / .012, 2.)));
  c += hi * k * .30 * exp(-pow((s - .985) / .012, 2.));
  c = mix(c, env(reflect(vec3(0., 0., -1.), normalize(vec3(q, z + .02)))), mix(.40, .05, gloom) * pow(s, 9.));
  float deg = degrees(a), pane = smoothstep(.55, .57, s) * smoothstep(.83, .80, s) * max(smoothstep(130., 132., deg) * smoothstep(161., 158., deg), smoothstep(105., 108., deg) * smoothstep(128., 126., deg));
  c += hi * pane * mix(.62, .05, smoothstep(.95, .35, dot(q, normalize(vec2(-1., 1.))))) * mix(1., .10, gloom);
  c += mix(bulb, vec3(1.), .5) * min(spark, 1.) * .9 + bulb * bloom * mix(.24, .40, gloom);   // 유리에 비친 전구
  if (gloom > .5) c += vec3(.15, .17, .21) * exp(-dot(q - vec2(-.50, .52), q - vec2(-.50, .52)) * 9.) * (.7 + .3 * noise(vec3(q * 7., 3.)));  // 유리에 번진 달빛
  if (gloom > .5) {                        // 먼지 앉은 유리와 필름 입자
    float grime = noise(vec3(q * 5., 2.)) * noise(vec3(q * 23., 5.));
    c = mix(c, vec3(.30, .28, .27), .20 * grime + .10 * smoothstep(.2, 1., q.y) * noise(vec3(q * 9., 8.)));
    c += (hash(vec3(floor(gl_FragCoord.xy), fract(clock * 7.))) - .5) * .030;
  }
  color = vec4(min(c, 1.), 1.) * edge;
}`;
  // ---- 전구 둘레의 빛무리 ----
  const HALO_VERT = `#version 300 es
layout(location=0) in vec4 lampPos;
uniform mat3 turn; uniform float lean, dot_; uniform vec4 view; uniform float lamps[${PANELS * 4}], gloom; out float id, glow;
${PLACE}
void main() { vec3 p = turn * lampPos.xyz; p.z += .06; vec2 s; gl_Position = place(p, s); id = lampPos.w; glow = lamps[int(id)]; gl_PointSize = dot_ * 11. / (11. - p.z); }`;
  const HALO_FRAG = `#version 300 es
precision highp float;
in float id, glow; out vec4 color; uniform vec3 bulb; uniform float clock, lit, gloom;
void main() {
  float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard;
  float a = gloom > .5 ? glow * (.05 * pow(1. - d, 1.6) + .34 * pow(1. - d, 7.)) : (.75 + .25 * sin(clock * 2.6 + id * 3.14159)) * lit * pow(1. - d, 2.6) * .30;
  color = vec4(bulb * a, a * .35);
}`;

  // ---- 모양 만들기: 위치 3, 법선 3, 그늘 1, 재질 1(0 말과 같은 금속, 1 별, 3 보석, 4 금장, 10~17 칠, 20~ 전구) ----
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const round = (r, y, a) => [Math.sin(a) * r, y, Math.cos(a) * r];  // 둘레의 한 점
  const GOLD = 4, PAINT = 10, LAMP = 20;
  function shape() {
    const data = [], index = [], lamps = [];
    const add = (p, n, ao, mat) => { data.push(...p, ...n, ao, mat); return data.length / 8 - 1; };
    const s = {
      data, index, lamps,
      face(a, b, c, mat) { const n = unit(cross(sub(b, a), sub(c, a))); index.push(...[a, b, c].map(p => add(p, n, 1, mat))); },
      // f(u, v)가 {p, n, ao}를 주는 면. n이 없으면 이웃한 점으로 구한다(바깥이 u 증가 × v 증가 방향이 되게).
      grid(rows, cols, f, mat) {
        const base = data.length / 8, at = (u, v) => f(u, v).p;
        for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
          const u = i / rows, v = j / cols, o = f(u, v), e = 1e-3;
          const n = o.n || cross(sub(at(u, v + e), at(u, v - e)), sub(at(u + e, v), at(u - e, v)));
          add(o.p, unit(n), o.ao === undefined ? 1 : o.ao, mat);
        }
        for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
          const a = base + i * (cols + 1) + j, b = a + cols + 1;
          index.push(a, b, a + 1, a + 1, b, b + 1);
        }
      },
      ball(p, r, mat, rows = 6, cols = 9) {
        s.grid(rows, cols, (u, v) => { const a = u * Math.PI, b = v * TAU, n = [Math.sin(a) * Math.cos(b), -Math.cos(a), Math.sin(a) * Math.sin(b)]; return { p: p.map((x, i) => x + n[i] * r), n }; }, mat);
      },
      lamp(p, r) { const id = lamps.length / 4; lamps.push(...p, id); s.ball(p, r, LAMP + id); },
      // 곡선 line(t)를 따라가는 가는 관
      tube(line, steps, r, mat, sides = 6) {
        s.grid(steps, sides, (u, v) => {
          const p = line(u), d = unit(sub(line(u + 1e-3), line(u - 1e-3))), a = unit(cross(d, Math.abs(d[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), b = cross(d, a), k = v * TAU;
          const n = a.map((x, i) => x * Math.cos(k) + b[i] * Math.sin(k));
          return { p: p.map((x, i) => x + n[i] * r), n };
        }, mat);
      },
      ring(R, y, r, mat) { s.tube(t => round(R, y, t * TAU), 96, r, mat); },
    };
    return s;
  }
  // 꼬인 기둥(y0 아래 → y1 위)
  function pole(s, x, z, y0, y1, k, mat) {
    const twist = 34;
    s.grid(Math.ceil((y1 - y0) * 60), 10, (u, v) => {
      const y = y0 + (y1 - y0) * u, a = v * TAU, w = 2 * a - y * twist, r = k * (.040 + .010 * Math.cos(w)), dr = -k * .020 * Math.sin(w), dy = k * .010 * Math.sin(w) * twist, ca = Math.cos(a), sa = Math.sin(a);
      return { p: [x + r * ca, y, z + r * sa], n: [ca * r + dr * sa, -dy * r, sa * r - dr * ca] };
    }, mat);
  }
  // 납작한 별 모양: 바깥 점들을 앞뒤 가운데와 잇는다. to는 만든 점을 제자리로 옮긴다.
  function gem(s, outline, depth, mat, to) {
    for (let i = 0; i < outline.length; i++) {
      const a = [...outline[i], 0], b = [...outline[(i + 1) % outline.length], 0];
      s.face(to([0, 0, depth]), to(a), to(b), mat);
      s.face(to([0, 0, -depth]), to(b), to(a), mat);
    }
  }
  // 돌려 깎은 모양: prof는 아래에서 위로 [높이, 반지름]. 점 사이는 부드럽게 잇는다.
  function lathe(s, prof, mat) {
    const at = t => {
      const k = Math.min(prof.length - 2, Math.floor(t)), f = t - k, P = i => prof[Math.max(0, Math.min(prof.length - 1, i))];
      return [0, 1].map(j => { const a = P(k - 1)[j], b = P(k)[j], c = P(k + 1)[j], d = P(k + 2)[j]; return b + .5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a))); });
    };
    s.grid((prof.length - 1) * 4, 20, (u, v) => { const [y, r] = at(u * (prof.length - 1)); return { p: round(Math.max(r, .0015), y, v * TAU) }; }, mat);
  }
  // 바깥선 poly(반시계 방향)를 앞뒤로 depth만큼 두께가 있는 판으로. 앞뒤 면은 귀 자르기로 나눈다.
  function extrude(s, poly, depth, mat) {
    const n = poly.length, left = [...poly.keys()], tris = [];
    const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const inside = (p, a, b, c) => turn(a, b, p) > 0 && turn(b, c, p) > 0 && turn(c, a, p) > 0;
    while (left.length > 3) {
      let cut = false;
      for (let k = 0; k < left.length; k++) {
        const i = left[(k + left.length - 1) % left.length], j = left[k], l = left[(k + 1) % left.length];
        if (turn(poly[i], poly[j], poly[l]) <= 0) continue;
        if (left.some(m => m !== i && m !== j && m !== l && inside(poly[m], poly[i], poly[j], poly[l]))) continue;
        tris.push([i, j, l]); left.splice(k, 1); cut = true; break;
      }
      if (!cut) break;
    }
    tris.push(left.slice(0, 3));
    const at = (i, z) => [poly[i][0], poly[i][1], z];
    for (const [a, b, c] of tris) { s.face(at(a, depth), at(b, depth), at(c, depth), mat); s.face(at(a, -depth), at(c, -depth), at(b, -depth), mat); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; s.face(at(i, depth), at(i, -depth), at(j, -depth), mat); s.face(at(i, depth), at(j, -depth), at(j, depth), mat); }
  }
  const five = (R, r) => Array.from({ length: 10 }, (_, i) => { const a = i * TAU / 10, k = i % 2 ? r : R; return [-Math.sin(a) * k, Math.cos(a) * k]; });

  // 함께 도는 것: 지붕, 장식판, 천장, 기둥, 무대
  function carousel() {
    const s = shape(), step = TAU / PANELS, sin = Math.sin, PI = Math.PI;
    // 천막: 두 색이 번갈아 나오고 처마에서 꼭대기로 휘어 오른다. 솔기 사이가 살짝 처진다.
    const APEX = 2.30, EAVE = RIM + .33, ease = u => Math.pow(u, 1.55);
    for (let i = 0; i < STRIPES; i++) {
      const a0 = i * TAU / STRIPES;
      s.grid(10, 6, (u, v) => ({ p: round((1.50 - 1.43 * u) * (1 - .035 * sin(PI * v) * (1 - u)), EAVE + (APEX - EAVE) * ease(u) - .03 * sin(PI * v) * sin(PI * u), a0 + v * TAU / STRIPES) }), PAINT + i % 2);
      s.tube(t => round(1.505 - 1.43 * t, EAVE + .006 + (APEX - EAVE) * ease(Math.max(0, t)), a0), 10, .011, GOLD, 5);
    }
    s.ball([0, APEX + .01, 0], .085, GOLD, 8, 12);
    // 장식판: 칸마다 가운데가 볼록하고 위는 솟고 아래는 물결처럼 늘어진다.
    const face = v => 1.52 + .05 * sin(PI * v), low = v => RIM - .10 * sin(PI * v), high = v => RIM + .31 + .07 * sin(PI * v);
    for (let i = 0; i < PANELS; i++) {
      const a0 = (i - .5) * step, mid = i * step;
      s.grid(4, 10, (u, v) => ({ p: round(face(v), low(v) + (high(v) - low(v)) * u, a0 + v * step) }), PAINT + 2);
      s.tube(t => round(face(t) + .006, low(t), a0 + t * step), 12, .017, GOLD);
      s.tube(t => round(face(t) + .006, high(t), a0 + t * step), 12, .017, GOLD);
      // 타원 메달과 그 안의 별
      const on = (x, y, out) => { const p = round(1.575 + out, RIM + .145 + y, mid); return [p[0] + Math.cos(mid) * x, p[1], p[2] - sin(mid) * x]; };
      s.grid(3, 20, (u, v) => ({ p: on(Math.cos(-v * TAU) * .20 * u, sin(-v * TAU) * .115 * u, .022 * (1 - u * u)), n: round(1, .2 * u * sin(-v * TAU), mid) }), PAINT + 3);
      s.tube(t => on(Math.cos(t * TAU) * .20, sin(t * TAU) * .115, .016), 22, .013, GOLD, 5);
      gem(s, five(.078, .034), .022, 1, p => on(p[0], p[1], .03 + p[2]));
      s.lamp(round(1.555, RIM - .005, a0), .034);
      s.lamp(round(1.555, RIM + .315, a0), .034);
    }
    // 천장과 안쪽 전구
    s.grid(4, 48, (u, v) => ({ p: round(1.5 - 1.4 * u, RIM + .05 + .16 * u, v * TAU), n: [0, -1, .25] }), PAINT + 4);
    for (let i = 0; i < PANELS; i++) {
      s.tube(t => round(1.48 - 1.36 * t, RIM + .04 + .155 * t, (i + .5) * step), 2, .011, GOLD, 4);
      s.lamp(round(1.16, RIM + .065, i * step), .028);
    }
    // 무대: 바닥, 금테, 칸이 나뉜 옆면과 늘어뜨린 장식, 아랫단
    s.grid(8, 72, (u, v) => ({ p: round(1.50 * (1 - u), FLOOR, v * TAU), n: [0, 1, 0] }), PAINT + 7);
    s.ring(1.505, FLOOR - .012, .026, GOLD);
    for (let i = 0; i < PANELS; i++) {
      const a0 = (i - .5) * step, mid = i * step;
      s.grid(3, 8, (u, v) => ({ p: round(1.465 + .03 * sin(PI * v), FLOOR - .35 + .33 * u, a0 + v * step), ao: .72 + .28 * Math.min(1, (1 - u) * 3) }), PAINT + (i % 2 ? 1 : 5));
      s.tube(t => round(1.505 + .02 * sin(PI * t), FLOOR - .075 - .10 * sin(PI * t), a0 + t * step), 10, .016, GOLD);
      s.tube(t => round(1.50 + .02 * sin(PI * t), FLOOR - .065 - .045 * sin(PI * t), a0 + t * step), 10, .010, GOLD, 5);
      const on = p => { const q = round(1.515 + p[2], FLOOR - .245 + p[1], mid); return [q[0] + Math.cos(mid) * p[0], q[1], q[2] - sin(mid) * p[0]]; };
      gem(s, [[0, .062], [-.045, 0], [0, -.062], [.045, 0]], .025, 3, on);
      s.lamp(round(1.53, FLOOR - .075, a0), .032);
    }
    s.grid(3, 72, (u, v) => { const q = [[1.60, -.455, 1, 0], [1.60, -.375, 1, .1], [1.585, -.355, .6, .8], [1.45, -.35, 0, 1]][Math.round(u * 3)]; const a = v * TAU; return { p: round(q[0], FLOOR + q[1], a), n: round(q[2], q[3], a) }; }, PAINT + 6);
    s.ring(1.60, FLOOR - .365, .018, GOLD);
    s.ring(1.60, FLOOR - .455, .020, GOLD);
    for (let i = 0; i < HORSES; i++) { const p = round(ORBIT, 0, i * TAU / HORSES); pole(s, p[0], p[2], FLOOR, RIM + .08, .72, GOLD); }
    return s;
  }
  // 가만히 있는 것: 스노우볼 받침
  function stand() {
    const s = shape(), line = [[.66, FLOOR + .004], [.66, FLOOR + .07], [.56, FLOOR + .12], [.50, FLOOR + .20], [.56, FLOOR + .30], [.60, FLOOR + .36]];
    const at = u => { const k = Math.min(line.length - 1.001, Math.max(0, u * (line.length - 1))), i = Math.floor(k), f = k - i, m = f * f * (3 - 2 * f); return [line[i][0] + (line[i + 1][0] - line[i][0]) * m, line[i][1] + (line[i + 1][1] - line[i][1]) * f]; };
    s.grid(20, 48, (u, v) => { const q = at(u); return { p: round(q[0], q[1], v * TAU) }; }, PAINT + 5);
    s.ring(.66, FLOOR + .07, .022, GOLD);
    s.ring(.505, FLOOR + .20, .020, GOLD);
    return s;
  }

  // 앨범아트가 없을 때 스노우볼에 담기는 겨울밤
  function winter(gloom) {
    const N = 512, c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = c.height = N;
    const fill = stops => { const g = x.createLinearGradient(0, 0, 0, N); stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s)); return g; };
    x.fillStyle = gloom ? fill(['#0c0a12', '#231823', '#43262b', '#5a3a34']) : fill(['#141d45', '#3a4f8f', '#93a5d6', '#dfe6f7']);
    x.fillRect(0, 0, N, N);
    x.fillStyle = gloom ? '#b9774f' : '#fff6df'; x.shadowColor = x.fillStyle; x.shadowBlur = 60;
    x.beginPath(); x.arc(346, 144, 29, 0, TAU); x.fill(); x.shadowBlur = 0;
    const hill = (y, a, col) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, N); for (let i = 0; i <= N; i += 8) x.lineTo(i, y + a * Math.sin(i / 79 + y)); x.lineTo(N, N); x.fill(); };
    const tree = (u, v, h, col) => { x.fillStyle = col; for (let i = 0; i < 4; i++) { const w = h * (.16 + .075 * i), t = v - h + h * .2 * i; x.beginPath(); x.moveTo(u, t); x.lineTo(u + w, t + h * .4); x.lineTo(u - w, t + h * .4); x.fill(); } };
    const col = gloom ? ['#2c1c22', '#1d1218', '#3a282b', '#120b10', '#4a3836'] : ['#6d82bb', '#33477f', '#b5c3e6', '#1d2c5c', '#e6ecfa'];
    hill(320, 17, col[0]);
    for (let i = 0; i < 13; i++) tree(21 + i * 39, 350 + i * 7 % 15, 50 + i * 11 % 30, col[1]);
    hill(368, 13, col[2]);
    tree(128, 410, 144, col[3]); tree(187, 418, 98, col[3]); tree(395, 414, 120, col[3]);
    hill(414, 11, col[4]);
    return c;
  }

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl) return null;
    let solid, real, shadow, glass, halo, parts, horse, pics, ready = false, asked = false;
    let on = false, playing = false, speed = 0, angle = .5, clock = 0, last = 0, raf = 0, theme = 'blue';
    let push = 0, held = 0;               // 옆으로 넘길 때 손가락을 따라 도는 만큼, 손을 뗀 뒤 남은 빠르기
    let wanted = null, shown = null, blend = 1;  // 스노우볼에 담을 그림(주소 + 흐림 여부)

    function program(vert, frag, names) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
        const o = gl.createShader(type);
        gl.shaderSource(o, src); gl.compileShader(o);
        if (!gl.getShaderParameter(o, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(o));
        gl.attachShader(p, o);
      }
      gl.linkProgram(p);
      const u = { program: p };
      for (const n of names.split(' ')) u[n] = gl.getUniformLocation(p, n);
      return u;
    }
    const buffer = (type, data) => { gl.bindBuffer(type, gl.createBuffer()); gl.bufferData(type, data, gl.STATIC_DRAW); };
    function build() {
      solid = program(VERT, FRAG, 'turn move size unpack lean view tone paint gold bulb shade mane saddle hoof eye gloss warm lit gloom clock stride sway');
      real = program(VERT, REAL_FRAG, 'turn move size unpack lean view tone dark bulbs lamps clock lit paint gold bulb mane saddle hoof stride sway');
      shadow = program(SHADOW_VERT, SHADOW_FRAG, 'turn move size unpack stride sway');
      shadow.frame = null;
      glass = program(BALL_VERT, BALL_FRAG, 'view lean tone art old blend clock gloom px pileHi pileLo bulb lit bulbs');
      halo = program(HALO_VERT, HALO_FRAG, 'turn lean dot_ view bulb clock lit gloom lamps');
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.clearColor(0, 0, 0, 0);
      const upload = s => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        buffer(gl.ARRAY_BUFFER, new Float32Array(s.data));
        for (const [i, n, at] of [[0, 3, 0], [1, 4, 12], [2, 1, 28]]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 32, at); }
        buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(s.index));
        return { vao, count: s.index.length, unpack: 1 };
      };
      const all = carousel(), star = shape();
      // 꼭대기 장식: 돌려 깎은 놋쇠 첨탑(받침 고리, 항아리, 양파 모양 꼭지, 바늘)
      lathe(star, [[-.20, .028], [-.13, .028], [-.125, .044], [-.105, .044], [-.095, .026], [-.06, .024], [-.05, .036], [-.04, .036], [-.03, .026], [-.01, .050], [.02, .062], [.05, .052], [.07, .026], [.08, .032], [.09, .032], [.10, .018], [.12, .040], [.15, .048], [.18, .034], [.20, .012], [.22, .007], [.27, .002]], GOLD);
      const ground = shape();
      ground.grid(12, 64, (u, v) => ({ p: round(2.9 - 1.6 * u, FLOOR - .47, v * TAU), n: [0, 1, 0] }), 90);
      parts = { all: upload(all), stand: upload(stand()), star: upload(star), ground: upload(ground) };
      parts.lamps = { vao: gl.createVertexArray(), count: all.lamps.length / 4 };
      gl.bindVertexArray(parts.lamps.vao);
      buffer(gl.ARRAY_BUFFER, new Float32Array(all.lamps));
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);

      // 말: 위치 int16, 법선과 그늘 int8, 부위(갈기, 안장, 발굽, 볼록한 정도) uint8
      const raw = Uint8Array.from(atob(window.HORSE_MESH), ch => ch.charCodeAt(0)).buffer, head = new Uint32Array(raw, 0, 2), n = head[0];
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      // 값마다 버퍼를 나눈다. 한 버퍼에 이어 두면 점 수에 따라 시작 자리가 4의 배수가 아니게 되고, 폰(Adreno)은 그때 값을 밀려 읽는다.
      buffer(gl.ARRAY_BUFFER, new Uint8Array(raw, 8, n * 6));
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, true, 6, 0);
      buffer(gl.ARRAY_BUFFER, new Uint8Array(raw, 8 + n * 6, n * 4));
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.BYTE, true, 4, 0);
      buffer(gl.ARRAY_BUFFER, new Uint8Array(raw, 8 + n * 10, n * 4));
      gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 4, 0);
      buffer(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(raw, 8 + n * 14, head[1] * 2));
      const limb = limbs(new Int16Array(raw, 8, n * 3), new Uint16Array(raw.slice(8 + n * 14, 8 + n * 14 + head[1] * 2)), n);
      buffer(gl.ARRAY_BUFFER, limb.w);
      gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 0, 0);
      buffer(gl.ARRAY_BUFFER, limb.leg);
      gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, 0, 0);
      horse = { vao, count: head[1], unpack: 1.5 };
      gl.bindVertexArray(null);
      gl.vertexAttrib1f(2, 0);
      gl.vertexAttrib4f(3, 0, 0, 0, .5);
      gl.vertexAttrib4f(4, 0, 0, 0, 0);
      gl.vertexAttrib1f(5, 0);

      pics = [0, 1].map(() => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([60, 70, 110, 255]));
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        return t;
      });
      ready = true;
      shown = null;
      if (wanted) picture(wanted);
    }
    // 처음 켤 때만 말 모델을 읽는다.
    function load() {
      if (window.HORSE_MESH) { build(); return; }
      const s = document.createElement('script');
      s.src = 'horse.js';
      s.onload = () => { build(); draw(); };
      document.head.append(s);
    }

    // 스노우볼 속 그림을 바꾼다. 앞 그림에서 부드럽게 넘어간다.
    function setPicture(source, key, hide) {
      if (key !== wanted.key || !ready) return;
      const N = 512, c = document.createElement('canvas'), x = c.getContext('2d');
      c.width = c.height = N;
      const w = source.naturalWidth || source.width, h = source.naturalHeight || source.height, k = N / Math.min(w, h);
      if (hide) { // 앨범아트 숨기기: 형체와 색만 남게 흐린다
        const t = document.createElement('canvas'); t.width = t.height = 40;
        t.getContext('2d').drawImage(source, (40 - w * 40 / Math.min(w, h)) / 2, (40 - h * 40 / Math.min(w, h)) / 2, w * 40 / Math.min(w, h), h * 40 / Math.min(w, h));
        x.imageSmoothingQuality = 'high';
        if ('filter' in x) x.filter = 'blur(9px)';
        x.drawImage(t, -14, -14, N + 28, N + 28);
      } else x.drawImage(source, (N - w * k) / 2, (N - h * k) / 2, w * k, h * k);
      pics.reverse();
      gl.bindTexture(gl.TEXTURE_2D, pics[0]);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); } catch { if (key !== 'none') { wanted = { key: 'none' }; picture(wanted); } return; }
      blend = shown === null ? 1 : 0;
      shown = key;
      run(); draw();
    }
    function picture(p) {
      if (!p.url) { setPicture(winter(THEMES[theme].gloom), p.key, false); return; }
      const im = new Image();
      im.onload = () => setPicture(im, p.key, p.hide);
      im.onerror = () => { if (wanted.key === p.key && ready) setPicture(winter(THEMES[theme].gloom), p.key, false); };
      im.src = p.url;
    }

    const spin = (a, tip) => { // y축으로 a만큼 돌리고, 말이 앞뒤로 tip만큼 기운다
      const c = Math.cos(a), s = Math.sin(a), p = Math.cos(tip), q = Math.sin(tip);
      return [c * p, q, -s * p, -c * q, p, s * q, s, 0, c];
    };
    function put(u, part, turn, x, y, z, size, sway = [0, 0, 0]) {
      gl.uniform3fv(u.sway, sway);
      gl.uniformMatrix3fv(u.turn, false, turn);
      gl.uniform3f(u.move, x, y, z);
      gl.uniform1f(u.size, size);
      gl.uniform1f(u.unpack, part.unpack);
      gl.bindVertexArray(part.vao);
      gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_SHORT, 0);
    }
    function scene(u, turned) {
      put(u, parts.all, spin(turned, 0), 0, 0, 0, 1);
      put(u, parts.stand, spin(0, 0), 0, 0, 0, 1);
      put(u, parts.star, spin(.42 * Math.sin(clock * .5) + .12, 0), 0, 2.50, 0, .78);
      for (let i = 0; i < HORSES; i++) {
        const a = turned + i * TAU / HORSES, beat = clock * (THEMES[theme].gloom ? 2 : 2.6) + i * 1.9;
        gl.uniform4fv(u.stride, stride(beat));
        put(u, horse, spin(a, .055 * Math.cos(beat)), Math.sin(a) * ORBIT, HORSE_Y + .055 * Math.sin(beat), Math.cos(a) * ORBIT, HORSE_SCALE, [.085 * Math.cos(beat + .7), .16 * Math.sin(beat - .6), .05 * Math.sin(beat * .5)]);
      }
    }
    // 달빛 쪽에서 본 깊이를 그려 둔다. 이것으로 그림자가 진다.
    const DARK = 1536;
    function drawShadow(turned) {
      if (!shadow.frame) {
        shadow.map = gl.createTexture();
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, shadow.map);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, DARK, DARK);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        shadow.frame = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadow.map, 0);
        gl.drawBuffers([gl.NONE]);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.frame);
      gl.viewport(0, 0, DARK, DARK);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadow.program);
      scene(shadow, turned);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // 전구 밝기. 밝은 테마는 번갈아 반짝이고, 블랙은 셋 중 하나는 꺼져 있고, 몇 개는 접촉이 나빠 깜빡인다.
    const glows = new Float32Array(PANELS * 4);
    function flicker() {
      if (!THEMES[theme].gloom) { for (let i = 0; i < glows.length; i++) glows[i] = (.78 + .22 * Math.sin(clock * 2.6 + i * Math.PI)) * speed; return; }
      for (let i = 0; i < glows.length; i++) {
        const h = Math.abs(Math.sin(i * 127.1 + 3.7) * 43758.5) % 1, f = Math.sin(clock * 11 + i * 5) * Math.sin(clock * 4.7 + i * 2.3) + .5 * Math.sin(clock * 1.3 + i);
        glows[i] = (h < .34 ? 0 : h < .5 ? (f > -.35 ? .62 : .10) : .86 + .06 * Math.sin(clock * 2 + i)) * (.12 + .88 * speed);
      }
    }
    function draw() {
      if (!ready || !on || gl.isContextLost()) return;
      const k = Math.min(2.5, window.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * k), h = Math.round(canvas.clientHeight * k);
      if (!w || !h) return;
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const t = THEMES[theme] || THEMES.blue, turned = angle + push, lean = t.gloom * .022;
      const common = u => {
        gl.useProgram(u.program);
        gl.uniform4f(u.view, 2 / SIZE.w, 2 / SIZE.h, 0, 1 - 2 * SIZE.top / SIZE.h);
        gl.uniform1f(u.lean, lean);
        if (u.tone) gl.uniform3fv(u.tone, t.horse.flat());
        gl.uniform3fv(u.bulb, t.bulb);
        gl.uniform1f(u.clock, clock);
        gl.uniform1f(u.lit, speed);
        gl.uniform1f(u.gloom, t.gloom);
      };
      gl.disable(gl.BLEND);
      flicker();
      const bulbs = Array.from({ length: PANELS }, (_, i) => [...round(1.16, RIM + .03, turned + i * TAU / PANELS), glows[PANELS * 2 + i]]).flat();
      if (t.gloom) drawShadow(turned);
      gl.viewport(0, 0, w, h);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const u = t.gloom ? real : solid;
      common(u);
      gl.uniform3fv(u.paint, t.paint.flat());
      for (const n of ['gold', 'mane', 'saddle', 'hoof']) gl.uniform3fv(u[n], t[n]);
      if (t.gloom) {
        gl.uniform1i(u.dark, 2);
        gl.uniform1fv(u.lamps, glows);
        gl.uniform4fv(u.bulbs, bulbs);
      } else {
        for (const n of ['shade', 'eye']) gl.uniform3fv(u[n], t[n]);
        gl.uniform1f(u.gloss, t.gloss);
        gl.uniform1f(u.warm, t.warm);
      }
      scene(u, turned);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      if (t.gloom) put(u, parts.ground, spin(0, 0), 0, 0, 0, 1);
      common(glass);
      gl.uniform4fv(glass.bulbs, bulbs);
      [pics[0], pics[1]].forEach((p, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, p); });
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(glass.art, 0); gl.uniform1i(glass.old, 1);
      gl.uniform1f(glass.blend, blend * blend * (3 - 2 * blend));
      gl.uniform1f(glass.px, SIZE.w / (w * BALL));
      gl.uniform3fv(glass.pileHi, t.pile[0]); gl.uniform3fv(glass.pileLo, t.pile[1]);
      gl.bindVertexArray(null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (speed > .01) {
        common(halo);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        gl.uniformMatrix3fv(halo.turn, false, spin(turned, 0));
        gl.uniform1f(halo.dot_, (t.gloom ? .90 : .30) * w / SIZE.w);
        if (t.gloom) gl.uniform1fv(halo.lamps, glows);
        gl.bindVertexArray(parts.lamps.vao);
        gl.drawArrays(gl.POINTS, 0, parts.lamps.count);
        gl.depthMask(true);
      }
      gl.bindVertexArray(null);
    }
    function tick(now) {
      raf = 0;
      if (!on) return;
      const gap = now - last;
      if (gap >= FRAME - 4) {
        const dt = Math.min(.1, gap / 1000);
        last = now;
        // 재생하면 서서히 빨라지며 전구가 켜지고, 멈추면 서서히 선다.
        speed += ((playing ? 1 : 0) - speed) * Math.min(1, dt * 1.8);
        if (!playing && speed < .01) speed = 0;
        angle = (angle - TAU / (THEMES[theme] || THEMES.blue).turn * speed * dt + held * dt) % TAU;
        held *= Math.max(0, 1 - dt * 2.6);
        if (Math.abs(held) < .02) held = 0;
        clock += speed * dt;
        blend = Math.min(1, blend + dt * 2);
        draw();
      }
      run();
    }
    const run = () => { if (on && !raf && (playing || speed || held || blend < 1)) { if (performance.now() - last > 200) last = performance.now(); raf = requestAnimationFrame(tick); } };
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); ready = false; });
    canvas.addEventListener('webglcontextrestored', () => { build(); draw(); });

    return {
      // 바뀐 것이 있을 때만 다시 그린다. 자주 불러도 된다. art: 앨범아트 주소(없으면 ''), hide: 앨범아트 숨기기
      update(s) {
        const fresh = s.on && !on || s.theme !== theme;
        on = s.on; theme = THEMES[s.theme] ? s.theme : 'blue'; playing = s.on && s.playing;
        if (!on) return;
        const key = s.art ? (s.hide ? 'hide:' : 'show:') + s.art : 'none' + THEMES[theme].gloom;
        if (!wanted || wanted.key !== key) { wanted = { key, url: s.art, hide: s.hide }; if (ready) picture(wanted); }
        if (!asked) { asked = true; load(); }
        if (fresh) draw();
        run();
      },
      // 옆으로 넘기는 손가락을 따라 돈다. 놓으면(null) 그 자리에서 빠르기가 남아 조금 더 돈다.
      drag(dx, v) {
        if (!on) return;
        if (dx === null) { angle += push; push = 0; held = Math.max(-4, Math.min(4, (v || 0) * 2.2)); run(); } else push = dx / canvas.clientWidth * 1.9;
        draw();
      },
      redraw: draw,
    };
  }
  window.Carousel = { create };
})();
