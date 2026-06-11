/* AMY — chapter deck.
   Transitions: the chapter's stroke-block expands rightward to swallow
   the hero line, then contracts leftward revealing the next chapter's
   tally and hero (per the wireframe). Last chapter morphs its four
   bars into the logotype strokes, like opening a book.
   Progressive enhancement: narrow/short viewports, no-JS and
   reduced-motion all get a plain scrolling document. */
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

  /* mark geometry (viewBox 320x286), traced from the user's logotype:
     stroke ground positions / widths and top-lean angles */
  var VB = { w: 320, h: 286 };
  var STROKES = [
    { p: 0,   w: 50, skew: -3   },
    { p: 81,  w: 50, skew: 2.8  },
    { p: 146, w: 51, skew: 2.8  },
    { p: 254, w: 51, skew: -3.2 }
  ];
  var ARM = { p: 212, w: 51, h: 140, skew: 6 }; // Y's left diagonal (bottom-left 212,140)

  var EASE = 'cubic-bezier(0.77,0,0.18,1)';
  var EASE_OUT = 'cubic-bezier(0.16,1,0.3,1)';

  var current = 0;
  var state = 'IDLE';
  var enhanced = false;

  /* ---------- helpers ---------- */
  function $(sec, sel) { return sec.querySelector(sel); }
  function panelsOf(sec) { return [].slice.call(sec.querySelectorAll('.panel, .logo-meta-wrap')); }
  function rect(el) { return el.getBoundingClientRect(); }

  function anim(el, kf, opts) {
    el.getAnimations().forEach(function (a) { a.cancel(); });
    return el.animate(kf, opts).finished.catch(function () {});
  }
  function delay(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }
  function clearFx(el) {
    el.getAnimations().forEach(function (a) { a.cancel(); });
    el.style.opacity = '';
    el.style.transform = '';
    el.style.visibility = '';
  }
  function resetSection(sec) {
    panelsOf(sec).forEach(clearFx);
    var h = $(sec, '.hero-line'); if (h) clearFx(h);
    var t = $(sec, '.tally'); if (t) clearFx(t);
    if (sec === sections[0]) {
      clearFx(mark);
      var m = $(sec, '.logo-meta-wrap'); if (m) clearFx(m);
    }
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
      return { left: r.left, right: r.right, height: r.height };
    }
    var g = tallyGeom(sec);
    var f = g.bars[0], l = g.bars[g.bars.length - 1];
    return { left: f.left, right: l.left + l.w, height: f.h };
  }
  function heroR(sec) {
    var h = $(sec, '.hero-line');
    return h ? rect(h) : null;
  }

  function syncHud(index) {
    sections.forEach(function (s, i) {
      s.setAttribute('aria-hidden', i === index ? 'false' : 'true');
    });
    dots.forEach(function (d, i) { d.classList.toggle('is-on', i === index); });
    if (hudIndex) hudIndex.textContent = index < 10 ? '0' + index : '' + index;
    if (hudHint) hudHint.style.opacity = index === 0 ? '1' : '0.45';
    if (live) live.textContent = sections[index].dataset.title || '';
    if (history.replaceState) {
      history.replaceState(null, '', index === 0 ? '#top' : '#' + sections[index].id);
    }
  }

  /* ---------- panel choreography: up + fade out, in from below ---------- */
  function panelsOut(sec) {
    return Promise.all(panelsOf(sec).map(function (p, i) {
      return anim(p,
        [{ transform: 'translateY(0)', opacity: 1 },
         { transform: 'translateY(-26px)', opacity: 0 }],
        { duration: 260, delay: i * 60, easing: 'ease-in', fill: 'forwards' });
    }));
  }
  function panelsIn(sec, delay) {
    return Promise.all(panelsOf(sec).map(function (p, i) {
      return anim(p,
        [{ transform: 'translateY(30px)', opacity: 0 },
         { transform: 'translateY(0)', opacity: 1 }],
        { duration: 430, delay: delay + i * 90, easing: EASE_OUT, fill: 'forwards' });
    }));
  }

  /* ---------- swallow: stroke-block expands right, contracts left ---------- */
  function swallow(from, to) {
    var secF = sections[from], secT = sections[to];
    var gF = groupSpan(secF), gT = groupSpan(secT);
    var hF = heroR(secF), hT = heroR(secT);
    var railLeft = Math.min(gF.left, gT.left);
    var H = Math.max(gF.height, gT.height, hF ? hF.height : 0, hT ? hT.height : 0) + 56;
    var top = (window.innerHeight - H) / 2;
    var coverRight = Math.min(
      Math.max(hF ? hF.right : 0, hT ? hT.right : 0, gF.right, gT.right) + 80,
      window.innerWidth - 8);
    var w0 = gF.right - railLeft;
    var w1 = Math.max(coverRight - railLeft, w0);
    var w2 = gT.right - railLeft;

    block.style.left = railLeft + 'px';
    block.style.top = top + 'px';
    block.style.height = H + 'px';
    block.style.width = w0 + 'px';

    panelsOut(secF);

    return anim(block,
      [{ width: w0 + 'px', opacity: 0 },
       { width: w0 + 'px', opacity: 1, offset: 0.16 },
       { width: w1 + 'px', opacity: 1 }],
      { duration: 580, easing: EASE, fill: 'forwards' }
    ).then(function () {
      secF.classList.remove('is-active');
      resetSection(secF);
      resetSection(secT);
      panelsOf(secT).forEach(function (p) { p.style.opacity = '0'; });
      secT.classList.add('is-active');
      syncHud(to);
      panelsIn(secT, 280);
      return anim(block,
        [{ width: w1 + 'px' }, { width: w2 + 'px' }],
        { duration: 540, easing: EASE, fill: 'forwards' });
    }).then(function () {
      return anim(block, [{ opacity: 1 }, { opacity: 0 }],
        { duration: 170, fill: 'forwards' });
    }).then(function () {
      block.style.opacity = '0';
      block.getAnimations().forEach(function (a) { a.cancel(); });
    });
  }

  /* ---------- morph: four bars unfold into the logotype (and back) ---------- */
  function strokeTransform(i, src, mr, ms) {
    var isArm = i === 4;
    var S = isArm ? ARM : STROKES[i];
    var targetH = isArm ? ARM.h * ms : mr.height;
    var targetBottom = isArm ? mr.top + ARM.h * ms : mr.top + mr.height;
    var tx = (mr.left + S.p * ms) - src.left;
    var ty = targetBottom - (src.top + src.h);
    var sx = (S.w * ms) / src.w;
    var sy = targetH / src.h;
    return {
      mid: 'translate(' + tx * 0.55 + 'px,' + ty * 0.55 + 'px)' +
           ' scale(' + (1 + sx) / 2 + ',' + (1 + sy) / 2 + ')' +
           ' rotateY(' + (i === 1 || i === 4 ? -46 : 18) + 'deg)' +
           ' skewX(' + (S.skew - 8) / 2 + 'deg)',
      end: 'translate(' + tx + 'px,' + ty + 'px)' +
           ' scale(' + sx + ',' + sy + ') skewX(' + S.skew + 'deg)'
    };
  }

  function morphToMark(from) {
    var secF = sections[from], secT = sections[0];
    var g = tallyGeom(secF);
    var hero = $(secF, '.hero-line');
    var mr = rect(mark);
    var ms = mr.width / VB.w;
    var meta = $(secT, '.logo-meta-wrap');

    panelsOut(secF);
    if (hero) anim(hero, [{ opacity: 1 }, { opacity: 0 }],
      { duration: 240, easing: 'ease-in', fill: 'forwards' });

    ghosts.forEach(function (gh, i) {
      var src = g.bars[Math.min(i, 3)];
      gh.style.left = src.left + 'px';
      gh.style.top = src.top + 'px';
      gh.style.width = src.w + 'px';
      gh.style.height = src.h + 'px';
      gh.style.transform = 'skewX(-8deg)';
      gh.style.opacity = i === 4 ? '0' : '1';
    });
    g.el.style.visibility = 'hidden';

    resetSection(secT);
    mark.style.opacity = '0';
    if (meta) meta.style.opacity = '0';
    secT.classList.add('is-active');
    syncHud(0);
    /* keep the old chapter visible until its hero/panels finish fading */
    delay(320).then(function () { secF.classList.remove('is-active'); });

    var moves = ghosts.map(function (gh, i) {
      var src = g.bars[Math.min(i, 3)];
      var t = strokeTransform(i, src, mr, ms);
      return anim(gh,
        [{ transform: 'skewX(-8deg)', opacity: i === 4 ? 0 : 1 },
         { transform: t.mid, opacity: 1, offset: 0.5 },
         { transform: t.end, opacity: 1 }],
        { duration: 640, delay: i * 45, easing: EASE, fill: 'forwards' });
    });
    anim(mark, [{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }],
      { duration: 800, easing: 'linear', fill: 'forwards' });
    if (meta) anim(meta, [{ opacity: 0 }, { opacity: 1 }],
      { duration: 400, delay: 580, fill: 'forwards' });

    return Promise.all(moves).then(function () {
      return Promise.all(ghosts.map(function (gh) {
        return anim(gh, [{ opacity: 1 }, { opacity: 0 }],
          { duration: 200, fill: 'forwards' });
      }));
    }).then(function () {
      ghosts.forEach(function (gh) {
        gh.getAnimations().forEach(function (a) { a.cancel(); });
        gh.style.opacity = '0';
      });
      clearFx(mark);
      if (meta) clearFx(meta);
      resetSection(secF);
    });
  }

  function morphFromMark(to) {
    var secF = sections[0], secT = sections[to];
    var g = tallyGeom(secT);
    var mr = rect(mark);
    var ms = mr.width / VB.w;
    var meta = $(secF, '.logo-meta-wrap');
    var hero = $(secT, '.hero-line');

    if (meta) anim(meta, [{ opacity: 1 }, { opacity: 0 }],
      { duration: 220, easing: 'ease-in', fill: 'forwards' });

    ghosts.forEach(function (gh, i) {
      var dst = g.bars[Math.min(i, 3)];
      gh.style.left = dst.left + 'px';
      gh.style.top = dst.top + 'px';
      gh.style.width = dst.w + 'px';
      gh.style.height = dst.h + 'px';
      gh.style.opacity = '1';
    });

    anim(mark, [{ opacity: 1 }, { opacity: 0 }],
      { duration: 260, easing: 'ease-in', fill: 'forwards' });
    resetSection(secT);
    panelsOf(secT).forEach(function (p) { p.style.opacity = '0'; });
    if (hero) hero.style.opacity = '0';
    g.el.style.visibility = 'hidden';
    secT.classList.add('is-active');
    syncHud(to);
    /* keep the intro visible until the mark has faded under the ghosts */
    delay(300).then(function () { secF.classList.remove('is-active'); });

    var moves = ghosts.map(function (gh, i) {
      var dst = g.bars[Math.min(i, 3)];
      var t = strokeTransform(i, dst, mr, ms);
      return anim(gh,
        [{ transform: t.end, opacity: 1 },
         { transform: t.mid, opacity: 1, offset: 0.5 },
         { transform: 'skewX(-8deg)', opacity: i === 4 ? 0 : 1 }],
        { duration: 640, delay: i * 30, easing: EASE, fill: 'forwards' });
    });

    return Promise.all(moves).then(function () {
      g.el.style.visibility = '';
      if (hero) anim(hero, [{ opacity: 0 }, { opacity: 1 }],
        { duration: 320, easing: 'ease-out', fill: 'forwards' });
      panelsIn(secT, 60);
      return Promise.all(ghosts.map(function (gh) {
        return anim(gh, [{ opacity: 1 }, { opacity: 0 }],
          { duration: 180, fill: 'forwards' });
      }));
    }).then(function () {
      ghosts.forEach(function (gh) {
        gh.getAnimations().forEach(function (a) { a.cancel(); });
        gh.style.opacity = '0';
      });
      resetSection(secF);
    });
  }

  /* ---------- navigation core ---------- */
  function forceFinish() {
    ghosts.concat([block]).forEach(function (el) {
      el.getAnimations().forEach(function (a) { a.cancel(); });
      el.style.opacity = '0';
    });
    sections.forEach(function (s, i) {
      resetSection(s);
      s.classList.toggle('is-active', enhanced && i === current);
    });
    if (enhanced) syncHud(current);
    state = 'IDLE';
  }

  function goTo(target, dir) {
    if (state !== 'IDLE' || !enhanced) return;
    target = ((target % N) + N) % N;
    if (target === current) return;
    state = 'ANIMATING';
    var from = current;
    current = target;

    var p;
    if (from === LAST && target === 0 && dir > 0) p = morphToMark(from);
    else if (from === 0 && target === LAST && dir < 0) p = morphFromMark(target);
    else p = swallow(from, target);

    var watchdog = setTimeout(forceFinish, 4000);
    p.then(function () {
      clearTimeout(watchdog);
      setTimeout(function () { if (state === 'ANIMATING') state = 'IDLE'; }, 280);
    });
  }
  function step(dir) { goTo(current + dir, dir); }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state === 'ANIMATING') forceFinish();
  });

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
    } else {
      state = 'IDLE';
      ghosts.concat([block]).forEach(function (el) {
        el.getAnimations().forEach(function (a) { a.cancel(); });
        el.style.opacity = '0';
      });
      docEl.classList.remove('js-enhanced');
      sections.forEach(function (s) {
        resetSection(s);
        s.classList.remove('is-active');
        s.removeAttribute('aria-hidden');
      });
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

  /* ---------- wheel: acceleration gate vs trackpad inertia ---------- */
  var samples = [];
  var lastWheelT = 0;
  var armed = true;
  var WHEEL_THRESHOLD = 28;
  var REARM_GAP = 220;

  window.addEventListener('wheel', function (e) {
    if (!enhanced) return;
    if (e.ctrlKey) return; // pinch-zoom gesture
    e.preventDefault();

    var dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;

    var now = performance.now();
    if (now - lastWheelT > REARM_GAP) {
      armed = true;
      samples.length = 0;
    }
    lastWheelT = now;

    samples.push(Math.abs(dy));
    if (samples.length > 10) samples.shift();

    var prev = samples.slice(0, -1);
    var avgPrev = 0;
    for (var i = 0; i < prev.length; i++) avgPrev += prev[i];
    avgPrev = prev.length ? avgPrev / prev.length : 0;

    var accelerating = Math.abs(dy) >= avgPrev;

    if (state === 'IDLE' && armed && accelerating && Math.abs(dy) > WHEEL_THRESHOLD) {
      armed = false; // one flip per gesture
      step(dy > 0 ? 1 : -1);
    }
  }, { passive: false });

  /* ---------- touch ---------- */
  var touchStart = null;

  window.addEventListener('touchstart', function (e) {
    if (!enhanced || e.touches.length !== 1) { touchStart = null; return; }
    touchStart = { y: e.touches[0].clientY, t: performance.now() };
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    if (!enhanced) return;
    e.preventDefault();
  }, { passive: false });

  window.addEventListener('touchend', function (e) {
    if (!enhanced || !touchStart || state !== 'IDLE') { touchStart = null; return; }
    var dy = touchStart.y - e.changedTouches[0].clientY;
    var dt = Math.max(1, performance.now() - touchStart.t);
    touchStart = null;
    if (Math.abs(dy) > 50 || Math.abs(dy) / dt > 0.35) {
      step(dy > 0 ? 1 : -1);
    }
  });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', function (e) {
    if (!enhanced) return;
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;

    switch (e.key) {
      case 'ArrowDown':
      case 'PageDown':
        e.preventDefault(); step(1); break;
      case ' ':
        e.preventDefault(); step(e.shiftKey ? -1 : 1); break;
      case 'ArrowUp':
      case 'PageUp':
        e.preventDefault(); step(-1); break;
      case 'Home':
        e.preventDefault(); goTo(0, -1); break;
      case 'End':
        e.preventDefault(); goTo(N - 1, 1); break;
    }
  });

  /* console / test hook */
  window.__amy = { step: step, goTo: goTo };

  /* ---------- HUD dots ---------- */
  dots.forEach(function (dot) {
    dot.addEventListener('click', function () {
      var idx = parseInt(dot.dataset.index, 10);
      if (isNaN(idx)) return;
      goTo(idx, idx > current ? 1 : -1);
    });
  });
})();
