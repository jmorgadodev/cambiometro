/**
 * Comprueba si las fuentes del Senado son accesibles desde esta red usando la
 * misma sesión de navegador que el ETL (una página real supera el desafío de
 * Cloudflare desde redes residenciales, pero GitHub Actions recibe 403).
 *
 * Es un preflight del workflow manual: si la fuente está bloqueada, el job
 * valida el release vigente en lugar de intentar una ingesta que no puede
 * completarse. Nunca convierte un fallo de red inesperado en "bloqueado".
 */
import { appendFileSync } from "node:fs";
import { fetchSenadoViaBrowser, senadoPageHtmlViaBrowser, closeSenadoBrowser } from "./etl/senado-browser.mjs";
import { assertUsableOfficialHtml, assertUsableOfficialResponse, isCamaraAccessBlock } from "./etl/personal-apoyo-publication.mjs";

const POLICY_URL = "https://www.senado.cl/transparencia/personal-de-apoyo-senadores";
const API_URL = "https://web-back.senado.cl/api/transparency/senator-assignments/support-staff?filters%5Bano%5D%5B%24eq%5D=2026&pagination%5BpageSize%5D=1&pagination%5Bpage%5D=1";

function emit(blocked, details) {
  const line = `blocked=${blocked}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, line);
  console.log(JSON.stringify({ policy: POLICY_URL, api: API_URL, blocked, ...details }));
}

try {
  const policyHtml = await senadoPageHtmlViaBrowser(POLICY_URL);
  assertUsableOfficialHtml(policyHtml, POLICY_URL);
  const api = await fetchSenadoViaBrowser(API_URL);
  assertUsableOfficialResponse(api.body, api.status, API_URL);
  emit(false, { action: "available" });
} catch (error) {
  if (!isCamaraAccessBlock(error)) throw error;
  if (process.env.GITHUB_ACTIONS) {
    console.log("::warning::senado.cl bloquea la fuente desde GitHub Actions (Cloudflare); se valida solo el release vigente. La ingesta diaria corre en la tarea local.");
  }
  emit(true, { action: "source-blocked", reason: error.message });
} finally {
  await closeSenadoBrowser();
}
