<script lang="ts">
	import dusk from '../images/dusk.webp';
	import night from '../images/night.webp';
	import streetScript from '../street.ts?client';
</script>

<svelte:head>
	<script type="module" src={streetScript}></script>
</svelte:head>

<div class="street" aria-hidden="true">
	<div class="painting">
		<img fetchpriority="high" src={dusk} width="1672" height="941" alt="" /><img
			id="night"
			src={night}
			width="1672"
			height="941"
			fetchpriority="low"
			alt=""
		/>
		<div id="air" hidden>
			<svg
				aria-hidden="true"
				viewBox="0 0 836 470.5"
				preserveAspectRatio="none"
			>
				<defs>
					<clipPath id="sky">
						<path
							d="M0 100H445L440 203 397 243 361 251 318 298 229 363 170 368 0 350Z"
						/>
					</clipPath>
					<radialGradient id="mist">
						<stop stop-color="#c1daf1" stop-opacity=".28" />
						<stop offset="1" stop-color="#b4cde7" stop-opacity="0" />
					</radialGradient>
					<radialGradient id="halo">
						<stop stop-color="#ffb13e" stop-opacity=".52" />
						<stop offset="1" stop-color="#ff931c" stop-opacity="0" />
					</radialGradient>
					<g id="bulb">
						<circle r="12" fill="url(#halo)" />
						<path fill="#ffc569" d="M-3-3h2v6h-2zM1-3h2v6H1z" />
					</g>
				</defs>
				<g clip-path="url(#sky)">
					<g id="band">
						<ellipse
							cx="181"
							cy="276"
							rx="161"
							ry="30"
							fill="url(#mist)"
							transform="rotate(-9 181 276)"
						/>
						<ellipse
							cx="277"
							cy="252"
							rx="112"
							ry="18"
							fill="url(#mist)"
							transform="rotate(-13 277 252)"
						/>
						<ellipse cx="58" cy="306" rx="118" ry="31" fill="url(#mist)" />
					</g>
				</g>
				<g class="lit" style="animation-delay: 1.8s;">
					<use href="#bulb" x="241" y="338" />
					<use href="#bulb" x="250" y="338" />
				</g>
				<g class="lit" style="animation-delay: 5.1s;">
					<use href="#bulb" x="318" y="329" />
					<use href="#bulb" x="309" y="329" />
				</g>
				<g class="lit" style="animation-delay: 8.7s;">
					<use href="#bulb" x="148" y="374" />
				</g>
				<g class="lit" style="animation-delay: 11.8s;">
					<use href="#bulb" x="377" y="267" />
				</g>
				<g class="lit" style="animation-delay: 15.7s;">
					<ellipse
						cx="579"
						cy="207"
						rx="41"
						ry="37"
						fill="url(#halo)"
						opacity=".67"
					/>
				</g>
				<g class="lit" style="animation-delay: 3.2s;">
					<ellipse
						cx="780"
						cy="278"
						rx="38"
						ry="32"
						fill="url(#halo)"
						opacity=".74"
					/>
					<ellipse
						cx="762"
						cy="313"
						rx="58"
						ry="12"
						fill="url(#halo)"
						opacity=".6"
					/>
				</g>
			</svg>
		</div>
	</div>
</div>
<aside hidden id="soundboard" aria-label="Atmosphere">
	<button type="button" id="audio" aria-pressed="false">
		<svg class="bars" aria-hidden="true" viewBox="0 0 20 20">
			<path d="M2 8v4M6 5v10M10 2v16M14 6v8M18 8v4" />
		</svg><span>Sound <span aria-hidden="true" data-state>off</span></span>
	</button>
	<button
		type="button"
		id="motion"
		aria-label="Ambient motion"
		aria-pressed="false"
	>
		<svg aria-hidden="true" viewBox="0 0 20 20">
			<path class="pause" d="M7 5v10M13 5v10" />
			<path class="play" d="M6 4L15 10L6 16Z" />
		</svg>
	</button>
</aside>
