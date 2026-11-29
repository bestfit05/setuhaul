# Scenario video source

How `submission/setuhaul-scenarios.mp4` was made, so it can be re-recorded after any change:

1. `node record.mjs out` drives the live Demo studio in headless Chrome over CDP, plays the five scenarios, and saves screencast frames and captions to `out/`.
2. `node compose.mjs out` plays the frames back on a canvas, adds title cards and captions, speeds up waits for the AI, and records an MP4 with the browser's MediaRecorder.
3. `python3 fixdur.py setuhaul-scenarios.mp4 fixed.mp4` writes the real duration into the browser's fragmented MP4, so players can show the length and seek.

Needs Node 22+ and Google Chrome. Set `BASE=http://localhost:3000` to record a local server instead.
