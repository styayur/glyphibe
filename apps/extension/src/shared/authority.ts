// SPDX-License-Identifier: MPL-2.0
// A new opaque generation per credential transition invalidates in-flight work,
// including switches away from and back to the same account.
export class SourceAuthority {
  generation = crypto.randomUUID();

  rotate(): void { this.generation = crypto.randomUUID(); }

  require(origin: string | undefined): void {
    if (origin !== this.generation) throw new Error("Source authorization changed");
  }
}
