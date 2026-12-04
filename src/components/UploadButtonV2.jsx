function CloudUploadIcon({ size = 20 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 18a4.6 4.4 0 0 1-.9-8.7A5.5 5.5 0 0 1 16.8 8a4 4 0 0 1 1.2 7.8" />
      <path d="M12 19v-7" />
      <path d="M9.5 14.5L12 12l2.5 2.5" />
    </svg>
  )
}

function MiniFileCard({ ext = 'PDF', className = '' }) {
  return (
    <div className={`ub2-doc-card ${className}`.trim()} aria-hidden="true">
      <span className="ub2-doc-fold" />
      <span className="ub2-doc-line w1" />
      <span className="ub2-doc-line w2" />
      <span className="ub2-doc-line w3" />
      <span className="ub2-doc-badge">{ext.slice(0, 4)}</span>
    </div>
  )
}

function buildBulgePath(bx) {
  const xL = Math.max(54, bx - 42)
  const xR = Math.min(286, bx + 42)
  const midL = (xL + bx) / 2
  const midR = (bx + xR) / 2
  return [
    'M 36 18',
    `L ${xL} 18`,
    `C ${midL} 18, ${midL} 5, ${bx} 5`,
    `C ${midR} 5, ${midR} 18, ${xR} 18`,
    'L 304 18',
    'A 24 24 0 0 1 304 66',
    `L ${xR} 66`,
    `C ${midR} 66, ${midR} 79, ${bx} 79`,
    `C ${midL} 79, ${midL} 66, ${xL} 66`,
    'L 36 66',
    'A 24 24 0 0 1 36 18 Z',
  ].join(' ')
}

export function UploadButtonV2({
  stage = 'idle', // idle | dragging | uploading | completing | uploaded
  progress = 0,
  fileName = '',
  fileExt = 'PDF',
}) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)))
  const bx = 76 + (pct / 100) * 188 // moves smoothly from x=76 to x=264 inside 340px SVG
  const bulgeLeftPct = `${(bx / 340) * 100}%`
  const bulgePath = buildBulgePath(bx)

  return (
    <div className={`ub2-root stage-${stage}`} aria-live="polite">
      {(stage === 'idle' || stage === 'dragging') && (
        <MiniFileCard ext={fileExt} className="ub2-doc-float" />
      )}

      {stage === 'uploaded' && (
        <div className="ub2-bubbles" aria-hidden="true">
          <span className="ub2-b b1" />
          <span className="ub2-b b2" />
          <span className="ub2-b b3" />
        </div>
      )}

      {stage === 'uploading' ? (
        <div className="ub2-svg-stage">
          <span className="ub2-float-pct" style={{ left: bulgeLeftPct }}>
            {pct}%
          </span>

          <svg className="ub2-barbell-svg" viewBox="0 0 340 84" aria-hidden="true">
            <defs>
              <clipPath id="ub2-barbell-clip">
                <path d={bulgePath} />
              </clipPath>
            </defs>
            {/* White outer rim */}
            <path
              d={bulgePath}
              fill="#ffffff"
              stroke="#ffffff"
              strokeWidth="10"
              strokeLinejoin="round"
            />
            {/* Inner stone track */}
            <path d={bulgePath} fill="#eae8e1" />
            {/* Smooth green progress fill clipped to the bulge shape */}
            <g clipPath="url(#ub2-barbell-clip)">
              <rect
                x="0"
                y="0"
                width={`${(pct / 100) * 340}`}
                height="84"
                fill="#d1fae5"
              />
            </g>
          </svg>

          {/* Moving file card inside the bulge */}
          <div className="ub2-moving-doc" style={{ left: bulgeLeftPct }}>
            <MiniFileCard ext={fileExt} className="ub2-doc-inside" />
          </div>

          {/* Cloud icon on left + centered filename */}
          <div className="ub2-svg-overlay">
            <span className="ub2-barbell-icon">
              <CloudUploadIcon size={20} />
            </span>
            <span className="ub2-barbell-name">{fileName || 'Uploading…'}</span>
          </div>
        </div>
      ) : (
        <div className="ub2-shell">
          {stage === 'idle' && (
            <div className="ub2-split">
              <span className="ub2-cap-left">
                <CloudUploadIcon size={20} />
              </span>
              <span className="ub2-cap-right">Drop file to upload</span>
            </div>
          )}

          {stage === 'dragging' && (
            <div className="ub2-drag-pill">
              <span className="ub2-drag-bump" aria-hidden="true" />
              <span className="ub2-drag-left" />
              <span className="ub2-drag-right">Release to upload</span>
            </div>
          )}

          {stage === 'completing' && (
            <div className="ub2-green-cloud">
              <CloudUploadIcon size={24} />
            </div>
          )}

          {stage === 'uploaded' && (
            <div className="ub2-done-pill">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 6L9 17l-5-5" />
              </svg>
              <span>Uploaded</span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
