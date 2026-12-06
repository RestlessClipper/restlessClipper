// ===========================================================================
// Videodownload (Phase 4.5): lädt Clips von Twitch herunter.
// yt-dlp erkennt Twitch-Clip-URLs automatisch und liefert die beste MP4-Qualität.
// ===========================================================================

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function downloadVideo(url, outputPath) {
  // yt-dlp erkennt Twitch-Clip-URLs automatisch und lädt die beste MP4-Qualität herunter
  try {
    await execFileSync('yt-dlp', [
      '-f', 'best[ext=mp4]/best',
      '--no-playlist',
      '--output', outputPath,
      url
    ], { stdio: 'pipe', maxBuffer: 100 * 1024 * 1024 });
    console.log(`[download] Erfolg: ${url} -> ${outputPath}`);
    return outputPath;
  } catch (e) {
    console.error(`yt-dlp Fehler für ${url}: ${e.message}`);
    throw new Error(`Download fehlgeschlagen: ${url} - ${e.message}`);
  }
}
