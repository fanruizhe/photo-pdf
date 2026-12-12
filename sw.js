/* 照片转 PDF · Service Worker（GitHub Pages 等静态托管用）
 *
 * 缓存策略（更新不钉死旧版）：
 * - 页面（导航 / index.html）：网络优先，拿到新版立刻用并更新缓存；断网才回退缓存。
 * - 扫描引擎 assets/opencv.js（约 10.4 MB）：缓存优先。首次扫描（或选图后预加载）
 *   下载成功后写入独立的引擎缓存，之后离线也能扫描；引擎缓存不随页面版本清理，
 *   避免每次更新页面都重下 10 MB。
 * - 其余同源静态文件（jspdf / jszip / 图标 / manifest）：先用缓存秒开，
 *   同时后台拉新版写入缓存，下次打开就是新版（stale-while-revalidate）。
 * - 跨源请求（如 CDN 备用引擎源）不拦截，交给浏览器。
 *
 * 发布新版时改一下 APP_VERSION，旧的应用缓存会在激活时自动清掉。
 */
'use strict';

var APP_VERSION = 'v3-20261212';
var APP_CACHE = 'photo-pdf-app-' + APP_VERSION;
var ENGINE_CACHE = 'photo-pdf-engine-v1';

/* 相对路径：部署在 GitHub Pages 子路径 /仓库名/ 下也能对上 */
var PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/jspdf.umd.min.js',
  './assets/jszip.min.js'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(APP_CACHE).then(function (cache) {
      /* 逐个缓存、单个失败不拖垮整体（某文件缺失时其余照样离线可用） */
      return Promise.all(PRECACHE.map(function (url) {
        return cache.add(url).catch(function () { /* 忽略单个失败 */ });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (names) {
      return Promise.all(names.map(function (name) {
        var isOldApp = name.indexOf('photo-pdf-app-') === 0 && name !== APP_CACHE;
        if (isOldApp) return caches.delete(name);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function isEngineRequest(url) {
  return /\/assets\/opencv\.js$/.test(url.pathname);
}

function isPageRequest(request, url) {
  return request.mode === 'navigate' ||
    url.pathname === '/' ||
    /\/index\.html$/.test(url.pathname) ||
    url.pathname.endsWith('/');
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }
  /* 跨源（CDN 备用源等）不拦截 */
  if (url.origin !== self.location.origin) return;
  /* 分段请求不缓存，避免存下不完整响应 */
  if (request.headers.has('range')) return;

  /* 扫描引擎：缓存优先，首次下载后落盘，之后离线可用 */
  if (isEngineRequest(url)) {
    event.respondWith(
      caches.open(ENGINE_CACHE).then(function (cache) {
        return cache.match(request).then(function (hit) {
          if (hit) return hit;
          return fetch(request).then(function (res) {
            if (res && res.ok && res.status === 200) {
              /* 存一份副本；配额不足等失败不影响本次使用 */
              cache.put(request, res.clone()).catch(function () {});
            }
            return res;
          });
        });
      })
    );
    return;
  }

  /* 页面：网络优先（更新立刻生效），断网回退缓存 */
  if (isPageRequest(request, url)) {
    event.respondWith(
      fetch(request).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(APP_CACHE).then(function (cache) {
            cache.put('./index.html', copy).catch(function () {});
          });
        }
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (hit) {
          return hit || caches.match('./');
        });
      })
    );
    return;
  }

  /* 其余同源静态文件：缓存秒开 + 后台更新 */
  event.respondWith(
    caches.open(APP_CACHE).then(function (cache) {
      return cache.match(request).then(function (hit) {
        var network = fetch(request).then(function (res) {
          if (res && res.ok && res.status === 200) {
            cache.put(request, res.clone()).catch(function () {});
          }
          return res;
        }).catch(function () {
          return hit;
        });
        return hit || network;
      });
    })
  );
});
