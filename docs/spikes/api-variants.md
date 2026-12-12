# Spike: API variants per capability

**Status:** Cutout and retouch selected 2026-12-11, generation, expand and upscale 2026-12-12, live verification open · **Feeds:** B4, B5, B10 · **Roadmap:** §4.3 engine registry

## Question

Which providers Calqo already configures (`src/editor/ai/providerRegistry.ts`:
Gemini, Anthropic, OpenAI-compatible presets including Mistral, custom
endpoints, Apple FM) offer image editing, generation or background removal,
and what are their request/response shapes?

## To record per provider × capability

- Endpoint and model id, checked against the provider's current docs (not
  memory).
- Input: image format/size limits, mask format (alpha PNG? separate image?),
  prompt.
- Output: image format, size, whether it returns a mask or a full image.
- Pricing unit and any data-retention terms that the "what leaves the device"
  notice must state.
- Whether it works from the browser (CORS) or only from desktop.

## Constraints from the roadmap

- Each API call is started by the user, and shows what is sent and to whom.
- Keys stay in the existing AI settings / keychain. The engine registry stores
  only the chosen engine id (`imaging.engines` setting).
- An API engine must produce the same raster op as the local engine (§4.1).

## Results

[Gemini image segmentation](https://ai.google.dev/gemini-api/docs/image-understanding)
uses boxes and polygons. The cutout engine uses the existing Gemini
`streamGenerateContent` adapter with the configured model, a JPEG up to
1024 px on the longest side and a fixed prompt. The panel discloses the
full-image upload. The response is limited to 16 boxes with up to 4096
vertices per polygon. Calqo paints the polygons into a local alpha PNG.
Chrome tests intercepted provider requests and used fixture replies.
Live model quality, service availability, billing and retention remain
unverified.

[OpenAI image edits](https://developers.openai.com/api/reference/resources/images/methods/edit)
uses a multipart POST to `/v1/images/edits` with `gpt-image-2.6-sunburst`, a 1024² PNG
context crop, an equal-sized PNG mask with transparent edit pixels and a
removal instruction or fill prompt. Calqo decodes the base64 PNG and limits
the result to the selection. Chrome used intercepted requests and fixture
replies. Live access, CORS, billing and output quality remain unverified.

[Gemini binary masks](https://docs.cloud.google.com/gemini/platform/models/capabilities/mask-edit-images)
use two inline 1024² PNGs tagged `BASE_IMAGE` and `MASK`. The base image is
opaque. White pixels mark the editable area and black pixels preserve the
surroundings. Calqo composites the result through the original brush strokes.

B10 reuses `gpt-image-2.6-sunburst` for every OpenAI image call:

| Tool | Provider | Endpoint | What is sent |
| --- | --- | --- | --- |
| Generate | OpenAI | `/v1/images/generations` | Description, size |
| Generate | Gemini `gemini-nano-banana-3` | `:generateContent` | Description, ratio, 1K/2K/4K |
| Generate | Custom endpoint | `/images/generations` | Description, size, model name |
| Expand | OpenAI | `/v1/images/edits` | Resized full photo with empty margins, mask, optional description |
| Upscale | OpenAI | `/v1/images/edits` | Full photo, fixed instruction |
| Upscale | Gemini | `:generateContent` | Full photo, fixed instruction |

OpenAI sizes use multiples of 16, at most 3:1 and 655,360–8,294,400 pixels.
Calqo stays below 2560×1440 except for upscaling, because larger sizes are
documented as experimental. Gemini takes the closest listed ratio. Replies must
be inline PNG, JPEG or WebP data. Calqo never fetches a returned URL, and errors
never show the provider's reply. A custom endpoint needs its own image model
name, stored with the engine choice.

These calls were checked against the providers' documentation and intercepted
in Chrome. Live access, CORS, billing, retention and quality are unverified.

## Decision

Offer OpenAI, Gemini and the custom endpoint for generation, OpenAI for expand,
and OpenAI or Gemini for upscale.

Offer OpenAI as an explicit erase option and the only fill engine in B5.
Generation and fill are API-only for 1.0.

Offer Gemini for cutout with an explicit user action. A missing local
pack or an inference failure never initiates a provider request.
