/**
 * Sesión de navegador real para las fuentes del Senado tras Cloudflare.
 *
 * El fetch directo (node/curl) recibe 403 "Just a moment..." tanto desde
 * GitHub Actions como desde la máquina local, en www.senado.cl y en
 * web-back.senado.cl. Una página real sí supera el desafío y las API
 * administrativas responden dentro del contexto del navegador. La sesión
 * es perezosa y compartida: se abre solo cuando un respaldo la necesita.
 */

let sessionPromise = null;

async function openSession() {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  });
  await page.goto("https://www.senado.cl/transparencia/transparencia-activa/", {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  await page.waitForFunction(() => !/Just a moment/i.test(document.title), null, { timeout: 30_000 }).catch(() => {});
  return { browser, page };
}

function sessionPage() {
  sessionPromise ??= openSession();
  return sessionPromise;
}

async function waitForChallenge(page) {
  await page.waitForFunction(() => !/Just a moment/i.test(document.title), null, { timeout: 30_000 }).catch(() => {});
}

/** Fetch dentro del contexto del navegador del Senado; devuelve { status, body }. */
export async function fetchSenadoViaBrowser(url) {
  const { page } = await sessionPage();
  return page.evaluate(async ({ u }) => {
    const response = await fetch(u, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(60_000),
    });
    return { status: response.status, body: await response.text() };
  }, { u: String(url) });
}

/**
 * Texto crudo de una URL del Senado navegando primero a su origen: el fetch
 * posterior es mismo-origen y conserva XML/JSON sin la envoltura del visor.
 */
export async function senadoTextViaBrowser(url) {
  const { page } = await sessionPage();
  await page.goto(String(url), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await waitForChallenge(page);
  return page.evaluate(async (u) => {
    const response = await fetch(u, { signal: AbortSignal.timeout(60_000) });
    return { status: response.status, body: await response.text() };
  }, String(url));
}

/** HTML renderizado de una página del Senado tras superar el desafío. */
export async function senadoPageHtmlViaBrowser(url) {
  const { page } = await sessionPage();
  await page.goto(String(url), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(() => !/Just a moment/i.test(document.title), null, { timeout: 30_000 }).catch(() => {});
  return page.content();
}

export async function closeSenadoBrowser() {
  if (!sessionPromise) return;
  const current = sessionPromise;
  sessionPromise = null;
  const opened = await current.catch(() => null);
  await opened?.browser.close().catch(() => {});
}

export function isSenadoBlockedResponse(status, body) {
  return status === 403 || status === 429
    || /Just a moment|challenge-platform|Attention Required/i.test(String(body ?? ""));
}
