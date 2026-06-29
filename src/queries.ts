import { all } from "./db.js";

export interface PlaylistRow {
  trackId: number;
  name: string;
  artist: string;
  position: number;
}

/**
 * Returns each track's row from the playlist's LATEST snapshot capture.
 *
 * Part 2 fix: "current" means the most recent capture for the playlist
 * (MAX(snapshot_date)) — the previous code used MIN, i.e. the oldest capture,
 * which is why reported positions were stale. The subquery is scoped per
 * playlist (not per track), so a single capture date defines the whole
 * ordering; this avoids mixing two different capture dates into one list if a
 * track is ever missing from the latest snapshot.
 */
function getLatestSnapshotRows(playlistId: number): PlaylistRow[] {
  return all<PlaylistRow>(
    `SELECT s.track_id AS trackId,
            t.name      AS name,
            t.artist    AS artist,
            s.position  AS position
       FROM snapshots s
       JOIN tracks t ON t.id = s.track_id
      WHERE s.playlist_id = $playlistId
        AND s.snapshot_date = (
          SELECT MAX(s2.snapshot_date)
            FROM snapshots s2
           WHERE s2.playlist_id = s.playlist_id
        )`,
    { $playlistId: playlistId }
  );
}

/**
 * The single source of truth for a track's position in a playlist.
 *
 * Part 1 fix: position is derived exactly ONCE, here — take the latest
 * snapshot, order by the stored position, and renumber to a contiguous,
 * 1-indexed rank (the numbering the customer sees in the product). The sort
 * has a deterministic tie-break on trackId so the order is well-defined even
 * if two tracks ever share a stored position.
 *
 * Both the playlist page and in-playlist search build on this function, so
 * they can never report a different position for the same track.
 */
function getRankedTracks(playlistId: number): PlaylistRow[] {
  return getLatestSnapshotRows(playlistId)
    .sort((a, b) => a.position - b.position || a.trackId - b.trackId)
    .map((row, index) => ({
      trackId: row.trackId,
      name: row.name,
      artist: row.artist,
      position: index + 1,
    }));
}

/**
 * Powers the playlist page (e.g. GET /playlist/:id): the ordered list of
 * tracks with the position shown next to each one.
 */
export function getPlaylistView(playlistId: number): PlaylistRow[] {
  return getRankedTracks(playlistId);
}

/**
 * Powers the "search for a track inside this playlist" feature
 * (e.g. GET /playlist/:id/search?q=...): the tracks whose name matches the
 * query, with the position each one sits at in the playlist.
 *
 * It filters the SAME ranked list the playlist page returns, so the position
 * reported here is always identical to the playlist page.
 */
export function searchTrackInPlaylist(
  playlistId: number,
  query: string
): PlaylistRow[] {
  const normalized = query.trim().toLowerCase();

  return getRankedTracks(playlistId).filter((row) =>
    row.name.toLowerCase().includes(normalized)
  );
}
