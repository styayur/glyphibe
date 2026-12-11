// SPDX-License-Identifier: MPL-2.0
// Sender checks for runtime messages. The service worker accepts panel
// requests only from this extension's own pages and context reports only from
// the GitHub content script, so a compromised context cannot reach token or
// cache operations.

export interface SenderIdentity {
  id?: string;
  url?: string;
}

export function isOwnExtension(sender: SenderIdentity, extensionId: string): boolean {
  return sender.id === extensionId;
}

export function isExtensionPage(sender: SenderIdentity, extensionId: string): boolean {
  return isOwnExtension(sender, extensionId) && typeof sender.url === "string" && sender.url.startsWith(`chrome-extension://${extensionId}/`);
}

export function isGitHubContentScript(sender: SenderIdentity, extensionId: string): boolean {
  return isOwnExtension(sender, extensionId) && typeof sender.url === "string" && sender.url.startsWith("https://github.com/");
}
