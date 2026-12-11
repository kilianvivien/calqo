# Spike: API variants per capability

**Status:** Open · **Feeds:** B4, B5, B10 · **Roadmap:** §4.3 engine registry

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

_To research._

## Decision

_Pending._
