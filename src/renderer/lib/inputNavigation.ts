import { pickSpatialTarget, stickDirection, type NavDirection } from '@shared/spatialNav'

const FOCUSABLE =
  'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]'

/** Standard Gamepad mapping button indexes. */
const BTN = { A: 0, B: 1, LB: 4, RB: 5, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 } as const

const REPEAT_FIRST_MS = 380
const REPEAT_MS = 110
const SCROLL_SPEED = 18

type Mode = 'mouse' | 'touch' | 'gamepad' | 'keyboard'

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none'
}

function isDisabled(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true'
}

/** Top-most modal limits navigation (focus trap); otherwise the whole document. */
function activeScope(): HTMLElement {
  const modals = document.querySelectorAll<HTMLElement>('.modal-backdrop')
  return modals.length > 0 ? modals[modals.length - 1] : document.body
}

function focusablesIn(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !isDisabled(el) && isVisible(el) && !el.closest('.titlebar')
  )
}

function isTextEntry(el: Element | null): boolean {
  if (!el) return false
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) {
    return !['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'].includes(el.type)
  }
  return false
}

function setNativeValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto =
    el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(
    new Event(el instanceof HTMLInputElement ? 'input' : 'change', { bubbles: true })
  )
}

/** Left/Right on a slider or <select> changes its value instead of moving focus. */
function adjustValue(el: Element | null, direction: NavDirection): boolean {
  if (direction !== 'left' && direction !== 'right') return false
  const delta = direction === 'right' ? 1 : -1
  if (el instanceof HTMLInputElement && el.type === 'range') {
    const step = Number(el.step) || 1
    const next = Math.min(Number(el.max), Math.max(Number(el.min), Number(el.value) + delta * step))
    setNativeValue(el, String(next))
    return true
  }
  if (el instanceof HTMLSelectElement) {
    const next = Math.min(el.options.length - 1, Math.max(0, el.selectedIndex + delta))
    if (next !== el.selectedIndex) setNativeValue(el, el.options[next].value)
    return true
  }
  return false
}

function focusElement(el: HTMLElement): void {
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function moveFocus(direction: NavDirection): void {
  const scope = activeScope()
  const items = focusablesIn(scope)
  if (items.length === 0) return
  const current = document.activeElement as HTMLElement | null
  if (!current || !scope.contains(current) || !items.includes(current)) {
    focusElement(items[0])
    return
  }
  if (adjustValue(current, direction)) return
  const index = pickSpatialTarget(
    current.getBoundingClientRect(),
    items.map((el) => el.getBoundingClientRect()),
    direction
  )
  if (index >= 0) {
    focusElement(items[index])
  } else if (direction === 'up' || direction === 'down') {
    // Nothing focusable further along: let the page scroll instead.
    scrollableAncestor(current).scrollBy({ top: direction === 'down' ? 120 : -120 })
  }
}

function scrollableAncestor(el: HTMLElement | null): HTMLElement {
  let node: HTMLElement | null = el
  while (node && node !== document.body) {
    const style = getComputedStyle(node)
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) return node
    node = node.parentElement
  }
  return (document.querySelector('.content') as HTMLElement | null) ?? document.documentElement
}

function activate(): void {
  const el = document.activeElement as HTMLElement | null
  if (!el || el === document.body) return
  el.click()
}

function goBack(): void {
  const modals = document.querySelectorAll<HTMLElement>('.modal-backdrop')
  if (modals.length > 0) {
    const top = modals[modals.length - 1]
    const closeBtn = top.querySelector<HTMLElement>('[data-modal-close], .modal-close')
    if (closeBtn) {
      closeBtn.click()
      return
    }
    // Backdrop onClick closes most modals; inner panel stops propagation so hit the backdrop itself.
    top.click()
    // Modals without a backdrop handler (e.g. skin preview) listen for Escape instead.
    requestAnimationFrame(() => {
      if (top.isConnected) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      }
    })
    return
  }
  const navButtons = document.querySelectorAll<HTMLElement>('.nav button')
  const active = document.querySelector('.nav button.active')
  if (navButtons.length > 0 && active !== navButtons[0]) navButtons[0].click()
}

function switchTab(delta: 1 | -1): void {
  if (document.querySelector('.modal-backdrop')) return
  const buttons = Array.from(document.querySelectorAll<HTMLElement>('.nav button'))
  if (buttons.length === 0) return
  const current = buttons.findIndex((b) => b.classList.contains('active'))
  const next = (current + delta + buttons.length) % buttons.length
  buttons[next].click()
  buttons[next].focus({ preventScroll: true })
}

function setMode(mode: Mode): void {
  const cls = document.documentElement.classList
  for (const m of ['mouse', 'touch', 'gamepad', 'keyboard'] as Mode[]) {
    cls.toggle(`input-${m}`, m === mode)
  }
}

/**
 * Wire up gamepad (D-pad / left stick = move, A = activate, B = back, LB/RB = tabs,
 * right stick = scroll), arrow-key spatial navigation and input-mode CSS classes.
 * Returns a cleanup function.
 */
export function installInputNavigation(): () => void {
  setMode('mouse')
  let raf = 0
  let heldDir: NavDirection | null = null
  let nextRepeatAt = 0
  const prevButtons = new Map<number, boolean[]>()

  const onMouse = (): void => setMode('mouse')
  const onTouch = (): void => setMode('touch')
  const onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || e.pointerType === 'pen') setMode('touch')
    else setMode('mouse')
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const map: Record<string, NavDirection> = {
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right'
    }
    const dir = map[e.key]
    if (!dir) {
      if (e.key === 'Tab') setMode('keyboard')
      return
    }
    const target = document.activeElement
    if (isTextEntry(target)) return
    if (target instanceof HTMLSelectElement && (dir === 'up' || dir === 'down')) return
    if (target instanceof HTMLInputElement && target.type === 'range') {
      // Native slider already handles left/right (and up/down).
      if (dir === 'left' || dir === 'right') return
    }
    e.preventDefault()
    setMode('keyboard')
    moveFocus(dir)
  }

  const onGamepadFrame = (now: number): void => {
    raf = requestAnimationFrame(onGamepadFrame)
    const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()) : []
    let dir: NavDirection | null = null
    let activity = false

    for (const pad of pads) {
      if (!pad || !pad.connected) continue
      const prev = prevButtons.get(pad.index) ?? []
      const pressed = pad.buttons.map((b) => b.pressed)
      const edge = (i: number): boolean => Boolean(pressed[i]) && !prev[i]

      if (pressed[BTN.UP]) dir = 'up'
      else if (pressed[BTN.DOWN]) dir = 'down'
      else if (pressed[BTN.LEFT]) dir = 'left'
      else if (pressed[BTN.RIGHT]) dir = 'right'
      else dir = stickDirection(pad.axes[0] ?? 0, pad.axes[1] ?? 0) ?? dir

      const ry = pad.axes[3] ?? 0
      if (Math.abs(ry) > 0.25) {
        scrollableAncestor(document.activeElement as HTMLElement | null).scrollBy({
          top: ry * SCROLL_SPEED
        })
        activity = true
      }

      if (edge(BTN.A)) {
        setMode('gamepad')
        if (document.activeElement === document.body) moveFocus('down')
        else activate()
        activity = true
      }
      if (edge(BTN.B)) {
        goBack()
        activity = true
      }
      if (edge(BTN.LB)) {
        switchTab(-1)
        activity = true
      }
      if (edge(BTN.RB)) {
        switchTab(1)
        activity = true
      }
      prevButtons.set(pad.index, pressed)
    }

    if (dir) {
      activity = true
      if (dir !== heldDir) {
        heldDir = dir
        nextRepeatAt = now + REPEAT_FIRST_MS
        setMode('gamepad')
        moveFocus(dir)
      } else if (now >= nextRepeatAt) {
        nextRepeatAt = now + REPEAT_MS
        moveFocus(dir)
      }
    } else {
      heldDir = null
    }

    if (activity) setMode('gamepad')

    // Keep focus inside a freshly opened modal.
    if (document.documentElement.classList.contains('input-gamepad')) {
      const scope = activeScope()
      if (scope !== document.body && !scope.contains(document.activeElement)) {
        const first = focusablesIn(scope)[0]
        if (first) focusElement(first)
      }
    }
  }

  window.addEventListener('mousemove', onMouse, { passive: true })
  window.addEventListener('touchstart', onTouch, { passive: true })
  window.addEventListener('pointerdown', onPointerDown, { passive: true })
  window.addEventListener('keydown', onKeyDown)
  raf = requestAnimationFrame(onGamepadFrame)

  return () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('mousemove', onMouse)
    window.removeEventListener('touchstart', onTouch)
    window.removeEventListener('pointerdown', onPointerDown)
    window.removeEventListener('keydown', onKeyDown)
  }
}
