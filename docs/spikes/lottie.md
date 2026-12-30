# Lottie export

> **Decision, December 2026: not in 1.4.0.** Animated WebP and APNG cover the case people
> ask Lottie for, a light animation on a website, and they look the same as the design.

This is a reading of the Lottie format against the Calqo motion model. Nothing was built.

## What would survive

| Calqo | In Lottie |
| --- | --- |
| Position, scale, rotation and opacity | Yes |
| Easing curves | Yes. Springs become many keyframes |
| Rectangles, ellipses, lines and paths with a flat color or a gradient | Yes |
| Trimmed strokes that draw themselves | Yes |
| Photos | Yes, as embedded files. They make up most of the size |
| Text | Only as outlines. Otherwise the player needs the same font |
| Text reveals by line, word or letter | Only with one layer per part |
| Blur, shadows and photo filters | Not in every player |
| Tilt, camera and depth | No. Players on phones and on the web differ |
| Charts and counters | Bars yes. A counter needs one layer per number |

## Why not now

- Most animation themes use text reveals, and the 3D themes use tilt. Few finished posts
  would survive whole.
- Players differ, so an export needs a check in at least three of them.
- Outlined text cannot be edited or read aloud.

## If it comes back

Offer it for boards that hold only the rows marked "Yes", name each layer that stands in
the way, and compare the frames of a Lottie player with the MP4 in a test.
