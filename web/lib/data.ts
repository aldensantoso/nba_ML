"use client";

import { useEffect, useState } from "react";
import type { AppData, Meta, Player, ScheduleGame, Team } from "./types";

let cache: Promise<AppData> | null = null;

async function getJson<T>(name: string): Promise<T> {
  const r = await fetch(`/data/${name}.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`Could not load ${name}.json (${r.status}). Has the pipeline run yet?`);
  return r.json() as Promise<T>;
}

export function loadData(): Promise<AppData> {
  if (!cache) {
    cache = Promise.all([
      getJson<Meta>("meta"), getJson<Player[]>("players"),
      getJson<Team[]>("teams"), getJson<ScheduleGame[]>("schedule"),
    ]).then(([meta, players, teams, schedule]) => ({ meta, players, teams, schedule }));
    cache.catch(() => { cache = null; });
  }
  return cache;
}

export function useAppData(): { data: AppData | null; error: string | null } {
  const [data, setData] = useState<AppData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadData().then((d) => alive && setData(d)).catch((e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, []);
  return { data, error };
}
