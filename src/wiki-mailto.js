// mailto: is the only non-web link scheme the Wiki renders; reject anything that could smuggle markup or whitespace.
const MAILTO = /^mailto:[^\s<>"'`\\]+$/i;
export const wikiMailto = href => typeof href === 'string' && MAILTO.test(href) ? href : null;
