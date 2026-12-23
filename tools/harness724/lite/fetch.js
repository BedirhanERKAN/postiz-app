// Stands in for @gitroom/helpers/utils/custom.fetch. Same origin and the panel's own routes only.
// It reads no cookie and adds no auth, organization or impersonation header. The browser sends the host's own session cookie.
const routes = /^\/(?:harness724(?:\/[\w%-]+)*(?:\?[^#]*)?|integrations\/list)$/;

const request = async (path, options = {}) => {
  if (!routes.test(path)) throw new Error('Not a route of this panel');
  return fetch(path, { ...options, credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...options.headers } });
};
export const useFetch = () => request;
