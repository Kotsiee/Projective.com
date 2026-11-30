-- =============================================================================================
-- 07_finance.sql — wallets, ledger, escrows, orders, invoices, payouts and cards
--
-- GENERATED FILE — do not edit by hand. Regenerate with:
--   deno run --allow-read --allow-write --allow-env supabase/seeds/generate.ts
--
-- Every balance_after_cents is a computed running balance over a chronologically sorted event list; the generator refuses to emit a ledger that ever goes negative. Nothing is minted: every entity balance starts with a dated top-up from its owner, audited in finance.ledger_audit. Vault permissions are not written here — the wallet insert trigger projects them from the workspace roles.
--
-- Every insert is ON CONFLICT DO NOTHING and every id is derived deterministically from a natural
-- key, so this file is idempotent: running it twice, or against a partially-seeded database, is safe.
-- =============================================================================================


-- A seeded database is a development database: it honours a Dev Context Switcher override that
-- loosens a gate (finance.fn_fx_checkout_enabled, Decision #436). No deployed database runs this file.
UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'dev_overrides_honoured';

INSERT INTO finance.wallets (id, owner_type, owner_id, currency, balance_cents, approval_threshold_cents, created_at)
VALUES
  ('ef814c58-b670-4eb9-a349-1cde0ca3405f', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 'USD', 437220, NULL, now() - interval '10080 hours'),
  ('046c1c0c-b930-458d-a6a3-18c6786538d7', 'freelancer', 'bdff9d38-7124-4a49-af5d-c88eb4fe8b57', 'USD', 0, NULL, now() - interval '9120 hours'),
  ('84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'freelancer', '45a4c6ae-d818-45fd-a62b-db44f1f69eab', 'USD', 20855, NULL, now() - interval '5040 hours'),
  ('c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'USD', 500000, NULL, now() - interval '7200 hours'),
  ('a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'USD', 250000, NULL, now() - interval '3360 hours'),
  ('92971a4e-3a52-401b-a79f-84bc00924271', 'freelancer', '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d', 'USD', 0, NULL, now() - interval '9600 hours'),
  ('c812b2d1-219c-45f4-a2a9-290b4ee06dce', 'freelancer', 'c7173d3f-8b15-4876-afbf-499d17513a44', 'USD', 526000, NULL, now() - interval '8760 hours'),
  ('217c6524-8cd9-4e25-abdc-794a6eada21b', 'freelancer', 'c859a726-490c-4f6d-a184-8984de3994d3', 'USD', 0, NULL, now() - interval '7920 hours'),
  ('c7bd2da7-d3fa-47d2-a0e0-1f11f8282304', 'user', 'de29f2ce-0f36-4db5-a417-4edc88cedf83', 'USD', 0, NULL, now() - interval '6240 hours'),
  ('25c87fa0-2094-4281-a12a-aaf2c2b6460b', 'user', '292e1827-f189-4f34-ab35-27c9f0320926', 'USD', 0, NULL, now() - interval '5760 hours'),
  ('40be2d44-c757-42b1-a974-aa06b366558b', 'freelancer', '3fc3da04-549b-4239-aca3-fa82f713dbaf', 'USD', 0, NULL, now() - interval '4800 hours'),
  ('9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 'freelancer', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 'USD', 469500, NULL, now() - interval '4320 hours'),
  ('54488420-afae-4565-a353-b74e7b1c8b1b', 'freelancer', '0dd8da22-3fe7-4449-a6f6-df8cfd5ebfbb', 'USD', 0, NULL, now() - interval '3600 hours'),
  ('66878888-d391-4731-a1e1-29ea95b990b3', 'freelancer', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 'USD', 769500, NULL, now() - interval '5280 hours'),
  ('d57b8eab-0afd-4656-abd8-a91933a9a33c', 'user', '35ce4987-15b3-4c38-a438-2bb9c35df15a', 'USD', 0, NULL, now() - interval '5520 hours'),
  ('a3fdf8df-ee21-408e-aa7d-2f4d03c642e4', 'user', 'b30145ef-f693-439c-a2c4-8b3db32a54a2', 'USD', 0, NULL, now() - interval '4560 hours'),
  ('30eed7c0-2d2d-4655-a10a-47d2e9955427', 'freelancer', '950d68d1-8777-4bbe-ae59-3343e3e7f858', 'USD', 5000, NULL, now() - interval '288 hours'),
  ('7367c78a-223e-4f93-a339-c90c49549bcd', 'user', 'd568b6e7-1194-445a-a50e-f3a594be7688', 'USD', 0, NULL, now() - interval '12960 hours'),
  ('ed74da48-3ae7-44c1-a174-5b3a4ccfe0eb', 'team', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3', 'USD', 0, NULL, now() - interval '9600 hours'),
  ('78297a62-19ca-4e6b-afcb-a91cbaa3504d', 'team', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 'USD', 291175, NULL, now() - interval '8760 hours'),
  ('ac5e5bb6-036a-4c37-a9d9-8764836875d5', 'team', 'a4c25501-0fdd-4abe-a575-ff478daad4fc', 'USD', 14155, NULL, now() - interval '7920 hours'),
  ('9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'USD', 889700, 500000, now() - interval '6240 hours'),
  ('0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'business', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'USD', 1000000, 500000, now() - interval '5760 hours')
ON CONFLICT (id) DO NOTHING;

UPDATE org.teams SET treasury_wallet_id = 'ed74da48-3ae7-44c1-a174-5b3a4ccfe0eb' WHERE id = '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3';
UPDATE org.teams SET treasury_wallet_id = '78297a62-19ca-4e6b-afcb-a91cbaa3504d' WHERE id = 'edc2d943-8062-426a-a6f2-29fdc6b4363c';
UPDATE org.teams SET treasury_wallet_id = 'ac5e5bb6-036a-4c37-a9d9-8764836875d5' WHERE id = 'a4c25501-0fdd-4abe-a575-ff478daad4fc';

INSERT INTO finance.escrows (id, project_stage_id, ticket_id, payer_business_id, payee_type, payee_id, amount_cents, platform_fee_cents, deadline_bonus_cents, currency, status, created_at)
VALUES
  ('d4e6f3c4-8a98-4bf1-a851-bea6553126b3', 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81', '1d760dab-1897-4fce-a303-8ae991eebddc', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 800000, 0, 0, 'USD', 'held', now() - interval '144 hours'),
  ('7ab53d6b-7835-40b0-abeb-02d52985e95a', '2a5614e5-7032-4b5c-a46f-12ebe434fde2', 'c25e3602-bb8d-438d-a7f5-bf78680d33b3', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'team', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 1500000, 75000, 0, 'USD', 'released', now() - interval '960 hours'),
  ('7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', '2a5614e5-7032-4b5c-a46f-12ebe434fde2', 'c15e346f-b88d-4ed4-aaf5-c431690d3546', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'team', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 1500000, 75000, 0, 'USD', 'released', now() - interval '912 hours'),
  ('7cb54091-7a35-43d6-a9ea-ffaf2785e634', '2756102c-7332-4015-a56f-147ee334fc4f', 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'team', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 2250000, 0, 0, 'USD', 'held', now() - interval '216 hours'),
  ('7db54224-7d35-488f-a6ea-faf62685e4a1', '2756102c-7332-4015-a56f-147ee334fc4f', 'bf5e3149-b68d-4bae-acf5-c7576b0d386c', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'team', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 2250000, 0, 0, 'USD', 'held', now() - interval '288 hours'),
  ('f4b59a61-5919-471e-a302-dcf3d93812d8', '1df76187-f9b7-4c96-abc4-cd4dc4f456b4', '8911b6f0-9deb-42bb-a79c-6516d6f4cbb9', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'team', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3', 3200000, 0, 0, 'USD', 'held', now() - interval '264 hours'),
  ('2be31aa8-1878-4317-a6c0-339e4810b70d', '8ca74d22-728b-47ff-a528-acf449954ed9', '837b9e05-7625-47a6-af74-f3cf32089c80', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 1400000, 70000, 0, 'USD', 'released', now() - interval '672 hours'),
  ('2ee31f61-1978-44aa-a5c0-320b4510b254', '8ba74b8f-738b-4992-a828-b1ad46954a20', '807b994c-7525-4613-a074-f5623508a139', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 2200000, 0, 0, 'USD', 'held', now() - interval '192 hours')
ON CONFLICT (id) DO NOTHING;

UPDATE projects.tickets SET current_assignee_id = '6ce1906f-caab-4708-a19e-df3d8960666e', status = 'in_progress' WHERE id = '1d760dab-1897-4fce-a303-8ae991eebddc';
UPDATE projects.tickets SET claimed_at = now() - interval '144 hours' WHERE id = '1d760dab-1897-4fce-a303-8ae991eebddc';
UPDATE projects.tickets SET status = 'completed' WHERE id = 'c25e3602-bb8d-438d-a7f5-bf78680d33b3';
UPDATE projects.tickets SET status = 'completed' WHERE id = 'c15e346f-b88d-4ed4-aaf5-c431690d3546';
UPDATE projects.tickets SET current_assignee_id = 'c7173d3f-8b15-4876-afbf-499d17513a44', status = 'in_progress' WHERE id = 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9';
UPDATE projects.tickets SET claimed_at = now() - interval '216 hours' WHERE id = 'c05e32dc-b98d-4067-a9f5-c29e6a0d36d9';
UPDATE projects.tickets SET current_assignee_id = '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', status = 'in_review' WHERE id = 'bf5e3149-b68d-4bae-acf5-c7576b0d386c';
UPDATE projects.tickets SET claimed_at = now() - interval '288 hours' WHERE id = 'bf5e3149-b68d-4bae-acf5-c7576b0d386c';
UPDATE projects.tickets SET current_assignee_id = '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d', status = 'in_progress' WHERE id = '8911b6f0-9deb-42bb-a79c-6516d6f4cbb9';
UPDATE projects.tickets SET claimed_at = now() - interval '264 hours' WHERE id = '8911b6f0-9deb-42bb-a79c-6516d6f4cbb9';
UPDATE projects.tickets SET status = 'completed' WHERE id = '837b9e05-7625-47a6-af74-f3cf32089c80';
UPDATE projects.tickets SET current_assignee_id = '6ce1906f-caab-4708-a19e-df3d8960666e', status = 'in_progress' WHERE id = '807b994c-7525-4613-a074-f5623508a139';
UPDATE projects.tickets SET claimed_at = now() - interval '192 hours' WHERE id = '807b994c-7525-4613-a074-f5623508a139';
UPDATE projects.tickets SET current_assignee_id = '45a4c6ae-d818-45fd-a62b-db44f1f69eab', status = 'in_progress' WHERE id = 'ecc69a9e-46e9-435d-ae63-70e0fc1d2117';
UPDATE projects.tickets SET claimed_at = now() - interval '168 hours' WHERE id = 'ecc69a9e-46e9-435d-ae63-70e0fc1d2117';
UPDATE projects.project_stages SET started_at = now() - interval '120 hours' WHERE id = 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81';
UPDATE projects.project_stages SET started_at = now() - interval '264 hours' WHERE id = '2756102c-7332-4015-a56f-147ee334fc4f';
UPDATE projects.project_stages SET started_at = now() - interval '240 hours' WHERE id = '1df76187-f9b7-4c96-abc4-cd4dc4f456b4';
UPDATE projects.project_stages SET started_at = now() - interval '168 hours' WHERE id = '8ba74b8f-738b-4992-a828-b1ad46954a20';
UPDATE projects.project_stages SET started_at = now() - interval '144 hours' WHERE id = 'e0ee3319-8fc2-4698-a9a6-a7239da82cb2';

INSERT INTO finance.payout_splits (id, escrow_id, member_user_id, amount_cents, currency, created_at)
VALUES
  ('e294d8c5-622d-4b42-a84b-9a375cf5511c', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 'c7173d3f-8b15-4876-afbf-499d17513a44', 513000, 'USD', now() - interval '480 hours'),
  ('cbea1721-e4f6-4e94-a7a5-72f3777fc6c6', '7ab53d6b-7835-40b0-abeb-02d52985e95a', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 384750, 'USD', now() - interval '480 hours'),
  ('572bcbe4-7c0a-4c69-ad8a-88669baa9f73', '7ab53d6b-7835-40b0-abeb-02d52985e95a', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 384750, 'USD', now() - interval '480 hours'),
  ('34b2ace8-c08a-4087-a2a6-54eed121570d', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 'c7173d3f-8b15-4876-afbf-499d17513a44', 513000, 'USD', now() - interval '528 hours'),
  ('6d09e6a2-2f62-4643-a751-4bc0846076b9', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 384750, 'USD', now() - interval '528 hours'),
  ('8f5eda87-9be2-41d6-a3f9-2e0d27c7c68c', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 384750, 'USD', now() - interval '528 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.transactions (id, wallet_id, direction, amount_cents, currency, reason, ref_table, ref_id, balance_after_cents, fund_state, created_at)
VALUES
  ('a265a804-47b4-4da9-a34d-31bec678fbbb', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'credit', 3610, 'USD', 'product_sale', 'orders', 'c9b2f5a7-2159-445e-acbd-2205292f28bc', 3610, 'available', now() - interval '1440 hours' + interval '0 seconds'),
  ('e6693a8f-bc2e-4b5e-a35b-dc0d1bbca5cc', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'credit', 3610, 'USD', 'product_sale', 'orders', 'c7b2f281-2359-4784-a6bd-1893272f2596', 7220, 'available', now() - interval '792 hours' + interval '1 seconds'),
  ('590bc5e8-643d-4207-a720-95d607a540b5', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'credit', 1330000, 'USD', 'escrow_release', 'escrows', '2be31aa8-1878-4317-a6c0-339e4810b70d', 1337220, 'available', now() - interval '360 hours' + interval '2 seconds'),
  ('0aedad8b-416d-429e-a687-0fe90d272754', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'debit', 900000, 'USD', 'payout', 'payouts', 'e46db340-f314-4e0b-a996-cf7257a6ce6d', 437220, 'available', now() - interval '240 hours' + interval '3 seconds'),
  ('05d48f19-dcd0-4c2a-a614-190731545320', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'credit', 20000, 'USD', 'topup', 'inbound_payments', '35212b45-93b9-4042-a1f6-5f27505a6c3c', 20000, 'available', now() - interval '1488 hours' + interval '0 seconds'),
  ('48fe44e2-4456-4f59-ab49-5228fa6b541f', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'credit', 3800, 'USD', 'topup', 'inbound_payments', 'dc56cefd-ca69-46b4-a14e-d82782a7356e', 23800, 'available', now() - interval '1440 hours' + interval '1 seconds'),
  ('fa664c81-c6ea-49b6-a3d5-2bd700c356f4', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'debit', 3800, 'USD', 'order_payment', 'orders', 'c9b2f5a7-2159-445e-acbd-2205292f28bc', 20000, 'available', now() - interval '1440 hours' + interval '2 seconds'),
  ('37ee8086-5088-4bcb-aa11-af047ddc8301', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'debit', 3800, 'USD', 'refund', 'inbound_payments', 'dc56cefd-ca69-46b4-a14e-d82782a7356e', 16200, 'available', now() - interval '1392 hours' + interval '3 seconds'),
  ('41c0ea72-7ae6-48a7-a422-c7d04e1c8325', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 'credit', 4655, 'USD', 'product_sale', 'orders', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 20855, 'available', now() - interval '288 hours' + interval '4 seconds'),
  ('ff3aba26-2dab-40c1-a2e5-160483337ff7', 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 'credit', 500000, 'USD', 'topup', 'inbound_payments', '81ebbb67-9b07-4d84-ac41-de21fe6cd6fe', 500000, 'available', now() - interval '672 hours' + interval '0 seconds'),
  ('2b760fbf-ea82-4eb8-a4fa-fe8965f22c72', 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 'credit', 12000, 'USD', 'topup', 'inbound_payments', 'd856c8b1-c669-4068-ad4e-d1db86a73bba', 512000, 'available', now() - interval '600 hours' + interval '1 seconds'),
  ('78f5f357-0868-4e56-a3fe-887da2d49834', 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 'debit', 12000, 'USD', 'order_payment', 'orders', 'c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', 500000, 'available', now() - interval '600 hours' + interval '2 seconds'),
  ('7ab95137-c573-4c68-a11d-578d1c66097e', 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 'credit', 250000, 'USD', 'topup', 'inbound_payments', '57d46ca1-a3fc-448a-a01a-1a8b1a9047a4', 250000, 'available', now() - interval '360 hours' + interval '0 seconds'),
  ('28783a2c-a935-4043-aa7d-91ee38239ab5', 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 'credit', 7800, 'USD', 'topup', 'inbound_payments', 'd556c3f8-c969-4521-ae4e-d36e85a73a27', 257800, 'available', now() - interval '288 hours' + interval '1 seconds'),
  ('262a5e2b-02a8-4494-ac74-aea5804c455e', 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 'debit', 7800, 'USD', 'order_payment', 'orders', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 250000, 'available', now() - interval '288 hours' + interval '2 seconds'),
  ('9878226a-efba-45e3-afea-1b40bfa54299', 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 'credit', 513000, 'USD', 'team_split', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 513000, 'available', now() - interval '528 hours' + interval '0 seconds'),
  ('fe986231-e69a-4d0c-ab77-fed7a0f297a2', 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 'credit', 513000, 'USD', 'team_split', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 1026000, 'available', now() - interval '480 hours' + interval '1 seconds'),
  ('35c51693-57bc-448a-ad0f-cb1109646fd8', 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 'debit', 500000, 'USD', 'payout', 'payouts', '4a4879d7-39c1-4884-a6db-9c45bc05602a', 526000, 'available', now() - interval '384 hours' + interval '2 seconds'),
  ('af5572de-8191-477b-ac9d-e84cd0193bd9', '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 'credit', 384750, 'USD', 'team_split', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 384750, 'available', now() - interval '528 hours' + interval '0 seconds'),
  ('cb769b3d-fe35-44a4-a580-9d5349130a9a', '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 'credit', 384750, 'USD', 'team_split', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 769500, 'available', now() - interval '480 hours' + interval '1 seconds'),
  ('0616346b-29c4-438e-a9e5-97d919e89d34', '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 'debit', 300000, 'USD', 'payout', 'payouts', '370d8eb4-a641-4cc9-af7f-23565dee150b', 469500, 'available', now() - interval '336 hours' + interval '2 seconds'),
  ('c097b87e-c404-444f-a5c5-4e7884b049c1', '66878888-d391-4731-a1e1-29ea95b990b3', 'credit', 384750, 'USD', 'team_split', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 384750, 'available', now() - interval '528 hours' + interval '0 seconds'),
  ('bae85ddd-782a-4178-a0c5-285f3d158502', '66878888-d391-4731-a1e1-29ea95b990b3', 'credit', 384750, 'USD', 'team_split', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 769500, 'available', now() - interval '480 hours' + interval '1 seconds'),
  ('e8ad4164-f35f-464b-ab37-ac36e4c56005', '30eed7c0-2d2d-4655-a10a-47d2e9955427', 'credit', 5000, 'USD', 'topup', 'inbound_payments', '82b21335-202f-414e-a486-9193d7ebc594', 5000, 'available', now() - interval '120 hours' + interval '0 seconds'),
  ('5554f0c7-ff06-4a4c-a5b5-0389e50c0c4e', '30eed7c0-2d2d-4655-a10a-47d2e9955427', 'credit', 2400, 'USD', 'topup', 'inbound_payments', 'db56cd6a-cb69-4847-a04e-d69483a73701', 7400, 'available', now() - interval '96 hours' + interval '1 seconds'),
  ('c5ad7f57-65a5-4662-a2ec-3d91eadb173c', '30eed7c0-2d2d-4655-a10a-47d2e9955427', 'debit', 2400, 'USD', 'order_payment', 'orders', 'c8b2f414-2259-45f1-abbd-20722a2f2a4f', 5000, 'available', now() - interval '96 hours' + interval '2 seconds'),
  ('1fbe066e-d419-49f7-ae03-f51004cd8021', '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 'credit', 6175, 'USD', 'product_sale', 'orders', 'c7b2f281-2359-4784-a6bd-1893272f2596', 6175, 'available', now() - interval '792 hours' + interval '0 seconds'),
  ('8c4a26d2-2500-499f-ab10-2a2c8db64fe1', '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 'credit', 142500, 'USD', 'escrow_release_vault_retention', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 148675, 'available', now() - interval '528 hours' + interval '1 seconds'),
  ('6b951625-d611-4074-af61-b4e7cb3d2f6e', '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 'credit', 142500, 'USD', 'escrow_release_vault_retention', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 291175, 'available', now() - interval '480 hours' + interval '2 seconds'),
  ('75f0c190-2d3f-4b17-a916-800e08ce20a5', 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 'credit', 11400, 'USD', 'product_sale', 'orders', 'c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', 11400, 'available', now() - interval '600 hours' + interval '0 seconds'),
  ('cc596a5a-8109-4543-ac9f-8fac5341f3d5', 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 'credit', 2755, 'USD', 'product_sale', 'orders', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 14155, 'available', now() - interval '288 hours' + interval '1 seconds'),
  ('41163ca4-0772-4bc3-a0bb-a352e7ed9331', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'credit', 2500000, 'USD', 'topup', 'inbound_payments', '78e58474-c70d-423b-a5c1-6a0251286f69', 2500000, 'available', now() - interval '6240 hours' + interval '0 seconds'),
  ('ded389c2-6519-40bb-aa60-c538d3bab759', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'debit', 10300, 'USD', 'order_payment', 'orders', 'c7b2f281-2359-4784-a6bd-1893272f2596', 2489700, 'available', now() - interval '792 hours' + interval '1 seconds'),
  ('378e5b1b-68cf-4f80-af9b-074d730c33fa', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'credit', 6000000, 'USD', 'topup', 'inbound_payments', 'a6aadcdf-e4b3-482a-a597-0855e9142ca0', 8489700, 'available', now() - interval '720 hours' + interval '2 seconds'),
  ('0ef967b9-b1cb-4394-a9a0-fb4f1fe3780a', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'debit', 1400000, 'USD', 'escrow_hold', 'escrows', '2be31aa8-1878-4317-a6c0-339e4810b70d', 7089700, 'locked', now() - interval '672 hours' + interval '3 seconds'),
  ('9a0c919f-14f0-41e6-a15c-2a1d2923fb0c', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'debit', 3200000, 'USD', 'escrow_hold', 'escrows', 'f4b59a61-5919-471e-a302-dcf3d93812d8', 3889700, 'locked', now() - interval '264 hours' + interval '4 seconds'),
  ('023f1f97-b228-4138-af17-d0a9c9554d0a', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'debit', 2200000, 'USD', 'escrow_hold', 'escrows', '2ee31f61-1978-44aa-a5c0-320b4510b254', 1689700, 'locked', now() - interval '192 hours' + interval '5 seconds'),
  ('29d66bfc-94f2-4195-a73f-b12679bcfb6f', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'debit', 800000, 'USD', 'escrow_hold', 'escrows', 'd4e6f3c4-8a98-4bf1-a851-bea6553126b3', 889700, 'locked', now() - interval '144 hours' + interval '6 seconds'),
  ('a1d341ec-b611-40cf-a49f-46360578a851', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'credit', 2500000, 'USD', 'topup', 'inbound_payments', 'fb78ba68-8dea-4113-ab0d-ba72af7c005d', 2500000, 'available', now() - interval '5760 hours' + interval '0 seconds'),
  ('e62c8f52-5e0c-47ed-a74a-7e6c30506447', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'credit', 6000000, 'USD', 'topup', 'inbound_payments', '9b50df70-e20c-4521-aa50-e57ed561ff17', 8500000, 'available', now() - interval '1056 hours' + interval '1 seconds'),
  ('4e690dab-dc75-4cc6-aab8-ffcda5f155a8', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'debit', 1500000, 'USD', 'escrow_hold', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 7000000, 'locked', now() - interval '960 hours' + interval '2 seconds'),
  ('e59c020b-a032-4c02-aa29-2575ad293e74', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'debit', 1500000, 'USD', 'escrow_hold', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 5500000, 'locked', now() - interval '912 hours' + interval '3 seconds'),
  ('39d91636-4cca-4cf7-a387-8fe093454a71', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'debit', 2250000, 'USD', 'escrow_hold', 'escrows', '7db54224-7d35-488f-a6ea-faf62685e4a1', 3250000, 'locked', now() - interval '288 hours' + interval '4 seconds'),
  ('85766a04-2ee5-4b5b-a7ae-926a4ed07cc9', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 'debit', 2250000, 'USD', 'escrow_hold', 'escrows', '7cb54091-7a35-43d6-a9ea-ffaf2785e634', 1000000, 'locked', now() - interval '216 hours' + interval '5 seconds')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.payment_methods (id, owner_type, owner_id, method_role, provider, external_ref, label, brand, last4, is_default_funding, is_default_payout, status, created_at)
VALUES
  ('90853d86-ebdc-4f39-a4ef-6ee83cb456ab', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'funding', 'stripe', 'pm_seed_noor', 'Noor Haddad — visa 4242', 'visa', '4242', true, false, 'active', now() - interval '1080 hours'),
  ('dea1ee78-8b88-4353-a495-c33edbc899b9', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'funding', 'stripe', 'pm_seed_theo', 'Theo Almeida — mastercard 1881', 'mastercard', '1881', true, false, 'active', now() - interval '1080 hours'),
  ('a56c90b9-18ce-4b60-aac6-3b9f25e463c6', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'funding', 'stripe', 'pm_seed_helia', 'Helia Finance Ltd — amex 0005', 'amex', '0005', true, false, 'active', now() - interval '1080 hours'),
  ('961d7515-cb55-44bc-a6c5-f0ffd3d32c6e', 'business', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'funding', 'stripe', 'pm_seed_atlas', 'Atlas Labs Inc. — visa 4444', 'visa', '4444', true, false, 'active', now() - interval '1080 hours'),
  ('4f9d3f2b-4c42-467a-a45d-f669f8fef608', 'user', '950d68d1-8777-4bbe-ae59-3343e3e7f858', 'funding', 'stripe', 'pm_seed_chloe', 'Chloe Winters — mastercard 5556', 'mastercard', '5556', true, false, 'active', now() - interval '1080 hours'),
  ('62f947aa-9837-4099-ad8b-03f870eeff3f', 'user', '45a4c6ae-d818-45fd-a62b-db44f1f69eab', 'funding', 'stripe', 'pm_seed_juno', 'Juno Park — visa 4444', 'visa', '4444', true, false, 'active', now() - interval '1080 hours'),
  ('5c730de3-b0c7-4610-a3e9-23894311560e', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 'payout', 'stripe', 'ba_seed_marisdelacroix', 'Bank account •••• 2518', 'bank_account', '2518', false, true, 'active', now() - interval '1200 hours'),
  ('dea1bdac-db61-472f-a993-25026a17202d', 'freelancer', 'bdff9d38-7124-4a49-af5d-c88eb4fe8b57', 'payout', 'stripe', 'ba_seed_renkoda', 'Bank account •••• 2259', 'bank_account', '2259', false, true, 'active', now() - interval '1200 hours'),
  ('1de25004-5b13-4c9d-ac01-d45e6d6df097', 'freelancer', '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d', 'payout', 'stripe', 'ba_seed_inesduarte', 'Bank account •••• 2370', 'bank_account', '2370', false, true, 'active', now() - interval '1200 hours'),
  ('b4c0c286-66b5-4471-a1c7-1594921f969f', 'freelancer', 'c7173d3f-8b15-4876-afbf-499d17513a44', 'payout', 'stripe', 'ba_seed_kwamemensah', 'Bank account •••• 2407', 'bank_account', '2407', false, true, 'active', now() - interval '1200 hours'),
  ('6cf3eae9-b6c0-45ce-a670-deb71ef4ef54', 'freelancer', 'c859a726-490c-4f6d-a184-8984de3994d3', 'payout', 'stripe', 'ba_seed_saoirsebyrne', 'Bank account •••• 2444', 'bank_account', '2444', false, true, 'active', now() - interval '1200 hours'),
  ('5c7b8f2b-a964-4c8e-a9e1-94d1762541a4', 'freelancer', '3fc3da04-549b-4239-aca3-fa82f713dbaf', 'payout', 'stripe', 'ba_seed_lenamueller', 'Bank account •••• 2407', 'bank_account', '2407', false, true, 'active', now() - interval '1200 hours'),
  ('16118033-84bc-42ee-aaa0-4e910d84d1bc', 'freelancer', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 'payout', 'stripe', 'ba_seed_tomaszwojcik', 'Bank account •••• 2444', 'bank_account', '2444', false, true, 'active', now() - interval '1200 hours'),
  ('d2094e6d-fdba-4e50-a37d-393f52c05682', 'freelancer', '0dd8da22-3fe7-4449-a6f6-df8cfd5ebfbb', 'payout', 'stripe', 'ba_seed_aikotanaka', 'Bank account •••• 2370', 'bank_account', '2370', false, true, 'active', now() - interval '1200 hours'),
  ('c4be712c-a06e-467d-a8ed-307a3976768b', 'freelancer', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 'payout', 'stripe', 'ba_seed_samuelnkemelu', 'Bank account •••• 2481', 'bank_account', '2481', false, true, 'active', now() - interval '1200 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.saved_cards (id, owner_type, owner_id, payment_method_id, stripe_payment_method_id, brand, last4, exp_month, exp_year, cardholder_name, is_business_card, created_by_user_id, is_default, created_at)
VALUES
  ('4cc2f73d-f72d-49f2-a775-fc7bb8535df0', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', '90853d86-ebdc-4f39-a4ef-6ee83cb456ab', 'pm_seed_noor', 'visa', '4242', 9, 2028, 'Noor Haddad', false, '1fee216e-a637-4619-a90a-4ae03bb1ed8b', true, now() - interval '1080 hours'),
  ('ecd67083-b847-41d8-a097-dced44646772', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'dea1ee78-8b88-4353-a495-c33edbc899b9', 'pm_seed_theo', 'mastercard', '1881', 3, 2027, 'Theo Almeida', false, '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', true, now() - interval '1080 hours'),
  ('1c0d1f66-4869-4407-ace0-56302a56e5e9', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'a56c90b9-18ce-4b60-aac6-3b9f25e463c6', 'pm_seed_helia', 'amex', '0005', 11, 2027, 'Helia Finance Ltd', true, 'de29f2ce-0f36-4db5-a417-4edc88cedf83', true, now() - interval '1080 hours'),
  ('ef38d2c2-968a-4e03-a213-a72069aed091', 'business', '4cfa4f66-9aa2-496b-a93d-994caac019c1', '961d7515-cb55-44bc-a6c5-f0ffd3d32c6e', 'pm_seed_atlas', 'visa', '4444', 6, 2029, 'Atlas Labs Inc.', true, '292e1827-f189-4f34-ab35-27c9f0320926', true, now() - interval '1080 hours'),
  ('e671e61c-a03a-442d-a730-b7f667fef6ff', 'user', '950d68d1-8777-4bbe-ae59-3343e3e7f858', '4f9d3f2b-4c42-467a-a45d-f669f8fef608', 'pm_seed_chloe', 'mastercard', '5556', 1, 2028, 'Chloe Winters', false, '950d68d1-8777-4bbe-ae59-3343e3e7f858', true, now() - interval '1080 hours'),
  ('31a0fe31-3c61-4592-a953-b01b3e124354', 'user', '45a4c6ae-d818-45fd-a62b-db44f1f69eab', '62f947aa-9837-4099-ad8b-03f870eeff3f', 'pm_seed_juno', 'visa', '4444', 4, 2027, 'Juno Park', false, '45a4c6ae-d818-45fd-a62b-db44f1f69eab', true, now() - interval '1080 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.payout_accounts (id, owner_type, owner_id, provider, account_id, status, created_at)
VALUES
  ('a0d54404-c3e0-4d2b-a245-12229a3b52b1', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 'stripe', 'acct_seed_marisdelacroix', 'verified', now() - interval '1200 hours'),
  ('8c1f9f55-5f9e-4254-ae5f-a3ab561c19d2', 'freelancer', 'bdff9d38-7124-4a49-af5d-c88eb4fe8b57', 'stripe', 'acct_seed_renkoda', 'verified', now() - interval '1200 hours'),
  ('68ffdb83-018b-44d0-aeca-6d0919fea3ee', 'freelancer', '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d', 'stripe', 'acct_seed_inesduarte', 'verified', now() - interval '1200 hours'),
  ('f072a532-2aab-47bb-a211-1c9809b52131', 'freelancer', 'c7173d3f-8b15-4876-afbf-499d17513a44', 'stripe', 'acct_seed_kwamemensah', 'verified', now() - interval '1200 hours'),
  ('c6c45fc1-7f02-4cfa-aea9-b60fe1b35700', 'freelancer', 'c859a726-490c-4f6d-a184-8984de3994d3', 'stripe', 'acct_seed_saoirsebyrne', 'verified', now() - interval '1200 hours'),
  ('4e9d3fad-47ad-4eb8-ac6c-e24b7488e18e', 'freelancer', '3fc3da04-549b-4239-aca3-fa82f713dbaf', 'stripe', 'acct_seed_lenamueller', 'verified', now() - interval '1200 hours'),
  ('3ce675cc-3fb1-4d87-a03c-3c16dd487241', 'freelancer', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 'stripe', 'acct_seed_tomaszwojcik', 'verified', now() - interval '1200 hours'),
  ('e3414895-6eb3-4cce-ad99-eb3ffa7127c0', 'freelancer', '0dd8da22-3fe7-4449-a6f6-df8cfd5ebfbb', 'stripe', 'acct_seed_aikotanaka', 'verified', now() - interval '1200 hours'),
  ('643c4e0f-b145-47e2-aa78-44610fbc9474', 'freelancer', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 'stripe', 'acct_seed_samuelnkemelu', 'verified', now() - interval '1200 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.payout_schedules (id, owner_type, owner_id, mode, destination_method_id, threshold_cents, currency, next_run_at, instant, active, created_by)
VALUES
  ('1773f0e6-cea0-461f-ad67-0a68325b4cd1', 'freelancer', '6ce1906f-caab-4708-a19e-df3d8960666e', 'scheduled_monthly', '5c730de3-b0c7-4610-a3e9-23894311560e', NULL, 'USD', now() + interval '288 hours', false, true, '6ce1906f-caab-4708-a19e-df3d8960666e'),
  ('d46cf34f-d3d3-4128-afce-fb2981f01372', 'freelancer', 'bdff9d38-7124-4a49-af5d-c88eb4fe8b57', 'manual', 'dea1bdac-db61-472f-a993-25026a17202d', NULL, 'USD', NULL, false, true, 'bdff9d38-7124-4a49-af5d-c88eb4fe8b57'),
  ('c1a0f055-963f-43dc-a9f2-fc5f423a8a0e', 'freelancer', '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d', 'manual', '1de25004-5b13-4c9d-ac01-d45e6d6df097', NULL, 'USD', NULL, false, true, '9e4c0d6c-1b26-48ff-ae0f-1202ebcf5a3d'),
  ('c3a84c7c-2637-404f-a366-91561d1b84d1', 'freelancer', 'c7173d3f-8b15-4876-afbf-499d17513a44', 'threshold', 'b4c0c286-66b5-4471-a1c7-1594921f969f', 250000, 'USD', NULL, false, true, 'c7173d3f-8b15-4876-afbf-499d17513a44'),
  ('aa5356eb-1fcc-43b6-a8a8-92cd242f0d20', 'freelancer', 'c859a726-490c-4f6d-a184-8984de3994d3', 'manual', '6cf3eae9-b6c0-45ce-a670-deb71ef4ef54', NULL, 'USD', NULL, false, true, 'c859a726-490c-4f6d-a184-8984de3994d3'),
  ('82f981a7-2ac0-4814-ae86-fb19b868af2e', 'freelancer', '3fc3da04-549b-4239-aca3-fa82f713dbaf', 'manual', '5c7b8f2b-a964-4c8e-a9e1-94d1762541a4', NULL, 'USD', NULL, false, true, '3fc3da04-549b-4239-aca3-fa82f713dbaf'),
  ('f85af18a-d6d5-4c6b-a368-b5a0c05aec61', 'freelancer', '2e4274fb-e76b-4640-ad31-c66d7fbea842', 'manual', '16118033-84bc-42ee-aaa0-4e910d84d1bc', NULL, 'USD', NULL, false, true, '2e4274fb-e76b-4640-ad31-c66d7fbea842'),
  ('d9024023-0784-4df2-af4f-f8a922ab7ae0', 'freelancer', '0dd8da22-3fe7-4449-a6f6-df8cfd5ebfbb', 'manual', 'd2094e6d-fdba-4e50-a37d-393f52c05682', NULL, 'USD', NULL, false, true, '0dd8da22-3fe7-4449-a6f6-df8cfd5ebfbb'),
  ('694a5e55-b64e-46f6-a3fd-645323618b14', 'freelancer', '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd', 'manual', 'c4be712c-a06e-467d-a8ed-307a3976768b', NULL, 'USD', NULL, false, true, '5b4f5d46-9d9a-4973-a8fd-bfa0b88e72cd')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.payouts (id, wallet_id, destination_method_id, amount_cents, currency, status, instant, provider, provider_ref, transaction_id, initiated_at, settled_at)
VALUES
  ('e46db340-f314-4e0b-a996-cf7257a6ce6d', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', '5c730de3-b0c7-4610-a3e9-23894311560e', 900000, 'USD', 'paid', false, 'stripe', 'po_seed_maris_10', '0aedad8b-416d-429e-a687-0fe90d272754', now() - interval '240 hours', now() - interval '192 hours'),
  ('4a4879d7-39c1-4884-a6db-9c45bc05602a', 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 'b4c0c286-66b5-4471-a1c7-1594921f969f', 500000, 'USD', 'paid', false, 'stripe', 'po_seed_kwame_16', '35c51693-57bc-448a-ad0f-cb1109646fd8', now() - interval '384 hours', now() - interval '336 hours'),
  ('370d8eb4-a641-4cc9-af7f-23565dee150b', '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', '16118033-84bc-42ee-aaa0-4e910d84d1bc', 300000, 'USD', 'paid', false, 'stripe', 'po_seed_tomasz_14', '0616346b-29c4-438e-a9e5-97d919e89d34', now() - interval '336 hours', now() - interval '288 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.orders (id, reference, status, placed_at, owner_type, owner_id, currency, subtotal_minor, creator_discount_minor, platform_fee_minor, platform_fee_bp, platform_fee_mode, total_minor, charged_minor, payment_provider, payment_method_label, saved_card_id, idempotency_key, created_at)
VALUES
  ('c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', 'PJ-2026-1001', 'confirmed', now() - interval '600 hours', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'USD', 12000, 0, 600, 500, 'seller_deducted', 12000, 12000, 'stripe', 'visa •••• 4242', '4cc2f73d-f72d-49f2-a775-fc7bb8535df0', 'seed:o1', now() - interval '600 hours'),
  ('c6b2f0ee-2459-4917-a5bd-1700282f2729', 'PJ-2026-1002', 'confirmed', now() - interval '288 hours', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'USD', 7800, 0, 390, 500, 'seller_deducted', 7800, 7800, 'stripe', 'mastercard •••• 1881', 'ecd67083-b847-41d8-a097-dced44646772', 'seed:o2', now() - interval '288 hours'),
  ('c7b2f281-2359-4784-a6bd-1893272f2596', 'PJ-2026-1003', 'confirmed', now() - interval '792 hours', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'USD', 10300, 0, 515, 500, 'seller_deducted', 10300, 10300, 'stripe', 'Helia Finance vault', NULL, 'seed:o3', now() - interval '792 hours'),
  ('c8b2f414-2259-45f1-abbd-20722a2f2a4f', 'PJ-2026-1004', 'confirmed', now() - interval '96 hours', 'user', '950d68d1-8777-4bbe-ae59-3343e3e7f858', 'USD', 2400, 0, 120, 500, 'seller_deducted', 2400, 2400, 'stripe', 'mastercard •••• 5556', 'e671e61c-a03a-442d-a730-b7f667fef6ff', 'seed:o4', now() - interval '96 hours'),
  ('c9b2f5a7-2159-445e-acbd-2205292f28bc', 'PJ-2026-1005', 'refunded', now() - interval '1440 hours', 'user', '45a4c6ae-d818-45fd-a62b-db44f1f69eab', 'USD', 3800, 0, 190, 500, 'seller_deducted', 3800, 3800, 'stripe', 'visa •••• 4444', '31a0fe31-3c61-4592-a953-b01b3e124354', 'seed:o5', now() - interval '1440 hours'),
  ('cab2f73a-2059-42cb-a9bd-1d4c2c2f2d75', 'PJ-2026-1006', 'confirmed', now() - interval '1680 hours', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'USD', 190000, 0, 0, 500, 'seller_deducted', 190000, 190000, 'stripe', 'mastercard •••• 1881', 'ecd67083-b847-41d8-a097-dced44646772', 'seed:o6', now() - interval '1680 hours'),
  ('cbb2f8cd-1f59-4138-aabd-1edf2b2f2be2', 'PJ-2026-1007', 'confirmed', now() - interval '1080 hours', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'USD', 240000, 0, 0, 500, 'seller_deducted', 240000, 240000, 'stripe', 'visa •••• 4242', '4cc2f73d-f72d-49f2-a775-fc7bb8535df0', 'seed:o7', now() - interval '1080 hours'),
  ('bcb2e130-1e59-4fa5-afbd-26be2e2f309b', 'PJ-2026-1008', 'confirmed', now() - interval '72 hours', 'user', '950d68d1-8777-4bbe-ae59-3343e3e7f858', 'USD', 18000, 0, 0, 500, 'seller_deducted', 18000, 18000, 'stripe', 'mastercard •••• 5556', 'e671e61c-a03a-442d-a730-b7f667fef6ff', 'seed:o8', now() - interval '72 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.order_lines (id, order_id, item_type, item_id, title, subtitle, quantity, line_total_minor, currency, fulfilment, download_name, download_bytes, download_format, licence, scheduled_at, timezone, duration_minutes, conferencing_provider, platform_fee_bp, platform_fee_minor, position)
VALUES
  ('c77a13ff-2426-434e-a7f5-119d71d0f854', 'c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', 'digital_product', 'bf28e02f-9294-49b2-a2b4-43cdb3cfe348', 'Editorial type system', 'Instant download', 1, 12000, 'USD', 'download', 'pr-editorial-type-system.zip', 18400000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 600, 0),
  ('9ee972f3-4d66-41c8-a41d-614d53220442', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 'digital_product', 'c5e28496-b309-40fd-a25b-2a2c507012a3', 'Notion ops suite', 'Instant download', 1, 2900, 'USD', 'download', 'pr-notion-ops-suite.zip', 18400000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 145, 0),
  ('4ee46311-2c97-446c-adb9-36cb027a3786', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 'digital_product', '75f0ec2a-da94-4f9b-a36c-1b2044191021', 'Motion primitives', 'Instant download', 1, 4900, 'USD', 'download', 'pr-motion-primitives.zip', 20500000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 245, 1),
  ('86de2250-ed65-466f-afc9-dec2ef513349', 'c7b2f281-2359-4784-a6bd-1893272f2596', 'digital_product', '60842026-267e-4fb1-ab6f-776cd8f6585f', 'Dashboard blocks', 'Instant download', 1, 6500, 'USD', 'download', 'pr-dashboard-blocks.zip', 18400000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 325, 0),
  ('8f4e296f-fb45-41ba-ac09-1985327e6070', 'c7b2f281-2359-4784-a6bd-1893272f2596', 'digital_product', 'd537bef9-ec2c-4b98-a9ad-481b8352748a', 'Iconography set — 640', 'Instant download', 1, 3800, 'USD', 'download', 'pr-iconography-set.zip', 20500000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 190, 1),
  ('770c8aa5-ee34-428e-abc6-2bf392c02944', 'c8b2f414-2259-45f1-abbd-20722a2f2a4f', 'digital_product', 'c31e9aa2-a1ea-4495-a471-7598b963bb23', 'Grain — Lightroom pack', 'Instant download', 1, 2400, 'USD', 'download', 'pr-grain-lightroom-pack.zip', 18400000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 120, 0),
  ('c51e3545-b216-47c8-ae5e-17afac1b7a02', 'c9b2f5a7-2159-445e-acbd-2205292f28bc', 'digital_product', 'd537bef9-ec2c-4b98-a9ad-481b8352748a', 'Iconography set — 640', 'Instant download', 1, 3800, 'USD', 'download', 'pr-iconography-set.zip', 18400000, 'zip', 'standard', NULL, NULL, NULL, NULL, 500, 190, 0),
  ('7b67221e-eddb-4b17-af8f-28f4bbd5b1b5', 'cab2f73a-2059-42cb-a9bd-1d4c2c2f2d75', 'single_service_task', '7b1b3f95-50bb-4b14-a1fa-457bd622993a', 'Packaging art direction', '7-day delivery', 1, 190000, 'USD', 'engagement', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 0),
  ('1f0d052c-349b-4cb7-aaea-d06228463005', 'cbb2f8cd-1f59-4138-aabd-1edf2b2f2be2', 'one_off_service', '56b1183a-92e4-4f4d-a30e-1e983a201c6b', 'Landing page in a week', '5-day delivery', 1, 240000, 'USD', 'engagement', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, 0, 0),
  ('d6f84d3b-73e4-47b4-abcb-c35df01ae22e', 'bcb2e130-1e59-4fa5-afbd-26be2e2f309b', 'service_session', 'eaff7484-81fb-46d3-adb1-42da56453eb9', 'Live portfolio review', '60-minute session', 1, 18000, 'USD', 'session', NULL, NULL, NULL, NULL, ((date_trunc('week', now() AT TIME ZONE 'Europe/Dublin') + interval '9 days' + interval '600 minutes') AT TIME ZONE 'Europe/Dublin'), 'Europe/London', 60, 'zoom', NULL, 0, 0)
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.inbound_payments (id, purpose, wallet_id, amount_cents, currency, amount_received_cents, status, provider, provider_ref, idempotency_key, transaction_id, livemode, created_by, checkout, order_id, refunded_cents, created_at, updated_at, succeeded_at)
VALUES
  ('78e58474-c70d-423b-a5c1-6a0251286f69', 'wallet_topup', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 2500000, 'USD', 2500000, 'succeeded', 'stripe', 'pi_seed_topup_helia_opening', 'seed:topup:helia:opening', '41163ca4-0772-4bc3-a0bb-a352e7ed9331', false, 'de29f2ce-0f36-4db5-a417-4edc88cedf83', NULL, NULL, 0, now() - interval '6240 hours', now() - interval '6240 hours', now() - interval '6240 hours'),
  ('fb78ba68-8dea-4113-ab0d-ba72af7c005d', 'wallet_topup', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 2500000, 'USD', 2500000, 'succeeded', 'stripe', 'pi_seed_topup_atlas_opening', 'seed:topup:atlas:opening', 'a1d341ec-b611-40cf-a49f-46360578a851', false, '292e1827-f189-4f34-ab35-27c9f0320926', NULL, NULL, 0, now() - interval '5760 hours', now() - interval '5760 hours', now() - interval '5760 hours'),
  ('81ebbb67-9b07-4d84-ac41-de21fe6cd6fe', 'wallet_topup', 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 500000, 'USD', 500000, 'succeeded', 'stripe', 'pi_seed_topup_noor_28', 'seed:topup:noor:28', 'ff3aba26-2dab-40c1-a2e5-160483337ff7', false, '1fee216e-a637-4619-a90a-4ae03bb1ed8b', NULL, NULL, 0, now() - interval '672 hours', now() - interval '672 hours', now() - interval '672 hours'),
  ('57d46ca1-a3fc-448a-a01a-1a8b1a9047a4', 'wallet_topup', 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 250000, 'USD', 250000, 'succeeded', 'stripe', 'pi_seed_topup_theo_15', 'seed:topup:theo:15', '7ab95137-c573-4c68-a11d-578d1c66097e', false, '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', NULL, NULL, 0, now() - interval '360 hours', now() - interval '360 hours', now() - interval '360 hours'),
  ('35212b45-93b9-4042-a1f6-5f27505a6c3c', 'wallet_topup', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 20000, 'USD', 20000, 'succeeded', 'stripe', 'pi_seed_topup_juno_62', 'seed:topup:juno:62', '05d48f19-dcd0-4c2a-a614-190731545320', false, '45a4c6ae-d818-45fd-a62b-db44f1f69eab', NULL, NULL, 0, now() - interval '1488 hours', now() - interval '1488 hours', now() - interval '1488 hours'),
  ('82b21335-202f-414e-a486-9193d7ebc594', 'wallet_topup', '30eed7c0-2d2d-4655-a10a-47d2e9955427', 5000, 'USD', 5000, 'succeeded', 'stripe', 'pi_seed_topup_chloe_5', 'seed:topup:chloe:5', 'e8ad4164-f35f-464b-ab37-ac36e4c56005', false, '950d68d1-8777-4bbe-ae59-3343e3e7f858', NULL, NULL, 0, now() - interval '120 hours', now() - interval '120 hours', now() - interval '120 hours'),
  ('9b50df70-e20c-4521-aa50-e57ed561ff17', 'wallet_topup', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 6000000, 'USD', 6000000, 'succeeded', 'stripe', 'pi_seed_topup_atlas_44', 'seed:topup:atlas:44', 'e62c8f52-5e0c-47ed-a74a-7e6c30506447', false, '292e1827-f189-4f34-ab35-27c9f0320926', NULL, NULL, 0, now() - interval '1056 hours', now() - interval '1056 hours', now() - interval '1056 hours'),
  ('a6aadcdf-e4b3-482a-a597-0855e9142ca0', 'wallet_topup', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 6000000, 'USD', 6000000, 'succeeded', 'stripe', 'pi_seed_topup_helia_30', 'seed:topup:helia:30', '378e5b1b-68cf-4f80-af9b-074d730c33fa', false, 'de29f2ce-0f36-4db5-a417-4edc88cedf83', NULL, NULL, 0, now() - interval '720 hours', now() - interval '720 hours', now() - interval '720 hours'),
  ('d856c8b1-c669-4068-ad4e-d1db86a73bba', 'wallet_topup', 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 12000, 'USD', 12000, 'succeeded', 'stripe', 'pi_seed_order_o1', 'seed:order:o1', '2b760fbf-ea82-4eb8-a4fa-fe8965f22c72', false, '1fee216e-a637-4619-a90a-4ae03bb1ed8b', '{"currency":"USD","order_key":"seed:o1"}'::jsonb, 'c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', 0, now() - interval '600 hours', now() - interval '600 hours', now() - interval '600 hours'),
  ('d556c3f8-c969-4521-ae4e-d36e85a73a27', 'wallet_topup', 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 7800, 'USD', 7800, 'succeeded', 'stripe', 'pi_seed_order_o2', 'seed:order:o2', '28783a2c-a935-4043-aa7d-91ee38239ab5', false, '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', '{"currency":"USD","order_key":"seed:o2"}'::jsonb, 'c6b2f0ee-2459-4917-a5bd-1700282f2729', 0, now() - interval '288 hours', now() - interval '288 hours', now() - interval '288 hours'),
  ('db56cd6a-cb69-4847-a04e-d69483a73701', 'wallet_topup', '30eed7c0-2d2d-4655-a10a-47d2e9955427', 2400, 'USD', 2400, 'succeeded', 'stripe', 'pi_seed_order_o4', 'seed:order:o4', '5554f0c7-ff06-4a4c-a5b5-0389e50c0c4e', false, '950d68d1-8777-4bbe-ae59-3343e3e7f858', '{"currency":"USD","order_key":"seed:o4"}'::jsonb, 'c8b2f414-2259-45f1-abbd-20722a2f2a4f', 0, now() - interval '96 hours', now() - interval '96 hours', now() - interval '96 hours'),
  ('dc56cefd-ca69-46b4-a14e-d82782a7356e', 'wallet_topup', '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 3800, 'USD', 3800, 'succeeded', 'stripe', 'pi_seed_order_o5', 'seed:order:o5', '48fe44e2-4456-4f59-ab49-5228fa6b541f', false, '45a4c6ae-d818-45fd-a62b-db44f1f69eab', '{"currency":"USD","order_key":"seed:o5"}'::jsonb, 'c9b2f5a7-2159-445e-acbd-2205292f28bc', 3800, now() - interval '1440 hours', now() - interval '1440 hours', now() - interval '1440 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.pending_releases (id, order_id, wallet_id, reason, amount_cents, currency, released_at, available_at, state, created_at)
VALUES
  ('2c9b413d-1c9e-4828-ae77-43db6769826e', 'c8b2f414-2259-45f1-abbd-20722a2f2a4f', '046c1c0c-b930-458d-a6a3-18c6786538d7', 'product_sale', 2280, 'USD', now() - interval '96 hours', now() - interval '96 hours' + interval '7 days', 'pending', now() - interval '96 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.invoices (id, project_stage_id, issue_to_business_id, issue_from_profile, invoice_type, amount_cents, subtotal_cents, platform_fee_cents, tax_cents, total_cents, currency, status, due_date, paid_at, created_at)
VALUES
  ('73f46226-fcb1-4249-a11d-7e001310712b', 'faa19a6c-a1b2-4453-a0a6-bf02a933dd81', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', '6ce1906f-caab-4708-a19e-df3d8960666e', 'per_stage', 800000, 800000, 0, 0, 800000, 'USD', 'issued', now() + interval '576 hours', NULL, now() - interval '144 hours'),
  ('11e36955-48f1-4158-aafd-5fdf0f2bdc82', '2a5614e5-7032-4b5c-a46f-12ebe434fde2', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 'per_stage', 1500000, 1500000, 75000, 0, 1500000, 'USD', 'paid', now() + interval '-240 hours', now() - interval '480 hours', now() - interval '960 hours'),
  ('0ee3649c-4bf1-4611-abfd-61720e2bdaef', '2a5614e5-7032-4b5c-a46f-12ebe434fde2', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 'per_stage', 1500000, 1500000, 75000, 0, 1500000, 'USD', 'paid', now() + interval '-192 hours', now() - interval '528 hours', now() - interval '912 hours'),
  ('0fe3662f-4af1-447e-acfd-63050d2bd95c', '2756102c-7332-4015-a56f-147ee334fc4f', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 'per_stage', 2250000, 2250000, 0, 0, 2250000, 'USD', 'issued', now() + interval '504 hours', NULL, now() - interval '216 hours'),
  ('0ce36176-4df1-4937-a5fd-58000c2bd7c9', '2756102c-7332-4015-a56f-147ee334fc4f', '4cfa4f66-9aa2-496b-a93d-994caac019c1', 'edc2d943-8062-426a-a6f2-29fdc6b4363c', 'per_stage', 2250000, 2250000, 0, 0, 2250000, 'USD', 'issued', now() + interval '432 hours', NULL, now() - interval '288 hours'),
  ('540a3f73-c59c-47f6-adee-ebe5ab1c5970', '1df76187-f9b7-4c96-abc4-cd4dc4f456b4', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3', 'per_stage', 3200000, 3200000, 0, 0, 3200000, 'USD', 'issued', now() + interval '456 hours', NULL, now() - interval '264 hours'),
  ('67a7321e-de0d-462f-afb5-64dc5c63dc85', '8ca74d22-728b-47ff-a528-acf449954ed9', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', '6ce1906f-caab-4708-a19e-df3d8960666e', 'per_stage', 1400000, 1400000, 70000, 0, 1400000, 'USD', 'paid', now() + interval '48 hours', now() - interval '360 hours', now() - interval '672 hours'),
  ('66a7308b-df0d-47c2-a2b5-69955963d7cc', '8ba74b8f-738b-4992-a828-b1ad46954a20', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', '6ce1906f-caab-4708-a19e-df3d8960666e', 'per_stage', 2200000, 2200000, 0, 0, 2200000, 'USD', 'issued', now() + interval '528 hours', NULL, now() - interval '192 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.invoice_line_items (id, invoice_id, ref_type, ref_id, description, amount_cents, currency)
VALUES
  ('c03f8341-f323-40cc-a599-fdcf3d9b8ad2', '73f46226-fcb1-4249-a11d-7e001310712b', 'escrow', 'd4e6f3c4-8a98-4bf1-a851-bea6553126b3', 'Stakeholder interviews and research synthesis — Discovery and research', 800000, 'USD'),
  ('3a6d0404-2453-413d-a7b9-c63eeabb4f67', '11e36955-48f1-4158-aafd-5fdf0f2bdc82', 'escrow', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 'Ingestion pipeline and warehouse schema — Data model and ingestion', 1500000, 'USD'),
  ('4cbc2801-dd49-4956-a129-e227b1f58d24', '11e36955-48f1-4158-aafd-5fdf0f2bdc82', 'platform_fee', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 'Platform fee (5%) — deducted from the payee', -75000, 'USD'),
  ('ea2b4f9c-4470-4739-a67c-9e1a2e6283af', '0ee3649c-4bf1-4611-abfd-61720e2bdaef', 'escrow', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 'Event taxonomy and warehouse model — Data model and ingestion', 1500000, 'USD'),
  ('33853f19-b6cb-4eea-a590-decbcd0bc24c', '0ee3649c-4bf1-4611-abfd-61720e2bdaef', 'platform_fee', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 'Platform fee (5%) — deducted from the payee', -75000, 'USD'),
  ('be77f3cf-23e2-4462-a8de-67e105aed50c', '0fe3662f-4af1-447e-acfd-63050d2bd95c', 'escrow', '7cb54091-7a35-43d6-a9ea-ffaf2785e634', 'Realtime dashboard shell — Dashboard build', 2250000, 'USD'),
  ('d3b027e6-6640-4ab3-a51c-3c7c6483c521', '0ce36176-4df1-4937-a5fd-58000c2bd7c9', 'escrow', '7db54224-7d35-488f-a6ea-faf62685e4a1', 'Mobile companion screens — Dashboard build', 2250000, 'USD'),
  ('27c24d32-2934-4b03-abef-d4b4c801ba5d', '540a3f73-c59c-47f6-adee-ebe5ab1c5970', 'escrow', 'f4b59a61-5919-471e-a302-dcf3d93812d8', 'Verdant brand refresh — full delivery — Brand refresh delivery', 3200000, 'USD'),
  ('312747d5-3616-4b18-aa51-5c7b5c03116e', '67a7321e-de0d-462f-afb5-64dc5c63dc85', 'escrow', '2be31aa8-1878-4317-a6c0-339e4810b70d', 'Token architecture and theming — Tokens and foundations', 1400000, 'USD'),
  ('2e8d1f0e-1b31-473d-a763-e5d04415da57', '67a7321e-de0d-462f-afb5-64dc5c63dc85', 'platform_fee', '2be31aa8-1878-4317-a6c0-339e4810b70d', 'Platform fee (5%) — deducted from the payee', -70000, 'USD'),
  ('5ef78e48-82c9-4b09-a88c-4082b75ba803', '66a7308b-df0d-47c2-a2b5-69955963d7cc', 'escrow', '2ee31f61-1978-44aa-a5c0-320b4510b254', 'Button, field and layout primitives — Core components', 2200000, 'USD')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.promo_codes (id, code, label, kind, value_bp, value_minor, currency, starts_at, expires_at, max_redemptions, redemption_count, deactivated_at)
VALUES
  ('ff9bb60f-5c9a-4716-aca7-f3991373bd98', 'WELCOME10', 'WELCOME10 · 10% off', 'percent', 1000, NULL, NULL, NULL, NULL, NULL, 0, NULL),
  ('14a6ae82-1dd1-4ec5-ad04-bca80a1243fb', 'STUDIO20', 'STUDIO20 · $20 off', 'flat', NULL, 2000, 'USD', now() - interval '480 hours', now() + interval '960 hours', NULL, 0, NULL),
  ('570dc14d-dc7b-4c7a-a565-ff8f5edeccd4', 'SPRING15', 'SPRING15 · 15% off', 'percent', 1500, NULL, NULL, now() - interval '2880 hours', now() - interval '720 hours', NULL, 0, NULL),
  ('c7d0b413-3225-4e34-a261-9cb9e4c99472', 'FOUNDERS50', 'FOUNDERS50 · 50% off for our first fifty buyers', 'percent', 5000, NULL, NULL, now() - interval '4800 hours', NULL, 50, 50, NULL),
  ('fe0bc05f-c1dc-4b62-ac1e-aae9c3ddb33c', 'BETA5', 'BETA5 · $5 off', 'flat', NULL, 500, 'USD', now() - interval '7200 hours', NULL, NULL, 0, now() - interval '2160 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.baskets (id, owner_type, owner_id, name, is_default, promo_code)
VALUES
  ('1f76aaed-6fb2-4d22-a33b-f4cb8a6141f0', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'Main Basket', true, NULL),
  ('e472d4f3-d09e-4848-a0a8-b53d16724b72', 'user', '2bdebf14-f7dc-40af-acd8-fe22cb9916fd', 'Main Basket', true, 'WELCOME10'),
  ('55ed9bd6-ec5d-4937-a473-6140d634d1e9', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'Main Basket', true, NULL)
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.basket_items (id, basket_id, item_type, item_id, title, subtitle, unit_price_minor, currency, quantity, saved_for_later, position, scheduled_at, timezone, seats, destination_email, created_at)
VALUES
  ('a9fcc283-fa18-4bdc-a013-23c55a2917be', '1f76aaed-6fb2-4d22-a33b-f4cb8a6141f0', 'digital_product', 'ab9f2cc0-769d-4eed-a8ba-6c4ed741b3e3', '3D product scenes', 'Instant download', 9500, 'USD', 1, false, 0, NULL, NULL, NULL, 'noor@projective.dev', now() - interval '24 hours'),
  ('37ba09f9-c609-4d90-a91f-72079cf3ab3e', '1f76aaed-6fb2-4d22-a33b-f4cb8a6141f0', 'service_session', 'eaff7484-81fb-46d3-adb1-42da56453eb9', 'Live portfolio review', '60-minute session', 18000, 'USD', 1, false, 1, ((date_trunc('week', now() AT TIME ZONE 'Asia/Dubai') + interval '8 days' + interval '900 minutes') AT TIME ZONE 'Asia/Dubai'), 'Asia/Dubai', NULL, NULL, now() - interval '48 hours'),
  ('449fa1ab-6a10-4f96-ae00-7d01ce18ca8c', '1f76aaed-6fb2-4d22-a33b-f4cb8a6141f0', 'one_off_service', '56b1183a-92e4-4f4d-a30e-1e983a201c6b', 'Landing page in a week', 'One-off service', 240000, 'USD', 1, true, 2, NULL, NULL, NULL, NULL, now() - interval '72 hours'),
  ('52c36e0d-5c59-4fc4-a2eb-841b6b117b02', 'e472d4f3-d09e-4848-a0a8-b53d16724b72', 'digital_product', 'c31e9aa2-a1ea-4495-a471-7598b963bb23', 'Grain — Lightroom pack', 'Instant download', 2400, 'USD', 1, false, 0, NULL, NULL, NULL, 'theo@projective.dev', now() - interval '24 hours'),
  ('b0b924f9-b493-4e78-aefe-bb476f94b206', 'e472d4f3-d09e-4848-a0a8-b53d16724b72', 'digital_product', '60842026-267e-4fb1-ab6f-776cd8f6585f', 'Dashboard blocks', 'Instant download', 6500, 'USD', 1, false, 1, NULL, NULL, NULL, 'theo@projective.dev', now() - interval '48 hours'),
  ('675206df-33f5-45f6-ad7e-cd516acf5ec0', '55ed9bd6-ec5d-4937-a473-6140d634d1e9', 'single_service_task', '7b1b3f95-50bb-4b14-a1fa-457bd622993a', 'Packaging art direction', 'Direct deliverable', 190000, 'USD', 1, false, 0, NULL, NULL, NULL, NULL, now() - interval '24 hours'),
  ('4b300591-0b9d-4d98-a813-afab948909ca', '55ed9bd6-ec5d-4937-a473-6140d634d1e9', 'course_group_session', '40d68e27-474f-4b56-a37e-1605cbc3fdb4', 'Design systems workshop', '3 seats · group session', 27000, 'USD', 1, false, 1, ((date_trunc('week', now() AT TIME ZONE 'Europe/London') + interval '17 days' + interval '840 minutes') AT TIME ZONE 'Europe/London'), 'Europe/London', 3, NULL, now() - interval '48 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.buyer_details (id, context_id, context_kind, owner_type, owner_id, delivery_first_name, delivery_last_name, delivery_email, personal_name, personal_phone, personal_email, personal_address_line_1, personal_address_city, personal_address_state, personal_address_postcode, personal_address_country, business_company_name, business_registration_number, business_tax_id, business_corporate_email, business_phone, business_address_line_1, business_address_city, business_address_state, business_address_postcode, business_address_country, created_at, updated_at)
VALUES
  ('cd65b30f-a324-46d6-a6fe-b14515f77b7c', 'personal', 'personal', 'user', '1fee216e-a637-4619-a90a-4ae03bb1ed8b', 'Noor', 'Haddad', 'noor@projective.dev', 'Noor Haddad', '+971 50 123 4567', 'noor@projective.dev', 'Villa 12, Al Wasl Road', 'Dubai', NULL, '00000', 'United Arab Emirates', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, now() - interval '72 hours', now() - interval '72 hours'),
  ('7be54cc4-8176-4b7b-a85f-ed3e0af71785', 'business:edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'business', 'business', 'edb582e0-25d2-48a3-a0db-4a96f1d1a8d1', 'Hannah', 'Cole', 'hannahcole@projective.dev', '', '', NULL, NULL, NULL, NULL, NULL, NULL, 'Helia Finance Ltd', '13572468', 'GB 284 3715 62', 'accounts@heliafinance.dev', '+44 20 7946 0321', '41 Old Street', 'London', NULL, 'EC1V 9AE', 'United Kingdom', now() - interval '72 hours', now() - interval '72 hours')
ON CONFLICT (owner_type, owner_id, context_id) DO NOTHING;

INSERT INTO finance.subscriptions (id, profile_id, subject_type, subject_id, plan_id, state, billing_interval, current_period_start, current_period_end, price_cents, currency, provider_ref, started_at)
VALUES
  ('c30854cd-1a03-49f2-ad62-dfb784b244ec', '6ce1906f-caab-4708-a19e-df3d8960666e', 'user', '6ce1906f-caab-4708-a19e-df3d8960666e', (SELECT id FROM finance.plans WHERE code = 'individual_pro'), 'active', 'monthly', now() - interval '432 hours', now() + interval '288 hours', 1299, 'GBP', 'sub_seed_marisdelacroix', now() - interval '4800 hours'),
  ('89a079d0-7258-44dd-a4fc-287241337697', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3', 'team', '213dc9f8-3ad7-4f35-ac4b-baa674bf48b3', (SELECT id FROM finance.plans WHERE code = 'team_pro'), 'active', 'monthly', now() - interval '216 hours', now() + interval '504 hours', 2900, 'GBP', 'sub_seed_ateliernova', now() - interval '8880 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.spending_limits (id, wallet_id, member_user_id, cap_cents, per_transaction_cents, period_interval, spent_cents, resets_at)
VALUES
  ('bcd903dc-049a-43a7-a6da-53b6b500c641', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', '35ce4987-15b3-4c38-a438-2bb9c35df15a', 2500000, 1000000, 'monthly', 800000, now() + interval '216 hours')
ON CONFLICT (wallet_id, member_user_id) DO NOTHING;

INSERT INTO finance.spend_approvals (id, wallet_id, requested_by, amount_cents, currency, reason, ref_table, ref_id, status, approver_user_id, decided_at, expires_at, created_at)
VALUES
  ('8ea0bfc1-4e4b-4adc-ac60-07879e1f86aa', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', '35ce4987-15b3-4c38-a438-2bb9c35df15a', 1600000, 'USD', 'Fund UX and flows on Helia wallet redesign once Juno accepts', 'project_stages', 'fda19f25-a2b2-45e6-afa6-bd6fa633d8c8', 'pending', NULL, NULL, now() + interval '144 hours', now() - interval '24 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.income_smoothing (id, user_id, enrolled, target_monthly_cents, currency, fee_bp, eligibility_met, enrolled_at)
VALUES
  ('99aee5de-473f-4f1f-a179-554c414a7075', '6ce1906f-caab-4708-a19e-df3d8960666e', true, 600000, 'USD', 50, true, now() - interval '1440 hours'),
  ('88fcd6e1-e587-4448-ab2b-b43feb773006', 'c7173d3f-8b15-4876-afbf-499d17513a44', false, NULL, 'USD', 50, true, NULL)
ON CONFLICT (user_id, currency) DO NOTHING;

INSERT INTO finance.wallet_pots (id, wallet_id, purpose, name, balance_cents, currency, auto_allocate_bp, goal_cents)
VALUES
  ('e93b5f11-00fd-44b2-a8d3-896b850e2dec', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'tax', 'Tax set-aside', 180000, 'USD', 2000, NULL),
  ('a05f0ed7-46b7-4486-a79a-36952ceca9a4', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'goal', 'New display', 45000, 'USD', 500, 150000)
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.pot_movements (id, pot_id, wallet_id, direction, amount_cents, currency, reason, balance_after_cents, actor_user_id)
VALUES
  ('3275fd9b-0c3b-4b78-aca0-e29dfed6d932', 'e93b5f11-00fd-44b2-a8d3-896b850e2dec', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'in', 180000, 'USD', 'move_in', 180000, '6ce1906f-caab-4708-a19e-df3d8960666e'),
  ('241cb67d-8b56-45ac-ab29-c5db7596392a', 'a05f0ed7-46b7-4486-a79a-36952ceca9a4', 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 'in', 45000, 'USD', 'move_in', 45000, '6ce1906f-caab-4708-a19e-df3d8960666e')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.ledger_audit (id, wallet_id, actor_user_id, action, amount_cents, currency, ref_table, ref_id, metadata, created_at)
VALUES
  ('6babfe7b-7ce0-4a9e-a722-e84174d68d9c', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'de29f2ce-0f36-4db5-a417-4edc88cedf83', 'add_funds', 2500000, 'USD', 'inbound_payments', '78e58474-c70d-423b-a5c1-6a0251286f69', '{"note":"Opening deposit"}'::jsonb, now() - interval '6240 hours'),
  ('e6acb1e6-e67c-4431-a46d-a4d456977227', '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 'de29f2ce-0f36-4db5-a417-4edc88cedf83', 'add_funds', 6000000, 'USD', 'inbound_payments', 'a6aadcdf-e4b3-482a-a597-0855e9142ca0', '{"note":"Q4 hiring budget"}'::jsonb, now() - interval '720 hours'),
  ('e8db83a1-440f-44dc-a94b-85bfd7b897da', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', '292e1827-f189-4f34-ab35-27c9f0320926', 'add_funds', 2500000, 'USD', 'inbound_payments', 'fb78ba68-8dea-4113-ab0d-ba72af7c005d', '{"note":"Opening deposit"}'::jsonb, now() - interval '5760 hours'),
  ('daec720d-ebf5-41da-a7b2-f1533bf63680', '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', '292e1827-f189-4f34-ab35-27c9f0320926', 'add_funds', 6000000, 'USD', 'inbound_payments', '9b50df70-e20c-4521-aa50-e57ed561ff17', '{"note":"Analytics platform build"}'::jsonb, now() - interval '1056 hours')
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.journal_accounts (id, code, currency, kind, system)
VALUES
  ('7eafed47-5a9d-4ef2-aa22-70c581acd790', 'connected_in_transit', 'USD', 'liability', true),
  ('499dc677-89b1-4d9e-ab47-cebd1ea74e74', 'escrow_liability', 'USD', 'liability', true),
  ('fa4bfbdf-3a94-47b0-a33d-9b699ad19a92', 'fee_revenue', 'USD', 'revenue', true),
  ('4256d0f3-1b8c-4bcc-a34a-1235b0313cee', 'pending_liability', 'USD', 'liability', false),
  ('51246525-9ed4-4b78-a73d-089bea35562e', 'stripe_platform_cash', 'USD', 'asset', true),
  ('c0c4a801-3378-4940-a86b-978f73f8f09e', 'wallet_liability', 'USD', 'liability', false)
ON CONFLICT (code, currency) DO NOTHING;

INSERT INTO finance.journal_entries (id, occurred_at, source_kind, source_id, transaction_id, txid)
VALUES
  ('f92b6b0d-c995-4b6a-a0d5-df770ee6bf8c', now() - interval '6240 hours', 'inbound_payments', '78e58474-c70d-423b-a5c1-6a0251286f69', '41163ca4-0772-4bc3-a0bb-a352e7ed9331', -1),
  ('6a82ebb0-0f9d-439b-a9f5-ab1aab58df75', now() - interval '5760 hours', 'inbound_payments', 'fb78ba68-8dea-4113-ab0d-ba72af7c005d', 'a1d341ec-b611-40cf-a49f-46360578a851', -2),
  ('0a6e699b-19ec-4b12-a351-63c1f885ced0', now() - interval '1488 hours', 'inbound_payments', '35212b45-93b9-4042-a1f6-5f27505a6c3c', '05d48f19-dcd0-4c2a-a614-190731545320', -3),
  ('c299bb38-5786-4d9d-a801-974afc0c9d47', now() - interval '1440 hours', 'inbound_payments', 'dc56cefd-ca69-46b4-a14e-d82782a7356e', '48fe44e2-4456-4f59-ab49-5228fa6b541f', -4),
  ('89e2431d-b41d-4a78-a930-c29b9f4c3476', now() - interval '1440 hours', 'orders', 'c9b2f5a7-2159-445e-acbd-2205292f28bc', 'a265a804-47b4-4da9-a34d-31bec678fbbb', -5),
  ('3ca1370b-c589-495e-a9ff-42a972050844', now() - interval '1392 hours', 'inbound_payments', 'dc56cefd-ca69-46b4-a14e-d82782a7356e', '37ee8086-5088-4bcb-aa11-af047ddc8301', -6),
  ('1e0ddf0c-9ed0-4225-a564-15c6dac233b7', now() - interval '1056 hours', 'inbound_payments', '9b50df70-e20c-4521-aa50-e57ed561ff17', 'e62c8f52-5e0c-47ed-a74a-7e6c30506447', -7),
  ('810129e3-8908-4218-a911-50e91f255516', now() - interval '960 hours', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', '4e690dab-dc75-4cc6-aab8-ffcda5f155a8', -8),
  ('4bb9d9b3-0219-434c-a438-c2710ee566e2', now() - interval '912 hours', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', 'e59c020b-a032-4c02-aa29-2575ad293e74', -9),
  ('2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', now() - interval '792 hours', 'orders', 'c7b2f281-2359-4784-a6bd-1893272f2596', 'e6693a8f-bc2e-4b5e-a35b-dc0d1bbca5cc', -10),
  ('1cd5739d-c944-4d9c-a5a5-7dbb074c7c0a', now() - interval '720 hours', 'inbound_payments', 'a6aadcdf-e4b3-482a-a597-0855e9142ca0', '378e5b1b-68cf-4f80-af9b-074d730c33fa', -11),
  ('5de7e60d-643a-4d36-a1b3-4d8f43a8f268', now() - interval '672 hours', 'escrows', '2be31aa8-1878-4317-a6c0-339e4810b70d', '0ef967b9-b1cb-4394-a9a0-fb4f1fe3780a', -12),
  ('79a5d84d-cb39-4dfc-a41c-465f88f48c8e', now() - interval '672 hours', 'inbound_payments', '81ebbb67-9b07-4d84-ac41-de21fe6cd6fe', 'ff3aba26-2dab-40c1-a2e5-160483337ff7', -13),
  ('97164449-dbfc-4808-af36-5f876ed117b6', now() - interval '600 hours', 'inbound_payments', 'd856c8b1-c669-4068-ad4e-d1db86a73bba', '2b760fbf-ea82-4eb8-a4fa-fe8965f22c72', -14),
  ('a6c46770-b7bb-4d19-a637-70c219ffcc13', now() - interval '600 hours', 'orders', 'c5b2ef5b-2559-4aaa-a8bd-1bb9252f2270', '78f5f357-0868-4e56-a3fe-887da2d49834', -15),
  ('4bb79b1c-8e1c-4e47-a836-70f67ee855c9', now() - interval '528 hours', 'escrows', '7bb53efe-7b35-4569-a8ea-fe1c2885e7c7', '9878226a-efba-45e3-afea-1b40bfa54299', -16),
  ('8d05b9f5-8d17-42ee-ad20-61bf1b164440', now() - interval '480 hours', 'escrows', '7ab53d6b-7835-40b0-abeb-02d52985e95a', 'fe986231-e69a-4d0c-ab77-fed7a0f297a2', -17),
  ('531d2c7e-dd43-48c9-a6a1-421c1c8d8e3f', now() - interval '384 hours', 'payouts', '4a4879d7-39c1-4884-a6db-9c45bc05602a', '35c51693-57bc-448a-ad0f-cb1109646fd8', -18),
  ('60ea295d-e137-4066-a4ab-b3d350afc2a4', now() - interval '360 hours', 'escrows', '2be31aa8-1878-4317-a6c0-339e4810b70d', '590bc5e8-643d-4207-a720-95d607a540b5', -19),
  ('0359f263-8a21-45da-acf2-765175432750', now() - interval '360 hours', 'inbound_payments', '57d46ca1-a3fc-448a-a01a-1a8b1a9047a4', '7ab95137-c573-4c68-a11d-578d1c66097e', -20),
  ('4c354872-37a5-4fcd-ad63-ad5410e6ae87', now() - interval '336 hours', 'payouts', '370d8eb4-a641-4cc9-af7f-23565dee150b', '0616346b-29c4-438e-a9e5-97d919e89d34', -21),
  ('2eb8caff-b034-479c-abcd-6565fb0c9312', now() - interval '288 hours', 'escrows', '7db54224-7d35-488f-a6ea-faf62685e4a1', '39d91636-4cca-4cf7-a387-8fe093454a71', -22),
  ('279e4477-5dfe-440e-a4f0-a6a507ae5384', now() - interval '288 hours', 'inbound_payments', 'd556c3f8-c969-4521-ae4e-d36e85a73a27', '28783a2c-a935-4043-aa7d-91ee38239ab5', -23),
  ('3bb1772b-5db7-433a-a0cf-a6553acf38ec', now() - interval '288 hours', 'orders', 'c6b2f0ee-2459-4917-a5bd-1700282f2729', '41c0ea72-7ae6-48a7-a422-c7d04e1c8325', -24),
  ('c82ff413-b0e3-4d44-a198-5f4d80072396', now() - interval '264 hours', 'escrows', 'f4b59a61-5919-471e-a302-dcf3d93812d8', '9a0c919f-14f0-41e6-a15c-2a1d2923fb0c', -25),
  ('2fb54a10-33bc-46db-a69b-ede2da582185', now() - interval '240 hours', 'payouts', 'e46db340-f314-4e0b-a996-cf7257a6ce6d', '0aedad8b-416d-429e-a687-0fe90d272754', -26),
  ('3da97ff1-3ada-4a44-a554-e11b8e183456', now() - interval '216 hours', 'escrows', '7cb54091-7a35-43d6-a9ea-ffaf2785e634', '85766a04-2ee5-4b5b-a7ae-926a4ed07cc9', -27),
  ('4cab093a-0bd6-4747-a074-8230615bfda5', now() - interval '192 hours', 'escrows', '2ee31f61-1978-44aa-a5c0-320b4510b254', '023f1f97-b228-4138-af17-d0a9c9554d0a', -28),
  ('2e5121c1-ce8e-4f84-a6d2-deb397f8bdc6', now() - interval '144 hours', 'escrows', 'd4e6f3c4-8a98-4bf1-a851-bea6553126b3', '29d66bfc-94f2-4195-a73f-b12679bcfb6f', -29),
  ('629df341-c3cb-4672-a49c-aeff92ab14b0', now() - interval '120 hours', 'inbound_payments', '82b21335-202f-414e-a486-9193d7ebc594', 'e8ad4164-f35f-464b-ab37-ac36e4c56005', -30),
  ('7fd4438d-b272-4132-ab3e-58537bc44f50', now() - interval '96 hours', 'inbound_payments', 'db56cd6a-cb69-4847-a04e-d69483a73701', '5554f0c7-ff06-4a4c-a5b5-0389e50c0c4e', -31),
  ('bf9923ec-b67d-452b-a219-50d6629a49a5', now() - interval '96 hours', 'orders', 'c8b2f414-2259-45f1-abbd-20722a2f2a4f', 'c5ad7f57-65a5-4662-a2ec-3d91eadb173c', -32)
ON CONFLICT (id) DO NOTHING;

INSERT INTO finance.journal_lines (id, entry_id, account_id, wallet_id, debit_minor, credit_minor, created_at)
VALUES
  ('b0dba113-f199-43ea-ac8d-65113b53a7f0', 'f92b6b0d-c995-4b6a-a0d5-df770ee6bf8c', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 0, 2500000, now() - interval '6240 hours'),
  ('afdb9f80-f299-457d-ab8d-637e3c53a983', 'f92b6b0d-c995-4b6a-a0d5-df770ee6bf8c', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 2500000, 0, now() - interval '6240 hours'),
  ('43fb51d6-a5d9-4293-a1c4-75d4b3a295a9', '6a82ebb0-0f9d-439b-a9f5-ab1aab58df75', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 0, 2500000, now() - interval '5760 hours'),
  ('44fb5369-a4d9-4100-a2c4-7767b2a29416', '6a82ebb0-0f9d-439b-a9f5-ab1aab58df75', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 2500000, 0, now() - interval '5760 hours'),
  ('a15a8585-2a43-4456-a009-8f070531dcc8', '0a6e699b-19ec-4b12-a351-63c1f885ced0', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 0, 20000, now() - interval '1488 hours'),
  ('a05a83f2-2b43-45e9-af09-8d740631de5b', '0a6e699b-19ec-4b12-a351-63c1f885ced0', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 20000, 0, now() - interval '1488 hours'),
  ('0f93d2a6-c1d2-42f9-a2f9-299c5937bd7f', 'c299bb38-5786-4d9d-a801-974afc0c9d47', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 0, 3800, now() - interval '1440 hours'),
  ('1093d439-c0d2-4166-a3f9-2b2f5837bbec', 'c299bb38-5786-4d9d-a801-974afc0c9d47', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 3800, 0, now() - interval '1440 hours'),
  ('b6d5d8c3-51cf-4770-a943-b1b5f5504ab2', '89e2431d-b41d-4a78-a930-c29b9f4c3476', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 190, now() - interval '1440 hours'),
  ('b5d5d730-52cf-4903-a843-b022f6504c45', '89e2431d-b41d-4a78-a930-c29b9f4c3476', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 3610, now() - interval '1440 hours'),
  ('b8d5dbe9-53cf-4a96-a743-ae8ff350478c', '89e2431d-b41d-4a78-a930-c29b9f4c3476', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 3610, now() - interval '1440 hours'),
  ('b7d5da56-54cf-4c29-a643-acfcf450491f', '89e2431d-b41d-4a78-a930-c29b9f4c3476', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 3610, 0, now() - interval '1440 hours'),
  ('bad5df0f-55cf-4dbc-a543-ab69f1504466', '89e2431d-b41d-4a78-a930-c29b9f4c3476', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 3800, 0, now() - interval '1440 hours'),
  ('8dafd9fd-e3b7-4782-ad4d-7577c23c8004', '3ca1370b-c589-495e-a9ff-42a972050844', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 3800, 0, now() - interval '1392 hours'),
  ('8cafd86a-e4b7-4915-ac4d-73e4c33c8197', '3ca1370b-c589-495e-a9ff-42a972050844', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 0, 3800, now() - interval '1392 hours'),
  ('119e99c2-5577-49f1-a00d-8ef012d7ceb7', '1e0ddf0c-9ed0-4225-a564-15c6dac233b7', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 0, 6000000, now() - interval '1056 hours'),
  ('129e9b55-5477-485e-a10d-908311d7cd24', '1e0ddf0c-9ed0-4225-a564-15c6dac233b7', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 6000000, 0, now() - interval '1056 hours'),
  ('d77bc89d-8a0b-4f98-a083-0dbfde4ec992', '810129e3-8908-4218-a911-50e91f255516', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 1500000, 0, now() - interval '960 hours'),
  ('d67bc70a-8b0b-412b-af83-0c2cdf4ecb25', '810129e3-8908-4218-a911-50e91f255516', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 1500000, now() - interval '960 hours'),
  ('e9826425-e24c-48cc-a68d-e72f138a82c6', '4bb9d9b3-0219-434c-a438-c2710ee566e2', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 1500000, 0, now() - interval '912 hours'),
  ('e8826292-e34c-4a5f-a58d-e59c148a8459', '4bb9d9b3-0219-434c-a438-c2710ee566e2', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 1500000, now() - interval '912 hours'),
  ('8dc6b5d6-6f32-43b5-ab8b-db9ccaaaaab3', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 515, now() - interval '792 hours'),
  ('8ec6b769-6e32-4222-ac8b-dd2fc9aaa920', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 3610, now() - interval '792 hours'),
  ('8bc6b2b0-6d32-408f-ad8b-dec2ccaaadd9', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 3610, now() - interval '792 hours'),
  ('8cc6b443-6c32-4efc-ae8b-e055cbaaac46', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 3610, 0, now() - interval '792 hours'),
  ('91c6bc22-6b32-4d69-a78b-d550ceaab0ff', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 6175, now() - interval '792 hours'),
  ('92c6bdb5-6a32-4bd6-a88b-d6e3cdaaaf6c', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 6175, now() - interval '792 hours'),
  ('8fc6b8fc-6932-4a43-a98b-d876d0aab425', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 6175, 0, now() - interval '792 hours'),
  ('90c6ba8f-6832-48b0-aa8b-da09cfaab292', '2185e6d8-05d6-4cc1-a8a9-be9a293f6a53', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 10300, 0, now() - interval '792 hours'),
  ('fcd460c3-bc7a-49a4-aa06-d7a54a739bb6', '1cd5739d-c944-4d9c-a5a5-7dbb074c7c0a', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 0, 6000000, now() - interval '720 hours'),
  ('fbd45f30-bd7a-4b37-a906-d6124b739d49', '1cd5739d-c944-4d9c-a5a5-7dbb074c7c0a', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 6000000, 0, now() - interval '720 hours'),
  ('4e622a63-7ae8-4706-ab2e-e1591f7597ac', '5de7e60d-643a-4d36-a1b3-4d8f43a8f268', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 1400000, 0, now() - interval '672 hours'),
  ('4d6228d0-7be8-4899-aa2e-dfc62075993f', '5de7e60d-643a-4d36-a1b3-4d8f43a8f268', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 1400000, now() - interval '672 hours'),
  ('1f9eb4e3-771f-46b8-a975-3e59b938a196', '79a5d84d-cb39-4dfc-a41c-465f88f48c8e', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 0, 500000, now() - interval '672 hours'),
  ('1e9eb350-781f-484b-a875-3cc6ba38a329', '79a5d84d-cb39-4dfc-a41c-465f88f48c8e', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 500000, 0, now() - interval '672 hours'),
  ('c43e4c7f-bc85-47d0-ad9e-25a111a5d9a2', '97164449-dbfc-4808-af36-5f876ed117b6', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 0, 12000, now() - interval '600 hours'),
  ('c33e4aec-bd85-4963-ac9e-240e12a5db35', '97164449-dbfc-4808-af36-5f876ed117b6', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 12000, 0, now() - interval '600 hours'),
  ('debf3e1e-8e16-4765-a1ee-80f472077bdb', 'a6c46770-b7bb-4d19-a637-70c219ffcc13', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 600, now() - interval '600 hours'),
  ('dfbf3fb1-8d16-45d2-a2ee-828771077a48', 'a6c46770-b7bb-4d19-a637-70c219ffcc13', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c00e32e3-ef90-4ed6-a9c8-8dcd9bc5cca8', 12000, 0, now() - interval '600 hours'),
  ('dcbf3af8-8c16-443f-a3ee-841a74077f01', 'a6c46770-b7bb-4d19-a637-70c219ffcc13', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 0, 11400, now() - interval '600 hours'),
  ('ddbf3c8b-8b16-42ac-a4ee-85ad73077d6e', 'a6c46770-b7bb-4d19-a637-70c219ffcc13', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 0, 11400, now() - interval '600 hours'),
  ('e2bf446a-8a16-4119-adee-7aa876078227', 'a6c46770-b7bb-4d19-a637-70c219ffcc13', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 11400, 0, now() - interval '600 hours'),
  ('9933772a-4287-473f-a2db-1d48c8664925', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 75000, 0, now() - interval '528 hours'),
  ('9a3378bd-4187-45ac-a3db-1edbc7664792', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 75000, now() - interval '528 hours'),
  ('97337404-4487-4a65-a4db-206ec66645ff', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 0, 513000, now() - interval '528 hours'),
  ('98337597-4387-48d2-a5db-2201c566446c', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 513000, 0, now() - interval '528 hours'),
  ('953370de-3e87-40f3-a6db-2394c46642d9', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 0, 513000, now() - interval '528 hours'),
  ('96337271-3d87-4f60-a7db-2527c3664146', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 513000, 0, now() - interval '528 hours'),
  ('93336db8-4087-4419-a8db-26bac2663fb3', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 0, 384750, now() - interval '528 hours'),
  ('94336f4b-3f87-4286-a9db-284dc1663e20', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 384750, 0, now() - interval '528 hours'),
  ('91336a92-4a87-43d7-aadb-10b0d06655bd', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 0, 384750, now() - interval '528 hours'),
  ('92336c25-4987-4244-abdb-1243cf66542a', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 384750, 0, now() - interval '528 hours'),
  ('4c06c5f7-c4bc-4494-acf1-abf18802c406', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 0, 384750, now() - interval '528 hours'),
  ('4b06c464-c5bc-4627-abf1-aa5e8902c599', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 384750, 0, now() - interval '528 hours'),
  ('4e06c91d-c6bc-47ba-aaf1-a8cb8602c0e0', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 0, 384750, now() - interval '528 hours'),
  ('4d06c78a-c7bc-494d-a9f1-a7388702c273', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 384750, 0, now() - interval '528 hours'),
  ('4806bfab-c0bc-4e48-a0f1-b23d8c02ca52', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 142500, now() - interval '528 hours'),
  ('4706be18-c1bc-4fdb-aff1-b0aa8d02cbe5', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 142500, 0, now() - interval '528 hours'),
  ('4a06c2d1-c2bc-416e-aef1-af178a02c72c', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 142500, now() - interval '528 hours'),
  ('4906c13e-c3bc-4301-adf1-ad848b02c8bf', '4bb79b1c-8e1c-4e47-a836-70f67ee855c9', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 142500, 0, now() - interval '528 hours'),
  ('454f583b-4871-477e-a0df-9159f07c0374', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 75000, 0, now() - interval '480 hours'),
  ('444f56a8-4971-4911-afdf-8fc6f17c0507', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 75000, now() - interval '480 hours'),
  ('474f5b61-4671-4458-aedf-8e33f27c069a', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 0, 513000, now() - interval '480 hours'),
  ('464f59ce-4771-45eb-addf-8ca0f37c082d', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 513000, 0, now() - interval '480 hours'),
  ('494f5e87-4c71-4dca-a4df-97a5ec7bfd28', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 0, 513000, now() - interval '480 hours'),
  ('484f5cf4-4d71-4f5d-a3df-9612ed7bfebb', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 513000, 0, now() - interval '480 hours'),
  ('4b4f61ad-4a71-4aa4-a2df-947fee7c004e', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 0, 384750, now() - interval '480 hours'),
  ('4a4f601a-4b71-4c37-a1df-92ecef7c01e1', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 384750, 0, now() - interval '480 hours'),
  ('3d4f4ba3-4071-4ae6-a8df-9df1e87bf6dc', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 0, 384750, now() - interval '480 hours'),
  ('3c4f4a10-4171-4c79-a7df-9c5ee97bf86f', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 384750, 0, now() - interval '480 hours'),
  ('20e55148-bf6b-4ef3-a2ef-a0425d3c3595', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 0, 384750, now() - interval '480 hours'),
  ('21e552db-be6b-4d60-a3ef-a1d55c3c3402', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 384750, 0, now() - interval '480 hours'),
  ('22e5546e-c16b-4219-a0ef-9d1c5b3c326f', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 0, 384750, now() - interval '480 hours'),
  ('23e55601-c06b-4086-a1ef-9eaf5a3c30dc', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '66878888-d391-4731-a1e1-29ea95b990b3', 384750, 0, now() - interval '480 hours'),
  ('24e55794-c36b-453f-aeef-99f6593c2f49', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 142500, now() - interval '480 hours'),
  ('25e55927-c26b-43ac-afef-9b89583c2db6', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 142500, 0, now() - interval '480 hours'),
  ('26e55aba-c56b-4865-acef-96d0573c2c23', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 0, 142500, now() - interval '480 hours'),
  ('27e55c4d-c46b-46d2-adef-9863563c2a90', '8d05b9f5-8d17-42ee-ad20-61bf1b164440', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '78297a62-19ca-4e6b-afcb-a91cbaa3504d', 142500, 0, now() - interval '480 hours'),
  ('879985f0-867e-4589-af53-d85a56ab466b', '531d2c7e-dd43-48c9-a6a1-421c1c8d8e3f', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 500000, 0, now() - interval '384 hours'),
  ('88998783-857e-43f6-a053-d9ed55ab44d8', '531d2c7e-dd43-48c9-a6a1-421c1c8d8e3f', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 0, 500000, now() - interval '384 hours'),
  ('89998916-847e-4263-ad53-d53458ab4991', '531d2c7e-dd43-48c9-a6a1-421c1c8d8e3f', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'c812b2d1-219c-45f4-a2a9-290b4ee06dce', 500000, 0, now() - interval '384 hours'),
  ('8a998aa9-837e-40d0-ae53-d6c757ab47fe', '531d2c7e-dd43-48c9-a6a1-421c1c8d8e3f', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 0, 500000, now() - interval '384 hours'),
  ('4df5c00b-8848-44aa-af0b-ca9549235b5c', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 70000, 0, now() - interval '360 hours'),
  ('4cf5be78-8948-463d-ae0b-c9024a235cef', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 70000, now() - interval '360 hours'),
  ('4ff5c331-8648-4184-ad0b-c76f4b235e82', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 1330000, now() - interval '360 hours'),
  ('4ef5c19e-8748-4317-ac0b-c5dc4c236015', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 1330000, 0, now() - interval '360 hours'),
  ('51f5c657-8448-4e5e-ab0b-c44945235510', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 0, 1330000, now() - interval '360 hours'),
  ('50f5c4c4-8548-4ff1-aa0b-c2b6462356a3', '60ea295d-e137-4066-a4ab-b3d350afc2a4', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 1330000, 0, now() - interval '360 hours'),
  ('b8437d7d-6273-40f6-adc1-acc74d13b240', '0359f263-8a21-45da-acf2-765175432750', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 0, 250000, now() - interval '360 hours'),
  ('b7437bea-6373-4289-acc1-ab344e13b3d3', '0359f263-8a21-45da-acf2-765175432750', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 250000, 0, now() - interval '360 hours'),
  ('5ff57ed4-291a-4161-adb1-a5727d370b0f', '4c354872-37a5-4fcd-ad63-ad5410e6ae87', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 300000, 0, now() - interval '336 hours'),
  ('60f58067-281a-4fce-aeb1-a7057c37097c', '4c354872-37a5-4fcd-ad63-ad5410e6ae87', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 0, 300000, now() - interval '336 hours'),
  ('61f581fa-271a-4e3b-abb1-a24c7f370e35', '4c354872-37a5-4fcd-ad63-ad5410e6ae87', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9cf23fa8-ae11-43c9-a727-27d6f7fee7bf', 300000, 0, now() - interval '336 hours'),
  ('62f5838d-261a-4ca8-acb1-a3df7e370ca2', '4c354872-37a5-4fcd-ad63-ad5410e6ae87', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 0, 300000, now() - interval '336 hours'),
  ('2a51eb11-dc8e-4acc-a2cf-83e379c38dd6', '2eb8caff-b034-479c-abcd-6565fb0c9312', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 2250000, 0, now() - interval '288 hours'),
  ('2951e97e-dd8e-4c5f-a1cf-82507ac38f69', '2eb8caff-b034-479c-abcd-6565fb0c9312', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 2250000, now() - interval '288 hours'),
  ('d71891d9-f53c-45b2-a7ed-48e3ef929b54', '279e4477-5dfe-440e-a4f0-a6a507ae5384', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 0, 7800, now() - interval '288 hours'),
  ('d6189046-f63c-4745-a6ed-4750f0929ce7', '279e4477-5dfe-440e-a4f0-a6a507ae5384', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 7800, 0, now() - interval '288 hours'),
  ('3a8a06c5-15a0-4ca2-aaf8-207bfdd12340', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 390, now() - interval '288 hours'),
  ('398a0532-16a0-4e35-a9f8-1ee8fed124d3', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 0, 4655, now() - interval '288 hours'),
  ('388a039f-13a0-497c-acf8-23a1ffd12666', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 0, 4655, now() - interval '288 hours'),
  ('378a020c-14a0-4b0f-abf8-220e00d127f9', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '84176641-6aa9-49fc-a8eb-9b37c6e68d7a', 4655, 0, now() - interval '288 hours'),
  ('368a0079-11a0-4656-aef8-26c701d1298c', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'a23ac59f-b6c9-4b5e-a32b-821d5534a8ac', 7800, 0, now() - interval '288 hours'),
  ('3589fee6-12a0-47e9-adf8-253402d12b1f', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 0, 2755, now() - interval '288 hours'),
  ('3489fd53-0fa0-4330-a0f8-29ed03d12cb2', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 0, 2755, now() - interval '288 hours'),
  ('3389fbc0-10a0-44c3-aff8-285a04d12e45', '3bb1772b-5db7-433a-a0cf-a6553acf38ec', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), 'ac5e5bb6-036a-4c37-a9d9-8764836875d5', 2755, 0, now() - interval '288 hours'),
  ('e0f731cd-a370-4438-a463-77c3eaa95dae', 'c82ff413-b0e3-4d44-a198-5f4d80072396', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 3200000, 0, now() - interval '264 hours'),
  ('dff7303a-a470-45cb-a363-7630eba95f41', 'c82ff413-b0e3-4d44-a198-5f4d80072396', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 3200000, now() - interval '264 hours'),
  ('06bd26d6-bb7c-47e3-a2ab-9d6c81c6de09', '2fb54a10-33bc-46db-a69b-ede2da582185', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 900000, 0, now() - interval '240 hours'),
  ('07bd2869-ba7c-4650-a3ab-9eff80c6dc76', '2fb54a10-33bc-46db-a69b-ede2da582185', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 0, 900000, now() - interval '240 hours'),
  ('04bd23b0-bd7c-4b09-a4ab-a0927fc6dae3', '2fb54a10-33bc-46db-a69b-ede2da582185', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), 'ef814c58-b670-4eb9-a349-1cde0ca3405f', 900000, 0, now() - interval '240 hours'),
  ('05bd2543-bc7c-4976-a5ab-a2257ec6d950', '2fb54a10-33bc-46db-a69b-ede2da582185', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'connected_in_transit' AND a.currency = 'USD'), NULL, 0, 900000, now() - interval '240 hours'),
  ('f92f659f-e635-4388-acc4-6aeda7004d6e', '3da97ff1-3ada-4a44-a554-e11b8e183456', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '0bb1d9f1-b826-4bfc-ab8e-26ab3be30616', 2250000, 0, now() - interval '216 hours'),
  ('f82f640c-e735-451b-abc4-695aa8004f01', '3da97ff1-3ada-4a44-a554-e11b8e183456', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 2250000, now() - interval '216 hours'),
  ('217bdb94-2f57-462b-a103-08267ab18b05', '4cab093a-0bd6-4747-a074-8230615bfda5', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 2200000, 0, now() - interval '192 hours'),
  ('227bdd27-2e57-4498-a203-09b979b18972', '4cab093a-0bd6-4747-a074-8230615bfda5', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 2200000, now() - interval '192 hours'),
  ('3d47dadf-ef3b-4278-a67a-bcc5a80b462e', '2e5121c1-ce8e-4f84-a6d2-deb397f8bdc6', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '9bc97e73-5ac6-487a-a2a7-1d156c8ac784', 800000, 0, now() - interval '144 hours'),
  ('3c47d94c-f03b-440b-a57a-bb32a90b47c1', '2e5121c1-ce8e-4f84-a6d2-deb397f8bdc6', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'escrow_liability' AND a.currency = 'USD'), NULL, 0, 800000, now() - interval '144 hours'),
  ('59499a7f-3215-4fc6-a9c3-f3110a3ab728', '629df341-c3cb-4672-a49c-aeff92ab14b0', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '30eed7c0-2d2d-4655-a10a-47d2e9955427', 0, 5000, now() - interval '120 hours'),
  ('584998ec-3315-4159-a8c3-f17e0b3ab8bb', '629df341-c3cb-4672-a49c-aeff92ab14b0', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 5000, 0, now() - interval '120 hours'),
  ('716b994b-64ea-4f56-ab4e-a69590a7a208', '7fd4438d-b272-4132-ab3e-58537bc44f50', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '30eed7c0-2d2d-4655-a10a-47d2e9955427', 0, 2400, now() - interval '96 hours'),
  ('706b97b8-65ea-40e9-aa4e-a50291a7a39b', '7fd4438d-b272-4132-ab3e-58537bc44f50', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'stripe_platform_cash' AND a.currency = 'USD'), NULL, 2400, 0, now() - interval '96 hours'),
  ('32b24faa-7de2-4dab-aad4-2ba8b862dbd9', 'bf9923ec-b67d-452b-a219-50d6629a49a5', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'pending_liability' AND a.currency = 'USD'), '046c1c0c-b930-458d-a6a3-18c6786538d7', 0, 2280, now() - interval '96 hours'),
  ('33b2513d-7ce2-4c18-abd4-2d3bb762da46', 'bf9923ec-b67d-452b-a219-50d6629a49a5', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'fee_revenue' AND a.currency = 'USD'), NULL, 0, 120, now() - interval '96 hours'),
  ('30b24c84-7fe2-40d1-acd4-2eceb662d8b3', 'bf9923ec-b67d-452b-a219-50d6629a49a5', (SELECT a.id FROM finance.journal_accounts a WHERE a.code = 'wallet_liability' AND a.currency = 'USD'), '30eed7c0-2d2d-4655-a10a-47d2e9955427', 2400, 0, now() - interval '96 hours')
ON CONFLICT (id) DO NOTHING;
