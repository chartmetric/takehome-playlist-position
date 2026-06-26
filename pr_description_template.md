# PR Description

## Summary

What issue does this PR fix, and what is the high-level approach?

Customers reported that a track's position shown on the playlist page disagreed with the position returned by in-playlist search, and that both positions were outdated regardless. There were two separate root causes. This PR fixes both in `src/queries.ts`: making the search endpoint reuse the playlist page's already-computed 1-indexed positions rather than deriving its own (Part 1) and changing the snapshot selection from oldest to newest (Part 2)

**Steps to Reproduce**

**Part 1 - Position disagreement between playlist page and search:**
1. Start the server and load playlist `101` via `GET /playlist/101`, note the displayed position of "Calm Down" (returns `#5`).
2. Search for the same track via `GET /playlist/101/search?q=Calm+Down`, note the returned position (returns `#4`).
3. The two values disagree despite referencing the same track in the same playlist.

**Part 2 - Positions are out of date:**
1. Load playlist `101` via `GET /playlist/101` and note the position of any track, e.g. "Calm Down" shows `#5`.
2. Check the `snapshots` table, the most recent snapshot (2026-05-28) places "Calm Down" at 0-indexed position `2` which should display as `#3`.
3. The API returns the May 1st position (`#5`) instead of the current May 28th position (`#3`).

After the fix is applied, both endpoints should return #3 for Calm Down - confirming the positions now agree and reflect the current May 28th snapshot.

## Root Cause

What was the actual root cause of each bug? Address **Part 1** (the two views
disagreeing) and **Part 2** (the position being out of date) separately.

**Part 1:** `searchTrackInPlaylist()` in `src/queries.ts` (lines 53–67) returned `row.position` directly from the database, a 0-indexed raw value stored in the `snapshots` table. Meanwhile, `getPlaylistView()` (lines 37-46) sorted those rows and re-indexed them with `index + 1` to produce 1-based positions. The two functions used different representations of "position," so they could never agree. For example, "Calm Down" had a raw DB position of `4`, so search returned `#4` but the playlist page sorted it to index `4` and displayed `#5`.

**Part 2:** `getCurrentRows()` in `src/queries.ts` (lines 14–31) selected each track's position from the snapshot where `snapshot_date = MIN(snapshot_date)`, the **oldest** capture in the database instead of the most recent one. With three snapshots loaded (2026-05-01, 2026-05-15, 2026-05-28), the query always returned May 1st positions. "Calm Down" sits at position `2` (0-indexed) in the May 28th snapshot, rendering as `#3`, but the query returned its May 1st position of `4`, rendering as `#5`.

## Source of Truth

What did you treat as the source of truth for a track's correct, current
position, and why?

The `snapshots` table is the source of truth. Each row records where a track sat in a playlist on a given capture date, and the table is populated by recurring ingests from Spotify. The most recent capture (`MAX(snapshot_date)`) represents where tracks actually sit in the playlist today. `test/position.test.ts` (lines 12-19) defines the expected positions for each track in playlist 101, and those expected values map exactly to the May 28th snapshot which confirms that the latest snapshot is what the product should surface.

## Implementation

Where did you make each fix, and why was that the right place? Note that Part 1
and Part 2 live in different layers.

**Part 1** (`src/queries.ts`, lines 59–60): Changed `searchTrackInPlaylist()` to call `getPlaylistView()` and filter from its result, rather than calling `getCurrentRows()` independently and returning the raw `row.position`. Since `getPlaylistView()` already produces the correct 1-indexed positions, search now inherits those values directly. This removes the duplicate position-derivation logic entirely, search no longer needs to know anything about how positions are calculated.

**Part 2** (`src/queries.ts`, line 24): Changed `MIN(s2.snapshot_date)` to `MAX(s2.snapshot_date)` in the `getCurrentRows()` subquery. This is the right layer to fix it - the snapshot selection is a data access concern, and correcting it in the SQL means both endpoints automatically receive current positions without any additional application-level changes.


## Regression Prevention

How does your solution reduce the chance of these bugs being reintroduced?

Since `searchTrackInPlaylist` now delegates to `getPlaylistView` for position values, there is a single authoritative source for the 1-indexed position used across both views. A future change to how `getPlaylistView` computes positions will automatically propagate to search, it is no longer possible for the two views to drift apart independently.

The `MIN` to `MAX` fix in `getCurrentRows` means all future snapshots ingested from Spotify will automatically become the current state without any code changes. As the snapshots table grows, the query will continue to select the latest capture per track.

The three tests in `test/position.test.ts` cover both failure modes directly: Part 1's test verifies that the playlist page and search agree on every track's position, and Part 2's test verifies each track is reported at its correct current position. Any regression in either area will be caught immediately by the test suite.

One thing worth noting: `getCurrentRows()` uses a correlated subquery that runs `MAX(snapshot_date)` per track per playlist on every request. This is fine at current data volume, but as the snapshots table scales it may be worth adding an index on `(playlist_id, track_id, snapshot_date)` to keep query performance consistent.

# Communication

## Customer Follow-Up Message

What message would you send back to the customer who was experiencing this issue?

Good afternoon {Client name},

Thank you again for reaching out to Chartmetric support and for your patience while we worked to investigate this.

I'm happy to share that we've identified and resolved the two issues you described. First, the playlist page and in-playlist search were calculating a track's position differently, which is why the same song could appear at two different numbers depending on how you looked it up. Second, the positions being displayed were sourced from an older snapshot of the playlist rather than the most current one. This is why "Calm Down" was showing as #5 when it's actually sitting at #3 on your playlist today.

Both have been fixed and the service is now reporting the correct position consistently across both views. Please feel free to test it out and don't hesitate to let us know if anything still looks off.

As always, if you have any further questions or run into any issues, you're welcome to reach us at support@chartmetric.com anytime or feel free to check out our Release Notes here to follow future updates.

Thank you again, and have a wonderful rest of your week!

Warm regards,
Jacob Metzler
Chartmetric | Customer Success Engineer

## Team Follow-Up Message

What message would you send to communicate this to the engineering team internally?

Hi team! Sharing a fix for the playlist position bug that was reported externally. Two separate issues were identified and resolved in `src/queries.ts`:

**Bug description:** `/playlist/:id` and `/playlist/:id/search` reported different positions for the same track, and both views were returning stale positions from the oldest ingested snapshot rather than the current one.

**Root cause:**
- Part 1: `searchTrackInPlaylist()` returned raw 0-indexed `position` values from the DB, while `getPlaylistView()` re-indexed with `index + 1`. Different representations of the same field, guaranteed mismatch on every call.

- Part 2: The `getCurrentRows()` subquery used `MIN(snapshot_date)` instead of `MAX(snapshot_date)`, so all position data was sourced from the first-ever capture of each track, not the latest.

**Fix implemented:** Both changes are isolated to `src/queries.ts`.
- Part 1 (Lines 59–60): `searchTrackInPlaylist()` now filters from `getPlaylistView()` rather than independently calling `getCurrentRows()`, so search inherits the same 1-indexed positions as the playlist page with no separate derivation logic.

- Part 2 (Line 24): Changed `MIN` to `MAX` so `getCurrentRows()` always selects the most recent snapshot per track.

One limitation to flag: the correlated `MAX(snapshot_date)` subquery in `getCurrentRows()` runs once per track per request. Fine now, but worth keeping an eye on as the snapshots table grows. An index on `(playlist_id, track_id, snapshot_date)` would be the straightforward mitigation if we start seeing slow queries there.
