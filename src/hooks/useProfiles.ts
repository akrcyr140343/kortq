"use client";

import { useEffect, useState } from "react";
import { subscribeProfiles } from "@/lib/db";
import { type Profile } from "@/lib/types";

const EMPTY_PROFILES: Profile[] = [];

/**
 * Live roster of permanent Profiles, sorted most-frequent-first
 * (visitCount desc, then most recently joined). Subscribes only while
 * `enabled` is true (admin session) so members and locked sessions cost no
 * extra reads. The sort is done here, not in Firestore, to avoid a composite
 * index on a tiny collection.
 */
export function useProfiles(enabled: boolean): Profile[] {
  const [snapshot, setSnapshot] = useState({ enabled, generation: 0, profiles: EMPTY_PROFILES });
  if (snapshot.enabled !== enabled) {
    setSnapshot({ enabled, generation: snapshot.generation + 1, profiles: EMPTY_PROFILES });
  }
  const { generation } = snapshot;

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const unsub = subscribeProfiles((profiles) => {
      if (!active) return;
      const sorted = [...profiles].sort(
        (a, b) => b.visitCount - a.visitCount || b.lastJoinedAt - a.lastJoinedAt,
      );
      setSnapshot((current) =>
        current.generation === generation ? { ...current, profiles: sorted } : current,
      );
    }, (e) => {
      if (!active) return;
      // eslint-disable-next-line no-console
      console.error("[KortQ] Profiles subscription error:", e);
    });
    return () => {
      active = false;
      unsub();
    };
  }, [enabled, generation]);

  return enabled && snapshot.enabled ? snapshot.profiles : EMPTY_PROFILES;
}
