(function () {
  'use strict';

  const HIDDEN_CLASS = 'lb-bid-hidden';
  const ROW_HIDDEN_CLASS = 'lb-row-hidden';

  // ── State ────────────────────────────────────────────────────

  let bids = [];          // [{ element, row }]
  let rowEls = [];        // unique <tr> elements
  let revealed = 0;
  let kibitzingOn = false;
  let captured = false;   // current auction captured & hidden
  let stepperEl = null;   // our inline stepper container inside the history controller
  let injectedInto = null;
  let lastRenderKey = '';
  let lastUrl = location.href;
  let playerWindowMissingTicks = 0;

  // ── DOM helpers ──────────────────────────────────────────────

  function getFilledBidCells() {
    const body = document.querySelector('.bidding-history--body-container');
    if (!body) return [];
    return Array.from(body.querySelectorAll('.bidding-history--bid'))
      .filter(el => el.children.length > 0 || el.textContent.trim().length > 0);
  }

  // ── Capture / restore the current auction ────────────────────

  function captureAndHide() {
    const cells = getFilledBidCells();
    if (!cells.length) return false;
    bids = cells.map(el => ({ element: el, row: el.closest('tr') }));
    rowEls = [...new Set(bids.map(b => b.row).filter(Boolean))];
    revealed = 0;
    bids.forEach(b => b.element.classList.add(HIDDEN_CLASS));
    rowEls.forEach(r => r.classList.add(ROW_HIDDEN_CLASS));
    captured = true;
    return true;
  }

  function restoreAuction() {
    bids.forEach(b => {
      if (b.element.isConnected) b.element.classList.remove(HIDDEN_CLASS);
    });
    rowEls.forEach(r => {
      if (r.isConnected) r.classList.remove(ROW_HIDDEN_CLASS);
    });
    bids = [];
    rowEls = [];
    revealed = 0;
    captured = false;
  }

  function discardCapture() {
    // Auction DOM is being replaced; just drop our refs without restoring.
    bids = [];
    rowEls = [];
    revealed = 0;
    captured = false;
  }

  // ── Stepping ─────────────────────────────────────────────────

  function stepNext() {
    if (!captured || revealed >= bids.length) return;
    const bid = bids[revealed];
    bid.element.classList.remove(HIDDEN_CLASS);
    if (bid.row) bid.row.classList.remove(ROW_HIDDEN_CLASS);
    revealed++;
    renderStepper();
  }

  function stepPrev() {
    if (!captured || revealed === 0) return;
    revealed--;
    const bid = bids[revealed];
    bid.element.classList.add(HIDDEN_CLASS);
    if (bid.row) {
      const stillNeeded = bids.slice(0, revealed).some(b => b.row === bid.row);
      if (!stillNeeded) bid.row.classList.add(ROW_HIDDEN_CLASS);
    }
    renderStepper();
  }

  // ── Kibitzing on/off ─────────────────────────────────────────

  function activateKibitzing() {
    kibitzingOn = true;
    playerWindowMissingTicks = 0;
    document.body.classList.add('lb-kibitzing-on');
    // Try to capture; the poll will retry if the auction isn't rendered yet.
    if (!captured) captureAndHide();
    renderStepper();
  }

  function deactivateKibitzing() {
    if (!kibitzingOn) return;
    kibitzingOn = false;
    document.body.classList.remove('lb-kibitzing-on');
    if (captured) restoreAuction();
    renderStepper();
  }

  // ── Inline stepper UI ────────────────────────────────────────

  function ensureStepperInjected() {
    if (!stepperEl || !stepperEl.isConnected) {
      if (stepperEl && stepperEl.parentNode) stepperEl.parentNode.removeChild(stepperEl);
      stepperEl = document.createElement('div');
      stepperEl.className = 'lb-stepper-inline';
      document.documentElement.appendChild(stepperEl);
      lastRenderKey = '';
    }
    positionStepper();
    return stepperEl;
  }

  function positionStepper() {
    if (!stepperEl) return;
    // Anchor to the central Play button so the stepper sits underneath it.
    const anchor =
      document.querySelector('.history-controller-container--left .history-button-container.play-on, .history-controller-container--left .history-button-container.play-off, .history-controller-container--left [title="Play"], .history-controller-container--left [title="Pause"]') ||
      document.querySelector('.history-controller-container--left');
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    if (!rect.width) return;

    const W = window.innerWidth;
    const H = window.innerHeight;
    const sw = stepperEl.offsetWidth || 80;
    const sh = stepperEl.offsetHeight || 26;
    const gap = 6;

    // Centered horizontally on the anchor, just below it
    let left = rect.left + (rect.width - sw) / 2;
    let top = rect.bottom + gap;

    // If no room below, place above instead
    if (top + sh > H - 4) {
      top = rect.top - gap - sh;
    }
    // Clamp to viewport
    left = Math.max(4, Math.min(W - sw - 4, left));
    top = Math.max(4, Math.min(H - sh - 4, top));

    Object.assign(stepperEl.style, {
      position: 'fixed',
      left: left + 'px',
      top: top + 'px',
      zIndex: '2147483647'
    });
  }

  function renderStepper() {
    const el = ensureStepperInjected();
    if (!el) return;

    const visible = kibitzingOn && captured;
    const key = `${visible}|${revealed}|${bids.length}`;
    if (key === lastRenderKey) return;
    lastRenderKey = key;

    if (!visible) {
      el.innerHTML = '';
      el.style.setProperty('display', 'none', 'important');
      return;
    }
    el.style.setProperty('display', 'inline-flex', 'important');
    el.innerHTML = `
      <button class="lb-step-btn lb-step-prev" title="Previous bid"${revealed === 0 ? ' disabled' : ''}>&#9664;</button>
      <button class="lb-step-btn lb-step-next" title="Next bid"${revealed >= bids.length ? ' disabled' : ''}>&#9654;</button>
    `;
    el.querySelector('.lb-step-prev').onclick = stepPrev;
    el.querySelector('.lb-step-next').onclick = stepNext;
  }

  // ── Click detection: Kibitzing / Personal score / × close ────

  document.addEventListener('click', e => {
    const target = e.target;
    if (!target) return;

    // Kibitzing or Personal score buttons (matched by text)
    const btn = target.closest && target.closest('button');
    if (btn) {
      const text = btn.textContent.trim();
      if (text === 'Kibitzing') {
        // Give the view a moment to switch into kibitzing mode
        setTimeout(activateKibitzing, 400);
        return;
      }
      if (text === 'Personal score' || text === 'End kibitzing') {
        deactivateKibitzing();
        return;
      }
    }

    // Close button on player window
    if (target.closest && target.closest('.player-close-button')) {
      deactivateKibitzing();
      return;
    }

    // Board navigation buttons end kibitzing on Lovebridge's side
    if (target.closest && target.closest('.history-button-container.previous, .history-button-container.next')) {
      deactivateKibitzing();
    }
  }, true);

  // ── Navigation hooks (board changes while kibitzing) ─────────

  function onNavigate() {
    discardCapture();
    // Poll will recapture once the new auction renders if kibitzingOn.
    lastRenderKey = '';
    renderStepper();
  }

  const origPush = history.pushState.bind(history);
  history.pushState = function (...a) { origPush(...a); onNavigate(); };
  const origReplace = history.replaceState.bind(history);
  history.replaceState = function (...a) { origReplace(...a); onNavigate(); };
  window.addEventListener('popstate', onNavigate);
  window.addEventListener('resize', () => positionStepper());

  // ── Main poll: capture new auctions, watch for window close ──

  setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      onNavigate();
    }

    if (kibitzingOn) {
      // Capture the auction whenever we don't have one yet (e.g., after nav)
      if (!captured) {
        if (captureAndHide()) renderStepper();
      }
    }

    ensureStepperInjected();
    renderStepper();
  }, 500);

  // ── Keyboard shortcuts (only while kibitzing) ────────────────

  document.addEventListener('keydown', e => {
    if (!kibitzingOn || !captured) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

    if (e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); stepNext(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepPrev(); }
  });

  // ── Styles ───────────────────────────────────────────────────

  const style = document.createElement('style');
  style.textContent = `
    .${HIDDEN_CLASS} { visibility: hidden !important; }
    .${ROW_HIDDEN_CLASS} { display: none !important; }

    /* While kibitzing/stepping is on, hide spoilers */
    body.lb-kibitzing-on .trick-counter--container .trick-counter--box:has(.trick-counter--contract),
    body.lb-kibitzing-on .other-room-info--container {
      visibility: hidden !important;
    }

    .lb-stepper-inline {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      background: #1e2a3a;
      border: 1px solid #5a7aaa;
      border-radius: 4px;
      padding: 3px 6px;
      box-shadow: 0 1px 4px rgba(0,0,0,.4);
    }
    .lb-stepper-inline .lb-step-btn {
      cursor: pointer;
      border: none;
      background: #3a6ea8;
      color: #fff;
      padding: 2px 7px;
      font-size: 12px;
      line-height: 1;
      border-radius: 3px;
    }
    .lb-stepper-inline .lb-step-btn:hover:not(:disabled) {
      background: #4a85c4;
    }
    .lb-stepper-inline .lb-step-btn:disabled {
      background: #2a3a4a;
      color: #667;
      cursor: default;
    }
    .lb-stepper-inline .lb-step-count {
      font-size: 11px;
      min-width: 14px;
      text-align: center;
      color: #cde;
      font-variant-numeric: tabular-nums;
      padding: 0 2px;
    }
  `;
  document.head.appendChild(style);
})();
