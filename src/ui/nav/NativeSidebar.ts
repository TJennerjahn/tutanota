import m from "mithril"
import { getNavigationMenuBg, theme } from "../theme"
import { lang, MaybeTranslation } from "../utils/LanguageViewModel"
import type { ClickHandler } from "../base/GuiUtils"
import { modal } from "../base/Modal"

type Action = { label: string; icon?: string; close: boolean; run: ClickHandler }
export type SidebarItem = {
	kind?: "heading" | "row" | "control"
	label: string
	subtitle?: string
	icon?: string
	iconColor?: string
	statusIcon?: string
	statusLabel?: string
	selected?: boolean
	disabled?: boolean
	badge?: number
	indent?: number
	previousRows?: number
	lastSibling?: boolean
	selectedPath?: boolean
	expanded?: boolean | null
	checked?: boolean
	bold?: boolean
	action?: Action
	leadingAction?: Action
	accessory?: Action
	contextAction?: Action
}
type SerializedAction = Omit<Action, "run"> & { id: string }
export type SidebarRow = Omit<SidebarItem, "action" | "leadingAction" | "accessory" | "contextAction"> & {
	id: string
	action?: SerializedAction
	leadingAction?: SerializedAction
	accessory?: SerializedAction
	contextAction?: SerializedAction
}
type Bridge = { update(state: unknown): void }
declare global {
	interface Window {
		tutaNativeSidebar?: Bridge
	}
}

/** Only actions in the current presentation may call back into application logic. */
export class NativeSidebarActions {
	private source: string | null = null
	private actions = new Map<string, ClickHandler>()
	replace(source: string | null, actions: Map<string, ClickHandler>) {
		this.source = source
		this.actions = actions
	}
	run(source: string, id: string, event: MouseEvent, anchor: HTMLElement): boolean {
		const action = source === this.source ? this.actions.get(id) : undefined
		if (!action) return false
		const result: unknown = action(event, anchor)
		// Match BaseButton's redraw after an asynchronous application action.
		if (result instanceof Promise) result.then(() => m.redraw())
		return true
	}
}

const entries = new WeakMap<Element, { id: string; item: SidebarItem }>()
let nextId = 0

export function sidebarAction(label: MaybeTranslation, icon: string | undefined, run: ClickHandler, close = true): Action {
	return { label: lang.getTranslationText(label), icon, run, close }
}

/** Semantic presentation from existing components, not scraped text or a second data model. */
export function nativeSidebarItem(item: SidebarItem) {
	if (typeof window === "undefined" || !window.tutaNativeSidebar) return {}
	const register = (vnode: { dom: Element }) => {
		vnode.dom.setAttribute("data-native-sidebar-item", "")
		const old = entries.get(vnode.dom)
		entries.set(vnode.dom, { id: old?.id ?? `item-${++nextId}`, item })
	}
	return { "data-native-sidebar-item": "", oncreate: register, onupdate: register }
}

/** Project registered components in visual order, excluding nested controls and collapsed groups. */
export function collectNativeSidebar(root: HTMLElement) {
	const actions = new Map<string, ClickHandler>()
	const rows: SidebarRow[] = []
	const rail: SidebarRow[] = []
	for (const element of root.querySelectorAll<HTMLElement>("[data-native-sidebar-item]")) {
		// A semantic row owns its nested NavButton/IconButtons; don't emit them twice.
		if (element.parentElement?.closest("[data-native-sidebar-item]")) continue
		if (element.closest('.expander-panel > div[style*="opacity: 0"]')) continue
		const entry = entries.get(element)
		if (!entry) continue
		const { action, leadingAction, accessory, contextAction, ...data } = entry.item
		const serialize = (action: Action | undefined, suffix: string): SerializedAction | undefined => {
			if (!action || data.disabled) return undefined
			const id = `${entry.id}:${suffix}`
			actions.set(id, action.run)
			const { run, ...rest } = action
			return { ...rest, id }
		}
		const row = {
			...data,
			id: entry.id,
			action: serialize(action, "tap"),
			leadingAction: serialize(leadingAction, "leading"),
			accessory: serialize(accessory, "accessory"),
			contextAction: serialize(contextAction, "context"),
		}
		if (element.closest("drawer-menu")) rail.push(row)
		else rows.push(row)
	}
	return { rows, rail, actions }
}

class NativeSidebar {
	private owner: object | null = null
	private root: HTMLElement | null = null
	private source = ""
	private lastSent = ""
	private gestureEnabled = false
	private scheduled = false
	private readonly actions = new NativeSidebarActions()
	private anchor: HTMLElement | null = null

	constructor(private readonly bridge: Bridge) {
		window.addEventListener("tuta-native-sidebar-action", (event) => {
			const detail = (event as CustomEvent).detail
			if (!detail || typeof detail.source !== "string" || typeof detail.id !== "string" || modal.visible || modal.components.length > 0) return
			const rect = detail.rect
			if (!Array.isArray(rect) || rect.length !== 4 || !rect.every((n: unknown) => typeof n === "number" && Number.isFinite(n))) return
			// Existing web dropdowns need an on-screen anchor even though their native button
			// is outside the DOM. Keep this inert anchor alive for asynchronous dropdown loading.
			this.anchor?.remove()
			const anchor = document.createElement("button")
			anchor.tabIndex = -1
			anchor.setAttribute("aria-hidden", "true")
			Object.assign(anchor.style, {
				position: "fixed",
				opacity: "0",
				pointerEvents: "none",
				left: `${rect[0]}px`,
				top: `${rect[1]}px`,
				width: `${rect[2]}px`,
				height: `${rect[3]}px`,
			})
			document.body.append(anchor)
			this.anchor = anchor
			anchor.addEventListener(
				"click",
				(e) => {
					this.actions.run(detail.source, detail.id, e, anchor)
					m.redraw()
				},
				{ once: true },
			)
			anchor.dispatchEvent(new MouseEvent("click", { clientX: rect[0] + rect[2] / 2, clientY: rect[1] + rect[3] / 2 }))
		})
	}

	update(owner: object, root: HTMLElement, gestureEnabled: boolean) {
		if (root !== this.root) {
			this.root = root
			this.source = `sidebar-${++nextId}`
			this.lastSent = ""
		}
		this.owner = owner
		this.gestureEnabled = gestureEnabled
		if (!this.scheduled) {
			this.scheduled = true
			requestAnimationFrame(() => {
				this.scheduled = false
				this.publish()
			})
		}
	}

	remove(owner: object) {
		if (owner !== this.owner) return
		this.owner = null
		this.root = null
		this.anchor?.remove()
		this.anchor = null
		this.actions.replace(null, new Map())
		this.bridge.update({ type: "reset" })
	}

	owns(owner: object): boolean {
		return this.owner === owner && this.root?.isConnected === true
	}

	open(owner: object): boolean {
		if (owner !== this.owner || !this.root || modal.visible || modal.components.length > 0) return false
		this.publish()
		this.bridge.update({ type: "open", source: this.source })
		return true
	}

	private publish() {
		if (!this.root?.isConnected) return
		const { rows, rail, actions } = collectNativeSidebar(this.root)
		this.actions.replace(this.source, actions)
		const state = {
			type: "presentation",
			source: this.source,
			available: !modal.visible && modal.components.length === 0,
			gestureEnabled: this.gestureEnabled,
			rows,
			rail,
			closeLabel: lang.get("close_alt"),
			colors: {
				background: theme.surface_container,
				rail: getNavigationMenuBg(),
				text: theme.on_surface,
				secondary: theme.on_surface_variant,
				selected: theme.state_bg_hover,
				primary: theme.primary,
				onPrimary: theme.on_primary,
				outline: theme.outline,
			},
		}
		const encoded = JSON.stringify(state)
		if (encoded !== this.lastSent) {
			this.lastSent = encoded
			this.bridge.update(state)
		}
	}
}

let sidebar: NativeSidebar | null = null
export function getNativeSidebar(): NativeSidebar | null {
	if (typeof window === "undefined" || !window.tutaNativeSidebar) return null
	return (sidebar ??= new NativeSidebar(window.tutaNativeSidebar))
}
