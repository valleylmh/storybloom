# 公共绘本下载与批量采集检测

## 下载口径

公共绘本的整本 PDF、逐页 ZIP、长图 PNG 共用一本书的额度。中英文详情页用目录中的同一个 contentId。登录时按已验证账号，未登录时按浏览器的 HttpOnly 会话 Cookie，分别计数。换浏览器、清 Cookie 或切换登录状态可能改变额度。不会按共享 IP 限制正常家庭、学校用户下载。

首次导出一册会占用一个滚动 5 小时名额，最多 5 册。北京时间零点清空当天 10 册的记录，不清空滚动窗口。当天重下任何已计入的书均不续期、不增加名额。跨日重下在新的一天计一次，仍在五小时内的同一本不占第二个滚动名额。

文件在浏览器完成渲染后、保存前调用 POST /api/library/download。初始化匿名 Cookie 不扣费。429 返回 Retry-After。Redis 不可用时生产端暂停公共导出；非生产没有 Redis 配置时使用单进程内存。账号/会话标识沿用项目签名机制。Redis 通过版本比较和原子写入防止并发超额，记录最长保留至最后一次更新后 24 小时。需要现有 STORYBLOOM_ASSET_PRINCIPAL_SECRET 与 Upstash Redis REST 配置。

额度控制官方导出按钮。浏览器无法确认用户最终保存，授权后取消保存仍占名额。单页另存、预览截图、站外脚本直接抓取公开 URL 无法通过此接口强制限额。普通阅读、音频、视频、个人作品和分享链接不计数。

## 采集观察

主站 Worker 在响应后使用 waitUntil 检测公开绘本详情页、旧版同源媒体。资源域名由 cloudflare/library-media/worker.ts 透传 /library/*、/library-audio/v1/*，保留缓存、CORS、Range。通过私有服务绑定将路径和来源 IP 交给主站 LibraryMediaMonitor 处理，资源 Worker 不持有数据库或签名密钥。主站使用 LIBRARY_MONITOR_SECRET 或 STORYBLOOM_ASSET_PRINCIPAL_SECRET 生成摘要。先发布主站，再单独发布资源 Worker。接入前核对 Workers 和 Redis 用量，符合条件的每个请求会执行一次 Redis 脚本。

只观察 GET 200/206。对来源 IP、资源路径使用带密钥摘要，不记录正文、查询参数或原始 IP。封面、第一页、RSC、预取页面不计入相应检测。重复 Range 按文件路径去重。命中阈值时输出 [library] possible bulk collection，Redis 中对应的 :alert 键按窗口自动过期。同一来源同一阈值在窗口内只告警一次。默认不阻断，也不会发送 A7s 事件。没有开启线上日志、外部通知或自动封禁。

| 信号 | 超过以下数量时告警 |
|---|---|
| innerBooks10m | 10 分钟 20 本不同绘本的内页 |
| pages1h | 1 小时 50 个不同详情页路径 |
| images1h | 1 小时 500 个不同内页图片路径 |
| audio10m / audio1h | 10 分钟 30 个或 1 小时 100 个不同音频路径 |

共享网络、正常爬虫和导出也可能命中，需要结合 Cloudflare 数据人工判断。分散在多个 IP 的采集可能漏检。

## A7s

沿用已有隐私同意和设备排除。自定义属性仅包含格式、公开系列和相应的重复标记、限额原因或失败阶段。目标事件的访客数与事件次数分开查看。

- library_download_requested 记录文件准备完毕并开始申请保存。
- library_download_started 记录获得许可并触发浏览器保存。repeat 为 true 表示当日重复。
- library_download_limited 表示滚动或当日额度用尽。
- library_download_failed 表示校验异常或触发保存失败。渲染阶段失败不触发申请。

A7s 可能被拦截或关闭，不能用于强制计数。没有历史回填。
