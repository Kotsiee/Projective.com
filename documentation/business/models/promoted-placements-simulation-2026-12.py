"""Promoted placements simulation, December 2026.

Serves seven days of rails, one 15-minute slice at a time, to compare three ways of selling the
"Promoted" slots across five supply-to-demand regimes:

  flat    Flat flights. A fixed price for 7 days; slots rotate hourly in strict turn.
  cpc     Budget-paced CPC. Highest bid x expected click rate wins and pays the next one's score
          (second price); daily budgets, paced every 15 minutes.
  hybrid  The recommendation. One posted price per click per niche, a relevance floor, weighted
          rotation, frequency caps, and no more live flights than the niche can serve.

`flat` and `cpc` run under the "always show a rail" rule, because that is the rule being tested.
`hybrid` shows nothing when nothing relevant exists; one table runs it both ways, and another changes
only its rotation rule.

Run:  python promoted-placements-simulation-2026-12.py            (every table; about 4 minutes on 6 cores)
      python promoted-placements-simulation-2026-12.py --quick    (one seed, smaller regimes only)
Needs numpy. Seeds are fixed, so a rerun gives the same figures. Every behavioural input is in
ASSUMPTIONS below; the ones marked Estimate have no Projective data behind them yet.
"""
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, replace

import numpy as np

# region Assumptions
SLOTS = 3                    # Brief.
SESSIONS = 3.0               # Brief: searches or rail views per active user per day.
CTR = 0.025                  # Brief: click rate of a relevant ad seen for the first time.
DAYS = 7                     # One flight.
SLICES = 96                  # 15-minute slices, the proposed pacing interval.

CATEGORIES, NICHES_EACH = 12, 10   # Estimate: 120 niches a query can land in.
MIX_TYPED, MIX_NOMATCH = 0.65, 0.05  # Estimate: typed searches; gibberish or unserved. The rest is the home feed.
HISTORY = 0.60               # Estimate: share of home views by a person with the 5 events context ranking needs.
SIBLING_PASS = 0.50          # Estimate: share of same-category ads whose similarity clears the floor.

# Click rate and conversion of an impression, relative to an exact match (Estimate).
REL = {"exact": 1.0, "sibling": 0.5, "context": 0.6, "mismatch": 0.15, "random": 0.10}
POSITION = np.array([1.25, 1.0, 0.75])   # Mean 1, so the brief's 2.5% is the rail average.
REPEAT_DECAY = 0.80          # Estimate: each earlier view this week takes a fifth off the click rate.

VALUE_MEDIAN, VALUE_SIGMA = 0.50, 0.60
# Value of a click to the seller, GBP (Estimate). Product: 2% buy x GBP 25 x 92% kept = 0.46.
# Service: 0.6% hire x GBP 350 x 30% margin = 0.63. GBP 25 and GBP 350 are the forecast workbook's.
BUDGET_MEDIAN, BUDGET_SIGMA = 1.00, 0.70   # Estimate: daily budget, GBP, near Etsy's $1 minimum.
WHALES, WHALE_BUDGET = 0.05, 10.0          # Estimate: 5% of sellers spend ten times as much and bid over value.
RESERVE = 0.15               # Proposed lowest price per click, GBP.
CARD_TOP = 4.0               # The card never asks more than four times the reserve.
YIELD = 0.60                 # Clicks a served rail really gives, against CTR x views (repeats and near matches).
FLAT_PRICE = 6.50            # Flat flight price, set so flat flights break even overall at Growth.

INCLUDED = 0.30              # Estimate: share of hybrid flights funded by a plan or by Standing.
INCLUDED_CLICKS = 10         # Proposed clicks in one included 7-day flight.
INCLUDED_ROOM = 1 / 3        # Proposed share of a niche's live flights kept for included ones; unused room passes over.
MIN_DAILY_IMPRESSIONS = 40   # Proposed promise: a live flight expects one click a day.
CAP_DAY, CAP_WEEK = 2, 5     # Proposed views of one ad per person.
QUALITY_FLOOR = 0.40         # Proposed Reliability Index floor (0 to 1).
SHARE_CAP = 0.15             # Proposed: past this share of a niche's clicks, a flight only takes slots nobody else wants.
CEILING = 1.5                # A flight never delivers more than 1.5 days' clicks in a day.

REGIMES = [("1 Early", 50, 1_000), ("2 Growth", 700, 10_000), ("3 Scale", 12_000, 100_000),
           ("4 Surplus", 60_000, 40_000), ("5 Drought", 10, 20_000)]
DAILY_ACTIVE = 0.35 * 0.15   # Forecast workbook: 35% of registered users active a month; Estimate: 15% of those on a day.
# endregion


@dataclass(frozen=True)
class Policy:
    kind: str
    always_on: bool
    paced: bool = True
    slots: int = SLOTS
    caps: bool = False
    admission: bool = False
    rule: str = "weighted"    # hybrid only: weighted, turn or auction


FLAT = Policy("flat", always_on=True)
CPC = Policy("cpc", always_on=True)
HYBRID = Policy("hybrid", always_on=False, caps=True, admission=True)

_h = np.arange(24)
_day = 0.15 + np.exp(-((_h - 11) / 3.5) ** 2) + 0.9 * np.exp(-((_h - 19) / 3.0) ** 2)
DIURNAL = np.repeat(_day / _day.sum() / 4, 4)   # Share of a day's traffic in each slice.
CUM = np.cumsum(DIURNAL)


class Counter:
    """How often each person has seen each ad. Exact while users x ads fits, else hashed (about 3% collisions)."""

    def __init__(self, users, ads, bits):
        self.exact = users * ads <= 1 << bits
        self.size = users * ads if self.exact else 1 << bits
        self.ads, self.c = ads, np.zeros(self.size, np.uint8)

    def key(self, user, ad):
        if self.exact: return user.astype(np.int64) * self.ads + ad
        return ((user.astype(np.uint64) * np.uint64(0x9E3779B97F4A7C15)
                 + ad.astype(np.uint64) * np.uint64(0xC2B2AE3D27D4EB4F)) >> np.uint64(29)).astype(np.int64) % self.size


# region World
def build_world(rng, n_ads, n_users, n_cat=CATEGORIES, per=NICHES_EACH):
    n = n_cat * per
    demand = 1 / np.arange(1, n + 1) ** 0.9
    demand = rng.permutation(demand / demand.sum())
    supply = demand ** 0.8 * rng.lognormal(0, 0.5, n)      # Sellers follow demand, imperfectly.
    supply /= supply.sum()
    whale = rng.random(n_ads) < WHALES
    value = VALUE_MEDIAN * rng.lognormal(0, VALUE_SIGMA, n_ads)
    quality = rng.beta(6, 3, n_ads)                         # Reliability Index, mean 0.67.
    return {
        "n": n, "per": per, "demand": demand,
        "niche": rng.choice(n, n_ads, p=supply), "whale": whale, "value": value, "q": quality,
        "appeal": (0.7 + 0.45 * quality) / (0.7 + 0.45 * 6 / 9),
        "bid": value * np.where(whale, 1.2, rng.uniform(0.5, 0.9, n_ads)),
        "budget": BUDGET_MEDIAN * rng.lognormal(0, BUDGET_SIGMA, n_ads) * np.where(whale, WHALE_BUDGET, 1),
        "home": rng.choice(n, n_users, p=demand), "history": rng.random(n_users) < HISTORY,
        "rate": rng.gamma(2.0, SESSIONS / 2.0, n_users),    # Some people search far more than others.
    }


def day_sessions(rng, w):
    count = rng.poisson(w["rate"])
    user = np.repeat(np.arange(len(count)), count)
    m = len(user)
    sl = rng.choice(SLICES, m, p=DIURNAL)
    order = np.lexsort((rng.random(m), sl))
    user, sl = user[order], sl[order]
    home, per, r = w["home"][user], w["per"], rng.random(m)
    sibling = home // per * per + rng.integers(0, per, m)
    query = np.where(r < 0.70, home, np.where(r < 0.85, sibling, rng.choice(w["n"], m, p=w["demand"])))
    r = rng.random(m)
    kind = np.where(r < MIX_TYPED, 0, np.where(r < MIX_TYPED + MIX_NOMATCH, 1, 2))   # 0 typed, 1 no match, 2 home feed
    niche = np.where(kind == 0, query, home)
    return user, sl, kind, niche, w["history"][user]
# endregion


# region Choosing ads
def rotate(pool, turn, k, n):
    """Strict turn: everyone in one hour sees the same ads, and the window moves on by `k` each hour."""
    out = np.full((n, k), -1, np.int64)
    take = min(k, len(pool))
    if take: out[:, :take] = pool[(turn * k + np.arange(take)) % len(pool)]
    return out


def top_bids(rng, pool, score, k, n):
    """Best scores win; `pay` is the score each winner had to beat, so price = pay / its own appeal."""
    out, pay = np.full((n, k), -1, np.int64), np.zeros((n, k))
    if not len(pool): return out, pay
    if len(pool) > 12:
        top = np.argpartition(-score, 11)[:12]
        pool, score = pool[top], score[top]
    noisy = np.log(score)[None, :] + rng.normal(0, 0.15, (n, len(pool)))
    take = min(k, len(pool))
    idx = np.argsort(-noisy, axis=1)
    out[:, :take] = pool[idx[:, :take]]
    ranked = np.take_along_axis(noisy, idx, 1)
    beat = min(take, len(pool) - 1)
    if beat: pay[:, :beat] = np.exp(ranked[:, 1:beat + 1])
    return out, pay


def weighted(rng, pool, weight, k, users, day, week, caps, rule="weighted", turn=0):
    """Draw up to `k` ads per view, each with odds in proportion to its weight, skipping capped ones.

    `turn` and `auction` swap only the order ads are taken in: whose turn it is, or the highest score."""
    n = len(users)
    out, pay = np.full((n, k), -1, np.int64), np.zeros((n, k))
    if not len(pool): return out, pay
    if rule == "turn":
        pool = np.roll(pool, -(turn * k) % len(pool))[:40]
        weight = np.exp(-np.arange(len(pool)) * 5.0)
    elif rule == "auction" and len(pool) > 40:
        top = np.argpartition(-weight, 39)[:40]
        pool, weight = pool[top], weight[top]
    if len(pool) <= 40:
        spread = {"weighted": rng.gumbel, "auction": lambda size: rng.normal(0, 0.15, size), "turn": np.zeros}[rule]
        key = np.log(weight)[None, :] + spread(size=(n, len(pool))) if rule == "weighted" else np.log(weight)[None, :] + spread((n, len(pool)))
        if caps:
            u, a = np.repeat(users, len(pool)), np.tile(pool, n)
            seen = (day.c[day.key(u, a)] >= CAP_DAY) | (week.c[week.key(u, a)] >= CAP_WEEK)
            key[seen.reshape(n, -1)] = -np.inf
        take = min(k, len(pool))
        order = np.argsort(-key, axis=1)
        idx, ranked = order[:, :take], np.take_along_axis(key, order, 1)
        out[:, :take] = np.where(np.isfinite(ranked[:, :take]), pool[idx], -1)
        beat = min(take, len(pool) - 1)
        if beat: pay[:, :beat] = np.exp(ranked[:, 1:beat + 1])
        return out, pay
    tries = 4 * k
    cum = np.cumsum(weight)
    cand = pool[np.minimum(np.searchsorted(cum, rng.random((n, tries)) * cum[-1]), len(pool) - 1)]
    ok = np.ones((n, tries), bool)
    if caps:
        u = np.repeat(users, tries)
        a = cand.ravel()
        ok = ~((day.c[day.key(u, a)] >= CAP_DAY) | (week.c[week.key(u, a)] >= CAP_WEEK)).reshape(n, tries)
    filled = np.zeros(n, np.int64)
    for j in range(tries):
        good = ok[:, j] & (filled < k) & ~(out == cand[:, [j]]).any(1)
        rows = np.nonzero(good)[0]
        out[rows, filled[rows]] = cand[rows, j]
        filled[rows] += 1
    return out, pay
# endregion


def simulate(policy, n_ads, n_users, seed=1, n_cat=CATEGORIES, per=NICHES_EACH):
    rng = np.random.default_rng(seed)
    w = build_world(rng, n_ads, n_users, n_cat, per)
    k, n, niche = policy.slots, w["n"], w["niche"]
    hybrid, cpc = policy.kind == "hybrid", policy.kind == "cpc"

    # region Price card and admission
    slots_day = n_users * SESSIONS * k * (w["demand"] * (MIX_TYPED + (1 - MIX_TYPED - MIX_NOMATCH) * HISTORY))
    included = np.zeros(n_ads, bool)
    live, price = np.ones(n_ads, bool), w["bid"].copy()
    quota = np.full(n_ads, np.inf)
    card = np.full(n, RESERVE)
    priced_out = queued = gated = 0
    if hybrid:
        included = rng.random(n_ads) < INCLUDED
        # The lowest price at which the niche can serve every budget that still wants in at that price.
        supply = np.maximum(slots_day * CTR * YIELD, 1e-9)
        committed = np.minimum(np.bincount(niche, included * INCLUDED_CLICKS / DAYS, n), supply * INCLUDED_ROOM)
        card[:] = RESERVE * CARD_TOP
        for p in np.linspace(RESERVE * CARD_TOP, RESERVE, 46):
            # One ad wins at most one slot in each rail, so a budget past that is not real demand.
            reach = np.minimum(w["budget"] / p, (supply / k)[niche])
            ask = np.bincount(niche, np.where(~included & (w["bid"] >= p), reach, 0), n)
            card = np.where(ask + committed <= supply, p, card)
        price = np.where(included, 0.0, card[niche])
        gate = w["q"] >= QUALITY_FLOOR
        pays = included | (w["bid"] >= (RESERVE if policy.rule == "auction" else card[niche]))
        gated, priced_out = int((~gate).sum()), int((gate & ~pays).sum())
        live = gate & pays
        quota = np.where(included, INCLUDED_CLICKS, np.floor(w["budget"] * DAYS / card[niche]))
        live &= quota >= 1
        if policy.admission:
            room = np.maximum(np.floor(slots_day * 0.9 / MIN_DAILY_IMPRESSIONS), 1)
            count = {g: np.bincount(niche[live & (included == g)], minlength=n) for g in (True, False)}
            kept = np.minimum(count[True], np.maximum(np.ceil(room * INCLUDED_ROOM), room - count[False]))
            for g, limit in ((True, kept), (False, room - kept)):
                order = rng.permutation(n_ads)                # First come, first served.
                order = order[live[order] & (included[order] == g)]
                order = order[np.argsort(niche[order], kind="stable")]
                start = np.r_[0, np.cumsum(np.bincount(niche[order], minlength=n))][:-1]
                rank = np.arange(len(order)) - start[niche[order]]
                out = order[rank >= limit[niche[order]]]
                live[out] = False
                queued += len(out)
    # endregion

    active = np.nonzero(live)[0]
    by_niche = [active[niche[active] == i] for i in range(n)]
    by_cat = [active[niche[active] // w["per"] == c] for c in range(n // w["per"])]
    siblings = [by_cat[i // w["per"]][niche[by_cat[i // w["per"]]] != i] for i in range(n)]
    # Which sibling niches clear the similarity floor is a fact about the ad and the niche, not the visit.
    near = [s[(s * 2654435761 % 1000) < SIBLING_PASS * 1000] if not policy.always_on else s for s in siblings]

    day, week = Counter(n_users, n_ads, 26), Counter(n_users, n_ads, 27)
    muted = Counter(n_users, n_ads, 27)                       # A clicked ad rests for the week (hybrid).
    imps, clicks = np.zeros(n_ads), np.zeros(n_ads)
    spend, gained, today = np.zeros(n_ads), np.zeros(n_ads), np.zeros(n_ads)
    day_spend, day_clicks = np.zeros(n_ads), np.zeros(n_ads)
    rails = shown = filled = 0
    tier_imps, tier_clicks = np.zeros(5), np.zeros(5)
    tier_cost, tier_value = np.zeros(5), np.zeros(5)
    pairs_day = 0
    drained, drained_at = 0, []
    RELV = np.array([REL[x] for x in ("exact", "sibling", "context", "mismatch", "random")])

    for d in range(DAYS):
        day.c[:] = 0
        day_spend[:] = 0
        day_clicks[:] = 0
        hit = np.zeros(n_ads, bool)
        user, sl, kind, nic, hist = day_sessions(rng, w)
        edges = np.searchsorted(sl, np.arange(SLICES + 1))
        for s in range(SLICES):
            a, b = edges[s], edges[s + 1]
            if a == b: continue
            rails += b - a
            u, kd, nc, hs = user[a:b], kind[a:b], nic[a:b], hist[a:b]
            m = b - a
            ids, tier = np.full((m, k), -1, np.int64), np.full((m, k), 4, np.int8)
            beat = np.zeros((m, k))

            # region Who may serve in this slice
            if cpc:
                goal = w["budget"] * (CUM[s] if policy.paced else 1.0)
                can = (day_spend < goal) & (w["budget"] - day_spend >= price)
                room_clicks = np.where(can, np.minimum(np.floor(np.maximum(goal - day_spend, 0) / price) + 1,
                                                       np.floor((w["budget"] - day_spend) / price)), 0)
            elif hybrid:
                left = quota - clicks
                cap_today = np.maximum(np.ceil(quota / DAYS * CEILING), 1)
                room_clicks = np.where(live, np.minimum(left, cap_today - day_clicks), 0)
                can = room_clicks >= 1
                expected = np.maximum(1 - (d + CUM[s]) / DAYS, 0.02) * quota
                need = np.clip(left / np.maximum(expected, 1e-9), 0.25, 4.0)
                need = np.where(clicks > SHARE_CAP * supply[niche] * (d + CUM[s]) + 1, need * 0.02, need)
                offer = np.where(included, card[niche], w["bid"])
                base_weight = (0.5 + w["q"]) * (offer if policy.rule == "auction" else need)
            else:
                can, room_clicks = live, np.full(n_ads, np.inf)
            # endregion

            typed = kd == 0
            personal = ((kd == 2) & hs) | (policy.always_on & (kd == 1) & hs)
            for i in np.unique(nc[typed | personal]):
                for group, first, second in ((typed, 0, 1), (personal, 2, 2)):
                    rows = np.nonzero(group & (nc == i))[0]
                    if not len(rows): continue
                    if hybrid:
                        p1, p2 = by_niche[i], near[i]
                        p1, p2 = p1[can[p1]], p2[can[p2]]
                        pool = np.r_[p1, p2]
                        rel = np.r_[np.full(len(p1), 1.0), np.full(len(p2), 0.35)]
                        got, pay = weighted(rng, pool, np.maximum(base_weight[pool] * rel, 1e-9), k, u[rows], day, week,
                                            policy.caps, policy.rule, d * 24 + s // 4)
                        beat[rows] = pay
                        if policy.caps:
                            f = got >= 0
                            rr = np.repeat(u[rows], k).reshape(-1, k)
                            quiet = np.zeros_like(f)
                            quiet[f] = muted.c[muted.key(rr[f], got[f])] > 0
                            got[quiet] = -1
                        ids[rows] = got
                        is_first = niche[np.maximum(got, 0)] == i
                        tier[rows] = np.where(is_first, first, second)
                    else:
                        left_n = len(rows)
                        got = np.full((left_n, k), -1, np.int64)
                        tr = np.full((left_n, k), first, np.int8)
                        have = 0
                        for pool, t in ((by_niche[i], first), (near[i], second), (active, 4)):
                            if have >= k: break
                            pool = pool[can[pool]] if cpc else pool
                            if t == 4: pool = np.setdiff1d(pool, got[0], assume_unique=False)[:500]
                            take = k - have
                            width = min(take, len(pool))
                            if policy.kind == "flat": part = rotate(pool, d * 24 + s // 4, take, left_n)
                            else:
                                part, pay = top_bids(rng, pool, w["bid"][pool] * w["appeal"][pool], take, left_n)
                                beat[rows[:, None], np.arange(have, have + width)] = pay[:, :width]
                            got[:, have:have + width] = part[:, :width]
                            tr[:, have:have + width] = t
                            have += width
                        ids[rows], tier[rows] = got, tr
            tier[(kd == 1)[:, None] & (tier != 4) & (ids >= 0)] = 3
            if policy.always_on:
                rows = np.nonzero((~typed & ~personal))[0]
                pool = active[can[active]]
                if len(rows) and len(pool):
                    if policy.kind == "flat": got = rotate(pool, d * 24 + s // 4, k, len(rows))
                    elif cpc: got, beat[rows] = top_bids(rng, pool, w["bid"][pool] * w["appeal"][pool], k, len(rows))
                    else: got, beat[rows] = weighted(rng, pool, base_weight[pool], k, u[rows], day, week, policy.caps)
                    ids[rows], tier[rows] = got, 4

            # region Serve, click and charge, in the order people arrived
            r, c = np.nonzero(ids >= 0)
            if not len(r): continue
            ad, uu, tt = ids[r, c], u[r], tier[r, c]
            if cpc: cost = np.clip(beat[r, c] / w["appeal"][ad], np.minimum(RESERVE, w["bid"][ad]), w["bid"][ad])
            elif policy.rule == "auction":
                strength = (0.5 + w["q"][ad]) * np.where(niche[ad] == nc[r], 1.0, 0.35)
                cost = np.where(included[ad], 0, np.clip(beat[r, c] / strength, np.minimum(RESERVE, w["bid"][ad]), w["bid"][ad]))
            else: cost = price[ad]
            wk = week.key(uu, ad)
            p = CTR * RELV[tt] * POSITION[c] * w["appeal"][ad] * REPEAT_DECAY ** np.minimum(week.c[wk], 8)
            click = rng.random(len(r)) < p
            if policy.kind != "flat":                          # Stop an ad the moment its money or quota is spent.
                o = np.argsort(ad, kind="stable")
                co, ao = click[o].astype(np.int64), ad[o]
                before = np.cumsum(co) - co
                first = np.r_[True, ao[1:] != ao[:-1]]
                before -= np.repeat(before[first], np.diff(np.r_[np.nonzero(first)[0], len(ao)]))
                keep = np.empty(len(ad), bool)
                keep[o] = before < room_clicks[ao]
                r, c, ad, uu, tt, click, wk, cost = (x[keep] for x in (r, c, ad, uu, tt, click, wk, cost))
            dk = day.key(uu, ad)
            uniq = np.unique(dk)
            pairs_day += int((day.c[uniq] == 0).sum())
            np.add.at(day.c, dk, 1)
            np.add.at(week.c, wk, 1)
            imps += np.bincount(ad, minlength=n_ads)
            got_clicks = np.bincount(ad[click], minlength=n_ads)
            clicks += got_clicks
            day_clicks += got_clicks
            worth = w["value"][ad] * RELV[tt] * click
            gained += np.bincount(ad, worth, n_ads)
            if policy.kind != "flat":
                bill = np.bincount(ad, cost * click, n_ads)
                day_spend += bill
                spend += bill
                tier_cost += np.bincount(tt, cost * click, 5)
            tier_value += np.bincount(tt, worth, 5)
            tier_imps += np.bincount(tt, minlength=5)
            tier_clicks += np.bincount(tt, click, 5)
            if hybrid and policy.caps: muted.c[muted.key(uu[click], ad[click])] = 1
            shown += len(np.unique(r))
            filled += len(r)
            if cpc:
                now = ~hit & (day_spend > 0) & (w["budget"] - day_spend < price)
                if now.any():
                    drained_at += [(s + 1) / 4] * int(now.sum())
                    hit |= now
            # endregion
        drained += int(hit.sum())

    if policy.kind == "flat": spend[:] = FLAT_PRICE
    on = live
    li, lc = imps[on] / DAYS, clicks[on] / DAYS
    paid = on & ~included & (spend > 0)
    rank = np.sort(imps[on])[::-1]
    roi = gained[paid] / spend[paid] if paid.any() else np.array([np.nan])
    target = {"flat": np.nan, "cpc": w["budget"].sum() * DAYS,
              "hybrid": quota[on].sum() if hybrid else np.nan}[policy.kind]
    used = {"flat": np.nan, "cpc": spend.sum(), "hybrid": clicks[on].sum()}[policy.kind]
    return {
        "rails_day": rails / DAYS, "rail_fill": shown / rails, "slot_fill": filled / (rails * k),
        "live": int(on.sum()), "queued": queued, "priced_out": priced_out, "gated": gated,
        "imp_mean": li.mean(), "imp_med": np.median(li), "imp_p10": np.percentile(li, 10),
        "clk_mean": lc.mean(), "clk_med": np.median(lc), "no_click": float((clicks[on] == 0).mean()),
        "no_imp": float((imps[on] == 0).mean()),
        "freq": filled / max(pairs_day, 1), "repeats": (filled - pairs_day) / (DAYS * n_users),
        "top10": rank[:max(1, len(rank) // 10)].sum() / max(rank.sum(), 1),
        "whale_share": imps[w["whale"]].sum() / max(imps.sum(), 1),
        "cpc": spend[on].sum() / max(clicks[on & ~included].sum(), 1), "roi": gained[paid].sum() / max(spend[paid].sum(), 1e-9),
        "roi_med": float(np.median(roi)), "lose": float((roi < 1).mean()),
        "budget_used": used / target if target == target and target else np.nan,
        "drained": drained / (n_ads * DAYS) if cpc else np.nan,
        "drain_hour": float(np.median(drained_at)) if drained_at else np.nan,
        "revenue_day": spend[on].sum() / DAYS, "quality": float((imps * w["q"]).sum() / max(imps.sum(), 1)),
        "junk_imps": tier_imps[3:].sum() / max(tier_imps.sum(), 1),
        "junk_ctr": tier_clicks[3:].sum() / max(tier_imps[3:].sum(), 1),
        "good_ctr": tier_clicks[:3].sum() / max(tier_imps[:3].sum(), 1),
        "junk_roi": tier_value[3:].sum() / tier_cost[3:].sum() if tier_cost[3:].sum() else np.nan,
        "good_roi": tier_value[:3].sum() / tier_cost[:3].sum() if tier_cost[:3].sum() else np.nan,
        "junk_cost": tier_cost[3:].sum() / max(tier_cost.sum(), 1e-9),
        "card": float(np.average(card, weights=w["demand"])) if hybrid else np.nan,
    }


# region Reporting
def mean_of(runs):
    return {key: float(np.nanmean([r[key] for r in runs])) if any(r[key] == r[key] for r in runs) else float("nan")
            for key in runs[0]}


def _job(args):
    (policy, ads, users, kw), seed = args
    return simulate(policy, ads, users, seed=seed, **kw)


def run_all(tables, seeds):
    """Run every (policy, ads, users, options) x seed once, in parallel, biggest first."""
    specs = {}
    for _, rows, _ in tables:
        for _, _, spec in rows: specs.setdefault(repr(spec), spec)
    jobs = sorted(((spec, s) for spec in specs.values() for s in seeds), key=lambda j: -j[0][1] * j[0][2])
    with ProcessPoolExecutor(min(6, max(1, (os.cpu_count() or 2) // 2))) as pool:
        results = {}
        for (spec, _), r in zip(jobs, pool.map(_job, jobs)):
            results.setdefault(repr(spec), []).append(r)
            print(f"  {len(results)}/{len(specs)} {spec[0].kind} {spec[1]:,} ads {spec[2]:,} users", file=sys.stderr, flush=True)
    return {key: mean_of(runs) for key, runs in results.items()}


PCT = {"rail_fill", "slot_fill", "no_click", "no_imp", "top10", "whale_share", "lose", "budget_used", "drained",
       "junk_imps", "junk_ctr", "good_ctr", "junk_cost"}


def show(title, rows, cols):
    print(f"\n### {title}\n")
    print("| " + " | ".join(["regime", "model"] + cols) + " |")
    print("| " + " | ".join(":--" if i < 2 else "--:" for i in range(len(cols) + 2)) + " |")
    for name, model, r in rows:
        cells = []
        for c in cols:
            v = r[c]
            cells.append("-" if v != v else f"{v:.1%}" if c in PCT else f"{v:,.0f}" if abs(v) >= 100 else f"{v:.2f}")
        print("| " + " | ".join([name, model] + cells) + " |")
    sys.stdout.flush()


def ceilings():
    print("\n### Arithmetic ceiling: every slot filled, nothing about relevance\n")
    print("| regime | ads | users | slots/day | views/ad/day | clicks/ad/day | clicks/ad/flight | at real activity: clicks/ad/flight |")
    print("| :-- | --: | --: | --: | --: | --: | --: | --: |")
    for name, ads, users in REGIMES:
        s = users * SESSIONS * SLOTS
        print(f"| {name} | {ads:,} | {users:,} | {s:,.0f} | {s / ads:,.1f} | {s / ads * CTR:,.2f} | {s / ads * CTR * 7:,.1f} | {s / ads * CTR * 7 * DAILY_ACTIVE:,.2f} |")


def main():
    t0, quick = time.time(), "--quick" in sys.argv
    regimes = [r for r in REGIMES if not quick or r[2] <= 20_000]
    models = (("flat", FLAT), ("cpc", CPC), ("hybrid", HYBRID))
    core = [(n, label, (pol, a, u, {})) for n, a, u in regimes for label, pol in models]
    real = [(n, label, (pol, a, max(round(u * DAILY_ACTIVE), 1), {}))
            for n, a, u in (regimes[:2] if quick else REGIMES[:3]) for label, pol in models]
    tables = [
        ("Delivery (live ads only)", core, ["rail_fill", "slot_fill", "live", "queued", "priced_out", "gated", "imp_mean", "imp_med", "imp_p10", "clk_mean", "clk_med", "no_click", "no_imp"]),
        ("Fatigue and fairness", core, ["freq", "repeats", "top10", "whale_share", "quality", "junk_imps"]),
        ("Money", core, ["cpc", "roi", "roi_med", "lose", "budget_used", "drained", "drain_hour", "revenue_day", "card"]),
        ("CPC with pacing off: how fast a daily budget drains",
         [(n, "cpc, unpaced", (replace(CPC, paced=False), a, u, {})) for n, a, u in regimes], ["drained", "drain_hour", "budget_used", "rail_fill", "freq"]),
        ("The always-on rail, isolated",
         [(n, label, (pol, a, u, {})) for n, a, u in regimes if n[0] in "125"
          for label, pol in (("hybrid, floor", HYBRID), ("hybrid, always on", replace(HYBRID, always_on=True)))],
         ["rail_fill", "junk_imps", "good_ctr", "junk_ctr", "good_roi", "junk_roi", "junk_cost", "roi", "revenue_day"]),
        ("Only the rotation rule changes (floor, caps and admission held)",
         [(n, rule, (replace(HYBRID, rule=rule), a, u, {})) for n, a, u in regimes if n[0] in "24" for rule in ("turn", "weighted", "auction")],
         ["rail_fill", "imp_med", "imp_p10", "no_click", "top10", "whale_share", "quality", "freq", "cpc", "roi", "lose", "revenue_day"]),
        ("The same regimes at the forecast's activity (5.25% of users on a day)", real,
         ["rail_fill", "live", "queued", "priced_out", "imp_mean", "clk_mean", "no_click", "cpc", "roi", "lose", "budget_used", "revenue_day"]),
        ("Sensitivity: how finely the market is cut, at 1 Early",
         [("1 Early", f"{12 * per} niches", (HYBRID, 50, 1_000, {"per": per})) for per in (5, 10, 20, 40)],
         ["rail_fill", "slot_fill", "imp_mean", "clk_mean", "freq", "revenue_day"]),
        ("Sensitivity: slots in a rail, at 2 Growth",
         [("2 Growth", f"{k} slots", (replace(HYBRID, slots=k), 700, 10_000, {})) for k in (1, 2, 3)],
         ["rail_fill", "slot_fill", "imp_mean", "clk_mean", "freq", "repeats", "revenue_day", "roi"]),
    ]
    results = run_all(tables, (1,) if quick else (1, 2, 3))
    ceilings()
    for title, rows, cols in tables: show(title, [(n, label, results[repr(spec)]) for n, label, spec in rows], cols)
    print(f"\nRan in {time.time() - t0:.0f} s.")


if __name__ == "__main__":
    main()
# endregion
