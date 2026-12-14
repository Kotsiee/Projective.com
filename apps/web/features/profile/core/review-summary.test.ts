import { assertEquals } from "@std/assert";
import { combinedTrack, ratingBars, scoreLabel, stanceScores } from "./review-summary.ts";
import { test } from "@projective/testing";

test("All is the two tracks weighted by their counts; an empty track adds nothing", () => {
	assertEquals(combinedTrack([{ value: 5, count: 3 }, { value: 4, count: 1 }]), {
		value: 4.75,
		count: 4,
	});
	assertEquals(combinedTrack([{ value: 4.2, count: 5 }, { value: 0, count: 0 }, null]), {
		value: 4.2,
		count: 5,
	});
	assertEquals(combinedTrack([{ value: 0, count: 0 }]), null);
});

test("a person's stances are their helper and client tracks; a one-sided profile has one", () => {
	const person = stanceScores({
		asHelper: { value: 4.8, count: 10 },
		asClient: { value: 5, count: 2 },
	});
	assertEquals(person.freelancer, { value: 4.8, count: 10 });
	assertEquals(person.client, { value: 5, count: 2 });
	assertEquals(person.all?.count, 12);
	const team = stanceScores({
		asHelper: { value: 4.5, count: 4 },
		asClient: { value: 0, count: 0 },
	});
	assertEquals([team.all, team.client], [{ value: 4.5, count: 4 }, null]);
	assertEquals(stanceScores(undefined).all, null);
});

test("the bars run 5★→1★, round each rating to a star, and share the counted reviews", () => {
	const { bars, total } = ratingBars([{ rating: 5 }, { rating: 4.6 }, { rating: 4 }, {
		rating: 0,
	}]);
	assertEquals(total, 4);
	assertEquals(bars.map((b) => [b.stars, b.count, b.share]), [
		[5, 2, 50],
		[4, 1, 25],
		[3, 0, 0],
		[2, 0, 0],
		[1, 1, 25],
	]);
	assertEquals(ratingBars([]).bars.every((b) => b.share === 0), true);
});

test("a score prints with one decimal, none as a dash", () => {
	assertEquals([
		scoreLabel({ value: 4.75, count: 4 }),
		scoreLabel({ value: 5, count: 1 }),
		scoreLabel(null),
	], [
		"4.8",
		"5.0",
		"–",
	]);
});
