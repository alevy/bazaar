import { BazaarApp } from "@bzr/bazaar";
import config from "../bazaar.json";

export const bzr = new BazaarApp({
  appId: config.appId,
  loginRedirectUri: window.location.origin + import.meta.env.BASE_URL,
  bazaarUri: import.meta.env.VITE_BAZAAR_URI ?? "https://cloud.bzr.dev",
});
