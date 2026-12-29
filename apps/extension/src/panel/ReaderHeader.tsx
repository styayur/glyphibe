// SPDX-License-Identifier: MPL-2.0
import { useEffect, type RefObject } from "react";
import { closeCommands, icons, showCommands, type Command } from "../../../design/commands";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";

interface HeaderProps {
  language: Language;
  path: string | undefined;
  repository?: string;
  infoButton: RefObject<HTMLButtonElement | null>;
  settingsOpen: boolean;
  toggleSettings: () => void;
  actions: Command[];
  search: (text: string) => void;
}

export function ReaderHeader({ language, path, repository, infoButton, settingsOpen, toggleSettings, actions, search }: HeaderProps) {
  const t = messages[language];
  const label = language === "zh" ? "查找符号或运行命令" : "Find symbols or run a command";
  const launch = () => showCommands(language === "zh", query => {
    const matches = actions.filter(action => action.label.toLowerCase().includes(query.toLowerCase()));
    if (query) matches.unshift({ label: t.browse, detail: query, run: () => search(query) });
    return matches;
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && actions.length && !settingsOpen) {
        event.preventDefault();
        launch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => closeCommands, [path, repository, settingsOpen]);
  return (
    <header className="topbar">
      <strong>{t.appName}</strong>
      <span className="breadcrumb" title={repository ? repository + "/" + (path ?? "") : undefined}>{path}</span>
      <div className="reader-tools">
        <button ref={infoButton} type="button" className="info glyph-icon" onClick={toggleSettings}
          aria-expanded={settingsOpen} aria-label={t.settings} title={t.settings}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d={settingsOpen ? icons.close : icons.info} /></svg>
        </button>
        {!!actions.length && !settingsOpen && <button type="button" className="glyph-icon" onClick={launch}
          title={label + " · Ctrl K"} aria-label={label} aria-keyshortcuts="Control+k Meta+k">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d={icons.search} /></svg>
        </button>}
      </div>
    </header>
  );
}
