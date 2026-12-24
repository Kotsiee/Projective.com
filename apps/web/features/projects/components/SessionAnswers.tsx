import type { JSX } from "preact";
import "../styles/session-answers.css";
import type { SessionWorkspace } from "@projective/types/projects";
import {
	ANSWERS_LEDE,
	answersHeading,
	bookingMeta,
	bookingNote,
} from "../core/session-answers-view.ts";

/**
 * SessionAnswers — what each booking answered to the listing's questions, in the host's sidebar of a
 * session engagement (MK-55, Decision #752; DESIGN_SYSTEM §C.1).
 *
 * One row per seat-holder, in booking order: their name and a meta line (seats, when, whose seat link),
 * opening onto their answers as question and answer, a file question's files as links where the host
 * may open them. The server masks every word a buyer wrote as Tier 2 masks counterparty text
 * (`projects.get_session_answers`), withholds a holder who reads as under 18, and lists a seat claimed
 * through a link under the buyer whose answers cover it. A 1-1's single booking starts open. Static
 * text, unboxed (§3 gates 6–7). Renders nothing for anyone but the host, and when nobody has booked.
 */
export interface SessionAnswersProps {
	/** The viewer's workspace, after any dev preview. */
	workspace: SessionWorkspace;
}

export function SessionAnswers({ workspace }: SessionAnswersProps): JSX.Element | null {
	const bookings = workspace.bookings;
	if (workspace.role !== "host" || bookings.length === 0) return null;

	return (
		<section class="sess-answers" aria-labelledby="sess-answers-head">
			<h3 class="sess-answers__label" id="sess-answers-head">{answersHeading(workspace.kind)}</h3>
			<p class="sess-answers__meta">{ANSWERS_LEDE}</p>
			<ul class="sess-answers__list">
				{bookings.map((b) => {
					const note = bookingNote(b);
					return (
						<li key={b.membershipId}>
							<details class="sess-answers__booking" open={bookings.length === 1}>
								<summary class="sess-answers__who">
									<span class="sess-answers__name">{b.name}</span>
									<span class="sess-answers__meta">{bookingMeta(b)}</span>
								</summary>
								{note
									? <p class="sess-answers__meta">{note}</p>
									: (
										<dl class="sess-answers__answers">
											{b.answers.map((a, i) => (
												<div key={`${b.membershipId}-${i}`} class="sess-answers__answer">
													<dt class="sess-answers__question">{a.label}</dt>
													{a.files
														? (
															<dd class="sess-answers__value">
																<ul class="sess-answers__files">
																	{a.files.map((f, j) => (
																		<li key={`${b.membershipId}-${i}-${j}`}>
																			{f.href
																				? (
																					<a class="sess-answers__file ui-hit-line" href={f.href}>
																						{f.name}
																					</a>
																				)
																				: f.name}
																		</li>
																	))}
																</ul>
															</dd>
														)
														: <dd class="sess-answers__value">{a.value}</dd>}
												</div>
											))}
										</dl>
									)}
							</details>
						</li>
					);
				})}
			</ul>
		</section>
	);
}
