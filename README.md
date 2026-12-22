<div align="center">

# UTM-Windows

**A UTM-style QEMU virtual machine manager for Windows.**

**UTM 风格的 QEMU 虚拟机管理器 · Windows 平台。** Based on Electron + QEMU, creating and running x86/ARM/RISC-V VMs on Windows is as easy as clicking a few buttons.

[English](#english) · [中文](#中文) · [日本語](#日本語) · [한국어](#한국어)

[![Electron](https://img.shields.io/badge/Electron-30+-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![QEMU](https://img.shields.io/badge/QEMU-7%2B-blue?logo=qemu)](https://www.qemu.org/)
[![License](https://img.shields.io/badge/License-Apache%202.0-yellowgreen)](./LICENSE)

</div>

---

## English

### Highlights

- 🎨 **UTM-style UI** — VM list, creation wizard, VNC display window; a clean, intuitive interface.
- 🏗️ **Multi-arch** — x86_64 / aarch64 / riscv64 / ppc64le / s390x / loongarch64 / sparc64.
- ⚡ **Smart acceleration** — auto-detect WHPX / TCG / KVM (WSL2) and pick the best option.
- 🛡️ **Hardware compatibility guard** — validate CPU/GPU/sound-card combinations before boot; auto-fix incompatible ones, block conflicts outright.
- 🔌 **Built-in VNC** — noVNC integrated into the window, rendered over WebSocket + Canvas, zero extra dependencies.
- 📸 **QCOW2 snapshots** — create, restore, delete in one click.
- 🛑 **Security hardening** — no passthrough of physical devices, dangerous QEMU arguments are filtered to protect the host.

### What it is (and isn't)

> UTM-Windows is a **graphical front-end for QEMU**.
>
> It is **not** a self-built emulator like VirtualBox/VMware, and it does not bundle QEMU itself — install QEMU separately; UTM-Windows only manages config, builds command lines, launches the process, and displays the screen.

### Layout

```
src/
├── main/                     # Electron main process (Node.js)
│   ├── main.js               # Entry: window, tray, IPC routing
│   ├── qemu-builder.js       # Translates VM config into a QEMU command line
│   ├── qemu-arch.js           # Arch detection + hardware compat check/fix rules
│   ├── qemu-process.js        # QEMU child process: launch, monitor, QMP
│   ├── vnc-proxy.js           # VNC WebSocket proxy (Koa + ws)
│   ├── vm-store.js            # VM config JSON read/write
│   ├── security.js            # Arg sanitization, path check, physical-device block
│   └── logger.js             # Logging
│
├── renderer/                  # Renderer (pure front-end, native HTML/JS/CSS)
│   ├── pages/
│   │   ├── index.html        # VM list page
│   │   └── vm.html           # VNC display page (noVNC exposed via preload)
│   ├── components/
│   │   ├── wizard.js          # VM creation wizard
│   │   ├── vm-card.js         # List card component
│   │   └── snapshot.js        # Snapshot panel
│   ├── assets/               # app.js + style.css
│   ├── vendor/novnc.js        # Bundled noVNC (esbuild output)
│   ├── preload.js             # Main window preload
│   └── preload-vm.js          # VM window preload (injects window.RFB)
│
└── qemu/README.txt            # QEMU binary placement notes
```

### Quick start

#### Requirements

| Dependency | Version | Notes |
|------|------|------|
| Node.js | >= 18 | For development and packaging |
| QEMU for Windows | >= 7.0 | Needs `qemu-system-x86_64.exe` and `qemu-img.exe` |

Recommended QEMU sources:
- [Stefan Weil's QEMU Windows builds](https://github.com/StefanWeil/qemu-windows) (most common)
- MSYS2: `pacman -S mingw-w64-x86_64-qemu`
- After install, ensure it is found at `D:\app\qemu\`, in system PATH, or `C:\Program Files\qemu\`; otherwise set the path manually in app settings.

#### Install & run

```bash
git clone https://gitcode.com/2502_92836469/UTM_for_Windows.git
cd UTM-Windows

npm install

# Development mode
npm start

# Build NSIS installer
npm run dist:win
```

### Development & build

```bash
# Rebuild noVNC (after upgrading @novnc/novnc)
npm run build:novnc

# Pack only, no installer (for quick packaging debugging)
npm run pack

# Full NSIS installer (x64)
npm run dist:win
```

Output goes to `build-new/`.

#### User data location

In development mode, data lives in `userdata/` under the app directory. After packaging, Electron automatically uses `%APPDATA%\UTM` and does not write inside the asar package.

### Known limitations

- **WHPX + `host` CPU**: `-cpu host` under WHPX causes abnormal VM exit (exit code 4); the app auto-switches to `qemu64`.
- **TCG + `virtio-gpu-gl`**: software emulation does not support GPU passthrough; it auto-falls back to `virtio-gpu`.
- **s390x / loongarch64 + sound card**: the sound card device is auto-disabled on these two arches.
- **raspi + discrete GPU**: the Raspberry Pi machine type does not support an extra GPU; it is auto-closed.
- **UEFI firmware**: if the QEMU package lacks `edk2-x86_64-code.fd`, download OVMF manually into QEMU's `share/qemu/` directory.

### License

Released under **Apache License 2.0**, see [LICENSE](./LICENSE).

#### Third-party components

| Component | License |
|------|--------|
| [Electron](https://www.electronjs.org/) | MIT |
| [noVNC](https://novnc.com/) | MPL 2.0 |
| [QEMU](https://www.qemu.org/) | GPL 2.0 (called as a separate process; this project is not subject to its copyleft) |
| [ws](https://github.com/websockets/ws) | MIT |
| [electron-builder](https://www.electron.build/) | MIT |

### Acknowledgements

- [UTM](https://mac.getutm.app/) — the original macOS/iOS VM app; this project references its VM config format and product philosophy.
- [QEMU](https://www.qemu.org/) — the powerful generic machine emulator; this project would not exist without it.
- [noVNC](https://novnc.com/) — lets the VNC display run in a browser.

### Preview

![Windows Server running in UTM-Windows](./screenshots/windows-server.png)

### Contact

Bugs, suggestions, or just want to talk about this project? Email **augus_1314@outlook.com**.

> The author is a student maintaining this project in spare time; replies and debugging may be slow, thanks for understanding. When filing an issue, please include reproduction steps, error logs (QEMU command line + exit code), and your environment (Windows version / QEMU version / acceleration: WHPX-TCG-KVM).

---

## 中文

### ✨ 亮点

- 🎨 **UTM 风格 UI** — 虚拟机列表、创建向导、VNC 显示窗口，界面干净直观
- 🏗️ **多架构支持** — x86_64 / aarch64 / riscv64 / ppc64le / s390x / loongarch64 / sparc64
- ⚡ **智能加速** — 自动检测 WHPX / TCG / KVM(WSL2)并选择最优方案
- 🛡️ **硬件兼容性保护** — 启动前校验 CPU/显卡/声卡组合，不兼容的自动修正、冲突的直接拦截
- 🔌 **内置 VNC** — noVNC 集成到窗口里，通过 WebSocket + Canvas 渲染，零额外依赖
- 📸 **QCOW2 快照** — 创建、恢复、删除，一键搞定
- 🛑 **安全加固** — 禁止物理设备直通，过滤危险 QEMU 参数，防止宿主机被误操作

### 🧩 它是什么，不是什么

> UTM-Windows 是 **QEMU 的图形化前端**。
>
> 它 **不是** VirtualBox / VMware 那种自研模拟器，也不包含 QEMU 本身——你需要单独安装 QEMU，UTM-Windows 只是帮你管理配置、构造命令行、启动进程、显示画面。

### 📦 目录结构

```
src/
├── main/                     # Electron 主进程(Node.js)
│   ├── main.js               # 入口:窗口、托盘、IPC 路由
│   ├── qemu-builder.js       # 把 VM 配置翻译成 QEMU 命令行
│   ├── qemu-arch.js           # 架构检测 + 硬件兼容性校验/修正规则
│   ├── qemu-process.js        # QEMU 子进程的启动、监控、QMP 通信
│   ├── vnc-proxy.js           # VNC WebSocket 代理(Koa + ws)
│   ├── vm-store.js           # VM 配置 JSON 的读写
│   ├── security.js            # 参数净化、路径校验、物理设备拦截
│   └── logger.js             # 日志工具
│
├── renderer/                 # 渲染进程(纯前端,原生 HTML/JS/CSS)
│   ├── pages/
│   │   ├── index.html        # 虚拟机列表页
│   │   └── vm.html           # VNC 显示页(通过 preload 暴露 noVNC)
│   ├── components/
│   │   ├── wizard.js         # VM 创建向导
│   │   ├── vm-card.js        # 列表里的卡片组件
│   │   └── snapshot.js        # 快照面板
│   ├── assets/               # app.js + style.css
│   ├── vendor/novnc.js       # 打包后的 noVNC(esbuild 产物)
│   ├── preload.js            # 主窗口 preload
│   └── preload-vm.js          # VM 窗口 preload(注入 window.RFB)
│
└── qemu/README.txt            # QEMU 二进制放置说明
```

### 🚀 快速开始

#### 环境要求

| 依赖 | 版本 | 备注 |
|------|------|------|
| Node.js | >= 18 | 用于开发和打包 |
| QEMU for Windows | >= 7.0 | 需要 `qemu-system-x86_64.exe` 和 `qemu-img.exe` |

下载 QEMU 的推荐渠道:
- [Stefan Weil 的 QEMU for Windows 构建](https://github.com/StefanWeil/qemu-windows)(最常用)
- MSYS2: `pacman -S mingw-w64-x86_64-qemu`
- 安装后确保能在 `D:\app\qemu\`、系统 PATH 或 `C:\Program Files\qemu\` 找到它,否则在应用设置里手动指定路径

#### 安装 & 运行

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

### 🛠️ 开发与构建

```bash
# 重新打包 noVNC(升级 @novnc/novnc 后需要执行)
npm run build:novnc

# 仅打包目录,不生成安装器(用于快速调试打包产物)
npm run pack

# 完整 NSIS 安装器(x64)
npm run dist:win
```

打包产物输出到 `build-new/`。

#### 用户数据位置

开发模式下数据存在应用目录内的 `userdata/`。打包后 Electron 会自动使用 `%APPDATA%\UTM`,不会写入 asar 包内部。

### ⚠️ 已知限制

- **WHPX + `host` CPU**:WHPX 下使用 `-cpu host` 会导致虚拟机异常退出(exit code 4),程序会自动切到 `qemu64`
- **TCG + `virtio-gpu-gl`**:软件模拟不支持 GPU passthrough,会自动降级为 `virtio-gpu`
- **s390x / loongarch64 + 声卡**:这两种架构下声卡设备会被自动禁用
- **raspi + 独立显卡**:Raspberry Pi 机器类型不支持额外 GPU,会自动关闭
- **UEFI 固件**:如果 QEMU 安装包里没有 `edk2-x86_64-code.fd`,请手动下载 OVMF 放到 QEMU 的 `share/qemu/` 目录

### 📜 开源许可

本项目基于 **Apache License 2.0** 开源,详见 [LICENSE](./LICENSE)。

#### 第三方组件

| 组件 | 许可证 |
|------|--------|
| [Electron](https://www.electronjs.org/) | MIT |
| [noVNC](https://novnc.com/) | MPL 2.0 |
| [QEMU](https://www.qemu.org/) | GPL 2.0(独立进程调用,本项目不受其传染约束) |
| [ws](https://github.com/websockets/ws) | MIT |
| [electron-builder](https://www.electron.build/) | MIT |

### 🙏 致谢

- [UTM](https://mac.getutm.app/) — 原始 macOS/iOS 虚拟机应用,本项目参考了其 VM 配置格式与产品理念
- [QEMU](https://www.qemu.org/) — 强大的通用机器模拟器,没有它就没有这个项目
- [noVNC](https://novnc.com/) — 让 VNC 显示能跑在浏览器里

### 🖼️ 效果预览

![Windows Server 在 UTM-Windows 中运行](./screenshots/windows-server.png)

### 📮 联系作者

有 bug、建议、或者想聊聊这个项目?发邮件到 **augus_1314@outlook.com**。

> 作者是一名学生,课余时间维护这个项目,回复和 debug 可能不及时,请多包涵。提交 issue 时尽量附上复现步骤、错误日志(QEMU 命令行 + 退出码)和你的环境(Windows 版本 / QEMU 版本 / 加速方式 WHPX-TCG-KVM)。

---

## 日本語

### UTM-Windows について

UTM 風の QEMU 仮想マシンマネージャー(Windows 向け)。Electron + QEMU ベースで、Windows 上で x86/ARM/RISC-V など複数アーキテクチャの VM をボタン数クリックで作成・起動できます。

### 主な特長

- 🎨 **UTM 風 UI** — VM リスト、作成ウィザード、VNC 表示ウィンドウ
- 🏗️ **マルチアーキ** — x86_64 / aarch64 / riscv64 / ppc64le / s390x / loongarch64 / sparc64
- ⚡ **自動加速選択** — WHPX / TCG / KVM(WSL2)を自動検出し最適な方式を選択
- 🛡️ **互換性保護** — 起動前に CPU/GPU/サウンドカードを検証、不具合を自動修正・競合を遮断
- 🔌 **内蔵 VNC** — noVNC をウィンドウに統合、WebSocket + Canvas 描画、追加依存なし
- 📸 **QCOW2 スナップショット** — 作成・復元・削除をワンクリック
- 🛑 **セキュリティ硬化** — 物理デバイス直通を禁止、危険な QEMU 引数をフィルタ

### 概要

> UTM-Windows は **QEMU の GUI フロントエンド**です。
>
> VirtualBox/VMware のような自前エミュレータではなく、QEMU 本体も同梱していません。QEMU は別途インストールしてください。本アプリは設定管理・コマンドライン構築・プロセス起動・画面表示を担当します。

### 環境要件

| 依存 | バージョン | 備考 |
|------|------|------|
| Node.js | >= 18 | 開発・パッケージ用 |
| QEMU for Windows | >= 7.0 | `qemu-system-x86_64.exe` と `qemu-img.exe` が必要 |

### インストール & 実行

```bash
git clone https://gitcode.com/2502_92836469/UTM_for_Windows.git
cd UTM-Windows
npm install
npm start          # 開発モード
npm run dist:win   # NSIS インストーラ生成
```

パッケージ出力は `build-new/`。開発時のデータは `userdata/`、パッケージ後は `%APPDATA%\UTM` を使用します。

### 既知の制限

- **WHPX + `host` CPU**:WHPX 下で `-cpu host` は異常終了(exit code 4)するため、自動で `qemu64` に切替
- **TCG + `virtio-gpu-gl`**:ソフトウェア実行は GPU 直通非対応、`virtio-gpu` に自動降格
- **s390x / loongarch64 + サウンドカード**:この 2 アーキでは音声デバイスを自動無効化
- **raspi + 独立 GPU**:Raspberry Pi マシンタイプは追加 GPU 非対応、自動オフ
- **UEFI ファームウェア**:パッケージに `edk2-x86_64-code.fd` がなければ OVMF を `share/qemu/` に手動配置

### ライセンス

**Apache License 2.0**。詳細は [LICENSE](./LICENSE)。

### 謝辞

- [UTM](https://mac.getutm.app/) — 元の macOS/iOS VM アプリ、設定形式と製品理念を参照
- [QEMU](https://www.qemu.org/) — 汎用機械エミュレータ
- [noVNC](https://novnc.com/) — ブラウザで VNC 表示を実現

> 詳細な手順・表は「中文」セクションを参照してください。

---

## 한국어

### UTM-Windows 소개

UTM 스타일의 QEMU 가상 머신 매니저(Windows용). Electron + QEMU 기반으로 Windows에서 x86/ARM/RISC-V 등 다중 아키텍처 VM을 버튼 몇 번으로 생성·실행할 수 있습니다.

### 주요 기능

- 🎨 **UTM 스타일 UI** — VM 목록, 생성 마법사, VNC 표시 창
- 🏗️ **다중 아키** — x86_64 / aarch64 / riscv64 / ppc64le / s390x / loongarch64 / sparc64
- ⚡ **자동 가속 선택** — WHPX / TCG / KVM(WSL2) 자동 감지 후 최적 방식 선택
- 🛡️ **호환성 보호** — 부팅 전 CPU/GPU/사운드 카드 검증, 비호환 자동 수정·충돌 차단
- 🔌 **내장 VNC** — noVNC를 창에 통합, WebSocket + Canvas 렌더링, 추가 의존 없음
- 📸 **QCOW2 스냅샷** — 생성·복원·삭제 원클릭
- 🛑 **보안 강화** — 물리 장치 패스스루 금지, 위험한 QEMU 인자 필터

### 개요

> UTM-Windows는 **QEMU의 GUI 프론트엔드**입니다.
>
> VirtualBox/VMware 같은 자체 에뮬레이터가 아니며 QEMU 본체도 포함하지 않습니다. QEMU를 별도 설치하세요. 이 앱은 설정 관리·명령행 구성·프로세스 실행·화면 표시를 담당합니다.

### 요구 사항

| 의존 | 버전 | 비고 |
|------|------|------|
| Node.js | >= 18 | 개발·패키징용 |
| QEMU for Windows | >= 7.0 | `qemu-system-x86_64.exe`, `qemu-img.exe` 필요 |

### 설치 & 실행

```bash
git clone https://gitcode.com/2502_92836469/UTM_for_Windows.git
cd UTM-Windows
npm install
npm start          # 개발 모드
npm run dist:win   # NSIS 설치 패키지 생성
```

패키지 출력은 `build-new/`. 개발 시 데이터는 `userdata/`, 패키징 후에는 `%APPDATA%\UTM` 사용.

### 알려진 제한

- **WHPX + `host` CPU**: WHPX에서 `-cpu host` 사용 시 비정상 종료(exit code 4), 자동으로 `qemu64` 전환
- **TCG + `virtio-gpu-gl`**: 소프트웨어 에뮬레이션은 GPU 패스스루 미지원, `virtio-gpu`로 자동 강등
- **s390x / loongarch64 + 사운드 카드**: 이 두 아키에서 사운드 장치 자동 비활성화
- **raspi + 외장 GPU**: Raspberry Pi 머신 타입은 추가 GPU 미지원, 자동 비활성
- **UEFI 펌웨어**: 패키지에 `edk2-x86_64-code.fd`가 없으면 OVMF를 `share/qemu/`에 수동 배치

### 라이선스

**Apache License 2.0**. 자세한 내용은 [LICENSE](./LICENSE).

### 감사

- [UTM](https://mac.getutm.app/) — 원본 macOS/iOS VM 앱, 설정 형식과 제품 철학 참고
- [QEMU](https://www.qemu.org/) — 범용 머신 에뮬레이터
- [noVNC](https://novnc.com/) — 브라우저에서 VNC 표시 실현

> 전체 절차와 표는 「中文」섹션을 참고하세요.
