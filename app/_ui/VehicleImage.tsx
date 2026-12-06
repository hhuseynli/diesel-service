"use client";

import { useEffect, useRef, useState } from "react";
import { vehicleKind } from "@/lib/vehicles/kind";
import { Icon } from "./Icon";

// A vehicle's picture (plan 04e, V2, V3): the workshop's own picture of the model, a
// provider's picture, the make's logo or, failing all, a truck or car icon. The box has a
// fixed size and a neutral background while it loads, so nothing on the screen shifts.
// The picture is decorative: the text or the accessible name beside it names the vehicle.

/** Box sizes in px, and the width asked of the server (rounded up to its own steps). */
const SIZES = {
  card: { width: 48, height: 30, ask: 200, icon: 22 },
  tile: { width: 72, height: 46, ask: 200, icon: 28 },
  panel: { width: 96, height: 72, ask: 200, icon: 36 },
  hero: { width: 0, height: 0, ask: 800, icon: 72 },
} as const;

export type VehicleImageSize = keyof typeof SIZES;

/** The route the picture comes from; no make means there is nothing to ask. */
export function vehicleImageSrc(
  make: string | null,
  model: string | null,
  year: number | null,
  width: number,
): string | null {
  if (!make?.trim()) return null;
  const q = new URLSearchParams({ make: make.trim() });
  if (model?.trim()) q.set("model", model.trim());
  if (year) q.set("year", String(year));
  q.set("w", String(width));
  return `/vehicle-image?${q}`;
}

export function VehicleImage({
  make,
  model,
  year,
  size,
  className,
}: {
  make: string | null;
  model: string | null;
  year: number | null;
  size: VehicleImageSize;
  className?: string;
}) {
  const s = SIZES[size];
  const src = vehicleImageSrc(make, model, year, s.ask);
  const [state, setState] = useState<{ src: string | null; is: "loading" | "image" | "icon" }>({
    src,
    is: src ? "loading" : "icon",
  });
  const img = useRef<HTMLImageElement>(null);
  // A new vehicle in the same box starts over (the board reuses cards' boxes).
  const current = state.src === src ? state.is : src ? "loading" : "icon";
  if (state.src !== src) setState({ src, is: current });

  // An image that finished before React hydrated fired its events unheard.
  useEffect(() => {
    const el = img.current;
    if (!el || !el.complete) return;
    setState({ src, is: el.naturalWidth > 0 ? "image" : "icon" });
  }, [src]);

  const box = size === "hero" ? undefined : { width: s.width, height: s.height, minWidth: s.width };
  return (
    <span
      className={`vimg vimg-${size}${className ? ` ${className}` : ""}`}
      style={box}
      data-testid="vehicle-image"
      data-state={current}
      aria-hidden="true"
    >
      {current === "icon" ? (
        <Icon name={vehicleKind(make, model)} size={s.icon} stroke={1.6} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- our own route, which redirects
        <img
          ref={img}
          src={src!}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setState({ src, is: "image" })}
          onError={() => setState({ src, is: "icon" })}
        />
      )}
    </span>
  );
}
