/* AMY — chapter deck, scroll-scrubbed.
   The wheel/touch input drives transition PROGRESS directly: keep
   scrolling and the chapter gradually flips; stop mid-way and the
   page parks in the in-between state; scroll back and it reverses.
   Transitions are paused WAAPI timelines scrubbed via currentTime.
   Swallow: the chapter's stroke-block expands rightward over the
   hero line, then contracts leftward into the next chapter's tally.
   Loop seam: the four bars morph into the logotype strokes.
   Narrow/short viewports, no-JS and reduced-motion fall back to a
   plain scrolling document. */
(function () {
  'use strict';

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var docEl = document.documentElement;
  var sections = [].slice.call(document.querySelectorAll('.chapter'));
  var N = sections.length, LAST = N - 1;
  var block = document.getElementById('fx-block');
  var ghosts = [].slice.call(document.querySelectorAll('.fx-ghost')); // 0-3 strokes, 4 = Y arm
  var mark = document.querySelector('.amy-mark');
  var live = document.getElementById('chapter-live');
  var hudIndex = document.getElementById('hud-index');
  var hudHint = document.getElementById('hud-hint');
  var dots = [].slice.call(document.querySelectorAll('.hud-dot'));
  if (!block || !mark || N < 2) return;

  /* mark geometry (viewBox 320x286), traced from the user's logotype */
  var VB = { w: 320, h: 286 };
  var STROKES = [
    { p: 0,   w: 50, skew: -3   },
    { p: 81,  w: 50, skew: 2.8  },
    { p: 146, w: 51, skew: 2.8  },
    { p: 254, w: 51, skew: -3.5 }
  ];
  var ARM = { p: 212, w: 51, h: 140, skew: 6 }; // Y's left diagonal
  function barSkew(i) { return STROKES[Math.min(i, 3)].skew; }

  var MASTER = 1000;     // timeline length (ms units, scrubbed)
  var SCRUB_LEN = 850;   // wheel px for one full flip
  var TOUCH_LEN = 0.85;  // fraction of viewport height per flip

  var current = 0;
  var enhanced = false;
  var tx = null;         // active transition {from,to,dir,anims,p,hud}
  var autoplay = false;  // keyboard/dot-driven playback in progress

  /* ---------- helpers ---------- */
  function $(sec, sel) { return sec.querySelector(sel); }
  function panelsOf(sec) { return [].slice.call(sec.querySelectorAll('.panel, .logo-meta-wrap')); }
  function rect(el) { return el.getBoundingClientRect(); }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function clearFx(el) {
    el.getAnimations().forEach(function (a) { a.cancel(); });
    el.style.opacity = '';
    el.style.transform = '';
    el.style.translate = '';
    el.style.visibility = '';
  }
  function resetSection(sec) {
    panelsOf(sec).forEach(clearFx);
    var h = $(sec, '.hero-line'); if (h) clearFx(h);
    var t = $(sec, '.tally'); if (t) clearFx(t);
    if (sec === sections[0]) clearFx(mark);
  }

  function tallyGeom(sec) {
    var t = $(sec, '.tally');
    if (!t) return null;
    var tr = rect(t);
    var bars = [].slice.call(t.children).map(function (b) {
      return { left: tr.left + b.offsetLeft, top: tr.top + b.offsetTop,
               w: b.offsetWidth, h: b.offsetHeight };
    });
    return { el: t, bars: bars };
  }
  function groupSpan(sec) {
    if (sec === sections[0]) {
      var r = rect(mark);
      return { left: r.left, right: r.right, top: r.top, height: r.height };
    }
    var g = tallyGeom(sec);
    var f = g.bars[0], l = g.bars[g.bars.length - 1];
    return { left: f.left, right: l.left + l.w, top: f.top, height: f.h };
  }
  function heroR(sec) {
    var h = $(sec, '.hero-line');
    return h ? rect(h) : null;
  }

  function syncHud(index) {
    dots.forEach(function (d, i) { d.classList.toggle('is-on', i === index); });
    if (hudIndex) hudIndex.textContent = index < 10 ? '0' + index : '' + index;
    if (hudHint) hudHint.style.opacity = index === 0 ? '1' : '0.45';
    if (live) live.textContent = sections[index].dataset.title || '';
  }
  function syncAria(index) {
    sections.forEach(function (s, i) {
      s.setAttribute('aria-hidden', i === index ? 'false' : 'true');
    });
    if (history.replaceState) {
      history.replaceState(null, '', index === 0 ? '#top' : '#' + sections[index].id);
    }
  }

  /* ---------- timeline construction ---------- */
  function addAnim(anims, el, kf, composite) {
    el.getAnimations().forEach(function (a) { a.cancel(); });
    var a = el.animate(kf, { duration: MASTER, fill: 'both', easing: 'linear', composite: composite || 'replace' });
    a.pause();
    a.currentTime = 0;
    anims.push(a);
    return a;
  }

  /* panels leave upward / enter from below — `translate` composes with
     the layout centering transform instead of clobbering it */
  function addPanelsOut(anims, sec, upTo) {
    panelsOf(sec).forEach(function (p, i) {
      var o1 = Math.min(upTo + i * 0.05, 0.55);
      addAnim(anims, p, [
        { translate: '0 0', opacity: 1 },
        { translate: '0 -34px', opacity: 0, offset: o1 },
        { translate: '0 -34px', opacity: 0 }
      ]);
    });
  }
  function addPanelsIn(anims, sec, fromP) {
    panelsOf(sec).forEach(function (p, i) {
      var o0 = Math.min(fromP + i * 0.05, 0.9);
      addAnim(anims, p, [
        { translate: '0 38px', opacity: 0 },
        { translate: '0 38px', opacity: 0, offset: o0 },
        { translate: '0 0', opacity: 1 }
      ]);
    });
  }
  function addJump(anims, el, before, after, at) {
    addAnim(anims, el, [
      { opacity: before },
      { opacity: before, offset: at },
      { opacity: after, offset: Math.min(at + 0.002, 1) },
      { opacity: after }
    ]);
  }

  function buildSwallow(from, to) {
    var secF = sections[from], secT = sections[to];
    var anims = [];
    var gF = groupSpan(secF), gT = groupSpan(secT);
    var hF = heroR(secF), hT = heroR(secT);
    var heroF = $(secF, '.hero-line'), heroT = $(secT, '.hero-line');
    var railLeft = Math.min(gF.left, gT.left);
    /* the block matches the stroke family exactly: same top, same
       height, same lean — it reads as the strokes themselves growing */
    var top = Math.min(gF.top, gT.top) - 4;
    var H = Math.max(gF.height, gT.height) + 8;
    var coverRight = Math.min(
      Math.max(hF ? hF.right : 0, hT ? hT.right : 0, gF.right, gT.right) + 60,
      window.innerWidth - 8);
    var w0 = gF.right - railLeft;
    var w1 = Math.max(coverRight - railLeft, w0);
    var w2 = gT.right - railLeft;

    block.style.top = top + 'px';
    block.style.height = H + 'px';

    /* small bleed while covering hides per-stroke lean differences */
    var B0 = 2, B1 = 12;
    var fadeIn = from === 0 ? 0.1 : 0.04;
    addAnim(anims, block, [
      { left: (railLeft - B0) + 'px', width: (w0 + B0) + 'px', opacity: 0 },
      { left: (railLeft - B0) + 'px', width: (w0 + B0) + 'px', opacity: 1, offset: fadeIn },
      { left: (railLeft - B1) + 'px', width: (w1 + B1) + 'px', opacity: 1, offset: 0.48 },
      { left: (railLeft - B1) + 'px', width: (w1 + B1) + 'px', opacity: 1, offset: 0.52 },
      { left: (railLeft - B0) + 'px', width: (w2 + B0) + 'px', opacity: 1, offset: 0.95 },
      { left: (railLeft - B0) + 'px', width: (w2 + B0) + 'px', opacity: 0 }
    ]);
    addJump(anims, secF, 1, 0, 0.5);
    addJump(anims, secT, 0, 1, 0.5);
    /* hero drift keeps everything in motion: the old line is dragged
       into the block, the new one settles as it is unveiled */
    if (heroF) addAnim(anims, heroF, [
      { translate: '0 0' },
      { translate: '-36px 0', offset: 0.5 },
      { translate: '-36px 0' }
    ]);
    if (heroT) addAnim(anims, heroT, [
      { translate: '-28px 0' },
      { translate: '-28px 0', offset: 0.5 },
      { translate: '0 0' }
    ]);
    addPanelsOut(anims, secF, 0.45);
    addPanelsIn(anims, secT, 0.55);
    return anims;
  }

  function strokeTransform(i, src, mr, ms) {
    var isArm = i === 4;
    var S = isArm ? ARM : STROKES[i];
    var targetH = isArm ? ARM.h * ms : mr.height;
    var targetBottom = isArm ? mr.top + ARM.h * ms : mr.top + mr.height;
    var tx2 = (mr.left + S.p * ms) - src.left;
    var ty = targetBottom - (src.top + src.h);
    var sx = (S.w * ms) / src.w;
    var sy = targetH / src.h;
    return {
      mid: 'translate(' + tx2 * 0.5 + 'px,' + ty * 0.5 + 'px)' +
           ' scale(' + (1 + sx) / 2 + ',' + (1 + sy) / 2 + ')' +
           (isArm ? ' rotateY(-60deg)' : '') +
           ' skewX(' + (isArm ? (S.skew + barSkew(i)) / 2 : S.skew) + 'deg)',
      end: 'translate(' + tx2 + 'px,' + ty + 'px)' +
           ' scale(' + sx + ',' + sy + ') skewX(' + S.skew + 'deg)'
    };
  }

  /* toMark=true: bars (chapter `other`) unfold into the logotype.
     toMark=false: the logotype folds back into the bars. */
  function buildMorph(other, toMark) {
    var secBars = sections[other], secMark = sections[0];
    var anims = [];
    var g = tallyGeom(secBars);
    var mr = rect(mark);
    var ms = mr.width / VB.w;
    var hero = $(secBars, '.hero-line');

    ghosts.forEach(function (gh, i) {
      var src = g.bars[Math.min(i, 3)];
      gh.getAnimations().forEach(function (a) { a.cancel(); });
      gh.style.left = src.left + 'px';
      gh.style.top = src.top + 'px';
      gh.style.width = src.w + 'px';
      gh.style.height = src.h + 'px';
      gh.style.opacity = '0';
    });

    ghosts.forEach(function (gh, i) {
      var src = g.bars[Math.min(i, 3)];
      var t = strokeTransform(i, src, mr, ms);
      var armFade = i === 4;
      var barT = 'skewX(' + barSkew(i) + 'deg)';
      var midState = { transform: t.mid, opacity: 1, offset: 0.5 };
      var kf = toMark
        ? [{ transform: barT, opacity: 0 },
           { transform: barT, opacity: armFade ? 0 : 1, offset: 0.04 },
           midState,
           { transform: t.end, opacity: 1, offset: 0.93 },
           { transform: t.end, opacity: 0 }]
        : [{ transform: t.end, opacity: 0 },
           { transform: t.end, opacity: 1, offset: 0.07 },
           midState,
           { transform: barT, opacity: armFade ? 0 : 1, offset: 0.96 },
           { transform: barT, opacity: 0 }];
      addAnim(anims, gh, kf);
    });

    var tallyKf = toMark
      ? [{ opacity: 1 }, { opacity: 0, offset: 0.04 }, { opacity: 0, offset: 0.96 }, { opacity: 0, offset: 0.965 }, { opacity: 0 }]
      : [{ opacity: 0 }, { opacity: 0, offset: 0.955 }, { opacity: 1, offset: 0.96 }, { opacity: 1 }];
    addAnim(anims, g.el, tallyKf);

    var markKf = toMark
      ? [{ opacity: 0 }, { opacity: 0, offset: 0.3 }, { opacity: 1, offset: 0.82 }, { opacity: 1 }]
      : [{ opacity: 1 }, { opacity: 1, offset: 0.18 }, { opacity: 0, offset: 0.7 }, { opacity: 0 }];
    addAnim(anims, mark, markKf);

    if (hero) {
      var heroKf = toMark
        ? [{ opacity: 1 }, { opacity: 0, offset: 0.28 }, { opacity: 0 }]
        : [{ opacity: 0 }, { opacity: 0, offset: 0.72 }, { opacity: 1 }];
      addAnim(anims, hero, heroKf);
    }
    if (toMark) {
      addPanelsOut(anims, secBars, 0.45);
      addPanelsIn(anims, secMark, 0.6);
    } else {
      addPanelsOut(anims, secMark, 0.4);
      addPanelsIn(anims, secBars, 0.55);
    }
    return anims;
  }

  /* ---------- transition lifecycle ---------- */
  function startTx(dir, toOpt) {
    if (tx) return tx;
    var to = toOpt !== undefined ? toOpt : ((current + dir) % N + N) % N;
    if (to === current) return null;
    var seam = (current === LAST && to === 0 && dir > 0) ||
               (current === 0 && to === LAST && dir < 0);
    var anims = seam
      ? buildMorph(current === 0 ? to : current, current !== 0)
      : buildSwallow(current, to);
    sections[current].classList.add('is-active');
    sections[to].classList.add('is-active');
    tx = { from: current, to: to, dir: dir, anims: anims, p: 0, hud: current };
    return tx;
  }

  function endTx(landed) {
    var t = tx;
    tx = null;
    targetP = 0;
    if (scrubRaf) { cancelAnimationFrame(scrubRaf); scrubRaf = null; }
    t.anims.forEach(function (a) { a.cancel(); });
    block.style.opacity = '0';
    ghosts.forEach(function (gh) { gh.style.opacity = '0'; });
    sections.forEach(function (s, i) {
      resetSection(s);
      s.classList.toggle('is-active', i === landed);
    });
    current = landed;
    syncHud(current);
    syncAria(current);
  }

  function setProgress(p) {
    if (!tx) return;
    if (p >= 1) { endTx(tx.to); return; }
    if (p <= 0) { endTx(tx.from); return; }
    tx.p = p;
    var t = p * MASTER;
    tx.anims.forEach(function (a) { a.currentTime = t; });
    var side = p >= 0.5 ? tx.to : tx.from;
    if (tx.hud !== side) { tx.hud = side; syncHud(side); }
  }

  /* keyboard / dots: play the same timeline over time.
     A parked transition pressed against its direction rolls back. */
  function play(dir, toOpt) {
    if (autoplay || !enhanced) return;
    var goal = 1;
    if (tx) {
      if (dir * tx.dir < 0) goal = 0;
    } else if (!startTx(dir, toOpt)) return;
    autoplay = true;
    var fromP = tx.p, t0 = performance.now();
    var span = goal - fromP;
    var D = Math.max(220, 760 * Math.abs(span));
    (function frame(now) {
      if (!tx) { autoplay = false; return; }
      var k = Math.min(1, (now - t0) / D);
      var eased = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      setProgress(fromP + span * eased);
      if (k < 1 && tx) requestAnimationFrame(frame);
      else autoplay = false;
    })(performance.now());
  }

  /* ---------- enhancement gating ---------- */
  var mq = matchMedia('(min-width: 1024px) and (min-height: 540px)');

  function setEnhanced(on) {
    if (on === enhanced) return;
    enhanced = on;
    if (on) {
      docEl.classList.add('js-enhanced');
      window.scrollTo(0, 0);
      sections.forEach(function (s, i) { s.classList.toggle('is-active', i === current); });
      syncHud(current);
      syncAria(current);
    } else {
      if (tx) endTx(tx.p >= 0.5 ? tx.to : tx.from);
      autoplay = false;
      docEl.classList.remove('js-enhanced');
      sections.forEach(function (s) {
        resetSection(s);
        s.classList.remove('is-active');
        s.removeAttribute('aria-hidden');
      });
      block.style.opacity = '0';
      ghosts.forEach(function (gh) { gh.style.opacity = '0'; });
      sections[current].scrollIntoView({ behavior: 'auto' });
    }
  }

  if (location.hash) {
    sections.forEach(function (s, i) {
      if ('#' + s.id === location.hash) current = i;
    });
  }
  setEnhanced(mq.matches);
  if (mq.addEventListener) mq.addEventListener('change', function (e) { setEnhanced(e.matches); });
  else mq.addListener(function (e) { setEnhanced(e.matches); });

  /* parked transitions hold stale pixel measurements — settle on resize */
  var resizeT = null;
  window.addEventListener('resize', function () {
    if (!tx) return;
    clearTimeout(resizeT);
    resizeT = setTimeout(function () {
      if (tx) endTx(tx.p >= 0.5 ? tx.to : tx.from);
    }, 120);
  });

  /* ---------- wheel: scrubs progress, smoothed over frames so
     discrete wheel notches glide instead of stepping ---------- */
  var targetP = 0;
  var scrubRaf = null;

  function scrubTick() {
    scrubRaf = null;
    if (!tx || autoplay) return;
    var d = targetP - tx.p;
    if (Math.abs(d) < 0.002) {
      setProgress(targetP);
    } else {
      setProgress(tx.p + d * 0.14);
      if (tx) scrubRaf = requestAnimationFrame(scrubTick);
    }
  }

  window.addEventListener('wheel', function (e) {
    if (!enhanced) return;
    if (e.ctrlKey) return; // pinch zoom
    e.preventDefault();
    if (autoplay) return;

    var dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    if (!dy) return;

    if (!tx) {
      if (Math.abs(dy) < 2) return;
      if (!startTx(dy > 0 ? 1 : -1)) return;
      targetP = 0;
    }
    targetP = clamp01(targetP + (dy / SCRUB_LEN) * tx.dir);
    if (!scrubRaf) scrubRaf = requestAnimationFrame(scrubTick);
  }, { passive: false });

  /* ---------- touch: drag scrubs progress ---------- */
  var lastTouchY = null;

  window.addEventListener('touchstart', function (e) {
    if (!enhanced || e.touches.length !== 1) { lastTouchY = null; return; }
    lastTouchY = e.touches[0].clientY;
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    if (!enhanced) return;
    e.preventDefault();
    if (autoplay || lastTouchY === null || e.touches.length !== 1) return;
    var y = e.touches[0].clientY;
    var dy = lastTouchY - y; // drag up => forward
    lastTouchY = y;
    if (!tx) {
      if (Math.abs(dy) < 2) return;
      if (!startTx(dy > 0 ? 1 : -1)) return;
      targetP = 0;
    }
    targetP = clamp01(tx.p + (dy / (window.innerHeight * TOUCH_LEN)) * tx.dir);
    setProgress(targetP);
  }, { passive: false });

  window.addEventListener('touchend', function () { lastTouchY = null; });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', function (e) {
    if (!enhanced) return;
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;

    switch (e.key) {
      case 'ArrowDown':
      case 'PageDown':
        e.preventDefault(); play(1); break;
      case ' ':
        e.preventDefault(); play(e.shiftKey ? -1 : 1); break;
      case 'ArrowUp':
      case 'PageUp':
        e.preventDefault(); play(-1); break;
      case 'Home':
        e.preventDefault(); if (current !== 0) play(-1, 0); break;
      case 'End':
        e.preventDefault(); if (current !== LAST) play(1, LAST); break;
    }
  });

  /* ---------- HUD dots ---------- */
  dots.forEach(function (dot) {
    dot.addEventListener('click', function () {
      var idx = parseInt(dot.dataset.index, 10);
      if (isNaN(idx) || idx === current) return;
      play(idx > current ? 1 : -1, idx);
    });
  });

  /* console / test hook */
  window.__amy = {
    start: startTx,
    progress: setProgress,
    play: play,
    step: function (d) { play(d); },
    goTo: function (i, d) { play(d || (i > current ? 1 : -1), i); },
    scrub: function (dir, p) { if (startTx(dir)) setProgress(p); },
    state: function () { return { current: current, p: tx ? tx.p : null }; }
  };
})();
