# 配置文字、插图和旁白

服务端按功能分别选择配置。优先使用 `AI_PROVIDERS_CONFIG` 中对应的配置，其次读取下列简易变量，缺省沿用内置服务。修改本地环境文件后重启开发服务。Next.js 构建不需要模型密钥。Cloudflare 使用 Worker 的运行时变量和 Secrets。

| 功能 | 地址 | 密钥 | 模型 | 额外选项 |
|---|---|---|---|---|
| 文字 | TEXT_API_BASE_URL | TEXT_API_KEY | TEXT_MODEL | CHARACTER_VISION_MODEL、STORY_ENTITY_MODEL 可单独指定 |
| 图片 | IMAGE_API_BASE_URL | IMAGE_API_KEY | IMAGE_MODEL | IMAGE_SIZE、IMAGE_EDIT_FORMAT、IMAGE_SUPPORTS_REFERENCE |
| 旁白 | TTS_API_BASE_URL | TTS_API_KEY | TTS_MODEL | TTS_VOICE_ZH 和 TTS_VOICE_EN 均必填 |

基础地址包含版本路径，例如 `https://api.example.org/v1`。文字使用 POST /chat/completions，服务需支持 JSON 正文，流式输出可用 STORY_TEXT_STREAM=0 关闭。角色识别需要多模态模型。离线草稿、自定义分镜、重写、角色识别、实体提取和绘本搜索复用文字配置。专用分镜模型仍可用 CUSTOM_BOOK_TEXT_MODEL 指定。

图片使用 /images/generations 和 /images/edits，要求返回 data[0].b64_json。默认 multipart 编辑，JSON 编辑设 IMAGE_EDIT_FORMAT=json。不支持参考图时设 IMAGE_SUPPORTS_REFERENCE=0。工作台沿用配置，已配置专用工作台接口的部署仍优先使用专用接口。

旁白使用 /audio/speech，返回 MP3 音频。双语默认使用中文音色。显式模型请求和家庭音色优先，家庭样本只走原有专用服务。内置自动降级策略保留，指定通用服务失败时不会把正文再发给其他语音商。

## 多通道配置

将下列 JSON 作为一个服务端变量。另行配置 WRITER_API_KEY、ART_API_KEY、EDIT_API_KEY 和 VOICE_API_KEY。可只提供需要的部分。生产使用 HTTPS，本机开发允许回环地址 HTTP。禁止在 URL 中嵌入密钥。不要使用 NEXT_PUBLIC_ 保存服务端配置。

```json
{
  "text": {"baseUrl":"https://writer.example.org/v1","model":"writer","apiKeyEnv":"WRITER_API_KEY"},
  "imageProviders": [
    {"id":"primary","type":"openai-compatible","baseUrl":"https://art.example.org/v1","model":"illustrator","apiKeyEnv":"ART_API_KEY","weight":2,"concurrency":2,"timeoutMs":150000,"supportsReference":true},
    {"id":"secondary","type":"mcp","baseUrl":"https://gateway.example.org/mcp","model":"artist","apiKeyEnv":"EDIT_API_KEY","weight":1,"supportsReference":true}
  ],
  "speech":{"baseUrl":"https://voice.example.org/v1","model":"reader","apiKeyEnv":"VOICE_API_KEY","voiceZh":"voice-a","voiceEn":"voice-b"}
}
```

- 通道 ID 使用唯一小写字母开头的短标识，后续可含数字、连字符、下划线。页面记录使用 ai- 前缀。不要用邮箱或密钥作 ID。密钥名可用 `*_API_KEY`、`*_GATEWAY_KEY`，也可用 `IMAGE_PRIMARY_KEY` 等按功能命名的变量。
- 只选择明确支持参考图的通道接收参考图片。未指定权重时按顺序回退，显式权重按页分配。权重 1–32，并发上限 1–16，默认每实例每通道 1 个，跨实例仍受平台和服务商限制。四个不同通道配合 NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY=4 可启用动态调度。
- MCP 需支持 HTTP JSON-RPC tools/call、generate_image 和异步 generation_result。生成结果不确定时停止自动重发。内置服务保留原有的冷却、重试、模型选择和专用协议。
- 旧部署可只将非敏感设置集中到 routing 对象。images 和 references 分别对应两种旧顺序，imageModels 按内置路由名覆盖模型，manuscriptModel、libraryProvider、libraryModel 和 speechProvider 分别对应原稿、绘本搜索与朗读。内置服务仍从各自的旧环境变量读取密钥。内置与自定义通道可以混用，规则见下文。
- 迁移时先保留旧设置，核对模型选择和样例请求，验证后再删除重复的普通变量。若需回滚，恢复旧变量并撤下 JSON。错误配置会报错，避免悄悄转发给其他服务。

## 集中管理内置生图服务

把下列字段合并到原有的 `AI_PROVIDERS_CONFIG`，保留已有文字、朗读和搜索设置。示例使用占位域名，密钥仍通过服务端 Secret 单独提供。

```json
{
  "routing": { "images": "openai,magpie", "references": "magpie:1,openai:1" },
  "imageSettings": {
    "concurrency": 2,
    "downloadTimeoutMs": 30000,
    "openai": {
      "baseUrl": "https://images.example.org/v1", "model": "illustrator",
      "size": "1024x1024", "timeoutMs": 120000, "maxAttempts": 2,
      "retryDelayMs": 8000, "requestDelayMs": 1500
    },
    "magpie": { "endpoint": "https://gateway.example.org/mcp", "model": "artist", "resolution": "1K" }
  }
}
```

- 每个字段独立回退。优先使用 `imageSettings`，再读取旧配置和默认值。模型仍兼容 `routing.imageModels`。仅设置参数不会改变路由权重或选择新的提供商。
- `openai`、`orbitix` 和旧版 `cpa` 使用 API 根地址 `baseUrl`。独立的 `customBook` 可按需配置 `baseUrl`、`model`、`timeoutMs`，需要独立密钥。未启用时工作台沿用通用路由。
- `agnes` 使用完整的 `endpoint`，其余字段同上例 openai。`dashscope` 使用完整的 `endpoint`，支持模型、尺寸、超时、请求间隔、`rateLimitRetryMs`、`negativePrompt`。
- `magpie` 支持完整网关地址、模型、尺寸、超时、`resolution` 和 `quality`。文稿和绘本搜索沿用该网关。`mengmaai` 和 `lupi` 共用网关，分别可设置模型和超时。MCP 任务继续轮询，避免重复提交。
- 超时为 1000–300000 毫秒。`maxAttempts` 含首次请求，范围 1–10。自定义 OpenAI 兼容通道也可指定 `maxAttempts`、`retryDelayMs`，默认只尝试一次。工作台每个通道只发起一次请求。结果不确定时仍遵守防重复扣费规则。
- 服务端并发与前端 `NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY` 分开配置。Next.js 按整个环境变量覆盖 JSON，开发环境使用不同网关时需提供完整配置。先部署兼容代码，再迁移变量。回退旧版本前先还原旧变量和旧 JSON。

## 同一网关使用多个模型

自定义通道用 `ai-<id>` 接入路由。每个 ID 独立记录耗时、并发和熔断状态。下例两个模型共用网关和密钥，与两个已配置的内置服务组成四条参考图通道。只在受信任的网关引用对应的密钥名称。

```json
{
  "imageProviders": [
    {"id":"north","type":"mcp","baseUrl":"https://gateway.example.org/mcp","apiKeyEnv":"ART_GATEWAY_KEY","model":"model-a","supportsReference":true},
    {"id":"south","type":"mcp","baseUrl":"https://gateway.example.org/mcp","apiKeyEnv":"ART_GATEWAY_KEY","model":"model-b","supportsReference":true}
  ],
  "routing": {
    "images":"openai,ai-north,agnes",
    "references":"openai:1,ai-north:1,ai-south:1,agnes:1"
  }
}
```

- 显式混用时同时填写 `images` 和 `references`。只从对应列表选择和回退。自定义通道接收参考图前必须声明 `supportsReference: true`。未配置两个顺序时仍按自定义列表及其权重生成路由。
- 未带权重的列表按顺序回退。等权并行时各项填写 `:1`。替换模型时可以换用新 ID，让新模型独立积累速度记录。
- GitHub Actions 仓库变量 `NEXT_PUBLIC_STORY_IMAGE_CONCURRENCY` 可设置 1–4，默认 4。调整上限后重新部署以同步浏览器与 Worker。仅更改服务商时更新运行时 JSON 即可。动态调度要求至少三条可用且不同的通道，四条通道中有一条持续过慢时可暂降到三路。旧版 CPA 仍串行提交。

## 部署与公开素材

GitHub Actions 需要设置 NEXT_PUBLIC_APP_URL 和 NEXT_PUBLIC_LIBRARY_ASSET_BASE_URL。个人收款图片不保存在代码库。可设置 STORYBLOOM_SUPPORT_QR_URL 为外部 HTTPS 图片，或设为 /support/ 下的 PNG 路径。后者需将图片的 Base64 按顺序拆为最多三段存入 SUPPORT_IMAGE_PART_1 至 SUPPORT_IMAGE_PART_3 的 Actions Secrets，原文件 SHA-256 十六进制写入 SUPPORT_IMAGE_SHA256 变量。发布时校验并还原，图片会在网站上公开。未启用时留空。
