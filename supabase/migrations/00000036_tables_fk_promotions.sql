-- =============================================================================================
-- Foreign keys from the promoted-placement ledger to finance tables created after it (Decision #770).
-- marketplace (00000014) is created before finance (00000017), so neither reference can sit inline.
-- =============================================================================================

-- A paid flight's budget. RESTRICT: a pot is archived, never deleted, while a flight names it.
ALTER TABLE marketplace.promoted_placements
    ADD CONSTRAINT promoted_placements_pot_fkey FOREIGN KEY (pot_id)
        REFERENCES finance.wallet_pots (id) ON DELETE RESTRICT;

-- The settlement a billed click belongs to.
ALTER TABLE marketplace.promotion_events
    ADD CONSTRAINT promotion_events_charge_fkey FOREIGN KEY (charge_id)
        REFERENCES finance.promotion_charges (id) ON DELETE RESTRICT;
