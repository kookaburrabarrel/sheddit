# Changelog

Sheddit is in **beta**, on the
[Chrome Web Store](https://chromewebstore.google.com/detail/sheddit/jmphfpemcclbhpkanmlglmnggcjmpamc)
and [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/sheddit/). Sections
are builds, newest first; the top one is the version `manifest.json` carries today — which
is why the current build is not named here, since a number written down in this paragraph
goes stale on the next push and this one did. The
builds up to and including 0.43.0 shipped as hand-installs, while the listings were in
review.
Everything below is pre-1.0 development on `main`. The version in
`manifest.json`/`package.json`/`README.md` moves on every push, because it is the only
build identity available while testing: the failure screen prints it, so a report can
always be matched to the build it came from. Dates are commit dates.

Entries lead with what changed for a *user* where there is such a thing, and note the
underlying cause where that is the more useful fact. Several entries describe bugs that
existed from the first commit and were only found once a test could see them — those are
marked **never worked**, because "fixed" would imply it once did.

---

## 0.66.1

- **Your username no longer goes missing on some page loads.** Reddit sometimes shows
  your name a few seconds after the page loads, after Sheddit has already drawn the page.
  Until a reload, the account corner said "logged in", your profile showed only its
  public tabs, and your posts and comments could lose their edit, delete and unhide links.
  Sheddit now keeps checking for the name for up to 20 seconds. When it appears, the
  corner shows it, and Sheddit redraws the page if it is your profile or shows your posts
  or comments.

## 0.66.0

- **GIF posts hosted as videos now play.** Reddit labels some v.redd.it uploads as GIFs
  but gives them only a video stream, so Sheddit found no GIF to show and drew nothing
  below the title. It now uses Reddit's MP4 copy and plays it as a silent looping GIF.

## 0.65.0

- **Comments stay on the thread after submitting.** Sheddit recognizes your username
  from Reddit's Communities navigation when its usual marker is missing and can confirm
  comments containing Markdown lists. If it can't confirm a submission, it keeps your
  draft and warns that retrying could post it twice.
- **Comment editing opens Reddit's collapsed editor.** If the editor doesn't open,
  choose **open full Reddit thread** to reach it manually.
- **Your Hidden tab now offers Unhide.** A post stays in the list until Reddit confirms
  the change.
- The account menu explains when a missing username makes controls unavailable. Your
  own post listings show Reddit's removal reason when Reddit provides it.

## 0.64.3

### Fixed — GIF posts and crossposts showed only a thumbnail on their own page

Opening a GIF post, or any crosspost, gave the title and the 70px thumbnail and nothing
else. Only image, gallery and video posts were ever given a picture box. A GIF post now
plays its GIF (the uploaded .gif, or Reddit's silent looping video of it). A crosspost is
labelled `crosspost` whatever it carries, so Sheddit now reads the original's media from
the page: an image shows full size, a gallery as a slideshow, a GIF loops, and a video gets
the player — which needed its own fix, since the video's id was being read from the link to
the original post rather than from the video.

### Fixed — every crosspost's thumbnail was the source community's icon

The crosspost header carries the original community's icon, served from the same host as
real thumbnails, and it was found first. The header is now skipped, so the row shows the
post's own preview.

## 0.64.2

### Fixed — spoilers were shown in full

A post marked as a spoiler showed its thumbnail unblurred in the feed and its picture in
full on its own page, with nothing in the row saying it was a spoiler. Reddit blurs these
itself; Sheddit read the image URL and drew it, walking past that blur — the same way
adult thumbnails once leaked. Spoiler rows are now stamped **spoiler** with a placeholder
tile, and the picture on the post's page sits behind a "spoiler — click to view" reveal.
Opening the expando is still a deliberate reveal.

### Fixed — threads on profile posts opened in modern Reddit

A thread on a post made to a user's profile (`/user/<name>/comments/<id>/…`) was left to
modern Reddit as an unknown page shape. It has the same markup as a subreddit thread and is
now drawn like one.

### Fixed — a feed that never ends never stopped loading

A feed whose every load handed back another "load more" and no posts kept fetching every
two seconds for as long as the tab stayed open, once you had scrolled. After six empty
loads in a row the automatic loading now stops; clicking **load more** still loads, and
any late-arriving posts start it again.

### Hardening

- Links and images Sheddit draws accept only relative, `http(s)` and `mailto` URLs, so a
  `javascript:` link URL on a post can no longer become a clickable script.
- Post and comment bodies copied from Reddit's page lose inline event handlers, unsafe
  URLs, forms, styles and `<base>`/`<meta>`/`<link>` elements as well as scripts and
  frames.

## 0.64.1

### Fixed — a deleted row kept links that did nothing

After you deleted a comment or post, its row still offered **edit**, and a deleted comment
still offered **reply**. Both are now dropped from that row only; the replies under a
deleted comment keep their own links.

## 0.64.0

### New — delete your own comments and posts

Your own comments and posts get a **delete** link. It asks *are you sure? yes / no*
first, then clicks the delete item in Reddit's own menu and Reddit's own confirm, so
Sheddit sends no request of its own. The row then reads `[deleted]`. If Reddit's menu
cannot be reached, the link says so and nothing changes.

### New — edit your own text posts

Like a comment's edit, **edit** on your own text post opens Reddit's own editor in place.
Save there, then choose **back to sheddit**.

### New — signed-in hide is Reddit's hide

Hide used to remove the row from the current page only. Signed in, it now clicks
Reddit's own hide, so the post stays hidden on reload and on other devices, and leaves an
**undo** line that clicks Reddit's *Remove from hidden*. Logged out it is unchanged.

### New — unread notifications in the header

The signed-in corner shows an envelope linking to your notifications, with Reddit's own
unread count beside it when there is one.

### New — your saved, upvoted, downvoted and hidden tabs

`/user/<you>/saved/`, `upvoted/`, `downvoted/` and `hidden/` are now drawn by Sheddit, and
the profile tab strip shows them on your own profile only. An empty tab is recognised
by Reddit's own empty-feed panel.

### Fixed — comments you had already voted on came up unvoted

The standing vote on a comment is only on Reddit's action row, which Reddit builds once
the comment has been on screen. Sheddit now reads each comment's vote as it scrolls into
view, one at a time, and lights the arrow without moving your page.

## 0.63.1 (not released separately; included in 0.64.0)

### Fixed — a comment's vote could land on one of its replies

A `<shreddit-comment>` contains its replies, and the lookup for its vote button searched
every descendant. When a reply's action row had hydrated but the comment's own had not,
the reply's button was found first: the arrow sent `UpdateCommentVoteState` for the reply
and painted the parent as voted. Measured live on a signed-in thread. Vote buttons are
now taken only from the comment's own action row.

### Fixed — markdown in a reply arrived as literal characters (**never worked**)

Sheddit's box is plain text, but it fed Reddit's rich editor, which posts
`mode=richText`, so `**bold**` arrived with its asterisks. The save now switches Reddit's
composer to Markdown and types into that, so Reddit receives `mode=markdown`. Reddit
remembers the switch as the reader's own editor preference.

### Fixed — a refused reply was reported as "may already have posted"

Reddit answers a refused comment, such as a rate limit, with an error alert and no
comment. Sheddit waited out its arrival deadline and then said the reply might have
posted. A new error alert after the submit is now reported with Reddit's own message, and
the draft stays in Sheddit's box.

---

## 0.63.0

### Fixed — a reply posts from Sheddit's own save button, first time (**never worked**)

Saving a reply or comment opened Reddit's own page with the text already in its box, and
the reader had to press post a second time. Reddit's Lexical editor learns the selection
from the asynchronous `selectionchange` event and renders typed text a microtask later,
so Sheddit typed before the editor was ready and then read it as empty, called the insert
failed, and fell back to the handoff — by which point the text had landed. Insertion now
yields for both before judging the result.

Three more misses on the same path, found signed in on a live thread:

- **The top-level box never opened.** Reddit wraps it in a loader that keeps a
  placeholder trigger which is never shown, and Sheddit stopped at that one. It now opens
  the box through the visible trigger, by focusing the composer host that owns it, which
  is what the live box responds to.
- **Reddit ignored the submit.** A click on Reddit's Comment button posts nothing while
  its composer is `visibility: hidden` under suppression. The composer is now made visible,
  though still transparent and unclickable to the reader, from opening until the comment
  arrives.
- **Replies to your own comments missed the reply box.** Each of your own comments
  carries Reddit's hidden *edit* composer, and that was taken for the reply box, so Reply
  was never clicked. Edit composers are now excluded.

Measured after the fixes: top-level comments, replies to your own comments and replies to
other people all post from Sheddit's box in about a second. Reddit can still refuse a
post sent seconds after the last one, and that still hands off with the draft kept.

---

## 0.62.1

### Fixed — "Read more" on a long post did nothing

When Reddit serves a long selftext collapsed (seen on a revisit), the post's text is all
in the page but clipped, with a fade and a "Read more" button. Sheddit clones that body
into the comments page, and a clone does not carry event listeners — Reddit binds the
button's handler to its own element, which unclips only its own copy. So the cloned
button was dead and the rest of the post unreachable. The clone is now expanded up front:
the clip classes the host lists in `text-body-height-class` come off, and the cover and
button are dropped. Measured live on r/bald `q0577m`.

## 0.62.0

### Added — user flair (**never worked**)

Usernames always rendered bare: the model never read Reddit's author flair, and neither
tagline had anywhere to put it. Comments and the post now show the author's flair as old
reddit's `span.flair` pill straight after the name, in theme colours.

It is read from `author-flair-event-handler .flair-content` (`C.AUTHOR_FLAIR`), scoped to
the comment that owns it — a comment's subtree holds its replies, so a first match could be
a child's flair. The `author-flair-event-handler` ancestor keeps link flair, which uses
`.flair-content` too, from being taken for the author's. Only text and flair emoji cross
over, never Reddit's markup; emoji load from `emoji.redditmedia.com`, `i.redd.it` or
`preview.redd.it` only, and any other image is replaced by its alt text. Not yet
re-measured by `verify:live`; post (link) flair remains unrendered.

**Visible to signed-in readers only.** Reddit no longer sends user flair to logged-out
visitors — confirmed by hand on Chrome and Firefox, 2026-10-24: logged out, the page carries
no flair for Sheddit to read, so usernames stay bare. That is Reddit's behaviour, not a
regression; signed in, the pill appears.

## 0.61.0

### Fixed — missing OP text and photos

The submission could render before Reddit delivered its slotted text or image elements.
Sheddit took that first snapshot and never refreshed it for text or single-image posts.
The OP body now follows late insertions and streamed text changes without replacing the
submission row. It clones the plain slotted content rather than Reddit's custom body host,
preserving links, emphasis, code and quotes.

Image posts can use their direct upload URL before the lightbox mounts. Late single-image
sources also create or update the inline picture, without duplicating it or bypassing the
adult-content gate. Existing gallery identity and navigation protections are retained.

### Fixed — logout timing races

Logout now waits for Reddit's custom logout element to upgrade before clicking it and
does not toggle an already-open drawer closed while its contents are loading. Overlapping
attempts are blocked. A temporarily absent header no longer counts as success: Sheddit
requires Reddit's affirmative logged-out UI before reloading, otherwise the native-menu
fallback remains available.

Regression cases cover these races, rich-text preservation, late image hydration and
real browser visibility. Signed-in support remains experimental; these changes do not
claim that live logout is reliable on every Reddit variant.

## 0.60.0

### Fixed — a slow navigation cannot turn the previous thread into the new one

- Recovery after a URL rewrite now checks which page consumed each native source.
  Previously it assumed any source still connected after 1.5 seconds belonged to the
  destination. A slow Reddit navigation could therefore rebuild the outgoing thread
  under the new URL and prevent the correct submission from replacing it.
- Thread rendering checks the destination post ID for both submissions and comments,
  including late insertions. Outgoing native content stays in a loading transition;
  an exhausted wait reports the mismatch instead of showing it as the requested thread.
- Same-post URL rewrites, comment sorting and cached history remain supported.
  Focused comment links and `context` changes have distinct content identities, so
  recovery cannot silently replace them with the previous view of the same thread.

## 0.53.6

### Fixed — your comment stays visible after leaving the native editor

- Signed-in live testing found that opening your comment's editor and returning without
  saving could make its displayed body disappear. Reddit temporarily adds `hidden` to the
  native body during editing, and Sheddit's refresh copied that state into its own row.
- Body adoption now removes the `hidden` class and attribute from the cloned root only.
  Reddit's original body is untouched, and deliberately hidden descendants remain hidden.
- Regression coverage exercises the edit-return lifecycle and measures actual rendered
  height under both hiding mechanisms in Chrome. Both cases fail before the fix.

### Known limitations — signed-in controls remain experimental

- Live testing did not establish reliable automatic reply submission, even after opening
  Reddit's composer. The fallback carried the draft and native submission worked; check
  the thread before retrying when Sheddit warns that the reply may already have posted.
- Automatic edit opening can miss a freshly hydrated native menu. The handoff explains
  how to use the comment's native menu instead. Saving through the native editor and
  returning to the updated, visible comment was verified.

## 0.53.5

### Fixed — reply safety and draft preservation

- Cancelling a reply, changing routes or rebuilding account controls invalidates pending
  editor work before native submit. Leaving a native handoff also stops delayed writes.
- Reply success requires a previously unseen, recent comment by the signed-in author,
  under the correct direct parent/post, with matching rendered body text. Missing identity
  or ambiguous rich-text formatting keeps the draft and asks the reader to check Reddit.
- Cancel is disabled after native submit. Rebuilt forms preserve the draft and warn that
  it may already have posted, rather than silently inviting a duplicate.
- Structural preference changes restore top-level and nested drafts in memory; theme,
  update-check and redirect preferences do not rebuild the page. Explicit cancellation
  discards the draft. Drafts are not persisted to storage and do not survive a page reload.

### Fixed — source, navigation and preference lifecycle

- Replacing a native post/comment rebinds its existing row instead of duplicating it,
  preserving the open reply and child thread. Late source hydration can retry rejected
  required attributes, and replacement sources rearm gallery/profile timestamp observers.
- Aborted navigation restores the committed path, sort, header and content; stale aborts
  cannot override a newer pending navigation.
- Options, header and theme writes are serialized by one background writer, preventing
  concurrent whole-object storage updates from losing changes. Invalid writes and storage
  errors are reported explicitly, and a failure does not poison subsequent writes.
- A disabled Old Reddit redirect takes precedence over its recent-loop record.

### Changed — regression coverage

- Added adversarial regressions and mutation rows for these failures. Chrome's installed
  extension suite now uses local HTTPS fixtures with an ephemeral pinned certificate,
  avoiding Reddit's HSTS upgrade, and awaits extension installation before navigation.

## 0.53.4

### Fixed — title-prefixed gallery previews counted twice

- **One photo is one slide, including Reddit's newer preview URLs.** A live six-photo
  gallery still became twelve slides after 0.53.2: Reddit's preview filename included
  the post title before the upload ID, while its lightbox original used only the ID.
  Sheddit now recognizes that prefix on Reddit's preview host, so those copies count
  as the same photo without merging different uploads or rewriting other image hosts.
- **Late loading keeps the same deck and position.** Regression coverage includes the
  live preview/lightbox pairing, lazy images and replacement carousel elements.

## 0.53.3

### Fixed — reply insertion and accumulated drafts

- **Reddit's hidden editor can accept the reply.** Native suppression prevented focus,
  sending insertion through a DOM-write fallback that Reddit's rich-text editor could
  ignore. The editor is temporarily focusable while the native page stays transparent
  and non-interactive, and focus is checked before each editing command.
- **Changed drafts replace older text instead of appending to it.** Insertion selects
  the existing native contents first. Verification and handoff require the complete
  draft to match, rather than accepting it as a substring of accumulated versions.
- **A failed Lexical edit cannot authorize submission through a direct DOM write.**
  The original draft stays in Sheddit's form. These fixes do not establish why earlier
  manual native-button clicks sent no request; signed-in browsing remains experimental.

## 0.53.2

### Fixed — gallery slideshows listed every photo more than once

- **Each photo is one slide again.** Reddit loads a gallery's later photos after the page
  opens, and when it did, the photo arrived under a bigger URL than the one Sheddit had
  first read for it. Sheddit recognised the slides it already had by URL, so every photo
  that loaded late was added to the slideshow a second time and the count ran past the
  post's real number of photos. Slides are now tracked by the photo they came from: a
  photo that loads late updates its own slide — to the full-size copy — instead of adding
  a new one, and two sizes of the same upload count as one photo.

## 0.53.1

### Fixed — editing your own comments

- **A save that finishes after you press back now shows up.** Returning from Reddit's
  editor copied your comment once, at the moment you left; on a slow connection Reddit's
  save lands a moment later, and the comment kept its old text until a reload. Sheddit
  keeps watching the comment for a few seconds after you return.
- **Leaving an edit really does cancel it.** If you pressed back before Reddit's menu had
  loaded and then edited one of your replies under the same comment, the first attempt
  woke up and opened a second editor beside the reply's. It stays cancelled now.
- **edit works again straight after you back out.** It ignored clicks for 3–4 seconds
  after you left a pending attempt.
- **A leftover editor no longer blocks editing a comment.** If Reddit left an editor
  behind after a cancel or a save, every later attempt on that comment failed until a
  reload; Sheddit opens the comment's menu instead.
- **Failure messages no longer stick to the link.** A failed attempt used to replace the
  word *edit* for good; the link resets on the next click, and a comment that has gone
  from the page says so there.
- **Long threads render quickly again when Sheddit can't read your username.** Checking
  each comment's author re-searched the page header for your name every time; on a
  624-comment thread that made rendering about seven times slower.

### Changed

- The options page, ARCHITECTURE, CONTRIBUTING and PRIVACY now list editing your own
  comments among what the account layer does.
- `npm run verify:live` checks the edit flow's Reddit selectors: the comment menu when
  signed in, and the *Edit comment* item on a thread you have commented on.

### Fixed — for contributors: `verify:live` was not testing two of its text contracts

The live check passed Reddit's text patterns into the browser page, where they arrived
empty. Its removed-post check therefore matched every post, and its reply-button check
crashed the run whenever its first selector missed. The patterns now arrive intact, and a
test keeps it that way.

## 0.53.0

### Added — edit your own comments

Your own comments in a thread now have an **edit** link when the account layer is
enabled and Reddit identifies you as their author. The link opens Reddit's native
editor with the existing text, including its formatting. Save there, then choose
**back to sheddit** to refresh the displayed comment.

The handoff waits for the comment's own menu to hydrate, never uses a nested reply's
menu, and focuses the editor if Reddit has mounted it but left it hidden. An editor
that cannot be opened gets an explicit fallback explaining how to use Reddit's
comment menu. Leaving the handoff cancels pending attempts to open it.

Reddit still owns editing, saving, authentication and error handling. No API requests
were added, and logged-out reading is unchanged. This remains part of the experimental
signed-in account layer.

## 0.52.0

### Fixed — loading more, on any listing with ads

0.51.0 fixed the front page by ruling out Reddit's hovercards by name. Where those cards
actually sit is now measured, on a live /r/programming page, logged out: every post's author
card is inside its post, where Sheddit already ignored it, and every ad carries its
advertiser's card — inside the ad, which Reddit does not wrap the way it wraps posts, and
which Sheddit therefore never counted as a post. The first ad's card was the first thing
0.50.0 would fetch: run against that page, it fetched `xfinity`'s card instead of the next
posts. So 0.50.0 was very likely fetching ad cards on every listing with ads in it, not
only on the signed-in front page. 0.51.0's name rule already caught these cards; an ad now
counts as a post as well, so nothing inside one is fetched as the next page whatever Reddit
calls it. The same check on /r/aww found the same shape; the /popular feed also carries a
hidden privacy-dialog element ahead of its posts, named by nothing, which 0.50.0 fetched
instead of more posts — 0.51.0's position rule already skips it, and now a test proves that
rule on its own.

### Fixed — a rule that could have stopped paging for no reason

0.51.0's second rule — the thing that continues a list has to come after the list — measured
"the list" by every `article` element, not only posts. Anything Reddit appended after the
continuation inside an `article`, a promoted unit or any other module, would have made
Sheddit say "no more pages" at once with more to load. It measures against posts now.
Reddit puts nothing there today, and the live check below now says so if that changes.

### Fixed — the tools that check Sheddit against live Reddit

- `npm run verify:live` found "the pagination partial" by taking the first match of its
  selector — which on today's markup is the first post's author card. So "the pagination
  partial is present" could not fail while any post had an author, and its thin-feed test
  loaded a hovercard and concluded the feed had ended. It now finds the element the way the
  paginator does, and checks that it follows the last post. The 2026-09-05 reading "one
  post, and the feed genuinely ends there" is withdrawn as evidence.
- The diagnostics on the `load more` control could say a target was still there beside
  "no more pages" — two answers from the reading meant to settle it. They ask the
  paginator's own rule now.
- 0.51.0's tests could not tell its two rules apart: removing either one alone left every
  test passing. Each rule has its own test now, with a mutation row proving it is the one
  that fails, and so do the two added here.

### Fixed — a bare `loading…` line

On a first load where the page had no feed at Sheddit's first look and posts arrived before
it started, an unstyled `loading…` paragraph could sit at the bottom of Reddit's own page.
It is only ever shown now where it is styled — over Sheddit's blackout, or its layout.

### Changed — what Sheddit says about itself, finished

- The options page: the video note still opened by calling video "the one feature that makes
  a request of its own", and the account note said Sheddit "still makes no request of its
  own" without saying of what. Both say what is true now.
- A failed version check is not "retried after an hour", as 0.51.1's notes said: after a
  failure the limit is an hour instead of twenty, so the next browser start after that asks
  again. Nothing retries while the browser stays open.
- `PRIVACY.md` still said "two requests" in one place, and that the update record is written
  whenever a check is attempted; a pressed check that gets no answer writes nothing.
  `SECURITY.md` said the failure screen's diagnostics are "never user data" — they include
  the page's URL and your browser's user agent. They stay on your screen; nothing is sent.
- The release checklist in `docs/store-listing.md` now says what `./refresh-zip.sh
  <version>` does — it commits, pushes and publishes the GitHub release without running a
  test — and gives the order that keeps `main` passing.
- `npm test` now reads the README's Install-section version, as CONTRIBUTING and the
  checklist already said it did.
- Smaller corrections across `ARCHITECTURE.md`, `TESTING.md`, the bug-report template
  (console lines start `[sheddit]`, not `[shd]`), source comments and the engineering log.
  Engineering log bug 117.

### Known, not fixed

Unchanged from 0.51.0: `load more` can still stick on your own profile overview, and a post
on that overview is read and then not shown.

---

## 0.51.2

No behaviour changed. This build republishes 0.51.1 with one fix to the test suite, so the
download zips, the release and the version an installed copy is offered all move together.

### Fixed — a test that failed without anything being wrong

`rendered count matches the slice plus whatever has loaded` in `test/extension.js` failed one
run in several, and every time under CPU load. The fixture counts a comment load when it is
requested and delivers the batch 50ms later; the test read the thread with no wait while a
load was already in flight, so it saw a load counted against comments that had not arrived.
The extension had done nothing wrong. The fixture now also counts delivered batches, and the
test compares only a reading in which every requested batch has landed and been drawn. With
the delay widened to 1.5s the old test fails every time and the new one passes. Engineering
log bug 116.

### Known, not fixed

Unchanged from 0.51.0: `load more` can still stick on your own profile overview, and a post
on that overview is read and then not shown.

---

## 0.51.1

No behaviour changed. This build corrects what Sheddit says about itself, on its own pages
and in this repository.

### Fixed — the options page and the header said less than was true

- The note under *Play video on the comments page* said video "is the one feature that
  makes a request of its own" and that nothing else makes a request of any kind — a few
  lines below the switch for the version check, which also makes one. It names both now.
  (Its second sentence did; the first still called video "the one feature" until 0.52.0.)
- The account note had lost the sentence before "When you are, the vote arrows register…",
  so it never said *when you are what*. It reads "When you are logged in" now.
- The header's **auto: on** tooltip promised "no more than once every twenty hours". That
  is the limit after an answer; after a check that fails the limit is an hour
  (`RETRY_INTERVAL_MS`), so a browser that was offline at startup asks again at the next
  start an hour or more later, not twenty hours later. Nothing retries while the browser
  stays open — the check runs only at startup and on install or update. The tooltip says
  both limits now.

### Changed — the privacy policy, to match the code

`PRIVACY.md` said two things leave the browser in one place and three requests in another.
It says three (one place still said "two requests" until 0.52.0), adds the one-hour floor
after a failure, and discloses that the `<html>` element carries `data-shd-*` state while a
page loads and more posts arrive, not only the scroll marker. Its history entry for the `old.reddit.com` redirect was dated 0.38.0; it shipped in
0.33.0. The age-gate click has happened since 0.3.0, not 0.30.0 as four places said.

### Changed — the documentation, read against the code

A full pass over every document and source comment, about 150 corrections. The ones worth
knowing: `ARCHITECTURE.md` described the reply protocol as it was before 0.49.0 (an emptied
box counted as success) and the page change as it was before 0.47.0; `TESTING.md` carried
suite counts from several releases ago and told you to use `verify:live -- --headed` for a
signed-in check, which always runs logged out (`--headed --login`); the issue chooser linked
a Discussions page that does not exist. The download zips are rebuilt because the options
page and the stylesheets' comments changed.

### Known, not fixed

Unchanged from 0.51.0: `load more` can still stick on your own profile overview, and a post
on that overview is read and then not shown.

---

## 0.51.0

### Fixed — the front page stopped loading more posts

Reddit ships a listing a few posts at a time and hands the page a hidden element to fetch the
next batch. Because Sheddit hides Reddit's own layout, Reddit never triggers that element
itself, so Sheddit triggers it — that is how infinite scroll works here at all.

Reddit now uses the same kind of hidden element for the little community cards that appear
when you hover a subreddit name. Sheddit picked one of those instead of the one that fetches
posts, and kept picking it: fetching a hovercard, finding no new posts, trying again, until
the control gave up and said there was nothing left. Measured on a live front page: stuck at
27 posts, and 52 the moment the right element was triggered.

Sheddit now rules the hovercards out by name, and separately applies a rule that does not
depend on knowing their name: the thing that continues a list has to come *after* the list.
Both are there because Reddit renames things, and when neither matches, the control honestly
says there are no more pages rather than fetching something that will never produce a post.
(This entry first said either one alone would have fixed today's page. The name would have;
whether position alone would have depends on where the hovercard sat, which the report did
not record — the tests modelled it after the last post, where position accepts it. See
0.52.0 for where these partials actually were.)

### Unchanged

Everything else in the same round passed: signed-in identity and the account menu, theme
switching, front page, subreddits, comments pages and profiles, comment collapse, the reply
box opening and cancelling, narrow-window layout, browser back and forward, and handing
search back to Reddit. No page errors.

### Known, not fixed

**`load more` can still stick on your own profile overview.** The front-page case above is
fixed and explains most of what was reported, but the symptom recorded twice before was a
control stuck reading "loading more…", and fetching a hovercard does not produce that — it
produces a finished fetch that found nothing. So a second cause is likely and is still open.
Also still open: a post on your own profile overview is read and then not shown.

---

## 0.50.0

A signed-in round against today's Reddit. Reading and voting passed end to end; everything
that has to find a control in Reddit's header or its comment box missed. Four of those are
fixed here, each against the live markup the report captured.

### Fixed — log out never found Reddit's control

`log out` waited, then said it could not find Reddit's log-out control. Reddit's item is a
plain focusable box inside a custom element — no link, no button, none of the shapes Sheddit
was looking for — and its text was never examined because the fallback only looked at links
and buttons. It is named now, and the search reads focusable elements too.

### Fixed — the "show Reddit's own menu" fallback showed the wrong thing

When log out failed, the page went dark with your avatar alone at the top-left and Reddit's
menu nowhere. The avatar sits inside the button that opens the menu and happened to match
the same search; revealing it hid the menu as a side effect. The menu panel is asked for by
name first, and nothing inside the toggle button is ever a candidate.

### Fixed — your username was never read

The corner said "logged in" and the menu had no profile link, on every page. Sheddit looked
for a link to your profile in the header, and there is none until Reddit's menu has been
opened once. Reddit does stamp your name on the page from the first byte, in one specific
place; Sheddit reads it there now. The name is only ever taken from that place — the same
marker sitting anywhere deeper is ignored, because a name that deep could be anyone's.

### Fixed — the top-level reply box is opened for you, and paragraphs survive

0.48.0 could not tell Reddit's collapsed "Join the conversation" box from an open one, on the
grounds that only an open one has a post button. Reddit's markup has changed: the collapsed
box now has the button too, hidden. Sheddit reads whether it is visible instead.

Better than that: 0.48.0 told you to click the box yourself because a simulated click does
nothing. It turns out focusing the field inside the box does open it — so Sheddit does that,
and a reply to a fresh thread now goes through from Sheddit's own box. If a box does not
open that way, you still get the two-click instruction.

And a reply with blank lines in it posted as one paragraph; the editor treats a run of typed
text as one paragraph regardless of newlines. Sheddit now types each paragraph and presses
Enter between them the way the editor expects.

### Fixed — a black band under short pages

Reddit's own dark background on the page canvas showed through below a short listing in the
classic theme. Sheddit's theme colour wins there now.

### Known, not fixed

- **`load more` on your own profile overview never resolves.** Second sighting of the stuck
  paginator, this time with a firm "not the timeout". Still waiting on the one-line reading
  from a stuck page, which is reachable from the page console.
- **A post on your own profile overview is not shown**, though the comments are. Sheddit
  read the post and rejected it for a missing attribute; which one needs a reading from
  the page.
- Noted from the same round, not acted on: profile comments carry no vote arrows or score;
  the profile sidebar offers submit links rather than karma and cake day; a hidden-history
  profile hands back to Reddit with no note; the NSFW toggle loses keyboard focus when
  pressed; crosspost domain tags link to the bare host; and `shreddit-post`'s `score`
  attribute lags a vote — Sheddit reads the button state, not that attribute, so nothing to
  change there.

---

## 0.49.0

The signed-in reply box again, and this entry corrects the previous one. 0.48.0 said it
had removed the way a save could lose your draft. It had removed one way and left another,
and the tests that should have caught it were passing for the wrong reason.

### Fixed — a save could report success, post nothing, and discard your draft

Sheddit decides a reply has posted by watching for it to appear. Until now it also accepted
two weaker signs: Reddit's box closing, or Reddit's box going empty — both things Reddit
does after a successful post. They are also both what the box looks like when the text was
never accepted in the first place. On a live thread that is exactly what happened: the text
went in, Reddit's editor quietly rejected it, the box read empty, Sheddit called that a
success, closed its own form, and the draft was gone. Nothing had posted.

Only your comment actually appearing counts now. If Reddit is slow and it hasn't appeared
in time, Sheddit says so and keeps your draft — the safe direction.

### Fixed — a multi-paragraph reply was reported as failing, then written twice

A draft with a blank line in it was always reported as "could not put the text into
Reddit's reply box", even when it had gone in perfectly, because of how Reddit's editor
represents paragraphs internally. Sheddit then handed you over to Reddit's box and put the
text in a second time, run together with the first. The check now compares the words you
typed, not the spacing around them.

### Fixed — Sheddit could write into its own reply box instead of Reddit's

Measured twice: the text in Sheddit's box doubled. The browser command used to type into
Reddit's editor types wherever the cursor is, and Reddit's editor was declining to take it —
so it typed into the box you were looking at. That is the extension corrupting the one
copy of your text. The command now runs only when Reddit's editor verifiably has the
cursor; otherwise the text is placed by a method that cannot go anywhere else.

### Answered — replying to a comment is not blocked the way a top-level comment is

0.48.0 noted it did not know whether replies to individual comments hit the same "Reddit
only opens the box for a real click" limit. They do not. That limit applies only to the
top-level "Join the conversation" box.

### Why the tests missed all of this

The test fixture posted its pretend comment under the wrong name, so the "did my comment
appear" check could never succeed in the suite — and every reply test had been passing on
the same weak signal that failed live. The fixture posts as the signed-in reader now, and
those tests pass on a comment appearing for the first time.

### Known, not fixed

**Finding the Reply button is unreliable.** Three saves on one comment reached three
different outcomes, and on a fresh page load the button was not found at all. That part of
Reddit's page is built lazily and the wait may be too short on a cold load, or the trigger
may fire too early. It needs a reading, not a guess. And one comment rendered twice in a
thread, once — reported in passing, not yet reproduced.

---

## 0.48.0

All of this is the signed-in reply box, from one report on a live thread. The account layer
is still experimental — see the notice at the top of the README — and this is the kind of
thing that notice is about.

### Fixed — a fault that could have posted an empty comment in your name

Sheddit does not post through an API. It puts your draft into Reddit's own comment box and
presses Reddit's own button. To know whether the text arrived, it read the box back
afterwards — but it read it *immediately*, and Reddit's editor takes a moment to accept or
reject what it has been handed. Text that was about to be thrown away still read as
present, and that reading was what authorised pressing post.

Nothing appears to have come of it in practice, and the draft was never at risk. But the
failure it allowed is the worst one available here: an empty comment posted under your
name, with the words you wrote dropped. The check now waits to see whether the text stayed
before anything is sent.

### Fixed — the wrong step was blamed, every time

Reddit ships its comment box collapsed — the "Join the conversation" bar — and the real
editor is not built until you click it. Sheddit could not tell that from an open box, so it
tried to type into one that was not there and reported "could not put the text into
Reddit's reply box" about a box that had never opened. It now checks whether the box is
actually open first, and says so when it is not.

### Fixed — the explanation was on the side of the page you had just left

When Sheddit hands you over to Reddit's own box, it hides its own layout — and the sentence
telling you where your draft went was written into that layout. So the message reading
"your text is still here" was, itself, somewhere you could not read it. It now also appears
in the bar at the top, next to "← back to sheddit".

### Changed — it now tells you the thing that works

Reddit opens its comment box only for a real click, and an extension's click does not
count. That is a hard limit and not something a future version will get around. But your
click does count, and the box stays open afterwards — so the message now says: click
Reddit's box once yourself, press "← back to sheddit", and save again. The second attempt
goes through.

### Still true

Your draft is never discarded. It stays in Sheddit's box through every one of these
failures, and "← back to sheddit" brings it back intact — which is what the reporter
confirmed on the live thread.

---

## 0.47.0

All of this came out of one logged-out session on live Reddit — which is the session this
extension is actually for, and the one least represented in its own testing.

### Fixed — a logged-out vote moved the score without casting anything

Clicking a post's up arrow while logged out bumped the score by one and lit the arrow. No
request was made and no login prompt appeared. The number then stayed wrong until the page
was reloaded, and disagreed with the real score the whole time.

Two things had to be true at once for this. Sheddit forwards a vote to Reddit's own button
rather than making a request itself, on the rule that Reddit shows that button only to
someone who can use it — so its presence was treated as proof of a session. Reddit now
shows those buttons to everyone. And the arrow is lit optimistically the moment you click,
on the understanding that Reddit's answer overrules it a moment later; but a button served
to a logged-out reader carries no state to read back, so there was no answer, and the guess
stood.

A vote is now only shown as cast where something can answer for it: a button that reports
its own state, or a session Sheddit recognises. With neither, nothing is forwarded, nothing
is painted, and the arrow says you are not logged in — rather than the previous message
about a control that had not loaded yet, which invited you to try again at something that
was never going to work.

### Fixed — changing pages no longer empties the screen

Clicking a username or a sort tab cleared the page and left the window holding a loading
line until the next one arrived. Measured on a live click: five seconds of nothing, with
the browser too busy to draw anything else — so whatever went up in place of the old page
could not be seen either. The page you were reading now stays on screen until the new one
is ready, which is the only thing that shows through a window like that.

### Fixed — a tall image no longer buries the comments

An image opened on a comments page drew at its full height, so a portrait photo put the
entire comment tree below the fold. It is capped against the window now, as gallery frames
already were.

### Fixed — share

It was a link to the post's own page, so on a listing it navigated away and on a comments
page it went to the page you were already on, which looks like a button that does nothing.
It opens a box with the link in it, ready to copy, as old reddit did.

### Fixed — a profile Reddit hides now says so

An account that keeps its posts hidden serves no posts at all, which is indistinguishable
from an account that has never posted if you only count rows. Sheddit said "u/X has nothing
on this tab", which to anyone who knew better read as Sheddit failing to load them.

### Fixed — missing thumbnails

A post keeping its picture URL in a responsive image set rather than in the usual place got
no thumbnail, leaving gaps down the left of a listing. Two functions in the same file
disagreed about where those URLs live; they agree now.

### Known, not fixed

**`load more` can stick on some listings.** Reported on r/mildlyinfuriating's hot sort:
the control flips to "loading more…" and the list stays put, while the same control works
on other sorts. Every exit from the load path restores the label, so a label that stays
means it did not exit — and the candidates leave identical markup behind. The control
already publishes the numbers that separate them; this is waiting on a reading from a page
that is actually stuck, rather than a guess at a component that has been reverted three
times for exactly that.

---

## 0.46.0

### Fixed — comment voting works

0.45.0 shipped an arrow that admitted it was dead, and said the feature could not be
recovered from here. That was wrong, and it is worth being precise about why, because the
reasoning was almost right.

Reddit builds a comment's vote buttons only when the comment has a position on screen —
that part was correct, and no change of selector can find a button that does not exist.
What was wrong was the conclusion that Sheddit therefore cannot have them. Sheddit keeps
Reddit's own copy of the page in the document, hidden, because votes and replies are
forwarded to Reddit's own controls. The stylesheet that hides it was also collapsing it to
a single pixel — one rule, two effects — and only the hiding was ever wanted. The copy is
hidden the same four ways it was before and now keeps its dimensions, and a click on a
comment arrow brings the row it needs into view before looking for the button.

Screen readers and find-in-page still get one copy of the page rather than two: the
declaration that does that never changed, and the test that counts it is unchanged too.
Your place in a thread does not move when you vote.

### Fixed — replying to a comment no longer sends you to Reddit's page to finish

`Reply` sits in the same part of Reddit's page as the vote buttons and was missing for the
same reason. When it could not be found, Sheddit revealed Reddit's own comment and carried
your draft into its box — a real fallback, and still there, but it took you off the layout
you were reading. That control is now resolved in place, so an ordinary reply is posted
from Sheddit's own box.

### Unchanged

Voting on posts, which never had this problem. An arrow that still cannot reach a control
after waiting for it says so, exactly as 0.45.0 did — and stops saying it if the control
turns up.

---

## 0.45.0

Both of these came from one signed-in session on a real thread, and both are about a
control that looked live and was not.

### Fixed — you could not type into the reply box, and the keystrokes did damage

The box focused correctly and then swallowed everything: not one character landed, while
every keystroke reached Reddit as a keyboard SHORTCUT. `h` hid the post being replied to,
and one key navigated to the submit page and took a long draft with it. Reddit's own
composer on the same page typed normally, which is what put the fault on this side.

It is one fault, not two. Reddit runs a document-level key handler that decides whether a
key came from somewhere text goes. Sheddit's box is a plain `<textarea>`, but it sits
outside Reddit's app entirely — a sibling of it — so whatever that check reads, it does
not recognise it. Having decided the key is a command, the handler cancels the event, and
inserting the character is the thing being cancelled. The shortcut firing and the text not
appearing are the same moment.

Keys aimed at Sheddit's own boxes no longer reach that handler. They are also not
cancelled by Sheddit, which is the half that makes typing work rather than merely stopping
Reddit — and the guard is scoped to those boxes alone, because swallowing keys across the
page would be a worse bug than the one it fixes. Three separate checks hold those three
properties apart.

### Fixed — a comment vote said nothing when it could not work

Voting on a comment was a silent no-op: arrow dead, score still, nothing on screen. Post
votes on the same page worked and persisted. The only record was one console warning per
page, which nobody sees.

The cause is not a renamed selector, and this is worth stating plainly because it looks
exactly like one. Reddit builds a post's vote buttons into the post itself, so they are
there whenever Sheddit looks — which is why posts work. A comment's buttons are built only
when the comment is on screen **in Reddit's own layout**, and Sheddit's layout is what you
are looking at instead: the native page is collapsed to a one-pixel box, so no comment is
ever on screen there and the buttons are never built. There is nothing to click.

So what this release fixes is the pretence. A comment arrow that cannot reach a control
now says so — dimmed, not clickable, with an explanation on hover and for screen readers —
and nothing is drawn as though the vote had been cast. Comment voting remains unavailable.
Whether it can be recovered is written down as an open question with the experiment that
would answer it, rather than guessed at.

## 0.44.0

A second adversarial pass over the source, run as twelve independent readers with every
finding then attacked by three others whose job was to kill it. Twenty of twenty-five
survived that and are fixed here; three were killed correctly and are not. Nothing in this
release came from a user report, and one item is a security fix that shipped in every build
from 0.33.0 onward.

### Fixed — a crafted old.reddit link could run script on your reddit session

`targetFor()` treated the login wall's `dest` as hostile and checked its host, which is
half of the pair that makes a destination safe. `new URL('javascript://reddit.com/…')`
parses with hostname `reddit.com`, so the host check passed it; the hostname rewrite keeps
the scheme deliberately, for the port the packed suite needs; and the result is handed to
`location.replace()`, which runs a `javascript:` URL.

The payload goes in the QUERY, and that is what let this survive a reading of the file.
`classify()` gates the PATHNAME, so `/x%0aalert(1)` is refused as a page Sheddit does not
render and the whole shape looks safe. Put the same payload after a `?` on a path Sheddit
DOES render and the pathname check is satisfied while the script rides across untouched:

    javascript://reddit.com/r/aww/?x=%0aalert(document.domain)

In JS the leading `//…?x=` is a line comment, the `%0a` ends it, and what follows executes.
The scheme is now checked on the one line that decides. The test uses the query form for
the same reason the bug needed it: a row written with the path form passes without the fix.

### Fixed — a live post that talks about removals was drawn as a removed post

`removalOf()` walks every element under the post testing Reddit's sentence against
textContent, and a `<shreddit-post>` carries the author's own title and selftext in that
same light DOM. A live thread titled *"This post was removed by Reddit — anyone know
why?"* therefore matched itself and came out as a dead end: old reddit's `removed` stamp on
the listing row, and on the comments page a removal notice whose text is the author's own
title. r/ModSupport, r/undelete and r/help are made of those titles.

Neither existing guard could catch it — the title anchor IS the innermost node, and a title
is under the length ceiling rather than over it. The author's regions are skipped before
the sentence is tested, erring in the direction this project had already chosen twice: a
tombstone over live content is the worse of the two errors.

### Fixed — three things about leaving a page, and arriving at the next one

- **Navigating away from an empty listing painted "there doesn't seem to be anything here"
  over the incoming page** — and threw away the deadline that route had just armed, so a
  feed we could not read left the reader on a false empty notice permanently. onRoute runs
  pre-commit, so the DOM it reads is the OUTGOING page; the shortcut is now restricted to
  the document we were served, which is the case its own comment describes.
- **A failure left the reveal latch set**, so the next navigation skipped the blackout —
  native Reddit fully visible for the whole incoming load — and mounted the loading line
  with neither gate class set, which no stylesheet has a rule for.
- **A load in flight wrote its verdict into the route that replaced it**, crediting a page
  that loaded nothing and clearing `busy` for a load the new page never made.

### Fixed — a settings change broke the next comment-sort click

`watchSettings()` re-ran the route with one argument, storing an undefined path where the
sort-swap latch reads it. The next `?sort=` click on a thread concluded it was not a sort
swap and skipped the un-stamp that keeps the post row alive — leaving a thread with no
submission and no sort strip, permanently, from a press on Sheddit's own header.

### Fixed — three ways the account corner spoke to nobody

- A top-level comment was credited to any comment arriving anywhere on the page, and the
  paginator delivers batches inside the same window. The form closed on somebody else's
  comment and took the reader's draft with it while Reddit still held unposted text.
- The log-out fallback revealed Reddit's avatar button instead of the drawer — the contract
  matches both and the button sorts first — and then hid the panel holding the log-out
  control behind our own class.
- Pressing log out closed our menu, because the flow's first act is a programmatic click on
  Reddit's avatar button and the corner reads any outside click as dismissal. Every message
  it then wrote went into a hidden element: unreadable, and unannounced.

### Fixed — pictures, and the controls over them

- An image post's comments page drew the picture twice: once open, once behind a listing
  expando carrying the identical URL, so pressing `[+]` stacked a duplicate and doubled the
  post's height.
- With Thumbnails off, an adult picture could never be revealed at all. The gated box held
  only its absolutely-positioned button, and height 0 with `overflow: hidden` clipped that
  button out of existence.
- Every comments page printed a stray listing rank "1" beside the submission.

### Fixed — the update check's two clocks, and one check per browser start

The staleness nudge measured from the last ATTEMPT rather than the last answer. A reader
whose network cannot reach GitHub attempts on every browser start, so the count never aged
past a day — and the nudge exists for precisely that reader. It now reads a clock only an
answer moves. Separately, `onStartup` and `onInstalled` can both fire at one browser start
and nothing serialised them, so two requests could leave at once.

### Fixed — the night and carbon palettes could not be read on two controls

Both fills are theme-owned and the ink was hardcoded white. Measured: white on night's
`--shd-nsfw` is 2.78:1 and on its `--shd-tab-text` 2.42:1 — under the 4.5 floor and under
even the 3:1 large-text one, on the themes chosen by readers most likely to be in a dark
room. The ink is the page background now, which lands between 5.17:1 and 7.14:1 across all
five.

### Fixed — the tab bar, and a subreddit named after a sort

`/r/all` and `/r/popular` are subreddits by every test route.js applies, and the bar
already carries a tab for each — so they were named twice, once unmarked and once selected,
while the front page was marked not at all. Separately, `sortOf()` matched a sort name
anywhere at the end of a path, so `/r/top`, `/r/new`, `/r/best`, `/r/rising` and
`/r/controversial` — all real subreddits — came up with that tab bolded and, for the two
timed sorts, a `links from` window strip over a listing it cannot change.

### Documented — four places the docs had drifted from the code

The options page said the adult opt-in "does not affect video"; it has gated video since
0.30.0. ARCHITECTURE §5.2 said `oldreddit.js` ships with "no route"; it ships with route.js
and depends on it at runtime. The auto-check tooltip promised "at most once a day" for a
twenty-hour floor. And the update link told Firefox readers to open `chrome://extensions`.

### Not fixed — the teardown's own scroll clamp

One of the twenty is recorded rather than repaired. Removing `#shd-root` collapses the
document, the browser clamps the scroll to the top, and that scroll event lands after
`reset()` has cleared the flag that says whether the reader has touched this page — so a
navigation from a scrolled page starts with the unprompted-fill bounds released. The
finding was reproduced in a real engine and is not in doubt.

Three fixes were written and all three were reverted: the first forced a synchronous layout
from inside a scroll handler and made the reader's position vanish on half of all
navigations, the second helped without fixing, and the third moved the failure to the
unprompted fill. Each was judged on four or five runs of a test whose own failure rate is
about half, which is not a sample that can tell a fix from a coincidence. The measurements,
and what would actually settle it, are in docs/engineering-log.md as open question 14.

### The method, since it is the part worth reusing

Every logic fix here carries a mutation row that was verified to fail the suite before it
was recorded. That check caught six tests of my own that were green while pinning nothing:
one seeded a field the merge preserves either way, one seeded it before the build date
where the floor decides the answer regardless, one asserted a class name that does not
exist, one skipped the build so the mutation never reached the bundle under test, one read
diagnostics that only publish on a refusal, and one booted fresh jsdom windows mid-block
and killed the enclosing test's handles. A passing new test is not evidence of anything
until the thing it describes has been removed and watched to fail.

---

## 0.43.0

A full read of the source, the manifest, the packaging and the docs, plus a live run
against Chrome. Nothing here came from a user report; most of it is the gap between what
the code does and what the documents say it does, which for a project whose stated point
is being checkable is the class of defect that costs most.

### Changed — Sheddit only runs on the Reddit it rebuilds

The content scripts matched `*://*.reddit.com/*`, so they loaded on every subdomain.
Measured live on `business.reddit.com` — a marketing site with no feed at all — which
came back blanked, carrying `visibility: hidden` plus the extension's version and theme
stamps, and stayed that way until the 1500ms deadline let go. `ads.`, `mod.`, `chat.` and
`support.` are the same shape: separate applications with their own markup.

The cause is that route classification reads the URL PATH and nothing else, so `/` on any
host looks like a listing. Both fences are in place now, because a match pattern is one
careless edit from widening again: the manifest matches `reddit.com`, `www.` and `sh.`,
and the blackout refuses any host outside that set.

### Fixed — the startup version check could repeat without limit

The rate limit read a timestamp that was only written when a check SUCCEEDED. For anyone
whose network cannot reach GitHub — a corporate proxy, a filtered resolver — nothing was
ever stored, so the limit never applied and a request went out at every browser start and
every extension update, indefinitely.

Every attempt is recorded now, successful or not. A failure is charged a shorter floor
than an answer (an hour against twenty), so a single blip does not silence the check until
tomorrow while a persistently unreachable server still cannot produce a loop.

### Fixed — a reply that might have posted was offered for posting again

When a reply is saved, Sheddit types it into Reddit's own composer and presses Reddit's
own submit. If something goes wrong BEFORE that press, revealing Reddit's box with the
text already in it is exactly right. One failure happens after it: the press went through
and no comment appeared in time, which looks the same whether the post was slow or failed.
Sheddit was treating that like the others — handing Reddit's composer back with the same
text and inviting another press, which could post a slow reply twice.

It now says the reply may already have posted, opens Reddit's page so the thread can be
checked, and carries nothing across. The draft stays in Sheddit's own box, so sending it
again is a deliberate act.

### Fixed — old.reddit links to pages Sheddit does not draw

The redirect rewrote every path. `/prefs/`, `/message/inbox/`, `/r/x/about/modqueue`,
`/r/x/wiki/…` and the `.compact` variants either differ on `www.reddit.com` or do not
exist there, and Sheddit hands all of them back untouched anyway — so the hop broke
old.reddit for the readers who can still use every part of it, and did so by default.
Those links stay where they are now; the hop applies to the pages Sheddit actually draws.

### Documented — Sheddit answers Reddit's 18+ prompt for you

On a subreddit marked adult, Reddit covers the page with a dialog asking whether you are
over 18, and Sheddit has clicked its affirmative button since 0.3.0. That is deliberate:
a dialog that is merely hidden leaves Reddit's scroll lock in place and the session
treated as unattested, so the page underneath half-works.

What was wrong is that nothing said so. The privacy policy said Sheddit "never acts on
your behalf", the security policy said it "cannot act on your account", and neither store
submission mentioned it — while for a signed-in reader the click puts an age affirmation
on a real account. It is described in full now, under its own heading in `PRIVACY.md`, and
in `SECURITY.md`, the README and both store answers.

The targeting was also wrong, and that is fixed rather than described. The dialog was
matched by `configured-xpromo`, which is Reddit's cross-promotion container and dresses
"Open in app" interstitials too, and the affirmative test accepted a bare "yes" while the
decline test did not recognise "Not". A promotion offering **Yes** / **Not now** therefore
satisfied every guard. Two independent narrowings now: the dialog must be the blocking
modal variant, and the affirmative must mention 18.

### Fixed — documents that asserted things the code did not do

- The README's privacy section said the version check runs "never on its own", a hundred
  lines below its own install section describing the startup check.
- `PRIVACY.md` offered a checkable test — a `grep` that "returns exactly two hits" — and
  it returned three. It listed eleven settings keys where there are fourteen, missing
  precisely the three that are not display preferences; said the update record is written
  only on a button press when a fresh install writes one at startup; and its policy
  changelog stopped at 0.29.0 across four releases that changed behaviour.
- Both store-submission answers said the only request is the video manifest.
- `SECURITY.md`'s "No network requests of its own" had been false since 0.29.0.

`PRIVACY.md` also gains a **What the page can see** section. Nothing leaves the browser,
so the policy was literally true — but the extension's version and chosen theme sit on
`<html>` where Reddit's own scripts can read them, and for a project about not being
profiled that belongs in the policy rather than being left to be found.

### Fixed — smaller, defensive

Row lookups interpolated a Reddit post id straight into a CSS selector; cloned comment
bodies kept any `<script>`, `<iframe>`, `<object>` or `<embed>` in them, which a clone
revives on insertion; one username parse could throw on a malformed escape and spend an
error-budget slot; the main-world history patch had no guard against a double injection;
and the packager shipped `.DS_Store` inside both store zips, which also made the package
check fail on any machine but the one that created the file. None had been observed to
break a page. The dead settings-merge in the options writer was removed rather than
wired: it spread a key that does not exist and had never done anything.

### Tests

**A review of the test suite found twenty-one mutation rows whose anchors no longer
matched any code**, so those bugs were going untested while the sweep reported a clean
run — an `ANCHOR MISS` is neither a pass nor a failure, and only failures were counted.
All twenty-one are repointed, and a miss now fails the sweep. So does a browser suite that
ran without a browser, which looked like a result in both directions: skipped, every row
reads as surviving; forced to fail, every row reads as *caught*.

`test/anchor-check.sh` answers the same question in a minute without running a suite, and
generates its check from the mutation file on every invocation — the first version was a
snapshot and quietly reported rows that had already been fixed.

Thirteen new rows, each watched go red. Four of them needed a test written first, because
the fix they guard had nothing asserting it at all.

## 0.42.0

### Added — the account corner opens, and log out is in it

Reported the day 0.41.0 landed: *"the LOGGED IN and user icon are not clickable, only
preferences is"*. They were not. The corner named you and drew your avatar and neither did
anything — the one part of it that answered a click was the smallest word in it. That is
the same defect 0.41.0 fixed one level up (a thing that looks like an account area and
behaves like a caption), so the corner is now what it looks like: **a button**.

It opens a menu of Reddit's own account destinations — *my profile*, *saved*, *messages*,
*preferences* — ending in **log out**. Everything but the last is an ordinary link: the
profile is a page Sheddit renders itself, the rest are pages it hands back untouched. The
menu is built when it opens rather than when the header is drawn, which is what lets a
username that hydrates late still appear; the two items that need a name are simply absent
until there is one, and `log out` never needed one.

**Log out presses Reddit's own control.** Sheddit does not and cannot build a logout
request — that is a POST carrying Reddit's own CSRF token, and forging one would be the
first request this extension has ever made. So it does what the reader would do: open
Reddit's user drawer, find the item in it, click it, and let Reddit end the session. Then
it *measures* the outcome — the page has to stop carrying a logged-in signal — before
reloading, because every delegated action in this layer measures rather than assumes, and a
logout that quietly did not happen is the worst kind to report as done.

One rule here is stricter than anywhere else in the codebase. The text matcher is anchored
(`^log out$`) where the reply expander's deliberately is not, and when more than one control
in the drawer says exactly that, Sheddit clicks **none** of them and shows Reddit's own menu
instead. That is the age gate's rule, applied to the one action with no undo: a mis-clicked
reply costs a comment, a mis-clicked session costs the session. Every miss lands in the same
place — Reddit's drawer, revealed in place, one visible click away.

### Added — logged out, the corner says so, and links to the login page

The other half of the same report. The corner previously vanished when it saw no session,
which answers *am I logged in?* only if you already know the corner exists. It now says
**logged out**, and that word links to Reddit's login page.

**This reverses a rule the project has carried since the beginning**, and the reversal is an
owner decision rather than a drift, so it is written down in CONTRIBUTING beside what
survives of the old rule. The objection was always to Reddit's *unremovable interstitial* —
a wall that rises half a minute into reading with no close button — not to a reader who
keeps an account being told where the door is, once, in the corner where a door has always
been. Nothing nags, nothing interrupts, nothing appears unbidden mid-page, and the whole
corner is gone if the account setting is off. That setting's label and the options page copy
now say so, since it no longer only concerns being logged *in*.

### Changed — one test guard learned the difference between a tab and a door

`every href our own chrome renders is a route we handle` exists because a sort tab that
classified as `OTHER` dropped the reader out of the extension (bug 10). The account corner's
links are the opposite case on purpose: *preferences*, *messages* and the login page are
Reddit's own, and landing on native Reddit is what they are for. The corner is exempt from
that guard and has its own rule instead, so neither claim quietly weakens the other.

---

## 0.41.0

### Added — an account corner, at the far right of the header

Reported as *"the plug-in has no way to tell you if you're logged in or not"*, and the
report was right about the effect while the extension was, technically, already saying so.
0.34.0 put the word **logged in** in the middle of the header, next to the theme buttons,
in the theme label's grey. Read it in place and it is a caption on the theme bar. The one
piece of furniture every Reddit user has looked at for a decade — the account area at the
top right — was not there, so the honest conclusion was that Sheddit had no idea who you
were.

It is there now, and it carries what old reddit's `#header-bottom-right` carried:

- **your avatar**, the one Reddit already drew in its own header. Our `<img>` points at the
  same URL the browser has already fetched, which is the arrangement thumbnails have always
  had — no request of Sheddit's own, then or now.
- **your username**, linking to your profile — a page Sheddit renders itself.
- **preferences**, linking to Reddit's own account settings. That route is one Sheddit
  hands back untouched (`route.js` → `OTHER`), which is why the door works today rather
  than eventually: Reddit's settings page is the right page, and reimplementing it is the
  work CONTRIBUTING says not to do.

**It appears only when the layer is on**, which is to say: you are logged in to Reddit
*and* you have not turned *Use my Reddit account* off. For a logged-out reader the header
is unchanged, and a test asserts it — the absence is how the header says *no session here*.

**When the name cannot be read, the corner still stands** and still says the session is
live, as plain text rather than a dead blue link. That is not a nicety: the contract that
finds your name (`C.SESSION.username`) is a candidate, unverified against a signed-in
reddit.com, because the signed-in probe dumped `shreddit-app`'s attributes and there is no
username among them — `loid` is a tracking id, not a name. So the name is read out of the
profile link in Reddit's own header, and a miss costs the name and nothing else.

**The failure this feature had to be incapable of** is greeting you by a stranger's name.
Every post on the page links to its author's profile, so a `/user/` lookup that was not
scoped to the header would find one of those and put it in the corner as if it were you.
Every clause is header-scoped, the name is read out of the href and the whole path has to
match `/user/<name>/` — a profile tab names a page, not a person — and the lookup walks
*every* candidate rather than validating only the first, so Reddit's own `/user/me/` alias
sitting in front of the real link costs nothing. Four of the five new mutation rows exist
for that one sentence, and `verify:live` now asserts the resolved name is never an author
on the page it read.

Next, and deliberately not now: a dropdown on the corner (messages, saved, logout) is what
old reddit grew into, and every item in it is an auth-gated action that has to be delegated
to a control Reddit rendered — the account layer's whole discipline. One at a time.

### Fixed — a mutation row that reported SURVIVED because the suite never ran

Not shipped code; a hole in the thing that proves the tests have teeth, and worth recording
because it is this file's own thesis turned on one of its rows. The new row for the missing
username injected `null && h(...)`, and bash left the escaped ampersands in — so the
mutation wrote invalid JavaScript, the bundle would not parse, `test/run.js` died before
printing a single result, and `grep -c FAIL` counted zero. It reported SURVIVED for a
mutation the suite catches four times over. Rewritten without a shell metacharacter, and
the row now carries the story so the next person writing one does not spend the afternoon.

---

## 0.40.0

### Changed — a gallery is a slideshow, not a row

A gallery post now shows one frame at a time, with a `‹ 2 of 6 ›` control underneath it,
replacing the sideways-scrolling row from 0.38.0.

The shape matters more than it looks. Every frame Reddit resolved is in the page either
way — that is what 0.38.0 fixed — and the only question is how many of them are on screen
at once. Stacking them all buries the thread: a twenty-frame post pushes the comments off
the bottom of the document, on a page whose job is the comments. A sideways row keeps the
page short but moves the overflow into a box that then has to scroll, and a row of
full-width pictures is the easiest way there is to make the whole document scroll sideways
instead. One frame at a time has neither problem: the box is the size of one picture
whatever the deck holds, and nothing overflows anything.

Two consequences worth stating. The control wraps at both ends rather than greying out at
the first and last frame — an arrow that ignores a click is a control that does not work,
and a gallery is read round in a loop more often than it is read once. And because the
frames waiting their turn are genuinely hidden rather than merely off to the side, the
browser does not fetch them: a twenty-frame gallery costs one picture until the reader asks
for the second, where the row downloaded whatever it drew.

A frame that hydrates after the post was consumed still joins the deck, and joins it
without moving the reader: it lands at the end, the label gains a frame, and a gallery
being read at frame 2 when frame 6 arrives is still showing frame 2 afterwards.

Under all of it is one line of CSS that would otherwise fail silently in every browser and
pass in every jsdom test: the frames are hidden with the `hidden` attribute, and any author
`display` declaration beats the built-in `[hidden] { display: none }` — which the picture
element has. Without the counterpart rule the whole deck paints at once and the slideshow
is the stack it replaced. The stylesheet lint requires the pairing statically and the
layout suite measures the consequence, because the two are different claims.

## 0.39.0

### Fixed — a picture rendered at 640px with the full-size copy in the same element

Reported alongside the gallery frames, and the same shape of cause: the data was there and
the rule that chose between candidates could not see it.

Reddit offers a post's picture twice. `i.redd.it` serves the file as uploaded;
`preview.redd.it` serves generated variants of it, each stating its width in a `srcset`
descriptor. Since 0.19.0 the resolver has taken the widest stated width, which is the right
answer among resizes and the wrong one here — the original states no width at all, because
there is nothing for Reddit to state a width against, so it scored zero and every variant
outbid it. A post with a 4000px original and a 640px preview rendered the preview.

Ranking is now the original first, then the widest stated width among what is left. An
original cannot be smaller than a resize of itself, so this needs no measurement to settle
and no threshold to tune. Both halves are pinned separately: a post carrying an original
must render it, and a gallery frame carrying only resizes must still pick the widest, which
is what stops the new preference swallowing the rule underneath it.

Thumbnails are deliberately untouched. They resolve by a different path that reads the
element's own `src`, and routing them through this ranking would make every 70px tile in a
feed download a full-size upload.

## 0.38.0

### Fixed — a gallery post showed only its first picture

Reported from live use with the diagnosis attached, and the diagnosis is the reason this
was one line rather than a feature: a six-frame gallery rendered frame 1 and stopped, while
every one of the six URLs sat in the page the whole time.

Reddit gives a gallery's first frame a real `src` and parks each later frame's URL in a
separate attribute, leaving the `src` empty until its own carousel advances to that frame.
Under this layout the carousel never advances — it is replaced, so it sits inert at zero
size with its controls hidden — and the resolver, which read `srcset` and `src`, therefore
found exactly one picture and then waited for frames that could not arrive.

That is the same shape as the feed's pagination and the comment action row: Reddit's lazy
machinery is driven by interaction with a native tree this extension hides, so waiting on
it is waiting for something that cannot happen. The answer is the same too — read what is
already there rather than trying to drive it. The frames were never missing.

The lazy URL is read as an unranked candidate, so it can only fill a frame that would
otherwise be empty and can never outbid a real responsive set — a frame Reddit has already
shown keeps its best resolution rather than dropping to whatever was lazy-listed.

The fixture is what let this ship: it gave every frame a real `src`, which cannot tell a
resolver that reads the lazy attribute from one that does not. Its later frames now carry
no `src` at all, and its first frame carries both — the shape a hydrated frame actually
has, and the only one that can catch a candidate wrongly outranking the set.

### Changed — a gallery's frames read sideways

Stacking six pictures down the page buries the comments under the post. The frames sit in
one row now and scroll inside their own box, which is the shape a gallery has everywhere
else. A single picture is untouched: one frame is a picture, several are a gallery, and the
decision is made from what the box actually holds rather than from the post's type — a
frame that arrives late turns a lone picture into a gallery, and that is exactly the moment
it should stop being stacked.

The overflow belongs to the strip and to nothing above it. A row of pictures is the easiest
way there is to make the whole document scroll sideways, so the geometry suite asserts both
halves at two widths: the strip scrolls, and the page does not. Refusing to wrap is what
makes a strip a strip, and it is only safe because that scrolling exists — css-lint now
requires the pairing, so a row cannot opt out of wrapping without opting into scrolling.

## 0.37.0

### Added — the update check runs once when your browser starts, and you can switch it off

A hand-installed extension never updates itself, and this one chases Reddit's markup — so
"Sheddit stopped rendering comments" and "you are several builds back" are frequently the
same report. Since 0.29.0 the header has carried an **updates** control that answers that
question, and it only ever answered when pressed. The reader who most needs it is by
definition the one who set this up months ago and has not thought about it since, which is
exactly the reader who never presses it.

So the check now also runs once at browser start, in a background worker that does nothing
else. Three properties keep it honest, and each is asserted rather than intended.

**It is a switch.** `auto: on/off` sits directly under the control it feeds, in Sheddit's
own header, and the same setting is on the options page. Off means no request leaves at
startup at all; the button still answers on a click exactly as before. On by default.
Storage that will not answer counts as off, deliberately: a browser that cannot report the
setting cannot report that it was left on, and the safe direction for a request a reader is
entitled to refuse is not to send it.

**It is rate-limited**, because "at browser start" is not a rate. A machine restarted six
times in an afternoon sends one request, not six — the floor is read from the stored
answer's own timestamp, so the frequency is bounded by the clock rather than by how someone
uses their computer.

**It asks GitHub, and there is still no server of this project's own.** The request is the
one the button already made: the same static version file, no cookies, no referrer, nothing
about the reader. What is honest to say, and what PRIVACY.md now says, is that GitHub see
what any host sees when a browser asks them for a file — an IP address and a timestamp.
That was true of the button too; the difference is only that it can now happen without a
press, which is what the switch is for.

The worker writes its answer into the same stored record the header already reads at boot,
so the result surfaces on the next Reddit page through code that already existed. It does
not render, notify, badge, or open anything — a worker that could put something on screen
would be a second UI path with nothing behind it.

Firefox takes an event page rather than a service worker, and Chrome's key is silently
ignored there — so the derived manifest converts it, which is the packaging half of the
same class of failure as the realm-crossing bug: right on one browser, quietly absent on
the other. The two files that must agree on the version URL and the storage key are
separate scripts with no shared scope, so those literals are written twice and asserted
equal, the way the pagination bridge's protocol literals already are.

## 0.36.0

### Fixed — a deleted thread looked exactly like a live one

Reported from live use: a post Reddit had taken down rendered as an ordinary one — a
`[deleted]` author, a body, and nothing anywhere saying it was gone. Modern Reddit says so
plainly on the same page. A reader in this layout had no way to tell a dead thread from a
live one, which is the kind of omission that wastes a click and then some reading.

The cause is this extension's one idea meeting its third consequence. Post data is read
from attributes on `shreddit-post`, and **removal is not an attribute** — nothing on the
element flags it. Reddit states it in rendered copy instead, so the copy is the contract,
matched the way the *N more replies* control and the age-gate buttons are matched: by
text, because no stable attribute has been captured. The phrase is the reported sentence
widened only to its known sibling, since Reddit uses the same shape for a moderator or
filter removal as for a poster's own deletion.

The comments page shows Reddit's own sentence rather than copy of ours, because the
sentence is the thing that distinguishes the cases — deleted by the poster, removed by a
moderator, removed by a filter — and inventing one would flatten all three into a guess.
It is added beside the post's text, not in place of it: a removed post often keeps its body
on screen, and dropping content we were handed would be its own quiet omission. Listing
rows get a one-word `removed` stamp beside the title, where old reddit put the `nsfw` one
and for the same reason — it says the row is a dead end before a click is spent on it.

Deliberately **not** keyed on the author reading `[deleted]`, though that looks like the
obvious signal: a post whose author deleted their *account* reads the same way while the
post itself is perfectly readable. A tombstone over live content is the worse of the two
errors, so the sentence is the only trigger, and a miss leaves the post rendering exactly
as it did before.

## 0.35.0

### Fixed — a slow page sat black with nothing to say it was loading

Reported from live use: a heavy thread showed nothing at all for six to eight seconds
before the layout appeared. Nothing was wrong — the page was arriving — but a blank
viewport says exactly as much as a dead one, and the reader has no way to tell them apart.

The blackout itself is deliberate and stays. Real Reddit streams its HTML, so the moment
the page is readable comes well after the moment it starts painting; dropping the blackout
early shows the native feed and then snatches it away, which is worse. What was missing was
an occupant for the window it holds. There has been a `loading…` line since the sort tabs
got one, but it was only ever mounted mid-session, on the reasoning that a first load's
wait is short — which is true right up until it isn't.

It appears on a first load now, and only when it earns its place: not until the wait has
already run past the first check, so a page that arrives quickly never flickers one, and
never on a route Sheddit hands back to Reddit, where our own text over Reddit's page would
be the bug rather than the fix.

### Added — every page says which build it is

The failure card has always printed the version, and that covers the case where something
breaks. It does not cover the far more common one: a report about a page that WORKS, where
the first question is which build produced it. Two rounds of live diagnosis were spent on
the wrong version for want of an answer. `<html>` now carries `data-shd-version` on every
page, so the question takes one look instead of a guess.

## 0.34.0

### Added — voting, replying and posting, for a reader who is already logged in

The first cut of a logged-in version, by request, and deliberately no wider than the three
things asked for: **vote**, **reply**, **post**. Sheddit's identity does not move — it still
never logs in, never calls the API, never reads a cookie, and a logged-out reader's page is
asserted to be exactly 0.33.0's. What changes is for a reader who is *already* logged in to
Reddit in this browser, because old reddit's arrows should register for them, and until now
they were decoration.

**Vote.** The arrows on a post row *and* on a comment (which had no handler at all before)
forward a click to Reddit's own vote button for that item, resolved at click time from the
hidden native element — the delegation tier ARCHITECTURE §5 has always described, now with
the state mirrored back. The lit arrow and the score take the vote's colour, the score
moves with the vote, clicking the lit arrow un-votes, and a post you had already voted on
comes up lit once Reddit's bar hydrates. Where Reddit's button says which way you voted
(`aria-pressed`), that answer wins over our optimistic guess, so a vote Reddit refuses goes
dark again; where it exposes no state, the arrows keep their own toggle and never
contradict the page. A hidden comment score stays *score hidden*.

**Reply.** `reply` on a comment opens an old-reddit reply box under it — a textarea, *save*
and *cancel* — and a thread carries a top-level comment box above the sort strip. *Save*
does not build a request: it clicks Reddit's own reply control for that comment, waits for
Reddit's composer to mount, puts your text into Reddit's editor (a textarea in markdown
mode; a rich-text field otherwise, fed through the browser's own editing command so the
editor sees a real input), and clicks Reddit's submit. Then it **measures** the outcome —
the new comment arriving under its parent — rather than assuming the click worked, which is
the lesson of the *N more replies* control (log bug 70). Reddit's own code owns the auth,
the request and the error handling; the pipeline renders the comment Reddit inserts, nested
where Reddit put it. Every step that can miss has the same floor: the box **stays, with
your draft**, the status line names the step that failed, and Reddit's own composer is
revealed in place so you can finish there and come back.

**Post.** Old reddit's two sidebar doors — *Submit a new link* and *Submit a new text post*
— onto Reddit's composer for the current community (or the site-wide one on the front
page), with the type in the query. Posting is the one of the three that is *not* delegated
in place: the composer is a whole page with its own rules, it is one of the routes
CONTRIBUTING says to leave completely untouched, and it still is — Sheddit hands it to
Reddit and picks the page back up on the post that results.

**Who it is on for.** `SHD.session` reads the page for a logged-in header — the avatar
button that opens the user drawer — and requires an *affirmative* signal: with no signal
either way the answer is logged out, and Reddit's own *Log In* button vetoes. That
asymmetry is the load-bearing decision. An absence-based test ("no login button, so logged
in") would switch this layer on for the primary, logged-out reader the day Reddit moved a
button, and a broken reply box is worse than none; a wrong contract the other way costs a
logged-in reader a feature they can still reach through Reddit's own controls. A new
setting, *Use my Reddit account when I am logged in*, on by default, turns the whole layer
off for a reader who would rather read with their account and have Sheddit behave as it
does logged out. The header says *logged in* when the layer is on, so nobody has to vote to
find out.

**What is unverified, stated plainly.** Every one of the new contracts — the logged-in
header signals, the per-comment reply control, the composer's host, editor and submit, and
the vote-state attribute — is a candidate shaped from ordinary use of the site and driven
end to end only against fixtures that model it. The measurement that settles them is one
signed-in run of `npm run verify:live -- --headed --login` (the new `--login` flag opens
Reddit's login page first and keeps the profile — a plain `--headed` run is a fresh, logged-out
browser, which is why the first attempt reported the vote control NOT FOUND), whose new
**LOGGED-IN SESSION** section
reports which signals match, whether the reply control and composer are reachable and what
the vote buttons expose. It cannot be made from a container (Reddit answers datacenter IPs
with a bot shim) and has not yet been made from a desk. Until it has, the honest description
is: designed to fail towards Reddit's own controls, and asserted to do so. A report of what
a signed-in page actually did is the most useful thing a reader can send.

**Verified live the same day, signed in — and one thing found.** The first
`--headed --login` run read the page as LOGGED IN through three of the four session
signals (the fourth, `user-drawer-app`, matched nothing and is gone), so session detection
is no longer a candidate. The vote control came back NOT FOUND with 23 open shadow roots
searched, the same answer every logged-out run had given — and that turned out to be an
answer about the probe: `deepQuery` had never looked in the post element's *own* shadow
root, only its descendants', for as long as it has existed. A custom element renders its
own action bar on its own root. Fixed, pinned by a jsdom row and a mutation row — and the
run after the fix found them: `<button upvote aria-pressed>` and `<button downvote
aria-pressed>` in the post's own shadow root, exactly the contracts shipped. **Voting is
verified reachable for a logged-in reader.** A fourth run verified the top-level composer
too — every host clause matched, the editor is Reddit's Lexical rich-text field, the
submit reads *Comment* — which is the shape the reply box drives. A fifth run, waiting for the
action row to hydrate, found the per-comment reply control too — a bare `<button>` whose
only handle is the text *Reply*, so it is matched by text, scoped to the comment, the way
the *N more replies* expander already is — and the comment's own vote buttons beside it.
Every contract a probe can read without posting is now read. What remains is the by-hand
check: reply to a comment of your own and watch it land, or watch the box fall back to
Reddit's composer with your draft in it. Also seen and recorded: the logged-in `/r/programming/` listing answered
27, then 0, then 1 post across three loads, where a logged-out load answers 27 every time —
open, and measured from here on.

**Tests.** Ninety-two new assertions across seven sections in `test/run.js`, driving the layer
through a modelled logged-in Reddit (vote buttons carrying `aria-pressed` and a reply control
in an open shadow root, a composer that mounts on click and inserts the posted comment); the
logged-out sections assert nothing new appears. Twenty-four new mutation rows, each watched go
red. Voting on a comment, a standing vote, a bar that exposes no state, a refused vote, a
hidden score, both editor kinds, a composer that never opens, a missing reply control, a
composer already open on a *descendant* (a comment's subtree holds its descendants'
composers — §1.4 for composers), the top-level box, both submit doors classifying as routes
Sheddit hands off.

### Fixed — a logged-in thread came up as the failure card

The first page opened signed in with this build was a comments page, and it raised the
error card with numbers that contradicted the card's own copy: 52 elements processed, none
rendered, no errors, none rejected. The rows had been drawn. Reddit then rewrote the
thread's URL in place — the same page, the same elements — and Sheddit treated that as a
navigation: tore its layout down and swept for new content, which skips everything it had
already rendered (that skip is deliberate; it is what keeps an old sort from being drawn
into a new one, bug 34). Nothing was left to draw, and the deadline called it a failure.

Pre-commit, a rewrite and a navigation look the same. At the deadline they do not: a
navigation has replaced the elements by then, a rewrite has left every one of them in the
document. So the deadline now re-adopts stamped sources that are still connected — once,
synchronously — before it accuses anything, and the thread comes back on its own. Not
caused by the account layer, but found by it: this was the first signed-in page the
renderer had ever been on, and a signed-in Reddit does more to the URL bar. Engineering log
bug 95; pinned by a jsdom row that performs the rewrite and a mutation row.

### Changed — the scope statement

CONTRIBUTING's *Scope* said voting was deliberately not a supported feature, which was true
and is not any more. It now says what is: logged-out reading is still the target and the
thing every fixture defaults to; nothing that needs a session may render for a logged-out
reader; and anything auth-gated that does render is a click forwarded to Reddit's own
control, never a request of ours. The composer route stays out of bounds.

---

## 0.33.0

### Added — a link to old.reddit.com now opens the page instead of a login wall

`old.reddit.com` has stopped serving anyone who is not logged in. Every path there answers
`302 → /login/?reason=lor2&dest=…`, and that login page answers 403 — so an old link, an
old bookmark, or somebody else's post pointing at old reddit is a dead end with nothing on
it.

**The bug this fixes is not the wall, it is who gets blamed for it.** The page a reader
lands on has no layout, no header and nothing of Sheddit's anywhere on it, which is
precisely what a broken extension looks like. Reddit retired a host; the extension that
happens to be installed takes the report. That is the same argument that put the failure
screen in front of a render failure rather than silently handing the page back (bug 52),
arriving through a host Sheddit was never on.

So Sheddit now catches those links and opens the same page on `www.reddit.com` — where it
loads, and where Sheddit draws it in the old.reddit layout the link was asking for — behind
a short notice: *Old Reddit detected, Sheddit redirecting…*, with the destination as a
link and a line saying Sheddit did this on purpose and where the switch is. An unexplained
hop between two hostnames is the next thing an extension gets blamed for, so it is not
unexplained.

**The page you asked for comes out of `dest`, not out of the host.** The 302 happens on
Reddit's side, so no document is ever created for the URL that was clicked — by the time
anything of ours runs, the address bar says `/login/`. Swapping only the hostname there
would land you on **www's** login page: the same wall in different paint. `dest` is
followed only when it points back at reddit.com and is not itself another login wall,
because a redirector that follows an arbitrary parameter is an open redirect wearing this
extension's name.

**It stops rather than volley.** Another old-reddit redirector installed alongside Sheddit
would send you straight back, and two extensions each doing half a round trip is an
infinite one — a hang, with nothing on screen to say why. A second hop to the same page
within ten seconds stops and says so, offering both hosts as links.

**Off with one checkbox.** *Send old.reddit.com links to www.reddit.com*, on the options
page, on by default. Turn it off and old.reddit.com is left exactly as it is — which is
what a reader who still logs in there wants, and the reason this is a setting rather than
a behaviour.

Scope, deliberately: this is a single script (`src/core/oldreddit.js`) and one stylesheet,
delivered at `document_start` on that host alone. It reads no page content, makes no
request, and asks for no new permission — the `*://*.reddit.com/*` access Sheddit already
has covers it. Every other content script still excludes `old.reddit.com`, and a test
asserts it. The known limit is recorded in ARCHITECTURE.md §5.2: a content script needs a
document, so if old.reddit ever stops answering at all, Chrome's own error page replaces
the document and nothing of ours runs.

### Fixed — the release script never committed the Firefox download

`package-extension.js` has always written both zips. `refresh-zip.sh` staged only
`dist/sheddit.zip`, so every run rebuilt the Firefox one, left it uncommitted and dirty in
the working tree, and pushed a release whose Firefox link still served whatever version
someone last added by hand — 0.28.1, going by the log, against a 0.32.0 Chrome zip beside
it. Precisely the quiet failure the script's own header paragraph exists to prevent,
happening inside the script written to prevent it.

Both zips are staged now, and `test/run.js` asserts both names appear in that `git add` —
watched go red with the fix reverted, because an assertion nobody has seen fail is not
evidence. Nothing can prove the push happened; a dropped `git add` is the whole failure and
that is what is pinned.

### Changed — the README now says outright which browser is better tested

It said "tested on both browsers, Chrome more thoroughly" in a subclause of the install
paragraph, which is true and easy to read past. Someone choosing a browser deserves the
claim up front and with a reason behind it: Chrome is the primary target, three of the test
suites drive a real Chromium (packed extension, layout geometry, media playback) against
one for Firefox, and every feature lands on Chrome first. Firefox is genuinely supported and
its suite passes — it has fewer miles on it, and the README now says so where a reader
picks a build rather than only where they scroll past.

That paragraph originally shipped with a concrete instance attached — the old.reddit hop
was driven end to end in Chromium and nothing ran it in Gecko — and the instance is gone,
so it is corrected here rather than left standing. `test/extension-firefox.js` now drives
the hop too: the landing on www, and then the notice itself, held open by a second visit
the loop guard refuses so there is no 900ms stopwatch to race. The two-step was dry-run in
Chromium first, so its assertions carry measured values rather than expectations, and a
real Firefox has since run it green: 10 assertions, the suite at 50.

The comparison it was illustrating still holds, and is the honest reason the README says
what it says: Chrome has three browser-backed suites to Firefox's one, and every feature
still lands on Chrome first.

### Fixed — the mutation sweep had been running half the jsdom suite

Not a shipped bug; a hole in the thing that proves the tests have teeth, and found only
because the new rows above have their detectors near the end of `test/run.js`. The sweep
copies the tree to a throwaway directory with `tar --exclude=dist` — right for build
output, wrong for `dist/latest.json`, which is *not* build output but a committed file the
suite asserts against. Without it, `run.js` threw `ENOENT` at that assertion and stopped
there, so everything after it never ran under mutation and any row whose only detector
lives past that point reported `SURVIVED`. Two of the new rows did exactly that, which is
how it surfaced. The sweep now copies that one file in.

Worth stating plainly, because it is the same trap the script exists to catch: a suite
that *dies* and a suite with nothing to report look identical to `grep -c FAIL`. It bit
twice in one sweep: once for the missing file above, and again for the row that removes
the interstitial, which made every assertion reading the card throw. Those reads are now
null-safe, and the assertion whose two halves a missing card would both satisfy carries an
explicit guard so it cannot pass on nothing.

A third row was simply wrong, and is recorded rather than quietly rewritten: it swapped
`out.hostname` for `out.host` expecting the port to be dropped, and the WHATWG `host`
setter *keeps* the existing port when the value it is handed carries none — so the two are
identical and the mutation changed nothing. Replaced with the bug that really loses the
port: building the target by concatenating onto a hardcoded origin, which drops the scheme
along with it.

## 0.32.0

### Fixed — an empty listing came up as Reddit's page, telling you the community had no posts

Reported 2026-09-01 with the DOM state from both sides, which is the only reason this was
two bugs rather than one. `/r/DIYfail/top/` rendered in **Reddit's** dark UI — no
`shd-active`, `data-shd-waiting="empty-feed"`, zero Sheddit elements on the page — while the
same URL at `?t=all` rendered 27 rows in Sheddit's. Nothing was broken: that sub has been
quiet for years and there was genuinely nothing in the window `top` was ranked over (0
today, 1 this week, 1 this month, 10+ this year).

**The renderer never activated, because the only test for "this page is ours" was whether a
row had been drawn.** An empty feed was correctly not called a failure — and that verdict
was then treated as a reason to keep *waiting*. Waiting is right for a feed still streaming
in; a window with nothing in it has already arrived, and its answer is zero. A check that
counts posts cannot tell those apart, so the page waited for something that was never
coming: no timeout, no terminal state, no signal of any kind.

The cost was not the post list. The chrome and the listing are built in one pass, so an
empty feed cost the **whole shell** — header, tab menu, theme bar, sidebar — which is why
the page came up in Reddit's dark theme even though your theme was set and correct the whole
time. The theme survived; the renderer that applies it never ran.

An empty feed is now settled by Reddit's own no-content panel inside the feed — Reddit
stating the answer — and, failing that, by an inference at the deadline (document finished,
nothing pending, markup in the feed, no dialog up). The page then gets the full layout and
an empty listing. The distinction is deliberately strict: without the panel to go on, "a
feed with no posts in it" also describes an age gate that ships empty feed scaffolding, and
drawing a "nothing here" page over one would bury the button you have to press.

### Fixed — and the message on it was Reddit's, which is what made a working page look broken

Reddit's panel reads *"This community doesn't have any posts yet"* whatever the reason — the
message for a brand new community, shown for a time-filtered window on a twelve-year-old
subreddit. Sheddit reused it by inheritance, and it reads as a data failure, which is
exactly what that wording invites.

The empty page now says old reddit's own line — *there doesn't seem to be anything here* —
over a line naming the community and the window: "r/DIYfail has no posts from the past
week." When the URL carries no period, it says the feed is empty of *the time window this
sort ranks over* and stops there, because 0.31.0's strip deliberately marks nothing in that
case — Reddit's default window is unverified, and naming one in a full sentence would be
that same guess wearing more confidence. Naming the mechanism is what answers the question
that actually went wrong: the feed is empty because of a window, not because the community
is. Nothing in the box claims the community is empty, new, or banned — none of which is
visible from a feed of zero.

`npm run verify:live` grew a section that can settle the default: it loads a bare `/top/`
alongside each period and reports which one it matches. If `day` holds up on a busy
subreddit, that is the evidence for naming it in both places.

---

## 0.31.0

### Added — the time window on `top` and `controversial`

Clicking **top** gave you whatever period Reddit felt like, with no way to ask for
another — and asking "of what span" is usually the whole reason to click it. Old
reddit's `links from:` strip is back under the sort tabs, on exactly the two sorts that
rank over a window: past hour, 24 hours, week, month, year, all time.

The half that isn't cosmetic: changing the window only changes the query string, and
route detection was keyed on the path, so it would have seen nothing — no teardown, and
Reddit's replacement feed consumed underneath the previous window's rows, two spans
interleaved on one page. That is the failure the comments sort hit earlier, on the
other page type, and the fix is the same: the window joins the small set of query
parameters that count as a route change. Deliberately small — keying on the whole query
string would tear the page down for every tracking parameter Reddit rewrites in place.

When the URL carries no period at all, nothing is marked as current. Reddit's own
default is unverified, and marking a guess would tell you you are looking at a span you
may not be.

## 0.30.0

### Fixed — a video post that showed nothing at all, and never said why

Reported 2026-09-01 with the diagnosis attached, which is the only reason this was two bugs
and not one. A video post rendered its row, its comments and an empty player: the `<video>`
carried a `packaged-media.redd.it` URL, that URL answered **403**, and the element reported
`error.code 4` (SRC_NOT_SUPPORTED) with `networkState 3` and zero bytes buffered. Everything
else about the page was fine, which is exactly what made it look like the extension's fault.

**The URL had expired, and nothing checked.** Reddit signs every packaged rendition and
stamps it `e=<unix seconds>`. This project had that written down as *~12h out*; measured on
the reported post it was about **four hours**. Short enough to run out inside one long
session — and guaranteed dead for anything rendered from yesterday's page. An expired URL
does not fail politely: the CDN 403s it and the element reports a codec error, so the one
thing on screen pointed away from the actual cause. `model.mp4Of` now reads the deadline and
drops a rendition that has passed it, which is what lets every caller fall through to the
DASH manifest — whose `CMAF_*.mp4` files carry no signature and no expiry at all, and are
therefore not the second-best source but the only durable one. The `watch` link on listing
rows gets the same filter for free, and degrades to the permalink rather than to a 403.

**And resolving a URL was being taken as proof it would play.** The player mounted its first
source and that was the end of the road; a source that failed to LOAD had nowhere to go, so
one dead rendition cost the whole post even when a live one existed a request away. The
sources are now a list, and the thing that advances it is the element's own `error` event —
the only thing that knows whether a URL actually played, rather than merely resolved:

1. the combined `packaged-media-json` rendition, when Reddit still offers a live one (one
   file, keeps its own audio, costs no request of ours);
2. the DASH manifest — re-reading the packaged JSON first, because it hydrates late;
3. the manifest again, for the case where (2) picked a late-hydrated packaged file and THAT
   failed. Already-mounted URLs are skipped, so this is a real third source or it is nothing.

`media.pair()` grew the second half it was missing: a `stop()` that unhooks the pairing. A
fallback without it leaves the old pairing driving an audio element that is no longer on the
page and stacks a second set of listeners on the video — two soundtracks, one picture.
`test/media-sync.js` asserts the unhook in a real browser alongside the sync it already
proved.

### Added — when a video genuinely cannot play, the player says so, in detail

The rest of the report was the silence. Reddit's manifests are cached for a fortnight and
outlive the media they name, so on that post the manifest still answered 200 while every
object behind it — four video renditions and both audio rungs — returned S3 `AccessDenied`.
Nothing on the page said that, and working it out took a browser session and a control test
against three other posts from the same subreddit.

Everything needed to say it was already in hand, so the player now says it. The dead
`<video>` is replaced by the post's own still and a note that names what was actually tried,
and it distinguishes the two failures rather than blurring them into "an error occurred":

> **Video unavailable** — Reddit's media server refused every file this post offers — tried
> m2-res_854p.mp4, CMAF_480.mp4. Its manifest still lists them, so what is missing is the
> video itself: Reddit removed or revoked it at the source. The post was 11 hours old when
> this failed. That is not your browser, your codecs or an expired link, and no player can
> get past it.

versus, when the manifest itself never answered, a note that says exactly that and does not
claim Reddit removed anything — because at that point we do not know. The post's age is in
there deliberately: the manifest outliving the media is what dates the removal to the origin,
and it is the fact that separates this from an expiry. The exact URLs and the element's own
`MediaError` code sit in the note's `title`, one hover away — what a bug report needs, and
what a reader does not.

One more silence closed while the list was being built: on a CMAF post the **sound is its
own file**, and it can die while the picture plays. That left a video running silently under
a working volume slider — the exact lie the "no audio track" note exists to prevent, one
layer down. The sound row now says the audio track was refused, and deliberately does not
take the picture down with it.

### Added — adult posts are blurred behind a *click to view*, not drawn as nothing

Two things collided here. The player's poster frame had never answered to the adult opt-in —
it was written as a loading state rather than as a picture, and it is both, so it walked past
the gate every other picture stops at (bug 41's rule: anything Sheddit draws itself from a
URL it read off the page bypasses the blur Reddit applies to logged-out readers). And the
obvious fix, gating it like a thumbnail, was put to the maintainer and rejected — correctly.
Old reddit's answer everywhere else is a placeholder tile, but **a player is not a tile**:
declining to draw a thumbnail somebody scrolled past is a different act from hiding a video
they navigated to on purpose, and the setting's own name is about what is *shown*, not about
what may be *watched*.

So a flagged video post now renders its player **blurred, under a single `adult content —
click to play` button**, which is also what Reddit itself does to a logged-out reader — bug
41 is the record that Reddit *blurs* rather than withholds. This draws the blur instead of
walking past it.

The load discipline is the part that matters more than the look. A blurred `<video>` that had
already fetched its media would be CSS over a completed download, which is the bug wearing a
disguise. Nothing but the poster loads while the blur stands: `preload="none"`, no source
mounted, no manifest read — a scrolled-past adult post costs exactly one thumbnail, the same
picture its listing row would have shown. Pressing the button is what starts the source list,
and the tests assert the request count on both sides of the press. It is a real `<button>`,
so keyboard readers get the same control; `test/geometry.js` measures in a real engine that
it lands inside the player rather than escaping to the viewport, and that the frame under it
is actually blurred rather than merely wearing a class name.

**The same answer then went to `postImage`**, where the old behaviour was starker: an adult
image or gallery post's comments page drew *no picture at all*, leaving a titled post with no
way to see what it was about, on the page whose whole job is showing it. It is blurred now
too, and the load discipline is the same and the point of it: `m.thumbnail` is the `<img>`'s
own `src`, which on Reddit's responsive sets is the SMALL member, while `m.image` is the
largest in the `srcset` — so the blur costs the file the row already carried and the click
fetches the 1080. `test/run.js` proves that on a post whose sizes actually differ, which the
adult fixture (one size only) structurally could not.

Bug 91's late-frame watcher had to change with it. It used to stand down entirely on an adult
gallery — correct while no box existed, a bypass the moment one did, since appending frames
straight into the box is precisely what the blur is for. It now skips only while the box is
still blurred, and the reveal RE-READS the frames rather than replaying a snapshot: a gallery
that hydrates behind the blur opens complete instead of losing what arrived while nobody was
looking.

With the opt-in on, an adult post is an ordinary one — no blur, no button, pictures and
poster drawn like any other post's. The listing row keeps old reddit's placeholder tile,
which is the right answer for a picture nobody has asked for yet. PRIVACY.md is unchanged:
nothing new leaves the browser, and while the blur stands rather less does.

`test/geometry.js` measures both boxes in a real engine, because "a control absolutely
positioned over a picture" is the class of bug css-lint reads one declaration at a time and
cannot see: the button lands inside the box it belongs to, the frame under it is genuinely
blurred rather than merely wearing a class, and the `scale(1.06)` that closes the blur's
transparent edge is *clipped* rather than allowed to widen the column — that last one caught
a real 678px-against-a-640px-cap overspill while it was being written.

### Changed — two fixtures that had quietly stopped testing anything

`test/fixtures.js` carried `e=1787288400` on its packaged renditions, and `test/run.js` used
`e=1` in its inline JSON. Both were fine as opaque strings and both became a date the moment
the expiry filter shipped — the whole packaged-rendition half of the suite went red at once,
which is the reported bug reproducing itself inside the tests. Live stamps are now minted
relative to the run, the dead one is pinned in the past on purpose, and the fixture for the
reported shape (an expired rendition over a live manifest) mints its post age the same way,
so "was 11 hours old" is assertable rather than drifting with the calendar.

---

## 0.29.0

### Added — the header says when this copy has gone stale, and asks only when you ask it to

Sheddit is installed by hand on both browsers, and neither path ever updates itself:
`runtime.requestUpdateCheck()` answers only for a store install, and a manifest `update_url`
is ignored for an unpacked one. So a copy goes stale in silence. That is not cosmetic here —
Reddit changes its markup and this extension chases it, which makes "Sheddit stopped
rendering comments" and "you are three builds back" frequently the same report, diagnosed
twice.

The theme bar now carries an **updates** control at its left end, in two halves that were
kept apart deliberately because they cost different things.

**The nudge is arithmetic.** The build date is stamped into `src/core/update.js` at release;
once the copy on screen is more than 30 days old the control turns orangered and says how
old it is. It contacts nothing, works offline, and cannot be wrong about the network. What
it cannot know is whether a newer build actually exists — only that this one has been
sitting a while, which on this project is itself the likeliest explanation for a bug nobody
else can reproduce.

**The check is one request, and only on a press.** It reads `dist/latest.json` from the
repository over `raw.githubusercontent.com`, which answers `access-control-allow-origin: *`
— so this needed no new host permission and did not widen what the extension may reach, the
same reasoning the video manifest already stands on. A newer version turns the control into
a link, and the tooltip names both versions and the ↻ step, because Chrome keeps running the
copy it read at load time and a downloaded zip changes nothing until the card is reloaded.
The answer is stored in `chrome.storage.local` — not `sync`, because it describes the copy
on this one machine — so one press lasts across pages, and it clears itself once the reader
has caught up.

**It never fires on its own**, and that is the design rather than a first cut to be
optimised later. A check that ran on load or on a timer would make every install emit a
periodic request carrying an IP and a timestamp: telemetry whatever it is called, and
indistinguishable from it at the receiving end. The press is the consent. `test/run.js`
asserts it the way the video tests assert their call count — booting a page with `fetch`
stubbed and failing if rendering issues any request at all.

Two smaller decisions worth recording. The request carries `referrerPolicy: 'no-referrer'`,
which is the leak that would otherwise have shipped by default: at its default a check run
from a comments page hands GitHub the URL of the thread being read — which subreddit, which
post — from a feature whose entire payload is a version number. And the answer is treated as
untrusted input: a version that is not a string is refused rather than displayed, a `url`
that is not `https:` is dropped for the project page, and the comparison reads every
non-numeric part as 0, so a malformed answer can fail to be newer but can never claim to be.

`PRIVACY.md` changed in the same commit, as that file promises. Its verifiable grep now
returns **two** hits rather than one, and says so, along with the reason and the version
that introduced it.

### Changed — the version now has to agree in six places, and the release script stamps all of them

`dist/latest.json` and the `BUILT` date in `update.js` join `manifest.json`, `package.json`
and the README's two statements. Both new ones fail *quietly*, which is why they are
asserted rather than remembered: a `latest.json` left behind at a release does not error, it
tells every reader on every build that they are already current — worse than no check at
all, because they now believe they checked — and a frozen `BUILT` eventually calls a fresh
install stale and trains people to ignore the one notice they get. `refresh-zip.sh` rewrites
all four files on a bump, and `test/run.js` asserts that it still names each of them.

---

## 0.28.2

### Fixed — comment GIFs play again where Reddit ships them as mp4

A reader reported a thread of GIFs rendering as blank boxes you had to click to see, with
a DOM audit attached, and the audit named a shape 0.26.0's fix had not met: Reddit serves
the same `.gif` filename two ways. `format=gif` is a real GIF, and an `<img>` shows it —
that is the fix that shipped. `format=mp4` is an mp4 wearing a `.gif` name (200,
`content-type: video/mp4`), and an `<img>` can no more decode that than the `<video>` it
replaced could decode a GIF. So the blank box moved from Reddit's player into ours,
wrapped in the anchor to Reddit's media viewer that made clicking the only way to see it.

The URL is what decides now, because it has to be: reading the response header means
fetching the file first, and this extension's one request is a video manifest, not a
probe. An mp4-delivered comment GIF renders as a `<video>` that plays the way a GIF plays
— it starts by itself, it loops, it is silent, and it carries no scrub bar, because what
the commenter posted was a GIF and not a video. A real GIF renders as the plain `<img>` it
did before. Both spellings appear on the same thread, so the tests carry both.

## 0.28.1

### Fixed — the sidebar title no longer sits under the blue tab bar

The right rail was prepended as the first child of the page root, before the blue
`.shd-tabmenu-wrap`. A right-float starting there overlaps the full-width bar beside it,
so "r/&lt;sub&gt;" was painted half over blue, half over white. The sidebar is now
inserted after the tab bar, so its title and the "Rendered locally from page data. No
API calls." note both sit on the white content background.

## 0.28.0

### Changed — the Firefox floor is 140, and Android has a floor of its own

AMO's validator returned two warnings on the Firefox upload, one per application: the
manifest declares `data_collection_permissions`, a key Firefox reads from 140 and
Firefox for Android from 142, under a `strict_min_version` of 128. A key declared
beneath the version that reads it is a declaration nobody reads — on a 128 Firefox the
"collects nothing" statement is simply absent, which is the opposite of what declaring
it is for. The floor is now the newest key in the block rather than the oldest
requirement: `world: "MAIN"` still needs 128, `data_collection_permissions` needs 140,
and 140 wins. It costs no supported user — ESR 128 went end of life in September 2025
and 140 is the current ESR line.

The second warning was the same key on Android, and it is the quieter of the two: an
absent `gecko_android` block does not mean "no Android floor", it means the Android
floor silently inherits gecko's. The transform now declares `gecko_android` with
`strict_min_version: "142.0"`, which is both the honest number and the key that lists
the add-on as Android-compatible at all. Both floors are guarded in `run.js` and each
has a mutation row; the deleted-block mutation is the one worth having, because deleting
it is invisible.

### Changed — the security policy answers for both browsers

SECURITY.md was written when there was one build. It described "a single distribution
channel" and listed a permission model Chrome has and Firefox does not. It now says the
two builds are one source at one version — the Firefox manifest being derived from
Chrome's at package time — so a fix reaches both in the same release; and it names the
Firefox case that is easiest to mistake for a bug in the extension. MV3 host permissions
are revocable there, and a revoked reddit.com permission is invisible from the page,
because the content scripts never run to report it. The options page is where that is
detectable, and it offers the grant back.

### Changed — the repository stops presenting a stale version as the current one

Every changelog section back to 0.10.1 was headed "Unreleased", including the one naming
the current build three lines under a preamble calling it current. Every one of those
builds shipped, by hand, from `dist/` — it is the store listings that are in review, not
the builds — so the headings are bare version numbers now, which is what this file's own
older half always used.

Two stale numbers a reader could have acted on are gone: `refresh-zip.sh` offered
`./refresh-zip.sh 0.16.0` as a usage example, which is not an example but an argument that
rewrites the manifest and pushes the result, and the AMO data-collection note dated a
request to a release when the form asks what the extension does now.

The cause of all of it is recorded in CONTRIBUTING's send-back list: no version numbers in
a commit subject. GitHub prints that subject beside every path the commit last touched, so
a version there outlives its release — the first commit's subject was still printed against
`LICENSE`, the icons, the code of conduct and `OLD-REDDIT.md`. Each of those four now
carries an update it was owed: what the four icon sizes are for and why the corners are
transparent, which spaces the code of conduct governs, and — corrected from the source,
which is the only correction that file permits — that the comments sort bar is built and
that flair is read but not yet rendered.

### Added — a copyright holder for the licence

The project has carried GPL-3.0 since its first commit without naming whose copyright it
licenses, in the licence file or anywhere else. The notice the GPL itself supplies for the
purpose now sits above the licence text, which stays byte-for-byte the FSF's own — a
property worth being able to check with one `diff`, and the reason the notice is placed
above it rather than woven in.

## 0.27.0

### Added — an "nsfw thumbnails" toggle in the header

Adult thumbnails have always been showable — the setting existed from the day the
placeholder shipped — but it lived on the options page, which is where a setting goes to
be forgotten. It now has a button beside the theme switcher, so it can be turned on and
off while reading rather than in a separate window. It is the same single setting either
way: flip it in the header and the options page agrees, and vice versa.

Unlike a theme, this one genuinely re-renders the page — a placeholder tile and a
picture are different markup, not different paint, and rendering the picture and hiding
it with CSS would fetch the image the placeholder exists to avoid fetching. Your place
in the feed survives that, which the layout suite now checks: everything the paginator
had loaded comes back, and the scroll position holds.

### Fixed — settings controls did nothing in the preview and dev harness (**never worked**)

The development harness stubbed browser storage with something that accepted writes,
stored nothing, and had no change notification at all. Any in-page control that saves a
setting therefore appeared to do nothing there while working correctly once installed —
the harness reported no error, because as far as it was concerned the write succeeded.
It is a real in-memory implementation now, change events included, so what the harness
shows is what the extension does. Settings still don't survive a reload there, which is
honest: there is nowhere to put them.

## 0.26.0

### Fixed — deep comment branches are readable to the end again

Found by a QA round, measured three for three on two live threads: clicking "N more
replies" delivered one slice and then the branch dead-ended — the delivered comments
carry the expanders for the remainder, but they can land inside a comment *after* it was
rendered, and nothing ever looked again. A single watcher on the comment tree now offers
the control on the already-rendered row the moment its expander arrives, so expansion
keeps going as deep as the thread does.

### Fixed — galleries show every frame, and their titles stop leaning on a redirect

The gallery stack rendered only the frames that had loaded at the moment the post was
first seen; the lazy remainder hydrated moments later and was dropped. Late frames are
now appended as they arrive. Gallery titles also route straight to the post's comments
page (where the frames render) instead of through `reddit.com/gallery/…`, which only
landed there by Reddit's redirect grace.

### Fixed — hidden comment scores say "score hidden" instead of "1 point"

On any young thread in a subreddit that hides new comments' scores, every comment —
thousand-vote top comments included — showed exactly "1 point": Reddit ships a
placeholder score of 1 while the real one is hidden, and the placeholder was rendered
literally. Comments carrying the hidden flag now say "score hidden", old reddit's
convention. One caveat, recorded in the engineering log: the flag's attribute name on
the page element is a best-candidate mapping (the report verified the hiding in Reddit's
data, not on the element), so the fix is built to change nothing if that name is wrong,
and `npm run verify:live` on a young thread now measures which case is real.

### Fixed — comment GIFs show the picture instead of a solid black box

Reported with a DOM audit: most GIFs in comments arrive as Reddit's video player fed a
raw `.gif` file — which a `<video>` cannot decode — with no poster frame, so the player
paints solid black, and the copy cloned into Sheddit's layout upgrades into the very same
broken player. Those players are now swapped for a plain image (the same way the comment
GIFs that already worked were delivered), in comment bodies, selftext and profile
comments alike. The picture shows and animates in place.

### Fixed — sorting a comments page no longer interleaves two sorts

Found by a QA round on a live thread: clicking a sort in the comments page's own
`sorted by:` strip moved the URL but not the page — and then quietly appended the new
sort's comments under the old sort's render, two orderings on one page with nothing
marking the seam. The strip's links were built as plain navigations, but Reddit's router
intercepts them into a query-only client-side navigation, which the route-change
detection (keyed on the path alone) could not see. It now watches the `?sort=` parameter
too — and only that parameter, so Reddit rewriting tracking junk in the query can never
tear the page down. The re-sorted thread keeps its post row and sort strip, and the
strip bolds the sort that is actually on screen.

### Fixed — "load more" can no longer hijack a click into an unrelated post

Reported from live use, with the stolen click's destination named: after a sort-tab
switch the listing paints its first three posts with "load more" right beneath them, the
automatic fill completes the listing a couple of seconds later, and the new rows land
above the button — so a click aimed at "load more" opened whichever post had slid under
the cursor. The control is now held inert while the fill is still working the page: it
wears a plain "loading…" face, refuses clicks (and keyboard focus), and only becomes the
clickable "load more" at one of the fill's real stopping points — where nothing
unprompted will move it again. Manual mode (auto-load off) is unaffected: nothing
unprompted moves that page, so its button is honest from first paint.

### Fixed — switching sorts no longer blanks the page with no explanation

The same report's second symptom, and older than it looks: every in-page navigation tore
Sheddit's layout down before Reddit had delivered the next page, leaving a themed but
completely empty viewport — several seconds of apparent blackout per sort-tab click, with
clicks into it silently swallowed. That window now shows a themed "loading…" line the
moment the navigation commits, replaced by the rendered page (or cleared by every other
exit: a hand-back, a failure, the user releasing to native Reddit).

## 0.25.0

### Fixed — heavy pages no longer flash the native feed before the layout

Reported from live use the day the Firefox build shipped, and reproduced in-suite on
both engines. Real Reddit streams its document, the renderer cannot start until
DOMContentLoaded, and the watchdog's first look lands at 1500ms — where, finding
sources on the page and no renderer yet, it used to stop hiding the page. On a heavy
page that showed the native feed for a moment and then snatched it away when the render
arrived. The watchdog now asks whether the URL is one the renderer will take (the route
classifier moved to document_start so the answer exists that early) and holds the
curtain when it is; a page that will never be rendered still un-hides at the first
look, exactly as before. Measured first: the suspected cause — Firefox delivering the
extension's CSS after first paint — was cleared by a parse-time probe that both
browser suites now keep as a regression sentinel, and a new streamed fixture (feed up
front, closing tags held past the watchdog's tick) is what reproduced the real
mechanism and pins the fix.

### Fixed — the image expando's [-] collapses again (**never worked**)

Clicking [+] on a listing row opened the picture; clicking [-] left it exactly where it
was, in every real browser, since the expando shipped. The toggle was correct — the
stylesheet was not: `.expando` declares its own `display`, and any author display
declaration overrides the browser's built-in `[hidden] { display: none }`, so the
collapsed box kept its layout. One counterpart rule fixes it; the tests are the real
change. The layout suite now closes what it opens and asserts the picture actually
leaves the page with the row back at its measured height (it only ever asserted the
opening half, which is how this shipped), the CSS lint statically rejects any
hidden-toggled selector that declares display without a `[hidden]` counterpart, and the
Firefox suite re-verifies the click pair on the engine the report came from.

## 0.24.0

### Added — Firefox

Sheddit runs on Firefox 128 and newer. `dist/sheddit-firefox.zip` is the build: the same
source byte for byte, with the manifest **derived** from Chrome's at package time — the
gecko block (add-on id, the 128 floor that `world: "MAIN"` sets, a data-collection
declaration of "none") is added and the Chrome-only version key dropped, in exactly one
function, so the two stores cannot drift anywhere else. Until an addons.mozilla.org
listing lands, Firefox accepts it as a temporary install via `about:debugging` (README
has the steps). Firefox can also revoke a site permission at any time, and an extension
whose content scripts never run cannot say so on any page — so the options page now
checks and, when reddit.com access is missing, says so and offers a one-click grant.

A real-Firefox test suite ships with it: `test/extension-firefox.js` installs the
Firefox build into an actual Firefox through geckodriver and asserts the things only
Gecko can answer — the main-world bridge across Firefox's stricter realm boundary, the
theme cascade tie under its injection order, the storage round trip, and SPA routing
both with and without the `navigation` API (present in current release, absent in ESR;
the suite runs one session each way). It skips cleanly on machines without a Firefox,
like the Chromium suites.

### Fixed — client-side navigation on browsers without the `navigation` API (**never worked**)

The fallback for browsers lacking the `navigation` API patched `history.pushState` in
the content script's own realm — a copy of `history` that Reddit's router never calls,
since the router lives in the page realm. Chrome never took that branch (it has the
API), and every one-realm test environment passed it, because there the patched copy IS
the page's; on Firefox ESR, which has no `navigation` API, every sort click and SPA
navigation would have gone unseen, with only back/forward working. The bridge — already
the main-world half of pagination — now patches the page realm's
`pushState`/`replaceState` and relays each commit as a bare event that route.js listens
for; a static test refuses any same-realm history patch coming back, because it would
mask a dead relay in every one-realm environment while shipping broken. Engineering log
bug 82.

## 0.23.0

### Removed — the post's dead `award-count` mapping, caught by its own tripwire

A live listing carried `award-count` on 0/28 posts — while the same day's comment run
measured it present 25/25 — so the POST mapping failed the test that removed
`award-icon-url` before it, twice over: consumed by nothing, and now absent. The comment
mapping stays. The listing probe also learned the distinction this finding needed:
the required triad must be universal, a dead optional mapping (0 carriers) fails as a
retirement prompt, and partial coverage (`icon` on 27/28) is an FYI, because the model
treats everything outside the triad as optional by design.

### Fixed — one gated subreddit could crash the live-verification run

Booting the bundle inside the probe runs the real pipeline, and on an age-gated
subreddit the answered gate can navigate the page — destroying the JS context between
the bundle's injection and the read that used it. One live run lost its thread, sort and
profile sections to exactly that. The probe now detects the turnover and re-injects, and
a crash anywhere mid-run still prints the tally of the sections that finished.

## 0.22.0

### Fixed — clicking an image post no longer dumps you into Reddit's viewer

The reported bounce is re-diagnosed, measured, and closed from the other end. A live run
showed image posts carrying a bare `i.redd.it` content-href (16/16) — not the `/media`
viewer URL 0.19.0's fix assumed — and probing that URL found the real mechanism:
`i.redd.it` serves an image fetch normally and **307-redirects a navigation** to the
`/media` viewer, discriminated on the Accept header. **`preview.redd.it` does the same**,
so pointing links at the resolved preview file cannot escape the viewer either. There is
no URL a logged-out click can reach that shows the bare picture.

So the design follows video's precedent instead of chasing a destination that does not
exist: an image post's title (and thumbnail) now route to its own comments page, where
the full-size picture renders inline — and the inline pictures lost their link wrappers,
because a link under an already-rendered picture can only bounce the reader out of the
layout. An image post whose link goes somewhere genuinely external is untouched.

### Fixed — verify:live stopped indicting contracts its own probes were misreading

The video section read `packaged-media-json` off `shreddit-post` — the exact location the
model was corrected away from when a capture showed the attribute lives on a nested
player — so it could report 0/N against a page whose players all carried the JSON. It
queries the subtree now, and zero carriers is a note rather than a failure, since the
manifest player has been the load-bearing path since 0.16.0. The comment-sort check also
recalibrated: it compared the two sorted deliveries as sets, and on any thread bigger
than one page, newest-25 and oldest-25 are different comments — a set difference is what
a working sort looks like. It now compares id recency, which survives big threads.

## 0.21.0

### Added — the comments page has a sort menu, and an `all N comments` escape hatch

Requested twice from live use: old reddit's strip above the thread — `all N comments`,
then `sorted by: best | top | new | controversial | old | q&a`. The links are ordinary
hrefs onto the post's own permalink with `?sort=`, so a deep link (a `?context` view, a
single-comment permalink) gets its way back to the whole thread for free, and the current
sort is marked as old reddit marked it, a bold non-link.

The sort **values** are a contract and they are stated as unverified in `contracts.js`:
they are the classic API's names (`confidence` is what old reddit called "best"), chosen
because a container cannot reach real Reddit to confirm what the current site accepts.
The failure is soft by construction — a value Reddit does not recognise falls back to the
default order and the page still loads — and `verify:live` is what settles them.

### Added — galleries show every frame

The image work in 0.19.0 covered single-image posts; a gallery's comments page still
showed a title and a thumbnail. Galleries now render every frame the page is carrying,
stacked, each at its own best resolution — the frames are peers, and the single-winner
ranking that is right for an image post silently drops all but the largest frame of a
gallery. Same host allowlist, same post scoping, same adult-content gate, same fallback:
a gallery whose full-size files are not in the page costs the pictures and never the post.

### Fixed — a paginator test starved the timer it was waiting on

A suite bug, and the recognisable kind: the page-cap test failed roughly one run in
forty with pages frozen low, which reads as flaky infrastructure right up until someone
starts ignoring red builds. Its manual-drive loop awaited a function that refuses
synchronously while a load is in flight — and an await of a synchronously-resolved
promise continues on a microtask, so the loop never yielded to the timer queue where
that load's completion lived. It burned all sixty attempts against a state that could
not change *because the loop itself was blocking it*. A refused attempt now yields one
macrotask before retrying; the attempt budget is unchanged. See the engineering log for
the general rule this leaves behind.

### Fixed — a profile timestamp that arrived late was lost for good

Observed live twice: after a back-navigation, a profile row rendered without its
timestamp. Reddit restores cached elements on history traversals and the pipeline
re-consumes them mid-hydration, so the `<time>` could be read once — before it existed —
and the row stayed bare even though the element grew its timestamp moments later. The
field is optional, which is why nothing ever failed loudly. A row that rendered without a
timestamp now watches its source element and patches the time in when it lands, with the
watch dropped on first success or after fifteen seconds, whichever comes first.

## 0.20.0

### Changed — the store summary says "no tracking"

The manifest description — which the Chrome Web Store displays as the listing's summary,
read out of the uploaded zip — now reads: *"Renders modern Reddit in the classic
old.reddit.com layout, locally in your browser. No API, no login, no tracking."* The
previous line spent its characters on mechanics; this one closes on the question a reader
of an extension that rewrites a site they browse actually wants answered. The store
listing copy and the README landing were rewritten to match: both now lead with reading
logged out and unprofiled, with the layout as the visible half of that decision rather
than the headline. No code changed; the version moves because the manifest did, and two
builds must never share a version number.

## 0.19.0

### Added — image posts show their image

**An image post's comments page now has the picture on it, and the thumbnail no longer
throws you out of the layout.** Reported twice in one round: the page rendered a title, a
70px thumbnail and nothing else, and clicking that thumbnail landed in Reddit's own
`/media` viewer — a page this extension does not render.

One gap with two faces, and the third instance of the same root cause: **post content is
not an attribute.** A text post's body had it, a video's rendition had it, and images were
the member of that set with no handling at all. The picture is read out of the page the
same way the body is, scoped to the post it belongs to, through the same host allowlist
the thumbnail uses. Where Reddit offers a responsive set, the widest entry wins.

The link substitution is deliberately narrow: only when the post is an image, a picture was
found, *and* the link points back into reddit.com. A link that already goes straight to a
file is left alone, and any miss falls back to exactly what shipped before — so getting
this wrong costs the picture and never the post.

**Listing rows get old reddit's expando**, which opens the picture in place rather than
navigating away. It loads on first open, not at render: a listing is dozens of rows, and
building them all up front would fetch every full-size image on the page for rows nobody
opened.

**Adult posts are not quietly enlarged.** Both new surfaces answer to the same
"show adult-content thumbnails" setting the tile does, because rendering our own `<img>` is
what bypasses the blur Reddit applies for logged-out readers, and a full-size inline copy is
that same bypass made larger.

Two things a fixture cannot settle, so `verify:live` gained a section that reports them: the
`/media` link shape is inferred from what clicking did rather than from a capture, and where
a live comments page keeps the full-size file is still unrecorded. Expect the picture to
resolve to the largest size the page offers, which on some posts may be the thumbnail.

There is a new **Show images inline** setting, on by default, that turns both off.

## 0.18.0

### Fixed — opening a comments page no longer locks the tab

**A page you have not touched now fills itself and then waits, instead of loading until it
runs out.** Reported twice, independently: opening a comments page froze the tab for 30+
seconds before recovering, and clicking a `[-]` collapse on a thread did the same. A
history traversal did it once.

Both reports read it as an expensive re-render on every state change, and it is worth
saying why that turned out to be wrong, because the evidence against it is what found the
real cause. The collapse handler is three operations, the render queue only ever sees
element insertions so a text change cannot reach it, and the collapsed rule is three
`display:none` declarations. Nothing re-renders. What a collapse changes is the **height
of the page** — and page height is what pagination triggers on. That the second report saw
the freeze *with no click at all* is what settled it.

Three things combined into a burst: the sentinel is re-armed after every render, "near the
bottom" is generous enough to stay true until two screens of content sit below the fold,
and a page whose content arrives late is credited afterwards rather than counted, so the
40-page ceiling never bounds it. On a freshly opened thread that starts at first paint,
before the reader has done anything. Collapsing restarts it by shrinking the page; a
traversal does the same, because the layout is rebuilt into a briefly empty one.

The freeze itself was the measuring, not the loading: two separate geometry reads ran on
every attempt and every two-second tick, interleaved with renders that invalidate layout
again. That is what made it present as a frozen tab with torn, tiled repaints rather than
as something merely slow. Geometry is now read once per frame and shared.

The fill is not the mistake, and it could not simply wait for a scroll: a listing arrives
with three posts, which is the dead end pagination exists to fix, and three rows do not
make a scrollable page — there would be no gesture to wait for. What was missing was a
stopping point. It now fills until the page is worth scrolling and then stops, bounded by
attempts as well as height so that loads which deliver nothing cannot spin. The sentinel
reads `load more` and waits, and scrolling or clicking it resumes normal infinite scroll.

## 0.17.0

### Fixed — the inline player has sound

0.16.0 shipped a player that worked and was silent, because CMAF puts the picture and the
sound in separate files and offers nothing combined. The player now takes both from the
same manifest and plays them together, so a repackaged video post is watchable *and*
audible inside the layout. Nothing extra is fetched by the extension to do it — the
manifest already named the audio track; 0.16.0 resolved it and then had nothing to do
with it.

**Two elements, not MediaSource — and the reason is that MSE could not be verified here.**
Feeding both tracks to one element through two SourceBuffers is the textbook answer and is
what Reddit's own player does. It is not what shipped, because shipping it would have meant
shipping it untested: the Chromium these tests run against is the open-source build with no
H.264 and no AAC (`MediaSource.isTypeSupported` returns false for both, measured), and
Chrome's WebM byte stream accepts only **one** SourceBuffer, so no combination available in
this project exercises two-buffer MSE. An `<audio>` alongside the `<video>` can be tested
end to end in a real browser, and now is.

**What made that viable is a measurement, not a hope.** Two media elements were expected to
drift apart. They do not: eight samples over three seconds held a *constant* −75ms, and a
seek left it at −67ms. The elements advance in lockstep and the gap is a fixed startup
offset — one cannot start two elements in the same instant — so what is needed is one
correction rather than a drift-chasing loop. `pair()` makes the video the clock, corrects
only the audio, and re-aligns on play, seek, stall and a standing `timeupdate` check.

**The volume control is ours, deliberately.** A video element with no audio track of its
own may not be given a volume control by the browser, and a video whose sound cannot be
turned down is worse than one with no sound. The row under the player owns mute and volume;
it writes to the *video*, which `pair()` mirrors to the audio, so a native control — where
there is one — and ours can never disagree.

**A new browser suite, `test/media-sync.js`.** jsdom implements no media pipeline at all:
`play()` resolves nothing, `currentTime` never advances, `timeupdate` never fires. So the
one part of this feature that could actually fail was the one part run.js structurally
cannot see. The new suite generates its own VP8/Opus media in the page with `MediaRecorder`
— no fixture to commit, no network, and nobody's video in the repository — then asserts
that the audio starts itself, holds within 120ms, recovers from a deliberate 1.5s shove,
follows a seek, mirrors volume and mute, and stops with the picture. It skips loudly
without a browser, like the other two.

An asset whose manifest lists no audio track at all is still genuinely silent, and still
says so on screen.

## 0.16.0

### Fixed — video posts play again, inside the layout

**A video post's comments page now has a player in it.** Before this, a post whose asset
Reddit had repackaged could not be watched anywhere with the extension on: the packaged
renditions 403, so `watch` resolved nothing, the title went to the comments page, and the
comments page rendered a title and a thumbnail and no video. Reported from the field
against `v.redd.it/nzafnbgwcxkh1`, and reproducible — every `DASH_*` file on that asset
403s, every `CMAF_*` returns 200, and there is no combined rendition at all.

**The player reads Reddit's manifest instead of guessing a filename**, which is the part
that took a while to get right. The obvious fix — build a `CMAF_720.mp4` the way the old
code built `DASH_720.mp4` — is the same bug wearing a new prefix: the rungs of the ladder
are Reddit's encoding choices, not the source's dimensions. The measured asset has
96/220/270/360/480 and no 720 or 1080, because it is a portrait phone video.
`DASHPlaylist.mpd` is ~3 KB and states every rendition *with its width and height*, so
there is nothing left to infer. Nor can the video file answer for itself: reading its
header means already having fetched it, which means already knowing its name.

**It picks by width, not height, and that is not a detail.** The box is 640px
(`--shd-video-max`). A height ceiling looks equivalent and fails on exactly the asset that
prompted the work — every rung of a 480x854 portrait video is *taller* than a 720 ceiling
while all of them are narrower than the box, so a height rule discards the whole ladder and
falls back to the smallest, serving 220x392 when a good 480 exists. The captured manifest
is in the fixtures precisely so that stays caught.

**Where it does and does not spend a request.** One per video post opened, on the comments
page, where the reader has already chosen that post. None on listing rows — twenty video
posts scrolled past would otherwise be twenty requests for videos nobody asked to watch —
and none at all when the post still carries a packaged rendition, which is preferred when
present because a combined file keeps its audio. The `watch` link on listing rows is
unchanged, and its fallback to the permalink stops being a dead end now that the permalink
plays. The test suite asserts the call count, not just the rendered player: a regression
that quietly fetched per row would still look right on screen.

### Changed — the privacy claim is now "no API calls", and one request is documented

Until now the extension made **no** requests of any kind, and PRIVACY.md said so with a
grep you could run yourself. It now makes one: a GET of a static video manifest from
Reddit's media CDN, sent with `credentials: 'omit'`, carrying no cookies and nothing about
the reader. PRIVACY.md, README.md and the store listing say this plainly rather than
quietly relaxing the old wording, the verification grep is restated as "returns exactly one
hit, in `src/core/media.js`" instead of "returns nothing", and the store's data-collection
disclosures are unchanged and still accurate — nothing about the user is transmitted.

**`inlineVideo` turns it off** (options → "Play video on the comments page"). Off, the
extension makes no requests at all, exactly as before, and video posts go back to being a
link and a thumbnail. On by default, because without it a repackaged asset is simply
unwatchable — which was the bug.

No new host permission was needed: `v.redd.it` answers with `access-control-allow-origin:
*`, so nothing about what Sheddit is *allowed* to reach has widened.

### Known limitation — the inline player is silent

CMAF splits video and audio into separate files and offers nothing combined, so a
repackaged asset plays without sound and the player says so on screen rather than letting a
reader conclude Sheddit broke their audio. Posts that still carry a packaged rendition keep
their audio, because that path is preferred when it exists. Sound for the CMAF case needs
`MediaSource` feeding both files to one element; `media.js` already resolves and returns the
audio URL so that step does not have to re-derive it.

### Fixed — a mistyped global could take the whole submission down with it

Found while building the above, and the reason the guard exists: `videoPlayer()` threw on a
wrong global name, the throw propagated out of `consumePost()`, and the *post itself*
stopped rendering — comments fine, submission gone. The player is an enhancement on a row
that already works and must never be able to remove it, so it is wrapped. A second one the
suite caught: the `isConnected` check inside `mount()` also ran on the synchronous path,
where the box is not attached yet, so the good URL was rejected every time and left a
`<video>` with no `src`.

## 0.15.0

The two 2026-08-22 lines of work meeting: the live testing below (0.12.2) and the three
video reports (0.13.0 and 0.14.0), which were handled on a branch cut before that
round landed. No behaviour of its own — the version moves because the build does, and two
different builds must never share a version number: that is what cost two live testing when
`0.1.0` sat still.

### Documented — a fourth video report, reproduced, and one belief corrected

No behaviour change; the entry exists because a *wrong* fact was removed from the
engineering log, and a wrong fact recorded as settled is the expensive kind. A field
report named a single asset (`v.redd.it/nzafnbgwcxkh1`) that renders as a link and
thumbnail while other video posts play. It reproduces exactly: the asset carries
`CMAF_220/270/360/480.mp4` and separate audio, no legacy progressive rendition at all, so
`mp4Of()` resolves null and `watch` degrades to the permalink. That is the CMAF migration
already recorded under 0.13.0, landing on a specific post.

The correction: open question 9 listed "the `CMAF_*` files are fragmented segments that do
not play standalone" among the things already known, and it is false. The manifest is
`isoff-on-demand` with `SegmentBase`/`indexRange` — one self-contained fragmented mp4 per
rendition, `moov` at the front, playable as a plain navigation. It is *silent*, because
the audio is a separate file, which makes that path a product decision rather than the
impossibility it was filed as. It still yields no fix: rendition heights vary per asset
(the measured one has no 720 or 1080), so constructing a name repeats the `DASH_720.mp4`
mistake, and reading the real names from the manifest is a network call of our own.

Two of the report's recommendations are ruled out and recorded so they are not re-derived:
hls.js/dash.js are `fetch`-based media engines and would break `PRIVACY.md`'s published,
grep-checkable "the extension makes none"; and the signed query string is not the
discriminator here — every probe was made unsigned, and the CMAF files and both manifests
still returned 200 while the DASH files 403'd. The report's one genuinely new observation
is that `<shreddit-player>` was present *and* populated with a live `src` on the page with
the extension installed, which retires half of what open question 9(c) was waiting on.
Only half: whether that node is alive enough to be revealed in place is still uncaptured,
and it is the half the fix rests on, so 9(c) stays open and live testing's P3 still decides it.

## 0.14.0

### Changed — a video post's title is its comments page; the mp4 is its own link

The design half of the same day's reports, and a project decision rather than a fix: with
Reddit migrating video to CMAF/HLS, a title that resolves to a packaged mp4 is a title
that intermittently lands the reader on Chrome's `source fetch error`. So the title now
points at the post's own comments page — which is where the `v.redd.it` bounce was going
to deposit a logged-out reader anyway, minus the round trip — and the rendition gets its
own `watch` link on the row, the way old reddit kept the outbound link and `comments`
separate. A dead rendition now costs one optional click instead of the whole post, and the
redirect loop that the mp4 workaround was invented to escape dissolves on its own.

`watch` is the one link on a row that re-resolves at click time, because the player
hydrates late (3 of 4 live posts had no JSON at first paint); it mutates its own
href without preventing default, so middle-click, copy-link and open-in-tab keep working
and the destination simply improves the moment Reddit hydrates. When nothing resolves at
all — a CMAF-only asset, which is the direction of travel — it degrades to the comments
page rather than to the bounce: still where the video is watchable, just Reddit's player
rather than a file. It is deliberately absent on the comments page itself, where it would
link to the page you are already on. Giving *that* page a real player is the other half of
open question 9, and it waits on one capture from the field: whether the native
`<shreddit-player>` is alive enough to be revealed in place by the passthrough machinery
that already does this for the reply composer.

Four mutation rows cover the change (the title carrying the mp4 again, the watch link
appearing on the comments page, the click-time re-resolution, and the closed loop), and
the round-13 brief's P3 is now the capture that decides the rest.

## 0.13.0

### Fixed — the codec of a video link was picked by Reddit's array order, not by anyone

Three reports arrived the same day, all about video. One of them, chasing a 403,
measured something nobody had looked at: Reddit offers the top rendition **twice**, once
as vp9 and once as h264, and `mp4Of()` ranked renditions by the largest number in the
filename — where `m2-vp9-res_462p.mp4` and `m2-res_462p.mp4` both score 462. `Array.sort`
is stable, so the winner was whichever Reddit listed first, which is always the vp9
variant. Measured on one subreddit: four of six video posts resolved to a vp9 file for
that reason and no other.

The JSON was already carrying the answer. A rendition object states
`dimensions: { height: 462, width: 854 }` — the number the filename scan exists to
recover — and the deep scan was throwing it away. Height now comes from the JSON where
the JSON states it and from the filename where it does not, and the remaining tie breaks
toward the h264 name, deliberately: the link is a top-level navigation into the browser's
own media viewer. The fixture gained the captured pair at equal height, listed vp9-first
as Reddit lists it, because a fixture with one rendition per height cannot tell a chosen
codec from an accident. Two mutation rows, one per half of the fix, plus a repair to two
older rows whose anchors this rewrite retired.

### Not fixed — the mp4 link is decaying upstream, and that is a design question

The same three reports, read together, say something larger than the tie-break. One
asset's packaged renditions **all 403** — eight of eight, with 4.5 hours of signature
validity left, while three other assets fetched minutes apart returned 200. Another post
had no `packaged-media-json` at all: its player carried `src=…/HLSPlaylist.m3u8` and
`preview=CMAF_96.mp4`, and its legacy `DASH_<res>.mp4` files 403 while `CMAF_*` and the
HLS playlist returned 206. So Reddit is moving video delivery to CMAF/HLS, and the
packaged mp4s the title link depends on are going away asset by asset. Nothing in the
attribute distinguishes a live rendition from a dead one, and confirming one would mean a
`HEAD` or ranged fetch — a network call of our own, which the zero-network-calls promise
rules out.

The cost is real and it is not the error page: Sheddit renders no player on a comments
page, so when the mp4 dies the video is unwatchable with the extension on. The fix is a
product decision rather than a patch — point video titles at the comments permalink and
expose the mp4 beside it, or render Reddit's own `<shreddit-player>` inside the layout
(the node is live and merely hidden, and `dom.passthrough()` already reveals native nodes
in place for the reply composer). Recorded as open question 9 with what each costs; not
chosen blind.

### Refuted — the extension does not re-inject Reddit's scripts

One report attributed a dead page to Sheddit re-inserting Reddit's inline modules through
`data:text/javascript` URLs to dodge the CSP nonce, breaking every relative import in the
bundle. The mechanism does not exist here: `src/` and `options/` contain no
`createElement('script')`, no `innerHTML`, no `document.write`, no `data:` URL and no
nonce handling. `bridge.js` reaches the page's main world through the manifest's
`"world": "MAIN"`, which is why `minimum_chrome_version` is 111 — the feature exists
precisely so an extension never has to inject a script tag. The same page's second
symptom points at the reporting harness rather than at the page.

## 0.12.2

Everything here comes from live testing on 2026-08-22, which found the
extension working — high rendering fidelity, clean suppression, correct passthrough, zero
Sheddit-originated console errors — and five defects on top of that baseline. Three of the
five had a test guarding the exact area and passing, which is the fact worth carrying
forward: each one was measuring a proxy for the thing that broke.

### Fixed — a large thread could not be read to the end

Clicking `N more replies` delivered fewer replies than the label promised, and sometimes
none at all — and either way the control removed itself four seconds later, so the branch
could never be finished. Measured on a 620-comment thread: labels of 3, 8, 1, 7, 11 and 15
delivered 3, **0**, 1, 5, 4 and 4. Reddit's label counts the whole branch subtree while one
click delivers a slice of it, so the control now survives a partial expansion and re-reads
Reddit's own label, which lets the count converge by clicking; it disappears only when the
branch is genuinely exhausted. An expansion that delivers nothing now says so and stays
clickable, instead of quietly consuming the click — *fails loudly, never silently* is meant
to apply to Sheddit's own controls too.

The control also moved out of the action row onto its own line at the bottom of the reply
list, where old reddit put it. In the action row it produced taglines reading
`permalink 1 more reply reply`.

### Fixed — a 4-digit score ran into the rank beside it

`218586` was rank `2` and score `18586`; four such rows were on the first screen of
`/r/AmItheAsshole`. The rank column has a 6px gutter now. Both guards that should have
caught this were comparing BOXES, which abutted exactly and so passed; they compare painted
text now — css-lint derives the score's extent from its own font-size, and the geometry
suite reads real extents with a `Range`.

### Fixed — every comment on a profile named the profile instead of the community

`/user/spez/` served every permalink user-scoped, so deriving the community from the first
path segment produced `comment in u/spez` thirty times out of thirty. Where the path cannot
say (an owner-scoped permalink on that owner's own profile), the row reads the community off
the link Reddit actually rendered, and prints no parent line at all when there is nothing to
go on. Profile rows also name the post being replied to now, which old reddit showed and
this did not.

### Fixed — the pagination sentinel flickered mid-load

`loading more…` → `load more` → `loading more…` on `/r/aww`. The sentinel is rebuilt after
every flush so it stays at the bottom of a growing list, and each rebuild painted the idle
label over the live one. The status now belongs to the load rather than to the node showing
it.

### Fixed — the self-post body box looked unpadded at the bottom

Symmetrical padding, and the trailing paragraph's margin no longer decides the gutter —
whether that margin survives depends on which stylesheet wins on the cloned node, which is
open question 7 and not ours to settle.

### Changed — the 72px row is a floor, not a fixed height

The README claimed rows are 72 pixels tall in every theme and that the geometry suite pinned
them there. The suite had never measured a row's height, and the live front page has rows at
77, 94, 100, 113 and 117px — carbon drifts on six rows rather than one, its monospace face
being wider. Titles too long for a row now officially grow it rather than being cut short:
truncating a title hides the whole content of a listing row, which is not a trade this
extension makes anywhere else. The suite gained a pathological-title fixture (three lines in
all five themes, plus an unbreakable 62-character token) and real row-height assertions —
the 72px floor, the one-line case, no overflow, nothing escaping its box, the thumbnail float
contained — at three widths across every theme. The README says what actually holds.

### Fixed — five holes the mutation sweep found in the tests themselves

Not shipped bugs. `npm run test:mutate` ran 144 rows against this release and five
survived, each with a plausible-looking assertion beside it:

- Deleting `pipeline.js`'s `visibilitychange` re-arm left its own test green, because the
  gate's 1500ms check drains the queue itself and the test was reading the observable both
  mechanisms produce. It asserts *when* the rows arrive now — mutated, the first row lands
  at 1554ms, which is the deadline to the millisecond.
- The window-leak fix and the hovercard section's auto-chain opt-out were guarded only by
  the flakes they prevent, so a green run cleared nothing. Both are facts rather than
  flakes and are asserted as facts now.
- Two of this release's own fixes — the branch-scoped expansion measure and the sentinel's
  label surviving a re-attach — had no test that could tell the fix from its absence.
- A sixth turned up on the re-run, on one of the rows the first sweep had skipped: deleting
  the pagination chain's attach-time start left its section green, because the two-second
  heartbeat starts the chain instead. It asserts when the chain starts now — mutated, the
  gap measures 2007ms, which is the heartbeat interval to the millisecond.

That is the same shape as two of the defects above, which is why it is worth naming: a
test that watches an outcome two mechanisms can produce is not testing either one, and a
mutation row that restores an intermittent bug is not a regression guard. Both look like
coverage.

The sweep that found them was itself incomplete and said nothing: 122 results for 144
rows, exit 0. Twenty-two consecutive rows never ran, because the script was edited while
it was running — bash reads a script by byte offset, so the rewrite resumed it mid-token.
It counts its rows now and exits non-zero if it cannot account for every one, which
matters because the failure presents as a clean run. The re-run with the guard in place:
144 declared, 144 run, 143 caught, 1 survived — that one being the sixth hole above, on
rows nothing had ever executed.

### Not fixed, and named rather than left implied

Live testing also asked for a comment sort control, an `all N comments` header link, and a time
filter on the `top`/`controversial` tabs. All three are missing FEATURES rather than defects,
and each needs a Reddit control to delegate to that no capture has established; they are not
in this release. The reported thumbnail bleed past the row rule did not reproduce — the
geometry suite now checks float containment in every theme, at three widths, including a row
grown by a long title, and finds none.


## 0.12.1

### Added — the public face of the repository

Merged from the branch that was carrying it: `LICENSE` (GPL-3.0-or-later),
`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, GitHub issue and pull-request
templates, extension icons at all four sizes (now referenced from `manifest.json`, which
previously declared none), theme screenshots and banners under `docs/assets/`, and
`docs/engineering-log.md` — the numbered bug list as a standalone public document.
Package metadata gained the licence, repository, homepage and keywords fields.

Only the additive half of that branch was taken. It was a full-repo snapshot at 0.10.2
with no shared history, so its copies of `src/`, `test/` and the working docs were two
releases stale; taking those would have reverted the round-10 and round-11 profile work.

### Fixed — the test suite leaked a live window per section

Ported from the same branch, which had diagnosed it properly. A jsdom window is not
garbage while its timers run, and every booted page left the paginator heartbeat, the
pipeline's observers and the gate's deadline running with nothing closing them — so the
later sections shared an event loop with every window before them, and the manual-drive
pagination tests failed roughly one run in six with `pages: 0` where 40 was asserted.
`boot()` now closes the previous section's window. This session had hit the same flake
and applied only the secondary measure (opting one section out of the auto chain), which
treated the symptom.

## 0.12.0

### Fixed — profile comment bodies dragged Reddit's indent along with them

Live testing confirmed profiles render on real users (24 of 24 and 33 of 33 comments on
two accounts) and settled the last piece of the contract: `.md` is the right body
selector. It also measured the trap that came with it — there are **two nested `.md`
nodes per comment**, 48 across 24 elements. The outer is a layout wrapper whose last
class happens to be `md`; the inner is the real markdown container. Document order
returns the wrapper, and the wrapper's other classes are Reddit's own indent utilities,
which Reddit's stylesheet still applies to anything Sheddit clones. Both nodes hold the
same text, so the words were always right and only the box was wrong: 22px of margin and
10px of padding belonging to Reddit's layout. The lookup now takes the innermost
candidate.

### Fixed — one unreadable comment could hand back a whole working profile

Not a report, but a risk the report exposed. Sheddit handed a profile back on
the FIRST comment it could not read, which was correct while the contract was a guess.
Live testing verified the contract, and separately watched a timestamp vanish from a row
after a back-navigation — restored elements are re-consumed while still hydrating. Under
the old rule, one element that was not ready yet would tear down a profile that had been
rendering perfectly a second earlier. The verdict is now total failure — Reddit sent
comments and none of them could be read — which still catches every way the contract can
be wrong, since those fail on all of them.

## 0.11.0

### Fixed — every live profile handed back, because only the tag was right

0.10.0 shipped profiles with `shreddit-profile-comment` as a guess and read it with
`shreddit-comment`'s attribute names. Live testing captured the real element on three
profiles: the tag was right, and it shares nothing else with a thread comment —
`comment-id` not `thingid`, `href` (already carrying `?context=3`) not `permalink`, and
no author, score, created or depth attribute at all, with no `[slot="comment"]` child.
Every profile therefore rejected and handed back, which was the fail-safe doing its job.
The model now reads the captured names and DERIVES what the element does not carry: the
author from the route (a profile's comments are its owner's by definition), the subreddit
from the href — which has two live shapes, one for a comment in a subreddit and one for a
comment on a profile POST — and no score at all, rather than inventing one. Still
uncaptured, and the reason a profile may yet hand back: where the element keeps its
rendered text. It is required, so a wrong guess there shows native Reddit rather than
rows with no words in them.

### Fixed — a page that arrived late was never counted, and the page cap became unreachable

Live testing, front page, tab verified visible: rows grew 28 → 203 across seven pages while
`pages` stayed at 0 and every one of 40 samples read `unproductive`. Both were true — a
load measures itself the moment its settle window closes, and the live feed delivers after
that. Live testing had recorded the phenomenon without following it to what it costs: the
40-page memory guard can never fire, and the unproductive counter never resets, so past
the second load every attempt refuses and the chain falls back to the 2-second heartbeat.
Content still arrived, which is why two rounds passed without anyone noticing. A load
whose content shows up late is now credited at the next attempt, when the evidence is
there.

### Not reproduced — horizontal scrolling at 500px

Live testing reported a horizontal scrollbar at 500px and named a hidden native
screen-reader node as the cause. That node is now in the fixture, faithfully: 747px wide,
in the captured ancestor chain, right edge well past the viewport — and the document does
not scroll horizontally at any width from 360 to 1920. The report's own numbers point the
same way (its `scrollWidth` was 746 while the node it blamed was 860). The untested band
it was found in — between 480 and 640 — is now measured at 500. No change made to the
suppression rule: it is load-bearing for accessibility, and changing it on an attribution
that does not reproduce is how the last accessibility bug shipped.

## 0.10.1

### Added — user profiles are in scope (project decision 2026-08-21)

`/user/<name>/` and its comments/submitted tabs render in the old-reddit layout: the
user's posts as ordinary listing rows (same element, same contract — verified by the
earlier profile capture), their comments as old reddit's flat profile rows — a "comment in
r/x" parent line, the cloned body, permalink / context / full-comments buttons, the last
two DERIVED from the permalink. Overview/comments/submitted tabs render in Sheddit's tab bar,
each classifying back to PROFILE (bug 10's rule). A `Restyle user profiles` toggle joins
the options page. Threads on profile posts (`/user/x/comments/<id>/…`) stay out —
that page shape has never been captured.

The honest caveat, stated as loudly as the feature: **the profile comment element has
never been captured live.** The pipeline queries both `shreddit-comment` and the
`shreddit-profile-comment` candidate, and the whole route runs under a new soft-failure
policy — any page it cannot fully read is handed back to native Reddit quietly (reason
stamped on `<html>` as `data-shd-soft-fail`, no error card, no partial page), because on
an unverified route the native page IS the correct fallback. One reject is the whole
verdict there: rendering the readable remainder would show a profile with most of its
content silently missing. `verify:live` gains a USER PROFILES section that captures the
real tag and its attributes; until it runs on a real machine, a live profile handing
back is the design working.

### Fixed — a profile comment element the pipeline does not query for went unnoticed

Same-day follow-up to the feature above, found while writing the round-10 brief. The
soft-failure policy had two doors and only watched one: a reject means an element the
pipeline QUERIED FOR had attributes it could not read, but if the real profile comment
tag is neither of the two the pipeline queries, nothing matches, nothing rejects, the
user's POSTS render happily and their comments are silently absent — a profile that
looks fine and is missing most of its content, which is exactly what the reject check
exists to prevent. A comment-shaped custom element in the feed that Sheddit neither
read nor contains now hands the page back like any other miss. Deliberately
conservative, because a false positive here hands back a page that works: custom
elements only, never furniture inside a post or a comment that was read, never a
wrapper around comments that were rendered — all three
exclusions pinned by their own counterweight test and mutation row. Residual, stated
plainly: a profile comment element whose tag does not contain "comment" is invisible to
this and would still render posts-only.

### Fixed — "no more pages" flashed between pages that then loaded fine

Reported live the day 0.9.0 shipped. The `exhausted` refusal set the label the instant
no drivable partial was found, but a driven partial's successor streams in LATE — on a
slow feed the inter-page gap is long enough for the auto chain to look, find nothing,
and announce an ending the next pump retracts. The auto path now commits to the label
only once the empty state persists (three consecutive empty looks, ~4–6s at the
heartbeat's cadence); a deliberate manual click still gets its answer immediately, and
the refusal is still published to the sentinel diagnostics on the first look — only the
user-facing label waits.

## 0.9.0

### Fixed — the unproductive limit lied about ending a chain it never ended

Live testing's front page, sampled live: the sentinel declared "no more pages" and retracted
it SIX times in one series while rows grew 28 → 178, and `pages` read 33 for roughly 7
productive loads. 0.8.0's "two duds means done" never actually ended anything — the
heartbeat retries two seconds later — and that accidental softness is what rescued a
throttled tab whose content landed after settle's window: loads counted "unproductive"
turned productive in arrears. The soft semantics are kept, and the dishonesty around them
is what changed: only productive loads consume the 40-page budget now (a throttled tab
was starving its own budget on loads that added nothing), and the at-limit refusal is
quiet — named `unproductive` in the diagnostics, label back at "load more". "no more
pages" is reserved for `exhausted`, where nothing is left to drive; a genuinely dead feed
still reaches it, because stamps deplete the pool.

### Verified in live testing, no code change

Video links: 6 of 6 JSON-carrying posts on r/aww resolved to mp4, every one picked the
maximum rendition, and the picked URL plays in a plain tab — live testing's `readyState: 0`
question is settled. The 40-page cap label reads "stopped after 40 pages" in the field.
The "N more replies" control works at every depth, and a 13,297-comment thread paginated
27 → 1,175 comments to the cap with zero guard misfires. The busy-wedge instrumentation
read two live wedges (8.6s, 9.2s) that self-cleared under the 12s limit — the backstop is
calibrated right; do not lower it. Also recorded: a HIDDEN tab throttles the whole chain
(~1.6 pages/min vs ~40 visible) and delegated clicks land only once the tab is
foregrounded — a testing hazard, not a product bug, but it manufactured live testing's early
"nested expanders are dead" read.

## 0.8.0

### Fixed — the feed spent all 40 page slots on hovercards

Live testing, front page: `pages: 40`, rows frozen at 28, sentinel still reading "load more".
The fallback selector `shreddit-feed faceplate-partial` also matches Reddit's HOVERCARD
partials — one per author and per subreddit link, nested inside the posts — so once the
real feed partial was spent, the chain drove hovercards until it hit the cap. Two guards,
because either alone hides the other: a partial nested inside an item is never drivable
on a listing (on a comments page it stays a preference, since a per-branch expander IS a
legitimate thing to drive), and a load that adds no new posts or comments counts toward a
limit and ends the chain honestly instead of burning the budget.

### Fixed — the page cap said nothing

At the 40-page ceiling the sentinel still read "load more", which is the label a
SUCCESSFUL load leaves behind: the pump checked the cap and returned before anything could
say so. Measured on a 2,040-comment thread and the front page both.

### Fixed — video links, properly this time

0.7.0 shipped `packaged-media-json` from a report rather than a capture, and live testing
captured it: the attribute is on a nested `<shreddit-player>`, not the post; it hydrates
LATE (1 of 4 posts had it at first paint); and the files are named `m2-res_<height>p.mp4`,
not `DASH_<n>` — so the old ranking scored every real URL zero and would have picked the
lowest quality available. The fixture had encoded the same three guesses, so it passed all
of them. Video titles now query the subtree, rank on the rendition height whatever the
naming, and re-resolve at click time so a player that hydrates late still upgrades the
link — while remaining an ordinary link for middle-click and copy-link.

### Fixed — the "N more replies" control ignored clicks

Two clicks in the field did nothing, and the label never changed to "loading…" — the
handler had not run, because the click landed on the list item rather than the anchor
inside it. The handler is on the list item now, and a native control that has gone by
click time says so instead of silently vanishing.

## 0.7.0

### Fixed — the chain runs on time, not on events (and closes the oldest open question)

Live testing closed open question 1: the top-level comment loader ANSWERS a logged-out session
— five pages, 25 → 115 top-level comments, correct nesting — but only after a click
started the chain, because in the field BOTH event wake-ups were dead: the
IntersectionObserver never fired once across three rounds, and a real scroll to the
bottom changed nothing. Timers, meanwhile, ran everything that did work. So the paginator
now carries a slow heartbeat — two seconds, geometry-gated like every other pump — as the
wake-up that cannot be taken away, with events kept as accelerators. The same tick
publishes live diagnostics — a frozen attach-time snapshot is indistinguishable from a
stalled chain without them — and runs the new busy watchdog: testing caught `busy` wedged
true for 60+ seconds at
page 5 with no refusal recorded, cause unknown — `shdBusyFor` now counts a wedge up live,
and past 12 seconds it is released and named (`busy-wedged`), one page lost instead of
the chain.

### Fixed — video posts were a closed loop

A video title linked to bare v.redd.it, which 302s a logged-out session straight back to
the post's comments page — which the extension renders, whose title links back to
v.redd.it. Measured on two posts; the video was unwatchable with the layout on. Titles
now point at the best mp4 from `packaged-media-json` (deep-scanned, highest DASH
rendition, every failure falling back to the old link). The attribute name is the one
contract taken from a report rather than a capture; `verify:live` gained the
section that confirms it on a video-heavy subreddit.

## 0.6.0

### Fixed — comment pagination, from "never worked live" to working machinery

Live testing's capture explained the round-5 measurement. Three layers, each with its own
fixture and mutation row:

- **The chain could not start.** The IntersectionObserver never delivered a single report
  in the field (`shdIoTicks: 0`) and it was the only wake-up the pump had. attach() now
  pumps once itself, geometry-gated, and a passive scroll listener pumps too. A new jsdom
  section runs the auto chain against an observer that never says anything at all — the
  measured live condition.
- **Document order beat placement.** The live tree: ~25 per-branch expanders first, ONE
  top-level continuation partial (`loading="lazy"`) last. The paginator now prefers the
  partial that is not inside any comment, and — because that preference is policy the main
  world cannot see — the chosen element itself now crosses the bridge, marked, instead of
  both worlds re-running the same selector and picking different nodes (which the fixture
  caught happening: one partial stamped, a different one driven).
- **Branch replies, delegated.** Live testing proved Reddit's own "N more replies" control
  works logged out and the pipeline renders what it loads. Comment rows now offer that
  control in Sheddit's layout, resolved at click time; and late replies nest under the branch
  that was expanded — consume() prefers the element's physical parent, because by then the
  depth-stack points at the newest chain, not the expanded branch.

Whether the top-level lazy partial answers loadContent() on a logged-out session is the
one remaining unknown, stated as such in docs/engineering-log.md's open questions.

### Fixed — faint body text on light themes (reported from real use)

Cloned selftext and comment bodies wear Reddit's own `.md` classes, Reddit's stylesheet
still matches them, and its text colour follows the HOST page's theme — `theme-dark`, so
near-white text landed on Sheddit's light palettes as barely legible grey. The palette's text
colour is now forced down the clone (links and quotes re-asserted after it), structural
`.md` styling untouched. The fixtures finally serve the known-leaking Reddit rules, so
this whole class of bug is testable: geometry computes the winning colour with a control
proving the hostile sheet was live.

### Fixed — the deadline drains the queue before accusing it

Two field cards read `stamped: 0` — a flush parked on a rAF a busy main thread never
delivered, blamed by a deadline that runs on recovery. gate.check() now kicks the pipeline
(a synchronous drain) and only fails if the queue truly had nothing.

## 0.5.0

### Fixed — an empty subreddit was told it was broken

Reddit serves some pages zero posts and renders its own "this community doesn't have any
posts yet" panel. That panel is real markup, and the check for "is this feed populated"
counted elements — so an empty community read as a feed full of content the extension had
failed to parse, and got the full-page failure screen. Observed live on a quarantined
subreddit, logged out, where Reddit serves a logged-out session no posts at all: an error
card at ~12 seconds over a page working exactly as intended. Putting the failure screen
over a page that is not broken is the specific mistake this module has made twice before.

The question is now whether the container holds LIST-shaped structure — three siblings
sharing a tag name — because a list of posts repeats and a message block does not. A feed
genuinely full of unrecognisable post markup still fails loudly, which `/r/renamed/`
pins; `/r/empty/` is the new fixture for the other side, built chunky on purpose so a
thin one could not pass the old check by accident.

### Noted — comment pagination has never worked on a large thread

Live testing, first live test: a thread claiming 4,987 comments served 25 top-level
comments and neither the extension's rows nor Reddit's own comment count moved across
eight real bottom-scrolls. A loader was present in the tree and never fired. Not fixed —
what drives the next page of top-level comments on modern Reddit is still unidentified,
and guessing at it is how the feed-pagination bug earned its second life. The capture that
would settle it is specified in docs/engineering-log.md's open questions; the manual load-more button is
the honest floor until then.

Live testing's traversal fix is confirmed: 0 error cards in 14 checks where the bug had been
9-for-9.

## 0.4.0

### Fixed — every browser back/forward dead-ended on the error card (live testing, 9/9)

The first field failure diagnosed entirely by its own error card: `sources: 3, stamped: 3,
rendered: 0` — every element processed, nothing built. Reddit REPLACES post elements on a
sort click (the measurement bug 34's no-unstamping rule was built on) but REUSES the very
nodes it removed on a history traversal, `data-shd` stamps and all — so after back or
forward, the sweep skipped every restored element as already-rendered while its render had
just been torn down. A stamp is a promise that the element's row exists; an element being
INSERTED with a stamp and no row is now un-stamped and queued, on the observer path only —
the onRoute sweep still skips stamped nodes unconditionally, because reviving the outgoing
page's posts at pre-commit is bug 34's mixed-sorts regression through a new door, and a
second mutation row pins the other guard: without the row-exists check, a merely
reparented element renders twice. The `/r/spa/` fixture now stashes and restores the same
nodes on traversals, and the packed extension drives the full back/back/forward loop.

Also from live testing: the in-page build fingerprint caught a *third* stale-build incident —
with the chrome://extensions card reading 0.3.0 while the running code was 0.1.0 — so the
behavioural probe, not the version card, is the accepted build check now. Selftext
rendering and the popups-never-take-the-layout policy got their first live confirmations.
The gated-sub observation (3 benign posts, no `nsfw` attributes, dead pagination) is
recorded under docs/engineering-log.md open question 6 rather than acted on.

## 0.3.0

### Changed — the 18+ gate is answered, not merely hidden

A deliberate policy choice: the extension now clicks Reddit's own "Yes, I'm Over 18"
button — invisibly, under a layout that never moves.
Answering beats hiding: Reddit clears its own scroll lock, remembers the preference, and
pagination serves an attested session, which retires most of the open question 0.2.0
filed. The wrong button navigates away, so the click is fail-safe by shape: it fires only
when exactly one button matches affirm-and-not-decline (`C.AGE_GATE`; the recorded trap
is a decline whose text contains "18", as in "No, I am under 18"), the host is stamped so
a no-op click never repeats, and anything ambiguous — a localized gate, A/B button copy —
falls back to 0.2.0's suppression, which is also the path that keeps the CSS overflow
backstop under test. jsdom drives the adversarial button sets; the packed extension
drives a real click and asserts the fixture recorded the affirmative, not the decline.

Still unverified live: that the real gate's current button copy matches the affirm split
at all. The fixture encodes the 2026-08-18 captured English text; one visit to a real
NSFW sub on 0.3.0 confirms the click lands (the gate simply never appears again for that
profile afterwards — Reddit remembers).


### Changed — popups never take the layout (policy reversal, project decision)

The extension now **suppresses every Reddit popup** instead of standing aside for it: age
gates, NSFW interstitials, cookie/privacy prompts, login upsells. The layout stays up, the
overlay stays hidden underneath it (suppress.css already hides the body children modals
live in), and the `rpl-scroll-lock` they set is stripped — with an `overflow: visible`
backstop for the inline-style form — so the page keeps scrolling. The defer machinery
(stand aside so the user can answer, debounce so transient overlays cost nothing, three
redundant paths to un-stick the flag — the fixes for bugs 30, 33 and 38) is deleted, and
four mutation rows protecting it retire with it, replaced by four protecting the new
policy.

What makes this safe rather than reckless: the 18+ gate is a modal over a **populated**
feed (verified live) — the content is already in the browser, and rendering it is the one
thing this extension exists to do. The gate is never answered on the user's behalf, no
preference is written anywhere, and unknown modal DOM is hidden rather than deleted.
Unhandled routes still keep their modals and locks untouched. The open edge — whether
pagination works on a sub whose gate was never answered — is recorded as an open question
rather than assumed.

### Noted — the 2026-08-20 live testing tested a 2026-08-14 build

Every finding in the round-3 report reproduces a bug fixed between 08-16 and 08-20: the
missing NSFW tile (shipped 08-18), the missing selftext and error-card lines (shipped
08-20), the one-navigation-apart sort tabs (bug 34, fixed 08-16), the intermittent
render-failed under automation (bug 35, fixed 08-16), and the stuck modern layout (bug 38,
fixed 08-16). The build dated itself: the console cited `gate.js:416` (matches the
2026-08-14 tree, not any later one), the rank column measured 26px (widened to 36px on
08-18), and the tester's dump of a failing load shows a post element with no `data-shd`
marker: a reload re-reads the same directory, and the directory had not been updated.
Hence the version-per-push rule above.

### Fixed — from the 2026-08-20 live testing (Superstonk comments page)

- **A text post's comments page never rendered the post's own text** — never worked. The
  row builder reads attributes, and post content is not an attribute: it is slotted light
  DOM (`div[slot="text-body"]` holding Reddit's rendered `.md`), so the submission came out
  as title, tagline and buttons with no body. Reported as "comments fine, post content
  missing". The body is cloned now, the same way comment bodies are — links, code blocks
  and quotes intact, no markdown re-parsing — into old reddit's measured selftext box
  (`#fafafa`, accent border, radius 7, from `OLD-REDDIT.md`).
- **The failure card can now tell a stale contract from a renderer that never ran.** The
  report's card read `sources: 26, rendered: 0, errors: 0`, which was consistent with two
  opposite causes — every element processed-and-rejected (edit contracts.js) or the render
  queue never draining (reload; bug 35's family) — and its one explanation blamed markup
  regardless, sending the report chasing renames its own attribute dump disproved. The
  card now prints `stamped:` (how many sources the renderer actually processed; 0 means
  the queue never ran), a `rejected:` tally naming the missing attribute per kind (the
  model records why each null happened instead of discarding it), and an explanation that
  branches on the fork.
- **The report's central diagnosis — one unbuildable post zeroes out the whole thread —
  is architecturally impossible, and is now pinned by a test** plus a mutation row that
  reintroduces exactly the claimed short-circuit. Rebuilt from the report's own attribute
  dump: `model.post()` succeeds on that element, gallery type and all, so the live failure
  was not the post builder.

### Changed — measured against old.reddit while it was still up

old.reddit.com answered again on 2026-08-18 after a long unreachable spell, which reads as a
phased retirement rather than a reprieve. The window was used to harvest computed styles from
both layouts and diff them; the measurements are recorded verbatim in **`OLD-REDDIT.md`**,
which is now the spec for what this extension imitates and cannot be captured again.

Nine departures closed, all in `classic` (the other four palettes are deliberate designs, not
fidelity targets, and keep their own values):

- **The per-comment action row is one grey again.** A single override painted the `comments`
  link accent blue, so every row read as a line of links competing with its own title instead
  of receding under it. Measured as the most noticeable per-row difference from the real thing.
- **The comment thread line moved to `.child`.** It was a border on `.thing.comment` —
  bracketing the comment you are reading rather than running beside the replies to it — and
  it was blue-tinted on old reddit, not neutral grey.
- **Comment indent is 25px per level, down from 31px.** The 22px gutter reserving space for
  the absolutely-positioned vote arrows was padding on `.thing.comment`, which every nested
  level inherited and added again, so the arrow column was paid for once per level of depth.
  Old reddit avoids this by floating its midcol; ours now spends the gutter on `.entry`.
- **Comment vote arrows are visible at rest.** They were hidden until `:hover`, justified in
  a code comment as old reddit's behaviour. It is not: old reddit paints them at rest.
- **Thumbnails are bare 70x70 squares**, not 70x52 bordered grey boxes — the height alone had
  changed the vertical rhythm of the whole list. The tile treatment is kept for the `self` /
  `link` / `nsfw` placeholders, which are generated content and have nothing behind them.
- **The header is old reddit's pale blue** (`#cee3f8` on `#5f99cf`) rather than grey. The grey
  it had been using is the colour of a *different* old reddit element, the `#sr-header-area`
  strip, which this extension does not render.
- **Sort tabs are bordered white folder-tabs with orangered text.** They were flat blue pills,
  which inverts the metaphor: old reddit draws every tab the same and lets only the **bottom**
  border mark the selected one.
- **The right rail is an unboxed column.** `.side` on old reddit is transparent with no border
  or padding; the widgets inside it carry their own edges.
- **Rank and score use old reddit's lighter `#c6c6c6`**, which is what puts them below the
  tagline in the hierarchy instead of level with it, and the rank is set in 16px Arial. The
  column arithmetic was rewidened to fit the larger type (`--shd-arrow` is now `--shd-dim`,
  since it colours all three).

Rejected, and recorded in `OLD-REDDIT.md` so it is not re-proposed: setting `body` to old
reddit's 10px root, ranked first in the source report on the theory that downstream sizes
would follow. They would not — old reddit sizes in **ems** off that root, this stylesheet
sizes in absolute px almost everywhere, and the report's own table shows those values already
match. Changing it would have fixed nothing downstream and shrunk the few things that inherit.

### Fixed — tests that were not testing anything

- **Three mutation rows had gone dead.** `ANCHOR MISS` is printed but counts as neither a pass
  nor a failure, so a row whose anchor stopped matching is indistinguishable from a quiet one.
  One was broken by the `showNsfwThumbnails` field added in the previous commit — **the row
  you break is rarely the row for the code you edited** — one had rotted when a `return false`
  became `refuse('cooldown')`, and one matched twice (`fail()` and `release()`) and was
  testing the right call site only because `apply()` replaces the first occurrence. All three
  catch again, and the local notes now carry the dry-run recipe.
- **The comment-arrow visibility assertion hovered before checking**, so it passed whether or
  not the hover gate existed. It reads visibility at rest now, with the hover case kept as a
  counterweight.
- **The indent assertion checked only that the step was uniform** — and 31px was perfectly
  uniform. It is pinned to old reddit's 25px, with static checks that the thread line is on
  `.child` and is *not* on `.thing.comment`.
- **The score-column width check was a bare `>= 34`**, chosen when the score was 11px. Moving
  it to old reddit's 13px would have kept the check green while the score wrapped again. It is
  derived from the declared font-size now — the same failure shape as the hand-maintained
  token list fixed in the previous release.

### Fixed — things that never worked in a shipped copy

- **Infinite scroll on the feed.** `faceplate-partial` is a custom element defined by
  Reddit's own JavaScript, so its `loadContent()` does not exist in a content script's
  isolated world. `paginator.js` checked for the method, did not find it, and returned
  false silently — the feed dead-ended at 3 posts in every installed copy. It worked
  throughout development only because the dev harness is pasted into DevTools, which runs
  in the page's main world. Fixed with `src/core/bridge.js`, a `"world": "MAIN"` content
  script that is now the only sanctioned crossing.
- **Comment threads past the first delivered slice.** The paginator's selector was
  hardcoded to `shreddit-feed` and `pipeline.js` attached a sentinel only on listings, so a
  thread rendered whatever arrived in the initial HTML and the rest was unreachable — on
  the page type a reading-focused extension exists to serve. `paginator.useMode(route)` now
  picks the feed or comment-tree partial.
- **The reply escape hatch**, for two independent reasons. It tagged the
  `<shreddit-comment>` while the suppression clip lives on the `<body>` child seven levels
  up, *and* a class-only rule cannot outrank a selector carrying three `:not(#id)` clauses.
  `SHD.dom.passthrough()` now walks to the body child, hides siblings along the path, and
  is excluded from the suppression selector rather than fighting it.
- **Options page changes.** Settings were read once at boot, so toggling anything appeared
  to do nothing until a page reload. `chrome.storage.onChanged` now re-runs the route.

### Fixed — the 2026-08-16 live stall

- **Infinite scroll dead-ended after a handful of pages, showing a success message.** The
  chain continued on `visible`, the IntersectionObserver's last word — but `attach()` runs
  after every flush and `detach()` resets `visible` to `false`, so each successful load
  ended by discarding the fact its own continuation depends on and waiting to be told
  again. An observer only reports *changes*; a reader already at the bottom of the document
  produces none, so the correction never came. Measured live off the sentinel's own
  diagnostics: five pages in, sentinel 80 px **above** the fold, 22 undriven partials left,
  `shdVisible: false`, and `shdSinceLast` frozen at 2004 ms across two readings ten seconds
  apart — the paginator had not run since its last *success*. The sentinel read `load more`,
  the label a successful load leaves behind, so nothing on screen indicated a problem. The
  gate is geometry now, measured at decision time, and the observer is demoted to a wake-up
  that pumps on any report rather than only an intersecting one.
- **The auto-pagination chain had no jsdom coverage at all** — jsdom's `IntersectionObserver`
  is a stub that never fires, so every jsdom pagination test drove `loadNext('manual')`
  directly and the self-sustaining path was exercised only in Chromium, where it happened to
  work. A stub that reports once and then goes silent — the live symptom exactly — now
  covers it, with a control asserting the stub really was re-observed, since one that never
  delivered at all would produce the same green.

### Fixed — live testing 2026-08-18 (r/UkraineWarVideoReport, logged out)

- **Graphic imagery that Reddit itself had blurred was shown unblurred.** Reddit blurs NSFW
  thumbnails in its own feed for logged-out readers, but that blur belongs to *its* markup —
  Sheddit lifts the image URL off the post and renders its own `<img>`, so it was simply bypassed.
  On a graphic war-footage subreddit that is not a cosmetic difference. Adult posts now get
  old reddit's placeholder tile and its `nsfw` stamp, with `showNsfwThumbnails` as the same
  opt-in old reddit offered; the stamp shows either way, because it labels the post rather
  than substituting for the picture. The attribute that carries the flag is **not yet
  confirmed against live Reddit** — `C.NSFW_ATTRS` names the plausible spellings and treats
  any of them as authoritative, which fails safe if none is real (adult posts render as they
  did before) and loudly if one were universal (every thumbnail becomes a placeholder).
- **Screen readers read every page twice.** The suppression rule was the textbook
  "visually hidden" recipe — absolute, 1px, clipped, transparent — which is what you write
  when you *want* assistive technology to keep reading something. The whole native page
  therefore stayed in the accessibility tree and in find-in-page. Reported concretely: a
  page-text extraction returned a native `<article>` with `u/username • 2 days ago` that
  appears nowhere in the rendered list. `visibility: hidden` removes the subtree from the
  accessibility tree per spec while keeping it in the DOM and still dispatching a
  programmatic `.click()`, so vote delegation and comment-body cloning are unaffected.
- **No fixture could have caught that**, because the fixture's `shreddit-post` carried no
  text at all — nothing distinguished a suppression that hides from everyone from one that
  hides from sighted users only. It now emits Reddit's own rendered copy, and the assertion
  reads Chrome's real accessibility tree rather than the computed style.
- **A theme could silently omit a colour token.** css-lint's required-token list was
  hand-maintained, so only tokens someone had remembered to add were guarded — every token
  introduced later was unprotected, and a theme inheriting classic's colour on a dark
  palette is the exact failure that check exists to prevent. Found by walking into it while
  adding `--shd-nsfw`. The list is derived from the base palette now, with an explicit
  exemption for the design tokens a theme may inherit.

### Fixed — behaviour

- **Slow pages were disabled permanently.** A flat 1500 ms deadline from `document_start`
  measured connection speed, not correctness; Reddit streams its HTML. With the posts
  stalled 1600 ms the extension gave up on a page that rendered fine 400 ms later. The
  deadline is now content-aware: posts present and nothing rendered is a Sheddit bug, no posts
  yet means the page has not arrived.
- **Failure is now visible.** A failure used to remove the suppression CSS and hand back
  modern Reddit, which is indistinguishable from the extension not being installed and
  reads as an unrelated Reddit bug. A failure now renders `#shd-error` naming the reason,
  the file to edit if it is a redesign, and diagnostics for a bug report. Native Reddit
  stays hidden until the user presses **Show Reddit's own layout**.
- **Age gates and private communities are no longer blanked for 12 s and then blamed.** A
  page with no feed container at all is not a page Sheddit renders: the blackout clears off
  `load` (measured 25–52 ms) and native Reddit is left alone, rather than an error screen
  appearing over the button the user has to press.
- **An SPA navigation onto an unrenderable page left a permanently blank screen.**
  `revealed` latched true, so the deadline check returned early forever while `onRoute()`
  removed Sheddit's root with native Reddit still suppressed.
- **The sidebar vanished after the first client-side navigation, and the header kept naming
  the previous subreddit.** The chrome was rebuilt only under `!gate.revealed`, which
  latches for the life of the page.
- **Turning a feature off produced a blank page.** `standDown()` dropped `shd-gate` but not
  `shd-active`, so suppression stayed with nothing over it. Only reachable once settings
  applied live.
- **Every page load wasted 6 s.** `settle()` attached its MutationObserver *after*
  triggering the load, so a partial that appends synchronously produced nothing to observe
  and each page waited out the full ceiling.
- **Infinite scroll stalled after exactly one page.** `IntersectionObserver` reports only
  changes, and re-observing after every flush meant the single callback landed inside the
  800 ms cooldown and was dropped. `pump()` re-arms after each successful load.
- **A deliberate "load more" click was swallowed by the cooldown.** Automatic triggers back
  off; a click does not.
- **A sort tab shipped that routed out of the extension.** `controversial` was offered on
  the front page while `classify()` accepted it only under `/r/x/`. `route.js` now owns the
  sort list and `chrome.js` reads it.
- **Vote delegation could not see into shadow roots**, and logged a permanent break
  identically to a pre-hydration miss. `SHD.dom.deepQuery()` pierces open shadow roots; a
  miss warns once with the evidence to tell the two apart.

### Fixed — the 2026-08-14 live run

- **A comment could have rendered its child's text.** Reddit nests comments now, so a
  comment's subtree contains its descendants' bodies;
  `el.querySelector('[slot="comment"]')` returned the right one only because Reddit emits
  the body before the child container. Reverse that ordering and every comment shows its
  first child's text. Now scoped to the comment itself. Every fixture was flat, so nothing
  could have caught this — `nestedCommentsHtml()` reproduces the live shape in both
  orderings.
- **An age gate that ships an empty feed was blanked and then blamed.** `gate.js` asked only
  whether a feed container existed, so `<shreddit-feed></shreddit-feed>` read as "Reddit gave
  Sheddit somewhere to put posts and rendered none" — the signature of a redesign. Measured
  against the packed extension: the page never un-blanked and the error screen landed on top
  of the "Yes, I am over 18" button, which is the one thing it must never do. The question is
  now asked in two steps — no container, or a container holding nothing, both mean stand
  aside; only a container full of markup that cannot be read still fails. The same fix covers a
  page needing no interstitial at all: a subreddit with no posts in it, which the old branch
  claimed in its own comment to handle and did not. Whether Reddit's real 18+ page has the
  feed shell is still unverified, so both shapes are fixtures.
- **Crossposts lost their thumbnail.** `b.thumbs.redditmedia.com` is Reddit's
  post-thumbnail CDN and the host allowlist rejected it along with the `styles.`/`emoji.`
  decoys responsible for the original false-positive bug. Added — the allowlist is still an
  allowlist, deliberately not relaxed to `*.redditmedia.com`.
- **`crosspost` is a real `post-type`** and now has a fixture.
- **A thread could have expanded one branch for ever and reached none of the others.** The
  paginator asks its selector for a partial and calls `loadContent()`, over and over — which
  advances only because the *feed's* partial replaces itself with the next slice. Comments
  were assumed to behave the same way. The live tree has ten partials, none of them
  `loading="programmatic"`, labelled "16 more replies" and "continue this thread": that is one
  per truncated branch, and nothing says driving one removes it. If it does not, every
  iteration re-picks the same element — the same replies render again and again while the rest
  of the thread stays unreachable. Driven partials are now stamped and excluded from the
  selector, which is right under either mechanism. Both existing pagers removed themselves, so
  no fixture could tell advancing from spinning; `commentsPage({branchPager:true})` models one
  that survives.
- **A comment load reported success before any comment had arrived.** `settle()` watched
  `shreddit-feed` unconditionally and a comments page has none, so it hit the "no container"
  early return and resolved immediately — clearing `busy` and freeing the pump to fire the
  next page into a load still in flight. It watches the route's container now. Every fixture
  appended synchronously, so there had never been anything to wait for; the comment pager
  delivers on a later tick to match a real partial's network round trip.

### Fixed — the 2026-08-15 independent review

An independent code review, given only the source of `gate.js`/`route.js`/`pipeline.js`,
live-tested its findings on real Reddit in Chrome 151 before reporting. Two were confirmed
by direct reproduction; the rest were traced through every path. All six are fixed, each
with tests and mutation rows.

- **Sort tabs desynced the page from the URL — and it was one bug, not two.** The
  Navigation API's `navigate` event fires *before* the URL commits, and `route.js` read
  `location` from a microtask queued inside it — still the old URL — then latched that
  stale path as "seen", so the real navigation never produced a second emit. Every sort
  click was either swallowed (URL moves, content stays, new rows appended under stale
  ones) or handled one navigation late (content moves, URL doesn't), alternating — exactly
  the two flavours testing on Windows reported. The truncated "6 posts, no more pages"
  list was a knock-on: posts consumed during the swallowed window were stamped, then the
  late teardown discarded their rows and the stamps made them unrenderable. Reproduced
  live click-by-click, then fixed: emit the **destination** path pre-commit, latch only on
  emit, with `navigatesuccess`/`popstate` as post-commit safety nets.
- **A page opened in a background tab always showed the error screen.** Rendering was
  scheduled with `requestAnimationFrame`, which does not fire in a hidden tab — while the
  failure deadline is a `setTimeout`, which does. Middle-click a link, restore a session,
  or open a tab from another app, and the extension declared itself broken before you ever
  looked, then latched that way. Found by testing's first live tab; the giveaway was
  zero `data-shd` stamps beside three delivered posts — the render queue never ran at all.
  Hidden tabs now flush on a timeout (DOM work is not throttled, only painting), and a
  `visibilitychange` re-arm rescues a flush parked on a dead rAF.
- **The failure deadline could accuse a renderer that had not started.** The gate arms at
  `document_start`; the pipeline boots at `document_idle` and then awaits
  `chrome.storage.sync`. Lose that race and "sources present, nothing rendered" was called
  `render-failed` — including on user profiles, which carry `shreddit-post` elements but
  are routes Sheddit hands back, producing a flash of an error screen that then removed itself.
  The pipeline now tells the gate when it takes a route; before that, the deadline
  un-blanks and waits, and only a full 12 s with no pipeline is called what it is:
  `pipeline-stalled`.
- **The login-wall removal ran on pages Sheddit promised not to touch.** Standing down from a
  route (search, profiles, a toggled-off listing) left the modal machinery's observers
  live, deleting Reddit's upsell and its scroll lock on pages where the extension claims
  to be absent. The destructive half is now gated on the same "did this route get taken"
  flag; the read-only defer half still runs everywhere, deliberately.
- **Defer state could stick forever and quietly unstyle the page.** A modal that closed
  while the extension was in its failed state was never observed (the sync short-circuits
  on `stopped()`), so `deferred` survived into the next route, where `reveal()` silently
  withheld `.shd-active` — layout built but unstyled, native Reddit showing through, no
  error screen because nothing had failed. Teardown paths now clear defer state, and a
  route change re-derives it from the DOM instead of carrying the old page's flag.
- **A late `shreddit-app` orphaned the upsell watcher.** If the app element was not in the
  DOM when the observers attached, the fallback latched onto `body` permanently, and an
  upsell later portalled into the app arrived in a node nobody watched. The fallback now
  hands over to the app the moment it appears.

Two review recommendations were deliberately **not** taken, with the reasoning recorded:
un-stamping consumed posts on route change (harmful now that teardown runs pre-commit —
it would re-render the outgoing sort; a mutation row proves the suite catches anyone
adding it), and replacing the modal debounce with identity-based deferral (right shape,
but it needs a measurement of real scroll-lock durations that nobody has).

### Fixed — the 18+ gate

- **Sheddit hid Reddit's age gate and showed the content underneath it.** Captured live from
  a real NSFW subreddit, logged out: the 18+ interstitial does not replace the feed, it covers
  it. The feed, its 239 descendants and 3 posts are present the whole time, so the extension
  renders them and reveals — and `suppress.css` then hides every body child, including the
  `shreddit-app` the modal lives inside. Measured against the packed extension: the dialog
  reported `visible=false` and the point where "Yes, I'm Over 18" had been hit was Sheddit's own markup.
  Both existing interstitial fixtures encoded the same wrong assumption — that a gate replaces
  content — so neither could have caught it.

  Sheddit now stands aside while any Reddit modal is up, keyed on `body.rpl-scroll-lock`, and
  takes the page back when it clears. You answer Reddit's own age check exactly as you would
  with the extension uninstalled. Nothing else was usable as a signal: `shreddit-app` gets
  neither `aria-hidden` nor `inert`, and `role="dialog"` matched ten hovercards and tooltips
  on the live page without matching the gate.

### Fixed — Reddit's login wall

- **Sheddit would have trapped you behind a signup wall it could not close.** Reddit shows a
  login upsell (`desktop_auth_blocking_upsell`) roughly 30 seconds after page load, on a
  timer, with no scrolling or interaction needed to trigger it. It sets the same
  `body.rpl-scroll-lock` the 18+ age gate does — and the age-gate fix above says to stand
  aside whenever that class appears, hiding Sheddit's layout so you can answer Reddit's own dialog.

  That is exactly wrong here. Unlike the age gate, this one has **no close button**, ignores
  Escape, and ignores clicks on its own dim overlay. Standing aside would have left a
  logged-out reader looking at native Reddit with an unremovable "Get Started" wall over it
  and no way back — strictly worse than not having the extension installed. This one specific,
  verified case is now removed outright. Every other Reddit modal is still deferred to, since
  an unknown one may be something you genuinely have to deal with.

  Two details that make it work: the visible dialog is a *portaled sibling* of the component
  that owns it, so hiding the host alone does nothing — both nodes have to go. And because it
  arrives asynchronously, insertion is watched as well as the class, so the order Reddit
  happens to do those two things in cannot strand the extension.

### Fixed — being thrown out of the layout

- **Sheddit periodically dumped you back into modern Reddit to look at a popup, then handed
  the layout back a few seconds later on its own.** Reported from real use, and it was the
  age-gate fix overreaching. Reddit sets `body.rpl-scroll-lock` for *every* overlay its design
  system raises, not just modals you have to answer — and Sheddit stood aside the instant that
  class appeared. Self-dismissing popups therefore cost a full round trip out of the layout
  you installed the extension for, with no input from you at either end.

  Standing aside now waits half a second and only proceeds if the overlay is *still* there. An
  age gate is up until you click it, so it behaves exactly as before. A popup that dismisses
  itself is gone before the timer fires, and you never see a swap at all. Coming back is not
  delayed — that is always safe and always wanted.

### Fixed — layout

Both found by `test/geometry.js` on its first run; neither was visible to jsdom or to the
static CSS lint.

- **Rows beside the sidebar were 18 px narrower than rows below it.** A float intrudes by
  its *margin* box (338 px) and the content column reserved 320 px. Both sides now derive
  from `--shd-gutter`.
- **The comment `[–]` toggle sat under the hover-revealed vote arrows**, which also covered
  the author name. The toggle moved inline to the head of the tagline, which is where old
  reddit puts it.
- **The per-comment button row could overflow a narrow screen.** Reported live: 11px of
  horizontal overflow on the comments page at 360px. `.flat-list.buttons` (and, it turned
  out, the header and sort tabs) is `display: flex` with no `flex-wrap`, which defaults to
  `nowrap` — the row is laid out on one line regardless of how much content it holds. It had
  passed every CI run because this stylesheet asks for Verdana and the container running the
  suite has no Verdana installed, so the narrower fallback font happened to fit where the
  real one did not. All three flex rows now wrap, and `test/css-lint.js` checks it
  statically, so it no longer depends on which fonts happen to be present.

### Changed

- **Scoped to logged-out reading.** `save` and `report` were removed: both need a session,
  and both shipped as links to the permalink, so they looked like actions and silently
  navigated instead. Old reddit did not show them logged out either.
- **`pruneAfterRender` removed.** It was documented as the mitigation for memory growth on
  infinite scroll and its implementation was an empty callback. It also cannot work as
  specified — delegation resolves native controls out of the source subtree at click time,
  so detaching rendered posts breaks voting on everything scrolled past. The workable
  alternative (drop whole rendered rows) is documented in `contracts.js`.
- **`award-icon-url` and `is-link-post` mappings removed.** Neither was present on every
  post any more and neither was read anywhere downstream.

### Developer experience

- **A browser is now found automatically.** `resolveChrome()` checked Playwright's install
  dir and puppeteer's own download but not `/Applications/Google Chrome.app` — so
  `npm run verify:live` failed on an ordinary Mac with Chrome installed, twice, until
  `SHEDDIT_CHROME` was typed by hand. Ordinary macOS and Linux install paths are now in the
  search, after the provisioned builds so CI stays deterministic. When nothing is found the
  message lists every path it tried and the two ways to fix it, instead of just "not found".

### Added

- **Themes — five of them, switched from buttons in Sheddit's own header.** The old-reddit
  palette is faithful but bright, and there was no dark option at all: `classic` (as it
  was), `slate` (softened greys, system font, roomier rows), `sepia` (warm paper, serif),
  `night` (dark, low contrast) and `carbon` (near-black, monospaced, dense). Stored as
  `settings.theme`, so it follows you across tabs and reloads, with a dropdown in the
  options page for when the header is turned off.

  Three things this deliberately is *not*. It is **not a re-render**: a theme is custom
  properties on `<html>`, so switching one repaints in place rather than rebuilding
  `#shd-root` — on a feed the paginator has loaded forty pages into, a rebuild would send
  the reader back to the top. It is **not layout**: `themes.css` declares values only, and
  css-lint rejects any theme that names the sidebar arithmetic, so the geometry that took
  two bugs to get right holds for all five (asserted at 360px and 1280px, per theme). And
  it is **not applied late**: `themes.js` runs at `document_start` and colours the
  pre-render blackout, because a dark theme that arrives at `document_idle` opens on a
  white flash — the exact brightness the theme was chosen to avoid.

  Two traps worth recording. The palette selector has to carry `.shd-active` *and* the
  attribute: old-reddit.css declares the same token names under `html.shd-active`, the
  packed extension loads `themes.css` first and `old-reddit.css` second, and on a
  specificity tie the base would win — while the dev bundle, one `<style>` with themes
  last, would show it working. That is the pagination bug's shape exactly, so its mutation
  row runs against the packed extension. And the `self`/`link` thumbnail placeholders were
  data-URI SVGs with `#888` baked into the markup: unthemeable by construction, invisible
  on a dark background. They are generated content now.
- **`test/geometry.js`** — real `getBoundingClientRect()` in headless Chromium. jsdom does
  no layout, so the suite could prove the DOM correct while the page rendered wrong.
- **`test/extension.js`** — loads the repo as a real unpacked extension and drives it, so
  the manifest itself is exercised: match patterns, the `document_start`/`document_idle`
  split, script order, stylesheet delivery. This is the only suite that can see the
  isolated world, and it is what caught the pagination bug above.
- **`test/mutate.sh`** — reintroduces 121 bugs this codebase actually shipped and reports
  whether the suite that should notice does. Runs on a throwaway copy; the working tree is
  never touched.
- **`test/live-contracts.js`** (`npm run verify:live`) — re-verifies `contracts.js` against
  real reddit.com and reports how a thread's remaining comments arrive. Not part of
  `npm test`; needs a real network.
- **CI** — full suite on every push with `SHEDDIT_REQUIRE_BROWSER=1` so a missing Chromium
  fails rather than silently skipping half the assertions, plus a nightly mutation sweep.
- **Options page coverage**, including the invariant that its `DEFAULTS` match
  `contracts.js` — those had already drifted once.

### Resolved

- **Comments being DOM-nested turned out to be a non-event.** It looked like it invalidated
  the premise of `comments.js` entirely. Measured: DOM ancestor-comment count equals the
  `depth` attribute on 25/25, and no comment directly parents another. Reading the tree from
  `depth` rather than DOM shape — the original design decision — is what made the change
  free. It did surface the body-lookup bug above.

### Verified

- **The staircase-indentation report does not reproduce.** Measured directly: 7 rows × 10
  viewport widths from 360–1920 px give an identical left offset with zero horizontal
  overflow; comment indentation is a uniform 31 px per depth. Now a standing assertion
  rather than folklore.
- **The packed extension works end to end** — previously listed as a known gap.
- **Comment continuation uses the same mechanism as the feed.** Built from an untested
  assumption, then confirmed on the first live thread `verify:live` saw: 88 declared
  comments, 25 delivered, a `faceplate-partial` inside `shreddit-comment-tree` exposing the
  same `loadContent()`. What that run *also* showed — ten of them, none programmatic — is
  under Fixed above and Known problems below.

### Known problems

- **Voting does not work logged out**, and this is now confirmed rather than assumed: 21
  open shadow roots searched under a live post, no upvote control present. Consistent with
  the logged-out scope; the arrows are decorative for the primary case. Whether a
  logged-in session exposes the control is still unchecked.
- **What a comment-tree partial means is still unmeasured** — "expand this branch" or "load
  the next page". Ten in one live tree, none `loading="programmatic"`, labelled per-branch.
  The code no longer depends on the answer (see Fixed above) and `verify:live` is instrumented
  to produce it, but that has to run from an ordinary machine: Reddit answers a datacenter IP
  with a bot-mitigation shim in place of the feed, so no container or CI runner can settle it.
  A knock-on: `C.COMMENT_PARTIAL`'s `loading="programmatic"` clause matches nothing live, and
  comment pagination has only ever worked through the broader fallback selector.
- **`gate.js`'s deadline is untuned against a slow real page** beyond the synthetic
  stall tests.
- Real NSFW interstitials, quarantine notices and rate-limit pages have never been seen by
  the suite — only a hand-written stand-in.

---

## 0.1.0 — 2026-08-12

Initial implementation. Reads the post record from `<shreddit-post>`'s light-DOM
attributes, renders old-reddit markup, and hides the native tree — rather than trying to
restyle a DOM whose components sit behind shadow roots. Feed, subreddit listings, comment
pages, header, tab bar, right sidebar. `contracts.js` as the single point of breakage for a
Reddit redesign.

Shipped with five bugs already found and fixed during development (thumbnail false
positives from a loose image-host match, a suppression rule that hid Sheddit's own root,
comment depth-stack placement, uncontained floats, and a score column too narrow for five
digits) — and with the pagination, comment-continuation and reply-handoff bugs listed
above, none of which any test could see yet.
