/**
 * The registry token row schema against the table that stores it (MARKETPLACE SC9 phase 6, Decision
 * #656), and the package naming every surface shares. A column added to `catalogue.licence_tokens` in
 * `00000023_tables_catalogue.sql` without a Zod key, or a key with no column, fails here with no
 * database.
 */
import { assertEquals } from "@std/assert";
import { columnDrift, readRepoFile, tableColumns } from "../core/table-contract.ts";
import {
	CreateLicenceTokenInputSchema,
	LicenceTokenRowSchema,
	npmrcLines,
	parseRegistryVersion,
	productSlugOf,
	purchaseTokensHref,
	registryPackageName,
	registryVersion,
	tarballFileName,
} from "./registry.ts";
import { test } from "@projective/testing";

const TABLES_SQL = readRepoFile("supabase/migrations/00000023_tables_catalogue.sql");

test("catalogue.licence_tokens ⇄ its row schema: zero drift", () => {
	const drift = columnDrift(
		tableColumns(TABLES_SQL, "catalogue.licence_tokens"),
		Object.keys(LicenceTokenRowSchema.shape),
	);
	assertEquals(drift, { missingKeys: [], extraKeys: [], staleAllowlist: [] });
});

test("a product installs as @projective-kits/<its slug>, version n as n.0.0", () => {
	assertEquals(registryPackageName("prd-bcdefghjkm"), "@projective-kits/prd-bcdefghjkm");
	assertEquals(registryVersion(3), "3.0.0");
	assertEquals(tarballFileName("prd-bcdefghjkm", 3), "prd-bcdefghjkm-3.0.0.tgz");
	assertEquals(purchaseTokensHref("ent-23456789ab"), "/api/entitlements/ent-23456789ab/tokens");
});

test("a version or a product is read from what a kit is likely to send", () => {
	assertEquals(parseRegistryVersion("3.0.0"), 3);
	assertEquals(parseRegistryVersion("v3"), 3);
	assertEquals(parseRegistryVersion(3), 3);
	assertEquals(parseRegistryVersion("3.1.0"), null);
	assertEquals(parseRegistryVersion("0"), null);
	assertEquals(parseRegistryVersion(1.5), null);
	assertEquals(productSlugOf("@projective-kits/prd-bcdefghjkm"), "prd-bcdefghjkm");
	assertEquals(productSlugOf("prd-bcdefghjkm"), "prd-bcdefghjkm");
	assertEquals(productSlugOf("@other/prd-bcdefghjkm"), null);
	assertEquals(productSlugOf("prd-BCDEFGHJKM"), null);
});

test("the .npmrc lines scope the token to the registry's own path", () => {
	assertEquals(
		npmrcLines("https://projective.test", "pjt_x"),
		"@projective-kits:registry=https://projective.test/api/registry/\n" +
			"//projective.test/api/registry/:_authToken=pjt_x",
	);
	assertEquals(
		npmrcLines("http://localhost:14808", "pjt_y"),
		"@projective-kits:registry=http://localhost:14808/api/registry/\n" +
			"//localhost:14808/api/registry/:_authToken=pjt_y",
	);
});

test("a token's name is trimmed, at most 80 characters, and holds no control character", () => {
	assertEquals(CreateLicenceTokenInputSchema.parse({ label: "  CI runner " }).label, "CI runner");
	assertEquals(CreateLicenceTokenInputSchema.safeParse({ label: "a".repeat(81) }).success, false);
	assertEquals(CreateLicenceTokenInputSchema.safeParse({ label: "a\u0007b" }).success, false);
	assertEquals(CreateLicenceTokenInputSchema.safeParse({ label: "" }).success, true);
});
