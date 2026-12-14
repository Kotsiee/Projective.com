/**
 * Runs a command with text on its stdin and collects its output, for the e2e specs that reach the
 * local Supabase container through `docker exec -i … psql`. Built on `node:child_process`, so it
 * runs unchanged under Deno and Node (Decision #758).
 */
import { spawn } from "node:child_process";

// #region [Run with input]

/** How a command ended: whether it exited 0, and what it printed. */
export interface CommandOutput {
	success: boolean;
	stdout: string;
	stderr: string;
}

/**
 * Starts `command` with `args`, writes `input` to its stdin and closes it, then resolves once the
 * process exits. Rejects when the command cannot start (not on PATH, out of memory), so a caller
 * can tell a failed statement (`success: false`) from a client that never ran.
 */
export function runWithInput(
	command: string,
	args: readonly string[],
	input: string,
): Promise<CommandOutput> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.once("error", reject);
		child.stdin.once("error", reject);
		child.once("close", (code) => resolve({ success: code === 0, stdout, stderr }));
		child.stdin.end(input);
	});
}

// #endregion
