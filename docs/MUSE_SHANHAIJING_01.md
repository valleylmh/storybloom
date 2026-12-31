# 山海经动画绘本 01 · 鹿蜀，谁在山那边唱歌？

## 给 Muse 的执行说明

请完整制作这一本中英双语动画绘本。先把本文件复制到自己的工作目录，后续只在该目录下的 shanhaijing-01-lu-shu/ 工作。源机器只用于读取本文件。不要读取凭据、修改网站、发布、购买额度或分享公开链接。只处理正文表的 18 行。每行是一页独立插画，不能把多页拼成一个画面。

第一步先检查工具和现有额度。需要一张角色参考图、18 幅方形首帧、18 条各 5 秒的图生视频。封面复用第 6 页首帧。若只能做一部分，按下方顺序尽量完成，保留可续做的进度。仅使用已有的生成额度，出现额外付费或授权要求时暂停相关操作。

先生成角色参考图，再试做 06、11、17 页，分别检查全身、近景和远景。三页合格后自动继续其余页，不用等人确认，也不重复生成合格页。若风格或角色不一致，沿用同一参考图重试问题页一次。每页最多一次纠错重试。遇到超时先查原任务，结果不明时记为 unknown，不能重复提交。记录每个任务 ID、状态和输出路径。恢复时跳过已有且验收通过的文件。

成功标准是可打开、可逐页翻看、有真实动作的完整绘本。不要只返回方案、提示词或一条拼接视频。若不能生成视频，保留首帧，明确标为 still_only。不得用平移、缩放、循环静帧或飘落特效冒充角色动画。

## 故事设定

- 中文书名《鹿蜀，谁在山那边唱歌？》　英文书名 *Lushu and the Voice Beyond the Hill*
- 适合 5–8 岁。鹿蜀读 lù shǔ，杻阳读 niǔ yáng。面向孩子的正文只用中文和英文两栏，不朗读页码、提示词、出处或拼音。
- 据《山海经·南山经》杻阳山条改编。原典写鹿蜀形似马，头白，身有虎纹，尾红，叫声像歌。寻找回声、落叶和练习倾听是本书原创情节。不可将原创情节说成古籍原文。
- 亲子问题放在末页下方，独立于故事正文。中文「如果你站在山谷里，只喊一个字，你想喊什么？」英文「If you could call out just one word in the valley, what would it be?」

## 画面与运动提示词

角色参考图保存为 reference/lushu.png。单张，无字，浅暖灰背景，完整四足，左前方四分之三视角。小马体形的鹿蜀，白色马脸从耳尖一直延伸到下巴，浅灰鼻吻，琥珀色大眼，奶白短鬃，两只竖起的马耳，蜜糖棕身体，两侧各三条深栗色弯虎纹，深棕小马蹄，一条蓬松朱红马尾。无角、无翅膀、无鞍、无缰绳。性格好奇，耳朵比表情更早作出反应。全书只有这一只鹿蜀，回声绝不能画成另一匹马。

每页首帧使用该参考图和以下通用提示词，加上对应行的「首帧」描述。先画静帧，再将该页静帧作为视频起始帧。不要用上一页末帧代替新构图。

> 温暖圆润的高品质 3D 儿童绘本，细绒毛、可摸的手作材质，柔和电影光，浅景深但背景完整。古代中国南方山谷，灰青色弧形岩壁面向溪流，溪边一块平坦的白石，左岸一棵红枫，右岸一丛青竹。地点关系始终不变。晨光逐渐过渡到金色黄昏。用前景叶片、清透中景与远处雾蓝山脊表现距离。方形构图，主要动作在中央 80% 内。角色清晰，面部和四肢比例固定。无文字、气泡、音符、声波、字幕、水印、拼贴、现代物件或其他动物。

每页视频使用以下通用提示词，加上对应行的「动作」描述。保持静音，后续由 StoryBloom 独立使用 MiMo TTS 茉莉配音，本次不生成音频。

> Animate the supplied first frame as one silent 5-second square shot, 720×720 or higher. Lock the camera and preserve the exact character, markings, anatomy, lighting and setting. Ease into the specified action, let the reaction read, then ease to a natural rest. Make the final pose match the start wherever physically plausible. Keep hooves grounded and animate ears, breathing and tail with natural follow-through. No camera motion, cuts, morphing, extra limbs, second creature, music, speech, sound effects or lettering. Show the echo only through Lushu’s delayed reaction.

## 正文与逐页提示词

| 页 | 中文 | English | 首帧 | 动作 |
|---|---|---|---|---|
| 01 | 杻阳山的早晨，雾还没睡醒。一条红尾巴，先从雾里钻了出来。 | Mist still slept on Mount Niuyang. A red tail was the first thing to wake up. | 晨雾远景，红枫下，鹿蜀背对镜头，身影朦胧，朱红尾尖清晰 | 红尾巴左右扫开薄雾，露出半边虎纹，薄雾又轻轻合拢 |
| 02 | 接着，露出两只白耳朵。左边听一听，右边听一听。 | Two white ears popped up. One listened left. The other listened right. | 低角度近景，白头从露水草丛后探出，两耳完整入画 | 左耳先转，右耳后转，头稍稍抬起，再放松 |
| 03 | 这是鹿蜀。别的小马嘶鸣，鹿蜀一张嘴，山里就有了歌。 | This was Lushu. Most little horses neigh. When Lushu opened his mouth, the hills filled with song. | 侧面中景，鹿蜀站在溪畔红枫下，白头朝向右方岩壁 | 胸口吸气，轻抬下巴，嘴巴自然张开再闭合，尾尖随后摆一下 |
| 04 | 今天，他只唱了短短一声。喂—— | That morning he sang just one short note. Hello! | 从鹿蜀肩后望去，远处弧形岩壁和溪水对岸清晰可见 | 他伸长脖子向远方轻唤，收回下巴，双耳竖起等候 |
| 05 | 隔了一小会儿，山那边也传来一声。喂—— | A moment later, a voice across the valley sang back. Hello! | 正面近景，鹿蜀闭嘴，背后是溪边白石 | 前两秒安静等待，随后双耳突然向前，眼睛睁圆，头偏向右边 |
| 06 | 鹿蜀高兴得尾巴都翘了起来。山那边，原来住着一个会唱歌的朋友！ | Lushu’s tail curled up with delight. A singing friend lived beyond the hill! | 封面级全身像，鹿蜀立在溪边白石旁，朝右前方微笑，红尾与三条虎纹清晰，山谷开阔 | 他开心地抬起一只前蹄再放稳，尾巴轻翘，耳朵弹动，恢复站姿 |
| 07 | 他拨开竹叶。竹子里面，只有风在吹口哨。 | He nudged the bamboo aside. Only the wind was whistling there. | 竹丛内向外看，白色鼻吻抵住交叠的两片青竹叶 | 鼻尖轻推叶片，眼睛向里张望，松开后竹叶弹回 |
| 08 | 他低头看水里。水里的家伙，也低头看他。 | He peered into the stream. Someone in the water peered right back. | 俯视近景，鹿蜀在岸上，水中只有与他上下镜像相连的倒影 | 低头眨一次眼，倒影同步，鼻尖触水，细小波纹散开后平静 |
| 09 | 鹿蜀冲着水面做了个鬼脸。咦，这个朋友只会学样，不会唱歌。 | Lushu made a silly face. This friend copied every move but never sang. | 水面低机位，脸与倒影同框，岸边一片红枫叶 | 鼻子皱起，嘴角歪一下再复原，倒影同步，身体不入水 |
| 10 | 他回到白石旁，试着唱了两声。喂，喂！ | Back by the white rock, he tried two notes. Hello, hello! | 正侧面中景，鹿蜀面朝开阔山谷，嘴巴闭合 | 两次清楚分开的短促张口，第二次下巴抬得略高，随后静止 |
| 11 | 他抿紧嘴巴，数着自己的心跳。一，二……喂，喂！ | He closed his mouth and counted his heartbeats. One, two… Hello, hello! | 脸部特写，白耳朵与眼睛完整，背景柔焦，嘴巴闭紧 | 嘴始终闭合，等待两秒，耳尖接连抖两下，露出惊喜的小笑容 |
| 12 | 这次，鹿蜀只用蹄子敲了敲白石。嗒！ | This time Lushu tapped the white rock with one hoof. Tap! | 特写，一只深棕前蹄悬在平坦白石上方，石边一片枫叶 | 前蹄敲一下石面，枫叶被震得轻跳，蹄子抬回原位，绝不连敲 |
| 13 | 嗒！山那边也有一只小蹄子吗？ | Tap! Did the hill have a little hoof too? | 低机位仰视，前蹄已落稳，鹿蜀抬头看岩壁 | 四蹄不动，耳朵朝向岩壁，目光由石面转向高处，疑惑地歪头 |
| 14 | 鹿蜀决定等朋友先唱。他等呀等，等到一片枫叶落在了头顶。 | Lushu waited for his friend to sing first. He waited so long that a maple leaf landed on his head. | 中景，红枫树下鹿蜀安静站着，一片红叶悬在白鬃上方 | 叶片慢慢旋转落到两耳之间，鹿蜀抬眼看，末尾停住，不倒放 |
| 15 | 他没出声，山那边也没出声。鹿蜀想了想，又轻轻说了一声。你好。 | He was quiet. So was the hill. Lushu thought for a moment, then whispered, “Hello.” | 近景，叶片仍在两耳之间，白脸朝岩壁方向，傍晚暖光 | 停顿、若有所思地眨眼，嘴唇轻动一下，叶子留在原处 |
| 16 | 你好。声音轻轻地回来了。鹿蜀忽然明白了，原来是自己的声音跑了一趟，又回来了！ | “Hello,” came the soft reply. Suddenly he knew. His own voice had gone on a trip and come back! | 侧后方中景，红叶在头上，岩壁占右半幅，金色斜光 | 鹿蜀转耳倾听，眼睛弯起，抬头时叶子滑落到身侧，落下后不再出现 |
| 17 | 鹿蜀朝着岩壁唱一句，停一停。回声就接一句。一只鹿蜀，唱出了两个人的歌。 | Lushu sang a line and paused. The echo sang it back. One little singer made a duet. | 黄昏远景，溪水弯向岩壁，只有一只鹿蜀站在左岸白石旁，头上没有叶子 | 先抬头轻唱两秒，再合嘴静听两秒，尾巴随节奏弯一下，微风掠过草地 |
| 18 | 太阳落山了。鹿蜀说，晚安。走了两步，他又停下来，等山谷也说一声，晚安。 | The sun slipped away. “Good night,” said Lushu. Two steps later he stopped to hear the valley say good night too. | 蓝紫暮色，背面全身像，鹿蜀走在回家小路上，远处溪流泛金光 | 向前走两小步，停稳后回头侧耳，红尾巴慢慢垂下，最后一秒安静定格 |

## 交付与验收

1. 目录下交付 cover.webp、stills/01.png 至 18.png、video/01.mp4 至 18.mp4、animated/01.webp 至 18.webp。统一两位页码。保留原始视频。若模型输出更长，选择保留完整动作的 5 秒并记录处理方式。无音轨，MP4 使用 H.264、yuv420p，适合浏览器播放。
2. WebP 从同页视频转出，优先 480×480、12 帧每秒、无限循环，质量从 82 起试。不可拉伸人物。第 14、16、18 页保留动作方向，结尾短暂停留并淡回首帧。若输出超过 3 MiB，优先减帧再调质量，保留原片。示例命令为 ffmpeg -i video/06.mp4 -an -vf "fps=12,scale=480:480" -c:v libwebp_anim -quality 82 -loop 0 animated/06.webp。若无此编码器，使用现有可用的 WebP 动画编码工具。
3. 输出 book.json，顶层字段 id、title、englishTitle、source、pages。id 为 lu-shu，pages 每项包含 page（数字）、zh、en、imageFile、videoFile，原样抄录双语正文，路径相对本目录。另存 progress.json，逐页记录状态、尝试次数、生成任务 ID、文件大小、时长、验收结果及失败原因，不包含密钥或签名链接。
4. 生成离线 index.html，内嵌正文数据，使用相对路径的 img 播放 WebP，显示中英文字和页码，支持上一页、下一页、键盘方向键及手机浏览。不要依赖联网字体、远程脚本或 fetch 本地 JSON。失败页显示对应静帧及明确提示。封面和亲子问题不计入 18 页。
5. 逐页解码检查时长 5 秒（允许误差 0.1 秒）、尺寸、无音轨、动画帧数大于 1、首中末画面有变化。检查第 8–9 页倒影跟随，第 10–13 页嘴与蹄的动作次数，第 14–17 页叶子连续性。校验正文与页序。输出 contact-sheet.jpg（每页中间帧，6 列 3 行）及 report.md，写清成功页数、失败页码、异常、耗时、实际可查的额度消耗和人工介入次数。无法测量就写未知。
6. 最后把整个目录打包成 shanhaijing-01-lu-shu.zip，返回下载文件及 06、11、17 页预览。若平台限制体积，可将视频原件单独打包。若不能回传压缩包，返回实际保存位置及可下载的文件清单。不要写回来源仓库。
