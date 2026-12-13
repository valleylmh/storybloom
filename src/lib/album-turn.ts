// A spread is two 900 × 1000 leaves. Cover boards have a fixed thickness
// and rotate rigidly. Paper bends from spine to fore-edge during the turn.
export const leafWidth = 900;
const height = 1000;
const steps = 96;
type Pen = CanvasRenderingContext2D;
export type Sheet = { n: number; canvas: HTMLCanvasElement; boardColor?: string; totalPages?: number };

export function turnProfile(progress: number, rigid: boolean) {
  const p = Math.max(0, Math.min(1, progress));
  const theta = Math.PI * p;
  const bend = rigid ? 0 : .96 * Math.sin(theta);
  // Integrate the unit tangent along the sheet. Its arc length is invariant.
  const length = leafWidth / steps;
  const points = [{ x: 0, h: height }];
  let x = 0, z = 0;
  for (let i = 0; i < steps; i++) {
    const angle = theta + bend * (.5 - (i + .5) / steps);
    x += length * Math.cos(angle);
    z += length * Math.sin(angle);
    const projection = 1 / (1 - z / 8600);
    points.push({ x: x * projection, h: height * projection });
  }
  return points;
}

function stackCountForLeaf(n: number, right: boolean, totalPages = 8) {
  const total = Math.max(1, totalPages);
  const clamped = Math.max(1, Math.min(total, n));
  // Normalize physical paper stack across 1..totalPages into 1..8 visual leaf layers.
  const ratio = total <= 1 ? 0.5 : (clamped - 1) / (total - 1);
  return right ? Math.max(1, Math.round(1 + (1 - ratio) * 7)) : Math.max(1, Math.round(1 + ratio * 7));
}

function drawHardcoverBacking(c: Pen, x: number, right: boolean, boardColor: string, stackDepth: number) {
  const w = leafWidth;
  const lipX = 12 + stackDepth;
  const lipY = 12;
  const bx = right ? x : x - lipX;
  const bw = w + lipX;
  const by = -lipY + 2;
  const bh = height + lipY * 2 + Math.round(stackDepth * 0.45);
  c.save();
  c.shadowColor = "rgba(32, 22, 12, 0.32)";
  c.shadowOffsetY = 18;
  c.shadowBlur = 32;
  c.fillStyle = boardColor;
  c.beginPath();
  c.roundRect(bx, by, bw, bh, right ? [0, 12, 12, 0] : [12, 0, 0, 12]);
  c.fill();
  c.restore();
  // Subtle inner rim highlight on hardcover board.
  c.save();
  c.strokeStyle = "rgba(255, 245, 226, 0.22)";
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(bx + 1, by + 1, bw - 2, bh - 2, right ? [0, 11, 11, 0] : [11, 0, 0, 11]);
  c.stroke();
  c.restore();
}

function drawPageStack(c: Pen, x: number, right: boolean, count: number) {
  const w = leafWidth;
  const layers = Math.max(2, Math.min(8, count));
  const stepX = 2.6;
  const stepY = 1.6;
  const totalX = layers * stepX;
  const totalY = layers * stepY;

  c.save();
  // Soft shadow cast by the stacked page block onto the hardcover lip.
  c.fillStyle = "rgba(38, 25, 14, 0.22)";
  if (right) {
    c.fillRect(x, height + 1, w + totalX + 3, totalY + 4);
    c.fillRect(x + w, 4, totalX + 4, height + totalY);
  } else {
    c.fillRect(x - totalX - 3, height + 1, w + totalX + 3, totalY + 4);
    c.fillRect(x - totalX - 4, 4, totalX + 4, height + totalY);
  }

  // Draw individual stepped paper layers from bottom-most up to the active leaf.
  for (let i = layers; i >= 1; i--) {
    const ox = i * stepX;
    const oy = i * stepY;
    const tone = i % 2 === 0 ? "#efe5cf" : "#fbf5e6";
    const lineTone = i % 2 === 0 ? "#c8b798" : "#d8cab0";
    c.fillStyle = tone;
    const lx = right ? x : x - ox;
    const lw = w + ox;
    const ly = Math.round(oy * 0.35);
    const lh = height + Math.round(oy * 0.65);
    c.fillRect(lx, ly, lw, lh);
    // Crisp hairline edge on the fore-edge and bottom edge of each sheet.
    c.strokeStyle = lineTone;
    c.lineWidth = 1;
    c.beginPath();
    if (right) {
      c.moveTo(x + w + ox - 0.5, ly);
      c.lineTo(x + w + ox - 0.5, ly + lh);
    } else {
      c.moveTo(x - ox + 0.5, ly);
      c.lineTo(x - ox + 0.5, ly + lh);
    }
    c.moveTo(lx, ly + lh - 0.5);
    c.lineTo(lx + lw, ly + lh - 0.5);
    c.stroke();
  }

  // Subtle shaded gradient over the stacked fore-edge for tactile paper curvature.
  const edgeGrad = right
    ? c.createLinearGradient(x + w, 0, x + w + totalX, 0)
    : c.createLinearGradient(x, 0, x - totalX, 0);
  edgeGrad.addColorStop(0, "rgba(70, 50, 30, 0.16)");
  edgeGrad.addColorStop(0.65, "rgba(70, 50, 30, 0.04)");
  edgeGrad.addColorStop(1, "rgba(40, 28, 16, 0.18)");
  c.fillStyle = edgeGrad;
  c.fillRect(right ? x + w : x - totalX, 0, totalX, height + totalY);
  c.restore();
}

function drawClosedBookEdges(c: Pen, x: number, front: boolean) {
  const w = leafWidth;
  const thickness = 16;
  const edgeX = front ? x + w : x - thickness;
  c.save();
  // Stacked white/cream paper block peeking cleanly beside the closed hardcover.
  c.fillStyle = "#f4ebd7";
  c.fillRect(edgeX, 12, thickness, height - 24);
  for (let i = 2; i < thickness; i += 2.6) {
    c.strokeStyle = i % 5 < 2.6 ? "#cbbba0" : "#dfd3bc";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(edgeX + i, 12);
    c.lineTo(edgeX + i, height - 12);
    c.stroke();
  }
  const shade = front
    ? c.createLinearGradient(edgeX, 0, edgeX + thickness, 0)
    : c.createLinearGradient(edgeX + thickness, 0, edgeX, 0);
  shade.addColorStop(0, "rgba(35, 24, 14, 0.28)");
  shade.addColorStop(0.5, "rgba(35, 24, 14, 0.05)");
  shade.addColorStop(1, "rgba(35, 24, 14, 0.22)");
  c.fillStyle = shade;
  c.fillRect(edgeX, 12, thickness, height - 24);
  c.restore();
}

function half(c: Pen, leaf: Sheet, right: boolean) {
  const w = leafWidth;
  const src = right && leaf.canvas.width > w ? w : 0;
  const x = right ? 0 : -w;
  const cover = leaf.canvas.width === w;
  const boardColor = leaf.boardColor || "#46372c";

  if (cover) {
    c.save();
    c.shadowColor = "rgba(32, 22, 12, 0.36)";
    c.shadowOffsetY = 20;
    c.shadowBlur = 34;
    c.fillStyle = boardColor;
    c.fillRect(x, 4, w, height + 4);
    c.restore();
    drawClosedBookEdges(c, x, leaf.n === 0);
    c.drawImage(leaf.canvas, src, 0, w, height, x, 0, w, height);
    return;
  }

  const stackCount = stackCountForLeaf(leaf.n, right, leaf.totalPages);
  const stackDepth = Math.max(2, Math.min(8, stackCount)) * 2.6;
  drawHardcoverBacking(c, x, right, boardColor, stackDepth);
  drawPageStack(c, x, right, stackCount);
  c.drawImage(leaf.canvas, src, 0, w, height, x, 0, w, height);
}

function resting(c: Pen, sheet: Sheet) {
  if (sheet.canvas.width === leafWidth) {
    c.translate(sheet.n === 0 ? -leafWidth/2 : leafWidth/2,0);
    half(c,sheet,sheet.n === 0);
  } else {
    half(c,sheet,false);
    half(c,sheet,true);
  }
}

export function drawTurn(c: Pen, from: Sheet, to: Sheet, time: number, clear = true) {
  const w = leafWidth;
  c.save();
  if (clear) c.clearRect(0,0,c.canvas.width,c.canvas.height);
  c.translate(c.canvas.width/2,(c.canvas.height-height)/2);
  if (time >= 1 || from.n === to.n || time <= 0) {
    resting(c,time <= 0 ? from : to);
    c.restore();
    return;
  }
  // Reversing the same physical turn keeps each illustration on the
  // correct face, including the two boards with opposite spine positions.
  const forward = from.n < to.n;
  const old = forward ? from : to;
  const next = forward ? to : from;
  const t = forward ? time : 1-time;
  const p = t*t*(3-2*t);
  const frontCover = old.canvas.width === w;
  const backCover = next.canvas.width === w;
  const rigid = frontCover || backCover;
  c.translate(Math.round((backCover ? p*w/2 : 0) - (frontCover ? (1-p)*w/2 : 0)),0);
  if (!frontCover) half(c,old,false);
  if (!backCover) half(c,next,true);
  const path = turnProfile(p,rigid);
  const lift = Math.sin(Math.PI*p);
  const edge = path[steps].x;
  const shadowWidth = Math.max(1,Math.abs(edge) + lift*150);
  const shadow = c.createLinearGradient(0,0,edge > 0 ? shadowWidth : -shadowWidth,0);
  shadow.addColorStop(0,"rgba(31,21,10," + lift*.31 + ")");
  shadow.addColorStop(1,"rgba(31,21,10,0)");
  if (edge > 0 ? !backCover : !frontCover) {
    c.fillStyle = shadow;
    c.fillRect(edge > 0 ? 0 : -shadowWidth,0,shadowWidth,height);
  }

  const strip = w/steps;
  for (let i = 0; i < steps; i++) {
    const a = path[i], b = path[i+1];
    const front = b.x >= a.x;
    const source = front ? old.canvas : next.canvas;
    const sx = front ? (frontCover ? 0 : w) + i*strip : w-(i+1)*strip;
    const dx = Math.round(Math.min(a.x,b.x));
    const dh = (a.h+b.h)/2;
    const dy = (height-dh)/2;
    const dw = Math.abs(Math.round(b.x)-Math.round(a.x));
    if (!dw) continue;
    c.drawImage(source,sx,0,strip,height,dx,dy,dw,dh);
    const dim = lift * (rigid ? .12 : .04+.19*Math.pow(1-i/steps,2));
    c.fillStyle = "rgba(41,26,10," + dim + ")";
    c.fillRect(dx,dy,dw,dh);
  }
  c.fillStyle = rigid ? "#806546" : "#e4d3b4";
  c.fillRect(edge, (height-path[steps].h)/2, rigid ? 5 : 1.4, path[steps].h);
  c.restore();
}
