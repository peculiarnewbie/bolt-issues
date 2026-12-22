declare module "virtual:kuau-guides" {
	const guides: Record<
		string,
		{
			html: string;
			markdown: string;
			sections: { id: string; label: string }[];
		}
	>;
	export default guides;
}
