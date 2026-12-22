import {
	useEffect,
	useId,
	useRef,
	useState,
	type AnchorHTMLAttributes,
	type ButtonHTMLAttributes,
	type CSSProperties,
	type HTMLAttributes,
	type InputHTMLAttributes,
	type MouseEvent,
	type ReactNode,
	type Ref,
	type TextareaHTMLAttributes,
} from "react";

function cx(...values: (string | false | null | undefined)[]): string {
	return values.filter(Boolean).join(" ");
}

function ids(
	...values: (string | false | null | undefined)[]
): string | undefined {
	const joined = values.filter(Boolean).join(" ");
	return joined || undefined;
}

export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

export function Spinner(props: {
	size?: number | string | undefined;
	label?: string | undefined;
	className?: string | undefined;
	style?: CSSProperties | undefined;
}) {
	const size =
		typeof props.size === "number"
			? `${props.size}px`
			: (props.size ?? "20px");
	return (
		<span
			className={cx("ui-spinner", props.className)}
			style={{ width: size, height: size, ...props.style }}
			role={props.label ? "status" : undefined}
			aria-label={props.label}
			aria-hidden={props.label ? undefined : true}
		/>
	);
}

type ButtonAppearance = {
	variant?: "primary" | "secondary" | "ghost" | "danger" | undefined;
	size?: "small" | "medium" | "large" | undefined;
};

function buttonClass(
	appearance: ButtonAppearance,
	disabled: boolean,
	busy: boolean,
	className?: string,
) {
	return cx(
		"ui-button",
		appearance.size === "small" && "ui-button-small",
		appearance.size === "large" && "ui-button-large",
		appearance.variant === "primary" && "ui-button-primary",
		appearance.variant === "ghost" && "ui-button-ghost",
		appearance.variant === "danger" && "ui-button-danger",
		disabled && "ui-button-disabled",
		busy && "ui-button-busy",
		className,
	);
}

export type ButtonProps = Omit<
	ButtonHTMLAttributes<HTMLButtonElement>,
	"onClick"
> &
	ButtonAppearance & {
		disabledReason?: string | undefined;
		loading?: boolean | undefined;
		onClick?:
			((event: MouseEvent<HTMLButtonElement>) => unknown) | undefined;
	};

export function Button({
	variant,
	size,
	disabled,
	disabledReason,
	loading,
	type = "button",
	onClick,
	className,
	children,
	title,
	"aria-describedby": describedBy,
	...rest
}: ButtonProps) {
	const reasonId = useId();
	const [pending, setPending] = useState(false);
	const runningRef = useRef(false);
	const busy = !!loading || pending;
	const reason = disabled ? disabledReason : undefined;

	return (
		<>
			<button
				{...rest}
				type={type}
				className={buttonClass(
					{ variant, size },
					!!disabled,
					busy,
					className,
				)}
				title={reason || title}
				aria-disabled={disabled || busy ? "true" : undefined}
				aria-busy={busy ? "true" : undefined}
				aria-describedby={ids(describedBy, reason && reasonId)}
				data-variant={variant ?? "secondary"}
				onClick={(event) => {
					if (disabled || busy || runningRef.current) {
						event.preventDefault();
						event.stopPropagation();
						return;
					}
					const result = onClick?.(event);
					if (result instanceof Promise) {
						runningRef.current = true;
						setPending(true);
						const done = () => {
							runningRef.current = false;
							setPending(false);
						};
						result.then(done, done);
					}
				}}
			>
				<span
					className={cx(
						"ui-button-content",
						busy && "ui-button-content-busy",
					)}
				>
					{children}
				</span>
				{busy && (
					<span className="ui-button-spinner" aria-hidden="true">
						<Spinner size="1em" />
					</span>
				)}
			</button>
			{reason && (
				<span id={reasonId} className="ui-sr-only">
					{reason}
				</span>
			)}
		</>
	);
}

export type LinkButtonProps = AnchorHTMLAttributes<HTMLAnchorElement> &
	ButtonAppearance;

export function LinkButton({
	variant,
	size,
	className,
	...rest
}: LinkButtonProps) {
	return (
		<a
			{...rest}
			className={buttonClass({ variant, size }, false, false, className)}
			data-variant={variant ?? "secondary"}
		/>
	);
}

export function Card({
	title,
	detail,
	flush,
	className,
	children,
	...rest
}: Omit<HTMLAttributes<HTMLElement>, "title"> & {
	title?: ReactNode;
	detail?: ReactNode;
	flush?: boolean | undefined;
}) {
	return (
		<section {...rest} className={cx("ui-card", className)}>
			{title && (
				<div data-card-head="" className="ui-card-head">
					<h2 className="ui-card-title">{title}</h2>
					{detail && (
						<div data-card-detail="" className="ui-card-detail">
							{detail}
						</div>
					)}
				</div>
			)}
			{flush ? (
				children
			) : (
				<div
					className={cx(
						"ui-card-body",
						!title && "ui-card-body-alone",
					)}
				>
					{children}
				</div>
			)}
		</section>
	);
}

export function Dialog(props: {
	title: string;
	onDismiss: () => void;
	busy?: boolean | undefined;
	children: ReactNode;
}) {
	const titleId = useId();
	const ref = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (!dialog.open) dialog.showModal();
		return () => {
			if (dialog.open) dialog.close();
		};
	}, []);

	return (
		<dialog
			ref={ref}
			aria-labelledby={titleId}
			className="ui-dialog"
			onCancel={(event) => {
				event.preventDefault();
				if (!props.busy) props.onDismiss();
			}}
			onClick={(event) => {
				if (event.target === ref.current && !props.busy) {
					props.onDismiss();
				}
			}}
		>
			<header className="ui-dialog-head">
				<h2 id={titleId} className="ui-dialog-title">
					{props.title}
				</h2>
				<Button
					variant="ghost"
					size="small"
					aria-label="Dismiss"
					disabled={!!props.busy}
					onClick={props.onDismiss}
				>
					✕
				</Button>
			</header>
			<div className="ui-dialog-body">{props.children}</div>
		</dialog>
	);
}

export type FieldControlProps = {
	readonly id: string;
	readonly required: boolean | undefined;
	readonly "aria-labelledby": string;
	readonly "aria-describedby": string | undefined;
	readonly "aria-invalid": "true" | undefined;
	readonly "aria-required": "true" | undefined;
};

type FieldShared = {
	label: ReactNode;
	description?: ReactNode | undefined;
	error?: string | null | false | undefined;
	required?: boolean | undefined;
	className?: string | undefined;
	id?: string | undefined;
	"aria-describedby"?: string | undefined;
};

export type FieldProps =
	| (FieldShared &
			Omit<
				InputHTMLAttributes<HTMLInputElement>,
				| "value"
				| "defaultValue"
				| "onChange"
				| "onInput"
				| "children"
				| "className"
				| "required"
				| "id"
				| "aria-describedby"
			> & {
				value?: string | undefined;
				defaultValue?: string | undefined;
				onInput?: ((value: string) => void) | undefined;
				children?: undefined;
			})
	| (FieldShared & {
			children: (control: FieldControlProps) => ReactNode;
	  });

export function Field(props: FieldProps) {
	const generated = useId();
	const id = props.id || `${generated}-control`;
	const [found, setFound] = useState<string | null>(null);
	const error = props.error || found;
	const invalid = !!error;
	const wrapperRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const node = wrapperRef.current;
		if (!node) return;
		const onInvalid = (event: Event) => {
			const target = event.target as HTMLInputElement;
			event.preventDefault();
			setFound(target.validationMessage || "Fill this in.");
			const first = [...(target.form?.elements ?? [])].find(
				(el) =>
					(el as HTMLInputElement).willValidate &&
					!(el as HTMLInputElement).validity.valid,
			);
			if (first === target) target.focus({ preventScroll: false });
		};
		const onInput = () => setFound(null);
		node.addEventListener("invalid", onInvalid, true);
		node.addEventListener("input", onInput, true);
		return () => {
			node.removeEventListener("invalid", onInvalid, true);
			node.removeEventListener("input", onInput, true);
		};
	}, []);

	const control: FieldControlProps = {
		id,
		required: props.required,
		"aria-labelledby": `${generated}-label`,
		"aria-describedby": ids(
			props["aria-describedby"],
			props.description != null && `${generated}-description`,
			invalid && `${generated}-error`,
		),
		"aria-invalid": invalid ? "true" : undefined,
		"aria-required": props.required ? "true" : undefined,
	};

	const renderInput = () => {
		if ("children" in props && typeof props.children === "function") {
			return props.children(control);
		}
		const {
			label: _label,
			description: _description,
			error: _error,
			required: _required,
			className: _className,
			id: _id,
			"aria-describedby": _describedBy,
			onInput,
			value,
			defaultValue,
			...inputRest
		} = props as Extract<FieldProps, { children?: undefined }>;
		const controlled = value !== undefined && onInput !== undefined;
		return (
			<input
				{...inputRest}
				{...control}
				className={cx("ui-input", invalid && "ui-input-invalid")}
				{...(controlled
					? {
							value,
							onChange: (event) =>
								onInput(event.currentTarget.value),
						}
					: {
							defaultValue: defaultValue ?? value,
							onChange: onInput
								? (event) => onInput(event.currentTarget.value)
								: undefined,
						})}
			/>
		);
	};

	return (
		<div ref={wrapperRef} className={cx("ui-field", props.className)}>
			<label
				id={`${generated}-label`}
				htmlFor={id}
				className="ui-field-label"
			>
				{props.label}
			</label>
			{renderInput()}
			{props.description != null && (
				<p
					id={`${generated}-description`}
					className="ui-field-description"
				>
					{props.description}
				</p>
			)}
			{error && (
				<p id={`${generated}-error`} className="ui-field-error">
					{error}
				</p>
			)}
		</div>
	);
}

export function TextArea({
	className,
	...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
	const invalid = rest["aria-invalid"] === "true";
	return (
		<textarea
			{...rest}
			className={cx(
				"ui-input",
				"ui-textarea",
				invalid && "ui-input-invalid",
				className,
			)}
		/>
	);
}

export function SearchField({
	label,
	value,
	onInput,
	className,
	inputRef,
	...rest
}: Omit<
	InputHTMLAttributes<HTMLInputElement>,
	"value" | "onChange" | "onInput" | "type"
> & {
	label: string;
	value: string;
	onInput: (value: string) => void;
	inputRef?: Ref<HTMLInputElement> | undefined;
}) {
	return (
		<label className={cx("ui-search-field", className)}>
			<svg
				aria-hidden="true"
				width="14"
				height="14"
				viewBox="0 0 16 16"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
			>
				<circle cx="6.5" cy="6.5" r="5" />
				<path d="m10 10 4.5 4.5" />
			</svg>
			<input
				placeholder={label}
				{...rest}
				ref={inputRef}
				type="search"
				aria-label={label}
				value={value}
				onChange={(event) => onInput(event.currentTarget.value)}
				className="ui-search-input"
			/>
		</label>
	);
}

export function PageBar(props: {
	title: string;
	heading?: boolean | undefined;
	parent?: ReactNode;
	meta?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<header className="ui-page-bar">
			<div className="ui-page-bar-lead">
				{props.parent}
				{props.heading === false ? (
					<span className="ui-page-bar-title">{props.title}</span>
				) : (
					<h1 className="ui-page-bar-title">{props.title}</h1>
				)}
				{props.meta}
			</div>
			<div className="ui-page-bar-end">{props.children}</div>
		</header>
	);
}

export function Empty(props: { title: string; children?: ReactNode }) {
	return (
		<div className="ui-empty">
			<p className="ui-empty-title">{props.title}</p>
			<div className="ui-empty-body">{props.children}</div>
		</div>
	);
}

export function Notice(props: {
	children: ReactNode;
	error?: boolean | undefined;
	tone?: "warning" | undefined;
	className?: string | undefined;
}) {
	return (
		<div
			role={props.error ? "alert" : "status"}
			className={cx(
				"ui-notice",
				props.tone === "warning" && "ui-notice-warning",
				props.error && "ui-notice-error",
				props.className,
			)}
		>
			{props.children}
		</div>
	);
}

export function Tag({
	tone,
	className,
	children,
	...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone | undefined }) {
	return (
		<span
			{...rest}
			className={cx(
				"ui-tag",
				tone === "info" && "ui-tag-info",
				tone === "success" && "ui-tag-success",
				tone === "warning" && "ui-tag-warning",
				tone === "danger" && "ui-tag-danger",
				className,
			)}
		>
			{children}
		</span>
	);
}

export function Status({
	tone,
	className,
	children,
	...rest
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone | undefined }) {
	return (
		<span {...rest} className={cx("ui-status", className)}>
			<span
				aria-hidden="true"
				className={cx(
					"ui-status-dot",
					tone === "info" && "ui-status-dot-info",
					tone === "success" && "ui-status-dot-success",
					tone === "warning" && "ui-status-dot-warning",
					tone === "danger" && "ui-status-dot-danger",
				)}
			/>
			{children}
		</span>
	);
}
