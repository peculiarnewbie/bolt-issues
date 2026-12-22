type Stored = {
	bytes: Uint8Array<ArrayBuffer>;
	contentType: string | undefined;
};
type Body = ReadableStream | Uint8Array<ArrayBuffer> | ArrayBuffer | string;

const read = async (body: Body) =>
	new Uint8Array(await new Response(body).arrayBuffer());

/** The part of an R2 bucket that media and apps use, in memory. */
export class MockR2 {
	readonly objects = new Map<string, Stored>();
	readonly uploads = new Map<
		string,
		{ key: string; parts: Map<number, Uint8Array<ArrayBuffer>> }
	>();
	/** How often stored bytes were asked for. */
	reads = 0;

	#object(key: string, stored: Stored) {
		return { key, size: stored.bytes.length };
	}

	async put(
		key: string,
		body: Body,
		options?: { httpMetadata?: { contentType?: string } },
	) {
		const stored = {
			bytes: await read(body),
			contentType: options?.httpMetadata?.contentType,
		};
		this.objects.set(key, stored);
		return this.#object(key, stored);
	}

	async head(key: string) {
		const stored = this.objects.get(key);
		return stored ? this.#object(key, stored) : null;
	}

	async get(
		key: string,
		options?: { range?: { offset: number; length: number } },
	) {
		this.reads++;
		const stored = this.objects.get(key);
		if (!stored) return null;
		const { offset, length } = options?.range ?? {
			offset: 0,
			length: stored.bytes.length,
		};
		const response = new Response(
			stored.bytes.slice(offset, offset + length),
		);
		return {
			...this.#object(key, stored),
			body: response.body,
			json: () => response.json(),
		};
	}

	async delete(keys: string | string[]) {
		for (const key of [keys].flat()) this.objects.delete(key);
	}

	async createMultipartUpload(key: string) {
		const uploadId = crypto.randomUUID();
		this.uploads.set(uploadId, { key, parts: new Map() });
		return { key, uploadId };
	}

	resumeMultipartUpload(key: string, uploadId: string) {
		const open = () => {
			const upload = this.uploads.get(uploadId);
			if (upload?.key !== key)
				throw new Error("The upload does not exist. (10024)");
			return upload;
		};
		const etag = (part: Uint8Array) => `${part.length}-${part[0] ?? ""}`;
		return {
			uploadPart: async (partNumber: number, body: Body) => {
				const bytes = await read(body);
				open().parts.set(partNumber, bytes);
				return { partNumber, etag: etag(bytes) };
			},
			complete: async (parts: { partNumber: number; etag: string }[]) => {
				const upload = open();
				const chunks = parts.map((part, index) => {
					const bytes = upload.parts.get(part.partNumber);
					if (!bytes || etag(bytes) !== part.etag)
						throw new Error("One or more parts not found. (10025)");
					// R2 counts a small part as the last one.
					if (
						index < parts.length - 1 &&
						bytes.length < 5 * 1024 * 1024
					)
						throw new Error(
							"Your proposed upload is smaller than the minimum allowed object size. (10011)",
						);
					return bytes;
				});
				const stored = {
					bytes: new Uint8Array(await new Blob(chunks).arrayBuffer()),
					contentType: undefined,
				};
				this.objects.set(key, stored);
				this.uploads.delete(uploadId);
				return this.#object(key, stored);
			},
			abort: async () => {
				open();
				this.uploads.delete(uploadId);
			},
		};
	}

	/** As the binding's type, for code under test. */
	get binding(): R2Bucket {
		return this as unknown as R2Bucket;
	}
}
