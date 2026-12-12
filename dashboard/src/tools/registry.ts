import type { ComponentType } from 'react'
import youtubeDownload from './youtube-download'
import imageResize from './image-resize'
import pdfToImage from './pdf-to-image'

/**
 * 잡기능(도구) 등록부.
 * 새 도구 추가: src/tools/<이름>/index.tsx 에서 Tool 을 default export 하고, 아래 TOOLS 배열에 한 줄 추가.
 */
export interface Tool {
  /** URL 경로로도 쓰는 고유 id (영문 소문자·하이픈) */
  id: string
  title: string
  description: string
  icon: string
  component: ComponentType
}

export const TOOLS: Tool[] = [youtubeDownload, imageResize, pdfToImage]

export const findTool = (id: string) => TOOLS.find((t) => t.id === id)
