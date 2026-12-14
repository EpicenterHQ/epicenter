/**
 * Clip the selection to the actual words in each paragraph. A drag may
 * start outside a paragraph or span the player and the Before cleanup label.
 */
export function selectedPassage(
	selection: Selection | null,
	paragraphs: (HTMLElement | undefined)[],
) {
	if (!selection?.rangeCount || selection.isCollapsed) return '';
	const range = selection.getRangeAt(0);
	const parts: string[] = [];
	for (const paragraph of paragraphs) {
		if (!paragraph || !range.intersectsNode(paragraph)) continue;
		const part = range.cloneRange();
		if (!paragraph.contains(range.startContainer)) part.setStart(paragraph, 0);
		if (!paragraph.contains(range.endContainer)) {
			part.setEnd(paragraph, paragraph.childNodes.length);
		}
		const text = part.toString();
		if (text) parts.push(text);
	}
	return parts.join('\n\n');
}
