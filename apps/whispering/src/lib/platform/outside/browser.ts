/** A browser tab takes no calls from outside: nothing listens. */
import type { Outside } from './outside';

export const browserOutside: Outside = {
	listen: () => () => {},
};
