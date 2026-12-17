"""Newcomer mobility simulation v2, December 2026: the cold start against incumbent dominance.

An agent-based market of 2,000 buyers and 500 sellers. After a 45-day burn-in, 235 newcomers join on days 1 to
150 and everyone is followed on their own clock for 180 days, so the market runs to day 330; market totals are
read over days 0 to 180 and the tail shows what compounds. Two things are kept apart on purpose:

  RULES        Projective's own mechanics, ported from the SQL, the TypeScript and finance-model.md: the Standing
               inputs and score, the quality score, Best match, the semantic blend, the deadline lens, the
               per-client commission brackets, proposal limits, promoted placements. `--parity` runs the Standing
               and fee functions here against the live SQL functions on the same random records, and checks every
               limit, weight and dial below against the live rows; `--fixtures` prints cases for the TypeScript.
               No number here is a guess.
  ASSUMPTIONS  How buyers and sellers behave. No Projective data exists yet, so every one that matters is a
               RANGE, redrawn in every run. An interval below is therefore uncertainty about behaviour, not
               just luck.

New in v2: staggered arrivals, seller churn, buyers who leave after a bad hire, three buyer types, sellers who
re-price and over-apply, tired clients, and a gate on joining an established team whose lift is held to the
controlled range in Stanton & Thomas.

Decision #772 put four of the rules tested here into the product: 15 and 45 proposals a week, at most 2 and 5 in
each 10-hour cycle; a stage a member delivered for their team counting in the member's own stage count; and a
starter boost, dealt in turns, for newcomers with a verified portfolio. "As shipped" is that set, and every table
compares against the rules it replaced, "Before #772".

Run:  python newcomer-mobility-simulation-2026-12.py              (every table, 300 runs)
      python newcomer-mobility-simulation-2026-12.py --quick      (28 runs)
      python newcomer-mobility-simulation-2026-12.py --workers=6  (fewer processes, less memory)
      python newcomer-mobility-simulation-2026-12.py --out=DIR    (keep each run on disk and resume from there)
      python newcomer-mobility-simulation-2026-12.py --parity     (needs the local Supabase database)
      python newcomer-mobility-simulation-2026-12.py --fit-team   (refit TEAM_FIT, the team-work calibration)
      python newcomer-mobility-simulation-2026-12.py --fixtures   (JSON cases for the TypeScript)
Needs numpy and numba. Seeds are fixed, so a rerun gives the same figures.
"""
import json
import math
import os
import pickle
import subprocess
import sys
import tempfile
import time
import uuid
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
W_STARTER, STARTER_FADE, STARTER_PIECES, TURN_HOURS = .75, 5., 3, 6      # starter_boost, starter_boost_fade_reviews, starter_boost_min_pieces, discovery_turn_hours
WEEK_FREE, WEEK_PRO, CYCLE_FREE, CYCLE_PRO, CYCLE_HOURS = 15, 45, 2, 5, 10     # weekly_proposals, proposal_buffer_per_10h, proposal_buffer_window_hours
PRIOR_REVIEWS, VOLUME_SATURATION, SEMANTIC_BLEND = 5., 50., 0.5
PAGE = 18                                               # ExploreBackendService FEED_PAGE
S_COMPLETION, S_ON_TIME, S_REVIEWS, S_DISPUTE, S_TENURE = 25., 35., 20., 15., 5.      # standing_weight_*
MIN_HISTORY, HALF_LIFE, WEIGHT_FLOOR, LAPSED_WEIGHT, NO_BASELINE = 5, 180., .25, .25, .5
SAMPLE = 20                                             # delivery_forecast_sample
PROMO_CLICKS, PROMO_MAX_DAYS, PROMO_INTERVAL, PROMO_MIN_LIVE, PROMO_MIN_VIEWS = 10, 28, 7, 3, 40.
PRO_PRICE, PRO_TEAM_PRICE = 12.99, 29.00
CLIENT_FEE, CLIENT_FEE_CAP = .035, 50.
DELIVERED, UNDATED, OVERDUE, DROPPED, LAPSED = 0, 1, 2, 3, 4     # the kinds of event a delivery record holds


@nb.njit(cache=True)
def rnd(x, places):
    """PostgreSQL's numeric round(), for figures at or above zero: halves go up."""
    p = 10. ** places
    return math.floor(x * p + .5 + 1e-9) / p


@nb.njit(cache=True)
def lateness_credit(late, promised):
    """org.fn_lateness_credit."""
    return 1. if late <= 0 else 1. / (1. + late / math.sqrt(max(1., promised)))


@nb.njit(cache=True)
def recency_weight(older):
    """org.fn_recency_weight at the seeded dials."""
    return 1. if older <= 0 else max(WEIGHT_FLOOR, .5 ** (older / HALF_LIFE))


@nb.njit(cache=True)
def delivery_sums(kind, day, late, promised, n):
    """The weighted sums org.fn_refresh_delivery_inputs takes over a record: work done, work missed, credit for
    timing, the weight behind that credit, and the two counts. Age is measured from the latest delivery."""
    latest, any_done = -1e9, False
    for i in range(n):
        if kind[i] <= UNDATED: latest, any_done = max(latest, day[i]), True
    done = missed = credit = weight = 0.
    delivered = graded = 0
    for i in range(n):
        w = recency_weight(latest - day[i]) if any_done and kind[i] != OVERDUE else 1.
        if kind[i] <= UNDATED:
            done += w
            delivered += 1
        if kind[i] == DELIVERED or kind[i] == OVERDUE:
            credit += w * lateness_credit(late[i], promised[i])
            weight += w
            graded += 1
        if kind[i] == DROPPED: missed += w
        if kind[i] == LAPSED: missed += w * LAPSED_WEIGHT
    return done, missed, credit, weight, delivered, graded


@nb.njit(cache=True)
def delivery_rates(done, missed, credit, weight):
    """completion_rate and on_time_score."""
    return (rnd(done / (done + missed), 4) if done + missed > 0 else 0.), (rnd(credit / weight, 4) if weight > 0 else 0.)


@nb.njit(cache=True)
def delivery_forecast(kind, begun, day, promised, n):
    """org.fn_refresh_delivery_forecast: delivery_pace and delivery_ratio over the last 20 dated deliveries, before they are stored to 3 places."""
    at = np.array([i for i in range(n) if kind[i] == DELIVERED])
    if len(at) < MIN_HISTORY: return 1., 1.
    at = at[np.argsort(-day[at], kind="mergesort")][:SAMPLE]
    a, p = np.floor(begun[at]), np.maximum(1., promised[at])
    b = np.maximum(a + 1, np.floor(day[at]))
    order = np.argsort(a, kind="mergesort")
    spent, reach = 0., -1e18
    for i in order:
        spent += max(0., b[i] - max(a[i], reach))
        reach = max(reach, b[i])
    return min(10., max(.25, p.sum() / spent)), min(4., max(.25, np.median((b - a) / p)))


@nb.njit(cache=True)
def open_days(due_in, promised):
    """What one unsent job adds to the queue: the days to its due day, or as many again as it is late."""
    return min(max(1., promised), max(1., due_in if due_in >= 0 else -due_in))


@nb.njit(cache=True)
def client_average(corpus, total, n):
    """org.fn_refresh_standing_reviews: the Bayesian mean, 0 until the first review."""
    return rnd((5 * corpus + total) / (5 + n), 2) if n > 0 else 0.


@nb.njit(cache=True)
def standing(completion, on_time, reviews, has_escrow, dispute_rate, tenure_days, penalty, stages):
    """org.fn_recompute_standing and fn_level_for_score. `on_time` is the subject's own score or the baseline."""
    score = (rnd(S_COMPLETION * completion, 2) + rnd(S_ON_TIME * on_time, 2) + rnd(S_REVIEWS * reviews / 5., 2)
             + (rnd(S_DISPUTE * (1 - dispute_rate), 2) if has_escrow else 0.) + rnd(S_TENURE * min(1., tenure_days / 365.), 2)
             - rnd(min(100., penalty), 2))
    score = rnd(min(100., max(0., score)), 2)
    level = 1
    for k in range(5):
        if score >= MIN_SCORE[k] - 1e-9 and stages >= MIN_STAGES[k]: level = k + 1
    return score, level


@nb.njit(cache=True)
def quality_score(prior, n, rating, efficiency, boosted, rung_weight, boost):
    """ranking.ts scoreItem, without a penalty: standing x (sentiment + volume + efficiency + boost)."""
    shrunk = (PRIOR_REVIEWS * prior + n * rating) / (PRIOR_REVIEWS + n)
    volume = min(1., math.log1p(n) / math.log1p(VOLUME_SATURATION))
    return rung_weight * (W_SENTIMENT * shrunk / 5. + W_VOLUME * volume + W_EFFICIENCY * efficiency + (boost if boosted else 0.))


@nb.njit(cache=True)
def stage_fee(amount, before):
    """finance.fn_stage_fee_minor at the GBP tiers, in pounds, truncated to the penny."""
    left, at, fee = amount, before, 0.
    for end, rate in ((1000., .12), (4000., .10), (1e18, .08)):
        part = min(left, max(0., end - at))
        fee += part * rate
        left -= part
        at += part
        if left <= 0: break
    return max(min(1., amount), math.floor(fee * 100 + 1e-7) / 100)


@nb.njit(cache=True)
def client_fee(amount):
    """finance.fn_client_fee_minor: 3.5% of a stage, at most GBP 50."""
    return min(CLIENT_FEE_CAP, math.floor(amount * 100 * CLIENT_FEE + 1e-7) / 100)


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
# endregion


# region Parity with the SQL
DB = ["docker", "exec", "-i", "supabase_db_Projective", "psql", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt"]


def parity(cases=400):
    """The same random delivery records go through the live SQL functions and the functions above.

    Each case is a person on a team of their own with a teammate: some stages are the person's, some the team's
    and delivered by the person, some the team's and delivered by the teammate. The person and the team are both
    scored. The records are written with triggers off in one transaction that is rolled back, so nothing is kept.
    """
    rng = np.random.default_rng(769)
    sql, people, teams, corpus = [], [], [], []
    uid = lambda: str(uuid.UUID(bytes=rng.bytes(16), version=4))
    alphabet = "23456789abcdefghjkmnopqrstuvwxyz"
    slug = lambda p: p + "-" + "".join(rng.choice(list(alphabet), 10))
    at = lambda day, hour=12.: f"(date_trunc('day', now() AT TIME ZONE 'UTC') - interval '{day} days' + interval '{hour:.5f} hours') AT TIME ZONE 'UTC'"
    day_of = lambda day: f"((now() AT TIME ZONE 'UTC')::date - {day})"
    rows = {k: [] for k in ("users", "teams", "members", "projects", "stages", "tickets", "seats", "subs", "escrows", "exits", "history", "reviews", "penalties")}
    long = "'" + "x" * 120 + "'"
    for c in range(cases):
        me, mate, team, client = uid(), uid(), uid(), uid()
        tenure, team_age = int(rng.integers(0, 900)), int(rng.integers(0, 900))
        rows["users"].append(f"('{me}','parity-{c}','1990-01-01',{at(tenure, 0)})")
        rows["teams"].append(f"('{team}','{mate}','Parity {c}','parity-{c}',{at(team_age, 0)})")
        rows["members"] += [f"('{team}','{me}','{uid()}','member')", f"('{team}','{mate}','{uid()}','owner')"]
        mine = dict(id=me, kind="freelancer", tenure=tenure, ev=[], stages=0, escrows=0, disputed=0, open=[], ratings=[], penalty=0.)
        ours = dict(id=team, kind="team", tenure=team_age, ev=[], stages=0, escrows=0, disputed=0, open=[], ratings=[], penalty=0.)
        star = c % 16 == 0                                             # a long, strong record, so every rung is tested
        busy = rng.choice([40, 90, 200]) if star else rng.choice([0, 3, 6, 14, 45], p=[.08, .17, .25, .35, .15])
        for w in range(int(rng.poisson(busy))):
            project, stage, after, ticket, escrow = uid(), uid(), uid(), uid(), uid()
            who = rng.choice(3, p=[.85, .10, .05] if star else [.55, .30, .15])                      # me alone, me for the team, my teammate for the team
            doer = mate if who == 2 else me
            fate = rng.choice(["done", "moved", "undated", "overdue", "open", "dropped", "contested", "lapsed", "disputed"],
                              p=[.50, .40, .05, .005, .025, .005, .005, .005, .005] if star else [.38, .20, .07, .08, .07, .07, .03, .04, .06])
            promised = int(rng.integers(1, 25))
            late = int(rng.integers(1, 30)) if rng.random() < (.04 if star else .25) else -int(rng.integers(0, promised + 1))
            if fate == "open": late = -int(rng.integers(0, promised + 1))
            if fate == "overdue": late = int(rng.integers(1, 40))
            sent = int(rng.integers(4, 700)) if fate not in ("open", "overdue") else 0      # days ago
            start = sent + promised + late                                                # claimed this many days ago
            due = start - promised
            hour = 12 + w / 3600.                                                          # no two sent at one moment
            payee = f"'freelancer','{me}'" if who == 0 else f"'team','{team}'"
            personal, live = "false", "active"
            holder, status, at_stage = f"'{doer}'", "completed", stage
            if fate == "moved": holder, status, at_stage = f"'{uid()}'", "in_progress", after
            if fate in ("overdue", "open"): status = "in_progress"
            if fate in ("dropped", "contested"): holder, status = ("NULL" if who == 0 else f"'{doer}'"), "cancelled"
            if fate == "lapsed": holder, status = "NULL", "todo"
            if fate == "disputed": status = "in_review"
            due_sql = "NULL" if fate == "undated" else at(due, 18)
            rows["projects"].append(f"('{project}','{client}','Parity','{slug('prj')}','{live}',{personal},'GBP')")
            ended = fate in ("done", "moved", "undated")
            for s, n in ((stage, 0), (after, 1)):
                rows["stages"].append(f"('{s}','{project}','S','{slug('stg')}',{n},{at(max(0, sent - 2)) if ended and s == stage else 'NULL'})")
            rows["tickets"].append(f"('{ticket}','{project}','{at_stage}',{holder},'{slug('tkt')}','T','{status}',{due_sql},{at(start, 1) if holder != 'NULL' else 'NULL'},{at(start, 1)},{at(max(0, sent - 3), 13)})")
            seat = "completed" if ended and rng.random() < .5 else ("released" if fate in ("dropped", "contested", "lapsed") else "accepted")
            rows["seats"].append(f"('{stage}',{payee.split(',')[0]},{payee.split(',')[1] if who == 0 else 'NULL'},{payee.split(',')[1] if who else 'NULL'},'{client}','{seat}')")
            if ended or fate == "disputed":
                rows["subs"].append(f"('{stage}','{ticket}','{doer}','Sent','{'accepted' if ended else 'pending_review'}',{at(sent, hour)},{at(sent, hour)},{w + 1})")
            if fate != "lapsed":
                state = {"dropped": "refunded", "contested": "refunded", "disputed": "disputed"}.get(fate, "released" if ended else "held")
                freed = at(max(0, sent - 3), 13) if state in ("released", "refunded") else "NULL"
                rows["escrows"].append(f"('{escrow}','{stage}','{ticket}','{client}',{payee},{int(rng.integers(500, 90000))},'GBP','{state}',{at(start, 1)},{freed})")
            if fate in ("dropped", "contested"):
                quarrel = fate == "contested"
                rows["exits"].append(f"('{escrow}','{ticket}','{stage}','ticket',0,0,'nothing_delivered',0,{at(sent, hour)},{at(sent - 2, hour)},true,{chr(39) + uid() + chr(39) if quarrel else 'NULL'},{at(sent, hour) if quarrel else 'NULL'},'{'contested' if quarrel else 'open'}')")
            if fate == "lapsed":
                rows["history"].append(f"('{ticket}','{doer}','claim_expired','{stage}','{stage}',{at(sent, hour)})")

            # What the record should say, for the person and for the team.
            for subject in ([mine] if who == 0 else [mine, ours] if who == 1 else [ours]):
                own = subject is ours or who == 0
                if ended:                                              # a team's stage counts for the member who delivered it, and only for them
                    subject["stages"] += 1
                    subject["through_team"] = subject.get("through_team", 0) + (not own)
                if own and fate != "lapsed":
                    subject["escrows"] += 1
                    subject["disputed"] += fate == "disputed"
                begun, when = -float(start), -float(sent) + w / 1e5
                if fate in ("done", "moved"): subject["ev"].append((DELIVERED, when, max(0, late), promised, begun))
                if fate == "undated": subject["ev"].append((UNDATED, when, 0, 0, begun))
                if fate == "overdue": subject["ev"].append((OVERDUE, 0., late, promised, begun))
                if fate in ("overdue", "open"): subject["open"].append((-late, promised))
                if fate == "dropped": subject["ev"].append((DROPPED, when, 0, 0, begun))
                # A lapsed claim names the claimant for a person; a released seat is no longer the team's.
                if fate == "lapsed" and subject is mine: subject["ev"].append((LAPSED, when, 0, 0, begun))
        for subject, kind in ((mine, "freelancer"), (ours, "team")):
            for _ in range(40 if star else int(rng.choice([0, 1, 3, 12, 40], p=[.3, .2, .25, .2, .05]))):
                stars, hidden = round(float(rng.uniform(4.4 if star else 2.5, 5)), 1), rng.random() < .1
                rows["reviews"].append(f"('{subject['id']}','{kind}','{uid()}','{uid()}',{at(1)},{stars},{long},{'NULL' if hidden else at(2)})")
                if not hidden:
                    subject["ratings"].append(stars)
                    corpus.append(stars)
            if rng.random() < .1:
                subject["penalty"] = float(rng.integers(1, 30))
                rows["penalties"].append(f"('{kind}','{subject['id']}','trust_score','manual',{subject['penalty']},'active',NULL)")
                rows["penalties"].append(f"('{kind}','{subject['id']}','trust_score','manual',50,'active',{at(1)})")       # lapsed: counts for nothing
        people.append(mine)
        teams.append(ours)
    heads = dict(users="org.users_public (user_id, username, dob, created_at)", teams="org.teams (id, owner_user_id, name, slug, created_at)",
                 members="org.team_members (team_id, user_id, role_id, role)",
                 projects="projects.projects (id, owner_user_id, title, slug, status, is_personal, currency)",
                 stages="projects.project_stages (id, project_id, name, slug, sort_order, completed_at)",
                 tickets="projects.tickets (id, project_id, current_stage_id, current_assignee_id, slug, title, status, due_date, claimed_at, created_at, updated_at)",
                 seats="projects.stage_assignments (project_stage_id, assignee_type, freelancer_profile_id, team_id, assigned_by, status)",
                 subs="projects.stage_submissions (project_stage_id, ticket_id, submitted_by, title, status, created_at, sent_at, number)",
                 escrows="finance.escrows (id, project_stage_id, ticket_id, payer_user_id, payee_type, payee_id, amount_cents, currency, status, created_at, released_at)",
                 exits="projects.fair_exit_windows (escrow_id, ticket_id, stage_id, exit_kind, chosen_tier, floor_tier, basis, tier, opened_at, ends_at, past_due, dispute_id, contested_at, status)",
                 history="projects.ticket_history (ticket_id, actor_id, action_type, previous_stage_id, new_stage_id, created_at)",
                 reviews="reviews.entity_reviews (target_entity_id, target_entity_type, reviewer_user_id, project_id, window_closes_at, rating, comment, revealed_at)",
                 penalties="security.penalties (subject_type, subject_id, penalty_type, source_type, severity, status, expires_at)")
    sql += ["BEGIN;", "SET LOCAL session_replication_role = replica;", "SET LOCAL statement_timeout = '900s';", "SET LOCAL enable_seqscan = off;",
            "SELECT 'PRIOR '::text || jsonb_build_object('n', count(*), 'sum', COALESCE(sum(rating), 0)) FROM reviews.entity_reviews WHERE is_visible AND target_entity_type IN ('freelancer', 'team');",
            "SELECT 'OTHERS '::text || COALESCE(jsonb_agg(on_time_score), '[]'::jsonb) FROM org.entity_standing WHERE GREATEST(delivery_samples, on_time_samples) >= 5 AND on_time_samples > 0;"]
    sql += [f"INSERT INTO {heads[k]} VALUES\n" + ",\n".join(v) + ";" for k, v in rows.items()]
    everyone = people + teams
    ids = ",".join(f"('{s['kind']}'::org.standing_subject,'{s['id']}'::uuid)" for s in everyone)
    sql += [f"CREATE TEMP TABLE who ON COMMIT DROP AS SELECT * FROM (VALUES {ids}) v(kind, id);",
            "SELECT count(org.fn_refresh_delivery_inputs(kind, id)) FROM who;", "SELECT count(org.fn_refresh_standing_reviews(kind, id)) FROM who;",
            "SELECT 'ROW '::text || jsonb_build_object('id', s.subject_id, 'stages', s.stages_completed, 'completion', s.completion_rate, 'on_time', s.on_time_score, 'delivered', s.delivery_samples, "
            "'graded', s.on_time_samples, 'reviews', s.client_rating_avg, 'dispute', s.dispute_rate, 'tenure', s.tenure_days, 'penalty', s.penalty_severity, 'pace', s.delivery_pace, 'ratio', s.delivery_ratio, "
            "'queue', EXTRACT(EPOCH FROM s.busy_until - now()) / 86400, 'efficiency', s.reliability_efficiency, 'score', s.score, 'level', s.level) FROM org.entity_standing s JOIN who w ON w.id = s.subject_id AND w.kind = s.subject_type;"]
    amounts = [(int(rng.integers(500, 900_000)), int(rng.integers(0, 600_000))) for _ in range(400)]
    sql.append("SELECT 'FEE '::text || jsonb_agg(jsonb_build_array(a, p, finance.fn_stage_fee_minor(a, p, jsonb_build_object('min_minor', 100, 'tiers', (SELECT value -> 'GBP' FROM security.platform_params WHERE key = 'platform_fee_tiers'))), "
               "finance.fn_client_fee_minor(a, 'GBP'))) FROM (VALUES " + ",".join(f"({a}::bigint,{p}::bigint)" for a, p in amounts) + ") v(a, p);")
    sql.append("SELECT 'RUNGS '::text || jsonb_agg(jsonb_build_array(min_score, min_completed_stages, discovery_weight_bp, proposal_bonus, earned_placements) ORDER BY level) FROM org.standing_levels;")
    sql.append("SELECT 'DIALS '::text || jsonb_object_agg(key, value) FROM security.platform_params WHERE key ~ '^(standing_|promo_|delivery_forecast|proposal_|starter_boost_|discovery_turn_)';")
    sql.append("SELECT 'LIMITS '::text || jsonb_object_agg(p.code || ':' || e.entitlement_key, e.limit_value) FROM finance.plans p JOIN finance.plan_entitlements e ON e.plan_id = p.id WHERE e.entitlement_key IN ('weekly_proposals', 'proposal_buffer_per_10h');")
    sql.append("SELECT 'WEIGHTS '::text || jsonb_object_agg(key, weight) FROM search.search_weights;")
    sql.append("ROLLBACK;")
    done = subprocess.run(DB, input="\n".join(sql), capture_output=True, text=True, encoding="utf-8")
    if done.returncode: sys.exit("The database refused the parity records:\n" + done.stderr[:3000])
    out = {}
    for line in done.stdout.splitlines():
        tag, _, body = line.partition(" ")
        if body: out.setdefault(tag, []).append(json.loads(body))

    prior = out["PRIOR"][0]
    mean = (prior["sum"] + sum(corpus)) / (prior["n"] + len(corpus))
    for s in everyone:
        ev = np.array(s["ev"], float).reshape(-1, 5)
        kind = ev[:, 0].astype(np.int64)
        sums = delivery_sums(kind, np.floor(ev[:, 1] + 1e-9), ev[:, 2], ev[:, 3], len(ev))
        s["completion"], s["on_time"] = delivery_rates(*sums[:4])
        s["delivered"], s["graded"] = sums[4], sums[5]
        pace, ratio = delivery_forecast(kind, ev[:, 4], ev[:, 1], ev[:, 3], len(ev))
        s["queue"] = sum(open_days(float(d), float(p)) for d, p in s["open"]) / pace if s["open"] else None
        s["pace"], s["ratio"] = rnd(pace, 3), rnd(ratio, 3)
        s["reviews"] = client_average(mean, sum(s["ratings"]), len(s["ratings"]))
        s["dispute"] = rnd(s["disputed"] / s["escrows"], 4) if s["escrows"] else 0.
    figures = [s["on_time"] for s in everyone if max(s["delivered"], s["graded"]) >= MIN_HISTORY and s["graded"] > 0] + out["OTHERS"][0]
    base = rnd(float(np.median(figures)), 4) if figures else NO_BASELINE
    live = {r["id"]: r for r in out["ROW"]}
    worst, wrong = {}, []
    team_fed = sum(1 for s in people if s.get("through_team"))
    for s in everyone:
        r = live[s["id"]]
        own = max(s["delivered"], s["graded"]) >= MIN_HISTORY and s["graded"] > 0
        s["efficiency"] = s["on_time"] if own else base
        s["score"], s["level"] = standing(s["completion"], s["efficiency"], s["reviews"], s["escrows"] > 0, s["dispute"], float(s["tenure"]), s["penalty"], s["stages"])
        for k in ("stages", "completion", "on_time", "delivered", "graded", "reviews", "dispute", "tenure", "penalty", "pace", "ratio", "queue", "efficiency", "score", "level"):
            a, b = s[k], r[k]
            gap = (0. if a is None and b is None else math.inf) if a is None or b is None else abs(round(float(a), 9) - float(b))
            worst[k] = max(worst.get(k, 0.), gap)
            if gap > (1e-3 if k == "queue" else 1e-9): wrong.append((s["kind"], s["id"], k, a, b))
    fee = max(max(abs(stage_fee(a / 100, p / 100) * 100 - f), abs(client_fee(a / 100) * 100 - c)) for a, p, f, c in out["FEE"][0])
    rungs = np.array(out["RUNGS"][0], float)
    dials, weights, limits = out["DIALS"][0], out["WEIGHTS"][0], out["LIMITS"][0]
    same = {
        "rungs": np.array_equal(rungs, np.column_stack([MIN_SCORE, MIN_STAGES, RUNG_WEIGHT * 10_000, PROPOSAL_BONUS, EARNED_PLACEMENTS]).round(6)),
        "standing dials": [dials[f"standing_{k}"] for k in ("weight_completion", "weight_on_time", "weight_reviews", "weight_dispute_free", "weight_tenure", "weight_estimate_accuracy", "weight_load_resilience",
                           "min_delivery_history", "recency_half_life_days", "recency_floor", "lapsed_claim_weight", "efficiency_baseline")] == [25, 35, 20, 15, 5, 0, 0, 5, 180, .25, .25, .5],
        "promotion dials": [dials[f"promo_{k}"] for k in ("included_clicks", "flight_max_days", "plan_interval_days", "min_live_per_niche", "min_daily_views")] == [PROMO_CLICKS, PROMO_MAX_DAYS, PROMO_INTERVAL, PROMO_MIN_LIVE, PROMO_MIN_VIEWS],
        "ranking weights": [float(weights[k]) for k in ("review_sentiment", "review_count", "reliability_efficiency", "discovery_boost", "starter_boost", "text_relevance", "deadline_fit")] == [W_SENTIMENT, W_VOLUME, W_EFFICIENCY, W_BOOST, W_STARTER, W_TEXT, .15],
        "starter dials": [dials[k] for k in ("starter_boost_requires_verified", "starter_boost_min_pieces", "starter_boost_fade_reviews", "discovery_turn_hours")] == [True, STARTER_PIECES, STARTER_FADE, TURN_HOURS],
        "proposal limits": [dials[k] for k in ("proposal_allowance_enforced", "proposal_buffer_window_hours", "proposal_buffer_hold_multiple")] == [True, CYCLE_HOURS, 1]
                           and all([limits[f"{p}:weekly_proposals"], limits[f"{p}:proposal_buffer_per_10h"]] == want for p, want in (("individual_free", [WEEK_FREE, CYCLE_FREE]),
                                   ("team_free", [WEEK_FREE, CYCLE_FREE]), ("individual_pro", [WEEK_PRO, CYCLE_PRO]), ("team_pro", [WEEK_PRO, CYCLE_PRO])))}
    tally = lambda g: {f"L{k}": sum(1 for s in g if s["level"] == k) for k in range(1, 6)}
    print(f"Standing: {len(people)} people and {len(teams)} teams through both; {team_fed} of the people had team-delivered stages. Rungs, people {tally(people)}, teams {tally(teams)}.")
    print("Largest difference by figure: " + ", ".join(f"{k} {v:.1e}" if v else f"{k} 0" for k, v in worst.items()))
    print(f"Fees: {len(out['FEE'][0])} stages, largest difference {fee:.1e} pence. Constants equal to the live rows: {same}")
    for w in wrong[:12]: print("MISMATCH", *w)
    good = not wrong and fee < 1e-6 and all(same.values())
    print("PARITY " + ("PASS" if good else f"FAIL ({len(wrong)} figures differ)"))
    return good
# endregion


# region Assumptions
DAYS, BURN = 180, 45
LAST_JOIN = 150                                         # newcomers join evenly over days 1 to 150
HORIZON = LAST_JOIN + DAYS                              # so the last of them is still followed for 180 days
N_BUYERS, N_SELLERS = 2_000, 500
SPEND = 2_500.        # GBP a buyer a year: the forecast workbook's Base. Posting is scaled so spend lands on it.
SESSIONS = 900.       # Searches and browses a day: 15% of buyers on a day x 3 (promoted-placements simulation).
N_SAT, N_MICRO = 6, 10                                  # 6 crowded niches, 10 narrow ones
SAT_SUPPLY = 0.66                                       # share of sellers in the crowded ones
FILL_SEARCH, FILL_BRIEF = 0.60, 0.50   # Horton (2016), cited in Galperin & Greppi: about half of posts never fill.
GATE_PORT, GATE_SKILL = .5, -.5        # what an established team asks for: a verified portfolio and skill above this

COHORTS = ["Newcomer solo", "Newcomer solo, strong profile", "Rising solo (L2-L3)", "Established solo (L4-L5)",
           "New team", "Established agency (L4-L5)"]
COHORT_N = [140, 60, 130, 90, 35, 45]
PRO_SHARE = [.10, .10, .25, .40, .25, .50]
APPLY = np.array([.50, .50, .40, .20, .40, .25])        # chance of applying to a brief in their niche

PERSONAS = ["Price-sensitive, exploring", "Balanced, mid-market", "Risk-averse, urgent"]
PERSONA_SHARE = np.array([.50, .35, .15])
PERSONA_SIZE = np.array([[.88, .115, .005], [.25, .65, .10], [.10, .35, .55]])     # under GBP 500, to 2,500, over
PERSONA_LOOK = np.array([.02, 0., -.05])                # they read further down the page, or stop sooner
PERSONA_DATE = np.array([.6, 1., 2.])                   # how much likelier they are to name a date

# Redrawn in every run: (low, high, where it comes from)
PRIORS = {
    "beta_t": (1.0, 2.5, "Log-odds a full reputation adds over none. Mill (2011): 0.020-0.045 per ln(reviews+1) at ~12.7 bids a project."),
    "beta_p": (1.0, 2.5, "Log-odds lost per log-unit of price. Estimate."),
    "beta_geo": (0.16, 0.55, "Log-odds a hub buyer takes off a regional seller. 15% to 42% fewer wins, Galperin et al. (2015, 2017). Halves as reviews build."),
    "port": (0.15, 0.45, "Share of the missing reputation a verified portfolio stands in for. Estimate; Kassi & Lehdonvirta: certificates work by lowering uncertainty."),
    "vis": (1.25, 1.80, "Click multiplier of a high-CTR cover and photo. The brief defines it as high; Airbnb's verified photos moved demand 9% (Zhang)."),
    "gamma": (0.85, 0.93, "Chance a buyer looks at the next card after this one. Estimate."),
    "micro_demand": (0.40, 0.60, "Share of demand in the narrow niches, which hold 34% of sellers. Estimate."),
    "p_date": (0.15, 0.45, "Share of hiring searches that name a date. Estimate: the control is new."),
    "repeat": (0.35, 0.60, "Chance a happy client's next job goes straight back to the same seller. Forecast workbook: 0.50-0.65."),
    "p_review": (0.40, 0.75, "Chance a client reviews a finished project. Estimate."),
    "beta_team": (0.30, 1.20, "Log-odds a team gains on multi-skill work. Estimate; the premise of strategy.md."),
    "q_gap": (0.00, 0.50, "How far incumbents' true quality sits above newcomers', in standard deviations. Estimate."),
    "dud": (0.08, 0.20, "Share of newcomers whose work is far below the rest, half that with a verified portfolio. Estimate."),
    "ps_price": (1.3, 1.8, "Price-sensitive buyers' price weight against a balanced buyer's. Estimate; the brief sets the direction."),
    "ps_trust": (0.5, 0.8, "Their reputation weight, the same way."),
    "ps_ad": (0.5, 0.9, "Their promoted-card click rate, the same way."),
    "ra_price": (0.4, 0.7, "Risk-averse buyers' price weight. Estimate; the brief sets the direction."),
    "ra_trust": (1.3, 1.8, "Their reputation weight."),
    "ra_ad": (1.3, 2.0, "Their promoted-card click rate."),
    "leave": (0.25, 0.50, "Share of future activity a buyer drops after a bad hire. Nosko & Tadelis, eBay: 25 points off a 62% return rate for a fully bad seller, so about 0.40."),
    "heal": (0.05, 0.20, "Share of the lost activity one good project wins back. Estimate."),
    "quit30": (0.10, 0.25, "Chance a month that a seller idle 30 to 59 days goes dormant. Estimate."),
    "quit60": (0.25, 0.45, "The same at 60 to 89 days. Estimate."),
    "quit90": (0.40, 0.65, "The same from 90 days. Estimate."),
    "short": (0.02, 0.08, "Chance a month that an established seller on under 40% of their usual income leaves. Estimate."),
    "spray": (0.05, 0.15, "Share of newcomers who apply to everything from the start. Estimate."),
    "spray30": (0.10, 0.30, "Chance an idle month turns a seller into one. Estimate."),
    "reach": (0.15, 0.85, "Share of briefs outside their niche such a seller bids on as well. Estimate."),
    "effort": (0.6, 1.4, "Log-odds a bid loses per log-unit its effort falls; effort is 10 / bids a week above 10. Estimate; the brief sets the form."),
    "tired": (0.0, 0.40, "How much a pile of low-effort bids adds to hiring nobody. Horton, Vasserman & Watt: 11% fewer applicants changed hiring by nothing, so it starts at 0."),
    "team_odds": (0.75, 1.21, "How much higher an admitted newcomer's odds of a first job by day 60 are than alone. Stanton & Thomas, oDesk, with controls."),
}
# Share of a host's stages that go to the newcomer, for a given rise in the odds of a first job by day 60:
# fitted on draws the report never uses, by `--fit-team`.
TEAM_FIT = ((0., .385, .906, 1.542, 2.372, 3.432), (0., .03, .06, .10, .15, .22))
# endregion


class Theta(NamedTuple):
    beta_t: float; beta_p: float; beta_geo: float; port: float; vis: float; gamma: float; micro_demand: float
    p_date: float; repeat: float; p_review: float; beta_team: float; q_gap: float; dud: float
    ps_price: float; ps_trust: float; ps_ad: float; ra_price: float; ra_trust: float; ra_ad: float
    leave: float; heal: float; quit30: float; quit60: float; quit90: float; short: float
    spray: float; spray30: float; reach: float; effort: float; tired: float; team_odds: float
    team_flow: float; u0_search: float; u0_brief: float; rate: float


class Policy(NamedTuple):
    boost: float = W_BOOST       # the Discovery Boost's coefficient
    taper: float = 0.            # 1: the boost steps down by rung after day 90 (100%, 60%, 25%, 0) instead of ending at L2
    starter: float = 0.          # extra boost with no reviews, fading to nothing at 5 reviews
    vetted: float = 0.           # 1: that extra goes only to sellers with a verified portfolio; 2: and only to people, since a team has none
    turns: float = 0.            # 1: the boost is redrawn 0-2x each search, same mean, so newcomers take turns. For those who get the
                                 # extra only, held for a turn: 2 redraws the extra and leaves the base alone; 3 redraws both
    enforce: float = 0.          # proposal_allowance_enforced
    week_free: float = 50.       # weekly_proposals, Free; Pro and teams on Pro Team get three times it
    drip: float = 0.             # proposal_buffer_per_10h, Free: the most in one cycle; 0 is no cycle limit
    drip_pro: float = 0.         # the same on Pro and Pro Team
    credit: float = 0.           # 1: a stage delivered through a team counts as the member's own; 2: so does its dispute-free record.
                                 # Never the review: Decision #489 (c) keeps a team's and a member's apart
    legacy_load: float = 0.      # the retired workload coefficient (1.50 before Decision #769)
    feedback: float = 1.         # 0: a bad hire costs no future activity (to measure what it adds)
    churn: float = 1.            # 0: no seller ever goes dormant (the same)


# region Market
TAPER = np.array([1., .6, .25, 0., 0.])
ON, SELLER, BUYER, LEFT, PRICE, BAD, BEGUN, PROMISED, DUE, SENT, ENDS, LATE, DOER, DROP = range(14)   # a job's columns
BUCKET = 30                                             # market totals are kept by 30 days
GMV, FEES, HIRES, BADS, ENDED, BACK, ACTIVITY, INCUMBENTS, BAD_NEW, ENDED_NEW, GMV_NEW, DORMANT_INC = range(12)     # and by column
EVENTS = 420                                            # a seller's delivery record, oldest dropped first


@nb.njit(cache=True)
def pick(cum):
    return min(np.searchsorted(cum, np.random.random() * cum[-1]), len(cum) - 1)


@nb.njit(cache=True)
def extra_boost(pol, port, team, reviews):
    """The starter boost a newcomer who already earns the Discovery Boost gets on top of it."""
    if pol.starter <= 0 or (pol.vetted > 0 and port < GATE_PORT) or (pol.vetted > 1 and team): return 0.
    return pol.starter * max(0., 1 - reviews / STARTER_FADE)


@nb.njit(cache=True)
def begin(k, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work):
    """Start the job's next stage: its promised days, who does it, whether it is late, and whether it is ever sent."""
    j = int(jb[k, SELLER])
    days = min(30., max(1., np.round(3. * math.sqrt(jb[k, PRICE] / 100.))))
    z = ot_logit[j] + .25 * q[j] - (.6 if load[j] > cap[j] else 0.)
    jb[k, BEGUN], jb[k, PROMISED], jb[k, DUE] = t, days, t + days
    late = 0. if np.random.random() < 1 / (1 + math.exp(-z)) else 1. + np.floor(np.random.exponential(.35 * days))
    jb[k, LATE] = late
    jb[k, SENT] = t + (days + late if late > 0 else max(1., np.round(days * np.random.uniform(.6, 1.))))
    jb[k, ENDS] = jb[k, SENT] + np.random.randint(1, 4)                  # the client reads it, then approves
    jb[k, DROP] = np.random.random() < (.015 if new[j] else .006) + (.04 if q[j] < -1 else 0.)
    if jb[k, DROP]:                                                       # never sent: the client ends it once it is overdue
        jb[k, SENT] = 1e9
        jb[k, ENDS] = jb[k, DUE] + np.random.randint(2, 7)
    escrows[j] += 1
    jb[k, DOER] = -1
    u = junior_of[j]
    if u >= 0 and t - BURN >= jr_day[j] and here[u] and load[u] < cap[u] and np.random.random() < th.team_flow:
        jb[k, DOER] = u
        load[u] += 1
        last_work[u] = t
        if first[u, 3] == np.inf: first[u, 3] = t - BURN - join[u]


@nb.njit(cache=True)
def hire(j, b, price, n_st, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work, hired):
    for k in range(len(jb)):
        if jb[k, ON]: continue
        jb[k, ON], jb[k, SELLER], jb[k, BUYER], jb[k, LEFT], jb[k, PRICE], jb[k, BAD] = 1., j, b, n_st, max(5., price / n_st), 0.
        load[j] += 1
        last_work[j] = t
        d = t - BURN
        if d >= 0:
            if first[j, 3] == np.inf: first[j, 3] = d - join[j]
            half = 0 if d < 90 else (1 if d < 180 else 2)
            hired[b, half] = True
        begin(k, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work)
        return


@nb.njit(cache=True)
def record(j, kind, day, late, promised, begun, ev, ev_n, dirty):
    i = ev_n[j] % EVENTS
    ev[j, i, 0], ev[j, i, 1], ev[j, i, 2], ev[j, i, 3], ev[j, i, 4] = kind, day, late, promised, begun
    ev_n[j] += 1
    dirty[j] = True


@nb.njit(cache=True)
def choose(cons, late, effort, th, u0, budget, kind, multi, within, from_hub, price_w, trust_w, trust_p, pf, hub, n_rev, q, lex, team, load, cap):
    """A logit over the sellers a client considers, against hiring nobody. `late` -1 marks an out-of-niche applicant."""
    stakes = min(1.25, max(.8, 1 + .125 * math.log(budget / 500.) / math.log(5.)))     # trust matters more on a big job
    best, best_u = -1, u0 + np.random.gumbel(0, 1)
    for z in range(len(cons)):
        j = cons[z]
        if load[j] >= cap[j] and np.random.random() < .5: continue                  # full: declines, or answers too late
        info = min(1., math.log1p(n_rev[j]) / math.log1p(50.))
        u = th.beta_t * trust_w * stakes * trust_p[j] - th.beta_p * price_w * math.log(pf[j]) + .15 * q[j] + 1.5 * (lex[j] - .6)
        if from_hub and not hub[j]: u -= th.beta_geo * (1 - .5 * info)
        if team[j]: u += th.beta_team if multi else (.3 * th.beta_team if kind == 2 else (-.4 if kind == 0 else 0.))
        if late[z] < 0: u -= .8
        elif within > 0: u -= min(1., late[z] / within)
        u += th.effort * math.log(effort[z]) + np.random.gumbel(0, 1)
        if u > best_u: best, best_u = j, u
    return best


@nb.njit(cache=True)
def tally(h2h, seats, pool, winner, ni, who_buys, budget, within, level, load, cap, new):
    """Count a pool that held both an L4-L5 incumbent and an L1 newcomer."""
    a, b = False, False
    for j in pool:
        a = a or level[j] >= 4
        b = b or (new[j] and level[j] == 1)
    if not (a and b): return
    nt, band, dt = int(ni >= N_SAT), 0 if budget < 500 else (1 if budget <= 2500 else 2), int(within > 0)
    result = 4 if winner < 0 else (1 if level[winner] >= 4 else (2 if new[winner] and level[winner] == 1 else 3))
    h2h[nt, band, who_buys, dt, 0] += 1
    h2h[nt, band, who_buys, dt, result] += 1
    for j in pool:
        who = (1 if load[j] >= .8 * cap[j] else 0) if level[j] >= 4 else (2 if new[j] and level[j] == 1 else -1)
        if who < 0: continue
        seats[nt, band, who_buys, dt, who, 0] += 1
        seats[nt, band, who_buys, dt, who, 1] += j == winner


@nb.njit(cache=True)
def simulate(seed, th, pol, days, cohort, team, niche, pf0, vis, port, hub, pro, q, ot_logit, cap, lex,
             reviews0, rating0, stages0, on_time0, tenure0, join, junior_of, jr_day, ref_rate, undercut, spray0, book):
    """One market. Returns per-seller milestones on each seller's own clock, head-to-head tallies and market totals."""
    np.random.seed(seed)
    S, B, T = len(cohort), N_BUYERS, BURN + days
    n_niche = N_SAT + N_MICRO
    new = (cohort == 0) | (cohort == 1) | (cohort == 4)
    inc = (cohort == 3) | (cohort == 5)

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

    # Sellers: presence, price, record.
    here = ~new                                           # on the platform and not dormant
    gone = np.full(S, np.inf)                             # own-clock day they went dormant
    pf = pf0.copy()
    n_rev, sum_rev = reviews0.astype(np.float64), reviews0 * rating0
    stages = stages0.copy()
    escrows = stages0.astype(np.float64)
    open_disputes = np.zeros(S)
    ev, ev_n, dirty = np.zeros((S, EVENTS, 5)), np.zeros(S, np.int64), np.ones(S, np.bool_)
    for j in range(S):                                    # an incumbent's past work, spread back over their tenure
        n = min(stages0[j], 150)
        for i in range(n - 1, -1, -1):
            day = -1. - np.floor((i + 1) * tenure0[j] / (stages0[j] + 1))
            promised = float(np.random.randint(2, 11))
            late = 0. if np.random.random() < on_time0[j] else 1. + np.floor(np.random.exponential(.35 * promised))
            record(j, DELIVERED, day, late, promised, day - promised - late, ev, ev_n, dirty)
    sums = np.zeros((S, 6))
    pace, ratio = np.ones(S), np.ones(S)
    od_n, od_c = np.zeros(S), np.zeros(S)
    level, samples = np.ones(S, np.int64), np.zeros(S)
    score, quality, trust, trust_p, eff, on_time, completion = np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S), np.zeros(S)
    boosted, young = np.zeros(S, np.bool_), np.zeros(S, np.bool_)
    load, queue_days = np.zeros(S, np.int64), np.zeros(S)
    last_work, last_reply, used, spray = np.full(S, -1.), np.full(S, -1e9), np.zeros(S), spray0.copy()
    props_week, props_peak, props7, vol7 = np.zeros(S), np.zeros(S), np.zeros((S, 7)), np.zeros(S)
    cycle = np.where(pro, pol.drip_pro, pol.drip)          # finance.allowance_periods: the buffer, and the clock its refill runs on
    tokens, cycle_at = cycle.copy(), np.zeros(S)
    burst, flood = np.zeros(S), np.zeros((2, 2))          # a seller's busiest day; bids read, and the weak ones, by Free and Pro
    turn = np.ones((S, 24 // TURN_HOURS)) * .5
    income, usual = np.zeros(S), np.zeros(S)              # a 45-day running average, and what it was as the window opened

    # Buyers.
    b_weight = np.random.gamma(1.5, 1., B)               # some buyers post far more than others
    b_rate = np.cumsum(b_weight)
    b_type = np.zeros(B, np.int64)
    for b in range(B):
        x = np.random.random()
        b_type[b] = 0 if x < PERSONA_SHARE[0] else (1 if x < PERSONA_SHARE[0] + PERSONA_SHARE[1] else 2)
    w_price, w_trust, w_ad = np.array([th.ps_price, 1., th.ra_price]), np.array([th.ps_trust, 1., th.ra_trust]), np.array([th.ps_ad, 1., th.ra_ad])
    b_home = np.zeros(B, np.int64)
    for b in range(B): b_home[b] = pick(demand_cum)
    b_hub = np.random.random(B) < .70
    b_price, b_trust, active = np.zeros(B), np.zeros(B), np.ones(B)
    for b in range(B): b_price[b], b_trust[b] = w_price[b_type[b]] * math.exp(np.random.normal(0, .25)), w_trust[b_type[b]] * math.exp(np.random.normal(0, .25))
    shift = th.beta_t * .45 * (w_trust - 1.)              # a type that weighs trust more compares hiring nobody on the same scale
    rel, rel_at = np.full((B, 6), -1, np.int64), np.zeros(B, np.int64)
    pair = np.zeros((B, S), np.float32)
    hired = np.zeros((B, 3), np.bool_)
    for j in range(S):                                    # incumbents arrive with a client book
        for _ in range(book[j]):
            b = np.random.randint(0, B)
            b_home[b] = niche[j]
            rel[b, rel_at[b] % 6] = j
            rel_at[b] += 1
            pair[b, j] = 800. * math.exp(np.random.normal(0, .8))

    # Work in progress, reviews waiting to show, disputes, open briefs.
    jb = np.zeros((2500, 14))
    R = 3000
    rv_on, rv_day, rv_s, rv_r = np.zeros(R, np.bool_), np.zeros(R), np.zeros(R, np.int64), np.zeros(R)
    ds_end, ds_s = np.zeros(300), np.full(300, -1, np.int64)
    Q, A = 900, 200
    br_on = np.zeros(Q, np.bool_)
    br_day, br_b, br_n, br_kind, br_st, br_multi = np.zeros(Q), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.int64), np.zeros(Q, np.bool_)
    br_budget, br_niche, br_within = np.zeros(Q), np.zeros(Q, np.int64), np.zeros(Q)
    br_app, br_t, br_e = np.zeros((Q, A), np.int64), np.zeros((Q, A)), np.zeros((Q, A))

    # Promotions: one running placement a seller, queued by niche.
    pr_live, pr_start, pr_clicks, pr_wait, pr_next = np.zeros(S, np.bool_), np.zeros(S), np.zeros(S), np.full(S, -1.), np.zeros(S)
    pr_plan, earned = np.zeros(S, np.bool_), np.zeros(S, np.int64)
    pr_flights, pr_total, pr_sales = np.zeros(S), np.zeros(S), np.zeros(S)

    # Outputs. Milestones: view, click, reply, sale, GBP 1,000 net, L2, L3, in days since joining.
    first = np.full((S, 7), np.inf)
    net, net_at, net_180, jobs = np.zeros(S), np.zeros((S, 4)), np.zeros(S), np.zeros(S)
    h2h, seats = np.zeros((2, 3, 3, 2, 5)), np.zeros((2, 3, 3, 2, 3, 2))
    pos = np.zeros((6, 3))                                # rank by state in crowded typed searches: sum, count, page one
    per = np.zeros((days // BUCKET + 1, 12))
    m = np.zeros(12)                                      # searches, filled, briefs, filled, bids, low-effort bids, rating sum, projects, late, stages, promo clicks, promo sales
    u_buf, idx_buf = np.zeros(400), np.zeros(400, np.int64)
    tie = np.random.random(S) * 1e-6
    Z = np.random.normal(0, 1, 65536)                     # noise is read from a table at a random place: much faster
    key, fit, late, sims = np.zeros(400), np.ones(400), np.zeros(400), np.zeros(400)
    cons, cons_late, cons_e = np.zeros(40, np.int64), np.zeros(40), np.ones(40)
    for t in range(T):
        d = t - BURN
        c = max(0, d) // BUCKET
        for j in range(S):
            if new[j] and join[j] == d: here[j], last_work[j] = True, t

        # --- deliveries -------------------------------------------------------------------------------
        queue_days[:] = 0.; od_n[:] = 0.; od_c[:] = 0.
        income *= 1 - 1 / 45.
        for k in range(len(jb)):
            if not jb[k, ON]: continue
            j, b, doer = int(jb[k, SELLER]), int(jb[k, BUYER]), int(jb[k, DOER])
            if jb[k, ENDS] > t:
                if t < jb[k, SENT]:                                     # in their hands: it fills the queue, and counts as late once it is
                    for who in (j, doer):
                        if who < 0: continue
                        queue_days[who] += open_days(jb[k, DUE] - t, jb[k, PROMISED])
                        if t > jb[k, DUE]:
                            od_n[who] += 1
                            od_c[who] += lateness_credit(t - jb[k, DUE], jb[k, PROMISED])
                continue
            for who in (j, doer):
                if who >= 0: last_work[who] = t
            if doer >= 0: load[doer] -= 1
            if jb[k, DROP]:                                              # refunded: no review, no repeat, and the client remembers
                for who in (j, doer):
                    if who >= 0: record(who, DROPPED, float(t), 0., 0., jb[k, BEGUN], ev, ev_n, dirty)
                jb[k, ON] = 0.
                load[j] -= 1
                if pol.feedback > 0: active[b] *= 1 - min(.9, th.leave * (.8 + .2 * b_type[b]))
                for z in range(6):
                    if rel[b, z] == j: rel[b, z] = -1
                if d >= 0:
                    per[c, BADS] += 1; per[c, ENDED] += 1
                    if new[j]:
                        per[c, BAD_NEW] += 1; per[c, ENDED_NEW] += 1
                continue
            for who in (j, doer):
                if who >= 0: record(who, DELIVERED, jb[k, SENT], jb[k, LATE], jb[k, PROMISED], jb[k, BEGUN], ev, ev_n, dirty)
            stages[j] += 1
            if doer >= 0 and pol.credit > 0:
                stages[doer] += 1
                if pol.credit > 1: escrows[doer] += 1
            disputed = np.random.random() < .012 + (.03 if jb[k, LATE] > 0 else 0.) + .008 * max(0., -q[j])
            if disputed:                                                 # it weighs on the dispute rate while it is open
                until = t + np.random.randint(14, 29)
                for who in (j, doer if pol.credit > 1 else -1):
                    if who < 0: continue
                    for z in range(len(ds_s)):
                        if ds_s[z] < 0:
                            ds_s[z], ds_end[z] = who, until
                            open_disputes[who] += 1
                            break
            p = jb[k, PRICE] * (.5 if disputed else 1.)
            fee = stage_fee(p, float(pair[b, j]))
            pair[b, j] += p
            got = p - fee
            if d >= 0:
                per[c, GMV] += p
                if new[j]: per[c, GMV_NEW] += p
                per[c, FEES] += fee + client_fee(p)
                m[8] += jb[k, LATE] > 0; m[9] += 1
            if doer >= 0:                                                # the split pays the member who did it 70%
                net[doer] += .7 * got
                income[doer] += .7 * got / 45.
                jobs[doer] += 1
                got *= .3
                if d >= 0 and net[doer] >= 1000 and first[doer, 4] == np.inf: first[doer, 4] = d - join[doer]
            net[j] += got
            income[j] += got / 45.
            if d >= 0 and net[j] >= 1000 and first[j, 4] == np.inf: first[j, 4] = d - join[j]
            if jb[k, LATE] > 0: jb[k, BAD] += .5
            if disputed: jb[k, BAD] += 1.5
            jb[k, LEFT] -= 1
            if jb[k, LEFT] > 0:
                begin(k, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work)
                continue
            jb[k, ON] = 0.
            load[j] -= 1
            r = min(5., max(1., np.round(4.75 + .25 * q[j] - .6 * max(0., -1 - q[j]) - jb[k, BAD] + np.random.normal(0, .45))))
            bad = r <= 3 or disputed
            if d >= 0:
                m[6] += r; m[7] += 1
                per[c, ENDED] += 1; per[c, BADS] += bad
                if new[j]:
                    per[c, ENDED_NEW] += 1; per[c, BAD_NEW] += bad
            if bad:
                if pol.feedback > 0: active[b] *= 1 - min(.9, th.leave * (.8 + .2 * b_type[b]))
                for z in range(6):
                    if rel[b, z] == j: rel[b, z] = -1
            else:
                active[b] += th.heal * (1 - active[b])
                rel[b, rel_at[b] % 6] = j
                rel_at[b] += 1
            if np.random.random() < th.p_review:
                lag = float(np.random.randint(1, 8))
                back = float(np.random.randint(1, 8)) if np.random.random() < .7 else 30.
                for z in range(R):
                    if not rv_on[z]:
                        rv_on[z], rv_day[z], rv_s[z], rv_r[z] = True, t + max(lag, back), j, r
                        break

        for z in range(R):
            if rv_on[z] and rv_day[z] <= t:
                n_rev[rv_s[z]] += 1; sum_rev[rv_s[z]] += rv_r[z]
                rv_on[z] = False
        for z in range(len(ds_s)):
            if ds_s[z] >= 0 and ds_end[z] <= t:
                open_disputes[ds_s[z]] -= 1
                ds_s[z] = -1

        # --- Standing and the quality score ------------------------------------------------------------
        corpus = sum_rev.sum() / max(1., n_rev.sum())
        figures, count = np.zeros(S), 0
        for j in range(S):
            if not here[j]: continue
            if dirty[j]:
                n = min(ev_n[j], EVENTS)
                kind = ev[j, :n, 0].astype(np.int64)
                sums[j, 0], sums[j, 1], sums[j, 2], sums[j, 3], sums[j, 4], sums[j, 5] = delivery_sums(kind, ev[j, :n, 1], ev[j, :n, 2], ev[j, :n, 3], n)
                pace[j], ratio[j] = delivery_forecast(kind, ev[j, :n, 4], ev[j, :n, 1], ev[j, :n, 3], n)
                dirty[j] = False
            completion[j], on_time[j] = delivery_rates(sums[j, 0], sums[j, 1], sums[j, 2] + od_c[j], sums[j, 3] + od_n[j])
            samples[j] = max(sums[j, 4], sums[j, 5] + od_n[j])
            if samples[j] >= MIN_HISTORY and sums[j, 5] + od_n[j] > 0:
                figures[count] = on_time[j]
                count += 1
        base = rnd(np.median(figures[:count]), 4) if count else NO_BASELINE
        for j in range(S):
            if not here[j]: continue
            clock = d - join[j]
            tenure = float(clock if new[j] else tenure0[j] + t)
            eff[j] = on_time[j] if samples[j] >= MIN_HISTORY and sums[j, 5] + od_n[j] > 0 else base
            score[j], lv = standing(completion[j], eff[j], client_average(corpus, sum_rev[j], n_rev[j]), escrows[j] > 0,
                                    rnd(open_disputes[j] / escrows[j], 4) if escrows[j] > 0 else 0., tenure, 0., stages[j])
            level[j] = lv
            if d >= 0:
                if lv >= 2 and first[j, 5] == np.inf: first[j, 5] = clock
                if lv >= 3 and first[j, 6] == np.inf: first[j, 6] = clock
            avg = sum_rev[j] / n_rev[j] if n_rev[j] > 0 else 0.
            clean = n_rev[j] == 0 or avg >= 4.
            coefficient = pol.boost
            coefficient += extra_boost(pol, port[j], team[j], n_rev[j])
            young[j] = tenure <= 90
            if pol.taper > 0:
                boosted[j] = clean and (lv <= 3 or tenure <= 90)
                if tenure > 90: coefficient *= TAPER[lv - 1]
            else:
                boosted[j] = clean and (tenure <= 90 or lv == 1)
            quality[j] = quality_score(corpus, n_rev[j], avg, eff[j], boosted[j], RUNG_WEIGHT[lv - 1], coefficient)
            if pol.legacy_load > 0: quality[j] += RUNG_WEIGHT[lv - 1] * pol.legacy_load * (1 - min(1., load[j] / cap[j]))
            vol = min(1., math.log1p(n_rev[j]) / math.log1p(VOLUME_SATURATION))
            shine = min(1.05, max(-.4, (avg - 3.5) / 1.2)) if n_rev[j] > 0 else 0.
            trust[j] = .7 * vol * shine + .3 * (lv - 1) / 4.
            trust_p[j] = trust[j] + th.port * port[j] * (1 - max(0., trust[j]))

            # --- what a seller does about it: prices, bids, and whether to stay ---
            used[j] += min(1., load[j] / cap[j])
            if load[j] > 0: last_work[j] = t
            idle = t - last_work[j]
            if (clock if new[j] else t + j) % 30 == 0 and (clock > 0 or not new[j]):
                if undercut[j] == 0:
                    if used[j] / 30. > .8: pf[j] = min(2 * pf0[j], pf[j] * 1.10)
                    elif idle >= 30: pf[j] = max(.5 * pf0[j], pf[j] * (1 - np.random.uniform(.05, .10)))
                if spray[j] == 0 and idle >= 30 and np.random.random() < (th.spray30 if new[j] else .3 * th.spray30): spray[j] = 1
                elif spray[j] == 1 and used[j] / 30. > .5: spray[j] = 0
                used[j] = 0.
            if undercut[j] > 0 and clock > 0 and clock % 14 == 0 and idle >= 14: pf[j] = max(.5 * pf0[j], pf[j] * .9)
            if d >= 0 and pol.churn > 0:
                quit = .01 if idle < 30 else (th.quit30 if idle < 60 else (th.quit60 if idle < 90 else th.quit90))
                if t - last_reply[j] < 30: quit *= .5
                if stages0[j] >= 20: quit *= .4
                if not new[j] and income[j] < .4 * usual[j]: quit = max(quit, th.short)
                if load[j] == 0 and np.random.random() < 1 - (1 - quit) ** (1 / 30.):
                    here[j] = False
                    gone[j] = clock
                    pr_live[j], pr_wait[j] = False, -1.
                    if inc[j]: per[c, DORMANT_INC] += 1
        if d == -1:                                                      # what each incumbent is used to, half their own and half their group's
            for g in range(6):
                total, number = 0., 0
                for j in range(S):
                    if cohort[j] == g and here[j]:
                        total += income[j]
                        number += 1
                for j in range(S):
                    if cohort[j] == g and here[j]: usual[j] = .5 * income[j] + .5 * total / number
        for j in range(S):
            vol7[j] -= props7[j, t % 7]
            props7[j, t % 7] = 0.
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
                if not here[j]: continue
                if pr_live[j] and (pr_clicks[j] >= PROMO_CLICKS or t - pr_start[j] >= PROMO_MAX_DAYS):
                    pr_live[j] = False
                    pr_next[j] = max(t, pr_start[j] + PROMO_INTERVAL) if pr_plan[j] else t
                running += pr_live[j]
                wants = (pro[j] and t >= pr_next[j]) or earned[j] > 0
                if pr_wait[j] < 0 and not pr_live[j] and wants and eff[j] >= .4: pr_wait[j] = t + np.random.random()
            while running < room:
                best = -1
                for z in range(start[k], start[k + 1]):
                    j = member_list[z]
                    if here[j] and pr_wait[j] >= 0 and not pr_live[j] and (best < 0 or pr_wait[j] < pr_wait[best]): best = j
                if best < 0: break
                pr_live[best], pr_start[best], pr_clicks[best], pr_wait[best] = True, t, 0., -1.
                pr_plan[best] = pro[best] and t >= pr_next[best]
                if not pr_plan[best]: earned[best] -= 1
                if d >= 0: pr_flights[best] += 1
                running += 1

        # --- browsing, then hiring ---------------------------------------------------------------------
        if pol.turns > 1: turn = np.random.random(turn.shape)
        n_browse = np.random.poisson(SESSIONS)
        n_post = np.random.poisson(th.rate)
        for s in range(n_browse + n_post):
            intent = s >= n_browse
            b = pick(b_rate)
            if np.random.random() > active[b]: continue                  # burnt by an earlier hire: not here today
            kb = b_type[b]
            ni = b_home[b] if np.random.random() < .7 else pick(demand_cum)
            kind, budget, n_st, multi, within, job_days = 0, 0., 1, False, 0., 1.
            if intent:
                x = np.random.random()
                if x < PERSONA_SIZE[kb, 0]:
                    budget = min(500., max(5., 60. * math.exp(np.random.normal(0, .7))))
                elif x < PERSONA_SIZE[kb, 0] + PERSONA_SIZE[kb, 1]:
                    kind, budget = 1, min(2500., max(100., (600. if kb == 0 else 900.) * math.exp(np.random.normal(0, .5))))
                    n_st, multi = np.random.randint(1, 4), np.random.random() < .20
                else:
                    kind, budget = 2, min(20000., max(2000., 4000. * math.exp(np.random.normal(0, .5))))
                    n_st, multi = np.random.randint(3, 7), np.random.random() < .60
                job_days = n_st * min(30., max(1., np.round(3. * math.sqrt(budget / n_st / 100.))))
                if np.random.random() < min(.95, th.p_date * PERSONA_DATE[kb]):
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
                    if j >= 0 and niche[j] == ni and here[j]:
                        back = j
                        break
                if back >= 0 and np.random.random() < th.repeat and (load[back] < cap[back] or np.random.random() < .5):
                    hire(back, b, budget * pf[back], n_st, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work, hired)
                    jobs[back] += 1
                    if d >= 0:
                        per[c, HIRES] += 1; per[c, BACK] += 1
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
                    hop1, hop2 = np.random.randint(0, n_niche), np.random.randint(0, n_niche)
                    for j in range(S):
                        if not here[j]: continue
                        own = niche[j] == ni
                        if spray[j] > 0: chance = .95 if own else th.reach
                        elif own: chance = APPLY[cohort[j]]
                        elif niche[j] == hop1 or niche[j] == hop2: chance = .12 * APPLY[cohort[j]]
                        else: continue
                        if load[j] >= cap[j]: chance *= .25
                        if team[j] and kind == 0: chance *= .25
                        if np.random.random() > chance: continue
                        if pol.enforce > 0 and props_week[j] >= (3 * pol.week_free if pro[j] else pol.week_free) + PROPOSAL_BONUS[level[j] - 1]: continue
                        if pol.drip > 0:                                                     # briefs arrive evenly from 07:00 to 23:00
                            clock_now = t + (7. + 16. * (s - n_browse + .5) / n_post) / 24.
                            if tokens[j] < cycle[j] and clock_now >= cycle_at[j] + CYCLE_HOURS / 24.:
                                spans = np.floor((clock_now - cycle_at[j]) / (CYCLE_HOURS / 24.))
                                tokens[j] = min(cycle[j], tokens[j] + cycle[j] * spans)
                                cycle_at[j] += spans * CYCLE_HOURS / 24.
                            if tokens[j] <= 0: continue                                      # the brief is lost to them, not sent later
                            if tokens[j] >= cycle[j]: cycle_at[j] = clock_now
                            tokens[j] -= 1
                        props_week[j] += 1
                        props7[j, t % 7] += 1
                        vol7[j] += 1
                        if d >= 0: burst[j] = max(burst[j], props7[j, t % 7])
                        lag = np.random.exponential(1.5 if new[j] else 2.5)
                        if lag < wait and count < A:
                            br_app[slot, count], br_t[slot, count] = j if own else -j - 1, lag
                            br_e[slot, count] = min(1., 10. / vol7[j])                    # ten good bids a week, then copy and paste
                            count += 1
                    br_on[slot], br_day[slot], br_b[slot], br_n[slot], br_kind[slot] = True, t + wait, b, count, kind
                    br_st[slot], br_multi[slot], br_budget[slot], br_niche[slot], br_within[slot] = n_st, multi, budget, ni, within
                    continue

            # A search: typed (65%), a category browse (15%) or a Home rail (20%).
            r = np.random.random()
            typed, home = r < .65, r >= .80
            lo, hi = start[ni], start[ni + 1]
            n = 0
            z1, z2 = np.random.randint(0, 65536), np.random.randint(0, 65536)
            now_turn = np.random.randint(0, turn.shape[1]) if pol.turns > 1 else 0
            for z in range(lo, hi):
                j = member_list[z]
                if not here[j]: continue
                if home and not (n_rev[j] >= 1 or port[j] >= .5 or vis[j] >= .5): continue   # the rails' 50-point bar
                g = quality[j]
                if pol.turns > 0 and boosted[j]:
                    extra = extra_boost(pol, port[j], team[j], n_rev[j])
                    if pol.turns > 1: g += RUNG_WEIGHT[level[j] - 1] * (extra + (pol.boost if pol.turns > 2 and extra > 0 else 0.)) * (2 * turn[j, now_turn] - 1)
                    else: g += RUNG_WEIGHT[level[j] - 1] * (pol.boost + extra) * (TAPER[level[j] - 1] if pol.taper > 0 and not young[j] else 1.) * (2 * np.random.random() - 1)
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
                    late[z] = max(0., predicted_days(job_days, queue_days[j], pace[j], ratio[j]) - within)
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
            if 0 <= d < DAYS and typed and ni < N_SAT and within == 0:
                for z in range(n):
                    j = ranked[z]
                    st = (0 if n_rev[j] == 0 else 1) if level[j] == 1 else (2 if young[j] else 3) if level[j] <= 3 else level[j]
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
            via_promo = False
            look, gamma = 1., min(.96, th.gamma + PERSONA_LOOK[kb])
            for z in range(-1, n):
                if z < 0:
                    j = chosen_promo
                    if j < 0: continue
                else:
                    if z > 0: look *= gamma * (.5 if z == PAGE else 1.)
                    if look < .004: break
                    if np.random.random() > look: continue
                    j = ranked[z]
                if d >= 0 and first[j, 0] == np.inf: first[j, 0] = d - join[j]
                pc = click0 * (1 + (th.vis - 1) * vis[j]) * math.exp(.5 * (trust[j] - .4)) * pf[j] ** -.4 * (.8 * w_ad[kb] if z < 0 else 1.)
                if np.random.random() < pc:
                    if d >= 0 and first[j, 1] == np.inf: first[j, 1] = d - join[j]
                    if z < 0:
                        pr_clicks[j] += 1
                        if d >= 0:
                            pr_total[j] += 1; m[10] += 1
                    if ncons < 40:
                        dup = False
                        for y in range(ncons): dup = dup or cons[y] == j
                        if not dup:
                            cons[ncons], cons_late[ncons] = j, late[z] if z >= 0 else 0.
                            ncons += 1
                            if z < 0: via_promo = True
            if not intent: continue

            winner = choose(cons[:ncons], cons_late[:ncons], cons_e[:ncons], th, th.u0_search + shift[kb], budget, kind, multi, within, b_hub[b], b_price[b],
                            b_trust[b], trust_p, pf, hub, n_rev, q, lex, team, load, cap)
            if 0 <= d < DAYS: tally(h2h, seats, ranked[:min(n, PAGE)], winner, ni, kb, budget, within, level, load, cap, new)
            if d >= 0:
                m[0] += 1; m[1] += winner >= 0
            if winner >= 0:
                hire(winner, b, budget * pf[winner], n_st, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work, hired)
                jobs[winner] += 1
                if d >= 0:
                    per[c, HIRES] += 1
                    if via_promo and winner == chosen_promo:
                        pr_sales[winner] += 1; m[11] += 1

        # --- briefs that close today -------------------------------------------------------------------
        for s in range(Q):
            if not br_on[s] or br_day[s] > t: continue
            br_on[s] = False
            b, n = br_b[s], br_n[s]
            winner, low = -1, 0
            if n > 0:
                by = np.zeros(n)
                for z in range(n):
                    x = br_app[s, z]
                    by[z] = -br_t[s, z]                                    # newest first, live-members.ts
                    weak = br_e[s, z] < .7 or x < 0
                    low += weak
                    if d >= 0:
                        plan = int(pro[x if x >= 0 else -x - 1])
                        flood[plan, 0] += 1; flood[plan, 1] += weak
                order = np.argsort(by)
                read = min(n, 3 + np.random.poisson(9))
                who, off, e = np.zeros(read, np.int64), np.zeros(read), np.zeros(read)
                for z in range(read):
                    x = br_app[s, order[z]]
                    who[z], off[z], e[z] = x if x >= 0 else -x - 1, 0. if x >= 0 else -1., br_e[s, order[z]]
                kb = b_type[b]
                tired = th.tired * math.log1p(max(0., low - 5.) / 5.)
                winner = choose(who, off, e, th, th.u0_brief + shift[kb] + tired, br_budget[s], br_kind[s], br_multi[s], br_within[s], b_hub[b],
                                b_price[b], b_trust[b], trust_p, pf, hub, n_rev, q, lex, team, load, cap)
                if winner >= 0 and not here[winner]: winner = -1                       # they left before the client answered
                # A reply goes to the three the client rates best, hired or not.
                worth = np.zeros(read)
                for z in range(read):
                    worth[z] = -(th.beta_t * b_trust[b] * trust_p[who[z]] - th.beta_p * b_price[b] * math.log(pf[who[z]]) + .8 * off[z] + th.effort * math.log(e[z])
                                 + np.random.gumbel(0, 1))
                for z in np.argsort(worth)[:3]:
                    last_reply[who[z]] = t
                    if d >= 0 and here[who[z]] and first[who[z], 2] == np.inf: first[who[z], 2] = d - join[who[z]]
                if winner >= 0:
                    last_reply[winner] = t
                    if d >= 0 and first[winner, 2] == np.inf: first[winner, 2] = d - join[winner]
                if d >= 0: m[5] += low
                if 0 <= d < DAYS:
                    inside = br_app[s, :n]
                    tally(h2h, seats, inside[inside >= 0], winner, br_niche[s], b_type[b], br_budget[s], br_within[s], level, load, cap, new)
            if d >= 0:
                m[2] += 1; m[3] += winner >= 0; m[4] += n
            if winner >= 0:
                hire(winner, b, br_budget[s] * pf[winner], br_st[s], t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work, hired)
                jobs[winner] += 1
                if d >= 0: per[c, HIRES] += 1

        # --- clients a seller brings from outside --------------------------------------------------------
        if d >= 0:
            for j in range(S):
                if ref_rate[j] > 0 and here[j] and np.random.random() < ref_rate[j] / 30.:
                    b = np.random.randint(0, B)
                    budget = 60. * math.exp(np.random.normal(0, .7)) if np.random.random() < .6 else 600. * math.exp(np.random.normal(0, .6))
                    hire(j, b, max(5., budget * pf[j]), 1, t, jb, q, ot_logit, load, cap, junior_of, jr_day, here, th, new, first, join, escrows, last_work, hired)
                    jobs[j] += 1
                clock = d - join[j]
                for z in range(4):
                    if clock == (30, 60, 90, 179)[z]: net_at[j, z] = net[j]
            if d == DAYS - 1: net_180[:] = net
            if d % BUCKET == BUCKET - 1 or t == T - 1:
                per[c, ACTIVITY] = (active * b_weight).sum() / b_rate[-1]      # demand left, against nobody ever put off
                per[c, INCUMBENTS] = (here & inc).sum()
        if d == -1:
            net[:] = 0.; jobs[:] = 0.

    early = hired[:, 0] | hired[:, 1]
    loyalty = np.array([hired[:, 0].sum(), (hired[:, 0] & hired[:, 1]).sum(), early.sum(), (early & hired[:, 2]).sum()]).astype(np.float64)
    return first, gone, net_at, net_180, jobs, level, stages, score, n_rev, pf, props_peak, pr_flights, pr_total, pr_sales, h2h, seats, pos, per, m, loyalty, burst, flood
# endregion


# region Population
def draw_theta(rng):
    t = {k: rng.uniform(lo, hi) for k, (lo, hi, _) in PRIORS.items()}
    return Theta(**t, team_flow=float(np.interp(t["team_odds"], *TEAM_FIT)), u0_search=.5 * t["beta_t"] + .8, u0_brief=.6 * t["beta_t"] + 2., rate=26.)


def passes(p):
    """Who an established team would take: a verified portfolio and skill above the bar."""
    return (p["port"] >= GATE_PORT) & (p["q"] > GATE_SKILL)


def admit(p, rng, who):
    """Place each of `who` with an established agency, in their own niche where one has room, 5 to 21 days after they join."""
    if not passes(p)[who].all(): raise ValueError("an established team would not take everyone on this list")
    free = [h for h in rng.permutation(np.flatnonzero(p["cohort"] == 5)) if p["junior_of"][h] < 0]
    for j in who:
        host = next((h for h in free if p["niche"][h] == p["niche"][j]), free[0])
        free.remove(host)
        p["junior_of"][host] = j
        p["jr_day"][host] = p["join"][j] + rng.integers(5, 22)
        p["cap"][host] += 1
        p["member"][j] = True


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
    q -= np.where(new & (rng.random(n) < th.dud * np.where(co == 0, 1., .5)), 2., 0.)
    members = np.where(co == 4, 3, np.where(co == 5, rng.integers(3, 8, n), 1))
    level_premium = np.array([1., 1., 1.05, 1.10, 1.25])[lv - 1]
    pf = (np.array([.72, 1., 1.30])[strategy] * rng.lognormal(0, .05, n) * level_premium * np.where(hub, 1., .80)
          * np.where(team, 1.12, 1.))
    sat = rng.random(n) < SAT_SUPPLY
    p = dict(
        cohort=co.astype(np.int64), team=team,
        niche=np.where(sat, rng.integers(0, N_SAT, n), N_SAT + rng.integers(0, N_MICRO, n)).astype(np.int64),
        pf0=pf, vis=np.array([0., 1., .4, .5, .4, .6])[co], port=np.array([0., 1., .5, .7, .6, .8])[co],
        hub=hub, pro=rng.random(n) < np.array(PRO_SHARE)[co], q=q,
        ot_logit=np.where(new, 2.0, 2.0 + .25 * (lv - 1)), cap=np.where(team, 2 + members, 3).astype(np.int64),
        lex=np.clip(rng.normal(.62, .10, n), .2, .95),
        reviews0=np.round(stages / 1.9 * rng.uniform(.4, .75, n)).astype(np.int64),
        rating0=np.where(new, 0., np.clip(rng.normal(4.75, .12, n), 4.3, 5.)),
        stages0=stages.astype(np.int64), on_time0=np.where(new, 0., np.clip(rng.normal(.93 + .01 * lv, .03, n), .7, 1.)),
        tenure0=np.where(new, 0., np.where(co == 2, rng.uniform(120, 500, n), rng.uniform(300, 1200, n))),
        join=np.where(new, rng.integers(1, LAST_JOIN + 1, n), 0).astype(np.int64),
        junior_of=np.full(n, -1, np.int64), jr_day=np.zeros(n, np.int64), ref_rate=np.zeros(n), undercut=np.zeros(n, np.int64),
        spray0=(new & (rng.random(n) < th.spray)).astype(np.int64),
        book=np.where(new, 0, np.minimum(12, stages // 6)).astype(np.int64), _strategy=strategy, member=np.zeros(n, bool))
    fit = np.flatnonzero((co == 1) & passes(p))
    admit(p, rng, rng.permutation(fit)[:round(.25 * len(fit))])    # a quarter of those a team would take find one
    return p


ARGS = ["cohort", "team", "niche", "pf0", "vis", "port", "hub", "pro", "q", "ot_logit", "cap", "lex", "reviews0", "rating0", "stages0",
        "on_time0", "tenure0", "join", "junior_of", "jr_day", "ref_rate", "undercut", "spray0", "book"]
KEYS = ["first", "gone", "net_at", "net_180", "jobs", "level", "stages", "score", "n_rev", "pf", "peak", "flights", "clicks", "promo_sales",
        "h2h", "seats", "pos", "per", "m", "loyalty", "burst", "flood"]


def run(seed, th, pol, pop, days=HORIZON):
    return dict(zip(KEYS, simulate(seed, th, pol, days, *[pop[k] for k in ARGS])))


def calibrate(seed, th, pop):
    """Pilot runs under the rules as they stand set the outside options and the posting rate for this draw only,
    so fill and spend match their targets. Every arm of the same run then uses the same values."""
    logit = lambda p: math.log(min(.98, max(.02, p)) / (1 - min(.98, max(.02, p))))
    for _ in range(5):
        o = run(seed, th, Policy(), pop, 90)
        m, gmv = o["m"], o["per"][:, GMV].sum() / 90
        th = th._replace(u0_search=th.u0_search + .8 * (logit(m[1] / max(1, m[0])) - logit(FILL_SEARCH)),
                         u0_brief=th.u0_brief + .8 * (logit(m[3] / max(1, m[2])) - logit(FILL_BRIEF)),
                         rate=float(np.clip(th.rate * (N_BUYERS * SPEND / 365 / max(1., gmv)) ** .8, 4, 120)))
    return th
# endregion


# region Experiments
LEVERS = {
    "Undercut 28%, fixed": ("cut",),
    "High-CTR cover and photo": ("ctr",),
    "Verified portfolio and qualifications": ("portfolio",),
    "Narrow niche": ("narrow",),
    "Pro with promoted placements": ("pro",),
    "Dynamic undercutting": ("slide",),
    "Proposal spamming": ("spam",),
    "One outside client a month": ("client",),
    "Found a new team (per head)": ("found",),
    "Strong portfolio (cover and portfolio)": ("ctr", "portfolio"),
    "Strong portfolio + Pro promoted flight": ("ctr", "portfolio", "pro"),
    "Strong portfolio + narrow niche": ("ctr", "portfolio", "narrow"),
    "Strong portfolio + team admission": ("ctr", "portfolio", "team"),
    "Dynamic undercutting + proposal spamming": ("slide", "spam"),
}
STRONG = "Strong portfolio (cover and portfolio)"
TOGETHER = [STRONG, "Strong portfolio + Pro promoted flight", "Dynamic undercutting + proposal spamming"]    # also run with every plain newcomer doing it


def plain(pop):
    """The reference newcomer: solo, market price, crowded niche, Free, nothing on the profile, skill a team would accept."""
    return np.flatnonzero((pop["cohort"] == 0) & (pop["_strategy"] == 1) & (pop["niche"] < N_SAT) & ~pop["pro"] & (pop["q"] > GATE_SKILL))


def pull(pop, rng, who, moves):
    p = {k: v.copy() for k, v in pop.items()}
    for move in moves:
        if move == "cut": p["pf0"][who] *= .72
        if move == "ctr": p["vis"][who] = 1.
        if move == "portfolio": p["port"][who] = 1.
        if move == "narrow": p["niche"][who] = N_SAT + rng.integers(0, N_MICRO, len(who))
        if move == "pro": p["pro"][who] = True
        if move == "slide": p["undercut"][who] = 1                  # 10% off for each fortnight without work, to half price
        if move == "spam": p["spray0"][who] = 2                     # bids on everything, and never stops
        if move == "client": p["ref_rate"][who] = 1.
        if move == "team": admit(p, rng, who)
        if move == "found":
            p["team"][who], p["cap"][who], p["port"][who] = True, 5, .5
            p["pf0"][who] *= 1.12
    return p


def take_home(out, who, moves, at):
    """Net earnings at 90 days (at=2) or 180 (at=3), less the plan while they stay, a founder's being a third of the team's."""
    net = out["net_at"][who, at].copy()
    if "found" in moves: net /= 3
    if "pro" in moves: net -= PRO_PRICE * np.ceil(np.minimum((0, 0, 90, 180)[at], out["gone"][who] + 1) / 30)
    return net


POLICIES = {
    "Before #772": Policy(),
    "No Discovery Boost": Policy(boost=0.),
    "(a) Team stages count for the member": Policy(credit=1.),
    "(a+) So does its dispute-free record": Policy(credit=2.),
    "(b) Boost steps down by rung after day 90": Policy(taper=1.),
    "(c) Allowance enforced at 50/150": Policy(enforce=1.),
    "(c) Allowance enforced at 20/60": Policy(enforce=1., week_free=20.),
    "(c) Allowance enforced at 10/30": Policy(enforce=1., week_free=10.),
    "(d) Starter boost +0.75": Policy(starter=.75),
    "(d) Starter boost and turns": Policy(starter=.75, turns=1.),
    "Turns alone": Policy(turns=1.),
    "Starter boost and turns, verified portfolios only": Policy(starter=.75, turns=1., vetted=1.),
    "(a+) and (b) together": Policy(credit=2., taper=1.),
    "(a+), (b) and the verified starter with turns": Policy(credit=2., taper=1., starter=.75, turns=1., vetted=1.),
    "Free set: (a) and 20/60": Policy(credit=1., enforce=1., week_free=20.),
    "Free set and a starter for verified portfolios": Policy(credit=1., enforce=1., week_free=20., starter=.75, vetted=1.),
    "The same at 10/30": Policy(credit=1., enforce=1., week_free=10., starter=.75, vetted=1.),
    "(c) Allowance enforced at 15/45, no cycle": Policy(enforce=1., week_free=WEEK_FREE),
    "(c) 15/45 with 2 and 5 a cycle": Policy(enforce=1., week_free=WEEK_FREE, drip=CYCLE_FREE, drip_pro=CYCLE_PRO),
    "(c) 15/45 with 2 a cycle for Pro too": Policy(enforce=1., week_free=WEEK_FREE, drip=CYCLE_FREE, drip_pro=CYCLE_FREE),
    "(d) Starter and turns as shipped": Policy(starter=W_STARTER, vetted=2., turns=2.),
    "As shipped": Policy(credit=1., enforce=1., week_free=WEEK_FREE, drip=CYCLE_FREE, drip_pro=CYCLE_PRO, starter=W_STARTER, vetted=2., turns=2.),
    "As shipped, without turns": Policy(credit=1., enforce=1., week_free=WEEK_FREE, drip=CYCLE_FREE, drip_pro=CYCLE_PRO, starter=W_STARTER, vetted=2.),
    "As shipped, turns on the base boost too": Policy(credit=1., enforce=1., week_free=WEEK_FREE, drip=CYCLE_FREE, drip_pro=CYCLE_PRO, starter=W_STARTER, vetted=2., turns=3.),
    "Retired W_i term at 1.50": Policy(legacy_load=1.5),
    "No buyer ever leaves": Policy(feedback=0.),
    "No buyer ever leaves: starter and turns": Policy(feedback=0., starter=.75, turns=1.),
    "No seller ever leaves": Policy(churn=0.),
}


def summary(out, pop):
    """What one market looks like, in the figures the policy tables compare."""
    inside = pop["niche"] < N_SAT + N_MICRO
    new = np.isin(pop["cohort"], (0, 1, 4)) & inside
    solo, empty, member = new & (pop["cohort"] <= 1), new & (pop["cohort"] == 0), pop["member"]
    good = new & (pop["q"] > np.quantile(pop["q"][new], .75))
    inc, rise = np.isin(pop["cohort"], (3, 5)), pop["cohort"] == 2
    f, per, m, early, late = out["first"], out["per"], out["m"], slice(0, 6), slice(6, 11)
    by = lambda who, k, day: float((f[who, k] < day).mean())
    half = per[early].sum(0)
    solo_shown, flood = new & (pop["cohort"] == 1), out["flood"]
    return dict(
        shown60=1 - by(solo_shown, 3, 60), shown_net=float(out["net_at"][solo_shown, 3].mean()), empty_net=float(out["net_at"][empty, 3].mean()),
        low_free=float(flood[0, 1] / flood[0, 0]), low_pro=float(flood[1, 1] / flood[1, 0]), from_pro=float(flood[1, 0] / flood[:, 0].sum()), weak=float(flood[:, 1].sum() / m[2]),
        day_free=float(np.quantile(out["burst"][~pop["pro"]], .95)), day_pro=float(np.quantile(out["burst"][pop["pro"]], .95)),
        zero60=1 - by(empty, 3, 60), zero60_all=1 - by(new, 3, 60), gems=1 - by(good, 3, 60), l2=by(solo, 5, 180), l3=by(solo, 6, 180),
        churn90=float((out["gone"][empty] < 90).mean()), new_net=float(out["net_at"][new, 3].mean()),
        member_l2=by(member, 5, 180), member_l3=by(member, 6, 180), member_net=float(out["net_at"][member, 3].mean()), member_gone=float((out["gone"][member] < 180).mean()),
        share=float(half[GMV_NEW] / half[GMV]), gmv=float(half[GMV]), gmv_tail=float(per[late, GMV].sum()), fees=float(half[FEES]), fees_tail=float(per[late, FEES].sum()),
        gmv_path=per[:11, GMV].copy(), act_path=per[:11, ACTIVITY].copy(), bad_path=per[:11, BADS] / np.maximum(1, per[:11, ENDED]),
        rise_net=float(out["net_180"][rise].mean()), inc_net=float(out["net_180"][inc].mean()),
        bad=float(half[BADS] / half[ENDED]), bad_new=float(half[BAD_NEW] / max(1, half[ENDED_NEW])), bad_old=float((half[BADS] - half[BAD_NEW]) / max(1, half[ENDED] - half[ENDED_NEW])),
        act180=float(per[5, ACTIVITY]), act330=float(per[10, ACTIVITY]), again=float(out["loyalty"][1] / out["loyalty"][0]), again_tail=float(out["loyalty"][3] / out["loyalty"][2]),
        kept180=float(per[5, INCUMBENTS] / inc.sum()), kept330=float(per[10, INCUMBENTS] / inc.sum()), hires=float(half[HIRES]), repeat=float(half[BACK] / half[HIRES]),
        fill_s=float(m[1] / m[0]), fill_b=float(m[3] / m[2]), bids=float(m[4] / m[2]), low=float(m[5] / m[4]), rating=float(m[6] / m[7]), late=float(m[8] / m[9]))


def job(seed):
    """Everything for one draw of the assumptions, so every comparison is made inside the same world."""
    rng = np.random.default_rng(seed)
    th = draw_theta(rng)
    pop = population(rng, th)
    th = calibrate(seed, th, pop)
    res = {"theta": th._asdict(), "pop": pop, "policy": {}}
    for name, pol in POLICIES.items():
        o, o2 = run(seed, th, pol, pop), run(seed + 300_000, th, pol, pop)
        one, two = summary(o, pop), summary(o2, pop)
        res["policy"][name] = {k: (one[k] + two[k]) / 2 for k in one}
        if name == "Before #772": res["base"] = {k: o[k] for k in ("first", "gone", "net_at", "jobs", "level", "stages", "score", "pf", "peak", "seats", "h2h", "pos")}
        if pol.legacy_load: res["legacy"] = o["seats"]
        if name in ("(b) Boost steps down by rung after day 90", "(d) Starter boost and turns"): res.setdefault("pos", []).append(o["pos"])
    half, new = dict(pop, niche=pop["niche"].copy()), np.flatnonzero(np.isin(pop["cohort"], (0, 1, 4)))
    half["niche"][new[::2]] = N_SAT + N_MICRO                        # the arithmetic floor: every second newcomer kept out
    one, two = (summary(run(seed + k, th, Policy(), half), half) for k in (0, 300_000))
    res["policy"]["Half the newcomers admitted"] = {k: (one[k] + two[k]) / 2 for k in one}

    # One seller pulls the lever: ten of them at once, few enough to leave the market as it was, in two replicates.
    few = rng.permutation(plain(pop))[:10]
    everyone = np.flatnonzero(pop["cohort"] == 0)
    res["levers"], res["every"] = {}, {}
    for name, moves in {"Reference": (), **LEVERS}.items():
        p = pull(pop, np.random.default_rng(seed + 1), few, moves)
        outs = [run(seed + k, th, Policy(), p) for k in (500_000, 900_000)]
        per = lambda f: float(np.mean([f(o) for o in outs]))
        res["levers"][name] = dict(
            net90=per(lambda o: take_home(o, few, moves, 2).mean()), net180=per(lambda o: take_home(o, few, moves, 3).mean()),
            none60=per(lambda o: (o["first"][few, 3] >= 60).mean()), gone90=per(lambda o: (o["gone"][few] < 90).mean()), l2=per(lambda o: (o["first"][few, 5] < 180).mean()),
            price=per(lambda o: (o["pf"][few] / pop["pf0"][few]).mean()), reply=per(lambda o: (o["first"][few, 2] < 60).mean()),
            promo=[per(lambda o: o[f][few].mean()) for f in ("flights", "clicks", "promo_sales")])
        if name in TOGETHER:
            o = run(seed, th, Policy(), pull(pop, np.random.default_rng(seed + 1), everyone, moves))
            res["every"][name] = [float(take_home(o, everyone, moves, 2).mean()), float(o["per"][:6, GMV].sum()), float(o["m"][5] / o["m"][4])]
    spam = pull(pop, np.random.default_rng(seed + 1), few, LEVERS["Proposal spamming"])      # does a cap take the profit out of spamming?
    res["capped"] = {name: [float(np.mean([take_home(run(seed + k, th, POLICIES[name], x), few, (), 2).mean() for k in (500_000, 900_000)])) for x in (pop, spam)]
                     for name in ("(c) Allowance enforced at 10/30", "(c) 15/45 with 2 and 5 a cycle")}
    res["every"]["Reference"] = [float(res["base"]["net_at"][everyone, 2].mean()), res["policy"]["Before #772"]["gmv"], res["policy"]["Before #772"]["low"]]
    return res


def kept(args):
    """One run, read from disk if an earlier start of the same command already finished it."""
    seed, folder = args
    if not folder: return job(seed)
    path = os.path.join(folder, f"run-{seed}.pkl")
    if not os.path.exists(path):
        with open(path + ".part", "wb") as f: pickle.dump(job(seed), f)
        os.replace(path + ".part", path)
    with open(path, "rb") as f: return pickle.load(f)


def team_pilot(seed, flows=(0., .03, .06, .10, .15, .22)):
    """Ten admitted newcomers with a strong portfolio, at several shares of the host's work; a flow of 0 is the same people alone."""
    rng = np.random.default_rng(seed)
    th = draw_theta(rng)
    pop = population(rng, th)
    th = calibrate(seed, th, pop)
    few = rng.permutation(plain(pop))[:10]
    p = pull(pop, np.random.default_rng(seed + 1), few, ("ctr", "portfolio", "team"))
    return [[float((run(seed + k, th._replace(team_flow=f), Policy(), p, LAST_JOIN + 61)["first"][few, 3] < 60).mean()) for k in (500_000, 900_000)] for f in flows]


def fit_team(workers, flows=(0., .03, .06, .10, .15, .22)):
    with ProcessPoolExecutor(workers) as pool: got = np.array(list(pool.map(team_pilot, range(5000, 5120)))).mean((0, 2))
    odds = got / (1 - got)
    for f, share, o in zip(flows, got, odds): print(f"share of the host's work {f:.2f}: a first job by day 60 {share:.1%}, odds {o / odds[0] - 1:+.0%}")
    print("TEAM_FIT =", tuple(round(float(x), 3) for x in odds / odds[0] - 1), flows)
# endregion


# region Report
def show(x, q=.5, horizon=180):
    """The day by which a share `q` of everyone in the group reached it: nobody is dropped for not arriving."""
    v = float(np.quantile(x, q, method="higher")) if len(x) else math.inf
    return f">{horizon}" if v >= horizon else f"{v:.0f}"


def table(title, head, rows):
    print(f"\n### {title}\n")
    print("| " + " | ".join(head) + " |")
    print("| " + " | ".join([":--"] + ["--:"] * (len(head) - 1)) + " |")
    for r in rows: print("| " + " | ".join(str(c) for c in r) + " |")


def report(all_res):
    R = len(all_res)
    stack = lambda f: np.concatenate([f(r) for r in all_res])
    P = lambda k: stack(lambda r: r["pop"][k])
    O = lambda k: stack(lambda r: r["base"][k])
    co, sat, pro, strat, hub, member, port, q = P("cohort"), P("niche") < N_SAT, P("pro"), P("_strategy"), P("hub"), P("member"), P("port"), P("q")
    first, gone, net, jobs = O("first"), O("gone"), O("net_at"), O("jobs")
    new = np.isin(co, (0, 1, 4))
    print(f"Runs: {R}. Newcomers followed for 180 days each: {int(new.sum()):,}.")

    # 1. Milestones, for everyone who joined and for those still here at day 180.
    groups = [("Solo, empty profile, Free", (co == 0) & ~pro), ("Solo, empty profile, Pro", (co == 0) & pro),
              ("Solo, strong profile, Free", (co == 1) & ~pro & ~member), ("Solo, strong profile, Pro", (co == 1) & pro & ~member),
              ("Strong profile, admitted to a team", (co == 1) & member), ("New team, Free", (co == 4) & ~pro), ("New team, Pro Team", (co == 4) & pro)]
    stay = gone >= 180
    head = ["Newcomer", "First reply, median day", "First sale, median day", "No sale by day 60", "GBP 1,000 net by day 180", "Reach L2", "Reach L3", "Gone before day 90", "Gone before day 180", "Mean net, 90 days", "Mean net, 180 days"]
    def line(g, s):
        f = first[s]
        return [g, show(f[:, 2]), show(f[:, 3]), f"{(f[:, 3] >= 60).mean():.0%}", f"{(f[:, 4] < 180).mean():.0%}", f"{(f[:, 5] < 180).mean():.0%}", f"{(f[:, 6] < 180).mean():.1%}",
                f"{(gone[s] < 90).mean():.0%}", f"{(gone[s] < 180).mean():.0%}", f"GBP {net[s, 2].mean():,.0f}", f"GBP {net[s, 3].mean():,.0f}"]
    table("1a. Everyone who joined", head, [line(g, s) for g, s in groups] + [line("All newcomers", new)])
    table("1b. Only those still here at day 180", head, [line(g, s & stay) for g, s in groups] + [line("All newcomers", new & stay)])
    solo = co == 0
    table("1c. The empty-profile newcomer, by place and skill", head,
          [line(g, solo & s) for g, s in (("Crowded niche", sat), ("Narrow niche", ~sat), ("Opened 28% under the market", strat == 0), ("Market price", strat == 1), ("Opened 30% above", strat == 2),
                                          ("Major hub", hub), ("Regional, priced 20% lower", ~hub), ("Skill a team would accept", q > GATE_SKILL), ("Skill below that", q <= GATE_SKILL))])
    days = [7, 14, 21, 30, 45, 60, 75, 90, 120, 150, 179]
    print("\nCURVES " + json.dumps({"days": days, "all": {g: [round(float((first[s, 3] <= x).mean()), 3) for x in days] for g, s in groups},
                                    "stayers": {g: [round(float((first[s & stay, 3] <= x).mean()), 3) for x in days] for g, s in groups},
                                    "gone": {g: [round(float((gone[s] <= x).mean()), 3) for x in days] for g, s in groups}}))
    srt = np.sort(net[new, 3])[::-1]
    print(f"\nThe top tenth of newcomers take {srt[:len(srt) // 10].sum() / srt.sum():.0%} of newcomers' earnings; the bottom half take {srt[len(srt) // 2:].sum() / srt.sum():.1%}.")
    stuck = new & (first[:, 3] >= 60)
    print(f"Of newcomers with no sale by day 60: {(gone[stuck] < 180).mean():.0%} leave before day 180, {(first[stuck, 3] < 180).mean():.0%} make a first sale by then.")
    peak = O("peak")[new]
    print(f"Proposals in the busiest week, newcomers: median {np.median(peak):.0f}, 80th percentile {np.quantile(peak, .8):.0f}, 95th {np.quantile(peak, .95):.0f}, most {peak.max():.0f}; over 50: {(peak > 50).mean():.1%}; over 10: {(peak > 10).mean():.0%}.")
    print(f"Price at the end against the opening price: empty profiles {O('pf')[solo].sum() / P('pf0')[solo].sum():.0%}, established {O('pf')[np.isin(co, (3, 5))].sum() / P('pf0')[np.isin(co, (3, 5))].sum():.0%}.")
    lv, sc, st = O("level"), O("score"), O("stages")
    here = ~np.isfinite(gone)
    print(f"At the end, sellers still here below the rung their score alone earns: {(lv < np.searchsorted(MIN_SCORE, sc, side='right'))[here].mean():.0%}; held back by the score instead: "
          f"{(lv < np.searchsorted(MIN_STAGES, st, side='right'))[here].mean():.0%}; team members held by the stage count: {(lv < np.searchsorted(MIN_SCORE, sc, side='right'))[here & member].mean():.0%}.")

    # 2. Head to head.
    h, today, legacy = sum(r["base"]["h2h"] for r in all_res), sum(r["base"]["seats"] for r in all_res), sum(r["legacy"] for r in all_res)
    def duel(s, who=None):
        """One incumbent against one newcomer: the share of the two seats' wins the incumbent takes."""
        inc = s[..., who, :] if who is not None else s[..., 0, :] + s[..., 1, :]
        a, b = inc[..., 1].sum() / max(1, inc[..., 0].sum()), s[..., 2, 1].sum() / max(1, s[..., 2, 0].sum())
        return a / (a + b) if a + b else math.nan
    every = slice(None)
    cuts = [("All pools", every, every, every), ("Crowded niche", 0, every, every), ("Narrow niche", 1, every, every), ("Under GBP 500", every, 0, every), ("GBP 500 to 2,500", every, 1, every), ("Over GBP 2,500", every, 2, every)]
    cuts += [(p, every, every, k) for k, p in enumerate(PERSONAS)]
    cuts += [("Crowded, under GBP 500, price-sensitive", 0, 0, 0), ("Crowded, over GBP 2,500, risk-averse", 0, 2, 2), ("Narrow, under GBP 500, price-sensitive", 1, 0, 0), ("Narrow, over GBP 2,500, risk-averse", 1, 2, 2)]
    rows = []
    for g, n, b, k in cuts:
        c = h[n, b, k].reshape(-1, 5).sum(0)
        odds = np.array([duel(r["base"]["seats"][n, b, k]) for r in all_res])
        lo, hi = np.nanpercentile(odds, [10, 90])
        rows.append([g, f"{c[0]:,.0f}"] + [f"{c[i] / c[0]:.0%}" for i in (1, 2, 3, 4)] + [f"{duel(today[n, b, k]):.0%} ({lo:.0%} to {hi:.0%})", f"{duel(legacy[n, b, k]):.0%}"])
    table("2a. Who wins when an L4-L5 incumbent and an L1 newcomer are in the same pool, days 0 to 180",
          ["Pool", "Pools", "Won by an incumbent", "By a newcomer", "By L2-L3", "Nobody hired", "Incumbent, one against one (10th to 90th)", "The same with the retired W_i"], rows)
    table("2b. One against one, by how busy the incumbent is", ["Ranking", "Search", "Incumbent has room", "Incumbent near capacity"],
          [[label, dn, f"{duel(s[:, :, :, dt], 0):.0%}", f"{duel(s[:, :, :, dt], 1):.0%}"] for label, s in (("Today", today), ("With the retired W_i term (1.50)", legacy)) for dt, dn in ((0, "no date named"), (1, "client named a date"))])
    p, pb, pd = sum(r["base"]["pos"] for r in all_res), sum(r["pos"][0] for r in all_res), sum(r["pos"][1] for r in all_res)
    cell = lambda x, k: [f"{x[k, 0] / max(1, x[k, 1]):.1f}", f"{x[k, 2] / max(1, x[k, 1]):.0%}"]
    table("2c. Average place in a typed search, crowded niche", ["Seller", "Place today", "On page one", "Boost stepped down", "On page one", "Starter and turns", "On page one"],
          [[g] + cell(p, k) + cell(pb, k) + cell(pd, k) for k, g in enumerate(["L1, no reviews", "L1, some reviews", "L2-L3, joined up to 90 days ago", "L2-L3, joined earlier", "L4", "L5"])])

    # 3. Levers and bundles.
    L = lambda name, k: np.array([r["levers"][name][k] for r in all_res])
    idx = np.random.default_rng(0).integers(0, R, (4000, R))
    boot = lambda v: np.percentile(v, [5, 95])
    ref = L("Reference", "net90")
    print(f"\nReference newcomer (empty profile, Free, crowded niche, skill a team would accept): net GBP {ref.mean():,.0f} at 90 days, GBP {L('Reference', 'net180').mean():,.0f} at 180; "
          f"no sale by day 60 {L('Reference', 'none60').mean():.0%}; gone before day 90 {L('Reference', 'gone90').mean():.0%}; reach L2 {L('Reference', 'l2').mean():.0%}.")
    rows = []
    for name in sorted(LEVERS, key=lambda k: -L(k, "net90").mean()):
        x, x180 = L(name, "net90"), L(name, "net180")
        lo, hi = boot(x[idx].mean(1) / ref[idx].mean(1) - 1)
        rows.append([name, f"GBP {x.mean():,.0f}", f"{x.mean() / ref.mean() - 1:+.0%} ({lo:+.0%} to {hi:+.0%})", f"{x180.mean() / L('Reference', 'net180').mean() - 1:+.0%}", f"{L(name, 'none60').mean():.0%}",
                     f"{L(name, 'gone90').mean():.0%}", f"{L(name, 'reply').mean():.0%}", f"{L(name, 'l2').mean():.0%}", f"{L(name, 'price').mean():.0%}"])
    table("3a. Net earnings in the first 90 days, one seller at a time", ["Lever or bundle", "Net at 90 days", "Against the reference (90% interval)", "At 180 days", "No sale by day 60", "Gone before day 90", "A reply by day 60", "Reach L2", "Price at the end"], rows)
    rows = []
    for name, parts in (("Strong portfolio + Pro promoted flight", (STRONG, "Pro with promoted placements")), ("Strong portfolio + narrow niche", (STRONG, "Narrow niche")),
                        ("Dynamic undercutting + proposal spamming", ("Dynamic undercutting", "Proposal spamming")), (STRONG, ("High-CTR cover and photo", "Verified portfolio and qualifications"))):
        x, a, b = L(name, "net90"), L(parts[0], "net90"), L(parts[1], "net90")
        extra = x - a - b + ref
        lo, hi = boot(extra[idx].mean(1))
        rows.append([name, f"GBP {x.mean() - ref.mean():+,.0f}", f"GBP {a.mean() + b.mean() - 2 * ref.mean():+,.0f}", f"GBP {extra.mean():+,.0f} ({lo:+,.0f} to {hi:+,.0f})"])
    table("3b. Does the bundle beat its parts", ["Bundle", "Gain of the bundle, 90 days", "Gain of the parts added up", "Difference (90% interval)"], rows)
    rows = []
    for label, with_pro, without in (("Empty profile", "Pro with promoted placements", "Reference"), ("Strong portfolio", "Strong portfolio + Pro promoted flight", STRONG)):
        promo = np.array([r["levers"][with_pro]["promo"] for r in all_res]).mean(0)
        gain = {k: L(with_pro, k) - L(without, k) for k in ("net90", "net180")}
        rows.append([label, f"{promo[0]:.1f}", f"{promo[1]:.0f}", f"{promo[2]:.2f}", f"{promo[2] / max(.01, promo[1]):.1%}"] + [f"GBP {v.mean():+,.0f} ({boot(v[idx].mean(1))[0]:+,.0f} to {boot(v[idx].mean(1))[1]:+,.0f})" for v in gain.values()])
    table("3c. Pro for a newcomer, after paying for it", ["Profile", "Placements, 180 days", "Counted clicks", "Sales from them", "Sales a click", "Net change, 90 days", "Net change, 180 days"], rows)
    yes = lambda name: 1 - L(name, "none60").mean()
    odds = lambda a, b: (a / (1 - a)) / (b / (1 - b)) - 1
    team = "Strong portfolio + team admission"
    everyone_empty = float((first[solo, 3] < 60).mean())
    print(f"\nTeam admission, first job by day 60: admitted {yes(team):.0%}, the same people alone {yes(STRONG):.0%}, every empty-profile newcomer {everyone_empty:.0%}. "
          f"Raw gap {yes(team) / everyone_empty:.1f}x (odds {odds(yes(team), everyone_empty):+.0%}); controlled lift in odds {odds(yes(team), yes(STRONG)):+.0%}; controlled lift in net, 90 days {L(team, 'net90').mean() / L(STRONG, 'net90').mean() - 1:+.0%}, "
          f"180 days {L(team, 'net180').mean() / L(STRONG, 'net180').mean() - 1:+.0%}.")
    E = lambda name, k: np.array([r["every"][name][k] for r in all_res])
    table("3d. If every empty-profile newcomer does it", ["Move", "Their net, 90 days", "Market GMV, 180 days", "Low-effort bids"],
          [[name, f"{E(name, 0).mean() / E('Reference', 0).mean() - 1:+.0%}", f"{(E(name, 1) / E('Reference', 1) - 1).mean():+.1%}", f"{E(name, 2).mean():.0%} (from {E('Reference', 2).mean():.0%})"] for name in TOGETHER])

    for name in all_res[0]["capped"]:
        plain_net, spam_net = (np.array([r["capped"][name][k] for r in all_res]) for k in (0, 1))
        lo, hi = boot(spam_net[idx].mean(1) / plain_net[idx].mean(1) - 1)
        print(f"\nProposal spamming under {name}: {spam_net.mean() / plain_net.mean() - 1:+.0%} ({lo:+.0%} to {hi:+.0%}) against a reference newcomer under the same limits.")

    # 4. Policies.
    b = "Before #772"
    V = lambda name, k: np.array([r["policy"][name][k] for r in all_res])
    print(f"\nMarket check, before #772: GMV in 180 days GBP {V(b, 'gmv').mean() / 1e6:.2f}m; hires {V(b, 'hires').mean():,.0f}; search fill {V(b, 'fill_s').mean():.0%}; brief fill {V(b, 'fill_b').mean():.0%}; bids a brief {V(b, 'bids').mean():.0f}, "
          f"low-effort or off-niche {V(b, 'low').mean():.0%}; repeat share {V(b, 'repeat').mean():.0%}; rating {V(b, 'rating').mean():.2f}; late {V(b, 'late').mean():.1%}; bad hires {V(b, 'bad').mean():.1%} "
          f"(newcomers {V(b, 'bad_new').mean():.1%}, others {V(b, 'bad_old').mean():.1%}).")
    def delta(name, k, rel=False, digits=1, against=b):
        x = 100 * (V(name, k) / V(against, k) - 1 if rel else V(name, k) - V(against, k))
        return f"{x.mean():+.{digits}f}{'%' if rel else ' pt'} (±{1.96 * x.std() / math.sqrt(R):.{digits}f})"
    def grid(title, columns, names):
        rows = [[b] + [f"GBP {V(b, k).mean() / 1e6:.2f}m" if k in ("gmv", "gmv_tail") else f"GBP {V(b, k).mean():,.0f}" if rel else f"{V(b, k).mean():.1%}" for _, k, rel in columns]]
        rows += [[n] + [delta(n, k, rel) for _, k, rel in columns] for n in names]
        table(title, ["Rule set"] + [c for c, _, _ in columns], rows)
    real = [n for n in POLICIES if n != b and not n.startswith("No ") or n == "No Discovery Boost"] + ["Half the newcomers admitted"]
    grid("4a. What each dial does for newcomers", [("Empty profiles with no sale by day 60", "zero60", 0), ("Best quarter of newcomers, the same", "gems", 0), ("Empty profiles gone before day 90", "churn90", 0),
                                                   ("Solo newcomers reaching L2", "l2", 0), ("Newcomers' net, 180 days", "new_net", 1), ("Newcomers' share of value", "share", 0)], real)
    grid("4b. What it costs or earns", [("GMV, days 0 to 180", "gmv", 1), ("GMV, days 180 to 330", "gmv_tail", 1), ("Platform fees, days 0 to 180", "fees", 1), ("Searches that end in a hire", "fill_s", 0), ("Briefs that do", "fill_b", 0), ("Rising sellers' net", "rise_net", 1), ("Incumbents' net", "inc_net", 1)], real)
    grid("4c. Trust and retention", [("Bad hires", "bad", 0), ("Buyer demand left, day 180", "act180", 0), ("Day 330", "act330", 0), ("Hired in days 0-89, again in 90-179", "again", 0),
                                     ("Hired in days 0-179, again in 180-329", "again_tail", 0), ("Incumbents still here, day 180", "kept180", 0), ("Day 330", "kept330", 0)], real)
    grid("4d. The members of established teams", [("Reach L2", "member_l2", 0), ("Reach L3", "member_l3", 0), ("Net, 180 days", "member_net", 1), ("Gone before day 180", "member_gone", 0)],
         ["(a) Team stages count for the member", "(a+) So does its dispute-free record", "(b) Boost steps down by rung after day 90", "(a+) and (b) together", "(d) Starter boost and turns", "Free set: (a) and 20/60", "Free set and a starter for verified portfolios", "As shipped"])
    caps = [n for n in POLICIES if n.startswith("(c)")] + ["As shipped"]
    table("4h. Proposals: who sends them, and how weak they are", ["Rule set", "Bids a brief", "Weak bids a brief", "Weak, all", "Weak, Free", "Weak, Pro", "Share sent by Pro", "Busiest day, Free (95th)", "Busiest day, Pro (95th)", "Briefs that end in a hire"],
          [[n] + [f"{V(n, 'bids').mean():.1f}", f"{V(n, 'weak').mean():.1f}"] + [f"{V(n, k).mean():.0%}" for k in ("low", "low_free", "low_pro", "from_pro")] + [f"{V(n, k).mean():.1f}" for k in ("day_free", "day_pro")] + [f"{V(n, 'fill_b').mean():.1%}"] for n in [b] + caps])
    grid("4i. Verified and empty newcomers apart", [("Verified portfolio, no sale by day 60", "shown60", 0), ("Empty profile, no sale by day 60", "zero60", 0), ("Verified, net in 180 days", "shown_net", 1), ("Empty, net in 180 days", "empty_net", 1)],
         [n for n in real if "tarter" in n or "shipped" in n or n == "Turns alone"])
    rows = []
    for n in real[1:]:
        more, fees, gmv = -sum(COHORT_N[g] for g in (0, 1, 4)) * (V(n, "zero60_all") - V(b, "zero60_all")), V(n, "fees") - V(b, "fees"), V(n, "gmv") - V(b, "gmv")
        pm = lambda x, d: f"{x.mean():+,.{d}f} (±{1.96 * x.std() / math.sqrt(R):,.{d}f})"
        cost = -fees.mean() / more.mean() if n != "Half the newcomers admitted" and more.mean() > 1 and fees.mean() < 0 else 0
        rows.append([n, "n/a" if n == "Half the newcomers admitted" else pm(more, 1), f"GBP {pm(fees, 0)}", f"GBP {pm(gmv, 0)}", f"GBP {cost:,.0f}" if cost else "none", f"{(gmv < 0).mean():.0%}"])
    table("4g. What a first sale costs", ["Rule set", "Extra newcomers, of 235, with a sale by day 60", "Platform fees, 180 days", "GMV, 180 days", "Fees given up for each", "Runs where GMV falls"], rows)
    path = lambda name, against, k="gmv_path": np.array([V(name, k)[:, i].sum() / V(against, k)[:, i].sum() - 1 for i in range(11)])
    tri = lambda v: [f"{100 * v[i].mean():+.1f}%" for i in (slice(0, 3), slice(3, 6), slice(6, 9), slice(9, 11))]
    table("4e. GMV against the rules before #772 as time passes", ["Rule set", "Days 0 to 89", "90 to 179", "180 to 269", "270 to 329"],
          [[n] + tri(path(n, b)) for n in real if n[0] == "(" or "tarter" in n or n.startswith(("Free", "The same", "No Disc", "As shipped"))] +
          [["Starter and turns, if no buyer ever left"] + tri(path("No buyer ever leaves: starter and turns", "No buyer ever leaves"))])
    loss = lambda name, against, k: f"{100 * (V(name, k) / V(against, k) - 1).mean():+.1f}% (±{196 * (V(name, k) / V(against, k) - 1).std() / math.sqrt(R):.1f})"
    table("4f. What leaving costs under the rules before #772", ["", "GMV, days 0 to 180", "GMV, days 180 to 330"],
          [["Buyers who pull back after a bad hire", loss(b, "No buyer ever leaves", "gmv"), loss(b, "No buyer ever leaves", "gmv_tail")],
           ["Sellers who go dormant", loss(b, "No seller ever leaves", "gmv"), loss(b, "No seller ever leaves", "gmv_tail")],
           ["Starter and turns, with buyers leaving", loss("(d) Starter boost and turns", b, "gmv"), loss("(d) Starter boost and turns", b, "gmv_tail")],
           ["Starter and turns, if no buyer ever left", loss("No buyer ever leaves: starter and turns", "No buyer ever leaves", "gmv"), loss("No buyer ever leaves: starter and turns", "No buyer ever leaves", "gmv_tail")]])
    print("\nPATHS " + json.dumps({"gmv": {n: [round(float(x), 4) for x in path(n, b)] for n in ("(d) Starter boost +0.75", "(d) Starter boost and turns", "Starter boost and turns, verified portfolios only", "(b) Boost steps down by rung after day 90", "Free set: (a) and 20/60", "Free set and a starter for verified portfolios", "The same at 10/30", "(c) 15/45 with 2 and 5 a cycle", "As shipped")},
                                   "activity": [round(float(x), 4) for x in V(b, "act_path").mean(0)]}))

    tired = np.array([r["theta"]["tired"] for r in all_res])
    for label, s in (("least", tired <= np.quantile(tired, 1 / 3)), ("most", tired >= np.quantile(tired, 2 / 3))):
        x = 100 * (V("(c) Allowance enforced at 10/30", "gmv") / V(b, "gmv") - 1)[s]
        print(f"Allowance at 10/30, GMV in the third of runs where a pile of weak bids puts clients off {label}: {x.mean():+.1f}% (±{1.96 * x.std() / math.sqrt(s.sum()):.1f})")

    # What the answers depend on.
    rank = lambda v: np.argsort(np.argsort(v)).astype(float)
    T = lambda k: rank(np.array([r["theta"][k] for r in all_res]))
    targets = [("No sale by day 60", V(b, "zero60")), ("Gone before day 90", V(b, "churn90")), ("GMV cost of starter and turns, 330 days", (V("(d) Starter boost and turns", "gmv") + V("(d) Starter boost and turns", "gmv_tail")) / (V(b, "gmv") + V(b, "gmv_tail"))),
               ("Pro's gain on a strong portfolio", L("Strong portfolio + Pro promoted flight", "net180") - L(STRONG, "net180"))]
    for title, y in targets:
        rho = sorted(((np.corrcoef(T(k), rank(y))[0, 1], k) for k in PRIORS), key=lambda x: -abs(x[0]))[:5]
        print(f"Depends most on (rank correlation), {title}: " + ", ".join(f"{k} {v:+.2f}" for v, k in rho))


def fixtures():
    """Cases for the port check: the same inputs go through the TypeScript."""
    rng = np.random.default_rng(7)
    out = {"score": [], "fee": [], "deadline": [], "days": []}
    for _ in range(300):
        n = int(rng.integers(0, 90)) * int(rng.random() < .8)
        prior, rating, e, lv, boosted = rng.uniform(3.8, 4.9), rng.uniform(4, 5), rng.random(), int(rng.integers(1, 6)), bool(rng.random() < .5)
        out["score"].append([prior, n, rating, e, boosted, lv, quality_score(prior, n, rating if n else 0., e, boosted, RUNG_WEIGHT[lv - 1], W_BOOST)])
        amount, before = int(rng.integers(500, 900_000)), int(rng.integers(0, 600_000))
        out["fee"].append([amount, before, stage_fee(amount / 100, before / 100)])
        late, within = int(rng.integers(0, 40)), int(rng.choice([1, 2, 3, 7, 14, 30]))
        out["deadline"].append([late, within, deadline_fit(float(late), float(within))])
        jobd, qd, pace, ratio = int(rng.integers(1, 40)), float(rng.uniform(0, 40)), float(rng.uniform(.25, 4)), float(rng.uniform(.25, 4))
        out["days"].append([jobd, qd / pace, pace, ratio, predicted_days(float(jobd), qd, pace, ratio)])
    print(json.dumps(out))


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    flag = lambda name: next((a.split("=", 1)[1] for a in sys.argv if a.startswith(f"--{name}=")), None)
    if "--fixtures" in sys.argv: return fixtures()
    if "--parity" in sys.argv: sys.exit(0 if parity() else 1)
    runs, workers, folder = 28 if "--quick" in sys.argv else 300, int(flag("workers") or min(14, os.cpu_count() or 4)), flag("out")
    if folder: os.makedirs(folder, exist_ok=True)
    t0 = time.time()
    rng = np.random.default_rng(1)
    th = draw_theta(rng)
    run(1, th, Policy(), population(rng, th), 5)                     # compile once, then share the cache
    if "--fit-team" in sys.argv: return fit_team(workers)
    with ProcessPoolExecutor(workers) as pool: res = list(pool.map(kept, [(s, folder) for s in range(1000, 1000 + runs)]))
    report(res)
    print(f"\nRan in {time.time() - t0:.0f} s.", file=sys.stderr)


if __name__ == "__main__": main()
# endregion
