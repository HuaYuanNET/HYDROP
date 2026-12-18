# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP es una herramienta de transferencia de archivos en red local totalmente estática y sin servidor. Dos dispositivos se emparejan escaneando códigos QR y se conectan directamente por WebRTC. Los archivos nunca pasan por un servidor. Sin backend, sin servidor de señalización y sin instalación.

La interfaz está disponible en seis idiomas: 中文, English, Français, Русский, Español, العربية (selector en la cabecera; al cambiar de idioma se recarga la página).

## Despliegue

Sube el contenido de esta carpeta a cualquier alojamiento estático HTTPS (Cloudflare Pages, GitHub Pages, Netlify, Nginx, almacenamiento de objetos, etc.).

Ambos dispositivos deben abrir **la misma URL**. La página debe ser accesible desde los dos; una vez conectados, los archivos viajan directamente por WebRTC.

## Uso

1. El anfitrión abre la página y muestra una invitación azul «Invitación · Anfitrión».
2. El otro dispositivo la escanea con la cámara del sistema, abre la misma página y muestra una respuesta verde «Respuesta · Invitado».
3. El anfitrión pulsa «Abrir cámara» y escanea la respuesta del invitado.
4. Una vez conectados, elige archivos; el receptor los descarga automáticamente.

### Ambas páginas ya están abiertas

El dispositivo cuyo código QR se escanea sigue siendo el anfitrión:

- Si A escanea la invitación de B, B sigue siendo el anfitrión y A pasa a invitado con una respuesta verde.
- Después B escanea la respuesta de A para conectar.
- El azul indica la invitación del anfitrión y el verde la respuesta del invitado; el QR también conserva el tipo `#o` / `#a`.
- Si ambos dispositivos pasaron a invitado, uno puede pulsar «Cambiar a anfitrión» para generar una nueva invitación.
- Sin cámara, usa «Emparejamiento manual»: pega la invitación en «Unirse al otro dispositivo» para generar una respuesta y pégala en el anfitrión.

### Sin cámara

Abre «Emparejamiento manual»:

- El anfitrión copia el enlace de invitación; el otro dispositivo lo abre y devuelve la respuesta.
- El anfitrión pega la respuesta en «El código de respuesta del otro dispositivo» y conecta.
- Si ambas páginas ya están abiertas, cualquiera puede pegar la invitación en «Unirse al otro dispositivo»; pasa a invitado y genera una respuesta, que el anfitrión pega después.

Esta vía también funciona por HTTP normal en la red local (la cámara no está disponible, pero el emparejamiento manual sí).

## Transferencia

- Los archivos se envían de uno en uno. El navegador puede bloquear las descargas automáticas repetidas; permítelas o envía menos archivos a la vez.
- El receptor guarda el archivo en memoria y lo descarga al terminar. Mantén los archivos por debajo de 1 GB.
- No se admite reanudar tras una interrupción.
- Solo red local por defecto: sin STUN/TURN. Otra red, el aislamiento AP o una VPN pueden impedir la conexión directa.
- La cámara requiere HTTPS o localhost (restricción del navegador).
- Escanear una invitación cambia automáticamente a invitado.
- Usa una versión reciente de Chrome, Edge, Safari o Firefox.

## Archivos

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

## Componentes de terceros

- **jsQR 1.4.0**, Apache-2.0, https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**, MIT, https://github.com/kazuhikoarase/qrcode-generator

Ambas bibliotecas están sin modificar; las licencias completas están en `LICENSES/`. QR Code es una marca registrada de DENSO WAVE INCORPORATED.

## Licencia

El código original de HYDROP se distribuye bajo la licencia MIT. Copyright (c) 2026 **HuaYuanNET**.

Consulta [`LICENSE`](LICENSE). Los componentes de terceros mantienen sus propias licencias; consulta [`THIRD_PARTY.md`](THIRD_PARTY.md) y [`LICENSES/`](LICENSES/).

El nombre y el logo de HYDROP no están cubiertos por la licencia MIT; los derechos quedan reservados a HuaYuanNET.
