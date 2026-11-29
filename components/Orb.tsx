// Guru's orb: soft colour blobs that drift and swell with the voice (see globals.css).
//   idle = calm, listening = pink-blue and lively, thinking = swirls fast, speaking = bright pulse.
// `innerRef` lets the screen set the CSS variable --lvl from the live audio level (no React re-render needed).

import type { Ref } from "react";

export type OrbState = "idle" | "thinking" | "speaking" | "listening";

export default function Orb({
  state = "idle",
  size = 40,
  innerRef,
}: {
  state?: OrbState;
  size?: number | string; // pixels, or any CSS size like "min(70vw, 300px)"
  innerRef?: Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={innerRef}
      className="orb"
      data-state={state}
      style={{ ["--s" as string]: typeof size === "number" ? `${size}px` : size }}
      aria-hidden="true"
    >
      <div className="orb-breathe">
        <span className="orb-layer a" />
        <span className="orb-layer b" />
        <span className="orb-layer c" />
        <span className="orb-shine" />
      </div>
    </div>
  );
}
