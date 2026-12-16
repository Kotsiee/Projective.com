/**
 * The DigitalOcean App Platform spec for one hosted target (OPS6 step 4; Decision #512 (a), (b), (d),
 * ruled 2026-12-11; documentation/architecture/deployment-runbook.md).
 *
 * The app runs in London (`lon`, VPC datacenter `lon1`), next to Supabase's eu-west-2 project, as one
 * service: the image `docker build` makes from the repo's Dockerfile, pushed to DigitalOcean Container
 * Registry and pinned by digest, so a release and its rollback name exactly one immutable artefact.
 * The app joins the target's VPC, which is where the safety node's Droplet listens (TRUST N8's link
 * option (a): the app's host joins the node's private network).
 *
 * Pure: it builds a plain object that `npm run deploy:spec` writes as JSON for
 * `doctl apps create|update --spec` (doctl reads YAML or JSON). It never reads a file or the env, and
 * the env entries it is given carry values only because the operator's checked env file does.
 *
 * Field names follow the App Platform app-spec reference (docs.digitalocean.com, read 2026-12-11).
 * `doctl apps spec validate` checks a rendered spec against the live schema before any create.
 */
import type { HostedTarget } from "@projective/backend/core/env-manifest.ts";
import { LIVENESS_PATH } from "../liveness.ts";

// #region Constants
/** App Platform's London region; its VPC datacenter is `lon1`. */
export const REGION = "lon";

/** The DigitalOcean Container Registry repository the image is pushed to. */
export const REPOSITORY = "projective-web";

/** The port the server listens on (`PORT` in deploy/server.ts, the Dockerfile's EXPOSE). */
export const HTTP_PORT = 3000;

/**
 * The instance per target. Staging (UAT) runs one shared vCPU with 2 GiB, $25 a month on the
 * 2026-12 price list: room for the 32 MiB catalogue budget sized against 1 GiB (Decision #740), the
 * media Worker and a 50 MiB data-export ZIP (Decision #450 (d)). Production starts on one dedicated
 * vCPU with 2 GiB ($39), the smallest size that can autoscale on CPU.
 */
export const INSTANCE: Readonly<Record<HostedTarget, { slug: string; count: number }>> = {
	staging: { slug: "apps-s-1vcpu-2gb", count: 1 },
	production: { slug: "apps-d-1vcpu-2gb", count: 1 },
};
// #endregion

// #region Shape
/** One environment entry as App Platform takes it. A `SECRET` is encrypted on first submission. */
export interface AppEnv {
	key: string;
	value: string;
	scope: "RUN_TIME";
	type: "SECRET" | "GENERAL";
}

/** What {@link appSpec} needs. */
export interface AppSpecInput {
	target: HostedTarget;
	/** The image digest, `sha256:` and 64 hex digits. */
	digest: string;
	/** The VPC's UUID in `lon1` (`doctl vpcs list`), the one the safety node's Droplet sits in. */
	vpcId: string;
	/** The public hostname, from `APP_URL`: `staging.<domain>`, or the apex `<domain>` in production. */
	host: string;
	/** The app's environment, already held to `deploy:check`'s rules. */
	envs: readonly AppEnv[];
}
// #endregion

// #region Spec
/** The readiness check: a failure takes the instance out of routing until it answers again. */
const HEALTH_CHECK = {
	http_path: LIVENESS_PATH,
	port: HTTP_PORT,
	initial_delay_seconds: 10,
	period_seconds: 10,
	timeout_seconds: 3,
	success_threshold: 1,
	failure_threshold: 3,
} as const;

/** The liveness check: a failure restarts the instance, so it waits longer than readiness does. */
const LIVENESS_HEALTH_CHECK = {
	http_path: LIVENESS_PATH,
	port: HTTP_PORT,
	initial_delay_seconds: 30,
	period_seconds: 10,
	timeout_seconds: 3,
	success_threshold: 1,
	failure_threshold: 6,
} as const;

/**
 * The App Platform spec for `input.target`. Production also answers `www.<domain>` and redirects it
 * to the apex with a 301 (Decision #512 (d)); App Platform's limits page says redirects are not
 * directly supported, so `doctl apps spec validate` proves the rule before the production create, and
 * the runbook names the fallback.
 */
export function appSpec(input: AppSpecInput): Record<string, unknown> {
	const { target, digest, vpcId, host, envs } = input;
	const production = target === "production";
	const www = `www.${host}`;
	return {
		name: `projective-${target}`,
		region: REGION,
		vpc: { id: vpcId },
		domains: production
			? [{ domain: host, type: "PRIMARY" }, { domain: www, type: "ALIAS" }]
			: [{ domain: host, type: "PRIMARY" }],
		alerts: [{ rule: "DEPLOYMENT_FAILED" }, { rule: "DOMAIN_FAILED" }],
		services: [{
			name: "web",
			image: { registry_type: "DOCR", repository: REPOSITORY, digest },
			instance_size_slug: INSTANCE[target].slug,
			instance_count: INSTANCE[target].count,
			http_port: HTTP_PORT,
			health_check: HEALTH_CHECK,
			liveness_health_check: LIVENESS_HEALTH_CHECK,
			alerts: [
				{ rule: "RESTART_COUNT", operator: "GREATER_THAN", value: 2, window: "TEN_MINUTES" },
				{ rule: "MEM_UTILIZATION", operator: "GREATER_THAN", value: 85, window: "TEN_MINUTES" },
			],
			envs: [...envs],
		}],
		ingress: {
			rules: [
				...(production
					? [{
						match: { authority: { exact: www }, path: { prefix: "/" } },
						redirect: { authority: host, scheme: "https", redirect_code: 301 },
					}]
					: []),
				{ match: { path: { prefix: "/" } }, component: { name: "web" } },
			],
		},
	};
}
// #endregion
