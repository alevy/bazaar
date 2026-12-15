<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { ref } from "vue";

/** How the user takes an app's notifications */
interface Settings {
  dashboard: boolean;
  email: boolean;
  push: boolean;
  pushDevices: number;
}
type Channel = "dashboard" | "email" | "push";

const props = defineProps<{ appId: string }>();
const store = useStateStore();
const settings = ref<Settings | null>(null);
const saving = ref<Channel | null>(null);

const channels: { key: Channel; label: string; hint: string }[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    hint: "Shown under Notifications here",
  },
  { key: "email", label: "Email", hint: "Emails the app sends you" },
  { key: "push", label: "Push", hint: "On your phone or computer" },
];

const path = () => `/notifications/settings/${props.appId}`;

async function load() {
  try {
    settings.value = (await http.get(path())).data;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();

async function set(key: Channel, on: boolean) {
  if (!settings.value) return;
  saving.value = key;
  try {
    const saved = (await http.put(path(), { [key]: on })).data;
    settings.value = { ...settings.value, ...saved };
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = null;
}

const devices = (n: number) => (n === 1 ? "1 device" : `${n} devices`);
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <p class="-mt-2 text-sm opacity-60">Where this app may notify you.</p>
    <ul v-if="settings" class="rows">
      <li
        v-for="c in channels"
        :key="c.key"
        class="flex items-center justify-between gap-3 py-2.5"
      >
        <label :for="`notify-${c.key}`" class="min-w-0 cursor-pointer">
          <span class="block text-sm font-medium">{{ c.label }}</span>
          <span class="block text-xs opacity-60">
            {{ c.hint
            }}<template v-if="c.key === 'push'"
              >, {{ devices(settings.pushDevices) }}</template
            >
          </span>
        </label>
        <input
          :id="`notify-${c.key}`"
          type="checkbox"
          class="toggle toggle-primary"
          :checked="settings[c.key]"
          :disabled="saving === c.key"
          @change="set(c.key, ($event.target as HTMLInputElement).checked)"
        />
      </li>
    </ul>
  </BaseCard>
</template>
