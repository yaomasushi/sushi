"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardOrder } from "@/lib/orders/board";

/**
 * Commandes en direct par interrogation légère (pas de connexion permanente : sur l'hébergement
 * serverless, un flux ouvert garde une fonction allumée en continu et épuise le quota).
 * Le serveur répond « rien de neuf » sans recharger la liste et indique le rythme : 10 s en service,
 * 10 min hors service ; onglet masqué : 30 s minimum. Liste complète rechargée au moins toutes les 2 min.
 */
export function useLiveOrders(restaurantId: string, opts: { done?: number; onNew?: (o: BoardOrder) => void } = {}) {
  const [orders, setOrders] = useState<BoardOrder[] | null>(null);
  const [connected, setConnected] = useState(false);
  const known = useRef<Set<string> | null>(null);
  const stampRef = useRef<string | null>(null);
  const fullAt = useRef(0);
  const wait = useRef(10);
  const onNew = useRef(opts.onNew);
  onNew.current = opts.onNew;

  const fetchOrders = useCallback(async (force: boolean) => {
    const check = !force && stampRef.current && Date.now() - fullAt.current < 120_000 ? `&check=${encodeURIComponent(stampRef.current)}` : "";
    const res = await fetch(`/api/admin/orders?restaurant=${restaurantId}&done=${opts.done ?? 0}${check}`, { cache: "no-store" });
    if (res.status === 401) {
      window.location.href = "/admin/connexion";
      return;
    }
    if (!res.ok) throw new Error(String(res.status));
    const data = (await res.json()) as { orders?: BoardOrder[]; changed?: boolean; stamp?: string; wait?: number };
    if (typeof data.wait === "number") wait.current = data.wait;
    if (data.stamp) stampRef.current = data.stamp;
    setConnected(true);
    if (!data.orders) return;
    fullAt.current = Date.now();
    // Nouvelle commande = jamais vue sur cet écran, « Nouvelle » ou acceptée automatiquement (« En préparation » compris).
    if (known.current) {
      for (const o of data.orders) if (["NEW", "ACCEPTED", "PREPARING"].includes(o.status) && !known.current.has(o.id)) onNew.current?.(o);
    }
    known.current = new Set(data.orders.map((o) => o.id));
    setOrders(data.orders);
  }, [restaurantId, opts.done]);

  const reload = useCallback(() => fetchOrders(true), [fetchOrders]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    let busy = false;
    const tick = async (force: boolean) => {
      if (busy) return;
      busy = true;
      try { await fetchOrders(force); } catch { setConnected(false); } finally { busy = false; }
      if (stopped) return;
      clearTimeout(timer);
      const s = document.hidden ? Math.max(30, wait.current) : wait.current;
      timer = setTimeout(() => tick(false), s * 1000);
    };
    void tick(true);
    // Retour sur l'onglet : vérification immédiate.
    const onVisible = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      void tick(false);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [fetchOrders]);

  return { orders, connected, reload };
}

/** Sonnerie générée (pas de fichier audio) : trois bips, répétée tant que non acquittée. */
export function useChime() {
  const ctx = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(false);
  const on = useRef(false);
  const enable = () => {
    ctx.current ??= new AudioContext();
    void ctx.current.resume();
    on.current = true;
    setEnabled(true);
  };
  /** Couper le son (la sonnerie s'arrête, y compris les rappels en attente). */
  const disable = () => {
    on.current = false;
    setEnabled(false);
  };
  const play = useCallback(() => {
    const ac = ctx.current;
    if (!ac || !on.current) return;
    [0, 0.25, 0.5].forEach((t, i) => {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.frequency.value = i === 2 ? 1320 : 880;
      gain.gain.setValueAtTime(0.0001, ac.currentTime + t);
      gain.gain.exponentialRampToValueAtTime(0.5, ac.currentTime + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.22);
      osc.connect(gain).connect(ac.destination);
      osc.start(ac.currentTime + t);
      osc.stop(ac.currentTime + t + 0.25);
    });
  }, []);
  return { enabled, enable, disable, play };
}

/** Préférence locale à l'appareil (son, impression automatique…). */
export function useDevicePref<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) setValue(JSON.parse(raw) as T);
    } catch { /* préférence indisponible */ }
  }, [key]);
  return [value, (v: T) => {
    setValue(v);
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignoré */ }
  }];
}

/** Impression navigateur d'un ticket via une iframe invisible (aucun onglet ouvert). */
export function printTicket(orderId: string, opts: { paper: string; copies: number }) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  frame.src = `/admin/commandes/${orderId}/ticket?papier=${opts.paper}&copies=${opts.copies}&auto=1`;
  document.body.appendChild(frame);
  setTimeout(() => frame.remove(), 60_000);
}
