/**
 * Does the input string start with a valid URL scheme.
 * NOTE: Additional strictness added to ensure URLs sent in query parameters for in-app navigation are not matched.
 */
export function hasUrlProtocolPrefix(href: string): boolean {
  return /^([\w\d_+.-]+:)?\/\//.test(href);
}

export function isWellKnownUri(href: string): boolean {
  // This is a hack and we should change this to work like the web in the future where we have full confidence in the
  // ability to match URLs and send anything unmatched to the OS. The main difference between this and `hasUrlProtocolPrefix` is
  // that we don't require `//`, e.g. `mailto:` is valid and common, and `mailto://bacon` is invalid.
  return /^(https?|mailto|tel|sms|geo|maps|market|itmss?|itms-apps|content|file):/.test(href);
}

export function shouldLinkExternally(href: string): boolean {
  // Cheap check first to avoid regex if the href is not a path fragment.
  return !href.startsWith('.') && (hasUrlProtocolPrefix(href) || isWellKnownUri(href));
}

/**
 * React's `sanitizeURL` pattern: browsers ignore leading C0 controls and spaces, and tabs and
 * newlines anywhere in the scheme.
 * @see https://github.com/facebook/react/blob/ec57b8ff4b6e9ae7f2de1f71968648c99b252130/packages/react-dom-bindings/src/shared/sanitizeURL.js#L19-L20
 */
const JAVASCRIPT_PROTOCOL =
  /^[\u0000-\u001F ]*j[\r\n\t]*a[\r\n\t]*v[\r\n\t]*a[\r\n\t]*s[\r\n\t]*c[\r\n\t]*r[\r\n\t]*i[\r\n\t]*p[\r\n\t]*t[\r\n\t]*:/i;

/**
 * The schemes that Chromium refuses as redirect targets, including its WebUI schemes, plus
 * `javascript:`. Web only: `content:` and `file:` are valid on Android.
 * @see https://github.com/chromium/chromium/blob/f6c457b2bf54a4e9adb389672cc25bd1506fd783/content/public/common/url_utils.cc#L85-L111
 */
const BROWSER_INTERNAL_PROTOCOLS = new Set([
  'about:',
  'blob:',
  'chrome:',
  'chrome-untrusted:',
  'content:',
  'data:',
  'devtools:',
  'file:',
  'filesystem:',
  // oxlint-disable-next-line no-script-url
  'javascript:',
]);

/**
 * Returns a warning when navigation must not open the href, or `undefined` when it can.
 * Blocks `javascript:` on every platform, as React does for `href`. On web, an external href
 * navigates the app's own document, so browser-internal schemes are blocked there too.
 */
export function getBlockedExternalHrefMessage(href: string): string | undefined {
  if (JAVASCRIPT_PROTOCOL.test(href)) {
    // oxlint-disable-next-line no-script-url
    return getBlockedSchemeMessage('javascript:');
  }
  if (process.env.EXPO_OS !== 'web') {
    return undefined;
  }
  let protocol: string;
  try {
    protocol = new URL(href, window.location.href).protocol;
  } catch {
    return `Expo Router blocked "${href}" because it is not a valid URL. Use a valid URL.`;
  }
  return BROWSER_INTERNAL_PROTOCOLS.has(protocol) ? getBlockedSchemeMessage(protocol) : undefined;
}

// Omits the href: `data:` and `javascript:` URLs can be very large.
function getBlockedSchemeMessage(protocol: string) {
  return `Expo Router blocked a "${protocol}" URL because navigation does not allow this URL scheme. Use an http:, https: or app URL.`;
}

export function parseUrlUsingCustomBase(href: string): URL {
  // NOTE(@kitten): This used to use a dummy base URL for parsing (phony [.] example)
  // However, this seems to get flagged since it's preserved 1:1 in the output bytecode by certain scanners
  // Instead, we use an empty `file:` URL. This will still perform `pathname` normalization, search parameter parsing
  // encoding, and all other logic, except the logic that applies to hostnames and protocols, and also not leave a
  // dummy URL in the output bytecode
  return new URL(href, 'file:');
}

// Malformed percent-encoding (e.g. `%GG`) would otherwise throw and drop the value.
export function safeDecodeURIComponent(value: any) {
  try {
    return typeof value === 'string' ? decodeURIComponent(value) : value;
  } catch {
    // If the value is not a valid URI component, return it as is
    return value;
  }
}
