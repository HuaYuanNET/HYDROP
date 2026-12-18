# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP 是一个纯静态的局域网文件直传工具。两台设备互扫二维码建立 WebRTC 点对点连接，文件在设备之间直接传输，不经过服务器；无后端、无服务器、无需安装。

界面支持 6 种语言：中文、English、Français、Русский、Español、العربية（页头切换；切换会重新加载页面）。

## 部署

把本目录内容上传到任意 HTTPS 静态托管即可（Cloudflare Pages、GitHub Pages、Netlify、Nginx、对象存储等）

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

- 多文件会依次排队发送；浏览器可能拦截连续自动下载，请允许下载或分开传。
- 接收端先缓存在内存，完成后触发浏览器下载；建议单文件小于 1 GB。
- 不支持断点续传。
- 默认只做局域网直连，不配置 STUN/TURN。不同网络、AP 隔离、VPN 可能导致连接失败。
- 摄像头扫码需要 HTTPS 或 localhost；这是浏览器的安全限制。
- 扫到邀请码会自动切换为加入方，不再把邀请码当成错误。
- 建议使用较新的 Chrome / Edge / Safari / Firefox。

## 文件

```text
index.html
app.js
i18n.js
style.css
lib/jsQR.js
lib/qrcode.js
LICENSES/
LICENSE
THIRD_PARTY.md
README.md / README.en.md / README.fr.md / README.ru.md / README.es.md / README.ar.md
```

## 第三方组件

- **jsQR 1.4.0**，Apache-2.0，https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**，MIT，https://github.com/kazuhikoarase/qrcode-generator

两个库均未作修改，完整许可证在 `LICENSES/`。QR Code 是 DENSO WAVE INCORPORATED 的注册商标。

## License

HYDROP 原创代码采用 MIT License，版权归 **HuaYuanNET** 所有：

```text
Copyright (c) 2026 HuaYuanNET
```

完整文本见 [`LICENSE`](LICENSE)。第三方组件继续遵循各自许可证，详见 [`THIRD_PARTY.md`](THIRD_PARTY.md) 与 [`LICENSES/`](LICENSES/)。

HYDROP 的名称与 Logo 不在 MIT 授权范围内，相关权利由 HuaYuanNET 保留。
