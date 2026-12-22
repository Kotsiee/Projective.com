import { SUBMISSION_AUTO_APPROVE_DAYS } from "@projective/types/projects";

/**
 * escrow-copy — what a screen that takes money for work says about its release.
 *
 * Approval is not the only way money leaves escrow: a Fair Exit, a dispute ruling and the client's own
 * silence release it too. So copy says money is "released when you approve", never "only when" or
 * "until you approve" (`documentation/business/marketing-plan.md` §1.3; `escrow-copy.gate.test.ts`), and a
 * dialog that takes the payment adds {@link AUTO_APPROVE_NOTE}. A session releases by its own clock, so
 * neither sentence is a session's (`@features/view/core/lane-terms.ts`).
 */

/** The silent-client rule (Decision #599), said where a client pays for work. */
export const AUTO_APPROVE_NOTE =
	`Work you don't review within ${SUBMISSION_AUTO_APPROVE_DAYS} days is approved automatically.`;
