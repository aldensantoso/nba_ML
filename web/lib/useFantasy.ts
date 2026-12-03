"use client";

import { useMemo } from "react";
import { indexPlayers, viewPlayer, type PlayerIndex, type PlayerView } from "./analysis";
import { useAppData } from "./data";
import { addDays, endOfWeek, etToday } from "./dates";
import { useLeague, type LeagueState } from "./league";
import type { AppData } from "./types";
import { startDay } from "@/components/ui";

export interface Fantasy {
  data: AppData | null;
  error: string | null;
  lg: LeagueState;
  start: string;
  end: string;
  views: PlayerView[];
  byId: Map<number, PlayerView>;
  index: PlayerIndex | null;
}

/** Data + league + per-player numbers under the league's scoring, for the current fantasy week. */
export function useFantasy(): Fantasy {
  const { data, error } = useAppData();
  const lg = useLeague(data?.meta ?? null);
  return useMemo(() => {
    if (!data) {
      return { data, error, lg, start: etToday(), end: etToday(), views: [], byId: new Map(), index: null };
    }
    const start = startDay(data.meta);
    let end = endOfWeek(start);
    if (lg.league?.weekEndOffset != null && !data.meta.sources?.mode) {
      const e = addDays(etToday(), lg.league.weekEndOffset);
      if (e >= start) end = e;
    }
    const views = data.players.map((p) => viewPlayer(p, data.meta, lg.scoring, { start, end }));
    const byId = new Map(views.map((v) => [v.p.id, v]));
    return { data, error, lg, start, end, views, byId, index: indexPlayers(data.players) };
  }, [data, error, lg]);
}
