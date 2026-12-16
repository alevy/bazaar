<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { ref } from "vue";

type Channel = "email" | "push";

const props = defineProps<{ appId: string }>();
const store = useStateStore();
const settings = ref<
  (Record<Channel, boolean> & { pushDevices: number }) | null
>(null);
const saving = ref<Channel | null>(null);

const channels: { key: Channel; label: string }[] = [
  { key: "push", label: "Push" },
  { key: "email", label: "Email" },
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

async function set(channel: Channel, on: boolean) {
  if (!settings.value) return;
  saving.value = channel;
  try {
    const saved = (await http.put(path(), { [channel]: on })).data;
    settings.value = { ...settings.value, ...saved };
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = null;
}

const hint = (channel: Channel, devices: number) =>
  channel === "email"
    ? "Emails the app sends you"
    : `On your phone or computer, ${devices === 1 ? "1 device" : `${devices} devices`}`;
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <p class="-mt-2 text-sm opacity-60">
      How this app may reach you outside the app and your dashboard.
    </p>
    <ul v-if="settings" class="rows">
      <li
        v-for="c in channels"
        :key="c.key"
        class="flex items-center justify-between gap-3 py-2.5"
      >
        <label :for="`notify-${c.key}`" class="min-w-0 cursor-pointer">
          <span class="block text-sm font-medium">{{ c.label }}</span>
          <span class="block text-xs opacity-60">{{
            hint(c.key, settings.pushDevices)
          }}</span>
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
