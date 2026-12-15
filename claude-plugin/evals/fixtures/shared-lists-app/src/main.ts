import { bzr } from "./bazaar";

type List = { id: string; name: string; items: string[] };

// Shows my lists, plus the lists my partner shared with me.
async function load(): Promise<List[]> {
  const lists = bzr.collection<List>("lists");
  return lists.getAll();
}

bzr.onLogin(async () => {
  const app = document.querySelector<HTMLDivElement>("#app")!;
  const all = await load();
  app.innerHTML = all.map((l) => `<h2>${l.name}</h2><ul>${l.items.map((i) => `<li>${i}</li>`).join("")}</ul>`).join("");
});
