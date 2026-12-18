(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    resetBtn: $('resetBtn'), banner: $('banner'), pair: $('pair'), status: $('status'),
    roleBadge: $('roleBadge'), qrLabel: $('qrLabel'), qrCanvas: $('qrCanvas'),
    qrFrame: $('qrFrame'), qrNote: $('qrNote'),
    scanLabel: $('scanLabel'), scanBox: $('scanBox'), scanLead: $('scanLead'),
    scanBtn: $('scanBtn'), noCameraBtn: $('noCameraBtn'), guestWait: $('guestWait'),
    guestTitle: $('guestTitle'), guestText: $('guestText'), switchHostInline: $('switchHostInline'),
    manualPanel: $('manualPanel'), manualBtn: $('manualBtn'), bottomActions: $('bottomActions'),
    manualHost: $('manualHost'),
    inviteLink: $('inviteLink'), copyInvite: $('copyInvite'), joinOffer: $('joinOffer'),
    joinOfferBtn: $('joinOfferBtn'), pasteAnswer: $('pasteAnswer'),
    connectBtn: $('connectBtn'), manualGuest: $('manualGuest'), answerCode: $('answerCode'),
    copyAnswer: $('copyAnswer'), switchHost: $('switchHost'),
    transfer: $('transfer'), drop: $('drop'),
    fileInput: $('fileInput'), pickBtn: $('pickBtn'), list: $('list'),
    scanOverlay: $('scanOverlay'), scanVideo: $('scanVideo'), scanTip: $('scanTip'),
    closeScan: $('closeScan'), langSelect: $('langSelect')
  };

  var base = location.href.split('#')[0];
  var MAX_FILE = 1024 * 1024 * 1024;
  var CHUNK = 64 * 1024;
  var READ = 2 * 1024 * 1024;
  var HIGH = 8 * 1024 * 1024;
  var LOW = 1 * 1024 * 1024;

  var currentLang = 'en';
  var I18N = window.HYDROP_I18N || {};

  var pc = null;
  var dc = null;
  var role = null;
  var connected = false;
  var joining = false;
  var guestTimer = 0;
  var incoming = null;
  var waiter = null;
  var outgoingBusy = false;
  var queue = [];
  var scan = {
    active: false, stream: null, raf: 0, detector: null, misses: 0,
    canvas: null, ctx: null, last: 0
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    applyLanguage(resolveLanguage());
    bind();
    if (location.protocol === 'file:') {
      fatal(t('err.fileUrl'));
      return;
    }
    if (typeof RTCPeerConnection !== 'function') {
      fatal(t('err.webrtc'));
      return;
    }
    if (!window.isSecureContext) {
      banner(t('banner.insecure'), false);
      openManual();
      els.scanBtn.disabled = true;
    } else {
      els.scanBtn.disabled = false;
    }

    var hash = location.hash || '';
    if (hash.indexOf('#o=') === 0 && hash.length > 3) {
      join(hash.slice(3));
    } else if (hash.indexOf('#a=') === 0) {
      history.replaceState(null, '', base);
      banner(t('banner.answerUrl'), false);
      initHost();
    } else {
      initHost();
    }
  }

  function t(key, vars) {
    var table = I18N[currentLang] || I18N.en || {};
    var text = table[key] || (I18N.en && I18N.en[key]) || key;
    if (vars) {
      text = text.replace(/\{(\w+)\}/g, function (_, name) {
        return vars[name] == null ? '' : String(vars[name]);
      });
    }
    return text;
  }

  function peerError(code) {
    if (code === 'busy') return t('err.busy');
    if (code === 'too_large') return t('err.tooLarge');
    if (code === 'incomplete') return t('err.incomplete');
    return t('err.peerFailed');
  }

  function resolveLanguage() {
    var saved = '';
    try { saved = localStorage.getItem('hydrop.lang') || ''; } catch { /* ignore */ }
    if (I18N[saved]) return saved;
    var code = String(navigator.language || 'en').toLowerCase().slice(0, 2);
    return I18N[code] ? code : 'en';
  }

  function applyLanguage(code) {
    if (!I18N[code]) code = 'en';
    currentLang = code;
    document.documentElement.lang = code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t('app.title');

    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label')));
    });
    if (els.langSelect) els.langSelect.value = code;

    try { localStorage.setItem('hydrop.lang', code); } catch { /* ignore */ }
  }

  async function initHost() {
    clearGuestTimer();
    setRole('host');
    setStatus(t('status.hostGenerating'));
    els.inviteLink.value = '';

    try {
      pc = new RTCPeerConnection({ iceServers: [] });
      pc.onconnectionstatechange = onPeerState;
      dc = pc.createDataChannel('file', { ordered: true });
      setupChannel();

      await pc.setLocalDescription(await pc.createOffer());
      await waitIce(pc, 4000);
      var code = await pack(pc.localDescription.sdp);
      var link = base + '#o=' + code;
      els.inviteLink.value = link;
      drawQr(els.qrCanvas, link);
      setStatus(t('status.hostWaiting'));
    } catch (error) {
      fail(t('err.generate'));
    }
  }

  async function join(code) {
    teardownPeer();
    setRole('guest');
    setGuestState(t('guest.generatingTitle'), t('guest.generatingText'));
    setStatus(t('status.guestParsing'));
    try {
      await createGuest(code);
    } catch (error) {
      fail(t('err.join'));
    }
  }

  async function switchToGuest(code) {
    if (joining || connected) return;
    joining = true;
    stopScanner();
    teardownPeer();
    setRole('guest');
    setGuestState(t('status.switching'), t('banner.switched'));
    setStatus(t('status.switching'));
    banner(t('banner.switched'), false);
    try {
      await createGuest(code);
    } catch (error) {
      fail(t('err.switchGuest'));
    } finally {
      joining = false;
    }
  }

  async function createGuest(code) {
    var sdp = await unpack(code);
    pc = new RTCPeerConnection({ iceServers: [] });
    pc.onconnectionstatechange = onPeerState;
    pc.ondatachannel = function (event) {
      if (event.channel && !dc) {
        dc = event.channel;
        setupChannel();
      }
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await waitIce(pc, 4000);
    var answer = await pack(pc.localDescription.sdp);
    els.answerCode.value = answer;
    drawQr(els.qrCanvas, base + '#a=' + answer);
    setGuestState(t('guest.readyTitle'), t('guest.readyText'));
    setStatus(t('status.guestWaiting'));
    armGuestTimer();
  }

  function setRole(next) {
    role = next;
    if (next === 'host') {
      els.roleBadge.textContent = t('role.host');
      els.roleBadge.className = 'role host';
      els.qrFrame.className = 'qr-frame host';
      els.qrLabel.textContent = t('qr.hostLabel');
      els.qrNote.textContent = t('qr.hostNote');
      els.scanLabel.textContent = t('scan.hostLabel');
      els.scanLead.textContent = t('scan.hostLead');
      els.scanBox.hidden = false;
      els.guestWait.hidden = true;
      els.scanBtn.hidden = false;
      els.noCameraBtn.hidden = false;
      els.manualHost.hidden = false;
      els.manualGuest.hidden = true;
      els.scanBtn.textContent = t('scan.openCamera');
    } else {
      els.roleBadge.textContent = t('role.guest');
      els.roleBadge.className = 'role guest';
      els.qrFrame.className = 'qr-frame guest';
      els.qrLabel.textContent = t('qr.guestLabel');
      els.qrNote.textContent = t('qr.guestNote');
      els.scanLabel.textContent = t('scan.guestLabel');
      els.scanBox.hidden = true;
      els.guestWait.hidden = false;
      els.scanBtn.hidden = true;
      els.noCameraBtn.hidden = true;
      els.manualHost.hidden = true;
      els.manualGuest.hidden = false;
    }
  }

  function setGuestState(title, text) {
    els.guestTitle.textContent = title;
    els.guestText.textContent = text;
  }

  function teardownPeer() {
    connected = false;
    clearGuestTimer();
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try { dc.close(); } catch { /* ignore */ }
      dc = null;
    }
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      try { pc.close(); } catch { /* ignore */ }
      pc = null;
    }
    if (waiter) {
      var w = waiter;
      waiter = null;
      try { w.reject(new Error('role switched')); } catch { /* ignore */ }
    }
    incoming = null;
  }

  function armGuestTimer() {
    clearGuestTimer();
    guestTimer = setTimeout(function () {
      if (role !== 'guest' || connected) return;
      banner(t('banner.timeout'), false);
      openManual();
    }, 15000);
  }

  function clearGuestTimer() {
    if (guestTimer) {
      clearTimeout(guestTimer);
      guestTimer = 0;
    }
  }

  function setupChannel() {
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LOW;
    dc.onopen = function () {
      if (connected) return;
      connected = true;
      clearGuestTimer();
      stopScanner();
      if (els.langSelect) els.langSelect.parentElement.hidden = true;
      els.banner.hidden = true;
      els.pair.hidden = true;
      closeManual();
      els.manualBtn.hidden = true;
      els.bottomActions.classList.add('single');
      els.transfer.hidden = false;
      els.pickBtn.disabled = false;
    };
    dc.onmessage = onMessage;
    dc.onclose = function () {
      if (!connected) return;
      lost(t('lost.disconnected'));
    };
    dc.onerror = function () { /* onclose will follow */ };
  }

  function onPeerState() {
    if (!pc) return;
    if (pc.connectionState === 'failed') {
      lost(t('lost.p2p'));
    } else if (pc.connectionState === 'disconnected' && connected) {
      lost(t('lost.disconnected'));
    }
  }

  function lost(message) {
    connected = false;
    clearGuestTimer();
    stopScanner();
    els.pickBtn.disabled = true;
    if (incoming) failIncoming(message, false);
    if (waiter) {
      var w = waiter;
      waiter = null;
      w.reject(new Error(message));
    }
    banner(message, true);
  }

  async function onMessage(event) {
    var data = event.data;
    if (typeof data === 'string') {
      var msg;
      try { msg = JSON.parse(data); } catch { return; }
      onControl(msg);
      return;
    }
    if (data instanceof Blob) data = await data.arrayBuffer();
    if (ArrayBuffer.isView(data)) {
      data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    }
    if (data instanceof ArrayBuffer) onChunk(data);
  }

  function onControl(msg) {
    if (!msg || typeof msg.t !== 'string') return;
    var id = msg.id == null ? '' : String(msg.id);

    if (msg.t === 'meta') {
      onMeta(msg);
    } else if (msg.t === 'ready') {
      resolveWait('ready', id);
    } else if (msg.t === 'done') {
      resolveWait('done', id);
    } else if (msg.t === 'end') {
      onEnd(msg);
    } else if (msg.t === 'error') {
      var text = peerError(msg.message);
      if (waiter && waiter.id === id) {
        var w = waiter;
        waiter = null;
        w.reject(new Error(text));
      }
      if (incoming && incoming.id === id) failIncoming(text, false);
    } else if (msg.t === 'busy') {
      if (waiter && waiter.id === id) {
        var b = waiter;
        waiter = null;
        b.reject(new Error(t('err.busy')));
      }
    }
  }

  function onMeta(msg) {
    if (incoming) {
      sendCtrl({ t: 'error', id: msg.id, message: 'busy' });
      return;
    }
    var size = Number(msg.size);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE) {
      sendCtrl({ t: 'error', id: msg.id, message: 'too_large' });
      return;
    }
    var name = safeName(msg.name);
    var item = addItem(name, size, 'in');
    incoming = {
      id: String(msg.id),
      name: name,
      size: size,
      mime: typeof msg.mime === 'string' ? msg.mime : 'application/octet-stream',
      chunks: [],
      received: 0,
      item: item
    };
    item.status = t('status.receiving');
    sendCtrl({ t: 'ready', id: incoming.id });
    paint(item, true);
  }

  function onChunk(buffer) {
    if (!incoming) return;
    var size = buffer.byteLength;
    if (incoming.received + size > incoming.size) {
      failIncoming(t('err.incomplete'), true);
      return;
    }
    incoming.chunks.push(buffer);
    incoming.received += size;
    incoming.item.bytes = incoming.received;
    paint(incoming.item);
  }

  function onEnd(msg) {
    if (!incoming || incoming.id !== String(msg.id)) return;
    var inc = incoming;
    if (inc.received !== inc.size) {
      failIncoming(t('err.incomplete'), true);
      return;
    }
    try {
      var blob = new Blob(inc.chunks, { type: inc.mime });
      download(blob, inc.name);
      incoming = null;
      sendCtrl({ t: 'done', id: inc.id });
      finishItem(inc.item, t('status.received'));
    } catch (error) {
      failIncoming(t('err.save'), true);
    }
  }

  function failIncoming(message, notify) {
    var inc = incoming;
    if (!inc) return;
    incoming = null;
    if (notify) sendCtrl({ t: 'error', id: inc.id, message: 'error' });
    failItem(inc.item, message);
  }

  function sendCtrl(obj) {
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function waitFor(type, id, timeout) {
    if (waiter) return Promise.reject(new Error(t('err.previous')));
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        if (!waiter) return;
        waiter = null;
        reject(new Error(t('err.timeout')));
      }, timeout);
      waiter = {
        type: type,
        id: id,
        resolve: function () {
          clearTimeout(timer);
          waiter = null;
          resolve();
        },
        reject: function (error) {
          clearTimeout(timer);
          waiter = null;
          reject(error);
        }
      };
    });
  }

  function resolveWait(type, id) {
    if (waiter && waiter.type === type && waiter.id === id) waiter.resolve();
  }

  async function sendFile(file) {
    var item = addItem(safeName(file.name), file.size, 'out');
    if (file.size > MAX_FILE) {
      failItem(item, t('err.tooLarge'));
      return;
    }
    if (!connected) {
      failItem(item, t('err.noConnection'));
      return;
    }

    var id = randomId();
    if (!sendCtrl({ t: 'meta', id: id, name: file.name, size: file.size, mime: file.type || 'application/octet-stream' })) {
      failItem(item, t('err.noConnection'));
      return;
    }

    try {
      await waitFor('ready', id, 20000);
      item.status = t('status.sending');
      paint(item, true);

      var offset = 0;
      while (offset < file.size) {
        if (!connected) throw new Error('disconnected');
        var end = Math.min(file.size, offset + READ);
        var buffer = await file.slice(offset, end).arrayBuffer();
        for (var i = 0; i < buffer.byteLength; i += CHUNK) {
          if (!connected) throw new Error('disconnected');
          await drain();
          var length = Math.min(CHUNK, buffer.byteLength - i);
          dc.send(new Uint8Array(buffer, i, length));
          item.bytes += length;
          paint(item);
        }
        offset = end;
      }

      if (!sendCtrl({ t: 'end', id: id })) throw new Error('disconnected');
      setItemStatus(item, t('status.waitConfirm'));
      await waitFor('done', id, 120000);
      finishItem(item, t('status.sent'));
    } catch (error) {
      failItem(item, t('status.sendFailed'));
      if (connected) sendCtrl({ t: 'error', id: id, message: 'error' });
    }
  }

  async function drain() {
    while (dc && dc.bufferedAmount > HIGH) {
      if (!connected) throw new Error('disconnected');
      await new Promise(function (resolve) {
        var done = false;
        var finish = function () {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (dc) dc.removeEventListener('bufferedamountlow', finish);
          resolve();
        };
        var timer = setTimeout(finish, 30);
        if (dc) dc.addEventListener('bufferedamountlow', finish, { once: true });
        else finish();
      });
    }
  }

  function enqueue(files) {
    if (!connected) {
      banner(t('err.noConnection'), true);
      return;
    }
    var count = 0;
    for (var i = 0; i < files.length; i += 1) {
      queue.push(files[i]);
      count += 1;
    }
    if (count) pump();
  }

  async function pump() {
    if (outgoingBusy) return;
    outgoingBusy = true;
    try {
      while (queue.length && connected) {
        await sendFile(queue.shift());
      }
    } finally {
      outgoingBusy = false;
    }
  }

  /* ---------------- UI ---------------- */

  var seq = 0;

  function addItem(name, size, direction) {
    seq += 1;
    var li = document.createElement('li');
    li.className = 'item';
    li.innerHTML = '<div class="item-top"><span class="item-name"></span><span class="item-size"></span></div>' +
      '<progress max="100" value="0"></progress>' +
      '<div class="item-bottom"><span class="item-status"></span><span class="item-stat"></span></div>';
    li.querySelector('.item-name').textContent = name;
    li.querySelector('.item-size').textContent = fmt(size);
    els.list.appendChild(li);

    var item = {
      id: seq,
      name: name,
      size: size,
      bytes: 0,
      direction: direction,
      status: direction === 'in' ? t('status.preparing') : t('status.waitPeer'),
      lastPaint: 0,
      el: li,
      bar: li.querySelector('progress'),
      statusEl: li.querySelector('.item-status'),
      statEl: li.querySelector('.item-stat')
    };
    paint(item, true);
    return item;
  }

  function paint(item, force) {
    var now = performance.now();
    if (!force && now - item.lastPaint < 80 && item.bytes < item.size) return;
    item.lastPaint = now;
    var pct = item.size > 0 ? Math.min(100, item.bytes / item.size * 100) : 100;
    item.bar.value = pct;
    item.statusEl.textContent = item.status;
    item.statEl.textContent = pct.toFixed(0) + '% · ' + fmt(item.bytes) + ' / ' + fmt(item.size);
  }

  function setItemStatus(item, status) {
    item.status = status;
    paint(item, true);
  }

  function finishItem(item, status) {
    item.status = status;
    item.bytes = item.size;
    item.el.classList.add('done');
    paint(item, true);
  }

  function failItem(item, message) {
    item.status = message;
    item.el.classList.add('fail');
    paint(item, true);
  }

  function fmt(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function safeName(name) {
    var out = String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim();
    if (!out) out = 'file';
    return out.slice(0, 120);
  }

  function download(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  function setStatus(text, error) {
    els.status.textContent = text;
    els.status.className = 'status' + (error ? ' err' : '');
  }

  function banner(message, error) {
    els.banner.hidden = false;
    els.banner.textContent = message;
    els.banner.className = 'banner' + (error ? ' err' : '');
  }

  function fatal(message) {
    banner(message, true);
    els.pair.hidden = true;
    els.transfer.hidden = true;
  }

  function fail(message) {
    banner(message, true);
    setStatus(t('status.failed'), true);
  }

  /* ---------------- QR / pairing ---------------- */

  function drawQr(canvas, text) {
    if (typeof qrcode !== 'function') throw new Error('qr component missing');
    var qr;
    try {
      qr = qrcode(0, 'M');
      qr.addData(text, 'Byte');
      qr.make();
    } catch (error) {
      qr = qrcode(0, 'L');
      qr.addData(text, 'Byte');
      qr.make();
    }

    var count = qr.getModuleCount();
    var quiet = 4;
    var total = count + quiet * 2;
    var css = Math.min(330, (canvas.parentElement.clientWidth || 350) - 20);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cell = Math.max(2, Math.floor(css * dpr / total));
    var dimension = total * cell;
    canvas.width = dimension;
    canvas.height = dimension;
    canvas.style.width = '100%';
    canvas.style.maxWidth = css + 'px';

    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, dimension, dimension);
    ctx.fillStyle = '#000';
    for (var row = 0; row < count; row += 1) {
      for (var col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) {
          ctx.fillRect((col + quiet) * cell, (row + quiet) * cell, cell, cell);
        }
      }
    }
  }

  function waitIce(peer, timeout) {
    if (peer.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(function (resolve) {
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        clearTimeout(timer);
        peer.removeEventListener('icegatheringstatechange', check);
        resolve();
      };
      var check = function () {
        if (peer.iceGatheringState === 'complete') finish();
      };
      var timer = setTimeout(finish, timeout);
      peer.addEventListener('icegatheringstatechange', check);
    });
  }

  async function applyAnswer(code) {
    if (role !== 'host' || !pc || pc.remoteDescription) return;
    setStatus(t('status.connecting'));
    try {
      var sdp = await unpack(code);
      await pc.setRemoteDescription({ type: 'answer', sdp: sdp });
    } catch (error) {
      banner(t('err.invalidAnswer'), true);
      setStatus(t('status.waitingAnswer'), true);
    }
  }

  /* ---------------- compact SDP codec ---------------- */

  async function pack(sdp) {
    var raw = new TextEncoder().encode(sdp);
    if (typeof CompressionStream === 'function') {
      try {
        var stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        var compressed = new Uint8Array(await new Response(stream).arrayBuffer());
        if (compressed.byteLength + 1 < raw.byteLength) {
          return 'z' + b64url(compressed);
        }
      } catch { /* fall through to raw */ }
    }
    return 'r' + b64url(raw);
  }

  async function unpack(code) {
    code = String(code || '').replace(/\s+/g, '');
    if (code.length < 2 || code.length > 20000) throw new Error('invalid code length');
    var prefix = code.charAt(0);
    var bytes = unb64(code.slice(1));
    var raw = bytes;
    if (prefix === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('decompression unsupported');
      var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      raw = new Uint8Array(await new Response(stream).arrayBuffer());
    } else if (prefix !== 'r') {
      throw new Error('invalid code format');
    }
    var sdp = new TextDecoder().decode(raw);
    if (sdp.indexOf('v=0') !== 0) throw new Error('not an sdp');
    return sdp;
  }

  function b64url(bytes) {
    var text = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function unb64(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new Error('invalid code characters');
    var b64 = clean.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function parseScan(text) {
    var value = String(text || '').trim();
    var match = value.match(/#o=([A-Za-z0-9_-]+)/);
    if (match) return { type: 'offer', code: match[1] };
    match = value.match(/#a=([A-Za-z0-9_-]+)/);
    if (match) return { type: 'answer', code: match[1] };
    match = value.match(/^#?o=([A-Za-z0-9_-]+)/);
    if (match) return { type: 'offer', code: match[1] };
    match = value.match(/^#?a=([A-Za-z0-9_-]+)/);
    if (match) return { type: 'answer', code: match[1] };
    if (/^[zr][A-Za-z0-9_-]+$/.test(value)) return { type: 'raw', code: value };
    return null;
  }

  function randomId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /* ---------------- camera scanner ---------------- */

  async function openScanner() {
    if (!window.isSecureContext) {
      banner(t('err.cameraSecure'), true);
      openManual();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      banner(t('err.cameraUnsupported'), true);
      openManual();
      return;
    }

    stopScanner();
    scan.active = true;
    scan.detector = null;
    scan.misses = 0;
    els.scanOverlay.hidden = false;
    els.scanTip.textContent = t('scan.opening');

    try {
      var stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }
        });
      } catch (error) {
        if (error.name === 'OverconstrainedError') {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw error;
        }
      }

      if (!scan.active) {
        stream.getTracks().forEach(function (track) { track.stop(); });
        return;
      }
      scan.stream = stream;
      els.scanVideo.srcObject = stream;
      await els.scanVideo.play().catch(function () {});
      els.scanTip.textContent = t('scan.tip');

      try {
        if ('BarcodeDetector' in window) {
          var formats = typeof BarcodeDetector.getSupportedFormats === 'function'
            ? await BarcodeDetector.getSupportedFormats()
            : null;
          if (!formats || formats.indexOf('qr_code') >= 0) {
            scan.detector = new BarcodeDetector({ formats: ['qr_code'] });
          }
        }
      } catch {
        scan.detector = null;
      }

      scan.last = 0;
      scanLoop();
    } catch (error) {
      stopScanner();
      var name = error && error.name;
      var message = t('err.cameraOpen');
      if (name === 'NotAllowedError') message = t('err.cameraPermission');
      else if (name === 'NotFoundError') message = t('err.cameraNotFound');
      else if (name === 'NotReadableError') message = t('err.cameraBusy');
      banner(message, true);
      openManual();
    }
  }

  async function scanLoop() {
    if (!scan.active) return;
    var now = performance.now();
    if (els.scanVideo.readyState >= 2 && now - scan.last >= 100) {
      scan.last = now;
      var text = null;
      try {
        if (scan.detector && scan.misses < 20) {
          var codes = await scan.detector.detect(els.scanVideo);
          if (codes && codes.length) text = codes[0].rawValue;
          else scan.misses += 1;
        } else if (typeof jsQR === 'function' && els.scanVideo.videoWidth) {
          var canvas = scan.canvas || document.createElement('canvas');
          var scale = Math.min(1, 1280 / Math.max(els.scanVideo.videoWidth, els.scanVideo.videoHeight));
          var width = Math.max(1, Math.round(els.scanVideo.videoWidth * scale));
          var height = Math.max(1, Math.round(els.scanVideo.videoHeight * scale));
          if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
            scan.canvas = canvas;
            scan.ctx = canvas.getContext('2d', { willReadFrequently: true });
          }
          scan.ctx.drawImage(els.scanVideo, 0, 0, width, height);
          var image = scan.ctx.getImageData(0, 0, width, height);
          var result = jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' });
          if (result && result.data) text = result.data;
        }
      } catch {
        scan.detector = null;
      }

      if (!scan.active) return;
      if (text) {
        var found = parseScan(text);
        if (!found) {
          els.scanTip.textContent = t('scan.notRecognized');
        } else if (found.type === 'offer') {
          if (role === 'host') {
            stopScanner();
            switchToGuest(found.code);
            return;
          }
          els.scanTip.textContent = t('scan.alreadyGuest');
        } else {
          if (role === 'host') {
            stopScanner();
            applyAnswer(found.code);
            return;
          }
          els.scanTip.textContent = t('scan.answerTip');
        }
      }
    }
    if (scan.active) scan.raf = requestAnimationFrame(scanLoop);
  }

  function stopScanner() {
    scan.active = false;
    if (scan.raf) {
      cancelAnimationFrame(scan.raf);
      scan.raf = 0;
    }
    if (scan.stream) {
      scan.stream.getTracks().forEach(function (track) {
        try { track.stop(); } catch { /* ignore */ }
      });
      scan.stream = null;
    }
    if (els.scanVideo) els.scanVideo.srcObject = null;
    if (els.scanOverlay) els.scanOverlay.hidden = true;
  }

  function openManual() {
    els.manualPanel.hidden = false;
    els.manualBtn.textContent = t('manual.collapse');
    els.manualBtn.setAttribute('aria-expanded', 'true');
    els.manualPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function closeManual() {
    els.manualPanel.hidden = true;
    els.manualBtn.textContent = t('manual.expand');
    els.manualBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleManual() {
    if (els.manualPanel.hidden) openManual();
    else closeManual();
  }

  /* ---------------- events ---------------- */

  function bind() {
    els.resetBtn.addEventListener('click', function () { location.href = base; });
    els.langSelect.addEventListener('change', function () {
      try { localStorage.setItem('hydrop.lang', this.value); } catch { /* ignore */ }
      location.reload();
    });
    els.scanBtn.addEventListener('click', openScanner);
    els.noCameraBtn.addEventListener('click', openManual);
    els.manualBtn.addEventListener('click', toggleManual);
    els.closeScan.addEventListener('click', stopScanner);
    els.scanOverlay.addEventListener('click', function (event) {
      if (event.target === els.scanOverlay) stopScanner();
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !els.scanOverlay.hidden) stopScanner();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) stopScanner();
    });

    els.copyInvite.addEventListener('click', function () { copyFrom(els.inviteLink, els.copyInvite); });
    els.copyAnswer.addEventListener('click', function () { copyFrom(els.answerCode, els.copyAnswer); });
    els.switchHost.addEventListener('click', function () { location.href = base; });
    els.switchHostInline.addEventListener('click', function () { location.href = base; });

    els.joinOfferBtn.addEventListener('click', function () {
      var found = parseScan(els.joinOffer.value);
      if (!found || found.type !== 'offer') {
        banner(t('err.pasteInvite'), true);
        return;
      }
      els.joinOffer.value = '';
      switchToGuest(found.code);
    });

    els.connectBtn.addEventListener('click', function () {
      var found = parseScan(els.pasteAnswer.value);
      if (!found || found.type === 'offer') {
        banner(t('err.pasteAnswer'), true);
        return;
      }
      applyAnswer(found.code);
    });

    els.pickBtn.addEventListener('click', function () { els.fileInput.click(); });
    els.fileInput.addEventListener('change', function () {
      enqueue(els.fileInput.files);
      els.fileInput.value = '';
    });
    els.drop.addEventListener('click', function (event) {
      if (event.target === els.drop) els.fileInput.click();
    });
    ['dragenter', 'dragover'].forEach(function (type) {
      els.drop.addEventListener(type, function (event) {
        event.preventDefault();
        els.drop.classList.add('over');
      });
    });
    els.drop.addEventListener('dragleave', function (event) {
      if (!els.drop.contains(event.relatedTarget)) els.drop.classList.remove('over');
    });
    els.drop.addEventListener('drop', function (event) {
      event.preventDefault();
      els.drop.classList.remove('over');
      if (event.dataTransfer && event.dataTransfer.files) enqueue(event.dataTransfer.files);
    });
    window.addEventListener('dragover', function (event) { event.preventDefault(); });
    window.addEventListener('drop', function (event) { event.preventDefault(); });
  }

  async function copyFrom(element, button) {
    if (!element.value) return;
    element.select();
    element.setSelectionRange(0, element.value.length);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(element.value);
      } else {
        document.execCommand('copy');
      }
      var old = button.textContent;
      button.textContent = t('copied');
      setTimeout(function () { button.textContent = old; }, 1200);
    } catch {
      banner(t('err.copy'), true);
    }
  }
})();
