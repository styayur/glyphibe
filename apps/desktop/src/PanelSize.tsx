// SPDX-License-Identifier: MPL-2.0
import { useState } from "react";

export default function PanelSize({ side, label }: { side: "left" | "right"; label: string }) {
  const [value, setValue] = useState(side === "left" ? 248 : 336);
  const sign = side === "left" ? 1 : -1;
  const min = side === "left" ? 200 : 280;
  const max = side === "left" ? 400 : 520;
  function resize(element: HTMLElement, size: number) {
    const pixels = Math.round(Math.max(min, Math.min(max, size)));
    element.closest("main")?.style.setProperty("--" + side + "-width", pixels + "px");
    setValue(pixels);
  }
  return <div className={"resize " + side} role="separator" aria-orientation="vertical"
    aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max}
    tabIndex={0}
    onDoubleClick={event => resize(event.currentTarget, side === "left" ? 248 : 336)}
    onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
    onPointerMove={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(event.currentTarget, side === "left" ? event.clientX : innerWidth - event.clientX);
      }
    }}
    onKeyDown={event => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        resize(event.currentTarget, value + sign * (event.key === "ArrowLeft" ? -12 : 12));
      }
    }} />;
}
