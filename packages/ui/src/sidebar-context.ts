export const sidebarContextKey = Symbol('sidebar');

/** What a SidebarButton reads from its Sidebar. */
export type SidebarContext = {
	/** What the sidebar holds: "Views and accounts". */
	readonly label: string;
	/** The sidebar is behind the button, not a column. */
	readonly behind: boolean;
	/** The sidebar is showing over the page. */
	readonly showing: boolean;
	toggle(): void;
};
