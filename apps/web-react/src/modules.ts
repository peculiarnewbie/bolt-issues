import type { Me, Meta } from "@bolt-issues/client/api";
import type { ReactNode } from "react";
import type { IconName } from "./components/chrome";
import type { NavigateFn } from "./router";

export type ModuleNavItem = {
	readonly id: string;
	/** Module name reported by `/api/v1/meta` (for example `"git"`). */
	readonly module: string;
	readonly label: string;
	readonly to: string;
	readonly icon: IconName;
	readonly permission?: string | undefined;
	readonly activeExact?: boolean | undefined;
	readonly match?: ((pathname: string) => boolean) | undefined;
};

export type ModuleRouteContext = {
	readonly me: Me;
	readonly meta: Meta;
	readonly pathname: string;
	readonly search: URLSearchParams;
	readonly params: Record<string, string>;
	readonly navigate: NavigateFn;
};

export type ModuleRoute = {
	readonly id: string;
	/** Module name reported by `/api/v1/meta` (for example `"git"`). */
	readonly module: string;
	readonly match: (
		pathname: string,
		search: URLSearchParams,
	) => Record<string, string> | null;
	readonly render: (ctx: ModuleRouteContext) => ReactNode;
};

export type ModuleExtension = {
	readonly module: string;
	readonly navItems?: readonly ModuleNavItem[];
	readonly routes?: readonly ModuleRoute[];
};

/**
 * Extension point for optional modules (such as Git/Artifacts in Step 4).
 * Register module nav links and routes here so the sidebar and router activate
 * them automatically whenever `/api/v1/meta` includes the module name.
 */
export const moduleNavItems: ModuleNavItem[] = [];
export const moduleRoutes: ModuleRoute[] = [];

export function registerModuleExtension(extension: ModuleExtension): void {
	if (extension.navItems) {
		for (const item of extension.navItems) {
			if (!moduleNavItems.some((existing) => existing.id === item.id)) {
				moduleNavItems.push(item);
			}
		}
	}
	if (extension.routes) {
		for (const route of extension.routes) {
			if (!moduleRoutes.some((existing) => existing.id === route.id)) {
				moduleRoutes.push(route);
			}
		}
	}
}

export function isModuleEnabled(meta: Meta | null, name: string): boolean {
	return !!meta?.modules.includes(name);
}

export function getEnabledModuleNavItems(
	meta: Meta | null,
	me: Me | null,
): ModuleNavItem[] {
	if (!meta || !me) return [];
	return moduleNavItems.filter(
		(item) =>
			isModuleEnabled(meta, item.module) &&
			(!item.permission || me.permissions.includes(item.permission)),
	);
}

export function matchEnabledModuleRoute(
	meta: Meta | null,
	pathname: string,
	search: string,
): { route: ModuleRoute; params: Record<string, string> } | null {
	if (!meta) return null;
	const params = new URLSearchParams(search);
	for (const route of moduleRoutes) {
		if (!isModuleEnabled(meta, route.module)) continue;
		const matched = route.match(pathname, params);
		if (matched) return { route, params: matched };
	}
	return null;
}

/**
 * Whether the path is a module's in some deployment. `/apps` could be a team
 * too, so it can't be routed before `/api/v1/meta` says what's on.
 */
export const isModulePath = (pathname: string, search: string): boolean =>
	moduleRoutes.some((route) =>
		route.match(pathname, new URLSearchParams(search)),
	);
