/**
 * public/sw.js must stay out of the way of every request it cannot help.
 *
 * It caches one logo. It once intercepted every same-origin request that was
 * not a page load, and turned any cancelled or dropped fetch into a
 * manufactured network error (Chromium: "The FetchEvent for <url> resulted in
 * a network error response"). These run the real file in a sandbox and pin
 * which requests it answers: the cached logo, and nothing else.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "https://lakesideretreat.co.nz";

type Listener = (event: FakeFetchEvent) => void;

interface FakeFetchEvent {
  request: { url: string; method: string; mode: string; destination: string; cache?: string };
  respondWith: ReturnType<typeof vi.fn>;
}

function loadWorker(cached: Response | undefined = undefined) {
  const listeners: Record<string, Listener> = {};
  const networkFetch = vi.fn(async () => new Response("from network"));
  const sandbox = {
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: Listener) => {
        listeners[type] = fn;
      },
      skipWaiting: vi.fn(),
      clients: { claim: vi.fn() },
    },
    caches: {
      match: vi.fn(async () => cached),
      open: vi.fn(),
      keys: vi.fn(async () => []),
      delete: vi.fn(),
    },
    fetch: networkFetch,
    URL,
    Set,
    Promise,
    Response,
    console,
  };
  vm.runInNewContext(readFileSync(join(process.cwd(), "public", "sw.js"), "utf8"), sandbox);
  return { onFetch: listeners.fetch, networkFetch };
}

function fetchEvent(
  url: string,
  init: Partial<FakeFetchEvent["request"]> = {}
): FakeFetchEvent {
  return {
    request: { url, method: "GET", mode: "cors", destination: "", ...init },
    respondWith: vi.fn(),
  };
}

describe("service worker fetch handler", () => {
  it.each([
    ["a Next background (RSC) request for a page", `${ORIGIN}/book?a=dome-rose&_rsc=abc12`],
    ["the same page URL fetched without navigating", `${ORIGIN}/book?a=dome-rose`],
    ["an optimised image", `${ORIGIN}/_next/image?url=%2Fimages%2Flogormbg.png&w=640&q=75`],
    ["a script chunk", `${ORIGIN}/_next/static/chunks/main.js`],
    ["another image in the same folder", `${ORIGIN}/images/logormbg-white.png`],
    ["an API call", `${ORIGIN}/api/pricing?a=dome-rose`],
    ["an admin page", `${ORIGIN}/admin/bookings`],
    ["a cross-origin request", "https://js.stripe.com/v3/"],
  ])("leaves %s to the browser", (_label, url) => {
    const { onFetch, networkFetch } = loadWorker();
    const event = fetchEvent(url);
    onFetch(event);
    expect(event.respondWith).not.toHaveBeenCalled();
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("leaves page loads to the browser", () => {
    const { onFetch } = loadWorker();
    const event = fetchEvent(`${ORIGIN}/book?a=dome-rose`, {
      mode: "navigate",
      destination: "document",
    });
    onFetch(event);
    expect(event.respondWith).not.toHaveBeenCalled();
  });

  it("leaves DevTools' only-if-cached re-request of the page alone", () => {
    // With DevTools open, Chromium re-requests the document with cache
    // 'only-if-cached' and mode 'no-cors'. fetch() in a worker throws on that
    // pair, which the old handler turned into Response.error() and a console
    // warning naming the page URL.
    const { onFetch, networkFetch } = loadWorker();
    const event = fetchEvent(`${ORIGIN}/book?a=dome-rose`, {
      mode: "no-cors",
      cache: "only-if-cached",
    });
    onFetch(event);
    expect(event.respondWith).not.toHaveBeenCalled();
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("leaves non-GET requests to the browser, even for the cached path", () => {
    const { onFetch } = loadWorker();
    const event = fetchEvent(`${ORIGIN}/images/logormbg.png`, { method: "HEAD" });
    onFetch(event);
    expect(event.respondWith).not.toHaveBeenCalled();
  });

  it("answers the cached logo from the cache", async () => {
    const cached = new Response("from cache");
    const { onFetch, networkFetch } = loadWorker(cached);
    const event = fetchEvent(`${ORIGIN}/images/logormbg.png`, { destination: "image" });
    onFetch(event);
    expect(event.respondWith).toHaveBeenCalledOnce();
    await expect(event.respondWith.mock.calls[0][0]).resolves.toBe(cached);
    expect(networkFetch).not.toHaveBeenCalled();
  });

  it("falls back to the network for the logo when the cache is empty", async () => {
    const { onFetch, networkFetch } = loadWorker(undefined);
    const event = fetchEvent(`${ORIGIN}/images/logormbg.png`, { destination: "image" });
    onFetch(event);
    const response = (await event.respondWith.mock.calls[0][0]) as Response;
    expect(await response.text()).toBe("from network");
    expect(networkFetch).toHaveBeenCalledOnce();
  });
});
