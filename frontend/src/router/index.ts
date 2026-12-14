import type { RouteRecordRaw } from "vue-router";
import { createRouter, createWebHistory } from "vue-router";
import LoginView from "../views/LoginView.vue";
import OAuth2LoginView from "../views/OAuth2LoginView.vue";
import LinkView from "../views/LinkView.vue";
import ProfileView from "@/views/ProfileView.vue";
import DashboardView from "../views/DashboardView.vue";
import AppCreateView from "../views/AppCreateView.vue";
import AppView from "../views/AppView.vue";
import UserAppView from "../views/UserAppView.vue";
import DevelopersView from "../views/DevelopersView.vue";
import SocialModalView from "../views/SocialModalView.vue";
import OrgModalView from "../views/OrgModalView.vue";
import ProfileModalView from "../views/ProfileModalView.vue";
import AccountView from "../views/AccountView.vue";
import ApiUsageView from "../views/ApiUsageView.vue";
import OrgView from "../views/OrgView.vue";
import NotFoundView from "../views/NotFoundView.vue";
import AuthCallbackView from "@/views/AuthCallbackView.vue";
import OnboardingView from "@/views/OnboardingView.vue";
import ConnectView from "@/views/ConnectView.vue";
import { profileGuard } from "./profile-guard";
import { isLoggedIn } from "@/utils/token";

export const LOGIN_PATH = "/login";
export const AUTH_CALLBACK_PATH = "/auth/callback";
export const ONBOARDING_PATH = "/onboarding";
export const DEVELOPERS_PATH = "/developers";
export const OAUTH2_PATH = "/oauth2";
/** Tools (the CLI) ask for a grant here (server/controllers/tools.ts) */
export const CONNECT_PATH = "/connect";
export const LINK_PATH = "/l";
export const MODAL_PATH = "/m";

const routes: Array<RouteRecordRaw> = [
  {
    path: LOGIN_PATH,
    name: "login",
    component: LoginView,
    meta: { requiresAuth: false, allowIncompleteProfile: true },
  },
  {
    path: AUTH_CALLBACK_PATH,
    name: "authCallback",
    component: AuthCallbackView,
    meta: { requiresAuth: false, allowIncompleteProfile: true },
  },
  {
    path: ONBOARDING_PATH,
    name: "onboarding",
    component: OnboardingView,
    meta: { allowIncompleteProfile: true },
  },
  {
    path: OAUTH2_PATH,
    name: "oauth2Login",
    component: OAuth2LoginView,
    meta: { requiresAuth: false },
  },
  {
    path: CONNECT_PATH,
    name: "connect",
    component: ConnectView,
  },
  {
    path: `${LINK_PATH}/:linkId`,
    name: "link",
    component: LinkView,
    meta: { requiresAuth: false },
  },
  {
    path: "/p/:handle",
    name: "profile",
    component: ProfileView,
    meta: { requiresAuth: false, allowIncompleteProfile: true },
  },
  {
    path: `${MODAL_PATH}/social`,
    name: "socialModal",
    component: SocialModalView,
  },
  {
    path: `${MODAL_PATH}/org`,
    name: "orgModal",
    component: OrgModalView,
  },
  {
    path: `${MODAL_PATH}/p/:handle`,
    name: "profileModal",
    component: ProfileModalView,
  },
  {
    path: `${DEVELOPERS_PATH}`,
    name: "developers",
    component: DevelopersView,
  },
  {
    path: `${DEVELOPERS_PATH}/create-app`,
    name: "appCreate",
    component: AppCreateView,
    meta: { requiresAuth: false },
  },
  {
    path: `${DEVELOPERS_PATH}/apps/:appId`,
    name: "app",
    component: AppView,
  },
  {
    path: `/apps/:appId`,
    name: "userApp",
    component: UserAppView,
  },
  {
    path: "/",
    name: "home",
    component: DashboardView,
  },
  {
    path: "/account",
    name: "account",
    component: AccountView,
  },
  {
    path: "/api-usage",
    name: "apiUsage",
    component: ApiUsageView,
  },
  {
    path: "/org",
    name: "org",
    component: OrgView,
  },
  {
    path: "/:pathMatch(.*)*",
    name: "notFound",
    component: NotFoundView,
    meta: { allowIncompleteProfile: true },
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 };
  },
});

router.beforeEach(async (to) => {
  // If route requires auth
  if (to.matched.some((record) => record.meta.requiresAuth !== false)) {
    if (!isLoggedIn()) {
      // Redirect if no token found and route requires auth
      return {
        name: "login",
        query: { redirectedFrom: to.fullPath },
      };
    }
  }

  return profileGuard(to);
});

export default router;
