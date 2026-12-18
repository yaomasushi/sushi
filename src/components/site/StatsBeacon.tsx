"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Compte la page vue (statistiques anonymes, sans cookie). Respecte « Ne pas me suivre ». */
export function StatsBeacon() {
  const path = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (navigator.doNotTrack === "1") return;
    const body = JSON.stringify({ p: path, r: first.current ? document.referrer : "" });
    first.current = false;
    try {
      if (!navigator.sendBeacon?.("/api/stats", new Blob([body], { type: "text/plain" }))) {
        fetch("/api/stats", { method: "POST", body, keepalive: true }).catch(() => {});
      }
    } catch { /* statistiques facultatives */ }
  }, [path]);
  return null;
}
