'use strict';
(() => {
  const { h } = TeamGame;
  const $ = (id) => document.getElementById(id);
  const store = { // 저장이 막힌 브라우저에서도 멈추지 않게 한다
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* 무시 */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* 무시 */ } },
  };
  const socket = io();
  let token = store.get('tg-token');
  let state = null;
  let ready = null;
  let mounted = null;
  let picked = null;
  let joining = false;

  $('name').value = store.get('tg-name') || '';

  socket.on('connect', () => { joining = false; $('offline').hidden = true; socket.emit('player:hello', { token }); });
  socket.on('disconnect', () => { $('offline').hidden = false; });
  socket.on('replaced', () => {
    socket.disconnect();
    $('offline').textContent = '다른 창에서 접속했어요. 여기서 하려면 새로고침하세요.';
    $('offline').hidden = false;
  });
  socket.on('state', async (s) => {
    if (state && state.bootId !== s.bootId) return location.reload();
    state = s;
    if (!ready) ready = TeamGame.loadGames(s.games, 'phone.js');
    await ready;
    if (state === s) render(s);
  });
  socket.on('tick', (t) => {
    if (!mounted) return;
    showClock(t.remaining);
    mounted.game.update(t.view);
  });

  // 폰 버튼은 누르는 순간 반응한다. 키보드로 눌렀을 때만 click 을 쓴다.
  function press(el, fn) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); fn(); });
    el.addEventListener('click', (e) => { if (e.detail === 0) fn(); });
  }
  press($('join'), join);
  press($('leave'), () => { token = null; store.del('tg-token'); socket.emit('player:leave'); });
  $('name').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) $('name').blur(); });

  function join() {
    const name = $('name').value.trim();
    if (!name) { $('error').textContent = '이름을 입력해 주세요.'; $('name').focus(); return; }
    if (picked === null) { $('error').textContent = '팀을 골라 주세요.'; return; }
    if (joining || !socket.connected) return;
    joining = true;
    $('error').textContent = '';
    $('name').blur();
    socket.emit('player:join', { name, teamId: picked }, (res) => {
      joining = false;
      if (res.error) { $('error').textContent = res.error; return; }
      token = res.token;
      store.set('tg-token', token);
      store.set('tg-name', name);
    });
  }

  function render(s) {
    const inGame = s.me && (s.phase === 'countdown' || s.phase === 'playing');
    const showResult = s.me && s.phase === 'result' && s.result;
    $('form').hidden = Boolean(s.me);
    $('game').hidden = !inGame;
    $('result').hidden = !showResult;
    $('wait').hidden = !s.me || inGame || showResult;
    if (!s.me) renderForm(s);
    if (inGame) renderGame(s); else unmount();
    if (showResult) renderResult(s);
    if (!$('wait').hidden) {
      const t = myTeam(s);
      paint($('wait'), t);
      $('wait-team').textContent = t.name;
      $('wait-name').textContent = s.me.name;
    }
  }
  const myTeam = (s) => s.teams.find((t) => t.id === s.me.teamId);
  const paint = (el, t) => { el.style.setProperty('--c', t.color); el.style.setProperty('--ink', t.ink); };

  function renderForm(s) {
    if (!s.teams.some((t) => t.id === picked)) picked = null;
    $('teams').classList.toggle('picked', picked !== null);
    $('teams').replaceChildren(...s.teams.map((t) => {
      const b = h('button', { color: t, 'aria-pressed': String(t.id === picked), text: t.name }, h('small', { text: `${s.counts[t.id] || 0}명` }));
      press(b, () => { picked = t.id; $('error').textContent = ''; renderForm(state); });
      return b;
    }));
  }

  function renderGame(s) {
    if (!mounted || mounted.roundId !== s.round.id) {
      unmount();
      const t = myTeam(s);
      $('game-team').textContent = `${t.name} · ${s.me.name}`;
      mounted = { roundId: s.round.id, game: TeamGame.games[s.round.gameId] };
      mounted.game.mount($('stage'), { teams: s.teams, durationMs: s.round.durationMs, me: s.me }, {
        send: (data) => { if (socket.connected) socket.emit('player:input', data); },
        playing: () => state.phase === 'playing' && socket.connected,
      });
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
  const showClock = (ms) => { $('clock').textContent = `${Math.ceil(ms / 1000)}초`; };

  function renderResult(s) {
    const r = s.result;
    paint($('result'), myTeam(s));
    $('res-team').textContent = myTeam(s).name;
    const text = r.allZero ? '모두 0점이에요' : r.mine ? `${r.mine.rank}등` : '이번 판은 쉬었어요';
    $('res-rank').textContent = text;
    $('res-rank').classList.toggle('long', text.length > 4);
    $('res-info').textContent = r.mine ? `${r.mine.label} · +${r.mine.points}점 · 누적 ${r.total}점` : `누적 ${r.total}점`;
    $('res-mvp').textContent = r.mvp ? (r.mvp.me ? `⭐ 내가 MVP! ${r.mvp.label}` : `⭐ MVP ${r.mvp.name} · ${r.mvp.label}`) : '';
  }

  // 게임 중 확대, 스크롤, 길게 누르기 메뉴를 막는다.
  const stop = (e) => { if (!$('game').hidden) e.preventDefault(); };
  for (const type of ['touchmove', 'touchend', 'dblclick', 'contextmenu', 'selectstart']) document.addEventListener(type, stop, { passive: false });
  for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
})();
