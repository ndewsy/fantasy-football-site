"use client";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase";
import NavBar from "@/app/components/NavBar";
import PageTitle from "@/app/components/PageTitle";
import PillToggle from "@/app/components/PillToggle";
import PlayerHeadshot from "@/app/components/PlayerHeadshot";
import PromoPrice from "@/app/components/PromoPrice";
import { isPromoActive } from "@/lib/promo";
import { anton } from "@/lib/fonts";
import ConsensusMovementWidget from "@/app/components/ConsensusMovementWidget";
import CreatorAvatar from "@/app/components/CreatorAvatar";
import { teamColors } from "@/lib/teamColors";
import { DST_FORMAT, KICKER_FORMAT } from "@/lib/dstKickerFormats";
import { getViewMode } from "@/lib/viewMode";
import { getCurrentWeekFromGames, getTuesdayResetWeek } from "@/lib/currentWeek";
import { MATCHUP_TIER_CLASSES } from "@/lib/matchupStrength";
import { expandIds, normalizeName, computeConsensus } from "@/lib/rankingsHelpers";
import PlayerCardModal from "@/app/components/PlayerCardModal";

// Archived from public view for the rest of the season (replaced below by
// Weekly + ROS) — data and creator editing tools are untouched, just not
// linked from FORMAT_TABS or shown in PlayerCardModal's format comparison,
// so bringing them back later is just re-adding them to both.
const ARCHIVED_FORMATS = ["Redraft 1QB", "Redraft SF", "Dynasty 1QB", "Dynasty SF"];
// The standalone "DST/K" tab is archived the same way — its render branch,
// data and creator editor are untouched (DST/K stay ranked inside Weekly
// Rankings), so bringing it back is just re-adding "DST/K" here.
const FORMAT_TABS = ["Weekly Rankings", "ROS"];
const WEEKLY_POSITIONS = [
  { id: "QB", label: "QB" },
  { id: "RB", label: "RB" },
  { id: "WR", label: "WR" },
  { id: "TE", label: "TE" },
  { id: "DST", label: "DST" },
  { id: "K", label: "K" },
];
const ROS_POSITIONS = [
  { id: "QB", label: "QB" },
  { id: "RB", label: "RB" },
  { id: "WR", label: "WR" },
  { id: "TE", label: "TE" },
];

const CREATORS = [
  { id: "rookierager", name: "RookieRager", short: "RookieRager" },
  { id: "ffhuddle", name: "FantasyFootballHuddle", short: "FFHuddle" },
  { id: "coming-soon-3", name: "Coming Soon", comingSoon: true },
  { id: "coming-soon-4", name: "Coming Soon", comingSoon: true },
];

const ACTIVE_CREATORS = CREATORS.filter(c => !c.comingSoon);

// Mobile-only compact badge for creator rank columns — desktop keeps the
// full "RookieRager"/"FFHuddle" header text via c.short.
const CREATOR_MOBILE_BADGE = {
  rookierager: { label: "RR", className: "bg-orange-100 text-orange-700" },
  ffhuddle: { label: "FFH", className: "bg-blue-100 text-blue-700" },
};

const posColors = {
  WR: "bg-blue-100 text-blue-700",
  RB: "bg-green-100 text-green-700",
  QB: "bg-red-100 text-red-700",
  TE: "bg-amber-100 text-amber-700",
  DST: "bg-purple-100 text-purple-700",
  K: "bg-teal-100 text-teal-700",
};

const FREE_ROWS = 12;
const DEFAULT_TIERS = [1, 13, 25, 37, 49, 61, 73, 85, 97, 109, 121, 151];

function formatUpdatedAt(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  const diffDays = Math.floor((Date.now() - date.getTime()) / 86400000);
  if (diffDays === 0) return "Updated today";
  if (diffDays === 1) return "Updated yesterday";
  if (diffDays < 7) return `Updated ${diffDays} days ago`;
  return `Updated ${date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

function getTierNumber(rank, tiers) {
  for (let i = tiers.length - 1; i >= 0; i--) {
    if (rank >= tiers[i]) return i + 1;
  }
  return 1;
}


// Mobile-only display abbreviation — never touches the underlying player data,
// just how the name renders in the narrow table row. "Jahmyr Gibbs" -> "J. Gibbs".
function abbreviateFirstName(name) {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return name;
  return `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}

// Mobile-only display abbreviation for format tab labels — desktop keeps the
// full "Redraft 1QB" etc. via a separate span.
function abbreviateFormat(fmt) {
  return fmt.replace("Redraft", "RD").replace("Dynasty", "DYN");
}

export default function Home() {
  const promoActive = isPromoActive();
  // Weekly Rankings is the front-page default now — its own render branch
  // sets activeCreator to "rookierager" on click (see handleFormatChange),
  // so the initial state needs to match that for the risk-rating integration
  // and page_view logging to be correct on a fresh, un-clicked page load too.
  const [activeFormat, setActiveFormat] = useState("Weekly Rankings");
  const [dstkSubTab, setDstkSubTab] = useState(DST_FORMAT);
  const effectiveFormat = activeFormat === "DST/K" ? dstkSubTab : activeFormat;
  const [activeCreator, setActiveCreator] = useState("rookierager");
  const [rankingsCache, setRankingsCache] = useState({});
  const [rankingsLoading, setRankingsLoading] = useState(false);
  const [user, setUser] = useState(null);
  const [rawIsSubscribed, setRawIsSubscribed] = useState(false);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [playerPool, setPlayerPool] = useState([]);
  const [poolLoaded, setPoolLoaded] = useState(false);
  const [realIsDashboardUser, setRealIsDashboardUser] = useState(false);
  const [viewMode, setViewModeState] = useState("real");
  const [isAdmin, setIsAdmin] = useState(false);
  const [myCreatorId, setMyCreatorId] = useState(null);
  const [riskRatings, setRiskRatings] = useState({}); // { [playerId]: { [creatorId]: rating } }
  const [weeklyRankingsData, setWeeklyRankingsData] = useState({}); // { [creatorId]: { weeks: {...} } }
  const [weeklyWeek, setWeeklyWeek] = useState(null);
  const [weeklyPosition, setWeeklyPosition] = useState("QB");
  const [weeklyCreatorProfiles, setWeeklyCreatorProfiles] = useState({}); // { [creatorId]: { logo_url } }
  const [weeklySeasonGames, setWeeklySeasonGames] = useState([]);
  const [weeklyCurrentNflWeek, setWeeklyCurrentNflWeek] = useState(1);
  const [weeklyMatchupTiers, setWeeklyMatchupTiers] = useState({});
  const [weeklyProjected, setWeeklyProjected] = useState({}); // player_id -> Sleeper PPR projection for weeklyWeek
  const [rosRankingsData, setRosRankingsData] = useState({}); // { [creatorId]: { positions, tiers, note } }
  const [rosPosition, setRosPosition] = useState("QB");
  const [showCreatorColumns, setShowCreatorColumns] = useState(true);
  const [search, setSearch] = useState("");
  const [posFilter, setPosFilter] = useState("All");
  const [teamFilter, setTeamFilter] = useState("All");
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [playerModalOpen, setPlayerModalOpen] = useState(false);
  const [riskSaveStatus, setRiskSaveStatus] = useState(null); // { playerId, status: "saving" | "saved" | "error" }
  const riskSaveSeqRef = useRef(0);
  const [tiersCache, setTiersCache] = useState({});
  const [updatedAtCache, setUpdatedAtCache] = useState({});
  const [lockedCache, setLockedCache] = useState({});
  const [breakRankCache, setBreakRankCache] = useState({});
  const [movementCache, setMovementCache] = useState({});
  const rankingsRef = useRef(null);
  const [showScrollTop, setShowScrollTop] = useState(false);

  useEffect(() => {
    function onScroll() { setShowScrollTop(window.scrollY > 400); }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    async function loadPool() {
      const supabase = createClient();
      // Supabase caps an unpaginated select at 1000 rows — the players table
      // crossed that threshold once DST/K rows were added, so this has to
      // page through in batches or the tail of the pool silently vanishes.
      const PAGE = 1000;
      const data = [];
      for (let from = 0; ; from += PAGE) {
        const { data: batch } = await supabase
          .from("players")
          .select("id, name, position, team, sleeper_id, espn_id, height_inches, weight_lbs, age, percent_rostered")
          .order("adp_rank", { nullsFirst: false })
          .order("id")
          .range(from, from + PAGE - 1);
        data.push(...(batch || []));
        if (!batch || batch.length < PAGE) break;
      }
      setPlayerPool(data.map(p => ({ id: p.id, name: p.name, pos: p.position, team: p.team || "FA", sleeper_id: p.sleeper_id, espn_id: p.espn_id, height_inches: p.height_inches, weight_lbs: p.weight_lbs, age: p.age, percent_rostered: p.percent_rostered })));
      setPoolLoaded(true);
    }
    loadPool();
  }, []);

  useEffect(() => {
    fetch("/api/players/risk-ratings")
      .then((r) => (r.ok ? r.json() : { ratings: [] }))
      .then(({ ratings }) => {
        const map = {};
        for (const r of ratings || []) {
          (map[r.player_id] ??= {})[r.creator_id] = r.risk_rating;
        }
        setRiskRatings(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    async function loadWeekly() {
      const supabase = createClient();
      const creatorIds = ACTIVE_CREATORS.map((c) => c.id);
      const [weeklyResults, rosResults, gamesResult, profilesResult, matchupStrengthResult] = await Promise.all([
        Promise.all(creatorIds.map((id) =>
          fetch(`/api/weekly-rankings?creator_id=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : { weeks: {} })).catch(() => ({ weeks: {} }))
        )),
        Promise.all(creatorIds.map((id) =>
          fetch(`/api/ros-rankings?creator_id=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : { positions: {} })).catch(() => ({ positions: {} }))
        )),
        supabase.from("season_games").select("week, status, kickoff_at, home_team, away_team").order("kickoff_at", { ascending: true }),
        supabase.from("profiles").select("creator_id, logo_url").in("creator_id", creatorIds).eq("is_creator", true),
        fetch("/api/matchup-strength").then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      const dataByCreator = Object.fromEntries(creatorIds.map((id, i) => [id, weeklyResults[i]]));
      setWeeklyRankingsData(dataByCreator);
      setRosRankingsData(Object.fromEntries(creatorIds.map((id, i) => [id, rosResults[i]])));
      setWeeklyCreatorProfiles(Object.fromEntries((profilesResult.data || []).map((p) => [p.creator_id, p])));
      setWeeklySeasonGames(gamesResult.data || []);
      setWeeklyMatchupTiers(matchupStrengthResult?.tiers || {});

      const currentWeek = getCurrentWeekFromGames(gamesResult.data || []);
      setWeeklyCurrentNflWeek(currentWeek);
      // The displayed week is always the current one by the same Tuesday-
      // morning reset as the Matchups tab and Next Game (lib/currentWeek.js)
      // — not "whichever week was last published". A creator's rankings for
      // the old week disappear the moment the calendar rolls over, even if
      // they haven't published anything for the new one yet (see the
      // "Rankings coming soon" empty state below); this recomputes on every
      // load, so it's a standing weekly process rather than something that
      // needs manual upkeep each Tuesday.
      setWeeklyWeek(getTuesdayResetWeek(gamesResult.data || []));
    }
    loadWeekly();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sleeper's PPR projections for the displayed week, shown on each
  // Weekly Rankings row — same source as the creator editor's defaults.
  useEffect(() => {
    if (!weeklyWeek) return;
    fetch(`/api/weekly-projections?week=${weeklyWeek}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setWeeklyProjected(d?.projected || {}))
      .catch(() => setWeeklyProjected({}));
  }, [weeklyWeek]);

  useEffect(() => {
    async function loadAuth() {
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      setUser(user);
      if (user) {
        const [{ data: sub }, { data: prof }] = await Promise.all([
          supabase.from("subscriptions").select("status").eq("user_id", user.id).eq("status", "active").maybeSingle(),
          supabase.from("profiles").select("role, is_creator, creator_id").eq("id", user.id).maybeSingle(),
        ]);
        setRawIsSubscribed(!!sub);
        setRealIsDashboardUser(!!(prof && (prof.role === "admin" || prof.is_creator)));
        setIsAdmin(prof?.role === "admin");
        setMyCreatorId(prof?.creator_id || null);
        setViewModeState(getViewMode());
      }
      setAuthLoaded(true);
    }
    loadAuth();
  }, []);

  // Simulated preview for staff (see lib/viewMode.js) — a non-staff user's
  // view_mode cookie is ignored since effectiveViewMode only reads it when
  // realIsDashboardUser (the server-verified profiles lookup) is true.
  const effectiveViewMode = realIsDashboardUser ? viewMode : "real";
  const isDashboardUser = effectiveViewMode === "real" ? realIsDashboardUser : false;
  const isSubscribed = effectiveViewMode === "subscriber" ? true : effectiveViewMode === "free" ? false : rawIsSubscribed;

  // Logs a page view for a creator's tab — called only from the actual
  // click/select handlers below, not a useEffect on activeCreator. That
  // used to fire on *any* change to activeCreator, including the initial
  // "ffhuddle" default state and the Weekly Rankings tab's internal reuse
  // of activeCreator (format === "Weekly Rankings" forces it to "ffhuddle"
  // regardless of what the visitor actually picked) — both inflated
  // FFHuddle's page-view count with visits that were never a real choice.
  function trackCreatorPageView(creatorId) {
    if (creatorId === "consensus") return;
    const supabase = createClient();
    supabase.from("events").insert({
      event_type: "page_view",
      creator_id: creatorId,
      user_id: user?.id ?? null,
    }).then(() => {}).catch(() => {});
  }

  useEffect(() => {
    // Weekly Rankings and ROS each have their own data source (see the
    // weekly-rankings/ros-rankings effect below) — neither is a real season
    // format, so there's nothing for /api/rankings to fetch here.
    if (activeFormat === "Weekly Rankings" || activeFormat === "ROS") return;

    const cachedFormat = rankingsCache[effectiveFormat];

    if (activeCreator === "consensus") {
      // need all active creators — skip only if every one is already cached
      if (cachedFormat && ACTIVE_CREATORS.every(c => cachedFormat[c.id] !== undefined)) return;
    } else {
      // Don't skip for individual creators — break_rank can change from the dashboard
      // and the stale cache would hide it until the user hard-refreshes.
    }

    setRankingsLoading(true);
    async function fetchRankings() {
      try {
        if (activeCreator === "consensus") {
          const res = await fetch(`/api/rankings?format=${encodeURIComponent(effectiveFormat)}`);
          const { rankings } = await res.json();
          const formatMap = {};
          const updatedAtMap = {};
          const lockedMap = {};
          for (const row of (rankings || [])) {
            formatMap[row.creator_id] = row.players || [];
            if (row.updated_at) updatedAtMap[row.creator_id] = row.updated_at;
            lockedMap[row.creator_id] = row.locked || false;
          }
          setRankingsCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), ...formatMap },
          }));
          setUpdatedAtCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), ...updatedAtMap },
          }));
          setLockedCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), ...lockedMap },
          }));
          fetch(`/api/rankings/movement?format=${encodeURIComponent(effectiveFormat)}`)
            .then(r => r.ok ? r.json() : null)
            .then(data => {
              if (data?.movement) setMovementCache(prev => ({ ...prev, [effectiveFormat]: { ...(prev[effectiveFormat] || {}), consensus: data.movement } }));
            })
            .catch(() => {});
        } else {
          const res = await fetch(
            `/api/rankings?creator_id=${encodeURIComponent(activeCreator)}&format=${encodeURIComponent(effectiveFormat)}`
          );
          const { players, tiers, updatedAt, locked, break_rank } = await res.json();
          setRankingsCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: players || [] },
          }));
          if (tiers && tiers.length > 0) {
            setTiersCache(prev => ({
              ...prev,
              [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: tiers },
            }));
          }
          if (updatedAt) {
            setUpdatedAtCache(prev => ({
              ...prev,
              [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: updatedAt },
            }));
          }
          setLockedCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: locked || false },
          }));
          setBreakRankCache(prev => ({
            ...prev,
            [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: break_rank ?? null },
          }));
          fetch(`/api/rankings/movement?creator_id=${encodeURIComponent(activeCreator)}&format=${encodeURIComponent(effectiveFormat)}`)
            .then(r => r.ok ? r.json() : null)
            .then(data => {
              if (data?.movement) setMovementCache(prev => ({ ...prev, [effectiveFormat]: { ...(prev[effectiveFormat] || {}), [activeCreator]: data.movement } }));
            })
            .catch(() => {});
        }
      } catch (err) {
        console.error("Failed to fetch rankings:", err);
      }
      setRankingsLoading(false);
    }
    fetchRankings();
  }, [effectiveFormat, activeCreator, activeFormat]);

  function handleFormatChange(format) {
    setActiveFormat(format);
    // Weekly Rankings/ROS have no Consensus concept — default to
    // rookierager so the existing per-creator risk-rating logic
    // (canEditRisk, displayedRisk, etc.) works correctly with zero
    // special-casing for weekly/ROS-ranked players.
    setActiveCreator((format === "Weekly Rankings" || format === "ROS") ? "rookierager" : "consensus");
    if (format === "DST/K") setDstkSubTab(DST_FORMAT);
    if (format === "Weekly Rankings") setWeeklyPosition("QB");
    if (format === "ROS") setRosPosition("QB");
  }

  // Switches which creator's weekly rankings are shown — reuses activeCreator
  // (same state season-rankings/risk-rating logic already keys off) so the
  // risk-rating integration stays correct with no extra plumbing.
  function handleWeeklyCreatorChange(creatorId) {
    setActiveCreator(creatorId);
    trackCreatorPageView(creatorId);
    // weeklyWeek is calendar-driven (the current week), not per-creator, so
    // switching creators doesn't need to touch it — it's already correct.
  }

  const formatData = rankingsCache[effectiveFormat];
  const rankingsFetched = formatData !== undefined;
  const stillLoading = rankingsLoading || !rankingsFetched || !poolLoaded || !authLoaded;

  const lockedForFormat = lockedCache[effectiveFormat] || {};
  // Individual creator tab locked for this viewer (admins/creators bypass)
  const isCreatorLocked = activeCreator !== "consensus" && !isDashboardUser && !!lockedForFormat[activeCreator];

  // Risk rating: each creator has their own rating, shown only on their tab;
  // Consensus averages across whichever creators have rated the player.
  const isConsensusTab = activeCreator === "consensus";
  const creatorRatings = selectedPlayer
    ? Object.fromEntries(
        ACTIVE_CREATORS
          .map((c) => [c.id, riskRatings[selectedPlayer.id]?.[c.id]])
          .filter(([, v]) => v != null)
      )
    : {};
  const ratedValues = Object.values(creatorRatings);
  const consensusAvg = ratedValues.length > 0
    ? Math.round((ratedValues.reduce((a, b) => a + b, 0) / ratedValues.length) * 10) / 10
    : null;
  const displayedRisk = isConsensusTab
    ? consensusAvg
    : (selectedPlayer ? riskRatings[selectedPlayer.id]?.[activeCreator] ?? null : null);
  const canEditRisk = isDashboardUser && !isConsensusTab && (isAdmin || myCreatorId === activeCreator);

  // Only the current calendar week is ever shown publicly — see
  // getTuesdayResetWeek above. Older weeks stay in weeklyRankingsData
  // (still fetched, e.g. for admin/creator tooling) but are archived out of
  // this toggle the moment the week turns over, whether or not the creator
  // has published anything for the new one yet.
  const weeklyWeeks = weeklyWeek ? [weeklyWeek] : [];
  const weeklyRows = weeklyWeek ? (weeklyRankingsData[activeCreator]?.weeks?.[String(weeklyWeek)]?.[weeklyPosition] || []) : [];
  const weeklyTiers = weeklyWeek ? (weeklyRankingsData[activeCreator]?.tiers?.[String(weeklyWeek)]?.[weeklyPosition] || []) : [];
  const weeklyNote = weeklyWeek ? (weeklyRankingsData[activeCreator]?.notes?.[String(weeklyWeek)] || "") : "";
  // Site consensus top 5 per position for the displayed week — average rank
  // across every creator who's published that position. A player missing
  // from a creator's list counts as one spot past the end of it, so being
  // ranked by only one creator can't vault someone over a unanimous pick.
  const weeklyConsensusTop = useMemo(() => {
    const result = {};
    if (!weeklyWeek) return result;
    for (const { id: pos } of WEEKLY_POSITIONS) {
      const lists = ACTIVE_CREATORS
        .map((c) => weeklyRankingsData[c.id]?.weeks?.[String(weeklyWeek)]?.[pos] || [])
        .filter((list) => list.length > 0);
      const rowsById = new Map();
      for (const list of lists) for (const row of list) if (!rowsById.has(row.player_id)) rowsById.set(row.player_id, row);
      const rankMaps = lists.map((list) => new Map(list.map((row, i) => [row.player_id, i + 1])));
      result[pos] = [...rowsById.values()]
        .map((row) => {
          const total = rankMaps.reduce((sum, ranks, i) => sum + (ranks.get(row.player_id) ?? lists[i].length + 1), 0);
          return { row, avgRank: total / lists.length };
        })
        .sort((a, b) => a.avgRank - b.avgRank)
        .slice(0, 5);
    }
    return result;
  }, [weeklyRankingsData, weeklyWeek]);
  // ROS has no week to archive by — it's just whatever the creator has
  // currently ranked for this position.
  const rosRows = rosRankingsData[activeCreator]?.positions?.[rosPosition] || [];
  const rosTiers = rosRankingsData[activeCreator]?.tiers?.[rosPosition] || [];
  const rosNote = rosRankingsData[activeCreator]?.note || "";
  // Creator has locked their ROS list for editing — hide it from visitors
  // (dashboard users still see it), same as the format lock above.
  const isRosLocked = !isDashboardUser && !!rosRankingsData[activeCreator]?.locked;
  // team -> { opponent, homeAway } for whichever week is selected — BYE if
  // a team has no game that week.
  const weeklyMatchups = useMemo(() => Object.fromEntries(
    weeklySeasonGames
      .filter((g) => g.week === weeklyWeek)
      .flatMap((g) => [
        [g.home_team, { opponent: g.away_team, homeAway: "home" }],
        [g.away_team, { opponent: g.home_team, homeAway: "away" }],
      ])
  ), [weeklySeasonGames, weeklyWeek]);

  // Expand integer ID arrays at render time — playerPool is guaranteed loaded here
  // (stillLoading includes !poolLoaded, so !stillLoading means pool is ready).
  const byId = useMemo(
    () => (!stillLoading ? Object.fromEntries(playerPool.map(p => [p.id, p])) : {}),
    [stillLoading, playerPool]
  );
  // Independent of stillLoading (which is tied to the tiered-rankings fetch,
  // not the player pool) — Weekly Rankings rows need this filled in as soon
  // as the pool itself has loaded, regardless of what else is still loading.
  const weeklyPoolById = useMemo(
    () => Object.fromEntries(playerPool.map(p => [p.id, p])),
    [playerPool]
  );
  const expandedFormatData = useMemo(
    () => (!stillLoading && formatData
      ? Object.fromEntries(Object.entries(formatData).map(([cid, arr]) => [cid, expandIds(arr, byId)]))
      : {}),
    [stillLoading, formatData, byId]
  );

  const { displayPlayers, hasData } = useMemo(() => {
    let displayPlayers = null;
    let hasData = false;
    if (!stillLoading) {
      if (activeCreator === "consensus") {
        // Exclude locked creators from consensus so WIP edits don't skew the average
        const unlockedFormatData = Object.fromEntries(
          Object.entries(expandedFormatData).filter(([cid]) => !lockedForFormat[cid])
        );
        const consensus = computeConsensus(unlockedFormatData);
        if (consensus && consensus.length > 0) {
          displayPlayers = consensus;
          hasData = true;
        } else if (playerPool.length > 0) {
          displayPlayers = playerPool;
          hasData = true;
        }
      } else {
        const creatorMeta = CREATORS.find(c => c.id === activeCreator);
        if (!creatorMeta?.comingSoon) {
          displayPlayers = expandedFormatData[activeCreator] ?? null;
          hasData = displayPlayers !== null;
        }
      }
    }
    return { displayPlayers, hasData };
  }, [stillLoading, activeCreator, expandedFormatData, lockedForFormat, playerPool]);

  useEffect(() => {
    document.body.style.overflow = playerModalOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [playerModalOpen]);

  // Each creator sets their own risk rating for a player, only editable from
  // their own tab (see canEditRisk); everyone else sees the read-only version
  // (gated in the JSX below). onChange (fires continuously while dragging)
  // only updates local state for instant visual feedback; the actual
  // autosave commits on release/blur so we don't fire a PATCH per pixel of
  // drag or risk two in-flight saves resolving out of order and clobbering a
  // newer value with a stale one.
  function updateRiskRatingLocal(playerId, creatorId, value) {
    setRiskRatings(prev => {
      const playerMap = { ...(prev[playerId] || {}) };
      if (value == null) delete playerMap[creatorId];
      else playerMap[creatorId] = value;
      return { ...prev, [playerId]: playerMap };
    });
  }

  async function commitRiskRating(playerId, creatorId, value) {
    const seq = ++riskSaveSeqRef.current;
    setRiskSaveStatus({ playerId, status: "saving" });
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/players/risk-ratings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}` },
        body: JSON.stringify({ creator_id: creatorId, player_id: playerId, risk_rating: value }),
      });
      if (!res.ok) throw new Error("save failed");
      if (seq === riskSaveSeqRef.current) setRiskSaveStatus({ playerId, status: "saved" });
    } catch {
      if (seq === riskSaveSeqRef.current) setRiskSaveStatus({ playerId, status: "error" });
    }
  }

  function clearRiskRating(playerId, creatorId) {
    updateRiskRatingLocal(playerId, creatorId, null);
    commitRiskRating(playerId, creatorId, null);
  }

  // The modal's own data (season stats, waiver mentions, rankings-by-format)
  // loads inside PlayerCardModal itself, keyed off the player/open props —
  // keeping that fetch-and-setState cycle out of this component means it
  // doesn't force a re-render of the whole (large) rankings page each time
  // those requests resolve, which was producing a visible stutter partway
  // through the modal's open animation.
  function openPlayerModal(player) {
    if (activeCreator !== "consensus") {
      const supabase = createClient();
      supabase.from("events").insert({
        event_type: "player_click",
        creator_id: activeCreator,
        player_id: player.name,
        user_id: user?.id ?? null,
      }).then(() => {}).catch(() => {});
    }
    setSelectedPlayer(player);
    setPlayerModalOpen(true);
  }

  function scrollToRankings() {
    rankingsRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  const unlocked = authLoaded && !!user && (isSubscribed || isDashboardUser);

  const teamOptions = displayPlayers
    ? ["All", ...Array.from(new Set(displayPlayers.map(p => p.team).filter(Boolean))).sort()]
    : ["All"];

  // On the DST/K tab, the DST/Kickers sub-tab IS the position filter — the
  // QB/RB/WR/TE pill row is hidden there (see JSX below).
  // dstkSubTab holds the *format* string ("DST"/"Kickers"), but rows are
  // filtered by *position code* — "DST" happens to match both, "Kickers"
  // does not (kickers are position "K"), so it needs translating here.
  const effectivePosFilter = activeFormat === "DST/K" ? (dstkSubTab === KICKER_FORMAT ? "K" : dstkSubTab) : posFilter;

  const filteredPlayers = useMemo(() => {
    let players = displayPlayers;
    if (players && search.trim()) {
      players = players.filter(p => p.name.toLowerCase().includes(search.toLowerCase().trim()));
    }
    if (players && effectivePosFilter !== "All") {
      players = players.filter(p => p.pos === effectivePosFilter);
    }
    if (players && teamFilter !== "All") {
      players = players.filter(p => p.team === teamFilter);
    }
    return players;
  }, [displayPlayers, search, effectivePosFilter, teamFilter]);

  const lockedCount = filteredPlayers ? Math.max(0, filteredPlayers.length - FREE_ROWS) : 0;
  const activeTiers = activeCreator === "consensus"
    ? DEFAULT_TIERS
    : (tiersCache[effectiveFormat]?.[activeCreator] || DEFAULT_TIERS);
  const noFilters = !search.trim() && effectivePosFilter === "All" && teamFilter === "All";

  const displayPosRanks = useMemo(() => {
    const ranks = {};
    if (displayPlayers) {
      const posCount = {};
      for (const player of displayPlayers) {
        posCount[player.pos] = (posCount[player.pos] || 0) + 1;
        ranks[player.name] = `${player.pos}${posCount[player.pos]}`;
      }
    }
    return ranks;
  }, [displayPlayers]);

  // Break rank only applies on individual creator tabs (not consensus)
  const breakRankForCreator = activeCreator !== "consensus"
    ? (breakRankCache[effectiveFormat]?.[activeCreator] ?? null)
    : null;

  // Map player name → 1-indexed position in the full unfiltered displayPlayers list
  const displayRankByName = useMemo(() => {
    const ranks = {};
    if (displayPlayers) {
      displayPlayers.forEach((p, i) => { ranks[p.name] = i + 1; });
    }
    return ranks;
  }, [displayPlayers]);

  const creatorPosRanks = useMemo(() => {
    const ranks = {};
    if (showCreatorColumns && activeCreator === "consensus" && !stillLoading) {
      for (const creator of ACTIVE_CREATORS) {
        const list = expandedFormatData[creator.id];
        if (list) {
          const posCount = {};
          ranks[creator.id] = {};
          for (const player of list) {
            posCount[player.pos] = (posCount[player.pos] || 0) + 1;
            ranks[creator.id][normalizeName(player.name)] = `${player.pos}${posCount[player.pos]}`;
          }
        }
      }
    }
    return ranks;
  }, [showCreatorColumns, activeCreator, stillLoading, expandedFormatData]);

  return (
    <main className="min-h-screen text-ink lg:pl-56">
      <NavBar activePath="/" />

      {/* Landing page — non-subscribers only */}
      {!isSubscribed && !isDashboardUser && (
        <div>
          {/* Hero */}
          <div className="text-center py-24 px-6">
            <div className="max-w-3xl mx-auto">
              <span className="inline-block bg-blue-50 text-blue-700 text-sm font-semibold px-4 py-1.5 rounded mb-6 border border-blue-100">
                Rankings updated weekly all season
              </span>
              <h2 className="text-3xl sm:text-5xl md:text-6xl font-bold mb-6 text-ink leading-tight">
                Expert Fantasy Football Rankings from Top Creators
              </h2>
              <p className="text-gray-500 text-lg sm:text-xl mb-10 max-w-2xl mx-auto leading-relaxed">
                Get consensus rankings and expert picks from the best fantasy football creators. One subscription, all formats, all season long.
              </p>
              <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
                <Link href="/subscribe" className="w-full sm:w-auto text-center bg-gradient-to-br from-[#2563EB] to-[#1E40AF] hover:brightness-110 text-white font-bold px-8 py-4 rounded-xl text-lg transition-all">
                  {promoActive ? <>Get Access — <PromoPrice /></> : "Get Access — $10/mo"}
                </Link>
                <button
                  onClick={scrollToRankings}
                  className="w-full sm:w-auto bg-card/70 backdrop-blur-sm border border-card/80 text-ink font-semibold px-8 py-4 rounded-xl text-lg hover:bg-card/90 transition-all"
                >
                  See Rankings ↓
                </button>
              </div>
            </div>
          </div>

          {/* Bridge to rankings */}
          <div className="max-w-5xl mx-auto px-6 pb-4 text-center">
            <h3 className="text-2xl font-bold mb-1 text-ink">Preview the Rankings</h3>
            <p className="text-gray-500 text-sm">First 12 players are free. Subscribe to unlock the full list.</p>
          </div>
        </div>
      )}

      {/* Subscriber header — shown instead of the full landing */}
      {authLoaded && (isSubscribed || isDashboardUser) && (
        <div className="w-full px-3 sm:px-6 lg:px-8 pt-10 pb-2">
          <h2 className={`${anton.className} text-4xl uppercase tracking-tight text-ink`}>Rankings</h2>
          <p className="text-gray-500 mt-1">Expert consensus rankings across all formats.</p>
        </div>
      )}

      {/* Rankings Section */}
      <div className="w-full px-3 sm:px-6 lg:px-8 pt-6 pb-20 flex flex-col lg:flex-row gap-6 items-start">

        <div ref={rankingsRef} className="w-full flex-1 min-w-0 order-1">

        {/* Format tabs */}
        <div className="flex flex-wrap gap-1 mb-5 lg:flex-nowrap lg:gap-2 lg:overflow-x-auto lg:pb-1">
          {FORMAT_TABS.map(fmt => (
            <button
              key={fmt}
              onClick={() => handleFormatChange(fmt)}
              className={`flex-1 lg:flex-none text-center px-2 py-2.5 text-xs lg:px-4 lg:py-2 lg:text-sm rounded-lg font-medium transition-colors lg:shrink-0 ${
                activeFormat === fmt
                  ? "bg-gradient-to-br from-[#2563EB] to-[#1E40AF] text-white"
                  : "bg-card/60 backdrop-blur-sm text-gray-600 hover:bg-card/80 border border-card/70"
              }`}
            >
              <span className="lg:hidden">{fmt === "DST/K" ? fmt : fmt === "Weekly Rankings" ? "Weekly" : abbreviateFormat(fmt)}</span>
              <span className="hidden lg:inline">{fmt}</span>
            </button>
          ))}
        </div>

        {/* DST vs Kickers sub-tab */}
        {activeFormat === "DST/K" && (
          <PillToggle
            options={[{ id: DST_FORMAT, label: "DST" }, { id: KICKER_FORMAT, label: "Kickers" }]}
            value={dstkSubTab}
            onChange={setDstkSubTab}
            className="mb-5"
          />
        )}

        {/* Everything below is the normal season-rankings view (creator tabs,
            filters, table) — Weekly Rankings and ROS each have their own
            simpler render branch below, since neither has tiers/consensus/
            multi-creator-comparison concepts the way this one does. */}
        {activeFormat !== "Weekly Rankings" && activeFormat !== "ROS" && (
        <>
        {/* Creator tabs + toggle */}
        {(() => {
          const creatorTabItems = [{ id: "consensus", name: "Consensus" }, ...CREATORS].map(creator => {
            let dateLabel = null;
            if (!creator.comingSoon) {
              if (creator.id === "consensus") {
                const formatTimestamps = Object.values(updatedAtCache[effectiveFormat] || {}).filter(Boolean);
                const latest = formatTimestamps.sort().reverse()[0];
                dateLabel = formatUpdatedAt(latest);
              } else {
                dateLabel = formatUpdatedAt(updatedAtCache[effectiveFormat]?.[creator.id]);
              }
            }
            return { ...creator, dateLabel };
          });

          return (
            <div className="flex items-center gap-2 mb-6 border-b border-gray-200">
              {/* Mobile: dropdown, defaults to Consensus */}
              <div className="lg:hidden flex-1 min-w-0 pb-2">
                <select
                  value={activeCreator}
                  onChange={e => { setActiveCreator(e.target.value); trackCreatorPageView(e.target.value); }}
                  className="w-full bg-card/60 backdrop-blur-sm border border-card/70 rounded-lg px-3 py-2 text-sm font-medium text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
                >
                  {creatorTabItems.map(creator => (
                    <option key={creator.id} value={creator.id} disabled={creator.comingSoon}>
                      {creator.name}{creator.comingSoon ? " (Coming Soon)" : creator.dateLabel ? ` — ${creator.dateLabel}` : ""}
                    </option>
                  ))}
                </select>
              </div>

              {/* Desktop: tab row, unchanged */}
              <div className="hidden lg:block flex-1 min-w-0 lg:overflow-x-auto lg:[scrollbar-width:none] lg:[&::-webkit-scrollbar]:hidden">
                <div className="flex flex-wrap lg:flex-nowrap">
                  {creatorTabItems.map(creator => (
                    <button
                      key={creator.id}
                      onClick={() => { if (!creator.comingSoon) { setActiveCreator(creator.id); trackCreatorPageView(creator.id); } }}
                      disabled={creator.comingSoon}
                      className={`px-3 py-1.5 text-xs lg:px-4 lg:py-2 lg:text-sm font-medium transition-colors border-b-2 -mb-px shrink-0 text-left ${
                        creator.comingSoon
                          ? "border-transparent text-gray-300 cursor-not-allowed italic"
                          : activeCreator === creator.id
                            ? "border-blue-600 text-blue-600"
                            : "border-transparent text-gray-500 hover:text-gray-700"
                      }`}
                    >
                      <span className="block leading-5">{creator.name}</span>
                      {creator.dateLabel && (
                        <span className={`block text-[10px] lg:text-xs font-normal leading-4 mt-0.5 ${
                          activeCreator === creator.id ? "text-blue-400" : "text-gray-400"
                        }`}>
                          {creator.dateLabel}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
              {activeCreator === "consensus" && !stillLoading && hasData && (
                <button
                  onClick={() => setShowCreatorColumns(prev => !prev)}
                  className={`hidden sm:block -mb-px shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-all ${
                    showCreatorColumns
                      ? "bg-gradient-to-br from-[#2563EB] to-[#1E40AF] text-white"
                      : "bg-card/60 backdrop-blur-sm text-gray-600 border border-card/70 hover:bg-card/80"
                  }`}
                >
                  {showCreatorColumns ? "Hide Creator Rankings" : "Show Creator Rankings"}
                </button>
              )}
            </div>
          );
        })()}

        {/* Position filters + team filter + search */}
        {!stillLoading && hasData && (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              {activeFormat !== "DST/K" && ["All", "QB", "RB", "WR", "TE"].map(pos => (
                <button
                  key={pos}
                  onClick={() => setPosFilter(pos)}
                  className={`px-2.5 py-1 text-xs lg:px-3 lg:py-1.5 lg:text-sm rounded-lg font-medium transition-colors shrink-0 ${
                    posFilter === pos
                      ? "bg-blue-600 text-white"
                      : "bg-card/60 backdrop-blur-sm text-gray-600 border border-card/70 hover:bg-card/80"
                  }`}
                >
                  {pos}
                </button>
              ))}
              <select
                value={teamFilter}
                onChange={e => setTeamFilter(e.target.value)}
                className={`px-2.5 py-1 text-xs lg:px-3 lg:py-1.5 lg:text-sm rounded-lg font-medium transition-colors border cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                  teamFilter !== "All"
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-card/60 backdrop-blur-sm text-gray-600 border-card/70 hover:bg-card/80"
                }`}
              >
                {teamOptions.map(t => (
                  <option key={t} value={t}>{t === "All" ? "All Teams" : t}</option>
                ))}
              </select>
            </div>
            <div className="mb-4">
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search players..."
                className="w-full bg-card/60 backdrop-blur-sm border border-card/70 rounded-xl px-4 py-2.5 text-ink placeholder-gray-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </>
        )}

        {/* Table area */}
        {stillLoading ? (
          <div className="bg-card/70 backdrop-blur-md rounded-xl border border-card/80 shadow-lg py-16 text-center text-gray-400">
            Loading...
          </div>
        ) : CREATORS.find(c => c.id === activeCreator)?.comingSoon ? (
          <div className="bg-card/70 backdrop-blur-md rounded-xl border border-card/80 shadow-lg py-16 text-center">
            <p className="text-gray-500 font-medium mb-1">Creator coming soon</p>
            <p className="text-gray-400 text-sm">This creator spot is opening up. Stay tuned.</p>
          </div>
        ) : isCreatorLocked ? (
          <div className="bg-card/70 backdrop-blur-md rounded-xl border border-amber-200 shadow-lg py-16 text-center px-6">
            <p className="text-2xl mb-3">🔄</p>
            <p className="text-ink font-semibold mb-1">Rankings in progress</p>
            <p className="text-gray-500 text-sm">This creator is currently updating their {effectiveFormat} rankings. Check back soon.</p>
          </div>
        ) : !hasData ? (
          <div className="bg-card/70 backdrop-blur-md rounded-xl border border-card/80 shadow-lg py-16 text-center">
            <p className="text-gray-500 font-medium mb-1">Rankings coming soon</p>
            <p className="text-gray-400 text-sm">
              {activeCreator === "consensus"
                ? "No creators have published rankings for this format yet."
                : `${CREATORS.find(c => c.id === activeCreator)?.name} hasn't published ${effectiveFormat} rankings yet.`}
            </p>
          </div>
        ) : filteredPlayers && filteredPlayers.length === 0 ? (
          <div className="bg-card/70 backdrop-blur-md rounded-xl border border-card/80 shadow-lg py-16 text-center">
            <p className="text-gray-500 font-medium mb-1">No players match your filters</p>
            <button
              onClick={() => { setSearch(""); setPosFilter("All"); setTeamFilter("All"); }}
              className="text-blue-600 text-sm hover:text-blue-700 mt-2"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="relative">
            <div className="bg-card/60 backdrop-blur-md rounded-xl overflow-hidden border border-card/70 shadow-lg">
              <table className="w-full">
                <thead className="bg-card/40 text-gray-500 text-xs lg:text-sm">
                  <tr>
                    <th className="text-left px-2 py-2 lg:px-6 lg:py-3 w-8 lg:w-16">Rank</th>
                    <th className="text-left px-2 py-2 lg:px-6 lg:py-3 w-full lg:w-auto">Player</th>
                    <th className="text-left px-1.5 py-2 lg:px-6 lg:py-3">
                      <span className="lg:hidden">Pos</span>
                      <span className="hidden lg:inline">Position</span>
                    </th>
                    <th className="hidden sm:table-cell text-left px-6 py-3">Team</th>
                    {activeCreator === "consensus" && ACTIVE_CREATORS.map(c => (
                      <th key={c.id} className={`text-left px-1 py-2 lg:px-6 lg:py-3 whitespace-nowrap text-[10px] lg:text-sm ${showCreatorColumns ? "" : "lg:hidden"}`}>
                        <span className="lg:hidden">
                          {CREATOR_MOBILE_BADGE[c.id] ? (
                            <span className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold ${CREATOR_MOBILE_BADGE[c.id].className}`}>
                              {CREATOR_MOBILE_BADGE[c.id].label}
                            </span>
                          ) : c.short}
                        </span>
                        <span className="hidden lg:inline">{c.short}</span>
                      </th>
                    ))}
                  </tr>
                </thead>

                {/* Rows 1–12: always visible */}
                <tbody>
                  {filteredPlayers.slice(0, FREE_ROWS).map((player, i) => {
                    const rank = i + 1;
                    const tierNum = getTierNumber(rank, activeTiers);
                    const prevTierNum = i > 0 ? getTierNumber(rank - 1, activeTiers) : tierNum;
                    const showDivider = noFilters && (i === 0 || tierNum !== prevTierNum);
                    return (
                      <Fragment key={player.name}>
                        {showDivider && (
                          <tr className="select-none pointer-events-none">
                            <td colSpan={999} className="py-1 px-2 lg:py-1.5 lg:px-6">
                              <div className="w-full flex items-center gap-3">
                                <div className="flex-1 h-px bg-blue-200" />
                                <span className="text-xs font-semibold text-blue-600 tracking-wider uppercase">Tier {tierNum}</span>
                                <div className="flex-1 h-px bg-blue-200" />
                              </div>
                            </td>
                          </tr>
                        )}
                        <tr className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                          <td className="px-2 py-1.5 lg:px-6 lg:py-4 text-gray-400 font-mono text-[10px] lg:text-sm">{rank}{(() => { const m = movementCache[effectiveFormat]?.[activeCreator]?.[player.name]; if (!m) return null; return <span className={`ml-1.5 text-xs font-semibold ${m > 0 ? "text-green-600" : "text-red-500"}`}>{m > 0 ? "▲" : "▼"}{Math.abs(m)}</span>; })()}</td>
                          <td className="px-2 py-1.5 lg:px-6 lg:py-4 font-medium">
                            <span onClick={() => openPlayerModal(player)} className="cursor-pointer hover:text-blue-600 transition-colors flex items-center gap-1.5 lg:gap-2.5 text-xs lg:text-base min-w-0">
                              <PlayerHeadshot espnId={player.pos === "DST" ? null : player.espn_id} sleeperId={player.pos === "DST" ? null : player.sleeper_id} name={player.name} size="tableRow" shape="square" teamColor={teamColors(player.team).primary} label={player.pos === "DST" ? player.team : null} />
                              <span className="lg:hidden truncate min-w-0">{abbreviateFirstName(player.name)}</span>
                              <span className="hidden lg:inline">{player.name}</span>
                            </span>
                          </td>
                          <td className="px-1.5 py-1.5 lg:px-6 lg:py-4">
                            <span className={`px-1.5 py-0.5 lg:px-2 lg:py-1 rounded text-[10px] lg:text-xs font-semibold ${posColors[player.pos] || "bg-gray-100 text-gray-600"}`}>
                              {displayPosRanks[player.name]}
                            </span>
                          </td>
                          <td className="hidden sm:table-cell px-6 py-4 text-gray-500">{player.team}</td>
                          {activeCreator === "consensus" && ACTIVE_CREATORS.map(c => (
                            <td key={c.id} className={`px-1 py-1.5 lg:px-6 lg:py-4 text-center lg:text-left text-[10px] lg:text-xs font-mono text-gray-400 ${showCreatorColumns ? "" : "lg:hidden"}`}>
                              {creatorPosRanks[c.id]?.[normalizeName(player.name)] || "—"}
                            </td>
                          ))}
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>

                {/* Rows 13+: blurred preview for non-subscribers */}
                {!unlocked && filteredPlayers.length > FREE_ROWS && (
                  <tbody className="blur-md select-none pointer-events-none" style={{clipPath: "inset(0)"}}>
                    {filteredPlayers.slice(FREE_ROWS, FREE_ROWS + 10).map((player, i) => {
                      const rank = FREE_ROWS + i + 1;
                      const tierNum = getTierNumber(rank, activeTiers);
                      const prevTierNum = getTierNumber(rank - 1, activeTiers);
                      const showDivider = noFilters && tierNum !== prevTierNum;
                      return (
                        <Fragment key={player.name}>
                          {showDivider && (
                            <tr>
                              <td colSpan={999} className="py-1 px-2 lg:py-1.5 lg:px-6">
                                <div className="w-full flex items-center gap-3">
                                  <div className="flex-1 h-px bg-blue-200" />
                                  <span className="text-xs font-semibold text-blue-600 tracking-wider uppercase">Tier {tierNum}</span>
                                  <div className="flex-1 h-px bg-blue-200" />
                                </div>
                              </td>
                            </tr>
                          )}
                          <tr className="border-b border-gray-100">
                            <td className="px-2 py-1.5 lg:px-6 lg:py-4 text-gray-400 font-mono text-[10px] lg:text-sm">{rank}{(() => { const m = movementCache[effectiveFormat]?.[activeCreator]?.[player.name]; if (!m) return null; return <span className={`ml-1.5 text-xs font-semibold ${m > 0 ? "text-green-600" : "text-red-500"}`}>{m > 0 ? "▲" : "▼"}{Math.abs(m)}</span>; })()}</td>
                            <td className="px-2 py-1.5 lg:px-6 lg:py-4 font-medium">
                              <span onClick={() => openPlayerModal(player)} className="cursor-pointer hover:text-blue-600 transition-colors flex items-center gap-1.5 lg:gap-2.5 text-xs lg:text-base min-w-0">
                                <PlayerHeadshot espnId={player.pos === "DST" ? null : player.espn_id} sleeperId={player.pos === "DST" ? null : player.sleeper_id} name={player.name} size="tableRow" shape="square" teamColor={teamColors(player.team).primary} label={player.pos === "DST" ? player.team : null} />
                                <span className="lg:hidden truncate min-w-0">{abbreviateFirstName(player.name)}</span>
                                <span className="hidden lg:inline">{player.name}</span>
                              </span>
                            </td>
                            <td className="px-1.5 py-1.5 lg:px-6 lg:py-4">
                              <span className={`px-1.5 py-0.5 lg:px-2 lg:py-1 rounded text-[10px] lg:text-xs font-semibold ${posColors[player.pos] || "bg-gray-100 text-gray-600"}`}>
                                {displayPosRanks[player.name]}
                              </span>
                            </td>
                            <td className="hidden sm:table-cell px-6 py-4 text-gray-500">{player.team}</td>
                            {activeCreator === "consensus" && ACTIVE_CREATORS.map(c => (
                              <td key={c.id} className={`px-1 py-1.5 lg:px-6 lg:py-4 text-center lg:text-left text-[10px] lg:text-xs font-mono text-gray-400 ${showCreatorColumns ? "" : "lg:hidden"}`}>
                                {creatorPosRanks[c.id]?.[normalizeName(player.name)] || "—"}
                              </td>
                            ))}
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                )}

                {/* Rows 13+: full unblurred list for subscribers, split at break_rank */}
                {unlocked && filteredPlayers.length > FREE_ROWS && (() => {
                  const subscriberPlayers = filteredPlayers.slice(FREE_ROWS);

                  // Find where the break falls within the subscriber slice
                  const breakIdx = breakRankForCreator != null
                    ? subscriberPlayers.findIndex((p, i) => {
                        const dr = displayRankByName[p.name] ?? (FREE_ROWS + i + 1);
                        return dr >= breakRankForCreator;
                      })
                    : -1;

                  const preBreak = breakIdx === -1 ? subscriberPlayers : subscriberPlayers.slice(0, breakIdx);
                  const postBreak = breakIdx === -1 ? [] : subscriberPlayers.slice(breakIdx);

                  function renderRow(player, globalIdx) {
                    const rank = FREE_ROWS + globalIdx + 1;
                    const tierNum = getTierNumber(rank, activeTiers);
                    const prevTierNum = getTierNumber(rank - 1, activeTiers);
                    const showDivider = noFilters && tierNum !== prevTierNum;
                    return (
                      <Fragment key={player.name}>
                        {showDivider && (
                          <tr className="select-none pointer-events-none">
                            <td colSpan={999} className="py-1 px-2 lg:py-1.5 lg:px-6">
                              <div className="w-full flex items-center gap-3">
                                <div className="flex-1 h-px bg-blue-200" />
                                <span className="text-xs font-semibold text-blue-600 tracking-wider uppercase">Tier {tierNum}</span>
                                <div className="flex-1 h-px bg-blue-200" />
                              </div>
                            </td>
                          </tr>
                        )}
                        <tr className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                          <td className="px-2 py-1.5 lg:px-6 lg:py-4 text-gray-400 font-mono text-[10px] lg:text-sm">{rank}{(() => { const m = movementCache[effectiveFormat]?.[activeCreator]?.[player.name]; if (!m) return null; return <span className={`ml-1.5 text-xs font-semibold ${m > 0 ? "text-green-600" : "text-red-500"}`}>{m > 0 ? "▲" : "▼"}{Math.abs(m)}</span>; })()}</td>
                          <td className="px-2 py-1.5 lg:px-6 lg:py-4 font-medium">
                            <span onClick={() => openPlayerModal(player)} className="cursor-pointer hover:text-blue-600 transition-colors flex items-center gap-1.5 lg:gap-2.5 text-xs lg:text-base min-w-0">
                              <PlayerHeadshot espnId={player.pos === "DST" ? null : player.espn_id} sleeperId={player.pos === "DST" ? null : player.sleeper_id} name={player.name} size="tableRow" shape="square" teamColor={teamColors(player.team).primary} label={player.pos === "DST" ? player.team : null} />
                              <span className="lg:hidden truncate min-w-0">{abbreviateFirstName(player.name)}</span>
                              <span className="hidden lg:inline">{player.name}</span>
                            </span>
                          </td>
                          <td className="px-1.5 py-1.5 lg:px-6 lg:py-4">
                            <span className={`px-1.5 py-0.5 lg:px-2 lg:py-1 rounded text-[10px] lg:text-xs font-semibold ${posColors[player.pos] || "bg-gray-100 text-gray-600"}`}>
                              {displayPosRanks[player.name]}
                            </span>
                          </td>
                          <td className="hidden sm:table-cell px-6 py-4 text-gray-500">{player.team}</td>
                          {activeCreator === "consensus" && ACTIVE_CREATORS.map(c => (
                            <td key={c.id} className={`px-1 py-1.5 lg:px-6 lg:py-4 text-center lg:text-left text-[10px] lg:text-xs font-mono text-gray-400 ${showCreatorColumns ? "" : "lg:hidden"}`}>
                              {creatorPosRanks[c.id]?.[normalizeName(player.name)] || "—"}
                            </td>
                          ))}
                        </tr>
                      </Fragment>
                    );
                  }

                  return (
                    <>
                      <tbody>
                        {preBreak.map((player, i) => renderRow(player, i))}
                      </tbody>
                      {postBreak.length > 0 && (
                        <>
                          <tbody>
                            <tr className="select-none pointer-events-none">
                              <td colSpan={999} className="py-3 px-6 bg-amber-50 border-y border-amber-200">
                                <div className="w-full flex items-center gap-3">
                                  <div className="flex-1 h-px bg-amber-300" />
                                  <span className="text-amber-700 text-xs font-semibold whitespace-nowrap">The following rankings are in progress</span>
                                  <div className="flex-1 h-px bg-amber-300" />
                                </div>
                              </td>
                            </tr>
                          </tbody>
                          <tbody className="blur-sm select-none pointer-events-none">
                            {postBreak.map((player, i) => renderRow(player, breakIdx + i))}
                          </tbody>
                        </>
                      )}
                    </>
                  );
                })()}
              </table>
            </div>

            {/* Gradient + lock CTA over blurred rows */}
            {!unlocked && lockedCount > 0 && (
              <div className="absolute bottom-0 left-0 right-0 h-64 bg-gradient-to-t from-white/95 via-white/60 to-transparent flex flex-col items-center justify-end pb-10 gap-3 pointer-events-none rounded-b-xl">
                <p className="text-ink font-semibold text-base pointer-events-auto">
                  🔒 {lockedCount} more players locked
                </p>
                <Link
                  href="/subscribe"
                  className="pointer-events-auto bg-gradient-to-br from-[#2563EB] to-[#1E40AF] hover:brightness-110 text-white font-bold px-7 py-3 rounded-xl transition-all text-base"
                >
                  {promoActive ? <>Subscribe to unlock — <PromoPrice /></> : "Subscribe to unlock — $10/mo"}
                </Link>
              </div>
            )}
          </div>
        )}
        </>
        )}

        {/* Weekly Rankings — no tiers, no Consensus; a simple per-position
            ranked list for the selected creator + week. */}
        {activeFormat === "Weekly Rankings" && (
          <div>
            <div className="flex items-center gap-2.5 mb-4">
              <CreatorAvatar
                logoUrl={weeklyCreatorProfiles[activeCreator]?.logo_url}
                initials={CREATOR_MOBILE_BADGE[activeCreator]?.label || "?"}
                colorClass="bg-blue-600"
                size="sm"
              />
              <div>
                <p className="font-bold text-ink text-sm">
                  {ACTIVE_CREATORS.find((c) => c.id === activeCreator)?.short} · Weekly Rankings
                </p>
                {weeklyWeek && <p className="text-xs text-gray-400">Week {weeklyWeek}</p>}
              </div>
            </div>

            {/* Creator and week share a row to keep the header compact. */}
            <div className="flex items-center gap-2.5 flex-wrap mb-3">
              <PillToggle
                options={ACTIVE_CREATORS.map((c) => ({ id: c.id, label: c.short }))}
                value={activeCreator}
                onChange={handleWeeklyCreatorChange}
                className="!justify-start"
              />
              {weeklyWeeks.length > 0 && (
                <PillToggle
                  options={weeklyWeeks.map((w) => ({ id: String(w), label: `Week ${w}` }))}
                  value={String(weeklyWeek)}
                  onChange={(w) => setWeeklyWeek(Number(w))}
                  className="!justify-start"
                />
              )}
            </div>

            {weeklyWeeks.length > 0 && (
              <>
                <PillToggle
                  options={WEEKLY_POSITIONS}
                  value={weeklyPosition}
                  onChange={setWeeklyPosition}
                  className="mb-3 !justify-start"
                />

                {weeklyNote && (
                  <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 mb-3">
                    <p className="text-xs text-amber-700 whitespace-pre-wrap">{weeklyNote}</p>
                  </div>
                )}

                <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_28rem] lg:gap-5 lg:items-start">
                {weeklyRows.length === 0 ? (
                  <p className="text-sm text-gray-400 text-center py-12">
                    {weeklyPosition} Rankings coming soon.
                  </p>
                ) : (
                  <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                    {weeklyRows.map((row, i) => {
                      const rank = i + 1;
                      const tierNum = getTierNumber(rank, weeklyTiers.length > 0 ? weeklyTiers : [1]);
                      const prevTierNum = i > 0 ? getTierNumber(rank - 1, weeklyTiers.length > 0 ? weeklyTiers : [1]) : tierNum;
                      const showDivider = weeklyTiers.length > 0 && (i === 0 || tierNum !== prevTierNum);
                      const matchup = weeklyMatchups[row.players?.team];
                      return (
                      <Fragment key={row.player_id}>
                        {showDivider && (
                          <div className="w-full flex items-center gap-3 px-4 py-2.5 select-none">
                            <div className="flex-1 h-px bg-blue-200" />
                            <span className="text-xs font-bold text-blue-600 tracking-wider uppercase">Tier {tierNum}</span>
                            <div className="flex-1 h-px bg-blue-200" />
                          </div>
                        )}
                        <button
                          onClick={() => openPlayerModal(weeklyPoolById[row.player_id] || { id: row.player_id, ...row.players })}
                          className="w-full flex items-center gap-4 px-4 sm:px-5 py-3.5 hover:bg-gray-50 text-left transition-colors"
                        >
                          <span className="text-lg font-bold text-gray-400 tabular-nums w-8 shrink-0 text-right">{i + 1}</span>
                          <PlayerHeadshot espnId={row.players?.espn_id} sleeperId={row.players?.sleeper_id} name={row.players?.name} position={row.players?.position ?? row.players?.pos} team={row.players?.team} size="listRow" />
                          {/* Fixed-width name column so the matchup badges
                              line up right beside it instead of drifting to
                              the far edge of the row. */}
                          <div className="min-w-0 w-32 sm:w-56 shrink-0">
                            <p className="text-base sm:text-lg font-semibold text-ink truncate">{row.players?.name}</p>
                            <p className="text-sm text-gray-400">{row.players?.position} · {row.players?.team}</p>
                          </div>
                          <span className={`text-sm font-semibold shrink-0 px-2.5 py-1 rounded ${matchup ? (MATCHUP_TIER_CLASSES[weeklyMatchupTiers[matchup.opponent]?.[weeklyPosition]?.tier] || "text-gray-400") : "text-gray-400"}`}>
                            {matchup ? `${matchup.homeAway === "home" ? "vs" : "@"} ${matchup.opponent} (${weeklyMatchupTiers[matchup.opponent]?.[weeklyPosition]?.rank ?? "-"})` : "BYE"}
                          </span>
                          <span className="flex-1" />
                          <span className="shrink-0 text-right" title="Sleeper PPR projection">
                            <span className="block text-base sm:text-lg font-bold text-ink tabular-nums">
                              {weeklyProjected[row.player_id] != null ? weeklyProjected[row.player_id].toFixed(1) : "–"}
                            </span>
                            <span className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Proj</span>
                          </span>
                        </button>
                      </Fragment>
                      );
                    })}
                  </div>
                )}

                {/* Site consensus best starts — every position at once, so
                    it stays useful whichever position tab is open. */}
                <aside className="mt-6 lg:mt-0 lg:sticky lg:top-6 bg-card/60 backdrop-blur-md border border-gray-100 rounded-xl p-5">
                  <h3 className="text-base font-bold text-ink">Site Consensus · Top 5 Starts</h3>
                  <p className="text-xs text-gray-400 mb-4">Average rank across every creator, Week {weeklyWeek}.</p>
                  <div className="grid grid-cols-2 gap-x-5 gap-y-5">
                    {WEEKLY_POSITIONS.map(({ id: pos, label }) => {
                      const top = weeklyConsensusTop[pos] || [];
                      return (
                        <div key={pos} className="min-w-0">
                          <button
                            onClick={() => setWeeklyPosition(pos)}
                            className={`text-xs font-bold uppercase tracking-wider mb-1.5 ${pos === weeklyPosition ? "text-blue-600" : "text-gray-400 hover:text-gray-600"}`}
                          >
                            {label}
                          </button>
                          {top.length === 0 ? (
                            <p className="text-xs text-gray-400">Coming soon</p>
                          ) : (
                            <ol className="space-y-1">
                              {top.map(({ row, avgRank }, i) => (
                                <li key={row.player_id}>
                                  <button
                                    onClick={() => openPlayerModal(weeklyPoolById[row.player_id] || { id: row.player_id, ...row.players })}
                                    className="w-full flex items-center gap-2 text-left hover:bg-gray-50 rounded px-1 py-0.5 -mx-1 transition-colors"
                                    title={`Average rank ${avgRank.toFixed(1)}`}
                                  >
                                    <span className="text-xs font-bold text-gray-400 tabular-nums w-3 shrink-0">{i + 1}</span>
                                    <PlayerHeadshot espnId={row.players?.espn_id} sleeperId={row.players?.sleeper_id} name={row.players?.name} position={row.players?.position ?? row.players?.pos} team={row.players?.team} size="sm" />
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-sm font-semibold text-ink truncate">{row.players?.name}</span>
                                      <span className="block text-[11px] text-gray-400">{row.players?.team}</span>
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ol>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </aside>
                </div>
              </>
            )}
          </div>
        )}

        {/* ROS Rankings — same idea as Weekly Rankings (per-position ranked
            list per creator, with tiers) but no week to switch between —
            just whatever each creator currently has ranked for the rest of
            the season. */}
        {activeFormat === "ROS" && (
          <div>
            <div className="flex items-center gap-2.5 mb-4">
              <CreatorAvatar
                logoUrl={weeklyCreatorProfiles[activeCreator]?.logo_url}
                initials={CREATOR_MOBILE_BADGE[activeCreator]?.label || "?"}
                colorClass="bg-blue-600"
                size="sm"
              />
              <p className="font-bold text-ink text-sm">
                {ACTIVE_CREATORS.find((c) => c.id === activeCreator)?.short} · ROS Rankings
              </p>
            </div>

            <PillToggle
              options={ACTIVE_CREATORS.map((c) => ({ id: c.id, label: c.short }))}
              value={activeCreator}
              onChange={handleWeeklyCreatorChange}
              className="mb-4 !justify-start"
            />

            <PillToggle
              options={ROS_POSITIONS}
              value={rosPosition}
              onChange={setRosPosition}
              className="mb-5 !justify-start"
            />

            {rosNote && !isRosLocked && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-5">
                <p className="text-xs text-amber-700 whitespace-pre-wrap">{rosNote}</p>
              </div>
            )}

            {isRosLocked ? (
              <div className="bg-card/70 backdrop-blur-md rounded-xl border border-amber-200 shadow-lg py-16 text-center px-6">
                <p className="text-2xl mb-3">🔄</p>
                <p className="text-ink font-semibold mb-1">Rankings in progress</p>
                <p className="text-gray-500 text-sm">This creator is currently updating their ROS rankings. Check back soon.</p>
              </div>
            ) : rosRows.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-12">
                {rosPosition} Rankings coming soon.
              </p>
            ) : (
              <div className="divide-y divide-gray-100 border border-gray-100 rounded-xl overflow-hidden">
                {rosRows.map((row, i) => {
                  const rank = i + 1;
                  const tierNum = getTierNumber(rank, rosTiers.length > 0 ? rosTiers : [1]);
                  const prevTierNum = i > 0 ? getTierNumber(rank - 1, rosTiers.length > 0 ? rosTiers : [1]) : tierNum;
                  const showDivider = rosTiers.length > 0 && (i === 0 || tierNum !== prevTierNum);
                  return (
                  <Fragment key={row.player_id}>
                    {showDivider && (
                      <div className="w-full flex items-center gap-3 px-4 py-2 select-none">
                        <div className="flex-1 h-px bg-blue-200" />
                        <span className="text-xs font-semibold text-blue-600 tracking-wider uppercase">Tier {tierNum}</span>
                        <div className="flex-1 h-px bg-blue-200" />
                      </div>
                    )}
                    <button
                      onClick={() => openPlayerModal(weeklyPoolById[row.player_id] || { id: row.player_id, ...row.players })}
                      className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 text-left"
                    >
                      <span className="text-sm text-gray-400 font-mono w-6 shrink-0 text-right">{i + 1}</span>
                      <PlayerHeadshot espnId={row.players?.espn_id} sleeperId={row.players?.sleeper_id} name={row.players?.name} position={row.players?.position ?? row.players?.pos} team={row.players?.team} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-ink truncate">{row.players?.name}</p>
                        <p className="text-xs text-gray-400">{row.players?.position} · {row.players?.team}</p>
                      </div>
                    </button>
                  </Fragment>
                  );
                })}
              </div>
            )}
          </div>
        )}

        </div>

        {activeFormat !== "Weekly Rankings" && activeFormat !== "ROS" && (
        <aside className="w-full lg:w-72 lg:shrink-0 lg:sticky lg:top-6 order-2">
          <ConsensusMovementWidget format={effectiveFormat} />
        </aside>
        )}

      </div>

      {/* Player profile modal */}
      {playerModalOpen && selectedPlayer && (
        <PlayerCardModal
          player={selectedPlayer}
          onClose={() => setPlayerModalOpen(false)}
          displayPosRanks={displayPosRanks}
          weeklyCurrentNflWeek={weeklyCurrentNflWeek}
          activeFormat={activeFormat}
          FORMATS={[]}
          ACTIVE_CREATORS={ACTIVE_CREATORS}
          playerPool={playerPool}
          rankingsCache={rankingsCache}
          onCacheFormat={(fmt, data) => setRankingsCache(prev => ({ ...prev, [fmt]: data }))}
          isConsensusTab={isConsensusTab}
          displayedRisk={displayedRisk}
          canEditRisk={canEditRisk}
          creatorRatings={creatorRatings}
          riskSaveStatus={riskSaveStatus}
          activeCreator={activeCreator}
          onUpdateRiskLocal={updateRiskRatingLocal}
          onCommitRisk={commitRiskRating}
          onClearRisk={clearRiskRating}
        />
      )}
      {/* Scroll to top */}
      {showScrollTop && (
        <button
          onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          className="fixed bottom-20 sm:bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded bg-card/80 backdrop-blur-md border border-card/80 shadow-lg text-gray-500 hover:text-gray-900 hover:bg-card transition-all text-sm font-medium"
          aria-label="Scroll to top"
        >
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="3 12 9 6 15 12" />
          </svg>
          Scroll to top
        </button>
      )}
    </main>
  );
}
