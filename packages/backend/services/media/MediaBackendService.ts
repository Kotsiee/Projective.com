import { fail, type ServiceResult } from "../ServiceResult.ts";
import type { ReadActor } from "../read-actor.ts";
import { UserBackendService } from "../user/UserBackendService.ts";
import { ingestOAuthAvatar } from "./oauth-avatar.ts";
import { readSignInPicture, type SignInPicture } from "./sign-in-picture.ts";
import type {
	LibraryAsset,
	LibraryListParams,
	LibraryPage,
	LibraryUploadComplete,
	LibraryUploadInit,
	LibraryUploadTicket,
} from "@projective/types/files";
import type { SignInPictureParams } from "@projective/types/user";
import { completeLibraryUpload, initLibraryUpload, listLibrary } from "./library.ts";
import {
	inspectHrefFor,
	streamAssetFor,
	type StreamedAsset,
	type StreamRequest,
} from "./stream.ts";

/**
 * MediaBackendService — the FAT service behind a person's media library: the listing the media
 * picker browses and the quarantine upload that adds to it (see `./library.ts` for the flow).
 *
 * Always live. The library is the caller's own files, read and written under their own session;
 * there is no fixture branch, because a picker that showed files the person never uploaded would be
 * showing somebody else's life.
 */
export class MediaBackendService {
	/** One page of the caller's library, newest first. */
	static async library(actor: ReadActor, params: LibraryListParams): Promise<ServiceResult<LibraryPage>> {
		return await listLibrary(actor, params);
	}

	/** Declare an upload: records it and answers with the signed URL the bytes go to. */
	static async uploadInit(
		actor: ReadActor,
		input: LibraryUploadInit,
	): Promise<ServiceResult<LibraryUploadTicket>> {
		return await initLibraryUpload(actor, input);
	}

	/** Inspect, process and admit an upload that has landed in quarantine. */
	static async uploadComplete(
		actor: ReadActor,
		input: LibraryUploadComplete,
	): Promise<ServiceResult<LibraryAsset>> {
		return await completeLibraryUpload(actor, input);
	}

	/**
	 * Bring the caller's sign-in picture into their library through the quarantine pipeline. The URL
	 * is read from their verified identity here, never accepted from the request.
	 */
	static async syncOAuthAvatar(actor: ReadActor): Promise<ServiceResult<LibraryAsset>> {
		const source = await UserBackendService.oauthAvatar(actor);
		if (!source.ok || !source.data) return fail(source.status, { message: source.message });
		if (!source.data.url) {
			return fail(404, { message: "Your sign-in account has no picture to bring in." });
		}
		return await ingestOAuthAvatar(actor, source.data.url);
	}

	/** A person's Google picture, from the server's own small copy (`/api/media/sign-in-picture`). */
	static async signInPicture(params: SignInPictureParams): Promise<ServiceResult<SignInPicture>> {
		return await readSignInPicture(params);
	}

	/**
	 * Stream an asset's bytes through the app after the read decision — the media proxy behind
	 * `/api/media/proxy/[fileId]`. Every refusal is a 404.
	 */
	static async streamAsset(
		actor: ReadActor,
		fileId: string,
		request: StreamRequest,
	): Promise<ServiceResult<StreamedAsset>> {
		return await streamAssetFor(actor, fileId, request);
	}

	/** The inspector address a page navigation to `/api/media/proxy/[fileId]` is sent to (`fil-…`). */
	static async inspectHref(
		actor: ReadActor,
		fileId: string,
		share: string | null,
	): Promise<ServiceResult<string>> {
		return await inspectHrefFor(actor, fileId, share);
	}
}
