# Calqo MCP: known limitations

No known locale-management limitation remains. MCP agents can register and
switch project content locales in the same atomic, undoable operation batch as
their layer edits.

Agents should register every locale they write:

```json
{
  "operations": [
    { "type": "addContentLocale", "locale": "fr", "copyFrom": "en" }
  ]
}
```

`addContentLocale` activates the locale and optionally seeds missing text and
list values from `copyFrom`. `setActiveContentLocale` switches to any locale
already registered in `contentLocales`.

Image-capable agents can use `calqo_insert_image` to add a generated image or
an image they found and fetched from the web. The preferred handoff is an
absolute path to a PNG, JPEG, or WebP file already saved on the machine running
Calqo; this avoids moving image bytes through model context. A base64 data URL
remains available when a local path cannot be shared. Calqo intentionally does
not fetch remote URLs, preventing server-side request forgery and avoiding
forwarded browser cookies or signed-link credentials. Raster input is capped at
10 MiB.

## Features only the user can run

Agents can read and edit masks, adjustments, paths, text effects and blend
modes, resize an artboard to other formats and set up a carousel. These stay in
the app:

- Generating, expanding, upscaling, erasing, filling or cutting out an image
  with Calqo's own tools. They send data to a provider or use a local model, so
  they need a click from the user. Summaries list such edits by kind only.
- Painted subject masks and saved image edits. Agents cannot create them.
- Importing a LUT, and boolean operations between paths.
- Exporting files, including PDF and carousel ZIPs.
- Linked magic-resize variants. `resizeArtboard` creates independent copies.

A batch that names an asset the project does not have, or a clip mask without a
usable sibling source, is refused as a whole.

## Release candidate

Agent drawing remains opt-in on macOS. Removing the editor switches for masks,
paths, resize and AI imaging grants no extra MCP permissions. An agent cannot
install models, inspect credentials, change settings or trigger a paid
request. Reopening a portable file can reconstruct a missing edited image
using its stored inputs. An agent cannot recover a missing original or infer
the provider prompt from the edit history.


## In-app chat preview

The Mac inspector runs one foreground chat. Changing projects stops it.
The private MCP endpoint only accepts calls during the turn for its project.
Chat agents cannot create projects or submit local file paths for image
insertion. Use dataUrl for image imports. Edit approvals expire after 45
seconds. During a turn external calls identifying as the same agent can be
refused to avoid duplicate Calqo connections. Agent-side preapprovals and
user-configured connectors remain in effect. See the [chat verification
notes](calqo-in-app-agent-chat-plan.md) for tested versions and gaps.
