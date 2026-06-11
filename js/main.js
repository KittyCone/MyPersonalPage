/* AMY — chapter deck, continuous scroll-scrubbed.
   ------------------------------------------------------------------
   Model: one global, eased position `pos` in [0, N) (Lenis-style lerp
   toward `target`). Wheel/touch feed `target`; every frame `pos` glides
   toward it, so the deck flows continuously instead of stepping. Idle ⇒
   gentle snap to the nearest chapter so it never rests on a covered frame.

   Transition: the leftmost stroke (shared by every chapter) extends
   rightward, merging the separated strokes into one solid bar and
   swallowing the hero line; at full cover the chapters swap underneath;
   then it retracts left — the gaps re-open into the NEXT chapter's
   strokes and its hero is unveiled. The intro logotype and the loop
   seam use the exact same mechanism.

   Narrow/short viewports, no-JS and reduced-motion fall back to a plain
   scrolling document. */
(function () {
  'use strict';

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var docEl = document.documentElement;
  var sections = [].slice.call(document.querySelectorAll('.chapter'));
  var N = sections.length;
  var block = document.getElementById('fx-block');
  var mark = document.querySelector('.amy-mark');
  var live = document.getElementById('chapter-live');
  var hudIndex = document.getElementById('hud-index');
  var hudHint = document.getElementById('hud-hint');
  var dots = [].slice.call(document.querySelectorAll('.hud-dot'));
  var navitems = [].slice.call(document.querySelectorAll('.navitem'));
  var navPathEl = document.getElementById('navline-path');
  var root = document.documentElement;
  var cursorEl = document.getElementById('cursor');
  var finePointer = matchMedia('(pointer: fine)');
  if (!block || !mark || N < 2) return;

  var cursorOn = false;
  var ptr = { x: 0, y: 0, cx: 0, cy: 0 };

  var MASTER = 1000;        // timeline length (scrubbed units)
  var SCRUB_LEN = 1150;     // wheel px per chapter (larger = heavier)
  var TOUCH_FRAC = 0.9;     // viewport-height fraction per chapter (touch)
  var LERP = 0.085;         // pos -> target glide per frame
  var SNAP_IDLE = 480;      // ms idle before snapping to nearest chapter
  var LOOKAHEAD = 1.15;     // max chapters `target` may lead `pos` by (wheel)
  var FIRST_W = 50 / 320;   // first stroke width as fraction of mark width

  var pos = 0, target = 0;
  var enhanced = false, rafId = null, settled = false;
  var lastInput = 0, hudShown = -1, seg = null, lastCounted = -1;

  /* ---------- geometry ---------- */
  function rect(el) { return el.getBoundingClientRect(); }
  function mod(i) { return ((i % N) + N) % N; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function tallyBars(sec) {
    var t = sec.querySelector('.tally');
    if (!t) return null;
    var tr = rect(t);
    return [].slice.call(t.children).map(function (b) {
      return { left: tr.left + b.offsetLeft, w: b.offsetWidth };
    });
  }
  function groupSpan(sec) {
    if (sec === sections[0]) { var r = rect(mark); return { left: r.left, right: r.right, top: r.top, h: r.height }; }
    var bars = tallyBars(sec), f = bars[0], l = bars[bars.length - 1], t = rect(sec.querySelector('.tally'));
    return { left: f.left, right: l.left + l.w, top: t.top, h: t.height };
  }
  function firstStrokeRight(sec) {
    if (sec === sections[0]) { var r = rect(mark); return r.left + r.width * FIRST_W; }
    var bars = tallyBars(sec); return bars[0].left + bars[0].w;
  }
  function heroRight(sec) { var h = sec.querySelector('.hero-line'); return h ? rect(h).right : 0; }
  function panelsOf(sec) { return [].slice.call(sec.querySelectorAll('.metrics, .logo-meta-wrap, .logo-tagline')); }

  function syncHud(index) {
    if (index === hudShown) return;
    hudShown = index;
    dots.forEach(function (d, i) { d.classList.toggle('is-on', i === index); });
    navitems.forEach(function (it) { it.classList.toggle('is-active', +it.dataset.chapter === index); });
    if (hudIndex) hudIndex.textContent = index < 10 ? '0' + index : '' + index;
    if (hudHint) hudHint.style.opacity = index === 0 ? '1' : '0.4';
    if (live) live.textContent = sections[index].dataset.title || '';
    if (history.replaceState) history.replaceState(null, '', index === 0 ? '#top' : '#' + sections[index].id);
  }

  /* ---------- timeline ---------- */
  function addAnim(anims, el, kf) {
    el.getAnimations().forEach(function (a) { a.cancel(); });
    var a = el.animate(kf, { duration: MASTER, fill: 'both', easing: 'linear' });
    a.pause(); a.currentTime = 0; anims.push(a); return a;
  }
  function jump(anims, el, before, after) {
    addAnim(anims, el, [
      { opacity: before }, { opacity: before, offset: 0.5 },
      { opacity: after, offset: 0.5001 }, { opacity: after }
    ]);
  }
  function panelsOut(anims, sec) {
    panelsOf(sec).forEach(function (p, i) {
      addAnim(anims, p, [
        { translate: '0 0', opacity: 1 },
        { translate: '0 -40px', opacity: 0, offset: Math.min(0.42 + i * 0.04, 0.5) },
        { translate: '0 -40px', opacity: 0 }
      ]);
    });
  }
  function panelsIn(anims, sec) {
    panelsOf(sec).forEach(function (p, i) {
      addAnim(anims, p, [
        { translate: '0 46px', opacity: 0 },
        { translate: '0 46px', opacity: 0, offset: Math.min(0.55 + i * 0.04, 0.8) },
        { translate: '0 0', opacity: 1 }
      ]);
    });
  }

  function buildSegment(a, b) {
    var secA = sections[a], secB = sections[b];
    secA.classList.add('is-active');
    secB.classList.add('is-active');

    var gA = groupSpan(secA), gB = groupSpan(secB);
    var leftEdge = Math.min(gA.left, gB.left);
    var top = Math.min(gA.top, gB.top);
    var H = Math.max(gA.h, gB.h);
    var cr = Math.min(Math.max(heroRight(secA), heroRight(secB), gA.right, gB.right) + 60, window.innerWidth - 6);
    var wStart = firstStrokeRight(secA) - leftEdge;
    var wEnd = firstStrokeRight(secB) - leftEdge;
    var wCover = cr - leftEdge;

    block.style.left = leftEdge + 'px';
    block.style.top = top + 'px';
    block.style.height = H + 'px';

    var anims = [];
    /* the leftmost stroke grows right, holds full cover across the swap,
       then retracts to the next chapter's leftmost stroke */
    addAnim(anims, block, [
      { width: wStart + 'px' },
      { width: (wCover + 8) + 'px', offset: 0.42 },
      { width: (wCover + 8) + 'px', offset: 0.58 },
      { width: wEnd + 'px' }
    ]);
    jump(anims, secA, 1, 0);
    jump(anims, secB, 0, 1);
    panelsOut(anims, secA);
    panelsIn(anims, secB);
    /* hero column drift adds life: old dragged left into the merge, new settles */
    var hA = secA.querySelector('.hero-col'), hB = secB.querySelector('.hero-col');
    if (hA) addAnim(anims, hA, [{ translate: '0 0' }, { translate: '-32px 0', offset: 0.5 }, { translate: '-32px 0' }]);
    if (hB) addAnim(anims, hB, [{ translate: '-28px 0' }, { translate: '-28px 0', offset: 0.5 }, { translate: '0 0' }]);

    return { a: a, b: b, anims: anims };
  }

  function disposeSegment() {
    if (!seg) return;
    seg.anims.forEach(function (a) { a.cancel(); });
    seg = null;
  }
  function clearInline(el) { el.style.opacity = ''; el.style.translate = ''; el.style.transform = ''; }
  function settleTo(idx) {
    disposeSegment();
    sections.forEach(function (s, i) {
      s.classList.toggle('is-active', i === idx);
      panelsOf(s).forEach(clearInline);
      var h = s.querySelector('.hero-col'); if (h) clearInline(h);
    });
    block.style.opacity = '0';
    syncHud(idx);
    countUp(idx);
  }

  /* count-up flourish on arrival: animate .m-num from 0 to its value */
  function fmtNum(v, dec) { return dec ? v.toFixed(dec) : '' + Math.round(v); }
  function countUp(idx) {
    if (idx === lastCounted) return;
    lastCounted = idx;
    var nums = sections[idx].querySelectorAll('.m-num[data-to]');
    [].forEach.call(nums, function (el) {
      var to = parseFloat(el.dataset.to);
      if (isNaN(to)) return;
      var dec = parseInt(el.dataset.decimals || '0', 10);
      var t0 = performance.now(), D = 560;
      (function step(now) {
        var k = Math.max(0, Math.min(1, (now - t0) / D));
        var e = 1 - Math.pow(1 - k, 3);
        el.textContent = fmtNum(to * e, dec);
        if (k < 1) requestAnimationFrame(step);
        else el.textContent = fmtNum(to, dec);
      })(performance.now());
    });
  }

  /* ---------- per-frame render from `pos` ---------- */
  function render() {
    var base = Math.floor(pos);
    var frac = clamp(pos - base, 0, 1);
    var a = mod(base), b = mod(base + 1);
    if (!seg || seg.a !== a || seg.b !== b) {
      disposeSegment();
      sections.forEach(function (s, i) { if (i !== a && i !== b) s.classList.remove('is-active'); });
      seg = buildSegment(a, b);
      block.style.opacity = '1';
    }
    var ct = frac * MASTER;
    seg.anims.forEach(function (an) { an.currentTime = ct; });
    var dom = frac < 0.5 ? a : b;
    syncHud(dom);
    countUp(dom); // counts once per arrival (guarded); fires as the chapter reveals
  }

  /* ---------- ambient: cursor follow, light wash, scroll parallax ---------- */
  function updateAmbient() {
    if (cursorOn) {
      ptr.cx += (ptr.x - ptr.cx) * 0.2;
      ptr.cy += (ptr.y - ptr.cy) * 0.2;
      if (cursorEl) cursorEl.style.transform = 'translate3d(' + ptr.cx + 'px,' + ptr.cy + 'px,0)';
      var mxPct = 78 + ((ptr.cx / window.innerWidth) - 0.5) * 9;
      var myPct = -12 + ((ptr.cy / window.innerHeight) - 0.5) * 9;
      root.style.setProperty('--mx', mxPct.toFixed(2) + '%');
      root.style.setProperty('--my', myPct.toFixed(2) + '%');
    }
    /* periodic drift (period = N chapters) so the ghost loops seamlessly
       instead of snapping from top back to bottom at the wrap */
    root.style.setProperty('--par', (Math.sin(pos / N * Math.PI * 2) * 90).toFixed(1) + 'px');

    /* parallelograms ride the straight nav line: each chapter's set sits
       around the active point (t=0.5), the next set waits below the screen,
       the previous has slid up-and-out past the top-left. Items are skewed
       parallel to the line and offset to its right so the line stays clear. */
    if (navitems.length) {
      var l = navLine(), a = navSkewDeg(l);
      navitems.forEach(function (it) {
        var c = +it.dataset.chapter, k = +it.dataset.slot, K = +it.dataset.count || 1;
        var d = pos - c; d -= N * Math.round(d / N);            // nearest wrapped delta
        var t = 0.5 + (k - (K - 1) / 2) * 0.14 + d * 0.80;
        if (t < -0.3 || t > 1.3) { it.style.opacity = '0'; return; }
        var pt = navAt(t, l);
        var isPhoto = it.classList.contains('navitem--photo');
        var cy = pt[1], cx;
        if (isPhoto) {
          /* upright trapezoid: hug the line at the box top so the parallel
             left edge stays snug against the line down its whole height */
          cx = navXatY(cy - it.offsetHeight / 2, l) + 10 + it.offsetWidth / 2;
        } else {
          cx = pt[0] + it.offsetWidth / 2 + 20;
        }
        var sk = isPhoto ? 0 : a; // photo stays upright (trapezoid)
        it.style.opacity = '1';
        it.style.transform = 'translate(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) +
          'px) translate(-50%,-50%) skewX(' + sk.toFixed(2) + 'deg)';
      });
    }
  }

  /* straight nav line: from below the viewport (entry) to off the top-left */
  function navLine() {
    var W = window.innerWidth, H = window.innerHeight;
    return { S: [0.26 * W, 1.12 * H], E: [-0.02 * W, -0.10 * H] };
  }
  function navAt(t, l) { return [l.S[0] + (l.E[0] - l.S[0]) * t, l.S[1] + (l.E[1] - l.S[1]) * t]; }
  function navXatY(y, l) { var t = (y - l.S[1]) / (l.E[1] - l.S[1]); return l.S[0] + t * (l.E[0] - l.S[0]); }
  function navSkewDeg(l) { return Math.atan2(l.S[0] - l.E[0], l.S[1] - l.E[1]) * 180 / Math.PI; }
  function drawNavLine() {
    if (!navPathEl) return;
    var l = navLine();
    navPathEl.setAttribute('d', 'M ' + l.S[0] + ' ' + l.S[1] + ' L ' + l.E[0] + ' ' + l.E[1]);
    /* purely decorative second dashed line, upper-left, crossing the first */
    var deco = document.getElementById('navline-deco');
    if (deco) {
      var W = window.innerWidth, H = window.innerHeight;
      deco.setAttribute('d', 'M ' + (0.20 * W) + ' ' + (-0.06 * H) + ' L ' + (-0.04 * W) + ' ' + (0.70 * H));
    }
    var nav = document.querySelector('.navline');
    if (nav) nav.style.setProperty('--nsk', navSkewDeg(l).toFixed(2) + 'deg');

    /* About photo = right trapezoid: left edge parallel to the nav line,
       right edge vertical. The bottom-left inset = height * tan(angle). */
    var photo = document.querySelector('.navitem--photo');
    if (photo && photo.offsetWidth) {
      var off = Math.min(64, photo.offsetHeight * Math.tan(navSkewDeg(l) * Math.PI / 180) / photo.offsetWidth * 100);
      var clip = photo.querySelector('.photo-clip');
      if (clip) { var cp = 'polygon(0 0, 100% 0, 100% 100%, ' + off.toFixed(1) + '% 100%)'; clip.style.clipPath = cp; clip.style.webkitClipPath = cp; }
      var edge = photo.querySelector('.photo-edge polygon');
      if (edge) edge.setAttribute('points', '0,0 100,0 100,100 ' + off.toFixed(1) + ',100');
    }
  }

  /* ---------- main loop ---------- */
  function loop() {
    rafId = requestAnimationFrame(loop);
    updateAmbient();
    var now = performance.now();
    var idle = now - lastInput > SNAP_IDLE;

    /* keep the numbers small for the infinite loop (subtract from both
       so frac and the gap are preserved) */
    if (pos >= N && target >= N) { pos -= N; target -= N; }
    else if (pos < 0 && target < 0) { pos += N; target += N; }

    if (idle) {
      var nearest = Math.round(target);
      if (target !== nearest) target = nearest;
    }

    var d = target - pos;
    if (Math.abs(d) < 0.001) {
      pos = target;
      if (idle && Math.abs(pos - Math.round(pos)) < 0.001) {
        var idx = mod(Math.round(pos));
        if (!settled) { settleTo(idx); settled = true; }
        pos = idx; target = idx;
        return;
      }
      render();
      return;
    }
    settled = false;
    pos += d * LERP;
    render();
  }

  function startLoop() { if (!rafId) { lastInput = performance.now(); rafId = requestAnimationFrame(loop); } }
  function stopLoop() { if (rafId) { cancelAnimationFrame(rafId); rafId = null; } }

  /* ---------- input ---------- */
  function nudge(delta) {
    lastInput = performance.now();
    settled = false;
    target = clamp(target + delta, pos - LOOKAHEAD, pos + LOOKAHEAD);
  }
  function goToIndex(idx) {
    lastInput = performance.now();
    settled = false;
    /* shortest wrapped path from current pos */
    var cands = [idx, idx - N, idx + N], best = cands[0], bestD = Infinity;
    cands.forEach(function (c) { var dd = Math.abs(c - pos); if (dd < bestD) { bestD = dd; best = c; } });
    target = best;
  }
  function stepChapter(dir) {
    lastInput = performance.now();
    settled = false;
    target = Math.round(pos) + dir;
  }

  /* ---------- enhancement gating ---------- */
  var mq = matchMedia('(min-width: 1024px) and (min-height: 540px)');

  function setEnhanced(on) {
    if (on === enhanced) return;
    enhanced = on;
    if (on) {
      docEl.classList.add('js-enhanced');
      window.scrollTo(0, 0);
      pos = target = mod(Math.round(pos));
      seg = null; settled = false; hudShown = -1; lastCounted = -1;
      cursorOn = finePointer.matches;
      document.body.classList.toggle('cursor-on', cursorOn);
      drawNavLine();
      startLoop();
    } else {
      stopLoop();
      disposeSegment();
      cursorOn = false;
      document.body.classList.remove('cursor-on', 'cursor-hover');
      docEl.classList.remove('js-enhanced');
      sections.forEach(function (s) {
        s.classList.remove('is-active');
        s.removeAttribute('aria-hidden');
        panelsOf(s).forEach(clearInline);
        var h = s.querySelector('.hero-col'); if (h) clearInline(h);
      });
      block.style.opacity = '0';
      sections[mod(Math.round(pos))].scrollIntoView({ behavior: 'auto' });
    }
  }

  if (location.hash) {
    sections.forEach(function (s, i) { if ('#' + s.id === location.hash) pos = target = i; });
  }
  setEnhanced(mq.matches);
  if (mq.addEventListener) mq.addEventListener('change', function (e) { setEnhanced(e.matches); });
  else mq.addListener(function (e) { setEnhanced(e.matches); });

  var resizeT = null;
  window.addEventListener('resize', function () {
    if (!enhanced) return;
    clearTimeout(resizeT);
    resizeT = setTimeout(function () { seg = null; drawNavLine(); }, 100); // force geometry rebuild
  });

  /* wheel — accumulate into target, glide handled by the loop */
  window.addEventListener('wheel', function (e) {
    if (!enhanced || e.ctrlKey) return;
    e.preventDefault();
    var dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    if (dy) nudge(dy / SCRUB_LEN);
  }, { passive: false });

  /* touch — drag distance scrubs target */
  var lastTouchY = null;
  window.addEventListener('touchstart', function (e) {
    if (!enhanced || e.touches.length !== 1) { lastTouchY = null; return; }
    lastTouchY = e.touches[0].clientY;
  }, { passive: true });
  window.addEventListener('touchmove', function (e) {
    if (!enhanced) return;
    e.preventDefault();
    if (lastTouchY === null || e.touches.length !== 1) return;
    var y = e.touches[0].clientY;
    nudge((lastTouchY - y) / (window.innerHeight * TOUCH_FRAC));
    lastTouchY = y;
  }, { passive: false });
  window.addEventListener('touchend', function () { lastTouchY = null; });

  /* keyboard */
  window.addEventListener('keydown', function (e) {
    if (!enhanced || e.metaKey || e.altKey || e.ctrlKey) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    switch (e.key) {
      case 'ArrowDown': case 'PageDown': e.preventDefault(); stepChapter(1); break;
      case ' ': e.preventDefault(); stepChapter(e.shiftKey ? -1 : 1); break;
      case 'ArrowUp': case 'PageUp': e.preventDefault(); stepChapter(-1); break;
      case 'Home': e.preventDefault(); goToIndex(0); break;
      case 'End': e.preventDefault(); goToIndex(N - 1); break;
    }
  });

  /* HUD dots */
  dots.forEach(function (dot) {
    dot.addEventListener('click', function () {
      var idx = parseInt(dot.dataset.index, 10);
      if (!isNaN(idx)) goToIndex(idx);
    });
  });

  /* nav items jump to their chapter (links open natively) */
  navitems.forEach(function (it) {
    if (it.tagName !== 'A') it.addEventListener('click', function () {
      var c = parseInt(it.dataset.chapter, 10);
      if (!isNaN(c)) goToIndex(c);
    });
  });

  /* ---------- custom cursor + magnetic targets (fine-pointer only) ---------- */
  window.addEventListener('mousemove', function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY;
  }, { passive: true });

  [].slice.call(document.querySelectorAll('[data-cursor]')).forEach(function (el) {
    el.addEventListener('mouseenter', function () { if (cursorOn) document.body.classList.add('cursor-hover'); });
    el.addEventListener('mouseleave', function () {
      document.body.classList.remove('cursor-hover');
      el.style.translate = '';
    });
    el.addEventListener('mousemove', function (e) {
      if (!cursorOn) return;
      var r = el.getBoundingClientRect();
      var dx = e.clientX - (r.left + r.width / 2);
      var dy = e.clientY - (r.top + r.height / 2);
      el.style.translate = (dx * 0.22).toFixed(1) + 'px ' + (dy * 0.28).toFixed(1) + 'px';
    });
  });

  /* console / test hook */
  window.__amy = {
    to: goToIndex,
    set: function (p) { lastInput = performance.now(); settled = false; target = pos = p; render(); },
    state: function () { return { pos: pos, target: target }; }
  };
})();
