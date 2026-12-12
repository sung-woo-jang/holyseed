import { useCallback, useEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { ZipWriter } from '@/lib/zip'
import type { Tool } from '../registry'

/**
 * PDF → 이미지. 전부 브라우저 안에서 처리(서버로 올리지 않음).
 * pdf.js(약 1MB+워커)는 PDF를 넣을 때만 불러온다.
 */

type Format = 'image/png' | 'image/jpeg' | 'image/webp'

const DPI_PRESETS = [72, 150, 200, 300]
/** 브라우저 캔버스 한계(사파리 포함) 안쪽으로 막는다 */
const MAX_SIDE = 16384
const MAX_AREA = 16384 * 1024 * 2
const THUMB_WIDTH = 150

const fmtBytes = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(2)}MB` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}KB` : `${n}B`

const extOf = (type: Format) => (type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png')

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null
function loadPdfjs() {
  // 워커는 ?worker 로 불러와 Vite가 .js 로 묶게 한다. ?url 로 .mjs 를 그대로 내보내면 nginx가
  // application/octet-stream 으로 내려줘서 브라우저가 모듈 워커 실행을 거부한다.
  pdfjsPromise ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?worker')]).then(
    ([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerPort = new worker.default()
      return pdfjs
    },
  )
  return pdfjsPromise
}

/** "1-3, 5, 8-" 같은 범위 문자열 → 쪽 번호 집합(1부터). 틀린 부분은 무시 */
function parseRange(text: string, total: number): Set<number> {
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = part.trim().match(/^(\d*)\s*(-?)\s*(\d*)$/)
    if (!m || (!m[1] && !m[3])) continue
    const a = m[1] ? Number(m[1]) : 1
    const b = m[2] ? (m[3] ? Number(m[3]) : total) : a
    for (let p = Math.max(1, Math.min(a, b)); p <= Math.min(total, Math.max(a, b)); p++) out.add(p)
  }
  return out
}

async function renderPage(
  doc: PDFDocumentProxy,
  pageNo: number,
  scale: number,
  type: Format,
  quality: number,
): Promise<{ blob: Blob; w: number; h: number }> {
  const page = await doc.getPage(pageNo)
  try {
    const viewport = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    // 투명 배경 PDF도 흰 바탕으로(JPG는 투명을 못 담고, PNG도 대부분 흰 종이가 기대값)
    await page.render({ canvas, viewport, background: '#ffffff' }).promise
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('이미지를 만들지 못했어요. 해상도를 낮춰 보세요.'))),
        type,
        type === 'image/png' ? undefined : quality / 100,
      ),
    )
    const out = { blob, w: canvas.width, h: canvas.height }
    canvas.width = 0 // 큰 캔버스 메모리를 바로 돌려준다
    return out
  } finally {
    page.cleanup()
  }
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

interface PageInfo {
  /** 72dpi(scale 1) 기준 크기 */
  w: number
  h: number
  thumb: string | null
}

function PdfToImage() {
  const [file, setFile] = useState<File | null>(null)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [pages, setPages] = useState<PageInfo[]>([])
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [rangeText, setRangeText] = useState('')
  const [dpi, setDpi] = useState(150)
  const [format, setFormat] = useState<Format>('image/png')
  const [quality, setQuality] = useState(90)
  const [preview, setPreview] = useState<{ page: number; url: string } | null>(null)
  const [needPassword, setNeedPassword] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<{ label: string; done: number; total: number } | null>(null)
  const [error, setError] = useState('')
  const [drag, setDrag] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const loadId = useRef(0)
  /** 만든 썸네일 URL — 새 PDF를 열거나 화면을 떠날 때 한꺼번에 해제 */
  const thumbUrls = useRef<string[]>([])
  const releaseThumbs = () => {
    thumbUrls.current.forEach((u) => URL.revokeObjectURL(u))
    thumbUrls.current = []
  }

  // 문서가 바뀌거나 화면을 떠나면 pdf.js 자원과 썸네일 URL을 정리
  useEffect(
    () => () => {
      void doc?.loadingTask.destroy()
    },
    [doc],
  )
  useEffect(() => releaseThumbs, [])
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview.url)), [preview])

  const open = useCallback(async (f: File, pw?: string) => {
    const id = ++loadId.current
    setError('')
    setPreview(null)
    setBusy({ label: 'PDF 여는 중', done: 0, total: 1 })
    try {
      const pdfjs = await loadPdfjs()
      const d = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()), password: pw }).promise
      if (id !== loadId.current) return void d.loadingTask.destroy()
      setNeedPassword(false)
      setFile(f)
      setDoc(d)
      // 쪽 크기를 먼저 다 읽고(빠름), 썸네일은 뒤이어 한 장씩 그린다
      const infos: PageInfo[] = []
      for (let i = 1; i <= d.numPages; i++) {
        const p = await d.getPage(i)
        const v = p.getViewport({ scale: 1 })
        infos.push({ w: v.width, h: v.height, thumb: null })
      }
      if (id !== loadId.current) return
      setPages(infos)
      setSelected(new Set(infos.map((_, i) => i + 1)))
      setRangeText('')
      setBusy(null)
      for (let i = 1; i <= d.numPages; i++) {
        if (id !== loadId.current) return
        const { blob } = await renderPage(d, i, THUMB_WIDTH / infos[i - 1].w, 'image/jpeg', 70)
        if (id !== loadId.current) return
        const url = URL.createObjectURL(blob)
        thumbUrls.current.push(url)
        setPages((prev) => prev.map((p, j) => (j === i - 1 ? { ...p, thumb: url } : p)))
      }
    } catch (e) {
      if (id !== loadId.current) return
      setBusy(null)
      const name = (e as { name?: string })?.name
      if (name === 'PasswordException') {
        setFile(f)
        setNeedPassword(true)
        setError(pw ? '비밀번호가 맞지 않아요.' : '')
        return
      }
      setError(name === 'InvalidPDFException' ? 'PDF 파일이 아니거나 손상됐어요.' : `열지 못했어요: ${e instanceof Error ? e.message : e}`)
    }
  }, [])

  function pick(f: File | undefined) {
    if (!f) return
    if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) {
      setError('PDF 파일만 넣을 수 있어요.')
      return
    }
    setDoc(null)
    setPages([])
    releaseThumbs()
    setPassword('')
    open(f)
  }

  const scale = dpi / 72
  const first = pages[0]
  const outW = first ? Math.floor(first.w * scale) : 0
  const outH = first ? Math.floor(first.h * scale) : 0
  const tooBig = pages.some((p) => p.w * scale > MAX_SIDE || p.h * scale > MAX_SIDE || p.w * p.h * scale * scale > MAX_AREA)
  const chosen = [...selected].sort((a, b) => a - b)
  const base = file?.name.replace(/\.[^.]+$/, '') || 'pdf'
  const pad = String(pages.length).length

  function toggle(n: number) {
    setSelected((prev) => {
      const s = new Set(prev)
      if (s.has(n)) s.delete(n)
      else s.add(n)
      return s
    })
  }

  // dpi를 바꾸면 열려 있는 크게 보기도 새 해상도로 다시 그린다
  const previewPage = preview?.page
  useEffect(() => {
    if (previewPage) void showPreview(previewPage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale])

  async function showPreview(n: number) {
    if (!doc) return
    try {
      const { blob } = await renderPage(doc, n, Math.min(scale, 1200 / pages[n - 1].w), 'image/png', 90)
      setPreview({ page: n, url: URL.createObjectURL(blob) })
    } catch (e) {
      setError(e instanceof Error ? e.message : '미리보기를 만들지 못했어요.')
    }
  }

  async function save() {
    if (!doc || !chosen.length) return
    setError('')
    // 여러 쪽은 그리자마자 ZIP에 넣는다(완성본을 다 모아 두지 않아 메모리가 덜 든다)
    const zip = chosen.length > 1 ? new ZipWriter() : null
    try {
      for (const [i, n] of chosen.entries()) {
        setBusy({ label: '이미지로 바꾸는 중', done: i, total: chosen.length })
        const { blob } = await renderPage(doc, n, scale, format, quality)
        const name = `${base}_p${String(n).padStart(pad, '0')}.${extOf(format)}`
        if (zip) await zip.add(name, blob)
        else saveBlob(blob, name)
      }
      if (zip) saveBlob(zip.finish(), `${base}_${zip.count}쪽_${dpi}dpi.zip`)
    } catch (e) {
      setError(e instanceof Error ? e.message : '저장하지 못했어요.')
    } finally {
      setBusy(null)
    }
  }


  const loaded = !!doc && pages.length > 0

  return (
    <div className="stack">
      <p className="notice">PDF는 이 브라우저 안에서만 처리돼요. 서버로 올라가지 않아요.</p>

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
          pick(e.dataTransfer.files[0])
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <p className="muted center-text">
          {file ? `${file.name} (${fmtBytes(file.size)}) · 눌러서 다른 PDF로 바꾸기` : 'PDF를 끌어다 놓거나 눌러서 고르세요'}
        </p>
      </div>

      {needPassword && file && (
        <div className="card stack">
          <strong>비밀번호가 걸린 PDF예요</strong>
          <div className="row">
            <input
              type="password"
              placeholder="PDF 비밀번호"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && password && open(file, password)}
            />
            <button onClick={() => open(file, password)} disabled={!password || !!busy}>
              열기
            </button>
          </div>
        </div>
      )}

      {error && <p className="error">{error}</p>}

      {busy && (
        <div className="stack">
          <div className="bar">
            <div style={{ width: `${busy.total ? (busy.done / busy.total) * 100 : 0}%` }} />
          </div>
          <p className="muted">
            {busy.label}… {busy.total > 1 ? `${busy.done}/${busy.total}` : ''}
          </p>
        </div>
      )}

      {loaded && (
        <div className="card stack">
          <div className="row">
            <span className="label">해상도</span>
            {DPI_PRESETS.map((d) => (
              <button key={d} className={`chip${dpi === d ? ' on' : ''}`} onClick={() => setDpi(d)}>
                {d}dpi
              </button>
            ))}
            <label className="field narrow">
              <span>직접 입력 (dpi)</span>
              <input type="number" min={18} max={1200} value={dpi} onChange={(e) => setDpi(Math.max(1, Number(e.target.value) || 0))} />
            </label>
          </div>
          <p className="muted">
            1쪽 기준 {outW} × {outH}px · 72dpi = 화면 원래 크기, 150 = 일반 화면용, 300 = 인쇄용
          </p>

          <div className="row">
            <span className="label">저장 형식</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              <option value="image/png">PNG (선명, 용량 큼)</option>
              <option value="image/jpeg">JPG (용량 작음)</option>
              <option value="image/webp">WebP</option>
            </select>
            {format !== 'image/png' && (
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

          <div className="row">
            <span className="label">쪽 고르기</span>
            <button className="chip" onClick={() => setSelected(new Set(pages.map((_, i) => i + 1)))}>
              전체
            </button>
            <button className="chip" onClick={() => setSelected(new Set())}>
              모두 해제
            </button>
            <input
              className="range-input"
              placeholder="예: 1-3, 5, 8-"
              value={rangeText}
              onChange={(e) => {
                setRangeText(e.target.value)
                // 비우면 전체로 되돌리고, 읽을 수 없는 입력이면 선택을 그대로 둔다
                const s = e.target.value.trim() ? parseRange(e.target.value, pages.length) : new Set(pages.map((_, i) => i + 1))
                if (s.size) setSelected(s)
              }}
            />
            <span className="muted">
              {pages.length}쪽 중 {selected.size}쪽
            </span>
          </div>

          {tooBig && (
            <p className="error">
              이 해상도로는 너무 큰 쪽이 있어요(한 변 {MAX_SIDE.toLocaleString()}px 이하). dpi를 낮춰 주세요.
            </p>
          )}

          <button onClick={save} disabled={!chosen.length || !!busy || tooBig}>
            {chosen.length > 1 ? `${chosen.length}쪽 저장 (ZIP)` : chosen.length === 1 ? `${chosen[0]}쪽 저장` : '쪽을 골라 주세요'}
          </button>
        </div>
      )}

      {loaded && (
        <div className="card stack">
          <p className="muted">눌러서 고르기·빼기 · 🔍로 크게 보기</p>
          <div className="files">
            {pages.map((p, i) => {
              const n = i + 1
              return (
                <div key={n} className={`file${selected.has(n) ? ' on' : ''}`} onClick={() => toggle(n)}>
                  {p.thumb ? (
                    <img src={p.thumb} alt={`${n}쪽`} className="page-thumb" />
                  ) : (
                    <div className="page-thumb placeholder" style={{ aspectRatio: `${p.w} / ${p.h}` }} />
                  )}
                  <span className="fname">
                    {selected.has(n) ? '✓ ' : ''}
                    {n}쪽
                  </span>
                  <button
                    className="x"
                    aria-label={`${n}쪽 크게 보기`}
                    onClick={(e) => {
                      e.stopPropagation()
                      showPreview(n)
                    }}
                  >
                    🔍
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {preview && (
        <div className="card stack">
          <div className="row between">
            <strong>{preview.page}쪽 미리보기</strong>
            <button className="secondary" onClick={() => setPreview(null)}>
              닫기
            </button>
          </div>
          <div className="preview">
            <img src={preview.url} alt={`${preview.page}쪽 미리보기`} />
          </div>
        </div>
      )}
    </div>
  )
}

const tool: Tool = {
  id: 'pdf-to-image',
  title: 'PDF → 이미지',
  description: 'PDF 쪽을 PNG·JPG·WebP로 바꾸기, 해상도·쪽 고르기, 여러 쪽은 ZIP (브라우저 안에서 처리)',
  icon: '📄',
  component: PdfToImage,
}

export default tool
