# Calqo 1.4.0 · Motion with depth

> **Started 2026-12-27.** Slices 1 and 2 are written. The parts that need a Mac have been
> type-checked against the macOS SDK bindings on Linux, but **have not run on a Mac yet**.

The [roadmap](plan.md#140--motion-with-depth) lists every item of the seven milestones and
its acceptance test. This page has the build order, the status and the technical notes.
The [rules of 1.3.0](plan-1.3.0.md#phases-at-a-glance) still apply to every slice.

## Build order

| Slice | Result | Milestones | Mac part | Status |
| --- | --- | --- | --- | --- |
| [1 · Curves and trackpad](#slice-1--curves-and-trackpad) | Your own curves and springs, and a canvas that feels native | 2, 7 | Color picker, haptics, rotation, menus, awake during exports | Written, Mac checks open |
| [2 · Renderer decision](#slice-2--renderer-decision) | A written decision on WebGPU and a flat 3D card test | 1, 4 | 120 Hz, Low Power Mode, sleep and wake | Konva stays. Mac numbers open |
| 3 · Timeline depth | A track per property, more properties, better text reveals | 2 | Trackpad zoom and scroll, snapping you can feel | Next |
| 4 · Animation themes | 13 themes without 3D, with Pace and Intensity | 3 | Reduce Motion followed live | Open |
| 5 · Light 3D | Flip, tilt, camera and three 3D themes | 3, 4 | Trackpad camera with haptics | Needs 2 |
| 6 · Scenes and data | Match move, perfect loop, charts and counters | 5 | Paste from Numbers, drop CSV files | Open |
| 7 · Exports | A resumable queue and more motion formats | 6 | Transparent video, notifications | Open |
| 8 · Windows and versions | Several windows, a playback window, named versions | 7 | Dock menu, iPhone photos, VoiceOver | Open |
| 9 · Release | A tested 1.4.0 | All | Full check on two Macs | Open |

Slice 2 comes before any other work on 3D or rendering, because its answer decides which
effects can ship. Slices 3, 4 and 6 do not depend on it.

**Found on the way, for slice 3** — A GIF reveals a headline as one block, while the
preview and MP4 reveal it word by word or letter by letter.

## Slice 1 · Curves and trackpad

### Curves and springs

- [x] An easing is a name, a curve or a spring, for presets and keyframes:

  ```json
  { "type": "bezier", "x1": 0.2, "y1": 0, "x2": 0, "y2": 1 }
  { "type": "spring", "bounce": 0.3 }
  ```

- [x] Shape a curve with two handles, or a spring with one Bounce slider, in the easing
      menu. The arrow keys move a handle. Each change is one undo.
- [x] Preview, MP4, GIF and animated HTML need no work of their own, because they all
      sample the same evaluator.
- [x] Agents can write both. The MCP contract and guide describe them.
- [ ] Compare the preview with decoded MP4 and GIF frames for a lively spring.

**Schema v4** — Every v3 project is already valid, so the migration only changes the
version number. 1.3 cannot open a project saved by 1.4 and says that it comes from a newer
Calqo. The release notes must ask people to back up first. The manifest of the animation
package moves to version 2 for the same reason.

**Spring** — It has no stiffness or mass. The duration of the preset or keyframe sets its
speed, so the timeline always shows when it stops. Bounce ends at 0.8, because a livelier
spring would still be moving at that point.

### On the Mac

| What | How | On the web |
| --- | --- | --- |
| Pick a color anywhere on screen | `NSColorSampler`, without the screen recording permission | Chrome and Edge do the same. Safari picks from the canvas |
| A tick when a layer snaps, or turns onto a multiple of 45° | `NSHapticFeedbackManager` | Not available |
| Turn the selected layer with two fingers | WebKit gesture events | Works in Safari |
| **Animate** and **Play or Pause Animation** in the View menu | Same commands as the app menu and <kbd>⌘K</kbd> | Both are in the app menu |
| Full speed and no idle sleep during an export | `NSProcessInfo` activity | Not available |

One trackpad gesture either zooms or turns. It is decided by the first clear movement, 4%
of zoom or 6° of rotation. With nothing to rotate, zoom starts at once, as in 1.3.

**Check on a Mac**

- [ ] Pick a color from another app and from a second display, then cancel with Escape.
      The color menu stays open and the color matches Digital Color Meter in sRGB.
- [ ] Drag a layer across guides. There is one tick per guide, and none when haptic
      feedback is off in System Settings.
- [ ] Turn a photo, an ellipse, a text and an animated layer with two fingers. They
      follow the direction of the fingers, and zoom does not feel later than before.
- [ ] Open the View menu in Design and in Animate, in English and French.
- [ ] Start a long MP4, cover Calqo with another window and leave the Mac idle. The
      export keeps its speed, and `pmset -g assertions` lists Calqo until it ends.

## Slice 2 · Renderer decision

**Konva stays the renderer.** WebGPU may draw tilted layers and live photo adjustments,
if it proves fast enough on a Mac. The [renderer spike](spikes/gpu-renderer.md) has the
measurements, the reasons and the list of checks for a Mac.

- [x] One renderer interface for layer moves, drawing, clicks and frame capture. MP4, GIF
      and multi-board exports use it. The editing canvas still uses Konva directly.
- [x] A WebGPU prototype behind a hidden switch. Release builds do not contain it.
- [x] Compare both with one command, `pnpm bench --renderer`, or one button in the
      benchmark build of the Mac app.
- [x] Draw a tilted card with WebGPU and with a mesh on the ordinary canvas.
- [x] Previews play at 30 frames per second in Low Power Mode and when the Mac runs hot.
      Exports keep their speed and quality.
- [ ] Run the checks on a Mac, then finish the decision for photo adjustments and tilted
      layers.
- [ ] Turn on Low Power Mode while a preview plays. It slows to 30 frames per second, and
      speeds up again when the mode is turned off.
