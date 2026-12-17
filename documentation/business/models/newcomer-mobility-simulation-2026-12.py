"""Newcomer mobility simulation, December 2026: the cold start against incumbent dominance.

An agent-based market of 2,000 buyers and 500 sellers over 180 days, after a 45-day burn-in without the
newcomers. Two things are kept apart on purpose:

  RULES        Projective's own mechanics, ported from the code and finance-model.md: the quality score, Best
               match, the semantic blend, the deadline lens, Standing, the per-client commission brackets, the
               double-blind reveal, promoted placements. `--fixtures` prints cases to check against the
               TypeScript. No number here is a guess.
  ASSUMPTIONS  How buyers and sellers behave. No Projective data exists yet, so every one that matters is a
               RANGE, redrawn in every run. An interval below is therefore uncertainty about behaviour, not
               just luck.

Run:  python newcomer-mobility-simulation-2026-12.py              (every table, 300 runs; about 26 minutes with 8 workers)
      python newcomer-mobility-simulation-2026-12.py --quick      (28 runs)
      python newcomer-mobility-simulation-2026-12.py --workers=6  (fewer processes, less memory)
      python newcomer-mobility-simulation-2026-12.py --fixtures   (JSON cases for the port check)
Needs numpy and numba. Seeds are fixed, so a rerun gives the same figures.
"""
import json
import math
import os
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from typing import NamedTuple

for _k in ("OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "OMP_NUM_THREADS"): os.environ.setdefault(_k, "1")   # one core a worker
os.environ.setdefault("NUMBA_CACHE_DIR", os.path.join(tempfile.gettempdir(), "newcomer-mobility-numba"))

import numba as nb
import numpy as np

# region Rules (ported; never tuned)
MIN_SCORE = np.array([0., 55., 70., 82., 92.])          # org.standing_levels, 00005020
MIN_STAGES = np.array([0, 5, 20, 50, 120])
RUNG_WEIGHT = np.array([1.00, 1.05, 1.10, 1.15, 1.20])
PROPOSAL_BONUS = np.array([0, 10, 20, 30, 40])
EARNED_PLACEMENTS = np.array([0, 0, 1, 2, 3])           # a calendar quarter
W_SENTIMENT, W_VOLUME, W_EFFICIENCY, W_BOOST, W_TEXT = 1.75, 1.00, 1.75, 1.25, 6.00   # search.search_weights
PRIOR_REVIEWS, VOLUME_SATURATION, SEMANTIC_BLEND = 5., 50., 0.5
PAGE = 18                                               # ExploreBackendService FEED_PAGE
S_COMPLETION, S_ON_TIME, S_REVIEWS, S_DISPUTE, S_TENURE = 25., 35., 20., 15., 5.      # standing_weight_*
MIN_HISTORY, HALF_LIFE = 5, 180.
PROMO_CLICKS, PROMO_MAX_DAYS, PROMO_INTERVAL, PROMO_MIN_LIVE, PROMO_MIN_VIEWS = 10, 28, 7, 3, 40.
PRO_PRICE, PRO_TEAM_PRICE = 12.99, 29.00
# endregion

# region Assumptions
DAYS, BURN = 180, 45
N_BUYERS, N_SELLERS = 2_000, 500
SPEND = 2_500.        # GBP a buyer a year: the forecast workbook's Base. Posting is scaled so spend lands on it.
SESSIONS = 900.       # Searches and browses a day: 15% of buyers on a day x 3 (promoted-placements simulation).
N_SAT, N_MICRO = 6, 10                                  # 6 crowded niches, 10 narrow ones
SAT_SUPPLY = 0.66                                       # share of sellers in the crowded ones
FILL_SEARCH, FILL_BRIEF = 0.60, 0.50   # Horton (2016), cited in Galperin & Greppi: about half of posts never fill.

COHORTS = ["Newcomer solo", "Newcomer solo, strong profile", "Rising solo (L2-L3)", "Established solo (L4-L5)",
           "New team", "Established agency (L4-L5)"]
COHORT_N = [140, 60, 130, 90, 35, 45]
PRO_SHARE = [.10, .10, .25, .40, .25, .50]
APPLY = [.50, .50, .40, .20, .40, .25]                  # chance of applying to a brief in their niche

# Redrawn in every run: (low, high, where it comes from)
PRIORS = {
    "beta_t": (1.0, 2.5, "Log-odds a full reputation adds over none, mid-size job. Mill (2011) table: 0.020-0.045 per ln(reviews+1) at ~12.7 bids a project."),
    "beta_p": (1.0, 2.5, "Log-odds lost per log-unit of price. Estimate."),
    "beta_geo": (0.16, 0.55, "Log-odds a hub buyer takes off a regional seller. 15% to 42% fewer wins, Galperin et al. (2015, 2017). Halves as reviews build."),
    "port": (0.15, 0.45, "Share of the missing reputation that a verified portfolio and qualifications stand in for. Estimate; Kassi & Lehdonvirta find certificates work by lowering uncertainty."),
    "vis": (1.25, 1.80, "Click multiplier of a high-CTR cover and photo. The brief defines it as high; Airbnb's verified photos moved demand 9% (Zhang)."),
    "gamma": (0.85, 0.93, "Chance a buyer looks at the next card after this one. Estimate."),
    "micro_demand": (0.40, 0.60, "Share of demand in the narrow niches, which hold 34% of sellers. Estimate."),
    "p_date": (0.15, 0.45, "Share of hiring searches that name a date. Estimate: the control is new."),
    "repeat": (0.35, 0.60, "Chance a happy client's next job goes straight back to the same seller. Forecast workbook: 0.50-0.65."),
    "p_review": (0.40, 0.75, "Chance a client reviews a finished project. Estimate."),
    "beta_team": (0.30, 1.20, "Log-odds a team gains on multi-skill work. Estimate; the premise of strategy.md."),
    "q_gap": (0.00, 0.50, "How far incumbents' true quality sits above newcomers', in standard deviations. Estimate."),
}
# endregion


class Theta(NamedTuple):
    beta_t: float; beta_p: float; beta_geo: float; port: float; vis: float; gamma: float; micro_demand: float
    p_date: float; repeat: float; p_review: float; beta_team: float; q_gap: float
    u0_search: float; u0_brief: float; rate: float


class Policy(NamedTuple):
    boost: float = W_BOOST       # the Discovery Boost's coefficient
    boost_days: float = 90.      # newcomerDays
    taper: float = 0.            # 1: the boost steps down by rung (100%, 60%, 25%, 0) instead of ending at L2
    explore: float = 0.          # 1: the boost is redrawn 0-2x each search, same mean, so newcomers take turns
    slot: float = 0.             # >0: one L1 seller is lifted to this place on page one when none stands above it
    app_seen: float = 0.         # 1: the client's list shows two L1 applicants in the part they read
    enforce: float = 0.          # proposal_allowance_enforced
    week_free: float = 50.       # weekly_proposals, Free
    shadow: float = 0.           # 1: a stage delivered through a team counts toward the member's own rung and reviews
    reveal: float = 30.          # days before a one-sided review shows
    fee_mode: float = 0.         # 0 canon; 1 the brief's 8% to 6.5% by Standing with a 5% buyer fee
    legacy_load: float = 0.      # the retired workload coefficient (1.50 before Decision #769)
    panic: float = 0.            # 1: a newcomer with no sale cuts the price 10% every 21 days, to half
    starter: float = 0.          # extra boost with no reviews, fading to nothing at 5 reviews
    l1_days: float = 1e9         # how long the boost lasts for a seller still at L1 (canon: no end)
    app_rank: float = 0.         # 1: the client's applicant list is sorted by quality score instead of newest first


# region Scoring
@nb.njit(cache=True)
def quality_score(prior, n, rating, efficiency, boosted, rung_weight, boost):
    """ranking.ts scoreItem, without a penalty: standing x (sentiment + volume + efficiency + boost)."""
    shrunk = (PRIOR_REVIEWS * prior + n * rating) / (PRIOR_REVIEWS + n)
    volume = min(1., math.log1p(n) / math.log1p(VOLUME_SATURATION))
    return rung_weight * (W_SENTIMENT * shrunk / 5. + W_VOLUME * volume + W_EFFICIENCY * efficiency + (boost if boosted else 0.))


@nb.njit(cache=True)
def stage_fee(amount, before, mode, level):
    """finance.fn_stage_fee_minor, in pounds, truncated to the penny; mode 1 is the brief's schedule."""
    if mode > 0: return max(min(1., amount), math.floor(amount * 100 * (.08 - .00375 * (level - 1))) / 100)
    left, at, fee = amount, before, 0.
    for end, rate in ((1000., .12), (4000., .10), (1e18, .08)):
        part = min(left, max(0., end - at))
        fee += part * rate
        left -= part
        at += part
        if left <= 0: break
    return max(min(1., amount), math.floor(fee * 100 + 1e-7) / 100)


@nb.njit(cache=True)
def deadline_fit(late, within):
    """deadlineFit, delivery-forecast.ts."""
    if late <= 0: return 1.
    return max(.2, 1 - .15 * late * math.sqrt(2. / max(1., within)))


@nb.njit(cache=True)
def predicted_days(job, queue_days, pace, ratio):
    """predictedDeliveryDays, delivery-forecast.ts."""
    job = max(1., job)
    return max(1., math.ceil(max(job * ratio, queue_days / pace + job / pace) - 1e-6))


@nb.njit(cache=True)
def standing(completion, on_time, reviews, dispute_free, tenure_days, stages):
    """org.fn_recompute_standing and fn_level_for_score."""
    score = (S_COMPLETION * completion + S_ON_TIME * on_time + S_REVIEWS * reviews / 5. + S_DISPUTE * dispute_free
             + S_TENURE * min(1., tenure_days / 365.))
    level = 1
    for k in range(5):
        if score >= MIN_SCORE[k] and stages >= MIN_STAGES[k]: level = k + 1
    return score, level
# endregion


TAPER = np.array([1., .6, .25, 0., 0.])
BANDS = np.array([500., 2500.])


# region Market
@nb.njit(cache=True)
def pick(cum):
    return min(np.searchsorted(cum, np.random.random() * cum[-1]), len(cum) - 1)


@nb.njit(cache=True)
def simulate(seed, th, pol, days, cohort, team, members, niche, pf0, vis, port, hub, pro, q, ot_logit, cap, lex,
             reviews0, rating0, stages0, on_time0, tenure0, junior_of, ref_rate, focal, book):
    """One market. Returns per-seller milestones and earnings, head-to-head tallies and market totals."""
    np.random.seed(seed)
    S, B, T = len(cohort), N_BUYERS, BURN + days
    n_niche = N_SAT + N_MICRO
    new = (cohort == 0) | (cohort == 1) | (cohort == 4)

    # Sellers by niche, demand by niche.
    start = np.zeros(n_niche + 2, np.int64)              # niche number n_niche has no demand: a seller kept out
    for j in range(S): start[niche[j] + 1] += 1
    start = np.cumsum(start)
    member_list, at = np.zeros(S, np.int64), start[:-1].copy()
    for j in range(S):
        member_list[at[niche[j]]] = j
        at[niche[j]] += 1
    demand = np.zeros(n_niche)
    for k in range(n_niche): demand[k] = (1 - th.micro_demand) / N_SAT if k < N_SAT else th.micro_demand / N_MICRO
    demand_cum = np.cumsum(demand)

    # Mutable seller state.
    pf = pf0.copy()
    n_rev, sum_rev = reviews0.astype(np.float64), reviews0 * rating0
    stages = stages0.copy()
    hist = np.minimum(stages0, 60).astype(np.float64)
    ot_num, ot_den, done, dropped = hist * on_time0, hist.copy(), hist.copy(), hist * .01
    samples, last_day = stages0.copy(), np.zeros(S)
    escrows, disputes = stages0.astype(np.float64), stages0 * .01
    level = np.ones(S, np.int64)
    score, quality, trust, trust_p, eff = np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S)
    boosted, young = np.zeros(S, np.bool_), np.zeros(S, np.bool_)
    load, load_avg, queue_days = np.zeros(S, np.int64), np.zeros(S), np.zeros(S)
    late_ratio = np.ones(S)
    props_week, props_total, props_peak = np.zeros(S), np.zeros(S), np.zeros(S)

    # Buyers.
    b_rate = np.cumsum(np.random.gamma(1.5, 1., B))
    b_home = np.zeros(B, np.int64)
    for b in range(B): b_home[b] = pick(demand_cum)
    b_hub = np.random.random(B) < .70
    b_price, b_trust = np.exp(np.random.normal(0, .35, B)), np.exp(np.random.normal(0, .35, B))
    rel = np.full((B, 6), -1, np.int64)
    rel_at = np.zeros(B, np.int64)
    pair = np.zeros((B, S), np.float32)
    for j in range(S):                                    # incumbents arrive with a client book
        for _ in range(book[j]):
            b = np.random.randint(0, B)
            b_home[b] = niche[j]
            rel[b, rel_at[b] % 6] = j
            rel_at[b] += 1
            pair[b, j] = 800. * math.exp(np.random.normal(0, .8))

    # Work in progress.
    J = 6000
    jb_on = np.zeros(J, np.bool_)
    jb_s, jb_b, jb_left, jb_doer = np.zeros(J, np.int64), np.zeros(J, np.int64), np.zeros(J, np.int64), np.full(J, -1, np.int64)
    jb_price, jb_d, jb_due, jb_fin, jb_late = np.zeros(J), np.zeros(J), np.zeros(J), np.zeros(J), np.zeros(J)
    jb_bad, jb_shadow = np.zeros(J), np.zeros(J, np.bool_)
    R = 4000
    rv_on, rv_day, rv_s, rv_r = np.zeros(R, np.bool_), np.zeros(R), np.zeros(R, np.int64), np.zeros(R)
    Q, A = 1500, 120
    br_on = np.zeros(Q, np.bool_)
    br_day, br_b, br_n, br_kind, br_st, br_multi = np.zeros(Q), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.bool_)
    br_budget, br_niche, br_within = np.zeros(Q), np.zeros(Q, np.int64), np.zeros(Q)
    br_app, br_t = np.zeros((Q, A), np.int64), np.zeros((Q, A))

    # Promotions: one running placement a seller, queued by niche.
    pr_live, pr_start, pr_clicks, pr_wait, pr_next = np.zeros(S, np.bool_), np.zeros(S), np.zeros(S), np.full(S, -1.), np.zeros(S)
    pr_plan, earned = np.zeros(S, np.bool_), np.zeros(S, np.int64)
    pr_flights, pr_total_clicks, pr_sales = np.zeros(S), np.zeros(S), np.zeros(S)

    # Outputs.
    first = np.full((S, 7), np.inf)                       # impression, click, reply, sale, GBP 1,000 net, L2, L3
    net = np.zeros(S)
    work_at = np.zeros(S)                                 # days of work by day 90
    net_at = np.zeros((S, 4))                             # 30, 60, 90, 180
    jobs, work_days, gross = np.zeros(S), np.zeros(S), np.zeros(S)
    imp = np.zeros(S)
    # [niche type, budget band, date named]: pools, won by incumbent, newcomer, someone else, nobody
    h2h = np.zeros((2, 3, 2, 5))
    # [niche type, band, date, who: free incumbent / near-capacity incumbent / newcomer]: seats, wins
    seats = np.zeros((2, 3, 2, 3, 2))
    pos = np.zeros((6, 3))                                # rank by state in crowded typed searches: sum, count, page one
    m = np.zeros(20)                                      # market totals
    gmv_by = np.zeros(6)
    won_by = np.zeros(6)
    u_buf, idx_buf = np.zeros(400), np.zeros(400, np.int64)
    tie = np.random.random(S) * 1e-6
    Z = np.random.normal(0, 1, 65536)                     # noise is read from a table at a random place: much faster
    key, fit, late, sims = np.zeros(400), np.ones(400), np.zeros(400), np.zeros(400)
    for t in range(T):
        d = t - BURN
        live_new = d >= 0

        # --- deliveries -------------------------------------------------------------------------------
        queue_days[:] = 0.
        for k in range(J):
            if not jb_on[k]: continue
            j, b = jb_s[k], jb_b[k]
            if jb_fin[k] > t:
                queue_days[j] += min(jb_d[k], max(1., jb_due[k] - t)) if jb_due[k] > t else min(jb_d[k], max(1., t - jb_due[k]))
                continue
            doer = jb_doer[k]
            for who in (j, doer):
                if who < 0: continue
                w = .5 ** ((t - last_day[who]) / HALF_LIFE)
                ot_num[who] *= w; ot_den[who] *= w; done[who] *= w; dropped[who] *= w
                last_day[who] = t
            if np.random.random() < (.02 if new[j] else .008):     # dropped: refunded, no review, no repeat
                dropped[j] += 1
                jb_on[k] = False
                load[j] -= 1
                if d >= 0: m[10] += 1
                continue
            credit = 1. if jb_late[k] <= 0 else 1. / (1. + jb_late[k] / math.sqrt(max(1., jb_d[k])))
            for who in (j, doer):
                if who < 0: continue
                ot_num[who] += credit; ot_den[who] += 1; done[who] += 1
                samples[who] += 1
            late_ratio[j] = .9 * late_ratio[j] + .1 * min(4., (jb_d[k] + jb_late[k]) / jb_d[k])
            stages[j] += 1
            if doer >= 0:
                jb_shadow[k] = True
                if pol.shadow > 0: stages[doer] += 1
            escrows[j] += 1
            disputed = np.random.random() < .012 + (.03 if jb_late[k] > 0 else 0.) + .008 * max(0., -q[j])
            if disputed: disputes[j] += 1
            p = jb_price[k] * (.5 if disputed else 1.)
            fee = stage_fee(p, pair[b, j], pol.fee_mode, level[j])
            pair[b, j] += p
            got = p - fee
            if doer >= 0:                                           # the split pays the member who did it 70%
                net[doer] += .7 * got
                work_days[doer] += jb_d[k]
                jobs[doer] += 1
                got *= .3
                if d >= 0:
                    if first[doer, 3] == np.inf: first[doer, 3] = d
                    if net[doer] >= 1000 and first[doer, 4] == np.inf: first[doer, 4] = d
            net[j] += got
            gross[j] += p
            work_days[j] += jb_d[k]
            if d >= 0:
                if net[j] >= 1000 and first[j, 4] == np.inf: first[j, 4] = d
                m[0] += p
                gmv_by[cohort[j]] += p
                m[1] += fee + (min(50., .035 * p) if pol.fee_mode == 0 else .05 * p)
                m[2] += 1
                m[3] += jb_late[k] > 0
                m[4] += disputed
            if jb_late[k] > 0: jb_bad[k] += .5
            if disputed: jb_bad[k] += 1.5
            jb_left[k] -= 1
            if jb_left[k] > 0:
                begin(k, t, j, q, ot_logit, load, cap, jb_price, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
                continue
            jb_on[k] = False
            load[j] -= 1
            r = min(5., max(1., np.round(4.75 + .22 * q[j] - jb_bad[k] + np.random.normal(0, .45))))
            if d >= 0:
                m[5] += 1; m[6] += r; m[7] += r <= 3
            if r >= 4:
                rel[b, rel_at[b] % 6] = j
                rel_at[b] += 1
            else:
                for z in range(6):
                    if rel[b, z] == j: rel[b, z] = -1
            if np.random.random() < th.p_review:
                lag = float(np.random.randint(1, 8))
                back = float(np.random.randint(1, 8)) if np.random.random() < .7 else pol.reveal
                for z in range(R):
                    if not rv_on[z]:
                        rv_on[z], rv_day[z], rv_s[z], rv_r[z] = True, t + max(lag, back), j, r
                        break
                if jb_shadow[k] and pol.shadow > 0 and junior_of[j] >= 0:
                    for z in range(R):
                        if not rv_on[z]:
                            rv_on[z], rv_day[z], rv_s[z], rv_r[z] = True, t + max(lag, back), junior_of[j], r
                            break

        for z in range(R):
            if rv_on[z] and rv_day[z] <= t:
                n_rev[rv_s[z]] += 1; sum_rev[rv_s[z]] += rv_r[z]
                rv_on[z] = False

        # --- Standing and the quality score ------------------------------------------------------------
        corpus = sum_rev.sum() / max(1., n_rev.sum())
        own = np.array([ot_num[j] / ot_den[j] for j in range(S) if samples[j] >= MIN_HISTORY and ot_den[j] > 0])
        base = np.median(own) if len(own) else .5
        for j in range(S):
            on_time = ot_num[j] / ot_den[j] if samples[j] >= MIN_HISTORY else base
            avg = sum_rev[j] / n_rev[j] if n_rev[j] > 0 else 0.
            bayes = (5 * corpus + sum_rev[j]) / (5 + n_rev[j]) if n_rev[j] > 0 else 0.
            completion = done[j] / (done[j] + dropped[j]) if done[j] + dropped[j] > 0 else 0.
            tenure = tenure0[j] + (max(0, d) if new[j] else t)
            score[j], lv = standing(completion, on_time, bayes, 1 - disputes[j] / escrows[j] if escrows[j] > 0 else 0., tenure, stages[j])
            level[j] = lv
            eff[j] = on_time
            if d >= 0:
                if lv >= 2 and first[j, 5] == np.inf: first[j, 5] = d
                if lv >= 3 and first[j, 6] == np.inf: first[j, 6] = d
            clean = n_rev[j] == 0 or avg >= 4.
            coefficient = pol.boost + pol.starter * max(0., 1 - n_rev[j] / 5.)
            young[j] = tenure <= 90
            if pol.taper > 0:
                boosted[j] = clean and (lv <= 3 or tenure <= pol.boost_days)
                if tenure > pol.boost_days: coefficient *= TAPER[lv - 1]
            else:
                boosted[j] = clean and (tenure <= pol.boost_days or (lv == 1 and tenure <= pol.l1_days))
            quality[j] = quality_score(corpus, n_rev[j], avg, eff[j], boosted[j], RUNG_WEIGHT[lv - 1], coefficient)
            if pol.legacy_load > 0: quality[j] += RUNG_WEIGHT[lv - 1] * pol.legacy_load * (1 - min(1., load[j] / cap[j]))
            vol = min(1., math.log1p(n_rev[j]) / math.log1p(VOLUME_SATURATION))
            shine = min(1.05, max(-.4, (avg - 3.5) / 1.2)) if n_rev[j] > 0 else 0.
            trust[j] = .7 * vol * shine + .3 * (lv - 1) / 4.
            trust_p[j] = trust[j] + th.port * port[j] * (1 - max(0., trust[j]))
            load_avg[j] = .97 * load_avg[j] + .03 * load[j]
            if pol.panic > 0 and new[j] and d > 0 and d % 21 == 0 and first[j, 3] == np.inf: pf[j] = max(.5 * pf0[j], pf[j] * .9)
        if t % 7 == 0:
            for j in range(S):
                props_peak[j] = max(props_peak[j], props_week[j])
                props_week[j] = 0.

        # --- promotions --------------------------------------------------------------------------------
        if t % 91 == 0:
            for j in range(S): earned[j] = EARNED_PLACEMENTS[level[j] - 1]
        for k in range(n_niche):
            room = max(PROMO_MIN_LIVE, int(SESSIONS * demand[k] / PROMO_MIN_VIEWS))
            running = 0
            for z in range(start[k], start[k + 1]):
                j = member_list[z]
                if pr_live[j] and (pr_clicks[j] >= PROMO_CLICKS or t - pr_start[j] >= PROMO_MAX_DAYS):
                    pr_live[j] = False
                    pr_next[j] = max(t, pr_start[j] + PROMO_INTERVAL) if pr_plan[j] else t
                running += pr_live[j]
                wants = (pro[j] and t >= pr_next[j]) or earned[j] > 0
                if pr_wait[j] < 0 and not pr_live[j] and wants and (live_new or not new[j]) and eff[j] >= .4: pr_wait[j] = t + np.random.random()
            while running < room:
                best = -1
                for z in range(start[k], start[k + 1]):
                    j = member_list[z]
                    if pr_wait[j] >= 0 and not pr_live[j] and (best < 0 or pr_wait[j] < pr_wait[best]): best = j
                if best < 0: break
                pr_live[best], pr_start[best], pr_clicks[best], pr_wait[best] = True, t, 0., -1.
                pr_plan[best] = pro[best] and t >= pr_next[best]
                if not pr_plan[best]: earned[best] -= 1
                if d >= 0: pr_flights[best] += 1
                running += 1

        # --- browsing, then hiring ---------------------------------------------------------------------
        n_browse = np.random.poisson(SESSIONS)
        n_post = np.random.poisson(th.rate)
        for s in range(n_browse + n_post):
            intent = s >= n_browse
            b = pick(b_rate)
            ni = b_home[b] if np.random.random() < .7 else pick(demand_cum)
            kind, budget, n_st, multi, within = 0, 0., 1, False, 0.
            if intent:
                x = np.random.random()
                if x < .55:
                    budget = min(500., max(5., 60. * math.exp(np.random.normal(0, .7))))
                elif x < .88:
                    kind, budget = 1, min(2500., max(100., 600. * math.exp(np.random.normal(0, .6))))
                    n_st, multi = np.random.randint(1, 4), np.random.random() < .20
                else:
                    kind, budget = 2, min(20000., max(2000., 4000. * math.exp(np.random.normal(0, .5))))
                    n_st, multi = np.random.randint(3, 7), np.random.random() < .60
                if d >= 0: m[8] += 1
                job_days = n_st * min(30., max(1., np.round(3. * math.sqrt(budget / n_st / 100.))))
                if np.random.random() < th.p_date:
                    want = job_days * np.random.uniform(.8, 1.6)
                    within = 30.
                    for o in (1., 2., 3., 7., 14., 30.):
                        if want <= o:
                            within = o
                            break

                # A happy client goes straight back.
                back = -1
                for z in range(6):
                    j = rel[b, (rel_at[b] - 1 - z) % 6]
                    if j >= 0 and niche[j] == ni:
                        back = j
                        break
                if back >= 0 and np.random.random() < th.repeat and (load[back] < cap[back] or np.random.random() < .5):
                    hire(back, b, budget * pf[back], n_st, t, jb_on, jb_s, jb_b, jb_left, jb_price, jb_bad, jb_shadow, load,
                         q, ot_logit, cap, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
                    if d >= 0:
                        m[9] += 1; m[11] += 1; won_by[cohort[back]] += 1; jobs[back] += 1
                        if first[back, 3] == np.inf: first[back, 3] = d
                    continue

                # A brief: sellers apply, and the client decides 3 to 10 days later.
                if np.random.random() < (.35, .50, .65)[kind]:
                    slot = -1
                    for z in range(Q):
                        if not br_on[z]:
                            slot = z
                            break
                    if slot < 0: continue
                    wait = float(np.random.randint(3, 11))
                    count = 0
                    for hop in range(3):
                        kk = ni if hop == 0 else np.random.randint(0, n_niche)
                        if hop > 0 and kk == ni: continue
                        for z in range(start[kk], start[kk + 1]):
                            j = member_list[z]
                            if new[j] and not live_new: continue
                            chance = APPLY_ARR[cohort[j]] * (1. if hop == 0 else .12)
                            if load[j] >= cap[j]: chance *= .25
                            if team[j] and kind == 0: chance *= .25
                            if np.random.random() > chance: continue
                            if pol.enforce > 0 and props_week[j] >= (3 * pol.week_free if pro[j] else pol.week_free) + PROPOSAL_BONUS[level[j] - 1]: continue
                            props_week[j] += 1
                            if d >= 0: props_total[j] += 1
                            lag = np.random.exponential(1.5 if new[j] else 2.5)
                            if lag < wait and count < A:
                                br_app[slot, count], br_t[slot, count] = j if hop == 0 else -j - 1, lag
                                count += 1
                    br_on[slot], br_day[slot], br_b[slot], br_n[slot], br_kind[slot] = True, t + wait, b, count, kind
                    br_st[slot], br_multi[slot], br_budget[slot], br_niche[slot], br_within[slot] = n_st, multi, budget, ni, within
                    if d >= 0: m[12] += 1
                    continue

            # A search: typed (65%), a category browse (15%) or a Home rail (20%).
            r = np.random.random()
            typed, home = r < .65, r >= .80
            lo, hi = start[ni], start[ni + 1]
            n = 0
            z1, z2 = np.random.randint(0, 65536), np.random.randint(0, 65536)
            for z in range(lo, hi):
                j = member_list[z]
                if new[j] and not live_new: continue
                if home and not (n_rev[j] >= 1 or port[j] >= .5 or vis[j] >= .5): continue   # the rails' 50-point bar
                g = quality[j]
                if pol.explore > 0 and boosted[j]: g += RUNG_WEIGHT[level[j] - 1] * pol.boost * (2 * np.random.random() - 1)
                match = min(1., max(0., lex[j] + .08 * Z[(z1 + n) & 65535]))
                u_buf[n] = -(g + (W_TEXT * match if typed else 0.) + tie[j])
                idx_buf[n] = j
                n += 1
            if n == 0: continue
            order = np.argsort(u_buf[:n])
            ranked = idx_buf[:n][order]
            if within <= 0: late[:n] = 0.
            else:
                for z in range(n):
                    j = ranked[z]
                    pace = min(10., max(1., load_avg[j])) if samples[j] >= MIN_HISTORY else 1.
                    ratio = late_ratio[j] if samples[j] >= MIN_HISTORY else 1.
                    late[z] = max(0., predicted_days(job_days, queue_days[j], pace, ratio) - within)
                    fit[z] = deadline_fit(late[z], within)
            if typed:
                best_sim = 0.
                for z in range(n):
                    sims[z] = max(.2, .38 + .15 * (lex[ranked[z]] - .6) + .012 * Z[(z2 + z) & 65535])
                    best_sim = max(best_sim, sims[z])
                for z in range(n):
                    key[z] = -((1 - SEMANTIC_BLEND) * (1 - z / n) + SEMANTIC_BLEND * sims[z] / best_sim) * (fit[z] if within > 0 else 1.)
            elif within > 0:
                for z in range(n): key[z] = -quality[ranked[z]] * fit[z]
            if typed or within > 0:
                o2 = np.argsort(key[:n])
                ranked = ranked[o2]
                late[:n] = late[:n][o2]
            if pol.slot > 0 and n > pol.slot:
                cut = int(pol.slot)
                have = False
                for z in range(cut): have = have or (level[ranked[z]] == 1 and boosted[ranked[z]])
                if not have:
                    pool = [z for z in range(cut, n) if level[ranked[z]] == 1 and boosted[ranked[z]]]
                    if len(pool):
                        z0 = pool[np.random.randint(0, len(pool))]
                        keep, keep_late = ranked[z0], late[z0]
                        for z in range(z0, cut - 1, -1): ranked[z], late[z] = ranked[z - 1], late[z - 1]
                        ranked[cut - 1], late[cut - 1] = keep, keep_late
            if d >= 0 and typed and ni < N_SAT and within == 0:
                for z in range(n):
                    j = ranked[z]
                    st = (0 if level[j] == 1 and n_rev[j] == 0 else 1) if level[j] == 1 else (2 if young[j] else 3) if level[j] <= 3 else level[j]
                    pos[st, 0] += z + 1; pos[st, 1] += 1; pos[st, 2] += z < PAGE

            # The promoted card sits at the head of the rail and changes nothing beneath it.
            chosen_promo = -1
            total = 0.
            for z in range(lo, hi):
                if pr_live[member_list[z]]: total += .5 + eff[member_list[z]]
            if total > 0 and not home:
                x = np.random.random() * total
                for z in range(lo, hi):
                    j = member_list[z]
                    if pr_live[j]:
                        x -= .5 + eff[j]
                        if x <= 0:
                            chosen_promo = j
                            break

            click0 = .28 if intent else .05
            ncons = 0
            cons, cons_late = np.zeros(40, np.int64), np.zeros(40)
            via_promo = False
            look = 1.
            for z in range(-1, n):
                if z < 0:
                    j = chosen_promo
                    if j < 0: continue
                else:
                    if z > 0: look *= th.gamma * (.5 if z == PAGE else 1.)
                    if look < .004: break
                    if np.random.random() > look: continue
                    j = ranked[z]
                if d >= 0:
                    imp[j] += 1
                    if first[j, 0] == np.inf: first[j, 0] = d
                pc = click0 * (1 + (th.vis - 1) * vis[j]) * math.exp(.5 * (trust[j] - .4)) * pf[j] ** -.4 * (.8 if z < 0 else 1.)
                if np.random.random() < pc:
                    if d >= 0 and first[j, 1] == np.inf: first[j, 1] = d
                    if z < 0:
                        pr_clicks[j] += 1
                        if d >= 0: pr_total_clicks[j] += 1
                    if ncons < 40:
                        dup = False
                        for y in range(ncons): dup = dup or cons[y] == j
                        if not dup:
                            cons[ncons], cons_late[ncons] = j, late[z] if z >= 0 else 0.
                            ncons += 1
                            if z < 0: via_promo = True
            if not intent: continue

            winner = choose(cons[:ncons], cons_late[:ncons], th, th.u0_search, budget, kind, multi, within, b_hub[b], b_price[b],
                            b_trust[b], trust_p, pf, hub, n_rev, q, lex, team, load, cap)
            if d >= 0:
                tally(h2h, seats, ranked[:min(n, PAGE)], winner, ni, budget, within, level, load, cap, new)
                m[13] += 1
            if winner >= 0:
                hire(winner, b, budget * pf[winner], n_st, t, jb_on, jb_s, jb_b, jb_left, jb_price, jb_bad, jb_shadow, load,
                     q, ot_logit, cap, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
                if d >= 0:
                    m[9] += 1; m[14] += 1; won_by[cohort[winner]] += 1; jobs[winner] += 1
                    if via_promo and winner == chosen_promo: pr_sales[winner] += 1
                    if first[winner, 3] == np.inf: first[winner, 3] = d

        # --- briefs that close today -------------------------------------------------------------------
        for s in range(Q):
            if not br_on[s] or br_day[s] > t: continue
            br_on[s] = False
            b, n = br_b[s], br_n[s]
            winner = -1
            if n > 0:
                order = np.argsort(br_t[s, :n])[::-1]            # newest first, live-members.ts
                read = min(n, 3 + np.random.poisson(9))
                if pol.app_rank > 0: order = np.argsort(np.array([-quality[br_app[s, z] if br_app[s, z] >= 0 else -br_app[s, z] - 1] for z in range(n)]))
                who = np.array([br_app[s, order[z]] for z in range(n)])
                if pol.app_seen > 0:
                    seen = 0
                    for z in range(read):
                        j = who[z] if who[z] >= 0 else -who[z] - 1
                        seen += level[j] == 1
                    z = read
                    while seen < 2 and z < n:
                        j = who[z] if who[z] >= 0 else -who[z] - 1
                        if level[j] == 1:
                            who[z], who[read - 1 - seen] = who[read - 1 - seen], who[z]
                            seen += 1
                        z += 1
                cons = np.zeros(read, np.int64)
                off = np.zeros(read)
                for z in range(read):
                    cons[z] = who[z] if who[z] >= 0 else -who[z] - 1
                    off[z] = 0. if who[z] >= 0 else -1.
                winner = choose(cons, off, th, th.u0_brief, br_budget[s], br_kind[s], br_multi[s], br_within[s], b_hub[b],
                                b_price[b], b_trust[b], trust_p, pf, hub, n_rev, q, lex, team, load, cap)
                if d >= 0:
                    # A reply goes to the three the client rates best, hired or not.
                    worth = np.array([th.beta_t * trust_p[cons[z]] - th.beta_p * math.log(pf[cons[z]]) + .8 * off[z] + np.random.gumbel(0, 1) for z in range(read)])
                    for z in np.argsort(-worth)[:3]:
                        if first[cons[z], 2] == np.inf: first[cons[z], 2] = d
                    if winner >= 0 and first[winner, 2] == np.inf: first[winner, 2] = d
                    pool = np.array([br_app[s, z] for z in range(n) if br_app[s, z] >= 0])
                    tally(h2h, seats, pool, winner, br_niche[s], br_budget[s], br_within[s], level, load, cap, new)
            if d >= 0:
                m[15] += 1; m[16] += winner >= 0; m[17] += n
            if winner >= 0:
                hire(winner, b, br_budget[s] * pf[winner], br_st[s], t, jb_on, jb_s, jb_b, jb_left, jb_price, jb_bad, jb_shadow,
                     load, q, ot_logit, cap, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
                if d >= 0:
                    m[9] += 1; won_by[cohort[winner]] += 1; jobs[winner] += 1
                    if first[winner, 3] == np.inf: first[winner, 3] = d

        # --- clients a seller brings from outside --------------------------------------------------------
        if d >= 0:
            for j in range(S):
                if ref_rate[j] > 0 and np.random.random() < ref_rate[j] / 30.:
                    b = np.random.randint(0, B)
                    budget = 60. * math.exp(np.random.normal(0, .7)) if np.random.random() < .6 else 600. * math.exp(np.random.normal(0, .6))
                    hire(j, b, max(5., budget * pf[j]), 1, t, jb_on, jb_s, jb_b, jb_left, jb_price, jb_bad, jb_shadow, load,
                         q, ot_logit, cap, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
                    jobs[j] += 1
                    if first[j, 3] == np.inf: first[j, 3] = d
            for z in range(4):
                if d == (30, 60, 90, 180)[z] - 1: net_at[:, z] = net
            if d == 89: work_at[:] = work_days
        if d == -1:
            net[:] = 0.; work_days[:] = 0.; gross[:] = 0.; jobs[:] = 0.

    if days < 180: net_at[:, 3] = net
    m[18] = base
    m[19] = (pr_live.sum())
    return (first, net_at, jobs, work_at, gross, imp, level, stages, score, n_rev, pf, props_total, props_peak,
            pr_flights, pr_total_clicks, pr_sales, h2h, seats, pos, m, gmv_by, won_by)


APPLY_ARR = np.array(APPLY)


@nb.njit(cache=True)
def begin(k, t, j, q, ot_logit, load, cap, jb_price, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members):
    """Start the job's next stage: its promised days, who does it, and whether it will be late."""
    days = min(30., max(1., np.round(3. * math.sqrt(jb_price[k] / 100.))))
    z = ot_logit[j] + .25 * q[j] - (.6 if load[j] > cap[j] else 0.)
    jb_d[k], jb_due[k] = days, t + days
    jb_late[k] = 0. if np.random.random() < 1 / (1 + math.exp(-z)) else 1. + np.floor(np.random.exponential(.35 * days))
    sent = days + jb_late[k] if jb_late[k] > 0 else max(1., np.round(days * np.random.uniform(.6, 1.)))
    jb_fin[k] = t + sent + np.random.randint(1, 4)                    # the client reads it, then approves
    jb_doer[k] = junior_of[j] if junior_of[j] >= 0 and np.random.random() < .8 / (members[j] + 1) else -1


@nb.njit(cache=True)
def hire(j, b, price, n_st, t, jb_on, jb_s, jb_b, jb_left, jb_price, jb_bad, jb_shadow, load, q, ot_logit, cap, jb_d, jb_due,
         jb_fin, jb_late, jb_doer, junior_of, members):
    for k in range(len(jb_on)):
        if jb_on[k]: continue
        jb_on[k], jb_s[k], jb_b[k], jb_left[k], jb_price[k], jb_bad[k], jb_shadow[k] = True, j, b, n_st, max(5., price / n_st), 0., False
        load[j] += 1
        begin(k, t, j, q, ot_logit, load, cap, jb_price, jb_d, jb_due, jb_fin, jb_late, jb_doer, junior_of, members)
        return


@nb.njit(cache=True)
def choose(cons, late, th, u0, budget, kind, multi, within, from_hub, price_sense, trust_sense, trust_p, pf, hub, n_rev, q, lex,
           team, load, cap):
    """A logit over the sellers a client considers, against hiring nobody. `late` -1 marks an out-of-niche applicant."""
    stakes = min(1.5, max(.6, 1 + .25 * math.log(budget / 500.) / math.log(5.)))     # trust matters more on a big job
    best, best_u = -1, u0 + np.random.gumbel(0, 1)
    for z in range(len(cons)):
        j = cons[z]
        if load[j] >= cap[j] and np.random.random() < .5: continue                  # full: declines, or answers too late
        info = min(1., math.log1p(n_rev[j]) / math.log1p(50.))
        u = th.beta_t * trust_sense * stakes * trust_p[j] - th.beta_p * price_sense * math.log(pf[j]) + .15 * q[j] + 1.5 * (lex[j] - .6)
        if from_hub and not hub[j]: u -= th.beta_geo * (1 - .5 * info)
        if team[j]: u += th.beta_team if multi else (.3 * th.beta_team if kind == 2 else (-.4 if kind == 0 else 0.))
        if late[z] < 0: u -= .8
        elif within > 0: u -= min(1., late[z] / within)
        u += np.random.gumbel(0, 1)
        if u > best_u: best, best_u = j, u
    return best


@nb.njit(cache=True)
def tally(h2h, seats, pool, winner, ni, budget, within, level, load, cap, new):
    """Count a pool that held both an L4-L5 incumbent and an L1 newcomer."""
    a, b = False, False
    for j in pool:
        a = a or level[j] >= 4
        b = b or (new[j] and level[j] == 1)
    if not (a and b): return
    nt, band, dt = int(ni >= N_SAT), 0 if budget < 500 else (1 if budget <= 2500 else 2), int(within > 0)
    result = 4 if winner < 0 else (1 if level[winner] >= 4 else (2 if new[winner] and level[winner] == 1 else 3))
    h2h[nt, band, dt, 0] += 1
    h2h[nt, band, dt, result] += 1
    for j in pool:
        who = (1 if load[j] >= .8 * cap[j] else 0) if level[j] >= 4 else (2 if new[j] and level[j] == 1 else -1)
        if who < 0: continue
        seats[nt, band, dt, who, 0] += 1
        seats[nt, band, dt, who, 1] += j == winner
# endregion


# region Population
def draw_theta(rng):
    t = {k: rng.uniform(lo, hi) for k, (lo, hi, _) in PRIORS.items()}
    return Theta(**t, u0_search=.5 * t["beta_t"] + .8, u0_brief=.6 * t["beta_t"] + 2., rate=22.)


def population(rng, th):
    """The 500 sellers. Only newcomers start without a record; everyone else's is consistent with their rung."""
    n = N_SELLERS
    co = np.repeat(np.arange(6), COHORT_N)
    team = co >= 4
    new = np.isin(co, (0, 1, 4))
    lv = np.ones(n, int)
    lv[co == 2] = rng.choice([2, 3], (co == 2).sum())
    top = np.isin(co, (3, 5))
    lv[top] = rng.choice([4, 5], top.sum(), p=[.6, .4])
    lo, hi = np.array([0, 5, 20, 50, 120]), np.array([0, 20, 50, 120, 300])
    stages = np.where(new, 0, rng.integers(lo[lv - 1], np.maximum(hi[lv - 1], lo[lv - 1] + 1)))
    strategy = rng.choice(3, n, p=[.30, .45, .25])               # undercut, market, premium
    hub = rng.random(n) < .60
    q = rng.normal(0, 1, n) + np.where(new, -.5 * th.q_gap, .5 * th.q_gap)
    members = np.where(co == 4, 3, np.where(co == 5, rng.integers(3, 8, n), 1))
    level_premium = np.array([1., 1., 1.05, 1.10, 1.25])[lv - 1]
    pf = (np.array([.72, 1., 1.30])[strategy] * rng.lognormal(0, .05, n) * level_premium * np.where(hub, 1., .80)
          * np.where(team, 1.12, 1.))
    sat = rng.random(n) < SAT_SUPPLY
    return dict(
        cohort=co.astype(np.int64), team=team, members=members.astype(np.int64),
        niche=np.where(sat, rng.integers(0, N_SAT, n), N_SAT + rng.integers(0, N_MICRO, n)).astype(np.int64),
        pf0=pf, vis=np.array([0., 1., .4, .5, .4, .6])[co], port=np.array([0., 1., .5, .7, .6, .8])[co],
        hub=hub, pro=rng.random(n) < np.array(PRO_SHARE)[co], q=q,
        ot_logit=np.where(new, 2.0, 2.0 + .25 * (lv - 1)), cap=np.where(team, 2 + members, 3).astype(np.int64),
        lex=np.clip(rng.normal(.62, .10, n), .2, .95),
        reviews0=np.round(stages / 1.9 * rng.uniform(.4, .75, n)).astype(np.int64),
        rating0=np.where(new, 0., np.clip(rng.normal(4.75, .12, n), 4.3, 5.)),
        stages0=stages.astype(np.int64), on_time0=np.where(new, 0., np.clip(rng.normal(.93 + .01 * lv, .03, n), .7, 1.)),
        tenure0=np.where(new, 0., np.where(co == 2, rng.uniform(120, 500, n), rng.uniform(300, 1200, n))),
        junior_of=np.full(n, -1, np.int64), ref_rate=np.zeros(n), focal=np.zeros(n, bool),
        book=np.where(new, 0, np.minimum(12, stages // 6)).astype(np.int64), _strategy=strategy)


ARGS = ["cohort", "team", "members", "niche", "pf0", "vis", "port", "hub", "pro", "q", "ot_logit", "cap", "lex", "reviews0",
        "rating0", "stages0", "on_time0", "tenure0", "junior_of", "ref_rate", "focal", "book"]
KEYS = ["first", "net", "jobs", "work_at", "gross", "imp", "level", "stages", "score", "n_rev", "pf", "props", "props_peak",
        "flights", "clicks", "promo_sales", "h2h", "seats", "pos", "m", "gmv_by", "won_by"]


def run(seed, th, pol, pop, days=DAYS):
    return dict(zip(KEYS, simulate(seed, th, pol, days, *[pop[k] for k in ARGS])))


def calibrate(seed, th, pop):
    """Pilot runs under the rules as they stand set the outside options and the posting rate for this draw only,
    so fill and spend match their targets. Every arm of the same run then uses the same values."""
    for _ in range(5):
        m = run(seed, th, Policy(), pop, 75)["m"]
        fs, fb = m[14] / max(1, m[13]), m[16] / max(1, m[15])
        logit = lambda p: math.log(min(.98, max(.02, p)) / (1 - min(.98, max(.02, p))))
        gmv = m[0] / 75
        th = th._replace(u0_search=th.u0_search + .8 * (logit(fs) - logit(FILL_SEARCH)),
                         u0_brief=th.u0_brief + .8 * (logit(fb) - logit(FILL_BRIEF)),
                         rate=float(np.clip(th.rate * (N_BUYERS * SPEND / 365 / max(1., gmv)) ** .8, 4, 120)))
    return th
# endregion


# region Experiments
LEVERS = ["Undercut to the bottom quartile", "High-CTR cover and photo", "Verified portfolio and qualifications",
          "Both: the strong profile", "Move to a narrow niche", "Join an established team", "Found a new team (per head)",
          "Pro with promoted placements", "One outside client a month"]


def plain(pop):
    """The reference newcomer: solo, market price, crowded niche, Free, nothing on the profile."""
    return np.flatnonzero((pop["cohort"] == 0) & (pop["_strategy"] == 1) & (pop["niche"] < N_SAT) & ~pop["pro"])


def pull(pop, rng, who, lever):
    p = {k: v.copy() for k, v in pop.items()}
    if lever == 0: p["pf0"][who] *= .72
    if lever in (1, 3): p["vis"][who] = 1.
    if lever in (2, 3): p["port"][who] = 1.
    if lever == 4: p["niche"][who] = N_SAT + rng.integers(0, N_MICRO, len(who))
    if lever == 5:
        hosts = rng.permutation(np.flatnonzero(p["cohort"] == 5))
        for j, host in zip(who, hosts):
            p["junior_of"][host] = j
            p["cap"][host] += 1
    if lever == 6:
        p["team"][who], p["members"][who], p["cap"][who] = True, 3, 5
        p["pf0"][who] *= 1.12
        p["port"][who] = .5
    if lever == 7: p["pro"][who] = True
    if lever == 8: p["ref_rate"][who] = 1.
    return p


def lever_net(out, who, lever, day_index, days):
    net = out["net"][who, day_index].copy()
    if lever == 6: net /= 3
    if lever == 7: net -= PRO_PRICE * math.ceil(days / 30)
    return net


POLICIES = {
    "Canon today": Policy(),
    "No Discovery Boost": Policy(boost=0.),
    "Boost 2.00": Policy(boost=2.),
    "Boost lasts 180 days past L1": Policy(boost_days=180.),
    "Boost ends at day 90, L1 included": Policy(l1_days=90.),
    "Boost steps down by rung": Policy(taper=1.),
    "Starter boost: +0.75, gone by 5 reviews": Policy(starter=.75),
    "Newcomers take turns": Policy(explore=1.),
    "One L1 place in the first 5": Policy(slot=5.),
    "Two L1 applicants always seen": Policy(app_seen=1.),
    "Applicants sorted by quality score": Policy(app_rank=1.),
    "One-sided reviews show at 7 days": Policy(reveal=7.),
    "Allowance enforced at 50/150": Policy(enforce=1.),
    "Allowance enforced at 10/30": Policy(enforce=1., week_free=10.),
    "Allowance enforced at 3/9": Policy(enforce=1., week_free=3.),
    "The brief's fees": Policy(fee_mode=1.),
    "Retired W_i term at 1.50": Policy(legacy_load=1.5),
    "Panic price cuts": Policy(panic=1.),
    "Package: starter boost and turns": Policy(starter=.75, explore=1.),
    "Package, and stepping down by rung": Policy(starter=.75, explore=1., taper=1.),
}


def summary(out, pop):
    """What one market looks like, in the figures the policy table compares."""
    new = np.isin(pop["cohort"], (0, 1, 4))
    new &= pop["niche"] < N_SAT + N_MICRO
    solo, plain_new = new & (pop["cohort"] <= 1), new & (pop["cohort"] == 0)
    f, m = out["first"], out["m"]
    good = new & (pop["q"] > np.quantile(pop["q"][new], .75))
    inc = np.isin(pop["cohort"], (3, 5))
    net = out["net"][:, 3]
    srt = np.sort(net)
    gini = float((2 * np.arange(1, len(srt) + 1) - len(srt) - 1) @ srt / (len(srt) * srt.sum()))
    return dict(zero60=float((f[plain_new, 3] >= 60).mean()), zero60_all=float((f[new, 3] >= 60).mean()),
                zero180=float((f[plain_new, 3] >= 180).mean()),
                first_sale=float(np.median(f[plain_new, 3])), l2=float((f[solo, 5] < 180).mean()), l3=float((f[solo, 6] < 180).mean()),
                share=float(out["gmv_by"][[0, 1, 4]].sum() / out["gmv_by"].sum()), gems=float((f[good, 3] >= 60).mean()),
                inc_net=float(net[inc].mean()), rise_net=float(net[pop["cohort"] == 2].mean()), new_net=float(net[new].mean()),
                gini=gini, gmv=float(m[0]), revenue=float(m[1]), late=float(m[3] / m[2]), dispute=float(m[4] / m[2]),
                rating=float(m[6] / m[5]), poor=float(m[7] / m[5]), fill_s=float(m[14] / m[13]), fill_b=float(m[16] / max(1, m[15])),
                fee=float(1 - out["net"][new, 3].sum() / max(1, out["gross"][new].sum())), repeat=float(m[11] / m[9]),
                hires=float(m[9]), bids=float(m[17] / max(1, m[15])))


def job(seed):
    """Everything for one draw of the assumptions, so every comparison is made inside the same world."""
    rng = np.random.default_rng(seed)
    th = draw_theta(rng)
    pop = population(rng, th)
    th = calibrate(seed, th, pop)
    base = run(seed, th, Policy(), pop)
    res = {"theta": th._asdict(), "pop": pop, "base": base, "policy": {"Canon today": summary(base, pop)}}

    # One seller pulls the lever: ten of them at once, few enough to leave the market as it was, in two replicates.
    few = rng.permutation(plain(pop))[:10]
    everyone = np.flatnonzero(pop["cohort"] == 0)
    twice = lambda p: [run(seed + k, th, Policy(), p) for k in (500_000, 900_000)]
    per = lambda outs, f: float(np.mean([f(o) for o in outs]))
    alone = twice(pop)
    res["ref"] = [per(alone, lambda o: o["net"][few, 2].mean()), float(base["net"][everyone, 2].mean()), per(alone, lambda o: (o["first"][few, 3] >= 60).mean()),
                  per(alone, lambda o: o["net"][few, 3].mean()), per(alone, lambda o: np.median(o["net"][few, 2])), per(alone, lambda o: (o["first"][few, 5] < 180).mean())]
    res["levers"] = {}
    for k, name in enumerate(LEVERS):
        outs = twice(pull(pop, np.random.default_rng(seed + 1), few, k))
        row = {"one": per(outs, lambda o: lever_net(o, few, k, 2, 90).mean()), "one180": per(outs, lambda o: lever_net(o, few, k, 3, 180).mean()),
               "zero60": per(outs, lambda o: (o["first"][few, 3] >= 60).mean()), "median": per(outs, lambda o: np.median(lever_net(o, few, k, 2, 90))),
               "per_day": [sum(o["net"][few, 2].sum() for o in outs), sum(o["work_at"][few].sum() for o in outs)], "l2": per(outs, lambda o: (o["first"][few, 5] < 180).mean())}
        if k == 7: row["promo"] = [per(outs, lambda o: o[f][few].mean()) for f in ("flights", "clicks", "promo_sales")]
        if k in (0, 1, 2, 3, 4, 7):   # 140 newcomers cannot all join 45 teams
            every = run(seed, th, Policy(), pull(pop, np.random.default_rng(seed + 1), everyone, k))
            row["all"] = float(lever_net(every, everyone, k, 2, 90).mean())
        res["levers"][name] = row
    # Crediting team work, measured on the sellers who joined one.
    joined = pull(pop, np.random.default_rng(seed + 1), few, 5)
    for label, pol in (("uncredited", Policy()), ("credited", Policy(shadow=1.))):
        o = run(seed, th, pol, joined)
        res["shadow_" + label] = [float((o["first"][few, 5] < 180).mean()), float(o["net"][few, 3].mean()), float(o["n_rev"][few].mean()),
                                  float((o["first"][few, 6] < 180).mean())]

    res["seats"] = {"Canon today": base["seats"]}
    for name, pol in POLICIES.items():
        if name == "Canon today": continue
        o = run(seed, th, pol, pop)
        res["policy"][name] = summary(o, pop)
        if name == "Retired W_i term at 1.50": res["seats"][name] = o["seats"]
        if name == "Panic price cuts":
            stuck = pop["cohort"] == 0
            res["panic"] = [float((o["pf"][stuck] / pop["pf0"][stuck]).mean()), float(o["net"][stuck, 3].mean()), float(base["net"][stuck, 3].mean()),
                            float(o["jobs"][stuck].mean()), float(base["jobs"][stuck].mean())]
        if name.startswith("Package"): res.setdefault("pos", []).append(o["pos"])
    # The arithmetic floor: the same market with every second newcomer kept out.
    half, new = dict(pop, niche=pop["niche"].copy()), np.flatnonzero(np.isin(pop["cohort"], (0, 1, 4)))
    half["niche"][new[::2]] = N_SAT + N_MICRO
    res["policy"]["Half the newcomers admitted"] = summary(run(seed, th, Policy(), half), half)
    return res
# endregion


# region Report
def km_quantile(x, q=.5):
    """The day by which a share `q` of everyone reached it, or infinity: nobody is dropped for not arriving."""
    return float(np.quantile(x, q, method="higher"))


def show(x, horizon=180):
    return f">{horizon}" if x >= horizon else f"{x:.0f}"


def band(v, digits=0, scale=1., unit=""):
    lo, mid, hi = np.percentile(np.asarray(v) * scale, [10, 50, 90])
    return f"{mid:.{digits}f}{unit} ({lo:.{digits}f} to {hi:.{digits}f})"


def table(title, head, rows):
    print(f"\n### {title}\n")
    print("| " + " | ".join(head) + " |")
    print("| " + " | ".join([":--"] + ["--:"] * (len(head) - 1)) + " |")
    for r in rows: print("| " + " | ".join(str(c) for c in r) + " |")


def report(all_res):
    R = len(all_res)
    stack = lambda f: np.concatenate([f(r) for r in all_res])
    co, sat = stack(lambda r: r["pop"]["cohort"]), stack(lambda r: r["pop"]["niche"] < N_SAT)
    pro, hub, strat = stack(lambda r: r["pop"]["pro"]), stack(lambda r: r["pop"]["hub"]), stack(lambda r: r["pop"]["_strategy"])
    first, net = np.concatenate([r["base"]["first"] for r in all_res]), np.concatenate([r["base"]["net"] for r in all_res])
    jobs, stages = stack(lambda r: r["base"]["jobs"]), stack(lambda r: r["base"]["stages"])
    peak = stack(lambda r: r["base"]["props_peak"])
    print(f"Runs: {R}. Newcomer-days simulated: {int(np.isin(co, (0, 1, 4)).sum()) * DAYS:,}.")

    groups = [("Solo, nothing on the profile, Free", (co == 0) & ~pro), ("Solo, nothing on the profile, Pro", (co == 0) & pro),
              ("Solo, strong profile, Free", (co == 1) & ~pro), ("Solo, strong profile, Pro", (co == 1) & pro),
              ("New team, Free", (co == 4) & ~pro), ("New team, Pro Team", (co == 4) & pro)]
    names = ["First view", "First click", "First proposal reply", "First paid sale", "GBP 1,000 net", "Standing L2", "Standing L3"]
    table("1a. Median days to each milestone", ["Newcomer"] + names,
          [[g] + [show(km_quantile(first[s, k])) for k in range(7)] for g, s in groups])
    table("1b. Share who reach it within 180 days", ["Newcomer"] + names[2:] + ["No sale by day 60"],
          [[g] + [f"{(first[s, k] < 180).mean():.0%}" for k in range(2, 7)] + [f"{(first[s, 3] >= 60).mean():.0%}"] for g, s in groups])
    table("1c. First paid sale, fastest quarter to slowest", ["Newcomer", "25% by day", "50% by day", "75% by day", "Mean net, 90 days", "Median net, 90 days", "Mean net, 180 days"],
          [[g] + [show(km_quantile(first[s, 3], x)) for x in (.25, .5, .75)] + [f"GBP {net[s, 2].mean():,.0f}", f"GBP {np.median(net[s, 2]):,.0f}", f"GBP {net[s, 3].mean():,.0f}"] for g, s in groups])

    solo = co == 0
    cuts = [("Crowded niche", solo & sat), ("Narrow niche", solo & ~sat), ("Undercut", solo & (strat == 0)), ("Market price", solo & (strat == 1)),
            ("Premium", solo & (strat == 2)), ("Major hub", solo & hub), ("Regional, priced 20% lower", solo & ~hub)]
    table("1d. The plain newcomer, by strategy and place", ["Cut", "Median first sale", "No sale by day 60", "Mean jobs, 180 days", "Mean net, 180 days", "Reach L2"],
          [[g, show(km_quantile(first[s, 3])), f"{(first[s, 3] >= 60).mean():.0%}", f"{jobs[s].mean():.1f}", f"GBP {net[s, 3].mean():,.0f}", f"{(first[s, 5] < 180).mean():.0%}"] for g, s in cuts])
    days = np.array([7, 14, 21, 30, 45, 60, 75, 90, 120, 150, 179])
    print("\nCURVES " + json.dumps({"days": days.tolist(), "sale": {g: [round(float((first[s, 3] <= x).mean()), 4) for x in days] for g, s in groups},
                                    "k1": {g: [round(float((first[s, 4] <= x).mean()), 4) for x in days] for g, s in groups}}))

    # Head to head.
    h = sum(r["base"]["h2h"] for r in all_res)
    s_all = sum(r["base"]["seats"] for r in all_res)
    legacy = sum(r["seats"]["Retired W_i term at 1.50"] for r in all_res)
    won = lambda a: f"{a[..., 1].sum() / max(1, a[..., 1].sum() + a[..., 2].sum()):.0%}"
    def duel(s, who=None):
        """One incumbent against one newcomer: the share of the two seats' wins the incumbent takes."""
        inc = s[..., who, :] if who is not None else s[..., 0, :] + s[..., 1, :]
        a = inc[..., 1].sum() / max(1, inc[..., 0].sum())
        b = s[..., 2, 1].sum() / max(1, s[..., 2, 0].sum())
        return a / (a + b)
    spread = lambda pickr, who=None: [duel(pickr(r["base"]["seats"]), who) for r in all_res]
    cuts = [("All pools", lambda x: x), ("Crowded niche", lambda x: x[0:1]), ("Narrow niche", lambda x: x[1:2]), ("Under GBP 500", lambda x: x[:, 0:1]),
            ("GBP 500 to 2,500", lambda x: x[:, 1:2]), ("Over GBP 2,500", lambda x: x[:, 2:3]), ("Crowded, under GBP 500", lambda x: x[0:1, 0:1]), ("Crowded, over GBP 2,500", lambda x: x[0:1, 2:3]),
            ("Narrow, under GBP 500", lambda x: x[1:2, 0:1]), ("Narrow, over GBP 2,500", lambda x: x[1:2, 2:3])]
    table("2a. Who wins when an L4-L5 incumbent and an L1 newcomer are in the same pool",
          ["Pool", "Pools", "Won by an incumbent", "By a newcomer", "By L2-L3", "Nobody hired", "Incumbents' share of the two", "One against one (10th to 90th)"],
          [[g, f"{f(h)[..., 0].sum():,.0f}"] + [f"{f(h)[..., k].sum() / f(h)[..., 0].sum():.0%}" for k in (1, 2, 3, 4)] + [won(f(h)), band(spread(f), 0, 100, "%")] for g, f in cuts])
    rows = []
    for label, s in (("Today", s_all), ("With the retired W_i term (1.50)", legacy)):
        for dt, dn in ((0, "no date named"), (1, "client named a date")):
            rows.append([label, dn, f"{duel(s[:, :, dt], 0):.0%}", f"{duel(s[:, :, dt], 1):.0%}"])
    table("2b. One against one, by how busy the incumbent is", ["Ranking", "Search", "Incumbent has room", "Incumbent near capacity"], rows)

    # Rank by state.
    p, pk, pt = sum(r["base"]["pos"] for r in all_res), sum(r["pos"][0] for r in all_res), sum(r["pos"][1] for r in all_res)
    cell = lambda x, k: [f"{x[k, 0] / max(1, x[k, 1]):.1f}", f"{x[k, 2] / max(1, x[k, 1]):.0%}"]
    table("2c. Average place in a typed search, crowded niche", ["Seller", "Place today", "On page one today", "Under the package", "On page one", "Package and step-down", "On page one"],
          [[g] + cell(p, k) + cell(pk, k) + cell(pt, k) for k, g in enumerate(["L1, no reviews", "L1, some reviews", "L2-L3, joined up to 90 days ago", "L2-L3, joined earlier", "L4", "L5"])])

    # Levers.
    ref, ref_all = np.array([r["ref"][0] for r in all_res]), np.array([r["ref"][1] for r in all_res])
    lift = {k: np.array([r["levers"][k]["one"] for r in all_res]) for k in LEVERS}
    core = [LEVERS[k] for k in (0, 1, 2, 4, 5, 7)]
    top = np.argmax(np.array([lift[k] for k in core]), axis=0)
    rows = []
    for k in sorted(LEVERS, key=lambda k: -lift[k].mean()):
        boot = np.random.default_rng(0)
        idx = boot.integers(0, R, (2000, R))
        ratio = lift[k][idx].mean(1) / ref[idx].mean(1) - 1
        everyone = [r["levers"][k].get("all") for r in all_res]
        rows.append([k, f"GBP {lift[k].mean() - ref.mean():+,.0f}", f"{lift[k].mean() / ref.mean() - 1:+.0%} ({np.percentile(ratio, 5):+.0%} to {np.percentile(ratio, 95):+.0%})",
                     f"{np.mean([r['levers'][k]['zero60'] for r in all_res]):.0%}", f"{np.mean([r['levers'][k]['l2'] for r in all_res]):.0%}",
                     f"GBP {sum(r['levers'][k]['per_day'][0] for r in all_res) / sum(r['levers'][k]['per_day'][1] for r in all_res):.0f}",
                     "n/a" if everyone[0] is None else f"{np.mean(everyone) / ref_all.mean() - 1:+.0%}",
                     f"{(top == core.index(k)).mean():.0%}" if k in core else "not ranked"])
    print(f"\nReference newcomer: mean net at 90 days GBP {ref.mean():,.0f}, at 180 GBP {np.mean([r['ref'][3] for r in all_res]):,.0f}; "
          f"no sale by day 60 {np.mean([r['ref'][2] for r in all_res]):.0%}; reach L2 {np.mean([r['ref'][5] for r in all_res]):.0%}; median seller at 90 days GBP {np.mean([r['ref'][4] for r in all_res]):,.0f}")
    table("3a. What one newcomer gains by pulling one lever, 90 days", ["Lever", "Net earnings", "Change (90% interval)", "No sale by day 60", "Reach L2 by 180", "Net per working day", "If every plain newcomer does it", "Best of the brief's six"], rows)
    six = np.delete(np.array([lift[k] for k in core]), core.index(LEVERS[5]), axis=0)
    print("\nWith the team route set aside, best of the other five: " + ", ".join(f"{k} {(np.argmax(six, axis=0) == i).mean():.0%}" for i, k in enumerate([c for c in core if c != LEVERS[5]])))
    pr = np.array([r["levers"][LEVERS[7]]["promo"] for r in all_res]).mean(0)
    print(f"\nPro newcomer over 180 days: {pr[0]:.1f} placements ran, {pr[1]:.0f} counted clicks, {pr[2]:.2f} sales from them, GBP {PRO_PRICE * 6:.0f} paid.")
    table("3b. Work done through a team, with and without credit to the member", ["", "Member reaches L2", "Member reaches L3", "Mean net, 180 days", "Member's own reviews"],
          [[g, f"{np.mean([r[k][0] for r in all_res]):.0%}", f"{np.mean([r[k][3] for r in all_res]):.0%}", f"GBP {np.mean([r[k][1] for r in all_res]):,.0f}", f"{np.mean([r[k][2] for r in all_res]):.1f}"]
           for g, k in (("Today", "shadow_uncredited"), ("Credited", "shadow_credited"))])

    stuck = np.isin(co, (0, 1, 4)) & (first[:, 3] >= 60)
    print(f"\nOf newcomers with no sale by day 60, {(first[stuck, 3] >= 180).mean():.0%} still have none at day 180.")
    z = np.isin(co, (0, 1, 4))
    srt = np.sort(net[z, 3])[::-1]
    print(f"The top tenth of newcomers take {srt[:len(srt) // 10].sum() / srt.sum():.0%} of all newcomers' earnings; the bottom half take {srt[len(srt) // 2:].sum() / srt.sum():.0%}.")

    # What the answer depends on.
    z60 = np.array([r["policy"]["Canon today"]["zero60"] for r in all_res])
    rank = lambda v: np.argsort(np.argsort(v)).astype(float)
    rho = {k: np.corrcoef(rank(np.array([r["theta"][k] for r in all_res])), rank(z60))[0, 1] for k in PRIORS}
    table("3c. Which assumption moves 'no sale by day 60' most (rank correlation)", ["Assumption", "Correlation"],
          [[k, f"{v:+.2f}"] for k, v in sorted(rho.items(), key=lambda kv: -abs(kv[1]))])

    # Policies.
    P = lambda name, k: np.array([r["policy"][name][k] for r in all_res])
    b = "Canon today"
    print(f"\nMarket check: GMV GBP {P(b, 'gmv').mean():,.0f}; hires {P(b, 'hires').mean():,.0f}; search fill {P(b, 'fill_s').mean():.0%}; brief fill {P(b, 'fill_b').mean():.0%}; "
          f"repeat share {P(b, 'repeat').mean():.0%}; bids a brief {P(b, 'bids').mean():.1f}; average rating {P(b, 'rating').mean():.2f}; late {P(b, 'late').mean():.1%}; "
          f"Gini {P(b, 'gini').mean():.2f}; newcomers' effective commission {P(b, 'fee').mean():.1%}; no sale by day 60, all newcomers {band(P(b, 'zero60_all'), 0, 100, '%')}")
    def delta(name, k, scale=1., digits=1, unit="", rel=False):
        x = P(name, k) / P(b, k) - 1 if rel else P(name, k) - P(b, k)
        x = x * scale
        err = 1.96 * x.std() / math.sqrt(R)
        return f"{x.mean():+.{digits}f}{unit} (±{err:.{digits}f})"
    rows = [[b, f"{P(b, 'zero60').mean():.1%}", f"{P(b, 'gems').mean():.1%}", f"{P(b, 'l2').mean():.1%}", f"{P(b, 'share').mean():.1%}", f"GBP {P(b, 'rise_net').mean():,.0f}",
             f"GBP {P(b, 'inc_net').mean():,.0f}", f"{P(b, 'poor').mean():.1%}", f"GBP {P(b, 'gmv').mean() / 1e6:.2f}m", f"GBP {P(b, 'revenue').mean() / 1e3:,.0f}k"]]
    for name in list(POLICIES) + ["Half the newcomers admitted"]:
        if name == b: continue
        rows.append([name, delta(name, "zero60", 100, 1, " pt"), delta(name, "gems", 100, 1, " pt"), delta(name, "l2", 100, 1, " pt"), delta(name, "share", 100, 1, " pt"),
                     delta(name, "rise_net", 100, 1, "%", True), delta(name, "inc_net", 100, 1, "%", True), delta(name, "poor", 100, 2, " pt"), delta(name, "gmv", 100, 1, "%", True), delta(name, "revenue", 100, 1, "%", True)])
    table("4a. Each dial against the rules as they stand", ["Rule set", "Plain newcomers with no sale by day 60", "Best quarter of newcomers, the same", "Solo newcomers reaching L2", "Newcomers' share of value",
                                                         "Rising sellers' net", "Incumbents' net", "Jobs rated 3 or less", "GMV", "Platform fees"], rows)
    pn = np.array([r["panic"] for r in all_res]).mean(0)
    print(f"\nPanic cuts: plain newcomers end at {pn[0]:.0%} of their first price; net over 180 days GBP {pn[1]:,.0f} against GBP {pn[2]:,.0f}; jobs {pn[3]:.2f} against {pn[4]:.2f}.")
    q = lambda a, x: np.quantile(a, x)
    isnew = np.isin(co, (0, 1, 4))
    print(f"Proposals in the busiest week, newcomers: median {q(peak[isnew], .5):.0f}, 95th percentile {q(peak[isnew], .95):.0f}, most {peak[isnew].max():.0f} (Free allows 50).")
    lv, sc = stack(lambda r: r["base"]["level"]), stack(lambda r: r["base"]["score"])
    by_score = np.searchsorted(MIN_SCORE, sc, side="right")
    print(f"Day 180, sellers below the rung their score alone earns: {(lv < by_score).mean():.0%}; held back by the score rather than the stage count: {(np.searchsorted(MIN_STAGES, stages, side='right') > lv).mean():.0%}.")


def fixtures():
    """Cases for the port check: the same inputs go through the TypeScript."""
    rng = np.random.default_rng(7)
    out = {"score": [], "fee": [], "deadline": [], "days": []}
    for _ in range(300):
        n = int(rng.integers(0, 90)) * int(rng.random() < .8)
        prior, rating, e, lv, boosted = rng.uniform(3.8, 4.9), rng.uniform(4, 5), rng.random(), int(rng.integers(1, 6)), bool(rng.random() < .5)
        out["score"].append([prior, n, rating, e, boosted, lv, quality_score(prior, n, rating if n else 0., e, boosted, RUNG_WEIGHT[lv - 1], W_BOOST)])
        amount, before = int(rng.integers(500, 900_000)), int(rng.integers(0, 600_000))
        out["fee"].append([amount, before, stage_fee(amount / 100, before / 100, 0., 1)])
        late, within = int(rng.integers(0, 40)), int(rng.choice([1, 2, 3, 7, 14, 30]))
        out["deadline"].append([late, within, deadline_fit(float(late), float(within))])
        jobd, qd, pace, ratio = int(rng.integers(1, 40)), float(rng.uniform(0, 40)), float(rng.uniform(.25, 4)), float(rng.uniform(.25, 4))
        out["days"].append([jobd, qd / pace, pace, ratio, predicted_days(float(jobd), qd, pace, ratio)])
    print(json.dumps(out))


def main():
    if "--fixtures" in sys.argv: return fixtures()
    sys.stdout.reconfigure(encoding="utf-8")
    runs = 28 if "--quick" in sys.argv else 300
    workers = next((int(a.split("=")[1]) for a in sys.argv if a.startswith("--workers=")), min(14, os.cpu_count() or 4))
    t0 = time.time()
    job(1)                                                          # compile once, then share the cache
    with ProcessPoolExecutor(workers) as pool: res = list(pool.map(job, range(1000, 1000 + runs)))
    report(res)
    print(f"\nRan in {time.time() - t0:.0f} s.", file=sys.stderr)


if __name__ == "__main__": main()
# endregion
