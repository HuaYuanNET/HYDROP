/* HYDROP Service Worker：静态资源离线缓存
 * - 页面导航：网络优先，失败回退缓存（保证能拿到更新）
 * - 其他同源静态资源：缓存优先 + 后台更新（stale-while-revalidate）
 * 升级缓存内容时修改 VERSION。 */
'use strict';

var VERSION = 'hydrop-v2';
// CacheStorage 按 origin 共享：只清理本应用的缓存，别删同域其它项目的
var PREFIX = 'hydrop-';
var PRECACHE = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './i18n.js',
  './lib/qrcode.js',
  './lib/jsQR.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(VERSION).then(function (cache) { return cache.addAll(PRECACHE); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        return key !== VERSION && key.indexOf(PREFIX) === 0 ? caches.delete(key) : null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // 页面导航：网络优先，离线回退缓存
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(VERSION).then(function (cache) { cache.put('./index.html', copy); });
        }
        return res;
      }).catch(function () {
        return caches.match(req).then(function (hit) {
          return hit || caches.match('./index.html');
        });
      })
    );
    return;
  }

  // 静态资源：缓存优先，同时后台刷新
  var network = fetch(req).then(function (res) {
    if (res && res.ok) {
      var copy = res.clone();
      caches.open(VERSION).then(function (cache) { cache.put(req, copy); });
    }
    return res;
  }).catch(function () { return null; });

  event.waitUntil(network);
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return network.then(function (res) {
        return res || new Response('', { status: 504, statusText: 'offline' });
      });
    })
  );
});
