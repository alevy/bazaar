<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import ToolAppChoice from "@/components/ToolAppChoice.vue";
import TrashIconSVG from "@/components/TrashIconSVG.vue";
import { apiUrl, getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { formatDate } from "@/utils";
import {
  appSelectionText,
  toolScopeText,
  type AppSelection,
} from "@/utils/tool-scopes";
import { ref } from "vue";

/** Tools (the CLI) the user granted access, each revocable */
interface ToolGrant {
  id: string;
  clientName: string;
  scopes: string[];
  apps: AppSelection;
  createdAt: string;
  expiresAt: string;
  lastUsedAt?: string;
  lastUsedIp?: string;
}

const store = useStateStore();
/**
 * Where MCP clients connect: this account's own server. A deployment may run
 * several, each with its own accounts, and a client doesn't follow `iss`.
 */
const mcpUrl = `${apiUrl()}/mcp`;
const grants = ref<ToolGrant[] | null>(null);
const apps = ref<{ id: string; name: string }[]>([]);

async function load() {
  try {
    grants.value = (await http.get("/tools/grants")).data;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();
void (async () => {
  try {
    apps.value = (await http.get("/apps")).data;
  } catch {
    // Grants then name apps by ID
  }
})();

/** The grant whose apps are being changed, and the choice so far */
const editing = ref<string | null>(null);
const choice = ref<AppSelection | undefined>();

function edit(g: ToolGrant) {
  editing.value = g.id;
  choice.value = g.apps;
}

async function saveApps(id: string) {
  try {
    await http.patch(`/tools/grants/${id}`, {
      apps: choice.value ?? { except: [] },
    });
    editing.value = null;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  await load();
}

async function revoke(id: string) {
  try {
    await http.delete(`/tools/grants/${id}`);
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  await load();
}
</script>

<template>
  <BaseCard title="Connected tools" heading-level="h2">
    <template v-if="grants && grants.length > 0">
      <ul class="rows">
        <li v-for="g of grants" :key="g.id" class="flex flex-col gap-3 py-2.5">
          <div class="flex items-center justify-between gap-3">
            <div class="min-w-0">
              <div class="text-sm">{{ g.clientName }}</div>
              <div class="text-xs opacity-60">
                {{ g.scopes.map((s) => toolScopeText(s, g.apps)).join(" · ") }}
              </div>
              <div class="text-xs opacity-60">
                {{ appSelectionText(g.apps, apps) }}
                <template v-if="editing !== g.id">·</template>
                <button
                  v-if="editing !== g.id"
                  class="cursor-pointer underline hover:opacity-100"
                  type="button"
                  @click="edit(g)"
                >
                  Change apps
                </button>
              </div>
              <div class="text-xs opacity-50">
                Last used {{ formatDate(g.lastUsedAt ?? g.createdAt, true) }}
                <span class="font-mono">{{ g.lastUsedIp }}</span> · ends
                {{ formatDate(g.expiresAt) }}
              </div>
            </div>
            <button
              class="btn btn-ghost btn-xs btn-square opacity-60 hover:text-error hover:opacity-100"
              @click="revoke(g.id)"
            >
              <span class="sr-only">Revoke {{ g.clientName }}</span>
              <TrashIconSVG size="14" />
            </button>
          </div>
          <form
            v-if="editing === g.id"
            class="flex flex-col gap-3"
            @submit.prevent="saveApps(g.id)"
          >
            <ToolAppChoice
              v-model="choice"
              :apps="apps"
              :name="`grant-apps-${g.id}`"
            />
            <div class="flex gap-2">
              <button class="btn btn-sm" type="button" @click="editing = null">
                Cancel
              </button>
              <button class="btn btn-primary btn-sm" type="submit">Save</button>
            </div>
          </form>
        </li>
      </ul>
      <p class="mt-2 text-xs opacity-60">
        Revoking a tool doesn't undo its sharing: access it gave to others, and
        links it made, keep working.
      </p>
    </template>
    <p v-else-if="grants" class="text-sm opacity-60">
      None. Tools like the Bazaar CLI ask here before they can act for you.
    </p>
    <p class="mt-3 text-xs opacity-60">
      MCP URL, for Claude and other MCP clients:
      <span class="font-mono break-all select-all">{{ mcpUrl }}</span>
    </p>
  </BaseCard>
</template>
