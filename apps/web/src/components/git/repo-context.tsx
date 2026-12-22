import {
	createContext,
	createEffect,
	createSignal,
	useContext,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import { detailOf, gitApi, type RepoOverview } from "../../git-api";
import { me } from "../../session";

export type RepoContextValue = {
	repo: () => string;
	overview: () => RepoOverview | null;
	loading: () => boolean;
	error: () => string | null;
	refreshOverview: () => Promise<void>;
	canWrite: () => boolean;
	canAdmin: () => boolean;
};

const RepoContext = createContext<RepoContextValue>();

// Lightweight per-session cache so tab switches are instant.
const overviewCache = new Map<string, RepoOverview>();

export function RepoProvider(props: { repo: string; children: JSX.Element }) {
	const [overview, setOverview] = createSignal<RepoOverview | null>(
		overviewCache.get(props.repo) ?? null,
	);
	const [loading, setLoading] = createSignal(!overviewCache.has(props.repo));
	const [error, setError] = createSignal<string | null>(null);
	let requestId = 0;

	const fetchOverview = async (repoName: string, showSpinner: boolean) => {
		const id = ++requestId;
		if (showSpinner) setLoading(true);
		setError(null);
		try {
			const { data, error: err } = await gitApi.getRepo(repoName);
			if (id !== requestId) return;
			if (data) {
				overviewCache.set(repoName, data);
				setOverview(data);
				setError(null);
			} else {
				setOverview(null);
				setError(detailOf(err));
			}
		} catch (cause) {
			if (id !== requestId) return;
			setError(
				cause instanceof Error
					? cause.message
					: "Could not load repository.",
			);
		} finally {
			if (id === requestId) setLoading(false);
		}
	};

	createEffect(
		() => props.repo,
		(repoName) => {
			const cached = overviewCache.get(repoName) ?? null;
			setOverview(cached);
			void fetchOverview(repoName, !cached);
		},
	);

	const value: RepoContextValue = {
		repo: () => props.repo,
		overview,
		loading,
		error,
		refreshOverview: () => fetchOverview(props.repo, false),
		canWrite: () => {
			const role = overview()?.access;
			return (
				role === "maintainer" ||
				role === "writer" ||
				!!me()?.permissions.includes("repos.write")
			);
		},
		canAdmin: () =>
			overview()?.access === "maintainer" ||
			!!me()?.permissions.includes("repos.admin"),
	};

	return <RepoContext value={value}>{props.children}</RepoContext>;
}

export function useRepoContext(): RepoContextValue {
	const ctx = useContext(RepoContext);
	if (!ctx) {
		throw new Error("useRepoContext must be used inside RepoProvider.");
	}
	return ctx;
}
