# 截图到输入框 · dsh-screenshot-studio

在 DeepSeek Harness 输入框左下角的 **＋** 菜单里增加「截图」动作。点击后先隐藏 DSH（无法隐藏时会自动最小化），桌面定格后拖动鼠标框选区域，松开即把 PNG 直接放进当前输入框的图片草稿附件。插件不保存本地截图文件，也不会自动发送。

> Windows · DeepSeek Harness 社区插件 · [MIT License](LICENSE)

## 为什么用它

- **从输入框直接开始**：入口在 **＋ → 截图**，也可以输入 `/screenshot` 选择；不需要先切到别的应用或按全局快捷键。
- **自动让开画面**：点下截图后 DSH 先隐藏，失败才最小化，不需要手动挪窗口；选完、取消或出错后都会恢复。
- **直接成为草稿附件**：框选松开后图片立即进入当前会话的输入框，可以补一句话再一起发送，不会自动发出去。
- **不写临时截图文件**：辅助程序把 PNG 通过标准输出经本机已认证路由交给浏览器，图片以内联数据留在草稿里。

## 使用

1. 点击输入框左下角 **＋**，在「命令」分组中点击 **截图**（输入 `/screenshot` 并从候选项中选择也可）。
2. DSH 窗口先让开桌面，并出现框选覆盖层。
3. 按住鼠标左键拖动，框选需要的区域；松开鼠标即截取。按 `Esc` 或点右键取消，取消不会产生附件。
4. 截图完成后 DSH 自动恢复，图片出现在输入框缩略图区，可以继续编辑文字、移除或正常发送。

如果页面刷新、请求中断或插件被重载，辅助程序会收到取消信号，关闭覆盖层并恢复窗口。

### DSH 窗口让开桌面的方式

- **DSH 桌面端**（页面地址为 `dsh-app://app/`）：枚举本机所有可见且未最小化的 DeepSeek Harness 顶层窗口，先尝试真正隐藏；若窗口拒绝隐藏，则退回到最小化。截图结束、取消或辅助程序出错时都会恢复。已经最小化的 DSH 窗口不会被改动，也不会被截图挡住。
- **外部浏览器**打开 Web GUI 时：页面不能隐藏自己的浏览器窗口。辅助程序只尝试隐藏或最小化当前处于前台的主流浏览器窗口（Chrome、Edge、Firefox、Brave、Opera、Vivaldi、Chromium 等）。请从 DSH 页面点击截图并保持该页面在前台；如果无法确认前台窗口是已识别的浏览器，会提示把 DSH 页面切回前台后重试。
- 浏览器模式下不会处理其他 DSH 桌面端窗口；若它们出现在桌面上，可能进入截图。由另一台设备远程打开的 Web GUI 不在支持范围：截图发生在运行 Host 的本机。

同一次只允许一个截图请求，重复请求会提示稍后再试。

> 小提示：当草稿里已经有附件时，DSH 本身会禁止通过「手动输入完整弹窗命令并回车」再次启动 `/screenshot`；此时仍可从 **＋** 菜单或命令候选列表里选择「截图」。

## 不落盘的含义

- 辅助程序把 PNG 直接写到自己的标准输出，经 DSH 的本机已认证路由返回当前客户端内存。它不写临时截图文件；编码时在内存中暂存 PNG，以便在交给 DSH 之前检查大小。
- 浏览器把返回的字节包成 `File` / `Blob`，用 `conversation.createDrafts(sessionId, [file], false)` 建立图片草稿，再用输入框的 `addAttachments` 放进当前草稿。
- `uploadImages=false` 是刻意为之：图片留在输入草稿内联数据里，不会先上传为磁盘暂存文件；也不自动发送。
- 插件自身不会把截图写出为 `.png` 文件。发送消息后，附件如何随 DSH 会话记录持久化由 DSH 本身的会话机制决定。
- 截图会校验 DSH 默认的单图上限：超过 **50 MiB** 或 **6400 万像素** 时直接提示过大，不建立草稿。若你在 DSH 配置里调低了限额，仍可能被 DSH 自己拒绝发送。

## 安装与更新

在 DSH 里从 GitHub 安装：

```powershell
dsh plugin add github:Muvieny/dsh-screenshot-studio
```

也可以把本仓库地址交给 DSH 的插件管理界面安装。仓库内已包含构建好的 Windows 辅助程序，不需要在安装时编译。

Host 代码改动需要重载插件（禁用再启用）或重启 Host；客户端 bundle 改动需要刷新页面。每次修改 `src/helper/Program.cs` 后都要重新运行构建脚本，生成带 **Medium 完整性标签** 的辅助程序。

本地仓库地址：<https://github.com/Muvieny/dsh-screenshot-studio>。问题反馈请走 [Issues](https://github.com/Muvieny/dsh-screenshot-studio/issues)。

## 目录

```text
dsh-screenshot-studio/
├─ package.json              DSH bundle / client 入口声明
├─ cordis.patch.yml          向 profile 插入本插件
├─ lib/index.js              Host 入口：注册 POST /api/dsh-screenshot-studio/capture
├─ lib/client.js             Client 入口：向 commandUi 注册「截图」，处理草稿附件
├─ src/helper/Program.cs     Windows 原生辅助程序：隐藏或最小化 DSH、定格桌面、框选、输出 PNG 到 stdout
├─ bin/dsh-shot-helper.exe   已编译的辅助程序
├─ assets/icon.svg           ＋ 菜单里的截图图标
├─ assets/icon-180.png       插件市场卡片用的位图图标
├─ locale/、docs/            DSH 插件详情的多语言文案
└─ scripts/                  构建与验证脚本
```

## 开发与验证

环境：Windows + .NET Framework 4.x 的 `csc.exe`（构建辅助程序时）；测试用 Node.js 18+ 或 DSH 自带的 Node（`ELECTRON_RUN_AS_NODE=1`）。

```powershell
# 重新编译辅助程序（修改 Program.cs 后）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build-helper.ps1

# 自动验证
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE .\scripts\verify.mjs
```

### 已知问题与根因（已修复）

- 辅助程序放在工作区中时，新建的 exe 会继承工作区的 Low 完整性标签；即使账户是管理员，Windows 也会让进程在 Low 完整性下运行，UIPI 会静默阻止它对 Medium 完整性的 DSH 窗口调用隐藏或最小化。现在构建脚本在编译后执行 `icacls <exe> /setintegritylevel Medium`，重新编译也会保留 Medium 标签。
- 修复后，桌面端的真实窗口控制实测：DSH 窗口从可见变为隐藏，取消后恢复可见并回到前台。若窗口已经最小化，则保持最小化，不干扰。
- 0.1.0 的成功/取消提示使用了 DSH 的 `info` 通知；DSH 会把 `info` 常驻渲染在输入框上方，直到被显式清除，因此看起来像“卡住”。0.1.1 起成功和取消不再弹额外提示（截图会直接出现在输入框里），错误仍使用会自动消失的错误提示，并在加载时清理旧版遗留的提示。

### 边界

- 仅支持 Windows，当前界面文案和运行提示为简体中文。
- 自动验证覆盖：Host 路由参数校验 / 并发保护 / 取消与卸载清理、Client 菜单注册 / 草稿创建 / 失败回滚 / 成功与取消静默 / 旧版常驻提示清理、辅助程序参数处理、真实窗口隐藏与恢复、已最小化窗口跳过逻辑。
- 自动验证与桌面端真机检查覆盖 Windows 桌面端；高 DPI 多屏布局、特殊窗口及外部浏览器模式的窗口隐藏仍建议在桌面会话里体验确认。
- 大小上限按 DSH 默认的单图额度预检；若实际配置更严格，以 DSH 的附件提示为准。
