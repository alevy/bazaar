import { bzr, requireLogin } from "./bazaar";

// A dinner someone hosts. `date` is an ISO day ("2026-12-11"); `hostId` is the host's Bazaar user id.
type Dinner = { id: string; title: string; date: string; hostId: string; hostName: string; places: number };
const dinners = bzr.collection<Dinner>("dinners");

async function render(root: HTMLElement): Promise<void> {
  const me = await bzr.social.getUser();
  const all = await dinners.getAll();
  root.innerHTML = "<h1>Family Dinner</h1>";
  const ul = document.createElement("ul");
  for (const d of all.sort((a, b) => a.date.localeCompare(b.date))) {
    const li = document.createElement("li");
    li.textContent = `${d.date}: ${d.title}, hosted by ${d.hostName} (${d.places} places)`;
    ul.append(li);
  }
  const host = document.createElement("button");
  host.textContent = "Host a dinner";
  host.onclick = async () => {
    const date = prompt("Which day? (YYYY-MM-DD)");
    if (!date) return;
    await dinners.insertOne({ title: "Dinner", date, hostId: me.id, hostName: me.name ?? "", places: 6 } as Dinner);
    await render(root);
  };
  root.append(host, ul);
}

requireLogin(() => void render(document.getElementById("app")!));
