'use strict';
/*
 * ═════════════ 새 게임을 만드는 서식 ═════════════
 * 1) games/영어-이름/ 폴더를 만들고 server.js, host.js, phone.js 를 넣는다.
 *    서버를 다시 켜면 큰 화면에 게임 탭이 자동으로 생긴다. 공용 파일은 고치지 않는다.
 *
 * 2) server.js : 규칙과 점수. 폰과 큰 화면에는 이 파일이 전달되지 않는다.
 *    module.exports = {
 *      name: '게임 이름', emoji: '🎮', howto: '한 줄 설명', order: 20,   // order: 탭 순서(작을수록 앞)
 *      create(ctx) {
 *        // ctx.durationMs      제한 시간(밀리초)
 *        // ctx.now()           시작한 뒤 지난 시간(밀리초)
 *        // ctx.teams           [{ id, name, color, ink }]   ink = 팀 색 위에 쓰는 글자색
 *        // ctx.players(팀id?)  이번 판 참가자 [{ id, name, teamId, isBot, connected }]
 *        //                     늦게 들어온 사람도 들어오므로 매번 새로 부른다.
 *        return {
 *          input(player, data) {},    // 폰이 보낸 값. 반드시 종류와 범위를 확인한다. 게임 중에만 불린다.
 *          bot(player, dt) {},        // 봇의 행동. input 에 넣을 값을 돌려주거나, 쉬려면 null
 *          tick(dt) {},               // 0.05초쯤마다 불린다. dt = 지난번 뒤로 흐른 밀리초
 *          isDone() { return false }, // 시간이 남아도 끝내려면 true (시간이 다 되면 공용 서버가 끝낸다)
 *          hostView() { return {} },          // 큰 화면에 보낼 값
 *          phoneView(player) { return {} },   // 그 사람 폰에 보낼 값. 정답을 미리 넣지 않는다.
 *          result() {
 *            return {
 *              // 점수가 높은 순서로 순위를 정한다. 0점이면 누적 점수를 받지 않는다.
 *              // 점수 말고 다른 값으로 순위를 정하려면 sortKey(클수록 앞)를 넣는다.
 *              teams: [{ teamId, score, label: '결과 화면에 보일 글', sortKey }],
 *              mvp: { playerId, label: '120번' },   // 없으면 null
 *            };
 *          },
 *        };
 *      },
 *    };
 *    순위, 공동 순위, 누적 점수, 참가자 없는 팀 빼기는 공용 서버가 한다.
 *
 * 3) host.js  : TeamGame.register('영어-이름', { mount(el, info), update(view), unmount() })
 *    phone.js : TeamGame.register('영어-이름', { mount(el, info, api), update(view), unmount() })
 *    - 등록 이름은 폴더 이름과 같아야 한다.
 *    - info = { teams, durationMs, me }   me 는 폰에만 있다: { id, name, teamId }
 *    - api.send(값) 은 server.js 의 input 으로 간다. api.playing() 은 지금 게임 중인지 알려 준다.
 *    - update(view) 의 view 는 hostView / phoneView 가 돌려준 값이다.
 *      폰을 새로고침해도 mount 와 update 가 다시 불리므로, view 만으로 화면이 복구되어야 한다.
 *    - unmount 에서 타이머와 이벤트를 정리한다.
 *    - 남은 시간과 카운트다운, 결과 화면은 공용 화면이 그린다.
 *    - CSS 이름과 id 앞에 고유한 머리글자를 붙인다(터치 경마는 tr-).
 *    - 폰 버튼은 pointerdown 으로 처리하고, 이름은 textContent 로만 넣는다.
 * ════════════════════════════════════════════════
 */

const WINDOW_MS = 1000;     // 최근 1초로 속도를 잰다
const MAX_PER_SEC = 15;     // 한 사람당 초당 인정하는 터치 수
const TARGET_RATE = 8;      // 팀 평균이 초당 8번이면
const TARGET_PART = 0.7;    // 제한 시간의 70%에 도착한다
const AFTER_FIRST_MS = 3000; // 1등 도착 뒤 3초에 끝낸다

module.exports = {
  name: '터치 경마',
  emoji: '🏇',
  howto: '폰을 빠르게 두드려 우리 팀 말을 달리게 하세요!',
  order: 10,

  create(ctx) {
    const distance = TARGET_RATE * TARGET_PART * (ctx.durationMs / 1000); // 평균 몇 번이면 결승선인지
    const taps = new Map();  // 사람 id → { recent: [시각], total }
    const horses = new Map(ctx.teams.map((t) => [t.id, { progress: 0, speed: 0, finishedAt: null }]));
    const bots = new Map();  // 봇 id → { rate, left, saved }

    const tapsOf = (id) => {
      if (!taps.has(id)) taps.set(id, { recent: [], total: 0 });
      return taps.get(id);
    };
    const rateOf = (id) => {
      const t = tapsOf(id);
      while (t.recent.length && t.recent[0] <= ctx.now() - WINDOW_MS) t.recent.shift();
      return t.recent.length;
    };
    const firstFinish = () => {
      const times = [...horses.values()].map((h) => h.finishedAt).filter((x) => x !== null);
      return times.length ? Math.min(...times) : null;
    };
    // 지금 순위. 먼저 도착한 팀이 앞, 그다음은 멀리 간 팀이 앞.
    const sortKey = (h) => (h.finishedAt !== null
      ? 1000 + (ctx.durationMs - h.finishedAt) / 1000
      : percent(h));
    const percent = (h) => Math.floor(h.progress * 1000) / 10;
    const rankOf = (teamId) => {
      const mine = sortKey(horses.get(teamId));
      return 1 + ctx.teams.filter((t) => ctx.players(t.id).length && sortKey(horses.get(t.id)) > mine).length;
    };

    return {
      input(player, data) {
        const n = data && data.taps;
        if (!Number.isInteger(n) || n < 1) return;
        const ok = Math.min(n, MAX_PER_SEC - rateOf(player.id));
        const t = tapsOf(player.id);
        for (let i = 0; i < ok; i++) t.recent.push(ctx.now());
        if (ok > 0) t.total += ok;
      },

      // 초당 4~8번. 1~3초마다 빠르기를 바꾼다.
      bot(player, dt) {
        let b = bots.get(player.id);
        if (!b) bots.set(player.id, (b = { rate: 0, left: 0, saved: 0 }));
        b.left -= dt;
        if (b.left <= 0) {
          b.rate = 4 + Math.random() * 4;
          b.left = 1000 + Math.random() * 2000;
        }
        b.saved += (b.rate * dt) / 1000;
        const n = Math.floor(b.saved);
        b.saved -= n;
        return n > 0 ? { taps: n } : null;
      },

      tick(dt) {
        for (const [teamId, h] of horses) {
          const here = ctx.players(teamId).filter((p) => p.connected);
          h.speed = here.length ? here.reduce((sum, p) => sum + rateOf(p.id), 0) / here.length : 0;
          if (h.finishedAt !== null) continue;
          const step = (h.speed * dt) / 1000 / distance;
          if (step > 0 && h.progress + step >= 1) {
            h.finishedAt = Math.round(ctx.now() - dt + dt * ((1 - h.progress) / step));
            h.progress = 1;
          } else {
            h.progress += step;
          }
        }
      },

      isDone() {
        const first = firstFinish();
        return first !== null && ctx.now() >= first + AFTER_FIRST_MS;
      },

      hostView() {
        return {
          teams: ctx.teams.map((t) => {
            const h = horses.get(t.id);
            const members = ctx.players(t.id).length;
            return {
              id: t.id,
              members,
              progress: Math.round(h.progress * 10000) / 10000,
              speed: Math.round(h.speed * 10) / 10,
              place: h.finishedAt !== null ? rankOf(t.id) : null,
            };
          }),
        };
      },

      phoneView(player) {
        const h = horses.get(player.teamId);
        return {
          total: tapsOf(player.id).total,
          percent: Math.floor(h.progress * 100),
          finished: h.finishedAt !== null,
          rank: h.progress > 0 ? rankOf(player.teamId) : null,
        };
      },

      result() {
        const everyone = ctx.players().map((p) => ({ id: p.id, total: tapsOf(p.id).total }));
        const best = everyone.reduce((a, b) => (b.total > (a ? a.total : 0) ? b : a), null);
        return {
          teams: ctx.teams.map((t) => {
            const h = horses.get(t.id);
            return {
              teamId: t.id,
              score: percent(h),
              sortKey: sortKey(h),
              label: h.finishedAt !== null ? `${(h.finishedAt / 1000).toFixed(2)}초 도착` : `${percent(h)}% 지점`,
            };
          }),
          mvp: best && { playerId: best.id, label: `${best.total}번 터치` },
        };
      },
    };
  },
};
