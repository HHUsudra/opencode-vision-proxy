# opencode-vision-proxy

English | [简体中文](./README.zh-CN.md)

An [OpenCode](https://opencode.ai) plugin that gives **text-only models** the ability to "see" images by routing vision tasks to a **separate vision-capable model** — without interrupting your development workflow.

## The Problem

When you use a text-only model (e.g. DeepSeek, GLM) as your primary coding model in OpenCode, pasting an image results in:

> `ERROR: Cannot read "clipboard" (this model does not support image input)`

Your only options are to switch to a vision model (losing your coding model's strength) or manually save and describe the image yourself.

## How It Works

```
User pastes image
  ↓
Hook intercepts → saves image to temp file → replaces with text instruction
  ↓
Text model receives "call analyze_image with /tmp/xxx.png"
  ↓
Text model calls analyze_image tool
  ↓
analyze_image reads image → calls vision model API → returns description
  ↓
Text model gets description → continues coding (no interruption)
```

The text model never sees the raw image. It receives a natural-language instruction to call the `analyze_image` tool, which internally forwards the image to a configured vision model (e.g. GPT-5.4) and returns the text description.

## Features

- **Automatic interception** — pasted images (clipboard), local files, and remote URLs are all handled
- **Transparent to the text model** — images become tool-call instructions, the model just calls `analyze_image`
- **Vision model as a service** — your coding model stays as-is; only image analysis is delegated
- **Skip vision models** — when the current model IS the configured vision model, interception is skipped (it has native vision)
- **Config-driven** — reads API credentials from your existing `opencode.json`, no duplicate secrets
- **Temp file cleanup** — temporary images are deleted when the session ends

## Prerequisites

1. A vision-capable model accessible via an OpenAI-compatible API (already configured in `opencode.json`)
2. OpenCode CLI installed

## Installation

### Option A: Via Agent Command (Recommended)

Paste the following prompt directly into your OpenCode session — your agent will handle the entire installation automatically:

> Install the opencode-vision-proxy plugin. Steps:
> 1. Clone https://github.com/yourname/opencode-vision-proxy.git into `~/.config/opencode/plugins/opencode-vision-proxy`
> 2. Run `npm install --omit=dev` inside that directory
> 3. Add the plugin folder path to the `plugin` array in `~/.config/opencode/opencode.json`
> 4. Create `~/.config/opencode/opencode-vision-proxy.json` with `{"visionProvider": "<your-provider-id>", "visionModel": "<your-vision-model-id>"}`. The provider must already have `apiKey` and `baseURL` configured in `opencode.json`.
> 5. Restart OpenCode.

Replace `<your-provider-id>` and `<your-vision-model-id>` with your actual values before sending.

### Option B: From local directory (manual)

1. Clone or download this repository:

   ```bash
   git clone https://github.com/yourname/opencode-vision-proxy.git
   ```

2. Install dependencies:

   ```bash
   cd opencode-vision-proxy
   npm install --omit=dev
   ```

3. Add the absolute path to the `plugin` array in your `opencode.json`:

   ```json
   {
     "$schema": "https://opencode.ai/config.json",
     "plugin": [
       "/absolute/path/to/opencode-vision-proxy"
     ],
     "provider": {
       "yourprovider": {
         "models": {
           "gpt-5.4": { "name": "gpt-5.4" }
         },
         "npm": "@ai-sdk/openai-compatible",
         "options": {
           "apiKey": "sk-your-api-key",
           "baseURL": "http://your-api-host/v1"
         }
       }
     }
   }
   ```

4. Restart OpenCode.

### Option C: Global plugin directory

Place the folder in `~/.config/opencode/plugins/opencode-vision-proxy` and install dependencies there. It will be auto-loaded on startup.

## Configuration

Create `~/.config/opencode/opencode-vision-proxy.json`:

```json
{
  "visionProvider": "dogapi",
  "visionModel": "gpt-5.4"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `visionProvider` | string | Yes | Provider ID in `opencode.json` whose API will be used for vision calls |
| `visionModel` | string | Yes | Model ID under that provider to call for image analysis |

The plugin reads `apiKey` and `baseURL` from the matching `provider` entry in `opencode.json` — no need to duplicate credentials.

### Project-level config

You can also place `opencode-vision-proxy.json` in `.opencode/` at your project root. Project config **overrides** user-level config.

## Usage

### Automatic (pasted images)

1. Select a text-only model in OpenCode (e.g. DeepSeek, GLM)
2. Paste an image (`Ctrl+V` / `Cmd+V`)
3. Ask your question — the plugin intercepts the image and instructs the model to call `analyze_image`

### Manual (file paths)

Tell the model directly:

> "Analyze the image at C:\screenshots\error.png"

The model will call `analyze_image` with the file path.

### With vision model as primary

When you switch to the configured vision model (e.g. `dogapi/gpt-5.4`), the plugin **skips interception** — the model handles images natively.

## Supported Image Formats

| Format | MIME Type |
|--------|-----------|
| PNG | `image/png` |
| JPEG | `image/jpeg` |
| WebP | `image/webp` |
| GIF | `image/gif` |

## URL Schemes Handled

| Scheme | Behavior |
|--------|----------|
| `file://` | Uses the local path directly |
| `data:` (base64) | Decodes and saves to a temp file |
| `http(s)://` | Passes the URL to the vision API directly |

## How Interception Works

The plugin hooks into OpenCode's `experimental.chat.messages.transform` event. When the last user message contains image `FilePart`s:

1. Checks if the current model is the vision model → **skip** if yes
2. Extracts all image parts
3. Saves `data:` URLs to temp files; uses existing paths for `file://`; passes through `http(s)://`
4. Removes image parts from the message
5. Injects a text instruction: *"The user shared N image(s) saved at ... Use the `analyze_image` tool to analyze them."*
6. The text model naturally calls `analyze_image`
7. On session end, temp files are cleaned up

## The `analyze_image` Tool

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `filePath` | string | Yes | Absolute path to image, or HTTP(S) URL |
| `question` | string | No | Question about the image. Defaults to "Describe this image in detail." |

Returns: text description from the vision model.

## Development

```bash
# Install dependencies
npm install

# Run tests (requires valid API config)
node test.mjs
```

## License

MIT
