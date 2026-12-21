# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP 是一个纯静态的局域网文件直传工具。两台设备互扫二维码建立 WebRTC 点对点连接，文件在设备之间直接传输，不经过服务器；无后端、无服务器、无需安装。

界面支持 6 种语言：中文、English、Français、Русский、Español、العربية（页头切换；切换即时生效，不重载页面、不断开连接）。

## 部署

把本目录内容上传到任意 HTTPS 静态托管即可（Cloudflare Pages、GitHub Pages、Netlify、Nginx、对象存储等）。

要求：**两台设备打开同一个页面 URL**。页面本身必须能被两台设备访问；建立连接后文件走 WebRTC 直连。

## 使用

1. 发起方打开页面，显示蓝色“邀请码 · 发起方”。
2. 对方用系统相机扫码，打开同一页面并显示绿色“回码 · 加入方”。
3. 发起方点“打开摄像头”，扫描对方的回码。
4. 连接后选择文件，接收端自动下载。

### 双方都已经打开了页面

按“**被扫码方为发起方**”处理：

- A 扫 B 的邀请码后，B 保持发起方，A 自动切换为加入方并显示绿色回码。
- B 再扫描 A 的回码即可连接。
- 页面用蓝色“邀请码 · 发起方”和绿色“回码 · 加入方”区分；二维码内容也保留 `#o` / `#a` 类型。
- 如果双方都误切换成了加入方，任意一方点“切换为发起方”，重新生成邀请码再连。
- 没有摄像头时，也可以在“手动配对”里把对方的邀请码粘贴到“加入对方”，生成回码后由对方粘贴连接。

### 没有摄像头

展开“手动配对”：

- 发起方复制邀请链接发给对方；对方打开后复制回码发回。
- 发起方把回码粘贴到“对方的回码”，点连接。
- 双方都已经打开页面时：任一方把对方的邀请链接粘贴到“加入对方”，自己会切换为加入方并生成回码；对方再粘贴回码即可。

这条路径也适用于 HTTP 局域网页面（摄像头不可用，但手动配对可以工作）。

## 传输说明

- 多文件会依次排队发送，选中后立即出现在列表里（“排队中”）；浏览器可能拦截连续自动下载，请允许下载或分开传。
- 默认情况下接收端先缓存在内存，完成后触发浏览器下载（单文件上限随设备内存自动调整：1 GB / 512 MB / 256 MB）；在桌面 Chromium 上可点“流式保存到文件夹”，边收边写盘、不占内存，同名文件自动编号。
- 每个条目支持取消、重试（复用原文件）和“清空已完成”；进度条显示速度与预计剩余时间。
- 传输结束时会做 CRC32 校验；不一致会自动标记失败并给出明确提示。
- 不支持断点续传。
- 连接短暂中断时有约 4 秒宽限，恢复后无需重新配对即可继续；判定失败后请点“重新开始”。
- 默认只做局域网直连，不配置 STUN/TURN。不同网络、AP 隔离、VPN 可能导致连接失败。
- 摄像头扫码需要 HTTPS 或 localhost；这是浏览器的安全限制。
- 扫到邀请码会自动切换为加入方，不再把邀请码当成错误。
- 建议使用较新的 Chrome / Edge / Safari / Firefox。

## 安全模型

- 配对码就是凭证：谁拿到邀请码或回码，谁就能发起或完成连接。页面不做用户认证，请只把码交给你信任的设备。
- 连接使用 WebRTC 内置的 DTLS 加密；配对码里的 DTLS 指纹决定你连到的是哪个对端。连接后数据只在两台设备之间直传，不经过服务器。
- 配对码写在 URL fragment 里，不会发送给托管服务器；但 Firefox/Safari 生成的候选地址可能包含本机局域网 IP，把链接发到公网聊天会暴露它（Chrome 用 mDNS 名称隐藏）。
- 接收到的文件名会被清洗（非法字符、Windows 保留名、超长名称），但仍请自行判断是否打开陌生设备发来的文件。

## 离线与 PWA

- 首次通过 HTTPS 打开后，Service Worker 会缓存页面资源，之后断网也能打开；也可以安装为 PWA（桌面/主屏幕）。
- 更新页面资源后，请同步修改 `sw.js` 里的 `VERSION`，用户下次访问时会切换到新缓存。

## 文件

```text
index.html
app.js
i18n.js
style.css
sw.js
manifest.webmanifest
icon-192.png / icon-512.png / icon-maskable-512.png
lib/jsQR.js
lib/qrcode.js
LICENSES/
LICENSE
THIRD_PARTY.md
README.md
CHANGELOG.md
```

## 第三方组件

- **jsQR 1.4.0**，Apache-2.0，https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**，MIT，https://github.com/kazuhikoarase/qrcode-generator

两个库的代码逻辑未作改动，仅用 terser 做了压缩（去掉注释、缩短标识符），上游源码见上面的链接；jsQR 只在需要扫码时加载。完整许可证在 `LICENSES/`。QR Code 是 DENSO WAVE INCORPORATED 的注册商标。

## License

HYDROP 原创代码采用 MIT License，版权归 **HuaYuanNET** 所有：

```text
Copyright (c) 2026 HuaYuanNET
```

完整文本见 [`LICENSE`](LICENSE)。第三方组件继续遵循各自许可证，详见 [`THIRD_PARTY.md`](THIRD_PARTY.md) 与 [`LICENSES/`](LICENSES/)。

HYDROP 的名称与 Logo 不在 MIT 授权范围内，相关权利由 HuaYuanNET 保留。
