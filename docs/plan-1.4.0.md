# Calqo 1.4.0 · Motion with depth

> **Started 2026-12-27, released 2026-12-30.** Slices 1 to 8 are written. The app builds and
> runs on a Mac, but **most Mac checks below are still open**.

The [roadmap](plan.md#140--motion-with-depth) lists every item of the seven milestones and
its acceptance test. This page has the build order, the status and the technical notes.
The [rules of 1.3.0](plan-1.3.0.md#phases-at-a-glance) still apply to every slice.

## Build order

| Slice | Result | Milestones | Mac part | Status |
| --- | --- | --- | --- | --- |
| [1 · Curves and trackpad](#slice-1--curves-and-trackpad) | Your own curves and springs, and a canvas that feels native | 2, 7 | Color picker, haptics, rotation, menus, awake during exports | Written, Mac checks open |
| [2 · Renderer decision](#slice-2--renderer-decision) | A written decision on WebGPU and a flat 3D card test | 1, 4 | 120 Hz, Low Power Mode, sleep and wake | Konva stays. Mac numbers open |
| [3 · Timeline depth](#slice-3--timeline-depth) | A track per property, more properties, better text reveals | 2 | Trackpad zoom and scroll, snapping you can feel | Written, Mac checks open |
| [4 · Animation themes](#slice-4--animation-themes) | 13 themes without 3D, with Pace and Intensity | 3 | Reduce Motion followed live | Written, Mac check open |
| [5 · Light 3D](#slice-5--light-3d) | Flip, tilt, camera and three 3D themes | 3, 4 | Trackpad camera with haptics | Written, Mac checks open |
| [6 · Scenes and data](#slice-6--scenes-and-data) | Match move, perfect loop, charts and counters | 5 | Paste from Numbers, drop CSV files | Written, Mac checks open |
| [7 · Exports](#slice-7--exports) | A resumable queue and more motion formats | 6 | Transparent video, notifications | Written, Mac checks open |
| [8 · Windows and versions](#slice-8--windows-and-versions) | Several windows, a playback window, named versions | 7 | Dock menu, iPhone photos, VoiceOver | Written, Mac checks open |
| 9 · Release | A tested 1.4.0 | All | Full check on two Macs | Open |

Slice 2 comes before any other work on 3D or rendering, because its answer decides which
effects can ship. Slices 3, 4 and 6 do not depend on it.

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
- [x] Compare a spring’s position in the preview evaluator and decoded MP4 and
      GIF frames, including overshoot and settling. The tolerance is one pixel.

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
      and multi-board exports use it. The editing canvas and both thumbnail views
      share the Konva editing renderer, including the resting face of a card.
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

## Slice 3 · Timeline depth

### Properties

- [x] A layer opens into one row per animated property, in the expanded timeline. The
      closed row stays the simple view, where one diamond holds a whole pose.
- [x] Animate color, gradient, outline color, outline drawing, corners, letter spacing,
      masks, blur and photo adjustments. These tracks work beside effects and keyframes.
- [x] Morph a closed shape into a basic shape or into another shape of the scene. Calqo
      says why when it cannot: a line has no outline, one path is open, the number of
      holes differs, or there are too many points.
- [x] Layers inside a group keep their own motion while the group moves.
- [x] Animate the main component once and every copy plays it. The inspector says so when
      you select a part of a copy.
- [x] Agents can set, delete and remove property keyframes, morph shapes and choose how
      text splits.

The first keyframe of a property starts from the design and holds the new value to the
end. A first keyframe at 0 s returns to the design instead.

### Text

- [x] Reveal by line, word or letter, in text and lists. Emphasis, highlights, outlines,
      kerning and curved text keep their look.
- [x] GIFs reveal text piece by piece, like the preview and MP4. They showed one block
      before.
- [x] Animated web pages reveal styled text too.

### Exports

The preview, MP4, GIF and web page were compared side by side, and match. Two older
differences are fixed: a blur on a flat box was invisible in the preview and in video, and
the same blur was more than twice as strong on a web page.

**Limits** — On a web page, a layer that has to be drawn as pictures, such as a photo with
animated adjustments, plays in at most 48 steps. If its markup would pass 6 MB it stays at
rest, and the export notes say so. The WebGPU prototype leaves scenes with these tracks to
Konva.

### On the Mac

- [x] Pinch the timeline to zoom around the pointer, and scroll it with two fingers.
- [x] A tick when a dragged clip or keyframe snaps to a new target.

**Check on a Mac**

- [ ] Pinch the timeline in the app and in Safari. The time under the pointer stays in
      place and the page itself does not zoom.
- [ ] Scroll it sideways to the end. The app does not go back a page.
- [ ] Drag a clip past the playhead and past another clip. There is one tick for each.
- [ ] Play a scene with a morph, a blur and a letter reveal on a Retina display.

## Slice 4 · Animation themes

### Themes

- [x] Neon, Paper, Kinetic, Retro and Launch join the eight of 1.3.0. The three 3D themes
      came with slice 5.
- [x] They bring effects that also work alone in Animate mode: **Toss**, **Zoom**,
      **Flicker** and **Light sweep**, an easing that moves in steps, and a **Strength**
      for the effects that scale, tilt, dim or blur.
- [x] **Intensity** sits beside **Duration** (the pace). It changes how far things move
      and never how long they take. A gentle setting also calms springs and bounces.
- [x] Correct the role of a layer or keep it still in the dialog. Both are applied with
      the theme, in one undo step. The inspector has them too.
- [x] Typed text and text that arrives word by word take longer for a longer text, in the
      longest language. The dialog runs the reading-time and loop checks on the preview.
- [x] Save the motion of a design as a theme, share it as a `.calqotheme` file, and attach
      one to a brand in **Settings › Brand**. The theme of a brand comes first in the
      dialog.
- [x] Agents can set the pace and the intensity, and keep a layer still.

A layer now says which theme made its motion, with a digest of that motion. Any later edit,
a changed delay included, makes it the user's, and the dialog asks before replacing it.
Projects animated by a theme in 1.3.0 are still recognized.

A flicker never flashes more than three times in a second, however short it is set.

**Limits** — A saved theme keeps entrances, loops and exits. It leaves out keyframes and
property tracks, and the dialog says on how many layers. The WebGPU prototype leaves scenes
with a light sweep to Konva.

### On the Mac

- [x] A preview that plays by itself stops as soon as Reduce Motion is turned on, and
      **Play once** plays it on purpose. This covers the theme and template previews, and
      the hover, stagger and paste previews of Animate mode.

**Check on a Mac**

- [ ] Open the animation themes, then turn on Reduce Motion in System Settings. The preview
      stops without a restart, and starts again when the setting is turned off.

## Slice 5 · Light 3D

### In the editor

- [x] A **3D** section for every top-level layer: a pad to drag, **Turn**, **Lean**, the
      distance of the viewer, the edge it turns around, and **Lay flat**.
- [x] A handle in the middle of a tilted layer on the canvas does the same. Double-click
      it to lay the layer flat. One gesture is one undo.
- [x] Two layers become a card with **Make a card**. The lower one is the back.
      **Turn over** shows it.
- [x] New effects in Animate mode: **Flip**, **Fold**, **Sway**, **Turn** and **Letter
      turn**. Turn, Lean and Depth also have tracks of their own in the timeline.
- [x] One **Camera** per board: Push in, Pull out, Pan and Orbit, or your own start and
      end. Each layer has a **Depth**, and near layers move more than far ones.
- [x] Boards change with **Flip**, **Cube** and **Stack**.
- [x] **Parallax**, **Card deck** and **Showcase** complete the 16 animation themes. A
      theme replaces its own camera and asks before it replaces yours.
- [x] Agents can tilt layers, make cards, and set the camera and the depth.

A camera at rest shows the design exactly as it was drawn, whatever the depths. A layer
that covers the board also covers it while the camera moves.

### Drawing and exports

Konva stays. Each tilted layer is one picture on a WebGL plane, or on a mesh when WebGL is
missing. The [renderer note](spikes/gpu-renderer.md#the-webgl-plane-of-slice-5) has the
measurements.

| Export | Tilted layers |
| --- | --- |
| MP4, GIF, PNG | Same drawing as the canvas |
| Web page | CSS 3D. With reduced motion, the page shows the design at rest |
| SVG | A picture. The export dialog and the inspector say so |
| PDF, Photoshop, Figma | A picture |

A browser test compares video frames with the web page at the start, at 45°, edge-on, at
135°, on the back and at the end of the loop, in English and French. It decodes the MP4
and compares it with the encoder input. It uses a price card,
a tilted photo stack and a camera moving through three depths. Another test decodes the
GIF of each transition, and a third clicks a tilted card where it is seen.

**Limits** — Layers do not cut through each other: the order of the layers panel decides
what is in front. Layers inside a group cannot be tilted on their own.

### More ways to add depth

- **Photo depth** works on a top-level image after Smart cutout or color removal.
  It uses the original photo and the result’s alpha channel. It fills the hole
  from the edges of each row, then fills any missing rows from above and below.
  Both planes have editable tracks. Combined travel is capped initially at 2% of
  photo width or 8% of subject width, whichever is smaller. On busy backgrounds
  the fill can still streak. Undo once to return to the cutout.
- **Extrude text** adds up to 48 px behind the letters. Change depth, angle or
  side color while keeping the text editable. The SVG export repeats the glyphs.
- **Surface** loops once per scene. Fabric wave, Page curl, Light sweep and
  Rack focus use the same WebGL 2 plane in the editor and rendered frames.
  Rack focus sweeps the focal distance through the projected plane. Tilt a photo
  to bring its near and far edges into focus at different times.
  Without WebGL 2 the layer stays visible without the effect. HTML warns and uses
  a still image of the surface, retaining the layer’s transform animation.
- **Board mockup** in Artboard settings places a snapshot of another board in a
  tilted phone or poster. A phone crops to fill the screen. A poster shows the
  whole design. The snapshot uses the current content language and does not
  update when the original changes. Its frame and picture are separate layers.

### On the Mac

- [x] Two fingers on the tilt handle, on the pad or on the camera pads turn the layer or
      the camera. There is a tick when it lies flat.

**Check on a Mac**

- [ ] Tilt a card with two fingers on the trackpad, on the canvas handle and on the pad.
      It follows the fingers and ticks once when it lies flat.
- [ ] Two fingers beside the handle still move the canvas.
- [ ] Play **Showcase** on a design with ten layers. It stays smooth, and text stays sharp.
- [ ] Export it as MP4 and compare it with the preview.

## Slice 6 · Scenes and data

### Charts

- [x] A chart is a layer with a small table: columns, bars, a line, a pie, a donut,
      progress bars, a counter or a countdown. At most 24 rows and 6 series.
- [x] Add one from the elements button, the Insert menu, the command palette or the phone.
      It takes the font and the colors of the board, and design themes restyle it.
- [x] Edit the table in the inspector, or paste cells over it. Labels have a text per
      content language and are part of translation.
- [x] Numbers are written the way of each language: `€1,250.50` in English, `1 250,50 €`
      in French. A counter that is too long gets smaller. It never breaks.
- [x] The **Grow** entrance makes bars grow and numbers count up. A countdown runs for its
      real seconds when the scene is long enough. Animation themes use it for charts.
- [x] Preflight checks missing labels, contrast and the edges of the board.
- [x] Agents can add and edit charts.

A chart is drawn as ordinary shapes and text, so every export has it. SVG, PDF, Photoshop
and Figma get the separate shapes. A web page shows the growth in steps.

### Scenes and loops

- [x] **Match move** between two scenes. A layer is shared when it is a linked variant,
      the same component, the same content or the same name, in that order. It moves, turns,
      scales and changes color. Two different looks crossfade on the way. The scene list
      says which layers move.
- [x] **Perfect loop** in the timeline bar, with a preview on the board before anything
      changes. The motion goes back to its first pose, or the last moments fade into the
      first frame.
- [x] A resized board travels in proportion. **Other formats** copies the motion of a board
      to the same layers on other boards, and gives a scene more time when a language needs
      it to read.

A browser test compares the frames on both sides of a match move, and the last frame of a
looping clip with its first.

**Limits**

- A match move becomes a fade when one of the boards has its camera away from rest at the
  cut. Layers tilted in space fade.
- Layers inside a group move with the group.
- The match move is in MP4 and GIF exports. There is no live preview of a clip with several
  scenes yet, as for the other transitions.
- A web page plays once, so it has no loop fade.
- All content languages share one scene time, so the slowest language sets it.

### On the Mac

- [x] Paste a range from Numbers or Excel. A copied range also holds a picture of the
      cells. Calqo takes the numbers.
- [x] Drop a CSV or TSV file from Finder on the board. The chart appears where it lands.
- [x] **Chart** and **Counter** in the Insert menu.

**Check on a Mac**

- [ ] Copy a range with headers in Numbers, then in Excel, and paste it on a board. A chart
      appears with the right numbers, in English and in French.
- [ ] Paste a range over the table of a chart in the inspector.
- [ ] Drop a CSV exported by Numbers and one saved by Excel on the board.
- [ ] Copy ordinary text and a picture. They still paste as text and as a picture.
- [ ] Export a clip with a match move and a loop as MP4, and play it on repeat in
      QuickTime.

## Slice 7 · Exports

### The queue

- [x] Choose several formats at once, this board, all animated boards or the whole clip,
      and one or all languages. Each combination is one file.
- [x] The files are drawn one after another while you work. Pause, go on, try a failed
      file again, or remove one.
- [x] Finished files show their real size before you save them. Save one, or all in a ZIP
      with a folder per language.
- [x] Quit in the middle and reopen: finished files are still there, and the queue waits
      for **Resume**. Only the file that was being drawn starts again.
- [x] The queue draws the project as it was when you asked. A file fails with a reason
      when one of its images was deleted since.

Files stay on this device, in the storage of the app, and are not part of a backup. Saved
files leave at the next start. When the disk is full, the queue goes on in memory and a
restart loses it.

### Formats

- [x] **GIF** colors are mixed with a fixed pattern where the palette has no close match,
      and a frame holds only what changed. The length of the clip is now exact.
- [x] **Animated WebP**, up to 1080 px, 30 images per second and 30 seconds.
- [x] **Animated PNG** with exact colors, up to 720 px, 20 images per second and 15
      seconds.
- [x] WebP and APNG can leave out the background.

The encoders add no dependency and no download: the browser compresses the pictures and
Calqo writes the files. On a moving title over a gradient (540 px, 15 frames, Chromium on
Linux), the GIF went from 471 KB to 116 KB and its mean color error from 2.2 to 0.8 out of
255, and it took no longer. A browser test decodes every format and compares each frame
with what was drawn.

**Limits**

- Safari and the Mac app cannot write WebP. The button says so and suggests APNG.
- A whole clip always has a background, because its transitions need one.
- A paused file starts again from its first frame when you resume.
- HTML stays in the export of Design mode, outside the queue.
- [Lottie is not in 1.4.0](spikes/lottie.md).

### On a phone

- [x] **Animate** in the toolbar plays and scrubs the board. Effects, animation themes and
      all motion formats are there. The timeline stays on larger screens.

### On the Mac

- [x] **HEVC** with transparency and **ProRes 4444**, in a `.mov` file, with the system
      encoder. Boards only.
- [x] **Show in Finder** next to each saved file.
- [x] A notification when an export of more than 15 seconds ends while you are in another
      app. macOS asks for permission during the first long export. If you refuse, or if
      macOS does not allow it for this signature, the Dock icon bounces once.

**Check on a Mac**

- [ ] Export a board as HEVC and as ProRes 4444. Put each over a photo in two other apps,
      such as Final Cut Pro, Keynote or DaVinci Resolve. The edges of text and shadows have
      no dark or light line.
- [ ] Try HEVC on an Intel Mac. It exports, or fails with a message.
- [ ] Start a long export, switch to another app and wait. A notification appears once,
      from the ad-hoc signed app.
- [ ] Refuse notifications, and repeat. The Dock icon bounces.
- [ ] Time an export with Calqo in front, then hidden behind another window.
- [ ] Quit during an export, reopen and resume. Then save, and show the file in Finder.

## Slice 8 · Windows and versions

### Windows

- [x] **New Window** (⇧⌘N on the Mac) and **Move Tab to New Window**. A moved tab keeps its
      undo history, its file and its mode. Windows come back after a restart.
- [x] A project, and a file on disk, belongs to one window. Opening it elsewhere brings
      that window to the front. The lock ends with its window, also after a crash.
- [x] Theme, language and settings are the same in every window.
- [x] **Playback Window** shows the board or the whole clip alone, follows the editor's
      playhead, and loops by itself when the editor rests. Space, F and Esc work in it.

It all works between browser tabs too. A browser without Web Locks keeps one window.

### Versions

- [x] **File ▸ Versions…** saves a version with a name and a preview, and shows it next to
      the present, board by board.
- [x] **Restore** first saves the present as a version. It can also be undone.
- [x] Backups contain versions and their images. When a project with its versions is too
      large for one backup file, the backup says which versions it left out.

Versions stay on this device: a `.calqo` file has the project alone.

### Keyboard and VoiceOver

- [x] **Timeline**: Tab stops once. ↑ and ↓ change layer, ⌥← and ⌥→ go along the row, Enter
      selects, ← and → move. The focus stays on a keyframe that moves, and the result is
      announced.
- [x] The curve handles and the tilt pad say both of their values. Delete lays a tilted
      layer flat.
- [x] Tabs work with the arrow keys, F2 and Delete. The page tells the screen reader its
      language, so French is read with a French voice.

Only the timeline, the curve editor, the 3D controls and the tabs were reviewed. The rest
of the app has not been gone through yet.

### On the Mac

- [x] Menus act on the window in front. Quit asks each window with unsaved files in turn.
- [x] An agent stays with the window it started in. An external agent stays with the window
      that was in front at its first call.
- [x] The playback window opens on another display when there is one.
- [x] The **Dock icon's menu** has New, New Window, Open Recent and the exports that are not
      finished.
- [x] **Insert ▸ Import from iPhone or iPad** is the system's own item: a photo or a scan
      goes on the active board.

**Check on a Mac**

- [x] Resize and move the main window, then quit or close it and reopen. It comes back with
      the same size and place, also after zoom and full screen (2026-12-30).
- [ ] Open three windows, move them, quit and reopen. They come back in place.
- [ ] Edit linked files in two windows and quit. Each window asks. Cancel keeps both.
- [ ] Close a window other than the last. Its projects stay in the project list.
- [ ] Connect a second display and open the playback window. Try full screen and Esc.
- [ ] Use every item of the Dock icon's menu, also during an export.
- [ ] Take a photo and scan a document with an iPhone. Both appear on the board.
- [ ] Switch the language, then check that the iPhone item is still there, once.
- [ ] Start a chat with an agent in two windows. Each edits its own project.
- [ ] With VoiceOver and no mouse, move a keyframe, change a curve and tilt a layer.
