// Demo screen: replace this file when building the real app.
import "./style.css";
import { PermissionType } from "@bzr/bazaar";
import { BAZAAR_URI, bzr, requireLogin } from "./bazaar";

type Note = { id: string; text: string };
const notes = bzr.collection<Note>("notes");

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.textContent = text;
  return e;
}

async function render(root: HTMLElement, shareNote = ""): Promise<void> {
  const items = await notes.getAll();
  root.innerHTML = "";
  root.append(el("h1", "My notes"));

  const input = el("input");
  input.placeholder = "New note";
  const add = el("button", "Add");
  add.onclick = async () => {
    if (!input.value.trim()) return;
    await notes.insertOne({ text: input.value.trim() } as Note);
    await render(root, shareNote);
  };
  root.append(input, add);

  const ul = el("ul");
  for (const n of items) {
    const li = el("li");
    li.append(el("span", n.text));
    const del = el("button", "Delete");
    del.onclick = async () => {
      await notes.deleteOne(n.id);
      await render(root, shareNote);
    };
    li.append(del);
    ul.append(li);
  }
  root.append(ul);

  // Share-by-link demo: one link, read-only, one redemption. Say so in plain language.
  const share = el("button", "Create a share link");
  const out = el("p", shareNote);
  out.className = "note";
  share.onclick = async () => {
    try {
      const link = await bzr.permissions.links.create(
        { collectionName: "notes", types: [PermissionType.READ] },
        "Notes (read only)",
        1,
      );
      await render(root, `Anyone who opens this link once can read all your notes: ${BAZAAR_URI}/l/${link.id}`);
    } catch {
      out.textContent = "Sorry, the link could not be created.";
      out.className = "error";
    }
  };
  root.append(share, out);
}

requireLogin(() => {
  const root = document.getElementById("app")!;
  void render(root);
});
