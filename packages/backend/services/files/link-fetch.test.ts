import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { FakeTime } from "@std/testing/time";
import { Duplex } from "node:stream";
import type { ConnectionOptions, PeerCertificate, TLSSocket } from "node:tls";
import {
	type DnsResolver,
	type PinnedRequest,
	pinnedRequest,
	pinnedTlsOptions,
	resolveAddresses,
	type TlsConnect,
} from "./link-fetch.ts";

/**
 * link-fetch.test — the pinned socket's own guarantees, which `link-scan.test.ts` cannot see through
 * its fake transport: TCP opens to the address the guard checked, TLS is verified against the URL's
 * host and never the address, an untrusted handshake is refused, and the deadline closes the socket
 * and is reported as `"timed out"`, never as a partial answer. A DNS lookup still unanswered at its
 * timeout is cancelled and adds nothing. The socket is a fake handed in through {@link TlsConnect}, and
 * the resolver one handed in through {@link DnsResolver}, so these run with no network and no
 * permission beyond the unit gate's.
 */

// #region Fake peer
/** What the fake peer does once the client connects. */
interface PeerScript {
	/** `"ok"` completes the handshake, an Error fails it, `"never"` leaves it hanging. */
	handshake: "ok" | Error | "never";
	/** Chunks the peer sends after the request arrives. */
	answer?: string[];
	/** Whether the peer closes after its answer (default true). */
	end?: boolean;
}

/** What the fake saw of the client. */
interface PeerLog {
	options: ConnectionOptions | null;
	written: string;
	destroyed: boolean;
	connects: number;
}

function fakePeer(script: PeerScript): { connect: TlsConnect; log: PeerLog } {
	const log: PeerLog = { options: null, written: "", destroyed: false, connects: 0 };
	const encoder = new TextEncoder();
	const connect: TlsConnect = (options) => {
		log.connects++;
		log.options = options;
		let answered = false;
		const socket: Duplex = new Duplex({
			read() {},
			write(chunk, _encoding, callback) {
				log.written += String(chunk);
				callback();
				if (answered) return;
				answered = true;
				setTimeout(() => {
					for (const part of script.answer ?? []) socket.push(encoder.encode(part));
					if (script.end ?? true) socket.push(null);
				}, 0);
			},
			destroy(error, callback) {
				log.destroyed = true;
				callback(error);
			},
		});
		const handshake = script.handshake;
		if (handshake === "ok") setTimeout(() => socket.emit("secureConnect"), 0);
		else if (handshake instanceof Error) setTimeout(() => socket.destroy(handshake), 0);
		return socket as unknown as TLSSocket;
	};
	return { connect, log };
}

/** The fields of a peer certificate the identity check reads. */
function certificate(altNames: string, commonName = "unused.example"): PeerCertificate {
	return { subject: { CN: commonName }, subjectaltname: altNames } as unknown as PeerCertificate;
}

const GET = (url: string): PinnedRequest => ({
	method: "GET",
	url: new URL(url),
	headers: new Headers({ authorization: "AWS4-HMAC-SHA256 signed" }),
});

const OK = ["HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"];
// #endregion

// #region Pinning and TLS identity
Deno.test("the socket opens to the checked address, and TLS names and checks the URL's host", async () => {
	const peer = fakePeer({ handshake: "ok", answer: OK });
	const response = await pinnedRequest(
		GET("https://bucket.example.com/key?part=1"),
		"93.184.216.34",
		Date.now() + 2_000,
		1024,
		peer.connect,
	);
	assertEquals(response.status, 200);
	assertEquals(new TextDecoder().decode(response.body), "ok");
	const options = peer.log.options;
	assert(options);
	assertEquals(options.host, "93.184.216.34");
	assertEquals(options.port, 443);
	assertEquals(options.servername, "bucket.example.com");
	assertEquals(options.rejectUnauthorized, true);
	assert(peer.log.written.startsWith("GET /key?part=1 HTTP/1.1\r\nHost: bucket.example.com\r\n"));
	assertStringIncludes(peer.log.written, "authorization: AWS4-HMAC-SHA256 signed\r\n");
	assert(peer.log.destroyed, "the socket is closed once the answer is read");
});

Deno.test("the certificate is checked against the URL's host, whatever name the TLS layer passes", () => {
	const options = pinnedTlsOptions("bucket.example.com", "93.184.216.34", 443);
	const check = options.checkServerIdentity;
	assert(check);
	assertEquals(check("93.184.216.34", certificate("DNS:bucket.example.com")), undefined);
	assert(check("93.184.216.34", certificate("DNS:other.example")) instanceof Error);
	assert(
		check("other.example", certificate("DNS:other.example")) instanceof Error,
		"a certificate for another name is refused even when the TLS layer names that one",
	);
	assert(
		check("93.184.216.34", certificate("IP Address:93.184.216.34")) instanceof Error,
		"a certificate for the address, not the host, is refused",
	);
});

Deno.test("an IP-literal host sends no SNI and is checked as that address", async () => {
	const peer = fakePeer({ handshake: "ok", answer: OK });
	await pinnedRequest(
		GET("https://203.0.113.9:9000/bucket"),
		"203.0.113.9",
		Date.now() + 2_000,
		1024,
		peer.connect,
	);
	const options = peer.log.options;
	assert(options);
	assertEquals(options.host, "203.0.113.9");
	assertEquals(options.port, 9000);
	assertEquals(options.servername, undefined);
	const check = options.checkServerIdentity;
	assert(check);
	assertEquals(check("203.0.113.9", certificate("IP Address:203.0.113.9")), undefined);
	assert(check("203.0.113.9", certificate("IP Address:203.0.113.10")) instanceof Error);
});

Deno.test("a failed handshake (an untrusted certificate) is thrown, and nothing is sent", async () => {
	const peer = fakePeer({ handshake: new Error("self-signed certificate") });
	await assertRejects(
		() =>
			pinnedRequest(
				GET("https://example.com/"),
				"93.184.216.34",
				Date.now() + 2_000,
				1024,
				peer.connect,
			),
		Error,
		"self-signed certificate",
	);
	assertEquals(peer.log.written, "");
	assert(peer.log.destroyed);
});

Deno.test("a pinned request is https only, and opens no socket otherwise", async () => {
	const peer = fakePeer({ handshake: "ok", answer: OK });
	await assertRejects(
		() =>
			pinnedRequest(
				GET("http://example.com/"),
				"93.184.216.34",
				Date.now() + 2_000,
				1024,
				peer.connect,
			),
		Error,
		"https only",
	);
	assertEquals(peer.log.connects, 0);
});
// #endregion

// #region Deadline
Deno.test("a deadline already passed opens no socket and is timed out", async () => {
	const peer = fakePeer({ handshake: "ok", answer: OK });
	await assertRejects(
		() =>
			pinnedRequest(
				GET("https://example.com/"),
				"93.184.216.34",
				Date.now() - 1,
				1024,
				peer.connect,
			),
		Error,
		"timed out",
	);
	assertEquals(peer.log.connects, 0);
});

Deno.test("a peer that never finishes the handshake is closed at the deadline: timed out", async () => {
	const peer = fakePeer({ handshake: "never" });
	const started = Date.now();
	await assertRejects(
		() =>
			pinnedRequest(GET("https://example.com/"), "93.184.216.34", started + 40, 1024, peer.connect),
		Error,
		"timed out",
	);
	assert(Date.now() - started >= 35, "it waits for the deadline");
	assert(peer.log.destroyed);
});

Deno.test("a peer that stalls mid-body is timed out, never answered with what arrived", async () => {
	const peer = fakePeer({
		handshake: "ok",
		answer: ["HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\nonly ten.."],
		end: false,
	});
	await assertRejects(
		() =>
			pinnedRequest(
				GET("https://example.com/"),
				"93.184.216.34",
				Date.now() + 60,
				1024,
				peer.connect,
			),
		Error,
		"timed out",
	);
	assert(peer.log.destroyed);
});

Deno.test("a HEAD answer ends at its head, without waiting for the body it declares", async () => {
	const peer = fakePeer({
		handshake: "ok",
		answer: ['HTTP/1.1 200 OK\r\nContent-Length: 500\r\nETag: "v1"\r\n\r\n'],
		end: false,
	});
	const response = await pinnedRequest(
		{ method: "HEAD", url: new URL("https://example.com/object"), headers: new Headers() },
		"93.184.216.34",
		Date.now() + 2_000,
		1024,
		peer.connect,
	);
	assertEquals(response.status, 200);
	assertEquals(response.headers.get("etag"), '"v1"');
	assertEquals(response.body.length, 0);
});
// #endregion

// #region DNS lookup
/** What the fake resolver was asked, and when it was cancelled. */
interface ResolverLog {
	tries: number | undefined;
	cancelledAt: number | null;
}

/**
 * A resolver whose A lookup is never answered until it is cancelled, and whose AAAA lookup answers
 * `aaaa` at once. `servers` is what it reports asking, duplicates and all.
 */
function silentResolver(servers: string[], aaaa: string[]) {
	const log: ResolverLog = { tries: undefined, cancelledAt: null };
	const pending: Array<(error: Error) => void> = [];
	const make = (options: { tries?: number }): DnsResolver => {
		log.tries = options.tries;
		return {
			resolve4: () => new Promise<string[]>((_resolve, reject) => pending.push(reject)),
			resolve6: () => Promise.resolve(aaaa),
			cancel: () => {
				log.cancelledAt = Date.now();
				for (const reject of pending) {
					reject(Object.assign(new Error("cancelled"), { code: "ECANCELLED" }));
				}
			},
			getServers: () => servers,
		};
	};
	return { make, log };
}

Deno.test("a family unanswered at the timeout is cancelled and adds nothing; the other's answers stand", async () => {
	using time = new FakeTime();
	const fake = silentResolver(["192.0.2.53"], ["2001:db8::1"]);
	const started = Date.now();
	const lookup = resolveAddresses("example.com", {
		timeoutMs: 5_000,
		tries: 1,
		resolver: fake.make,
	});
	await time.tickAsync(4_999);
	assertEquals(fake.log.cancelledAt, null);
	await time.tickAsync(1);
	assertEquals(await lookup, ["2001:db8::1"]);
	assertEquals(fake.log.cancelledAt, started + 5_000);
	assertEquals(fake.log.tries, 1);
});

Deno.test("a per-server timeout gives each distinct server the whole bound", async () => {
	using time = new FakeTime();
	const fake = silentResolver(["192.0.2.53", "192.0.2.53", "198.51.100.53", "198.51.100.53"], []);
	const started = Date.now();
	const lookup = resolveAddresses("example.com", {
		timeoutPerServerMs: 15_000,
		tries: 15,
		resolver: fake.make,
	});
	await time.tickAsync(29_999);
	assertEquals(fake.log.cancelledAt, null);
	await time.tickAsync(1);
	assertEquals(await lookup, []);
	assertEquals(fake.log.cancelledAt, started + 30_000);
	assertEquals(fake.log.tries, 15);
});

Deno.test("a timeout set outright wins over a per-server one", async () => {
	using time = new FakeTime();
	const fake = silentResolver(["192.0.2.53", "198.51.100.53"], []);
	const started = Date.now();
	const lookup = resolveAddresses("example.com", {
		timeoutMs: 2_000,
		timeoutPerServerMs: 15_000,
		resolver: fake.make,
	});
	await time.tickAsync(2_000);
	assertEquals(await lookup, []);
	assertEquals(fake.log.cancelledAt, started + 2_000);
	assertEquals(fake.log.tries, undefined);
});
// #endregion
