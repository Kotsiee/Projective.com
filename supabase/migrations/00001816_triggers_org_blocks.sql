-- ============================================================================
-- 00001816 triggers org blocks
-- The follow floor under a block between two people (function: 00001043, Decision #749).
-- ============================================================================

CREATE TRIGGER trg_profile_follows_refuse_blocked
    BEFORE INSERT ON org.profile_follows
    FOR EACH ROW
    EXECUTE FUNCTION org.tg_refuse_blocked_follow();
