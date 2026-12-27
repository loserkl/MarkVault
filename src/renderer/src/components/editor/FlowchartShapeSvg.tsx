import React from 'react'
import type { FlowVisualShapeKey } from '../../utils/flowchartCodec'

export function isSvgVectorShape(shapeKey: FlowVisualShapeKey): boolean {
  return (
    shapeKey === 'decision' ||
    shapeKey === 'hexagon' ||
    shapeKey === 'io' ||
    shapeKey === 'ioAlt' ||
    shapeKey === 'database' ||
    shapeKey === 'subroutine' ||
    shapeKey === 'trap' ||
    shapeKey === 'trapAlt' ||
    shapeKey === 'asymmetric'
  )
}

export function getShapeDefaultDimensions(shapeKey: FlowVisualShapeKey): { w: number; h: number } {
  switch (shapeKey) {
    case 'decision':
      return { w: 168, h: 86 }
    case 'circle':
      return { w: 96, h: 96 }
    case 'doubleCircle':
      return { w: 104, h: 104 }
    case 'database':
      return { w: 160, h: 70 }
    case 'hexagon':
      return { w: 172, h: 58 }
    case 'io':
    case 'ioAlt':
    case 'trap':
    case 'trapAlt':
    case 'asymmetric':
      return { w: 172, h: 54 }
    case 'subroutine':
      return { w: 168, h: 52 }
    case 'start':
      return { w: 156, h: 48 }
    default:
      return { w: 164, h: 50 }
  }
}

export function getShapeMinDimensions(shapeKey: FlowVisualShapeKey): { w: number; h: number } {
  switch (shapeKey) {
    case 'decision':
      return { w: 116, h: 68 }
    case 'circle':
    case 'doubleCircle':
      return { w: 72, h: 72 }
    case 'database':
      return { w: 112, h: 58 }
    default:
      return { w: 108, h: 42 }
  }
}

/** Crisp 18×14 geometric silhouette icon for palette, inspector grid, and context menus. */
export const FlowShapeIcon: React.FC<{ shapeKey: FlowVisualShapeKey; className?: string }> = React.memo(
  ({ shapeKey, className = 'w-[18px] h-[14px] shrink-0' }) => {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 18"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinejoin="round"
        strokeLinecap="round"
        className={className}
      >
        {shapeKey === 'process' && <rect x="2" y="3" width="20" height="12" rx="2" />}
        {shapeKey === 'note' && <rect x="2" y="3" width="20" height="12" rx="5" />}
        {shapeKey === 'start' && <rect x="2" y="3" width="20" height="12" rx="6" />}
        {shapeKey === 'decision' && <polygon points="12,1.5 22.5,9 12,16.5 1.5,9" />}
        {shapeKey === 'hexagon' && <polygon points="6,2.5 18,2.5 22.5,9 18,15.5 6,15.5 1.5,9" />}
        {shapeKey === 'io' && <polygon points="5.5,3 22,3 18.5,15 2,15" />}
        {shapeKey === 'ioAlt' && <polygon points="2,3 18.5,3 22,15 5.5,15" />}
        {shapeKey === 'trap' && <polygon points="5.5,3 18.5,3 22,15 2,15" />}
        {shapeKey === 'trapAlt' && <polygon points="2,3 22,3 18.5,15 5.5,15" />}
        {shapeKey === 'asymmetric' && <polygon points="2,3 18.5,3 22.5,9 18.5,15 2,15 5.5,9" />}
        {shapeKey === 'database' && (
          <>
            <ellipse cx="12" cy="4.5" rx="8.5" ry="2.5" />
            <path d="M3.5 4.5v9c0 1.4 3.8 2.5 8.5 2.5s8.5-1.1 8.5-2.5v-9" />
          </>
        )}
        {shapeKey === 'subroutine' && (
          <>
            <rect x="2" y="3" width="20" height="12" rx="1.5" />
            <line x1="6" y1="3" x2="6" y2="15" />
            <line x1="18" y1="3" x2="18" y2="15" />
          </>
        )}
        {shapeKey === 'circle' && <circle cx="12" cy="9" r="7" />}
        {shapeKey === 'doubleCircle' && (
          <>
            <circle cx="12" cy="9" r="7.2" />
            <circle cx="12" cy="9" r="4.5" />
          </>
        )}
      </svg>
    )
  }
)

/** Non-scaling vector shape backdrop rendered behind node content so polygons never clip handles or resize grips. */
export const FlowNodeShapeBackdrop: React.FC<{ shapeKey: FlowVisualShapeKey }> = React.memo(
  ({ shapeKey }) => {
    if (!isSvgVectorShape(shapeKey)) return null
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="mv-wf-shape-svg"
      >
        {shapeKey === 'decision' && (
          <polygon
            points="50,2 98,50 50,98 2,50"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'hexagon' && (
          <polygon
            points="16,2 84,2 98,50 84,98 16,98 2,50"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'io' && (
          <polygon
            points="16,2 98,2 84,98 2,98"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'ioAlt' && (
          <polygon
            points="2,2 84,2 98,98 16,98"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'trap' && (
          <polygon
            points="14,2 86,2 98,98 2,98"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'trapAlt' && (
          <polygon
            points="2,2 98,2 86,98 14,98"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'asymmetric' && (
          <polygon
            points="2,2 86,2 98,50 86,98 2,98 12,50"
            vectorEffect="non-scaling-stroke"
            className="mv-wf-shape-path"
          />
        )}
        {shapeKey === 'database' && (
          <>
            <path
              d="M 2,16 A 48,13 0 0,1 98,16 L 98,84 A 48,13 0 0,1 2,84 Z"
              vectorEffect="non-scaling-stroke"
              className="mv-wf-shape-path"
            />
            <ellipse
              cx="50"
              cy="16"
              rx="48"
              ry="13"
              vectorEffect="non-scaling-stroke"
              className="mv-wf-shape-path mv-wf-shape-cap"
            />
          </>
        )}
        {shapeKey === 'subroutine' && (
          <>
            <rect
              x="2"
              y="2"
              width="96"
              height="96"
              rx="8"
              ry="8"
              vectorEffect="non-scaling-stroke"
              className="mv-wf-shape-path"
            />
            <line
              x1="12"
              y1="2"
              x2="12"
              y2="98"
              vectorEffect="non-scaling-stroke"
              className="mv-wf-shape-divider"
            />
            <line
              x1="88"
              y1="2"
              x2="88"
              y2="98"
              vectorEffect="non-scaling-stroke"
              className="mv-wf-shape-divider"
            />
          </>
        )}
      </svg>
    )
  }
)

/** Crisp 18×14 swimlane container silhouette icon for palette and menus. */
export const FlowSwimlaneIcon: React.FC<{ className?: string }> = React.memo(
  ({ className = 'w-[18px] h-[14px] shrink-0' }) => (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 18"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinejoin="round"
      strokeLinecap="round"
      className={className}
    >
      <rect x="2" y="2.5" width="20" height="13" rx="2" />
      <line x1="2" y1="6.5" x2="22" y2="6.5" />
      <line x1="12" y1="2.5" x2="12" y2="15.5" />
    </svg>
  )
)
