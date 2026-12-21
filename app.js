(function () {
  'use strict';

  /* HYDROP 应用主体（单文件、无构建）
   *
   *  0  常量                 9  控制消息
   *  1  DOM 引用             10 接收（内存 / 流式落盘 + CRC32）
   *  2  运行状态             11 发送（队列 / 取消 / 重试）
   *  3  启动                 12 文件列表 UI
   *  4  语言（就地切换）      13 接收文件夹（File System Access）
   *  5  小工具               14 二维码 / ICE
   *  6  界面文本状态         15 配对码编解码（精简 SDP + 解压上限）
   *  7  连接建立             16 摄像头扫码（BarcodeDetector / jsQR 懒加载）
   *  8  通道生命周期 / 恢复   17 事件绑定
   */

  /* =====================================================================
   * 0. 常量
   * ===================================================================== */

  var MB = 1024 * 1024;
  var CHUNK = 64 * 1024;          // 单个数据通道消息
  var READ = 2 * MB;             // 每次从 File 读取的切片
  var HIGH = 8 * MB;             // 发送缓冲高水位
  var LOW = 6 * MB;              // bufferedamountlow 阈值（贴近高水位，排空时留 2 MB 余量）
  var CODE_MAX_CHARS = 20000;    // 配对码长度上限
  var SDP_MAX_BYTES = 64 * 1024; // 解压后 SDP 上限
  var MAX_FILE = decideMaxFile();
  var STALL_GRACE = 4000;        // disconnected 宽限时间
  var QR_REDRAW_DELAY = 150;     // 窗口变化后重绘二维码的防抖
  var SAVE_LINK_TTL = 10 * 60 * 1000;
  var MAX_NAME_BYTES = 160;

  // SDP 中对纯 DataChannel 连接无用的可选属性，压缩前剔除（RFC 8866 允许省略）
  var SDP_STRIP = [
    'a=extmap-allow-mixed',
    'a=msid-semantic:',
    'a=ice-options:trickle'
  ];

  // 对端错误 token -> i18n key（兼容旧版对端）
  var PEER_TOKENS = {
    busy: 'err.busy',
    too_large: 'err.tooLargePeer',   // 对端的上限可能比本机小，不能套用本机数字
    incomplete: 'err.incomplete',
    error: 'err.peerFailed',
    cancelled: 'status.cancelled',
    storage: 'err.storage',
    corrupt: 'err.corrupt'
  };

  var LANG_TAG = { zh: 'zh-CN', en: 'en', fr: 'fr', ru: 'ru', es: 'es', ar: 'ar' };

  /* =====================================================================
   * 1. DOM 引用
   * ===================================================================== */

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
    transferTools: $('transferTools'), recvDirBtn: $('recvDirBtn'), recvDirHint: $('recvDirHint'),
    clearDoneBtn: $('clearDoneBtn'),
    scanOverlay: $('scanOverlay'), scanVideo: $('scanVideo'), scanTip: $('scanTip'),
    closeScan: $('closeScan'), langSelect: $('langSelect')
  };

  var base = location.href.split('#')[0];

  /* =====================================================================
   * 2. 运行状态
   * ===================================================================== */

  var currentLang = 'en';
  var I18N = window.HYDROP_I18N || {};

  var pc = null;              // 当前 RTCPeerConnection
  var dc = null;              // 当前 DataChannel
  var role = null;            // 'host' | 'guest'
  var connected = false;
  var joining = false;
  var answering = false;
  var guestTimer = 0;
  var lostTimer = 0;
  var waiter = null;          // 同一时刻只有一个等待中的控制回执
  var incoming = null;        // 正在接收的文件
  var outgoingBusy = false;
  var queue = [];             // [{ file, item }]
  var active = null;          // 正在发送的作业 { id, item, file, cancelled, error }
  var items = [];             // 列表里仍然存活的条目
  var seq = 0;
  var recvDir = null;         // 用户选择的接收文件夹（File System Access）
  var lastQr = { canvas: null, text: '' };
  var resizeTimer = 0;

  var ui = {
    statusKey: 'status.hostGenerating',
    statusErr: false,
    bannerKey: '',
    bannerErr: false,
    guestTitleKey: 'guest.readyTitle',
    guestTextKey: 'guest.readyText'
  };

  var scan = {
    active: false, stream: null, raf: 0, detector: null, misses: 0,
    canvas: null, ctx: null, last: 0, loading: false, libPromise: null, focused: null
  };

  document.addEventListener('DOMContentLoaded', init);

  /* =====================================================================
   * 3. 启动
   * ===================================================================== */

  function init() {
    applyLanguage(resolveLanguage());
    bind();

    if (location.protocol === 'file:') {
      fatal('err.fileUrl');
      return;
    }
    if (typeof RTCPeerConnection !== 'function') {
      fatal('err.webrtc');
      return;
    }
    if (!window.isSecureContext) {
      banner('banner.insecure', false);
      openManual();
      els.scanBtn.disabled = true;
    } else {
      els.scanBtn.disabled = false;
    }
    registerServiceWorker();
    updateRecvDirUi();

    var hash = location.hash || '';
    if (hash.indexOf('#o=') === 0 && hash.length > 3) {
      // 复用 parseScan 抽码：链接被聊天软件追加 &xxx 之类后缀时也能正常加入
      var offer = parseScan(hash);
      join(offer && offer.type === 'offer' ? offer.code : hash.slice(3));
    } else if (hash.indexOf('#a=') === 0) {
      history.replaceState(null, '', base);
      banner('banner.answerUrl', false);
      initHost();
    } else {
      initHost();
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    var start = function () {
      try {
        navigator.serviceWorker.register('./sw.js').then(function (reg) {
          if (reg && typeof reg.update === 'function') { try { reg.update(); } catch (e) { /* ignore */ } }
        }).catch(function () { /* ignore */ });
      } catch (e) { /* ignore */ }
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);
  }

  function decideMaxFile() {
    var limit = 1024 * MB;
    var mem = navigator.deviceMemory;
    if (mem && mem <= 2) return 256 * MB;
    if (mem && mem <= 4) return 512 * MB;
    if (/iP(hone|ad|od)/i.test(navigator.userAgent)) return 512 * MB;
    return limit;
  }

  /* =====================================================================
   * 4. 语言
   * ===================================================================== */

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

  function resolveLanguage() {
    var saved = '';
    try { saved = localStorage.getItem('hydrop.lang') || ''; } catch (e) { /* ignore */ }
    if (I18N[saved]) return saved;
    var code = String(navigator.language || 'en').toLowerCase().slice(0, 2);
    return I18N[code] ? code : 'en';
  }

  // 翻译一棵子树里的静态文本节点（不刷新页面，因此不会断连）
  function applyI18n(root) {
    var scope = root || document;
    scope.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    scope.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    scope.querySelectorAll('[data-i18n-aria-label]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label')));
    });
  }

  function applyLanguage(code) {
    if (!I18N[code]) code = 'en';
    currentLang = code;
    document.documentElement.lang = LANG_TAG[code] || code;
    document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    document.title = t('app.title');
    applyI18n(document);
    if (els.langSelect) els.langSelect.value = code;
    try { localStorage.setItem('hydrop.lang', code); } catch (e) { /* ignore */ }
  }

  // 语言切换后，把 JS 写入的动态文本重新渲染一遍
  function refreshUiText() {
    applyI18n(document);
    if (role) setRole(role);
    renderStatus();
    renderBanner();
    renderGuestState();
    syncManualLabel();
    updateRecvDirUi();
    updateListTools();
    items.forEach(function (item) {
      applyI18n(item.el);
      paint(item, true);
    });
  }

  /* =====================================================================
   * 5. 小工具
   * ===================================================================== */

  function namedError(key) {
    var error = new Error(key);
    error.key = key;
    return error;
  }

  function errorKey(error, fallback) {
    return (error && typeof error.key === 'string' && error.key) || fallback;
  }

  function peerErrorKey(code) {
    return PEER_TOKENS[code] || 'err.peerFailed';
  }

  function fmt(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }

  function formatTime(seconds) {
    var s = Math.max(1, Math.round(seconds));
    if (s < 60) return s + 's';
    var m = Math.floor(s / 60);
    var r = s % 60;
    if (m < 60) return m + 'm ' + (r < 10 ? '0' : '') + r + 's';
    var h = Math.floor(m / 60);
    m = m % 60;
    return h + 'h ' + (m < 10 ? '0' : '') + m + 'm';
  }

  function charBytes(ch) {
    var c = ch.codePointAt(0);
    if (c < 0x80) return 1;
    if (c < 0x800) return 2;
    if (c < 0x10000) return 3;
    return 4;
  }

  function truncateUtf8(name, maxBytes) {
    if (new TextEncoder().encode(name).length <= maxBytes) return name;
    var dot = name.lastIndexOf('.');
    var ext = dot > 0 ? name.slice(dot) : '';
    if (ext.length > 16) ext = '';
    var stem = ext ? name.slice(0, dot) : name;
    var budget = maxBytes - (ext ? new TextEncoder().encode(ext).length : 0);
    var out = '';
    var used = 0;
    for (var ch of stem) {
      var len = charBytes(ch);
      if (used + len > budget) break;
      out += ch;
      used += len;
    }
    return (out || 'file') + ext;
  }

  function safeName(name) {
    var out = String(name || 'file');
    // 归一化，避免"看起来一样、实际不同"的名称
    try { out = out.normalize('NFC'); } catch (e) { /* ignore */ }
    out = out
      .replace(/[\u0000-\u001f\u007f-\u009f\\/:*?"<>|]/g, '_')
      // 去掉双向控制符/零宽字符，防止用 U+202E 之类伪造扩展名
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
      .replace(/^\.+/, '')
      .replace(/[. ]+$/g, '')
      .trim();
    if (!out) out = 'file';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(out)) out = '_' + out;
    return truncateUtf8(out, MAX_NAME_BYTES);
  }

  function randomId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  // 传输完整性校验用 CRC32（增量，两端对同样的字节序列算，结果可比）
  var CRC_TABLE = null;

  function crc32Table() {
    if (CRC_TABLE) return CRC_TABLE;
    CRC_TABLE = new Uint32Array(256);
    for (var n = 0; n < 256; n += 1) {
      var c = n;
      for (var k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
    return CRC_TABLE;
  }

  function crc32Update(crc, bytes) {
    var table = crc32Table();
    var c = (crc ^ 0xFFFFFFFF) >>> 0;
    for (var i = 0; i < bytes.length; i += 1) c = table[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* =====================================================================
   * 6. 界面文本状态（存 key，语言切换时重新渲染）
   * ===================================================================== */

  function renderStatus() {
    els.status.textContent = t(ui.statusKey);
    els.status.className = 'status' + (ui.statusErr ? ' err' : '');
  }

  function setStatus(key, error) {
    ui.statusKey = key;
    ui.statusErr = !!error;
    renderStatus();
  }

  function renderBanner() {
    if (!ui.bannerKey) return;
    els.banner.textContent = t(ui.bannerKey);
    els.banner.className = 'banner' + (ui.bannerErr ? ' err' : '');
  }

  function banner(key, error) {
    ui.bannerKey = key;
    ui.bannerErr = !!error;
    els.banner.hidden = false;
    renderBanner();
  }

  function hideBanner() {
    ui.bannerKey = '';
    els.banner.hidden = true;
  }

  function renderGuestState() {
    els.guestTitle.textContent = t(ui.guestTitleKey);
    els.guestText.textContent = t(ui.guestTextKey);
  }

  function setGuestState(titleKey, textKey) {
    ui.guestTitleKey = titleKey;
    ui.guestTextKey = textKey;
    renderGuestState();
  }

  function fatal(key) {
    banner(key, true);
    els.pair.hidden = true;
    els.transfer.hidden = true;
  }

  function fail(key) {
    banner(key, true);
    setStatus('status.failed', true);
  }

  /* =====================================================================
   * 7. 连接建立（发起方 / 加入方）
   * ===================================================================== */

  async function initHost() {
    clearGuestTimer();
    stopScanner();
    teardownPeer();
    setRole('host');
    setStatus('status.hostGenerating');
    els.inviteLink.value = '';
    els.answerCode.value = '';

    var peer = null;
    try {
      peer = new RTCPeerConnection({ iceServers: [] });
      pc = peer;
      peer.onconnectionstatechange = onPeerState;
      dc = peer.createDataChannel('file', { ordered: true });
      setupChannel();

      await peer.setLocalDescription(await peer.createOffer());
      if (pc !== peer) return;
      await waitIce(peer, 4000);
      if (pc !== peer) return;
      var code = await pack(peer.localDescription.sdp);
      if (pc !== peer) return;

      var link = base + '#o=' + code;
      els.inviteLink.value = link;
      try {
        drawQr(els.qrCanvas, link);
      } catch (error) {
        // 二维码装不下时链接仍然有效，降级为手动配对提示，不要让整个配对失败
        els.qrNote.textContent = t('qr.tooLong');
      }
      setStatus('status.hostWaiting');
    } catch (error) {
      if (pc !== peer) return;
      fail('err.generate');
    }
  }

  async function join(code) {
    if (joining) return;
    joining = true;
    teardownPeer();
    setRole('guest');
    setGuestState('guest.generatingTitle', 'guest.generatingText');
    setStatus('status.guestParsing');
    try {
      await createGuest(code);
    } catch (error) {
      if (!error || error.name !== 'StalePeer') fail(errorKey(error, 'err.join'));
    } finally {
      joining = false;
    }
  }

  async function switchToGuest(code) {
    if (joining || connected) return;
    joining = true;
    stopScanner();
    teardownPeer();
    setRole('guest');
    setGuestState('status.switching', 'banner.switched');
    setStatus('status.switching');
    banner('banner.switched', false);
    try {
      await createGuest(code);
    } catch (error) {
      if (!error || error.name !== 'StalePeer') fail(errorKey(error, 'err.switchGuest'));
    } finally {
      joining = false;
    }
  }

  function stalePeer() {
    var error = new Error('peer replaced');
    error.name = 'StalePeer';
    return error;
  }

  async function createGuest(code) {
    var sdp = await unpack(code);
    if (pc) teardownPeer();  // unpack 期间可能被重新初始化（极端情况）

    var peer = new RTCPeerConnection({ iceServers: [] });
    pc = peer;
    peer.onconnectionstatechange = onPeerState;
    peer.ondatachannel = function (event) {
      if (pc === peer && event.channel && !dc) {
        dc = event.channel;
        setupChannel();
      }
    };

    await peer.setRemoteDescription({ type: 'offer', sdp: sdp });
    if (pc !== peer) throw stalePeer();
    await peer.setLocalDescription(await peer.createAnswer());
    if (pc !== peer) throw stalePeer();
    await waitIce(peer, 4000);
    if (pc !== peer) throw stalePeer();
    var answer = await pack(peer.localDescription.sdp);
    if (pc !== peer) throw stalePeer();

    els.answerCode.value = answer;
    try {
      drawQr(els.qrCanvas, base + '#a=' + answer);
    } catch (error) {
      els.qrNote.textContent = t('qr.tooLong');
    }
    setGuestState('guest.readyTitle', 'guest.readyText');
    setStatus('status.guestWaiting');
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

  function teardownPeer() {
    connected = false;
    clearGuestTimer();
    clearLostTimer();
    if (active) active.cancelled = true;
    if (incoming) failIncoming('err.incomplete', null);
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try { dc.close(); } catch (e) { /* ignore */ }
      dc = null;
    }
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.ondatachannel = null;
      try { pc.close(); } catch (e) { /* ignore */ }
      pc = null;
    }
    if (waiter) {
      var w = waiter;
      waiter = null;
      try { w.reject(namedError('err.incomplete')); } catch (e) { /* ignore */ }
    }
    active = null;
  }

  function armGuestTimer() {
    clearGuestTimer();
    guestTimer = setTimeout(function () {
      guestTimer = 0;
      if (role !== 'guest' || connected) return;
      banner('banner.timeout', false);
      openManual();
    }, 15000);
  }

  function clearGuestTimer() {
    if (guestTimer) {
      clearTimeout(guestTimer);
      guestTimer = 0;
    }
  }

  function clearLostTimer() {
    if (lostTimer) {
      clearTimeout(lostTimer);
      lostTimer = 0;
    }
  }

  /* =====================================================================
   * 8. 数据通道生命周期 / 断线恢复
   * ===================================================================== */

  function setupChannel() {
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = LOW;
    dc.onopen = onChannelOpen;
    dc.onmessage = onMessage;
    dc.onclose = function () {
      if (connected) lost('lost.disconnected');
    };
    dc.onerror = function () { /* onclose will follow */ };
  }

  // 幂等：首次连上、断线后恢复、ICE 重启后都走这里
  function onChannelOpen() {
    if (connected) return;
    connected = true;
    clearLostTimer();
    clearGuestTimer();
    stopScanner();
    hideBanner();
    els.pair.hidden = true;
    closeManual();
    els.manualBtn.hidden = true;
    els.bottomActions.classList.add('single');
    els.transfer.hidden = false;
    els.pickBtn.disabled = false;
    updateRecvDirUi();
    if (role === 'guest' && location.hash) history.replaceState(null, '', base);
    pump();
  }

  function onPeerState() {
    if (!pc) return;
    var state = pc.connectionState;
    if (state === 'connected') {
      clearLostTimer();
      if (!connected && dc && dc.readyState === 'open') onChannelOpen();
    } else if (state === 'failed') {
      lost('lost.p2p');
    } else if (state === 'disconnected' && connected && !lostTimer) {
      lostTimer = setTimeout(function () {
        lostTimer = 0;
        if (pc && pc.connectionState === 'disconnected') lost('lost.disconnected');
      }, STALL_GRACE);
    }
  }

  function lost(key) {
    connected = false;
    clearGuestTimer();
    clearLostTimer();
    stopScanner();
    els.pickBtn.disabled = true;
    if (incoming) failIncoming('err.incomplete', null);
    if (waiter) rejectWaiter(namedError(key));
    banner(key, true);
  }

  /* =====================================================================
   * 9. 控制消息
   * ===================================================================== */

  async function onMessage(event) {
    var data = event.data;
    if (typeof data === 'string') {
      var msg;
      try { msg = JSON.parse(data); } catch (e) { return; }
      onControl(msg);
      return;
    }
    if (data instanceof ArrayBuffer) { onChunk(data); return; }
    if (ArrayBuffer.isView(data)) {
      onChunk(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
      return;
    }
    if (typeof Blob !== 'undefined' && data instanceof Blob) {
      onChunk(await data.arrayBuffer());
    }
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
      var key = peerErrorKey(msg.message);
      if (active && active.id === id) active.error = msg.message;
      if (waiter && waiter.id === id) rejectWaiter(namedError(key));
      if (incoming && incoming.id === id) failIncoming(key, null);
    } else if (msg.t === 'busy') {
      if (active && active.id === id) active.error = 'busy';
      if (waiter && waiter.id === id) rejectWaiter(namedError('err.busy'));
    }
  }

  function sendCtrl(obj) {
    if (!dc || dc.readyState !== 'open') return false;
    try {
      dc.send(JSON.stringify(obj));
      return true;
    } catch (e) {
      return false;
    }
  }

  function waitFor(type, id, timeout) {
    if (waiter) return Promise.reject(namedError('err.previous'));
    return new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        if (!waiter) return;
        waiter.reject(namedError('err.timeout'));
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

  function rejectWaiter(error) {
    if (waiter) waiter.reject(error);
  }

  /* =====================================================================
   * 10. 接收
   * ===================================================================== */

  async function onMeta(msg) {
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
    var item = createItem(name, size, 'in');
    var inc = {
      id: String(msg.id),
      name: name,
      size: size,
      mime: typeof msg.mime === 'string' && msg.mime ? msg.mime : 'application/octet-stream',
      chunks: [],
      parts: [],
      received: 0,
      crc: 0,
      item: item,
      streaming: false,
      writer: null,
      created: false,
      chain: Promise.resolve(),
      chainError: null,
      saveName: name
    };
    incoming = inc;
    if (recvDir) {
      streamToDir(inc);
      // 等目标文件真的打开了再回 ready，避免收完整个文件才在写盘阶段失败
      await inc.chain;
      if (incoming !== inc) return;
      if (inc.chainError || !inc.writer) {
        failIncoming('err.storage', 'storage');
        return;
      }
    }
    setItemStatus(item, inc.streaming ? 'status.streaming' : 'status.receiving');
    renderItemActions(item);
    sendCtrl({ t: 'ready', id: inc.id });
    paint(item, true);
  }

  function streamToDir(inc) {
    inc.streaming = true;
    inc.chain = openTargetFile(recvDir, inc.name).then(function (res) {
      inc.writer = res.writer;
      inc.saveName = res.name;
      inc.created = true;
    }).catch(function (error) {
      inc.chainError = error;
    });
  }

  async function openTargetFile(dir, name) {
    // 探测到空位后立刻创建，避免"探测 100 个、写到第 101 个已存在文件"导致覆盖
    for (var n = 0; n <= 100; n += 1) {
      var finalName = n === 0 ? name : uniqueName(name, n);
      try {
        await dir.getFileHandle(finalName, { create: false });
      } catch (error) {
        if (!error || error.name !== 'NotFoundError') throw error;
        var handle = await dir.getFileHandle(finalName, { create: true });
        var writer = await handle.createWritable();
        return { name: finalName, writer: writer };
      }
    }
    throw namedError('err.storage');
  }

  function uniqueName(name, n) {
    var dot = name.lastIndexOf('.');
    var ext = dot > 0 ? name.slice(dot) : '';
    if (ext.length > 16) ext = '';
    var stem = ext ? name.slice(0, dot) : name;
    var suffix = ' (' + n + ')';
    // 先给后缀 + 扩展名留出预算，再截断主名，避免后缀被截掉导致又和原名同名
    var budget = MAX_NAME_BYTES - new TextEncoder().encode(suffix + ext).length;
    return truncateUtf8(stem, budget) + suffix + ext;
  }

  function queueWrite(inc, buffer) {
    inc.chain = inc.chain.then(function () {
      if (inc.chainError || !inc.writer) return null;
      return inc.writer.write(buffer);
    }).catch(function (error) {
      inc.chainError = error;
    });
  }

  function onChunk(buffer) {
    var inc = incoming;
    if (!inc) return;
    var size = buffer.byteLength;
    if (inc.received + size > inc.size) {
      failIncoming('err.incomplete', 'incomplete');
      return;
    }
    inc.received += size;
    inc.crc = crc32Update(inc.crc, new Uint8Array(buffer));
    if (inc.streaming) {
      queueWrite(inc, buffer);
    } else {
      inc.chunks.push(buffer);
      // 每约 64 MB 合并成一个 Blob 片段：大 Blob 由浏览器落盘，内存峰值减半
      if (inc.chunks.length >= 1024) {
        inc.parts.push(new Blob(inc.chunks));
        inc.chunks = [];
      }
    }
    inc.item.bytes = inc.received;
    paint(inc.item);
  }

  async function onEnd(msg) {
    var inc = incoming;
    if (!inc || inc.id !== String(msg.id)) return;
    if (inc.received !== inc.size) {
      failIncoming('err.incomplete', 'incomplete');
      return;
    }
    if (typeof msg.crc === 'number' && (msg.crc >>> 0) !== (inc.crc >>> 0)) {
      failIncoming('err.corrupt', 'corrupt');
      return;
    }

    if (inc.streaming) {
      await inc.chain;
      if (inc.chainError || !inc.writer) {
        failIncoming('err.storage', 'storage');
        return;
      }
      try {
        await inc.writer.close();
      } catch (error) {
        failIncoming('err.storage', 'storage');
        return;
      }
      inc.writer = null;
      incoming = null;
      finishItem(inc.item, 'status.savedToDir');
      sendCtrl({ t: 'done', id: inc.id });
      return;
    }

    try {
      var blob = new Blob(inc.parts.concat(inc.chunks), { type: inc.mime });
      inc.chunks = null;
      inc.parts = null;
      incoming = null;
      sendCtrl({ t: 'done', id: inc.id });
      finishItem(inc.item, 'status.received');
      try { deliverBlob(inc.item, blob, inc.name); } catch (error) { /* 已收完，忽略展示层异常 */ }
    } catch (error) {
      failIncoming('err.save', 'error');
    }
  }

  function abortWriter(inc) {
    if (!inc || !inc.streaming) return;
    inc.chain = inc.chain.then(function () {
      if (!inc.writer) return null;
      var writer = inc.writer;
      inc.writer = null;
      try { return writer.abort(); } catch (e) { return null; }
    }).then(function () {
      // 只删除本次新建、且写入失败的文件，避免接收目录里留下半截文件
      if (!inc.created || !inc.saveName || !recvDir) return null;
      return recvDir.removeEntry(inc.saveName).catch(function () { /* ignore */ });
    }).catch(function () { /* ignore */ });
  }

  function failIncoming(key, notifyToken) {
    var inc = incoming;
    if (!inc) return;
    incoming = null;
    abortWriter(inc);
    if (notifyToken) sendCtrl({ t: 'error', id: inc.id, message: notifyToken });
    failItem(inc.item, key);
  }

  function cancelIncoming() {
    if (!incoming) return;
    failIncoming('status.cancelled', 'cancelled');
  }

  /* =====================================================================
   * 11. 发送
   * ===================================================================== */

  function enqueue(files) {
    if (!connected) {
      banner('err.noConnection', true);
      return;
    }
    var added = 0;
    for (var i = 0; i < files.length; i += 1) {
      var file = files[i];
      var item = createItem(safeName(file.name), file.size, 'out');
      item.file = file;
      if (file.size > MAX_FILE) {
        failItem(item, 'err.tooLarge', { size: fmt(MAX_FILE) });
        continue;
      }
      setItemStatus(item, 'status.queued');
      queue.push({ file: file, item: item });
      renderItemActions(item);
      added += 1;
    }
    if (added) pump();
  }

  async function pump() {
    if (outgoingBusy) return;
    outgoingBusy = true;
    try {
      while (queue.length) {
        if (!connected) break;
        var job = queue.shift();
        try {
          await sendFile(job.file, job.item);
        } catch (error) {
          failItem(job.item, errorKey(error, 'status.sendFailed'));
        }
      }
    } finally {
      outgoingBusy = false;
    }
    updateListTools();
  }

  async function sendFile(file, item) {
    resetItem(item);
    var id = randomId();
    var ctx = { id: id, item: item, file: file, cancelled: false, error: null };
    active = ctx;
    try {
      if (!connected) throw namedError('err.noConnection');
      if (!sendCtrl({ t: 'meta', id: id, name: file.name, size: file.size, mime: file.type || 'application/octet-stream' })) {
        throw namedError('err.noConnection');
      }
      setItemStatus(item, 'status.waitPeer');
      renderItemActions(item);

      await waitFor('ready', id, 20000);
      if (ctx.cancelled) throw namedError('status.cancelled');
      if (ctx.error) throw namedError(peerErrorKey(ctx.error));
      setItemStatus(item, 'status.sending');

      var offset = 0;
      var crc = 0;
      while (offset < file.size) {
        if (!connected) throw namedError('lost.disconnected');
        if (ctx.cancelled) throw namedError('status.cancelled');
        if (ctx.error) throw namedError(peerErrorKey(ctx.error));
        var end = Math.min(file.size, offset + READ);
        var buffer = await file.slice(offset, end).arrayBuffer();
        crc = crc32Update(crc, new Uint8Array(buffer));
        for (var i = 0; i < buffer.byteLength; i += CHUNK) {
          if (!connected) throw namedError('lost.disconnected');
          if (ctx.cancelled) throw namedError('status.cancelled');
          if (ctx.error) throw namedError(peerErrorKey(ctx.error));
          await drain();
          var length = Math.min(CHUNK, buffer.byteLength - i);
          dc.send(new Uint8Array(buffer, i, length));
          item.bytes += length;
          paint(item);
        }
        offset = end;
      }

      if (!sendCtrl({ t: 'end', id: id, crc: crc >>> 0 })) throw namedError('lost.disconnected');
      setItemStatus(item, 'status.waitConfirm');
      await waitFor('done', id, 120000);
      finishItem(item, 'status.sent');
    } catch (error) {
      var key = errorKey(error, connected ? 'status.sendFailed' : 'lost.disconnected');
      var vars = key === 'err.tooLarge' ? { size: fmt(MAX_FILE) } : null;
      if (ctx.cancelled) {
        failItem(item, 'status.cancelled');
        if (connected) sendCtrl({ t: 'error', id: id, message: 'cancelled' });
      } else {
        failItem(item, key, vars);
        if (connected) sendCtrl({ t: 'error', id: id, message: 'error' });
      }
    } finally {
      if (active === ctx) active = null;
    }
  }

  async function drain() {
    while (dc && dc.bufferedAmount > HIGH) {
      if (!connected) throw namedError('lost.disconnected');
      await waitBufferedLow();
    }
  }

  // 等待发送缓冲回落到阈值以下；30ms 轮询兜底，避免个别浏览器不派发事件
  function waitBufferedLow() {
    return new Promise(function (resolve) {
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

  function isPendingOut(item) {
    if (active && active.item === item) return true;
    for (var i = 0; i < queue.length; i += 1) {
      if (queue[i].item === item) return true;
    }
    return false;
  }

  function cancelOutgoing(item) {
    if (active && active.item === item) {
      active.cancelled = true;
      if (waiter && waiter.id === active.id) rejectWaiter(namedError('status.cancelled'));
      return;
    }
    for (var i = 0; i < queue.length; i += 1) {
      if (queue[i].item === item) {
        queue.splice(i, 1);
        failItem(item, 'status.cancelled');
        return;
      }
    }
  }

  function retryOutgoing(item) {
    if (!item.file || item.size > MAX_FILE) return;
    if (!connected) {
      banner('err.noConnection', true);
      return;
    }
    resetItem(item);
    setItemStatus(item, 'status.queued');
    queue.unshift({ file: item.file, item: item });
    renderItemActions(item);
    pump();
  }

  /* =====================================================================
   * 12. 文件列表 UI
   * ===================================================================== */

  function createItem(name, size, direction) {
    seq += 1;
    var li = document.createElement('li');
    li.className = 'item';

    var top = document.createElement('div');
    top.className = 'item-top';
    var nameEl = document.createElement('span');
    nameEl.className = 'item-name';
    nameEl.textContent = name;
    var sizeEl = document.createElement('span');
    sizeEl.className = 'item-size';
    sizeEl.textContent = fmt(size);
    top.appendChild(nameEl);
    top.appendChild(sizeEl);

    var bar = document.createElement('progress');
    bar.max = 100;
    bar.value = 0;
    bar.setAttribute('data-i18n-aria-label', 'item.progress');
    bar.setAttribute('aria-label', t('item.progress'));

    var bottom = document.createElement('div');
    bottom.className = 'item-bottom';
    var statusEl = document.createElement('span');
    statusEl.className = 'item-status';
    var statEl = document.createElement('span');
    statEl.className = 'item-stat';
    var actionsEl = document.createElement('span');
    actionsEl.className = 'item-actions';
    bottom.appendChild(statusEl);
    bottom.appendChild(statEl);
    bottom.appendChild(actionsEl);

    li.appendChild(top);
    li.appendChild(bar);
    li.appendChild(bottom);
    els.list.appendChild(li);

    var item = {
      id: seq,
      name: name,
      size: size,
      bytes: 0,
      direction: direction,
      statusKey: '',
      statusVars: null,
      lastPaint: 0,
      lastT: 0,
      lastB: 0,
      speed: 0,
      done: false,
      failed: false,
      el: li,
      bar: bar,
      statusEl: statusEl,
      statEl: statEl,
      actionsEl: actionsEl,
      file: null,
      blob: null,
      url: null,
      saveLink: null
    };
    items.push(item);
    applyI18n(li);
    return item;
  }

  function paint(item, force) {
    var now = performance.now();
    if (!force && now - item.lastPaint < 80 && item.bytes < item.size) return;

    if (item.lastT) {
      var dt = now - item.lastT;
      if (dt > 0 && item.bytes >= item.lastB) {
        var inst = (item.bytes - item.lastB) / dt * 1000;
        item.speed = item.speed * 0.6 + inst * 0.4;
      }
    }
    item.lastT = now;
    item.lastB = item.bytes;
    item.lastPaint = now;

    var pct = item.size > 0 ? Math.min(100, item.bytes / item.size * 100) : 100;
    item.bar.value = pct;
    if (item.bar.setAttribute) item.bar.setAttribute('aria-valuetext', pct.toFixed(0) + '% · ' + fmt(item.bytes) + ' / ' + fmt(item.size));
    item.statusEl.textContent = item.statusKey ? t(item.statusKey, item.statusVars) : '';

    var stat = pct.toFixed(0) + '% · ' + fmt(item.bytes) + ' / ' + fmt(item.size);
    if (item.bytes > 0 && item.bytes < item.size && item.speed > 16) {
      stat += ' · ' + fmt(item.speed) + '/s';
      var remain = (item.size - item.bytes) / item.speed;
      if (remain > 0 && isFinite(remain)) stat += ' · ' + t('item.eta', { time: formatTime(remain) });
    }
    item.statEl.textContent = stat;
  }

  function setItemStatus(item, key, vars) {
    item.statusKey = key;
    item.statusVars = vars || null;
    paint(item, true);
  }

  function finishItem(item, key) {
    item.statusKey = key;
    item.statusVars = null;
    item.done = true;
    item.failed = false;
    item.bytes = item.size;
    item.el.classList.remove('fail');
    item.el.classList.add('done');
    if (item.direction === 'out') item.file = null;
    paint(item, true);
    renderItemActions(item);
    updateListTools();
  }

  function failItem(item, key, vars) {
    item.statusKey = key;
    item.statusVars = vars || null;
    item.failed = true;
    item.done = false;
    item.el.classList.remove('done');
    item.el.classList.add('fail');
    paint(item, true);
    renderItemActions(item);
    updateListTools();
  }

  function resetItem(item) {
    item.bytes = 0;
    item.speed = 0;
    item.lastT = 0;
    item.lastB = 0;
    item.lastPaint = 0;
    item.done = false;
    item.failed = false;
    item.el.classList.remove('done', 'fail');
    paint(item, true);
  }

  function makeButton(key, handler) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'mini';
    button.setAttribute('data-i18n', key);
    button.textContent = t(key);
    button.addEventListener('click', handler);
    return button;
  }

  // 保留持久动作（保存链接、分享），只重建 取消/重试
  function renderItemActions(item) {
    var box = item.actionsEl;
    Array.prototype.slice.call(box.children).forEach(function (el) {
      if (!el.classList.contains('persist')) el.remove();
    });

    var ctrl = null;
    if (item.direction === 'out') {
      if (item.failed && item.file && item.size <= MAX_FILE) {
        ctrl = makeButton('item.retry', function () { retryOutgoing(item); });
      } else if (!item.done && !item.failed && isPendingOut(item)) {
        ctrl = makeButton('item.cancel', function () { cancelOutgoing(item); });
      }
    } else if (incoming && incoming.item === item) {
      ctrl = makeButton('item.cancel', function () { cancelIncoming(); });
    }
    if (ctrl) box.insertBefore(ctrl, box.firstChild);
  }

  function addPersistLink(item, name) {
    var link = document.createElement('a');
    link.className = 'mini persist';
    link.href = item.url;
    link.download = name;
    link.setAttribute('data-i18n', 'item.save');
    link.textContent = t('item.save');
    item.actionsEl.appendChild(link);
    item.saveLink = link;
  }

  function addShareButton(item, blob, name) {
    try {
      var file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
      if (!navigator.canShare || !navigator.canShare({ files: [file] })) return;
      var button = makeButton('item.share', function () {
        try {
          navigator.share({ files: [file], title: name }).catch(function () { /* user aborted */ });
        } catch (e) { /* ignore */ }
      });
      button.classList.add('persist');
      button.setAttribute('data-i18n', 'item.share');
      button.textContent = t('item.share');
      item.actionsEl.appendChild(button);
    } catch (error) { /* ignore */ }
  }

  // 内存路径：浏览器下载 + 保留 10 分钟的“保存”链接 + 移动端分享
  function deliverBlob(item, blob, name) {
    var url = URL.createObjectURL(blob);
    item.blob = blob;
    item.url = url;

    var trigger = document.createElement('a');
    trigger.href = url;
    trigger.download = name;
    trigger.style.display = 'none';
    document.body.appendChild(trigger);
    try { trigger.click(); } catch (error) { /* ignore */ }
    trigger.remove();

    addPersistLink(item, name);
    addShareButton(item, blob, name);

    setTimeout(function () {
      if (item.saveLink) {
        item.saveLink.remove();
        item.saveLink = null;
      }
      if (item.url === url) {
        URL.revokeObjectURL(url);
        item.url = null;
        item.blob = null;
      }
    }, SAVE_LINK_TTL);
  }

  function releaseItem(item) {
    if (item.saveLink) {
      item.saveLink.remove();
      item.saveLink = null;
    }
    if (item.url) {
      URL.revokeObjectURL(item.url);
      item.url = null;
    }
    item.blob = null;
    item.file = null;
  }

  function clearDone() {
    items = items.filter(function (item) {
      if (!item.done) return true;
      releaseItem(item);
      item.el.remove();
      return false;
    });
    updateListTools();
  }

  function updateListTools() {
    if (!els.clearDoneBtn) return;
    els.clearDoneBtn.hidden = !items.some(function (item) { return item.done; });
  }

  /* =====================================================================
   * 13. 接收文件夹（File System Access，流式落盘）
   * ===================================================================== */

  function updateRecvDirUi() {
    if (!els.transferTools) return;
    var supported = typeof window.showDirectoryPicker === 'function';
    els.transferTools.hidden = !supported;
    if (!supported) return;
    if (recvDir) {
      els.recvDirBtn.textContent = t('recvDir.active', { name: recvDir.name });
    } else {
      els.recvDirBtn.textContent = t('recvDir.choose');
    }
  }

  async function chooseRecvDir() {
    if (typeof window.showDirectoryPicker !== 'function') return;
    try {
      var dir = await window.showDirectoryPicker({ mode: 'readwrite' });
      recvDir = dir;
      updateRecvDirUi();
    } catch (error) {
      if (error && error.name === 'AbortError') return;
      banner('recvDir.denied', true);
    }
  }

  /* =====================================================================
   * 14. 二维码 / ICE
   * ===================================================================== */

  function drawQr(canvas, text) {
    if (typeof qrcode !== 'function') throw new Error('qr component missing');
    lastQr = { canvas: canvas, text: text };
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
    if (role !== 'host' || !pc || pc.remoteDescription || answering) return;
    answering = true;
    var peer = pc;
    setStatus('status.connecting');
    try {
      var sdp = await unpack(code);
      if (pc !== peer) return;
      await peer.setRemoteDescription({ type: 'answer', sdp: sdp });
    } catch (error) {
      if (pc !== peer) return;
      banner(errorKey(error, 'err.invalidAnswer'), true);
      setStatus('status.waitingAnswer', true);
    } finally {
      answering = false;
    }
  }

  /* =====================================================================
   * 15. 配对码编解码（压缩 + 精简 SDP + 解压上限）
   * ===================================================================== */

  function compactSdp(sdp) {
    return sdp.split(/\r?\n/).filter(function (line) {
      if (!line) return false;
      for (var i = 0; i < SDP_STRIP.length; i += 1) {
        if (line.indexOf(SDP_STRIP[i]) === 0) return false;
      }
      return true;
    }).join('\r\n') + '\r\n';
  }

  async function pack(sdp) {
    var raw = new TextEncoder().encode(compactSdp(sdp));
    if (typeof CompressionStream === 'function') {
      try {
        var stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        var compressed = new Uint8Array(await new Response(stream).arrayBuffer());
        if (compressed.byteLength + 1 < raw.byteLength) {
          return 'z' + b64url(compressed);
        }
      } catch (error) { /* fall through to raw */ }
    }
    return 'r' + b64url(raw);
  }

  function invalidCode() {
    return namedError('err.invalidCode');
  }

  async function readLimited(stream, limit) {
    var reader = stream.getReader();
    var chunks = [];
    var total = 0;
    for (;;) {
      var step = await reader.read();
      if (step.done) break;
      total += step.value.byteLength;
      if (total > limit) {
        try { await reader.cancel(); } catch (e) { /* ignore */ }
        throw invalidCode();
      }
      chunks.push(step.value);
    }
    var out = new Uint8Array(total);
    var off = 0;
    chunks.forEach(function (chunk) { out.set(chunk, off); off += chunk.byteLength; });
    return out;
  }

  async function unpack(code) {
    code = String(code || '').replace(/\s+/g, '');
    if (code.length < 2 || code.length > CODE_MAX_CHARS) throw invalidCode();
    var prefix = code.charAt(0);
    var bytes = unb64(code.slice(1));
    var raw = bytes;
    if (prefix === 'z') {
      if (typeof DecompressionStream !== 'function') throw invalidCode();
      try {
        var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        raw = await readLimited(stream, SDP_MAX_BYTES);
      } catch (error) {
        throw invalidCode();
      }
    } else if (prefix !== 'r') {
      throw invalidCode();
    }
    if (raw.byteLength > SDP_MAX_BYTES) throw invalidCode();
    var sdp = new TextDecoder().decode(raw);
    if (sdp.indexOf('v=0') !== 0 || sdp.indexOf('m=application') < 0) throw invalidCode();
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
    if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw invalidCode();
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

  /* =====================================================================
   * 16. 摄像头扫码：BarcodeDetector 优先，jsQR 懒加载 + 取景框裁剪
   * ===================================================================== */

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = function () { script.remove(); resolve(); };
      script.onerror = function () { script.remove(); reject(new Error('script load failed')); };
      document.head.appendChild(script);
    });
  }

  // jsQR 只在需要扫码时按需加载
  function ensureJsQR() {
    if (typeof jsQR === 'function') return Promise.resolve();
    if (scan.libPromise) return scan.libPromise;
    scan.libPromise = loadScript('./lib/jsQR.js').catch(function (error) {
      scan.libPromise = null;
      throw error;
    });
    return scan.libPromise;
  }

  async function openScanner() {
    if (!window.isSecureContext) {
      banner('err.cameraSecure', true);
      openManual();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      banner('err.cameraUnsupported', true);
      openManual();
      return;
    }

    stopScanner();
    scan.active = true;
    scan.detector = null;
    scan.misses = 0;
    scan.focused = document.activeElement;
    els.scanOverlay.hidden = false;
    els.scanTip.textContent = t('scan.opening');
    // 浮层一出现就把焦点移进来，不等权限框/扫码库加载
    try { els.closeScan.focus(); } catch (e) { /* ignore */ }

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
      if (!scan.active) return;

      try {
        if ('BarcodeDetector' in window) {
          var formats = typeof BarcodeDetector.getSupportedFormats === 'function'
            ? await BarcodeDetector.getSupportedFormats()
            : null;
          if (!formats || formats.indexOf('qr_code') >= 0) {
            scan.detector = new BarcodeDetector({ formats: ['qr_code'] });
          }
        }
      } catch (error) {
        scan.detector = null;
      }

      if (!scan.detector) {
        try { await ensureJsQR(); } catch (error) { /* handled below */ }
      }
      if (!scan.active) return;
      if (!scan.detector && typeof jsQR !== 'function') {
        stopScanner();
        banner('err.cameraOpen', true);
        openManual();
        return;
      }

      els.scanTip.textContent = t('scan.tip');
      try { els.closeScan.focus(); } catch (e) { /* ignore */ }
      scan.last = 0;
      scanLoop();
    } catch (error) {
      stopScanner();
      var name = error && error.name;
      var key = 'err.cameraOpen';
      if (name === 'NotAllowedError') key = 'err.cameraPermission';
      else if (name === 'NotFoundError') key = 'err.cameraNotFound';
      else if (name === 'NotReadableError') key = 'err.cameraBusy';
      banner(key, true);
      openManual();
    }
  }

  async function scanLoop() {
    if (!scan.active) return;
    var now = performance.now();
    if (els.scanVideo.readyState >= 2 && now - scan.last >= 150) {
      scan.last = now;
      var text = null;
      try {
        if (scan.detector && scan.misses < 20) {
          var codes = await scan.detector.detect(els.scanVideo);
          if (codes && codes.length) text = codes[0].rawValue;
          else scan.misses += 1;
        } else {
          if (typeof jsQR !== 'function') {
            if (!scan.loading) {
              scan.loading = true;
              ensureJsQR().catch(function () {}).then(function () { scan.loading = false; });
            }
          } else if (els.scanVideo.videoWidth) {
            text = decodeWithJsQR();
          }
        }
      } catch (error) {
        scan.detector = null;
      }

      if (!scan.active) return;
      if (text) handleScanText(text);
    }
    if (scan.active) scan.raf = requestAnimationFrame(scanLoop);
  }

  // 取景框是正方形：只解码画面中心的正方形区域，并缩到 ≤640px
  function decodeWithJsQR() {
    var video = els.scanVideo;
    var vw = video.videoWidth;
    var vh = video.videoHeight;
    var side = Math.min(vw, vh);
    if (!side) return null;
    var sx = (vw - side) / 2;
    var sy = (vh - side) / 2;
    var size = Math.max(1, Math.min(640, Math.round(side)));

    var canvas = scan.canvas || document.createElement('canvas');
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
      scan.canvas = canvas;
      scan.ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    scan.ctx.drawImage(video, sx, sy, side, side, 0, 0, size, size);
    var image = scan.ctx.getImageData(0, 0, size, size);
    var result = jsQR(image.data, size, size, { inversionAttempts: 'dontInvert' });
    return result && result.data ? result.data : null;
  }

  function handleScanText(text) {
    var found = parseScan(text);
    if (!found) {
      els.scanTip.textContent = t('scan.notRecognized');
      return;
    }
    if (found.type === 'offer') {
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

  function stopScanner() {
    scan.active = false;
    if (scan.raf) {
      cancelAnimationFrame(scan.raf);
      scan.raf = 0;
    }
    if (scan.stream) {
      scan.stream.getTracks().forEach(function (track) {
        try { track.stop(); } catch (e) { /* ignore */ }
      });
      scan.stream = null;
    }
    if (els.scanVideo) els.scanVideo.srcObject = null;
    if (els.scanOverlay) els.scanOverlay.hidden = true;
    if (scan.focused && typeof scan.focused.focus === 'function' && scan.focused.isConnected) {
      try { scan.focused.focus(); } catch (e) { /* ignore */ }
    }
    scan.focused = null;
  }

  function syncManualLabel() {
    var open = !els.manualPanel.hidden;
    els.manualBtn.textContent = t(open ? 'manual.collapse' : 'manual.expand');
    els.manualBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function openManual() {
    els.manualPanel.hidden = false;
    syncManualLabel();
    els.manualPanel.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  }

  function closeManual() {
    els.manualPanel.hidden = true;
    syncManualLabel();
  }

  function toggleManual() {
    if (els.manualPanel.hidden) openManual();
    else closeManual();
  }

  /* =====================================================================
   * 17. 事件绑定
   * ===================================================================== */

  function bind() {
    els.resetBtn.addEventListener('click', function () { location.href = base; });

    els.langSelect.addEventListener('change', function () {
      applyLanguage(this.value);
      refreshUiText();
    });

    els.scanBtn.addEventListener('click', openScanner);
    els.noCameraBtn.addEventListener('click', openManual);
    els.manualBtn.addEventListener('click', toggleManual);
    els.closeScan.addEventListener('click', stopScanner);
    els.scanOverlay.addEventListener('click', function (event) {
      if (event.target === els.scanOverlay) stopScanner();
    });
    els.scanOverlay.addEventListener('keydown', function (event) {
      if (event.key === 'Tab') {
        event.preventDefault();
        els.closeScan.focus();
      }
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
        banner('err.pasteInvite', true);
        return;
      }
      els.joinOffer.value = '';
      switchToGuest(found.code);
    });

    els.connectBtn.addEventListener('click', function () {
      var found = parseScan(els.pasteAnswer.value);
      if (!found || found.type === 'offer') {
        banner('err.pasteAnswer', true);
        return;
      }
      applyAnswer(found.code);
    });

    els.pickBtn.addEventListener('click', function (event) {
      event.stopPropagation();   // 避免再冒泡到 els.drop 触发第二次
      els.fileInput.click();
    });
    els.fileInput.addEventListener('change', function () {
      enqueue(els.fileInput.files);
      els.fileInput.value = '';
    });
    els.drop.addEventListener('click', function () { els.fileInput.click(); });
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

    if (els.recvDirBtn) els.recvDirBtn.addEventListener('click', chooseRecvDir);
    if (els.clearDoneBtn) els.clearDoneBtn.addEventListener('click', clearDone);

    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (!lastQr.text) return;
        try { drawQr(lastQr.canvas, lastQr.text); } catch (error) { /* ignore */ }
      }, QR_REDRAW_DELAY);
    });

    window.addEventListener('beforeunload', function (event) {
      if (!hasActiveWork()) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }

  function hasActiveWork() {
    if (active) return true;
    if (queue.length) return true;
    if (incoming && incoming.received < incoming.size) return true;
    return false;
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
    } catch (error) {
      banner('err.copy', true);
    }
  }
})();
