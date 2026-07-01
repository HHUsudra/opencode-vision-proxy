import { tool } from "@opencode-ai/plugin";
import { tmpdir, homedir } from "node:os";
import path from "node:path";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";

const PLUGIN_NAME = "opencode-vision-proxy";
const CONFIG_FILENAME = "opencode-vision-proxy.json";
const TEMP_DIR_NAME = "opencode-vision-proxy";
const OPENCODE_CONFIG_PATH = path.join(homedir(), ".config", "opencode", "opencode.json");

const SUPPORTED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

const MIME_TO_EXTENSION = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

let pluginConfig = { visionProvider: "", visionModel: "" };
let visionApiConfig = { apiKey: "", baseURL: "", model: "" };
const sessionTempImages = new Map();

function createLogger(client) {
  return (msg) => {
    client.app
      .log({ body: { service: PLUGIN_NAME, level: "info", message: msg } })
      .catch(() => {});
  };
}

async function loadPluginConfig(directory, log) {
  const userConfigPath = path.join(homedir(), ".config", "opencode", CONFIG_FILENAME);
  const projectConfigPath = path.join(directory, ".opencode", CONFIG_FILENAME);

  let config = {};

  if (existsSync(userConfigPath)) {
    try {
      config = { ...config, ...JSON.parse(await readFile(userConfigPath, "utf-8")) };
    } catch (err) {
      log(`Failed to read user config: ${err.message}`);
    }
  }

  if (existsSync(projectConfigPath)) {
    try {
      config = { ...config, ...JSON.parse(await readFile(projectConfigPath, "utf-8")) };
    } catch (err) {
      log(`Failed to read project config: ${err.message}`);
    }
  }

  pluginConfig = {
    visionProvider: config.visionProvider || "",
    visionModel: config.visionModel || "",
  };

  if (!pluginConfig.visionProvider || !pluginConfig.visionModel) {
    log("WARNING: visionProvider or visionModel not configured, plugin inactive");
    return false;
  }

  log(`Vision provider: ${pluginConfig.visionProvider}, model: ${pluginConfig.visionModel}`);
  return true;
}

async function loadVisionApiConfig(log) {
  if (!pluginConfig.visionProvider) return false;

  if (!existsSync(OPENCODE_CONFIG_PATH)) {
    log(`ERROR: opencode.json not found at ${OPENCODE_CONFIG_PATH}`);
    return false;
  }

  try {
    const config = JSON.parse(await readFile(OPENCODE_CONFIG_PATH, "utf-8"));
    const provider = config.provider?.[pluginConfig.visionProvider];

    if (!provider) {
      log(`ERROR: Provider "${pluginConfig.visionProvider}" not found in opencode.json`);
      return false;
    }

    const apiKey = provider.options?.apiKey;
    const baseURL = provider.options?.baseURL;

    if (!apiKey || !baseURL) {
      log(`ERROR: Provider "${pluginConfig.visionProvider}" missing apiKey or baseURL`);
      return false;
    }

    visionApiConfig = {
      apiKey,
      baseURL: baseURL.replace(/\/$/, ""),
      model: pluginConfig.visionModel,
    };

    return true;
  } catch (err) {
    log(`ERROR reading opencode.json: ${err.message}`);
    return false;
  }
}

function isVisionModel(providerID, modelID) {
  return (
    providerID === pluginConfig.visionProvider &&
    modelID === pluginConfig.visionModel
  );
}

function isImageFilePart(part) {
  if (part.type !== "file") return false;
  const mime = (part.mime || "").toLowerCase();
  return SUPPORTED_MIME_TYPES.has(mime);
}

function isTextPart(part) {
  return part.type === "text";
}

function getExtensionForMime(mime) {
  return MIME_TO_EXTENSION[mime.toLowerCase()] || "png";
}

async function ensureTempDir() {
  const dir = path.join(tmpdir(), TEMP_DIR_NAME);
  await mkdir(dir, { recursive: true });
  return dir;
}

async function saveImageToTemp(data, mime) {
  const tempDir = await ensureTempDir();
  const filename = `${randomUUID()}.${getExtensionForMime(mime)}`;
  const filepath = path.join(tempDir, filename);
  await writeFile(filepath, data);
  return filepath;
}

async function processImagePart(filePart, log) {
  const url = filePart.url;
  if (!url) {
    log(`Skipping image part ${filePart.id}: no URL`);
    return null;
  }

  if (url.startsWith("file://")) {
    const localPath = url.replace("file://", "");
    log(`Image already on disk: ${localPath}`);
    return { path: localPath, mime: filePart.mime, partId: filePart.id, temporary: false };
  }

  if (url.startsWith("data:")) {
    const match = url.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
      log(`Failed to parse data URL for part ${filePart.id}`);
      return null;
    }
    try {
      const data = Buffer.from(match[2], "base64");
      const savedPath = await saveImageToTemp(data, match[1]);
      log(`Saved pasted image to: ${savedPath}`);
      return { path: savedPath, mime: match[1], partId: filePart.id, temporary: true };
    } catch (err) {
      log(`Failed to save image: ${err.message}`);
      return null;
    }
  }

  if (url.startsWith("http://") || url.startsWith("https://")) {
    log(`Remote image URL: ${url}`);
    return { path: url, mime: filePart.mime, partId: filePart.id, temporary: false };
  }

  log(`Unsupported URL scheme: ${url.slice(0, 50)}`);
  return null;
}

async function extractImagesFromParts(parts, log) {
  const savedImages = [];
  for (const part of parts) {
    if (!isImageFilePart(part)) continue;
    const result = await processImagePart(part, log);
    if (result) savedImages.push(result);
  }
  return savedImages;
}

function trackTempImages(sessionID, images) {
  const tempPaths = images.filter((i) => i.temporary).map((i) => i.path);
  if (tempPaths.length === 0) return;
  const existing = sessionTempImages.get(sessionID) || new Set();
  for (const p of tempPaths) existing.add(p);
  sessionTempImages.set(sessionID, existing);
}

async function cleanupSessionTempImages(sessionID, log) {
  const tempPaths = sessionTempImages.get(sessionID);
  if (!tempPaths || tempPaths.size === 0) return;
  sessionTempImages.delete(sessionID);
  for (const p of tempPaths) {
    try {
      await unlink(p);
      log(`Deleted temp image: ${p}`);
    } catch (err) {
      log(`Failed to delete temp image ${p}: ${err.message}`);
    }
  }
}

async function cleanupAllTempImages(log) {
  const sessionIDs = Array.from(sessionTempImages.keys());
  for (const sessionID of sessionIDs) {
    await cleanupSessionTempImages(sessionID, log);
  }
}

function generateInjectionPrompt(images, userText) {
  const imageList = images
    .map((img, idx) => `- Image ${idx + 1}: ${img.path}`)
    .join("\n");

  const isSingle = images.length === 1;
  const imageCountText = isSingle ? "an image" : `${images.length} images`;
  const imagePlural = isSingle ? "image is" : "images are";
  const analyzeText = isSingle ? "this image" : "each image";

  return (
    `The user has shared ${imageCountText}. The ${imagePlural} saved at:\n` +
    `${imageList}\n\n` +
    `Use the \`analyze_image\` tool to analyze ${analyzeText}. ` +
    `Call the tool with the file path and your question.\n\n` +
    `User's request: ${userText || "(analyze the image)"}`
  );
}

function findLastUserMessage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].info.role === "user") {
      return { message: messages[i], index: i };
    }
  }
  return null;
}

function getModelFromMessage(message) {
  const model = message.info.model;
  if (!model) return null;
  if (typeof model === "string") {
    const slashIdx = model.indexOf("/");
    if (slashIdx === -1) return { providerID: "", modelID: model };
    return { providerID: model.slice(0, slashIdx), modelID: model.slice(slashIdx + 1) };
  }
  if (model.providerID !== undefined && model.modelID !== undefined) {
    return { providerID: model.providerID, modelID: model.modelID };
  }
  return null;
}

function removeProcessedImageParts(parts, processedIds) {
  return parts.filter(
    (part) => !(part.type === "file" && processedIds.has(part.id)),
  );
}

function updateOrCreateTextPart(message, newText) {
  const textPartIndex = message.parts.findIndex(isTextPart);
  if (textPartIndex !== -1) {
    message.parts[textPartIndex].text = newText;
  } else {
    const newTextPart = {
      id: `transformed-${randomUUID()}`,
      sessionID: message.info.sessionID,
      messageID: message.info.id,
      type: "text",
      text: newText,
      synthetic: true,
    };
    message.parts.unshift(newTextPart);
  }
}

async function callVisionApi(filePath, question, abortSignal, log) {
  let base64Data;
  let mimeType;

  if (filePath.startsWith("http://") || filePath.startsWith("https://")) {
    const response = await fetch(filePath, { signal: abortSignal });
    if (!response.ok) {
      throw new Error(
        `Failed to fetch remote image: ${response.status} ${response.statusText}`,
      );
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    base64Data = buffer.toString("base64");
    mimeType = response.headers.get("content-type") || "image/png";
  } else {
    const fileData = await readFile(filePath);

    if (fileData.length === 0) {
      throw new Error(`Image file is empty: ${filePath}`);
    }
    if (fileData.length < 4) {
      throw new Error(`File too small to be a valid image: ${filePath}`);
    }

    const header = fileData.toString("hex", 0, 4).toUpperCase();
    if (header.startsWith("89504E47")) {
      mimeType = "image/png";
    } else if (header.startsWith("FFD8FF")) {
      mimeType = "image/jpeg";
    } else if (header.startsWith("47494638")) {
      mimeType = "image/gif";
    } else if (header.startsWith("52494646")) {
      const webpHeader = fileData.toString("hex", 8, 12).toUpperCase();
      if (webpHeader === "57454250") {
        mimeType = "image/webp";
      } else {
        throw new Error(`Invalid image file signature (RIFF but not WebP): ${filePath}`);
      }
    } else {
      throw new Error(`Unrecognized image format (header: ${header}): ${filePath}`);
    }

    base64Data = fileData.toString("base64");
  }

  const dataUrl = `data:${mimeType};base64,${base64Data}`;
  const url = `${visionApiConfig.baseURL}/chat/completions`;

  log(`Calling vision API: ${url}, model: ${visionApiConfig.model}`);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${visionApiConfig.apiKey}`,
    },
    body: JSON.stringify({
      model: visionApiConfig.model,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: question },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
      max_tokens: 1000,
    }),
    signal: abortSignal,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Vision API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const content = data.choices?.[0]?.message?.content;

  if (!content) {
    throw new Error("Vision API returned empty response");
  }

  return content;
}

export const VisionProxyPlugin = async (input) => {
  const { client, directory } = input;
  const log = createLogger(client);

  await loadPluginConfig(directory, log);
  await loadVisionApiConfig(log);
  log("Plugin initialized");

  return {
    event: async ({ event }) => {
      if (event.type === "session.idle") {
        await cleanupSessionTempImages(event.properties.sessionID, log);
      }
      if (event.type === "server.instance.disposed") {
        await cleanupAllTempImages(log);
      }
    },

    "experimental.chat.messages.transform": async (_input, output) => {
      const { messages } = output;

      await loadPluginConfig(directory, log);
      await loadVisionApiConfig(log);

      if (!pluginConfig.visionProvider || !pluginConfig.visionModel) return;

      const result = findLastUserMessage(messages);
      if (!result) return;

      const { message: lastUserMessage, index: lastUserIndex } = result;

      const model = getModelFromMessage(lastUserMessage);
      if (!model) return;

      if (isVisionModel(model.providerID, model.modelID)) {
        log("Current model is the vision model, skipping interception");
        return;
      }

      const hasImages = lastUserMessage.parts.some(isImageFilePart);
      if (!hasImages) return;

      log("Found images in message, processing...");
      const savedImages = await extractImagesFromParts(lastUserMessage.parts, log);
      if (savedImages.length === 0) {
        log("No images were successfully saved");
        return;
      }

      trackTempImages(lastUserMessage.info.sessionID, savedImages);
      log(`Saved ${savedImages.length} image(s), transforming message...`);

      const existingTextPart = lastUserMessage.parts.find(isTextPart);
      const userText = existingTextPart?.text || "";
      const transformedText = generateInjectionPrompt(savedImages, userText);

      const processedIds = new Set(savedImages.map((img) => img.partId));
      lastUserMessage.parts = removeProcessedImageParts(
        lastUserMessage.parts,
        processedIds,
      );
      updateOrCreateTextPart(lastUserMessage, transformedText);
      messages[lastUserIndex] = lastUserMessage;

      log("Successfully injected image path instructions");
    },

    tool: {
      analyze_image: tool({
        description:
          "Analyze an image file using a vision-capable model. Use this tool when you need to look at, understand, or describe an image, screenshot, or visual asset. Supports PNG, JPEG, WebP, and GIF formats. Pass the absolute file path (or HTTP/HTTPS URL) and an optional question about the image. The tool will call a separate vision model and return its description.",
        args: {
          filePath: tool.schema
            .string()
            .describe(
              "The absolute path to the image file to analyze, or an HTTP(S) URL",
            ),
          question: tool.schema
            .string()
            .optional()
            .describe(
              "Question about the image. If omitted, the tool will describe the image in detail.",
            ),
        },
        async execute(args, context) {
          const question = args.question || "Describe this image in detail.";

          const filename = args.filePath.split(/[/\\]/).pop();
          context.metadata({ title: `Analyzing: ${filename}` });

          try {
            await loadVisionApiConfig(log);

            if (!visionApiConfig.apiKey || !visionApiConfig.baseURL) {
              return {
                output:
                  "Error: Vision API not configured. Check opencode-vision-proxy.json and opencode.json.",
              };
            }

            let resolvedPath = args.filePath;
            if (
              !resolvedPath.startsWith("http://") &&
              !resolvedPath.startsWith("https://") &&
              !path.isAbsolute(resolvedPath)
            ) {
              resolvedPath = path.resolve(context.directory, resolvedPath);
            }

            const description = await callVisionApi(
              resolvedPath,
              question,
              context.abort,
              log,
            );
            return { output: description };
          } catch (err) {
            log(`analyze_image error: ${err.message}`);
            return { output: `Error analyzing image: ${err.message}` };
          }
        },
      }),
    },
  };
};

export default VisionProxyPlugin;
