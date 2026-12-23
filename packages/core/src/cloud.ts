import { type Destination, hosted, openHostedGrant } from './command/cloud.js';

/** Verify the account and site once. Calls retain this credential until expiry or revocation. */
export function openGrant(destination: Destination) {
	return openHostedGrant(hosted, destination);
}
