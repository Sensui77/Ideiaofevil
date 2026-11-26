import * as THREE from 'three';
import { SurfaceType } from './collisionWorld';

function createDevGridTexture(options: {
  bg: string;
  checker: string;
  minorLine: string;
  majorLine: string;
  accent?: string;
  chevrons?: boolean;
  rings?: boolean;
}): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Base fill (represents a 4m x 4m repeating tile)
  ctx.fillStyle = options.bg;
  ctx.fillRect(0, 0, size, size);

  // Subtle 1m checkerboard for crystal-clear ground speed reading
  const cell = size / 4; // 1m = 128px
  ctx.fillStyle = options.checker;
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      if ((x + y) % 2 === 0) {
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  // Optional directional chevrons for launch ramps
  if (options.chevrons && options.accent) {
    ctx.strokeStyle = options.accent;
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let row = 0; row < 2; row++) {
      const cy = row * 256 + 150;
      ctx.beginPath();
      ctx.moveTo(96, cy + 44);
      ctx.lineTo(256, cy - 44);
      ctx.lineTo(416, cy + 44);
      ctx.stroke();
    }
  }

  // Optional concentric pulse markings for bounce pads
  if (options.rings && options.accent) {
    ctx.strokeStyle = options.accent;
    ctx.lineWidth = 12;
    for (const r of [64, 136, 208]) {
      ctx.beginPath();
      ctx.arc(256, 256, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Sub-grid (0.5m fine lines)
  ctx.strokeStyle = options.minorLine;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 1; i < 8; i++) {
    const p = i * (size / 8);
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
  }
  ctx.stroke();

  // 1m lines
  ctx.strokeStyle = options.majorLine;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const p = i * cell;
    ctx.moveTo(p, 0);
    ctx.lineTo(p, size);
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
  }
  ctx.stroke();

  // 4m tile border (strongest)
  ctx.strokeStyle = options.majorLine;
  ctx.lineWidth = 5;
  ctx.strokeRect(2.5, 2.5, size - 5, size - 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSurfaceMaterials(): Record<SurfaceType, THREE.MeshLambertMaterial> {
  const groundTex = createDevGridTexture({
    bg: '#d9dde3',
    checker: '#cfd5dd',
    minorLine: 'rgba(70, 82, 98, 0.14)',
    majorLine: 'rgba(54, 66, 82, 0.34)',
  });

  const slopeTex = createDevGridTexture({
    bg: '#b9d6dc',
    checker: '#adcdd4',
    minorLine: 'rgba(30, 82, 96, 0.16)',
    majorLine: 'rgba(22, 74, 88, 0.38)',
  });

  const rampTex = createDevGridTexture({
    bg: '#ecc98b',
    checker: '#e4be7a',
    minorLine: 'rgba(120, 74, 18, 0.15)',
    majorLine: 'rgba(116, 68, 12, 0.38)',
    accent: 'rgba(255, 248, 228, 0.55)',
    chevrons: true,
  });

  const wallTex = createDevGridTexture({
    bg: '#e2a596',
    checker: '#d89888',
    minorLine: 'rgba(120, 44, 34, 0.16)',
    majorLine: 'rgba(115, 38, 28, 0.38)',
  });

  const bounceTex = createDevGridTexture({
    bg: '#8ce6b0',
    checker: '#7bdca2',
    minorLine: 'rgba(18, 102, 58, 0.16)',
    majorLine: 'rgba(15, 92, 50, 0.42)',
    accent: 'rgba(240, 255, 246, 0.72)',
    rings: true,
  });

  return {
    ground: new THREE.MeshLambertMaterial({ map: groundTex }),
    slope: new THREE.MeshLambertMaterial({ map: slopeTex }),
    ramp: new THREE.MeshLambertMaterial({ map: rampTex }),
    wall: new THREE.MeshLambertMaterial({ map: wallTex }),
    bounce: new THREE.MeshLambertMaterial({ map: bounceTex }),
  };
}
