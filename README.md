# AMY — Personal Homepage

Single-page portfolio for **Liu Qibaiyue (Amy)** — Sales Consultant (SAP), Singapore.

Swiss-graphic × tech: icy light ground, fine grid, ink stroke logotype, lily-magenta accent.
Scroll flips full-viewport chapters (`Intro → About → Work → Study → Hello`) with a wipe
transition that swallows the hero line; the deck loops infinitely.

## Stack

Plain HTML + CSS + vanilla JS. No build step, no dependencies.

```
index.html        chapters, inline AMY logotype (SVG), wipe layer, HUD
css/style.css     tokens, layout, transition choreography, responsive, reduced-motion
js/main.js        chapter state machine, wheel/touch/keyboard gating
assets/fonts/     self-hosted Archivo (variable) + IBM Plex Mono
```

Progressive enhancement: without JS (or with `prefers-reduced-motion`) the page is a
normal scrolling document.

## Local preview

```
python -m http.server 8741
# open http://localhost:8741
```

## Deploy to GitHub Pages

1. Create a GitHub repository and push this folder:
   ```
   git remote add origin https://github.com/<user>/<repo>.git
   git push -u origin main
   ```
2. Repo **Settings → Pages → Build and deployment**: Source = *Deploy from a branch*,
   Branch = `main` / `/ (root)`.
3. Visit `https://<user>.github.io/<repo>/`.

All asset paths are relative, so project-subpath hosting works out of the box.
`.nojekyll` keeps GitHub from running the site through Jekyll.
