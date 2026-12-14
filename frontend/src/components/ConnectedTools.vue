<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import TrashIconSVG from "@/components/TrashIconSVG.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { formatDate } from "@/utils";
import { toolScopeText } from "@/utils/tool-scopes";
import { ref } from "vue";

/** Tools (the CLI) the user granted access, each revocable */
interface ToolGrant {
  id: string;
  clientName: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt?: string;
  lastUsedIp?: string;
}

const store = useStateStore();
const grants = ref<ToolGrant[] | null>(null);

async function load() {
  try {
    grants.value = (await http.get("/tools/grants")).data;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();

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
        <li
          v-for="g of grants"
          :key="g.id"
          class="flex items-center justify-between gap-3 py-2.5"
        >
          <div class="min-w-0">
            <div class="text-sm">{{ g.clientName }}</div>
            <div class="text-xs opacity-60">
              {{ g.scopes.map(toolScopeText).join(" · ") }}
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
        </li>
      </ul>
    </template>
    <p v-else-if="grants" class="text-sm opacity-60">
      None. Tools like the Bazaar CLI ask here before they can act for you.
    </p>
  </BaseCard>
</template>
