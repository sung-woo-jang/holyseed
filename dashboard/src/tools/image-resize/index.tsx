import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Tool } from '../registry'

/**
 * 사진 크기 조절 — 전부 브라우저 안에서 처리(서버로 올리지 않음).
 * 배율(%) · 화면비(1:1, 16:9 …) · 자유 크기(가로×세로) 세 방식.
 */

type Mode = 'scale' | 'aspect' | 'free'
/** stretch = 늘이기, cover = 잘라서 채우기, contain = 여백 넣기 */
type Fit = 'stretch' | 'cover' | 'contain'
type Anchor = 'start' | 'center' | 'end'
type Format = 'same' | 'image/jpeg' | 'image/png' | 'image/webp'

interface Source {
  file: File
  bitmap: ImageBitmap
  w: number
  h: number
}

interface Plan {
  outW: number
  outH: number
  sx: number
  sy: number
  sw: number
  sh: number
  dx: number
  dy: number
  dw: number
  dh: number
}

interface Result {
  blob: Blob
  url: string
  w: number
  h: number
  name: string
}

const SCALE_PRESETS = [25, 50, 75, 100, 150, 200]
const ASPECT_PRESETS: [number, number][] = [
  [1, 1],
  [4, 5],
  [3, 4],
  [2, 3],
  [9, 16],
  [4, 3],
  [3, 2],
  [16, 9],
  [21, 9],
]
const SIZE_PRESETS: [number, number][] = [
  [3840, 2160],
  [1920, 1080],
  [1280, 720],
  [1080, 1080],
  [1080, 1350],
  [1080, 1920],
  [800, 600],
]
/** 브라우저 캔버스 한계(사파리 포함) 안쪽으로 막는다 */
const MAX_SIDE = 16384
const MAX_AREA = 16384 * 1024 * 2

const fmtBytes = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}KB` : `${n}B`

const extOf = (type: string) => (type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png')

const outType = (format: Format, file: File): string => {
  if (format !== 'same') return format
  return ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ? file.type : 'image/png'
}

const anchorOffset = (free: number, a: Anchor) => (a === 'start' ? 0 : a === 'end' ? free : free / 2)

/** 원본 w×h 를 목표 비율 r(가로/세로)·맞춤 방식에 맞춰 어디를 잘라 어디에 그릴지 계산 */
function fitPlan(w: number, h: number, outW: number, outH: number, fit: Fit, anchor: Anchor): Plan {
  const full = { sx: 0, sy: 0, sw: w, sh: h }
  if (fit === 'stretch') return { outW, outH, ...full, dx: 0, dy: 0, dw: outW, dh: outH }
  const r = outW / outH
  if (fit === 'cover') {
    let sw = w
    let sh = h
    if (w / h > r) sw = h * r
    else sh = w / r
    return {
      outW,
      outH,
      sx: anchorOffset(w - sw, anchor),
      sy: anchorOffset(h - sh, anchor),
      sw,
      sh,
      dx: 0,
      dy: 0,
      dw: outW,
      dh: outH,
    }
  }
  // contain: 원본 전체가 들어가게 줄이고 남는 곳은 여백
  const k = Math.min(outW / w, outH / h)
  const dw = w * k
  const dh = h * k
  return {
    outW,
    outH,
    ...full,
    dx: anchorOffset(outW - dw, anchor),
    dy: anchorOffset(outH - dh, anchor),
    dw,
    dh,
  }
}

/** 크게 줄일 때 계단 현상이 덜하도록 절반씩 나눠 줄인 뒤 마지막에 맞춘다 */
function drawHQ(ctx: CanvasRenderingContext2D, src: CanvasImageSource, p: Plan) {
  let cur: CanvasImageSource = src
  let { sx, sy, sw, sh } = p
  while (sw / 2 >= p.dw && sh / 2 >= p.dh && sw > 2 && sh > 2) {
    const nw = Math.max(1, Math.round(sw / 2))
    const nh = Math.max(1, Math.round(sh / 2))
    const c = document.createElement('canvas')
    c.width = nw
    c.height = nh
    const g = c.getContext('2d')!
    g.imageSmoothingQuality = 'high'
    g.drawImage(cur, sx, sy, sw, sh, 0, 0, nw, nh)
    cur = c
    sx = 0
    sy = 0
    sw = nw
    sh = nh
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(cur, sx, sy, sw, sh, p.dx, p.dy, p.dw, p.dh)
}

function ImageResize() {
  const [src, setSrc] = useState<Source | null>(null)
  const [mode, setMode] = useState<Mode>('scale')
  const [scale, setScale] = useState(50)
  const [aspect, setAspect] = useState<[number, number]>([1, 1])
  const [aspectW, setAspectW] = useState<number | ''>('')
  const [freeW, setFreeW] = useState<number | ''>('')
  const [freeH, setFreeH] = useState<number | ''>('')
  const [lock, setLock] = useState(true)
  const [fit, setFit] = useState<Fit>('cover')
  const [anchor, setAnchor] = useState<Anchor>('center')
  const [bg, setBg] = useState('#ffffff')
  const [transparent, setTransparent] = useState(false)
  const [format, setFormat] = useState<Format>('same')
  const [quality, setQuality] = useState(90)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const srcUrl = useMemo(() => (src ? URL.createObjectURL(src.file) : ''), [src])

  useEffect(() => () => void (srcUrl && URL.revokeObjectURL(srcUrl)), [srcUrl])
  useEffect(() => () => void (result && URL.revokeObjectURL(result.url)), [result])

  const load = useCallback(async (file: File | undefined) => {
    if (!file) return
    setError('')
    if (!file.type.startsWith('image/')) {
      setError('이미지 파일만 넣을 수 있어요.')
      return
    }
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
      setSrc((prev) => {
        prev?.bitmap.close()
        return { file, bitmap, w: bitmap.width, h: bitmap.height }
      })
      setFreeW(bitmap.width)
      setFreeH(bitmap.height)
      setAspectW('')
    } catch {
      setError('이 형식은 브라우저가 열지 못해요. (HEIC는 JPG로 바꿔서 넣어 주세요)')
    }
  }, [])

  // 붙여넣기(Ctrl/⌘+V)로도 넣기
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.type.startsWith('image/'))
      if (item) load(item.getAsFile() ?? undefined)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [load])

  const type = src ? outType(format, src.file) : 'image/png'
  const alphaOk = type !== 'image/jpeg'
  const showFit = mode === 'aspect' || (mode === 'free' && !lock)
  /** 여백 넣기(빈 곳을 색으로 채움) 상태인지 */
  const letterbox = showFit && fit === 'contain'

  const plan = useMemo<Plan | string | null>(() => {
    if (!src) return null
    const { w, h } = src
    if (mode === 'scale') {
      if (!(scale > 0)) return '배율을 입력해 주세요.'
      const outW = Math.max(1, Math.round((w * scale) / 100))
      const outH = Math.max(1, Math.round((h * scale) / 100))
      return fitPlan(w, h, outW, outH, 'stretch', 'center')
    }
    if (mode === 'aspect') {
      const [a, b] = aspect
      if (!(a > 0 && b > 0)) return '비율을 입력해 주세요.'
      const r = a / b
      // 가로를 비우면 원본 화질을 최대한 살리는 크기(잘라내기면 원본 안쪽, 여백이면 원본을 감싸는 크기)
      let baseW: number
      if (fit === 'contain') baseW = w / h > r ? w : h * r
      else baseW = w / h > r ? h * r : w
      const outW = Math.max(1, Math.round(aspectW || baseW))
      const outH = Math.max(1, Math.round(outW / r))
      return fitPlan(w, h, outW, outH, fit, anchor)
    }
    if (!(freeW && freeW > 0 && freeH && freeH > 0)) return '가로·세로를 입력해 주세요.'
    return fitPlan(w, h, Math.round(freeW), Math.round(freeH), lock ? 'stretch' : fit, anchor)
  }, [src, mode, scale, aspect, aspectW, freeW, freeH, lock, fit, anchor])

  const planErr =
    typeof plan === 'string'
      ? plan
      : plan && (plan.outW > MAX_SIDE || plan.outH > MAX_SIDE || plan.outW * plan.outH > MAX_AREA)
        ? `너무 커요. 한 변 ${MAX_SIDE.toLocaleString()}px, 전체 약 ${Math.round(MAX_AREA / 1e6)}백만 화소 이하로 해 주세요.`
        : ''

  // 설정이 바뀌면 잠깐 기다렸다가 다시 만든다(미리보기·용량 표시)
  useEffect(() => {
    if (!src || !plan || typeof plan === 'string' || planErr) {
      setResult(null)
      return
    }
    let cancelled = false
    const t = window.setTimeout(() => {
      const c = document.createElement('canvas')
      c.width = plan.outW
      c.height = plan.outH
      const ctx = c.getContext('2d')!
      // JPG는 투명을 못 담아 늘 칠하고(여백이면 여백 색, 아니면 흰색), 그 외엔 여백 넣기 + 투명 아닐 때만 칠한다
      if (!alphaOk || (letterbox && !transparent)) {
        ctx.fillStyle = letterbox ? bg : '#ffffff'
        ctx.fillRect(0, 0, plan.outW, plan.outH)
      }
      drawHQ(ctx, src.bitmap, plan)
      c.toBlob(
        (blob) => {
          if (cancelled) return
          if (!blob) {
            setError('이미지를 만들지 못했어요. 크기를 줄여 보세요.')
            return
          }
          const base = src.file.name.replace(/\.[^.]+$/, '') || 'image'
          setResult({
            blob,
            url: URL.createObjectURL(blob),
            w: plan.outW,
            h: plan.outH,
            name: `${base}_${plan.outW}x${plan.outH}.${extOf(type)}`,
          })
        },
        type,
        type === 'image/png' ? undefined : quality / 100,
      )
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [src, plan, planErr, type, quality, bg, transparent, alphaOk, letterbox])

  function download() {
    if (!result) return
    const a = document.createElement('a')
    a.href = result.url
    a.download = result.name
    a.click()
  }

  function setFreeWidth(v: number | '') {
    setFreeW(v)
    if (lock && src && v) setFreeH(Math.max(1, Math.round((v * src.h) / src.w)))
  }
  function setFreeHeight(v: number | '') {
    setFreeH(v)
    if (lock && src && v) setFreeW(Math.max(1, Math.round((v * src.w) / src.h)))
  }
  function toggleLock(on: boolean) {
    setLock(on)
    if (on && src && freeW) setFreeH(Math.max(1, Math.round((freeW * src.h) / src.w)))
  }

  const num = (s: string): number | '' => (s === '' ? '' : Math.max(0, Number(s)))
  const aspectCustom = !ASPECT_PRESETS.some(([a, b]) => a === aspect[0] && b === aspect[1])

  return (
    <div className="stack">
      <p className="notice">사진은 이 브라우저 안에서만 처리돼요. 서버로 올라가지 않아요.</p>

      <div
        className={`card drop${drag ? ' on' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          load(e.dataTransfer.files[0])
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            load(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        {src ? (
          <div className="row">
            <img className="thumb" src={srcUrl} alt="" />
            <div>
              <strong>{src.file.name}</strong>
              <p className="muted">
                {src.w} × {src.h} · {fmtBytes(src.file.size)}
              </p>
              <p className="muted">눌러서 다른 사진으로 바꾸기</p>
            </div>
          </div>
        ) : (
          <p className="muted center-text">
            사진을 끌어다 놓거나, 눌러서 고르거나, 복사한 이미지를 붙여넣으세요(⌘V)
          </p>
        )}
      </div>
      {error && <p className="error">{error}</p>}

      {src && (
        <div className="card stack">
          <div className="seg">
            {(
              [
                ['scale', '배율'],
                ['aspect', '화면비'],
                ['free', '자유 크기'],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                className={mode === m ? 'on' : ''}
                onClick={() => {
                  setMode(m)
                  // 늘이기는 자유 크기에만 있다
                  if (m === 'aspect' && fit === 'stretch') setFit('cover')
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === 'scale' && (
            <div className="stack">
              <div className="row">
                {SCALE_PRESETS.map((p) => (
                  <button key={p} className={`chip${scale === p ? ' on' : ''}`} onClick={() => setScale(p)}>
                    {p}%
                  </button>
                ))}
              </div>
              <label className="field">
                <span>직접 입력 (%)</span>
                <input
                  type="number"
                  min={1}
                  value={scale}
                  onChange={(e) => setScale(Number(e.target.value))}
                />
              </label>
            </div>
          )}

          {mode === 'aspect' && (
            <div className="stack">
              <div className="row">
                {ASPECT_PRESETS.map(([a, b]) => (
                  <button
                    key={`${a}:${b}`}
                    className={`chip${aspect[0] === a && aspect[1] === b ? ' on' : ''}`}
                    onClick={() => setAspect([a, b])}
                  >
                    {a}:{b}
                  </button>
                ))}
              </div>
              <div className="row">
                <label className="field narrow">
                  <span>비율 가로</span>
                  <input
                    type="number"
                    min={1}
                    value={aspect[0]}
                    onChange={(e) => setAspect([Number(e.target.value), aspect[1]])}
                  />
                </label>
                <span className="colon">:</span>
                <label className="field narrow">
                  <span>비율 세로</span>
                  <input
                    type="number"
                    min={1}
                    value={aspect[1]}
                    onChange={(e) => setAspect([aspect[0], Number(e.target.value)])}
                  />
                </label>
                {aspectCustom && <span className="muted">직접 입력한 비율</span>}
              </div>
              <label className="field">
                <span>가로 크기 (px) — 비우면 원본 화질 그대로</span>
                <input
                  type="number"
                  min={1}
                  placeholder="자동"
                  value={aspectW}
                  onChange={(e) => setAspectW(num(e.target.value))}
                />
              </label>
            </div>
          )}

          {mode === 'free' && (
            <div className="stack">
              <div className="row">
                {SIZE_PRESETS.map(([w, h]) => (
                  <button
                    key={`${w}x${h}`}
                    className={`chip${!lock && freeW === w && freeH === h ? ' on' : ''}`}
                    onClick={() => {
                      setLock(false)
                      setFreeW(w)
                      setFreeH(h)
                    }}
                  >
                    {w}×{h}
                  </button>
                ))}
              </div>
              <div className="row">
                <label className="field narrow">
                  <span>가로 (px)</span>
                  <input type="number" min={1} value={freeW} onChange={(e) => setFreeWidth(num(e.target.value))} />
                </label>
                <span className="colon">×</span>
                <label className="field narrow">
                  <span>세로 (px)</span>
                  <input type="number" min={1} value={freeH} onChange={(e) => setFreeHeight(num(e.target.value))} />
                </label>
              </div>
              <label className="radio">
                <input type="checkbox" checked={lock} onChange={(e) => toggleLock(e.target.checked)} /> 원본 비율 고정
              </label>
            </div>
          )}

          {showFit && (
            <div className="stack">
              <div className="row">
                <span className="label">비율이 다를 때</span>
                {(
                  [
                    ['cover', '잘라서 채우기'],
                    ['contain', '여백 넣기'],
                    ...(mode === 'free' ? [['stretch', '늘이기']] : []),
                  ] as [Fit, string][]
                ).map(([f, label]) => (
                  <label key={f} className="radio">
                    <input type="radio" checked={fit === f} onChange={() => setFit(f)} /> {label}
                  </label>
                ))}
              </div>
              {fit !== 'stretch' && (
                <div className="row">
                  <span className="label">{fit === 'cover' ? '남길 위치' : '사진 위치'}</span>
                  <select value={anchor} onChange={(e) => setAnchor(e.target.value as Anchor)}>
                    <option value="start">위 · 왼쪽</option>
                    <option value="center">가운데</option>
                    <option value="end">아래 · 오른쪽</option>
                  </select>
                </div>
              )}
              {letterbox && (
                <div className="row">
                  <span className="label">여백 색</span>
                  <input
                    type="color"
                    className="swatch"
                    value={bg}
                    disabled={transparent && alphaOk}
                    onChange={(e) => setBg(e.target.value)}
                  />
                  {alphaOk && (
                    <label className="radio">
                      <input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} />{' '}
                      투명
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="row">
            <span className="label">저장 형식</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="same">원본과 같게 ({extOf(outType('same', src.file)).toUpperCase()})</option>
              <option value="image/jpeg">JPG</option>
              <option value="image/png">PNG</option>
              <option value="image/webp">WebP</option>
            </select>
            {type !== 'image/png' && (
              <label className="radio">
                화질 {quality}
                <input
                  type="range"
                  className="range"
                  min={40}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                />
              </label>
            )}
          </div>
          {planErr && <p className="error">{planErr}</p>}
        </div>
      )}

      {src && result && !planErr && (
        <div className="card stack">
          <div className="row between">
            <div>
              <strong>
                {result.w} × {result.h}
              </strong>
              <p className="muted">
                {fmtBytes(result.blob.size)} (원본 대비 {Math.round((result.blob.size / src.file.size) * 100)}%) ·{' '}
                {result.name}
              </p>
            </div>
            <button onClick={download}>저장</button>
          </div>
          <div className="preview">
            <img src={result.url} alt="결과 미리보기" />
          </div>
        </div>
      )}
    </div>
  )
}

const tool: Tool = {
  id: 'image-resize',
  title: '사진 크기 조절',
  description: '배율·화면비·자유 크기로 사진 줄이기/늘리기 (브라우저 안에서 처리)',
  icon: '🖼️',
  component: ImageResize,
}

export default tool
