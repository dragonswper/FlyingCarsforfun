import {createCompetitionClient} from './client.js';
const modes = {
  duel: '1v1 Duel',
  doubles: '2v2 Doubles',
  standard: '3v3 Standard',
};
const text = (tag, value, className) => {
  const e = document.createElement(tag);
  e.textContent = String(value ?? '');
  if (className) e.className = className;
  return e;
};
function button(label, fn, className = 'secondary') {
  const b = text('button', label, className);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
export function mountCompetitionUI(
  {client, search = () => {}, join = () => {}, onOpen = () => true},
  root = document
) {
  const style = root.createElement('link');
  style.rel = 'stylesheet';
  style.href = new URL('./style.css', import.meta.url).href;
  root.head.append(style);
  const dialog = root.createElement('dialog');
  dialog.id = 'competition-dialog';
  dialog.className = 'competition-dialog';
  dialog.setAttribute('aria-labelledby', 'competition-title');
  dialog.innerHTML = `<header><div><span class="eyebrow">BOOST CIRCUIT · ONLINE</span><h2 id="competition-title">Competitive & Cups</h2></div><button type="button" class="competition-close" aria-label="Close competition">×</button></header><div class="competition-body"><p class="competition-explanation">Ranked results come from completed server matches with verified human players. Local saves and bot matches do not award rank.</p><section class="competition-ranked"><label>Playlist<select id="competition-mode"><option value="duel">1v1 Duel</option><option value="doubles">2v2 Doubles</option><option value="standard">3v3 Standard</option></select></label><div id="competition-rating" role="status">Connecting to your server profile…</div><button id="competition-search" type="button" class="primary">FIND RANKED MATCH</button><small>Ranked keeps human-only teams. Casual remains available from Online Match.</small></section><details><summary>Leaderboard</summary><ol id="competition-leaderboard"></ol></details><section><h3>Online Circuit Cup</h3><p>Four or eight real teams. Matches play sequentially as server space is available.</p><form id="competition-create"><label>Tournament name<input name="cupName" maxlength="32" placeholder="Circuit Cup"></label><label>Your team name<input name="teamName" maxlength="32" placeholder="Your team"></label><label>Teams<select name="size"><option value="4">4 teams</option><option value="8">8 teams</option></select></label><label>Team size<select name="mode"><option value="duel">1 player · 1v1</option><option value="doubles">2 players · 2v2</option><option value="standard">3 players · 3v3</option></select></label><button type="submit">CREATE CUP</button></form><form id="competition-find"><label>Invite code<input name="code" maxlength="20" placeholder="12-character cup code" autocomplete="off"></label><button type="submit">FIND CUP</button></form><div id="competition-cups"></div></section></div><footer><p id="competition-status" role="status"></p><button type="button" id="competition-refresh">REFRESH</button><button type="button" class="competition-close">BACK</button></footer>`;
  root.body.append(dialog);
  const $ = (id) => dialog.querySelector('#' + id);
  let busy = false,
    timer = null;
  function notify(message) {
    $('competition-status').textContent = message || client.error || '';
  }
  async function action(op, body = {}) {
    if (busy) return null;
    busy = true;
    dialog.setAttribute('aria-busy', 'true');
    try {
      const data = await client.request(op, body);
      notify('');
      render();
      return data;
    } catch (error) {
      notify(error.message);
      return null;
    } finally {
      busy = false;
      dialog.removeAttribute('aria-busy');
    }
  }
  function close() {
    clearTimeout(timer);
    timer = null;
    dialog.close();
  }
  for (const b of dialog.querySelectorAll('.competition-close'))
    b.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  $('competition-mode').addEventListener('change', () => {
    client.mode = $('competition-mode').value;
    action('snapshot');
  });
  $('competition-refresh').addEventListener('click', () => action('snapshot'));
  $('competition-search').addEventListener('click', async () => {
    if (busy) return;
    try {
      const result = await search({
        mode: $('competition-mode').value,
        playlist: 'ranked',
        address: client.address,
      });
      if (result !== false) close();
    } catch (error) {
      notify(error.message);
    }
  });
  $('competition-create').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    action('create-cup', {
      name: form.elements.cupName.value,
      teamName: form.elements.teamName.value,
      size: Number(form.elements.size.value),
      mode: form.elements.mode.value,
    });
  });
  $('competition-find').addEventListener('submit', (event) => {
    event.preventDefault();
    action('find-cup', {code: event.currentTarget.elements.code.value});
  });
  function cupCard(cup, self) {
    const card = text('article', '', 'competition-cup'),
      heading = text('div', '', 'competition-cup-heading');
    heading.append(
      text('h3', cup.name),
      text('span', `${modes[cup.mode]} · ${cup.phase.toUpperCase()}`)
    );
    card.append(heading);
    const code = text('p', `Invite code: ${cup.code}`);
    card.append(
      code,
      button('COPY INVITE CODE', async () => {
        try {
          await navigator.clipboard.writeText(cup.code);
          notify('Cup code copied.');
        } catch {
          notify('Select and copy the code shown above.');
        }
      })
    );
    const own = cup.teams.find((team) =>
      team.members.some((p) => p.id === self)
    );
    const teams = text('div', '', 'competition-teams');
    for (const team of cup.teams) {
      const teamCard = text('section', '', 'competition-team');
      teamCard.append(
        text('strong', team.name),
        text('p', team.members.map((p) => p.name).join(' · ')),
        text(
          'small',
          `${team.members.length}/${cup.teamSize} players · ${team.ready ? 'READY' : 'NOT READY'}`
        )
      );
      if (
        cup.phase === 'registration' &&
        !own &&
        team.members.length < cup.teamSize
      )
        teamCard.append(
          button('REQUEST THIS TEAM', () =>
            action('request-team', {cupId: cup.id, teamId: team.id})
          )
        );
      if (cup.phase === 'registration' && team.owner === self) {
        teamCard.append(
          button(team.ready ? 'UNREADY' : 'READY TEAM', () =>
            action('ready', {cupId: cup.id, ready: !team.ready})
          )
        );
        for (const person of team.requests || [])
          teamCard.append(
            button(`APPROVE ${person.name}`, () =>
              action('approve-member', {cupId: cup.id, profileId: person.id})
            )
          );
      }
      teams.append(teamCard);
    }
    card.append(teams);
    if (cup.phase === 'registration') {
      if (!own && cup.teams.length < cup.size)
        card.append(
          button('JOIN AS A NEW TEAM', () =>
            action('join-cup', {
              code: cup.code,
              teamName: client.settings.username + ' Team',
            })
          )
        );
      if (own)
        card.append(
          button('LEAVE CUP', () => action('leave-cup', {cupId: cup.id}))
        );
      if (cup.owner === self)
        card.append(
          button(
            'START TOURNAMENT',
            () => action('start-cup', {cupId: cup.id}),
            'primary'
          )
        );
    }
    if (cup.phase === 'complete') {
      const winner = cup.teams.find((t) => t.id === cup.winnerTeamId);
      card.append(
        text(
          'p',
          `CHAMPIONS · ${winner?.name || 'Team'}`,
          'competition-champion'
        )
      );
    }
    const matches = text('div', '', 'competition-bracket');
    for (const match of cup.matches || []) {
      const row = text('section', '', 'competition-fixture'),
        names = match.teamIds.map(
          (id) =>
            cup.teams.find((t) => t.id === id)?.name || 'Previous-round winner'
        );
      row.append(
        text(
          'strong',
          `${cup.size / 2 ** (match.round + 1) === 1 ? 'Final' : `Round ${match.round + 1}`} · ${names.join(' vs ')}`
        ),
        text(
          'small',
          match.state === 'complete'
            ? `${match.score ? match.score.join(' – ') : 'Forfeit'} · ${cup.teams.find((t) => t.id === match.winnerTeamId)?.name} advances`
            : match.state.toUpperCase()
        )
      );
      const scheduled = own && match.teamIds.includes(own.id);
      if (scheduled && match.state === 'ready')
        row.append(
          button(
            'OPEN MATCH LOBBY',
            () => action('open-match', {cupId: cup.id, matchId: match.id}),
            'primary'
          )
        );
      if (
        scheduled &&
        ['starting', 'playing'].includes(match.state) &&
        match.admission
      )
        row.append(
          button(
            'JOIN MATCH',
            async () => {
              try {
                const result = await join({
                  ...match.admission,
                  cupId: cup.id,
                  cupMatchId: match.id,
                });
                if (result !== false) close();
              } catch (error) {
                notify(error.message);
              }
            },
            'primary'
          )
        );
      if (scheduled && own.owner === self && match.state === 'ready')
        row.append(
          button('FORFEIT FIXTURE', () =>
            action('forfeit', {cupId: cup.id, matchId: match.id})
          )
        );
      matches.append(row);
    }
    card.append(matches);
    return card;
  }
  function render() {
    const state = client.state,
      mode = $('competition-mode').value,
      r = state?.ratings?.[mode];
    $('competition-rating').textContent = r
      ? `${r.division.name}${r.division.level ? ' ' + ['I', 'II', 'III'][r.division.level - 1] : ''} · ${r.rating} rating · ${r.played < state.placements ? `${r.played}/${state.placements} placements` : `${r.wins} wins · ${r.losses} losses`} · SERVER-VERIFIED`
      : 'Connect to view your verified rank.';
    $('competition-search').disabled = !state;
    $('competition-leaderboard').replaceChildren(
      ...(state?.leaderboard || []).map((item) =>
        text('li', `${item.name} · ${item.division.name} · ${item.rating}`)
      )
    );
    const cups = [...(state?.cups || [])];
    if (client.foundCup && !cups.some((c) => c.id === client.foundCup.id))
      cups.unshift(client.foundCup);
    $('competition-cups').replaceChildren(
      ...cups.map((cup) => cupCard(cup, state?.self?.id || null))
    );
    if (!cups.length)
      $('competition-cups').append(
        text('p', 'Create a cup or find one using its invite code.')
      );
    notify();
  }
  const previousChange = client.onChange;
  client.onChange = (value) => {
    previousChange?.(value);
    if (dialog.open) render();
  };
  async function poll() {
    if (!dialog.open) return;
    await action('snapshot');
    if (dialog.open) {
      timer = setTimeout(poll, 5000);
      timer.unref?.();
    }
  }
  return {
    dialog,
    client,
    async open() {
      if ((await onOpen()) === false) return false;
      if (!dialog.open) dialog.showModal();
      render();
      clearTimeout(timer);
      await poll();
      return true;
    },
    close,
    refresh: () => action('snapshot'),
    dispose() {
      clearTimeout(timer);
      client.onChange = previousChange;
      dialog.remove();
      style.remove();
    },
  };
}
export {createCompetitionClient};
