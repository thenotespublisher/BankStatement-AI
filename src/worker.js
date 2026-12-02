import { handleMcpRequest } from "./mcp.js";

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
  "content-security-policy": "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self'; font-src 'self'; img-src 'self' data: blob:; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net https://tessdata.projectnaptha.com; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
};

function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return withSecurityHeaders(new Response(JSON.stringify({
        status: "ok",
        service: "BankStatement AI",
        version: "1.0.0",
        mcp: "/mcp",
        statementStorage: false
      }), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }}));
    }

    if (url.pathname === "/mcp") return withSecurityHeaders(await handleMcpRequest(request));

    if (!env.ASSETS) {
      return withSecurityHeaders(new Response("Static assets binding is not configured.", { status: 503 }));
    }
    return withSecurityHeaders(await env.ASSETS.fetch(request));
  }
};
