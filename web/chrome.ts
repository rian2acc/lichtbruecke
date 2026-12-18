import { esc, state } from './state'

function brandMark(): string {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="6" cy="16" r="3.2" fill="currentColor"/><circle cx="26" cy="16" r="3.2" fill="currentColor"/><path d="M10 11h12M10 16h12M10 21h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

export function iconFile(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 3h11l6 6v20H8z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M19 3v6h6M12 16h9M12 21h9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

export function header(): string {
  return `<header class="topbar">
    <button class="brand" type="button" data-action="home" aria-label="Zur Startseite">
      ${brandMark()}
      <span class="brand-word">Licht<span>brücke</span></span>
    </button>
    <div class="top-actions">
      <button id="install-btn" class="install-btn" type="button" hidden>Installieren</button>
      <span class="offline-badge"><i></i> offline-fähig</span>
    </div>
  </header>`
}

export function banner(): string {
  if (state.error) return `<div class="banner error" role="alert">${esc(state.error)}</div>`
  if (state.notice) return `<div class="banner notice">${esc(state.notice)}</div>`
  return ''
}
