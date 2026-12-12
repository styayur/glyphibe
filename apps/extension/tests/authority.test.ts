// SPDX-License-Identifier: MPL-2.0
import { expect, it } from "vitest";
import { SourceAuthority } from "../src/shared/authority";

it("rejects pending private results and writes across credential transitions, including A → B → A", () => {
  const account = new SourceAuthority();
  const a = account.generation;
  expect(() => account.require(a)).not.toThrow();
  account.rotate();
  const b = account.generation;
  expect(() => account.require(a)).toThrow();
  expect(() => account.require(undefined)).toThrow();
  expect(() => account.require(b)).not.toThrow();
  account.rotate();
  expect(() => account.require(a)).toThrow();
  expect(() => account.require(b)).toThrow();
});
