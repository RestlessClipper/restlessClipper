-- facecam_box: erkannte Facecam-Position (JSON), vom Remote-Stand übernommen.
-- Remote: bereits vorhanden (cid 19, geprueft 2026-12-12) – dort NICHT erneut ausfuehren.
ALTER TABLE clips ADD COLUMN facecam_box TEXT;
