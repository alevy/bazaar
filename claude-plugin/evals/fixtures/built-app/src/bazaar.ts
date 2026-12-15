import { BazaarApp } from "@bzr/bazaar";
import config from "../bazaar.json";

// bazaarUri is always set explicitly: in dev the SDK would otherwise default to the mock.
export const bzr = new BazaarApp({
  appId: config.appId,
  loginRedirectUri: window.location.origin + import.meta.env.BASE_URL,
  bazaarUri: import.meta.env.VITE_BAZAAR_URI ?? "https://cloud.bzr.dev",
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
