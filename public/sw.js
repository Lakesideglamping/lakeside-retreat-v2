const CACHE_NAME = 'lakeside-retreat-v4';

// Only cache static assets - NOT HTML files
// HTML should always be fetched fresh to get latest CSP headers and content
const urlsToCache = [
    '/images/logormbg.png'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(urlsToCache))
            .catch((err) => {
                console.warn('Service worker cache failed:', err);
            })
    );
    // Skip waiting to activate immediately
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    // Clean up ALL old caches on activation
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.filter((name) => name !== CACHE_NAME)
                    .map((name) => caches.delete(name))
            );
        }).then(() => {
            // Take control of all clients immediately
            return self.clients.claim();
        })
    );
});

// The only requests this worker answers are for the files it caches. Compare
// by path, so a query string or the page's origin spelling cannot miss.
const CACHED_PATHS = new Set(urlsToCache);

self.addEventListener('fetch', (event) => {
    // Everything that is not one of the cached files goes straight to the
    // browser, untouched: page loads, Next's background (RSC) requests,
    // scripts, optimised images, admin and API calls.
    //
    // The worker used to sit in front of every same-origin request that was
    // not a page load, trying a cache that holds one logo and then the
    // network. It added nothing to those requests, and it changed how they
    // failed: whenever its own fetch(event.request) threw, the page got a
    // manufactured Response.error(), which Chromium logs as "The FetchEvent
    // for <url> resulted in a network error response" (seen on
    // /book?a=dome-rose, 14 Dec 2026).
    //
    // One way to make that fetch throw needs no network fault at all: with
    // DevTools open, Chromium re-requests the page with cache
    // 'only-if-cached' and mode 'no-cors', a combination fetch() refuses to
    // replay from a worker. So opening the console was enough to produce the
    // warning. Cancelled requests do not trigger it (tested). A worker that
    // cannot help a request should not be in its path.
    if (event.request.method !== 'GET') {
        return;
    }
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || !CACHED_PATHS.has(url.pathname)) {
        return;
    }

    // Cache-first for the cached files. If the cache misses and the network
    // fails too, the rejection reaches the browser as the ordinary failed
    // load it is.
    event.respondWith(
        caches.match(event.request).then((response) => response || fetch(event.request))
    );
});
