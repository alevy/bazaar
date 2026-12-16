<script setup lang="ts">
import BaseCard from "@/components/BaseCard.vue";
import { getHttpErrorMessage, http } from "@/http";
import { useStateStore } from "@/stores/state";
import { ref } from "vue";

const props = defineProps<{ appId: string }>();
const store = useStateStore();
const settings = ref<{ push: boolean; pushDevices: number } | null>(null);
const saving = ref(false);

const path = () => `/notifications/settings/${props.appId}`;

async function load() {
  try {
    settings.value = (await http.get(path())).data;
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
}
void load();

async function setPush(push: boolean) {
  if (!settings.value) return;
  saving.value = true;
  try {
    await http.put(path(), { push });
    settings.value = { ...settings.value, push };
  } catch (e) {
    store.addAlert(getHttpErrorMessage(e));
  }
  saving.value = false;
}
</script>

<template>
  <BaseCard title="Notifications" heading-level="h2">
    <div v-if="settings" class="flex items-center justify-between gap-3">
      <label for="notify-push" class="min-w-0 cursor-pointer">
        <span class="block text-sm font-medium">Push</span>
        <span class="block text-xs opacity-60"
          >On your phone or computer,
          {{
            settings.pushDevices === 1
              ? "1 device"
              : `${settings.pushDevices} devices`
          }}</span
        >
      </label>
      <input
        id="notify-push"
        type="checkbox"
        class="toggle toggle-primary"
        :checked="settings.push"
        :disabled="saving"
        @change="setPush(($event.target as HTMLInputElement).checked)"
      />
    </div>
  </BaseCard>
</template>
