# opencode-vision-proxy

[English](./README.md) | 简体中文

一个 [OpenCode](https://opencode.ai) 插件，让**不具备视觉能力的文本模型**也能"看懂"图片。

插件会自动拦截会话中的图片附件，将其替换为文本指令，引导文本模型调用内置的 `analyze_image` 工具。该工具内部会调用你单独配置的**视觉模型**（如 GPT-5.4）进行识图，再把描述返回给文本模型，整个过程不中断开发任务。

## 设计动机

在使用 DeepSeek、GLM 等纯文本模型做主力开发时，如果用户粘贴了截图，模型只能报错忽略。本插件让你**无需切换主模型**，即可让文本模型获得"借眼识图"的能力——类似 Hermes 的视觉代理机制。

## 工作原理

```
用户粘贴图片
  │
  ▼  ① 消息拦截 Hook（experimental.chat.messages.transform）
  │  检测到 FilePart（image/*）→ 保存到临时文件 → 移除图片 part
  │  替换为文本指令："用户分享了一张图片，已保存到 {path}，请调用 analyze_image"
  │
  ▼  ② 文本模型收到指令
  │  自动调用 analyze_image 工具，传入文件路径
  │
  ▼  ③ analyze_image 工具
  │  读取文件 → 校验格式 → base64 编码
  │  → 调用视觉模型的 /chat/completions API（OpenAI 兼容 vision 格式）
  │  → 返回文字描述
  │
  ▼  ④ 文本模型拿到描述
     继续完成开发任务（全程无中断）
```

**视觉模型跳过机制**：当主模型本身就是配置的视觉模型时（如 `dogapi/gpt-5.4`），插件自动跳过拦截——该模型原生支持视觉，直接看图即可。

## 安装

### 前提

- OpenCode 已安装并可正常运行
- `opencode.json` 中已配置好视觉模型的 provider（含 `apiKey` 和 `baseURL`）

### 方式一：通过 Agent 指令安装（推荐）

将以下提示词直接粘贴到你的 OpenCode 会话中，agent 会自动完成全部安装：

> 帮我安装 opencode-vision-proxy 插件，步骤如下：
> 1. 将 https://github.com/yourname/opencode-vision-proxy.git 克隆到 `~/.config/opencode/plugins/opencode-vision-proxy`
> 2. 在该目录运行 `npm install --omit=dev`
> 3. 将插件文件夹路径添加到 `~/.config/opencode/opencode.json` 的 `plugin` 数组中
> 4. 创建 `~/.config/opencode/opencode-vision-proxy.json`，内容为 `{"visionProvider": "<你的provider-id>", "visionModel": "<视觉模型id>"}`。该 provider 必须已在 `opencode.json` 中配置好 `apiKey` 和 `baseURL`。
> 5. 重启 OpenCode。

发送前请将 `<你的provider-id>` 和 `<视觉模型id>` 替换为你的实际值。

### 方式二：手动安装

#### 步骤

1. 克隆仓库到插件目录：

```bash
git clone https://github.com/<你的用户名>/opencode-vision-proxy.git \
  ~/.config/opencode/plugins/opencode-vision-proxy
```

2. 安装依赖：

```bash
cd ~/.config/opencode/plugins/opencode-vision-proxy
npm install --omit=dev
```

3. 在 `opencode.json` 的 `plugin` 数组中添加插件路径：

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-vision-proxy"],
  "provider": {
    "dogapi": {
      "models": {
        "gpt-5.4": { "name": "gpt-5.4" },
        "deepseek-v4-pro": { "name": "deepseek-v4-pro" }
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

> 插件路径可以是 npm 包名（若发布到 npm）或本地绝对路径。

4. 创建配置文件（二选一）：

**用户级**：`~/.config/opencode/opencode-vision-proxy.json`

**项目级**：`<项目目录>/.opencode/opencode-vision-proxy.json`（优先级更高）

```json
{
  "visionProvider": "dogapi",
  "visionModel": "gpt-5.4"
}
```

| 字段 | 说明 |
|------|------|
| `visionProvider` | 视觉模型所在的 provider ID，对应 `opencode.json` 中 `provider` 下的键名 |
| `visionModel` | 视觉模型 ID，该模型需支持 OpenAI 兼容的 vision 接口 |

> 插件会自动从 `opencode.json` 读取该 provider 的 `apiKey` 和 `baseURL`，**无需重复填写**。

5. 重启 OpenCode。

## 使用方式

### 方式一：粘贴图片（自动拦截）

1. 选择一个文本模型（如 `deepseek-v4-pro`）作为主模型
2. 粘贴图片（`Ctrl+V` / `Cmd+V`）
3. 提问，例如："这个报错怎么解决？"

插件会自动保存图片、替换为指令，文本模型收到后调用 `analyze_image` 获取描述，再继续回答。

### 方式二：手动指定文件路径

直接对文本模型说：

```
请用 analyze_image 工具分析 C:\screenshots\error.png
```

或指定问题：

```
用 analyze_image 分析 /tmp/demo.png，问题是：图里有哪些 UI 元素？
```

### 方式三：分析远程图片

传入 HTTP/HTTPS URL：

```
用 analyze_image 分析 https://example.com/diagram.png
```

## 配置示例

### 场景：DeepSeek 做主力，GPT-5.4 做视觉

`opencode.json`：

```json
{
  "plugin": ["opencode-vision-proxy"],
  "provider": {
    "dogapi": {
      "models": {
        "gpt-5.4": { "name": "gpt-5.4" },
        "deepseek-v4-pro": { "name": "deepseek-v4-pro" }
      },
      "npm": "@ai-sdk/openai-compatible",
      "options": {
        "apiKey": "sk-xxx",
        "baseURL": "http://your-api-host/v1"
      }
    }
  }
}
```

`opencode-vision-proxy.json`：

```json
{
  "visionProvider": "dogapi",
  "visionModel": "gpt-5.4"
}
```

效果：
- 用 `deepseek-v4-pro` 时粘贴图片 → 自动代理给 `gpt-5.4` 识图
- 用 `gpt-5.4` 时粘贴图片 → 插件跳过，模型原生看图

## 支持的图片格式

| 格式 | MIME 类型 |
|------|-----------|
| PNG | `image/png` |
| JPEG | `image/jpeg` |
| WebP | `image/webp` |
| GIF | `image/gif` |

## 支持的图片来源

| 来源 | URL scheme | 处理方式 |
|------|-----------|----------|
| 本地文件 | `file://` | 直接取路径 |
| 粘贴板 | `data:image/...;base64,...` | 解码保存到临时文件，会话结束后自动清理 |
| 远程图片 | `http(s)://` | 直传 URL 给视觉模型拉取 |

## `analyze_image` 工具参数

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filePath` | string | 是 | 图片的绝对路径或 HTTP(S) URL |
| `question` | string | 否 | 想问视觉模型的问题，默认"详细描述图片内容" |

## 配置优先级

项目级配置（`<项目>/.opencode/opencode-vision-proxy.json`）优先于用户级配置（`~/.config/opencode/opencode-vision-proxy.json`）。

## 开发

```bash
git clone https://github.com/<你的用户名>/opencode-vision-proxy.git
cd opencode-vision-proxy
npm install
```

插件入口为 `index.js`，使用 ESM 模块格式，依赖：
- `@opencode-ai/plugin` — OpenCode 插件 SDK
- `zod` — 工具参数校验

## 许可证

MIT
