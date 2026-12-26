import {
	type Destination,
	hosted,
	openHostedGrant,
	openHostedOwner,
} from './command/cloud.js';

/** Verify the account and site once. Calls retain this credential until expiry or revocation. */
export function openGrant(
	destination: Destination,
): ReturnType<typeof openHostedGrant> {
	return openHostedGrant(hosted, destination);
}

/** Open the temporary read-only login from epicenter login --owner. Cloud checks each read. */
export function openOwner({
	account,
}: {
	account: string;
}): ReturnType<typeof openHostedOwner> {
	return openHostedOwner(hosted, account);
}
