<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { ref } from "vue";

type Channel = "dashboard" | "email" | "push";
type Key = Channel | "knownOnly";
/** How the user takes notifications from all apps */
interface Settings extends Record<Channel, boolean> {
  from: "known" | null;
  /** Apps they muted and don't use */
  otherApps: (Record<Channel, boolean> & { appId: string; appName?: string })[];
}

const store = useStateStore();
const settings = ref<Settings | null>(null);
const saving = ref<Key | string | null>(null);

const rows: { key: Key; label: string; hint: string }[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    hint: "Shown under Notifications here",
  },
  { key: "email", label: "Email", hint: "Emails apps send you" },
  { key: "push", label: "Push", hint: "On your phone or computer" },
  {
    key: "knownOnly",
    label: "Only from people I know",
    hint: "Contacts and teams, in apps you didn't set otherwise",
  },
];

const path = "/notifications/settings";

async function load() {
  try {
    settings.value = (await http.get(path)).data;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();

const isOn = (s: Settings, key: Key) =>
  key === "knownOnly" ? s.from === "known" : s[key];

async function set(key: Key, on: boolean) {
  if (!settings.value) return;
  saving.value = key;
  const change =
    key === "knownOnly" ? { from: on ? "known" : null } : { [key]: on };
  try {
    const saved = (await http.put(path, change)).data;
    settings.value = { ...settings.value, ...saved };
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = null;
}

async function unmute(appId: string) {
  saving.value = appId;
  try {
    await http.put(`${path}/${appId}`, {
      dashboard: true,
      email: true,
      push: true,
    });
    await load();
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = null;
}
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <p class="-mt-2 text-sm opacity-60">
      For all apps. Each app's page has its own.
    </p>
    <template v-if="settings">
      <ul class="rows">
        <li
          v-for="r in rows"
          :key="r.key"
          class="flex items-center justify-between gap-3 py-2.5"
        >
          <label :for="`notify-all-${r.key}`" class="min-w-0 cursor-pointer">
            <span class="block text-sm font-medium">{{ r.label }}</span>
            <span class="block text-xs opacity-60">{{ r.hint }}</span>
          </label>
          <input
            :id="`notify-all-${r.key}`"
            type="checkbox"
            class="toggle toggle-primary"
            :checked="isOn(settings, r.key)"
            :disabled="saving === r.key"
            @change="set(r.key, ($event.target as HTMLInputElement).checked)"
          />
        </li>
      </ul>
      <template v-if="settings.otherApps.length > 0">
        <h3 class="pt-4 text-sm font-medium">Muted apps</h3>
        <ul class="rows">
          <li
            v-for="a in settings.otherApps"
            :key="a.appId"
            class="flex items-center justify-between gap-3 py-2"
          >
            <span class="min-w-0 truncate text-sm">{{
              a.appName ?? a.appId
            }}</span>
            <button
              class="btn btn-ghost btn-xs"
              :disabled="saving === a.appId"
              @click="unmute(a.appId)"
            >
              Unmute
            </button>
          </li>
        </ul>
      </template>
    </template>
  </BaseCard>
</template>
