// The dashboard is served by the Worker, so the API is on the same origin.
// Demo data is used when the page is opened as a local file or with ?demo in the address.
window.CONFIG = {
  API_BASE: '',
  DEMO: location.protocol === 'file:' || /[?&]demo\b/.test(location.search),
  ENERGY_REFRESH_MS: 60 * 1000,
  CALENDAR_REFRESH_MS: 5 * 60 * 1000,
  STALE_AFTER_MS: 10 * 60 * 1000,
};
