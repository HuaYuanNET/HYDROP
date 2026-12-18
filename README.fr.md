# HYDROP

[中文](README.md) · [English](README.en.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Español](README.es.md) · [العربية](README.ar.md)

HYDROP est un outil de transfert de fichiers en réseau local, entièrement statique et sans serveur. Deux appareils s'appairent en scannant des QR codes et se connectent directement via WebRTC. Les fichiers ne passent jamais par un serveur. Aucun backend, aucun serveur de signalisation, aucune installation.

L'interface est disponible en six langues : 中文, English, Français, Русский, Español, العربية (sélecteur dans l'en-tête ; changer de langue recharge la page).

## Déploiement

Déposez le contenu de ce dossier sur un hébergement statique HTTPS (Cloudflare Pages, GitHub Pages, Netlify, Nginx, stockage objet, etc.).

Les deux appareils doivent ouvrir **la même URL**. La page doit être accessible depuis les deux appareils ; une fois connectés, les fichiers passent directement par WebRTC.

## Utilisation

1. L'hôte ouvre la page et affiche une invitation bleue « Invitation · Hôte ».
2. L'autre appareil la scanne avec l'appareil photo du système, ouvre la même page et affiche une réponse verte « Réponse · Invité ».
3. L'hôte touche « Ouvrir la caméra » et scanne la réponse de l'invité.
4. Une fois connecté, choisissez des fichiers ; le destinataire les télécharge automatiquement.

### Les deux pages sont déjà ouvertes

L'appareil dont le QR code est scanné reste l'hôte :

- Si A scanne l'invitation de B, B reste l'hôte et A passe en invité avec une réponse verte.
- B scanne ensuite la réponse de A pour se connecter.
- Le bleu indique l'invitation de l'hôte, le vert la réponse de l'invité ; la charge QR conserve aussi le type `#o` / `#a`.
- Si les deux appareils sont passés en invité, l'un peut toucher « Passer en hôte » pour générer une nouvelle invitation.
- Sans caméra, utilisez « Appairage manuel » : collez l'invitation dans « Rejoindre l'autre appareil » pour générer une réponse, puis collez-la chez l'hôte.

### Sans caméra

Ouvrez « Appairage manuel » :

- L'hôte copie le lien d'invitation ; l'autre appareil l'ouvre et renvoie la réponse.
- L'hôte colle la réponse dans « Le code de réponse de l'autre appareil » et se connecte.
- Si les deux pages sont déjà ouvertes, l'un peut coller l'invitation dans « Rejoindre l'autre appareil » ; il passe en invité et génère une réponse ; l'hôte colle ensuite cette réponse.

Ce mode fonctionne aussi en HTTP simple sur le réseau local (caméra indisponible, mais l'appairage manuel fonctionne).

## Transfert

- Les fichiers sont envoyés un par un. Le navigateur peut bloquer les téléchargements automatiques répétés ; autorisez-les ou envoyez moins de fichiers à la fois.
- Le destinataire garde le fichier en mémoire puis le télécharge à la fin. Gardez des fichiers de moins de 1 Go.
- La reprise après interruption n'est pas prise en charge.
- Réseau local uniquement par défaut : pas de STUN/TURN. Un autre réseau, l'isolation AP ou un VPN peuvent empêcher la connexion directe.
- La caméra nécessite HTTPS ou localhost (restriction du navigateur).
- Scanner une invitation bascule automatiquement en invité.
- Utilisez une version récente de Chrome, Edge, Safari ou Firefox.

## Fichiers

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

## Composants tiers

- **jsQR 1.4.0**, Apache-2.0, https://github.com/cozmo/jsQR
- **qrcode-generator 2.0.4**, MIT, https://github.com/kazuhikoarase/qrcode-generator

Les deux bibliothèques sont inchangées ; les licences complètes sont dans `LICENSES/`. QR Code est une marque déposée de DENSO WAVE INCORPORATED.

## Licence

Le code original HYDROP est sous licence MIT. Copyright (c) 2026 **HuaYuanNET**.

Voir [`LICENSE`](LICENSE). Les composants tiers restent sous leurs licences respectives ; voir [`THIRD_PARTY.md`](THIRD_PARTY.md) et [`LICENSES/`](LICENSES/).

Le nom et le logo HYDROP ne sont pas couverts par la licence MIT ; les droits restent réservés à HuaYuanNET.
