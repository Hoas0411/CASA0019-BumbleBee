export const CONFIG = {
  TOPIC_PREFIX: "student/CASA0019/bumblebee/qeop/pollinator",
  API_BASE: "api",   // relative to the page, so it also works when the site is served from a sub-folder
  get MQTT_WS_URL() {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${window.location.host}/mqtt`;
  },
  MONITOR_POLL_MS: 4000,
  HISTORY_LIMIT: 120,
};