import { Lamp, Workshop, LightingPlan } from '../types';
import { parseIes } from './ies';
import { analyzeSpectrum, makeSpectrum, ppfFromPower } from './spectrum';
import { uid } from './db';

function makeLamp(name: string, powerW: number, iesText: string, fileName: string,
  spectrum: ReturnType<typeof makeSpectrum>, barLength: number): Lamp {
  const ies = parseIes(iesText, fileName);
  const a = analyzeSpectrum(spectrum);
  const ppf = ppfFromPower(powerW, spectrum);
  return {
    id: uid('lamp'),
    name, powerW, ppfUmols: ppf, barLength, barWidth: 0.05,
    spectrum, ies,
    rRatio: a.rRatio, bRatio: a.bRatio, wRatio: a.wRatio, frRatio: a.frRatio,
    photonFactor: a.photonFactor,
    updatedAt: Date.now()
  };
}

function iesLambert(): string {
  const theta = Array.from({ length: 19 }, (_, i) => i * 5);
  const cd = theta.map((t) => Math.cos((t * Math.PI) / 180).toFixed(3));
  return [
    'IESNA:LM-63-1995', 'TILT=NONE',
    `1 18000 1.0 ${theta.length} 1 1 1 0.05 1.2 0.03 1 1 120`,
    theta.join(' '), '0', cd.join(' ')
  ].join('\n');
}

function iesBatwing(): string {
  const theta = Array.from({ length: 19 }, (_, i) => i * 5);
  const peak = (35 * Math.PI) / 180;
  const sigma = (18 * Math.PI) / 180;
  const cd = theta.map((t) => {
    const th = (t * Math.PI) / 180;
    return Math.max(0, Math.cos(th) * (0.55 + 0.75 * Math.exp(-((th - peak) ** 2) / (2 * sigma * sigma)))).toFixed(3);
  });
  return [
    'IESNA:LM-63-1995', 'TILT=NONE',
    `1 30000 1.0 ${theta.length} 1 1 1 0.06 1.2 0.03 1 1 200`,
    theta.join(' '), '0', cd.join(' ')
  ].join('\n');
}

function iesNarrow(): string {
  const theta = Array.from({ length: 19 }, (_, i) => i * 5);
  const cd = theta.map((t) => Math.cos((t * Math.PI) / 180) ** 3).map((v) => v.toFixed(3));
  return [
    'IESNA:LM-63-1995', 'TILT=NONE',
    `1 22000 1.0 ${theta.length} 1 1 1 0.05 0.9 0.03 1 1 150`,
    theta.join(' '), '0', cd.join(' ')
  ].join('\n');
}

export function seedLamps(): Lamp[] {
  const rbw = makeSpectrum([
    { wl: 450, fwhm: 22, amp: 1 }, { wl: 660, fwhm: 22, amp: 1.6 }, { wl: 550, fwhm: 35, amp: 0.35 }
  ]);
  const full = makeSpectrum([
    { wl: 452, fwhm: 24, amp: 0.9 }, { wl: 520, fwhm: 45, amp: 0.55 },
    { wl: 590, fwhm: 60, amp: 0.5 }, { wl: 660, fwhm: 25, amp: 0.8 }
  ]);
  const fr = makeSpectrum([
    { wl: 450, fwhm: 22, amp: 0.8 }, { wl: 660, fwhm: 22, amp: 1.1 },
    { wl: 735, fwhm: 28, amp: 0.9 }, { wl: 550, fwhm: 35, amp: 0.25 }
  ]);
  return [
    makeLamp('朗伯灯条 120W（红蓝白）', 120, iesLambert(), 'lambert-120w.ies', rbw, 1.15),
    makeLamp('蝙蝠翼灯条 200W（全光谱）', 200, iesBatwing(), 'batwing-200w.ies', full, 1.15),
    makeLamp('窄角灯条 150W（含远红）', 150, iesNarrow(), 'narrow-150w.ies', fr, 0.85)
  ];
}

export function seedWorkshop(): Workshop {
  return {
    id: 'ws_demo_8tier',
    name: '八层叶菜车间（样例）',
    roomW: 10.4, roomD: 12.0, roomH: 4.2,
    wallReflectivity: 0.35, filmReflectivity: 0.82, ceilingReflectivity: 0.7,
    racks: ['A', 'B', 'C', 'D'].map((name, i) => ({
      id: `rack-${name.toLowerCase()}`,
      name: `${name}排`,
      x: -3.6 + i * 2.4, z: 0,
      width: 1.6, depth: 10.0, tiers: 8, tierPitch: 0.45, baseHeight: 0.25, film: true
    })),
    updatedAt: Date.now()
  };
}

export function seedPlan(workshopId: string, lampId: string): LightingPlan {
  return {
    id: uid('plan'),
    name: '基准布灯方案',
    workshopId,
    tiers: {},
    defaultTier: {
      lampId,
      barCount: 4,
      spacing: 0.35,
      mountHeight: 0.3,
      schedule: { startHour: 7, endHour: 23, dimming: 1 }
    },
    canopy: { plantSpacing: 0.16, leafCount: 10, leafLength: 0.14, randomSeed: 42 },
    electricityPrice: 0.65,
    updatedAt: Date.now()
  };
}

export async function importIesFile(file: File): Promise<Lamp> {
  const text = await file.text();
  const ies = parseIes(text, file.name);
  const spectrum = makeSpectrum([
    { wl: 450, fwhm: 22, amp: 1 }, { wl: 660, fwhm: 22, amp: 1.4 }
  ]);
  const a = analyzeSpectrum(spectrum);
  // 无功率信息时给默认 150W，用户可在库中改
  const powerW = 150;
  return {
    id: uid('lamp'),
    name: file.name.replace(/\.ies$/i, ''),
    powerW, ppfUmols: ppfFromPower(powerW, spectrum),
    barLength: 1.15, barWidth: 0.05,
    spectrum, ies,
    rRatio: a.rRatio, bRatio: a.bRatio, wRatio: a.wRatio, frRatio: a.frRatio,
    photonFactor: a.photonFactor,
    updatedAt: Date.now()
  };
}

export async function importSpectrumFile(file: File, lamp: Lamp): Promise<Lamp> {
  const data = JSON.parse(await file.text()) as { wl: number; value: number }[];
  const a = analyzeSpectrum(data);
  return {
    ...lamp,
    spectrum: data,
    rRatio: a.rRatio, bRatio: a.bRatio, wRatio: a.wRatio, frRatio: a.frRatio,
    photonFactor: a.photonFactor,
    ppfUmols: ppfFromPower(lamp.powerW, data),
    updatedAt: Date.now()
  };
}
