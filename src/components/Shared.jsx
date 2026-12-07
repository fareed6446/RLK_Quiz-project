import { useState } from 'react'
import { Icon } from './Icons'

// Used on the student join / quiz pages.
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-crest">
        <img src="/brand/rlk-logo-gold.png" alt="RLK Group logo" />
      </span>
      <span className="brand-copy">
        <span>RLKG Exams</span>
        <small>Rashid Latif Khan Group</small>
      </span>
    </div>
  )
}

export function Button({ children, className = 'primary', ...props }) {
  return (
    <button type="button" className={`button ${className}`} {...props}>
      {children}
    </button>
  )
}

export function NumberStepper({ value, setValue, min = 0 }) {
  return (
    <div className="stepper-control">
      <button
        type="button"
        aria-label="Decrease"
        onClick={() => setValue(Math.max(min, value - 1))}
      >
        <Icon name="minus" size={14} />
      </button>
      <b>{value}</b>
      <button
        type="button"
        aria-label="Increase"
        onClick={() => setValue(value + 1)}
      >
        <Icon name="plus" size={14} />
      </button>
    </div>
  )
}

export function CopyButton({ text, label = 'Copy link', className = 'secondary', size = 15 }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard?.writeText(text)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <Button className={className} onClick={handleCopy}>
      <Icon name={copied ? 'check' : 'copy'} size={size} />
      {copied ? 'Copied!' : label}
    </Button>
  )
}
