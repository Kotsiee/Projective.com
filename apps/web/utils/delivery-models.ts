/**
 * delivery-models — the words and glyphs a delivery model is offered with, in one place for the New
 * project and New listing modals and for both edit pages. A project's models are the product's three
 * (`ProjectTypeChoice`); a listing sells five (`ServiceType`). A Task and a Direct Deliverable are the
 * same thing seen from the two sides of a sale, so they share a glyph, as the two One-offs and the two
 * Pipelines do.
 */
import type { IconName } from "@projective/ui/icons";
import type { ServiceType } from "@projective/types/catalogue";
import {
	PROJECT_TYPE_HINT,
	PROJECT_TYPE_LABEL,
	ProjectTypeChoice,
} from "@projective/types/projects";

// #region Shape
/** One delivery model as a card offers it. */
export interface DeliveryModelChoice<T extends string = string> {
	value: T;
	label: string;
	/** One short line: what picking this commits the reader to. */
	commitment: string;
	icon: IconName;
}

/** What the "?" beside the field says, and where its link goes. */
export interface DeliveryModelHelp {
	overview: string;
	/** Until when the choice can still change. */
	change: string;
	href: string;
	linkLabel: string;
}
// #endregion

// #region Help
/** The help article that compares every delivery model (`content/help/getting-started.ts`). */
const DELIVERY_MODELS_ARTICLE = "/help/getting-started/delivery-models";

/** Its section on the three models a client starts a project with. */
const PROJECT_MODELS_HELP_HREF = `${DELIVERY_MODELS_ARTICLE}#starting-a-project`;

/** Its section on the five models a seller lists. */
const LISTING_MODELS_HELP_HREF = `${DELIVERY_MODELS_ARTICLE}#selling-a-service`;

const HELP_LINK_LABEL = "Compare delivery models";

/** The "?" on a project's delivery model. */
export const PROJECT_MODEL_HELP: DeliveryModelHelp = {
	overview:
		"This decides how the work is broken up and when you pay. A Task is paid once, a One-off milestone by milestone, and a Pipeline ticket by ticket.",
	change: "You can change it until a freelancer joins.",
	href: PROJECT_MODELS_HELP_HREF,
	linkLabel: HELP_LINK_LABEL,
};

/** The "?" on a listing's delivery model. */
export const LISTING_MODEL_HELP: DeliveryModelHelp = {
	overview:
		"This decides how buyers work with you and what they pay for: tickets, a fixed piece of work, or your time in a session.",
	change: "You can change it until you publish.",
	href: LISTING_MODELS_HELP_HREF,
	linkLabel: HELP_LINK_LABEL,
};
// #endregion

// #region Projects
const PROJECT_MODEL_ICON: Record<ProjectTypeChoice, IconName> = {
	task: "ticket",
	one_off: "submission",
	pipeline: "stages",
};

/** The three models a client posts, in the SSOT's own order. */
export const PROJECT_DELIVERY_MODELS: readonly DeliveryModelChoice<ProjectTypeChoice>[] =
	ProjectTypeChoice.options.map((value) => ({
		value,
		label: PROJECT_TYPE_LABEL[value],
		commitment: PROJECT_TYPE_HINT[value],
		icon: PROJECT_MODEL_ICON[value],
	}));
// #endregion

// #region Listings
/** The glyph each listing model leads with; the console's model filter draws the same ones. */
export const SERVICE_MODEL_ICON: Record<ServiceType, IconName> = {
	"Pipeline": "stages",
	"One-Off": "submission",
	"Direct Deliverable": "ticket",
	"Session": "video",
	"Group Session": "members",
};

const SERVICE_MODEL_COMMITMENT: Record<ServiceType, string> = {
	"Pipeline": "Ongoing work, priced per ticket",
	"One-Off": "A fixed scope, in milestones",
	"Direct Deliverable": "One finished piece, one price",
	"Session": "Your time, one buyer at a time",
	"Group Session": "One live session, priced per seat",
};

const SERVICE_MODEL_ORDER: readonly ServiceType[] = [
	"Pipeline",
	"One-Off",
	"Direct Deliverable",
	"Session",
	"Group Session",
];

/** The five models a seller lists, in the catalogue's menu order. */
export const LISTING_DELIVERY_MODELS: readonly DeliveryModelChoice<ServiceType>[] =
	SERVICE_MODEL_ORDER.map((value) => ({
		value,
		label: value,
		commitment: SERVICE_MODEL_COMMITMENT[value],
		icon: SERVICE_MODEL_ICON[value],
	}));
// #endregion
