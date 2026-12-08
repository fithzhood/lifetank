(function () {
  'use strict';

  /* ================================================================
   *  CONSTANTS
   * ================================================================ */
  /* Colori Dragon Shield (colori.md) + defaults per giocatori */
  var DEFAULT_COLORS = ['#C0392B', '#1A5276', '#1E8449', '#E67E22'];

  /* 20 colori ordinati per somiglianza cromatica (rimossi navy e clear, sostituiti con coral e lime) */
  var PRESET_COLORS = [
    /* Neutri */
    '#1A1A1A', '#F5F5F5', '#BDC3C7', '#717D7E',
    /* Rossi/Rosa */
    '#C0392B', '#922B21', '#E57373', '#F1948A', '#FFDAB9',
    /* Arancione/Gialli */
    '#E67E22', '#F1C40F', '#D4AC0D',
    /* Verdi */
    '#1E8449', '#148F77', '#7CB342',
    /* Blu */
    '#1A5276', '#3498DB',
    /* Viola */
    '#6C3483', '#9B59B6',
    /* Marrone */
    '#6E2C00'
  ];

  var LONG_PRESS_MS = 500;
  var SWIPE_THRESHOLD = 50;
  var TAP_MOVE_LIMIT = 15;
  var DELTA_ANIM_MS = 1500;
  var STORAGE_KEY = 'lifetank-state-v3';
  var LOG_MAX = 500;

  var COUNTER_LOG_LABELS = { infect: 'Veleno', energy: 'Energia', experience: 'Esperienza', cmdTax1: 'Tax Cmd 1', cmdTax2: 'Tax Cmd 2' };
  var DEATH_LOG_LABELS = { normal: 'vita esaurita', poison: 'avvelenato', commander: 'danno comandante' };

  var suppressLog = false;
  var pendingLogEntries = {};

  /* ================================================================
   *  STATE
   * ================================================================ */
  var state = {
    numPlayers: 4,
    startingLife: 40,
    layout3p: 'TL',
    layout3pPositions: null,
    gameStartTime: null,
    timerIntervalId: null,
    timerElapsedMs: null,
    timerStopped: false,
    gameLog: [],
    prevGameLog: [],
    players: [],
    presetColors: PRESET_COLORS.slice(),
    diceRollEnabled: false,
    ui: {
      keypadOpen: null,
      commanderOpen: {},
      colorPickerOpen: null,
      countersOpen: null,
      menuOpen: false,
      keypadExpr: '',
      keypadOrigLife: 0,
      colorEditorIdx: null,
      diceActive: false,
      diceResults: {},
      dicePregen: [],
      diceAnimating: {},
      diceWinner: null
    }
  };

  /* ================================================================
   *  UTILITIES
   * ================================================================ */
  function contrastColor(hex) {
    if (!hex || hex.length < 7) return '#FFFFFF';
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    var lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.5 ? '#000000' : '#FFFFFF';
  }

  /**
   * Returns the grid positions for players in a 2x2 grid.
   * Grid slots: 0=top-left, 1=top-right, 2=bottom-left, 3=bottom-right
   */
  function getPlayerGridPositions() {
    var n = state.numPlayers;
    if (n === 4) return { 0: 0, 1: 1, 2: 2, 3: 3 };
    if (n === 3) {
      var LAYOUT_TO_EMPTY = { TL: 1, TR: 0, BL: 2, BR: 3 };
      var emptySlot = LAYOUT_TO_EMPTY[state.layout3p] ?? 1;
      var pos = state.layout3pPositions;
      if (pos && pos.length === 3 && pos.indexOf(emptySlot) === -1) {
        var positions = {};
        for (var i = 0; i < 3; i++) {
          positions[i] = pos[i];
        }
        return positions;
      }
      var positions = {};
      var pIdx = 0;
      for (var s = 0; s < 4; s++) {
        if (s !== emptySlot) {
          positions[pIdx] = s;
          pIdx++;
        }
      }
      return positions;
    }
    // 2 players: simple vertical stack
    return { 0: 0, 1: 1 };
  }

  /**
   * Per slot vuoto (0=TL, 1=TR, 2=BL, 3=BR), restituisce le due frecce verso i quadranti adiacenti.
   * Ogni freccia ha { layout, dir, symbol }.
   */
  function getEmptyQuadrantArrows(emptySlot) {
    if (emptySlot === 0) return [{ layout: 'TL', dir: 'right', symbol: '\u2192' }, { layout: 'BL', dir: 'down', symbol: '\u2193' }];
    if (emptySlot === 1) return [{ layout: 'TR', dir: 'left', symbol: '\u2190' }, { layout: 'BR', dir: 'down', symbol: '\u2193' }];
    if (emptySlot === 2) return [{ layout: 'TR', dir: 'up', symbol: '\u2191' }, { layout: 'BR', dir: 'right', symbol: '\u2192' }];
    if (emptySlot === 3) return [{ layout: 'TL', dir: 'up', symbol: '\u2191' }, { layout: 'BL', dir: 'left', symbol: '\u2190' }];
    return [];
  }

  /**
   * Returns the rotation angle for a player's quadrant.
   * 2 players: portrait, top=180°, bottom=0°
   * 3-4 players: landscape, left column=-90°, right column=90°
   */
  function getRotation(idx) {
    var n = state.numPlayers;
    if (n === 2) return idx === 0 ? 180 : 0;
    // 3 or 4 players: landscape orientation
    var pos = getPlayerGridPositions()[idx];
    var col = pos % 2; // 0 = left column, 1 = right column
    // Left column: 90° CW (tops face right → readable from left edge)
    // Right column: -90° CCW (tops face left → readable from right edge)
    return col === 0 ? 90 : -90;
  }

  function getRotationClass(rotation) {
    if (rotation === 90) return 'rot-90';
    if (rotation === -90) return 'rot--90';
    if (rotation === 180) return 'rot-180';
    return 'rot-0';
  }

  function getBoardClass() {
    return state.numPlayers === 2 ? 'players-2' : 'players-4';
  }

  function getCurrentView(idx) {
    if (state.ui.diceActive) return 'dice';
    if (state.ui.keypadOpen === idx) return 'keypad';
    if (state.ui.commanderOpen[idx]) return 'commander';
    if (state.ui.countersOpen === idx) return 'counters';
    if (state.ui.colorPickerOpen === idx) return 'colorpicker';
    return 'normal';
  }

  /**
   * Determines if the touch was on the player's LEFT side.
   * For 0°/180°: use touchX. For ±90°: use touchY.
   */
  function getPlayerSide(touchX, touchY, element, rotation) {
    var rect = element.getBoundingClientRect();

    if (rotation === 90) {
      // Left column player (faces right): screen-top = player-left (−)
      var relY = (touchY - rect.top) / rect.height;
      return relY < 0.5;
    }
    if (rotation === -90) {
      // Right column player (faces left): screen-bottom = player-left (−)
      var relY2 = (touchY - rect.top) / rect.height;
      return relY2 >= 0.5;
    }
    if (rotation === 180) {
      // Top player (2P): screen-right = player-left
      var relX = (touchX - rect.left) / rect.width;
      return relX >= 0.5;
    }
    // rotation === 0
    var relX0 = (touchX - rect.left) / rect.width;
    return relX0 < 0.5;
  }

  /**
   * Transforms screen-space deltas to player-relative deltas.
   * pdx > 0 = player's right, pdy < 0 = player's up.
   */
  function transformDeltas(dx, dy, rotation) {
    // 90° = left column (player on left side, facing right)
    if (rotation === 90) return { pdx: dy, pdy: -dx };
    // -90° = right column (player on right side, facing left)
    if (rotation === -90) return { pdx: -dy, pdy: dx };
    if (rotation === 180) return { pdx: -dx, pdy: -dy };
    return { pdx: dx, pdy: dy };
  }

  function evaluateExpression(expr) {
    if (!expr || expr.trim() === '') return null;
    var tokens = expr.match(/[+\-]?\d+/g);
    if (!tokens) return null;
    var result = 0;
    for (var i = 0; i < tokens.length; i++) {
      result += parseInt(tokens[i], 10);
    }
    return result;
  }

  function getSubQuadrantMap(activeIdx) {
    var n = state.numPlayers;
    var i, slots;

    if (n === 2) {
      var enemyIdx = activeIdx === 0 ? 1 : 0;
      return [
        { playerId: enemyIdx, type: 'enemy' },
        { playerId: activeIdx, type: 'self' }
      ];
    }

    slots = [null, null, null, null];
    var posMap = getPlayerGridPositions();

    for (i = 0; i < n; i++) {
      slots[posMap[i]] = {
        playerId: i,
        type: i === activeIdx ? 'self' : 'enemy'
      };
    }
    return slots;
  }

  /* ================================================================
   *  GAME TIMER
   * ================================================================ */
  function formatTimer(ms) {
    if (!ms || ms < 0) return '00:00:00';
    var sec = Math.floor(ms / 1000) % 60;
    var min = Math.floor(ms / 60000) % 60;
    var hr = Math.floor(ms / 3600000);
    return (hr < 10 ? '0' : '') + hr + ':' +
           (min < 10 ? '0' : '') + min + ':' +
           (sec < 10 ? '0' : '') + sec;
  }

  function updateTimerDisplay() {
    var el = document.getElementById('menu-timer');
    if (!el) return;
    var elapsed;
    if (state.gameStartTime) {
      elapsed = Date.now() - state.gameStartTime;
    } else if (state.timerElapsedMs !== null) {
      elapsed = state.timerElapsedMs;
    } else {
      el.textContent = '00:00:00';
      return;
    }
    el.textContent = formatTimer(elapsed);
  }

  function startTimer() {
    if (state.timerIntervalId) clearInterval(state.timerIntervalId);
    state.prevGameLog = state.gameLog.slice();
    state.gameLog = [{ type: 'start', ts: 0, numPlayers: state.numPlayers, startingLife: state.startingLife }];
    state.gameStartTime = Date.now();
    state.timerElapsedMs = null;
    state.timerStopped = false;
    state.timerIntervalId = setInterval(updateTimerDisplay, 1000);
    updateTimerDisplay();
  }

  function pauseTimer() {
    if (state.timerStopped) return;
    if (state.timerIntervalId) {
      clearInterval(state.timerIntervalId);
      state.timerIntervalId = null;
    }
    if (state.gameStartTime) {
      state.timerElapsedMs = Date.now() - state.gameStartTime;
      state.gameStartTime = null;
    }
  }

  function resumeTimer() {
    if (state.timerStopped || state.timerElapsedMs === null) return;
    if (state.timerIntervalId) return;
    state.gameStartTime = Date.now() - state.timerElapsedMs;
    state.timerElapsedMs = null;
    state.timerIntervalId = setInterval(updateTimerDisplay, 1000);
    updateTimerDisplay();
  }

  function stopTimer() {
    if (state.timerIntervalId) clearInterval(state.timerIntervalId);
    state.timerIntervalId = null;
    if (state.gameStartTime) {
      state.timerElapsedMs = Date.now() - state.gameStartTime;
      state.gameStartTime = null;
    }
    state.timerStopped = true;
    updateTimerDisplay();
  }

  function checkWinCondition() {
    if (state.timerStopped) return;
    if (!state.gameStartTime && state.timerElapsedMs === null) return;
    var alive = 0;
    var winnerIdx = null;
    for (var i = 0; i < state.numPlayers; i++) {
      if (!isPlayerDead(i)) { alive++; winnerIdx = i; }
    }
    if (alive <= 1) {
      addLogEntry({ type: 'end', winner: alive === 1 ? winnerIdx : null });
      stopTimer();
      scheduleSave();
    }
  }

  /* ================================================================
   *  GAME LOG
   * ================================================================ */
  function getElapsedMs() {
    if (state.gameStartTime) return Date.now() - state.gameStartTime;
    return state.timerElapsedMs || 0;
  }

  function addLogEntry(entry) {
    if (suppressLog) return;
    if (!state.gameStartTime && state.timerElapsedMs === null && !state.timerStopped) return;
    if (!('ts' in entry)) entry.ts = getElapsedMs();
    state.gameLog.push(entry);
    if (state.gameLog.length > LOG_MAX) state.gameLog.splice(0, state.gameLog.length - LOG_MAX);
  }

  function addLogEntryDebounced(key, entry) {
    if (suppressLog) return;
    if (!state.gameStartTime && state.timerElapsedMs === null && !state.timerStopped) return;
    var existing = pendingLogEntries[key];
    if (existing) {
      existing.entry.delta += entry.delta;
      if ('newLife' in entry) existing.entry.newLife = entry.newLife;
      if ('newDmg'  in entry) existing.entry.newDmg  = entry.newDmg;
      if ('newVal'  in entry) existing.entry.newVal  = entry.newVal;
      clearTimeout(existing.timer);
      existing.timer = setTimeout(function () {
        var e = pendingLogEntries[key];
        delete pendingLogEntries[key];
        if (e && e.entry.delta !== 0) addLogEntry(e.entry);
      }, DELTA_ANIM_MS);
    } else {
      entry.ts = getElapsedMs();
      var timer = setTimeout(function () {
        var e = pendingLogEntries[key];
        delete pendingLogEntries[key];
        if (e && e.entry.delta !== 0) addLogEntry(e.entry);
      }, DELTA_ANIM_MS);
      pendingLogEntries[key] = { entry: entry, timer: timer };
    }
  }

  function playerLabel(idx) {
    return 'P' + (idx + 1);
  }

  function formatLogEntry(entry) {
    var time = formatTimer(entry.ts || 0);
    var desc;
    switch (entry.type) {
      case 'start':
        desc = 'Inizio partita \u2014 ' + entry.numPlayers + ' giocatori, ' + entry.startingLife + ' vite';
        break;
      case 'life':
        desc = playerLabel(entry.player) + ': vita ' + (entry.delta > 0 ? '+' : '') + entry.delta + ' \u2192 ' + entry.newLife;
        break;
      case 'cmd':
        desc = playerLabel(entry.player) + ': cmd da ' + playerLabel(entry.from) + ' ' +
          (entry.delta > 0 ? '+' : '') + entry.delta +
          (entry.side === 'B' ? ' [B]' : '') + ' \u2192 ' + entry.newDmg;
        break;
      case 'counter':
        desc = playerLabel(entry.player) + ': ' + (COUNTER_LOG_LABELS[entry.key] || entry.key) +
          ' ' + (entry.delta > 0 ? '+' : '') + entry.delta + ' \u2192 ' + entry.newVal;
        break;
      case 'death':
        desc = playerLabel(entry.player) + ' eliminato (' + (DEATH_LOG_LABELS[entry.cause] || entry.cause) + ')';
        break;
      case 'revive':
        desc = playerLabel(entry.player) + ' torna in gioco';
        break;
      case 'dice':
        desc = 'Estrazione: ' + Object.keys(entry.results).map(function (k) {
          var val = entry.results[k];
          return playerLabel(parseInt(k, 10)) + ' ' + (val > 0 ? '+' : '') + val + (parseInt(k, 10) === entry.winner ? ' \ud83c\udfc6' : '');
        }).join(', ');
        break;
      case 'end':
        desc = entry.winner !== null && entry.winner !== undefined
          ? 'Fine partita \u2014 ' + playerLabel(entry.winner) + ' vince'
          : 'Fine partita';
        break;
      default:
        desc = entry.type;
    }
    return { time: time, desc: desc };
  }

  /* ================================================================
   *  PERSISTENCE (localStorage)
   * ================================================================ */
  function saveState() {
    try {
      var data = {
        numPlayers: state.numPlayers,
        startingLife: state.startingLife,
        layout3p: state.layout3p,
        layout3pPositions: state.layout3pPositions ? state.layout3pPositions.slice() : null,
        gameStartTime: state.gameStartTime,
        timerElapsedMs: state.timerElapsedMs,
        timerStopped: state.timerStopped,
        gameLog: state.gameLog,
        prevGameLog: state.prevGameLog,
        presetColors: state.presetColors.slice(),
        diceRollEnabled: state.diceRollEnabled,
        players: state.players.map(function (p) {
          return {
            life: p.life,
            color: p.color,
            commanderDamage: Object.assign({}, p.commanderDamage),
            commanderDamageB: Object.assign({}, p.commanderDamageB),
            linked: Object.assign({}, p.linked),
            partner: !!p.partner,
            counters: Object.assign({}, p.counters)
          };
        })
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (err) {}
  }

  var saveStateTimer = null;
  function scheduleSave() {
    if (saveStateTimer) clearTimeout(saveStateTimer);
    saveStateTimer = setTimeout(saveState, 250);
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || !data.players || !Array.isArray(data.players)) return null;
      if (data.numPlayers < 2 || data.numPlayers > 4) return null;
      if (data.players.length !== data.numPlayers) return null;
      return data;
    } catch (err) {
      return null;
    }
  }

  /* ================================================================
   *  INITIALIZATION
   * ================================================================ */
  function initPlayers() {
    var oldColors = state.players.map(function (p) { return p.color; });
    state.players = [];
    for (var i = 0; i < state.numPlayers; i++) {
      var cmdDmg = {};
      var linked = {};
      var cmdDmgB = {};
      for (var j = 0; j < state.numPlayers; j++) {
        if (j !== i) {
          cmdDmg[j] = 0;
          cmdDmgB[j] = 0;
          linked[j] = true;
        }
      }
      var oldPlayer = state.players[i];
      state.players.push({
        id: i,
        life: state.startingLife,
        color: oldColors[i] || DEFAULT_COLORS[i] || '#666666',
        commanderDamage: cmdDmg,
        commanderDamageB: {},  // partner commander damage (B)
        linked: linked,
        partner: oldPlayer ? !!oldPlayer.partner : false,
        counters: { infect: 0, energy: 0, experience: 0, cmdTax1: 0, cmdTax2: 0 }
      });
    }
  }

  function restartGame() {
    state.ui.keypadOpen = null;
    state.ui.commanderOpen = {};
    state.ui.colorPickerOpen = null;
    state.ui.countersOpen = null;
    for (var i = 0; i < state.players.length; i++) {
      var p = state.players[i];
      p.life = state.startingLife;
      for (var key in p.commanderDamage) {
        if (p.commanderDamage.hasOwnProperty(key)) {
          p.commanderDamage[key] = 0;
        }
      }
      for (var keyB in p.commanderDamageB) {
        if (p.commanderDamageB.hasOwnProperty(keyB)) {
          p.commanderDamageB[keyB] = 0;
        }
      }
      p.counters = { infect: 0, energy: 0, experience: 0, cmdTax1: 0, cmdTax2: 0 };
    }
    if (state.diceRollEnabled) {
      state.ui.diceActive = true;
      state.ui.diceResults = {};
      state.ui.diceAnimating = {};
      state.ui.diceWinner = null;
      state.ui.dicePregen = generateUniqueValues(state.numPlayers);
    } else {
      state.ui.diceActive = false;
    }
  }

  /* ================================================================
   *  RENDERING – BOARD & QUADRANTS
   * ================================================================ */
  function createBoard() {
    var board = document.getElementById('board');
    board.innerHTML = '';
    board.className = getBoardClass();

    var n = state.numPlayers;

    if (n === 2) {
      // 2 players: simple vertical stack
      state.players.forEach(function (_, idx) {
        var el = document.createElement('div');
        el.className = 'quadrant';
        el.dataset.player = idx;
        board.appendChild(el);
        attachQuadrantTouch(el, idx);
      });
    } else {
      // 3 or 4 players: 2x2 grid
      var posMap = getPlayerGridPositions();
      var gridSlots = [null, null, null, null];

      for (var i = 0; i < n; i++) {
        gridSlots[posMap[i]] = i;
      }

      for (var s = 0; s < 4; s++) {
        if (gridSlots[s] !== null) {
          var idx = gridSlots[s];
          var el = document.createElement('div');
          el.className = 'quadrant';
          el.dataset.player = idx;
          board.appendChild(el);
          attachQuadrantTouch(el, idx);
        } else {
          var empty = document.createElement('div');
          empty.className = 'quadrant empty-quadrant';
          empty.dataset.slot = String(s);
          if (n === 3) {
            var arrows = getEmptyQuadrantArrows(s);
            empty.innerHTML = '<div class="empty-arrows">' +
              '<button type="button" class="empty-arrow" data-layout="' + arrows[0].layout + '" aria-label="Move empty to ' + arrows[0].dir + '">' + arrows[0].symbol + '</button>' +
              '<button type="button" class="empty-arrow" data-layout="' + arrows[1].layout + '" aria-label="Move empty to ' + arrows[1].dir + '">' + arrows[1].symbol + '</button>' +
              '</div>';
            empty.querySelectorAll('.empty-arrow').forEach(function (btn) {
              btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var LAYOUT_TO_EMPTY = { TL: 1, TR: 0, BL: 2, BR: 3 };
                var oldEmpty = LAYOUT_TO_EMPTY[state.layout3p] ?? 1;
                var newLayout = btn.dataset.layout;
                var newEmpty = LAYOUT_TO_EMPTY[newLayout] ?? 1;
                var posMap = getPlayerGridPositions();
                var playerMoving = null;
                for (var i = 0; i < 3; i++) {
                  if (posMap[i] === newEmpty) {
                    playerMoving = i;
                    break;
                  }
                }
                var newPositions = [];
                for (var j = 0; j < 3; j++) {
                  newPositions[j] = (j === playerMoving) ? oldEmpty : posMap[j];
                }
                state.layout3pPositions = newPositions;
                state.layout3p = newLayout;
                scheduleSave();
                createBoard();
              });
            });
          }
          board.appendChild(empty);
        }
      }
    }

    renderAllQuadrants();
  }

  function renderAllQuadrants() {
    suppressLog = true;
    state.players.forEach(function (_, idx) {
      renderQuadrantContent(idx);
    });
    checkAllDeathOverlays();
    suppressLog = false;
  }

  function renderQuadrantContent(idx) {
    var el = document.querySelector('.quadrant[data-player="' + idx + '"]');
    if (!el) return;

    var player = state.players[idx];
    el.style.backgroundColor = player.color;
    el.style.color = contrastColor(player.color);

    var rotation = getRotation(idx);
    var rotClass = getRotationClass(rotation);
    var view = getCurrentView(idx);
    var content;

    switch (view) {
      case 'dice':
        content = buildDiceHTML(idx);
        break;
      case 'keypad':
        content = buildKeypadHTML(idx);
        break;
      case 'commander':
        content = buildCommanderHTML(idx);
        break;
      case 'counters':
        content = buildCountersHTML(idx);
        break;
      case 'colorpicker':
        content = buildColorPickerHTML(idx);
        break;
      default:
        content = buildNormalHTML(idx);
    }

    el.innerHTML = '<div class="quadrant-inner ' + rotClass + '">' + content + '</div>';

    var inner = el.querySelector('.quadrant-inner');
    switch (view) {
      case 'dice':
        attachDiceHandlers(inner, idx);
        break;
      case 'keypad':
        attachKeypadHandlers(inner, idx);
        break;
      case 'commander':
        attachCommanderHandlers(inner, idx);
        break;
      case 'counters':
        attachCountersHandlers(inner, idx);
        break;
      case 'colorpicker':
        attachColorPickerHandlers(inner, idx);
        break;
      default:
        attachNormalHandlers(inner, idx);
    }

    // Re-apply death overlay after re-render (innerHTML wipes it)
    checkDeathOverlay(idx);
  }

  /* ================================================================
   *  NORMAL VIEW
   * ================================================================ */
  function buildNormalHTML(idx) {
    var p = state.players[idx];
    return '<div class="life-area">' +
      '<div class="life-row">' +
      '<span class="life-hint">\u2212</span>' +
      '<span class="life-number">' + p.life + '</span>' +
      '<span class="life-hint">+</span>' +
      '</div>' +
      '<button class="keypad-btn" data-player="' + idx + '">\u2328</button>' +
      '</div>';
  }

  function attachNormalHandlers(el, idx) {
    var btn = el.querySelector('.keypad-btn');
    if (!btn) return;
    btn.addEventListener('touchstart', stopProp, { passive: true });
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      openKeypad(idx);
    });
  }

  /* ================================================================
   *  KEYPAD VIEW
   * ================================================================ */
  function buildKeypadHTML() {
    return '<div class="keypad-overlay">' +
      '<div class="keypad-display-row">' +
      '<div class="keypad-display">' + state.ui.keypadExpr + '</div>' +
      '<button type="button" class="keypad-close" aria-label="Chiudi calcolatrice">\u2715</button>' +
      '</div>' +
      '<div class="keypad-grid">' +
      k('7') + k('8') + k('9') + k('\u2190', 'backspace', 'key-fn') +
      k('4') + k('5') + k('6') + k('+', '+', 'key-op') +
      k('1') + k('2') + k('3') + k('\u2212', '-', 'key-op') +
      k('C', 'C', 'key-fn') + k('0') + kEq() +
      '</div></div>';
  }

  function k(label, dataKey, cls) {
    var d = dataKey || label;
    var c = cls ? 'key ' + cls : 'key';
    return '<button class="' + c + '" data-key="' + d + '">' + label + '</button>';
  }

  function kEq() {
    return '<button class="key key-eq" data-key="=">=</button>';
  }

  function closeKeypad(idx) {
    if (state.ui.keypadOpen !== idx) return;
    state.ui.keypadOpen = null;
    renderQuadrantContent(idx);
  }

  function attachKeypadHandlers(el, idx) {
    var overlay = el.querySelector('.keypad-overlay');
    if (overlay) {
      overlay.addEventListener('touchstart', stopProp, { passive: true });
      attachSwipeToClose(overlay, function () { closeKeypad(idx); });
    }
    var closeBtn = el.querySelector('.keypad-close');
    if (closeBtn) {
      closeBtn.addEventListener('touchstart', stopProp, { passive: true });
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeKeypad(idx);
      });
    }
    el.querySelectorAll('.key').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        handleKeypadKey(btn.dataset.key, idx);
      });
    });
  }

  function openKeypad(idx) {
    var prev = state.ui.keypadOpen;
    if (prev !== null && prev !== idx) {
      state.ui.keypadOpen = null;
      renderQuadrantContent(prev);
    }
    if (state.ui.colorPickerOpen === idx) state.ui.colorPickerOpen = null;
    if (state.ui.countersOpen === idx) state.ui.countersOpen = null;
    delete state.ui.commanderOpen[idx];

    state.ui.keypadOpen = idx;
    state.ui.keypadExpr = String(state.players[idx].life);
    state.ui.keypadOrigLife = state.players[idx].life;
    renderQuadrantContent(idx);
  }

  function handleKeypadKey(key, idx) {
    var expr = state.ui.keypadExpr;

    if (key === '=') {
      var result = evaluateExpression(expr);
      if (result !== null) {
        var oldLife = state.players[idx].life;
        var delta = result - oldLife;
        state.players[idx].life = result;
        state.ui.keypadExpr = String(result);
        state.ui.keypadOrigLife = result;
        updateKeypadDisplay();
        if (delta !== 0) {
          var qi = document.querySelector('.quadrant[data-player="' + idx + '"] .quadrant-inner');
          showDelta(qi, delta);
        }
        checkDeathOverlay(idx);
        scheduleSave();
      }
      return;
    }

    if (key === 'C') {
      state.ui.keypadExpr = String(state.ui.keypadOrigLife);
      updateKeypadDisplay();
      return;
    }

    if (key === 'backspace') {
      if (expr.length > 0) {
        state.ui.keypadExpr = expr.slice(0, -1);
      }
      updateKeypadDisplay();
      return;
    }

    var isOp = (key === '+' || key === '-');
    var isDigit = (key >= '0' && key <= '9');

    if (isDigit) {
      state.ui.keypadExpr += key;
    } else if (isOp) {
      if (expr.length === 0) {
        if (key === '-') state.ui.keypadExpr += key;
      } else {
        var last = expr[expr.length - 1];
        if (last >= '0' && last <= '9') {
          state.ui.keypadExpr += key;
        }
      }
    }

    updateKeypadDisplay();
  }

  function updateKeypadDisplay() {
    var display = document.querySelector('.keypad-display');
    if (display) display.textContent = state.ui.keypadExpr;
  }

  /* ================================================================
   *  COMMANDER DAMAGE VIEW
   * ================================================================ */

  /**
   * Remap sub-quadrant slots so they match the main board layout
   * after the parent's CSS rotation.
   */
  function remapSlotsForRotation(slots, rotation) {
    // Only remap the 4-slot (2×2) grids used by 3-4 players.
    // 2-player grids (2 slots) already produce the correct screen layout.
    if (rotation === 0 || slots.length !== 4) return slots;

    // Map: desired-screen-slot i → content-slot remap[i]
    // so that after the parent CSS rotation the visual positions match the main board.
    var remap;
    if (rotation === 90) {
      remap = [2, 0, 3, 1];
    } else if (rotation === -90) {
      remap = [1, 3, 0, 2];
    } else if (rotation === 180) {
      remap = [3, 2, 1, 0];
    } else {
      return slots;
    }

    var remapped = [null, null, null, null];
    for (var i = 0; i < 4; i++) {
      remapped[remap[i]] = slots[i];
    }
    return remapped;
  }

  function buildCommanderHTML(idx) {
    var n = state.numPlayers;
    var slots = getSubQuadrantMap(idx);
    var rotation = getRotation(idx);
    slots = remapSlotsForRotation(slots, rotation);
    var gridClass = n === 2 ? 'commander-grid cols-1' : 'commander-grid cols-2';
    var html = '<div class="' + gridClass + '">';

    for (var s = 0; s < slots.length; s++) {
      var slot = slots[s];
      if (!slot) {
        html += '<div class="sub-quadrant empty"></div>';
        continue;
      }

      var p = state.players[slot.playerId];
      var tc = contrastColor(p.color);

      if (slot.type === 'self') {
        html += '<div class="sub-quadrant self" data-type="self" ' +
          'style="background:' + p.color + ';color:' + tc + '">' +
          '<span class="sub-label">LIFE</span>' +
          '<div class="sub-row">' +
          '<span class="sub-hint">\u2212</span>' +
          '<span class="sub-life">' + p.life + '</span>' +
          '<span class="sub-hint">+</span>' +
          '</div>' +
          '</div>';
      } else {
        var enemyPlayer = state.players[slot.playerId];
        var isPartner = enemyPlayer && enemyPlayer.partner;
        var dmg = state.players[idx].commanderDamage[slot.playerId];
        var linked = state.players[idx].linked[slot.playerId];

        if (isPartner) {
          // Split sub-quadrant into A and B for partner commanders
          var dmgB = state.players[idx].commanderDamageB[slot.playerId] || 0;
          html += '<div class="sub-quadrant enemy partner-split" data-type="enemy" data-from="' + slot.playerId + '" ' +
            'style="background:' + p.color + ';color:' + tc + '">' +
            '<span class="sub-label">P' + (slot.playerId + 1) + '</span>' +
            '<div class="partner-halves">' +
            '<div class="partner-half partner-half-a" data-from="' + slot.playerId + '" data-cmd="A">' +
            '<span class="partner-cmd-label">A</span>' +
            '<div class="sub-row">' +
            '<span class="sub-hint">\u2212</span>' +
            '<span class="sub-dmg" data-from="' + slot.playerId + '" data-cmd="A">' + dmg + '</span>' +
            '<span class="sub-hint">+</span>' +
            '</div>' +
            '</div>' +
            '<div class="partner-half partner-half-b" data-from="' + slot.playerId + '" data-cmd="B">' +
            '<span class="partner-cmd-label">B</span>' +
            '<div class="sub-row">' +
            '<span class="sub-hint">\u2212</span>' +
            '<span class="sub-dmg" data-from="' + slot.playerId + '" data-cmd="B">' + dmgB + '</span>' +
            '<span class="sub-hint">+</span>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '<button class="link-toggle' + (linked ? ' linked' : '') + '" ' +
            'data-player="' + idx + '" data-from="' + slot.playerId + '">' +
            '\uD83D\uDD17</button>' +
            '</div>';
        } else {
          html += '<div class="sub-quadrant enemy" data-type="enemy" data-from="' + slot.playerId + '" ' +
            'style="background:' + p.color + ';color:' + tc + '">' +
            '<span class="sub-label">P' + (slot.playerId + 1) + '</span>' +
            '<div class="sub-row">' +
            '<span class="sub-hint">\u2212</span>' +
            '<span class="sub-dmg">' + dmg + '</span>' +
            '<span class="sub-hint">+</span>' +
            '</div>' +
            '<button class="link-toggle' + (linked ? ' linked' : '') + '" ' +
            'data-player="' + idx + '" data-from="' + slot.playerId + '">' +
            '\uD83D\uDD17</button>' +
            '</div>';
        }
      }
    }

    html += '</div>';
    html += '<button class="commander-close-btn" data-player="' + idx + '">\u2715</button>';
    return html;
  }

  function attachCommanderHandlers(el, idx) {
    el.querySelectorAll('.link-toggle').forEach(function (btn) {
      btn.addEventListener('touchstart', stopProp, { passive: true });
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var pIdx = parseInt(btn.dataset.player, 10);
        var fromIdx = parseInt(btn.dataset.from, 10);
        state.players[pIdx].linked[fromIdx] = !state.players[pIdx].linked[fromIdx];
        renderQuadrantContent(pIdx);
      });
    });

    var closeBtn = el.querySelector('.commander-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('touchstart', stopProp, { passive: true });
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeCommander(idx);
      });
    }
    attachSwipeToClose(el, function () { closeCommander(idx); });
  }

  function openCommander(idx) {
    if (state.ui.keypadOpen === idx) state.ui.keypadOpen = null;
    if (state.ui.colorPickerOpen === idx) state.ui.colorPickerOpen = null;
    if (state.ui.countersOpen === idx) state.ui.countersOpen = null;

    state.ui.commanderOpen[idx] = true;
    renderQuadrantContent(idx);
  }

  function closeCommander(idx) {
    delete state.ui.commanderOpen[idx];
    renderQuadrantContent(idx);
  }

  function modifyCommanderDamage(playerIdx, fromIdx, amount, cmdSide) {
    var p = state.players[playerIdx];
    var isB = cmdSide === 'B';
    var pool = isB ? p.commanderDamageB : p.commanderDamage;

    var oldDmg = pool[fromIdx] || 0;
    var newDmg = Math.max(0, oldDmg + amount);
    var actualChange = newDmg - oldDmg;
    pool[fromIdx] = newDmg;

    // Update the correct damage display element
    var selector;
    if (isB) {
      selector = '.quadrant[data-player="' + playerIdx + '"] .partner-half-b[data-from="' + fromIdx + '"] .sub-dmg';
    } else {
      // Check if this enemy is in partner mode
      var enemyPlayer = state.players[fromIdx];
      if (enemyPlayer && enemyPlayer.partner) {
        selector = '.quadrant[data-player="' + playerIdx + '"] .partner-half-a[data-from="' + fromIdx + '"] .sub-dmg';
      } else {
        selector = '.quadrant[data-player="' + playerIdx + '"] .sub-quadrant[data-from="' + fromIdx + '"] .sub-dmg';
      }
    }
    var dmgEl = document.querySelector(selector);
    if (dmgEl) dmgEl.textContent = newDmg;

    if (p.linked[fromIdx] && actualChange !== 0) {
      p.life -= actualChange;
      var lifeEl = document.querySelector(
        '.quadrant[data-player="' + playerIdx + '"] .sub-life'
      );
      if (lifeEl) lifeEl.textContent = p.life;
    }

    if (actualChange !== 0) {
      var deltaContainer;
      if (isB) {
        deltaContainer = document.querySelector(
          '.quadrant[data-player="' + playerIdx + '"] .partner-half-b[data-from="' + fromIdx + '"]'
        );
      } else if (state.players[fromIdx] && state.players[fromIdx].partner) {
        deltaContainer = document.querySelector(
          '.quadrant[data-player="' + playerIdx + '"] .partner-half-a[data-from="' + fromIdx + '"]'
        );
      } else {
        deltaContainer = document.querySelector(
          '.quadrant[data-player="' + playerIdx + '"] .sub-quadrant[data-from="' + fromIdx + '"]'
        );
      }
      if (deltaContainer) showDelta(deltaContainer, actualChange);
      addLogEntryDebounced('cmd:' + playerIdx + ':' + fromIdx + ':' + (cmdSide || 'A'), { type: 'cmd', player: playerIdx, from: fromIdx, delta: actualChange, newDmg: newDmg, side: cmdSide || 'A' });
    }
    checkDeathOverlay(playerIdx);
    scheduleSave();
  }

  /* ================================================================
   *  COLOR PICKER VIEW
   * ================================================================ */
  function buildColorPickerHTML(idx) {
    var bg = state.players[idx] ? state.players[idx].color : '#333';
    var html = '<div class="color-picker-overlay" style="background:' + bg + '">';
    html += '<div class="color-grid">';

    for (var i = 0; i < state.presetColors.length; i++) {
      var c = state.presetColors[i];
      html += '<div class="color-swatch" data-color="' + c + '" data-cidx="' + i + '" ' +
        'style="background:' + c + '"></div>';
    }

    html += '</div>';
    html += '<div class="color-editor hidden" id="color-editor">';
    html += '<input type="color" class="color-native-picker" value="#FFFFFF">';
    html += '<input type="text" class="color-hex-input" placeholder="#RRGGBB" maxlength="7">';
    html += '<button class="color-apply-btn">OK</button>';
    html += '</div>';
    html += '<button class="color-close-btn">\u2715</button>';
    html += '</div>';
    return html;
  }

  function attachColorPickerHandlers(el, idx) {
    var overlay = el.querySelector('.color-picker-overlay');
    if (overlay) {
      overlay.addEventListener('touchstart', stopProp, { passive: true });
      attachSwipeToClose(overlay, function () { closeColorPicker(idx); });
    }

    el.querySelectorAll('.color-swatch').forEach(function (swatch) {
      var lpTimer = null;
      var lpFired = false;

      swatch.addEventListener('touchstart', function (e) {
        e.stopPropagation();
        lpFired = false;
        lpTimer = setTimeout(function () {
          lpFired = true;
          showColorEditor(parseInt(swatch.dataset.cidx, 10), swatch.dataset.color);
        }, LONG_PRESS_MS);
      }, { passive: true });

      swatch.addEventListener('touchmove', function () {
        clearTimeout(lpTimer);
      }, { passive: true });

      swatch.addEventListener('touchend', function () {
        clearTimeout(lpTimer);
        if (!lpFired) {
          applyColor(idx, swatch.dataset.color);
        }
      }, { passive: true });

      swatch.addEventListener('click', function (e) {
        e.stopPropagation();
        if (!lpFired) applyColor(idx, swatch.dataset.color);
      });
    });

    var closeBtn = el.querySelector('.color-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeColorPicker(idx);
      });
    }

    // Native color picker ↔ hex input sync
    var nativePicker = el.querySelector('.color-native-picker');
    var hexInput = el.querySelector('.color-hex-input');

    if (nativePicker && hexInput) {
      nativePicker.addEventListener('input', function () {
        hexInput.value = nativePicker.value.toUpperCase();
      });

      hexInput.addEventListener('input', function () {
        var val = hexInput.value.trim();
        if (/^#[0-9A-Fa-f]{6}$/.test(val)) {
          nativePicker.value = val;
        }
      });
    }

    var applyBtn = el.querySelector('.color-apply-btn');
    if (applyBtn) {
      applyBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var hex = hexInput ? hexInput.value.trim() : '';
        if (/^#[0-9A-Fa-f]{6}$/.test(hex)) {
          if (state.ui.colorEditorIdx !== null) {
            state.presetColors[state.ui.colorEditorIdx] = hex;
          }
          applyColor(idx, hex);
        }
      });
    }
  }

  function showColorEditor(cidx, currentColor) {
    state.ui.colorEditorIdx = cidx;
    var editor = document.getElementById('color-editor');
    if (editor) {
      editor.classList.remove('hidden');
      var hexInput = editor.querySelector('.color-hex-input');
      var nativePicker = editor.querySelector('.color-native-picker');
      if (hexInput) hexInput.value = currentColor;
      if (nativePicker) nativePicker.value = currentColor;
    }
  }

  function applyColor(idx, color) {
    state.players[idx].color = color;
    state.ui.colorEditorIdx = null;
    renderQuadrantContent(idx);
    scheduleSave();
  }

  function openColorPicker(idx) {
    if (state.ui.keypadOpen === idx) state.ui.keypadOpen = null;
    delete state.ui.commanderOpen[idx];
    if (state.ui.countersOpen === idx) state.ui.countersOpen = null;

    state.ui.colorPickerOpen = idx;
    renderQuadrantContent(idx);
  }

  function closeColorPicker(idx) {
    state.ui.colorPickerOpen = null;
    state.ui.colorEditorIdx = null;
    renderQuadrantContent(idx);
  }

  /* ================================================================
   *  COUNTERS VIEW (inside quadrant)
   * ================================================================ */

  var COUNTER_COL_LEFT = [
    { key: 'infect',     label: 'Poison',  icon: '\u2620' },   // ☠
    { key: 'energy',     label: 'Energy',  icon: '\u26A1' },   // ⚡
    { key: 'experience', label: 'Exp',     icon: '\u2B50' }    // ⭐
  ];
  var COUNTER_COL_RIGHT = [
    { key: 'cmdTax1',    label: 'Cmd Tax 1', icon: '\uD83D\uDC51' }, // 👑
    { key: 'cmdTax2',    label: 'Cmd Tax 2', icon: '\uD83D\uDC51' }  // 👑
  ];

  function buildCounterCellHTML(def, val) {
    var html = '<div class="counter-cell">';
    html += '<span class="counter-label">' + def.icon + ' ' + def.label + '</span>';
    html += '<div class="counter-controls">';
    html += '<button class="counter-btn" data-key="' + def.key + '" data-delta="-1">\u2212</button>';
    html += '<span class="counter-value" data-key="' + def.key + '">' + val + '</span>';
    html += '<button class="counter-btn" data-key="' + def.key + '" data-delta="1">+</button>';
    html += '</div>';
    html += '</div>';
    return html;
  }

  function buildCountersHTML(idx) {
    var p = state.players[idx];
    var html = '<div class="counters-panel">';
    html += '<button class="counters-close-btn">\u2715</button>';
    html += '<div class="counters-grid-rows">';

    // Row 1: Poison | Cmd Tax 1
    html += '<div class="counters-row">';
    html += buildCounterCellHTML(COUNTER_COL_LEFT[0], p.counters[COUNTER_COL_LEFT[0].key]);
    html += '<div class="counters-divider"></div>';
    html += buildCounterCellHTML(COUNTER_COL_RIGHT[0], p.counters[COUNTER_COL_RIGHT[0].key]);
    html += '</div>';

    // Row 2: Energy | Cmd Tax 2
    html += '<div class="counters-row">';
    html += buildCounterCellHTML(COUNTER_COL_LEFT[1], p.counters[COUNTER_COL_LEFT[1].key]);
    html += '<div class="counters-divider"></div>';
    html += buildCounterCellHTML(COUNTER_COL_RIGHT[1], p.counters[COUNTER_COL_RIGHT[1].key]);
    html += '</div>';

    // Row 3: Experience | Partner toggle (same structure: label-spacer + controls)
    html += '<div class="counters-row">';
    html += buildCounterCellHTML(COUNTER_COL_LEFT[2], p.counters[COUNTER_COL_LEFT[2].key]);
    html += '<div class="counters-divider"></div>';
    html += '<div class="counter-cell partner-toggle-cell">';
    html += '<span class="partner-toggle-spacer">\u2007</span>';
    html += '<button class="partner-toggle-btn' + (p.partner ? ' active' : '') + '" data-player="' + idx + '">';
    html += '<span class="partner-toggle-icon">' + (p.partner ? '\uD83D\uDC65' : '\uD83D\uDC64') + '</span>';
    html += '<span class="partner-toggle-label">' + (p.partner ? 'Partners' : 'Single') + '</span>';
    html += '</button>';
    html += '</div>';
    html += '</div>';

    html += '</div>'; // counters-grid-rows
    html += '</div>'; // counters-panel
    return html;
  }

  function attachCountersHandlers(container, idx) {
    var panel = container.querySelector('.counters-panel');
    if (panel) {
      panel.addEventListener('touchstart', stopProp, { passive: true });
      attachSwipeToClose(panel, function () { closeCounters(idx); });
    }

    container.querySelectorAll('.counter-btn').forEach(function (btn) {
      var lpTimer = null;
      var lpInterval = null;

      function doModify() {
        var key = btn.dataset.key;
        var delta = parseInt(btn.dataset.delta, 10);
        var oldVal = state.players[idx].counters[key];
        state.players[idx].counters[key] += delta;
        if (state.players[idx].counters[key] < 0) state.players[idx].counters[key] = 0;
        var newVal = state.players[idx].counters[key];
        var actualDelta = newVal - oldVal;
        var valEl = container.querySelector('.counter-value[data-key="' + key + '"]');
        if (valEl) valEl.textContent = newVal;
        if (actualDelta !== 0) addLogEntryDebounced('counter:' + idx + ':' + key, { type: 'counter', player: idx, key: key, delta: actualDelta, newVal: newVal });
        checkDeathOverlay(idx);
        scheduleSave();
      }

      btn.addEventListener('touchstart', function (e) {
        e.stopPropagation();
        doModify();
        lpTimer = setTimeout(function () {
          lpInterval = setInterval(doModify, 120);
        }, LONG_PRESS_MS);
      }, { passive: true });

      btn.addEventListener('touchend', function () {
        clearTimeout(lpTimer);
        clearInterval(lpInterval);
      }, { passive: true });

      btn.addEventListener('touchmove', function () {
        clearTimeout(lpTimer);
        clearInterval(lpInterval);
      }, { passive: true });

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        doModify();
      });
    });

    var closeBtn = container.querySelector('.counters-close-btn');
    if (closeBtn) {
      closeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        closeCounters(idx);
      });
      closeBtn.addEventListener('touchstart', function (e) {
        e.stopPropagation();
      }, { passive: true });
    }

    // Partner toggle
    var partnerBtn = container.querySelector('.partner-toggle-btn');
    if (partnerBtn) {
      partnerBtn.addEventListener('touchstart', stopProp, { passive: true });
      partnerBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        var pIdx = parseInt(partnerBtn.dataset.player, 10);
        state.players[pIdx].partner = !state.players[pIdx].partner;
        // Re-initialize commanderDamageB to 0 for all enemies
        var dmgB = {};
        for (var j = 0; j < state.numPlayers; j++) {
          if (j !== pIdx) dmgB[j] = 0;
        }
        state.players[pIdx].commanderDamageB = dmgB;
        // Re-render counters panel to update toggle state
        renderQuadrantContent(pIdx);
        scheduleSave();
      });
    }
  }

  function openCounters(idx) {
    if (state.ui.colorPickerOpen === idx) state.ui.colorPickerOpen = null;
    if (state.ui.keypadOpen === idx) state.ui.keypadOpen = null;
    delete state.ui.commanderOpen[idx];

    state.ui.countersOpen = idx;
    renderQuadrantContent(idx);
  }

  function closeCounters(idx) {
    state.ui.countersOpen = null;
    renderQuadrantContent(idx);
  }

  /* ================================================================
   *  DICE ROLL VIEW
   * ================================================================ */
  function generateUniqueValues(n) {
    var values = [];
    var used = {};
    while (values.length < n) {
      var v = Math.floor(Math.random() * 2001) - 1000;
      if (!used[v]) {
        used[v] = true;
        values.push(v);
      }
    }
    return values;
  }

  function buildDiceHTML(idx) {
    var rolled = state.ui.diceResults.hasOwnProperty(idx);
    var animating = !!state.ui.diceAnimating[idx];
    var allDone = Object.keys(state.ui.diceResults).length === state.numPlayers &&
                  Object.keys(state.ui.diceAnimating).length === 0;

    if (animating) {
      return '<div class="dice-overlay">' +
        '<div class="dice-anim-value" id="dice-display-' + idx + '">?</div>' +
        '</div>';
    }

    if (!rolled) {
      return '<div class="dice-overlay dice-overlay-ready">' +
        '<div class="dice-icon-btn" data-player="' + idx + '">' + dieImg() + '</div>' +
        '<div class="dice-tap-hint">Tocca per tirare</div>' +
        '</div>';
    }

    var val = state.ui.diceResults[idx];
    var valStr = (val > 0 ? '+' : '') + val;
    var isWinner = allDone && state.ui.diceWinner === idx;
    var isLoser  = allDone && state.ui.diceWinner !== null && state.ui.diceWinner !== idx;
    var overlayClass = 'dice-overlay' + (isWinner ? ' dice-overlay-winner' : isLoser ? ' dice-overlay-loser' : '');

    return '<div class="' + overlayClass + '">' +
      (isWinner ? '<div class="dice-crown">&#127942;</div>' : '') +
      '<div class="dice-result-value">' + valStr + '</div>' +
      (isWinner ? '<div class="dice-winner-label">Primo!</div>' : '') +
      '</div>';
  }

  /* Dado 3D renderizzato (strumenti/dado-render.py): PNG a 512 px, nitido anche grande */
  function dieImg() {
    return '<img class="die-img" src="lifetank-dado.png" alt="" draggable="false">';
  }

  /* L'estrazione parte appena il dito tocca un punto qualunque della metà del giocatore:
     niente click (salta se il dito si muove o resta giù), niente bersaglio piccolo. */
  function attachDiceHandlers(el, idx) {
    if (!el.querySelector('.dice-icon-btn')) return;
    var fired = false;
    function roll(e) {
      e.stopPropagation();
      if (fired) return;
      fired = true;
      startDiceAnimation(idx);
    }
    if (window.PointerEvent) {
      el.addEventListener('pointerdown', roll);
    } else {
      el.addEventListener('mousedown', roll);
    }
    el.addEventListener('touchstart', function (e) {
      e.stopPropagation();
      roll(e);
    }, { passive: true });
  }

  function startDiceAnimation(idx) {
    if (state.ui.diceAnimating[idx] || state.ui.diceResults.hasOwnProperty(idx)) return;
    state.ui.diceAnimating[idx] = true;
    renderQuadrantContent(idx);

    var finalValue = state.ui.dicePregen[idx];
    var duration = 1500;
    var step = 80;
    var elapsed = 0;

    var timer = setInterval(function () {
      elapsed += step;
      var display = document.getElementById('dice-display-' + idx);
      if (display) {
        var rnd = Math.floor(Math.random() * 2001) - 1000;
        display.textContent = (rnd > 0 ? '+' : '') + rnd;
      }
      if (elapsed >= duration) {
        clearInterval(timer);
        delete state.ui.diceAnimating[idx];
        state.ui.diceResults[idx] = finalValue;
        renderQuadrantContent(idx);
        checkDiceComplete();
      }
    }, step);
  }

  function checkDiceComplete() {
    var results = state.ui.diceResults;
    var n = state.numPlayers;
    if (Object.keys(results).length < n) return;
    if (Object.keys(state.ui.diceAnimating).length > 0) return;

    var winnerIdx = 0;
    var winnerVal = results[0];
    for (var i = 1; i < n; i++) {
      if (results[i] > winnerVal) {
        winnerVal = results[i];
        winnerIdx = i;
      }
    }
    state.ui.diceWinner = winnerIdx;
    renderAllQuadrants();

    addLogEntry({ type: 'dice', results: Object.assign({}, results), winner: winnerIdx });

    var board = document.getElementById('board');
    function dismissDice() {
      board.removeEventListener('click', dismissDice);
      board.removeEventListener('touchend', dismissDice);
      state.ui.diceActive = false;
      state.ui.diceResults = {};
      state.ui.dicePregen = [];
      state.ui.diceAnimating = {};
      state.ui.diceWinner = null;
      renderAllQuadrants();
    }
    setTimeout(function () {
      board.addEventListener('click', dismissDice);
      board.addEventListener('touchend', dismissDice, { passive: true });
    }, 100);
  }

  /* ================================================================
   *  DEATH CHECK (overlay per causa: normale, poison, commander)
   * ================================================================ */
  function isPlayerDead(idx) {
    return getDeathCause(idx) !== null;
  }

  /** Ritorna 'commander' | 'poison' | 'normal' | null */
  function getDeathCause(idx) {
    var p = state.players[idx];
    // 1) Commander damage >= 21 (priorità massima)
    for (var key in p.commanderDamage) {
      if (p.commanderDamage.hasOwnProperty(key) && p.commanderDamage[key] >= 21) return 'commander';
    }
    for (var keyB in p.commanderDamageB) {
      if (p.commanderDamageB.hasOwnProperty(keyB) && p.commanderDamageB[keyB] >= 21) return 'commander';
    }
    // 2) Poison >= 10
    if (p.counters && p.counters.infect >= 10) return 'poison';
    // 3) Life <= 0
    if (p.life <= 0) return 'normal';
    return null;
  }

  function checkDeathOverlay(idx) {
    var quadrant = document.querySelector('.quadrant[data-player="' + idx + '"]');
    if (!quadrant) return;
    var existing = quadrant.querySelector('.death-overlay');
    var cause = getDeathCause(idx);
    if (cause && !existing) {
      var rotation = getRotation(idx);
      var overlay = document.createElement('div');
      overlay.className = 'death-overlay death-overlay-' + cause;
      overlay.style.transform = 'rotate(' + rotation + 'deg)';
      overlay.innerHTML = cause === 'poison' ? '\u2620\uFE0F' : cause === 'commander' ? '\uD83D\uDDE1\uFE0F' : '\uD83D\uDC80'; // ☠️ poison | 🗡️ commander | 💀 normal
      quadrant.appendChild(overlay);
      addLogEntry({ type: 'death', player: idx, cause: cause });
    } else if (!cause && existing) {
      existing.parentNode.removeChild(existing);
      addLogEntry({ type: 'revive', player: idx });
    } else if (cause && existing) {
      // Aggiorna tipo se causa cambiata (es. undo)
      existing.className = 'death-overlay death-overlay-' + cause;
      existing.innerHTML = cause === 'poison' ? '\u2620\uFE0F' : cause === 'commander' ? '\uD83D\uDDE1\uFE0F' : '\uD83D\uDC80';
    }
    checkWinCondition();
  }

  function checkAllDeathOverlays() {
    for (var i = 0; i < state.numPlayers; i++) {
      checkDeathOverlay(i);
    }
  }

  /* ================================================================
   *  LIFE MODIFICATION
   * ================================================================ */
  function modifyLife(idx, amount) {
    state.players[idx].life += amount;
    addLogEntryDebounced('life:' + idx, { type: 'life', player: idx, delta: amount, newLife: state.players[idx].life });

    var view = getCurrentView(idx);
    var quadrant = document.querySelector('.quadrant[data-player="' + idx + '"]');

    if (view === 'commander') {
      var lifeEl = quadrant ? quadrant.querySelector('.sub-life') : null;
      if (lifeEl) lifeEl.textContent = state.players[idx].life;

      var selfQuad = quadrant ? quadrant.querySelector('.sub-quadrant.self') : null;
      if (selfQuad) showDelta(selfQuad, amount);
    } else {
      var numEl = quadrant ? quadrant.querySelector('.life-number') : null;
      if (numEl) numEl.textContent = state.players[idx].life;

      // Show delta inside .quadrant-inner so it inherits the rotation
      var inner = quadrant ? quadrant.querySelector('.quadrant-inner') : null;
      if (inner) showDelta(inner, amount);
    }
    checkDeathOverlay(idx);
    scheduleSave();
  }

  /* ================================================================
   *  DELTA ANIMATION (accumulating)
   * ================================================================ */

  /** Map from container element → { el, timer, total } */
  var activeDeltaMap = new WeakMap();

  function showDelta(container, amount) {
    if (!container || amount === 0) return;

    var data = activeDeltaMap.get(container);

    if (data) {
      // Accumulate on existing delta
      data.total += amount;
      data.el.textContent = data.total > 0 ? '+' + data.total : String(data.total);

      // Restart animation: remove and re-add the element to reset CSS animation
      data.el.style.animation = 'none';
      // Force reflow
      void data.el.offsetWidth;
      data.el.style.animation = '';

      // Reset removal timer
      clearTimeout(data.timer);
      data.timer = setTimeout(function () {
        if (data.el.parentNode) data.el.parentNode.removeChild(data.el);
        activeDeltaMap.delete(container);
      }, DELTA_ANIM_MS);
    } else {
      // Create new delta element
      var el = document.createElement('span');
      el.className = 'delta-float';
      el.textContent = amount > 0 ? '+' + amount : String(amount);
      container.appendChild(el);

      var timer = setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        activeDeltaMap.delete(container);
      }, DELTA_ANIM_MS);

      activeDeltaMap.set(container, { el: el, timer: timer, total: amount });
    }
  }

  /* ================================================================
   *  GESTURE HANDLER
   * ================================================================ */
  function stopProp(e) { e.stopPropagation(); }

  /** Attach swipe-in-any-direction to close a panel (uses capture to run before child handlers) */
  function attachSwipeToClose(container, onClose) {
    if (!container || !onClose) return;
    var startX = 0, startY = 0, moved = false;
    var opt = { passive: true, capture: true };
    container.addEventListener('touchstart', function (e) {
      if (e.touches.length) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        moved = false;
      }
    }, opt);
    container.addEventListener('touchmove', function (e) {
      if (e.touches.length) {
        var dx = Math.abs(e.touches[0].clientX - startX);
        var dy = Math.abs(e.touches[0].clientY - startY);
        if (dx > TAP_MOVE_LIMIT || dy > TAP_MOVE_LIMIT) moved = true;
      }
    }, opt);
    container.addEventListener('touchend', function (e) {
      if (!e.changedTouches.length || !moved) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      var adx = Math.abs(dx);
      var ady = Math.abs(dy);
      if (adx > SWIPE_THRESHOLD || ady > SWIPE_THRESHOLD) {
        e.stopPropagation();
        onClose();
      }
    }, { passive: true, capture: true });
  }

  function attachQuadrantTouch(el, idx) {
    var startX = 0, startY = 0, startTime = 0;
    var longTimer = null, longFired = false, moved = false;

    el.addEventListener('touchstart', function (e) {
      if (shouldSkipGesture(e)) return;

      var touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
      longFired = false;
      moved = false;

      longTimer = setTimeout(function () {
        if (!moved) {
          longFired = true;
          handleTapOrPress(idx, startX, startY, e.target, true, el);
        }
      }, LONG_PRESS_MS);
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (longFired) return;
      var touch = e.touches[0];
      var dx = Math.abs(touch.clientX - startX);
      var dy = Math.abs(touch.clientY - startY);
      if (dx > TAP_MOVE_LIMIT || dy > TAP_MOVE_LIMIT) {
        moved = true;
        clearTimeout(longTimer);
      }
    }, { passive: true });

    el.addEventListener('touchend', function (e) {
      clearTimeout(longTimer);
      if (longFired) return;
      if (shouldSkipGesture(e)) return;

      var touch = e.changedTouches[0];
      var dx = touch.clientX - startX;
      var dy = touch.clientY - startY;

      if (moved) {
        var rotation = getRotation(idx);
        var pd = transformDeltas(dx, dy, rotation);
        var apdx = Math.abs(pd.pdx);
        var apdy = Math.abs(pd.pdy);

        if (apdx > SWIPE_THRESHOLD && apdx > apdy * 1.2) {
          // Player-relative horizontal swipe → commander toggle
          handleSwipeHorizontal(idx);
        } else if (apdy > SWIPE_THRESHOLD && apdy > apdx * 1.2) {
          if (pd.pdy < 0) {
            // Player-relative upward swipe → color picker
            handleSwipeUp(idx);
          } else {
            // Player-relative downward swipe → counters
            handleSwipeDown(idx);
          }
        }
      } else {
        handleTapOrPress(idx, touch.clientX, touch.clientY, e.target, false, el);
      }
    }, { passive: true });
  }

  function shouldSkipGesture(e) {
    return e.target.closest('.keypad-overlay') ||
      e.target.closest('.keypad-btn') ||
      e.target.closest('.color-picker-overlay') ||
      e.target.closest('.counters-panel') ||
      e.target.closest('.link-toggle') ||
      e.target.closest('.commander-close-btn');
  }

  function handleTapOrPress(idx, touchX, touchY, target, isLongPress, quadrantEl) {
    var view = getCurrentView(idx);
    var amount = isLongPress ? 10 : 1;
    var rotation = getRotation(idx);

    if (view === 'normal') {
      var isLeft = getPlayerSide(touchX, touchY, quadrantEl, rotation);
      modifyLife(idx, isLeft ? -amount : amount);
    } else if (view === 'commander') {
      // Check if tap is on a partner half first
      var partnerHalf = target.closest('.partner-half');
      if (partnerHalf) {
        var subEl = partnerHalf.closest('.sub-quadrant');
        if (!subEl) return;
        var isLeftSub = getPlayerSide(touchX, touchY, partnerHalf, rotation);
        var delta = isLeftSub ? -amount : amount;
        var fromIdx = parseInt(partnerHalf.dataset.from, 10);
        var cmdSide = partnerHalf.dataset.cmd; // 'A' or 'B'
        modifyCommanderDamage(idx, fromIdx, delta, cmdSide);
        return;
      }

      var subEl = target.closest('.sub-quadrant');
      if (!subEl || subEl.classList.contains('empty')) return;

      var isLeftSub = getPlayerSide(touchX, touchY, subEl, rotation);
      var delta = isLeftSub ? -amount : amount;

      if (subEl.dataset.type === 'self') {
        modifyLife(idx, delta);
      } else if (subEl.dataset.type === 'enemy') {
        var fromIdx = parseInt(subEl.dataset.from, 10);
        modifyCommanderDamage(idx, fromIdx, delta);
      }
    }
  }

  function handleSwipeHorizontal(idx) {
    var view = getCurrentView(idx);
    if (view === 'normal') {
      openCommander(idx);
    } else if (view === 'commander') {
      closeCommander(idx);
    }
  }

  function handleSwipeUp(idx) {
    var view = getCurrentView(idx);
    if (view === 'normal') {
      openColorPicker(idx);
    }
  }

  function handleSwipeDown(idx) {
    var view = getCurrentView(idx);
    if (view === 'normal') {
      openCounters(idx);
    }
  }

  /* ================================================================
   *  MENU
   * ================================================================ */
  function setupMenu() {
    var menuBtn = document.getElementById('menu-btn');
    menuBtn.addEventListener('touchstart', stopProp, { passive: true });
    menuBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      state.ui.menuOpen = true;
      renderMenu();
    });

    document.getElementById('menu-close').addEventListener('click', function () {
      state.ui.menuOpen = false;
      renderMenu();
    });

    document.querySelectorAll('#menu-players button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var n = parseInt(btn.dataset.players, 10);
        if (n !== state.numPlayers) {
          state.numPlayers = n;
          if (n === 3) {
            state.layout3p = 'TL';
            state.layout3pPositions = null;
          } else {
            state.layout3pPositions = null;
          }
          state.ui.keypadOpen = null;
          state.ui.commanderOpen = {};
          state.ui.colorPickerOpen = null;
          state.ui.countersOpen = null;
          initPlayers();
          createBoard();
          renderMenu();
          scheduleSave();
        }
      });
    });

    document.querySelectorAll('#menu-life button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.startingLife = parseInt(btn.dataset.life, 10);
        renderMenu();
        scheduleSave();
      });
    });

    document.getElementById('custom-life-apply').addEventListener('click', function () {
      var input = document.getElementById('custom-life-input');
      var val = parseInt(input.value, 10);
      if (!isNaN(val) && val > 0 && val <= 999) {
        state.startingLife = val;
        input.value = '';
        renderMenu();
        scheduleSave();
      }
    });

    document.getElementById('dice-toggle').addEventListener('change', function () {
      state.diceRollEnabled = this.checked;
      scheduleSave();
    });

    document.getElementById('menu-restart').addEventListener('click', function () {
      restartGame();
      startTimer();
      state.ui.menuOpen = false;
      renderMenu();
      renderAllQuadrants();
      scheduleSave();
    });

    document.getElementById('menu-log-current').addEventListener('click', function () {
      state.ui.menuOpen = false;
      renderMenu();
      openLogPanel('current');
    });

    document.getElementById('menu-log-prev').addEventListener('click', function () {
      state.ui.menuOpen = false;
      renderMenu();
      openLogPanel('prev');
    });
  }

  /* ================================================================
   *  LOG PANEL
   * ================================================================ */
  var logPanelWhich = 'current';

  function openLogPanel(which) {
    logPanelWhich = which || 'current';
    renderLogPanel();
    document.getElementById('log-overlay').classList.remove('hidden');
  }

  function closeLogPanel() {
    document.getElementById('log-overlay').classList.add('hidden');
  }

  function renderLogPanel() {
    var isCurrent = logPanelWhich === 'current';
    var entries = isCurrent ? state.gameLog : state.prevGameLog;

    document.getElementById('log-tab-current').classList.toggle('active', isCurrent);
    document.getElementById('log-tab-prev').classList.toggle('active', !isCurrent);
    document.getElementById('log-tab-prev').disabled = state.prevGameLog.length === 0;

    var list = document.getElementById('log-list');
    if (!entries || entries.length === 0) {
      list.innerHTML = '<div class="log-empty">Nessun evento registrato.</div>';
      return;
    }

    var html = '';
    for (var i = entries.length - 1; i >= 0; i--) {
      var fmt = formatLogEntry(entries[i]);
      var typeClass = 'log-type-' + (entries[i].type || 'generic');
      html += '<div class="log-entry ' + typeClass + '">' +
        '<span class="log-entry-time">' + fmt.time + '</span>' +
        '<span class="log-entry-desc">' + fmt.desc + '</span>' +
        '</div>';
    }
    list.innerHTML = html;
  }

  function setupLogPanel() {
    document.getElementById('log-close').addEventListener('click', closeLogPanel);
    document.getElementById('log-tab-current').addEventListener('click', function () {
      logPanelWhich = 'current';
      renderLogPanel();
    });
    document.getElementById('log-tab-prev').addEventListener('click', function () {
      if (state.prevGameLog.length > 0) {
        logPanelWhich = 'prev';
        renderLogPanel();
      }
    });
  }

  function renderMenu() {
    var overlay = document.getElementById('menu-overlay');
    overlay.classList.toggle('hidden', !state.ui.menuOpen);

    document.querySelectorAll('#menu-players button').forEach(function (btn) {
      btn.classList.toggle('active', parseInt(btn.dataset.players, 10) === state.numPlayers);
    });

    document.querySelectorAll('#menu-life button').forEach(function (btn) {
      btn.classList.toggle('active', parseInt(btn.dataset.life, 10) === state.startingLife);
    });

    var diceToggle = document.getElementById('dice-toggle');
    if (diceToggle) diceToggle.checked = !!state.diceRollEnabled;
  }

  /* ================================================================
   *  INIT
   * ================================================================ */
  function init() {
    if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
      document.body.classList.add('capacitor');
    }
    var toggleIcon = document.querySelector('.dice-toggle-icon');
    if (toggleIcon) toggleIcon.innerHTML = dieImg();
    var saved = loadState();
    if (saved) {
      state.numPlayers = saved.numPlayers;
      state.startingLife = saved.startingLife;
      state.layout3p = saved.layout3p;
      state.layout3pPositions = (saved.layout3pPositions && Array.isArray(saved.layout3pPositions) && saved.layout3pPositions.length === 3) ? saved.layout3pPositions : null;
      state.gameStartTime = (typeof saved.gameStartTime === 'number' && saved.gameStartTime > 0) ? saved.gameStartTime : null;
      state.timerElapsedMs = (typeof saved.timerElapsedMs === 'number' && saved.timerElapsedMs >= 0) ? saved.timerElapsedMs : null;
      state.timerStopped = !!saved.timerStopped;
      state.gameLog = Array.isArray(saved.gameLog) ? saved.gameLog : [];
      state.prevGameLog = Array.isArray(saved.prevGameLog) ? saved.prevGameLog : [];
      if (saved.presetColors && saved.presetColors.length) {
        state.presetColors = saved.presetColors;
      }
      if (typeof saved.diceRollEnabled === 'boolean') {
        state.diceRollEnabled = saved.diceRollEnabled;
      }
      state.players = saved.players.map(function (p, i) {
        return {
          id: i,
          life: p.life,
          color: p.color || DEFAULT_COLORS[i] || '#666666',
          commanderDamage: p.commanderDamage || {},
          commanderDamageB: p.commanderDamageB || {},
          linked: p.linked || {},
          partner: !!p.partner,
          counters: p.counters || { infect: 0, energy: 0, experience: 0, cmdTax1: 0, cmdTax2: 0 }
        };
      });
    } else {
      initPlayers();
    }
    createBoard();
    setupMenu();
    setupLogPanel();
    if (state.timerStopped) {
      updateTimerDisplay();
    } else if (state.timerElapsedMs !== null) {
      resumeTimer();
    } else if (state.gameStartTime) {
      // compatibilità con salvataggi vecchi
      state.timerIntervalId = setInterval(updateTimerDisplay, 1000);
      updateTimerDisplay();
    }
    state.ui.menuOpen = true;
    renderMenu();
  }

  document.addEventListener('DOMContentLoaded', init);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      pauseTimer();
      if (saveStateTimer) clearTimeout(saveStateTimer);
      saveState();
    } else {
      resumeTimer();
    }
  });

  window.addEventListener('beforeunload', function () {
    if (saveStateTimer) clearTimeout(saveStateTimer);
    pauseTimer();
    saveState();
  });
  window.addEventListener('pagehide', function () {
    if (saveStateTimer) clearTimeout(saveStateTimer);
    pauseTimer();
    saveState();
  });
})();
