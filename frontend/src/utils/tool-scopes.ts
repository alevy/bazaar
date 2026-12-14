/** What each tool scope (server/tools/index.ts) lets a tool do, in words */
const texts: Record<string, string> = {
  "apps:read": "See your apps and their settings, and your orgs",
  "apps:write": "Create, change and delete your apps",
};

export function toolScopeText(scope: string): string {
  return texts[scope] ?? scope;
}
