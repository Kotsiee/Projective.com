import { PublicNameRefusalSchema } from "@projective/types/org";
import { fail, type FieldErrors, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient } from "../../core/supabase.ts";

/**
 * public-name — a person's own name meets the public-copy floor before their account exists
 * (PRD-D24, Decision #748).
 *
 * `security.tg_refuse_public_name` refuses a contact or payment detail in `org.users_public`'s first
 * or last name, each half alone and the two side by side. Sign-up never fails on a name: provisioning
 * withholds a refused one (the person shows as their `@handle` until they set a clean one in the
 * editor). So `/join` asks `org.check_public_name` first and answers under the form's own field, and
 * only a path that skips the form ever reaches the withholding.
 */

// #region Fields
/** The form fields a name is shown under. */
export interface NameFields {
	first: string;
	last: string;
}

/** The individual form's and a profile-less owner's fields. */
export const PERSON_NAME_FIELDS: NameFields = { first: "firstName", last: "lastName" };

/** The enterprise form's: the owner is a person beside the enterprise's own fields. */
export const OWNER_NAME_FIELDS: NameFields = { first: "ownerFirstName", last: "ownerLastName" };
// #endregion

// #region The check
/**
 * `org.check_public_name`'s answer as a 422 under `fields`, or `null` when the name may be shown. An
 * answer that does not parse is not a refusal: the floor still holds at provisioning.
 */
export function publicNameRefusal(
	answer: unknown,
	fields: NameFields = PERSON_NAME_FIELDS,
): ServiceResult<never> | null {
	const parsed = PublicNameRefusalSchema.safeParse(answer);
	if (!parsed.success) return null;
	const errors: FieldErrors = {};
	if (parsed.data.first_name) errors[fields.first] = parsed.data.first_name;
	if (parsed.data.last_name) errors[fields.last] = parsed.data.last_name;
	const first = Object.values(errors)[0];
	return first ? fail(422, { message: first, errors }) : null;
}

/** What {@link checkPublicName} calls; a test supplies it. */
export type PublicNameRpc = (
	firstName: string,
	lastName: string,
) => Promise<{ data: unknown; error: { code?: string } | null }>;

const callCheck: PublicNameRpc = async (firstName, lastName) => {
	const { data, error } = await getServiceClient().schema("org").rpc("check_public_name", {
		p_first_name: firstName,
		p_last_name: lastName,
	});
	return { data, error };
};

/**
 * Ask the floor about a name before anything is created. `null` when it may be shown, or when the
 * check could not run (logged): a failed check never fails a sign-up, because provisioning withholds
 * a refused name anyway.
 */
export async function checkPublicName(
	firstName: string,
	lastName: string,
	fields: NameFields = PERSON_NAME_FIELDS,
	rpc: PublicNameRpc = callCheck,
): Promise<ServiceResult<never> | null> {
	try {
		const { data, error } = await rpc(firstName, lastName);
		if (error) {
			console.error("[auth:name-check]", error.code ?? "error");
			return null;
		}
		return publicNameRefusal(data, fields);
	} catch (e) {
		console.error("[auth:name-check]", e instanceof Error ? e.name : "error");
		return null;
	}
}
// #endregion
