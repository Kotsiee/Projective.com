/**
 * Island props serialiser of the page and island layer (Decision #756 (E)(b), RT9).
 *
 * Adapted from Fresh 2.3.3 `src/jsonify/stringify.ts` and `src/jsonify/parse.ts`
 * (https://github.com/denoland/fresh), MIT License, Copyright (c) 2021-2023 Luca Casonato.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
 * associated documentation files (the "Software"), to deal in the Software without restriction,
 * including without limitation the rights to use, copy, modify, merge, publish, distribute,
 * sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions: The above copyright notice and this
 * permission notice shall be included in all copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.
 *
 * What changed from Fresh: the signal stringifiers detect a signal by `instanceof Signal` and a
 * computed one by its prototype, both through @preact/signals' public export, where Fresh reads the
 * minified `x` / `_fn` field. The wire format is Fresh's, so a page serialised by either parses here.
 */
import { Signal } from "@preact/signals";

// #region Constants

const UNDEFINED = -1;
const NULL = -2;
const NAN = -3;
const INFINITY_POS = -4;
const INFINITY_NEG = -5;
const ZERO_NEG = -6;
const HOLE = -7;

// #endregion

// #region Types

/** Custom encoders, tried in order before the built-in types: `{ value }` claims the value. */
export type Stringifiers = Record<string, (value: unknown) => { value: unknown } | undefined>;

/** Custom decoders, keyed by the same names as the {@link Stringifiers} that wrote them. */
export type CustomParser = Record<string, (value: unknown) => unknown>;

// #endregion

// #region Signals

/** True for any @preact/signals signal, computed ones included. */
export function isSignal(value: unknown): value is Signal {
	return value instanceof Signal;
}

/** True for a computed signal: a signal whose prototype is not `Signal.prototype` itself. */
export function isComputed(value: unknown): boolean {
	return value instanceof Signal && Object.getPrototypeOf(value) !== Signal.prototype;
}

// #endregion

// #region Stringify

/**
 * Serialise `data` to Fresh's index-table JSON: null, undefined, booleans, numbers (NaN, ±Infinity,
 * -0), bigint, strings, arrays (holes kept), plain objects, URL, Date, RegExp, Uint8Array, Set, Map
 * and the Temporal types, plus whatever `custom` claims. A value reached twice is written once, so
 * shared and circular references survive. Functions throw; class instances lose their prototype.
 */
export function stringify(data: unknown, custom?: Stringifiers): string {
	const out: string[] = [];
	const indexes = new Map<unknown, number>();
	const res = serializeInner(out, indexes, data, custom);
	if (res < 0) return String(res);
	return `[${out.join(",")}]`;
}

function serializeInner(
	out: string[],
	indexes: Map<unknown, number>,
	value: unknown,
	custom: Stringifiers | undefined,
): number {
	const seenIdx = indexes.get(value);
	if (seenIdx !== undefined) return seenIdx;

	if (value === undefined) return UNDEFINED;
	if (value === null) return NULL;
	if (Number.isNaN(value)) return NAN;
	if (value === Infinity) return INFINITY_POS;
	if (value === -Infinity) return INFINITY_NEG;
	if (value === 0 && 1 / value < 0) return ZERO_NEG;

	const idx = out.length;
	out.push("");
	indexes.set(value, idx);

	let str = "";
	if (typeof value === "number" || typeof value === "boolean") {
		str = String(value);
	} else if (typeof value === "bigint") {
		str = `["BigInt","${value}"]`;
	} else if (typeof value === "string") {
		str = JSON.stringify(value);
	} else if (Array.isArray(value)) {
		const parts: string[] = [];
		for (let i = 0; i < value.length; i++) {
			parts.push(
				i in value ? String(serializeInner(out, indexes, value[i], custom)) : String(HOLE),
			);
		}
		str = `[${parts.join(",")}]`;
	} else if (typeof value === "object") {
		if (custom !== undefined) {
			for (const k in custom) {
				const res = custom[k](value);
				if (res === undefined) continue;
				const innerIdx = serializeInner(out, indexes, res.value, custom);
				out[idx] = `["${k}",${innerIdx}]`;
				return idx;
			}
		}
		str = serializeObject(out, indexes, value as object, custom);
	} else if (typeof value === "function") {
		throw new Error("Serializing functions is not supported.");
	}

	out[idx] = str;
	return idx;
}

function serializeObject(
	out: string[],
	indexes: Map<unknown, number>,
	value: object,
	custom: Stringifiers | undefined,
): string {
	if (value instanceof URL) return `["URL","${value.href}"]`;
	if (value instanceof Date) {
		let iso: string;
		try {
			iso = value.toISOString();
		} catch {
			iso = "Invalid Date";
		}
		return `["Date","${iso}"]`;
	}
	if (value instanceof RegExp) {
		return `["RegExp",${JSON.stringify(value.source)}, "${value.flags}"]`;
	}
	if (value instanceof Uint8Array) return `["Uint8Array","${b64encode(value)}"]`;
	if (value instanceof Set) {
		const items: number[] = [];
		value.forEach((v) => items.push(serializeInner(out, indexes, v, custom)));
		return `["Set",[${items.join(",")}]]`;
	}
	if (value instanceof Map) {
		const items: number[] = [];
		value.forEach((v, k) => {
			items.push(serializeInner(out, indexes, k, custom));
			items.push(serializeInner(out, indexes, v, custom));
		});
		return `["Map",[${items.join(",")}]]`;
	}
	const temporal = temporalName(value);
	if (temporal !== null) return `["${temporal}","${String(value)}"]`;
	const keys = Object.keys(value);
	const parts = keys.map((key) =>
		`${JSON.stringify(key)}:${
			serializeInner(out, indexes, (value as Record<string, unknown>)[key], custom)
		}`
	);
	return `{${parts.join(",")}}`;
}

const TEMPORAL_TYPES = [
	"Instant",
	"ZonedDateTime",
	"PlainDate",
	"PlainTime",
	"PlainDateTime",
	"PlainYearMonth",
	"PlainMonthDay",
	"Duration",
] as const;

function temporalName(value: object): string | null {
	const T = (globalThis as unknown as { Temporal?: Record<string, new (...a: never[]) => unknown> })
		.Temporal;
	if (T === undefined) return null;
	for (const name of TEMPORAL_TYPES) {
		if (T[name] !== undefined && value instanceof T[name]) return `Temporal.${name}`;
	}
	return null;
}

function b64encode(bytes: Uint8Array): string {
	let binary = "";
	for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
	return btoa(binary);
}

// #endregion

// #region Parse

/** Parse what {@link stringify} wrote, rebuilding shared references once. */
export function parse<T = unknown>(value: string, custom?: CustomParser): T {
	const data = JSON.parse(value);
	if (!Array.isArray(data)) return unpack([], [], data, custom) as T;
	const hydrated = new Array(data.length);
	unpack(data, hydrated, 0, custom);
	return hydrated[0];
}

function unpack(
	arr: unknown[],
	hydrated: unknown[],
	idx: number,
	custom: CustomParser | undefined,
): unknown {
	switch (idx) {
		case UNDEFINED:
			return undefined;
		case NULL:
			return null;
		case NAN:
			return NaN;
		case INFINITY_POS:
			return Infinity;
		case INFINITY_NEG:
			return -Infinity;
		case ZERO_NEG:
			return -0;
	}
	if (idx in hydrated) return hydrated[idx];

	const current = arr[idx];
	if (
		typeof current === "number" || typeof current === "string" ||
		typeof current === "boolean" || current === null
	) {
		return hydrated[idx] = current;
	}
	if (Array.isArray(current)) {
		if (current.length > 0 && typeof current[0] === "string") {
			return unpackTagged(arr, hydrated, idx, current, custom);
		}
		const actual = new Array(current.length);
		hydrated[idx] = actual;
		for (let i = 0; i < current.length; i++) {
			if (current[i] !== HOLE) actual[i] = unpack(arr, hydrated, current[i], custom);
		}
		return actual;
	}
	const actual: Record<string, unknown> = {};
	hydrated[idx] = actual;
	for (const key of Object.keys(current as object)) {
		actual[key] = unpack(arr, hydrated, (current as Record<string, number>)[key], custom);
	}
	return actual;
}

function unpackTagged(
	arr: unknown[],
	hydrated: unknown[],
	idx: number,
	current: unknown[],
	custom: CustomParser | undefined,
): unknown {
	const name = current[0] as string;
	if (custom !== undefined && name in custom) {
		const value = unpack(arr, hydrated, current[1] as number, custom);
		return hydrated[idx] = custom[name](value);
	}
	switch (name) {
		case "BigInt":
			return hydrated[idx] = BigInt(current[1] as string);
		case "URL":
			return hydrated[idx] = new URL(current[1] as string);
		case "Date":
			return hydrated[idx] = new Date(current[1] as string);
		case "RegExp":
			return hydrated[idx] = new RegExp(current[1] as string, current[2] as string);
		case "Uint8Array":
			return hydrated[idx] = Uint8Array.from(atob(current[1] as string), (c) => c.charCodeAt(0));
		case "Set": {
			const set = new Set();
			hydrated[idx] = set;
			for (const ref of current[1] as number[]) set.add(unpack(arr, hydrated, ref, custom));
			return set;
		}
		case "Map": {
			const map = new Map();
			hydrated[idx] = map;
			const refs = current[1] as number[];
			for (let i = 0; i < refs.length; i += 2) {
				map.set(unpack(arr, hydrated, refs[i], custom), unpack(arr, hydrated, refs[i + 1], custom));
			}
			return map;
		}
	}
	if (name.startsWith("Temporal.")) {
		const T = (globalThis as unknown as { Temporal?: Record<string, { from(s: string): unknown }> })
			.Temporal;
		const type = T?.[name.slice("Temporal.".length)];
		if (type !== undefined) return hydrated[idx] = type.from(current[1] as string);
	}
	throw new Error(`Unknown serialised type "${name}".`);
}

// #endregion
