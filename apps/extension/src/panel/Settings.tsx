// SPDX-License-Identifier: MPL-2.0
import { useState, type ReactNode } from "react";
import { readableError, type Theme } from "./reader";
import type { AuthStatus, CacheSummary } from "../shared/protocol";
import type { Language } from "../shared/i18n";
import { messages } from "../shared/i18n";
import { Chip, Section } from "./bits";

export interface SettingsProps {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  children: ReactNode;
  auth: AuthStatus | null;
  cache: CacheSummary[] | "loading" | "failed";
  onRetryCache: () => void;
  language: Language;
  version: string;
  busy: boolean;
  error: string | null;
  onLanguage: (language: Language) => void;
  onToken: (token: string) => void;
  onClearToken: () => void;
  onPersistent: (enabled: boolean) => void;
  onDelete: (key: string) => void;
  onPurge: () => void;
}

export function Settings({
  children, theme, onTheme,
  auth,
  cache,
  onRetryCache,
  language,
  version,
  busy,
  error,
  onLanguage,
  onToken,
  onClearToken,
  onPersistent,
  onDelete,
  onPurge,
}: SettingsProps) {
  const t = messages[language];
  const [token, setToken] = useState("");
  return (
    <div className="settings">
      <Section title={t.language}>
        <div className="segmented">
          <button type="button" aria-pressed={language === "en"} className={language === "en" ? "active" : ""} onClick={() => onLanguage("en")}>
            English
          </button>
          <button type="button" aria-pressed={language === "zh"} className={language === "zh" ? "active" : ""} onClick={() => onLanguage("zh")}>
            中文
          </button>
        </div>
      </Section>

      <Section title={t.theme}>
        <select name="theme" aria-label={t.theme} value={theme} onChange={(e) => onTheme(e.target.value as Theme)}>
          <option value="system">{t.system}</option>
          <option value="light">{t.light}</option>
          <option value="dark">{t.dark}</option>
        </select>
      </Section>
      {children}
      <Section title={t.auth} aside={<Chip tone={auth?.tokenSession ? "ok" : "neutral"}>{auth?.tokenSession ? t.authToken : t.authAnonymous}</Chip>}>
        <p className="note">{t.authTokenHelp}</p>
        <form
          className="token-form"
          onSubmit={(event) => {
            event.preventDefault();
            const value = token.trim();
            if (value) {
              onToken(value);
              setToken("");
            }
          }}
        >
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder="github_pat_…"
            onChange={(event) => setToken(event.target.value)}
            aria-label={t.authToken}
          />
          <button type="submit" disabled={busy || !token.trim()}>
            {t.authSave}
          </button>
        </form>
        {(busy || auth?.tokenSession || auth?.retryForget || error === "Session cleanup failed") && (
          <div className="auth-row">
            <span className="account">{auth?.accountLabel}</span>
            <button type="button" className="link" onClick={onClearToken}>
              {t.authClear}
            </button>
          </div>
        )}
        {auth && Object.values(auth.cleanup).includes("pending") &&
          <p role="status" className="note">{language === "zh" ? "正在清理本地数据…" : "Cleaning local data…"}</p>}
        {auth?.retryForget && error !== "Session cleanup failed" &&
          <p role="alert" className="error-text">{readableError("Session cleanup failed", language)}</p>}
        {error && <p role="alert" className="error-text">{readableError(error, language)}</p>}
      </Section>

      <Section title={t.persistentCache}>
        <label className="toggle">
          <input
            type="checkbox"
            disabled={!auth?.tokenSession}
            checked={auth?.persistentCache ?? false}
            onChange={(event) => onPersistent(event.target.checked)}
          />
          <span>{t.persistentRisk}</span>
        </label>
        {auth?.retryDisable && <>
          {error !== "Cache update failed" &&
            <p role="alert" className="error-text">{readableError("Cache update failed", language)}</p>}
          <button type="button" onClick={() => onPersistent(false)}>
            {language === "zh" ? "重试关闭私有缓存" : "Retry disabling private cache"}
          </button>
        </>}
      </Section>

      <Section title={t.cacheTitle} aside={<button type="button" className="link" onClick={onPurge}
        disabled={cache === "loading" || (cache.length === 0 && auth?.cleanup.privateCache === "complete")}>{t.cachePurge}</button>}>
        {cache === "failed" ? (
          <p role="alert" className="error-text">{t.cacheUnknown} <button onClick={onRetryCache}>{t.retry}</button></p>
        ) : cache === "loading" || auth?.cleanup.privateCache === "pending" ? (
          <p role="status" className="note">{t.cacheLoading}</p>
        ) : !auth || auth.cleanup.privateCache === "failed" ? (
          <p role="alert" className="error-text">{t.cacheUnknown}</p>
        ) : cache.length === 0 ? (
          <p className="note">{t.cacheEmpty}</p>
        ) : (
          <ul className="cache">
            {cache.map((entry) => (
              <li key={entry.key}>
                <div>
                  <strong>
                    {entry.visibility === "private" ? t.cachePrivateEntry : entry.owner + "/" + entry.repo}
                  </strong>
                  <span>
                    {entry.visibility === "public" && entry.revision.slice(0, 12) + " · "}{(entry.bytes / 1024).toFixed(0)} KB ·{" "}
                    {entry.visibility === "private" ? t.cachePrivate : t.cachePublic}
                  </span>
                </div>
                <button type="button" className="link" onClick={() => onDelete(entry.key)}>
                  {t.cacheDelete}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title={t.version}>
        <p className="note">
          {t.appName} {version} · {t.license} MPL-2.0
        </p>
        <p className="note">{t.privacy}</p>
      </Section>
    </div>
  );
}
