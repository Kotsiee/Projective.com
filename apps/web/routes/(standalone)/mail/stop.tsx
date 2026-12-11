/** `/mail/stop?token=` — an invitation email's stop link (PJ-17, #753); the controller lives in the invites feature. */
export {
	stopMailHandler as handler,
	StopMailPage as default,
} from "@features/invites/routes/InviteMailPages.tsx";
