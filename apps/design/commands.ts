// SPDX-License-Identifier: MPL-2.0
// Native modal and focus restoration shared by the independently built React clients.
export interface Command { label: string; detail?: string; run: () => void }

export const icons = {
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.1 15.1 21 21",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5M12 7.5v.3",
  close: "M6 6l12 12M18 6 6 18",
};

export function trackSystemTheme(notify?: (dark: boolean) => void) {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const set = () => {
    document.documentElement.dataset.systemDark = String(system.matches);
    notify?.(system.matches);
  };
  set();
  system.addEventListener("change", set);
  return () => system.removeEventListener("change", set);
}

export function closeCommands() {
  document.querySelector<HTMLDialogElement>("dialog.command-menu")?.close();
}

export function showCommands(zh: boolean, options: (query: string) => Command[]) {
  closeCommands();
  const dialog = document.createElement("dialog");
  dialog.className = "command-menu";
  const title = zh ? "查找符号或运行命令" : "Find symbols or run a command";
  dialog.setAttribute("aria-label", title);
  const row = document.createElement("div");
  const input = document.createElement("input");
  input.type = "search";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.placeholder = title;
  input.setAttribute("aria-label", title);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "true");
  const dismiss = document.createElement("button");
  dismiss.type = "button";
  dismiss.setAttribute("aria-label", zh ? "关闭" : "Close");
  dismiss.textContent = "Esc";
  dismiss.onclick = () => dialog.close();
  row.append(input, dismiss);
  const list = document.createElement("div");
  list.id = "glyphibe-options";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", title);
  input.setAttribute("aria-controls", list.id);
  const note = document.createElement("div");
  note.setAttribute("role", "status");
  dialog.append(row, list, note);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  let active = 0;
  let commands: Command[] = [];
  function highlight(next: number) {
    if (!commands.length) return;
    list.children[active]?.setAttribute("aria-selected", "false");
    active = (next + commands.length) % commands.length;
    const item = list.children[active];
    item.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", item.id);
    item.scrollIntoView({ block: "nearest" });
  }
  function choose(index: number) {
    if (!commands[index]) return;
    dialog.close();
    commands[index].run();
  }
  function refresh() {
    const query = input.value.trim();
    commands = options(query).slice(0, 40);
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    note.textContent = commands.length ? "" : zh ? "没有匹配项" : "No matches";
    commands.forEach((command, index) => {
      const item = document.createElement("div");
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      item.id = "glyphibe-choice-" + index;
      item.textContent = command.label;
      if (command.detail) {
        const detail = document.createElement("small");
        detail.textContent = command.detail;
        item.append(detail);
      }
      item.onclick = () => choose(index);
      item.onpointermove = () => { if (index !== active) highlight(index); };
      list.append(item);
    });
    highlight(0);
  }
  input.oninput = refresh;
  dialog.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      highlight(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      dialog.close();
    }
    event.stopPropagation();
  };
  dialog.showModal();
  input.focus();
  refresh();
}
