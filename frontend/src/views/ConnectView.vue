<script setup lang="ts">
import HandleText from "@/components/HandleText.vue";
import LoadingIndicator from "@/components/LoadingIndicator.vue";
import LogoIconSVG from "@/components/LogoIconSVG.vue";
import ToolAppChoice from "@/components/ToolAppChoice.vue";
import AvatarInitials from "@/components/AvatarInitials.vue";
import { computed, ref } from "vue";
import { useRoute } from "vue-router";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { logoutUtil } from "@/utils";
import {
  mayCreateApps,
  toolScopeText,
  type AppSelection,
} from "@/utils/tool-scopes";

/**
 * Consent for a tool (the CLI) asking for a grant: OAuth 2.1 authorization
 * endpoint, answered through POST /tools/authorize (server/controllers/tools.ts).
 */
const route = useRoute();
const store = useStateStore();

const params = [
  "client_id",
  "redirect_uri",
  "response_type",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
] as const;
const query = Object.fromEntries(
  params
    .map((p) => [p, route.query[p]] as const)
    .filter(([, v]) => typeof v === "string"),
) as Record<string, string>;

const clientName = ref("");
/** A client that describes itself (CIMD): the host its description is on */
const clientHost = ref<string | undefined>();
const error = ref("");
const busy = ref(false);

const redirectHost = computed(() => {
  try {
    return new URL(query.redirect_uri ?? "").host;
  } catch {
    return "";
  }
});
const scopes = computed(() =>
  (query.scope ?? "").split(" ").filter((s) => s !== ""),
);
/**
 * The user's apps, to choose which the tool reaches. Until they're here the
 * user can't have chosen, so there's no Allow.
 */
const apps = ref<{ id: string; name: string }[] | null>(null);
const appsFailed = ref(false);
const selection = ref<AppSelection | undefined>();

/** What it can't, given what it asks and the apps chosen */
const cannot = computed(() => {
  const data = scopes.value.includes("data:write")
    ? ""
    : scopes.value.includes("data:read")
      ? "change your apps' data, "
      : "see or change your apps' data, ";
  const create =
    scopes.value.includes("apps:write") && !mayCreateApps(selection.value)
      ? "create apps, "
      : "";
  const text = `${data}${create}change your account, send mail or notifications as you, sell as you, or set app fees.`;
  return text[0]!.toUpperCase() + text.slice(1);
});

void (async () => {
  try {
    const res = await http.get(
      `/tools/clients/${encodeURIComponent(query.client_id ?? "")}`,
      { params: { redirect_uri: query.redirect_uri } },
    );
    clientName.value = res.data.name;
    clientHost.value =
      typeof res.data.host === "string" ? res.data.host : undefined;
  } catch (e) {
    error.value = getHttpErrorMessage(e);
  }
})();
async function loadApps() {
  appsFailed.value = false;
  try {
    apps.value = (await http.get("/apps")).data;
  } catch {
    appsFailed.value = true;
  }
}
void loadApps();

async function answer(allow: boolean) {
  busy.value = true;
  try {
    const res = await http.post("/tools/authorize", {
      ...query,
      ...(selection.value != null && { apps: selection.value }),
      ...(allow ? {} : { deny: true }),
    });
    // The server built it from the client's allowed redirect URI
    window.location.href = res.data.redirectURL;
  } catch (e) {
    error.value = getHttpErrorMessage(e);
    busy.value = false;
  }
}
</script>

<template>
  <div
    class="mx-auto flex max-w-[400px] flex-col items-center gap-4 pt-5 pb-10 sm:gap-[22px] sm:pt-14"
  >
    <LogoIconSVG class="h-8 w-auto sm:h-10" />
    <section
      class="flex w-full flex-col gap-4 rounded-box border border-[var(--color-line)] bg-base-300 p-[22px] sm:p-7"
    >
      <p v-if="error" class="text-sm text-error">{{ error }}</p>
      <LoadingIndicator v-else-if="!clientName" />
      <template v-else>
        <h1
          class="text-[22px] leading-tight font-bold tracking-tight text-strong"
        >
          Connect {{ clientName }}
        </h1>
        <p class="-mt-1.5 text-sm text-muted">
          <template v-if="clientHost"
            >Described by
            <span class="font-mono text-strong">{{ clientHost }}</span>,
            running</template
          ><template v-else>Running</template> on
          <span class="font-mono text-strong">{{ redirectHost }}</span>. Allow
          only if you just started it.
        </p>
        <div
          v-if="store.info.handle"
          class="flex items-center gap-2.5 rounded-lg bg-neutral px-3 py-2"
        >
          <AvatarInitials
            :name="store.info.name || store.info.handle"
            size="md"
          />
          <div class="min-w-0 flex-1 text-sm leading-snug">
            <div class="truncate text-strong">{{ store.info.name }}</div>
            <div class="truncate font-mono text-xs text-muted">
              <HandleText :handle="store.info.handle" />
            </div>
          </div>
          <button
            class="cursor-pointer text-[13px] text-muted hover:text-strong"
            type="button"
            @click="logoutUtil"
          >
            Not you?
          </button>
        </div>
        <div class="flex flex-col gap-2 text-sm leading-snug">
          <div class="text-strong">It will be able to</div>
          <ul class="flex flex-col gap-1.5">
            <li v-for="s in scopes" :key="s" class="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                class="mt-0.5 size-3.5 shrink-0 rounded-[4px] bg-secondary"
              ></span>
              <span>{{ toolScopeText(s, selection) }}</span>
            </li>
          </ul>
          <div class="pt-1 text-strong">It can't</div>
          <p class="text-muted">{{ cannot }}</p>
        </div>
        <p v-if="appsFailed" class="text-sm">
          Couldn't load your apps, to choose which it reaches.
          <button
            class="cursor-pointer underline"
            type="button"
            @click="loadApps"
          >
            Try again
          </button>
        </p>
        <LoadingIndicator v-else-if="!apps" />
        <div v-else-if="apps.length === 0" class="text-sm">
          <div class="mb-1.5 text-strong">Which apps</div>
          All your apps, new ones too. You have none yet.
        </div>
        <ToolAppChoice
          v-else
          v-model="selection"
          :apps="apps"
          name="connect-apps"
        />
        <div class="flex gap-2">
          <button
            class="btn flex-1"
            type="button"
            :disabled="busy"
            @click="answer(false)"
          >
            Cancel
          </button>
          <button
            class="btn btn-primary flex-1"
            type="button"
            :disabled="busy || !apps"
            @click="answer(true)"
          >
            Allow
          </button>
        </div>
        <p
          class="border-t border-[var(--color-line)] pt-3.5 text-xs text-muted"
        >
          Lasts 90 days at most. End it anytime under Account → Connected tools.
        </p>
      </template>
    </section>
  </div>
</template>
