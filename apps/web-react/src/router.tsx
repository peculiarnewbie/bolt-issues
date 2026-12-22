import { parseKey } from "@bolt-issues/core/wire";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useState,
	type AnchorHTMLAttributes,
	type MouseEvent,
	type ReactNode,
} from "react";

export type LocationState = {
	pathname: string;
	search: string;
	hash: string;
	href: string;
};

export function parseLocation(url: string): LocationState {
	const parsed = new URL(url, "http://localhost");
	return {
		pathname: parsed.pathname || "/",
		search: parsed.search,
		hash: parsed.hash,
		href: parsed.pathname + parsed.search + parsed.hash,
	};
}

function readWindowLocation(): LocationState {
	if (typeof window === "undefined") return parseLocation("/");
	return {
		pathname: window.location.pathname || "/",
		search: window.location.search,
		hash: window.location.hash,
		href:
			window.location.pathname +
			window.location.search +
			window.location.hash,
	};
}

export type NavigateOptions = {
	replace?: boolean | undefined;
};

export type NavigateFn = (to: string, options?: NavigateOptions) => void;

type RouterContextValue = {
	location: LocationState;
	navigate: NavigateFn;
};

const RouterContext = createContext<RouterContextValue | null>(null);

export function RouterProvider(props: {
	children: ReactNode;
	initialUrl?: string | undefined;
}) {
	const [location, setLocation] = useState<LocationState>(() =>
		props.initialUrl
			? parseLocation(props.initialUrl)
			: readWindowLocation(),
	);

	useEffect(() => {
		if (props.initialUrl || typeof window === "undefined") return;
		const onPopState = () => setLocation(readWindowLocation());
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, [props.initialUrl]);

	const navigate = useCallback<NavigateFn>(
		(to, options) => {
			if (/^https?:\/\//.test(to)) {
				if (typeof window !== "undefined") window.location.assign(to);
				return;
			}
			const next = parseLocation(to);
			if (!props.initialUrl && typeof window !== "undefined") {
				if (options?.replace) {
					window.history.replaceState(null, "", next.href);
				} else if (next.href !== readWindowLocation().href) {
					window.history.pushState(null, "", next.href);
				}
			}
			setLocation(next);
		},
		[props.initialUrl],
	);

	const value = useMemo(() => ({ location, navigate }), [location, navigate]);

	return (
		<RouterContext.Provider value={value}>
			{props.children}
		</RouterContext.Provider>
	);
}

export function useLocation(): LocationState {
	const ctx = useContext(RouterContext);
	if (!ctx) throw new Error("useLocation must be used inside RouterProvider");
	return ctx.location;
}

export function useNavigate(): NavigateFn {
	const ctx = useContext(RouterContext);
	if (!ctx) throw new Error("useNavigate must be used inside RouterProvider");
	return ctx.navigate;
}

export function isActivePath(
	currentPathname: string,
	to: string,
	exact = false,
): boolean {
	const target = parseLocation(to).pathname.replace(/\/+$/, "") || "/";
	const current = currentPathname.replace(/\/+$/, "") || "/";
	if (exact) return current.toLowerCase() === target.toLowerCase();
	if (target === "/") return current === "/";
	return (
		current.toLowerCase() === target.toLowerCase() ||
		current.toLowerCase().startsWith(target.toLowerCase() + "/")
	);
}

export type LinkProps = Omit<
	AnchorHTMLAttributes<HTMLAnchorElement>,
	"href"
> & {
	to: string;
	replace?: boolean | undefined;
	activeExact?: boolean | undefined;
};

export function Link({
	to,
	replace,
	activeExact,
	onClick,
	target,
	...rest
}: LinkProps) {
	const location = useLocation();
	const navigate = useNavigate();
	const active = isActivePath(location.pathname, to, activeExact);

	function handleClick(event: MouseEvent<HTMLAnchorElement>) {
		onClick?.(event);
		if (
			event.defaultPrevented ||
			event.button !== 0 ||
			event.metaKey ||
			event.ctrlKey ||
			event.shiftKey ||
			event.altKey ||
			(target && target !== "_self")
		) {
			return;
		}
		event.preventDefault();
		navigate(to, { replace });
	}

	return (
		<a
			{...rest}
			href={to}
			target={target}
			data-status={active ? "active" : undefined}
			onClick={handleClick}
		/>
	);
}

export type AppRouteMatch =
	| { kind: "home" }
	| {
			kind: "sign-in";
			returnTo: string | undefined;
			error: string | undefined;
	  }
	| { kind: "tokens" }
	| { kind: "welcome" }
	| { kind: "docs"; topic: string | undefined }
	| { kind: "issue"; key: string; team: string; number: number }
	| { kind: "team"; team: string; labels: boolean }
	| { kind: "not-found" };

const TEAM_KEY = /^[A-Za-z][A-Za-z0-9]{0,9}$/;

export function matchAppRoute(
	pathname: string,
	search: string = "",
): AppRouteMatch {
	const clean = pathname.replace(/\/+$/, "") || "/";
	const params = new URLSearchParams(search);

	if (clean === "/") return { kind: "home" };
	if (clean === "/sign-in") {
		return {
			kind: "sign-in",
			returnTo: params.get("return") ?? undefined,
			error: params.get("error") ?? undefined,
		};
	}
	if (clean === "/tokens") return { kind: "tokens" };
	if (clean === "/welcome") return { kind: "welcome" };
	if (clean === "/docs") return { kind: "docs", topic: undefined };
	if (clean.startsWith("/docs/")) {
		return {
			kind: "docs",
			topic: decodeURIComponent(clean.slice("/docs/".length)),
		};
	}

	const parts = clean.slice(1).split("/").map(decodeURIComponent);
	if (parts.length === 2 && parts[0] === "issue") {
		const parsed = parseKey(parts[1] ?? "");
		if (!parsed) return { kind: "not-found" };
		return {
			kind: "issue",
			key: `${parsed.team}-${parsed.number}`,
			team: parsed.team,
			number: parsed.number,
		};
	}

	if (parts.length === 1 && TEAM_KEY.test(parts[0] ?? "")) {
		return {
			kind: "team",
			team: parts[0]!.toUpperCase(),
			labels: params.get("tab") === "labels",
		};
	}

	if (
		parts.length === 2 &&
		TEAM_KEY.test(parts[0] ?? "") &&
		parts[1] === "labels"
	) {
		return {
			kind: "team",
			team: parts[0]!.toUpperCase(),
			labels: true,
		};
	}

	return { kind: "not-found" };
}
