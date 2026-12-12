-- Publishing-Spalten, die Code/Tests voraussetzen, aber im Schema fehlten:
-- caption/hashtags/tiktok_settings werden von processPublishingQueue gelesen,
-- zernio_post_id/media_url von updatePublishingJob geschrieben.
-- Vor Remote-Ausfuehrung mit PRAGMA table_info(publishing_jobs) pruefen,
-- welche Spalten dort schon existieren (Remote driftet).
ALTER TABLE publishing_jobs ADD COLUMN caption TEXT;
ALTER TABLE publishing_jobs ADD COLUMN hashtags TEXT;
ALTER TABLE publishing_jobs ADD COLUMN tiktok_settings TEXT;
ALTER TABLE publishing_jobs ADD COLUMN zernio_post_id TEXT;
ALTER TABLE publishing_jobs ADD COLUMN media_url TEXT;
