// 植物工厂冠层光分布 WGSL 计算管线
// 与 cpuEngine.ts 采用完全相同的物理公式。
// 所有 storage 表均为平铺 f32/u32 标量数组，显式偏移访问，避免结构对齐歧义。

export const WGSL = /* wgsl */ `
struct Params {
  tierCount: u32,
  totalCells: u32,
  totalPlants: u32,
  mcRays: u32,
  indirectGlobal: f32,
  nSeg: f32,
  _p0: f32,
  _p1: f32,
};

// Tier 平铺（每 tier 14 个 f32）：
// 0 originX, 1 originZ, 2 gridW, 3 gridD, 4 canopyY,
// 5 gw, 6 gd, 7 barStart, 8 barCount, 9 plantStart, 10 plantCount,
// 11 lowerStart, 12 triStart, 13 triCount
const TIER_FLOATS = 14u;
// Bar 平铺（每灯条 8 个 f32）：
// 0 x,1 y,2 z,3 axisX,4 axisZ,5 length,6 lampType,7 dimming(0..1)
const BAR_FLOATS = 8u;
// LampType 平铺（每类型 8 个 f32）：
// 0 ppf,1 iesOffset,2 nTheta,3 nPhi,4 integral,5 barLen,6 _,7 _
const LT_FLOATS = 8u;

@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> tierTab: array<f32>;
@group(0) @binding(2) var<storage, read> barTab: array<f32>;
@group(0) @binding(3) var<storage, read> ltTab: array<f32>;
@group(0) @binding(4) var<storage, read> iesBlob: array<f32>;
@group(0) @binding(5) var<storage, read_write> outDirect: array<f32>;
@group(0) @binding(6) var<storage, read_write> outIndirect: array<f32>;
@group(0) @binding(7) var<storage, read> plantXZ: array<f32>;
@group(0) @binding(8) var<storage, read> lowerPts: array<f32>;
@group(0) @binding(9) var<storage, read> triVerts: array<f32>;
@group(0) @binding(12) var<storage, read> triCenter: array<f32>;
@group(0) @binding(10) var<storage, read_write> outTop: array<f32>;
@group(0) @binding(11) var<storage, read_write> outLower: array<f32>;

fn tF(tier: u32, field: u32) -> f32 { return tierTab[tier * TIER_FLOATS + field]; }
fn tU(tier: u32, field: u32) -> u32 { return u32(tierTab[tier * TIER_FLOATS + field]); }
fn bF(bar: u32, field: u32) -> f32 { return barTab[bar * BAR_FLOATS + field]; }
fn bU(bar: u32, field: u32) -> u32 { return u32(barTab[bar * BAR_FLOATS + field]); }
fn lF(lt: u32, field: u32) -> f32 { return ltTab[lt * LT_FLOATS + field]; }
fn lU(lt: u32, field: u32) -> u32 { return u32(ltTab[lt * LT_FLOATS + field]); }

fn sampleIes(lt: u32, theta: f32, phiIn: f32) -> f32 {
  let base = lU(lt, 1u);
  let nT = lU(lt, 2u);
  let nP = lU(lt, 3u);
  let thBase = base;
  let phBase = base + nT;
  let cBase = base + nT + nP;
  if (theta < iesBlob[thBase] || theta > iesBlob[thBase + nT - 1u]) { return 0.0; }
  var i: u32 = 0u;
  loop {
    if (i + 1u >= nT || iesBlob[thBase + i + 1u] >= theta) { break; }
    i = i + 1u;
  }
  let tFrac = (theta - iesBlob[thBase + i]) /
    max(1e-9, iesBlob[thBase + i + 1u] - iesBlob[thBase + i]);
  var ph = phiIn % 6.28318530718;
  if (ph < 0.0) { ph = ph + 6.28318530718; }
  var j: u32 = 0u;
  if (nP > 1u) {
    loop {
      if (j + 1u >= nP || iesBlob[phBase + j + 1u] >= ph) { break; }
      j = j + 1u;
    }
  }
  let pFrac = select(0.0,
    (ph - iesBlob[phBase + j]) / max(1e-9, iesBlob[phBase + j + 1u] - iesBlob[phBase + j]),
    nP > 1u);
  let j2 = select(0u, (j + 1u) % nP, nP > 1u);
  let v00 = iesBlob[cBase + j * nT + i];
  let v01 = iesBlob[cBase + j * nT + i + 1u];
  let v10 = iesBlob[cBase + j2 * nT + i];
  let v11 = iesBlob[cBase + j2 * nT + i + 1u];
  let a = v00 + (v01 - v00) * tFrac;
  let bb = v10 + (v11 - v10) * tFrac;
  return a + (bb - a) * pFrac;
}

fn barPpfd(bar: u32, px: f32, py: f32, pz: f32) -> f32 {
  let lt = bU(bar, 6u);
  var sum = 0.0;
  let nSeg: u32 = u32(P.nSeg);
  for (var k: u32 = 0u; k < nSeg; k = k + 1u) {
    let tt = (f32(k) + 0.5) / f32(nSeg);
    let off = (tt - 0.5) * bF(bar, 5u);
    let sx = bF(bar, 0u) + bF(bar, 3u) * off;
    let sz = bF(bar, 2u) + bF(bar, 4u) * off;
    let dx = px - sx;
    let dy = py - bF(bar, 1u);
    let dz = pz - sz;
    let r2 = dx * dx + dy * dy + dz * dz;
    if (r2 < 1e-8) { continue; }
    let r = sqrt(r2);
    let cosTheta = clamp(-dy / r, -1.0, 1.0);
    let theta = acos(cosTheta);
    var phi = atan2(dx, dz);
    if (phi < 0.0) { phi = phi + 6.28318530718; }
    let iRel = sampleIes(lt, theta, phi);
    // bF(bar,7u) = 该灯条所属层的调光比例
    let iPh = lF(lt, 0u) * bF(bar, 7u) * iRel / lF(lt, 4u);
    let cosAlpha = clamp(-dy / r, 0.0, 1.0);
    sum = sum + iPh * cosAlpha / r2;
  }
  return sum / f32(nSeg);
}

fn tierOffset(tierIdx: u32) -> u32 {
  var off: u32 = 0u;
  for (var t: u32 = 0u; t < tierIdx; t = t + 1u) {
    off = off + tU(t, 5u) * tU(t, 6u);
  }
  return off;
}

// —— Pass 1：每冠层网格点累加所有灯条直接 PPFD ——
@compute @workgroup_size(64)
fn directPass(@builtin(global_invocation_id) gid: vec3<u32>) {
  let cell = gid.x;
  if (cell >= P.totalCells) { return; }
  var offset: u32 = 0u;
  var tierIdx: u32 = 0u;
  for (var t: u32 = 0u; t < P.tierCount; t = t + 1u) {
    let cnt = tU(t, 5u) * tU(t, 6u);
    if (cell < offset + cnt) { tierIdx = t; break; }
    offset = offset + cnt;
  }
  let gw = tU(tierIdx, 5u);
  let gd = tU(tierIdx, 6u);
  let local = cell - offset;
  let gx = local % gw;
  let gz = local / gw;
  let px = tF(tierIdx, 0u) + (f32(gx) + 0.5) / f32(gw) * tF(tierIdx, 2u);
  let pz = tF(tierIdx, 1u) + (f32(gz) + 0.5) / f32(gd) * tF(tierIdx, 3u);
  let py = tF(tierIdx, 4u);
  var e = 0.0;
  let barStart = tU(tierIdx, 7u);
  let barCount = tU(tierIdx, 8u);
  for (var b: u32 = 0u; b < barCount; b = b + 1u) {
    e = e + barPpfd(barStart + b, px, py, pz);
  }
  outDirect[cell] = e;
  outIndirect[cell] = P.indirectGlobal;
}

fn rayTri(ox: f32, oy: f32, oz: f32,
          dx: f32, dy: f32, dz: f32,
          tri: u32, maxT: f32) -> bool {
  let b = tri * 9u;
  let ax = triVerts[b];      let ay = triVerts[b+1u];  let az = triVerts[b+2u];
  let bx = triVerts[b+3u];   let by = triVerts[b+4u];  let bz = triVerts[b+5u];
  let cx = triVerts[b+6u];   let cy = triVerts[b+7u];  let cz = triVerts[b+8u];
  let e1x = bx-ax; let e1y = by-ay; let e1z = bz-az;
  let e2x = cx-ax; let e2y = cy-ay; let e2z = cz-az;
  let hx = dy*e2z - dz*e2y;
  let hy = dz*e2x - dx*e2z;
  let hz = dx*e2y - dy*e2x;
  let det = e1x*hx + e1y*hy + e1z*hz;
  if (abs(det) < 1e-9) { return false; }
  let inv = 1.0/det;
  let sx = ox-ax; let sy = oy-ay; let sz = oz-az;
  let u = inv*(sx*hx + sy*hy + sz*hz);
  if (u < 0.0 || u > 1.0) { return false; }
  let qx = sy*e1z - sz*e1y;
  let qy = sz*e1x - sx*e1z;
  let qz = sx*e1y - sy*e1x;
  let w = inv*(qx*e2x + qy*e2y + qz*e2z);
  if (w < 0.0 || u+w > 1.0) { return false; }
  let tt = inv*(qx*e1x + qy*e1y + qz*e1z);
  return tt > 1e-4 && tt < maxT;
}

fn hemiDir(i: u32, rays: u32) -> vec3<f32> {
  let cosTheta = sqrt((f32(i) + 0.5) / f32(rays));
  let sinTheta = sqrt(max(0.0, 1.0 - cosTheta*cosTheta));
  let phi = f32(i) * 2.39996323;
  return vec3<f32>(sinTheta*cos(phi), cosTheta, sinTheta*sin(phi));
}

fn bilinearDirect(tierIdx: u32, x: f32, z: f32) -> f32 {
  let gw = tU(tierIdx, 5u);
  let gd = tU(tierIdx, 6u);
  let base = tierOffset(tierIdx);
  let gxf = clamp((x - tF(tierIdx, 0u)) / max(1e-9, tF(tierIdx, 2u)), 0.0, 1.0) * f32(gw - 1u);
  let gzf = clamp((z - tF(tierIdx, 1u)) / max(1e-9, tF(tierIdx, 3u)), 0.0, 1.0) * f32(gd - 1u);
  let i0 = u32(gxf); let j0 = u32(gzf);
  let i1 = min(gw - 1u, i0 + 1u);
  let j1 = min(gd - 1u, j0 + 1u);
  let fx = gxf - f32(i0); let fz = gzf - f32(j0);
  let d00 = outDirect[base + j0*gw + i0];
  let d01 = outDirect[base + j0*gw + i1];
  let d10 = outDirect[base + j1*gw + i0];
  let d11 = outDirect[base + j1*gw + i1];
  let a = d00*(1.0-fx) + d01*fx;
  let bb = d10*(1.0-fx) + d11*fx;
  return a*(1.0-fz) + bb*fz;
}

// —— Pass 2：每植株蒙特卡洛遮挡 ——
@compute @workgroup_size(32)
fn mcPass(@builtin(global_invocation_id) gid: vec3<u32>) {
  let plant = gid.x;
  if (plant >= P.totalPlants) { return; }
  var tierIdx: u32 = 0u;
  for (var t: u32 = 0u; t < P.tierCount; t = t + 1u) {
    let ps = tU(t, 9u);
    if (plant >= ps && plant < ps + tU(t, 10u)) { tierIdx = t; break; }
  }
  if (plant >= tU(tierIdx, 9u) + tU(tierIdx, 10u)) { return; }
  let px = plantXZ[plant * 2u];
  let pz = plantXZ[plant * 2u + 1u];
  let directHere = bilinearDirect(tierIdx, px, pz);
  outTop[plant] = directHere;

  var unblocked: f32 = 0.0;
  var eSum: f32 = 0.0;
  let lpp: u32 = 3u;
  let localPlant = plant - tU(tierIdx, 9u);
  let triStart = tU(tierIdx, 12u);
  let triCount = tU(tierIdx, 13u);
  let lowerBase = tU(tierIdx, 11u);
  for (var m: u32 = 0u; m < lpp; m = m + 1u) {
    let li = (localPlant * lpp + m) * 3u;
    let ox = lowerPts[lowerBase + li];
    let oy = lowerPts[lowerBase + li + 1u];
    let oz = lowerPts[lowerBase + li + 2u];
    eSum = eSum + bilinearDirect(tierIdx, ox, oz);
    for (var r: u32 = 0u; r < P.mcRays; r = r + 1u) {
      let d = hemiDir(r, P.mcRays);
      var blocked = false;
      for (var tri: u32 = 0u; tri < triCount; tri = tri + 1u) {
        let gTri = triStart + tri;
        // 邻域剔除：质心距离 > 0.5m 的三角形不可能在有效射程内遮挡
        let cb = gTri * 3u;
        let ddx = triCenter[cb] - ox;
        let ddy = triCenter[cb + 1u] - oy;
        let ddz = triCenter[cb + 2u] - oz;
        if (ddx*ddx + ddy*ddy + ddz*ddz > 0.25) { continue; }
        // 方向粗筛：三角形须在射线方向半球内
        if (ddx*d.x + ddy*d.y + ddz*d.z <= 0.02) { continue; }
        if (rayTri(ox, oy, oz, d.x, d.y, d.z, gTri, 1.2)) { blocked = true; break; }
      }
      if (!blocked) { unblocked = unblocked + 1.0; }
    }
  }
  let total = f32(lpp * P.mcRays);
  let eMean = eSum / f32(lpp);
  // 余弦加权采样：未遮挡占比 = 半球光子可见率
  outLower[plant] = clamp(eMean * (unblocked / total), 0.0, directHere);
}
`;
