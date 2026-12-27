'use strict';
(() => {
  const CSS = `
  .tr-field { height: 100%; display: flex; flex-direction: column; gap: 1vh; }
  .tr-lane { flex: 1; min-height: 0; display: flex; align-items: stretch; gap: 1vw; container-type: size; }
  .tr-label { width: 15vw; flex: none; border-radius: 1.2vh; background: var(--c); color: var(--ink);
    display: flex; flex-direction: column; justify-content: center; padding: 0 1vw; overflow: hidden; }
  .tr-name { font-size: min(2.3vw, 42cqh); font-weight: 900; line-height: 1.15; white-space: nowrap; }
  .tr-info { font-size: min(1.25vw, 24cqh); font-weight: 700; opacity: .85; white-space: nowrap; }
  .tr-track { position: relative; flex: 1; border-radius: 1.2vh; overflow: hidden;
    background: linear-gradient(90deg, color-mix(in srgb, var(--c) 34%, #14204a), color-mix(in srgb, var(--c) 14%, #14204a));
    border: .3vh solid color-mix(in srgb, var(--c) 60%, transparent); }
  .tr-track::before { content: ''; position: absolute; left: 0; right: 0; bottom: 12%; border-bottom: .3vh dashed #ffffff40; }
  .tr-goal { position: absolute; top: 0; bottom: 0; right: 5vw; width: 1.4vw;
    background: repeating-conic-gradient(#fff 0 25%, #111 0 50%) 0 0 / 1.4vw 1.4vw; }
  .tr-horse { position: absolute; left: 0; top: 50%; height: min(86cqh, 11vw); width: min(86cqh, 11vw); margin-top: calc(min(86cqh, 11vw) / -2);
    display: grid; place-items: center; will-change: transform; }
  .tr-horse::before { content: ''; position: absolute; inset: 6%; border-radius: 50%; background: var(--c); opacity: .9; box-shadow: 0 0 2vh var(--c); border: .4vh solid #fff; }
  .tr-body { position: relative; font-size: calc(min(86cqh, 11vw) * .66); line-height: 1; }
  .tr-flip { display: inline-block; transform: scaleX(-1); }
  .tr-run .tr-body { animation: tr-gallop .32s infinite alternate ease-in-out; }
  @keyframes tr-gallop { from { transform: translateY(4%) rotate(-5deg); } to { transform: translateY(-8%) rotate(5deg); } }
  .tr-place { position: absolute; right: 0; width: 5vw; top: 0; bottom: 0; display: grid; place-items: center; font-size: min(2.1vw, 50cqh); font-weight: 900; color: #fff; }
  .tr-empty { opacity: .22; filter: grayscale(.7); }
  .tr-empty .tr-horse { opacity: .5; }`;

  let lanes, frame, style;

  // 서버 값 사이를 부드럽게 이어 그린다. 폭은 매번 재므로 창 크기가 바뀌어도 맞는다.
  function draw() {
    for (const l of lanes.values()) {
      l.shown += (l.target - l.shown) * 0.25;
      if (Math.abs(l.target - l.shown) < 0.0005) l.shown = l.target;
      const run = l.goal.offsetLeft - l.horse.offsetWidth; // 코가 결승선에 닿으면 도착
      l.horse.style.transform = `translateX(${Math.max(0, run) * l.shown}px)`;
    }
    frame = requestAnimationFrame(draw);
  }

  TeamGame.register('touch-race', {
    mount(el, info) {
      const { h } = TeamGame;
      style = h('style', { text: CSS });
      document.head.append(style);
      lanes = new Map();
      const field = h('div', { class: 'tr-field' });
      for (const t of info.teams) {
        const note = h('div', { class: 'tr-info' });
        const goal = h('div', { class: 'tr-goal' });
        const place = h('div', { class: 'tr-place' });
        const horse = h('div', { class: 'tr-horse' }, h('div', { class: 'tr-body' }, h('span', { class: 'tr-flip', text: '🏇' })));
        const lane = h('div', { class: 'tr-lane' },
          h('div', { class: 'tr-label' }, h('div', { class: 'tr-name', text: t.name }), note),
          h('div', { class: 'tr-track' }, goal, place, horse));
        lane.style.setProperty('--c', t.color);
        lane.style.setProperty('--ink', t.ink);
        lanes.set(t.id, { lane, note, goal, place, horse, shown: 0, target: 0 });
        field.append(lane);
      }
      el.append(field);
      draw();
    },
    update(view) {
      for (const t of view.teams) {
        const l = lanes.get(t.id);
        l.target = t.progress;
        l.lane.classList.toggle('tr-empty', t.members === 0);
        l.lane.classList.toggle('tr-run', t.speed > 0);
        l.note.textContent = t.members ? `${t.members}명 · 초당 ${t.speed.toFixed(1)}번` : '참가자 없음';
        l.place.textContent = t.place ? `${t.place}등` : '';
      }
    },
    unmount() {
      cancelAnimationFrame(frame);
      style.remove();
    },
  });
})();
