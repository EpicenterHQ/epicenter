<script lang="ts">
	import {
		Field,
		ResizablePaneGroup,
		ResizablePane,
		ResizableHandle,
		Textarea,
	} from '@epicenter/ui';
	let draft = $state('Send the first cut to Ada for review.');
</script>

<div class="h-60">
	<ResizablePaneGroup direction="horizontal" keyboardResizeBy={4}>
		<ResizablePane minSize={35} defaultSize={52}>
			<div class="h-full overflow-auto pe-3">
				<Field label="Draft">
					<Textarea rows={6} bind:value={draft} />
				</Field>
			</div>
		</ResizablePane>
		<ResizableHandle withHandle aria-label="Draft width" />
		<ResizablePane minSize={30}>
			<div class="h-full overflow-auto ps-3">
				<h3 class="type-meta">Preview</h3>
				<p class="mt-3 whitespace-pre-wrap wrap-anywhere">{draft}</p>
			</div>
		</ResizablePane>
	</ResizablePaneGroup>
</div>
