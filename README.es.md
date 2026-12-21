# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP es una herramienta de transferencia de archivos en red local totalmente estática y sin servidor. Dos dispositivos se emparejan escaneando códigos QR y se conectan directamente por WebRTC. Los archivos nunca pasan por un servidor. Sin backend, sin servidor de señalización y sin instalación.

La interfaz está disponible en seis idiomas: 中文, English, Français, Русский, Español, العربية (selector en la cabecera; el cambio se aplica al instante, sin recargar la página ni cortar la conexión).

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

- Los archivos se envían de uno en uno y aparecen de inmediato en la lista («En cola»). El navegador puede bloquear las descargas automáticas repetidas; permítelas o envía menos archivos a la vez.
- Por defecto el receptor guarda el archivo en memoria y lo descarga al terminar (el límite por archivo se adapta a la memoria del dispositivo: 1 GB / 512 MB / 256 MB). En Chromium de escritorio, «Guardar en una carpeta» escribe los bloques directo al disco sin ocupar memoria; los nombres duplicados se numeran automáticamente.
- Cada archivo se puede cancelar o reintentar (reutilizando el mismo archivo) y los terminados se pueden borrar; la línea de progreso muestra la velocidad y el tiempo restante.
- No se admite reanudar tras una interrupción.
- Una caída breve tiene unos 4 s de gracia; si la conexión vuelve, los archivos en cola siguen sin volver a emparejar. Si falla, pulsa «Empezar de nuevo».
- Al terminar, el receptor comprueba una suma CRC32; si no coincide, el archivo se marca como fallido con un mensaje claro.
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

## Modelo de seguridad

- El código de emparejamiento es la credencial: quien tenga la invitación o la respuesta puede iniciar o completar una conexión. No hay autenticación de usuarios, así que entrega los códigos solo a dispositivos de confianza.
- La conexión usa el cifrado DTLS integrado en WebRTC; la huella DTLS del código determina con qué par te conectas. Una vez conectados, los datos viajan directamente entre los dos dispositivos, sin servidor.
- Los códigos de emparejamiento viven en el fragmento de la URL y nunca se envían al servidor de alojamiento. Sin embargo, los candidatos de Firefox/Safari pueden revelar tu IP local: compartir el enlace en un chat público la expone (Chrome la oculta con nombres mDNS).
- Los nombres de archivo recibidos se sanean (caracteres ilegales, nombres reservados de Windows, nombres demasiado largos), pero decide tú si abres un archivo de un desconocido.

## Sin conexión y PWA

- Tras la primera visita por HTTPS, un Service Worker guarda los recursos en caché: la página sigue abriendo sin red y puede instalarse como PWA.
- Tras actualizar los recursos de la página, sube `VERSION` en `sw.js`; los clientes pasarán a la nueva caché en su próxima visita.

## Componentes de terceros

- **jsQR 1.4.0**, Apache-2.0, https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**, MIT, https://github.com/kazuhikoarase/qrcode-generator

Ambas bibliotecas conservan su lógica original; están minificadas con terser (sin comentarios, identificadores acortados) y el código original está enlazado arriba. Las licencias completas están en `LICENSES/`. QR Code es una marca registrada de DENSO WAVE INCORPORATED.

## Licencia

El código original de HYDROP se distribuye bajo la licencia MIT. Copyright (c) 2026 **HuaYuanNET**.

Consulta [`LICENSE`](LICENSE). Los componentes de terceros mantienen sus propias licencias; consulta [`THIRD_PARTY.md`](THIRD_PARTY.md) y [`LICENSES/`](LICENSES/).

El nombre y el logo de HYDROP no están cubiertos por la licencia MIT; los derechos quedan reservados a HuaYuanNET.
