const IPV4_HOSTNAME_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * Upgrade plain `http://` image URLs to `https://` for public domains on the default port.
 *
 * iOS ATS and Android 9+ block cleartext HTTP requests by default, whereas modern browsers
 * auto-upgrade mixed-content `http://` images on HTTPS pages like V2EX. Localhost, `.local`,
 * bare IP literals, and explicit non-80 ports are left untouched.
 */
export function upgradeInsecureImageUrl(url: string): string {
  if (!url || !/^http:\/\//i.test(url)) {
    return url;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:') {
      return url;
    }
    if (parsed.port && parsed.port !== '80') {
      return url;
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      IPV4_HOSTNAME_REGEX.test(hostname) ||
      hostname.includes(':') ||
      hostname.startsWith('[')
    ) {
      return url;
    }

    if (/^http:\/\/[^/?#]+:80(?:[/?#]|$)/i.test(url)) {
      parsed.protocol = 'https:';
      parsed.port = '';
      return parsed.toString();
    }

    return url.replace(/^http:\/\//i, 'https://');
  } catch {
    return url;
  }
}
