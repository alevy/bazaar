import { BazaarApp } from "@bzr/bazaar";
import config from "../bazaar.json";

/**
 * In dev with the local test copy (a loopback VITE_BAZAAR_URI), use the page's own host name with
 * the test copy's port, so dana.localhost:5173 logs in at dana.localhost:<mock port>. Each test
 * person then has their own login on the test copy instead of all sharing one.
 */
export function testCopyUri(configured: string, pageHost: string): string {
  const u = new URL(configured);
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") return configured;
  u.hostname = pageHost;
  return u.origin;
}

/** The Bazaar address. Always set explicitly: in dev the SDK would otherwise default to the mock. */
export const BAZAAR_URI: string =
  import.meta.env.DEV && import.meta.env.VITE_BAZAAR_URI
    ? testCopyUri(import.meta.env.VITE_BAZAAR_URI, window.location.hostname)
    : import.meta.env.VITE_BAZAAR_URI || "https://cloud.bzr.dev";

export const bzr = new BazaarApp({
  appId: import.meta.env.VITE_BAZAAR_APP_ID || config.appId,
  loginRedirectUri: window.location.origin + import.meta.env.BASE_URL,
  bazaarUri: BAZAAR_URI,
});

/** Shows a login button until the user is logged in, then calls onReady (once per login). */
export function requireLogin(onReady: () => void): void {
  const root = document.getElementById("app")!;
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    onReady();
  };
  const showLogin = (message?: string) => {
    root.innerHTML = "";
    const p = document.createElement("p");
    p.textContent = message ?? "Please log in to continue.";
    const btn = document.createElement("button");
    btn.textContent = "Log in with Bazaar";
    btn.onclick = () => void bzr.login();
    root.append(p, btn);
  };

  bzr.onLogin(async () => start());
  bzr.onLoginError(async (_b, message) => showLogin(message ?? "Login failed. Please try again."));
  if (bzr.isLoggedIn()) start();
  else showLogin();
}
