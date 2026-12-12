import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Tool } from '../registry'
import { makeZip } from '@/lib/zip'

/**
 * 사진 크기 조절 — 전부 브라우저 안에서 처리(서버로 올리지 않음).
 * 배율(%) · 화면비(1:1, 16:9 …) · 자유 크기(가로×세로) 세 방식, 여러 장은 같은 설정으로 한꺼번에 처리해 ZIP으로 저장.
 * 메모리를 아끼려고 미리보기는 선택한 한 장만 디코딩하고, 저장할 때 한 장씩 디코딩→변환→해제한다.
 */

type Mode = 'scale' | 'aspect' | 'free'
/** stretch = 늘이기, cover = 잘라서 채우기, contain = 여백 넣기 */
type Fit = 'stretch' | 'cover' | 'contain'
type Anchor = 'start' | 'center' | 'end'
type Format = 'same' | 'image/jpeg' | 'image/png' | 'image/webp'

interface Item {
  id: number
  /** 브라우저가 열 수 있는 원본(HEIC를 못 여는 브라우저면 넣을 때 고화질 JPG로 바꿔 둔 것) */
  file: File
  /** 사용자가 넣은 원래 파일 이름·용량 */
  name: string
  size: number
  /** EXIF 방향을 반영한 크기 */
  w: number
  h: number
  thumbUrl: string
}

interface Settings {
  mode: Mode
  scale: number
  aspect: [number, number]
  aspectW: number | ''
  freeW: number | ''
  freeH: number | ''
  lock: boolean
  fit: Fit
  anchor: Anchor
  bg: string
  transparent: boolean
  format: Format
  quality: number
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

interface Preview {
  itemId: number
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

const HEIC_TYPES = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']
/** 아이폰 사진(HEIC/HEIF). 윈도 등에선 type 이 비어 있어 확장자로도 본다 */
const isHeicFile = (f: File) => HEIC_TYPES.includes(f.type.toLowerCase()) || /\.(heic|heif)$/i.test(f.name)

/** '원본과 같게'면 JPG/PNG/WebP는 그대로, HEIC는 JPG, 그 밖(GIF·BMP 등)은 PNG */
const outType = (format: Format, file: File): string => {
  if (format !== 'same') return format
  if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file.type
  return isHeicFile(file) ? 'image/jpeg' : 'image/png'
}

const anchorOffset = (free: number, a: Anchor) => (a === 'start' ? 0 : a === 'end' ? free : free / 2)

const showFitOf = (s: Settings) => s.mode === 'aspect' || (s.mode === 'free' && !s.lock)
/** 여백 넣기(빈 곳을 색으로 채움) 상태인지 */
const letterboxOf = (s: Settings) => showFitOf(s) && s.fit === 'contain'

/** 원본 w×h 를 outW×outH 에 맞춰 어디를 잘라 어디에 그릴지 계산 */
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

/** 사진 한 장의 결과 크기·그리는 법. 문제가 있으면 안내 문구를 돌려준다 */
function computePlan(w: number, h: number, s: Settings): Plan | string {
  let plan: Plan
  if (s.mode === 'scale') {
    if (!(s.scale > 0)) return '배율을 입력해 주세요.'
    const outW = Math.max(1, Math.round((w * s.scale) / 100))
    const outH = Math.max(1, Math.round((h * s.scale) / 100))
    plan = fitPlan(w, h, outW, outH, 'stretch', 'center')
  } else if (s.mode === 'aspect') {
    const [a, b] = s.aspect
    if (!(a > 0 && b > 0)) return '비율을 입력해 주세요.'
    const r = a / b
    const fit = s.fit === 'stretch' ? 'cover' : s.fit
    // 가로를 비우면 원본 화질을 최대한 살리는 크기(잘라내기면 원본 안쪽, 여백이면 원본을 감싸는 크기)
    const baseW = fit === 'contain' ? (w / h > r ? w : h * r) : w / h > r ? h * r : w
    const outW = Math.max(1, Math.round(s.aspectW || baseW))
    const outH = Math.max(1, Math.round(outW / r))
    plan = fitPlan(w, h, outW, outH, fit, s.anchor)
  } else {
    if (!(s.freeW && s.freeW > 0 && s.freeH && s.freeH > 0)) return '가로·세로를 입력해 주세요.'
    if (s.lock) {
      // 비율 고정: 원본 비율 그대로 가로×세로 상자 안에 맞춘다(사진마다 비율이 달라도 넘치지 않게)
      const k = Math.min(s.freeW / w, s.freeH / h)
      const outW = Math.max(1, Math.round(w * k))
      const outH = Math.max(1, Math.round(h * k))
      plan = fitPlan(w, h, outW, outH, 'stretch', 'center')
    } else {
      plan = fitPlan(w, h, Math.round(s.freeW), Math.round(s.freeH), s.fit, s.anchor)
    }
  }
  if (plan.outW > MAX_SIDE || plan.outH > MAX_SIDE || plan.outW * plan.outH > MAX_AREA)
    return `너무 커요(${plan.outW}×${plan.outH}). 한 변 ${MAX_SIDE.toLocaleString()}px, 전체 약 ${Math.round(MAX_AREA / 1e6)}백만 화소 이하로 해 주세요.`
  return plan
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

function renderBlob(bitmap: ImageBitmap, plan: Plan, s: Settings, type: string): Promise<Blob> {
  const c = document.createElement('canvas')
  c.width = plan.outW
  c.height = plan.outH
  const ctx = c.getContext('2d')!
  const letterbox = letterboxOf(s)
  // JPG는 투명을 못 담아 늘 칠하고(여백이면 여백 색, 아니면 흰색), 그 외엔 여백 넣기 + 투명 아닐 때만 칠한다
  if (type === 'image/jpeg' || (letterbox && !s.transparent)) {
    ctx.fillStyle = letterbox ? s.bg : '#ffffff'
    ctx.fillRect(0, 0, plan.outW, plan.outH)
  }
  drawHQ(ctx, bitmap, plan)
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('이미지를 만들지 못했어요. 크기를 줄여 보세요.'))),
      type,
      type === 'image/png' ? undefined : s.quality / 100,
    ),
  )
}

const decode = (file: File) => createImageBitmap(file, { imageOrientation: 'from-image' })

/**
 * HEIC를 브라우저가 직접 못 열면(크롬·파이어폭스 등) 넣을 때 한 번만 고화질 JPG로 바꿔 둔다.
 * 변환 라이브러리(약 3MB)는 HEIC를 넣을 때만 불러온다. 사파리는 직접 열려서 변환하지 않는다.
 */
async function toDecodable(file: File): Promise<{ file: File; bitmap: ImageBitmap }> {
  try {
    return { file, bitmap: await decode(file) }
  } catch (e) {
    if (!isHeicFile(file)) throw e
  }
  const { heicTo } = await import('heic-to')
  const jpg = await heicTo({ blob: file, type: 'image/jpeg', quality: 0.95 })
  const converted = new File([jpg], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
  return { file: converted, bitmap: await decode(converted) }
}

const outName = (name: string, plan: Plan, type: string) =>
  `${name.replace(/\.[^.]+$/, '') || 'image'}_${plan.outW}x${plan.outH}.${extOf(type)}`

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

let nextId = 1

function ImageResize() {
  const [items, setItems] = useState<Item[]>([])
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [s, setS] = useState<Settings>({
    mode: 'scale',
    scale: 50,
    aspect: [1, 1],
    aspectW: '',
    freeW: '',
    freeH: '',
    lock: true,
    fit: 'cover',
    anchor: 'center',
    bg: '#ffffff',
    transparent: false,
    format: 'same',
    quality: 90,
  })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null)
  /** 사진 넣는 중(HEIC 변환은 장당 1~3초 걸려서 진행률을 보여 준다) */
  const [loading, setLoading] = useState<{ done: number; total: number; heic: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const itemsRef = useRef<Item[]>([])
  itemsRef.current = items

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }))

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null

  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.thumbUrl)), [])
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview.url)), [preview])

  const addFiles = useCallback(async (files: File[]) => {
    if (!files.length) return
    setError('')
    const added: Item[] = []
    const failed: string[] = []
    const heic = files.some(isHeicFile)
    setLoading({ done: 0, total: files.length, heic })
    for (const [i, file] of files.entries()) {
      if (!file.type.startsWith('image/') && !isHeicFile(file)) {
        failed.push(file.name)
      } else {
        try {
          const { file: src, bitmap } = await toDecodable(file)
          added.push({
            id: nextId++,
            file: src,
            name: file.name,
            size: file.size,
            w: bitmap.width,
            h: bitmap.height,
            thumbUrl: URL.createObjectURL(src),
          })
          bitmap.close()
        } catch {
          failed.push(file.name)
        }
      }
      setLoading({ done: i + 1, total: files.length, heic })
    }
    setLoading(null)
    if (failed.length)
      setError(
        `열지 못한 파일 ${failed.length}개: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ' 외' : ''}`,
      )
    if (!added.length) return
    // 처음 넣는 거면 자유 크기 입력칸을 첫 사진 크기로 채운다
    if (!itemsRef.current.length) setS((p) => ({ ...p, freeW: added[0].w, freeH: added[0].h, aspectW: '' }))
    setItems((prev) => [...prev, ...added])
    setSelectedId((cur) => cur ?? added[0].id)
  }, [])

  function remove(id: number) {
    setItems((prev) => {
      const it = prev.find((i) => i.id === id)
      if (it) URL.revokeObjectURL(it.thumbUrl)
      return prev.filter((i) => i.id !== id)
    })
    if (selectedId === id) setSelectedId(null)
  }

  function clearAll() {
    items.forEach((i) => URL.revokeObjectURL(i.thumbUrl))
    setItems([])
    setSelectedId(null)
    setError('')
  }

  // 붙여넣기(Ctrl/⌘+V)로도 넣기
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.kind === 'file')
        .map((i) => i.getAsFile())
        .filter((f): f is File => !!f)
      const images = files.filter((f) => f.type.startsWith('image/') || isHeicFile(f))
      if (images.length) addFiles(images)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [addFiles])

  const plans = useMemo(() => new Map(items.map((it) => [it.id, computePlan(it.w, it.h, s)])), [items, s])
  const selPlan = selected ? plans.get(selected.id) : undefined
  const badCount = [...plans.values()].filter((p) => typeof p === 'string').length

  // 설정이 바뀌면 잠깐 기다렸다가 선택한 사진만 다시 만든다(미리보기·용량 표시)
  useEffect(() => {
    if (!selected || !selPlan || typeof selPlan === 'string') {
      setPreview(null)
      return
    }
    let cancelled = false
    const t = window.setTimeout(async () => {
      let bm: ImageBitmap | null = null
      try {
        bm = await decode(selected.file)
        const type = outType(s.format, selected.file)
        const blob = await renderBlob(bm, selPlan, s, type)
        if (cancelled) return
        setPreview({
          itemId: selected.id,
          blob,
          url: URL.createObjectURL(blob),
          w: selPlan.outW,
          h: selPlan.outH,
          name: outName(selected.name, selPlan, type),
        })
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : '미리보기를 만들지 못했어요.')
      } finally {
        bm?.close()
      }
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [selected, selPlan, s])

  /** 전부(문제 있는 사진 제외) 변환해서 1장이면 그대로, 여러 장이면 ZIP으로 저장 */
  async function saveAll() {
    const targets = items.filter((it) => typeof plans.get(it.id) !== 'string')
    if (!targets.length) return
    setError('')
    setSaving({ done: 0, total: targets.length })
    const out: { name: string; blob: Blob }[] = []
    const used = new Map<string, number>()
    try {
      for (const it of targets) {
        const plan = plans.get(it.id) as Plan
        const type = outType(s.format, it.file)
        const bm = await decode(it.file)
        try {
          const blob = await renderBlob(bm, plan, s, type)
          // 같은 이름이 겹치면 _2, _3 … 을 붙인다
          let name = outName(it.name, plan, type)
          const n = (used.get(name) ?? 0) + 1
          used.set(name, n)
          if (n > 1) name = name.replace(/(\.[^.]+)$/, `_${n}$1`)
          out.push({ name, blob })
        } finally {
          bm.close()
        }
        setSaving({ done: out.length, total: targets.length })
      }
      if (out.length === 1) saveBlob(out[0].blob, out[0].name)
      else {
        const d = new Date()
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
        saveBlob(await makeZip(out), `resized_${out.length}장_${stamp}.zip`)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요.')
    } finally {
      setSaving(null)
    }
  }

  // 비율 고정일 때 한쪽을 바꾸면 선택한 사진 비율로 다른 쪽을 맞춘다
  function setFreeWidth(v: number | '') {
    setS((p) => ({
      ...p,
      freeW: v,
      ...(p.lock && selected && v ? { freeH: Math.max(1, Math.round((v * selected.h) / selected.w)) } : {}),
    }))
  }
  function setFreeHeight(v: number | '') {
    setS((p) => ({
      ...p,
      freeH: v,
      ...(p.lock && selected && v ? { freeW: Math.max(1, Math.round((v * selected.w) / selected.h)) } : {}),
    }))
  }
  function toggleLock(on: boolean) {
    setS((p) => ({
      ...p,
      lock: on,
      ...(on && selected && p.freeW ? { freeH: Math.max(1, Math.round((p.freeW * selected.h) / selected.w)) } : {}),
    }))
  }

  const num = (v: string): number | '' => (v === '' ? '' : Math.max(0, Number(v)))
  const showFit = showFitOf(s)
  const letterbox = letterboxOf(s)
  const multi = items.length > 1
  const anyAlpha = items.some((it) => outType(s.format, it.file) !== 'image/jpeg')
  const anyLossy = items.some((it) => outType(s.format, it.file) !== 'image/png')
  const aspectCustom = !ASPECT_PRESETS.some(([a, b]) => a === s.aspect[0] && b === s.aspect[1])
  const okCount = items.length - badCount
  const totalIn = items.reduce((sum, it) => sum + it.size, 0)

  return (
    <div className="stack">
      <p className="notice">사진은 이 브라우저 안에서만 처리돼요. 서버로 올라가지 않아요. 여러 장은 같은 설정으로 한꺼번에 바뀌어요.</p>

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
          addFiles(Array.from(e.dataTransfer.files))
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          hidden
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <p className="muted center-text">
          {items.length
            ? '눌러서 사진 더 넣기 (끌어다 놓기·붙여넣기도 돼요)'
            : '사진을 끌어다 놓거나, 눌러서 고르거나(여러 장 가능), 복사한 이미지를 붙여넣으세요(⌘V) · 아이폰 HEIC도 돼요'}
        </p>
      </div>
      {loading && (
        <div className="stack">
          <div className="bar">
            <div style={{ width: `${(loading.done / loading.total) * 100}%` }} />
          </div>
          <p className="muted">
            {loading.heic ? 'HEIC 사진 여는 중' : '사진 여는 중'}… {loading.done}/{loading.total}
          </p>
        </div>
      )}
      {error && <p className="error">{error}</p>}

      {items.length > 0 && (
        <div className="card stack">
          <div className="row between">
            <strong>
              사진 {items.length}장 <span className="muted-inline">· 원본 합계 {fmtBytes(totalIn)}</span>
            </strong>
            <button className="link" onClick={clearAll} disabled={!!saving}>
              모두 지우기
            </button>
          </div>
          <div className="files">
            {items.map((it) => {
              const p = plans.get(it.id)
              const bad = typeof p === 'string'
              return (
                <div
                  key={it.id}
                  className={`file${selected?.id === it.id ? ' on' : ''}${bad ? ' bad' : ''}`}
                  onClick={() => setSelectedId(it.id)}
                  title={bad ? p : it.name}
                >
                  <img src={it.thumbUrl} alt="" />
                  <span className="fname">{it.name}</span>
                  <span className="fsize">
                    {it.w}×{it.h} → {bad ? '불가' : p ? `${p.outW}×${p.outH}` : ''}
                  </span>
                  <button
                    className="x"
                    aria-label="빼기"
                    disabled={!!saving}
                    onClick={(e) => {
                      e.stopPropagation()
                      remove(it.id)
                    }}
                  >
                    ×
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {items.length > 0 && (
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
                className={s.mode === m ? 'on' : ''}
                onClick={() =>
                  // 늘이기는 자유 크기에만 있다
                  setS((p) => ({ ...p, mode: m, ...(m === 'aspect' && p.fit === 'stretch' ? { fit: 'cover' } : {}) }))
                }
              >
                {label}
              </button>
            ))}
          </div>

          {s.mode === 'scale' && (
            <div className="stack">
              <div className="row">
                {SCALE_PRESETS.map((p) => (
                  <button key={p} className={`chip${s.scale === p ? ' on' : ''}`} onClick={() => set('scale', p)}>
                    {p}%
                  </button>
                ))}
              </div>
              <label className="field">
                <span>직접 입력 (%)</span>
                <input type="number" min={1} value={s.scale} onChange={(e) => set('scale', Number(e.target.value))} />
              </label>
            </div>
          )}

          {s.mode === 'aspect' && (
            <div className="stack">
              <div className="row">
                {ASPECT_PRESETS.map(([a, b]) => (
                  <button
                    key={`${a}:${b}`}
                    className={`chip${s.aspect[0] === a && s.aspect[1] === b ? ' on' : ''}`}
                    onClick={() => set('aspect', [a, b])}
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
                    value={s.aspect[0]}
                    onChange={(e) => set('aspect', [Number(e.target.value), s.aspect[1]])}
                  />
                </label>
                <span className="colon">:</span>
                <label className="field narrow">
                  <span>비율 세로</span>
                  <input
                    type="number"
                    min={1}
                    value={s.aspect[1]}
                    onChange={(e) => set('aspect', [s.aspect[0], Number(e.target.value)])}
                  />
                </label>
                {aspectCustom && <span className="muted">직접 입력한 비율</span>}
              </div>
              <label className="field">
                <span>가로 크기 (px) — 비우면 사진마다 원본 화질 그대로</span>
                <input
                  type="number"
                  min={1}
                  placeholder="자동"
                  value={s.aspectW}
                  onChange={(e) => set('aspectW', num(e.target.value))}
                />
              </label>
            </div>
          )}

          {s.mode === 'free' && (
            <div className="stack">
              <div className="row">
                {SIZE_PRESETS.map(([w, h]) => (
                  <button
                    key={`${w}x${h}`}
                    className={`chip${!s.lock && s.freeW === w && s.freeH === h ? ' on' : ''}`}
                    onClick={() => setS((p) => ({ ...p, lock: false, freeW: w, freeH: h }))}
                  >
                    {w}×{h}
                  </button>
                ))}
              </div>
              <div className="row">
                <label className="field narrow">
                  <span>가로 (px)</span>
                  <input type="number" min={1} value={s.freeW} onChange={(e) => setFreeWidth(num(e.target.value))} />
                </label>
                <span className="colon">×</span>
                <label className="field narrow">
                  <span>세로 (px)</span>
                  <input type="number" min={1} value={s.freeH} onChange={(e) => setFreeHeight(num(e.target.value))} />
                </label>
              </div>
              <label className="radio">
                <input type="checkbox" checked={s.lock} onChange={(e) => toggleLock(e.target.checked)} /> 원본 비율 고정
                {multi && <span className="muted-inline"> (사진마다 이 크기 안에 맞춤)</span>}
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
                    ...(s.mode === 'free' ? [['stretch', '늘이기']] : []),
                  ] as [Fit, string][]
                ).map(([f, label]) => (
                  <label key={f} className="radio">
                    <input type="radio" checked={s.fit === f} onChange={() => set('fit', f)} /> {label}
                  </label>
                ))}
              </div>
              {s.fit !== 'stretch' && (
                <div className="row">
                  <span className="label">{s.fit === 'cover' ? '남길 위치' : '사진 위치'}</span>
                  <select value={s.anchor} onChange={(e) => set('anchor', e.target.value as Anchor)}>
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
                    value={s.bg}
                    onChange={(e) => set('bg', e.target.value)}
                  />
                  {anyAlpha && (
                    <label className="radio">
                      <input
                        type="checkbox"
                        checked={s.transparent}
                        onChange={(e) => set('transparent', e.target.checked)}
                      />{' '}
                      투명 (JPG는 여백 색)
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="row">
            <span className="label">저장 형식</span>
            <select value={s.format} onChange={(e) => set('format', e.target.value as Format)}>
              <option value="same">원본과 같게 (HEIC는 JPG)</option>
              <option value="image/jpeg">JPG</option>
              <option value="image/png">PNG</option>
              <option value="image/webp">WebP</option>
            </select>
            {anyLossy && (
              <label className="radio">
                화질 {s.quality}
                <input
                  type="range"
                  className="range"
                  min={40}
                  max={100}
                  value={s.quality}
                  onChange={(e) => set('quality', Number(e.target.value))}
                />
              </label>
            )}
          </div>

          {badCount > 0 && (
            <p className="error">
              {multi ? `${badCount}장은 이 설정으로 만들 수 없어 저장에서 빠져요: ` : ''}
              {[...plans.values()].find((p) => typeof p === 'string')}
            </p>
          )}

          {saving ? (
            <div className="stack">
              <div className="bar">
                <div style={{ width: `${(saving.done / saving.total) * 100}%` }} />
              </div>
              <p className="muted">
                변환 중… {saving.done}/{saving.total}
              </p>
            </div>
          ) : (
            <button onClick={saveAll} disabled={!okCount}>
              {multi ? `${okCount}장 모두 저장 (ZIP)` : '저장'}
            </button>
          )}
        </div>
      )}

      {selected && preview && preview.itemId === selected.id && typeof selPlan !== 'string' && (
        <div className="card stack">
          <div className="row between">
            <div>
              <strong>
                {preview.w} × {preview.h}
              </strong>
              <p className="muted">
                {fmtBytes(preview.blob.size)} (원본 대비 {Math.round((preview.blob.size / selected.size) * 100)}%) ·{' '}
                {preview.name}
              </p>
            </div>
            {multi && (
              <button className="secondary" onClick={() => saveBlob(preview.blob, preview.name)}>
                이 사진만 저장
              </button>
            )}
          </div>
          <div className="preview">
            <img src={preview.url} alt="결과 미리보기" />
          </div>
        </div>
      )}
    </div>
  )
}

const tool: Tool = {
  id: 'image-resize',
  title: '사진 크기 조절',
  description: '배율·화면비·자유 크기로 사진 줄이기/늘리기, 여러 장 한꺼번에 (브라우저 안에서 처리)',
  icon: '🖼️',
  component: ImageResize,
}

export default tool
