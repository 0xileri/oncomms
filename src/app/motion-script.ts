/**
 * Set before the first paint, so nothing that is about to animate in flashes
 * first. Kept out of the client modules: the layout reads it on the server.
 */
export const MOTION_SCRIPT = "try{if(!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.classList.add('motion')}catch(e){}";
