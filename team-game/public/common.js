'use strict';
/* 큰 화면과 폰 화면이 함께 쓰는 도구 */
window.TeamGame = {
  games: {},
  register(id, game) { this.games[id] = game; },

  // 요소 만들기. 글자는 textContent 로만 넣어서 이름이 HTML 로 실행되지 않는다.
  h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'text') el.textContent = v;
      else if (k === 'class') el.className = v;
      else if (k === 'color') { el.style.setProperty('--c', v.color); el.style.setProperty('--ink', v.ink); }
      else if (typeof v === 'boolean') el.toggleAttribute(k, v);
      else el.setAttribute(k, v);
    }
    el.append(...children.filter((c) => c != null));
    return el;
  },

  loadGames(list, file) {
    return Promise.all(list.map((g) => new Promise((done) => {
      const s = document.createElement('script');
      s.src = `/games/${g.id}/${file}`;
      s.onload = s.onerror = done;
      document.head.append(s);
    })));
  },
};
