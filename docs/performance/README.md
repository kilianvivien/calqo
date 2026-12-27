# Performance baseline

Seeded documents and one benchmark runner, used to show whether a change made
Calqo faster. See [phase 1 of the 1.3.0 plan](../plan-1.3.0.md#phase-1--measure-and-clean-up).

The runner lives inside the page (`src/bench/`), so Chrome, Safari, phones and the
packaged Mac app all measure the same steps. It is compiled only by
`vite build --mode bench`. Release builds do not contain it.

## Run it

```bash
pnpm bench:build             # app + fixtures into dist-bench/
pnpm bench                   # quick check, about a minute and a half
pnpm bench --full            # recorded baseline: five cold opens per fixture
pnpm bench poster vectors    # only these fixtures
pnpm bench --core            # Rust core against TypeScript, see core.md
pnpm bench --renderer        # WebGPU prototype against Konva
```

Results go to `bench-results/` as JSON, with the browser, machine and commit.
Run on an otherwise idle machine, on mains power, with no other Chrome windows.
Do not run benchmarks on shared CI runners.

### Compare renderers

`pnpm bench --renderer` compares the [WebGPU prototype](../spikes/gpu-renderer.md) with
Konva: same pictures, speed, memory, a lost GPU, 4K photo adjustments and a tilted card.
It fails when a still board differs, or when Konva had to stand in for the GPU.

For Safari, open `pnpm vite preview --outDir dist-bench`. For the Mac app, build it with
the benchmark front end as described [below](#record-the-official-baseline). Then press
**Compare renderers**. Leave the window in front, on mains power.

On Linux, WebGPU runs on the CPU. The pictures and the memory count, the times do not.

## Fixtures

`scripts/bench/fixtures.mjs` draws every picture from a seed, so there is no
third-party artwork. `dist-bench/bench/manifest.json` records dimensions,
decoded pixels, checksums and the Inter font version.

| Fixture     | Content                                                      | File size |
| ----------- | ------------------------------------------------------------ | --------- |
| `poster`    | 1080 × 1350, 150 layers, two photos                          | 5 MB      |
| `vectors`   | 1920 × 1920, 1,000 vector layers, a third of them paths      | 0.3 MB    |
| `photos`    | Four 24-megapixel photos (96 MP decoded)                     | 102 MB    |
| `animation` | Ten seconds at 30 fps, presets, keyframes and word reveals   | 14 KB     |
| `campaign`  | 30 boards in four locales, 120 PNG files when fully exported | 12 MB     |

Changing a fixture invalidates the baseline: raise `FIXTURE_VERSION`, run
`pnpm bench --update-references` and capture the baseline again.

`references/` holds a 480 px render of each first board. Every run compares
against them and fails when the mean difference is above 3 out of 255. The
committed renders come from Chrome on Linux.

## What the numbers mean

| Value                         | Measured from → to                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| `launchMs`                    | Page navigation → first control painted                                                              |
| `previewMs`                   | File chosen → first frame with every layer on the canvas. Photos can still be placeholders           |
| `editableMs`                  | File chosen → every photo drawn and the canvas accepts a click                                       |
| `*InputToPaint`, `*ToPaint`   | Event or command → first task after the frame that shows it                                          |
| `panFrame`, `zoomFrame`       | Interval between frames while one wheel event arrives per frame                                      |
| `saveMs`, `serializeMs`       | Write to local storage, and build the `.calqo` text                                                  |
| `exportPng`                   | PNG exports one after another, without zipping                                                       |
| `open.stages`                 | Decode, convert, validate and persist totals while opening. Steps can overlap                        |
| `memory.peakResidentBytes`    | Highest total of all browser processes. Shared pages are counted more than once, so compare, not add |
| `memory.retainedDecodedBytes` | Decoded photo bytes still reachable after closing and forcing a collection, one value per cycle      |

Events are sent from script, so time spent in the operating system before the
browser receives an input is not included. Frame values are multiples of the
display's refresh interval.

The stage totals are also in **Diagnostics ▸ Export JSON**. They hold a stage
name, a count and durations, for this session only.

## Record the official baseline

The reference machine is a 24 GB Apple Silicon Mac. Record macOS version, display
scale and power mode next to the JSON file.

1. **Chrome** — `pnpm bench:build`, then
   `pnpm bench --full --headed --chrome "<path to the pinned Chrome>" --out docs/performance/baseline-1.2.1-chrome.json`.
2. **Packaged app** — build with the benchmark front end:

   ```bash
   pnpm bench:build
   node scripts/macos-sdk.mjs --build --features video-toolbox \
     --config '{"build":{"beforeBuildCommand":"","frontendDist":"../dist-bench"}}'
   ```

   Open the app, choose a fixture in the panel at the bottom left and press **Full
   run**. For cold opens, quit and reopen the app, then press **Open once**, five
   times. For launch time, run `date +%s` and `open` together and subtract from
   `usableAtEpochMs`. The page cannot see the time before the web view starts.
   Peak memory comes from Activity Monitor or `footprint`. This build uses the
   same app identifier as Calqo, so use a separate macOS account to keep the
   benchmark away from real projects.

3. **Safari and phone, `poster` only** — run
   `pnpm vite preview --outDir dist-bench --host` and open the address on the
   device. The panel offers the same buttons. A phone uses the mobile layout.

To measure an older commit, note that the runner was added right after 1.2.1.
Commit `0e5591d` has the 1.2.1 editor plus the runner, before any cleanup.

## Results

### Linux container, headless, no GPU

Quick runs on 2026-12-22 with Chrome 159.0.8154.112: the 1.2.1 editor, then the same editor
after the phase 1 cleanup. **This is not the official baseline.** The machine is
shared, draws in software and runs only 20 interactions, and repeated runs differ
by well over 10%, so it cannot show a small change. It shows that the harness
works and that both versions render identical pixels.

|                                  | `poster`  | `vectors` | `photos`    | `animation` | `campaign` |
| -------------------------------- | --------- | --------- | ----------- | ----------- | ---------- |
| Preview, ms                      | 448 / 416 | 428 / 629 | 3812 / 3420 | 189 / 249   | 581 / 647  |
| Editable, ms                     | 546 / 498 | 448 / 637 | 5201 / 4724 | 199 / 258   | 630 / 717  |
| Drag p95, ms                     | 38 / 30   | 54 / 69   | 24 / 26     | 18 / 18     | 18 / 23    |
| Pan frame p95, ms                | 50 / 34   | 100 / 100 | 33 / 50     | 33 / 33     | 33 / 33    |
| Zoom frame p95, ms               | 67 / 50   | 100 / 67  | 50 / 50     | 33 / 33     | 33 / 33    |
| Typing p95, ms                   | 17 / 17   | 20 / 18   | 19 / 18     | 18 / 22     | 18 / 18    |
| Edit p95, ms                     | 78 / 61   | 124 / 117 | 51 / 53     | 49 / 54     | 41 / 57    |
| Undo p95, ms                     | 76 / 66   | 135 / 131 | 48 / 58     | 54 / 53     | 42 / 58    |
| Redo p95, ms                     | 65 / 83   | 130 / 136 | 53 / 56     | 51 / 59     | 51 / 65    |
| PNG exports per minute           | 325 / 328 | 270 / 215 | 36 / 37     | 990 / 773   | 744 / 644  |
| Photo bytes kept after close, MB | 7 / 7     | 0 / 0     | 92 / 92     | 0 / 0       | 7 / 7      |

Worth checking on the reference Mac:

- Undo, redo and ordinary edits cost about the same on every document, and most
  on the 1,000-layer board.
- One photo of each closed document stays in memory: 92 MB for a 24-megapixel
  photo. It does not grow over repeated cycles.

### Cleanup

Release JavaScript went from 5,261,721 to 5,260,700 bytes and CSS from 115,729 to
115,525 bytes, including the new stage timings.

### Instant editing (phase 2)

Same container, quick runs on 2026-12-22, before phase 2 / after it. There is no
GPU here, so drawing takes most of each frame. The reference Mac decides whether
the gates are met. All five reference renders still match exactly.

| p95, ms    | `poster` | `vectors` |
| ---------- | -------- | --------- |
| Drag       | 35 / 35  | 68 / 45   |
| Pan frame  | 50 / 33  | 117 / 50  |
| Zoom frame | 83 / 67  | 83 / 50   |
| Typing     | 17 / 17  | 18 / 17   |
| Edit       | 69 / 60  | 122 / 56  |
| Undo       | 68 / 46  | 124 / 43  |
| Redo       | 80 / 45  | 132 / 45  |

Launch, median of eight loads of the production build, before / after the launch
picture and on-demand loading: first paint 152 / 72 ms, first control 261 / 301
ms. The picture appears sooner, and the controls slightly later because the
app's code is now fetched in a second step.

### Heavy work (phase 4)

Same container, quick runs on 2026-12-23 in headless Chromium 159, before phase 4 /
after it. Both reference renders still match exactly.

|                                  | `photos`      | `campaign`    |
| -------------------------------- | ------------- | ------------- |
| Preview, ms                      | 2,437 / 2,331 | 435 / 409     |
| Editable, ms                     | 3,556 / 2,964 | 476 / 468     |
| PNG exports per minute           | 37 / 38       | 894 / 741     |
| Peak memory of the browser, MB   | 2,200 / 2,604 | 1,425 / 1,457 |
| Photo bytes kept after close, MB | 92 / 6        | 7 / 7         |

These are single runs. The export rate and peak memory vary between runs by more
than 10%, so the lower `campaign` rate and higher `photos` peak are not explained.
Check both on the reference Mac.

### All of 1.3.0 (phase 11)

Same container on 2026-12-24, 1.2.1 / 1.3.0, each with the full run of 120 samples.
Every reference render still matches exactly. There is no GPU here and other work shares
the machine, so this is not the official baseline.

|                                  | `poster`      | `vectors`     | `photos`      | `animation`   | `campaign`    |
| -------------------------------- | ------------- | ------------- | ------------- | ------------- | ------------- |
| Launch, ms                       | 479 / 418     | 491 / 317     | 506 / 352     | 503 / 442     | 479 / 346     |
| Preview, ms                      | 426 / 337     | 496 / 350     | 3,024 / 894   | 166 / 259     | 477 / 319     |
| Editable, ms                     | 526 / 461     | 504 / 464     | 4,426 / 1,615 | 183 / 276     | 521 / 345     |
| Drag p95, ms                     | 33 / 31       | 58 / 26       | 21 / 25       | 17 / 21       | 19 / 20       |
| Pan p95, ms                      | 50 / 33       | 100 / 33      | 33 / 33       | 33 / 33       | 33 / 33       |
| Zoom p95, ms                     | 67 / 50       | 83 / 50       | 50 / 33       | 33 / 33       | 33 / 33       |
| Typing p95, ms                   | 18 / 18       | 17 / 17       | 17 / 18       | 17 / 18       | 18 / 17       |
| Edit p95, ms                     | 72 / 51       | 124 / 54      | 60 / 52       | 52 / 45       | 55 / 46       |
| Undo p95, ms                     | 70 / 46       | 104 / 44      | 56 / 50       | 49 / 45       | 56 / 53       |
| Redo p95, ms                     | 74 / 44       | 122 / 45      | 54 / 47       | 49 / 45       | 50 / 48       |
| Save, ms                         | 47 / 8        | 80 / 12       | 14 / 5        | 20 / 6        | 17 / 7        |
| PNG exports per minute           | 396 / 496     | 341 / 505     | 36 / 32       | 1,156 / 2,110 | 714 / 1,051   |
| Peak memory of the browser, MB   | 1,463 / 1,457 | 1,553 / 1,322 | 2,202 / 2,304 | 1,304 / 1,232 | 2,085 / 1,927 |
| Photo bytes kept after close, MB | 7 / 7         | 0 / 0         | 92 / 6        | 0 / 0         | 7 / 7         |

Launch, preview and editable are single loads, so the two builds were also run in turn
where 1.3.0 looked slower:

- **Opening `animation`** is level: preview 205 / 195 ms, editable 213 / 210 ms, median of
  nine.
- **Exporting `photos`** is about 6% slower: 36.5 / 34.2 per minute, median of five. This is
  not explained. Check it on the reference Mac.
- **Dragging** in the three designs with few layers is 1 to 4 ms slower at p95. The first
  moves of a drag cost the most, because 1.3.0 then prepares the bitmaps it reuses.

What made the difference after phase 4: startup code loads in parallel, web fonts no longer
hold back the first screen, embedded files are decoded natively and stored side by side, and
PNG export draws an artboard once instead of twice. A 720 × 720 GIF of 83 frames went from
3.8 to 1.6 s on four cores with identical bytes. MP4 export did not change.
