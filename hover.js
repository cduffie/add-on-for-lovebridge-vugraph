// Extras for LoveBridge's board summary ("BOARDS"):
//   - a column with a small diagram of the players at each table (and narrower team columns)
//   - click an opening lead     -> step through the play in an extra row below it
//     (also on the match score card)
//
// Live table: step back through the cards already played, and return to live.
//
// Tables page: the same player diagrams, one column per room.
//
// Hover previews on the board summary and the match score card:
//   - hover a contract          -> full auction at that table, with player names
//   - hover "Open" / "Closed"   -> players sitting at that table
//
// Runs in the page's own JS world (manifest "world": "MAIN") because the session,
// board and round being shown are not in the DOM or the URL, only in Vue's state.
(function () {
  'use strict';

  const HOVER_DELAY_MS = 120;
  const SEATS_TTL_MS = 60 * 1000;     // line-ups can change between segments
  const RETRY_MS = 5 * 1000;          // wait this long before repeating a failed request
  const SEATS = ['W', 'N', 'E', 'S']; // same column order as LoveBridge's auction
  const SEAT_NAMES = { N: 'NORTH', E: 'EAST', S: 'SOUTH', W: 'WEST' };
  const SUITS = { S: '♠', H: '♥', D: '♦', C: '♣' };

  // ── Reading Vue state ────────────────────────────────────────

  // Finds the mounted component that `matches` and whose DOM contains `target`.
  function findComponent(target, matches) {
    const root = document.querySelector('#app');
    const rootVnode = root && root._vnode;
    if (!rootVnode) return null;

    const seen = new Set();
    const stack = [rootVnode];
    while (stack.length) {
      const vnode = stack.pop();
      if (!vnode || typeof vnode !== 'object' || seen.has(vnode)) continue;
      seen.add(vnode);
      const inst = vnode.component;
      if (inst) {
        const el = inst.subTree && inst.subTree.el;
        if (el && el.contains && el.contains(target) && matches(inst)) return inst.proxy;
        stack.push(inst.subTree);
      }
      if (Array.isArray(vnode.children)) stack.push(...vnode.children);
      if (Array.isArray(vnode.dynamicChildren)) stack.push(...vnode.dynamicChildren);
    }
    return null;
  }

  const hasData = key => inst => !!inst.data && key in inst.data && 'screenMiniSession' in inst.data;

  // ── Working out what is being hovered ────────────────────────

  // Each returns null, or { type: 'auction' | 'players', room: 'OP' | 'CL', ... }

  // Board summary: two rows per match. The first starts with the table number; both
  // have a plain "Open"/"Closed" cell followed by contract, declarer and lead.
  function summaryCells(row) {
    const own = Array.from(row.cells).filter(td => !td.classList.contains('lb-players'));
    const i = own.findIndex(td => !td.childElementCount && /^(Open|Closed)$/.test(td.textContent.trim()));
    return i < 0 ? null : { room: own[i], contract: own[i + 1], lead: own[i + 3] };
  }

  const summaryView = row => findComponent(row, hasData('frequencies'));

  function describeSummaryRow(row, view = summaryView(row)) {
    const cells = summaryCells(row);
    if (!cells || !view) return null;
    const isOpen = cells.room.textContent.trim() === 'Open';
    let firstRow = isOpen ? row : row.previousElementSibling;
    if (firstRow && firstRow.classList.contains('lb-play-row')) firstRow = firstRow.previousElementSibling;
    const tableId = firstRow && firstRow.cells[0] && firstRow.cells[0].textContent.trim();
    const line = tableId && view.frequencies.find(f => String(f.calculatedTableId) === tableId);
    if (!line) return null;
    return {
      view, tableId, line, cells,
      sessionId: view.screenMiniSession.miniSessionId,
      room: isOpen ? 'OP' : 'CL',
      ns: isOpen ? line.registrations.HOME : line.registrations.VISITING,
      board: view.board,
      round: view.round != null ? view.round : line.round,
      result: isOpen ? line.openResult : line.closedResult
    };
  }

  function describeSummaryCell(cell) {
    const row = cell.closest('tr.frequency--tr');
    const info = row && describeSummaryRow(row);
    if (!info) return null;
    const type = cell === info.cells.room ? 'players' : cell === info.cells.contract ? 'auction' : null;
    return type && { type, ...info };
  }

  // Match score card: one row per board, open room on the left, closed on the right.
  const scoreCardView = el =>
    findComponent(el, inst => hasData('match')(inst) && 'showTeamBox' in inst.data);

  function describeScoreCardRow(row, room, view = scoreCardView(row)) {
    const board = view && row.cells.length > 12 && Number(row.cells[0].textContent.trim());
    const line = board && view.match.cardLines.find(l => l.board === board);
    if (!line || line.notVisibleLine) return null;
    const replayCols = view.$miniSessionHelper.isAdaptiveBidOnly(view.screenMiniSession) ? 0 : 1;
    const isOpen = room === 'OP';
    const contract = isOpen ? 1 + replayCols : 8 + 2 * replayCols;
    return {
      view, room, board,
      tableId: String(view.calcTableId),
      sessionId: view.screenMiniSession.miniSessionId,
      ns: isOpen ? view.match.homeTeam : view.match.visitingTeam,
      round: view.round,
      cells: { contract: row.cells[contract], lead: row.cells[contract + 2] },
      result: isOpen ? line.openResult : line.closedResult
    };
  }

  function describeScoreCardCell(cell) {
    if (cell.classList.contains('score--room')) {
      const view = scoreCardView(cell);
      const room = /open/i.test(cell.textContent) ? 'OP' : 'CL';
      return view && { type: 'players', room, view, tableId: String(view.calcTableId), round: view.round };
    }
    if (!cell.closest('.score--container tbody') || cell.closest('.lb-play-row')) return null;
    const view = scoreCardView(cell);
    const info = ['OP', 'CL'].map(room => describeScoreCardRow(cell.parentElement, room, view))
      .find(i => i && i.cells.contract === cell);
    return info ? { type: 'auction', ...info } : null;
  }

  function describe(cell) {
    const info = describeSummaryCell(cell) || describeScoreCardCell(cell);
    if (!info) return null;
    const session = info.view.screenMiniSession;
    if (!session || session.type !== 'TEAM') return null;
    // Only tables whose contract LoveBridge is already showing have an auction to show.
    if (info.type === 'auction' &&
        (!info.result || !info.result.contract || info.result.contract === 'Not played')) return null;
    info.sessionId = session.miniSessionId;
    return info;
  }

  // ── Data ─────────────────────────────────────────────────────

  const cache = new Map(); // key -> { promise, expires }

  function cached(key, ttl, load) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) return hit.promise;
    const promise = load();
    const entry = { promise, expires: Date.now() + ttl };
    cache.set(key, entry);
    promise.catch(() => { entry.expires = Date.now() + RETRY_MS; });
    return promise;
  }

  async function getJson(...path) {
    const res = await fetch('/api/archive/' + path.map(encodeURIComponent).join('/'), {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function loadAuction({ sessionId, board, room, tableId, result }) {
    const table = `${room} ${tableId}`;
    // The result is part of the key so a corrected score re-fetches the auction.
    const key = ['auction', sessionId, board, table, result.contract, result.decl].join('|');
    return cached(key, Infinity, async () => {
      const data = await getJson('team-bidding-histories', sessionId, board, table);
      const calls = data.bh && data.bh[`${table}_${board}`];
      if (!calls || !calls.length) throw new Error('empty auction');
      return calls;
    });
  }

  async function loadPlayers(info) {
    const { sessionId, tableId, round, room, line, view } = info;
    const players = {};

    // Finished boards list who played them; names come from the already loaded team rosters.
    if (line) {
      const [n, s] = (room === 'OP' ? line.openNs : line.closedNs) || [];
      const [e, w] = (room === 'OP' ? line.openEw : line.closedEw) || [];
      const ids = { N: n, E: e, S: s, W: w };
      SEATS.forEach(seat => {
        const name = ids[seat] != null && view.$store.registration.getPlayerNameByPlayerId(ids[seat]);
        if (name && name !== 'SUB') players[seat] = name; // 'SUB' = not found
      });
      if (SEATS.every(seat => players[seat])) return players;
    }

    const card = await cached(['seats', sessionId, tableId, round].join('|'), SEATS_TTL_MS,
      () => getJson('score-card', sessionId, tableId, round)).catch(() => ({}));
    const seated = (room === 'OP' ? card.openSeated : card.closedSeated) || {};
    SEATS.forEach(s => { players[s] = seated[SEAT_NAMES[s]] || players[s]; });
    return players;
  }

  // Rosters store "Szetey András" with surname "Szetey", so don't assume the surname is last.
  function shortName(name, surname) {
    if (!surname || !name.includes(surname)) surname = name.split(' ').pop();
    const given = name.replace(surname, '').trim();
    return given ? `${given[0]}. ${surname}` : surname;
  }

  function surnameOf(name, view) {
    const { registrations, substitutes } = view.$store.registration;
    const player = [
      ...Object.values(registrations || {}).flatMap(team => team.players || []),
      ...Object.values(substitutes || {}).map(sub => sub.player)
    ].find(p => p && p.name === name);
    return player && player.surname;
  }

  // -> { hands: {N: {S: ['A', ...], ...}}, names, calls, cards: [{seat, suit, rank}], winners, claim }
  function loadPlay({ sessionId, board, room, tableId, ns }) {
    return cached(['play', sessionId, board, room, tableId].join('|'), Infinity, async () => {
      const events = await getJson('watch', sessionId, ns, board);
      const full = events.find(e => e.tt === 'FULL');
      if (!full) throw new Error('empty play record');

      const hands = {}, names = {};
      SEATS.forEach(seat => {
        const suits = full.payload.bd[seat].split(',').map(x => x.trim());
        hands[seat] = {};
        [...'SHDC'].forEach((suit, i) => { hands[seat][suit] = [...(suits[i] || '')]; });
        const p = full.payload.ps && full.payload.ps[seat];
        names[seat] = p && p.name ? shortName(p.name, p.surname) : '';
      });

      const cards = [], winners = [];
      let claim = null;
      for (const { tt, payload } of events) {
        if (tt === 'PLAY_CARD') {
          const [, seat, suit, n] = /^([NESW])([SHDC])(\d+)$/.exec(payload.c);
          cards.push({ seat, suit, rank: { 10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A' }[n] || n });
        } else if (tt === 'END_TRICK') {
          winners.push(payload.wd);
        } else if (tt === 'CANCEL_LAST_CARD') {
          cards.pop();
          winners.length = Math.min(winners.length, Math.floor(cards.length / 4));
        } else if (tt === 'CLAIM') {
          claim = { seat: payload.dir, text: payload.expl || '' };
        } else if (tt === 'CLAIM_DECLINE' || tt === 'UNDO_CLAIM') {
          claim = null;
        }
      }
      if (!cards.length) throw new Error('no cards played');
      return { hands, names, calls: full.payload.bg || [], cards, winners, claim };
    });
  }

  // ── Rendering ────────────────────────────────────────────────

  function h(tag, className, ...children) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.append(...children.filter(c => c != null));
    return el;
  }

  const suitEl = letter => h('span', 'lb-suit-' + letter, SUITS[letter]);

  // "3N" / "4Hx" -> nodes with coloured suit symbols
  function contractNodes(contract) {
    const m = /^([1-7])([SHDCN])(.*)$/.exec(contract);
    if (!m) return [contract];
    return [m[1], m[2] === 'N' ? 'NT' : suitEl(m[2]), m[3]];
  }

  function callNodes(code) {
    if (code === 'P') return [h('span', 'lb-pass', 'Pass')];
    if (code === 'D') return [h('span', 'lb-dbl', 'X')];
    if (code === 'R') return [h('span', 'lb-rdbl', 'XX')];
    const m = /^([SHDCN])([1-7])$/.exec(code || '');
    return m ? contractNodes(m[2] + m[1]) : [code || '?'];
  }

  function vulnerableSeats(board) {
    // Standard 16-board cycle, starting from board 1
    const cycle = ['', 'NS', 'EW', 'NSEW', 'NS', 'EW', 'NSEW', '', 'EW', 'NSEW', '', 'NS', 'NSEW', '', 'NS', 'EW'];
    return cycle[(board - 1) % 16];
  }

  const roomName = info => (info.room === 'OP' ? 'Open' : 'Closed') + ' room';

  // "4♥x by W =", or just "Passed out"
  const resultNodes = result => [...contractNodes(result.contract),
    /^[1-7]/.test(result.contract) ? ` by ${result.decl} ${result.result == null ? '' : result.result}` : null];

  // Bidding table plus numbered explanations of the alerted calls
  function auctionNodes(calls, board, players = {}) {
    const vul = vulnerableSeats(board);

    const head = h('tr', '', ...SEATS.map(s => h('th', vul.includes(s) ? 'lb-vul' : '',
      s, players[s] ? h('div', 'lb-hover-name', players[s]) : null)));
    const body = h('tbody', '');
    const notes = [];
    const cells = Array(Math.max(0, SEATS.indexOf(calls[0].d))).fill(null).concat(calls);
    for (let i = 0; i < cells.length; i += 4) {
      const row = h('tr', '');
      for (let j = i; j < i + 4; j++) {
        const call = cells[j];
        const td = h('td', '', ...(call ? callNodes(call.bv) : []));
        if (call) {
          const text = [...new Set(Object.values(call.expl || {}).map(t => String(t).trim()).filter(Boolean))].join(' / ');
          if (text) {
            notes.push(text);
            td.append(h('sup', '', String(notes.length)));
          } else if (call.al === 't') {
            td.append(h('sup', '', '*'));
          }
        }
        row.append(td);
      }
      body.append(row);
    }

    return [
      h('table', 'lb-hover-auction', h('thead', '', head), body),
      notes.length ? h('ol', 'lb-hover-notes', ...notes.map(n => h('li', '', n))) : null
    ].filter(Boolean);
  }

  function renderAuction(info, calls, players) {
    return [
      h('div', 'lb-hover-title', `Board ${info.board} · Table ${info.tableId} · ${roomName(info)}`),
      h('div', 'lb-hover-sub', ...resultNodes(info.result)),
      ...auctionNodes(calls, info.board, players)
    ];
  }

  function renderPlayers(info, players) {
    const title = h('div', 'lb-hover-title', `Table ${info.tableId} · ${roomName(info)}`);
    if (!SEATS.some(s => players[s])) return [title, h('div', 'lb-hover-msg', 'Players not available')];
    return [title, seatDiagram('lb-hover-seats', players)];
  }

  function seatDiagram(className, players) {
    return h('div', className, ...['N', 'W', 'E', 'S'].map(
      s => h('div', 'lb-seat lb-seat-' + s, h('b', '', s), ' ', players[s] || '?')));
  }

  // ── Tooltip ──────────────────────────────────────────────────

  let tip = null;
  let hoveredCell = null;
  let timer = null;

  function hide() {
    clearTimeout(timer);
    hoveredCell = null;
    if (tip) tip.style.display = 'none';
  }

  function show(cell, nodes) {
    if (!tip) {
      tip = h('div', 'lb-hover-tip');
      document.body.append(tip);
    }
    tip.replaceChildren(...nodes.filter(Boolean));
    tip.style.display = 'block';

    // Beside the cell, flipping to the left / clamping when there is no room
    const r = cell.getBoundingClientRect();
    const gap = 8;
    let left = r.right + gap;
    if (left + tip.offsetWidth > innerWidth - 4) left = r.left - gap - tip.offsetWidth;
    const top = r.top + r.height / 2 - tip.offsetHeight / 2;
    tip.style.left = Math.max(4, left) + 'px';
    tip.style.top = Math.max(4, Math.min(innerHeight - tip.offsetHeight - 4, top)) + 'px';
  }

  async function open(cell) {
    const info = describe(cell);
    if (!info) return;
    let nodes;
    try {
      if (info.type === 'auction') {
        // Names are a bonus here: never let them stop the auction from showing.
        const [calls, players] = await Promise.all([
          loadAuction(info), loadPlayers(info).catch(() => ({}))]);
        nodes = renderAuction(info, calls, players);
      } else {
        nodes = renderPlayers(info, await loadPlayers(info));
      }
    } catch (err) {
      console.warn('[LoveBridge hover]', err);
      nodes = [h('div', 'lb-hover-msg', 'Auction not available')];
    }
    // The mouse may have moved on, or the row been replaced, while loading.
    if (hoveredCell === cell && cell.isConnected) show(cell, nodes);
  }

  document.addEventListener('mouseover', e => {
    const cell = e.target.closest ? e.target.closest('td') : null;
    if (cell && cell === hoveredCell) return;
    hide();
    if (!cell || !cell.closest('.frequency--tr, .score--container')) return;
    hoveredCell = cell;
    timer = setTimeout(() => open(cell), HOVER_DELAY_MS);
  });
  document.documentElement.addEventListener('mouseleave', hide);
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('scroll', hide, true);

  // ── Board summary: players column ────────────────────────────

  function insertAfter(el, tag, className, ...children) {
    const next = el.nextElementSibling;
    if (next && next.classList.contains(className)) return next;
    const added = h(tag, className, ...children);
    el.after(added);
    return added;
  }

  // Fills a cell with the diagram for info's room, unless it already shows that line-up.
  function updatePlayersCell(td, info) {
    const { view, line } = info;
    // Rosters may arrive after the results, and are needed to tell surnames apart.
    const rosters = Object.keys(view.$store.registration.registrations || {}).length;
    const key = JSON.stringify([info.sessionId, info.board, info.round, info.tableId, info.room, rosters,
      ...(info.room === 'OP' ? [line.openNs, line.openEw] : [line.closedNs, line.closedEw])]);
    if (td.dataset.key === key) return;
    td.dataset.key = key;
    loadPlayers(info).then(players => {
      if (td.dataset.key !== key) return;
      if (!SEATS.some(s => players[s])) {
        td.replaceChildren();
        delete td.dataset.key; // not seated yet: look again on a later update
        return;
      }
      const short = {};
      SEATS.forEach(s => { short[s] = players[s] && shortName(players[s], surnameOf(players[s], view)); });
      td.replaceChildren(seatDiagram('lb-mini-seats', short));
    }).catch(err => console.warn('[LoveBridge hover]', err));
  }

  // ── Play record below the row of a clicked lead ──────────────

  const playKey = info => [info.sessionId, info.board, info.tableId, info.room].join('|');
  const hasPlay = info => !!(info.result && info.result.lead && info.view.isRenderReplayButton(info.result));

  function describeLead(cell) {
    const row = cell && cell.parentElement;
    if (!row) return null;
    const info = row.classList.contains('frequency--tr')
      ? describeSummaryRow(row)
      : ['OP', 'CL'].map(room => describeScoreCardRow(row, room)).find(i => i && i.cells.lead === cell);
    return info && info.cells.lead === cell && hasPlay(info) ? info : null;
  }

  function markLead(info) {
    const { lead } = info.cells;
    if (lead.classList.contains('lb-lead') === hasPlay(info)) return;
    lead.classList.toggle('lb-lead');
    lead.title = hasPlay(info) ? 'Step through the play' : '';
  }

  function playRowBelow(row) {
    const next = row.nextElementSibling;
    return next && next.classList.contains('lb-play-row') ? next : null;
  }

  // The table's own row that a play row belongs to
  function ownerOf(playRow) {
    let row = playRow.previousElementSibling;
    while (row && row.matches('.lb-play-row, .lb-spacer')) row = row.previousElementSibling;
    return row;
  }

  // Fits a row to whether a play record is open below it.
  function layoutPlay(row) {
    const playRow = playRowBelow(row);
    const leadCell = playRow && row.cells[playRow.dataset.lead];
    row.classList.toggle('lb-expanded', !!playRow);
    for (const td of row.cells) {
      // Cells shared by both rooms (teams, IMPs) must also span a play row between the rooms.
      if (td.rowSpan > 1) td.rowSpan = playRow ? 3 : 2;
      td.classList.toggle('lb-lead-open', td === leadCell);
    }
    if (!leadCell) return;

    // Centre the diagram (not the auction beside it) under the opening lead. The panel is
    // positioned absolutely so that its width doesn't stretch the table's columns, so the
    // row needs an explicit height.
    const host = playRow.cells[0];
    const panel = host.firstElementChild;
    const lead = leadCell.getBoundingClientRect();
    const table = row.closest('table').getBoundingClientRect();
    const place = () => {
      const middle = (panel.querySelector('.lb-trick') || panel).getBoundingClientRect();
      const middleOffset = middle.left + middle.width / 2 - panel.getBoundingClientRect().left;
      const wanted = lead.left + lead.width / 2 - middleOffset;
      const left = Math.max(table.left + 6, Math.min(table.right - panel.offsetWidth - 6, wanted));
      return { left, off: left - wanted };
    };
    // The auction goes on the left, unless that would push the diagram well away from the lead.
    panel.classList.remove('lb-auction-right');
    let { left, off } = place();
    if (off > 20) {
      panel.classList.add('lb-auction-right');
      const flipped = place();
      if (Math.abs(flipped.off) < off) left = flipped.left;
      else panel.classList.remove('lb-auction-right');
    }
    panel.style.left = Math.round(left - host.getBoundingClientRect().left) + 'px';
    host.style.height = panel.offsetHeight + 12 + 'px';
  }

  function closePlay(playRow) {
    const row = ownerOf(playRow);
    const spacer = playRow.nextElementSibling;
    if (spacer && spacer.classList.contains('lb-spacer')) spacer.remove();
    playRow.remove();
    if (row) layoutPlay(row);
  }

  // Closes play records whose board is no longer shown, and re-fits the others.
  function syncPlayRows() {
    document.querySelectorAll('.lb-play-row').forEach(playRow => {
      const row = ownerOf(playRow);
      const info = row && describeLead(row.cells[playRow.dataset.lead]);
      if (info && playKey(info) === playRow.dataset.key) layoutPlay(row);
      else closePlay(playRow);
    });
  }

  function scrollParent(el) {
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
    }
    return document.scrollingElement;
  }

  let latestPlay = null; // the play row opened last; only that one stays open

  // Swaps the new play record in for any other open one. Closing one higher up moves
  // everything below it, so scroll by the same amount to keep the clicked row in place.
  function showPlay(row, playRow, panel) {
    const top = row.getBoundingClientRect().top;
    playRow.cells[0].replaceChildren(panel);
    layoutPlay(row);
    document.querySelectorAll('.lb-play-row').forEach(other => {
      if (other !== playRow) closePlay(other);
    });
    const moved = row.getBoundingClientRect().top - top;
    if (moved) scrollParent(row).scrollBy({ top: moved, behavior: 'instant' });
    playRow.scrollIntoView({ block: 'nearest' });
  }

  async function togglePlay(info) {
    const row = info.cells.lead.parentElement;
    const inSummary = row.classList.contains('frequency--tr');
    const existing = playRowBelow(row);
    if (existing && existing.dataset.key === playKey(info)) return closePlay(existing);

    // One cell per run of columns that isn't covered by a cell spanning both rooms
    const playRow = h('tr', 'lb-play-row');
    playRow.classList.add(...Array.from(row.classList).filter(c => /^team_/.test(c)));
    playRow.dataset.key = playKey(info);
    playRow.dataset.lead = info.cells.lead.cellIndex;
    let run = null;
    for (const td of row.cells) {
      if (getComputedStyle(td).display === 'none') continue;
      if (td.rowSpan > 1) { run = null; continue; }
      if (run) {
        run.colSpan += td.colSpan;
      } else {
        run = h('td', '');
        run.colSpan = td.colSpan;
        playRow.append(run);
      }
    }
    const host = playRow.cells[0];
    if (!inSummary || info.room === 'CL') { // no cells spanning past this row, so fill the whole width
      host.colSpan = Array.from(row.closest('table').tHead.rows[0].cells)
        .filter(th => getComputedStyle(th).display !== 'none')
        .reduce((n, th) => n + th.colSpan, 0);
    }
    host.append(h('div', 'lb-play', 'Loading play…'));
    row.after(playRow);
    if (!inSummary) {
      // The score card stripes every other row: a hidden second row keeps the stripes in step.
      playRow.after(h('tr', 'lb-spacer'));
      playRow.style.backgroundColor = getComputedStyle(row).backgroundColor;
    }
    layoutPlay(row);
    latestPlay = playRow;
    let panel;
    try {
      panel = playPanel(info, await loadPlay(info), () => closePlay(playRow));
    } catch (err) {
      console.warn('[LoveBridge hover]', err);
      panel = h('div', 'lb-play', 'Play record not available');
    }
    // Skip if it was closed, or another lead was clicked, while loading
    if (!playRow.isConnected) return;
    if (latestPlay !== playRow) return closePlay(playRow);
    showPlay(row, playRow, panel);
    panel.focus({ preventScroll: true });
  }

  function playPanel(info, play, close) {
    const { hands, names, calls, cards, winners, claim } = play;
    const vul = vulnerableSeats(info.board);
    let pos = 0; // number of cards played so far

    const button = (label, title, onClick) => {
      const b = h('button', '', label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', onClick);
      return b;
    };
    const go = n => { pos = Math.max(0, Math.min(cards.length, n)); update(); };
    const prevTrick = () => go((Math.ceil(pos / 4) - 1) * 4);
    const nextTrick = () => go((Math.floor(pos / 4) + 1) * 4);

    // Hands: every card stays visible, played ones are faded
    const cardEls = {};
    const hand = seat => h('div', 'lb-hand lb-seat-' + seat,
      h('div', 'lb-hand-name' + (vul.includes(seat) ? ' lb-vul' : ''), h('b', '', seat), ' ', names[seat]),
      ...[...'SHDC'].map(suit => h('div', 'lb-hand-suit', suitEl(suit), ...hands[seat][suit].map(rank =>
        cardEls[seat + suit + rank] = h('span', 'lb-card', rank)))));
    const centre = h('div', 'lb-trick');

    const trickNo = h('b', '');
    const score = h('div', '');
    const claimed = claim && h('div', 'lb-claim', `${claim.seat} claimed${claim.text ? ': ' + claim.text : ''}`);
    const back = [button('⏮', 'Start', () => go(0)), button('«', 'Previous trick', prevTrick),
      button('‹', 'Previous card (←)', () => go(pos - 1))];
    const forward = [button('›', 'Next card (→)', () => go(pos + 1)), button('»', 'Next trick', nextTrick),
      button('⏭', 'End', () => go(cards.length))];

    function update() {
      cards.forEach((c, i) => {
        const el = cardEls[c.seat + c.suit + c.rank];
        if (el) el.classList.toggle('lb-played', i < pos);
      });
      const t = Math.max(0, Math.ceil(pos / 4) - 1);
      const won = winners[t] && pos === t * 4 + 4 ? winners[t] : null;
      centre.replaceChildren(...cards.slice(t * 4, pos).map(c =>
        h('span', `lb-seat-${c.seat}${c.seat === won ? ' lb-won' : ''}`, suitEl(c.suit), c.rank)));
      const taken = winners.slice(0, Math.floor(pos / 4));
      const ns = taken.filter(w => 'NS'.includes(w)).length;
      trickNo.textContent = `Trick ${t + 1}`;
      score.textContent = `NS ${ns} · EW ${taken.length - ns}`;
      if (claimed) claimed.style.visibility = pos === cards.length ? 'visible' : 'hidden';
      back.forEach(b => { b.disabled = pos === 0; });
      forward.forEach(b => { b.disabled = pos === cards.length; });
    }

    const closeButton = button('✕', 'Close (Esc)', close);
    closeButton.className = 'lb-play-close';
    const panel = h('div', 'lb-play',
      calls.length ? h('div', 'lb-play-auction', ...auctionNodes(calls, info.board)) : null,
      h('div', 'lb-deal', ...['N', 'W', 'E', 'S'].map(hand), centre,
        h('div', 'lb-play-status', trickNo, score), claimed),
      h('div', 'lb-play-controls', ...back, ...forward),
      closeButton);
    panel.tabIndex = -1;
    panel.addEventListener('keydown', e => {
      const action = { ArrowRight: () => go(pos + 1), ArrowLeft: () => go(pos - 1), Escape: close }[e.key];
      if (!action) return;
      e.preventDefault();
      e.stopPropagation(); // the auction stepper also uses the arrow keys
      action();
    });
    update();
    return panel;
  }

  document.addEventListener('click', e => {
    const cell = e.target.closest && e.target.closest('td.lb-lead');
    const info = cell && describeLead(cell);
    if (info) togglePlay(info);
  });

  // ── Keeping the board summary up to date ─────────────────────

  // Vue re-uses rows when the board changes or results come in, so this re-checks
  // everything we add. It changes nothing when all is already in place.
  function syncSummaries() {
    const tables = new Set(Array.from(document.querySelectorAll('tr.frequency--tr'), row => row.closest('table')));
    tables.forEach(table => {
      const rows = Array.from(table.querySelectorAll('tr.frequency--tr'));
      const view = summaryView(rows[0]);
      if (!view || view.screenMiniSession.type !== 'TEAM' || !table.tHead) return;

      const [head, subHead] = table.tHead.rows;
      const roomHead = Array.from(head.cells).find(th => th.textContent.trim() === 'Room');
      if (!roomHead) return;
      table.classList.add('lb-summary');
      insertAfter(roomHead, 'th', 'lb-players', h('div', 'thead-text', 'Players'));
      if (subHead) insertAfter(subHead.cells[1], 'th', 'lb-players');

      rows.forEach(row => {
        const info = describeSummaryRow(row, view);
        if (!info) return;
        updatePlayersCell(insertAfter(info.cells.room, 'td', 'lb-players'), info);
        markLead(info);
      });
    });
  }

  // ── Tables page: players columns ─────────────────────────────

  function syncTablesPage() {
    document.querySelectorAll('table.tables--table').forEach(table => {
      const view = table.querySelector('tr[data-table-id]') && findComponent(table, hasData('tables'));
      if (!view || view.screenMiniSession.type !== 'TEAM' || !table.tHead) return;
      table.classList.add('lb-tables');

      // Two columns after "Visiting Team", in each row
      const addColumns = (row, tag) => {
        const open = insertAfter(row.cells[2], tag, 'lb-open');
        const closed = insertAfter(open, tag, 'lb-closed');
        open.classList.add('lb-players');
        closed.classList.add('lb-players');
        return [open, closed];
      };
      const label = (row, texts) => addColumns(row, 'th').forEach((th, i) => {
        if (th.textContent !== texts[i]) th.textContent = texts[i];
      });
      const [head, subHead] = table.tHead.rows;
      label(head, ['Open', 'Closed']);
      if (subHead) label(subHead, ['Players', 'Players']);

      const { miniSessionId, roundGroups, arrangeType } = view.screenMiniSession;
      table.querySelectorAll('tr[data-table-id]').forEach(row => {
        const [open, closed] = addColumns(row, 'td');
        const match = view.tables.find(t => String(t.calcTableId) === row.dataset.tableId);
        if (!match || !match.watchable) { // a bye, or not started
          [open, closed].forEach(td => {
            if (td.firstChild) td.replaceChildren();
            delete td.dataset.key;
          });
          return;
        }
        const pair = (players, a, b) => players && players[a] != null ? [players[a], players[b]] : null;
        const { openPlayers: op, closePlayers: cl } = match;
        const info = {
          view, sessionId: miniSessionId, tableId: match.calcTableId,
          round: arrangeType !== 'KNOCK_OUT' && roundGroups > 1 ? Math.ceil(match.round / roundGroups) : match.round,
          line: {
            openNs: pair(op, 'NORTH', 'SOUTH'), openEw: pair(op, 'EAST', 'WEST'),
            closedNs: pair(cl, 'NORTH', 'SOUTH'), closedEw: pair(cl, 'EAST', 'WEST')
          }
        };
        updatePlayersCell(open, { ...info, room: 'OP' });
        updatePlayersCell(closed, { ...info, room: 'CL' });
      });
    });
  }

  // ── Match score card: clickable leads ────────────────────────

  function syncScoreCards() {
    document.querySelectorAll('.score--container table').forEach(table => {
      const rows = table.tHead ? Array.from(table.tBodies[0].rows) : [];
      const view = rows.length && scoreCardView(table);
      if (!view || view.screenMiniSession.type !== 'TEAM') return;
      rows.forEach(row => ['OP', 'CL'].forEach(room => {
        const info = describeScoreCardRow(row, room, view);
        if (info) markLead(info);
      }));
    });
  }

  // ── Live table: look back through the cards already played ───

  // Everything that happens at a live table reaches the site's table component through its
  // processEvent(). While looking back, new events are held in a queue instead, and the
  // site's own game state is set to an earlier card and redrawn. Going back to live restores
  // the state and then plays the queue.

  const liveTables = new WeakMap(); // table component -> our state for it

  function hookLiveTable(view) {
    const state = { view, queue: null, saved: null, cards: [], pos: 0, bar: null, process: view.processEvent };
    view.processEvent = (event, quick) => {
      if (state.queue) {
        state.queue.push(event);
        return;
      }
      state.process(event, quick);
      updateLiveBar(state);
    };
    liveTables.set(view, state);
    return state;
  }

  const playedCards = game => game.playing.flatMap(trick => trick.playedCards);

  function startReview(state) {
    const game = state.view._game;
    const field = state.view._battleField;
    if (field.cancelAnimation) field.cancelAnimation(); // finishes a card that is still moving
    state.queue = [];
    state.cards = playedCards(game);
    state.pos = state.cards.length;
    state.game = game;
    state.field = field;
    state.saved = {
      playing: game.playing,
      inPlayContainer: game.result ? game.inPlayContainer : game.playing[game.playing.length - 1].playedCards.slice(),
      nextPlayer: game.nextPlayer,
      numberOfTrick: game.numberOfTrick,
      result: game.result,
      claimInProgress: game.claimInProgress,
      claimInstance: game.claimInstance,
      ddsProgress: game.ddsProgress
    };
    state.inPlay = state.cards.map(c => c.card.inPlay);
    // The site finishes these a moment after their event, so they may still be on their way.
    game.addInPlayCard = () => {};
    game.endGame = payload => state.queue.unshift({ tt: 'END_GAME', payload });
    // Double-dummy results for the live position would be stored against the wrong trick.
    field.ddsHandler.ddsResponseResolver = () => {};
  }

  function redrawTable({ view, field, game }) {
    field.initCanvas();
    view.$refs.infoTab.$refs.playHistory.setTricks(game);
    field.showTrick(game.playing.length || 1);
  }

  // Shows the table as it was after `n` cards.
  function reviewTo(state, n) {
    if (!state.queue) startReview(state);
    const { game, field, cards, saved } = state;
    state.pos = n = Math.max(0, Math.min(cards.length, n));

    const Trick = saved.playing[0].constructor;
    game.playing = [];
    for (let i = 0; i < n; i += 4) {
      const trick = new Trick(null);
      cards.slice(i, Math.min(i + 4, n)).forEach(c => trick.addCard(c));
      if (trick.playedCards.length === 4) trick.setWinner(saved.playing[i / 4].winnerDirection);
      game.playing.push(trick);
    }
    cards.forEach((c, i) => { c.card.inPlay = i >= n; });
    game.inPlayContainer = n ? game.playing[game.playing.length - 1].playedCards.slice() : [];
    game.nextPlayer = n < cards.length ? cards[n].direction : saved.nextPlayer;
    game.numberOfTrick = new Map();
    game.computeTrickCounts();
    game.result = null;
    game.claimInProgress = false;
    game.claimInstance = null;
    game.ddsProgress = false;
    field.undoClaim(); // hides the claim and result boxes
    field.infos.boardResult.show = false;
    field.infos.claimExplanation.show = false;
    redrawTable(state);
    updateLiveBar(state);
  }

  async function backToLive(state) {
    const { view, game, field, queue, saved } = state;
    if (!queue || !saved) return;
    Object.assign(game, saved);
    state.cards.forEach((c, i) => { c.card.inPlay = state.inPlay[i]; });
    state.saved = null; // from here on, only the queue is left to play
    delete game.addInPlayCard;
    delete game.endGame;
    delete field.ddsHandler.ddsResponseResolver;
    updateLiveBar(state);
    try {
      redrawTable(state);
    } catch (err) {
      console.warn('[LoveBridge hover]', err);
    }

    // A full update (sent after a reconnection) replaces everything before it.
    const full = queue.map(e => e.tt).lastIndexOf('FULL');
    if (full > 0) queue.splice(0, full);
    while (queue.length) {
      const event = queue.shift();
      try {
        state.process(event, true);
      } catch (err) {
        console.warn('[LoveBridge hover]', err);
      }
      // The site shows a result 300 ms after its event; let it do so before the next board.
      if (event.tt === 'END_GAME' && queue.length) await new Promise(done => setTimeout(done, 350));
    }
    state.queue = null;
    if (view._game === game && game.ddsProgress) { // ask for the current double-dummy results
      field.ddsHandler.unsubscribe();
      field.ddsHandler.subscribe();
    }
    state.game = view._game;
    state.field = view._battleField;
    updateLiveBar(state);
    redrawTable(state);
  }

  function liveBar(state) {
    const button = (label, title, target) => {
      const b = h('button', '', label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', () => reviewTo(state, target(state.queue ? state.pos : playedCards(state.view._game).length)));
      return b;
    };
    const back = [button('⏮', 'Before the opening lead', () => 0),
      button('«', 'Previous trick', n => (Math.ceil(n / 4) - 1) * 4), button('‹', 'Previous card', n => n - 1)];
    const forward = [button('›', 'Next card', n => n + 1), button('»', 'Next trick', n => (Math.floor(n / 4) + 1) * 4)];
    const live = h('button', 'lb-live-return', 'Back to live');
    live.type = 'button';
    live.title = 'Show the current position, including any cards played since';
    live.addEventListener('click', () => backToLive(state));
    const bar = h('div', 'lb-live-bar', ...back, ...forward, live);
    bar.addEventListener('click', e => e.stopPropagation()); // the table has its own click handling
    Object.assign(state, { bar, back, forward });
    return bar;
  }

  function updateLiveBar(state) {
    const { view, bar, saved, queue } = state;
    if (!bar) return;
    const game = view._game;
    const field = view._battleField;
    const shown = !!(game && game.live && game.boardNumber);
    const canGoBack = shown && !queue && !!game.contract && playedCards(game).length > 0;
    bar.style.display = shown ? '' : 'none';
    bar.classList.toggle('lb-reviewing', !!saved);
    if (!shown) return;
    state.back.forEach(b => { b.disabled = saved ? state.pos === 0 : !canGoBack; });
    state.forward.forEach(b => { b.disabled = !saved || state.pos === state.cards.length; });

    placeLiveBar(state);
  }

  // Puts the bar in the gap between the table and South's cards, or left of South's hand when
  // the hands are shown as diagrams. In a small window, where it would have to shrink too
  // much to fit there, it goes in the empty space below everything instead.
  function placeLiveBar({ view, bar }) {
    const field = view._battleField;
    const box = bar.parentElement.getBoundingClientRect();
    const canvas = field.canvas.getBoundingClientRect();
    if (!box.width || !canvas.width || !bar.offsetWidth) return; // not laid out yet
    const { tableRect, tableFrameWidth, cvasWidth, cvasHeight, bottomMarginPx, calculatedCardHeight } = field.measurement;
    const scale = canvas.width / cvasWidth;
    const tableLeft = (tableRect.getX() - tableFrameWidth) * scale;
    const tableBottom = (tableRect.getY() + tableRect.getHeight() + tableFrameWidth) * scale;
    const cardsTop = (cvasHeight - bottomMarginPx - calculatedCardHeight) * scale;
    const width = bar.offsetWidth;
    const height = bar.offsetHeight;

    let centre = (tableRect.getX() + tableRect.getWidth() / 2) * scale;
    let top;
    let size;
    if (view.$store.screen.showHandDiagram) {
      size = Math.min(1, (tableLeft - 8) / width);
      centre = tableLeft - 4 - width * size / 2;
      top = tableBottom + 4;
    } else {
      size = Math.min(1, (cardsTop - tableBottom - 2) / height);
      top = tableBottom + (cardsTop - tableBottom - height * size) / 2;
    }
    const spaceBelow = bar.parentElement.parentElement.getBoundingClientRect().bottom - box.bottom;
    if (size < 0.8 && spaceBelow > height + 8) {
      size = 1;
      centre = canvas.width / 2;
      top = box.bottom + 6 - canvas.top;
    }
    size = Math.max(size, 0.6);
    // In percentages, so that it stays there while the window changes
    bar.style.left = ((canvas.left - box.left + centre) / box.width * 100).toFixed(2) + '%';
    bar.style.top = ((canvas.top - box.top + top) / box.height * 100).toFixed(2) + '%';
    bar.style.transform = `translateX(-50%) scale(${size.toFixed(3)})`;
  }

  function syncLiveTables() {
    document.querySelectorAll('.canvas--container, .match-view--canvas-container').forEach(container => {
      const view = findComponent(container, inst =>
        !!inst.data && 'kibitzId' in inst.data && 'playerId' in inst.data && !!inst.ctx.processEvent);
      if (!view) return;
      const state = liveTables.get(view) || hookLiveTable(view);
      if (!state.bar || state.bar.parentElement !== container) {
        container.append(liveBar(state));
        // The site resizes the table a moment after the window
        new ResizeObserver(() => updateLiveBar(state)).observe(container);
      }
      updateLiveBar(state);
    });
  }

  function syncAll() {
    syncLiveTables();
    syncSummaries();
    syncTablesPage();
    syncScoreCards();
    syncPlayRows();
  }

  let syncTimer = null;
  new MutationObserver(() => {
    if (!syncTimer) syncTimer = setTimeout(() => { syncTimer = null; syncAll(); }, 50);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('resize', syncAll);
  syncAll();

  // ── Styles ───────────────────────────────────────────────────

  const style = document.createElement('style');
  style.textContent = `
    .lb-hover-tip {
      display: none;
      position: fixed;
      z-index: 2147483647;
      pointer-events: none;
      max-width: 400px;
      padding: 8px 10px;
      background: #1e2a3a;
      color: #e8eef6;
      border: 1px solid #5a7aaa;
      border-radius: 6px;
      box-shadow: 0 3px 12px rgba(0,0,0,.45);
      font-size: 14px;
      line-height: 1.35;
      text-align: left;
    }
    .lb-hover-title { font-weight: 700; white-space: nowrap; }
    .lb-hover-sub { margin-bottom: 6px; color: #b9c8dc; }
    .lb-hover-msg { color: #b9c8dc; }

    .lb-hover-auction { width: 100%; min-width: 340px; border-collapse: collapse; table-layout: fixed; }
    .lb-hover-auction th, .lb-hover-auction td { padding: 2px 4px; text-align: center; color: inherit; background: none; }
    .lb-hover-auction th { background: #34465e; vertical-align: top; }
    .lb-hover-name { font-size: 11px; font-weight: 400; line-height: 1.2; overflow-wrap: anywhere; }
    .lb-hover-auction th.lb-vul { background: #a83a3a; }
    .lb-hover-auction sup { margin-left: 2px; color: #ffd76a; font-size: 10px; }
    .lb-hover-notes { margin: 6px 0 0; padding: 5px 0 0 20px; border-top: 1px solid #3c4f69; font-size: 12px; }
    .lb-hover-notes li { overflow-wrap: anywhere; }

    .lb-pass { color: #93a4ba; }
    .lb-dbl { color: #ff7b7b; font-weight: 700; }
    .lb-rdbl { color: #7db4ff; font-weight: 700; }
    .lb-suit-S { color: #dfe8f5; }
    .lb-suit-H { color: #ff7b7b; }
    .lb-suit-D { color: #ffab57; }
    .lb-suit-C { color: #63d28d; }

    /* Board summary table */
    .lb-summary tr.frequency--tr > td { vertical-align: middle; }
    .lb-summary > thead > tr:first-child > th:nth-child(2),
    .lb-summary > thead > tr:first-child > th:nth-child(3),
    .lb-summary tr.frequency--tr > td[rowspan]:nth-child(2),
    .lb-summary tr.frequency--tr > td[rowspan]:nth-child(3) { width: 90px; max-width: 110px; font-size: 14px; line-height: 1.2; }
    td.lb-lead { cursor: pointer; text-decoration: underline dotted; text-underline-offset: 3px; }
    td.lb-lead:hover, td.lb-lead-open { background: #cfe3e1 !important; }
    .lb-spacer { display: none; }
    th.lb-players { text-align: center; }
    td.lb-players { padding: 4px 6px; }
    .lb-tables tbody td { vertical-align: middle; }

    td.lb-players .lb-mini-seats { /* td.lb-players: outrank the site's own table styles */
      padding: 0;
      background: none;
      box-shadow: none;
      border: none;
      display: grid;
      grid-template-areas: "n n" "w e" "s s";
      grid-template-columns: auto auto;
      justify-content: space-between;
      column-gap: 12px;
      width: max-content;
      min-width: 130px;
      margin: 0 auto;
      font-size: 11px;
      font-weight: 400;
      line-height: 12px;
      white-space: nowrap;
      color: #222;
    }
    .lb-mini-seats .lb-seat b { color: #469d97; font-size: 9px; }

    /* Live table: looking back */
    .lb-live-bar { position: absolute; z-index: 2; transform-origin: top center; display: flex; gap: 3px; padding: 3px; border-radius: 5px; white-space: nowrap; }
    .lb-live-bar.lb-reviewing { background: #f3a552; box-shadow: 0 1px 5px rgba(0,0,0,.4); }
    .lb-live-bar button { min-width: 26px; height: 22px; padding: 0 6px; border: none; border-radius: 3px; background: #469d97; color: #fff; font-size: 13px; line-height: 1; }
    .lb-live-bar button:hover:not(:disabled) { background: #347c77; }
    .lb-live-bar button:disabled { opacity: .45; }
    .lb-live-bar .lb-live-return { background: #be4534; font-weight: 600; }
    .lb-live-bar .lb-live-return:hover { background: #9c3527 !important; }
    .lb-live-bar:not(.lb-reviewing) .lb-live-return { visibility: hidden; } /* keeps its space, so that no button moves */
    :has(> .lb-reviewing) .dds-button-container { visibility: hidden; }

    /* Play record */
    .lb-summary .lb-expanded > td[rowspan] { vertical-align: top; padding-top: 11px; } /* level with the open room */
    .lb-play-row > td { position: relative; padding: 0; border: none; background: none; box-shadow: none; }
    .lb-play-row .lb-play {
      position: absolute;
      top: 3px;
      z-index: 1;
      width: max-content;
      display: grid;
      grid-template-columns: auto auto; /* auction | diagram above its buttons */
      column-gap: 14px;
      padding: 8px 14px;
      background: #fff;
      color: #222;
      border: 1px solid #a9bcc9;
      border-radius: 6px;
      box-shadow: 0 2px 8px rgba(0,0,0,.18);
      outline: none;
      font-size: 13px;
      font-weight: 400;
      line-height: 1.3;
      text-align: left;
    }
    .lb-play .lb-suit-S { color: #000; }
    .lb-play .lb-suit-H { color: #be4534; }
    .lb-play .lb-suit-D { color: #f0893f; }
    .lb-play .lb-suit-C { color: #208650; }
    .lb-play-auction { grid-row: 1 / span 2; width: 190px; padding-right: 14px; border-right: 1px solid #d5dfe5; }
    .lb-auction-right .lb-play-auction { grid-column: 2; padding: 22px 0 0 14px; border-right: none; border-left: 1px solid #d5dfe5; }
    .lb-auction-right .lb-deal, .lb-auction-right .lb-play-controls { grid-column: 1; }
    .lb-play .lb-hover-auction { min-width: 0; }
    .lb-play .lb-hover-auction tr { background: none !important; } /* no zebra stripes */
    .lb-play .lb-hover-auction th { background: #3f5473; color: #fff; }
    .lb-play .lb-hover-auction th.lb-vul { background: #be4534; }
    .lb-play .lb-hover-auction th, .lb-play .lb-hover-auction td { padding: 1px 2px; font-size: 13px; }
    .lb-play .lb-hover-auction sup { color: #a06a00; }
    .lb-play .lb-hover-notes { border-top-color: #d5dfe5; font-size: 11px; }
    .lb-play .lb-pass { color: #72849e; }
    .lb-play .lb-dbl { color: #be4534; }
    .lb-play .lb-rdbl { color: #2f6fb5; }
    .lb-deal, .lb-play-controls { grid-column: 2; }
    .lb-deal {
      display: grid;
      grid-template-areas: "info n ." "w c e" ". s claim";
      grid-template-columns: 1fr auto 1fr; /* equal sides keep the trick in the centre */
      gap: 2px 8px;
      align-items: center;
    }
    .lb-play .lb-hand { min-width: 90px; text-align: left; white-space: nowrap; }
    .lb-hand-name { font-size: 11px; color: #3f5473; }
    .lb-hand-name.lb-vul b { color: #be4534; }
    .lb-hand-suit { line-height: 15px; }
    .lb-hand-suit > :first-child { display: inline-block; width: 14px; }
    .lb-card { margin-right: 2px; }
    .lb-card.lb-played { opacity: .25; }
    .lb-trick {
      grid-area: c;
      display: grid;
      grid-template-areas: ". n ." "w . e" ". s .";
      grid-template-columns: repeat(3, 30px);
      grid-template-rows: repeat(3, 22px);
      place-items: center;
      background: #2e6e5f;
      border-radius: 6px;
      padding: 3px;
    }
    .lb-play .lb-trick > span { padding: 0 4px; background: #fff; border-radius: 3px; font-weight: 700; }
    .lb-play .lb-trick > .lb-won { box-shadow: 0 0 0 2px #ffd76a; }
    .lb-play-controls { display: flex; justify-content: center; gap: 3px; margin-top: 8px; }
    .lb-play-controls button {
      min-width: 26px; padding: 1px 6px; border: none; border-radius: 3px;
      background: #469d97; color: #fff; font-size: 14px; line-height: 20px;
    }
    .lb-play-controls button:disabled { background: #c5d3d6; }
    .lb-play-status { grid-area: info; align-self: start; white-space: nowrap; font-size: 12px; color: #3f5473; }
    .lb-claim { grid-area: claim; align-self: end; max-width: 105px; font-size: 11px; line-height: 1.2; color: #3f5473; }
    .lb-play-close { position: absolute; top: 6px; right: 6px; width: 24px; padding: 0; border: none; border-radius: 3px; background: #e3ecee; color: #3f5473; line-height: 22px; }

    .lb-hover-seats {
      display: grid;
      grid-template-areas: ". n ." "w . e" ". s .";
      grid-template-columns: auto auto auto;
      gap: 3px 10px;
      margin-top: 5px;
      white-space: nowrap;
    }
    .lb-hover-seats .lb-seat b { color: #ffd76a; }
    .lb-seat-N { grid-area: n; text-align: center; }
    .lb-seat-W { grid-area: w; }
    .lb-seat-E { grid-area: e; }
    .lb-seat-S { grid-area: s; text-align: center; }
  `;
  document.head.append(style);
})();
