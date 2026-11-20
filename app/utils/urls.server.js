/**
 * URL builders for App Proxy routes.
 * Centralizes URL patterns to avoid drift between routes.
 */

/**
 * Build the owner's results page URL.
 * @param {{ shop?: string, pathPrefix: string, shareToken: string, ownerToken: string }} params
 * @returns {string} Full HTTPS URL if shop provided, otherwise relative path
 */
export function buildOwnerResultsUrl({ shop, pathPrefix, shareToken, ownerToken }) {
  const path = `${pathPrefix}/results/${shareToken}/${ownerToken}`;
  return shop ? `https://${shop}${path}` : path;
}

/**
 * Build a voter's vote page URL.
 * @param {{ shop: string, pathPrefix: string, voterToken: string }} params
 * @returns {string} Full HTTPS URL
 */
export function buildVoterUrl({ shop, pathPrefix, voterToken }) {
  return `https://${shop}${pathPrefix}/${voterToken}`;
}

/**
 * Build a group join URL.
 * @param {{ shop: string, pathPrefix: string, shareToken: string, groupToken: string }} params
 * @returns {string} Full HTTPS URL
 */
export function buildGroupUrl({ shop, pathPrefix, shareToken, groupToken }) {
  return `https://${shop}${pathPrefix}/${shareToken}/group/${groupToken}`;
}
