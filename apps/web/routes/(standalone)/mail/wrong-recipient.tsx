/** `/mail/wrong-recipient?token=` — an invitation email's wrong-recipient link (PJ-17, #753); the controller lives in the invites feature. */
export {
	wrongRecipientHandler as handler,
	WrongRecipientPage as default,
} from "@features/invites/routes/InviteMailPages.tsx";
