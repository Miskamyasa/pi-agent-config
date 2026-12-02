# gen-image

An image-only provider extension for OpenAI-compatible image-generation
endpoints with configurable providers. It does not register chat models or a
separate generation tool.

## Configuration

Edit `<agentDir>/extensions/gen-image/config.json`:

```json
{
  "my-provider": {
    "apiUrl": "https://example.com/v1",
    "apiKey": "$SECRET_KEY",
    "models": ["image-model-id"]
  }
}
```

- Provider names contain letters, numbers, hyphens, or underscores, and start
  with a letter or number.
- `apiUrl` is the HTTP(S) API base URL, including `/v1` when required. Requests
  go to `<apiUrl>/images/generations`. Do not put credentials, query parameters,
  or a fragment in the URL.
- `apiKey` must be an environment reference: `$SECRET_KEY` or `${SECRET_KEY}`.
  Pi resolves it for authentication. Export the variable in the environment
  that starts pi. Do not put a literal secret in this file.
- `models` lists exact upstream model IDs, including any provider prefixes.
  There are no hardcoded model names or automatic discovery.
- A provider named `my-provider` registers as `gen-image-my-provider`. This
  prevents it from replacing an existing chat provider with the same name.

The included config is empty. Add a provider entry before generating images.

Config loads at startup and on `/reload`. A missing or empty file registers
nothing. Invalid JSON or an unreadable file produces one warning. Invalid
provider entries are skipped with one warning; valid entries still register.
A missing environment key leaves that provider's models unavailable.

## Usage

Reload pi after changing the extension or config. Image models do not appear
in `/model`; do not add them to `enabledModels`, which selects chat models.
Use codemode to list available models:

```js
text(await models.getAvailableOfType("image", "gen-image-my-provider"));
```

Generate an image:

```js
const painter = await models.getModelOfType(
  "image", "gen-image-my-provider", "image-model-id",
);
if (!painter) return "Image model not found.";
const result = await models.generateImages(painter, {
  input: [{ type: "text", text: "A puppy on a grassy lawn, photorealistic" }],
});
if (result.stopReason !== "stop") return result.errorMessage;
for (const block of result.output) {
  if (block.type === "image") image(block);
  else text(block.text);
}
```

## Endpoint contract and limits

- Sends a JSON body with `model` and `prompt`, using bearer authentication.
- Accepts base64 images in `data[].b64_json` or HTTP(S) image URLs in
  `data[].url`. Base64 takes priority when both fields exist. URL downloads
  omit provider credentials, honor cancellation and timeout, and are limited
  to 30 MiB per image. No temporary files are created by the handler.
- Base64 images default to PNG; `output_format` can declare `png`, `jpeg`, or
  `webp`. URL downloads require a PNG, JPEG, or WebP `Content-Type`.
- Supports text-to-image generation only. Image editing and explicit `size`
  or `aspectRatio` options return an error. The endpoint chooses defaults.
- Reports token usage when provided. Cost is zero because this config does
  not declare prices; this does not mean the upstream request is free.
- Honors cancellation, request timeout, custom fetch, headers, and payload and
  response callbacks. The handler does not retry failed requests.
- HTTP errors report status only, not the response body, to avoid exposing
  provider payloads or secrets.
