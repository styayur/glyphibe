// SPDX-License-Identifier: MPL-2.0
import type { ApiError, PanelRequest } from "../shared/protocol";

export class RequestError extends Error {
  constructor(readonly info: ApiError) {
    super(info.message);
  }
}

export async function request<T>(message: PanelRequest): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as
    | { ok: true; data: T }
    | { ok: false; error: ApiError }
    | undefined;
  if (!response) throw new RequestError({ code: "network", message: "The service worker did not respond" });
  if (!response.ok) throw new RequestError(response.error);
  return response.data;
}

export function connectPanel(): chrome.runtime.Port {
  return chrome.runtime.connect({ name: "panel" });
}
