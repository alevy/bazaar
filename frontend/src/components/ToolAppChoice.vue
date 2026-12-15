<script setup lang="ts">
import { computed, ref } from "vue";
import type { AppSelection } from "@/utils/tool-scopes";

/**
 * Which of the user's apps a tool reaches (server/tools/index.ts
 * `AppSelection`): all (new ones too), only these, or all except these.
 * `undefined`: all.
 */
defineProps<{
  apps: { id: string; name: string }[];
  name: string;
}>();
const model = defineModel<AppSelection | undefined>();

// Its own state: "all except" with none ticked yet still shows the list
const mode = ref<"all" | "only" | "except">(
  model.value == null
    ? "all"
    : "only" in model.value
      ? "only"
      : model.value.except.length === 0
        ? "all"
        : "except",
);
const picked = computed(() =>
  model.value == null
    ? []
    : "only" in model.value
      ? model.value.only
      : model.value.except,
);

function setMode(m: "all" | "only" | "except") {
  mode.value = m;
  // Only and except mean opposite ticks: start each list empty
  model.value =
    m === "only" ? { only: [] } : m === "except" ? { except: [] } : undefined;
}

function toggle(id: string, on: boolean) {
  const ids = on ? [...picked.value, id] : picked.value.filter((x) => x !== id);
  model.value = mode.value === "only" ? { only: ids } : { except: ids };
}

const modes = [
  ["all", "All your apps, new ones too"],
  ["only", "Only these"],
  ["except", "All except these"],
] as const;
</script>

<template>
  <fieldset class="flex flex-col gap-1.5 text-sm">
    <legend class="mb-1.5 text-strong">Which apps</legend>
    <label
      v-for="[m, text] of modes"
      :key="m"
      class="flex cursor-pointer items-center gap-2.5"
    >
      <input
        type="radio"
        class="radio radio-sm"
        :name="name"
        :value="m"
        :checked="mode === m"
        @change="setMode(m)"
      />
      <span>{{ text }}</span>
    </label>
    <ul
      v-if="mode !== 'all'"
      class="mt-1 flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-lg bg-neutral px-3 py-2"
    >
      <li v-for="a of apps" :key="a.id">
        <label class="flex cursor-pointer items-center gap-2.5">
          <input
            type="checkbox"
            class="checkbox checkbox-sm"
            :checked="picked.includes(a.id)"
            @change="toggle(a.id, ($event.target as HTMLInputElement).checked)"
          />
          <span class="min-w-0 truncate">{{ a.name }}</span>
        </label>
      </li>
    </ul>
    <p v-if="mode === 'only'" class="text-xs text-muted">
      Apps it creates join the list.
    </p>
  </fieldset>
</template>
