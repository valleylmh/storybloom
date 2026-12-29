# 公共绘本下载与批量采集防护

## 完整导出

公开绘本整本 PDF、逐页 ZIP 和分享长图 PNG 共用额度。中英文共用目录中的 contentId。生成文件后、浏览器保存前调用 POST /api/library/download。设备初始化不扣费；浏览器取消保存无法撤销授权。个人绘本、视频、阅读、收听以及分享链接不使用此接口。

| 维度 | 5 小时滚动 | 长窗口 |
|---|---:|---|
| 已验证账号，未登录时用匿名会话 | 5 本 | 北京时间自然日 10 本 |
| 同一浏览器环境，跨登录状态 | 8 本 | 滚动 24 小时 15 本 |
| Cloudflare 来源 IP | 20 本 | 滚动 24 小时 40 本 |

设备复用现有第一方 HttpOnly 随机会话 Cookie，不采集硬件指纹，不在注销后恢复已清除的浏览器数据。跨浏览器、无痕和清 Cookie 都可能重置此维度。未登录时会话与设备身份同源，账号切换后设备总额仍生效。IP 只取受信边缘写入的 CF-Connecting-IP，不用前端参数或 X-Forwarded-For。没有该头的本地请求跳过网络维度。

同一账号或匿名会话当天已下载的书可免费重复导出。设备和网络以 24 小时内首次申请的不同书计数，重复不延长有效期。跨日重下在账号新的一天计一次，仍在五小时内的书不占第二个滚动名额。联合检查使用多键 MGET 和 Lua 比较并写入，拒绝时所有维度不扣；首个限制在响应中给出 scope、reason 和 Retry-After 秒数，其他维度可能仍有约束。Redis 保存带密钥摘要的主体键和公开书目编号，24 小时无更新自动过期。需要支持多键原子操作的 Upstash Redis REST 和 STORYBLOOM_ASSET_PRINCIPAL_SECRET。生产端存储故障时暂停公共完整导出，本地未配置时用单进程内存。

## 资源直链

HTML 详情页只做异步观察，不执行下载限额。封面、第一页、个人作品、生成 API、HEAD 和其他非 GET 请求不参与媒体限速。主站同源媒体和 assets 域名通过私有绑定共用主站的 SQLite Durable Object。资源 Worker 不持有密钥。先更新主站的 LibraryMediaMonitor.check，再更新资源 Worker；保留旧版 observe 以便过渡。

| 同一 IP 的不同资源 | 处理 |
|---|---|
| 10 分钟内页覆盖超过 20 本，或 1 小时超过 50 个详情页路径 | 只告警 |
| 内页图片超过 300 个 / 10 分钟或 500 个 / 小时 | 限制新图片 |
| MP3 超过 30 个 / 10 分钟或 100 个 / 小时 | 限制新音频 |

媒体按请求路径去重，忽略查询参数，旧版 MP3 和 /library-audio/v1/ 都覆盖。请求在回源前计入，未必最终传输成功。已放行资源一小时内可重复读取和拖动播放。仅新文件收到不缓存的 429，等待最早名额过期后恢复，重试不会延长限制。服务绑定或 Durable Object 出错、检查超过 850 毫秒时放行媒体。仅记录阈值及带密钥的来源摘要，不写入原始 IP 和路径。检测密钥为 LIBRARY_MONITOR_SECRET 或主站的 STORYBLOOM_ASSET_PRINCIPAL_SECRET。

Cloudflare 已验证爬虫跳过媒体检查；没有相应字段时额外兼容 AS15169 与 Googlebot、GoogleOther 或 Google-InspectionTool 标识同时匹配的流量。后者是兼容判断，不能当作严格身份验证。共享出口可能导致正常用户触限，分布式低速采集也可能漏过。没有永久封禁或人机验证。

## 本地低成本防护版本

主站和资源 Worker 的阅读与媒体统计不再访问 Redis。账号、匿名会话、设备、IP 完整导出额度仍使用原来的 Redis 联合校验，已有下载计数不变。生产和预览各自使用独立的 COLLECTION_GUARD 绑定。将来首次发布需要应用 collection-guard-v1 SQLite 类迁移。旧 Redis 的媒体窗口不迁移，切换时媒体计数重新开始，旧键按原 TTL 到期。不要在当前资源 Worker 仍依赖此类时删除绑定。

每个来源使用 HMAC 摘要命名对象。对象使用同步 KV 读写一个有界的时间窗口，首次写入安排一小时后清理；清理时仍有数据则再安排一次。判定时实时剔除到期项，清理不影响限速到期时间。主站实例最多缓存 2048 条已判定的媒体摘要，图片 60 秒、音频 300 秒，不超过原放行或拒绝期限。不同文件分别检查，不按整段 IP 粗暴封禁。

监测新增成本看 Durable Objects 的请求、运行时间、存储读写与告警执行，不能把逻辑写入直接当作实际计费行数。每次 HTTP 入口、私有服务调用和对象 RPC 是不同指标。若额度耗尽，媒体按故障放行，完整下载仍由 Redis 校验。

- node --import tsx scripts/estimate-library-guard.mjs 按历史汇总和假设的来源分布模拟，不访问生产数据。
- node scripts/check-collection-worker.mjs <主站打包文件> <媒体打包文件> 使用本地 workerd、SQLite 和模拟源站。先用 Wrangler dry-run --outdir 生成两个包。

## A7s

复用现有分析偏好、页面白名单和设备排除。事件不带原始 IP、账号、Cookie、设备编号、资源地址或书名。

- library_download_requested 和 library_download_started 分别表示发起保存申请、浏览器触发保存。repeat 表示当日重复。
- library_download_limited 是所有拒绝的总事件，scope 区分 account、anonymous、device、ip。library_download_device_limited 与 library_download_ip_limited 是对应子集，不与总事件相加。
- library_download_suspicious 表示本次通过、但网络 5 小时不同书数高于 10。共享网络也会触发。
- library_download_failed 表示校验或保存异常。
- library_media_limited 仅记录浏览器 Resource Timing 能观察到的公有媒体 429，属性只有 image 或 audio。直连脚本不会执行 A7s，服务端告警和 Cloudflare HTTP 数据应独立核对。事件数、去重访客数、不同文件数三者不能替代。
