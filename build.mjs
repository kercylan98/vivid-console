import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('.', import.meta.url)));

const siteUrl = process.env.SITE_URL || '';
const basePath = siteUrl ? new URL(siteUrl).pathname : process.env.VITE_BASE_PATH || '/';

execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_BASE_PATH: basePath,
    SITE_URL: siteUrl,
  },
});

// Generate Obsidian & Burnished Gold 1320x506 WebP cover art for Anywhere directory
try {
  const require = createRequire(new URL('../lunara/package.json', import.meta.url));
  const sharp = require('sharp');
  mkdirSync('dist/assets', { recursive: true });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="506" viewBox="0 0 1320 506">
  <defs>
    <radialGradient id="bg-glow" cx="62%" cy="48%" r="58%">
      <stop offset="0%" stop-color="#221c0e"/>
      <stop offset="55%" stop-color="#0d0d12"/>
      <stop offset="100%" stop-color="#08080a"/>
    </radialGradient>
    <linearGradient id="gold-beam" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d4af37" stop-opacity="0"/>
      <stop offset="65%" stop-color="#e8c547" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="cyan-beam" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8" stop-opacity="0"/>
      <stop offset="70%" stop-color="#38bdf8" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="emerald-beam" x1="100%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0"/>
      <stop offset="70%" stop-color="#2dd4bf" stop-opacity="0.75"/>
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0.95"/>
    </linearGradient>
    <pattern id="grid" width="44" height="44" patternUnits="userSpaceOnUse">
      <path d="M 44 0 L 0 0 0 44" fill="none" stroke="rgba(244,244,245,0.04)" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="1320" height="506" fill="url(#bg-glow)"/>
  <rect width="1320" height="506" fill="url(#grid)"/>

  <!-- 3 DataCenter dashed orbital halos -->
  <circle cx="870" cy="146" r="106" fill="rgba(22,22,29,0.5)" stroke="rgba(212,175,55,0.24)" stroke-dasharray="5 6" stroke-width="1.2"/>
  <circle cx="670" cy="356" r="96" fill="rgba(22,22,29,0.5)" stroke="rgba(212,175,55,0.20)" stroke-dasharray="5 6" stroke-width="1.2"/>
  <circle cx="1075" cy="348" r="108" fill="rgba(22,22,29,0.5)" stroke="rgba(212,175,55,0.20)" stroke-dasharray="5 6" stroke-width="1.2"/>

  <!-- Curved non-overlapping orbital conduits -->
  <path d="M 830 146 Q 710 210 640 356" fill="none" stroke="rgba(212,175,55,0.26)" stroke-width="1.6"/>
  <path d="M 830 146 Q 975 205 1075 304" fill="none" stroke="rgba(212,175,55,0.26)" stroke-width="1.6"/>
  <path d="M 918 146 Q 1040 212 1118 378" fill="none" stroke="rgba(56,189,248,0.24)" stroke-width="1.4"/>
  <path d="M 712 356 Q 890 408 1036 378" fill="none" stroke="rgba(45,212,191,0.22)" stroke-width="1.4"/>
  <path d="M 918 146 Q 785 248 712 356" fill="none" stroke="rgba(245,158,11,0.34)" stroke-dasharray="7 5" stroke-width="1.6"/>

  <!-- Fluid luminous light-ribbons -->
  <path d="M 780 184 Q 730 232 688 292" fill="none" stroke="url(#gold-beam)" stroke-width="3.6" stroke-linecap="round"/>
  <path d="M 950 176 Q 1005 220 1052 276" fill="none" stroke="url(#cyan-beam)" stroke-width="3.4" stroke-linecap="round"/>
  <path d="M 978 392 Q 876 404 776 378" fill="none" stroke="url(#emerald-beam)" stroke-width="3" stroke-linecap="round"/>

  <!-- Leader Node (Gold crown) -->
  <circle cx="830" cy="146" r="34" fill="none" stroke="rgba(212,175,55,0.45)" stroke-dasharray="14 7" stroke-width="1.8"/>
  <circle cx="830" cy="146" r="24" fill="#14141b" stroke="#d4af37" stroke-width="2.4"/>
  <rect x="824" y="140" width="12" height="12" transform="rotate(45 830 146)" fill="#d4af37"/>
  <rect x="827" y="143" width="6" height="6" transform="rotate(45 830 146)" fill="#14141b"/>

  <!-- Draining Worker Node -->
  <circle cx="918" cy="146" r="28" fill="none" stroke="#f59e0b" stroke-width="2.6" stroke-dasharray="110 70" stroke-linecap="round"/>
  <circle cx="918" cy="146" r="20" fill="#14141b" stroke="#f59e0b" stroke-width="2"/>
  <circle cx="918" cy="146" r="5" fill="#f59e0b"/>

  <!-- Voter & Worker Nodes -->
  <circle cx="640" cy="356" r="21" fill="#14141b" stroke="#10b981" stroke-width="2"/>
  <circle cx="712" cy="356" r="19" fill="#14141b" stroke="#10b981" stroke-width="1.8"/>
  <circle cx="712" cy="356" r="4.5" fill="#10b981"/>

  <circle cx="1075" cy="304" r="21" fill="#14141b" stroke="#10b981" stroke-width="2"/>
  <circle cx="1036" cy="378" r="19" fill="#14141b" stroke="#10b981" stroke-width="1.8"/>
  <circle cx="1036" cy="378" r="4.5" fill="#10b981"/>
  <circle cx="1118" cy="378" r="19" fill="#14141b" stroke="#38bdf8" stroke-width="1.8"/>

  <!-- Left subtle atmospheric fade for Anywhere caption legibility -->
  <rect width="580" height="506" fill="url(#bg-glow)" opacity="0.35"/>
</svg>`;

  await sharp(Buffer.from(svg)).webp({ quality: 90 }).toFile('dist/assets/cover.webp');
} catch {
  // Standalone builds outside Anywhere workspace skip cover generation cleanly
}
