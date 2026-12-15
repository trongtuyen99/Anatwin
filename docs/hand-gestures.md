# How do I run MediaPipe hand gestures next to a WebGL scene without hurting the frame rate?

**Short answer:** run the MediaPipe Gesture Recognizer in a module Web Worker, send it `ImageBitmap`s with only one frame in flight, and keep the gesture logic a pure state machine on the main thread. On an RTX A5000 laptop the 3D view stays at 60 FPS (vsync) with tracking on. The weak point is the model itself: ~10 recognitions per second at ~77 ms on the CPU delegate.

Code: [`app/src/gesture/`](../app/src/gesture/), tests in [`engine.test.ts`](../app/src/gesture/engine.test.ts).

## Pipeline

```
webcam 960×540 ──► createImageBitmap ──► worker: GestureRecognizer.recognizeForVideo
                       (skip if busy)            21 landmarks + label per hand
                                                     │
main thread: GestureEngine (pure) ◄──────────────────┘
   G0 two fists held 1 s → lock / unlock
   G1 one-hand pinch + drag → rotate (inertia on release)
   G2 two-hand pinch → zoom
         │
         ▼
   camera.orbitBy / zoomBy + 2D neon-hand overlay
```

## Decisions that mattered

- **One frame in flight.** If the model is slow, frames are dropped instead of queued, so latency stays bounded instead of growing.
- **Normalise by palm size.** Pinch is thumb–index distance divided by wrist–middle-knuckle distance, with separate enter (0.28) and exit (0.42) thresholds so it does not flicker. The two-hand zoom distance is normalised the same way, so it works near and far from the camera.
- **Ignore one-hand gestures while two hands are visible.** Otherwise the first hand of a two-hand gesture fires a one-hand gesture before the second hand is in view.
- **A dead zone before rotating.** A quick pinch-and-release must not nudge the model.
- **One Euro filter** on the pinch point and the zoom distance: steady at rest, low lag when moving.
- **Lock by default, auto-lock after 30 s without hands.** People talk with their hands in front of a demo screen.

## Measured (RTX A5000 laptop, Chrome, 1080p)

| | |
|---|---|
| 3D view with tracking on | 60 FPS (vsync) |
| Recognizer, CPU delegate in a worker | ~10 fps, ~77 ms per frame |
| Capture → gesture applied | ~78 ms |
| GPU delegate inside the worker | did not produce results in my setup |

At 10 Hz the rotation follows the hand but not smoothly. Next things to try: the GPU delegate on the main thread with an `OffscreenCanvas`, a smaller input (640×360), or the Hand Landmarker alone with custom gesture rules.

## Test without a hand

The state machine takes landmark arrays and timestamps and returns events, so it is unit-tested with synthetic hands (`npm test`). In the browser, Chrome's `--use-file-for-fake-video-capture=hand.y4m` feeds a recorded clip as the webcam.
