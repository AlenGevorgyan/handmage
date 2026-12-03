# Handmage

A browser spellcasting sandbox you play with your bare hand and a webcam. Pinch, trace a shape, release, and watch the twilight valley react.

**[▶ Play it in your browser](https://alengevorgyan.github.io/handmage/)**

## Spells

| Key | Spell | What it does |
|-----|-------|--------------|
| 1 | Fireball | Explodes and sets trees alight |
| 2 | Frost | Freezes the area and raises ice crystals |
| 3 | Gust | A wall of wind along your stroke |
| 4 | Bloom | Grows trees where you draw |
| 5 | Sunfall | Calls down a pillar of light |
| 6 | Void | Pulls everything in, then bursts |
| 7 | Tempest | A tornado that travels along your stroke |
| 8 | Levitate | Lifts the ground's contents, then slams them |
| 9 | Rift | Slices structures, trees and hills along your line |

## Run it

There is no build step. Serve the folder with any static server:

```bash
python -m http.server 8765 --bind 127.0.0.1
```

Open <http://localhost:8765> and choose webcam or mouse.

An internet connection is needed: three.js, MediaPipe, the hand-tracking model and the fonts load from public CDNs.

The webcam only works on `localhost` or over HTTPS (GitHub Pages is fine).

## Controls

| Input | Action |
|-------|--------|
| Pinch thumb and index (or hold the mouse button) | Start a spell |
| Move while pinching | Shape it |
| Release | Cast |
| 1-9 or mouse wheel | Choose a spell |
| R | Reset the world |
| M | Switch mouse / webcam |
| H | Hide the camera preview |

## Privacy

Hand tracking runs in your browser. Camera frames are not uploaded.

## How it is built

- Rendering: [three.js](https://threejs.org/)
- Hand tracking: [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
- Custom rigid-body physics, mesh slicing and structural collapse (`src/physics.js`, `src/slicer.js`, `src/destruct.js`)
- All sound effects are synthesised with WebAudio (`src/audio.js`)
- All models and textures are generated in code

## Credits

Inspired by a short video of a hand-tracked spellcasting demo. All code here was written for this project.

## License

[MIT](LICENSE)
