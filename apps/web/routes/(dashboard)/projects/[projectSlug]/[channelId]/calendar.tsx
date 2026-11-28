import { define } from "@web/utils/state.ts";
import { typeAbsentViewRedirect } from "@web/features/projects/core/task-view-guard.ts";
import ProjectCalendarPage, {
	handler as calendarHandler,
} from "@features/calendar/routes/project-calendar.tsx";

/**
 * `/projects/[projectSlug]/[channelId]/calendar` — the channel's Calendar tab. The engagement-calendar
 * controller (`features/calendar/routes/project-calendar.tsx`), scoped to the channel by `channelId`.
 *
 * No room's tab set carries Calendar (`CHANNEL_TAB_MATRIX`), so the address is answered `303` to the
 * room first ({@link typeAbsentViewRedirect}, Decision #338 ruling P7): a calendar the header never
 * links is not a page a typed URL may open. The controller answers the day a tab set gains it.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const { projectSlug, channelId } = ctx.params;
		const away = await typeAbsentViewRedirect(ctx, projectSlug, "calendar", { channelId });
		return away ?? await calendarHandler.GET(ctx);
	},
});

export default ProjectCalendarPage;
