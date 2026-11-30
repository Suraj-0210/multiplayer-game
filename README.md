# Neo Paradise Crystal Run

A third-person 3D browser game built with [three.js](https://threejs.org/). Explore the Neo Paradise island (`model.glb`) and collect all 12 glowing crystals before the 3-minute timer runs out.

## Play
Open the GitHub Pages site for this repo, or run it locally:

```bash
npx serve .        # or: python -m http.server 8000
```

Then open http://localhost:8000 (opening `index.html` directly from disk won't work because browsers block loading `model.glb` over `file://`).

## Controls
| Desktop | Mobile |
|---|---|
| WASD / arrows: move | Left joystick: move |
| Mouse: look (click to lock) | Drag right side: look |
| Shift: sprint | RUN button |
| Space: jump | JUMP button |
| Scroll: zoom, Esc: pause | |

## Files
- `index.html`: the whole game (three.js loaded from jsDelivr CDN)
- `model.glb`: the island map
