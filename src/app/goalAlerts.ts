"use client";

import { useSyncExternalStore } from "react";
import { readItem, writeItem } from "@/lib/storage";

/* Desktop notifications for the league feed. They come from the open page, not a server, so they work
 * while GafferFPL is open in another tab or behind other windows, and not once it is closed. Phones
 * don't let a page do this (Android refuses, iPhone stops hidden pages), so they aren't offered it. */

const KEY = "gafferfpl:goalAlerts";
const CHANGED = "gaffer:goal-alerts";

export type AlertState = "unsupported" | "blocked" | "off" | "on";

function read(): AlertState {
  if (!("Notification" in window) || !window.matchMedia("(hover: hover) and (pointer: fine)").matches) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && readItem(KEY) === "1" ? "on" : "off";
}

/** Whether to keep checking the scores while the page is hidden. */
export const goalAlertsOn = (): boolean => read() === "on";

function subscribe(cb: () => void) {
  window.addEventListener(CHANGED, cb);
  window.addEventListener("focus", cb); // the permission can be changed in the browser's own settings
  return () => {
    window.removeEventListener(CHANGED, cb);
    window.removeEventListener("focus", cb);
  };
}

export const useGoalAlerts = (): AlertState => useSyncExternalStore(subscribe, read, () => "unsupported");

export async function setGoalAlerts(on: boolean): Promise<void> {
  if (on && Notification.permission === "default") await Notification.requestPermission().catch(() => {});
  writeItem(KEY, on && Notification.permission === "granted" ? "1" : "0");
  window.dispatchEvent(new Event(CHANGED));
  // the first one shows at once, so a computer that silences them is found out now and not at the first goal
  if (on && goalAlertsOn()) notify("Goal alerts are on", "Keep GafferFPL open in a tab and they will show up like this.", "on");
}

export function notify(title: string, body: string, tag: string): void {
  try {
    const n = new Notification(title, { body, tag: `gaffer:${tag}`, icon: "/icon-192.png" });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // some browsers only allow these from a service worker; the banner is still there
  }
}
