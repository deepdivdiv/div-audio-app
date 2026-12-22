// 옛 WebView 보정. 이북리더기(팔마 등)는 WebView를 업데이트하지 않는 기기가 많아 Chrome 80대에서도 화면이 맞아야 한다.
// 새 WebView에서는 아무 일도 하지 않는다. style.css, theme.css 바로 다음에 불러온다.
(function () {
  'use strict';
  const has = (k, v) => window.CSS && CSS.supports(k, v);
  const root = document.documentElement;

  // 105 미만: 컨테이너 단위(cqw)가 없어 앨범아트 크기를 직접 잰다. 회전목마는 이 단위로 자리를 잡아서 쓸 수 없다(app.js shapeNow).
  if (!has('width', '1cqw')) {
    window.__noCarousel = true;
    document.addEventListener('DOMContentLoaded', () => {
      const wrap = document.querySelector('.artWrap');
      if (!wrap) return;
      new ResizeObserver(([e]) => {
        const n = Math.floor(Math.min(e.contentRect.width, e.contentRect.height));
        if (n > 0) root.style.setProperty('--artSize', n + 'px');
      }).observe(wrap);
    });
  }

  // 84 미만: flex의 gap이 없다. (supports로는 알 수 없어서 직접 재 본다)
  function flexGap() {
    const d = document.createElement('div');
    d.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute';
    d.append(document.createElement('div'), document.createElement('div'));
    root.append(d);
    const ok = d.scrollHeight === 1;
    d.remove();
    return ok;
  }
  // gap을 쓴 규칙마다 '앞에 보이는 형제가 있는 자식'에 같은 크기의 여백을 주는 규칙을 바로 뒤에 넣는다.
  function fillGaps(sheet) {
    const info = new Map(); // 선택자별 배치 방식. display와 gap을 다른 규칙에 나눠 적은 곳이 있다.
    const each = (list, fn) => { for (let i = 0; i < list.cssRules.length; i++) { const r = list.cssRules[i]; if (r.cssRules && !r.style) each(r, fn); else if (r.style) i += fn(list, r, i) || 0; } };
    each(sheet, (_, r) => {
      const o = info.get(r.selectorText) || {};
      if (/grid/.test(r.style.display)) o.grid = true;
      if (r.style.flexDirection === 'column') o.column = true;
      if (r.style.flexWrap === 'wrap') o.wrap = true;
      info.set(r.selectorText, o);
    });
    each(sheet, (list, r, i) => {
      const o = info.get(r.selectorText), x = r.style.columnGap, y = r.style.rowGap;
      if (!x || x === 'normal' || o.grid) return 0;
      const to = tail => r.selectorText.split(',').map(s => s.trim() + tail).join(',');
      const css = o.wrap ? to(' > *') + `{margin-right:${x};margin-bottom:${y}}`
        : to(' > :not([hidden]) ~ :not([hidden])') + (o.column ? `{margin-top:${y}}` : `{margin-left:${x}}`);
      try { list.insertRule(css, i + 1); return 1; } catch (e) { return 0; }
    });
  }
  let old = false;
  try { document.querySelector(':is(a)'); } catch (e) { old = true; }
  const gaps = !flexGap();
  if (!old && !gaps) return;
  // 88 미만: :is()가 든 규칙은 통째로 버려진다. 같은 뜻의 옛 이름으로 바꿔 다시 넣는다.
  for (const link of document.querySelectorAll('link[rel=stylesheet]')) {
    const load = old ? fetch(link.href).then(r => r.text()).then(css => {
      const st = document.createElement('style');
      st.textContent = css.replace(/:is\(/g, ':-webkit-any(');
      link.replaceWith(st);
      return st.sheet;
    }) : Promise.resolve(link.sheet);
    load.then(sheet => { if (gaps) fillGaps(sheet); }).catch(() => {});
  }
})();
