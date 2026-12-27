'use strict';
(() => {
  const { h } = TeamGame;
  const $ = (id) => document.getElementById(id);
  const socket = io();
  let state = null;
  let ready = null;      // 게임 화면 파일을 다 읽었는지
  let mounted = null;    // { roundId, game }
  let chosenIp = null;
  let shownQr = '';
  let noticeTimer;

  socket.on('connect', () => { $('offline').hidden = true; socket.emit('host:hello'); });
  socket.on('disconnect', () => { $('offline').hidden = false; });
  socket.on('state', async (s) => {
    if (state && state.bootId !== s.bootId) return location.reload(); // 서버가 다시 켜졌으면 새 게임 목록을 읽는다
    state = s;
    if (!ready) ready = TeamGame.loadGames(s.games, 'host.js');
    await ready;
    if (state === s) render(s);
  });
  socket.on('tick', (t) => {
    if (!mounted) return;
    showClock(t.remaining);
    mounted.game.update(t.view);
  });
  socket.on('notice', (text) => {
    $('notice').textContent = text;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 4000);
  });

  const click = (id, event) => $(id).addEventListener('click', () => socket.emit(event));
  click('start', 'host:start');
  click('again', 'host:start');
  click('bots', 'host:bots');
  click('clear-bots', 'host:clearBots');
  click('to-lobby', 'host:lobby');
  $('reset').addEventListener('click', () => {
    if (confirm('모든 팀의 누적 점수를 0점으로 되돌릴까요?')) socket.emit('host:resetScores');
  });
  $('addr').addEventListener('change', (e) => { chosenIp = e.target.value; renderJoin(state); });
  addEventListener('resize', () => { if (state && state.phase === 'lobby') fitNames(); });

  function render(s) {
    const inGame = s.phase === 'countdown' || s.phase === 'playing';
    $('lobby').hidden = s.phase !== 'lobby';
    $('game').hidden = !inGame;
    $('result').hidden = s.phase !== 'result';
    if (inGame) renderGame(s); else unmount();
    if (s.phase === 'lobby') renderLobby(s);
    if (s.phase === 'result') renderResult(s);
  }

  /* 대기실 */
  function segment(box, values, current, label, key) {
    box.replaceChildren(...values.map((v) => {
      const b = h('button', { text: label(v), 'aria-pressed': String(v === current) });
      b.addEventListener('click', () => socket.emit('host:settings', { [key]: v }));
      return b;
    }));
  }
  function renderJoin(s) {
    const list = s.addresses;
    const now = list.find((a) => a.ip === chosenIp) || list[0];
    $('qr').hidden = !now;
    $('url').textContent = now ? now.url : '와이파이에 연결되어 있지 않아요. 연결하면 QR이 나와요.';
    if (now && shownQr !== now.url) { shownQr = now.url; $('qr').src = `/qr/${now.ip}?${encodeURIComponent(now.url)}`; }
    $('addr-box').hidden = list.length < 2;
    $('addr').replaceChildren(...list.map((a) => h('option', { value: a.ip, text: `${a.ip} (${a.name})`, selected: a === now })));
  }
  function renderLobby(s) {
    const game = s.games.find((g) => g.id === s.settings.gameId);
    $('tabs').replaceChildren(...s.games.map((g) => {
      const b = h('button', { text: `${g.emoji} ${g.name}`, 'aria-pressed': String(g === game) });
      b.addEventListener('click', () => socket.emit('host:settings', { gameId: g.id }));
      return b;
    }), h('span', { class: 'howto', text: game.howto }));
    renderJoin(s);
    segment($('team-count'), [2, 3, 4, 5, 6, 7, 8], s.settings.teamCount, String, 'teamCount');
    segment($('duration'), s.durations, s.settings.duration, (v) => `${v}초`, 'duration');

    const cols = s.teams.length <= 4 ? 2 : s.teams.length <= 6 ? 3 : 4;
    $('teams').style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    $('teams').style.gridTemplateRows = `repeat(${Math.ceil(s.teams.length / cols)}, minmax(0, 1fr))`;
    $('teams').replaceChildren(...s.teams.map((t) => {
      const members = s.players.filter((p) => p.teamId === t.id);
      return h('div', { class: 'team', color: t },
        h('div', { class: 'team-head' }, h('span', { text: t.name }), h('small', { text: `${members.length}명 · 누적 ${s.totals[t.id]}점` })),
        h('div', { class: 'names' }, ...(members.length
          ? members.map((p) => h('span', { text: (p.isBot ? '🤖' : '') + p.name, class: p.connected ? '' : 'off' }))
          : [h('span', { class: 'none', text: '기다리는 중…' })])));
    }));
    fitNames();
  }
  // 사람이 많으면 글자를 줄이고, 그래도 넘치면 "외 N명"으로 줄인다.
  function fitNames() {
    for (const box of document.querySelectorAll('.names')) {
      const over = () => box.scrollHeight > box.clientHeight + 1;
      for (const x of box.querySelectorAll('.more')) x.remove();
      for (const x of box.children) x.hidden = false;
      let size = 1.7;
      box.style.fontSize = size + 'vw';
      while (over() && size > 1) { size -= 0.1; box.style.fontSize = size + 'vw'; }
      if (!over()) continue;
      const chips = [...box.children];
      const more = h('span', { class: 'more' });
      box.append(more);
      for (let i = chips.length - 1; i > 0 && over(); i--) {
        chips[i].hidden = true;
        more.textContent = `외 ${chips.length - i}명`;
      }
    }
  }

  /* 게임 */
  function renderGame(s) {
    if (!mounted || mounted.roundId !== s.round.id) {
      unmount();
      const info = s.games.find((g) => g.id === s.round.gameId);
      $('game-name').textContent = `${info.emoji} ${info.name}`;
      mounted = { roundId: s.round.id, game: TeamGame.games[s.round.gameId] };
      mounted.game.mount($('stage'), { teams: s.teams, durationMs: s.round.durationMs });
    }
    if (s.view) mounted.game.update(s.view);
    showClock(s.round.durationMs - s.round.elapsed);
    $('count').hidden = s.phase !== 'countdown';
    $('count').textContent = s.countdown;
  }
  function unmount() {
    if (!mounted) return;
    mounted.game.unmount();
    mounted = null;
    $('stage').replaceChildren();
  }
  function showClock(ms) {
    const sec = Math.ceil(ms / 1000);
    $('clock').textContent = `${sec}초`;
    $('clock').classList.toggle('hurry', sec <= 5);
  }

  /* 결과 */
  function renderResult(s) {
    const team = (id) => s.teams.find((t) => t.id === id);
    const { ranking, mvp, allZero } = s.result;
    const top = ranking.filter((r) => r.rank === 1).map((r) => team(r.teamId));
    const win = $('winner');
    const one = !allZero && top.length === 1;
    win.style.setProperty('--c', one ? top[0].color : '#2b3b7d');
    win.style.setProperty('--ink', one ? top[0].ink : '#fff');
    win.textContent = allZero ? '모두 0점이에요' : one ? `🏆 ${top[0].name} 우승!` : `🏆 공동 우승! ${top.map((t) => t.name).join(' · ')}`;
    win.style.fontSize = top.length > 3 && !allZero ? '2.6vw' : '';

    const medal = { 1: '🥇', 2: '🥈', 3: '🥉' };
    $('ranks').replaceChildren(h('h2', { text: '이번 게임 순위' }), ...ranking.map((r) => h('div', { class: 'row', color: team(r.teamId) },
      h('span', { class: 'rank', text: allZero ? '–' : `${medal[r.rank] || ''}${r.rank}등` }),
      h('span', { text: team(r.teamId).name }),
      h('span', { class: 'label', text: r.label }),
      h('span', { class: 'pts', text: `+${r.points}점` }))));

    const played = new Set(ranking.map((r) => r.teamId));
    const sums = s.teams.filter((t) => played.has(t.id) || s.totals[t.id] > 0).sort((a, b) => s.totals[b.id] - s.totals[a.id]);
    $('sums').replaceChildren(h('h2', { text: '누적 점수' }), ...sums.map((t) => h('div', { class: 'row', color: t },
      h('span', { text: t.name }), h('span', { class: 'pts', text: `${s.totals[t.id]}점` }))));

    $('mvp').textContent = mvp ? `⭐ MVP ${mvp.name} (${team(mvp.teamId).name}) · ${mvp.label}` : '⭐ MVP 없음';
  }
})();
