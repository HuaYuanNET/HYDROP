# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP is a fully static, serverless LAN file-transfer tool. Two devices pair by scanning QR codes and connect directly over WebRTC. Files travel between the devices and never pass through a server. No backend, no signaling server, no installation.

The UI supports six languages: 中文, English, Français, Русский, Español, العربية (switch in the header; changing the language reloads the page).

## Deploy

Upload the contents of this directory to any HTTPS static host (Cloudflare Pages, GitHub Pages, Netlify, Nginx, object storage, etc.).

Both devices must open **the same page URL**. The page itself must be reachable from both devices; once connected, files travel directly over WebRTC.

## Usage

1. The host opens the page and shows a blue "Invite · Host" QR code.
2. The other device scans it with the system camera, opens the same page, and shows a green "Answer · Guest" QR code.
3. The host taps "Open camera" and scans the guest's answer code.
4. Once connected, choose files; the receiver downloads them automatically.

### Both devices already have the page open

The device whose QR code is scanned remains the host:

- If A scans B's invite, B stays the host and A switches to guest with a green answer code.
- B then scans A's answer code to connect.
- Blue is used for the host invite and green for the guest answer; the QR payload also keeps the `#o` / `#a` type.
- If both devices accidentally switch to guest, either one can tap "Switch to host" to generate a new invite and retry.
- Without a camera, use "Manual pairing": paste the other device's invite into "Join the other side" to generate an answer, then paste the answer on the host.

### No camera

Open "Manual pairing":

- The host copies the invite link to the other device; the other device opens it and copies the answer back.
- The host pastes the answer into "Other device's answer" and connects.
- If both devices already have the page open, either side can paste the other's invite into "Join the other side"; it switches to guest and generates an answer, then the host pastes that answer.

This path also works on plain HTTP LAN pages, where the camera is unavailable but manual pairing still works.

## Transfer notes

- Multiple files are queued and sent one by one. Browsers may block repeated automatic downloads; allow downloads or send fewer files at a time.
- The receiver buffers the file in memory and downloads it when complete. Keep files under 1 GB.
- Interrupted transfers cannot be resumed.
- LAN-only by default: no STUN/TURN. Different networks, AP isolation, or VPNs may prevent a direct connection.
- Camera scanning requires HTTPS or localhost; this is a browser security restriction.
- Scanning an invite automatically switches the scanner to guest instead of treating it as an error.
- A recent Chrome, Edge, Safari, or Firefox is recommended.

## Files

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

## Third-party components

- **jsQR 1.4.0**, Apache-2.0, https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**, MIT, https://github.com/kazuhikoarase/qrcode-generator

Both libraries are unmodified; full license texts are in `LICENSES/`. QR Code is a registered trademark of DENSO WAVE INCORPORATED.

## License

Original HYDROP code is licensed under the MIT License. Copyright (c) 2026 **HuaYuanNET**.

See [`LICENSE`](LICENSE) for the full text. Third-party components remain under their own licenses; see [`THIRD_PARTY.md`](THIRD_PARTY.md) and [`LICENSES/`](LICENSES/).

The HYDROP name and logo are not covered by the MIT license; all rights are reserved by HuaYuanNET.
