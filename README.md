<div align="center">

# UTM-Windows

**UTM 风格的 QEMU 虚拟机管理器 · Windows 平台**

基于 Electron + QEMU 打造的图形化虚拟机管理工具,让在 Windows 上创建和运行 x86/ARM/RISC-V 等多架构虚拟机变得像点几下按钮一样简单。

[![Electron](https://img.shields.io/badge/Electron-30+-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![QEMU](https://img.shields.io/badge/QEMU-7%2B-blue?logo=qemu)](https://www.qemu.org/)
[![License](https://img.shields.io/badge/License-Apache%202.0-yellowgreen)](./LICENSE)

</div>

---

## ✨ 亮点

- 🎨 **UTM 风格 UI** — 虚拟机列表、创建向导、VNC 显示窗口,界面干净直观
- 🏗️ **多架构支持** — x86_64 / aarch64 / riscv64 / ppc64le / s390x / loongarch64 / sparc64
- ⚡ **智能加速** — 自动检测 WHPX / TCG / KVM(WSL2)并选择最优方案
- 🛡️ **硬件兼容性保护** — 启动前校验 CPU/显卡/声卡组合,不兼容的自动修正、冲突的直接拦截
- 🔌 **内置 VNC** — noVNC 集成到窗口里,通过 WebSocket + Canvas 渲染,零额外依赖
- 📸 **QCOW2 快照** — 创建、恢复、删除,一键搞定
- 🛑 **安全加固** — 禁止物理设备直通,过滤危险 QEMU 参数,防止宿主机被误操作

## 🧩 它是什么,不是什么

> UTM-Windows 是 **QEMU 的图形化前端**。
>
> 它 **不是** VirtualBox / VMware 那种自研模拟器,也不包含 QEMU 本身——你需要单独安装 QEMU,UTM-Windows 只是帮你管理配置、构造命令行、启动进程、显示画面。

## 📦 目录结构

```
src/
├── main/                     # Electron 主进程(Node.js)
│   ├── main.js               # 入口:窗口、托盘、IPC 路由
│   ├── qemu-builder.js       # 把 VM 配置翻译成 QEMU 命令行
│   ├── qemu-arch.js          # 架构检测 + 硬件兼容性校验/修正规则
│   ├── qemu-process.js       # QEMU 子进程的启动、监控、QMP 通信
│   ├── vnc-proxy.js          # VNC WebSocket 代理(Koa + ws)
│   ├── vm-store.js           # VM 配置 JSON 的读写
│   ├── security.js           # 参数净化、路径校验、物理设备拦截
│   └── logger.js             # 日志工具
│
├── renderer/                 # 渲染进程(纯前端,原生 HTML/JS/CSS)
│   ├── pages/
│   │   ├── index.html        # 虚拟机列表页
│   │   └── vm.html           # VNC 显示页(通过 preload 暴露 noVNC)
│   ├── components/
│   │   ├── wizard.js         # VM 创建向导
│   │   ├── vm-card.js        # 列表里的卡片组件
│   │   └── snapshot.js       # 快照面板
│   ├── assets/               # app.js + style.css
│   ├── vendor/novnc.js       # 打包后的 noVNC(esbuild 产物)
│   ├── preload.js            # 主窗口 preload
│   └── preload-vm.js         # VM 窗口 preload(注入 window.RFB)
│
└── qemu/README.txt            # QEMU 二进制放置说明
```

## 🚀 快速开始

### 环境要求

| 依赖 | 版本 | 备注 |
|------|------|------|
| Node.js | >= 18 | 用于开发和打包 |
| QEMU for Windows | >= 7.0 | 需要 `qemu-system-x86_64.exe` 和 `qemu-img.exe` |

下载 QEMU 的推荐渠道:
- [Stefan Weil 的 QEMU for Windows 构建](https://github.com/StefanWeil/qemu-windows)(最常用)
- MSYS2: `pacman -S mingw-w64-x86_64-qemu`
- 安装后确保能在 `D:\app\qemu\`、系统 PATH 或 `C:\Program Files\qemu\` 找到它,否则在应用设置里手动指定路径

### 安装 & 运行

```bash
# 克隆仓库
git clone https://gitcode.com/2502_92836469/UTM_for_Windows.git
cd UTM-Windows

# 安装依赖
npm install

# 开发模式
npm start

# 打包 NSIS 安装器
npm run dist:win
```

## 🛠️ 开发与构建

```bash
# 重新打包 noVNC(升级 @novnc/novnc 后需要执行)
npm run build:novnc

# 仅打包目录,不生成安装器(用于快速调试打包产物)
npm run pack

# 完整 NSIS 安装器(x64)
npm run dist:win
```

打包产物输出到 `build-new/`。

### 用户数据位置

开发模式下数据存在应用目录内的 `userdata/`。
打包后 Electron 会自动使用 `%APPDATA%\UTM`,不会写入 asar 包内部。

## ⚠️ 已知限制

- **WHPX + `host` CPU**:WHPX 下使用 `-cpu host` 会导致虚拟机异常退出(exit code 4),程序会自动切到 `qemu64`
- **TCG + `virtio-gpu-gl`**:软件模拟不支持 GPU passthrough,会自动降级为 `virtio-gpu`
- **s390x / loongarch64 + 声卡**:这两种架构下声卡设备会被自动禁用
- **raspi + 独立显卡**:Raspberry Pi 机器类型不支持额外 GPU,会自动关闭
- **UEFI 固件**:如果 QEMU 安装包里没有 `edk2-x86_64-code.fd`,请手动下载 OVMF 放到 QEMU 的 `share/qemu/` 目录

## 📜 开源许可

本项目基于 **Apache License 2.0** 开源,详见 [LICENSE](./LICENSE)。

### 第三方组件

| 组件 | 许可证 |
|------|--------|
| [Electron](https://www.electronjs.org/) | MIT |
| [noVNC](https://novnc.com/) | MPL 2.0 |
| [QEMU](https://www.qemu.org/) | GPL 2.0(独立进程调用,本项目不受其传染约束) |
| [ws](https://github.com/websockets/ws) | MIT |
| [electron-builder](https://www.electron.build/) | MIT |

## 🙏 致谢

- [UTM](https://mac.getutm.app/) — 原始 macOS/iOS 虚拟机应用,本项目参考了其 VM 配置格式与产品理念
- [QEMU](https://www.qemu.org/) — 强大的通用机器模拟器,没有它就没有这个项目
- [noVNC](https://novnc.com/) — 让 VNC 显示能跑在浏览器里

## 🖼️ 效果预览

![Windows Server 在 UTM-Windows 中运行](./screenshots/windows-server.png)

## 📮 联系作者

有 bug、建议、或者想聊聊这个项目?发邮件到 **augus_1314@outlook.com**。

> 作者是一名学生,课余时间维护这个项目,回复和 debug 可能不及时,请多包涵。提交 issue 时尽量附上复现步骤、错误日志(QEMU 命令行 + 退出码)和你的环境(Windows 版本 / QEMU 版本 / 加速方式 WHPX-TCG-KVM)。
