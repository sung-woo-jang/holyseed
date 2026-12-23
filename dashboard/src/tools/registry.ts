import type { ComponentType } from 'react'
import youtubeDownload from './youtube-download'
import imageResize from './image-resize'
import pdfToImage from './pdf-to-image'
import tripPlanner from './trip-planner'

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
  /** 옆 메뉴와 제목 없이 화면 전체를 쓴다 (돌아가는 링크는 도구가 직접 넣는다) */
  full?: boolean
}

export const TOOLS: Tool[] = [youtubeDownload, imageResize, pdfToImage, tripPlanner]

export const findTool = (id: string) => TOOLS.find((t) => t.id === id)
