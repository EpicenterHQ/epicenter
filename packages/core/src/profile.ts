import { hosted, openHostedProfile } from './command/profile.js';

/**
 * Open one existing CLI grant for a Bun script. Check the intended account
 * and app against the server before returning its actions and input schemas.
 * Calls keep this grant until it expires or is revoked. Inspect each Result
 * before continuing, especially after a write whose reply was lost.
 */
export function openProfile(options: {
	profile: string;
	account: string;
	app: string;
}) {
	return openHostedProfile(hosted, options);
}
