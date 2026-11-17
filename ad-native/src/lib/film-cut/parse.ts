/**
 * 조각 여러 개 붙여넣기 파싱 (예전 lab 버전 형식 그대로 + 공백 구분 허용)
 *
 * - "500x400"            → 500×400 1개
 * - "500x400x3", "500x400 x3", "500x400 *3", "500*400 3개" → 3개
 * - "500 400 3"          → 숫자만 띄어 써도 폭·높이·수량
 * - "500x400 x2 거실창"   → 라벨
 * - 끝에 "nr"/"norot"/"회전금지" → 회전 금지
 * 구분: 줄바꿈, 쉼표, 세미콜론
 */

export interface ParsedPiece {
  w: number;
  h: number;
  qty: number;
  label?: string;
  noRotate?: boolean;
}

export interface ParseLine {
  text: string;
  piece?: ParsedPiece;
  error?: string;
}

const SEP = '[xX×*✕\\s]';

export function parsePieces(input: string): ParseLine[] {
  return input
    .split(/[\n,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseLine);
}

function parseLine(text: string): ParseLine {
  let rest = text;
  let noRotate = false;
  const nr = rest.match(/\s*(nr|norot|회전\s*금지)\s*$/i);
  if (nr) {
    noRotate = true;
    rest = rest.slice(0, rest.length - nr[0].length).trim();
  }

  const dim = rest.match(new RegExp(`^(\\d+(?:\\.\\d+)?)\\s*${SEP}+\\s*(\\d+(?:\\.\\d+)?)`));
  if (!dim) return { text, error: '폭x높이 형식이 아니에요 (예: 500x400)' };
  const w = Math.round(Number(dim[1]));
  const h = Math.round(Number(dim[2]));
  rest = rest.slice(dim[0].length).trim();

  let qty = 1;
  const q = rest.match(new RegExp(`^${SEP}*\\s*(\\d+)\\s*(개|장|ea)?(?=\\s|$)`, 'i'));
  if (q) {
    qty = Number(q[1]);
    rest = rest.slice(q[0].length).trim();
  }
  if (w <= 0 || h <= 0 || qty <= 0) return { text, error: '0보다 큰 숫자를 넣어 주세요' };
  if (qty > 500) return { text, error: '수량이 너무 많아요 (최대 500)' };

  return { text, piece: { w, h, qty, label: rest || undefined, noRotate: noRotate || undefined } };
}

export function piecesToText(pieces: ParsedPiece[]): string {
  return pieces
    .map((p) => `${p.w}x${p.h}${p.qty > 1 ? ` x${p.qty}` : ''}${p.label ? ` ${p.label}` : ''}${p.noRotate ? ' nr' : ''}`)
    .join('\n');
}
