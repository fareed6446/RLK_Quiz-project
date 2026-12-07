import { useEffect, useMemo, useRef, useState } from 'react'
import { Icon } from './Icons'

// Searchable multi-select dropdown. `value` is an array; an empty array means "all".
export function MultiSelect({ label, options = [], value = [], onChange, allLabel, format = option => option, disabled = false, disabledHint = '' }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false)
    }
    const onKey = event => event.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase()
    return term ? options.filter(option => String(format(option)).toLowerCase().includes(term)) : options
  }, [options, query, format])

  const isSelected = option => value.includes(option)
  const toggle = option => onChange(isSelected(option) ? value.filter(item => item !== option) : [...value, option])
  const summary = !value.length ? allLabel || `All ${label.toLowerCase()}` : value.length === 1 ? format(value[0]) : `${value.length} ${label.toLowerCase()}`

  return (
    <div className={`ms ${open ? 'is-open' : ''} ${disabled ? 'is-disabled' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className={`ms__button ${value.length ? 'has-value' : ''}`}
        onClick={() => !disabled && setOpen(o => !o)}
        disabled={disabled}
        title={disabled ? disabledHint : summary}
        aria-expanded={open}
      >
        <span className="ms__label">{label}</span>
        <span className="ms__summary">{disabled && disabledHint ? disabledHint : summary}</span>
        <Icon name="chevronDown" size={15} />
      </button>
      {open && (
        <div className="ms__pop" role="listbox" aria-multiselectable="true">
          {options.length > 7 && (
            <div className="ms__search">
              <Icon name="search" size={14} />
              <input autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${label.toLowerCase()}…`} />
            </div>
          )}
          <div className="ms__actions">
            <button type="button" onClick={() => onChange([...new Set([...value, ...filtered])])} disabled={!filtered.length}>
              Select {query ? 'shown' : 'all'}
            </button>
            <button type="button" onClick={() => onChange([])} disabled={!value.length}>
              Clear
            </button>
          </div>
          <div className="ms__list">
            {!filtered.length && <p className="ms__empty">No matches</p>}
            {filtered.map(option => (
              <label key={option} className={`ms__option ${isSelected(option) ? 'is-selected' : ''}`}>
                <input type="checkbox" checked={isSelected(option)} onChange={() => toggle(option)} />
                <span>{format(option)}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// Removable chips for the current selections (shown under a filter bar).
export function SelectionChips({ groups, onClearAll }) {
  const active = groups.filter(group => group.value.length)
  if (!active.length) return null
  return (
    <div className="ms-chips">
      {active.flatMap(group =>
        group.value.map(item => (
          <span className="ms-chip" key={`${group.label}-${item}`}>
            <small>{group.label}:</small> {group.format ? group.format(item) : item}
            <button type="button" aria-label={`Remove ${item}`} onClick={() => group.onChange(group.value.filter(value => value !== item))}>
              ×
            </button>
          </span>
        )),
      )}
      {onClearAll && (
        <button type="button" className="link-btn ms-chips__clear" onClick={onClearAll}>
          Clear all
        </button>
      )}
    </div>
  )
}
