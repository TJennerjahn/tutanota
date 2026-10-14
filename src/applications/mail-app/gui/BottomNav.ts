import m, { Children, Component, Vnode, VnodeDOM } from "mithril"
import { NavButton } from "../../../ui/base/NavButton.js"
import { font_size } from "../../../ui/size"
import { CALENDAR_PREFIX, CONTACTS_PREFIX, DRIVE_PREFIX, MAIL_PREFIX, SEARCH_PREFIX, throttleRoute } from "../../../ui/utils/RouteChange"
import { FeatureType } from "../../../platform-kit/app-env"
import { locator } from "../../common/api/main/CommonLocator.js"
import { isDriveEnabled } from "../../common/misc/DriveUtils"
import { Icons } from "../../../ui/base/icons/Icons"
import { getNativeTabBar, NativeTab } from "./NativeTabBar"
import { lang } from "../../../ui/utils/LanguageViewModel"
import { modal } from "../../../ui/base/Modal"

type Attrs = void
const fontSize = font_size.small

function getHrefForSearch(): string {
	const route = m.route.get()
	if (route.startsWith(SEARCH_PREFIX)) {
		return route
	} else if (route.startsWith(CONTACTS_PREFIX)) {
		return "/search/contact"
	} else if (route.startsWith(CALENDAR_PREFIX)) {
		return "/search/calendar"
	} else if (route.startsWith(DRIVE_PREFIX)) {
		return "/search/drive"
	} else {
		return "/search/mail"
	}
}

export class BottomNav implements Component<Attrs> {
	private readonly nativeTabBar = getNativeTabBar()
	private readonly routeTo = throttleRoute()

	oncreate(vnode: VnodeDOM<Attrs>) {
		this.updateNativeBar(vnode)
	}

	onupdate(vnode: VnodeDOM<Attrs>) {
		this.updateNativeBar(vnode)
	}

	onremove() {
		this.nativeTabBar?.remove(this)
	}

	private updateNativeBar(vnode: VnodeDOM<Attrs>) {
		if (!this.nativeTabBar) return
		const internal = locator.logins.isInternalUserLoggedIn()
		const tabs: NativeTab[] = [{ id: "mail", title: lang.get("emails_label") }]
		if (internal && !locator.logins.isEnabled(FeatureType.DisableContacts)) tabs.push({ id: "contacts", title: lang.get("contacts_label") })
		if (internal && !locator.logins.isEnabled(FeatureType.DisableCalendar)) tabs.push({ id: "calendar", title: lang.get("calendar_label") })
		if (isDriveEnabled(locator.logins)) tabs.push({ id: "drive", title: lang.get("driveView_action") })
		if (internal) tabs.push({ id: "search", title: lang.get("search_label") })
		const routes: Record<string, string> = {
			mail: MAIL_PREFIX,
			contacts: CONTACTS_PREFIX,
			calendar: CALENDAR_PREFIX,
			drive: DRIVE_PREFIX,
			search: SEARCH_PREFIX,
		}
		const selected = tabs.find((tab) => m.route.get().startsWith(routes[tab.id]))?.id ?? null
		// Native controls must not sit above a web dialog or the folder/settings drawer.
		const visible = !modal.visible && modal.components.length === 0 && !(vnode.dom as HTMLElement).closest("[inert]")
		this.nativeTabBar.update(this, { visible, tabs, selected }, (id) => {
			this.routeTo(id === "search" ? getHrefForSearch() : routes[id])
		})
	}

	view(vnode: Vnode<Attrs>): Children {
		if (this.nativeTabBar) {
			return m(".native-tab-bar-anchor", {
				"aria-hidden": "true",
				hidden: true,
			})
		}
		// Using bottom-nav class too to match it inside media queries like @print, otherwise it's not matched
		return m("nav.bottom-nav.flex.items-center.z1.gap-4.plr-4", [
			m(NavButton, {
				label: "emails_label",
				icon: () => Icons.MailFilled,
				href: MAIL_PREFIX,
				vertical: true,
				fontSize,
			}),
			locator.logins.isInternalUserLoggedIn()
				? m(NavButton, {
						label: "search_label",
						icon: () => Icons.Search,
						href: () => getHrefForSearch(),
						isSelectedPrefix: SEARCH_PREFIX,
						vertical: true,
						fontSize,
					})
				: null,
			locator.logins.isInternalUserLoggedIn() && !locator.logins.isEnabled(FeatureType.DisableContacts)
				? m(NavButton, {
						label: "contacts_label",
						icon: () => Icons.PeopleFilled,
						href: () => CONTACTS_PREFIX,
						isSelectedPrefix: CONTACTS_PREFIX,
						vertical: true,
						fontSize,
					})
				: null,
			locator.logins.isInternalUserLoggedIn() && !locator.logins.isEnabled(FeatureType.DisableCalendar)
				? m(NavButton, {
						label: "calendar_label",
						icon: () => Icons.CalendarFilled,
						href: CALENDAR_PREFIX,
						vertical: true,
						fontSize,
					})
				: null,
			isDriveEnabled(locator.logins)
				? m(NavButton, {
						label: "driveView_action",
						icon: () => Icons.DriveFilled,
						href: DRIVE_PREFIX,
						vertical: true,
						fontSize,
					})
				: null,
		])
	}
}
