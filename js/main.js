/* AMY — chapter deck: discrete scroll-driven flipping with infinite loop.
   Progressive enhancement: without this script (or with reduced motion)
   the page is a plain scrolling document. */
(function () {
  'use strict';

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var docEl = document.documentElement;
  var stage = document.getElementById('stage');
  var wiper = document.querySelector('.wiper');
  var live = document.getElementById('chapter-live');
  var hudIndex = document.getElementById('hud-index');
  var hudHint = document.getElementById('hud-hint');
  var dots = Array.prototype.slice.call(document.querySelectorAll('.hud-dot'));
  var sections = Array.prototype.slice.call(document.querySelectorAll('.chapter'));
  var N = sections.length;
  if (!stage || !wiper || N < 2) return;

  var COVER_MS = 500;
  var EXIT_MS = 500;
  var COOLDOWN_MS = 300;

  var current = 0;
  var state = 'IDLE'; // IDLE | ANIMATING

  /* ---------- bootstrap ---------- */
  docEl.classList.add('js-enhanced');
  window.scrollTo(0, 0);

  // deep link: #about etc. selects the starting chapter
  if (location.hash) {
    sections.forEach(function (s, i) {
      if ('#' + s.id === location.hash) current = i;
    });
  }
  sections[current].classList.add('is-active');
  syncChapterState(current);

  /* ---------- helpers ---------- */
  function syncChapterState(index) {
    sections.forEach(function (s, i) {
      s.setAttribute('aria-hidden', i === index ? 'false' : 'true');
    });
    dots.forEach(function (d, i) {
      d.classList.toggle('is-on', i === index);
    });
    if (hudIndex) hudIndex.textContent = index < 10 ? '0' + index : '' + index;
    if (hudHint) hudHint.style.opacity = index === 0 ? '1' : '0.45';
    if (live) live.textContent = sections[index].dataset.title || '';
    if (history.replaceState) {
      history.replaceState(null, '', index === 0 ? '#top' : '#' + sections[index].id);
    }
  }

  function afterTransition(el, fallbackMs) {
    return new Promise(function (resolve) {
      var done = function () {
        clearTimeout(timer);
        el.removeEventListener('transitionend', onEnd);
        resolve();
      };
      var onEnd = function (e) {
        if (e.target === el) done();
      };
      var timer = setTimeout(done, fallbackMs + 80);
      el.addEventListener('transitionend', onEnd);
    });
  }

  function resetWiper() {
    wiper.style.transition = 'none';
    wiper.classList.remove('is-covering', 'is-exiting');
    void wiper.offsetWidth; // flush so the jump back is not animated
    wiper.style.transition = '';
  }

  /* ---------- core transition ---------- */
  function goTo(target, dir) {
    if (state !== 'IDLE') return;
    target = ((target % N) + N) % N;
    if (target === current) return;
    state = 'ANIMATING';

    var from = current;
    var to = target;
    current = to;

    wiper.dataset.dir = dir > 0 ? 'fwd' : 'back';
    sections[from].dataset.going = dir > 0 ? 'fwd' : 'back';
    sections[from].classList.add('is-leaving');

    // COVER: the block slides in and swallows the hero line
    void wiper.offsetWidth;
    wiper.classList.add('is-covering');

    afterTransition(wiper, COVER_MS).then(function () {
      // SWAP: screen fully covered — flip chapters, preset entering states
      sections[from].classList.remove('is-active', 'is-leaving');
      delete sections[from].dataset.going;
      sections[to].classList.add('is-active', 'is-entering');
      syncChapterState(to);
      void sections[to].offsetWidth;

      // REVEAL: the block keeps moving out; content choreographs in
      wiper.classList.remove('is-covering');
      wiper.classList.add('is-exiting');
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          sections[to].classList.remove('is-entering');
        });
      });

      return afterTransition(wiper, EXIT_MS);
    }).then(function () {
      resetWiper();
      setTimeout(function () { state = 'IDLE'; }, COOLDOWN_MS);
    });
  }

  function step(dir) { goTo(current + dir, dir); }

  // watchdog: a lost transitionend can never strand us for long,
  // but if the tab was heavily throttled, recover on visibility.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state === 'ANIMATING') {
      setTimeout(function () {
        if (state === 'ANIMATING') {
          resetWiper();
          sections.forEach(function (s, i) {
            s.classList.remove('is-leaving', 'is-entering');
            s.classList.toggle('is-active', i === current);
          });
          state = 'IDLE';
        }
      }, COVER_MS + EXIT_MS + 200);
    }
  });

  /* ---------- wheel: acceleration gate vs trackpad inertia ---------- */
  var samples = [];
  var lastWheelT = 0;
  var armed = true;
  var WHEEL_THRESHOLD = 28;
  var REARM_GAP = 220;

  window.addEventListener('wheel', function (e) {
    if (e.ctrlKey) return; // pinch-zoom gesture
    e.preventDefault();

    var dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16; // Firefox line mode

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
    if (e.touches.length !== 1) { touchStart = null; return; }
    touchStart = { y: e.touches[0].clientY, t: performance.now() };
  }, { passive: true });

  window.addEventListener('touchmove', function (e) {
    e.preventDefault(); // no rubber-banding
  }, { passive: false });

  window.addEventListener('touchend', function (e) {
    if (!touchStart || state !== 'IDLE') { touchStart = null; return; }
    var dy = touchStart.y - e.changedTouches[0].clientY; // up-swipe => next
    var dt = Math.max(1, performance.now() - touchStart.t);
    touchStart = null;
    if (Math.abs(dy) > 50 || Math.abs(dy) / dt > 0.35) {
      step(dy > 0 ? 1 : -1);
    }
  });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', function (e) {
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

  /* ---------- HUD dots ---------- */
  dots.forEach(function (dot) {
    dot.addEventListener('click', function () {
      var idx = parseInt(dot.dataset.index, 10);
      if (isNaN(idx)) return;
      goTo(idx, idx > current ? 1 : -1);
    });
  });
})();
