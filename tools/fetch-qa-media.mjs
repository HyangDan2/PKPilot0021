#!/usr/bin/env node
/**
 * Fetches the real, freely licensed QA media used by the Phase D suites.
 *
 * The product ships none of this: it lives under the QA output folder so a
 * reviewer can re-run the UAT with actual recordings and paintings instead of
 * synthetic tones. Licences and provenance are in THIRD_PARTY_NOTICES.md.
 *
 *   node tools/fetch-qa-media.mjs
 */

import path from 'node:path';
import { mkdir, writeFile, readFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

const OUT = process.env.LJOMA_QA_OUT ?? '/workspace/downloads/ljoma-phase-d-qa';
const MEDIA = path.join(OUT, 'assets', 'media');
const ART = path.join(OUT, 'assets', 'artwork');
const VIDEO = path.join(OUT, 'assets', 'video');
const FFMPEG = process.env.FFMPEG ?? '/workspace/.tools/ffmpeg/ffmpeg';

const AUDIO = [
  {
    file: 'kimiko-ishizaka-goldberg-aria.mp3',
    url: 'https://archive.org/download/The_Open_Goldberg_Variations-11823/Kimiko_Ishizaka_-_01_-_Aria.mp3',
    title: 'Goldberg Variations BWV 988 — Aria',
    artist: 'Kimiko Ishizaka',
    licence: 'CC0 1.0',
    source: 'archive.org · The_Open_Goldberg_Variations-11823',
    cover: { file: 'klimt-der-kuss.jpg', target: 'aria.mp3' },
  },
  {
    file: 'lee-rosevere-red-danube.mp3',
    url: 'https://archive.org/download/Red_Danube-7514/Lee_Rosevere_-_01_-_Red_Danube.mp3',
    title: 'Red Danube',
    artist: 'Lee Rosevere',
    licence: 'CC0 1.0',
    source: 'archive.org · Red_Danube-7514',
  },
  {
    file: 'lee-rosevere-the-devil-is-a-captcha.ogg',
    url: 'https://archive.org/download/The_Devil_is_a_Captcha-9744/Lee_Rosevere_-_01_-_The_Devil_is_a_Captcha.ogg',
    title: 'The Devil is a Captcha',
    artist: 'Lee Rosevere',
    licence: 'Public domain mark',
    source: 'archive.org · The_Devil_is_a_Captcha-9744',
  },
  {
    file: 'uniform-motion-citizen-grave.mp3',
    url: 'https://archive.org/download/The_Droplift_Project-14101/Uniform_Motion_-_02_-_Citizen_Grave.mp3',
    title: 'Citizen Grave',
    artist: 'Uniform Motion',
    licence: 'Public domain mark',
    source: 'archive.org · The_Droplift_Project-14101',
    cover: { file: 'hokusai-great-wave.jpg', target: 'citizen-grave.mp3' },
  },
  {
    file: 'daniel-veesey-pathetique-adagio.ogg',
    url: 'https://archive.org/download/Beethovens_Sonata_No_in_C_Minor_Pathetique-2810/Daniel_Veesey_-_02_-_Sonata_8_Pathetique_-_II_Adagio_cantabile.ogg',
    title: 'Sonata No. 8 "Pathétique" — II Adagio cantabile',
    artist: 'Daniel Veesey',
    licence: 'Public domain',
    source: 'archive.org · Beethovens_Sonata_No_in_C_Minor_Pathetique-2810',
  },
];

const IMAGES = [
  {
    file: 'klimt-der-kuss.jpg',
    url: 'https://upload.wikimedia.org/wikipedia/commons/8/84/Gustav_Klimt_046.jpg',
    title: 'Portrait of Adele Bloch-Bauer I (detail)',
    artist: 'Gustav Klimt',
    licence: 'Public domain',
    source: 'Wikimedia Commons',
  },
  {
    file: 'hokusai-great-wave.jpg',
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/0a/The_Great_Wave_off_Kanagawa.jpg',
    title: 'The Great Wave off Kanagawa',
    artist: 'Katsushika Hokusai',
    licence: 'Public domain',
    source: 'Wikimedia Commons',
  },
  {
    file: 'vangogh-starry-night.jpg',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ea/Van_Gogh_-_Starry_Night_-_Google_Art_Project.jpg/1920px-Van_Gogh_-_Starry_Night_-_Google_Art_Project.jpg',
    title: 'The Starry Night',
    artist: 'Vincent van Gogh',
    licence: 'Public domain',
    source: 'Wikimedia Commons (1920 px thumbnail)',
  },
];

const VIDEOS = [
  {
    file: 'lujiazui-night-timelapse.webm',
    url: 'https://upload.wikimedia.org/wikipedia/commons/a/aa/Timelapse_de_nuit_de_la_vue_du_quartier_de_Lujiazui.webm',
    title: 'Night timelapse, Lujiazui',
    artist: 'Wikimedia Commons contributor',
    licence: 'CC0 1.0',
    source: 'Wikimedia Commons',
  },
];

const download = async (url, file) => {
  const response = await fetch(url, { headers: { 'user-agent': 'HD2Lab-LJOMA-QA/1.0' } });
  if (!response.ok) throw new Error(`${url} → ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(file, bytes);
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
};

const run = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args);
    let err = '';
    child.stderr.on('data', (chunk) => (err += chunk.toString()));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.slice(-400)))));
  });

await mkdir(MEDIA, { recursive: true });
await mkdir(ART, { recursive: true });
await mkdir(VIDEO, { recursive: true });

const manifest = { fetchedAt: new Date().toISOString(), audio: [], images: [], video: [] };

for (const entry of IMAGES) {
  const target = path.join(ART, entry.file);
  const info = await download(entry.url, target);
  manifest.images.push({ ...entry, url: undefined, ...info });
  console.log(`image ${entry.file} ${Math.round(info.bytes / 1024)} KB`);
}

for (const entry of VIDEOS) {
  const target = path.join(VIDEO, entry.file);
  const info = await download(entry.url, target);
  manifest.video.push({ ...entry, url: undefined, ...info });
  console.log(`video ${entry.file} ${Math.round(info.bytes / 1024)} KB`);
}

for (const entry of AUDIO) {
  const target = path.join(MEDIA, entry.file);
  const info = await download(entry.url, target);
  manifest.audio.push({ ...entry, url: undefined, cover: undefined, ...info });
  console.log(`audio ${entry.file} ${Math.round(info.bytes / 1024)} KB`);
  if (entry.cover) {
    // Embed a public-domain cover so the artwork path is exercised for real.
    const coverSource = path.join(ART, entry.cover.file);
    const square = path.join(MEDIA, `cover-${entry.cover.target}.jpg`);
    await run(['-v', 'error', '-y', '-i', coverSource, '-vf', 'scale=1000:1000:force_original_aspect_ratio=increase,crop=1000:1000', '-q:v', '3', square]);
    const tagged = path.join(MEDIA, `tagged-${entry.file}`);
    await run(['-v', 'error', '-y', '-i', target, '-i', square, '-map', '0:a', '-map', '1:v', '-c:a', 'copy', '-c:v', 'mjpeg', '-id3v2_version', '3', '-metadata:s:v', 'title=Album cover', '-metadata:s:v', 'comment=Cover (front)', tagged]);
    await copyFile(tagged, target);
    const { unlink } = await import('node:fs/promises');
    await unlink(tagged);
    await unlink(square);
    console.log(`      + cover embedded (${entry.cover.file})`);
  }
}

// A lyric file for the first track (original text, written for this QA).
const lrc = path.join(MEDIA, 'kimiko-ishizaka-goldberg-aria.lrc');
try {
  await readFile(lrc);
} catch {
  await writeFile(
    lrc,
    `[ti:Aria]\n[ar:Kimiko Ishizaka]\n[al:Open Goldberg Variations (CC0)]\n[00:06.00]Nótt leggst yfir borgina\n[00:14.00]ljósið sefur í glerinu\n[00:22.00]Við tölum lágt um morguninn\n[00:30.00]þar sem enginn heyrir okkur\n[00:39.00]Hljóðið fer eins og vindur\n[00:48.00]um göturnar sem við þekkjum\n[00:57.00]Ég teikna þig í myrkrið\n[01:06.00]og læt það verða ljós\n`,
  );
}

await writeFile(path.join(OUT, 'assets', 'media-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`\nmanifest: ${path.join(OUT, 'assets', 'media-manifest.json')}`);
