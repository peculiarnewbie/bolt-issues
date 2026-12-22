import type { ArtifactsClientConfig } from "@cloudflare/artifacts";
import { ArtifactsProvider } from "@cloudflare/artifacts/react";
import { createContext, useContext, type ReactNode } from "react";
import { defaultGitApi, type GitApiClient } from "./api";

export const ARTIFACTS_BASE_URL = "/api/artifacts";
export const ARTIFACTS_NAMESPACE = "default";

const GitApiContext = createContext<GitApiClient>(defaultGitApi);

export function useGitApi(): GitApiClient {
	return useContext(GitApiContext);
}

export type GitProviderProps = {
	sessionKey: string | number | null;
	namespace?: string | undefined;
	/** Optional client config (e.g. a mock transport in tests). */
	artifactsConfig?: ArtifactsClientConfig | undefined;
	/** Optional custom Git API client (for tests). */
	gitApi?: GitApiClient | undefined;
	children: ReactNode;
};

/**
 * Provides `@cloudflare/artifacts/react` (`ArtifactsProvider`) talking to our
 * authenticated `/api/artifacts` proxy under namespace `"default"`, plus the
 * typed `/api/v1/repos/...` Git API client.
 */
export function GitProvider(props: GitProviderProps) {
	const namespace = props.namespace ?? ARTIFACTS_NAMESPACE;
	const apiClient = props.gitApi ?? defaultGitApi;

	const content = (
		<GitApiContext.Provider value={apiClient}>
			{props.children}
		</GitApiContext.Provider>
	);

	if (props.artifactsConfig) {
		return (
			<ArtifactsProvider
				config={props.artifactsConfig}
				namespace={namespace}
				sessionKey={props.sessionKey}
			>
				{content}
			</ArtifactsProvider>
		);
	}

	return (
		<ArtifactsProvider
			baseUrl={ARTIFACTS_BASE_URL}
			namespace={namespace}
			sessionKey={props.sessionKey}
		>
			{content}
		</ArtifactsProvider>
	);
}
