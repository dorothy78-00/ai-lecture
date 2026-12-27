'use strict';
(() => {
  const SEND_MS = 100; // 두드린 횟수를 0.1초마다 모아 보낸다
  const CSS = `
  .tr-pad { position: absolute; inset: 0; background: var(--c); color: var(--ink); touch-action: none;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2vh; text-align: center; overflow: hidden; }
  .tr-pad * { pointer-events: none; }
  .tr-horse { font-size: 34vmin; line-height: 1; }
  .tr-flip { display: inline-block; transform: scaleX(-1); }
  .tr-shout { font-size: 12vmin; font-weight: 900; }
  .tr-count { font-size: 7vmin; font-weight: 800; }
  .tr-bar { width: 80%; height: 3.4vh; border-radius: 9vh; background: #0004; overflow: hidden; }
  .tr-fill { height: 100%; width: 0; background: #fff; box-shadow: inset 0 0 0 2px #0002; transition: width .2s linear; border-radius: inherit; }
  .tr-wave { position: absolute; width: 30vmin; height: 30vmin; margin: -15vmin; border-radius: 50%; background: #fff; opacity: .5; animation: tr-wave .35s ease-out forwards; }
  @keyframes tr-wave { from { transform: scale(.3); } to { transform: scale(1.5); opacity: 0; } }`;

  let style, timer, waiting, ui;

  TeamGame.register('touch-race', {
    mount(el, info, api) {
      const { h } = TeamGame;
      const team = info.teams.find((t) => t.id === info.me.teamId);
      waiting = 0;
      style = h('style', { text: CSS });
      document.head.append(style);
      ui = {
        horse: h('div', { class: 'tr-horse' }, h('span', { class: 'tr-flip', text: '🏇' })),
        shout: h('div', { class: 'tr-shout', text: '마구 두드려요!' }),
        fill: h('div', { class: 'tr-fill' }),
        count: h('div', { class: 'tr-count', text: '0번' }),
      };
      const pad = h('div', { class: 'tr-pad', id: 'tr-pad' }, ui.horse, ui.shout, h('div', { class: 'tr-bar' }, ui.fill), ui.count);
      pad.style.setProperty('--c', team.color);
      pad.style.setProperty('--ink', team.ink);
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (!api.playing()) return;
        waiting += 1;
        const wave = h('div', { class: 'tr-wave' });
        wave.style.left = e.clientX + 'px';
        wave.style.top = e.clientY - pad.getBoundingClientRect().top + 'px';
        wave.addEventListener('animationend', () => wave.remove());
        pad.append(wave);
      });
      el.append(pad);
      timer = setInterval(() => {
        if (waiting) api.send({ taps: waiting });
        waiting = 0;
      }, SEND_MS);
    },
    update(view) {
      ui.fill.style.width = view.percent + '%';
      ui.count.textContent = `내 터치 ${view.total}번` + (view.rank ? ` · 지금 ${view.rank}등` : '');
      ui.shout.textContent = view.finished ? '도착! 🎉' : '마구 두드려요!';
    },
    unmount() {
      clearInterval(timer);
      style.remove();
    },
  });
})();
