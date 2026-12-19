# marketplace: Policies

_Not yet documented._ This file is scaffolded to match the domain/kind structure described in
[../README.md](../README.md), but no Policies content has been written for the `marketplace` schema
yet.

See `architecture/SYSTEM_ARCHITECTURE.md`'s Database section for the general migration-numbering and RLS conventions this
domain follows once populated.

## Documented policies

Migration [`00002018_policies_reviews_marketplace.sql`](../../../supabase/migrations/00002018_policies_reviews_marketplace.sql).
`marketplace` is exposed to PostgREST; `anon` and `authenticated` hold `USAGE` (`00002500`), and
`TRUNCATE` is revoked from both (it is not row-level, so RLS would not bound it).

### `marketplace.service_blueprints`

| Policy                              | Command | Roles         | Rule                                                                                      |
| :---------------------------------- | :------ | :------------ | :---------------------------------------------------------------------------------------- |
| Public can view published blueprints | SELECT | public        | `is_published` OR the caller is the freelancer OR, for a team's blueprint, an active member of the team (as its listing, Decision #500 (A)). |
| (none since T&S SN4)                | INSERT  | —             | `catalogue.create_listing`, a definer, mints the blueprint; no client role inserts one.   |
| Freelancers update own blueprints   | UPDATE  | authenticated | A personal blueprint: `freelancer_profile_id = auth.uid()`; a team's: whoever manages its listing (`catalogue.fn_manages_listing`, Decision #500 (A)), on both images. The client's columns are `cover_file_id`, `availability_preset_id` and `updated_at` (`00002520`). |

There is **no DELETE policy**: the previous single `FOR ALL` policy allowed a hard delete that
cascaded into `catalogue.listings`, and named no team check at all. A blueprint is withdrawn by
`is_published`. The derived `rating_*` columns are refused to a client by
`trg_service_blueprints_derived` (see [../security/Functions.md](../security/Functions.md)).

### `marketplace.intake_revisions`

RLS is enabled with **no policy** (`00002001`), and `anon` and `authenticated` hold no privilege on it
(`00002520`): only the definer trigger `trg_intake_revision` writes it and the `service_role` helpers
`fn_intake_fields_at` and `fn_intake_answer_count` read it (Decision #780). A seller reaches its effect
only through the reads that label answers (`get_quotes_with`, `projects.get_session_answers`) and the
count `catalogue.get_listing_intake_answers`.

### `marketplace.promoted_placements`

| Policy                            | Command | Roles               | Rule                                                             |
| :-------------------------------- | :------ | :------------------ | :--------------------------------------------------------------- |
| Sponsors see their own placements | SELECT  | authenticated       | `sponsor_user_id = auth.uid()`                                   |

A row holds a seller's budget, price and delivery, so no one else reads it (Decision #770). What a buyer is
owed is on the card itself: the "Promoted" label and why it is there. There is deliberately **no client
write policy**: the probe `promoted_placements.sql` asserts both roles are refused.

### `marketplace.promotion_events`, `promotion_daily`, `promotion_slots`, `promotion_rate_cards`, `promotion_mutes`

RLS is on with no policy and no client grant. The server writes them through the `00001178` doors; a seller
reads their own results through `get_listing_promotion` and an operator through `read_promotion_report`.

### `marketplace.quote_requests`

| Policy                           | Command | Roles         | Rule                                     |
| :------------------------------- | :------ | :------------ | :--------------------------------------- |
| Parties see their quote requests | SELECT  | authenticated | The caller is the requester or the host. |

**No client write (Decision #458).** The former INSERT and UPDATE policies are gone. A shared UPDATE
could not tell which party moved which status, so a buyer could mark their own request `answered`
(reproduced on the shared DB before the change). Every write is a door in
[`00001177`](Functions.md#quote-requests-and-offers--00001177_functions_marketplace_quotessql), and
`trg_quote_requests_parties` still pins the parties and the blueprint against the doors themselves.

### `marketplace.quote_offers`

| Policy                         | Command | Roles         | Rule                                                 |
| :----------------------------- | :------ | :------------ | :--------------------------------------------------- |
| Parties see their quote offers | SELECT  | authenticated | The caller is the requester or the host of its request. |

No client write: the offer doors in 00001177 are the only way in. Both tables are verified by
execution in `supabase/probes/quote_offers.sql`: a direct insert answers `42501`, a buyer's
direct status update changes nothing, and a stranger reads neither table.

### `marketplace.quote_events`

| Policy                         | Command | Roles         | Rule                                                 |
| :----------------------------- | :------ | :------------ | :--------------------------------------------------- |
| Parties see their quote events | SELECT  | authenticated | The caller is the requester or the host of its request. |

No client write (Decision #522): the doors and checkout append it, and `trg_quote_events_kept` refuses
every change, for every role. `quote_evidence.sql` asserts a client append answers `42501`.
