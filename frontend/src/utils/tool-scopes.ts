/** What each tool scope (server/tools/index.ts) lets a tool do, in words */
const texts: Record<string, string> = {
  "apps:read": "See your apps and their settings, and your orgs",
  "apps:write": "Create, change and delete your apps",
  "data:read": "Read your apps' data, sharing and groups",
  "data:write": "Read and change your apps' data, sharing and groups",
};

/** The apps a tool grant reaches; absent: all */
export type AppSelection = { only: string[] } | { except: string[] };

/** Whether a tool reaching `apps` may create apps: not when given only some */
export function mayCreateApps(apps: AppSelection | undefined): boolean {
  return apps == null || !("only" in apps);
}

export function toolScopeText(scope: string, apps?: AppSelection): string {
  if (scope === "apps:write" && !mayCreateApps(apps)) {
    return "Change and delete your apps";
  }
  return texts[scope] ?? scope;
}

/** A grant's apps in words, naming them from `apps` */
export function appSelectionText(
  selection: AppSelection | undefined,
  apps: { id: string; name: string }[],
): string {
  const names = (ids: string[]) =>
    ids.map((id) => apps.find((a) => a.id === id)?.name ?? id).join(", ");
  if (selection == null) return "All apps";
  if ("only" in selection) {
    return selection.only.length === 0
      ? "No apps"
      : `Only ${names(selection.only)}`;
  }
  return selection.except.length === 0
    ? "All apps"
    : `All apps except ${names(selection.except)}`;
}
