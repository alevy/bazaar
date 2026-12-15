import "./style.css";
import { bzr, requireLogin } from "./bazaar";

type Item = { id: string; text: string; done: boolean };
const items = bzr.collection<Item>("items");

async function render(root: HTMLElement): Promise<void> {
  const all = await items.getAll();
  root.innerHTML = "<h1>Groceries</h1>";
  const input = document.createElement("input");
  input.placeholder = "Add an item";
  const add = document.createElement("button");
  add.textContent = "Add";
  add.onclick = async () => {
    if (!input.value.trim()) return;
    await items.insertOne({ text: input.value.trim(), done: false } as Item);
    await render(root);
  };
  const ul = document.createElement("ul");
  for (const it of all) {
    const li = document.createElement("li");
    li.textContent = it.text;
    ul.append(li);
  }
  root.append(input, add, ul);
}

requireLogin(() => void render(document.getElementById("app")!));
