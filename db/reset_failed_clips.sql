-- Setzt fehlgeschlagene Twitch-Clips zurück auf 'candidate',
-- damit sie mit korrigiertem yt-dlp-Download erneut gerendert werden.
UPDATE clips
   SET status = 'candidate', updated_at = datetime('now')
 WHERE status IN ('qc_failed', 'processing')
   AND source_url LIKE '%twitch.tv%';
