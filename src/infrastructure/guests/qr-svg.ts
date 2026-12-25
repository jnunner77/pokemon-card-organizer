import type { QrCodes } from '#application/guests/ports.ts';
import { type QrMatrix, qrMatrix } from './qr-code.ts';

/** Light modules around the code, so scanners find it. */
const MARGIN = 2;

/** The dark modules as one path of horizontal strokes, a row at a time. */
function darkPath({ size, modules }: QrMatrix): string {
  let path = '';
  let moveBy = 0;
  let newRow = false;
  let run = 0;
  for (let i = 0; i < modules.length; i++) {
    const col = i % size;
    const row = Math.floor(i / size);
    if (!col && !newRow) newRow = true;
    if (!modules[i]) {
      moveBy++;
      continue;
    }
    run++;
    if (!(col > 0 && modules[i - 1])) {
      path += newRow ? `M${col + MARGIN} ${0.5 + row + MARGIN}` : `m${moveBy} 0`;
      moveBy = 0;
      newRow = false;
    }
    if (!(col + 1 < size && modules[i + 1])) {
      path += `h${run}`;
      run = 0;
    }
  }
  return path;
}

/** QR codes as SVG, drawn as the `qrcode` package drew them. */
export class QrSvg implements QrCodes {
  async svg(text: string): Promise<string> {
    const matrix = qrMatrix(text);
    const side = matrix.size + MARGIN * 2;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#ffffff" d="M0 0h${side}v${side}H0z"/><path stroke="#000000" d="${darkPath(matrix)}"/></svg>\n`;
  }
}
