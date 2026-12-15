# Assets and attachments

Privacy scopes, quotas, connected drives, the file inspector and previews.

Part of [`PRODUCT_SPEC.md`](../PRODUCT_SPEC.md), which wins on every business rule. Section names never change, so cite `PRODUCT_SPEC.md §<section>`.

## Assets & Attachments

Every file, image, recording and web link on the platform is one **asset**, owned by one principal
(a user, team, business or enterprise) and reachable through one hub at `/files`. The same asset
appears wherever it is used — a deliverable in a submission, a banner on a profile, an attachment in
a channel — without being copied, so renaming or revoking it takes effect everywhere at once. **The one
exception is a sale original** (Decision #393 ruling A6, #488): publishing a product copies the files
it delivers, so a buyer keeps what they paid for whatever later happens to the seller's library copy.

### Privacy scopes

Four scopes, ordered by reach. Elevation is **automatic and one-directional**; narrowing is always
an explicit owner action, so attaching something can never silently revoke access another surface
already depends on.

| Scope | Who can read it | How it is reached |
| :-- | :-- | :-- |
| **Private** | The uploader only (plus entity members, for an entity-owned asset, unless its owner turned it away from them; plus a project's people, for a project's file) | The default for everything. |
| **Restricted** ("Specific people") | The uploader, the people they sent it to as a link in a message, and the people, teams, businesses and projects they added in the file's Access tab | Chosen in the inspector's Access tab (Decision #402), or elevated automatically from Private when the owner shares their own file **as a link** in a conversation or a project room (Decision #401). Setting the file back to Private pauses every link share and every grant at once; choosing Restricted again brings them back. Never a folder. |
| **Link only** | Anyone holding the opaque share slug | Elevated automatically when attached inside a **semi-private** context — a channel, a direct message, a project submission. A recipient who can read the message must be able to open what it carries. |
| **Public** | Anyone | Elevated automatically when attached to a **public** entity — a service, a product, a public profile, a banner. **Except a product's sale files** (Decision #393 ruling A6, #488): a file a product delivers is never elevated by being attached; publishing copies it into a private sale-original zone, and buyers receive that copy (§Digital Marketplace 7). |

**Sending a file to people (Decision #401).** A file sent in `/messages` or a project room goes one of
two ways, chosen per file in the composer's tray and in the share modal:

- **Send a copy** — the file rides the message as an attachment, and everyone who can read the message
  may open and download it for as long as the message exists. This is what attaching has always done.
- **Send a link** — offered only for an upload in the sender's own personal library. The file stays the
  sender's: it is drawn in the conversation as a link card (its picture or type tile, its name, type and
  size, and its address), opens in the inspector for the people who can read the message, and raises a
  Private file to **Restricted**. Setting it back to Private stops every link share opening, while copies
  sent earlier stay with their readers. A team's, a business's or a project room's file, a mounted drive
  file and a saved web link can only be sent as a copy.

A file's inspector or share address pasted into a message unfurls into the same link card for a reader
who can open it, and stays a plain link for one who cannot.

**Who has access (Decision #402).** The inspector (`/inspect/{file}`) has an **Access** tab beside View
and Details. It shows the file's scope as four choices — Only you · Specific people · Anyone with the
link · Public — and, for Specific people, the people, teams, businesses and projects it is shared with:

- **Adding.** One search finds people on Projective (ranked as in the share modal), the teams and
  businesses the person belongs to, and the projects they are on. A file can be shared only with a
  workspace or project its sharer is in, and with at most 50 grantees.
- **Levels.** **Can view** opens and downloads the file. **Can edit** also adds and removes people and
  changes their levels; it never changes the scope or the workspace switch, never moves, renames or
  deletes the file. Only the owner changes the scope.
- **Private pauses, it does not forget.** While the file is Private the list stays, dimmed, and nobody on
  it can open the file; choosing Specific people again restores them. Removing someone is recorded,
  never erased.
- **Where the file lives decides the start.** A file in a team's, business's or enterprise's library
  opens to every member, and its owner can turn that off ("Everyone in {workspace} can view"); the
  workspace's owners and admins always keep it. A file in a project room always stays open to the
  project's people — a project's files are the engagement's record, which funded stages, approvals and
  disputes depend on — so sharing can only widen it. The people a file was sent to as a link in a
  message keep it while the file is not Private, and copies sent earlier stay with their readers.
- **Saving.** Changes are drafted, then saved together with **Save changes** or dropped with
  **Revert**; one save lands entirely or not at all.

Viewers see the scope as text and are not shown who else has access; a signed-out visitor is asked to
sign in. The Share button's external shortcuts appear only while the link would open for whoever
receives it.

**Who is told, and where shared files are found (Decision #570, #402 (d) ruled).** Sharing a file
with a person by name tells that person ("{name} shared a file with you", opening the file), unless
the file is left Only you, where the share opens nothing. Changing someone's level, removing them, and
sharing with a team, business or project tell nobody. Every file shared with someone, by name or with a
team, business or project they are in, is listed in their **Shared with me** (`/files?source=shared`):
who shared it, through what, at what level and when, newest first. A file set back to Only you leaves
the list. A person on a block with the sharer is refused, both ways: the save names the blocker's own
block to the blocker and is neutral to the other side, and a block removes the shares already made
between the two (Decision #749, §Messaging 1.D; closes #402 (e)).

**A team's or business's drive also shows what it works with (Decision #723).** Below the
workspace's own library, its Files tree carries two read-only places. **Project files** holds one
folder per project the team delivers (it holds a live seat on one of the project's stages) or the
business commissions (it is the project's client, and the project is past its draft). An archived
project leaves the list for both, as it leaves the workspace's Projects; its files stay reachable from
the project itself. Each opens that project's files where the project keeps them: nothing is copied, and none
of it counts against the workspace's storage. **Shared with {workspace}** lists every file people
shared with the workspace from their Access panel, whoever owns it, while the share stands; a file
set back to Only you, or removed, leaves it. Only files can be shared, not folders, so only files
appear there. Every active member sees which projects are listed, but inside one each person sees
only the files they can already open in that project, so a member who is not on it finds it empty.
Every active member can view and download what is shared with the workspace. Nobody renames, moves
or deletes anything in either place, because each file stays managed where it lives. The workspace's own
library is unchanged: every active member can view and upload, and only a file's uploader can rename,
move or delete it.

**The details panel describes what is picked (Decision #723).** On every file drive the panel opened
from the header describes the folder being viewed when nothing is picked (what it holds, its size,
who may do what there, with New folder and Copy folder link where they apply), one folder or one file
when one is picked (a file's name can be changed there by whoever may manage it, and it opens in the
full inspector), and several items as a batch: how many, their combined size, and Download, Move and
Delete for those the person may act on. On a team's or business's drive each file names the member
who uploaded it, since everyone's files sit together there.

A share link is **read-only** and revocable. Its slug is opaque, server-minted and high-entropy: it
is a credential, so it is never enumerable, never derived from the asset id or the owner, and the
share route is excluded from indexing. Every dead state — unknown, expired, revoked, or past its
download limit — returns an **identical** not-found response, because a distinguishable failure
tells a stranger that something is there.

**A link does not outlive its file's scope (Decision #570, #402 (k) re-ruled).** Setting a file to
Only you or Specific people revokes every share link to it in the same save. The owner is asked first,
in words that name how many links will stop working ("Its share link stops working, for everyone you
sent it to"). A revoked link stays dead if the file is shared again; the owner makes a new one. A link
to a file below Anyone with the link opens nothing. A folder's link is not tied to the folder's
scope, nor to its files': it opens every file in the folder, whatever each one's own scope
(Decision #570 (a), ruled).

**What is admitted.** Every file is checked from its own bytes before it is admitted, and scanned
for malware on the platform's own safety service. A document carrying macros (an Office file with
macros) is admitted for private use only: it is recorded as such and never published (Decision #340,
ruling T5). A file that matches known malware is refused, and the uploader is told why. Where the
scan cannot run, the upload waits and can be finished later; it is never admitted unscanned
(Decision #621). A file with macros can be kept private, shared with specific people or by link,
but never made Public (Decision #637). An upload that never finishes is cleared after a day, and a
person can have only so many uploads waiting to finish at once.

### Storage quotas

Storage is a **stock**, not a periodic allowance: it is metered against the owning principal's plan
and does not reset. Quotas apply only to assets the platform itself stores — a file mounted from a
connected drive counts against that provider, and a web link stores no bytes at all. Every byte the
platform stores for an asset counts: the original and the smaller image sizes it derives for display
(Decision #564). Deleting the asset frees them all.

| Plan tier | Included storage |
| :-- | :-- |
| Free (individual, team, business, enterprise) | 25 GB |
| Individual Pro | 150 GB |
| Team Pro · Business Pro | 500 GB |
| Agency | 2 000 GB (Decision #252, ruling S2) |
| Enterprise | 2 000 GB, as Agency (Decision #252, ruling S2) |

Consistent with every other footprint cap, the quota **meters and warns before it refuses**:
enforcement is gated by a platform parameter that ships off, so exceeding a quota is visible long
before it is obstructive. Turning refusal on is a deliberate decision, never a side effect; it goes
on first in UAT, by the owner's hand (Decision #564).

A deleted file is kept for **30 days**. After that its stored bytes (the original and every size
derived from it) are erased, and its record stays and says when (Decision #564). A file that a
delivery submission, a dispute's evidence, an order version or a legal record depends on is never
erased. A legal hold placed on a file will join that list once such a hold exists.

### The showcase band

An image is measured once, at upload, and its width, height and aspect ratio are stored with the
asset. Every **showcase tile** — a product's cover in a masonry, a rail or a cross-sell rail — is
sized from that measured ratio, **clamped into one band: 4:5 (portrait) to 16:9 (landscape)**. A
picture inside the band is drawn whole at its own shape, which is what lets a masonry interlock; a
picture outside it is drawn in the nearer bound and cropped to fit (`object-fit: cover`), so a tower
or a panorama can never run away with a column. The upload itself is never refused for its shape —
an attachment, a reference brief and a product cover are all legitimate at any ratio — but an image
outside the band is **flagged** on its stored metadata, so a showcase surface can say "this will be
cropped" before the seller publishes. In a uniform-height context (a horizontal rail, a carousel, a
fixed grid) the tile takes the family's 16:10 frame instead, with the same crop.

### Links as assets

A web link added by hand, or detected in a message or description, is stored as a first-class asset:
its target, host, title, and a **re-hosted** favicon. Favicons are re-hosted rather than hotlinked
because a hotlink would report every viewer's IP address to a host the link's author chose. Links
are checked for safety before they are embedded or followed, and a link that fails that check is
shown as blocked rather than quietly rendered.

### Connected drives

A person connects a drive in Settings → Integrations → Cloud storage and browses it in Files beside
the library. **Google Drive** and **S3** (an AWS bucket, or an S3-compatible store such as R2 or MinIO)
ship for UAT (PROJECTS FL2, ruled 2026-11-25). **Dropbox, OneDrive & SharePoint and Frame.io are
Planned**: their clients exist but stay switched off until each provider's app is registered.

- **Google Drive is its own connection**, beside the Google calendar connection: one Google sign-in
  per purpose, so connecting a calendar never grants access to files, and the reverse (Decision #394
  (a), ruled in FL2).
- **S3 connects on a form, not a sign-in screen.** An AWS bucket is reached by assuming an IAM role the
  customer creates, whose trust policy names Projective's account and the ExternalId the form shows; no
  AWS key is ever stored. An S3-compatible store is reached by its own key pair, which is encrypted when
  saved and never shown again. The form lists the bucket once before it saves anything.
- **Add to Library** files a drive file in the library as a reference: nothing is copied, it does not
  count against the storage quota, it stays read-only in Files, and it opens where it lives. Adding it
  again is the same entry; a file already in another library stays there. The person picks where it
  goes: a list of the library's root and every folder, starting at the root; a library with no folders
  takes it at the root straight away (Decision #568 (b)).
- **Remove from Library** takes a drive file out of the library again. The person who added it can,
  and so can whoever governs that library: a team's, business's or enterprise's owners and admins.
  Nobody can in an archived workspace (the owner's ruling on Decision #568 (c)). It removes Projective's reference and nothing else: the file
  stays in the drive untouched, it is never purged, and the storage quota never counted it. Adding it
  again brings the same entry back (Decision #568 (c)).

### Deduplication and download history

A file is fingerprinted in the browser **before** its bytes are uploaded, so an exact duplicate is
recognised without transferring it twice and without consuming quota twice. Downloads are recorded
per person and per device, so someone who already has a file on the machine they are using is told
so before it downloads again — a courtesy, not a restriction, and one that deliberately does not
fire for the same person on a device that genuinely does not have the file.

### The File Inspector

Any file the platform stores opens in its own browser tab at `/inspect/[file]` — from the hub's
"Open in new tab", a ticket's attachments and submissions, and the attachment preview — as a
**full-window inspector with no app chrome**: a slim top bar (the Projective mark, the file's name,
its type and size, Download, full screen and the panel toggle), the file itself filling the window,
and a details panel beside it (a sheet from the bottom on a phone). The panel holds the controls for
that kind of file, its keyboard shortcuts, its facts (type, format, size, dimensions, duration,
pages, upload date, owner, visibility, download count for the person who manages it, content hash)
and its links (copy this inspector link, copy the share link for a manager, download the original).
Web links and files mounted from a connected drive keep opening where they live today.

The same canvases open in place from `/files`, in the preview a double click or the details panel's
**Open preview** brings up, 3D models included. Every card there shows a small preview of the file
itself: page 1 of a PDF or Word file, slide 1 of a deck, the top of a sheet, the first lines of code, a
waveform, a video's poster, a model rendered once. A card shows its coloured type tile at once and
its preview when ready, starting only as it nears the viewport, and a preview is drawn once and kept on
the device until sign-out. A stored web link shows the page's own share image and icon, both copied
to the platform when the link is saved, so looking at a link contacts neither the site nor anyone
else (Decision #396).

| File | What the inspector does |
| :-- | :-- |
| **Images** (JPG, PNG, GIF, WebP, AVIF, BMP, ICO; SVG) | Zoom at the cursor and pinch on touch, pan, fit / 100%, rotate, flip, a checker, dark or light backdrop. HEIC, TIFF and PSD show their stored preview rendition instead of the original. |
| **Video and audio** | The platform's own video player and waveform player: speed, loop, frame stepping, picture-in-picture, a still of the current frame, and a waveform drawn in the browser when none was stored. |
| **PDF** | Continuous pages with selectable text, page jump, zoom and fit, rotation, thumbnails, find, the outline, document properties, and a **Print** dialog (page range, quality, fit). |
| **Code, text, Markdown, tables** | Highlighted source with line numbers, wrap, find, go to line and linkable lines; Markdown rendered (sanitised) or as source with a table of contents; Very large text is not read into the page. |
| **Spreadsheets** (XLSX, XLS, ODS; CSV, TSV) | A grid that draws only what is in view, so a sheet of 200,000 rows scrolls as lightly as one of twenty: sheet tabs, cell selection with the mouse or keyboard, copying the selection, a bar showing the selected cell's address and its formula or value, sortable columns, a row filter and the file's own column widths. |
| **Presentations** (PPTX) | One slide at a time with next and previous, at full sharpness at any window size: backgrounds, shapes, text, pictures, groups and tables. A chart or a picture format a browser cannot draw shows as a labelled box, so a slide never silently loses something. Animations are not played. |
| **Textures and panoramas** (HDR, EXR, and any 2:1 image) | A 360° view from inside the picture: drag, arrows or pinch to look around, zoom by field of view, exposure for HDR files. A 2:1 image opens flat with a 360° switch, and on the sphere by itself when its name says it is a panorama. |
| **Archives** (ZIP, TAR, TAR.GZ) | A folder tree of what is inside, with sizes and dates, without unpacking or downloading the archive. A ZIP of any size lists from its last few kilobytes. |
| **3D models** (GLB / glTF, OBJ, STL, PLY, FBX, 3MF, DAE, USDZ) | Orbit, pan and zoom; perspective or orthographic cameras, view presets and the model's own cameras; studio and built-in lights, environments, wireframe, grid, axes, bounds; animation playback; mesh and size facts. A model that references files it does not carry says which are missing. |
| **Word documents and fonts** | DOCX rendered as pages with zoom and print; a font as an editable specimen with a size control and a glyph grid. |
| **Everything else** | An honest fallback: the file's coloured type tile, name, "No preview available for … files", Download, and the preview image when one exists. A canvas that fails (no WebGL, a damaged file) falls back the same way with the reason. |

**Who can open it is exactly who can read the file** — the owner, a member of the owning team or
business, a participant of the project it sits in, anyone at all for a public file, and a holder of a
live share link (the inspector carries the link's slug along). Anyone else, and every dead link,
sees the same calm "This file isn't available" page — it never reveals whether the file exists. The
page is never indexed. Viewing is not downloading: only the Download action is recorded in the
person's download history, and a share link's download limit counts those recorded downloads, not
views (flagged, Decision #161).

### The preview modal

Pressing a file anywhere it is listed — the hub, a project's or a conversation's Files tab, a
ticket's attachments or submissions, a submission review, a file in a chat message — opens it in
place in the **preview modal** (Decision #162), without leaving the page. A stored file shows the
inspector's own view of it — the same zoom, pages, playback, highlighted source, tables and
specimen — inside the modal, with that kind of file's controls in a side panel. Two things stay
on the inspector page only: printing, and 3D models, which show a card with **Open in inspector**.
A web link or a file mounted from a connected drive shows its own preview with a working Open or
Download.

- **Header.** The file's kind, its name (renamed in place by whoever can manage it), and its format,
  size and dimensions or duration as plain text. Star, **Download** (recorded in the person's
  download history, as from the hub), **Copy link** (the file's inspector address — it opens only
  for people who can already read the file), **Open in new tab** (the inspector), the side-panel
  toggle and Close.
- **Side panel.** The file's facts (size, dimensions or duration, format, when it was uploaded and
  by whom), the controls for that kind of file, the message it came from with **Go to message**
  (§Messaging), notes where the surface keeps them (Submissions), and the keyboard shortcuts. On a
  desktop it can be hidden, and the choice is remembered on that device.
- **More than one file.** A strip of thumbnails along the bottom, with previous and next; the arrow
  keys move between files while focus is on the header or the strip.
- **Phone.** The preview fills the screen. An **Info** button opens the side panel as a sheet from
  the bottom that a swipe down closes; zoom, fit, rotate and page controls sit on the file itself,
  and two fingers pinch and turn an image.
- **One at a time.** A file opened from inside a ticket or a submission review replaces it rather
  than covering it; closing the file returns to the ticket or review exactly as it was left,
  unsaved feedback included.
- **Format, not "verified".** The modal states the file's format; it never claims the type was
  verified, because the platform does not record whether an upload's content matched its declared
  type (flagged, Decision #162(a)). The modal carries no Report action: a file is reported from the
  files hub's row menu, its details panel or its inspector page, and an attachment through the
  message's own Report (Decision #635).

Who can open a file in the modal is exactly who can read it, as on the inspector page.
