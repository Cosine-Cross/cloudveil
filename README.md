# 云幕 CloudVeil v1.3.1

[GitHub 仓库](https://github.com/Cosine-Cross/cloudveil) · [v1.3.1 发布包](https://github.com/Cosine-Cross/cloudveil/releases/tag/v1.3.1)

> 为网易云音乐桌面客户端接入 **Wallpaper Engine 动态壁纸** 的本地插件。  
> **v1.2 新增：** 深色主题、逐主题独立配色、强调色/遮罩色/玻璃底色定制、五层透明度、实时硬件编码 **NVENC H.264** 与 **Windows Graphics Capture**。  
> **v1.2.1 修复：** 校正 WGC BGRA → NVENC 的输入通道映射（此前红蓝颠倒，暖色变蓝灰）；深色主题默认遮罩从 62% 降到 34%，新增可调「壁纸鲜活度 / 色彩增强」。两张视频壁纸已逐张对照原片验收。
> **v1.2.2 新增：** 原生组件亚克力化——歌名信息条、全局/歌单搜索、次要按钮、卡片/浮层与导航外壳统一为带背景模糊、强调色折射与高光边缘的半透明亚克力材质。
> **v1.3.0 新增：跨厂商显卡自动检测与切换。** 自动枚举所有 DXGI 硬件适配器，按独显优先选择抓帧 GPU 与最合适的编码后端（NVIDIA NVENC / Intel Quick Sync / AMD AMF / Media Foundation / libx264），不再硬编码 RTX 4060 或 NVIDIA；面板可手动切换并显示实际硬件编码器。
> **v1.3.1 新增：NVIDIA 零读回流水线 + 内存紧急关闭。** WGC 纹理在 GPU 内经共享 D3D11 纹理、CUDA Graphics Interop 直接交给 NVENC GPU 输入，移除每帧 7 MB 的 Map/NumPy CPU 拷贝与 H2D；面板新增一键紧急关机按钮，系统可用内存过低时自动浮出红色「内存紧张 · 一键关闭云幕」，支持快捷键 `Ctrl+Alt+Shift+Q`。

<p align="center"><img src="docs/preview-appearance.png" width="390" alt="云幕 v1.2.1 深色外观工作室：分层透明度与壁纸鲜活度"></p>

**v1.2.2 原生组件亚克力：** 歌名信息条不再是深色实心块，壁纸的颜色会透过 `backdrop-filter` 模糊后形成冷暖渐变的磨砂玻璃，强调色在玻璃左上角形成柔和折射。

<p align="center"><img src="docs/preview-acrylic.png" width="860" alt="v1.2.2 歌名信息条亚克力效果"></p>

## 跨厂商显卡自动检测（v1.3.0）

不再假设电脑配备 RTX 4060。守护进程启动时调用 `gpu_worker.py --list-gpus`，通过 **DXGI `EnumAdapters1`** 枚举真实硬件适配器（自动排除 Microsoft Basic Render Driver 软件适配器），读取名称、厂商 ID、设备 ID、专用显存和共享内存；本机实际返回：

| DXGI ID | 适配器 | 厂商 | 显存 | 首选编码后端 |
| --- | --- | --- | ---: | --- |
| `0` | NVIDIA GeForce RTX 4060 Laptop GPU | NVIDIA | 7957 MB 专用 | NVENC H.264（PyNvVideoCodec，P6 HQ / 30 Mbps） |
| `1` | Intel(R) UHD Graphics | Intel | 128 MB 专用 + 8000 MB 共享 | Intel Quick Sync H.264（PyAV `h264_qsv`） |

**自动策略：** 有 NVIDIA/AMD 独显（专用显存 ≥512 MB）时优先独显；否则选择显存/共享内存最大的硬件集显。选定适配器决定 WGC 在哪张 GPU 上创建 D3D11 设备并抓取纹理；编码器按实际适配器厂商自动选择，运行时若首选不可用会自动向下回退，不黑屏：

| 检测到的适配器 | 第一优先（硬件） | 第二回退 | 最终通用回退 |
| --- | --- | --- | --- |
| NVIDIA（GTX 10 系及以上带 NVENC） | `nvenc` → PyNvVideoCodec **NVENC H.264** | `h264_mf`（Windows Media Foundation） | `libx264` 软件 H.264 |
| Intel 核显/Arc | `qsv` → **Intel Quick Sync H.264**，NV12 输入 | `h264_mf` | `libx264` 软件 H.264 |
| AMD 独显/APU | `amf` → **AMD AMF H.264**，low-latency/speed/CBR | `h264_mf` | `libx264` 软件 H.264 |
| 其他/虚拟 GPU | `h264_mf`（系统可用时） | `libx264` 软件 H.264 | 旧 PrintWindow + Pillow JPEG 仅作 WGC/全部 H.264 都不可用时最后兜底 |

**本机真实验证（同时装有 RTX 4060 + Intel UHD 的华硕笔记本）：**

- 默认 `auto` 选中 NVIDIA，`status.encoder=NVENC H.264`, `encoderBackend=nvenc`, `encoderHardware=true`，30 fps、P6 HQ。
- 在面板「显卡捕获与编码」下拉切到 **Intel(R) UHD Graphics**：后台自动重启 worker，变为 `encoder=Intel Quick Sync H.264`, `encoderBackend=qsv`, `encoderHardware=true`；`nvidia-smi` 进程表中 Python 消失（确认不再使用独显），Intel WGC 抓取 + QSV 编码稳定约 **30 FPS**，HLS 段解码为 H.264 High、1588×1128、PTS 连续、色彩与 WGC 原始帧一致。随后在 UI 切回「自动选择」，重新选择 RTX 4060 + NVENC。
- 强制 `x264`：Intel UHD 抓取 + libx264 `veryfast/zerolatency/CRF18` 实测约 30 fps，但约消耗 2 个逻辑核心，定位为软件兜底而非首选。
- 强制 `mf`：Media Foundation 在本机实测约 30 fps，输出 H.264 Constrained Baseline，正常解码；编码器是否走硬件取决于系统 MFT 驱动。
- **AMD AMF 路径已实现并包含自动回退，但开发机没有 AMD GPU，未能在真实 AMD 硬件上实测**；如 AMF 驱动不兼容，会自动落到 Media Foundation 或 libx264，不会停在错误编码器。旧款无 NVENC 的 NVIDIA 卡同理回退。

**在面板切换：** 打开「动态壁纸」面板 →「界面氛围」→「显卡捕获与编码」下拉，含「自动选择（推荐 …）」和每张检测到的 GPU（显示厂商/型号/对应编码器）。下方状态实时显示当前实际运行的 GPU、编码器与硬/软件编码；底部状态栏同步例如 `Intel Quick Sync H.264 · Intel(R) UHD Graphics · 1588 × 1128`。设置持久化为 `gpuAdapter:"auto"|"0"|"1"`、`gpuEncoder:"auto"|"nvenc"|"qsv"|"amf"|"mf"|"x264"`，也可用环境变量 `NCMWE_GPU_ADAPTER` / `NCMWE_GPU_ENCODER` 覆盖。

<p align="center"><img src="docs/preview-gpu-auto.png" width="320" alt="自动选择 NVIDIA RTX 4060 + NVENC"><img src="docs/preview-gpu-intel.png" width="320" alt="手动切换到 Intel UHD Graphics + Quick Sync"></p>

## CPU 优化：NVIDIA 零读回流水线（v1.3.1）

v1.3.0 的 NVENC 虽已在 GPU 编码，但每帧仍经过 `CopyResource → staging → Map → NumPy 行拷贝 → PyNv CPU 输入缓冲 → H2D 上传`。v1.3.1 对 NVIDIA 默认改成 **完全不回读 CPU**：

```text
WGC frame (D3D11 BGRA8, RTX 4060)
  → CopyResource → 自己的 D3D11 共享纹理（GPU 内拷贝）
  → CUDA Graphics Interop 注册一次 → MapResources → 映射 cudaArray
  → cudaMemcpy2DFromArrayAsync → CUDA 线性设备缓冲（并在 GPU 内复制最后 1 列凑偶宽）
  → Unmap → PyNvVideoCodec CreateEncoder(..., usecpuinputbuffer=False) → NVENC P6 HQ / CBR30M
```

CPU 线程只剩驱动提交/事件同步，抓取像素不再经过系统内存上的 NumPy 拷贝或 H2D；worker 的 RSS 同时减少约 13 MB。实现只用 PyNvVideoCodec 自带的 `cudart64_12.dll` 和 ctypes，不需要新装 CUDA Toolkit / torch。若旧驱动或特殊系统不支持互操作，会记录警告并自动回退到 CPU-input NVENC；可用 `NCMWE_NVENC_INPUT=cpu` 强制旧路径作比较。Intel QSV / AMD AMF / Media Foundation / x264 仍走原有通用缓冲路径。

**同一台 RTX 4060 Laptop、同一 Hikari 壁纸、30fps、P6 HQ 30Mbps、窗口可见的配对采样（各 10 秒；原始记录见 `docs/benchmark/03-zero-copy-v1.3.1.json`）：**

| 指标 | v1.3.0 CPU-input NVENC | v1.3.1 CUDA-interop GPU-input | 变化 |
| --- | ---: | ---: | ---: |
| Worker 捕获阶段 `readMs`（每帧） | 4.76 ms（反复实测约 4.1–4.8） | **0**（不读回） | 读回移除 |
| Worker `encodeMs`（含同步/提交，每帧） | 2.71 ms | **2.58 ms**（含全部 GPU 拷贝） | 基本持平 |
| Worker 每帧 CPU 提交总耗时 | 7.47 ms | **2.58 ms** | **−65.5%** |
| Python worker 进程 CPU（单逻辑核 %） | 18.7% | **8.9%**（另一次 7.5–9%） | **约 −52%** |
| Worker 工作集 RSS | 308.4 MB | **295.6 MB** | **−12.8 MB** |
| 有效帧率 | 28.78 FPS | **29.22 FPS** | 相当（保持 30fps 输出） |
| 六个相关进程 CPU 合计（单核 %） | 102.9% | 100.0% | 同轮约 −3%，存在调度噪声 |

> 说明：整体 CPU 的大头已是 Chromium/CEF 的 H.264 硬件解码与逐帧合成（测量时 `cloudmusic` GPU+renderer 约 70–79% 单核），这一部分不会因编码器零拷贝而同比下降。另一轮新路径总 CPU 为 83.3%，同版波动明显；确定且可重复的收益是 **worker 自身 CPU 约减半、每帧 CPU 提交时间约降 65%、worker 内存约降 13 MB**。关闭壁纸/插件后原生网易云本机基线约 3.3% 单核，说明这些负载确实来自动态壁纸渲染。

## 内存过高时的一键紧急关闭（v1.3.1）

不等整个插件自然退出，任何时候都可以立即释放整条流水线：

1. **面板右上角电源按钮**（主题切换与 × 之间）——始终可用，一键紧急关闭。悬停红色提示「紧急关闭云幕并释放内存」。
2. **系统内存紧张时自动浮出的红色按钮**：当 Windows 可用物理内存 ≤ `max(512MB, 总内存×6%)`（16GB 机器默认 960MB）时，右下角动态壁纸胶囊上方自动出现 **「内存紧张 · 一键关闭云幕」**，副标题显示当前可用内存与云幕进程 RSS；点击立即关闭。高于阈值时不打扰；`watch` 区间仅作后台状态，不显示红色按钮。
3. **快捷键 `Ctrl+Alt+Shift+Q`**（网易云窗口聚焦时任意时刻，即使面板关闭）。
4. 外部命令行 `stop.cmd` 仍可用（适合界面完全无响应时）。

触发后调用 `POST /api/shutdown`：worker 编码进程结束、GPU/CUDA 资源释放、Wallpaper Engine 私有弹窗关闭、HLS 临时分片删除、daemon 与 CDP/HTTP socket 退出、注入的 `<video>`/hls.js/亚克力 CSS/按钮全部移除，网易云音乐恢复原生界面。**实测通过红色 SOS 按钮触发：API 停止、daemon 与 worker 进程均不存在、`window.__NCMWE_PLUGIN__===null`、`#ncmwe-ui-host` 与 `#ncmwe-backdrop` 已移除、根节点恢复原生。**

内存遥测（`GET /api/state` → `memory`）：`totalMB` / `availableMB`、`pressure: normal|watch|high`、`thresholdMB`、`daemonRSSMB`、`workerRSSMB`、`workerPeakRSSMB`、`pluginRSSMB`（daemon+worker；不把 Chromium 全部进程算作插件私有）。worker 每 0.5 秒用 Windows `GetProcessMemoryInfo` 上报 RSS/Peak，daemon 实时读取系统可用内存。`NCMWE_MEMORY_LOW_MB` 可覆盖紧急阈值（自动化测试时用大阈值验证过红色按钮出现与一键释放；正式默认按 6% 规则）。这只是手动逃生阀，不会在用户不知情时自动杀插件。

<p align="center"><img src="docs/preview-shutdown.png" width="320" alt="v1.3.1 面板右上角电源紧急关闭按钮"><img src="docs/preview-memory-sos.png" width="320" alt="内存紧张时浮出的红色一键关闭按钮（测试时人为提高阈值触发）"></p>

## 安装状态（本机参考环境）

- 插件目录：本仓库根目录（Windows x64；本机测试目录位于用户的 workspace 下）。
- 开始菜单快捷方式 **「云幕 · 网易云音乐动态壁纸」** 已存在；`start.cmd` / `stop.cmd` / `status.cmd` 可直接用。
- 当前后台：`node src/daemon.mjs` + `python src/gpu_worker.py`，默认 `auto` 自动选中 RTX 4060 的 WGC + NVENC；可随时切换 Intel UHD 的 WGC + Quick Sync。其它电脑按上表自动选择自己的硬件与编码器。
- 本机为验证 RTX 路径，曾把 `wallpaper64.exe` 的 `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` 从 `GpuPreference=0;` 改为 `GpuPreference=2;`；这是本机调优而非插件硬依赖。v1.3.0 的 Intel 抓取测试是在 Wallpaper Engine 仍由 NVIDIA 渲染时完成跨适配器 WGC 抓取，证明抓取端不需要固定同一张卡。普通用户无需手工编辑注册表，除非自己想指定 WE 的渲染 GPU。
- 当前配置仅保存在本机 `data/config.json`（不纳入公开仓库），首次运行会生成默认配置。v1.3.0 验收时保留了用户在面板的实时选择（深色、Hikari 壁纸、色彩增强 60%、GPU 选择已恢复为 `auto`）。

## 功能

### 动态壁纸

- 自动发现 Steam 创意工坊订阅、`myprojects`、内置项目中的视频、场景、网页壁纸（本机 21 张，自动跳过只有 preset/dependency 的 `3344723039`）。
- 选中即应用：Wallpaper Engine 自己渲染视频/场景/网页；弹窗在屏幕外运行，不占任务栏。
- 搜索、按类型筛选、预览、一键切换；刷新页面/改变窗口大小自动恢复/适配。
- 暂停壁纸会释放弹窗与捕获进程并精确还原网易云音乐原界面。

### 深色、调色、透明度（v1.2 新增）

点击面板右下角「动态壁纸」→「界面氛围」卡片右侧的 **「调色与透明度 ›」** 打开 *外观工作室*。面板头部还有 ☀ / ☾ 快捷开关，一键切换浅色/深色。

| 分区 | 能力 |
| --- | --- |
| 主题 | **浅色 · 云白**、**深色 · 夜幕**。两套主题**各自保存**强调色、遮罩色、玻璃底色、壁纸遮罩浓度、色彩增强和四个玻璃透明度，来回切换不会丢失自定义；首次进入主题使用调校好的默认值（浅色遮罩34% / 鲜活度40；深色遮罩34% / 鲜活度60）。 |
| 配色灵感 | 每套主题 6 个色板：浅色「云白、樱雾、薄荷、海盐、琥珀、紫藤」；深色「夜幕、深海、极光、暮紫、余烬、墨银」。点击整套替换三色，并实时应用到云幕 UI 与网易云原生 token 驱动的控件。 |
| 自定义调色 | **强调色**（按钮、选中导航、播放/进度、滑杆、喜欢标记、云幕按钮/高亮）、**壁纸遮罩色**（覆盖在动态壁纸上的氛围色）、**玻璃底色**（侧栏、顶栏、底栏与云幕面板）。支持原生取色器和 HEX 输入（`#RRGGBB` / `#RGB` / 省略 `#`，自动规范大小写）。 |
| 分层透明度 | **壁纸遮罩 0–80%**、**侧栏玻璃 0–100%**、**顶栏玻璃 0–100%**、**播放条玻璃 0–100%**、**云幕面板 0–100%**。每个滑杆单独控制一层；越低壁纸透出越多，毛玻璃模糊仍在。 |
| 壁纸鲜活度 | **色彩增强 0–100%**：只对壁纸画面做 CSS 的饱和度、对比度、亮度补偿，抵消半透明遮罩/毛玻璃造成的灰感；不修改视频码流或壁纸文件，0% 即原始轻微提亮。深色默认60%（约1.59倍饱和度），浅色默认40%。 |
| 恢复默认 | 只恢复**当前主题**的三种颜色、遮罩、鲜活度和四个玻璃透明度；不影响另一主题、壁纸、背景虚化(blur)和 FPS。 |
| 流畅度 | 12 / 18 / 24 / 30 / 60 FPS 可选。GPU 路径下实际 FPS 受源壁纸帧率限制（你订阅的两张视频均为 30 fps，选 60 时自动输出 30 fps 实时节奏，状态栏显示实际值）。 |

深色不是简单把页面反色：网易云音乐在 `<html>` 上有语义颜色 token。云幕在深色模式下重映射 `--colorBlack1..12`、`--colorSidebar*`、`--colorFunction*` 等为浅色文字/深色浮层，保留专辑封面、头像、插画和动态壁纸原色；同时用自定义强调色覆盖 `--colorPrimary*`、`--colorSecondary1*` 等，所以换成橙色/蓝色时原生选中导航、播放按钮、喜欢红心、进度条也会一起变色。深色主题还给原生内容文字/图标加了柔和的深色描边阴影，让浅色壁纸上的白字仍可读；如果更喜欢强烈的暗调沉浸，可提高壁纸遮罩；若更在乎色彩，保持低遮罩并提高鲜活度即可。

### 原生组件亚克力材质（v1.2.2 新增）

网易云原本在歌曲/评论页用一个不透明 `StyledStickyMask` 填满歌名信息条，并且在多个原生控件里用实心 token 背景。云幕没有改网易云文件，而是由 `glass.css` 在 `html.ncmwe-active` 命名空间内重材质化，关掉插件即自动还原：

| 原生层 | 改造前 | v1.2.2 亚克力材质 |
| --- | --- | --- |
| 歌名/歌手/发行日期 sticky 信息条 | `rgb(3,13,26)` 实心深蓝色块 | 半透明强调色混合底 `rgba(18,50,74,.72→.32)` + `backdrop-filter: blur(24px) saturate(1.62) brightness(1.025)` + 左上角主题强调色径向折射光晕；保留原生滚动裁切逻辑 |
| 顶部全局搜索框 | 透明线框/内部独立实色 | 强调色调和的冰晶玻璃胶囊：半透明强调色渐变 + `blur(20px) saturate(1.62)` + 高光内边缘；聚焦时强调色描边和外发光 |
| 歌单内搜索按钮、输入胶囊 | `rgba(12,27,46,.88)` 高实心深色药丸 | 同样的强调色晶体渐变 `.62→.32`，半透明、背景模糊、细高光边与阴影；展开/聚焦时沿用原生布局 |
| 次要操作按钮（下载/更多/数量等） | 扁平 `rgba(237,241,249,.075)` 灰片 | 半透明强调色水晶按钮 `.62→.32`（通过与环境玻璃色混合保证白银强调色也清晰）、圆角描边、顶部镜面高光、悬浮提亮与柔和投影 |
| 侧栏 / 顶栏 / 播放条外壳 | 只有统一底色与模糊 | 保留用户透明度滑杆，叠加主题强调色的定向折射光斑、更细腻的 `saturate(1.48~1.5)` 磨砂与内侧高光，不再是单一深色平面 |
| 原生卡片、浮层、弹层 token | `--ncmwe-native-card .88`、`elevated .975`、浅色纯白 | 基础卡片 `.62`、抬升浮层 `.78`（浅色白玻璃 `.68/.82`），由玻璃底色与强调色混合的色相驱动，半透明透气但保留对比度 |
| 原生内容文字 | 深色下白字直接压在浅壁纸上 | v1.2.1 起用两层墨色 `text-shadow`/`drop-shadow`，亚克力后仍可读 |

材质变量由 `applyThemeToDom` 根据当前主题的玻璃底色、强调色与亮度实时派生：`--ncmwe-acrylic-strong/mid/soft`（主体玻璃）、`--ncmwe-acrylic-accent-a/b/border`（强调色晶体控件）、`--ncmwe-acrylic-search-a/b`（搜索胶囊）、`--ncmwe-acrylic-text-shadow`（文字墨边）。因此切换「夜幕/深海/极光/…」与自定义 HEX 时，原生组件的玻璃颜色也同步改变，且只影响页面合成，不改变壁纸码流。`backdrop-filter` + `-webkit-backdrop-filter` 同时下发以兼容 CEF Chromium 91。

已实拍验证：深色歌名信息条（壁纸的粉/紫/金透过磨砂层可见）、浅色歌单页（白底微粉玻璃搜索/按钮，深色字仍可读）、深色主页（强调色冰蓝搜索胶囊、侧栏/底栏折射光斑）、深色歌单页（数量/下载/更多为半透明蓝水晶，歌单内容仍高透传壁纸）。所有覆盖都带 `!important` 仅针对具体原生类名，容器定位、圆角布局、滚动与点击逻辑不重写。

### GPU 性能管线（v1.2 新增，v1.3 跨厂商）

| 阶段 | v1.0–v1.1（CPU 路径，保留为 fallback） | v1.2（默认 GPU 路径） |
| --- | --- | --- |
| 抓帧 | GDI `PrintWindow` → 系统内存 | **Windows Graphics Capture**：在所选 DXGI 硬件适配器（NVIDIA / AMD / Intel）上创建 D3D11 设备，直接抓取 Wallpaper Engine 窗口的 BGRA8 纹理；弹窗不在显示器上出现 |
| 帧传输 | Python ctypes 读回 | D3D11 `CopyResource` 到 staging → Map 读入 NumPy（唯一 CPU 拷贝，约 7 MB/帧） |
| 编码 | Pillow **软件 JPEG** q82，单线程 | 自动选择：NVIDIA **NVENC**（PyNvVideoCodec P6 HQ / CBR 30 Mbps；v1.3.1 默认 CUDA Graphics Interop GPU 输入、零 CPU 回读）；Intel **QSV**、AMD **AMF**（PyAV `h264_qsv/h264_amf`，NV12）；通用 **Media Foundation** 或 **libx264** CPU 回退。WGC 的 B,G,R,A 暂存对应 NVENC 的 **`ARGB`** 输入枚举（已用实际流验证）；PyAV 路径通过 libswscale 转 NV12/YUV420P |
| 封装 | 无（JPEG） | PyAV 19.1.0 将所有后端输出按关键帧分组封装成独立 MPEG-TS 分片 + 动态 HLS 播放列表，持续保留约 8 秒滑窗；时间戳用 QPC 墙钟生成并严格递增 |
| 页面显示 | `<img>` 原生 MJPEG，CPU/CEF 解码 | **hls.js 1.5.20 + MSE** → `<video>`，Chromium 使用 GPU 硬解；背景层、毛玻璃和 UI 完全不变 |
| 自动降级 | — | 编码器级：NVENC/QSV/AMF → Media Foundation → libx264；只有 WGC/WinRT 或整个 GPU worker 启动失败时才回到旧 CPU JPEG，状态栏显示 `JPEG (CPU)`；不会黑屏 |

**关于 DXGI Desktop Duplication：** 最终抓帧采用 Windows.Graphics.Capture（WGC），**没有采用 `IDXGIOutputDuplication::DuplicateOutput` 桌面复制**。原因是桌面复制只能读取某个物理显示器最终合成后的像素，而被云幕藏在屏幕外 `(-20000,-20000)` 的 Wallpaper Engine 弹窗在任何显示器上都没有可见像素，纯桌面复制抓不到它；若把弹窗放到屏幕上可见位置，就会遮挡用户或混入网易云窗口。WGC 直接从 DWM 拿到该窗口在 RTX 4060 上的 D3D11/DXGI 纹理，可离屏抓取、无 GDI，满足“GPU 抓帧 + NVENC”的优化目标。编码端按要求使用了 NVENC。WGC 需要 Windows 10 1903+ / Windows 11，本机已验证。

### GPU 文件

```text
cloudveil/
├─ start.cmd / stop.cmd / status.cmd / install.cmd / uninstall.ps1
├─ package.json                     v1.3.1
├─ requirements.txt                 GPU Python 依赖精确版本（已安装到 .pydeps/）
├─ assets/cloudveil.ico|png         原创云幕图标
├─ docs/preview-appearance.png      深色外观工作室：透明度与色彩增强60%
├─ docs/preview-acrylic.png          v1.2.2 歌名信息条磨砂亚克力实拍（裁剪）
├─ docs/preview-gpu-auto.png         v1.3 自动选择 NVIDIA + NVENC 的面板实拍
├─ docs/preview-gpu-intel.png        v1.3 手动选择 Intel UHD + Quick Sync 的实拍
├─ docs/preview-shutdown.png         v1.3.1 面板电源紧急关闭按钮实拍
├─ docs/preview-memory-sos.png       v1.3.1 内存紧张 SOS（阈值覆盖测试触发）
├─ docs/benchmark-chart.png         优化前后 FPS / CPU 实测对比图
├─ docs/benchmark/*.json            优化前后 10 秒采样的原始数据
├─ data/config.example.json         默认配置示例（运行时 data/config.json 自动生成，已 gitignore）
├─ data/hls/                        运行时 HLS 分片（暂停/退出时自动清理）
├─ logs/daemon.log                  守护进程与 GPU worker 诊断日志
├─ src/
│  ├─ launcher.ps1 / daemon.mjs / config.mjs / we.mjs / cdp.mjs
│  ├─ gpu_worker.py                 WGC + D3D11 staging + NVENC + MPEG-TS/HLS
│  ├─ capture_worker.py             旧 CPU PrintWindow+Pillow worker（fallback）
│  └─ renderer/
│     ├─ glass.css                  动态主题变量 + 深色 token 重映射 + 玻璃
│     ├─ plugin.js                  壁纸库、实时 HLS/MJPEG 播放、外观工作室
│     ├─ hls.min.js / hls.LICENSE.txt  hls.js 1.5.20（Apache-2.0）
│     └─ ...
├─ src/memory.mjs                   系统内存压力纯函数（normal/watch/high）
├─ test/config.test.mjs             8 项配置/GPU 选择单测；test/memory.test.mjs 2 项内存阈值单测
└─ .pydeps/                         本地安装的 WinRT/PyNvVideoCodec/PyAV 等（不进源码包）
```

## 实测帧率与资源对比

![优化前后实测对比](docs/benchmark-chart.png)

同一台机器：i9-14900HX / 32 线程、RTX 4060 Laptop GPU 8 GB、Intel UHD 核显、2560×1600@150%、网易云音乐 Microsoft Store 版 3.1.23.0（CEF Chromium 91）、Wallpaper Engine 2.9.74。同一视频壁纸《咲弥 Saya》，源视频为 **3840×2160、30 fps、12 秒 H.264**（PyAV 读取确认两张订阅视频都是 30 fps）。每个样本为 **10 秒**，有效 FPS = API `frameSeq` 增量 ÷ 实际经过秒数。原始数据见 `docs/benchmark/01-before-cpu-jpeg.json`、`docs/benchmark/02-after-gpu-nvenc.json`。

| 指标 | 优化前：CPU PrintWindow + Pillow JPEG | 优化后：WGC(D3D11) + NVENC H.264 | 变化 |
| --- | ---: | ---: | ---: |
| 设置目标 FPS | 24 (旧上限) | 60（源只有 30，实际 30） | — |
| 有效 FPS（frameSeq/秒） | **24.28** | **29.07** | **+4.79 (+19.7%)** |
| 编码器自报 FPS | 23.9 | 29.9 | +25.1% |
| 画面尺寸 | 1587×1128 JPEG | 1588×1128 H.264（宽度补 1px 偶数对齐） | ≈相同 |
| 单帧/分片码流 | JPEG ≈258 KB/帧，≈6.2 MB/s | H.264 30 Mbps CBR，实测约 1.9 MB/秒(30帧) | 带宽/磁盘下降约 70% |
| Python 捕获/编码进程 CPU | **58.6%** 单逻辑核 | **16.5%** 单逻辑核 | **−71.8%** |
| Node 守护/中继 CPU | 2.3% | 1.2% | −47.8% |
| 网易云音乐主进程 CPU | 5.5% | 3.3% | −40% |
| 网易云音乐 renderer CPU | 58.1% | 35.9% | −38.2% |
| 网易云音乐 GPU 进程 CPU | 103.8% | 41.2% | −60.3% |
| Wallpaper Engine CPU | 8.3% | 8.0% | −3.6% |
| 以上六个进程合计（单逻辑核百分比） | **236.6%** | **106.1%** | **−55.2%** |
| 应用/编码进程实际显卡 | RTX 4060 只给云音乐 UI；WPE 在 Intel 核显，插件纯 CPU | `wallpaper64.exe`、`python.exe`(WGC+NVENC)、`cloudmusic.exe` 均在 RTX 4060 列表 | 全链路统一到独显 |
| NVIDIA 遥测（优化后采样区间） | encoder/decoder 均 0，壁纸引擎不在独显进程表 | NVENC encoder 13–22%，decoder 22–28%，GPU 总利用率 43–48%（含桌面/其他程序） | 硬件编码/解码生效 |

> 备注：上表是 v1.2.1 最终代码在同一张《咲弥 Saya》上的 10 秒样本。优化前基线采于浅色主题、遮罩 42%、虚化 0；优化后是深色主题、遮罩 34%、色彩增强 60%、虚化 0（多了 CSS `saturate/contrast/brightness` 的 GPU 合成成本），仍取得更低 CPU 与更高帧率。不同时刻系统其它程序负载会带来波动：同版代码在另一轮 10 秒采样为 30.99 FPS / 六进程合计 114.9%，因此合理范围约为 29–31 FPS；旧管线已知波动区间约 19.7–24.3，在交互/截图较多时更容易掉到 20 左右。新管线达到 30 fps 源上限后留有余量，不再受 JPEG 编码器吞吐限制。

### 色彩与清晰度验证（v1.2.1 更正）

颜色发灰的根因有两层，均已处理：

1. **实际流里红蓝通道确实反了**：WGC staging 的字节顺序是 `B,G,R,A`；PyNvVideoCodec 的格式名按自己的内部枚举命名，这个布局必须传 **`'ARGB'`**。v1.2.0 曾误改为 `'ABGR'`，且只用一个把 RGB 数组当作原始帧的离线测试“验证”，没有核对真正运行的 worker 输出，导致网页端把暖棕色的 Saya 渲成蓝灰、把暖粉白的 Hikari 渲成冷紫灰。v1.2.1 已改回 **`'ARGB'`**，并做了三项运行态验收：① 直接解码正在播放的 HLS 分片，Saya RGB 均值应为 **R>G>B**；② 与原 MP4 首帧比较色相；③ 截图确认皮肤、烛光、花瓣为原画暖色。
2. **深色遮罩把鲜艳度压掉了**：旧深色默认遮罩 62%（渐变最深处 62%、最浅处约 36%）叠在本来就很浅的 Hikari 上，几乎只剩下灰白色；即使通道修正后仍会显得灰。v1.2.1 把深/浅主题的默认壁纸遮罩都调为 **34%**，深色默认 **色彩增强 60%**（饱和度约 1.59×、对比度 1.048×、亮度 1.067×），浅色默认 40%；并给深色下的原生内容文字加柔和墨色描边，保证浅色壁纸上的可读性。该增强只作用于页面渲染，不改变原始视频或编码流；可在外观工作室「壁纸鲜活度」随时 0–100% 调整，按主题独立记忆。
3. **编码档位从激进低延迟切到高画质**：最初 `P3 + low_latency + 12 Mbps CBR`；最终 **`P6 + high_quality + fullres multipass + CBR 30 Mbps`**。以下数字由**实际运行的 `GpuPipeline`** 抓取一张 WGC 原始帧（1587×1128）、直接用其真实 NVENC encoder 编 30 帧后解码对比，不再使用模拟输入：

| 编码 | 体积参考 | PSNR（RGB 全分辨率，越高越好） |
| --- | ---: | ---: |
| 旧 Pillow JPEG quality 82 | 261 KB/帧 | 38.34 dB |
| 旧低延迟试验 NVENC P3 12 Mbps（通道错误，已弃用） | — | 不可用（颜色错误） |
| **最终 NVENC P6 high_quality 30 Mbps fullres，`ARGB`** | 约 122 KB/帧（基准） | **40.94 dB（> JPEG q82 +2.60 dB）** |

解码出的真实帧为暖棕/金色，Saya 参考帧均值 RGB≈(76.8, 64.3, 58.7)，NVENC 解码帧≈(74.7, 61.9, 58.0)，没有通道交换；Hikari 原始 MP4 首帧均值 RGB≈(229,224,230) 本身是接近白色的淡紫/奶油色调，WGC/NVENC 原始帧≈(230,224,229)，是源片本来的低饱和粉彩而非渲染发灰，现已用低遮罩 + 肉眼可见的桃粉/金棕线条保留其层次。放大到 100% 检查：发丝、花瓣、蜡烛和暗部渐变均保留，无可见色带；编码器实测约 164–200 fps 的吞吐远高于 30 fps 需求。H.264 是 4:2:0；30 Mbps 码流对本地回环、磁盘/内存无压力。若想换画质/带宽，可在 `gpu_worker.py` 改 `preset/bitrate`，或设置 `NCMWE_GPU_BITRATE`（默认 30000000）。

### 其他 v1.2.1 / v1.2.2 验证

- 主题切换：浅色 ⇄ 深色各自保存。旧版曾验证浅色遮罩改到 46% 后切深色再切回可恢复；v1.2.1 将两套主题默认重调为遮罩 34% / 鲜活度 40%(浅) 和 34% / 60%(深)，`vivid` 与颜色、透明度一起进入每主题的 `themeMemory`，范围夹取 0–100。深色下侧栏、顶部、底栏、歌曲列表、喜欢心形、播放控件均正常。
- 配色预设：深色点「深海」→ 配置写入 `accent=#38bdf8, veil=#030d1a, surface=#0c1b2e`，云幕 UI、原生选中导航（Favourite）、播放按钮、进度条、喜欢图标全部同步变蓝；再点其他项不残留旧色。
- 自定义 HEX：输入 `ffb347` → 存储 `#ffb347`，云幕与原生强调色同步变琥珀，按钮文字自动切深色保证对比度。
- 分层透明度：侧栏 86% → 35%，DOM inline `--ncmwe-sidebar-a` 变 `rgba(12,27,46,.35)`，配置文件写入 `opacity.sidebar=0.35`；肉眼可见侧栏更透、壁纸透出更多；恢复原值后回到 0.86。
- 色彩增强：把「色彩增强」从默认 60% 滑到 80%，API `settings.vivid=80`，页面 `video` computed filter 立即变为 `blur(0px) saturate(1.779) contrast(1.064) brightness(1.081)`；松手后配置落盘，再恢复 60%。
- 两张壁纸都做了原始视频 → WGC → H.264 解码 → 页面截图验收：Saya 恢复为金棕/琥珀暖色，烛光、花瓣、肤色正确；Hikari 恢复桃粉、金棕与淡紫层次。Hikari 原画本身极浅、平均饱和仅约 4.4%，所以它不会像 Saya 一样浓烈；想更浓可把色彩增强往上调，想自然可调低，不必改码流。
- 恢复当前主题默认会把该主题的三色、遮罩、色彩增强、四个透明度恢复到内置值（深色内置粉强调色「夜幕」）。v1.2.2 验收后，本机仍保留面板里的用户选择：Hikari 壁纸、深色、遮罩 34%、色彩增强 60%、blur 0、FPS 60、「深海」蓝色强调色。
- v1.2.2 亚克力验收：深色歌名信息条 computed style 为径向强调色渐变 + 线性半透明玻璃 + `blur(24px) saturate(1.62) brightness(1.025)`，实拍可见背后壁纸色；首页搜索胶囊为 accent-tinted `rgba(47,157,208,.38→.15)`、`blur(20px) saturate(1.62)`；歌单搜索/次要按钮为 `rgba(47,157,208,.62→.32)` 半透明水晶且截图中透过按钮仍可见壁纸轮廓。切到浅色主题同样验证通过（白/粉玻璃、深色原生文字可读），随后恢复用户深色「深海」。
- 10 项单元测试通过（`node --test test/*.test.mjs`）：8 项配置/GPU（范围夹取/HEX、配置往返、旧 v1 迁移、双主题、GPU 适配器/编码器选择、真实壁纸发现、公开 API 不泄路径、默认选择）+ 2 项内存压力阈值（6%/512MB 下限、环境变量覆盖/非法值）。
- GPU 长稳：WGC+NVENC 连续运行并播放超过 2 分钟；期间定位并修复两个长稳问题：Windows 文件替换竞争（播放列表读取时重试）与 `time.monotonic` 15.6ms 量化导致的重复 PTS（改用高精度 `perf_counter` + 严格递增保护）。修复后无 mux 错误/无 worker 退出。HLS 播放延迟约 1.0–1.3 秒，实时边沿稳定跟随，不会累积漂移。
- 窗口最小化时 Chromium 自动暂停 `<video>`，hls.js 保持附着并继续接收直播分片；恢复可见时自动跳到直播边沿并继续播放（不销毁/重建会话）。
- 如果 GPU worker 出错或运行环境缺 `.pydeps`：daemon 自动回退 CPU JPEG（最多一次），UI 状态显示编码路径。

## 使用

1. 从开始菜单打开 **云幕 · 网易云音乐动态壁纸** 或本目录 `start.cmd`。已运行则只把网易云窗口恢复到可见。
2. 点击网易云音乐右下角红色/主题色胶囊 **「动态壁纸」**。
3. 在壁纸库选择壁纸、搜索、筛选；在「界面氛围」调遮罩/虚化/流畅度，或点击 **「调色与透明度」** 进入外观工作室：
   - 切换主题：面板头部太阳/月亮或外观工作室的两张主题卡片。
   - 调色：点击预设色板，或用取色器/HEX 输入框自定义强调色、遮罩色、玻璃底色。
   - 调透明度：拖动五个滑杆；输入旁边实时显示百分比，松手自动保存。
   - 调颜色通透度：在下方「壁纸鲜活度」拖动 **色彩增强**（0–100%）。觉得壁纸偏灰就降低「壁纸遮罩」或提高色彩增强；偏浓就反向调。两张壁纸建议：深色 Saya 约 50–70%，本身很浅的 Hikari 可用 60–85% 让桃粉/金棕线条更明显。
   - 完成返回壁纸库；Esc 在工作室先返回壁纸库，再按一次关闭面板。
4. `stop.cmd` 会停止 daemon/worker、关闭弹窗、清除注入样式，网易云恢复原本界面。`status.cmd` 查看当前模式（NVENC 或 JPEG）、实际 FPS、尺寸、GPU。

### 新机器/重装依赖

```powershell
# 在 cloudveil 目录；本机已执行过，依赖位于 .pydeps
python -m pip install --target .pydeps -r requirements.txt
# 需要 Python 3.12 x64 + NVIDIA 驱动（支持 NVENC 的 GTX 10 系及以上）
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

环境变量：`NCMWE_ENCODER=cpu` 强制旧 PrintWindow+JPEG 路径；`NCMWE_NVENC_INPUT=cpu` 强制旧 CPU-input NVENC 用于 A/B（默认 `cuda` 零读回，互操作失败会自动回退）；`NCMWE_GPU_BITRATE=30000000` 调 NVENC CBR 目标；`NCMWE_MEMORY_LOW_MB` 覆盖 SOS 紧急释放阈值；`NCMWE_GPU_ADAPTER`/`NCMWE_GPU_ENCODER` 覆盖面板选择；`NCMWE_PYTHON`/`NCMWE_NODE` 指向运行时；`NCMWE_WALLPAPER_ENGINE_DIR` 指定 WE 安装目录。GPU 路径需要 Windows 10 1903+（WGC）、NVIDIA/AMD/Intel 相应驱动、`wallpaper64.exe` 运行；不需要 OBS/FFmpeg CLI。

### HTTP API（本机 127.0.0.1:17654）

| 路径 | 说明 |
| --- | --- |
| `GET /api/health` / `GET /api/state` | 存活/完整状态；`gpus[]` 自动检测适配器；`memory{totalMB,availableMB,pressure,thresholdMB,daemonRSSMB,workerRSSMB,workerPeakRSSMB,pluginRSSMB}`；外观设置+gpu；`status.mode=h264|mjpeg`、实际 `encoder`、`encoderBackend`、`encoderHardware`、`inputPath`（`cuda-interop`/`cpu-upload`/`cpu-buffer`）、`gpu/gpuVendor/adapterId`、`fps/capturedFrames/queuedPackets`、`readMs/encodeMs/workerRSSMB` 诊断等 |
| `GET /api/hls/index.m3u8`、`GET /api/hls/seg_NNNNNN.ts` | 动态 HLS 播放列表与 MPEG-TS 分片（无缓存、CORS 仅本机回环） |
| `GET /api/stream.mjpeg`、`GET /api/frame.jpg` | 仅 CPU fallback 使用 |
| `GET /api/preview/<id>` | 已发现壁纸的预览图 |
| `POST /api/select` `{id}`、`POST /api/toggle` `{enabled}` | 切换壁纸 / 暂停恢复 |
| `POST /api/settings` | 外观：`theme:"dark"|"light"`、`palette`、`opacity`、`tint`、`vivid`、`blur`、`fps`；GPU：`gpuAdapter:"auto"|"0"|"1"…`（`GET /api/state` 的 `gpus[]` 给出可用 id/型号/显存/首选编码器）、`gpuEncoder:"auto"|"nvenc"|"qsv"|"amf"|"mf"|"x264"`。GPU 改动立即重启捕获并重试；当前设置持久化。`status` 返回实际 `encoder/encoderBackend/encoderHardware/gpu/gpuVendor/adapterId/encoderFallbacks`。 |
| `POST /api/shutdown` | 一键紧急关闭：清理注入、hls.js、video、CUDA/NVENC worker、WE 私有弹窗、HLS 文件并退出 daemon；面板电源、SOS 按钮与快捷键均调用它 |

## 依赖与版本

- Windows 11 / Windows 10 1903+ x64。本机 Windows 11 25H2（10.0.26200 系列）。
- Microsoft Store 网易云音乐 3.1.23.0（CEF Chromium 91，使用远程调试协议仅回环 `127.0.0.1:9222`）。
- Wallpaper Engine 2.9.74，位于 `D:\Steam\steamapps\common\wallpaper_engine`（安装位置由插件自动发现或可用 `NCMWE_WALLPAPER_ENGINE_DIR` 指定）。本机曾设为高性能 GPU 以发挥 RTX 4060；其他设备无需手动设置，WE 可以继续使用自己的默认 GPU，v1.3 的抓取编码器按所选适配器独立工作。
- Node.js v24.22.3（仅内置模块，无 npm 运行时依赖）；Python 3.12 + Pillow（CPU fallback）。
- GPU 路径 Python 依赖（本机 `.pydeps`，版本见 requirements.txt）：PyNvVideoCodec 2.2.4（仅 NVIDIA 路径；导入失败会自动跳过 NVENC，AMD/Intel 电脑仍可用其它编码器）、PyAV 19.1.0（Windows wheel 内置 `libx264`、`h264_qsv`、`h264_amf`、`h264_mf` 编码器，本机已实测 QSV、MF、x264）、NumPy 2.3.5、winrt-runtime 4.2.1 + Windows.Graphics.Capture / DirectX.Direct3D11 等 pywinrt 4 投影。页面 hls.js 1.5.20 已随源码本地打包，无需联网/CDN。

## 已知限制

- WGC 逐窗口抓取，不能抓受 DRM 保护的窗口；Wallpaper Engine 自身窗口不受影响。桌面复制（DuplicateOutput）不适合离屏弹窗，原因见上；本插件没有修改 WE 或网易云的二进制文件。
- 所有后端都输出 H.264 4:2:0 有损编码，NVENC 路径调优后主观/PSNR 优于旧 JPEG；如果追求完全数学无损，可自行把 preset/bitrate/crf 调更高，但浏览器/磁盘成本上升，且 4:2:0 色度抽样仍在。不同厂商编码器的默认画质/体积不同（本机 QSV/MF/x264 的码流实测约 11–24 Mbps，均正常解码）。
- 色彩增强是页面端的饱和/对比/亮度补偿，不伪造原片内容，也不会修复本身灰暗的壁纸；浅色彩增强拉得过高可能让高光更白或颜色偏浓，建议以原画观感为准在面板实时调。深色主题采用低遮罩保色，因此很亮的壁纸上白字对比不如旧重遮罩方案；已加文字阴影，仍可提高遮罩/虚化换取更强暗调可读性，或直接切换浅色主题。
- 你订阅的两张视频壁纸源是 30 fps；目标 60 不会增加真实新帧，状态栏会显示实际 30。场景/网页若源刷新率更高可能超过 30，但尚未逐一长测。
- GPU 路径已在订阅视频上实测帧率/画质/长稳；场景与网页壁纸在 v1.0 CPU 路径实测正常，v1.2 使用同一 WGC 抓取任意 WE 弹窗画面并走同一 HLS 管线，预期可用；若某个场景窗口有独立弹出子窗口（不在 WPEOverlappedWallpaper 内），画面可能不完整。
- 跨厂商硬件实测覆盖 **NVIDIA RTX 4060 Laptop（NVENC）** 与 **Intel UHD Graphics（Quick Sync）**；Media Foundation 与 libx264 回退也在本机实测 30fps。AMD AMF 代码路径未在真实 AMD 硬件验证，且不同厂商/代际的驱动对质量与延迟参数支持不同；自动回退链会保证不可用时改用系统编码器或 CPU。软件编码时 CPU 占用明显高于硬件编码，建议笔记本电池模式降低帧率。
- 仅捕获画面，不传壁纸音频；背景是 `<video>` 渲染，不可点击其中网页控件，需要交互请在 WE 桌面端操作或暂停插件。
- 深色采用网易云语义 token 重映射 + 云幕自身完整深色样式；标准浅色/深色主题实测，会员自定义皮肤/深色特殊模式可能仍有自己的固定颜色。可在面板切回浅色或提高遮罩/虚化。
- HLS 直播有约 1 秒起播/跟随延迟，且保留约 8 秒（15–30 MB）临时分片；暂停/停止会清理。临时分片只在本机。
- GPU 高码率/30fps 下当前功耗实测独显约 17–22 W（整卡遥测），对 4060 很轻；电池模式仍建议降低 FPS/暂停。
- 网易云或 Wallpaper Engine 大版本更新可能改变 CSS 类名、CEF 或窗口类；日志在 `logs/daemon.log`，可据此适配。

## 开发与测试

```powershell
# 在 cloudveil 目录
node --test test\config.test.mjs
node --check src\daemon.mjs
node --check src\renderer\plugin.js
python -m py_compile src\gpu_worker.py src\capture_worker.py
.\status.cmd
.\stop.cmd
```

GPU worker 也可独立调试（需已运行 daemon 打开 WE 私有弹窗或自行用 `wallpaper64.exe -control openWallpaper -file ... -playInWindow NCMWE_CloudVeil_Capture`）：

```powershell
python -u src\gpu_worker.py --title NCMWE_CloudVeil_Capture --width 1587 --height 1128 --fps 30 --hls-dir data\hls
```

日志关键字：`READY {gpu,capture,encoder,preset,bitrate,fps,gop}`、`STATS {fps,frames,captured,skipped,segments,queuedPackets,lastSegmentBytes}`、`WARN mux packet ...`、`GPU pipeline unavailable ... falling back`。`window.__NCMWE_PLUGIN__.debug()` 可在控制台查看 hls.js 实例/错误/视频状态用于调试。

## 隐私与恢复

- 全链路本机：WGC/GPU 纹理 → NVENC → `127.0.0.1:17654` 的 HLS → 网易云页面。无上传、无账号凭据访问、无遥测。hls.js、PyAV、PyNvVideoCodec 等只处理本机数据。
- 网易云音乐启动参数 `--remote-debugging-port=9222` 只绑定回环，调试端口可控制页面，请不要转发到局域网/公网。
- 没有改 `WindowsApps` 下任何文件。GPU 路径只读 WE 窗口；GPU 偏好和开始菜单快捷方式是本次唯一持久系统设置，若需回退：把 `HKCU\Software\Microsoft\DirectX\UserGpuPreferences` 中 `D:\Steam\steamapps\common\wallpaper_engine\wallpaper64.exe` 改回 `GpuPreference=0;`（或删除该值），重启 Wallpaper Engine；然后运行 `stop.cmd` 或 `uninstall.ps1`。
- `data/config.json` 保存主题偏好和壁纸 ID，不含 Cookie 或听歌记录；`logs/daemon.log` 记录阶段、标题和 GPU 诊断。可停止后清空。
